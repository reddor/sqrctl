// Re-render the vector source when updating the app icon.
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const directory = path.resolve(__dirname, '../public/icons');
  const svg = await fs.readFile(path.join(directory, 'icon.svg'), 'utf8');
  const browser = await chromium.launch({ executablePath: process.env.SQRCTL_BROWSER || undefined });
  try {
    const page = await browser.newPage();
    await page.setContent(`<style>html,body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${svg}`);
    for (const [size, file] of [[192, 'icon-192.png'], [512, 'icon-512.png'], [180, 'apple-touch-icon.png']]) {
      await page.setViewportSize({ width: size, height: size });
      await page.screenshot({ path: path.join(directory, file), omitBackground: false });
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
