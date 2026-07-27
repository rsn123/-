/**
 * Ingest на договори от отворените данни на ЦАИС ЕОП (storage.eop.bg).
 * Всеки ден има bucket open-data-YYYY-MM-DD с JSON файлове; взимаме „данни за договори".
 * Идемпотентен: прогресът се пази в ingest_days, договорите — с уникален source_ref.
 *
 * Употреба: npm run etl:eop -- --from 2026-06-01 --to 2026-07-09
 * Без аргументи: от EOP_START_DATE (или 2020-01-01) до онзи ден.
 */
import { sql } from '@banan/db';
import {
  normalizeName,
  parseBgNumber,
  parseBgDate,
  toEur,
  yesNo,
  municipalityFromBuyerName,
  dayRange,
} from './lib.ts';

const BASE = process.env.EOP_BASE_URL ?? 'https://storage.eop.bg';
const SOURCE = 'eop-contracts';
const FETCH_BATCH = 6;

// ---------- CLI аргументи ----------
function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const today = new Date();
today.setUTCDate(today.getUTCDate() - 2); // данните излизат с ~2 дни закъснение
const FROM = arg('from') ?? process.env.EOP_START_DATE ?? '2020-01-01';
const TO = arg('to') ?? today.toISOString().slice(0, 10);

// ---------- HTTP с retry ----------
async function fetchRetry(url: string, tries = 3): Promise<Response> {
  let lastErr: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (res.status >= 500) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1000 * (i + 1) ** 2));
    }
  }
  throw lastErr;
}

type DayData = { day: string; status: 'ok' | 'missing'; records: unknown[] };

/** Сваля файла с договори за един ден; missing при липсващ bucket. */
async function fetchDay(day: string): Promise<DayData> {
  const listRes = await fetchRetry(`${BASE}/open-data-${day}/`);
  if (listRes.status === 403 || listRes.status === 404) {
    return { day, status: 'missing', records: [] };
  }
  const xml = await listRes.text();
  const keys = [...xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g)].map((m) => m[1]);
  const contractsKey = keys.find((k) => /данни за договори/i.test(k));
  if (!contractsKey) return { day, status: 'missing', records: [] };

  const res = await fetchRetry(`${BASE}/open-data-${day}/${encodeURIComponent(contractsKey)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status} за ${contractsKey}`);
  const json = await res.json();
  if (!Array.isArray(json)) throw new Error('файлът с договори не е JSON масив');
  return { day, status: 'ok', records: json };
}

// ---------- Ентити кеш и upsert ----------
const entityCache = new Map<string, number>();

async function upsertEntity(opts: {
  eik: string | null;
  name: string;
  kind: 'company' | 'institution';
  isBuyer?: boolean;
  isSupplier?: boolean;
  buyerType?: string | null;
  buyerMainActivity?: string | null;
}): Promise<number> {
  const norm = normalizeName(opts.name);
  const cacheKey = opts.eik ? `eik:${opts.eik}` : `name:${norm}`;
  const cached = entityCache.get(cacheKey);
  if (cached !== undefined) {
    if (opts.isBuyer || opts.isSupplier) {
      await sql`UPDATE entities SET
          is_buyer = is_buyer OR ${opts.isBuyer ?? false},
          is_supplier = is_supplier OR ${opts.isSupplier ?? false}
        WHERE id = ${cached}
          AND (is_buyer <> (is_buyer OR ${opts.isBuyer ?? false})
            OR is_supplier <> (is_supplier OR ${opts.isSupplier ?? false}))`;
    }
    return cached;
  }

  let municipalityId: number | null = null;
  if (opts.kind === 'institution') {
    const mun = municipalityFromBuyerName(opts.name);
    if (mun) {
      const norm = normalizeName(mun);
      // предпочитаме каноничен ред (с nuts4 от картата); при две едноименни общини
      // изборът е детерминистичен, но може да е грешен — ограничение до OCDS адресите
      const found = await sql`
        SELECT id FROM municipalities WHERE name_normalized = ${norm}
        ORDER BY nuts4 NULLS LAST LIMIT 1`;
      if (found.length) {
        municipalityId = found[0].id;
      } else {
        const mrows = await sql`
          INSERT INTO municipalities (name, name_normalized) VALUES (${mun}, ${norm})
          RETURNING id`;
        municipalityId = mrows[0].id;
      }
    }
  }

  let rows;
  if (opts.eik) {
    rows = await sql`
      INSERT INTO entities (eik, name, name_normalized, kind, buyer_type, buyer_main_activity,
                            municipality_id, is_buyer, is_supplier)
      VALUES (${opts.eik}, ${opts.name}, ${norm}, ${opts.kind}, ${opts.buyerType ?? null},
              ${opts.buyerMainActivity ?? null}, ${municipalityId},
              ${opts.isBuyer ?? false}, ${opts.isSupplier ?? false})
      ON CONFLICT (eik) DO UPDATE SET
        is_buyer = entities.is_buyer OR EXCLUDED.is_buyer,
        is_supplier = entities.is_supplier OR EXCLUDED.is_supplier,
        buyer_type = COALESCE(entities.buyer_type, EXCLUDED.buyer_type),
        buyer_main_activity = COALESCE(entities.buyer_main_activity, EXCLUDED.buyer_main_activity),
        municipality_id = COALESCE(entities.municipality_id, EXCLUDED.municipality_id),
        updated_at = now()
      RETURNING id`;
  } else {
    const found = await sql`
      SELECT id FROM entities WHERE eik IS NULL AND name_normalized = ${norm} LIMIT 1`;
    if (found.length) {
      rows = found;
    } else {
      rows = await sql`
        INSERT INTO entities (eik, name, name_normalized, kind, is_buyer, is_supplier)
        VALUES (NULL, ${opts.name}, ${norm}, ${opts.kind},
                ${opts.isBuyer ?? false}, ${opts.isSupplier ?? false})
        RETURNING id`;
    }
  }
  const id = rows[0].id as number;
  entityCache.set(cacheKey, id);
  return id;
}

