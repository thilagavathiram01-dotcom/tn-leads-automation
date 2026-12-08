import { loadEnv } from './env.js';
loadEnv();

// ---------------------------------------------------------------------------
// Auto-pick LLM (OpenCode style):
// OpenCode's API has no server-side "auto" model (omitting `model`, or using
// "auto", returns 400). Instead we fetch each provider's live model list
// (GET /models, like OpenCode's `/models` picker), rank the chat models,
// and try them in that order:
//   free models first, then structured-output support, fast/small tiers,
//   then larger context. The first model that answers is "sticky" and is
//   reused for later leads. Failures cool a model down (429 -> 15 min,
//   402/403 -> 60 min, ...) instead of disabling the provider forever, so
//   quota resets are picked up automatically. No model names are hardcoded:
//   set *_MODEL=auto (the default) for auto-pick, or to an explicit model
//   ID to pin one (it is then tried first).
// ---------------------------------------------------------------------------

const MODELS_CACHE_MS = 60 * 60 * 1000; // refresh model lists hourly
const MAX_TRIES_PER_PROVIDER = 3;

const stateByProvider = new Map();

function stateFor(id) {
  if (!stateByProvider.has(id)) {
    stateByProvider.set(id, {
      models: null,
      modelsFetchedAt: 0,
      stickyModel: null,
      cooldown: new Map(), // model -> until timestamp
      providerCooldownUntil: 0,
      loggedPick: null
    });
  }
  return stateByProvider.get(id);
}

function autoOverride(value) {
  const v = String(value || '').trim();
  return v && v.toLowerCase() !== 'auto' ? v : null;
}

function providerConfigs() {
  const list = [];

  if (process.env.LLM_API_KEY && process.env.LLM_API_BASE_URL) {
    const base = process.env.LLM_API_BASE_URL.replace(/\/$/, '');
    list.push({
      id: 'opencode',
      chatUrl: `${base}/chat/completions`,
      modelsUrl: `${base}/models`,
      key: process.env.LLM_API_KEY,
      overrideModel: autoOverride(process.env.LLM_MODEL),
      extra: {}
    });
  }

  if (process.env.GROQ_API_KEY) {
    const base = 'https://api.groq.com/openai/v1';
    list.push({
      id: 'groq',
      chatUrl: `${base}/chat/completions`,
      modelsUrl: `${base}/models`,
      key: process.env.GROQ_API_KEY,
      overrideModel: autoOverride(process.env.GROQ_MODEL),
      extra: {}
    });
  }

  if (process.env.GEMINI_API_KEY) {
    list.push({
      id: 'gemini',
      chatUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      modelsUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
      key: process.env.GEMINI_API_KEY,
      overrideModel: autoOverride(process.env.GEMINI_MODEL),
      extra: {},
      geminiModels: true
    });
  }

  if (process.env.OPENROUTER_API_KEY) {
    const base = 'https://openrouter.ai/api/v1';
    list.push({
      id: 'openrouter',
      chatUrl: `${base}/chat/completions`,
      modelsUrl: `${base}/models`,
      key: process.env.OPENROUTER_API_KEY,
      overrideModel: autoOverride(process.env.OPENROUTER_MODEL),
      extra: { 'HTTP-Referer': 'https://localhost', 'X-Title': 'TN Leads Automation' }
    });
  }

  return list;
}

// --- model-list normalisation + ranking (provider agnostic) ----------------

