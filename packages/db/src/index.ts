import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { config } from 'dotenv';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from './schema.ts';

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, '../../../.env') });

const url = process.env.DATABASE_URL ?? 'postgres://banan:banan_dev@localhost:5433/banan';
// hosted Postgres (Neon/Supabase/...) винаги изисква TLS; локалният Docker/portable не го поддържа
const needsSsl = /sslmode=require|neon\.tech|supabase\.co/.test(url);

export const sql = postgres(url, { max: 10, onnotice: () => {}, ssl: needsSsl ? 'require' : false });
export const db = drizzle(sql, { schema });
export * from './schema.ts';
