/**
 * Ingest на изплатени земеделски субсидии от публичната справка на ДФЗ СЕУ
 * (seu.dfz.bg, Oracle APEX, финансови години 2024 и 2025).
 *
 * Справката няма API/експорт, затова се обхожда с Chromium (Playwright):
 * година × област → „Покажи" → пагинация 50/страница. Взимаме редовете
 * „ОБЩО" (сума на бенефициент за годината); детайлите по интервенции са
 * видими в първоизточника.
 *
 * Бенефициентите нямат публичен ЕИК в справката: фирмите се съпоставят по
 * нормализирано име; физическите лица се записват като „Име (общ. X)", за да
 * не се сливат съименници от различни общини.
 *
 * Прогрес: ingest_days със source='dfz-<година>' и day=<година>-01-<обл.№>.
 * Употреба: npx tsx src/dfz.ts [--year 2025]  (без аргумент: 2024 и 2025)
 */
import { chromium, type Page } from 'playwright';
import { sql } from '@banan/db';
import { normalizeName, parseBgDate } from './lib.ts';

const BGN_PER_EUR = 1.95583;
const URL = 'https://seu.dfz.bg/seu/f?p=727:8110';
const yearArg = process.argv.includes('--year') ? process.argv[process.argv.indexOf('--year') + 1] : null;
const YEARS = yearArg ? [yearArg] : ['2024', '2025'];

const COMPANY_RE = /\b(ЕООД|ООД|АД|ЕАД|ЕТ|КООПЕРАЦИЯ|СДРУЖЕНИЕ|ЗП|ДЗЗД|ФОНДАЦИЯ|ОБЩИНА|ЧИТАЛИЩЕ)\b/i;

const entityCache = new Map<string, number>();
async function upsertByName(name: string, kind: string): Promise<number> {
  const norm = normalizeName(name);
  const hit = entityCache.get(norm);
  if (hit !== undefined) return hit;
  const found = await sql`SELECT id FROM entities WHERE eik IS NULL AND name_normalized = ${norm} LIMIT 1`;
  const rows = found.length
    ? found
    : await sql`INSERT INTO entities (eik, name, name_normalized, kind) VALUES (NULL, ${name}, ${norm}, ${kind}) RETURNING id`;
  const id = rows[0].id as number;
  entityCache.set(norm, id);
  return id;
}

const payerId = await upsertByName('Държавен фонд „Земеделие"', 'institution');

/** Чете таблицата, преживявайки APEX навигации („Execution context was destroyed"). */
async function readTable(page: Page): Promise<string[][]> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await page.evaluate(() => {
        let best: string[][] = [];
        for (const t of Array.from(document.querySelectorAll('table'))) {
          const rows: string[][] = [];
          for (const tr of Array.from(t.querySelectorAll('tr'))) {
            const cells = Array.from(tr.querySelectorAll('td')).map((td) => (td.textContent ?? '').trim());
            if (cells.filter(Boolean).length >= 3) rows.push(cells);
          }
          if (rows.length > best.length) best = rows;
        }
        return best;
      });
    } catch {
      // страницата навигира под нас — изчакваме я и опитваме пак
      await page.waitForLoadState('domcontentloaded', { timeout: 60_000 }).catch(() => {});
      await page.waitForTimeout(1500);
    }
  }
  return [];
}