function modelId(m) {
  return String(m?.id || m?.name || '').replace(/^models\//, '');
}

function modelPrice(m) {
  // Returns total input+output price where known, else null.
  const oc = m?.cost?.text;
  if (oc) {
    const i = Number(oc.input?.price);
    const o = Number(oc.output?.price);
    if (Number.isFinite(i) && Number.isFinite(o)) return i + o;
  }
  if (m?.pricing) {
    const i = Number.parseFloat(m.pricing.prompt);
    const o = Number.parseFloat(m.pricing.completion);
    if (Number.isFinite(i) && Number.isFinite(o)) return i + o;
  }
  return null;
}

function modelContext(m) {
  return Number(m?.limit?.context || m?.context_length || m?.inputTokenLimit || 0) || 0;
}

function isChatModel(m) {
  const id = modelId(m).toLowerCase();
  if (!id) return false;
  if (/embed|image|imagine|transcribe|whisper|\btts\b|voice|rerank|moderation|decision/.test(id)) return false;
  if (m.type && !/chat|text|language|llm/i.test(String(m.type))) return false;
  const out = m.modalities?.output || m.architecture?.output_modalities;
  if (Array.isArray(out) && out.length && !out.map((v) => String(v).toLowerCase()).includes('text')) return false;
  const inp = m.modalities?.input || m.architecture?.input_modalities;
  if (Array.isArray(inp) && inp.length && !inp.map((v) => String(v).toLowerCase()).includes('text')) return false;
  if (m.architecture?.modality && !/text/.test(String(m.architecture.modality))) return false;
  return true;
}

function scoreModel(m) {
  const id = modelId(m).toLowerCase();
  const name = String(m?.name || '').toLowerCase();
  let score = 0;

  const price = modelPrice(m);
  if (price === 0 || /-free\b|\bfree\b/.test(id) || /\bfree\b/.test(name)) score += 100;

  const caps = m.capabilities || {};
  const params = Array.isArray(m.supported_parameters) ? m.supported_parameters : [];
  if (caps.structured_output === true || params.includes('structured_outputs') || params.includes('response_format')) score += 40;
  if (caps.temperature === true || params.includes('temperature')) score += 10;
  if (caps.reasoning?.supported) score -= 8;

  const ctx = modelContext(m);
  if (ctx >= 200000) score += 15;
  else if (ctx >= 100000) score += 10;
  else if (ctx >= 32000) score += 5;

  if (/flash|mini|lite|nano|haiku|small|fast|instant/.test(id)) score += 15;
  if (/instruct|chat/.test(id)) score += 5;
  if (/\b(pro|max|opus)\b|reasoner/.test(id)) score -= 10;
  if (/(^|-)vl(-|$)|vision/.test(id)) score -= 5;

  return score;
}

export function rankChatModels(models = []) {
  return (Array.isArray(models) ? models : [])
    .filter(isChatModel)
    .map((m) => ({ id: modelId(m), score: scoreModel(m) }))
    .filter((m) => m.id)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .map((m) => m.id);
}

async function fetchModelList(provider) {
  const headers = { authorization: `Bearer ${provider.key}`, ...provider.extra };
  if (provider.geminiModels) headers['x-goog-api-key'] = provider.key;
  const res = await fetch(provider.modelsUrl, { headers, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`${provider.id} models ${res.status}: ${(await res.text()).slice(0, 160).replace(/\s+/g, ' ')}`);
  const data = await res.json();
  const raw = data.data || data.models || (Array.isArray(data) ? data : []);
  // Gemini native list: keep only text-generation models, tag them as chat.
  return (Array.isArray(raw) ? raw : [])
    .filter((m) => !provider.geminiModels || (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => (provider.geminiModels ? { ...m, type: 'chat' } : m));
}

export async function discoverProviderModels(provider) {
  const st = stateFor(provider.id);
  const now = Date.now();
  if (st.models && now - st.modelsFetchedAt < MODELS_CACHE_MS) return st.models;

  const ranked = rankChatModels(await fetchModelList(provider));
  st.models = provider.overrideModel
    ? [provider.overrideModel, ...ranked.filter((id) => id !== provider.overrideModel)]
    : ranked;
  st.modelsFetchedAt = now;
  return st.models;
}

// --- heuristics fallback (unchanged) ---------------------------------------

function heuristics(lead, inspection) {
  const s = inspection.site || {};
  let seo = 5;
  if (s.title) seo += 1;
  if (s.metaDescription) seo += 1;
  if (s.h1) seo += 1;
  if ((s.wordCount || 0) >= 300) seo += 1;
  if (inspection.noWebsite) seo = 0;
  else if (s.reachable === false) seo = 1;

  let ux = 5;
  if (s.hasContactPage) ux += 1;
  if (s.hasCta) ux += 1;
  if (s.mobileHint) ux += 1;
  if ((s.wordCount || 0) >= 300) ux += 1;
  if (inspection.noWebsite) ux = 0;
  else if (s.reachable === false) ux = 1;

  const reasons = [...new Set(inspection.prioritySignals || [])];
  const needsWork = inspection.noWebsite || s.reachable === false || seo <= 6 || ux <= 6 || reasons.length > 0;
  const priorityScore = (inspection.noWebsite ? 100 : 0)
    + (s.reachable === false ? 50 : 0)
    + (needsWork ? 30 : 0)
    + (10 - seo) * 3
    + (10 - ux) * 2
    + (lead.phone || lead.email ? 5 : 0);

  const pitch = inspection.noWebsite
    ? 'New business website + local SEO + WhatsApp/call CTA'
    : reasons.length
      ? `Website fixes: ${reasons.slice(0, 3).join(', ')}`
      : 'Optional SEO/content improvement';

  return { seoScore: seo, uxScore: ux, needsWork, reasons, priorityScore, pitch, source: 'heuristics' };
}

function promptFor(lead, inspection) {
  const payload = {
    company: {
      name: lead.name,
      category: lead.category,
      city: lead.city,
      district: lead.district,
      website: lead.website,
      phone: lead.phone,
      email: lead.email,
      snippet: String(lead.address || '').slice(0, 400)
    },
    inspection: {
      noWebsite: inspection.noWebsite,
      site: inspection.site,
      prioritySignals: inspection.prioritySignals
    }
  };
  return `You score small-business leads for web design/SEO services in Tamil Nadu. Return ONLY a JSON object with keys: seoScore (0-10), uxScore (0-10), needsWork (boolean), reasons (array of up to 5 short strings), pitch (one short sentence). No markdown, no extra text.\n\n${JSON.stringify(payload)}`;
}

function extractJson(text = '') {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = fenced ? fenced[1] : text;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('No JSON object in LLM response');
  return JSON.parse(raw.slice(start, end + 1));
}

async function callModel(provider, model, lead, inspection) {
  const res = await fetch(provider.chatUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${provider.key}`,
      ...provider.extra
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 400,
      messages: [{ role: 'user', content: promptFor(lead, inspection) }]
    }),
    signal: AbortSignal.timeout(25000)
  });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 200).replace(/\s+/g, ' ');
    const err = new Error(`${provider.id}/${model} ${res.status}: ${body}`);
    err.status = res.status;
    err.modelUnavailable = /model is unavailable|model_not_found|not found/i.test(body);
    throw err;
  }
  const data = await res.json();
  return extractJson(data.choices?.[0]?.message?.content || '');
}

function cooldownMs(err) {
  const min = 60 * 1000;
  if (err.status === 429) return 15 * min;
  if (err.status === 402 || err.status === 403) return 60 * min;
  if (err.status === 404 || err.modelUnavailable) return 30 * min;
  if (err.status >= 500) return 2 * min;
  return 5 * min;
}

export async function analyzeLead(lead, inspection) {
  const fallback = heuristics(lead, inspection);
  const providers = providerConfigs();
  if (!providers.length) return fallback;

  for (const provider of providers) {
    const st = stateFor(provider.id);
    if (Date.now() < st.providerCooldownUntil) continue;

    let models;
    try {
      models = await discoverProviderModels(provider);
    } catch (err) {
      console.warn(`[llm] ${provider.id} model discovery failed: ${err.message.slice(0, 160)}`);
      continue;
    }
    if (!models.length) continue;

    const now = Date.now();
    const ordered = [...(st.stickyModel ? [st.stickyModel] : []), ...models]
      .filter((id, i, arr) => arr.indexOf(id) === i)
      .filter((id) => (st.cooldown.get(id) || 0) <= now)
      .slice(0, MAX_TRIES_PER_PROVIDER);
    if (!ordered.length) continue;

    for (const model of ordered) {
      try {
        const parsed = await callModel(provider, model, lead, inspection);
        st.stickyModel = model;
        st.cooldown.delete(model);
        const pick = `${provider.id}:${model}`;
        if (st.loggedPick !== pick) {
          console.log(`[llm] auto-picked ${pick} (from ${models.length} chat models)`);
          st.loggedPick = pick;
        }
        const seoScore = Math.max(0, Math.min(10, Number(parsed.seoScore) || 0));
        const uxScore = Math.max(0, Math.min(10, Number(parsed.uxScore) || 0));
        const reasons = Array.isArray(parsed.reasons)
          ? parsed.reasons.slice(0, 8).map(String)
          : fallback.reasons;
        const needsWork = Boolean(parsed.needsWork);
        const priorityScore = (inspection.noWebsite ? 100 : 0)
          + (inspection.site?.reachable === false ? 50 : 0)
          + (needsWork ? 30 : 0)
          + (10 - seoScore) * 3
          + (10 - uxScore) * 2
          + (lead.phone || lead.email ? 5 : 0);
        return {
          seoScore,
          uxScore,
          needsWork,
          reasons,
          priorityScore,
          pitch: String(parsed.pitch || fallback.pitch),
          source: pick
        };
      } catch (err) {
        st.cooldown.set(model, Date.now() + cooldownMs(err));
        if (st.stickyModel === model) st.stickyModel = null;
        if (err.status === 401) st.providerCooldownUntil = Date.now() + 60 * 60 * 1000;
        console.warn(`[llm] ${err.message.slice(0, 180)}`);
      }
    }
  }
  return { ...fallback, note: 'AI unavailable, used heuristics' };
}
