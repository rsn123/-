/** Изследване на ЕПЗЕУ „Отворени данни" страницата на Търговския регистър. */
import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ locale: 'bg-BG' });
  const page = await context.newPage();
  const apiCalls: string[] = [];
  page.on('response', async (resp) => {
    const url = resp.url();
    if (/Api\//i.test(url) && !/nomenclatures|openid|labels/i.test(url)) {
      let preview = '';
      try { preview = (await resp.text()).slice(0, 400); } catch {}
      apiCalls.push(`${resp.status()} ${url}\n    ${preview.replace(/\s+/g, ' ')}`);
    }
  });
  await page.goto('https://portal.registryagency.bg/CR/Reports/OpenData', {
    waitUntil: 'networkidle',
    timeout: 120_000,
  });
  await page.waitForTimeout(6000);
  console.log('=== TEXT ===');
  console.log(((await page.textContent('body')) ?? '').replace(/\s+/g, ' ').slice(0, 1200));
  console.log('=== LINKS ===');
  for (const a of await page.locator('a').all()) {
    const href = await a.getAttribute('href');
    const txt = ((await a.textContent()) ?? '').trim();
    if (href && /zip|xml|csv|json|download|file/i.test(href + txt)) console.log(`${txt} => ${href}`.slice(0, 180));
  }
  console.log('=== API ===');
  apiCalls.slice(0, 10).forEach((c) => console.log(c, '\n'));
} finally {
  await browser.close();
}
