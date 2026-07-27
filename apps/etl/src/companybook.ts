/**
 * Обогатяване от Търговския регистър през TheCompanyBook API (companybook.bg):
 * собственици, управители и свързани лица за фирмите, печелили публични средства.
 *
 * ИЗИСКВА РЕГИСТРАЦИЯ: вземи безплатен API ключ от https://companybook.bg/api-docs
 * (безплатният план е ~100 заявки/ден) и го сложи в .env като TR_API_KEY=...
 * Скриптът обогатява най-големите изпълнители първи и спира при изчерпан лимит;
 * пускан ежедневно, върви по опашката нататък (идемпотентен).
 *
 * Официалната алтернатива е служебен достъп от Агенция по вписванията
 * (безплатен за лица, упражняващи публични функции) — при одобрение този модул
 * се заменя, без да пипаме схемата.
 */
import { sql } from '@banan/db';
import { normalizeName } from './lib.ts';

const API_KEY = process.env.TR_API_KEY;
if (!API_KEY) {
  console.error(
    'Липсва TR_API_KEY в .env — регистрирай се на https://companybook.bg/api-docs и добави ключа.\n' +
    'До активиране на ключа графът работи с връзките от консорциуми (npm run consortiums).',
  );
  process.exit(1);
}

const DAILY_LIMIT = Number(process.env.TR_DAILY_LIMIT ?? 90);

// опашка: изпълнители с най-много получени средства, които още нямат ТР връзки
const queue = await sql`
  SELECT e.id, e.eik, e.name, sum(c.amount_eur) AS total
  FROM entities e
  JOIN contracts c ON c.supplier_entity_id = e.id
  WHERE e.eik IS NOT NULL AND length(e.eik) IN (9, 13)
    AND NOT EXISTS (
      SELECT 1 FROM entity_links l
      WHERE l.source = 'companybook' AND (l.from_entity_id = e.id OR l.to_entity_id = e.id))
  GROUP BY e.id, e.eik, e.name
  ORDER BY sum(c.amount_eur) DESC NULLS LAST
  LIMIT ${DAILY_LIMIT}`;
console.log(`Опашка за днес: ${queue.length} фирми`);

/**
 * API документация (https://companybook.bg/api-docs, проверена 2026-07):
 *  GET https://api.companybook.bg/api/companies/{uic}?with_data=true
 *  header: X-API-Key
 *  тяло: { company: { managers, representatives, boardOfDirectors,
 *          partners: [{ person: { name, indent, address }, liabilityType, contribution }],
 *          capital }, history, daughters }
 *  грешки: { error: "..." }; 404 = няма такава фирма (пропускаме); 429 = дневен лимит (спираме).
 */
function extractPeople(company: any): Array<{ name: string; role: string; linkType: string }> {
  const people: Array<{ name: string; role: string; linkType: string }> = [];
  for (const m of company.managers ?? []) {
    if (m?.name) people.push({ name: m.name, role: 'управител', linkType: 'manager' });
  }
  for (const r of company.representatives ?? []) {
    if (r?.name) people.push({ name: r.name, role: 'представител', linkType: 'manager' });
  }
  for (const b of company.boardOfDirectors ?? []) {
    if (b?.name) people.push({ name: b.name, role: 'член на СД', linkType: 'manager' });
  }
  for (const p of company.partners ?? []) {
    const name = p?.person?.name ?? p?.name;
    if (name) {
      const share = p.contribution ? ` (${p.contribution})` : '';
      people.push({ name, role: `съдружник${share}`, linkType: 'owner' });
    }
  }
  return people;
}

let done = 0;
let notFound = 0;
for (const company of queue) {
  const url = `https://api.companybook.bg/api/companies/${company.eik}?with_data=true`;
  const res = await fetch(url, {
    headers: { 'X-API-Key': API_KEY, Accept: 'application/json' },
    signal: AbortSignal.timeout(30_000),
  }).catch((e) => ({ ok: false, status: 0, statusText: String(e) }) as const);

  if (res.status === 404) {
    notFound++;
    await sql`
      INSERT INTO entity_links (from_entity_id, to_entity_id, link_type, role, source, source_url)
      VALUES (${company.id}, ${company.id}, 'checked_no_data', NULL, 'companybook', NULL)
      ON CONFLICT (from_entity_id, to_entity_id, link_type) DO NOTHING`;
    continue; // конкретна фирма липсва в TheCompanyBook — не е изчерпан лимит
  }
  if (res.status === 429) {
    console.error(`  дневният лимит е изчерпан (429) след ${done} фирми — спирам`);
    break;
  }
  if (!('json' in res) || !res.ok) {
    const bodyText = 'text' in res ? await (res as Response).text().catch(() => '') : '';
    let reason = bodyText;
    try {
      const parsed = JSON.parse(bodyText);
      reason = parsed.errorBG ?? parsed.error ?? bodyText;
    } catch {}
    console.error(`  ${company.eik}: HTTP ${res.status} — ${reason || res.statusText} — спирам`);
    break;
  }

  const data: any = await res.json();
  const people = extractPeople(data.company ?? {});
  const sourceUrl = `https://companybook.bg/companies/${company.eik}`;
  for (const p of people) {
    const norm = normalizeName(p.name);
    const found = await sql`
      SELECT id FROM entities WHERE eik IS NULL AND kind = 'person' AND name_normalized = ${norm} LIMIT 1`;
    const personId = found.length
      ? found[0].id
      : (await sql`
          INSERT INTO entities (eik, name, name_normalized, kind)
          VALUES (NULL, ${p.name}, ${norm}, 'person') RETURNING id`)[0].id;
    await sql`
      INSERT INTO entity_links (from_entity_id, to_entity_id, link_type, role, source, source_url)
      VALUES (${personId}, ${company.id}, ${p.linkType}, ${p.role}, 'companybook', ${sourceUrl})
      ON CONFLICT (from_entity_id, to_entity_id, link_type) DO NOTHING`;
  }
  if (!people.length) {
    // маркираме, че сме проверили тази фирма, дори да няма извлечени лица
    await sql`
      INSERT INTO entity_links (from_entity_id, to_entity_id, link_type, role, source, source_url)
      VALUES (${company.id}, ${company.id}, 'checked_no_data', NULL, 'companybook', ${sourceUrl})
      ON CONFLICT (from_entity_id, to_entity_id, link_type) DO NOTHING`;
  }
  done++;
  await new Promise((r) => setTimeout(r, 900)); // учтив темп в рамките на дневния лимит
}
console.log(`Обогатени: ${done} фирми; без данни в TheCompanyBook: ${notFound}.`);
await sql.end();
