# Рефакторинг: прагматична чиста архітектура

> **Статус:** ✅ виконано (2026-12-15) · фази 0–4, 7, 8.1–8.3 (2026-10-22/23), фази 5–6 (сканер, скрейпер) — 2026-12-15 · 7.4 відкладено рішенням людини · ручні test-cases 7–9 (живі скани) не проходили — для людини; решту ручних test-cases в UI людина теж не проходила

## Контекст

Мета людини (2026-10-22): розділити складний код на менші окремі частини, прагматична «чиста архітектура», оновити
документацію (далі — `/docs-audit`). Обсяг — `server/` і `web/`. Глибина — прагматична: тонкі маршрути → сервіси →
репозиторії (SQL), без DI-контейнерів і без шарів «заради шарів».

**Головне правило:** поведінка не змінюється. Кожна фаза — окремий PR з зеленим `npm run check` + `npm run build`.
Ті самі SQL-запити і та сама їх кількість (Turso-економія, `AGENTS.md`): переносимо, а не переписуємо.

### Що показав аналіз (2026-10-22)

| # | Знахідка | Де | Впевненість |
|---|---|---|---|
| A1 | **SQL розкиданий по шарах.** Лише AI має свій репозиторій (`analysis/repo.ts`); решта пише SQL прямо в маршрутах, сканері, скрейпері | `routes/searches.ts` (найбільше), `routes/projects.ts`, `routes/categories.ts`, `routes/listings.ts`, `routes/logs.ts`, `scanner/verifyScan.ts`, `scanner/scanRunLifecycle.ts`, `scanner/scanFinalize.ts`, `scanner/analyzeScan.ts`, `scanner/searchLoader.ts`, `categories/tree.ts`, `analysis/baseCriteria.ts`, `analysis/remap.ts` | висока |
| A2 | **Бізнес-логіка в маршрутах.** Маршрут сам будує `UPDATE` з полів, рахує сусіда для сортування, агрегує `param-keys` / `filter-options`, виконує весь use-case перейменування базових критеріїв (≈110 рядків) | `routes/searches.ts`, `routes/projects.ts`, `routes/categories.ts` → `POST /api/categories/:id/criteria/remap` | висока |
| A3 | **Скрейпер (збір з OLX) пише в БД.** `normalizer.ts` змішує розбір даних OLX і upsert у `listings`; `statusEngine.ts` і `refilter.ts` — доменні правила разом із SQL | `scraper/normalizer.ts`, `scraper/statusEngine.ts`, `scraper/refilter.ts` | висока |
| A4 | **Дубль циклу варіантів запиту.** `runDeepScanFromPlan` (≈170 рядків) повторює цикл «синоніми → GraphQL → HTML-fallback → злиття → пауза», який уже є в `fetchAllQueries` | `scanner/analyzeScan.ts` ↔ `scanner/fetchOrchestrator.ts` | висока |
| A5 | **Кеш планів глибокого скану змішано з аналізом.** `planCache`, TTL і `isAnalysisFresh` живуть у тому ж файлі, що зондування | `scanner/analyzeScan.ts` | висока |
| A6 | **Однакова обробка помилок у кожному маршруті:** `try/catch → app.log.error → 500 {error}`, ручні `404 «Пошук не знайдено»` | `routes/searches.ts` та інші | висока |
| A7 | **CLI-скрипти в корені `server/src/`** поруч із `index.ts` | `scan.ts`, `collectCategories.ts`, `copyProd.ts`, `jevPilot.ts`, `jevProbe.ts`, `llmEval.ts`, `migratePostedAt.ts` | висока |
| A8 | Імпорт «убік»: `scraper/localFilters.ts` бере `parseBullets` з `analysis/text.ts` | `scraper/localFilters.ts` | середня (дрібне) |
| W1 | **Фронтенд уже шаровий** (`api/` — хуки TanStack Query, `hooks/`, `utils/`, `stores/`, компоненти без прямих запитів). Потрібні лише тактичні розрізи великих файлів | `ScanPlanReportDialog.tsx`, `CategoryFilter.tsx`, `useSearchActionPanel.ts`, `SearchFiltersDrawer.tsx`, `table/columns.tsx` | висока |

