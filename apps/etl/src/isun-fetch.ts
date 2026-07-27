/**
 * Тегли XML експорта на проекти от публичния модул на ИСУН (2020.eufunds.bg /
 * 2027.eufunds.bg). Сайтът е зад F5 bot-защита (JS предизвикателство), затова
 * се минава през истински Chromium (Playwright): зареждаме страницата с
 * търсенето, изчакваме TSPD бисквитките и после викаме експорта в същия контекст.
 *
 * Употреба: npx tsx src/isun-fetch.ts <изходен-файл.xml> [base]
 *   base: 2020 (подразбиране) или 2027
 */
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const outPath = process.argv[2] ?? 'isun-projects.xml';
const base = process.argv[3] === '2027' ? 'https://2027.eufunds.bg' : 'https://2020.eufunds.bg';

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
    locale: 'bg-BG',
  });
  const page = await context.newPage();
  console.log(`Зареждам ${base}/bg/0/0/Project/Search ...`);
  await page.goto(`${base}/bg/0/0/Project/Search?ShowRes=True`, {
    waitUntil: 'domcontentloaded',
    timeout: 120_000,
  });
  // изчакваме евентуалния TSPD redirect/челлендж да се отработи
  await page.waitForLoadState('networkidle', { timeout: 120_000 }).catch(() => {});
  const title = await page.title();
  console.log(`Страница: "${title}"`);

  console.log('Тегля ExportToXml през браузъра (може да отнеме минути)...');
  // навигацията към export URL-а тригерира download; goto хвърля — очаквано
  const downloadPromise = page.waitForEvent('download', { timeout: 600_000 });
  page.goto(`${base}/bg/0/0/Project/ExportToXml?ShowRes=True`, { timeout: 600_000 }).catch(() => {});
  const download = await downloadPromise;
  await download.saveAs(outPath);
  const { statSync } = await import('node:fs');
  console.log(`Записан: ${outPath} (${(statSync(outPath).size / 1e6).toFixed(1)} MB)`);
} finally {
  await browser.close();
}
