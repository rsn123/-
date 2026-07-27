/** Изследване стъпка 3: как се пагинира ДФЗ справката. */
import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ locale: 'bg-BG' });
  const page = await context.newPage();
  await page.goto('https://seu.dfz.bg/seu/f?p=727:8110', { waitUntil: 'networkidle', timeout: 120_000 });
  await page.selectOption('#P8110_FORYEAR', { label: '2025' });
  await page.waitForTimeout(1000);
  await page.selectOption('#P8110_OBLAST', { label: 'Габрово' });
  await page.waitForTimeout(2500);
  await page.selectOption('#P8110_OBSHTINA', { index: 1 }); // Габрово
  await page.click('button:has-text("Покажи")');
  await page.waitForTimeout(5000);

  const pagHtml = await page.evaluate(() => {
    const nodes = document.querySelectorAll('[class*="pagination"], [class*="Pagination"], .t-Report-pagination, nav');
    return Array.from(nodes).map((n) => (n as HTMLElement).outerHTML.slice(0, 600));
  });
  console.log('PAGINATION HTML:');
  pagHtml.forEach((h) => console.log(h, '\n---'));

  const jsLinks = await page.evaluate(() =>
    Array.from(document.querySelectorAll('a[href*="javascript"], button[onclick], a[onclick]'))
      .map((a) => `${(a.textContent ?? '').trim().slice(0, 30)} :: ${(a.getAttribute('href') ?? a.getAttribute('onclick') ?? '').slice(0, 140)}`)
      .filter((s) => /pag|pgR|next|widget/i.test(s))
      .slice(0, 10),
  );
  console.log('JS LINKS:', jsLinks.join('\n'));
} finally {
  await browser.close();
}