Поза скоупом: `jevPilot.ts` (інструмент розробника; лише переноситься в `cli/`), промпти (`analysis/prompts.ts` — єдине
джерело за інваріантом, великий за змістом, не за логікою), схема БД.

## Цільова архітектура (сервер)

```
routes/        HTTP: розбір запиту, валідація, виклик сервісу, код відповіді. Без SQL.
services/      use-cases CRUD-сутностей (searches, projects, listings, logs). Без Fastify.
scanner/       use-cases скану (як зараз), без SQL — через репозиторії.
analysis/      AI-логіка (як зараз), без SQL — через репозиторії.
categories/    дерево категорій (як зараз), без SQL.
scraper/       лише OLX: запити, розбір, нормалізація, чисті доменні правила. Без БД.
db/            db.ts (клієнт, initDb), schema.sql, repos/<сутність>.ts — ЄДИНЕ місце SQL.
cli/           точки входу npm-скриптів.
errors.ts      NotFoundError / BadRequestError / ConflictError → один обробник помилок Fastify.
```

Напрям залежностей: `routes → services/scanner/analysis/categories → scraper (чисте) + db/repos → db.ts`. Знизу
вгору — заборонено (перевірка — крок 1.4).

## Файли

| Файл | Зміна | Залежності |
|---|---|---|
| `src/errors.ts` (новий) | створити | блокує фази 2–5 |
| `server/src/index.ts` | обробник помилок (`setErrorHandler`) | після 1.2 |
| `server/src/db/repos/*.ts` (`searches`, `projects`, `listings`, `scanRuns`, `categories`, `baseCriteria`, `logs`, `analysis`) | створити | блокує фази 2–6 |
| `analysis/repo.ts` | ✅ перенесено в `server/src/db/repos/analysis.ts` | фаза 4 |
| `server/src/services/{searches,projects,listings,logs}.ts` | створити | фази 2–3 |
| `server/src/routes/*.ts`, `routes/analysis/*.ts` | спростити до HTTP | після своїх сервісів |
| `src/analysis/baseCriteriaRemap.ts` (новий) | створити (use-case з маршруту) | фаза 4 |
| `src/scanner/planCache.ts` (новий) | ✅ створено (з `analyzeScan.ts`) | фаза 5 |
| `server/src/scanner/analyzeScan.ts`, `fetchOrchestrator.ts` | ✅ спільні цеглини циклу варіантів (не єдиний цикл — див. 5.2) | фаза 5 |
| `server/src/scraper/normalizer.ts` | ✅ чистий розбір і `planListingWrites`; SQL → `db/repos/listings.ts`, запис → `scanner/listingWrites.ts` | фаза 6 |
| `server/src/scraper/statusEngine.ts`, `refilter.ts` | ✅ чисті рішення лишились; запис → `db/repos/listings.ts`; `refilter.ts` → `services/refilter.ts` | фаза 6 |
| `server/src/cli/*.ts` | перенести CLI-скрипти | фаза 1 |
| `server/package.json` | шляхи CLI-скриптів | фаза 1 |
| `check-layers.mjs` (новий, у `scripts/`), `package.json` (`check`) | створити перевірку шарів; ✅ строгий за замовчуванням (6.5) | фаза 1 |
| `web/src/...` (5 файлів W1) | розрізати на підкомпоненти/хуки | фаза 7 |
| `docs/architecture.md`, `docs/structure.md`, `AGENTS.md` («Конвенції»), `docs/development.md` | оновити | кожна фаза + фаза 8 |

## Кроки

Кожна фаза: гілка `refactor/<фаза>` → правки → `npm run check` + `npm run build` → локальний smoke (`npm run dev`,
test-cases фази) → оновити `architecture.md`/`structure.md` → PR → зелений CI → злиття лише з «так» людини
(злиття = деплой).

### Фаза 0. Страхувальна сітка (тести до правок)

- [x] 0.1 Перевірити, які маршрути вже покриті тестами (`routes/*.test.ts`: searches, listings, categories,
      analysis/criteria; relevance і matching — через `analysis/jevEngine.test.ts`).
- [x] 0.2 Додати характеризаційні тести (фіксують поточну поведінку) там, де їх нема: `routes/projects.test.ts`
      (CRUD + `move`), `routes/logs.test.ts`; у `routes/searches.test.ts` — `move`, `delete` (каскад), `param-keys`,
      `filter-options`, `last-analysis`, якщо бракує.
      Зроблено: усі маршрути `searches.ts` без звернення до OLX (+ `run-plan` 400/410, `stop`, `verify` 404, `stats`,
      `scan-status`); `PATCH /api/listings/:id` у `routes/listings.test.ts` (ручний статус, override AI і активності).
