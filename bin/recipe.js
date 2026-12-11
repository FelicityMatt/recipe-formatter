#!/usr/bin/env node
// recipe: turn a recipe web page into print files for a 16.5 × 25.5 cm recipe book.
//
//   recipe <url | saved-page.html | recipe.json> [options]
//
// Options:
//   --out <dir>      output folder (default: <project>/recipes); files go in <dir>/<recipe-slug>/
//   --size <pt>      standard body size (default 9; shrinks to 8.5 before adding a page)
//   --theme <spec>   layout theme (default vintage-karla), e.g. vintage-karla+frame-wide
//   --extract-only   just print the extracted recipe JSON (for checking or hand-editing)
//   --json           print the summary as JSON (for the /print-recipe skill)
//   --html           keep the intermediate .html next to the outputs
//
// Outputs: <slug>.a4.pdf (print at 100%, trim at crop marks), <slug>.pdf (exact page size),
//          <slug>.png (+ -p2.png …, 300dpi), recipe.json (what was printed; edit it and rerun).
//
// Exit codes: 0 ok · 1 usage/other error · 2 site blocks scripts (save the page and pass the file)
//             3 no recipe data found on the page
import { loadRecipe, renderRecipe, DEFAULT_OUT, DEFAULT_THEME } from '../lib/pipeline.js';

const args = process.argv.slice(2);
const opt = { out: DEFAULT_OUT, theme: DEFAULT_THEME };
const positional = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--out') opt.out = args[++i];
  else if (a === '--size') opt.size = +args[++i];
  else if (a === '--theme') opt.theme = args[++i];
  else if (a === '--extract-only') opt.extractOnly = true;
  else if (a === '--json') opt.json = true;
  else if (a === '--html') opt.html = true;
  else if (a === '-h' || a === '--help') { positional.length = 0; break; }
  else positional.push(a);
}
if (positional.length !== 1) {
  console.error('usage: recipe <url | saved-page.html | recipe.json> [--out dir] [--size pt] [--theme spec] [--extract-only] [--json]');
  process.exit(1);
}

let recipe;
try {
  recipe = await loadRecipe(positional[0]);
} catch (e) {
  console.error(e.message);
  process.exit(/HTTP 40[23]/.test(e.message) ? 2 : /No recipe data/.test(e.message) ? 3 : 1);
}
if (opt.extractOnly) { console.log(JSON.stringify(recipe, null, 2)); process.exit(0); }

const s = await renderRecipe(recipe, { outDir: opt.out, theme: opt.theme, size: opt.size, keepHtml: opt.html });
if (opt.json) { console.log(JSON.stringify(s, null, 2)); process.exit(0); }

console.log(`${s.title}`);
console.log(`  ${s.pages} page${s.pages > 1 ? 's' : ''} · body size ${s.fontSize}pt${s.pages > 1 ? ` · last page ${s.lastPageFillPct}% full` : ''}${s.condensed ? ' · CONDENSED' : ''}`);
for (const w of s.warnings) console.log(`  ⚠ ${w}`);
console.log(`  Print: ${s.files.find((f) => f.endsWith('.a4.pdf'))}  (A4, 100% / Actual size, trim at the crop marks)`);
for (const f of s.files.filter((f) => !f.endsWith('.a4.pdf'))) console.log(`         ${f}`);
