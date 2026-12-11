// Recipe extraction: page HTML -> normalised recipe object.
//
// Sources, merged in this order:
//   1. schema.org Recipe JSON-LD (most sites)
//   2. WP Recipe Maker HTML (RecipeTin Eats and many food blogs): it is cleaner
//      than WPRM's own JSON-LD and carries ingredient/step groups + notes.
//
// Text is kept verbatim apart from whitespace/entity clean-up. Anything that looks
// questionable is reported in `warnings` so a human or agent can review it.
import * as cheerio from 'cheerio';
import { readFile } from 'node:fs/promises';

export const USER_AGENT = 'recipe-formatter/0.1 (personal recipe printing)';

/** Load HTML from a URL or a local file (e.g. a page saved with Ctrl+S). */
export async function loadHtml(src) {
  if (/^https?:\/\//.test(src)) {
    const res = await fetch(src, { headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' } });
    if (!res.ok) {
      const hint = res.status === 402 || res.status === 403
        ? ' (site blocks scripts: open it in your browser, save the page with Ctrl+S, and pass the saved .html file instead)' : '';
      throw new Error(`HTTP ${res.status} fetching ${src}${hint}`);
    }
    return { html: await res.text(), url: res.url };
  }
  return { html: await readFile(src, 'utf8'), url: null };
}

// ---------- text helpers ----------

const decoder = cheerio.load('');
/** Decode entities (repeatedly, some sites double-encode), strip tags, tidy whitespace. */
export function clean(s) {
  if (s == null) return '';
  let t = String(s);
  for (let i = 0; i < 3 && /&[a-z#0-9]+;/i.test(t); i++) t = decoder('<div>').html(t).text();
  if (/<[a-z/][^>]*>/i.test(t)) t = decoder('<div>').html(t).text();
  return t.replace(/ /g, ' ').replace(/[ \t\r\n]+/g, ' ')
    .replace(/(\d)\s?º(?=[CF]\b)/g, '$1°') // ordinal sign typed for a degree sign: 170ºC -> 170°C
    .trim();
}

/** ISO-8601 duration (PT1H20M) -> "1 hr 20 mins". */
export function duration(iso) {
  if (!iso || typeof iso !== 'string') return null;
  const m = iso.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/i);
  if (!m) return clean(iso) || null;
  let [, d, h, min] = m.map(x => (x ? +x : 0));
  h += d * 24; h += Math.floor(min / 60); min %= 60;
  if (!h && !min) return null;
  const parts = [];
  if (h) parts.push(`${h} hr${h > 1 ? 's' : ''}`);
  if (min) parts.push(`${min} min${min > 1 ? 's' : ''}`);
  return parts.join(' ');
}

// ---------- JSON-LD ----------

function findRecipe(node) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) { for (const n of node) { const r = findRecipe(n); if (r) return r; } return null; }
  const t = node['@type'];
  if (t === 'Recipe' || (Array.isArray(t) && t.includes('Recipe'))) return node;
  return findRecipe(node['@graph']) || findRecipe(node.mainEntity) || null;
}

function jsonLdRecipe($) {
  let recipe = null;
  $('script[type="application/ld+json"]').each((_, el) => {
    if (recipe) return;
    try { recipe = findRecipe(JSON.parse($(el).text())); } catch { /* malformed block */ }
  });
  return recipe;
}

const imageUrl = (img) => {
  if (!img) return null;
  if (typeof img === 'string') return img;
  if (Array.isArray(img)) return imageUrl(img[0]);
  return img.url || img.contentUrl || null;
};

const authorName = (a) => {
  if (!a) return null;
  if (Array.isArray(a)) return a.map(authorName).filter(Boolean).join(', ') || null;
  if (typeof a === 'string') return clean(a);
  return a.name ? clean(a.name) : null;
};

function pickYield(y) {
  if (y == null) return null;
  const all = (Array.isArray(y) ? y : [y]).map(v => clean(String(v))).filter(Boolean);
  // Prefer the most descriptive form ("11 - 12 muffins" over "11").
  return all.sort((a, b) => b.length - a.length)[0] || null;
}

// Credits / promo lines some sites append to the method.
const JUNK_STEP = /^(photography|styling|food prep(aration)?|creative concept|recipe (by|from)|for more recipes|this recipe (is|was) from|.* is the host of)\b/i;

/** Split a single run-on blob into steps. SBS glues steps as "flour.Combine". */
function splitBlob(text, warnings) {
  let parts = text.split(/\n{1,}|(?<=[.!?)])(?=[A-Z])/).map(clean).filter(Boolean);
  if (parts.length === 1) {
    warnings.push('Method was a single paragraph and could not be split into steps.');
  } else {
    warnings.push(`Method was a single run-on paragraph; split into ${parts.length} steps by sentence boundaries. Check the splits.`);
  }
  return parts;
}