- [x] 0.3 Тест на `runDeepScanFromPlan` з підміненим fetcher-ом: кілька варіантів, збій пізнього варіанта (скан не
      падає, warning), прострочений план → 410-гілка (перед фазою 5).
      Зроблено: `scanner/variantLoop.test.ts` — обидва цикли (звичайний скан із синонімами і глибокий за планом),
      тексти warning/error дослівно, одноразовий токен, чужий план.
- [x] Verify: `npm test` зелений; нові тести проходять на поточному коді **без** змін коду.

> **Знахідка фази 0 (для фази 5):** цикли відрізняються не лише рядком журналу (`variant` / `plan-variant`), а й
> прогресом (кумулятивний `maxTotal` проти наперед порахованого `plannedTotal`), перевіркою «Зупинити» на початку
> кожного варіанта (лише в плані) і обробкою одного варіанта (звичайний скан делегує `fetchWithFallback` без
> multi-query-нот). Злиття — лише з параметрами під ці відмінності; якщо виходить складніше за дубль — лишити
> дубль і винести спільні шматки (рішення людини на фазі 5).

### Фаза 1. Каркас

- [x] 1.1 Перенести CLI-скрипти в `server/src/cli/` (`git mv`), виправити імпорти й `server/package.json`.
      Шляхи до `server/data/` у `copyProd`, `jevPilot`, `jevProbe`, `llmEval` — на рівень глибше.
- [x] 1.2 `server/src/errors.ts`: `HttpError` + `NotFoundError`, `BadRequestError`, `ConflictError`, `GoneError`
      (410 для застарілого плану) з `statusCode`.
- [x] 1.3 Глобальний обробник уже був у `index.ts` і відповідав `{ error: message }` з `err.statusCode` (5xx — у
      журнал `app_logs`). Винесено без змін у `server/src/routes/errorHandler.ts`; тести роутів отримують той самий
      обробник через `testApp()` (`server/src/test/app.ts`).
      ⚠ Для фаз 2–4: прибрати `try/catch` з роуту = його 500 почне писатися в журнал `app_logs` (зараз роути пишуть
      лише `app.log.error` у stdout). Де це небажано — лишати локальний `catch`.
- [x] 1.4 `scripts/check-layers.mjs` у `npm run check` (`npm run layers:check`): правила для `routes/`, `services/`,
      `scraper/`, `db/`, `scanner/`, `analysis/`, `categories/`, `cli/`. Режим «лише звіт» на старті показав рівно
      знахідки A1/A3: 12 файлів у `routes/` і `scraper/` + 9 у доменних модулях. «Строгий» (`--strict`) — після фази 6.
- [x] Verify: `npm run check`, `npm run build` зелені; `npm run scan` і `npm run llm:eval` стартують з нового шляху
      (друкують підказку без аргументів); зібраний сервер (`node dist/index.js`) на 404/400 відповідає `{ error }`
      як раніше.

### Фаза 2. Пошуки (`searches`) — найбільший маршрут

- [x] 2.1 `db/repos/searches.ts` + `db/repos/scanRuns.ts` (+ `db/repos/listings.ts` — params і поля фільтрів):
      SQL з `routes/searches.ts` дослівно.
- [x] 2.2 `services/searches.ts`: create (сортування згори), update (+ перерахунок `filtered_out` і автокатегорії),
      delete (каскад), move, paramKeys, filterOptions, lastAnalysis, stats.
- [x] 2.3 `routes/searches.ts` → лише HTTP; 404/400 — через `errors.ts`. Рішення людини 2026-10-22 — варіант Б
      (5xx не-скан-роутів ідуть у журнал `app_logs` через глобальний обробник). Виняток — скан-роути (`scan`,
      `scan/analyze`, `scan/run-plan`, `verify`): лишили власний `catch`, бо збій скану вже пише в журнал `withScanRun`
      (без подвійного запису); `run-plan` 410 — у фазі 5 (`GoneError` зі сканера).
- [x] Verify: `routes/searches.test.ts` зелений без зміни очікувань.

