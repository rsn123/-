import { sql } from '@banan/db';

export type TopRow = {
  id: number;
  name: string;
  eik: string | null;
  total_eur: string;
  contracts: number;
};

export async function homeStats() {
  const [row] = await sql`
    SELECT
      (SELECT count(*)::int FROM contracts) AS contracts,
      (SELECT coalesce(sum(amount_eur), 0) FROM contracts) AS total_eur,
      (SELECT count(*)::int FROM entities WHERE is_supplier) AS suppliers,
      (SELECT count(*)::int FROM entities WHERE is_buyer) AS buyers,
      (SELECT min(source_day)::text FROM contracts) AS from_day,
      (SELECT max(source_day)::text FROM contracts) AS to_day,
      (SELECT coalesce(sum(amount_eur), 0) FROM money_flows WHERE source = 'isun') AS isun_eur,
      (SELECT count(*)::int FROM money_flows WHERE source = 'isun') AS isun_flows,
      (SELECT coalesce(sum(amount_eur), 0) FROM money_flows WHERE source = 'dfz') AS dfz_eur,
      (SELECT count(*)::int FROM money_flows WHERE source = 'dfz') AS dfz_flows
  `;
  return row as {
    contracts: number;
    total_eur: string;
    suppliers: number;
    buyers: number;
    from_day: string | null;
    to_day: string | null;
    isun_eur: string;
    isun_flows: number;
    dfz_eur: string;
    dfz_flows: number;
  };
}

export async function topSuppliers(limit = 10): Promise<TopRow[]> {
  return (await sql`
    SELECT e.id, e.name, e.eik,
           sum(c.amount_eur)::text AS total_eur,
           count(*)::int AS contracts
    FROM contracts c JOIN entities e ON e.id = c.supplier_entity_id
    WHERE c.amount_eur IS NOT NULL
    GROUP BY e.id, e.name, e.eik
    ORDER BY sum(c.amount_eur) DESC
    LIMIT ${limit}`) as unknown as TopRow[];
}

export async function topBuyers(limit = 10): Promise<TopRow[]> {
  return (await sql`
    SELECT e.id, e.name, e.eik,
           sum(c.amount_eur)::text AS total_eur,
           count(*)::int AS contracts
    FROM contracts c JOIN entities e ON e.id = c.buyer_entity_id
    WHERE c.amount_eur IS NOT NULL
    GROUP BY e.id, e.name, e.eik
    ORDER BY sum(c.amount_eur) DESC
    LIMIT ${limit}`) as unknown as TopRow[];
}

export async function searchEntities(q: string, limit = 50) {
  const term = `%${q.trim().toLowerCase()}%`;
  // сумите идват от money_flows (обединява ЕОП + ИСУН + ДФЗ), не само от contracts —
  // иначе бенефициенти само на еврофондове/субсидии (напр. физ. лица от ДФЗ) излизат с тирета
  return await sql`
    SELECT e.id, e.name, e.eik, e.kind, e.is_buyer, e.is_supplier,
      coalesce((SELECT sum(amount_eur) FROM money_flows WHERE recipient_entity_id = e.id), 0)::text AS received_eur,
      coalesce((SELECT sum(amount_eur) FROM money_flows WHERE payer_entity_id = e.id), 0)::text AS spent_eur
    FROM entities e
    WHERE e.name_normalized LIKE ${term} OR e.eik = ${q.trim()}
    ORDER BY greatest(
      coalesce((SELECT sum(amount_eur) FROM money_flows WHERE recipient_entity_id = e.id), 0),
      coalesce((SELECT sum(amount_eur) FROM money_flows WHERE payer_entity_id = e.id), 0)
    ) DESC
    LIMIT ${limit}`;
}

export async function entityById(id: number) {
  const rows = await sql`SELECT * FROM entities WHERE id = ${id}`;
  return rows[0] ?? null;
}

