# 🍌 Кой яде банана?

Платформа за проследяване на публични средства в България: обществени поръчки,
еврофондове, субсидии — кой ги получава, кой ги възлага и колко концентрирани са.
Всяка цифра води към официалния документ в държавен регистър.

## Стартиране (локално)

```bash
cp .env.example .env
docker compose up -d          # PostgreSQL на localhost:5433
npm install
npm run db:push               # създава схемата + pg_trgm индекси
npm run etl:eop -- --from 2026-06-01 --to 2026-07-09   # пробен ingest (или без аргументи за пълна история от 2020)
npm run municipalities -w @banan/etl   # канонизира 265-те общини по GeoJSON картата
npm run minfin -w @banan/etl           # финансови показатели на общините от МФ (тримесечно)
npm run isun-fetch -w @banan/etl -- isun.xml && npm run isun -w @banan/etl -- isun.xml   # еврофондове от ИСУН (Playwright)
npm run dfz -w @banan/etl              # земеделски субсидии от ДФЗ СЕУ (Playwright, бавно, resume-ва се)
npm run consortiums -w @banan/etl      # разплита ДЗЗД/обединенията в граф връзки (entity_links)
npm run companybook -w @banan/etl      # собственици/управители от ТР (изисква TR_API_KEY в .env)
npm run etl:indicators        # преизчислява банан-индекса 🍌 (пускай след всеки ingest)
npm run dev                   # http://localhost:3100
```

Забележка (Windows): сайтът е на порт **3100**, защото Hyper-V/WinNAT резервира
диапазона около 3000 (`netsh interface ipv4 show excludedportrange protocol=tcp`).

Резервно копие на пълната база (след backfill 2020–2026) има в
`C:\Users\RSN\pg16\banan-dump.sql` — възстановяване: `psql -h localhost -p 5433 -U banan -d banan -f <dump>`.

## Деплой (Vercel + hosted Postgres)

GitHub Pages не може да хоства този проект — сайтът е Next.js със сървърни
заявки към PostgreSQL при всяко зареждане (търсене, банан-индекс, сортиране),
а Pages сервира само статични файлове. Вместо това:

1. **База данни** — създай безплатен Postgres на [Neon](https://neon.tech) или
   [Supabase](https://supabase.com). Вземи **pooled connection string**
   (за Neon: превключи на "Pooled connection" в дашборда — важно за
   serverless, иначе всяка Vercel функция отваря нова връзка).
2. Пусни локално срещу новата база (еднократно, за да я напълниш с данни):
   ```bash
   DATABASE_URL="<pooled-connection-string>?sslmode=require" npm run db:push
   # после etl:eop, municipalities, minfin, isun, dfz, consortiums, etl:indicators
   # със същия DATABASE_URL — виж командите по-горе
   ```
3. **Vercel** — [Import Project](https://vercel.com/new) от `github.com/rsn123/-`:
   - **Root Directory**: `apps/web`
   - **Environment Variables**: `DATABASE_URL` = същият connection string
   - Build/Install командите се засичат автоматично (npm workspaces monorepo)
4. Deploy → сайтът излиза на `<проект>.vercel.app` (може да добавиш и custom domain).

За дневен ъпдейт на данните (нови поръчки/индикатори) пусни ETL скриптовете
срещу hosted `DATABASE_URL` — ръчно или през cron (GitHub Actions/Vercel Cron).

## Структура

- `apps/web` — Next.js сайт (търсене, профили на фирми/възложители)
- `apps/etl` — ingest от отворените данни на ЦАИС ЕОП (`storage.eop.bg`)
- `packages/db` — Drizzle схема: `entities`, `contracts`, `money_flows`, `ingest_days`

## Източници

- ЦАИС ЕОП / АОП — дневни отворени данни: `https://storage.eop.bg/open-data-YYYY-MM-DD/`
- ИСУН (2020.eufunds.bg) — XML експорт на всички проекти 2014–2020 и 2021–2027 (зад F5 bot-защита → Playwright)
- ДФ „Земеделие" (seu.dfz.bg) — публична справка за изплатени субсидии по бенефициент, фин. години 2024–2025 (Oracle APEX → Playwright)
- Министерство на финансите — „Финансови показатели за общините" (data.egov.bg, CC0, тримесечно)
- Граници на общините — yurukov/Bulgaria-geocoding (265 общини, nuts4)
- Следва: Търговски регистър (свързани лица, Фаза 4)

## Страници

- `/` — обобщение, класация „Най-узрели банани", топ изпълнители/възложители
- `/karta` — choropleth карта на 265-те общини (възложени средства / банан-индекс)
- `/obshtina/[nuts4]` — профил на община: поръчки, топ изпълнители, финансово здраве от МФ
- `/subekt/[id]` — профил на фирма/институция с банан-индекс и сортируеми договори
- `/metodologia` — формулата на банан-индекса и източниците

## Принципи

1. Само официални първоизточници, с препратка при всяка стойност.
2. Показваме проверими факти и статистика, не обвинения.
3. Идемпотентен ingest — може да се пуска многократно без дублиране.