### Фаза 3. Проєкти, оголошення, журнал

- [x] 3.1 `projects`, `listings`, `logs`: репозиторій + сервіс + тонкий маршрут (як фаза 2). Правило ручного PATCH
      оголошення (`status_source='manual'`, `miss_count=0`, `ai_relevant_source='manual'`) — у
      `db/repos/listings.ts` → `applyManualPatch` (SQL-фрагменти з `datetime('now')`), валідація — у сервісі.
- [x] Verify: тести маршрутів зелені (без зміни очікувань); `layers:check` — у `routes/` лишились лише AI і категорії.
      **Звірка на реальних даних (2026-10-22):** локальна копія проду, сервер до/після на `:3099`, 52 GET-відповіді
      (списки, `listings` з сортуванням, `filter-options`, `param-keys`, `stats`, `scan-status`, `last-analysis`,
      пошук в описі, деталі, журнал, 404) — 0 розбіжностей байт-у-байт.
      Ручні test-cases 1–5 в UI агент не проходив (замінено звіркою API); людині — за бажанням.

### Фаза 4. Категорії й AI

- [x] 0.4 (перед фазою 4) Характеризаційні тести записів AI — `server/src/routes/aiCommit.test.ts`: мінуси/плюси (replace,
      append без дублів), AI Вибір (скидання старих рангів, чужий пошук), релевантність (ручний override не перетирається).
- [x] 4.1 Use-cases remap → `server/src/analysis/criteriaRemap.ts` (замість окремого `baseCriteriaRemap.ts` — обидва remap
      разом): `remapCategoryCriteria` (з `routes/categories.ts`) і `remapSearchCriteria` (з `routes/analysis/criteria.ts`);
      маршрути лише викликають, помилки — `HttpError`. Окремий unit-тест не знадобився: обидва покриті тестами роутів.
- [x] 4.2 SQL з `routes/categories.ts`, `categories/tree.ts`, `analysis/baseCriteria.ts`, `analysis/remap.ts`,
      `routes/analysis/*`, `routes/aiPicks.ts`, `routes/relevance.ts` → `db/repos/{categories,analysis}.ts`
      (`baseCriteria` — у `categories`); `analysis/repo.ts` → `db/repos/analysis.ts` (`git mv`; ліміт кандидатів AI Вибору
      тепер параметр — `db/` не імпортує `analysis/`). Batch зі statements кількох репозиторіїв — `db/repos/batch.ts`.
- [x] Verify: усі тести зелені без зміни очікувань; `layers:check` — `routes/`, `analysis/`, `categories/` чисті (лишились
      сканер і скрейпер — фази 5–6). **Звірка на реальних даних:** 13 GET-відповідей (дерево категорій, набори категорій,
      ефективні критерії пошуків, 404) до/після — 0 розбіжностей. Test-case 6 (UI) агент не проходив.

### Фаза 5. Сканер

- [x] 5.1 `scanner/planCache.ts`: `planCache`, TTL, `isPlanCached`, `isAnalysisFresh`, очищення (+ `cachePlans` — новий
      токен, `takeCachedPlan` — одноразово забрати план свого пошуку).
- [x] 5.2 Прибрати дубль A4: спільний цикл варіантів у `fetchOrchestrator.ts` з параметром «як отримати один
      варіант» (звичайний fetch / за планом). `runDeepScanFromPlan` лише готує план і викликає спільний цикл.
      Тексти warning/notes і прогрес (`stage`, `subDone`) — байт-у-байт як зараз.
      **Рішення (2026-12-15): лише спільні шматки, без одного циклу з параметром.** Один цикл потребував би
      п'яти перемикачів, кожен під одного викликача: формула прогресу (кумулятивний `maxTotal` проти наперед
      порахованого `plannedTotal` і «Підготовка…»), перевірка «Зупинити» на початку варіанта (лише план), обробка
      одного варіанта (звичайний делегує `fetchWithFallback` без multi-query-нот, план — ні; лише план бере
      `visibleTotalCount` і ставить `partial` за warning), журнал збою (`variant` / `plan-variant`, інший об'єкт
      помилки й поля) і власний HTML-fallback плану — це прапорці «хто питає» (`development.md` §8). Винесено в
      `fetchOrchestrator.ts`: `multiQueryNote`, `UNION_COVERAGE_NOTE`, `variantStage` (етап «Синонім/Аналіз «…»
      (i/n) · …»), `pauseBetweenVariants` (пауза й її етап — три цикли, разом з аналізом), `MergedVariants`
      (злиття по `olxId` + лічильники). Тексти й прогрес закріплено тестами `scanProgress.test.ts` і
      `variantLoop.test.ts`; запис SQL/прогресу/журналу сценаріїв до і після — без розбіжностей.