async function ingestOblast(page: Page, year: string, oblast: string): Promise<number> {
  // чисто състояние за всяка област — APEX-ът се чупи при поредни селекции
  await page.goto(URL, { waitUntil: 'networkidle', timeout: 120_000 });
  await page.selectOption('#P8110_FORYEAR', { label: year });
  await page.waitForTimeout(800);
  await page.selectOption('#P8110_OBLAST', { label: oblast });
  await page.waitForTimeout(1500);
  await page.click('button:has-text("Покажи")');
  // „Покажи" прави пълна APEX навигация — изчакваме я преди да четем
  await page.waitForLoadState('domcontentloaded', { timeout: 120_000 }).catch(() => {});
  // изчакваме реални резултати (до 60 сек)
  let firstRows: string[][] = [];
  for (let w = 0; w < 60; w++) {
    await page.waitForTimeout(1000);
    firstRows = await readTable(page);
    if (firstRows.length > 2) break;
  }
  if (firstRows.length <= 2) throw new Error(`няма резултати за ${oblast} ${year} (счупено състояние?)`);

  // Групираме по бенефициент през всички страници: редът „ОБЩО" дава сумата,
  // детайлните редове по интервенции дават реалните дати на плащане.
  type Ben = {
    baseName: string;
    obshtina: string;
    oblast: string;
    group: string | null;
    isCompany: boolean;
    total: number | null;
    lastDate: string | null;
  };
  const bens = new Map<string, Ben>();

  let processed = 0;
  let prevFirstRow = '';
  for (let pageNo = 1; pageNo < 400; pageNo++) {
    const rows = await readTable(page);
    prevFirstRow = rows[0]?.join('|') ?? '';
    processed += rows.length;
    for (const r of rows) {
      if (r.length < 18) continue;
      const [name0, name1, group, obl, obshtina, , intervention] = r;
      const isCompany = COMPANY_RE.test(name0) || name1 === '-' || !name1;
      const baseName = [name0, name1].filter((x) => x && x !== '-').join(' ').replace(/\s+/g, ' ').trim();
      if (!baseName) continue;
      const key = `${normalizeName(baseName)}|${normalizeName(obshtina || obl || '')}`;
      let ben = bens.get(key);
      if (!ben) {
        ben = { baseName, obshtina, oblast: obl || oblast, group: null, isCompany, total: null, lastDate: null };
        bens.set(key, ben);
      }
      if (intervention === 'ОБЩО') {
        const total = Number(r[17].replace(/[\s ]/g, ''));
        if (Number.isFinite(total) && total > 0) ben.total = total;
        if (group && group !== '-') ben.group = group;
      } else {
        // детайлен ред: колони 8/9 са начална/крайна дата на плащането
        const d = parseBgDate(r[9]) ?? parseBgDate(r[8]);
        if (d && (!ben.lastDate || d > ben.lastDate)) ben.lastDate = d;
      }
    }
    const next = page.locator('button[title="Next"]').first();
    if (!(await next.isVisible().catch(() => false))) break;
    // до 3 опита за смяна на страницата; ако не се смени — грешка, не тих пропуск
    let changed = false;
    for (let attempt = 0; attempt < 3 && !changed; attempt++) {
      await next.click().catch(() => {});
      for (let w = 0; w < 80; w++) {
        await page.waitForTimeout(250);
        const cur = await readTable(page);
        if (cur.length && (cur[0]?.join('|') ?? '') !== prevFirstRow) { changed = true; break; }
      }
    }
    if (!changed) throw new Error(`пагинацията заби на стр. ${pageNo} (${oblast} ${year})`);
  }
  if (processed === 0) throw new Error(`0 обработени реда за ${oblast} ${year}`);

  // запис в базата: сума от „ОБЩО" + последна реална дата на плащане от детайлите
  let inserted = 0;
  for (const ben of bens.values()) {
    if (ben.total == null) continue;
    const name = ben.isCompany ? ben.baseName : `${ben.baseName} (общ. ${ben.obshtina})`;
    const entityId = await upsertByName(name, ben.isCompany ? 'company' : 'person');
    const sourceRef = `${year}:${normalizeName(ben.baseName)}:${normalizeName(ben.obshtina || ben.oblast || '')}`;
    const res = await sql`
      INSERT INTO money_flows (source, source_ref, payer_entity_id, recipient_entity_id,
        amount, currency, amount_eur, flow_date, flow_type, description, source_url, meta)
      VALUES ('dfz', ${sourceRef}, ${payerId}, ${entityId},
        ${ben.total}, 'BGN', ${Math.round((ben.total / BGN_PER_EUR) * 100) / 100},
        ${ben.lastDate ?? `${year}-06-30`}, 'subsidy',
        ${`Земеделски субсидии за финансова ${year} г.`}, ${URL},
        ${JSON.stringify({ year, oblast: ben.oblast, obshtina: ben.obshtina, group: ben.group, lastPayment: ben.lastDate })})
      ON CONFLICT (source, source_ref) DO UPDATE SET
        amount = EXCLUDED.amount, amount_eur = EXCLUDED.amount_eur,
        flow_date = EXCLUDED.flow_date, meta = EXCLUDED.meta
      RETURNING id`;
    if (res.length) inserted++;
  }
  return inserted;
}

const browser = await chromium.launch({ headless: true });
try {
  let context = await browser.newContext({ locale: 'bg-BG' });
  let page = await context.newPage();
  await page.goto(URL, { waitUntil: 'networkidle', timeout: 120_000 });
  const oblasti = (await page.locator('#P8110_OBLAST option').allTextContents()).map((s) => s.trim()).filter(Boolean);
  console.log(`Области: ${oblasti.length}; години: ${YEARS.join(', ')}`);

  for (const year of YEARS) {
    for (let i = 0; i < oblasti.length; i++) {
      const oblast = oblasti[i];
      const checkDay = `${year}-01-${String(i + 1).padStart(2, '0')}`;
      const done = await sql`
        SELECT 1 FROM ingest_days WHERE source = ${'dfz-' + year} AND day = ${checkDay} AND status = 'done'`;
      if (done.length) continue;
      try {
        const n = await ingestOblast(page, year, oblast);
        await sql`
          INSERT INTO ingest_days (source, day, status, records)
          VALUES (${'dfz-' + year}, ${checkDay}, 'done', ${n})
          ON CONFLICT (source, day) DO UPDATE SET status = 'done', records = ${n}, loaded_at = now()`;
        console.log(`${year} ${oblast}: ${n} бенефициенти`);
      } catch (e) {
        console.error(`${year} ${oblast}: ГРЕШКА ${e}`);
        await sql`
          INSERT INTO ingest_days (source, day, status, records, error)
          VALUES (${'dfz-' + year}, ${checkDay}, 'error', 0, ${String(e).slice(0, 400)})
          ON CONFLICT (source, day) DO UPDATE SET status = 'error', error = EXCLUDED.error, loaded_at = now()`;
        // счупената сесия трови всичко нататък — изцяло нов browser context
        await page.close().catch(() => {});
        await context.close().catch(() => {});
        context = await browser.newContext({ locale: 'bg-BG' });
        page = await context.newPage();
        await page.goto(URL, { waitUntil: 'networkidle', timeout: 120_000 }).catch(() => {});
      }
      await page.waitForTimeout(2000); // учтива пауза между областите
    }
  }
  const [s] = await sql`SELECT count(*)::int AS n, round(sum(amount_eur)/1e6) AS mln FROM money_flows WHERE source = 'dfz'`;
  console.log(`ДФЗ в базата: ${s.n} потока, €${s.mln} млн.`);
} finally {
  await browser.close();
  await sql.end();
}
