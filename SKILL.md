---
name: print-recipe
description: Turn a recipe web page (URL or saved .html) into a print-ready page for the user's 16.5 × 25.5 cm recipe book. It checks the extraction is verbatim, and for multi-page recipes offers to condense, with a recommendation. Use when the user gives a recipe link and wants it printed, formatted or added to their recipe book.
---

# Print a recipe for the recipe book

This skill's folder holds the whole tool: `bin/recipe.js`, `lib/`, `themes/` and a README.md. Below, `$SKILL_DIR` means
that folder (the base directory this skill was loaded from). The layout: vintage frame, Karla body text at 9pt with line spacing 1.30, a colour photo, and everything else black and white.
Recipes that don't fit flow cleanly onto continuation pages.

Arguments: `$ARGUMENTS`: a recipe URL, or a path to a page the user saved from their browser.

## 0. First run only

If `$SKILL_DIR/node_modules` doesn't exist, run `npm install` in `$SKILL_DIR`. The tool also needs Node 18+ and Google
Chrome or Chromium (set `CHROME_PATH` if it isn't found). Output goes to `$SKILL_DIR/recipes/` unless you pass
`--out <dir>`; if the user keeps their recipe book somewhere else, pass that folder.

## 1. Render

```bash
node $SKILL_DIR/bin/recipe.js "$ARGUMENTS" --json
```

Exit codes:
- **0**: the JSON summary holds `title, dir, files, pages, fontSize, lastPageFillPct, warnings`.
- **2, the site blocks scripts (HTTP 402/403)**. Do **not** try to get around it (no browser spoofing, no headless browser, no proxies).
  Ask the user to open the page in their browser, save it (Ctrl+S, "Webpage, HTML only" is enough), and give you the file path. Then rerun with that path.
- **3, no recipe data on the page**: use the fallback in step 4.

## 2. Check the extraction is verbatim

Open `<dir>/recipe.json`, then read the original recipe (WebFetch the URL, or Read the saved file). Compare:
- every ingredient is present, word for word, in the right group ("Wet", "Dry", "For the topping"…)
- every method step is present and complete, in order, with section headings kept
- title, serves, prep/cook/total times
- every item in `warnings`. A "split into N steps" warning means you must check that the step boundaries match the original paragraphs.

If something is wrong, fix `recipe.json` so it matches the original **exactly** (never paraphrase), then rerun on the JSON:
`node $SKILL_DIR/bin/recipe.js <dir>/recipe.json --json`

## 3. Show the result and decide on length

Read the PNG(s) in `files` to look at the page(s) yourself, and check nothing looks broken.

- **1 page**: done.
- **More than 1 page**: multi-page output is fine and clean, so it is the default. Still, look at the recipe and
  **give the user a recommendation** before finishing:
  - *Keep N pages*: right when the recipe is genuinely long or complex (several sub-recipes, many ingredients).
  - *Condense to N−1 pages*: right when the last page is nearly empty (`lastPageFillPct` below about 35) or the method is
    wordy (chatty asides, "see video", "I like to…", tips repeated from the notes). Say roughly how many words would
    need to go, and show 2–3 concrete examples of what you would cut.

  **Ask the user, and never condense without their OK.** If they agree, edit `recipe.json` as follows:
  - ingredients: amounts and names stay **verbatim**. You may only drop chatty notes in brackets.
  - steps: tighten the wording but keep every action, quantity, temperature and time
  - set `"condensed": true`, so the footer says "condensed from the original"

  Then rerun on the JSON and check the page count.

## 4. Fallback: no recipe data on the page (exit 3)

Read the page (WebFetch, or Read the saved file) and write a `recipe.json` yourself, copying text **verbatim**:

```json
{
  "title": "…",
  "image": "https://…/photo.jpg",
  "source": { "url": "https://…", "site": "Site Name", "author": "… or null" },
  "yield": "12 muffins",
  "times": { "prep": "10 mins", "cook": "20 mins", "total": "30 mins" },
  "ingredients": [ { "name": null, "items": [ { "text": "2 cups (300g) plain flour" } ] },
                   { "name": "Topping", "items": [ { "text": "2 tbsp raw sugar" } ] } ],
  "method": [ { "name": null, "steps": [ "Preheat oven to 200C.", "…" ] } ],
  "notes": [ "1. Optional site notes, only printed if there is room" ],
  "warnings": [ "Written by hand from the page because it has no recipe data." ]
}
```

Use any fields you can't find as `null`, or `[]` for lists. Save it as `<output folder>/<slug>.json`, then run
`node $SKILL_DIR/bin/recipe.js <that file> --json` and continue from step 2.

## 5. Report

Tell the user:
- the title, page count and body size, and anything you corrected or that they should know about
- the file to print: `<dir>/<slug>.a4.pdf`. Print it **at 100% / Actual size** on A4, then cut along the crop marks:
  22.5 mm in from the left and right edges, 21 mm in from the top and bottom. That leaves 16.5 × 25.5 cm.
- the other files: `<slug>.pdf` (exact page size) and `<slug>.png` (300 dpi image)
