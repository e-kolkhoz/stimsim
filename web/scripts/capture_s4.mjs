import { chromium } from 'playwright-core';

const baseUrl = process.env.URL || 'http://127.0.0.1:5174';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
const logs = [];
page.on('console', (m) => { const t = `${m.type()}: ${m.text()}`; if (!t.includes('vite') && !t.includes('React DevTools')) logs.push(t); });
page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
page.on('response', (r) => { if (r.status() >= 400) logs.push(`http${r.status()}: ${r.url()}`); });

async function waitReady(timeout = 120000) {
  await page.waitForFunction(() => window.__stimsim?.getState().status === 'готово', null, { timeout });
  await page.waitForTimeout(700);
}
async function montage(a, b, shape2 = 'circle') {
  await page.evaluate(([a, b, shape2]) => {
    const s = window.__stimsim.getState();
    const m = structuredClone(s.montage);
    m.mode = 'tdcs'; m.current_mA = 1; m.polarity_swapped = false;
    m.electrodes[0] = { ...m.electrodes[0], landmark: a, shape: 'circle', d_mm: 32, rot_deg: 0, contact: 'sponge' };
    m.electrodes[1] = { ...m.electrodes[1], landmark: b, shape: shape2, d_mm: shape2 === 'circle' ? 20 : undefined, w_mm: shape2 === 'rect' ? 50 : undefined, h_mm: shape2 === 'rect' ? 50 : undefined, rot_deg: 0, contact: 'sponge' };
    s.setMontage(m);
  }, [a, b, shape2]);
  await page.waitForTimeout(650);
  await waitReady();
}

await page.goto(`${baseUrl}/?model=head`, { waitUntil: 'domcontentloaded', timeout: 20000 });
if (await page.getByRole('button', { name: 'Понятно' }).count()) await page.getByRole('button', { name: 'Понятно' }).click({ force: true });
await waitReady(180000);

// 1. F3-Cz, dc_signed, вид слева.
await montage('F3', 'Cz', 'rect');
await page.evaluate(() => {
  const s = window.__stimsim.getState();
  s.setDisplay({ component: 'dc_signed', skinOpacity: 0.25, cortexOpacity: 0.95 });
  s.setSlice('x', { enabled: false }); s.setSlice('y', { enabled: false }); s.setSlice('z', { enabled: false });
  s.set({ roiVisible: {} });
});
await page.getByRole('button', { name: 'слева' }).click({ force: true });
await page.waitForTimeout(700);
await page.screenshot({ path: '../build/screens/s4_1_soff_dc_signed_left.png' });

// 2. F3 - правое плечо, dc_abs спереди, полупрозрачная кожа, ствол и таламус.
await montage('F3', 'shoulder_R', 'circle');
await page.evaluate(() => {
  const s = window.__stimsim.getState();
  s.setDisplay({ component: 'dc_abs', skinOpacity: 0.16, cortexOpacity: 0.16 });
  s.set({ roiVisible: { brainstem: true, thalamus_L: true, thalamus_R: true } });
});
await page.getByRole('button', { name: 'спереди' }).click({ force: true });
await page.waitForTimeout(1000);
await page.screenshot({ path: '../build/screens/s4_2_shoulder_rois.png' });

// 3. F3-Fp2, амигдала и срез Y около -5.
await montage('F3', 'Fp2', 'circle');
await page.evaluate(() => { const s=window.__stimsim.getState(); const m=structuredClone(s.montage); m.mode='hf_trns'; s.setMontage(m); });
await page.waitForTimeout(600); await waitReady();
await page.evaluate(() => {
  const s = window.__stimsim.getState();
  s.setDisplay({ component: 'ac', acMetric: 'rms', skinOpacity: 0.20, cortexOpacity: 0.25 });
  s.set({ roiVisible: { amygdala_L: true, amygdala_R: true } });
  s.setSlice('y', { enabled: true, offset: -5 });
});
await page.getByRole('button', { name: 'слева' }).click({ force: true });
await page.waitForTimeout(1000);
await page.screenshot({ path: '../build/screens/s4_3_f3fp2_trns_slice.png' });

console.log('STATUS=', await page.locator('.statusbar').innerText());
console.log('LOGS\n' + logs.join('\n'));
await browser.close();
