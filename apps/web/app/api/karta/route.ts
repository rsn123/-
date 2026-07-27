import { NextResponse } from 'next/server';
import { sql } from '@banan/db';

export const dynamic = 'force-dynamic';

/** Статистика по община за choropleth картата: суми, брой договори, банан-индекс. */
export async function GET() {
  const rows = await sql`
    SELECT m.nuts4,
           m.name,
           coalesce(sum(c.amount_eur), 0)::float8 AS total_eur,
           count(c.id)::int AS contracts,
           max(i.score)::float8 AS banana
    FROM municipalities m
    LEFT JOIN entities e ON e.municipality_id = m.id
    LEFT JOIN contracts c ON c.buyer_entity_id = e.id AND c.amount_eur IS NOT NULL
    LEFT JOIN indicators i ON i.entity_id = e.id AND i.role = 'buyer'
    WHERE m.nuts4 IS NOT NULL
    GROUP BY m.nuts4, m.name`;
  return NextResponse.json(rows);
}