function jsonLdMethod(ins, warnings) {
  if (!ins) return [];
  if (typeof ins === 'string') return [{ name: null, steps: splitBlob(ins, warnings) }];
  if (!Array.isArray(ins)) ins = [ins];

  const groups = [];
  let loose = null;
  const pushLoose = (s) => { if (!loose) { loose = { name: null, steps: [] }; groups.push(loose); } loose.steps.push(s); };

  for (const item of ins) {
    if (typeof item === 'string') pushLoose(clean(item));
    else if (item['@type'] === 'HowToSection') {
      loose = null;
      const sub = jsonLdMethod(item.itemListElement, warnings).flatMap(g => g.steps);
      groups.push({ name: clean(item.name) || null, steps: sub });
    } else pushLoose(clean(item.text || item.name || ''));
  }
  // One string containing the whole method.
  if (groups.length === 1 && groups[0].steps.length === 1 && groups[0].steps[0].length > 300) {
    groups[0].steps = splitBlob(groups[0].steps[0], warnings);
  }
  return groups;
}

// ---------- WP Recipe Maker HTML ----------

function wprm($, warnings) {
  const root = $('.wprm-recipe-container').first().length ? $('.wprm-recipe-container').first()
    : $('.wprm-recipe').first().length ? $('.wprm-recipe').first() : null;
  if (!root || !root.find('.wprm-recipe-ingredient').length) return null;

  const text = (el) => clean($(el).text());

  const ingredients = [];
  root.find('.wprm-recipe-ingredient-group').each((_, g) => {
    const items = [];
    $(g).find('.wprm-recipe-ingredient').each((_, i) => {
      // Amounts shown in two unit systems ("1 large" + "(40 g)") are taken as written: "1 large (40 g)".
      const systems = $(i).find('.wprm-recipe-ingredient-unit-system');
      const amount = systems.length
        ? systems.map((_, s) => text($(s))).get().filter(Boolean).join(' ')
        : [text($(i).find('.wprm-recipe-ingredient-amount')), text($(i).find('.wprm-recipe-ingredient-unit'))]
          .filter(Boolean).join(' ');
      const name = text($(i).find('.wprm-recipe-ingredient-name'));
      let note = text($(i).find('.wprm-recipe-ingredient-notes'));
      note = note.replace(/^,\s*/, '').replace(/\)\(/g, ') (');
      if (!name && !amount) return;
      items.push({ amount: amount || null, name, note: note || null });
    });
    if (items.length) ingredients.push({ name: text($(g).find('.wprm-recipe-group-name')).replace(/:$/, '') || null, items });
  });

  const method = [];
  root.find('.wprm-recipe-instruction-group').each((_, g) => {
    const steps = [];
    $(g).find('.wprm-recipe-instruction').each((_, s) => {
      const t = text($(s).find('.wprm-recipe-instruction-text').length ? $(s).find('.wprm-recipe-instruction-text') : s);
      if (t) steps.push(t);
    });
    if (steps.length) method.push({ name: text($(g).find('.wprm-recipe-group-name')).replace(/:$/, '') || null, steps });
  });

  // Notes: one entry per block element; fall back to splitting "1. … 2. …".
  const notes = [];
  const notesEl = root.find('.wprm-recipe-notes').first();
  // Note blocks: paragraphs, list items, headings, and the display:block spans RecipeTin Eats uses.
  const BLOCK = 'p, li, h3, h4, span[style*="block"]';
  notesEl.find(BLOCK).each((_, n) => {
    if ($(n).find(BLOCK).length) return; // only leaf blocks
    if ($(n).parent().closest(BLOCK).length) return; // not inside another block
    const t = text(n);
    if (!t || (!/\s/.test(t) && /[/…]/.test(t))) return; // empty, or a bare (truncated) link
    notes.push(t);
  });
  if (!notes.length && text(notesEl)) {
    notes.push(...text(notesEl).split(/\s(?=\d{1,2}\.\s)/).map(clean).filter(Boolean));
  }

  const img = root.find('.wprm-recipe-image img').first();
  return {
    title: text(root.find('.wprm-recipe-name').first()) || null,
    image: (img.attr('data-lazy-src') || img.attr('src') || '').replace(/\?resize=.*$/, '') || null,
    yield: [text(root.find('.wprm-recipe-servings').first()), text(root.find('.wprm-recipe-servings-unit').first())]
      .filter(Boolean).join(' ') || null,
    ingredients, method, notes,
  };
}

