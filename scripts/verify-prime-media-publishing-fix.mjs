import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
const source = readFileSync(new URL('../src/admin/PrimeMediaLibrary.jsx', import.meta.url), 'utf8');
assert.equal([...source.matchAll(/(?<![\w-])required=\{required\}/g)].length, 0, 'Optional registration must not block the article form');
assert.equal([...source.matchAll(/(?<![\w-])aria-required=\{required\}/g)].length, 1);
assert.ok(source.includes('!form.title.trim()'), 'Registration button guard must remain');
assert.ok(source.includes('Enter a photograph title.'), 'Registration save guard must remain');
for (const fn of ['news-automation','news-image-search']) {
  const code = readFileSync(new URL('../supabase/functions/' + fn + '/index.ts', import.meta.url), 'utf8');
  assert.ok(code.includes("'https://the-prime-media.netlify.app', 'https://prime-media-c8eefc.netlify.app', 'http://localhost:5173'"), fn + ': exact production origins');
  stripTypeScriptTypes(code, { mode: 'strip' });
  console.log('PASS: ' + fn + ' origin configuration and TypeScript stripping');
}
console.log('PASS: optional media title, registration guards and Edge Function source checks');