- [x] 5.3 SQL з `verifyScan.ts`, `scanRunLifecycle.ts`, `scanFinalize.ts`, `searchLoader.ts`, `analyzeScan.ts` →
      `db/repos/{scanRuns,listings,searches}.ts`. Тексти SQL — дослівно (включно з пробілами); `runVerify` перевіряє
      пошук наявним `searchExists` (той самий `SELECT id FROM searches WHERE id = ?`); у сканері — лише рішення,
      тексти нот і розбір JSON пошуку (`loadSearch`).
- [x] Попутні виправлення (окремі коміти `fix`): **B2** — збій `INSERT INTO scan_runs` у `withScanRun` лишав
      abort-прапорець пошуку (`isAnyScanRunning()` → `true`, `POST /api/categories/collect` → 409 до перезапуску) —
      тепер прапорець знімається, тест у `scanRunLifecycle.test.ts`. **B4 + R2** — `POST /scan` і `/scan/analyze`
      для невідомого пошуку відповідали 500, тепер 404 (`requireScanSearch` → `NotFoundError`, той самий текст
      «Search N не знайдено»); застарілий план — `GoneError` (`PLAN_STALE_ERROR`) замість пошуку «застарів» у тексті;
      scan/analyze/run-plan/verify у `routes/searches.ts` — один хелпер `runScanRoute` (`HttpError` → свій код,
      інше → 500). Тести 404 — у `routes/searches.test.ts`.
- [x] Verify (автоматично): тести фази 0.3 + `fetchOrchestrator`, `scanFinalize`, `scanRunLifecycle`, `verifyScan`,
      `scanProgress`, `analyzeScan`, `searchLoader`, `variantLoop` зелені; запис SQL (тексти, аргументи, порядок,
      batch-і) і прогресу сценаріїв скану/аналізу/плану/verify до і після кожного кроку — без розбіжностей (крім
      класу/коду помилки в B4).
- [ ] test-cases 7–8 (звичайний і глибокий скан — живі запити до OLX, ввічливо: по одному) — для людини.

### Фаза 6. Скрейпер без БД

- [x] 6.1 `normalizer.ts`: чистий розбір (`parsePrice`, дати, `hasBusinessChange`) лишається; `upsertListings`,
      `loadExistingByOlxId`, `selectKnownOlxIds` → `db/repos/listings.ts` (статементи й батчі — ті самі).
      Зроблено так: рішення upsert-у — чиста `planListingWrites` у `normalizer.ts` (нормалізація, new_count,
      filtered_out, «UPSERT чи touch»); SQL (`UPSERT_SQL`, touch, `loadExistingByOlxId`, `selectKnownOlxIds`,
      `writeScannedListings`) — у `db/repos/listings.ts`; сам `upsertListings` (читання фільтрів → наявні рядки →
      рішення → запис → скидання кешу тексту) — у `scanner/listingWrites.ts`, бо поєднує репозиторій, кеш і
      правила фільтрів, а `db/` не має знати про домен. Типи рядка й параметрів — `types/listings.ts`.
      Тести upsert лишились у `normalizer.test.ts` (змінено лише імпорт).
- [x] 6.2 `statusEngine.ts`: функція «які статуси змінити» (чиста) + запис через репозиторій одним атомарним
      `db.batch` (як зараз — неідемпотентне `miss_count + 1`). Чисті `coverageWindowFloor` і `decideCoverageMisses`
      лишились у `statusEngine.ts`; `listCoverageCandidates` (той самий SELECT із 4 варіантів WHERE) і
      `applyCoverageMisses` (один `db.batch(…, 'write')`) — у `db/repos/listings.ts`; `applyScanStatuses` — у
      `scanner/listingWrites.ts`. Атомарність закріплено тестом (усі UPDATE-и одним batch навіть понад `BATCH_CHUNK`;
      збій batch → жоден `miss_count` не змінено).
