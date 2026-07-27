/**
 * Канонизира общините спрямо GeoJSON картата (265 общини, nuts4 кодове):
 *  1. Seed-ва всички 265 общини от apps/web/public/geo/municipalities.geojson.
 *  2. Слива дублите, създадени от имената на възложители („ОБЩИНА ХАСКОВО"),
 *     като пренасочва entities.municipality_id към каноничния ред.
 *  3. Закача и възложители с нестандартни имена (СТОЛИЧНА ОБЩИНА, ОБЩИНА ДОБРИЧКА...).
 *
 * Употреба: npm run etl:municipalities  (идемпотентен)
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from '@banan/db';
import { normalizeName } from './lib.ts';

const here = dirname(fileURLToPath(import.meta.url));
const GEO_PATH = resolve(here, '../../web/public/geo/municipalities.geojson');

/** ЕОП име (нормализирано) → име в GeoJSON, където се различават. */
const ALIASES: Record<string, string> = {
  'добричка': 'Добрич-селска',
  'добрич град': 'Добрич',
  'софия': 'Столична',
  'столична': 'Столична',
  'сапарева баня': 'Сапарева Баня',
  'марица': 'Марица',
  'родопи': 'Родопи',
};

type Feature = { properties: { nuts4: string; nuts3: string; name: string } };

const geo = JSON.parse(readFileSync(GEO_PATH, 'utf8')) as { features: Feature[] };
console.log(`GeoJSON: ${geo.features.length} общини`);

// 1. Seed на каноничните общини (по nuts4)
for (const f of geo.features) {
  const { nuts4, nuts3, name } = f.properties;
  const norm = normalizeName(name);
  // първо опит по nuts4, после по нормализирано име (редове от ЕОП ingest-а без nuts4)
  const existing = await sql`
    SELECT id, nuts4 FROM municipalities
    WHERE nuts4 = ${nuts4} OR (nuts4 IS NULL AND name_normalized = ${norm})
    ORDER BY nuts4 NULLS LAST LIMIT 1`;
  if (existing.length) {
    await sql`UPDATE municipalities
              SET nuts4 = ${nuts4}, nuts3 = ${nuts3}, name = ${name}, name_normalized = ${norm}
              WHERE id = ${existing[0].id}`;
  } else {
    await sql`INSERT INTO municipalities (name, name_normalized, nuts4, nuts3)
              VALUES (${name}, ${norm}, ${nuts4}, ${nuts3})`;
  }
}

// 2. Сливане на не-канонични редове (без nuts4) към каноничните
const orphans = await sql`SELECT id, name, name_normalized FROM municipalities WHERE nuts4 IS NULL`;
let merged = 0;
const unmatched: string[] = [];
for (const o of orphans) {
  // генерични правила: съвместни поръчки „Враца; община Мездра" → Враца;
  // „Пловдив - район Север" → Пловдив; „Град Добрич" → Добрич
  let base = String(o.name).split(';')[0].trim();
  base = base.replace(/^град\s+/i, '');
  base = base.replace(/\s*-?\s*район\s+.*$/iu, '');
  const baseNorm = normalizeName(base);
  const aliasName = ALIASES[o.name_normalized as string] ?? ALIASES[baseNorm];
  const targetNorm = aliasName ? normalizeName(aliasName) : baseNorm;
  const target = await sql`
    SELECT id FROM municipalities WHERE nuts4 IS NOT NULL AND name_normalized = ${targetNorm} LIMIT 1`;
  if (target.length) {
    await sql`UPDATE entities SET municipality_id = ${target[0].id} WHERE municipality_id = ${o.id}`;
    await sql`DELETE FROM municipalities WHERE id = ${o.id}`;
    merged++;
  } else {
    unmatched.push(o.name as string);
  }
}
console.log(`Слети дубли: ${merged}; несъпоставени: ${unmatched.length}`);
if (unmatched.length) console.log('  ' + unmatched.join(', '));

// 3. Специални възложители, които не започват с „ОБЩИНА "
const SPECIAL: Array<[string, string]> = [
  ['столична община%', 'Столична'],
  ['община добричка%', 'Добрич-селска'],
];
for (const [pattern, munName] of SPECIAL) {
  const m = await sql`
    SELECT id FROM municipalities WHERE nuts4 IS NOT NULL AND name_normalized = ${normalizeName(munName)}`;
  if (!m.length) continue;
  const upd = await sql`
    UPDATE entities SET municipality_id = ${m[0].id}
    WHERE kind = 'institution' AND municipality_id IS NULL AND lower(name) LIKE ${pattern}
    RETURNING id`;
  if (upd.length) console.log(`  закачени ${upd.length} възложители към ${munName}`);
}

const [stats] = await sql`
  SELECT (SELECT count(*) FROM municipalities) AS total,
         (SELECT count(*) FROM municipalities WHERE nuts4 IS NOT NULL) AS canonical,
         (SELECT count(*) FROM entities WHERE municipality_id IS NOT NULL) AS linked_entities`;
console.log(`Общини: ${stats.total} (канонични: ${stats.canonical}); закачени възложители: ${stats.linked_entities}`);
await sql.end();
