/**
 * Ingest на „Финансови показатели за общините" от Министерство на финансите
 * (data.egov.bg, лиценз CC0): просрочени задължения, задължения и поети
 * ангажименти по община, тримесечно.
 *
 * Особености на източника: имената съдържат латински хомоглифи („БAHCKO"),
 * числата са с десетична ТОЧКА (за разлика от ЕОП), стойностите са в лева.
 *
 * Употреба: npm run minfin -w @banan/etl  (идемпотентен)
 */
import { sql } from '@banan/db';
import { normalizeName } from './lib.ts';

/** Ресурси от data.egov.bg (dataset 980fa747-...): период → uuid. */
const RESOURCES: Array<[string, string]> = [
  ['2025-09-30', '5d0d8512-8aeb-43e2-b8e8-4c6f774d48e4'],
  ['2025-06-30', '0b04f7cb-3568-4379-bed2-3e3c346bde95'],
  ['2025-03-31', 'b99ef3ad-e56e-46a2-bd06-6535b23c70aa'],
  ['2024-12-31', '9e7a0753-5249-49b5-a501-84d94b1549f2'],
  ['2024-09-30', '77c7ad7a-7579-4422-86ec-7ca64d5567fe'],
  ['2024-06-30', 'd19cf3c6-3eb0-4181-a118-1404bc3232e9'],
  ['2024-03-31', 'b1af21e6-67fe-474a-87cd-654e65e09d41'],
  ['2023-12-31', 'c31d1f2c-bf66-4819-acb4-53b33f06eee2'],
  ['2023-09-30', '4a188537-4a02-4ad9-aaba-0586660539cb'],
  ['2022-12-31', 'd538fe1c-d521-418a-a481-ef39e92f7f1b'],
];

const BGN_PER_EUR = 1.95583;

/** Латински хомоглифи → кирилица (експортът на МФ ги смесва). */
const HOMOGLYPHS: Record<string, string> = {
  A: 'А', B: 'В', C: 'С', E: 'Е', H: 'Н', K: 'К', M: 'М', O: 'О', P: 'Р',
  T: 'Т', X: 'Х', Y: 'У', a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', k: 'к',
  m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у', u: 'и', 'İ': 'И',
};
function fixHomoglyphs(s: string): string {
  return s.replace(/[A-Za-zİ]/g, (ch) => HOMOGLYPHS[ch] ?? ch);
}

/** Име на област от CSV → nuts3 код (както е в municipalities). */
const OBLAST_NUTS3: Record<string, string> = {
  'благоевград': 'BLG', 'бургас': 'BGS', 'варна': 'VAR', 'велико търново': 'VTR',
  'видин': 'VID', 'враца': 'VRC', 'габрово': 'GAB', 'добрич': 'DOB',
  'кърджали': 'KRZ', 'кюстендил': 'KNL', 'ловеч': 'LOV', 'монтана': 'MON',
  'пазарджик': 'PAZ', 'перник': 'PER', 'плевен': 'PVN', 'пловдив': 'PDV',
  'разград': 'RAZ', 'русе': 'RSE', 'силистра': 'SLS', 'сливен': 'SLV',
  'смолян': 'SML', 'софия град': 'SOF', 'софия': 'SFO', 'софийска': 'SFO',
  'стара загора': 'SZR', 'търговище': 'TGV', 'хасково': 'HKV', 'шумен': 'SHU',
  'ямбол': 'JAM',
};

/** Община в CSV → каноничното име от картата, където се различават. */
const MUN_ALIASES: Record<string, string> = {
  'столична': 'Столична',
  'столична община': 'Столична',
  'добрич селска': 'Добрич-селска',
  'добричка': 'Добрич-селска',
  'лесичево': 'Лесичово',
  'бобовдол': 'Бобов дол',
};

/** Прост CSV парсер (кавички, запетаи в полета). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); if (row.some((f) => f.trim() !== '')) rows.push(row); }
  return rows;
}

function num(v: string): number | null {
  const n = Number(v.trim());
  return Number.isFinite(n) ? n : null;
}
const toEur = (v: number | null) => (v == null ? null : Math.round((v / BGN_PER_EUR) * 100) / 100);

// кеш: „nuts3|норм.име" → municipality_id
const munCache = new Map<string, number>();
const all = await sql`SELECT id, name_normalized, nuts3 FROM municipalities WHERE nuts4 IS NOT NULL`;
for (const m of all) munCache.set(`${m.nuts3}|${m.name_normalized}`, m.id as number);

let totalRows = 0;
let unmatched = new Set<string>();

for (const [period, uuid] of RESOURCES) {
  const url = `https://data.egov.bg/resource/download/${uuid}/csv`;
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) { console.error(`${period}: HTTP ${res.status}`); continue; }
  const text = (await res.text()).replace(/^﻿/, '');
  const rows = parseCsv(text);
  let inserted = 0;
  for (const r of rows.slice(1)) {
    if (r.length < 5) continue;
    const oblastRaw = fixHomoglyphs(r[0]).replace(/^ОБЛАСТ\s+/iu, '');
    const munRaw = fixHomoglyphs(r[1]);
    const nuts3 = OBLAST_NUTS3[normalizeName(oblastRaw).replace(/\bобласт\b/g, '').trim()];
    // МФ ползва „Ь" вместо „Ъ" (ТЬРНОВО → Търново); в имена на общини истинско „ь" няма
    let munNorm = normalizeName(munRaw).replace(/ь/g, 'ъ');
    if (MUN_ALIASES[munNorm]) munNorm = normalizeName(MUN_ALIASES[munNorm]);
    const id = nuts3 ? munCache.get(`${nuts3}|${munNorm}`) : undefined;
    if (!id) { unmatched.add(`${oblastRaw}/${munRaw}`); continue; }
    await sql`
      INSERT INTO municipal_finances (municipality_id, period, arrears_eur, liabilities_eur, commitments_eur, source_url)
      VALUES (${id}, ${period}, ${toEur(num(r[2]))}, ${toEur(num(r[3]))}, ${toEur(num(r[4]))}, ${url})
      ON CONFLICT (municipality_id, period) DO UPDATE SET
        arrears_eur = EXCLUDED.arrears_eur, liabilities_eur = EXCLUDED.liabilities_eur,
        commitments_eur = EXCLUDED.commitments_eur, source_url = EXCLUDED.source_url`;
    inserted++;
  }
  totalRows += inserted;
  console.log(`${period}: ${inserted} общини`);
}

console.log(`Общо: ${totalRows} реда; несъпоставени: ${unmatched.size}`);
if (unmatched.size) console.log('  ' + [...unmatched].slice(0, 20).join(', '));
await sql.end();
