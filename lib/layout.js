// Recipe object -> HTML page (one shared structure, themed by CSS), plus the
// fitting/pagination routine that runs inside Chrome before rendering.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { USER_AGENT } from './extract.js';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Leading quantity in a free-text ingredient ("2 1/2 cups", "450 g (3 cups)", "Pinch").
const QTY = /^((?:about\s+)?[\d¼½¾⅓⅔⅛⅜⅝⅞][\d¼½¾⅓⅔⅛⅜⅝⅞\/.,\s–-]*(?:\s*x\s*[\d.]+)?\s*(?:\([^)]*\)\s*)?(?:(?:kg|g|mg|ml|l|litres?|liters?|tbsp|tsp|tablespoons?|teaspoons?|cups?|c\.|oz|ounces?|lbs?|pounds?|cm|mm|inch(?:es)?|cloves?|pinch(?:es)?|handfuls?|bunch(?:es)?|cans?|sticks?|sprigs?|slices?|sheets?|large|medium|small)\b\.?\s*(?:\([^)]*\)\s*)?)?)(?=\S)/i;

function ingredientHtml(i) {
  if (i.text != null) {
    const m = i.text.match(QTY);
    return m ? `<span class="amt">${esc(m[1].trim())}</span> ${esc(i.text.slice(m[1].length))}` : esc(i.text);
  }
  const note = i.note ? (i.note.startsWith('(') ? ` <span class="note">${esc(i.note)}</span>` : `<span class="note">, ${esc(i.note)}</span>`) : '';
  return `${i.amount ? `<span class="amt">${esc(i.amount)}</span> ` : ''}${esc(i.name)}${note}`;
}

const groupName = (n) => (n ? `<h3>${esc(n.replace(/:$/, ''))}</h3>` : '');

/** Download an image and return a data: URI so the page is self-contained. */
export async function imageDataUri(url) {
  if (!url) return null;
  if (url.startsWith('data:')) return url;
  if (!/^https?:/i.test(url)) { // local file
    try {
      const type = /\.png$/i.test(url) ? 'image/png' : /\.webp$/i.test(url) ? 'image/webp' : 'image/jpeg';
      return `data:${type};base64,${readFileSync(url.replace(/^file:\/\//, '')).toString('base64')}`;
    } catch { return null; }
  }
  try {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
    if (!res.ok) return null;
    const type = res.headers.get('content-type') || 'image/jpeg';
    return `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`;
  } catch { return null; }
}

/**
 * Theme spec: "vintage-karla+frame-single+dense"
 *   base theme "vintage" (themes/vintage.css) + variant "vintage-karla" (themes/vintage-karla.css)
 *   + modifiers (themes/mods/frame-single.css, themes/mods/dense.css), applied in order.
 */
export function parseTheme(spec) {
  const [theme, ...mods] = spec.split('+');
  return { base: theme.split('-')[0], theme, mods };
}
export const baseTheme = (spec) => parseTheme(spec).base;

