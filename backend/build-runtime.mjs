import { stripTypeScriptTypes } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const input = new URL('./src/knowledge-files.ts', import.meta.url);
const output = new URL('./runtime/knowledge-files.mjs', import.meta.url);
mkdirSync(new URL('./runtime/', import.meta.url), { recursive: true });
const compiled = '// Generated from backend/src/knowledge-files.ts by node backend/build-runtime.mjs.\n' +
  stripTypeScriptTypes(readFileSync(input, 'utf8').replaceAll('\r\n', '\n'), { mode: 'strip', sourceUrl: 'backend/src/knowledge-files.ts' }).replace(/[ \t]+$/gm, '');
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8').replaceAll('\r\n', '\n') !== compiled) throw new Error('Knowledge file runtime is stale');
} else writeFileSync(output, compiled);
