/** Изследване на ДФЗ СЕУ APEX справката: какви полета, бутони и експорти има. */
import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ locale: 'bg-BG' });
  const page = await context.newPage();
  await page.goto('https://seu.dfz.bg/seu/f?p=727:8110', { waitUntil: 'networkidle', timeout: 120_000 });
  console.log('title:', await page.title());
  console.log('url:', page.url());

  // селекти и стойностите им
  for (const sel of await page.locator('select').all()) {
    const id = await sel.getAttribute('id');
    const opts = await sel.locator('option').allTextContents();
    console.log(`select#${id}: ${opts.slice(0, 12).join(' | ')}${opts.length > 12 ? ` … (+${opts.length - 12})` : ''}`);
  }
  // бутони
  for (const b of await page.locator('button, input[type=submit], a.t-Button').all()) {
    const txt = (await b.textContent())?.trim() || (await b.getAttribute('value'));
    if (txt) console.log('button:', txt);
  }
  // линкове за сваляне/експорт
  for (const a of await page.locator('a').all()) {
    const href = await a.getAttribute('href');
    if (href && /csv|download|export/i.test(href)) console.log('export link:', href.slice(0, 120));
  }
} finally {
  await browser.close();
}