/** Като изпълнител: обобщение + топ възложители + дял „единствен кандидат". */
export async function supplierProfile(id: number) {
  const [summary] = await sql`
    SELECT count(*)::int AS contracts,
           coalesce(sum(amount_eur), 0)::text AS total_eur,
           count(DISTINCT buyer_entity_id)::int AS buyers,
           avg(CASE WHEN offers_count IS NOT NULL AND offers_count > 0
                    THEN (offers_count = 1)::int END)::float AS single_bid_share
    FROM contracts WHERE supplier_entity_id = ${id}`;
  const byYear = await sql`
    SELECT extract(year FROM coalesce(contract_date, source_day))::int AS year,
           sum(amount_eur)::text AS total_eur, count(*)::int AS contracts
    FROM contracts WHERE supplier_entity_id = ${id} AND amount_eur IS NOT NULL
    GROUP BY 1 ORDER BY 1`;
  const topBuyers = await sql`
    SELECT e.id, e.name, sum(c.amount_eur)::text AS total_eur, count(*)::int AS contracts
    FROM contracts c JOIN entities e ON e.id = c.buyer_entity_id
    WHERE c.supplier_entity_id = ${id} AND c.amount_eur IS NOT NULL
    GROUP BY e.id, e.name ORDER BY sum(c.amount_eur) DESC LIMIT 10`;
  return { summary, byYear, topBuyers };
}

/** Като възложител: обобщение + топ изпълнители + концентрация (дял на топ 5). */
export async function buyerProfile(id: number) {
  const [summary] = await sql`
    SELECT count(*)::int AS contracts,
           coalesce(sum(amount_eur), 0)::text AS total_eur,
           count(DISTINCT supplier_entity_id)::int AS suppliers
    FROM contracts WHERE buyer_entity_id = ${id}`;
  const topSuppliers = await sql`
    SELECT e.id, e.name, e.eik, sum(c.amount_eur)::text AS total_eur, count(*)::int AS contracts
    FROM contracts c JOIN entities e ON e.id = c.supplier_entity_id
    WHERE c.buyer_entity_id = ${id} AND c.amount_eur IS NOT NULL
    GROUP BY e.id, e.name, e.eik ORDER BY sum(c.amount_eur) DESC LIMIT 15`;
  const [conc] = await sql`
    WITH s AS (
      SELECT supplier_entity_id, sum(amount_eur) AS t
      FROM contracts WHERE buyer_entity_id = ${id} AND amount_eur IS NOT NULL
      GROUP BY supplier_entity_id ORDER BY t DESC
    )
    SELECT CASE WHEN sum(t) > 0
                THEN (SELECT sum(t) FROM (SELECT t FROM s LIMIT 5) top5) / sum(t)
           END::float AS top5_share
    FROM s`;
  return { summary, topSuppliers, top5Share: conc?.top5_share ?? null };
}

export type ContractSort = 'date' | 'amount';
export type SortDir = 'asc' | 'desc';

export async function entityContracts(
  id: number,
  sort: ContractSort = 'date',
  dir: SortDir = 'desc',
  limit = 50,
) {
  const orderCol =
    sort === 'amount' ? sql`c.amount_eur` : sql`coalesce(c.contract_date, c.source_day)`;
  const orderDir = dir === 'asc' ? sql`ASC NULLS FIRST` : sql`DESC NULLS LAST`;
  return await sql`
    SELECT c.id, c.tender_name, c.subject, c.contract_date, c.amount_eur::text AS amount_eur,
           c.currency, c.amount::text AS amount, c.offers_count, c.procedure_type, c.source_url,
           c.is_eu_funded, c.eu_program,
           b.id AS buyer_id, b.name AS buyer_name,
           s.id AS supplier_id, s.name AS supplier_name
    FROM contracts c
    JOIN entities b ON b.id = c.buyer_entity_id
    LEFT JOIN entities s ON s.id = c.supplier_entity_id
    WHERE c.buyer_entity_id = ${id} OR c.supplier_entity_id = ${id}
    ORDER BY ${orderCol} ${orderDir}
    LIMIT ${limit}`;
}

export type BananaRow = {
  role: string;
  score: string;
  components: Record<string, number>;
  contracts_count: number;
  total_eur: string;
  methodology_version: string;
};

/** Обобщение на получените средства по източник (ЕОП/ИСУН/ДФЗ) за субект. */
export async function entityFlowSummary(entityId: number) {
  return await sql`
    SELECT source, count(*)::int AS flows,
           coalesce(sum(amount_eur), 0)::text AS total_eur
    FROM money_flows
    WHERE recipient_entity_id = ${entityId}
    GROUP BY source ORDER BY sum(amount_eur) DESC NULLS LAST`;
}

