/**
 * Разплита консорциумите (ДЗЗД/обединения) от ЦАИС ЕОП: имена като
 * „КОНСОРЦИУМ Х ДЗЗД; АЛФА ООД; БЕТА ЕООД" стават връзки consortium_member
 * в entity_links към фирмите-членове (по нормализирано име, с ЕИК ако фирмата
 * вече съществува от друг източник).
 *
 * Употреба: npm run consortiums -w @banan/etl  (идемпотентен)
 */
import { sql } from '@banan/db';
import { normalizeName } from './lib.ts';

const CONSORTIUM_HINT = /ДЗЗД|КОНСОРЦИУМ|ОБЕДИНЕНИЕ|CONSORTIUM/i;

const candidates = await sql`
  SELECT id, name FROM entities
  WHERE is_supplier AND name LIKE '%;%'`;
console.log(`Кандидати за разплитане: ${candidates.length}`);

let links = 0;
let consortia = 0;
for (const c of candidates) {
  const parts = String(c.name).split(';').map((s: string) => s.trim()).filter(Boolean);
  if (parts.length < 2) continue;
  // първата част обикновено е името на самото обединение; членове са останалите,
  // но ако първата част не прилича на консорциум, тя също е член
  const isConsortiumFirst = CONSORTIUM_HINT.test(parts[0]);
  const members = isConsortiumFirst ? parts.slice(1) : parts;
  if (!members.length) continue;
  consortia++;

  for (const member of members) {
    const norm = normalizeName(member);
    if (!norm || norm.length < 3) continue;
    // търсим съществуваща фирма (за предпочитане с ЕИК от друг източник)
    const found = await sql`
      SELECT id FROM entities WHERE name_normalized = ${norm}
      ORDER BY (eik IS NOT NULL) DESC, id LIMIT 1`;
    let memberId: number;
    if (found.length) {
      memberId = found[0].id;
    } else {
      const ins = await sql`
        INSERT INTO entities (eik, name, name_normalized, kind)
        VALUES (NULL, ${member}, ${norm}, 'company')
        RETURNING id`;
      memberId = ins[0].id;
    }
    if (memberId === c.id) continue;
    const res = await sql`
      INSERT INTO entity_links (from_entity_id, to_entity_id, link_type, role, source, source_url)
      VALUES (${c.id}, ${memberId}, 'consortium_member', 'член на обединението', 'eop-consortium', NULL)
      ON CONFLICT (from_entity_id, to_entity_id, link_type) DO NOTHING
      RETURNING id`;
    if (res.length) links++;
  }
}

const [s] = await sql`SELECT count(*)::int AS n FROM entity_links WHERE source = 'eop-consortium'`;
console.log(`Разплетени обединения: ${consortia}; нови връзки: ${links}; общо в базата: ${s.n}`);
await sql.end();