// ---------- main ----------

// og:site_name, else the last part of the page title ("Marble Cake | Recipe Of The Year"), else the domain.
const siteName = ($, url) => {
  const og = clean($('meta[property="og:site_name"]').attr('content'));
  if (og) return og;
  const parts = clean($('title').first().text()).split(/\s+[|–—]\s+/);
  if (parts.length > 1 && parts.at(-1).length <= 40) return parts.at(-1);
  return url ? new URL(url).hostname.replace(/^www\./, '') : null;
};

/**
 * @param {string} html
 * @param {string|null} url  page URL (null for local files; the page's canonical URL is used if present)
 */
export function extract(html, url = null) {
  const $ = cheerio.load(html);
  const warnings = [];
  url = url || $('link[rel="canonical"]').attr('href') || $('meta[property="og:url"]').attr('content') || null;

  const ld = jsonLdRecipe($);
  const wp = wprm($, warnings);
  if (!ld && !wp) {
    throw new Error('No recipe data found on this page (no schema.org Recipe JSON-LD or WP Recipe Maker markup). Use the /print-recipe skill so Claude can read the page and write the recipe.json.');
  }

  const recipe = {
    title: clean(ld?.name) || wp?.title || clean($('meta[property="og:title"]').attr('content')) || null,
    description: clean(ld?.description) || null,
    image: imageUrl(ld?.image) || wp?.image || $('meta[property="og:image"]').attr('content') || null,
    source: { url, site: siteName($, url), author: authorName(ld?.author) },
    yield: pickYield(ld?.recipeYield) || wp?.yield || null,
    times: {
      prep: duration(ld?.prepTime),
      cook: duration(ld?.cookTime),
      total: duration(ld?.totalTime),
    },
    ingredients: [],
    method: [],
    notes: [],
    warnings,
    extractedWith: [],
  };

  if (wp) {
    recipe.ingredients = wp.ingredients;
    recipe.method = wp.method;
    recipe.notes = wp.notes;
    recipe.extractedWith.push('wprm-html');
  }
  if (ld) {
    recipe.extractedWith.push('json-ld');
    if (!recipe.ingredients.length) {
      recipe.ingredients = [{ name: null, items: (ld.recipeIngredient || ld.ingredients || []).map(t => ({ text: clean(t) })).filter(i => i.text) }];
    }
    if (!recipe.method.length) recipe.method = jsonLdMethod(ld.recipeInstructions, warnings);
  }

  // Drop credit/promo junk from the method.
  for (const g of recipe.method) {
    const before = g.steps.length;
    g.steps = g.steps.filter(s => !JUNK_STEP.test(s));
    if (g.steps.length < before) warnings.push(`Removed ${before - g.steps.length} credit/promo line(s) from the method.`);
  }
  recipe.method = recipe.method.filter(g => g.steps.length);

  // Sanity checks.
  const nIng = recipe.ingredients.reduce((n, g) => n + g.items.length, 0);
  const nSteps = recipe.method.reduce((n, g) => n + g.steps.length, 0);
  if (!recipe.title) warnings.push('No title found.');
  if (!recipe.image) warnings.push('No image found.');
  if (!nIng) warnings.push('No ingredients found.');
  if (!nSteps) warnings.push('No method steps found.');
  if (ld && wp && ld.recipeIngredient && Math.abs(ld.recipeIngredient.length - nIng) > 0) {
    warnings.push(`Ingredient count differs between JSON-LD (${ld.recipeIngredient.length}) and page HTML (${nIng}); used HTML.`);
  }
  return recipe;
}

/** Plain-text form of one ingredient (for counting/verification). */
export const ingredientText = (i) => i.text ?? [i.amount, i.name].filter(Boolean).join(' ') + (i.note ? `, ${i.note}` : '');