/** Последни/най-големи потоци извън обществените поръчки (ИСУН, ДФЗ) за субект. */
export async function entityGrantsAndSubsidies(entityId: number, limit = 30) {
  return await sql`
    SELECT f.source, f.description, f.amount_eur::text AS amount_eur, f.flow_date::text AS flow_date,
           f.source_url, f.meta, p.id AS payer_id, p.name AS payer_name
    FROM money_flows f
    LEFT JOIN entities p ON p.id = f.payer_entity_id
    WHERE f.recipient_entity_id = ${entityId} AND f.source <> 'eop'
    ORDER BY f.amount_eur DESC NULLS LAST
    LIMIT ${limit}`;
}

/** Какво е разплатил субектът (за програми и ДФЗ като платци). */
export async function entityPaidFlows(entityId: number) {
  const [row] = await sql`
    SELECT count(*)::int AS flows, coalesce(sum(amount_eur), 0)::text AS total_eur
    FROM money_flows WHERE payer_entity_id = ${entityId} AND source <> 'eop'`;
  return row as { flows: number; total_eur: string };
}

export type GraphNode = { id: number; name: string; kind: string; ring: 1 | 2; parentId?: number };
export type GraphEdge = { from: number; to: number; linkType: string; role: string | null };

/** Граф на връзките: директни съседи + втори кръг (ограничен). */
export async function entityGraph(entityId: number, maxRing1 = 14, maxRing2 = 3) {
  const direct = await sql`
    SELECT l.link_type, l.role, l.source_url,
           CASE WHEN l.from_entity_id = ${entityId} THEN l.to_entity_id ELSE l.from_entity_id END AS other_id,
           e.name, e.kind
    FROM entity_links l
    JOIN entities e ON e.id = CASE WHEN l.from_entity_id = ${entityId} THEN l.to_entity_id ELSE l.from_entity_id END
    WHERE ${entityId} IN (l.from_entity_id, l.to_entity_id)
    ORDER BY l.id LIMIT ${maxRing1}`.then((rows) => rows.filter((r: any) => r.other_id !== entityId));
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const seen = new Set<number>([entityId]);
  for (const d of direct as any[]) {
    if (!seen.has(d.other_id)) {
      nodes.push({ id: d.other_id, name: d.name, kind: d.kind, ring: 1 });
      seen.add(d.other_id);
    }
    edges.push({ from: entityId, to: d.other_id, linkType: d.link_type, role: d.role });
  }
  for (const n of nodes.filter((n) => n.ring === 1)) {
    const second = await sql`
      SELECT l.link_type, l.role,
             CASE WHEN l.from_entity_id = ${n.id} THEN l.to_entity_id ELSE l.from_entity_id END AS other_id,
             e.name, e.kind
      FROM entity_links l
      JOIN entities e ON e.id = CASE WHEN l.from_entity_id = ${n.id} THEN l.to_entity_id ELSE l.from_entity_id END
      WHERE ${n.id} IN (l.from_entity_id, l.to_entity_id)
      LIMIT ${maxRing2 + 2}`;
    for (const s of second as any[]) {
      if (s.other_id === entityId || s.other_id === n.id) continue;
      if (!seen.has(s.other_id)) {
        if (nodes.filter((x) => x.ring === 2 && x.parentId === n.id).length >= maxRing2) continue;
        nodes.push({ id: s.other_id, name: s.name, kind: s.kind, ring: 2, parentId: n.id });
        seen.add(s.other_id);
      }
      edges.push({ from: n.id, to: s.other_id, linkType: s.link_type, role: s.role });
    }
  }
  return { nodes, edges };
}

