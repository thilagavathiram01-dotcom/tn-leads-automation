import { rankChatModels, discoverProviderModels, analyzeLead } from '../src/llm.js';
import { loadEnv } from '../src/env.js';
loadEnv();

let passed = 0, failed = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`); cond ? passed++ : failed++; };

// 1) Synthetic ranking: free+structured+flash must beat paid pro; non-chat excluded.
const ranked = rankChatModels([
  { id: 'some-pro-model', type: 'chat', modalities: { input: ['text'], output: ['text'] }, capabilities: { structured_output: true }, limit: { context: 200000 }, cost: { text: { input: { price: 0.000003 }, output: { price: 0.000015 } } } },
  { id: 'some-flash-free', type: 'chat', modalities: { input: ['text'], output: ['text'] }, capabilities: { structured_output: true, temperature: true }, limit: { context: 200000 }, cost: { text: { input: { price: 0 }, output: { price: 0 } } } },
  { id: 'some-embed', type: 'embedding', modalities: { input: ['text'], output: ['embedding'] } },
  { id: 'some-image-free', type: 'chat', modalities: { input: ['text'], output: ['image'] }, cost: { text: { input: { price: 0 }, output: { price: 0 } } } },
  { id: 'jev-decision-thing', type: 'decision', modalities: { input: ['text'], output: ['text'] } },
  { id: 'some-mini', type: 'chat', modalities: { input: ['text'], output: ['text'] }, capabilities: {} }
]);
check('free flash ranked first', ranked[0] === 'some-flash-free', ranked.join(' > '));
check('embedding/image/decision excluded', !ranked.includes('some-embed') && !ranked.includes('some-image-free') && !ranked.includes('jev-decision-thing'));

// 2) Live discovery from OpenCode /models
const base = (process.env.LLM_API_BASE_URL || '').replace(/\/$/, '');
const provider = { id: 'opencode', modelsUrl: `${base}/models`, key: process.env.LLM_API_KEY, overrideModel: null, extra: {} };
try {
  const models = await discoverProviderModels(provider);
  check('live /models discovery', models.length > 0, `chat models=${models.length} top5=${models.slice(0, 5).join(', ')}`);
} catch (err) {
  check('live /models discovery', false, err.message);
}

// 3) Full analyzeLead path (auto-pick try -> sticky or heuristic fallback)
const lead = { name: 'Test Textiles', category: 'textile', city: 'Coimbatore', district: 'Coimbatore', website: '', phone: '9876543210', email: '', address: 'Coimbatore' };
const inspection = {
  noWebsite: true,
  prioritySignals: ['No website found'],
  site: { reachable: false, https: false, title: '', metaDescription: '', h1: '', wordCount: 0, hasContactPage: false, hasCta: false, mobileHint: null },
  contacts: {}
};
const result = await analyzeLead(lead, inspection);
console.log('analyzeLead ->', JSON.stringify({ source: result.source, seoScore: result.seoScore, uxScore: result.uxScore, needsWork: result.needsWork, priorityScore: result.priorityScore, note: result.note }));
check('analyzeLead returns scored result', Number.isFinite(result.priorityScore), `source=${result.source}`);

console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
