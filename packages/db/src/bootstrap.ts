/** Разширения и индекси, които drizzle-kit push не управлява. */
import { sql } from './index.ts';

await sql`CREATE EXTENSION IF NOT EXISTS pg_trgm`;
await sql`CREATE INDEX IF NOT EXISTS entities_name_trgm_idx
          ON entities USING gin (name_normalized gin_trgm_ops)`;
console.log('bootstrap: pg_trgm + trigram index OK');
await sql.end();
