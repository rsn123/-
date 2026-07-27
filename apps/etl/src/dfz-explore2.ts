/** Изследване стъпка 2: какво връща справката след „Покажи" (структура на резултата). */
import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ locale: 'bg-BG' });
  const page = await context.newPage();
  await page.goto('https://seu.dfz.bg/seu/f?p=727:8110', { waitUntil: 'networkidle', timeout: 120_000 });

  await page.selectOption('#P8110_FORYEAR', { label: '2025' });
  await page.waitForTimeout(1500);
  await page.selectOption('#P8110_OBLAST', { label: 'Габрово' });
  await page.waitForTimeout(2500); // каскадният селект за община се пълни с ajax
  const obshtini = await page.locator('#P8110_OBSHTINA option').allTextContents();
  console.log('общини:', obshtini.join(' | '));
  if (obshtini.length > 1) {
    await page.selectOption('#P8110_OBSHTINA', { index: 1 });
  }
  await page.click('button:has-text("Покажи")');
  await page.waitForLoadState('networkidle', { timeout: 120_000 }).catch(() => {});
  await page.waitForTimeout(3000);

  // таблици с резултати — взимаме тази с най-много редове с данни
  let best: { headers: string[]; rows: string[][] } | null = null;
  for (const t of await page.locator('table').all()) {
    const headers = (await t.locator('th').allTextContents()).map((h) => h.trim()).filter(Boolean);
    const trs = await t.locator('tr').all();
    const rows: string[][] = [];
    for (const r of trs) {
      const cells = (await r.locator('td').allTextContents()).map((c) => c.trim());
      if (cells.filter(Boolean).length >= 3) rows.push(cells);
    }
    if (!best || rows.length > best.rows.length) best = { headers, rows };
  }
  if (best) {
    console.log('HEADERS:', best.headers.join(' | '));
    console.log('data rows:', best.rows.length);
    for (const r of best.rows.slice(0, 3)) console.log('  ROW:', r.join(' | '));
  }
  // пагинация — всички кандидати
  const pagTxt = await page.locator('span.fielddata, .pagination, .t-Report-paginationText').allTextContents();
  console.log('pagination text:', pagTxt.filter((s) => s.trim()).join(' / '));
  for (const a of await page.locator('a').all()) {
    const href = (await a.getAttribute('href')) ?? '';
    const txt = ((await a.textContent()) ?? '').trim();
    if (/pgR_min_row|Next|Следваща|напред|&gt;/i.test(href + txt)) console.log('pag link:', txt, '=>', href.slice(0, 120));
  }
  // има ли download линк след резултата
  for (const a of await page.locator('a').all()) {
    const href = await a.getAttribute('href');
    if (href && /csv|download|export/i.test(href)) console.log('export link:', href.slice(0, 140));
  }
} finally {
  await browser.close();
}
