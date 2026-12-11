# Recipe Formatter

Turns a recipe web page into a print-ready page for a **16.5 × 25.5 cm** recipe book. The layout is a vintage card:
a double frame, an italic Fraunces title, Karla body text, a round colour photo, and everything else black and white.

## Install

```bash
git clone <this repo> recipe-formatter && cd recipe-formatter && npm install
```

Needs Node 18+ and Google Chrome or Chromium (set `CHROME_PATH` if it isn't found).

**As a Claude Code skill:** the repo is itself the `/print-recipe` skill (`SKILL.md` sits next to the code). Clone it
into your skills folder instead and it works in any project:

```bash
git clone <this repo> ~/.claude/skills/print-recipe && (cd ~/.claude/skills/print-recipe && npm install)
```

## Use it

```bash
node bin/recipe.js https://www.recipetineats.com/brown-sugar-apple-muffins/
```

or ask Claude: **`/print-recipe <url>`**. The skill runs the same command, checks the text against the original
page, and offers to condense long recipes (it always asks first).

Output goes in `recipes/<recipe-name>/`:

| File | What it is |
|---|---|
| `<name>.a4.pdf` | **The one to print.** A4, one recipe page per sheet, with crop marks. Print at **100% / Actual size**. |
| `<name>.pdf` | The exact 16.5 × 25.5 cm pages, for printing on pre-cut paper or for sharing. |
| `<name>.png`, `-p2.png` … | 300 dpi image of each page. |
| `recipe.json` | Exactly what was printed. Edit it and run `node bin/recipe.js recipes/<name>/recipe.json` to re-render. |

**Cutting:** trim 22.5 mm off the left and right of the A4 and 21 mm off the top and bottom, using the crop marks at
the corners. The frame sits 3 mm inside the cut line, so a slightly crooked cut won't show.

### Options

```
--size <pt>      standard body size (default 9; may shrink to 8.5 to avoid an extra page)
--out <dir>      output folder (default recipes/)
--theme <spec>   e.g. vintage-karla+frame-wide (see themes/ and themes/mods/)
--extract-only   print the extracted recipe JSON and stop
--json           machine-readable summary (used by the skill)
```

### Sites that block scripts

Some sites (Allrecipes, Serious Eats, Simply Recipes, Tesco, …) refuse automated requests, and the tool respects that
(exit code 2). Open the recipe in your browser, **save the page** (Ctrl+S), and run the tool on the saved `.html`.
Sites with no structured recipe data (exit code 3, e.g. Donna Hay) need `/print-recipe`, where Claude reads the page and writes `recipe.json`.

## Example

[`examples/pancakes.json`](examples/pancakes.json) is a recipe written for this repo. You can also write your own
`recipe.json` by hand, with a local photo next to it:

```bash
node bin/recipe.js examples/pancakes.json
```

<img src="examples/pancakes-page.png" alt="Printed page for Fluffy Pancakes with Berries" width="420">

The printable A4 version with crop marks is [`examples/pancakes.a4.pdf`](examples/pancakes.a4.pdf).

Photo: [Pancakes with Berries](https://commons.wikimedia.org/wiki/File:Pancakes_with_Berries_(Unsplash).jpg) by Herson
Rodriguez, CC0 (public domain), via Wikimedia Commons.

## How it works

1. **Extract** (`lib/extract.js`): reads schema.org Recipe JSON-LD, preferring WP Recipe Maker's HTML where present
   (cleaner text, ingredient groups, notes). Text is kept verbatim. Run-on methods are split, credits are removed, and
   anything doubtful is reported in `warnings`.
2. **Lay out** (`lib/layout.js` + `themes/`): one HTML structure, styled by CSS.
3. **Fit** (`fitInPage`, runs in Chrome): body text 9pt, shrinking to 8.5pt if that keeps it to one page. At each size,
   long ingredient lists (8+ lines) try 3 columns before the text gets smaller, and text size wins over photo size
   (the photo drops to its minimum before the text shrinks further, then grows back into spare room). Otherwise the
   recipe flows onto continuation pages: a slim "continued" header, step numbers carry on, and nothing is cut mid-line.
   The site's own notes and a blank "Notes" space only fill spare room on the last page. If a last page would be under
   30% full, 8.5pt is tried to save the page. Multi-page recipes always use 3 ingredient columns.
4. **Render** (`lib/render.js`): headless Chrome prints straight to PDF with a CSS page size, with no print dialog, so
   the size is exact.

## Licence

Apache 2.0, see [LICENSE](LICENSE). Fonts are installed from npm under their own licences (SIL Open Font License).
Recipes you print belong to their authors: keep them for personal use.
