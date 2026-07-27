import {
  pgTable,
  serial,
  text,
  varchar,
  integer,
  boolean,
  numeric,
  date,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';

/** Общини — попълва се във Фаза 2 (карта), но възложителите „ОБЩИНА X" се връзват още сега. */
export const municipalities = pgTable(
  'municipalities',
  {
    id: serial('id').primaryKey(),
    name: text('name').notNull(),
    nameNormalized: text('name_normalized').notNull(),
    oblast: text('oblast'),
    nuts4: text('nuts4'), // код от GeoJSON картата, напр. BLG52
    nuts3: text('nuts3'), // област, напр. BLG
  },
  (t) => [
    // не-уникален: има две общини „Бяла" (обл. Русе и обл. Варна)
    index('municipalities_name_norm_idx').on(t.nameNormalized),
    uniqueIndex('municipalities_nuts4_uq').on(t.nuts4),
  ],
);

/**
 * Унифицирана таблица за всички страни: фирми, институции (възложители), по-късно и физически лица.
 * Дедупликация по ЕИК; при липса на ЕИК — по нормализирано име (в ETL).
 */
export const entities = pgTable(
  'entities',
  {
    id: serial('id').primaryKey(),
    eik: text('eik'),
    name: text('name').notNull(),
    nameNormalized: text('name_normalized').notNull(),
    kind: text('kind').notNull().default('company'), // company | institution | person
    buyerType: text('buyer_type'),
    buyerMainActivity: text('buyer_main_activity'),
    municipalityId: integer('municipality_id').references(() => municipalities.id),
    isBuyer: boolean('is_buyer').notNull().default(false),
    isSupplier: boolean('is_supplier').notNull().default(false),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('entities_eik_uq').on(t.eik),
    index('entities_name_norm_idx').on(t.nameNormalized),
  ],
);

/** Договори от ЦАИС ЕОП (файл „данни за договори" + стойностни промени от анекси по-късно). */
export const contracts = pgTable(
  'contracts',
  {
    id: serial('id').primaryKey(),
    sourceRef: text('source_ref').notNull(), // noticeId:lot:supplierEik — стабилен ключ за идемпотентен ingest
    noticeId: integer('notice_id').notNull(),
    tenderId: integer('tender_id'),
    upn: text('upn'), // uniqueProcurementNumber, напр. 00193-2026-0041
    lotIdentifier: text('lot_identifier'),
    procedureType: text('procedure_type'),
    tenderName: text('tender_name'),
    subject: text('subject'),
    cpvCode: text('cpv_code'),
    cpvDescription: text('cpv_description'),
    typeOfContract: text('type_of_contract'),
    contractNumber: text('contract_number'),
    contractDate: date('contract_date'),
    amount: numeric('amount', { precision: 18, scale: 2 }),
    currency: text('currency'),
    amountEur: numeric('amount_eur', { precision: 18, scale: 2 }),
    estimatedValue: numeric('estimated_value', { precision: 18, scale: 2 }),
    buyerEntityId: integer('buyer_entity_id')
      .notNull()
      .references(() => entities.id),
    supplierEntityId: integer('supplier_entity_id').references(() => entities.id),
    offersCount: integer('offers_count'),
    isEuFunded: boolean('is_eu_funded').notNull().default(false),
    euProgram: text('eu_program'),
    directAwardJustification: text('direct_award_justification'),
    publicationDate: timestamp('publication_date'),
    sourceUrl: text('source_url').notNull(),
    sourceDay: date('source_day').notNull(),
  },
  (t) => [
    uniqueIndex('contracts_source_ref_uq').on(t.sourceRef),
    index('contracts_buyer_idx').on(t.buyerEntityId),
    index('contracts_supplier_idx').on(t.supplierEntityId),
    index('contracts_date_idx').on(t.contractDate),
  ],
);

/**
 * Унифициран паричен поток: всяка стотинка публични пари на сайта минава оттук.
 * ЕОП договори сега; ИСУН, ДФЗ, общински финанси — следващи фази със същата форма.
 */
export const moneyFlows = pgTable(
  'money_flows',
  {
    id: serial('id').primaryKey(),
    source: text('source').notNull(), // eop | isun | dfz | minfin
    sourceRef: text('source_ref').notNull(),
    payerEntityId: integer('payer_entity_id').references(() => entities.id),
    recipientEntityId: integer('recipient_entity_id').references(() => entities.id),
    amount: numeric('amount', { precision: 18, scale: 2 }),
    currency: text('currency'),
    amountEur: numeric('amount_eur', { precision: 18, scale: 2 }),
    flowDate: date('flow_date'),
    flowType: text('flow_type').notNull(), // contract | subsidy | grant | correction
    description: text('description'),
    sourceUrl: text('source_url').notNull(),
    meta: jsonb('meta'),
  },
  (t) => [
    uniqueIndex('money_flows_source_ref_uq').on(t.source, t.sourceRef),
    index('money_flows_payer_idx').on(t.payerEntityId),
    index('money_flows_recipient_idx').on(t.recipientEntityId),
  ],
);

/**
 * Банан-индекс 🍌 и компонентите му, материализирани от ETL (etl:indicators).
 * score е 0..1; компонентите са в components (jsonb) за разбивката в профила.
 */
export const indicators = pgTable(
  'indicators',
  {
    id: serial('id').primaryKey(),
    entityId: integer('entity_id')
      .notNull()
      .references(() => entities.id),
    role: text('role').notNull(), // supplier | buyer
    score: numeric('score', { precision: 6, scale: 4 }).notNull(),
    components: jsonb('components').notNull(),
    contractsCount: integer('contracts_count').notNull(),
    totalEur: numeric('total_eur', { precision: 18, scale: 2 }).notNull(),
    methodologyVersion: text('methodology_version').notNull(),
    computedAt: timestamp('computed_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('indicators_entity_role_uq').on(t.entityId, t.role),
    index('indicators_score_idx').on(t.role, t.score),
  ],
);

/**
 * Връзки между субекти: консорциум↔член (от ЕОП имената), лице↔фирма
 * (собственик/управител, от Търговския регистър във Фаза 4+).
 */
export const entityLinks = pgTable(
  'entity_links',
  {
    id: serial('id').primaryKey(),
    fromEntityId: integer('from_entity_id')
      .notNull()
      .references(() => entities.id),
    toEntityId: integer('to_entity_id')
      .notNull()
      .references(() => entities.id),
    linkType: text('link_type').notNull(), // consortium_member | owner | manager | partner
    role: text('role'),
    source: text('source').notNull(), // eop-consortium | companybook | ...
    sourceUrl: text('source_url'),
    meta: jsonb('meta'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('entity_links_uq').on(t.fromEntityId, t.toEntityId, t.linkType),
    index('entity_links_to_idx').on(t.toEntityId),
  ],
);

/** Финансови показатели на общините от МФ (data.egov.bg, тримесечно): просрочия и задължения. */
export const municipalFinances = pgTable(
  'municipal_finances',
  {
    id: serial('id').primaryKey(),
    municipalityId: integer('municipality_id')
      .notNull()
      .references(() => municipalities.id),
    period: date('period').notNull(),
    arrearsEur: numeric('arrears_eur', { precision: 18, scale: 2 }),
    liabilitiesEur: numeric('liabilities_eur', { precision: 18, scale: 2 }),
    commitmentsEur: numeric('commitments_eur', { precision: 18, scale: 2 }),
    sourceUrl: text('source_url').notNull(),
  },
  (t) => [uniqueIndex('munfin_mun_period_uq').on(t.municipalityId, t.period)],
);

/** Прогрес на ingest по дни — за идемпотентност и resume. */
export const ingestDays = pgTable(
  'ingest_days',
  {
    id: serial('id').primaryKey(),
    source: text('source').notNull(),
    day: date('day').notNull(),
    status: text('status').notNull(), // done | missing | error
    records: integer('records').notNull().default(0),
    loadedAt: timestamp('loaded_at').defaultNow().notNull(),
    error: text('error'),
  },
  (t) => [uniqueIndex('ingest_days_source_day_uq').on(t.source, t.day)],
);