- [x] 6.3 `refilter.ts` → `services/` (читання/запис через репозиторій), правила фільтрів лишаються в
      `localFilters.ts`. → `services/refilter.ts`: читає `getLocalFiltersText`/`listRefilterRows`, пише
      `updateFilteredOut` (той самий `UPDATE` через `dbBatchChunked`); тест переїхав разом із файлом (змінено лише
      шлях імпорту).
- [x] 6.4 `parseBullets` (A8) → спільний модуль без залежності `scraper → analysis`. → `server/src/bullets.ts`
      (`BULLET_PREFIX`, `parseBullets`, `formatBullets`, `appendBullets` — пара формату pros/cons разом);
      `scraper/` тепер заборонено імпортувати `analysis/` у `check-layers.mjs`. Поведінку закріплено
      `bullets.test.ts` (спершу на старому місці).
- [x] 6.5 `check-layers.mjs` → строгий режим. → строгий за замовчуванням (порушення → вихід 1, отже
      `npm run check` і CI падають); `--report` — лише звіт, `--strict` прийнято як no-op для сумісності.
      Порушень: 0 (на старті фази 5 — 8).
- [x] Verify (автоматично): `normalizer.test.ts`, `statusEngine.test.ts`, `refilter.test.ts`, `localFilters.test.ts`,
      `bullets.test.ts` зелені; запис SQL upsert-у, вікна покриття й перерахунку `filtered_out` — без розбіжностей.
- [ ] test-cases 7, 9 (живий скан і статуси після нього) — для людини.

### Фаза 7. Фронтенд — тактичні розрізи

- [x] 7.1 `ScanPlanReportDialog.tsx` (381 → 138 рядків): `formatNumber`/`formatDuration`/`formatShortDateTime` — у
      `utils/format.ts`; `ScanPlanSummary`, `QuerySection`, `PriceSpectrum`, `ScanPlanWarnings`, `StatChip`, `InfoTooltip`,
      `scanPlanText` — у `action-panel/scan-plan/`.
- [x] 7.2 `CategoryFilter.tsx` (306 → 180): `CategoryRow`, `CountChip` — у `local-filters/category-tree/`;
      `collectBranchKeys` — у `utils/categoryCounts.ts`.
- [x] 7.3 `useSearchActionPanel.ts` (285 → 138): двофазний deep-скан — `hooks/useScanPlanReport.ts`; `isUserAbort`,
      `describeScanResult`, `estimateDeepScan` — `utils/scanRun.ts`. Інтерфейс хука для `SearchActionPanel` не змінився.
- [ ] 7.4 `SearchFiltersDrawer.tsx`, `table/columns.tsx` — не робили (рішення людини 2026-10-22: фази 4, 7, 8). Обидва
      файли — переважно розмітка/визначення колонок, змішаних відповідальностей помітно менше; лишити як є, доки не
      знадобиться правка.
- [x] Verify: `tsc --noEmit` (+ разово `--noUnusedLocals` для нових файлів), `npm run build`. Браузер агента (wmux,
      локально, пошук «iphone»): «Сканувати» → «Аналіз перед сканом» — збережений звіт (дата, час, картки, примітка
      фільтра ціни, спектри синонімів, «Вікно покриття пропущено.», «План застарів», обидві кнопки) без запитів до OLX;
      «Дії з пошуком» → «Фільтри» — дерево «Категорії» з лічильниками, «Згорнути все» / «Розгорнути все» працюють;
      помилок у консолі немає. Запуск скану й зміну фільтрів не натискали.

### Фаза 8. Документація

- [x] 8.1 `architecture.md` §4 «Модулі бекенду» — шари й напрям залежностей; `structure.md` — нові теки (оновлювались у
      кожній фазі).
- [x] 8.2 `AGENTS.md` → «Конвенції»: правило шарів (маршрути без SQL, SQL лише в `db/repos/`, `layers:check`; сканер і
      скрейпер — ще ні). Підстава — доручення людини 2026-10-22 «зроби фази 4, 7 та 8».