export function buildHtml(recipe, { theme = 'vintage-karla', image = null } = {}) {
  const { base, theme: variant, mods } = parseTheme(theme);
  const meta = [
    recipe.yield && ['Serves', recipe.yield.replace(/^(serves|makes|yield[s:]*)\s*/i, '')],
    recipe.times?.prep && ['Prep', recipe.times.prep],
    recipe.times?.cook && ['Cook', recipe.times.cook],
    recipe.times?.total && ['Total', recipe.times.total],
  ].filter(Boolean);

  // data-gid matches a group across pages; data-n keeps step numbers across pages.
  const ingredients = recipe.ingredients.map((g, k) =>
    `<div class="group" data-gid="i${k}">${groupName(g.name)}<ul>${g.items.map((i) => `<li>${ingredientHtml(i)}</li>`).join('')}</ul></div>`).join('');
  const method = recipe.method.map((g, k) =>
    `<div class="group" data-gid="m${k}">${groupName(g.name)}<ol>${g.steps.map((st, n) => `<li data-n="${n + 1}">${esc(st)}</li>`).join('')}</ol></div>`).join('');
  const siteNotes = recipe.notes?.length
    ? `<section class="site-notes"><h2>Notes</h2><ul>${recipe.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></section>` : '';
  const src = recipe.source || {};
  const host = src.url ? new URL(src.url).hostname.replace(/^www\./, '') : src.site;
  const credit = esc([src.author, host].filter(Boolean).join(' · '))
    + (src.url ? ` — ${esc(src.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))}` : '')
    + (recipe.condensed ? ' · condensed from the original' : '');
  const themes = [...new Set([base, variant])];
  const css = [...['base', ...themes].map((t) => `themes/${t}.css`), ...mods.map((m) => `themes/mods/${m}.css`)]
    .map((h) => `<link rel="stylesheet" href="${esc(h)}">`).join('\n');
  const cls = [...themes.map((t) => `theme-${esc(t)}`), ...mods.map((m) => `mod-${esc(m)}`)].join(' ');

  return `<!DOCTYPE html><html><head><meta charset="utf-8">
${css}
</head><body>
<div class="sheet ${cls}">
  <div class="top">
    <header class="head">
      <div class="kicker">${esc(src.site || host || '')}</div>
      <h1 class="title">${esc(recipe.title)}</h1>
      ${meta.length ? `<div class="meta">${meta.map(([k, v]) => `<span class="m"><span class="k">${k}</span> <span class="v">${esc(v)}</span></span>`).join('')}</div>` : ''}
    </header>
    ${image ? `<figure class="photo"><img src="${image}" alt=""></figure>` : ''}
  </div>
  <main class="body">
    <section class="ingredients" data-sec="ingredients"><h2>Ingredients</h2>${ingredients}</section>
    <section class="method" data-sec="method"><h2>Method</h2>${method}</section>
  </main>
  ${siteNotes}
  <section class="notes-box"><h2>Notes</h2><div class="lines"></div></section>
  <footer class="source"><span class="credit">${credit}</span><span class="pg"></span></footer>
</div>
</body></html>`;
}

/**
 * Fitting, run in the page via page.evaluate.
 *
 * One page if possible: body text in [fsSoft, fsMax], site notes kept if they fit,
 * image tried at a comfortable size then its minimum. The image then takes back spare room.
 *
 * Otherwise the recipe flows onto continuation pages at the standard size: the
 * lowest ingredient/step is moved to the next page until each page fits, so no
 * line is ever cut. Groups split across pages get a "continued" tag, step numbers
 * carry on, and site notes + the blank notes space go on the last page.
 */
export const DEFAULT_FIT = {
  fsMax: 9,       // pt: standard body size, also the maximum (chosen 2026-12-11: option C)
  ing3Min: 8,     // ingredient lines needed before 3 ingredient columns are tried
  fsSoft: 8.5,    // pt: smallest size before we go to a second page
  fsStep: 0.25,
  imgBase: 55,    // mm: normal image height
  imgComfort: 44, // mm: image size text is first fitted around
  imgMin: 32,
  imgMax: 95,
  notesMin: 16,   // mm: smaller than this, the notes box is hidden
  notesKeep: 45,  // mm: notes box the image must leave before growing past imgBase
  maxPages: 4,
};

/** Per-base-theme overrides of DEFAULT_FIT. */
export const THEME_FIT = {
  vintage: { imgBase: 44, imgMax: 50, imgComfort: 40 }, // round photo, width = height
  modern: { imgMax: 80 },                                // photo sits beside the title
};
/** Per-modifier overrides (applied after the theme's). */
export const MOD_FIT = {
  'img-band': { imgBase: 40, imgComfort: 34, imgMin: 24, imgMax: 70 },
  'img-small': { imgBase: 30, imgComfort: 28, imgMin: 24, imgMax: 32 },
  'img-rounded': { imgBase: 40, imgComfort: 36, imgMin: 28, imgMax: 46 },
  'img-oval': { imgBase: 38, imgComfort: 34, imgMin: 28, imgMax: 44 },
  'img-polaroid': { imgBase: 40, imgComfort: 36, imgMin: 30, imgMax: 46 },
  'img-offset': { imgBase: 42, imgComfort: 38, imgMin: 30, imgMax: 48 },
};
/** Fit settings for a theme spec; `overrides` e.g. { fsMax: 9 } (fsSoft follows fsMax down). */
export const fitConfig = (spec, overrides = {}) => {
  const { base, mods } = parseTheme(spec);
  const cfg = { ...DEFAULT_FIT, ...(THEME_FIT[base] || {}), ...Object.assign({}, ...mods.map((m) => MOD_FIT[m] || {})), ...overrides };
  if (overrides.fsMax != null && overrides.fsSoft == null) cfg.fsSoft = Math.min(cfg.fsSoft, overrides.fsMax - 1);
  return cfg;
};

