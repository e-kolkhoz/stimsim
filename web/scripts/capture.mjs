import { chromium } from 'playwright-core';

const baseUrl = process.env.URL || 'http://127.0.0.1:5174';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
const logs = [];
page.on('console', (m) => { const t = `${m.type()}: ${m.text()}`; if (!t.includes('vite') && !t.includes('React DevTools')) logs.push(t); });
page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__stimsim?.getState().status === 'готово', null, { timeout: 25000 });
await page.waitForTimeout(1200);
await page.screenshot({ path: '../build/screens/tdcs_ns_dc_signed.png' });

await page.evaluate(() => {
  const s = window.__stimsim.getState();
  s.setDisplay({ component: 'dc_abs' });
  s.setSlice('z', { enabled: true, offset: 0 });
});
await page.waitForTimeout(1200);
await page.getByRole('button', { name: 'сверху' }).click();
await page.waitForTimeout(700);
await page.screenshot({ path: '../build/screens/tdcs_dc_abs_slice_z.png' });

await page.evaluate(() => {
  const s = window.__stimsim.getState();
  const m = structuredClone(s.montage);
  m.mode = 'hf_trns';
  m.current_unit = 'rms';
  m.current_mA = 1;
  m.electrodes[0] = { ...m.electrodes[0], shape: 'rect', w_mm: 25, h_mm: 50, rot_deg: 90 };
  s.setSlice('z', { enabled: false });
  s.setMontage(m);
  s.setDisplay({ component: 'ac', acMetric: 'rms' });
});
await page.getByRole('button', { name: 'спереди' }).click();
await page.waitForTimeout(3500);
await page.waitForFunction(() => window.__stimsim?.getState().status === 'готово', null, { timeout: 20000 });
await page.waitForTimeout(800);
await page.screenshot({ path: '../build/screens/hftrns_ac_rms_rect.png' });
console.log('STATUS=', await page.locator('.statusbar').innerText());
console.log('LOGS\n' + logs.join('\n'));
await browser.close();
