import { chromium } from 'playwright-core';

const url = process.env.URL || 'http://127.0.0.1:5174';
const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
const logs = [];
page.on('console', (m) => logs.push(`${m.type()}: ${m.text()}`));
page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
page.on('response', (r) => { if (r.status() >= 400) logs.push(`http${r.status()}: ${r.url()}`); });
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
await page.waitForTimeout(8000);
console.log('STATUS=', await page.locator('.statusbar').innerText().catch(() => 'no status'));
console.log('LOGS\n' + logs.join('\n'));
await page.screenshot({ path: process.env.OUT || '../build/screens/smoke.png', fullPage: true });
await browser.close();