// ---------- Обработка на един запис ----------
async function processRecord(rec: Record<string, unknown>, day: string): Promise<boolean> {
  const supplierEik = String(rec.supplierRegisterNumber ?? '').trim() || null;
  const supplierName = String(rec.supplierName ?? '').trim() || null;
  const buyerName = String(rec.buyerName ?? '').trim();
  const buyerEik = String(rec.buyerRegistryNumber ?? '').trim() || null;
  const noticeId = Number(rec.noticeId);

  // записи без изпълнител са обявления „без възлагане" — не са паричен поток
  if (!buyerName || !Number.isFinite(noticeId)) return false;
  if (yesNo(rec.noAwarding) || (!supplierEik && !supplierName)) return false;

  const buyerId = await upsertEntity({
    eik: buyerEik,
    name: buyerName,
    kind: 'institution',
    isBuyer: true,
    buyerType: (rec.buyerType as string) || null,
    buyerMainActivity: (rec.buyerMainActivity as string) || null,
  });
  const supplierId = await upsertEntity({
    eik: supplierEik,
    name: supplierName ?? '(неизвестен изпълнител)',
    kind: 'company',
    isSupplier: true,
  });

  const lot = String(rec.lotIdentifier ?? '').trim();
  const sourceRef = `${noticeId}:${lot}:${supplierEik ?? normalizeName(supplierName ?? '')}`;
  const amount = parseBgNumber(rec.contractValue ?? rec.lastContractValue);
  const currency = String(rec.contractCurrency ?? rec.currency ?? '').trim() || null;
  const amountEur = toEur(amount, currency);
  const contractDate = parseBgDate(rec.contractDate);
  const sourceUrl = `https://app.eop.bg/today/${noticeId}`;

  const inserted = await sql`
    INSERT INTO contracts (source_ref, notice_id, tender_id, upn, lot_identifier, procedure_type,
      tender_name, subject, cpv_code, cpv_description, type_of_contract, contract_number,
      contract_date, amount, currency, amount_eur, estimated_value, buyer_entity_id,
      supplier_entity_id, offers_count, is_eu_funded, eu_program, direct_award_justification,
      publication_date, source_url, source_day)
    VALUES (${sourceRef}, ${noticeId}, ${Number(rec.tenderId) || null},
      ${String(rec.uniqueProcurementNumber ?? '') || null}, ${lot || null},
      ${String(rec.procedureType ?? '') || null}, ${String(rec.tenderName ?? '') || null},
      ${String(rec.contractSubject ?? '') || null}, ${String(rec.tenderMainCpv ?? rec.mainCpvCode ?? '') || null},
      ${String(rec.tenderMainCpvDescription ?? rec.mainCpvDescription ?? '') || null},
      ${String(rec.typeOfContract ?? '') || null}, ${String(rec.contractNumber ?? '') || null},
      ${contractDate}, ${amount}, ${currency}, ${amountEur},
      ${parseBgNumber(rec.estimatedValue)}, ${buyerId}, ${supplierId},
      ${Number.isFinite(Number(rec.offersCount)) && rec.offersCount !== null ? Number(rec.offersCount) : null},
      ${yesNo(rec.isEuFunded)}, ${String(rec.europeanProgram ?? '') || null},
      ${String(rec.directAwardJustification ?? '') || null},
      ${rec.publicationDate ? String(rec.publicationDate) : null},
      ${sourceUrl}, ${day})
    ON CONFLICT (source_ref) DO NOTHING
    RETURNING id`;

  if (inserted.length && amount != null) {
    await sql`
      INSERT INTO money_flows (source, source_ref, payer_entity_id, recipient_entity_id,
        amount, currency, amount_eur, flow_date, flow_type, description, source_url, meta)
      VALUES ('eop', ${sourceRef}, ${buyerId}, ${supplierId}, ${amount}, ${currency},
        ${amountEur}, ${contractDate ?? day}, 'contract',
        ${String(rec.tenderName ?? rec.contractSubject ?? '') || null}, ${sourceUrl},
        ${JSON.stringify({
          procedureType: (rec.procedureType as string) ?? null,
          cpv: ((rec.tenderMainCpv ?? rec.mainCpvCode) as string) ?? null,
          offersCount: (rec.offersCount as number) ?? null,
          isEuFunded: yesNo(rec.isEuFunded),
        })})
      ON CONFLICT (source, source_ref) DO NOTHING`;
  }
  return inserted.length > 0;
}

