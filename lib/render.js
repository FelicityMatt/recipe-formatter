// Render an HTML document of one or more `.sheet` elements (each a 165×255mm
// recipe page) into print outputs, using headless Chrome. No print dialog is
// involved, so sizes are exact.
//
//   exact  -> <base>.pdf             one 165×255mm page per sheet, zero margins
//   a4     -> <base>.a4.pdf          one A4 page per sheet, sheet centred, crop marks
//   png    -> <base>.png, <base>-p2.png …   300dpi image of each sheet (1950×3013px)
//   a4png  -> <base>.a4-preview.png  low-res preview of the first A4 page
import puppeteer from 'puppeteer-core';
import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execSync } from 'node:child_process';

export const PAGE_W_MM = 165;
export const PAGE_H_MM = 255;
const A4_W_MM = 210;
const A4_H_MM = 297;
const MM_TO_PX = 96 / 25.4;
const PNG_DPI = 300;

const CHROME = process.env.CHROME_PATH
  || execSync('command -v google-chrome chromium chromium-browser | head -1', { shell: '/bin/sh' }).toString().trim();

const EXACT_CSS = `
  @page { size: ${PAGE_W_MM}mm ${PAGE_H_MM}mm; margin: 0; }
  html, body { margin: 0; padding: 0; background: #fff; }
  .sheet { background-color: #fff; width: ${PAGE_W_MM}mm; height: ${PAGE_H_MM}mm; overflow: hidden;
           break-after: page; }
  .sheet:last-of-type { break-after: auto; }
`;

const offX = (A4_W_MM - PAGE_W_MM) / 2; // 22.5mm
const offY = (A4_H_MM - PAGE_H_MM) / 2; // 21mm
const A4_CSS = `
  @page { size: A4 portrait; margin: 0; }
  html, body { margin: 0; padding: 0; background: #fff; }
  .a4 { position: relative; width: ${A4_W_MM}mm; height: ${A4_H_MM}mm; overflow: hidden; break-after: page; }
  .a4:last-child { break-after: auto; }
  .a4 > .sheet { position: absolute; left: ${offX}mm; top: ${offY}mm; background-color: #fff;
                 width: ${PAGE_W_MM}mm; height: ${PAGE_H_MM}mm; overflow: hidden; }
  .crop { position: absolute; background: #000; }
`;

// Crop marks: short hairlines outside each corner, offset 3mm from the trim edge.
function cropMarksHtml() {
  const len = 8, gap = 3, t = 0.2; // mm
  const L = offX, T = offY, R = offX + PAGE_W_MM, B = offY + PAGE_H_MM;
  const marks = [];
  for (const [x, sx] of [[L, -1], [R, 1]]) {
    for (const [y, sy] of [[T, -1], [B, 1]]) {
      const hx = sx < 0 ? x - gap - len : x + gap;
      marks.push(`<div class="crop" style="left:${hx}mm;top:${y - t / 2}mm;width:${len}mm;height:${t}mm"></div>`);
      const vy = sy < 0 ? y - gap - len : y + gap;
      marks.push(`<div class="crop" style="left:${x - t / 2}mm;top:${vy}mm;width:${t}mm;height:${len}mm"></div>`);
    }
  }
  return marks.join('');
}

export async function withBrowser(fn) {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--font-render-hinting=none'],
  });
  try { return await fn(browser); } finally { await browser.close(); }
}

async function loadInto(page, html, baseUrl, outBase) {
  // Written to disk and opened as a file: a setContent() page may not load
  // file:// stylesheets and fonts. The .html is kept next to the outputs for debugging.
  const withBase = baseUrl ? html.replace('<head>', `<head><base href="${baseUrl}">`) : html;
  const file = resolve(`${outBase}.html`);
  writeFileSync(file, withBase);
  await page.goto(pathToFileURL(file).href, { waitUntil: 'networkidle0' });
  await page.evaluate(() => document.fonts.ready);
}

const setModeCss = (page, css) => page.evaluate((css) => {
  let s = document.getElementById('__mode');
  if (!s) { s = document.createElement('style'); s.id = '__mode'; document.head.appendChild(s); }
  s.textContent = css;
}, css);

/**
 * Render `html` to outputs at `outBase` (path without extension).
 * `beforeRender(page)` runs after load in exact-size mode (e.g. fitting and
 * pagination); whatever it does to the DOM carries into every output.
 */
export async function renderAll(browser, html, outBase, { formats = ['exact', 'a4', 'png'], baseDir, beforeRender } = {}) {
  const baseUrl = baseDir ? pathToFileURL(baseDir.endsWith('/') ? baseDir : baseDir + '/').href : undefined;
  const page = await browser.newPage();
  const result = { files: [] };
  try {
    await page.setViewport({
      width: Math.ceil(PAGE_W_MM * MM_TO_PX),
      height: Math.ceil(PAGE_H_MM * MM_TO_PX),
      deviceScaleFactor: PNG_DPI / 96,
    });
    await loadInto(page, html, baseUrl, outBase);
    await setModeCss(page, EXACT_CSS);
    await page.emulateMediaType('print');
    if (beforeRender) result.fit = await beforeRender(page);

    if (formats.includes('exact')) {
      const f = `${outBase}.pdf`;
      await page.pdf({ path: f, preferCSSPageSize: true, printBackground: true });
      result.files.push(f);
    }
    if (formats.includes('png')) {
      const sheets = await page.$$('.sheet');
      for (const [k, el] of sheets.entries()) {
        const f = k ? `${outBase}-p${k + 1}.png` : `${outBase}.png`;
        await el.screenshot({ path: f });
        result.files.push(f);
      }
    }
    if (formats.includes('a4') || formats.includes('a4png')) {
      await page.evaluate((marks) => {
        for (const sh of document.querySelectorAll('.sheet')) {
          const a4 = document.createElement('div');
          a4.className = 'a4';
          sh.replaceWith(a4);
          a4.appendChild(sh);
          a4.insertAdjacentHTML('beforeend', marks);
        }
      }, cropMarksHtml());
      await setModeCss(page, A4_CSS);
      if (formats.includes('a4')) {
        const f = `${outBase}.a4.pdf`;
        await page.pdf({ path: f, preferCSSPageSize: true, printBackground: true });
        result.files.push(f);
      }
      if (formats.includes('a4png')) {
        await page.setViewport({ width: Math.ceil(A4_W_MM * MM_TO_PX), height: Math.ceil(A4_H_MM * MM_TO_PX), deviceScaleFactor: 1 });
        const f = `${outBase}.a4-preview.png`;
        await (await page.$('.a4')).screenshot({ path: f });
        result.files.push(f);
      }
    }
  } finally {
    await page.close();
  }
  return result;
}