- [x] 8.3 `/docs-audit` (2026-10-23): відновлено втрачений у фазі 4 рядок `copyDb.ts` у `structure.md`; оновлено
      `structure.md` (перенесений `repo.ts`), шляхи до плану в коментарях `web/`, P-006 (маршрути покрито), UA в
      `olx-api.md` → посилання на константу, `development.md` (`layers:check`), поле `source` двох інструкцій без PR/хеша
      (рішення людини → `rules.md` п. 2); `current.md` — у закритті сесії. Журнал `olx-api.md` §6 не чіпали (історія).
- [ ] 8.4 План → ✅, `git mv` у `docs/plans/old/` — лише після фаз 5–6 (або рішення людини їх закрити). Тоді ж
      оновити посилання на план в `AGENTS.md` і `architecture.md` (§4) — вони не історичні. Статус ✅ поставлено
      2026-12-15; `git mv` у `old/` не робили — після ручних test-cases 7–9 людиною.

## Test-cases

Автоматичні — Vitest (фаза 0 і наявні). Ручні — нижче; **перед передачею людині агент проходить кожен шлях у браузері
й звіряє назви з екраном** ([manual-test-cases](../instructions/manual-test-cases.md)). Усі — локально (`npm run dev`,
http://localhost:5173), без платних AI-кнопок.

| # | Що зробити | Що маєш побачити |
|---|---|---|
| 1 | Ліва панель → кнопка «Новий пошук» → заповнити назву й запит → зберегти | Новий пошук з'явився **першим** у списку своєї групи |
| 2 | У рядку пошуку кнопка «Дії з пошуком» → «Редагувати» → змінити назву → зберегти | Назва в лівій панелі оновилась; таблиця не порожня |
| 3 | Відкрити пошук → кнопка «Фільтри» → змінити ціновий діапазон → застосувати | Таблиця перерахувалась; числа біля категорій у фільтрі «Категорії» дорівнюють «Всього» (як до рефакторингу) |
| 4 | У рядку пошуку кнопки «Пересунути вгору» / «Пересунути вниз» | Пошук міняється місцями з сусідом лише всередині свого проєкту |
| 5 | «Дії з проєктом» → «Перейменувати»; потім «Дії з пошуком» → «Перемістити в проєкт» → «Без проєкту» | Проєкт перейменовано; пошук переїхав у групу «Без проєкту» |
| 6 | Відкрити діалог базових плюсів і мінусів категорії → перейменувати власний пункт | Пункт перейменовано; у пошуках цієї категорії оголошення з цим пунктом показують нову назву |
| 7 | Обраний пошук → звичайний скан | Скан завершується без помилки; лічильники «нових» і час останнього скану оновились |
| 8 | Обраний пошук → «Аналіз перед сканом» → у звіті запустити глибокий скан | Звіт (діапазони, запити) як раніше; прогрес іде, скан завершується; на кількох синонімах — етапи «Синонім «…» (1/N)» |
| 9 | Після скану 7 — таблиця оголошень | Статуси (нові / неактивні) як до рефакторингу; ручні статуси не змінились |

## Відкат

- Кожна фаза — окремий PR без зміни схеми БД і даних: відкат = revert PR (або Render «Rollback» на попередній
  деплой, `deploy-render-turso.md` → «Реліз, відкат, бекап»).
- Найризиковіші — фази 5 і 6 (скан, upsert, статуси): зливати окремо, після злиття — `npm run smoke` і один звичайний
  скан на проді з моніторингом ([prod-scan-monitoring](../instructions/prod-scan-monitoring.md)). Помилка → revert,
  дані не постраждають (лише перенесення коду, SQL той самий).

## Ризики

| Ризик | Захист |
|---|---|
| Непомітна зміна поведінки (коди відповідей, тексти помилок, порядок записів) | Характеризаційні тести фази 0 до правок; SQL переноситься дослівно |
| Більше запитів до Turso після розділення (напр., `getSearch` двічі) | На кожен use-case — та сама кількість запитів; рев'ю дифу на нові `dbGet`; за сумніву — `turso-reads-playbook` |
| Фаза 5 ламає тексти прогресу / warning, на які дивиться UI (`ScanWarningSummary`) | Тест 0.3 перевіряє тексти дослівно |
| Атомарність: `statusEngine` (`miss_count + 1`) рознесено на кілька batch | Лишити один атомарний `db.batch`; тест на повторний виклик |
| Розмір PR, втома рев'ю | Одна фаза — один PR; фази 2–4 можна дробити далі по маршрутах |
