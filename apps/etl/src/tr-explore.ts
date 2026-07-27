/** Изследване на ЕПЗЕУ (portal.registryagency.bg): кои JSON API-та ползва SPA-то при справка по ЕИК. */
import { chromium } from 'playwright';

const EIK = process.argv[2] ?? '131468980'; // А1 България ЕАД

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ locale: 'bg-BG' });
  const page = await context.newPage();
  const apiCalls: string[] = [];
  page.on('response', async (resp) => {
    const url = resp.url();
    const ct = resp.headers()['content-type'] ?? '';
    if (/api|json/i.test(url) || ct.includes('json')) {
      let preview = '';
      try { preview = (await resp.text()).slice(0, 200); } catch {}
      apiCalls.push(`${resp.status()} ${url}\n    ${preview.replace(/\s+/g, ' ')}`);
    }
  });

  await page.goto('https://portal.registryagency.bg/CR/Reports/VerificationPersonOrg', {
    waitUntil: 'networkidle',
    timeout: 120_000,
  });
  await page.waitForTimeout(3000);
  // попълваме ЕИК и търсим
  const input = page.locator('input[type="text"], input[type="search"]').first();
  await input.fill(EIK);
  await page.waitForTimeout(500);
  const searchBtn = page.locator('button, input[type=submit]').filter({ hasText: /Търс/i }).first();
  if (await searchBtn.isVisible().catch(() => false)) {
    await searchBtn.click();
  } else {
    await input.press('Enter');
  }
  await page.waitForTimeout(8000);
  // клик върху първия резултат, ако има списък
  const link = page.locator('a').filter({ hasText: new RegExp(EIK) }).first();
  if (await link.isVisible().catch(() => false)) {
    await link.click().catch(() => {});
    await page.waitForTimeout(8000);
  }
  console.log('=== BODY SNIPPET ===');
  console.log(((await page.textContent('body')) ?? '').replace(/\s+/g, ' ').slice(0, 600));
  console.log('=== API CALLS ===');
  apiCalls.forEach((c) => console.log(c, '\n'));
  console.log('page url:', page.url());
} finally {
  await browser.close();
}
