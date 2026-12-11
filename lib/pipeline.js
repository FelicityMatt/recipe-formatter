// End-to-end: source (URL, saved .html, or recipe.json) -> print files.
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname, resolve, isAbsolute } from 'node:path';
import { loadHtml, extract } from './extract.js';
import { buildHtml, imageDataUri, fitInPage, fitConfig, ROOT } from './layout.js';
import { withBrowser, renderAll } from './render.js';

export const DEFAULT_THEME = 'vintage-karla';
export const DEFAULT_OUT = join(ROOT, 'recipes');

export const slugify = (s) => String(s || 'recipe').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'recipe';

/** Load a recipe object from a URL, a saved HTML page, or a recipe.json file. */
export async function loadRecipe(source) {
  if (/\.json$/i.test(source)) {
    const recipe = JSON.parse(readFileSync(source, 'utf8'));
    // A local photo path is relative to the recipe.json it is written in.
    if (recipe.image && !/^(https?|data):/i.test(recipe.image) && !isAbsolute(recipe.image)) recipe.image = resolve(dirname(source), recipe.image);
    return recipe;
  }
  const { html, url } = await loadHtml(source);
  return extract(html, url);
}

/**
 * Render a recipe to print files.
 * @returns summary: { title, dir, files, pages, fontSize, fits, lastPageFillPct, warnings, log }
 */
export async function renderRecipe(recipe, { outDir = DEFAULT_OUT, theme = DEFAULT_THEME, size, formats = ['a4', 'exact', 'png'], keepHtml = false } = {}) {
  const slug = slugify(recipe.title);
  const dir = join(outDir, slug);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'recipe.json'), JSON.stringify(recipe, null, 2));

  const image = await imageDataUri(recipe.image);
  if (recipe.image && !image) (recipe.warnings ||= []).push('Could not download the image; page has no photo.');
  const html = buildHtml(recipe, { theme, image });
  const base = fitConfig(theme, size ? { fsMax: size } : {});

  const run = (cfg, fmts, outBase) => renderAll(b, html, outBase, {
    baseDir: ROOT, formats: fmts, beforeRender: (page) => page.evaluate(fitInPage, cfg),
  });
  let b;
  const summary = await withBrowser(async (browser) => {
    b = browser;
    const probeBase = join(dir, '.probe');
    let cfg = base;
    let fit = (await run(cfg, [], probeBase)).fit;
    // A nearly empty last page: see whether the slightly smaller size saves it.
    if (fit.pages > 1 && fit.lastPageFillPct < 30 && cfg.fsSoft < cfg.fsMax) {
      const smaller = { ...cfg, fsMax: cfg.fsSoft };
      const alt = (await run(smaller, [], probeBase)).fit;
      if (alt.pages < fit.pages) { cfg = smaller; fit = { ...alt, log: [...alt.log, `size ${smaller.fsMax} saves a page`] }; }
    }
    rmSync(`${probeBase}.html`, { force: true });
    const res = await run(cfg, formats, join(dir, slug));
    if (!keepHtml) rmSync(join(dir, `${slug}.html`), { force: true });
    return { fit: res.fit, files: res.files };
  });

  const f = summary.fit;
  return {
    title: recipe.title,
    dir,
    files: summary.files,
    pages: f.pages,
    fontSize: f.fs,
    fits: f.fits,
    lastPageFillPct: f.pages > 1 ? f.lastPageFillPct : null,
    condensed: !!recipe.condensed,
    warnings: recipe.warnings || [],
    log: f.log,
  };
}