export function fitInPage(cfg) {
  const MM = 96 / 25.4;
  const first = document.querySelector('.sheet');
  const hasPhoto = !!first.querySelector('.photo');
  const siteNotes = first.querySelector('.site-notes');
  const set = (k, v) => first.style.setProperty(k, v);
  const setFs = (v) => set('--fs', v + 'pt');
  const setImg = (v) => set('--img', v + 'mm');
  const over = (sheet) => sheet.scrollHeight - sheet.clientHeight; // px, >0 = doesn't fit
  const fits = () => over(first) <= 0;
  const spareOf = (sheet) => (over(sheet) > 0 ? -1 : sheet.querySelector('.notes-box').getBoundingClientRect().height / MM);
  const largest = (lo, hi, step, apply, ok) => {
    for (let v = hi; v >= lo - 1e-9; v = +(v - step).toFixed(3)) { apply(v); if (ok()) return v; }
    return null;
  };
  const log = [];

  const finishLast = (sheet) => {
    const box = sheet.querySelector('.notes-box');
    if (!box || box.style.display === 'none') { log.push('no notes box'); return { fits: over(sheet) <= 0, spareMm: 0, log }; }
    const s = spareOf(sheet);
    if (s < cfg.notesMin) { sheet.querySelector('.notes-box').classList.add('empty'); log.push('no notes box'); }
    else log.push(`notes box ${s.toFixed(0)}mm`);
    return { fits: over(sheet) <= 0, spareMm: +s.toFixed(1), log };
  };

  // ---------- one page ----------
  // 3 ingredient columns: tried at each text size before going smaller (bigger text wins over 2 columns)
  const ingCount = first.querySelectorAll('.ingredients li').length;
  const canIng3 = ingCount >= cfg.ing3Min;
  const setIng3 = (on) => document.querySelectorAll('.sheet').forEach((s) => s.classList.toggle('ing3', on));
  const soft = () => {
    for (let v = cfg.fsMax; v >= cfg.fsSoft - 1e-9; v = +(v - cfg.fsStep).toFixed(3)) {
      setFs(v); setIng3(false); if (fits()) return v;
      if (canIng3) { setIng3(true); if (fits()) return v; }
    }
    setIng3(false); return null;
  };
  setImg(hasPhoto ? cfg.imgComfort : 0);
  let fs = soft();
  if (fs == null && siteNotes) { siteNotes.style.display = 'none'; fs = soft(); if (fs != null) log.push('dropped site notes'); }
  if (fs == null && hasPhoto) { setImg(cfg.imgMin); fs = soft(); }
  // Text size beats photo size: if the text had to shrink, see whether the smallest photo keeps it bigger.
  if (fs != null && fs < cfg.fsMax && hasPhoto) {
    const keep = { fs, ing3: first.classList.contains('ing3'), img: getComputedStyle(first).getPropertyValue('--img') };
    setImg(cfg.imgMin);
    const big = soft();
    if (big != null && big > fs) fs = big;
    else { set('--img', keep.img); setFs(fs); setIng3(keep.ing3); }
  }

  if (fs != null) {
    if (siteNotes && siteNotes.style.display === 'none') { siteNotes.remove(); if (!log.includes('dropped site notes')) log.push('dropped site notes'); }
    if (fs < cfg.fsMax) log.push(`body text ${fs}pt`);
    if (first.classList.contains('ing3')) log.push('3 ingredient columns');
    let img = 0;
    if (hasPhoto) {
      img = largest(cfg.imgBase, cfg.imgMax, 1, setImg, () => spareOf(first) >= cfg.notesKeep)
        ?? largest(cfg.imgMin, cfg.imgBase, 1, setImg, fits);
      log.push(`image ${img}mm`);
    }
    return { pages: 1, fs, img, ...finishLast(first) };
  }

  // ---------- several pages ----------
  // Site notes stay hidden while paginating; they only go in afterwards if they
  // fit in the last page's spare room (they never add a page).
  fs = cfg.fsMax; setFs(fs);
  if (canIng3) { setIng3(true); log.push('3 ingredient columns'); }
  const img = hasPhoto ? cfg.imgBase : 0; setImg(img);
  const notesBox = first.querySelector('.notes-box');
  notesBox.style.display = 'none'; // added back on the last page only if it fits
  const sheets = [first];
  let cur = first;
  while (over(cur) > 0) {
    if (sheets.length >= cfg.maxPages) { log.push('hit maxPages'); break; }
    const next = makeContinuation(cur);
    sheets.push(next);
    for (const sel of ['.site-notes', '.notes-box']) { // last-page items (hidden while paginating)
      const el = cur.querySelector(sel); if (el) next.insertBefore(el, next.querySelector('.source'));
    }
    while (over(cur) > 0 && moveLastItem(cur, next)) { /* keep moving */ }
    tidy(cur);
    cur = next;
  }
  tidy(cur);
  notesBox.style.display = '';
  if (over(cur) > 0) notesBox.style.display = 'none';
  if (siteNotes) {
    siteNotes.style.display = '';
    if (over(cur) > 0) { siteNotes.remove(); log.push('dropped site notes (no room on last page)'); }
    else log.push('site notes on last page');
  }
  sheets.forEach((sh, k) => { sh.querySelector('.pg').textContent = `${k + 1} / ${sheets.length}`; });
  log.push(`${sheets.length} pages`);
  const last = finishLast(cur);
  const contentMm = cur.clientHeight / MM - Math.max(0, last.spareMm);
  return { pages: sheets.length, fs, img, lastPageFillPct: Math.round(100 * contentMm / (cur.clientHeight / MM)), ...last };

  // ---------- helpers ----------
  function makeContinuation(prev) {
    const sh = document.createElement('div');
    sh.className = first.className + ' cont';
    sh.setAttribute('style', first.getAttribute('style') || '');
    sh.innerHTML = `<header class="cont-head"><span class="cont-title"></span><span class="cont-label">continued</span></header>
      <main class="body">
        <section class="ingredients" data-sec="ingredients"><h2>Ingredients <span class="cont-tag">continued</span></h2></section>
        <section class="method" data-sec="method"><h2>Method <span class="cont-tag">continued</span></h2></section>
      </main>`;
    sh.querySelector('.cont-title').textContent = first.querySelector('.title').textContent;
    sh.appendChild(first.querySelector('.source').cloneNode(true));
    prev.after(sh);
    return sh;
  }

  // Move the lowest-placed list item on `from` to the start of its group on `to`.
  function moveLastItem(from, to) {
    const lis = ['ingredients', 'method']
      .map((sec) => [...from.querySelectorAll(`[data-sec="${sec}"] .group li`)].pop())
      .filter(Boolean);
    if (!lis.length) return false;
    const li = lis.reduce((a, b) => (b.getBoundingClientRect().bottom > a.getBoundingClientRect().bottom ? b : a));
    const group = li.closest('.group');
    const sec = li.closest('section').dataset.sec;
    let dest = to.querySelector(`[data-gid="${group.dataset.gid}"]`);
    if (!dest) {
      dest = group.cloneNode(true);
      dest.querySelectorAll('li').forEach((x) => x.remove());
      const destSec = to.querySelector(`[data-sec="${sec}"]`);
      destSec.insertBefore(dest, destSec.querySelector('.group'));
    }
    const list = dest.querySelector('ul, ol');
    list.insertBefore(li, list.firstChild);
    // Don't strand a group heading with a single item at the foot of a page.
    const left = group.querySelectorAll('li');
    if (left.length === 1 && group.querySelector('h3')) list.insertBefore(left[0], list.firstChild);
    return true;
  }

  function tidy(sheet) {
    sheet.querySelectorAll('.group').forEach((g) => { if (!g.querySelector('li')) g.remove(); });
    sheet.querySelectorAll('.body section').forEach((s) => { if (!s.querySelector('.group')) s.remove(); });
    if (!sheet.classList.contains('cont')) return;
    const elsewhere = (sel, el) => [...document.querySelectorAll(sel)]
      .some((x) => x !== el && x.closest('.sheet') !== sheet && x.querySelector('li'));
    // "continued" only where the group/section really started on an earlier page.
    sheet.querySelectorAll('.group').forEach((g) => {
      const h = g.querySelector('h3');
      if (h && !h.querySelector('.cont-tag') && elsewhere(`[data-gid="${g.dataset.gid}"]`, g)) {
        h.insertAdjacentHTML('beforeend', ' <span class="cont-tag">continued</span>');
      }
    });
    sheet.querySelectorAll('.body section').forEach((s) => {
      if (!elsewhere(`[data-sec="${s.dataset.sec}"]`, s)) s.querySelector('h2 .cont-tag')?.remove();
    });
  }
}
