/**
 * Парсва XML експорта от публичния модул на ИСУН (виж isun-fetch.ts) и зарежда
 * проектите в money_flows (source='isun') + entities (бенефициенти по ЕИК).
 *
 * Сумите са в лева (програмен период 2014-2020); "Реално изплатени суми" е
 * паричният поток; обща стойност/БФП отиват в meta.
 *
 * Употреба: npx tsx src/isun.ts <файл.xml> [--base 2020]
 */
import { readFileSync } from 'node:fs';
import { sql } from '@banan/db';
import { normalizeName } from './lib.ts';

const file = process.argv[2];
if (!file) throw new Error('подай път до XML файла');
const baseArg = process.argv.includes('--base') ? process.argv[process.argv.indexOf('--base') + 1] : '2020';
const BASE = baseArg === '2027' ? 'https://2027.eufunds.bg' : 'https://2020.eufunds.bg';
const SOURCE = 'isun';
const BGN_PER_EUR = 1.95583;

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');
}

function parseNum(s: string): number | null {
  const n = Number(s.replace(/[\s ]/g, ''));
  return Number.isFinite(n) ? n : null;
}
const toEur = (v: number | null) => (v == null ? null : Math.round((v / BGN_PER_EUR) * 100) / 100);

console.log(`Чета ${file} ...`);
const xml = readFileSync(file, 'utf8');
const rowRe = /<Row>([\s\S]*?)<\/Row>/g;
const valRe = /<Value\s*\/>|<Value>([\s\S]*?)<\/Value>/g;

// кешове
const entityCache = new Map<string, number>();
async function upsertEntity(eik: string | null, name: string, kind: string): Promise<number> {
  const norm = normalizeName(name);
  const key = eik ? `eik:${eik}` : `name:${norm}`;
  const hit = entityCache.get(key);
  if (hit !== undefined) return hit;
  let rows;
  if (eik) {
    rows = await sql`
      INSERT INTO entities (eik, name, name_normalized, kind, is_supplier)
      VALUES (${eik}, ${name}, ${norm}, ${kind}, false)
      ON CONFLICT (eik) DO UPDATE SET updated_at = now()
      RETURNING id`;
  } else {
    const found = await sql`SELECT id FROM entities WHERE eik IS NULL AND name_normalized = ${norm} LIMIT 1`;
    rows = found.length
      ? found
      : await sql`INSERT INTO entities (eik, name, name_normalized, kind) VALUES (NULL, ${name}, ${norm}, ${kind}) RETURNING id`;
  }
  const id = rows[0].id as number;
  entityCache.set(key, id);
  return id;
}

let header: string[] | null = null;
let col: Record<string, number> = {};
let inserted = 0;
let skipped = 0;
let m: RegExpExecArray | null;
let rows = 0;

while ((m = rowRe.exec(xml)) !== null) {
  const vals: string[] = [];
  let vm: RegExpExecArray | null;
  valRe.lastIndex = 0;
  const chunk = m[1];
  while ((vm = valRe.exec(chunk)) !== null) vals.push(vm[1] === undefined ? '' : decodeXml(vm[1]).trim());
  // таблица 1 е формата за търсене (двойки етикет/стойност) — прескачаме
  if (vals.length < 10) continue;
  if (!header && vals[0] === 'Програма' && vals.includes('Реално изплатени суми')) {
    header = vals;
    header.forEach((h, i) => (col[h] = i));
    continue;
  }
  if (!header) continue;
  rows++;

  const programRaw = vals[col['Програма']] ?? '';
  const benRaw = vals[col['Бенефициент']] ?? '';
  const projNum = vals[col['Номер на проектно предложение']] ?? '';
  if (!benRaw || !projNum) { skipped++; continue; }

  // "175157251   ЕНТЪРПРАЙЗ КОМЮНИКЕЙШЪНС ГРУП ЕООД" → ЕИК + име
  const benMatch = benRaw.match(/^(\d{9,13})\s+(.+)$/s);
  const eik = benMatch ? benMatch[1] : null;
  const benName = (benMatch ? benMatch[2] : benRaw).trim();
  // "2014BG16RFOP002 Иновации и конкурентоспособност" → човешко име на програмата
  const programName = programRaw.replace(/^\S+\s+/, '').trim() || programRaw;

  const orgType = vals[col['Тип на организацията']] ?? '';
  const kind = /физическо/i.test(orgType) ? 'person' : /общин|админ|държав|министер/i.test(orgType) ? 'institution' : 'company';

  const total = parseNum(vals[col['Обща стойност']] ?? '');
  const bfp = parseNum(vals[col['БФП']] ?? '');
  const paid = parseNum(vals[col['Реално изплатени суми']] ?? '');

  const recipientId = await upsertEntity(eik, benName, kind);
  const payerId = await upsertEntity(null, `Програма „${programName}"`, 'institution');

  const sourceRef = `${projNum}:${eik ?? normalizeName(benName)}`;
  const sourceUrl = `${BASE}/bg/0/0/Project/Search?showRes=True&text=${encodeURIComponent(projNum)}`;
  const res = await sql`
    INSERT INTO money_flows (source, source_ref, payer_entity_id, recipient_entity_id,
      amount, currency, amount_eur, flow_date, flow_type, description, source_url, meta)
    VALUES (${SOURCE}, ${sourceRef}, ${payerId}, ${recipientId},
      ${paid}, 'BGN', ${toEur(paid)}, NULL, 'grant',
      ${vals[col['Наименование на проекта']] ?? null}, ${sourceUrl},
      ${JSON.stringify({
        program: programName,
        projectNumber: projNum,
        totalValue: total,
        grantValue: bfp,
        status: vals[col['Статус на изпълнение на договора/заповедта за БФП']] ?? null,
        location: vals[col['Местонахождение']] ?? null,
      })})
    ON CONFLICT (source, source_ref) DO UPDATE SET
      amount = EXCLUDED.amount, amount_eur = EXCLUDED.amount_eur, meta = EXCLUDED.meta
    RETURNING id`;
  if (res.length) inserted++;
  if (rows % 5000 === 0) console.log(`  ${rows} реда, ${inserted} потока...`);
}

console.log(`Готово: ${rows} реда, ${inserted} потока, ${skipped} пропуснати.`);
const [s] = await sql`
  SELECT count(*)::int AS n, round(sum(amount_eur)/1e9, 2) AS bn
  FROM money_flows WHERE source = ${SOURCE}`;
console.log(`ИСУН в базата: ${s.n} потока, €${s.bn} млрд изплатени.`);
await sql.end();
