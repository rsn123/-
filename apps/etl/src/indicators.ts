/**
 * Изчислява банан-индекса 🍌 (0..1) за всички изпълнители и възложители.
 * Материализира в таблица indicators; пуска се след всеки ingest:
 *   npm run etl:indicators
 *
 * Методология v1 (виж и /metodologia в сайта):
 *  изпълнител: 0.40·дял„единствен кандидат" + 0.30·дял„без конкурс" + 0.30·зависимост от най-голям възложител
 *              (само при ≥3 договора и ≥100 000 € общо)
 *  възложител: 0.30·дял при топ 5 изпълнители + 0.30·дял„единствен кандидат" + 0.25·дял„без конкурс"
 *              + 0.15·дял„обвързани победители" (изпълнители, свързани помежду си през entity_links)
 *              (само при ≥10 договора и ≥500 000 € общо)
 * Дяловете са от стойността (€), не от броя договори.
 */
import { sql } from '@banan/db';

const VERSION = 'v2';

/** Процедури без реална конкуренция (точните имена от ЦАИС ЕОП). */
const DIRECT_PROCEDURES = [
  'Пряко договаряне',
  'Договаряне без предварително обявление',
  'Договаряне без предварителна покана за участие',
  'Договаряне без публикуване на обявление за поръчка',
  'Покана до определени лица',
];

async function computeSuppliers(): Promise<number> {
  const rows = await sql`
    WITH base AS (
      SELECT supplier_entity_id AS eid,
             sum(amount_eur) AS total,
             count(*)::int AS n,
             sum(amount_eur) FILTER (WHERE offers_count = 1) AS single_bid_val,
             sum(amount_eur) FILTER (WHERE offers_count IS NOT NULL AND offers_count > 0) AS with_offers_val,
             sum(amount_eur) FILTER (WHERE procedure_type = ANY(${DIRECT_PROCEDURES})) AS direct_val
      FROM contracts
      WHERE amount_eur IS NOT NULL AND supplier_entity_id IS NOT NULL
      GROUP BY 1
    ),
    dep AS (
      SELECT supplier_entity_id AS eid,
             max(bt) / nullif(sum(bt), 0) AS dependency
      FROM (
        SELECT supplier_entity_id, buyer_entity_id, sum(amount_eur) AS bt
        FROM contracts
        WHERE amount_eur IS NOT NULL AND supplier_entity_id IS NOT NULL
        GROUP BY 1, 2
      ) x
      GROUP BY 1
    ),
    scored AS (
      SELECT b.eid, b.n, b.total,
        coalesce(b.single_bid_val / nullif(b.with_offers_val, 0), 0) AS single_bid_share,
        coalesce(b.direct_val / nullif(b.total, 0), 0) AS direct_share,
        coalesce(d.dependency, 0) AS dependency
      FROM base b JOIN dep d USING (eid)
      WHERE b.n >= 3 AND b.total >= 100000
    )
    INSERT INTO indicators (entity_id, role, score, components, contracts_count, total_eur, methodology_version, computed_at)
    SELECT eid, 'supplier',
      round(0.40 * single_bid_share + 0.30 * direct_share + 0.30 * dependency, 4),
      jsonb_build_object(
        'singleBidShare', round(single_bid_share, 4),
        'directShare', round(direct_share, 4),
        'dependency', round(dependency, 4)
      ),
      n, round(total, 2), ${VERSION}, now()
    FROM scored
    ON CONFLICT (entity_id, role) DO UPDATE SET
      score = EXCLUDED.score, components = EXCLUDED.components,
      contracts_count = EXCLUDED.contracts_count, total_eur = EXCLUDED.total_eur,
      methodology_version = EXCLUDED.methodology_version, computed_at = now()
    RETURNING id`;
  return rows.length;
}

