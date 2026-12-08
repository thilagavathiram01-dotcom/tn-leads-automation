// Bundles the service into one file so it starts instantly even from a network
// drive (Z:) where reading thousands of node_modules files is very slow.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/server.js'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: 'dist/server.cjs',
  external: ['node:sqlite'],
  minify: false,
  logLevel: 'info'
});

console.log('Built dist/server.cjs — run it with: node dist/server.cjs');