/** Списък на директните връзки за таблицата „Свързани субекти". */
export async function entityLinksList(entityId: number, limit = 30) {
  return await sql`
    SELECT l.link_type, l.role, l.source, l.source_url,
           CASE WHEN l.from_entity_id = ${entityId} THEN l.to_entity_id ELSE l.from_entity_id END AS other_id,
           CASE WHEN l.from_entity_id = ${entityId} THEN 'out' ELSE 'in' END AS direction,
           e.name, e.kind, e.eik
    FROM entity_links l
    JOIN entities e ON e.id = CASE WHEN l.from_entity_id = ${entityId} THEN l.to_entity_id ELSE l.from_entity_id END
    WHERE ${entityId} IN (l.from_entity_id, l.to_entity_id)
    ORDER BY l.link_type, e.name
    LIMIT ${limit}`;
}

/** Банан-индексът на субект (може да има и двете роли). */
export async function bananaFor(entityId: number): Promise<BananaRow[]> {
  return (await sql`
    SELECT role, score::text, components, contracts_count, total_eur::text, methodology_version
    FROM indicators WHERE entity_id = ${entityId}`) as unknown as BananaRow[];
}

/** Профил на община по nuts4 код: възложители, топ изпълнители, суми по години. */
export async function municipalityProfile(nuts4: string) {
  const [mun] = await sql`SELECT * FROM municipalities WHERE nuts4 = ${nuts4}`;
  if (!mun) return null;
  const buyers = await sql`
    SELECT e.id, e.name,
           coalesce(sum(c.amount_eur), 0)::text AS total_eur,
           count(c.id)::int AS contracts,
           i.score::text AS banana
    FROM entities e
    LEFT JOIN contracts c ON c.buyer_entity_id = e.id AND c.amount_eur IS NOT NULL
    LEFT JOIN indicators i ON i.entity_id = e.id AND i.role = 'buyer'
    WHERE e.municipality_id = ${mun.id}
    GROUP BY e.id, e.name, i.score
    ORDER BY sum(c.amount_eur) DESC NULLS LAST`;
  const topSuppliers = await sql`
    SELECT s.id, s.name, s.eik,
           sum(c.amount_eur)::text AS total_eur, count(*)::int AS contracts
    FROM contracts c
    JOIN entities b ON b.id = c.buyer_entity_id
    JOIN entities s ON s.id = c.supplier_entity_id
    WHERE b.municipality_id = ${mun.id} AND c.amount_eur IS NOT NULL
    GROUP BY s.id, s.name, s.eik
    ORDER BY sum(c.amount_eur) DESC
    LIMIT 15`;
  const byYear = await sql`
    SELECT extract(year FROM coalesce(c.contract_date, c.source_day))::int AS year,
           sum(c.amount_eur)::text AS total_eur, count(*)::int AS contracts
    FROM contracts c JOIN entities b ON b.id = c.buyer_entity_id
    WHERE b.municipality_id = ${mun.id} AND c.amount_eur IS NOT NULL
    GROUP BY 1 ORDER BY 1`;
  const [totals] = await sql`
    SELECT coalesce(sum(c.amount_eur), 0)::text AS total_eur,
           count(c.id)::int AS contracts,
           count(DISTINCT c.supplier_entity_id)::int AS suppliers
    FROM contracts c JOIN entities b ON b.id = c.buyer_entity_id
    WHERE b.municipality_id = ${mun.id} AND c.amount_eur IS NOT NULL`;
  const finances = await sql`
    SELECT period::text, arrears_eur::text, liabilities_eur::text, commitments_eur::text, source_url
    FROM municipal_finances WHERE municipality_id = ${mun.id}
    ORDER BY period DESC`;
  const subsidies = await sql`
    SELECT f.meta->>'year' AS year, count(*)::int AS beneficiaries,
           sum(f.amount_eur)::text AS total_eur,
           max(f.source_url) AS source_url
    FROM money_flows f
    WHERE f.source = 'dfz' AND lower(f.meta->>'obshtina') = lower(${mun.name})
    GROUP BY 1 ORDER BY 1 DESC`;
  const topSubsidized = await sql`
    SELECT e.id, e.name, sum(f.amount_eur)::text AS total_eur
    FROM money_flows f JOIN entities e ON e.id = f.recipient_entity_id
    WHERE f.source = 'dfz' AND lower(f.meta->>'obshtina') = lower(${mun.name})
    GROUP BY e.id, e.name ORDER BY sum(f.amount_eur) DESC LIMIT 10`;
  return { mun, buyers, topSuppliers, byYear, totals, finances, subsidies, topSubsidized };
}