async function computeBuyers(): Promise<number> {
  const rows = await sql`
    WITH base AS (
      SELECT buyer_entity_id AS eid,
             sum(amount_eur) AS total,
             count(*)::int AS n,
             sum(amount_eur) FILTER (WHERE offers_count = 1) AS single_bid_val,
             sum(amount_eur) FILTER (WHERE offers_count IS NOT NULL AND offers_count > 0) AS with_offers_val,
             sum(amount_eur) FILTER (WHERE procedure_type = ANY(${DIRECT_PROCEDURES})) AS direct_val
      FROM contracts
      WHERE amount_eur IS NOT NULL
      GROUP BY 1
    ),
    conc AS (
      SELECT b, sum(t) FILTER (WHERE rn <= 5) / nullif(sum(t), 0) AS top5_share
      FROM (
        SELECT buyer_entity_id AS b, supplier_entity_id, sum(amount_eur) AS t,
               row_number() OVER (PARTITION BY buyer_entity_id ORDER BY sum(amount_eur) DESC) AS rn
        FROM contracts
        WHERE amount_eur IS NOT NULL
        GROUP BY 1, 2
      ) x
      GROUP BY b
    ),
    -- „обвързани победители": дял на стойността при изпълнители, които са
    -- свързани с друг изпълнител на СЪЩИЯ възложител (директно или през общ
    -- съсед в графа — напр. общо обединение или общ собственик)
    sup_val AS (
      SELECT buyer_entity_id AS b, supplier_entity_id AS s, sum(amount_eur) AS t
      FROM contracts WHERE amount_eur IS NOT NULL AND supplier_entity_id IS NOT NULL
      GROUP BY 1, 2
    ),
    neigh AS (
      SELECT sv.b, sv.s,
             CASE WHEN l.from_entity_id = sv.s THEN l.to_entity_id ELSE l.from_entity_id END AS n
      FROM sup_val sv
      JOIN entity_links l ON sv.s IN (l.from_entity_id, l.to_entity_id)
    ),
    linked_sup AS (
      SELECT DISTINCT n1.b, n1.s
      FROM neigh n1
      JOIN neigh n2 ON n1.b = n2.b AND n1.n = n2.n AND n1.s <> n2.s
    ),
    linked AS (
      SELECT sv.b, sum(sv.t) FILTER (WHERE ls.s IS NOT NULL) / nullif(sum(sv.t), 0) AS linked_share
      FROM sup_val sv
      LEFT JOIN linked_sup ls ON ls.b = sv.b AND ls.s = sv.s
      GROUP BY sv.b
    ),
    scored AS (
      SELECT b.eid, b.n, b.total,
        coalesce(c.top5_share, 0) AS top5_share,
        coalesce(b.single_bid_val / nullif(b.with_offers_val, 0), 0) AS single_bid_share,
        coalesce(b.direct_val / nullif(b.total, 0), 0) AS direct_share,
        coalesce(lk.linked_share, 0) AS linked_share
      FROM base b
      JOIN conc c ON c.b = b.eid
      LEFT JOIN linked lk ON lk.b = b.eid
      WHERE b.n >= 10 AND b.total >= 500000
    )
    INSERT INTO indicators (entity_id, role, score, components, contracts_count, total_eur, methodology_version, computed_at)
    SELECT eid, 'buyer',
      round(0.30 * top5_share + 0.30 * single_bid_share + 0.25 * direct_share + 0.15 * linked_share, 4),
      jsonb_build_object(
        'top5Share', round(top5_share, 4),
        'singleBidShare', round(single_bid_share, 4),
        'directShare', round(direct_share, 4),
        'linkedWinnersShare', round(linked_share, 4)
      ),
      n, round(total, 2), ${VERSION}, now()
    FROM scored
    ON CONFLICT (entity_id, role) DO UPDATE SET
      score = EXCLUDED.score, components = EXCLUDED.components,
      contracts_count = EXCLUDED.contracts_count, total_eur = EXCLUDED.total_eur,
      methodology_version = EXCLUDED.methodology_version, computed_at = now()
    RETURNING id`;
  return rows.length;
}

const suppliers = await computeSuppliers();
const buyers = await computeBuyers();
console.log(`Банан-индекс ${VERSION}: ${suppliers} изпълнители, ${buyers} възложители.`);
const [top] = await sql`
  SELECT e.name, i.score FROM indicators i JOIN entities e ON e.id = i.entity_id
  WHERE i.role = 'supplier' ORDER BY i.score DESC LIMIT 1`;
if (top) console.log(`Най-жълт банан: ${top.name} (${Math.round(Number(top.score) * 100)}%)`);
await sql.end();
