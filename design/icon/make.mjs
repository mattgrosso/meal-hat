// Meal Hat's icon (2026-12-16, the revamp). Flat shapes, one file: every
// size the app, the Home Screen, the iOS shell and the kitchen tablet need is
// rendered from icon.svg here.  node design/icon/make.mjs [preview]
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('../../node_modules/playwright');
const here = new URL('.', import.meta.url).pathname;

// A chef's toque in white with a red band, on Meal Hat's navy. bg=false draws the hat alone (the header's icon).
export function svg ({ bg = '#274C77', hat = '#FFFFFF', band = '#E63946', shadow = '#1B3A5E', withBg = true, size = 1024 } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="${size}" height="${size}">
  ${withBg ? `<rect width="1024" height="1024" fill="${bg}"/>` : ''}
  <g transform="translate(512 510) scale(1.12) translate(-512 -510)">
    <circle cx="368" cy="468" r="142" fill="${hat}"/>
    <circle cx="656" cy="468" r="142" fill="${hat}"/>
    <circle cx="512" cy="398" r="172" fill="${hat}"/>
    <rect x="322" y="460" width="380" height="250" fill="${hat}"/>
    <rect x="322" y="676" width="380" height="118" rx="10" fill="${band}"/>
  </g>
</svg>`;
}

const variants = {
  navy: svg({}),
  yellow: svg({ bg: '#F7C52B', hat: '#FFFFFF', band: '#274C77', shadow: '#8A6A00' }),
  red: svg({ bg: '#E63946', hat: '#FFFFFF', band: '#274C77', shadow: '#7A1520' }),
  white: svg({ bg: '#FFFFFF', hat: '#274C77', band: '#E63946', shadow: '#000000' })
};

async function render (page, markup, size, out) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${markup.replace('width="1024" height="1024"', `width="${size}" height="${size}"`)}</body></html>`);
  await page.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}

const browser = await chromium.launch();
const page = await browser.newPage();
if (process.argv[2] === 'preview') {
  for (const [name, markup] of Object.entries(variants)) await render(page, markup, 512, `${here}preview-${name}.png`);
  // A contact sheet: each one big, as a Home Screen tile (rounded), and tiny.
  const tiles = Object.entries(variants).map(([name, markup]) => `<figure style="margin:0 28px;text-align:center;font:600 22px -apple-system">
    <div style="width:240px;height:240px;border-radius:54px;overflow:hidden">${markup.replace('width="1024" height="1024"', 'width="240" height="240"')}</div>
    <div style="display:flex;gap:16px;justify-content:center;align-items:end;margin-top:16px">
      <div style="width:60px;height:60px;border-radius:14px;overflow:hidden">${markup.replace('width="1024" height="1024"', 'width="60" height="60"')}</div>
      <div style="width:32px;height:32px">${markup.replace('width="1024" height="1024"', 'width="32" height="32"')}</div>
      <div style="width:16px;height:16px">${markup.replace('width="1024" height="1024"', 'width="16" height="16"')}</div>
    </div><figcaption style="margin-top:10px">${name}</figcaption></figure>`).join('');
  await page.setViewportSize({ width: 1260, height: 440 });
  await page.setContent(`<html><body style="margin:0;padding:40px 10px;background:#ddd;display:flex">${tiles}</body></html>`);
  await page.screenshot({ path: `${here}contact-sheet.png` });
  console.log('preview written');
} else {
  const root = new URL('../../', import.meta.url).pathname;
  fs.writeFileSync(`${here}icon.svg`, variants.navy);
  const sizes = {
    'public/img/icons/android-chrome-192x192.png': 192, 'public/img/icons/android-chrome-512x512.png': 512,
    'public/img/icons/android-chrome-maskable-192x192.png': 192, 'public/img/icons/android-chrome-maskable-512x512.png': 512,
    'public/img/icons/apple-touch-icon.png': 180, 'public/img/icons/apple-touch-icon-180x180.png': 180, 'public/img/icons/apple-touch-icon-152x152.png': 152,
    'public/img/icons/apple-touch-icon-120x120.png': 120, 'public/img/icons/apple-touch-icon-76x76.png': 76, 'public/img/icons/apple-touch-icon-60x60.png': 60,
    'public/img/icons/msapplication-icon-144x144.png': 144, 'public/img/icons/mstile-150x150.png': 150,
    'public/img/icons/favicon-32x32.png': 32, 'public/img/icons/favicon-16x16.png': 16
  };
  for (const [file, size] of Object.entries(sizes)) await render(page, variants.navy, size, `${root}${file}`);
  // The header sits on the same navy, so its icon is the hat alone.
  await render(page, svg({ withBg: false }), 192, `${root}src/assets/icon.png`);
  await render(page, variants.navy, 1024, `${here}icon-1024.png`);
  console.log(`wrote ${Object.keys(sizes).length + 2} images`);
}
await browser.close();