// ---------- Основен цикъл ----------
async function main() {
  console.log(`ЕОП ingest: ${FROM} → ${TO}`);
  const done = await sql`SELECT day::text FROM ingest_days WHERE source = ${SOURCE} AND status IN ('done','missing')`;
  const doneSet = new Set(done.map((r) => r.day));
  const days = dayRange(FROM, TO).filter((d) => !doneSet.has(d));
  console.log(`Дни за обработка: ${days.length} (пропуснати като готови: ${dayRange(FROM, TO).length - days.length})`);

  let totalInserted = 0;
  for (let i = 0; i < days.length; i += FETCH_BATCH) {
    const batch = days.slice(i, i + FETCH_BATCH);
    const results = await Promise.allSettled(batch.map(fetchDay));
    for (let j = 0; j < results.length; j++) {
      const day = batch[j];
      const r = results[j];
      if (r.status === 'rejected') {
        console.error(`  ${day}: ГРЕШКА ${r.reason}`);
        await sql`
          INSERT INTO ingest_days (source, day, status, records, error)
          VALUES (${SOURCE}, ${day}, 'error', 0, ${String(r.reason)})
          ON CONFLICT (source, day) DO UPDATE SET status = 'error', error = EXCLUDED.error, loaded_at = now()`;
        continue;
      }
      const { status, records } = r.value;
      let inserted = 0;
      let failed = 0;
      let lastErr = '';
      for (const rec of records) {
        try {
          if (await processRecord(rec as Record<string, unknown>, day)) inserted++;
        } catch (e) {
          failed++;
          lastErr = String(e);
        }
      }
      if (failed) console.error(`  ${day}: ${failed} записа пропуснати, последна грешка: ${lastErr}`);
      totalInserted += inserted;
      const dayStatus = failed > 0 ? 'error' : status === 'missing' ? 'missing' : 'done';
      await sql`
        INSERT INTO ingest_days (source, day, status, records, error)
        VALUES (${SOURCE}, ${day}, ${dayStatus}, ${inserted}, ${failed ? `${failed} failed: ${lastErr}`.slice(0, 500) : null})
        ON CONFLICT (source, day) DO UPDATE SET
          status = EXCLUDED.status, records = EXCLUDED.records, error = EXCLUDED.error, loaded_at = now()`;
    }
    const processed = Math.min(i + FETCH_BATCH, days.length);
    if (processed % 60 < FETCH_BATCH || processed === days.length) {
      console.log(`  ${processed}/${days.length} дни, нови договори: ${totalInserted}`);
    }
  }

  const [c] = await sql`SELECT count(*)::int AS n FROM contracts`;
  const [e] = await sql`SELECT count(*)::int AS n FROM entities`;
  console.log(`Готово. Общо в базата: ${c.n} договора, ${e.n} субекта.`);
  await sql.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
