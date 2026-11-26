import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire('/Users/user/.local/playwright-mcp/package.json');
const { chromium } = require('playwright');
const pixelmatch = require('pixelmatch').default || require('pixelmatch');
const { PNG } = require('pngjs');

const OUT_DIR = '/Users/user/Documents/2026antigravity/workflow-pilot/qa-design';
const ASSETS_DIR = path.join(OUT_DIR, 'assets');
const PREVIEW_URL = 'http://127.0.0.1:8765/';

const VIEWPORTS = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1280x800', width: 1280, height: 800 },
  { name: '393x852', width: 393, height: 852 },
];

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const summary = {
  generatedAt: new Date().toISOString(),
  mode: 'Visual & Layout QA Only (No axe-core, No 44px hotspot)',
  url: PREVIEW_URL,
  breakpoints: {},
  pixelDiff: null,
};

try {
  for (const vp of VIEWPORTS) {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    const page = await context.newPage();

    const failedRequests = [];
    page.on('response', (res) => {
      if (res.status() >= 400) failedRequests.push({ url: res.url(), status: res.status() });
    });

    await page.goto(PREVIEW_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('.login-card', { timeout: 15000 });
    await page.waitForTimeout(800);

    await page.screenshot({ path: path.join(ASSETS_DIR, `visual-qa-${vp.name}.png`) });

    const layoutAudit = await page.evaluate(() => {
      const box = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          x: Math.round(r.left * 100) / 100,
          y: Math.round(r.top * 100) / 100,
          w: Math.round(r.width * 100) / 100,
          h: Math.round(r.height * 100) / 100,
          cy: Math.round((r.top + r.height / 2) * 100) / 100,
        };
      };

      const shells = Array.from(document.querySelectorAll('.input-shell')).map(box);
      const icons = Array.from(document.querySelectorAll('.input-leading-icon')).map(box);
      const saves = Array.from(document.querySelectorAll('.save-check')).map(box);
      const eye = box(document.getElementById('eyeToggle'));
      const card = box(document.querySelector('.login-card'));
      const btn = box(document.getElementById('submitBtn'));
      const langWrap = box(document.querySelector('.lang-wrap'));
      const langLabel = box(document.querySelector('.lang-label'));
      const imgs = Array.from(document.querySelectorAll('img')).map((img) => ({
        src: img.getAttribute('src'),
        ok: img.complete && img.naturalWidth > 0,
      }));

      const alignChecks = [
        {
          name: '帳號欄 ↔ 儲存垂直置中',
          offsetY: shells[0] && saves[0] ? Math.round(Math.abs(shells[0].cy - saves[0].cy) * 100) / 100 : null,
          gapX: shells[0] && saves[0] ? Math.round((saves[0].x - (shells[0].x + shells[0].w)) * 100) / 100 : null,
        },
        {
          name: '密碼欄 ↔ 儲存垂直置中',
          offsetY: shells[1] && saves[1] ? Math.round(Math.abs(shells[1].cy - saves[1].cy) * 100) / 100 : null,
          gapX: shells[1] && saves[1] ? Math.round((saves[1].x - (shells[1].x + shells[1].w)) * 100) / 100 : null,
        },
        {
          name: '帳號 Icon 垂直置中',
          offsetY: shells[0] && icons[0] ? Math.round(Math.abs(shells[0].cy - icons[0].cy) * 100) / 100 : null,
        },
        {
          name: '密碼鎖頭 Icon 垂直置中',
          offsetY: shells[1] && icons[1] ? Math.round(Math.abs(shells[1].cy - icons[1].cy) * 100) / 100 : null,
        },
        {
          name: '密碼眼睛 Icon 垂直置中',
          offsetY: shells[1] && eye ? Math.round(Math.abs(shells[1].cy - eye.cy) * 100) / 100 : null,
        },
      ];

      return {
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        card,
        btn,
        langSingleLine: langLabel ? langLabel.h <= 28 : false,
        brokenImages: imgs.filter((i) => !i.ok).length,
        totalImages: imgs.length,
        alignChecks,
      };
    });

    summary.breakpoints[vp.name] = {
      ...layoutAudit,
      failedRequests: failedRequests.length,
    };
    await context.close();
  }

  // Pixelmatch 1440x900 against Figma 7385:42
  const figmaImg = PNG.sync.read(fs.readFileSync(path.join(ASSETS_DIR, 'figma-opt-1440.png')));
  const webImg = PNG.sync.read(fs.readFileSync(path.join(ASSETS_DIR, 'visual-qa-1440x900.png')));
  const diff = new PNG({ width: figmaImg.width, height: figmaImg.height });
  const diffPixels = pixelmatch(figmaImg.data, webImg.data, diff.data, figmaImg.width, figmaImg.height, {
    threshold: 0.12,
    alpha: 0.35,
  });
  fs.writeFileSync(path.join(ASSETS_DIR, 'visual-pixelmatch-1440.png'), PNG.sync.write(diff));

  summary.pixelDiff = {
    width: figmaImg.width,
    height: figmaImg.height,
    totalPixels: figmaImg.width * figmaImg.height,
    diffPixels,
    diffPercentage: Number(((diffPixels / (figmaImg.width * figmaImg.height)) * 100).toFixed(2)),
    matchPercentage: Number((100 - (diffPixels / (figmaImg.width * figmaImg.height)) * 100).toFixed(2)),
  };

  fs.writeFileSync(path.join(OUT_DIR, 'visual-qa-results.json'), JSON.stringify(summary, null, 2));
  console.log('VISUAL_QA_DONE:', JSON.stringify({
    diffPct: summary.pixelDiff.diffPercentage,
    matchPct: summary.pixelDiff.matchPercentage,
    overflows: Object.values(summary.breakpoints).map(b => b.overflowX),
    brokenImgs: Object.values(summary.breakpoints).map(b => b.brokenImages),
  }));
} finally {
  await browser.close();
  process.exit(0);
}