export type MunListSort = 'amount' | 'date' | 'banana' | 'contracts';

/**
 * Пълен странициран списък на изпълнителите, печелили от възложители на
 * общината, с банан-индекса им. Сортируем по сума/дата/банани/договори.
 */
export async function municipalitySuppliersPage(
  munId: number,
  sort: MunListSort = 'amount',
  dir: SortDir = 'desc',
  page = 1,
  pageSize = 50,
) {
  const dirSql = dir === 'asc' ? sql`ASC NULLS FIRST` : sql`DESC NULLS LAST`;
  const orderCol =
    sort === 'banana' ? sql`i.score` :
    sort === 'date' ? sql`max(coalesce(c.contract_date, c.source_day))` :
    sort === 'contracts' ? sql`count(*)` :
    sql`sum(c.amount_eur)`;
  const offset = (page - 1) * pageSize;
  const rows = await sql`
    SELECT s.id, s.name, s.eik,
           sum(c.amount_eur)::text AS total_eur,
           count(*)::int AS contracts,
           max(coalesce(c.contract_date, c.source_day))::text AS last_date,
           i.score::text AS banana
    FROM contracts c
    JOIN entities b ON b.id = c.buyer_entity_id
    JOIN entities s ON s.id = c.supplier_entity_id
    LEFT JOIN indicators i ON i.entity_id = s.id AND i.role = 'supplier'
    WHERE b.municipality_id = ${munId} AND c.amount_eur IS NOT NULL
    GROUP BY s.id, s.name, s.eik, i.score
    ORDER BY ${orderCol} ${dirSql}
    LIMIT ${pageSize} OFFSET ${offset}`;
  const [cnt] = await sql`
    SELECT count(DISTINCT c.supplier_entity_id)::int AS n
    FROM contracts c JOIN entities b ON b.id = c.buyer_entity_id
    WHERE b.municipality_id = ${munId} AND c.amount_eur IS NOT NULL`;
  return { rows, total: cnt.n as number };
}

/** Пълен странициран списък на субсидиантите (ДФЗ) в общината. */
export async function municipalitySubsidiesPage(
  munName: string,
  sort: MunListSort = 'amount',
  dir: SortDir = 'desc',
  page = 1,
  pageSize = 50,
) {
  const dirSql = dir === 'asc' ? sql`ASC NULLS FIRST` : sql`DESC NULLS LAST`;
  const orderCol =
    sort === 'banana' ? sql`max(i.score)` :
    sort === 'date' ? sql`max(f.flow_date)` :
    sort === 'contracts' ? sql`count(*)` :
    sql`sum(f.amount_eur)`;
  const offset = (page - 1) * pageSize;
  const rows = await sql`
    SELECT e.id, e.name, e.eik,
           sum(f.amount_eur)::text AS total_eur,
           count(*)::int AS contracts,
           max(f.flow_date)::text AS last_date,
           max(i.score)::text AS banana
    FROM money_flows f
    JOIN entities e ON e.id = f.recipient_entity_id
    LEFT JOIN indicators i ON i.entity_id = e.id AND i.role = 'supplier'
    WHERE f.source = 'dfz' AND lower(f.meta->>'obshtina') = lower(${munName})
    GROUP BY e.id, e.name, e.eik
    ORDER BY ${orderCol} ${dirSql}
    LIMIT ${pageSize} OFFSET ${offset}`;
  const [cnt] = await sql`
    SELECT count(DISTINCT f.recipient_entity_id)::int AS n
    FROM money_flows f
    WHERE f.source = 'dfz' AND lower(f.meta->>'obshtina') = lower(${munName})`;
  return { rows, total: cnt.n as number };
}

/** Класация „най-узрели банани" — изпълнители с най-висок индекс (при значим обем). */
export async function topBananas(limit = 10) {
  return await sql`
    SELECT e.id, e.name, e.eik, i.score::text, i.total_eur::text, i.contracts_count, i.components
    FROM indicators i JOIN entities e ON e.id = i.entity_id
    WHERE i.role = 'supplier' AND i.total_eur >= 1000000
    ORDER BY i.score DESC, i.total_eur DESC
    LIMIT ${limit}`;
}
