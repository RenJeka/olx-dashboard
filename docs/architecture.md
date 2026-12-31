# Архітектура — OLX Dashboard

> Технічний огляд реалізації. Канон вимог і рішень — у [`olx-monitor-spec.md`](./olx-monitor-spec.md).
> Деталі запитів до OLX (URL, параметри, заголовки, селектори) — у [`olx-api.md`](./olx-api.md).
> Дерево файлів і призначення кожного модуля — у [`structure.md`](./structure.md).
> Детальна доменна механіка (скани, вікно покриття, verify, override) — у [`business-rules.md`](./business-rules.md).
> Інваріанти й конвенції, обовʼязкові при змінах, — у [`../AGENTS.md`](../AGENTS.md).

## 1. Огляд

Персональна single-user система моніторингу оголошень OLX.ua: збір через GraphQL API OLX
(HTML-fallback вимкнено — `olx-api.md` §3) → SQLite/libSQL → React-таблиця + AI-аналіз описів. Локальний запуск
(файл БД) або деплой Render + Turso за Google-OAuth «воротами» (Notion/cron — Етап 4).

Поточний стан: **реалізовано Етапи 1–2** і низку фіч поза етапами (див.
[`olx-monitor-spec.md` §3–4](./olx-monitor-spec.md)); історично Етап 1 включав міграцію збору на GraphQL
(основний метод; HTML — fallback, [`plans/graphql-migration.md`](./plans/old/graphql-migration.md))
і міграцію фронтенду на Chakra UI v3. Етапи 3–4 — у
[`olx-monitor-spec.md` §4](./olx-monitor-spec.md).

## 2. Стек

| Шар | Технологія |
| --- | --- |
| Monorepo | npm workspaces (`server/` + `web/`) |
| Backend | Node.js 22 LTS, TypeScript (strict), Fastify 5, @libsql/client (Turso/libSQL, async; локально `file:`), cheerio |
| Frontend | React 18, Vite 6, TanStack Query v5, TanStack Table v8, Chakra UI v3 (+ next-themes) |
| Кеш | Redis (Redis Cloud Free, клієнт `redis`) — опційно (`REDIS_URL`), лише текст для пошуку в описі |
| Тести | Vitest в обох workspace: `server/` — тимчасова БД libSQL, маршрути через `inject`; `web/` — чисті функції в середовищі `node` (без браузера й jsdom). Підхід — [`development.md`](./development.md) §7 |
| Збір даних | GraphQL `POST /apigateway/graphql` (основний); `fetch` + cheerio HTML-парсинг (fallback). БЕЗ браузера/Playwright |

## 3. Архітектура та потік даних

```mermaid
flowchart LR
    subgraph web [web/ — React SPA :5173]
        UI[Searches + ListingsTable]
        QC[TanStack Query<br/>api/client.ts]
        UI --> QC
    end

    subgraph server [server/ — Fastify :3001]
        R1[routes/searches.ts<br/>CRUD + /scan]
        R2[routes/listings.ts<br/>GET listings]
        SC[scanner/\nrunScan]
        GQ[scraper/graphql/<br/>GraphqlOlxFetcher — основний]
        FE[scraper/olxFetcher.ts<br/>HtmlOlxFetcher — fallback]
        NR[scanner/listingWrites.ts<br/>upsert + статуси → db/repos]
        DB[(db/db.ts<br/>@libsql/client — Turso/file:)]
        R1 --> SC
        SC --> GQ
        SC -. "якщо GraphQL упав" .-> FE
        SC --> NR
        NR --> DB
        R1 --> DB
        R2 --> DB
    end

    QC -- "/api (Vite proxy)" --> R1
    QC -- "/api (Vite proxy)" --> R2
    GQ -- "POST /apigateway/graphql" --> OLX[(www.olx.ua)]
    FE -- "GET HTML сторінки пошуку" --> OLX
```

**Сценарій сканування** (`POST /api/searches/:id/scan` або CLI `npm run scan`):

1. `scanner.runScan(searchId, options?: { deep?: boolean })` читає рядок `searches`,
   парсить `api_filters` (JSON) у `SearchConfig`.
2. Створює запис у `scan_runs` (`started_at`, `kind` = `'deep'` якщо `options.deep`, інакше
   `'normal'`).
3. `GraphqlOlxFetcher.fetchSearch(search, options?)` шле ≤3 POST-запити (offset 0/40/80,
   затримка 1–2 с, заголовки з [`olx-api.md` §2.3](./olx-api.md)) → структуровані
   `RawListing[]` (ціна числом, ISO-дати, `params`) + `exhausted` (остання сторінка `< 40`).
   Якщо GraphQL упав — scanner автоматично повторює скан через `HtmlOlxFetcher`
   (cheerio-парсинг сторінки пошуку, `exhausted` завжди `false`) і фіксує позначку fallback
   у `scan_runs.warning`. При `options.deep` — батчі по 3 запити з паузою 3–6 с,
   ціль `min(26, ceil(visible_total_count/40))` (26 = межа вікна пагінації GraphQL OLX,
   `offset ≤ 1000`; деталі — `olx-api.md` §2.9). Якщо GraphQL вперся у це вікно посеред
   скану (`ListingError` на `offset > 0` з уже зібраними оголошеннями) — скан завершується
   **частковим успіхом** (`exhausted=false`, `warning` записується у `scan_runs.warning`),
   HTML-fallback не запускається. Після кожного запиту/сторінки викликається
   `options.onProgress(done, total)`, який scanner записує у
   `scan_runs.requests_done`/`requests_total`.
4. `scanner/listingWrites.upsertListings()` (рішення — чисті `scraper/normalizer.ts`: `planListingWrites`,
   SQL — `db/repos/listings.ts`: `loadExistingByOlxId`/`writeScannedListings`) використовує структуровані поля (GraphQL) або парсить сирі
   рядки (HTML), робить upsert по `olx_id`, рахує `new_count`, обчислює `filtered_out`
   (`localFilters.evaluateFilteredOut`) і — для GraphQL-даних — застосовує миттєвий
   `olx_status`-disable/reactivate. **Оптимізовано під Turso** (кожен `execute` — мережевий
   round-trip): замість циклу «EXISTS → upsert → read-back → UPDATE filtered_out» на кожен
   рядок — один bulk-`SELECT` наявних полів по `olx_id` (чанками), злиття COALESCE-значень і
   `filtered_out` рахуються в пам'яті, а всі upsert-и (з уже вписаним `filtered_out`) ідуть
   `dbBatchChunked` — порціями по `BATCH_CHUNK`, кожна порція окремою транзакцією (upsert по `olx_id`
   ідемпотентний: частково записаний скан безпечний). Скан на N оголошень — ~2 round-trip
   замість ~4N. **Діф перед записом** (`plans/turso-write-optimization.md`): bulk-`SELECT`
   тягне й бізнес-поля, і `hasBusinessChange()` лишає у `db.batch` повний UPSERT **лише** для
   нових / HTML / реально змінених GraphQL-рядків; незмінні рядки отримують дешевий `last_seen_at`/
   `miss_count` touch (`TOUCH_PREFIX`/`TOUCH_SUFFIX`) з throttle once/day (SQL-WHERE пропускає
   ще «свіжі» рядки → 0 записів). Це різко зменшує Turso "rows written" (раніше кожен незмінний
   рядок коштував таблиця+3 індекси за скан).
5. Якщо фетчер був GraphQL (не fallback), скан успішний і **повний** (без warning часткового
   результату — напр. «window cap hit») — `scanner/listingWrites.applyScanStatuses(searchId,
   fetched, exhausted, threshold)` застосовує вікно покриття (`miss_count`/disable, §6.1
   [`olx-monitor-spec.md`](./olx-monitor-spec.md)) і повертає `disabled_count`. Вісь вікна —
   `last_refresh_at` (дата підняття; запити збору передають `sort_by=created_at:desc`,
   фактичний порядок видачі — `last_refresh_time DESC` — `olx-api.md` §2.5,
   `docs/plans/old/coverage-window-fix.md`). **`threshold`** пропорційний надійності скану:
   глибокий → `1`, звичайний → `2` (`scanner/scanFinalize.ts`: `missThreshold`); при disable
   також пишеться `olx_status='inactive'` — щоб колонка «Активність» була чесною
   (`docs/plans/old/honest-olx-status.md`). UPDATE-и кандидатів ідуть одним `db.batch` (а не
   `tx.execute` на рядок — N round-trip), а гілка «промах без disable» чіпає лише `miss_count`,
   не перезаписуючи індекс `status` (`plans/turso-write-optimization.md`). Рішення «кому промах / кого disable» —
   чисті `scraper/statusEngine.ts` (`coverageWindowFloor`, `decideCoverageMisses`), SQL — `db/repos/listings.ts`
   (`listCoverageCandidates`, `applyCoverageMisses`).
6. `scan_runs` оновлюється (`finished_at`, `found`, `new_count`, `disabled_count`). Розрізнення
   **частковий успіх vs збій**: успішний скан (навіть з застереженням — multi-query/split/
   HTML-fallback) пише застереження у `scan_runs.warning`, а `error` лишає `NULL`; падіння
   **обох** стратегій → `scan_runs.error`, виняток прокидається в роут (HTTP 500), **процес не
   падає**. UI (`ActionPanelLastScan`) показує `error` як червону «Помилку», `warning` — як
   amber «Попередження».
7. Web інвалідовує кеш `listings`/`search-stats` і перемальовує таблицю/панель дій.

> **Стійкість великих сканів (`docs/plans/old/scan-failure-recovery.md`):** зібране пишеться в БД
> НЕ лише наприкінці — `scanner/scanPersister.ts` (`ScanPersister`) flush-ить оголошення
> ітераціями по ходу скану через `FetchOptions.onListings`: після кожної сторінки deep-скану
> (`GraphqlOlxFetcher.fetchSearch`, лише deep — звичайний скан пише один раз, без зайвих
> Turso-записів), кожного цінового бакету (`SplitScanner.scanBuckets`: rootItems + побакетно)
> і кожного варіанта синоніма (`fetchAllQueries`/`runDeepScanFromPlan`). Persister дедуплікує
> вже збережені `olx_id` (без подвійних записів/подвійного `new_count`); проміжний
> `flushSafe` ковтає транзієнтні збої БД (незбережене доїде з наступним flush), фінальний
> `flush` у `finalizeScanResult` кидає чесно. **Порятунок часткових даних:** збій пізнього
> варіанта запиту (напр. анти-бот 403 після сотень запитів, коли і GraphQL, і HTML-fallback
> впали) або збій посеред бісекції цін (`bisectPriceRange` → `SplitPlan.probeWarning`) більше
> НЕ валить скан — він завершується частковим успіхом (`warning`, вікно покриття
> пропускається), а все зібране лишається в БД. `upsertListings` додатково чанкує
> `db.batch` (≤500 statements), щоб гігантський фінальний батч не падав через розмір payload.

> **Логування (`docs/plans/old/logging-system.md`):** єдиний сервіс `server/src/logger.ts` на базі
> **pino** (той самий інстанс передається у Fastify через `loggerInstance` — HTTP-логи й наші
> в одному потоці; у dev консоль читабельна через `pino-pretty`, вмикається лише якщо пакет
> резолвиться). `logError(scope, stage, err, details?)` / `logWarn(...)` пишуть у stdout **і**
> у таблицю `app_logs` (fire-and-forget, збій запису журналу не рекурсує й не валить логіку);
> `scope` = модуль (`scanner`/`graphql-client`/`analysis`/`verify`/`http`/`process`),
> `stage` = крок data flow (`bisect ₴0–5000`, `variant «x» 2/4`, `POST /api/…`). info/debug у
> БД НЕ пишуться (Turso rows written). Глобальні перехоплювачі: `app.setErrorHandler(httpErrorHandler)` (`routes/errorHandler.ts`; код — `statusCode` помилки, у т.ч. `HttpError` з `errors.ts`; 5xx →
> журнал зі stage=метод+URL), `unhandledRejection`/`uncaughtException`. Центральна точка збою
> скану — catch у `withScanRun` (`scanRunLifecycle.ts`, з `searchId`/`runId`); додатково
> журналюються раніше невидимі місця: транзієнтні ретраї GraphQL (ранній сигнал «OLX
> відбиває»), збої бісекції/бакетів/варіантів, best-effort facet, verify-проби, невдалі спроби
> OpenRouter. Retention — 14 днів (чистка на старті). Перегляд — `GET /api/logs`
> (+`DELETE`) і діалог «Журнал» у хедері (`web/src/components/LogsDialog.tsx`: фільтри
> level/scope, розгортання stack/details, авто-оновлення 5с). `scan_runs.error`/`warning`
> лишаються доменним підсумком скану; записи журналу лінкуються через `runId` у details.

> **Синоніми пошукового запиту (`docs/plans/old/search-synonyms.md`):** якщо `searches.query_synonyms`
> непорожній, `scanner/fetchOrchestrator.fetchAllQueries()` сканує основний `query` + кожен синонім окремо (як
> крок 3, послідовно з паузою 3–6с між варіантами) і зливає видачі по `olxId` в один
> `search_id`. >1 варіант запиту → крок 5 (вікно покриття) **завжди пропускається**
> (`partial=true`) — union кількох незалежних видач не відсортований глобально за
> `last_refresh_at`, той самий принцип, що й у split-скані (deep). Синоніми також передаються
> як alias-назви товару в AI-фільтр релевантності (`relevance.ts`, `getRelevanceAliases`).
> Генерація синонімів — окремі stateless-ендпойнти `routes/searchSynonyms.ts` (промпт/авто
> OpenRouter/парс вставки), UI — `web/src/components/searches/SearchVariantsDialog.tsx`.

> **Verify-сценарій (реалізовано, A3):** `runVerify(searchId)` — окремий `kind='verify'`
> прохід без фетчера видачі. Кандидати (≤`VERIFY_PAGE_CAP=50`): P1 — `last_seen_at` старше
> 3 днів і (`status_source='auto'` АБО `status='rejected'`), включно з `disabled` для
> реактивації, `ORDER BY last_seen_at ASC`; P2 — рядки без `description`, ще не в P1,
> `ORDER BY posted_at DESC`. Для кожного — `probeListingPage(url)` (батч-патерн deep scan:
> 3 запити, пауза 1–2с усередині, 3–6с між батчами). `dead` (`410`/`404`) →
> `status='disabled'` + позначка `auto-disabled: verify http=<код>` у `note` (лише
> auto/rejected, також `olx_status='removed'`); `alive` → `last_seen_at`/`miss_count=0`,
> auto-reactivate `disabled→new` (якщо `status_source='auto'`, також `olx_status='active'`),
> backfill `description`/`seller_name` лише якщо `NULL`; `unknown` → без змін. Прогрес і підсумок — той самий механізм `scan_runs`
> (`requests_done/requests_total`, `found=checked`, `new_count=reactivated`,
> `disabled_count`). Деталі — `docs/plans/old/verify-pass.md`, маркер — `olx-api.md` §3.4.

> **Двофазний глибокий скан (`docs/plans/old/two-phase-deep-scan.md`):** окрема дія «Аналіз перед
> сканом» (`POST /scan/analyze`) розділяє те, що раніше робив `fetchSearchSplit` одним
> проходом, на дешеву probe-фазу й окрему дорогу run-фазу. `scanner/analyzeScan.analyzeScan(searchId,
> {deep})` ітерує `dedupeQueries([query, ...querySynonyms])`, для кожного варіанта викликає
> `GraphqlOlxFetcher.analyzeSplit` (root-запит + `probeMaxPrice` + `bisectPriceRange`, **без**
> допагінації бакетів — лише `page0` кожного бакету), агрегує `ScanPlan` (перелік варіантів,
> цінові бакети, `remainingRequests`, ETA, вибіркова оцінка `estimatedNew` через
> `db/repos/listings.selectKnownOlxIds` на `olx_id` з уже завантажених `page0`; **оцінка унікальних**
> `estimatedUnique` через глобальний дедуп вибірок між варіантами — `totalListings × union/sum`
> розмірів `page0`; per-variant `sampleUnique` — внесок синоніма в унікальні; калібрування
> `lastScanRaw`/`lastScanUnique` з останнього завершеного нормального скану `scan_runs`;
> **`unfilteredTotal`** — один додатковий probe головного query БЕЗ фільтра ціни, лише коли
> `apiFilters.ranges.price` активний (звіт показує «N у вашому фільтрі ціни / ~M всього на OLX»,
> щоб відфільтрований підрахунок не плутали з недозбором при порівнянні з сайтом —
> `GraphqlOlxFetcher.probeRootCount`), кешує внутрішній
> `SplitPlan[]` у пам'яті процесу (`Map<planToken, …>`, TTL 30 хв) і повертає лише DTO з
> `planToken` (без важких `page0`). Підтверджений запуск (`POST /scan/run-plan` →
> `runDeepScanFromPlan`) дістає кеш за токеном і для кожного варіанта викликає
> `GraphqlOlxFetcher.scanFromPlan` (допагінація вже відомих бакетів, без повторного
> зондування), далі спільний хвіст `scanFinalize.finalizeScanResult` (upsert, `applyScanStatuses` лише якщо
> `!partial`, оновлення `visible_total_count`). Прострочений/невідомий `planToken` → помилка
> («План застарів — повторіть аналіз»), HTTP 410. Прогони аналітичної фази
> (`scan_runs.kind='analyze'`) виключені із запиту `last_scan` у `/stats`, щоб банер не
> плутав їх зі справжнім скануванням. UI-звіт — `ScanPlanReportDialog.tsx` (сигнатурний
> елемент — «ціновий спектр»: горизонтальна стрічка з шириною сегмента ∝ ширині цінового
> діапазону й інтенсивністю ∝ кількості оголошень).

> **Зупинка скану + прозорість дедупу + історія аналізу (`docs/plans/old/deep-scan-stop-and-history.md`):**
> `scanner/abortControl.ts` тримає `Map<searchId, boolean>` abort-прапорців; `requestStopScan(searchId)`
> (роут `POST /scan/stop`) ставить прапорець, який фетчери опитують через `FetchOptions.shouldAbort`
> перед кожним запитом/ітерацією (`fetchSearch`, `bisectPriceRange`, `scanBuckets`, HTML-цикл).
> При зупинці зібране все одно йде в `upsertListings`, скан позначається частковим (вікно
> покриття пропускається), `scan_runs.warning='Зупинено користувачем — збережено N'`,
> `ScanResult.stopped=true`. Працює для всіх типів сканів (verify/analyze теж перевіряють прапорець).
> **Прозорість дедупу:** `fetchOrchestrator.fetchAllQueries`/`analyzeScan.runDeepScanFromPlan` рахують `rawCount` (сума листів
> по варіантах до cross-variant дедупу) → `scan_runs.raw_found` + `ScanResult.rawFound`; UI
> показує «сирих / унікальних / злито дублів» (пояснює розрив «4000 в аналізі → 2000 у скані»,
> що виникає бо `analyzeScan` сумує `visible_total_count` синонімів без зняття перетину).
> **Історія аналізу:** `analyzeScan` зберігає повний `ScanPlan` у `scan_runs.scan_plan` (JSON);
> `GET /last-analysis` повертає його + `planValid` (`isAnalysisFresh(finished_at)` — у межах TTL, `scanner/planCache.ts`) — фронт показує
> збережений звіт при повторному заході в «Аналіз перед сканом» із кнопкою «Зробити новий аналіз»
> (`ScanPlanReportDialog`).

## 4. Модулі бекенду

**Шари** (рефакторинг — [`plans/refactor-clean-architecture.md`](./plans/refactor-clean-architecture.md)): `routes/` — лише HTTP (розбір запиту, виклик сервісу; помилки — `HttpError` з `errors.ts` → `routes/errorHandler.ts`; типові передумови AI-запитів — `analysis/guards.ts`, розбір `ids` і відповідь ZIP — `routes/http.ts`) → `services/` — use-cases CRUD-сутностей → `db/repos/` — SQL. Напрям залежностей перевіряє `npm run layers:check`. Переведено: пошуки, проєкти, оголошення, журнал, AI-роути (`routes/analysis/*`, `aiPicks`, `relevance`), категорії (`routes/categories.ts`, `categories/tree.ts`, `analysis/baseCriteria.ts`, `analysis/remap.ts`), сканер (`scanRuns`/`searches`/`listings`) і скрейпер (`scraper/` — лише OLX і чиста логіка, без БД і без `analysis/`). `layers:check` строгий: порушення валить `npm run check` і CI.

| Модуль | Відповідальність |
| --- | --- |
| `db/db.ts` | Створює клієнт `@libsql/client` (`createClient`): локально `file:server/data/olx.db` (дефолт), у проді `TURSO_DATABASE_URL` (`libsql://…`) + `TURSO_AUTH_TOKEN`. Експортує `db` + тонкі async-обгортки `dbGet`/`dbAll`/`dbRun` (НЕ ORM — лише прибирають boilerplate `{sql,args}` і локалізують каст `Row`→тип) + `initDb()` (`executeMultiple(schema.sql)` — викликати на старті кожної точки входу). Схема libSQL-сумісна (`CREATE TABLE IF NOT EXISTS`); історичний міграц-скаффолд (`addColumnIfMissing`/`migrateListingsTable`/backfill/PRAGMA/WAL) прибрано — `schema.sql` містить усі колонки. Інтерактивні транзакції (`db.transaction('write')`) для read→умова→write (commit AI-аналізу, relevance, AI Вибір); `db.batch([...], 'write')` — атомарний набір записів (cascade/swap, вікно покриття `applyCoverageMisses` — навмисно один batch: частковий запис дав би хибні промахи вікна покриття); великі **повторювані** набори (upsert скану, перерахунок `filtered_out`) — `dbBatchChunked` (порції по `BATCH_CHUNK`, кожна — окрема транзакція: один гігантський batch Turso обриває — S16). Env вантажиться `env.ts` (імпортований першим рядком `db.ts`). |
| `db/db.ts` → `initDb()` | Автоміграція: еталон `schema.sql` у `:memory:` → для наявних таблиць `ALTER TABLE … ADD COLUMN` відсутніх колонок (визначення з `CREATE TABLE`, з `REFERENCES`/`CHECK`) одним `batch`, до `executeMultiple(schema)` (індекси бачать нові колонки). Неможливі для `ADD COLUMN` зміни → помилка старту без часткових змін. Повертає застосовані `ALTER` (логують `index.ts`/`cli/scan.ts`/`cli/migratePostedAt.ts`). `docs/plans/old/db-auto-migrate.md` |
| `db/schema.sql` | Канонічна схема (таблиці `projects`, `searches`, `listings`, `price_history`, `scan_runs`, `app_logs`). Єдине джерело визначень — не дублювати в коді. |
| `db/repos/*.ts` | Репозиторії — SQL по таблицях: `searches` (CRUD, опис ручного порядку, каскадне видалення, facet, `visible_total_count`, рядок пошуку для скану, `local_filters`), `projects`, `listings` (легкі рядки, деталі, порції тексту для пошуку, ручний PATCH, params/поля фільтрів; запис скану — `loadExistingByOlxId`/`writeScannedListings`/`selectKnownOlxIds`; вікно покриття — `listCoverageCandidates`/`applyCoverageMisses`; verify — `P1_CONDITION`/`P2_CONDITION`, кандидати й вердикти; перерахунок `filtered_out` — `listRefilterRows`/`updateFilteredOut`), `scanRuns` (життєвий цикл скану/аналізу/verify: insert, прогрес, завершення, помилка, закриття обірваних; статус, останній аналіз, останній скан), `logs`, `analysis` (вибірки для AI, кандидати AI Вибору, критерії пошуку, транзакції запису мінусів/плюсів, AI Вибору й релевантності), `categories` (дерево `olx_categories`, ланцюжок/піддерево CTE, `base_criteria`, автокатегорія), `batch` (`applyStatements` — statements з кількох репозиторіїв одним `dbBatchChunked`), `manualOrder` (ручний порядок: `nextTopSortOrder`, `moveOneStep` за описом списку `ManualOrderList`; опис — `PROJECT_ORDER` / `SEARCH_ORDER` у репозиторіях сутностей). Без бізнес-рішень, ті самі запити, що були в модулях. |
| `services/*.ts` | Use-cases для роутів `searches`, `projects`, `listings`, `logs`, `relevance` (ціль, обсяг аналізу з пре-фільтром, злиття імпорту): валідація (`BadRequestError`/`NotFoundError`), JSON-поля, перерахунок `filtered_out` і автокатегорії після зміни `local_filters`, агрегація `param-keys`/`filter-options`, фрагмент опису. Fastify не імпортують. Тексти помилок — `SERVICE_ERRORS` у `services/constants.ts`. |
| `types.ts` | Доменні типи (`SearchConfig`, `RawListing`, `ScanResult`, `ListingRow`, `ListingStatus`/`LISTING_STATUSES`, `ListingPatch`, `LocalFilters`, `ParamKeyInfo`, `LastScanInfo`, `SearchStats`, `FetchOptions`, інтерфейс `OlxFetcher`, `PriceBucketSummary`/`ScanPlanQuery`/`ScanPlan` — DTO двофазного deep-скану, `docs/plans/old/two-phase-deep-scan.md`). Без `any`. |
| `scraper/graphql/` | `GraphqlOlxFetcher implements OlxFetcher` (основний). Модуль розбитий на: `constants.ts` (URL, ліміти, GraphQL query, split-пороги), `types.ts` (типи відповіді GraphQL API, `PriceBucket`, `SplitPlan`), `client.ts` (HTTP запити/парсинг параметрів), `mapper.ts` (конвертація сирих даних у RawListing), `split.ts` (алгоритм розбиття діапазонів і допагінації бакетів), `fetcher.ts` (Facade, який оркеструє client та split), `index.ts` (реекспорт). `fetchPage` — один POST → `{ items, visibleTotalCount, listingError }` (спільна цеглина, тепер у `client.ts`). `fetchSearch` — звичайний/глибокий прохід одного діапазону. Двофазний split (`docs/plans/old/two-phase-deep-scan.md`): `analyzeSplit(search, options?) → SplitPlan` — лише root-probe + `resolveUpperPriceBound` + `bisectPriceRange`, **без** допагінації (малий пошук/невдалий probe → `SplitPlan.noSplit=true`); `scanFromPlan(search, plan, options?)` — допагінація вже зібраних бакетів (`scanBuckets`) без повторного зондування; `fetchSearchSplit` лишається тонкою композицією `analyzeSplit` + `scanFromPlan` (поведінка швидкого deep-скану незмінна). `probeMaxPrice` — зондування верхньої межі. Запобіжники `MAX_BUCKETS=60`/`MAX_TOTAL_REQUESTS=400` (на варіант; підняті для повного покриття великих пошуків, `docs/plans/old/deep-scan-stop-and-history.md`); повертає `bucketsUsed`. Деталі — `olx-api.md` §2.9. |
| `scraper/selectors.ts` | Усі OLX-селектори + заголовки HTML-запиту в одному місці (для fallback). |
| `scraper/olxFetcher.ts` | `HtmlOlxFetcher implements OlxFetcher` (fallback №1): побудова URL, fetch, cheerio-парсинг, guard на JS-only сторінку. Той самий `FetchOptions`/глибокий режим (без уточнення цілі за `visible_total_count` — одразу `DEEP_SAFETY_CAP`); `exhausted` завжди `false`. |
| `scraper/dateParser.ts` | `parseOlxDate(raw, now?) → string \| null` — текстові дати HTML-fallback («Сьогодні/Вчора о HH:MM», «D <місяць_родовий> YYYY р.») → ISO (`YYYY-MM-DD[THH:MM:00]`), сумісний з ISO-датами GraphQL для коректного порівняння у `statusEngine.ts`. Нерозпізнане → `null`. |
| `scraper/normalizer.ts` | Чисті рішення запису скану (без БД): `parsePrice`, `parseLocationDate`, `hasBusinessChange` і `planListingWrites(searchId, raw, localFilters, existing) → {upserts, touchOlxIds, newCount}` — пріоритет структурованим полям (GraphQL); для HTML — `parsePrice`, розбір локації/дати + `dateParser.parseOlxDate` для `posted_at` (завжди ISO або `NULL`, ніколи сирий текст). На insert/update — миттєвий `status='disabled'` за `olx_status ≠ 'active'` (для `auto`/`rejected`, з позначкою в `note`) і auto-reactivate; рахує `filtered_out` через `localFilters.evaluateFilteredOut`. Читання наявних рядків і запис — `db/repos/listings.ts`, склеює `scanner/listingWrites.ts`. |
| `scraper/statusEngine.ts` | Чисті рішення вікна покриття (Етап 2, A2) на осі `last_refresh_at`: `coverageWindowFloor(fetched, exhausted)` — `lastRefreshAt` останнього отриманого (`null`, якщо `exhausted`; немає осі → прохід пропускається), `decideCoverageMisses(candidates, threshold)` — відсутні у видачі кандидати в межах вікна дістають `miss_count += 1`, при `>= threshold` (auto/rejected) → `disabled` + маркер `auto-disabled: coverage miss_count=N` у `note` (`appendCoverageNote`). Запис — `scanner/listingWrites.applyScanStatuses` (лише для повних успішних GraphQL-сканів; часткові з warning — ні). |
| `scraper/localFilters.ts` | `parseLocalFilters(text)` — єдиний парсер `searches.local_filters` на сервері (битий/порожній → `{}`). `evaluateFilteredOut(filters, listing) → boolean` (Етап 2, A4) — ціна/міста/продавці/плюси/мінуси + **категорії** (`category_id ∈ filters.categories`, `docs/plans/old/category-counts-and-filter.md`), кожна група з режимом invert. Чиста функція, використовується `normalizer.ts` і `services/refilter.ts` (ретроактивний перерахунок). |
| `services/refilter.ts` | `recomputeFilteredOut(searchId)` — ретроактивний перерахунок `filtered_out` після зміни `local_filters` (`PATCH /api/searches/:id`, ремап критеріїв): правила — `scraper/localFilters.ts`, читання/запис — `db/repos/` (`getLocalFiltersText`, `listRefilterRows`, `updateFilteredOut` — лише змінені рядки, порціями `dbBatchChunked`). |
| `bullets.ts` | Формат TEXT-полів pros/cons (`• item\n• item`): `BULLET_PREFIX`, `parseBullets`, `formatBullets`, `appendBullets`. Поза `analysis/`, бо його читає й скрейпер (`localFilters`) — без імпорту `scraper → analysis`. |
| `categories/collector.ts`, `categories/seedWords.ts`, `routes/categories.ts` | Збирач глобального дерева категорій: `collectCategories(words, {delayMs}) → {requested, changed, failed}` — на кожне слово `fetchCategoryFacet` → `facetToNodes` → `upsertCategories` (upsert по слову, тож частковий прогрес переживає збій; збій слова → слово у `failed`, збір іде далі; пауза 1–2 с між запитами, не після останнього). `SEED_WORDS` — кілька загальних слів на кореневий розділ OLX (кожне слово = один живий запит). `POST /api/categories/collect` запускає збір синхронно; поки він іде — повторний виклик → `409` (in-memory прапорець); поки йде будь-який скан цього процесу — теж `409` (`scanner/abortControl.ts` → `isAnyScanRunning`). |
| `categories/tree.ts` | Глобальне дерево категорій OLX (`olx_categories`): `upsertCategories(nodes) → number` (кількість нових/змінених; незмінені рядки не пишуться — Turso-економія); автокатегорія пошуку для базових плюсів/мінусів: `pickBaseCategory`, `ancestorIds`, `refreshBaseCategory(searchId)` → `searches.base_category_id` (після скану й `PATCH /api/searches/:id` зі зміною `local_filters`; окремо від `searches.category_id`). |
| `analysis/baseCriteria.ts` | **Базові плюси/мінуси категорій** (`docs/plans/old/base-criteria.md`): таблиця `base_criteria` (набір на категорію, формат `analysis_criteria`). Пошук успадковує набори своєї автокатегорії й усіх предків — злиття під час читання (`mergeBaseCriteria`: бази від кореня до листа, далі власні; збіг формулювань → один пункт, перший базовий лишає назву й `base`, синоніми зливаються; вимкнене в довіднику не успадковується; `searches.base_disabled` вимикає базовий пункт у пошуку). `stripBaseCriteria`/`applyCriteriaBody` — PUT від клієнта (пошуку й категорії): пункти з `base` не пишуться в `analysis_criteria`, лише їх вимкнення; `retainAbsorbedOwn` зберігає власні пункти, поглинуті базовими (клієнт їх не бачить і не відлунює). `resolveEffectiveCriteria` — рядок пошуку + ланцюжок предків (рекурсивний CTE по `olx_categories`) + один `SELECT … FROM base_criteria WHERE category_id IN (…)`; категорії немає в дереві → лише власні. `loadOwnAndInherited(chain, id)` — власний і успадкований набір категорії (GET/PUT базових наборів, remap категорії). Споживачі — `routes/analysis/criteria.ts` (GET/PUT, генерація, промпт; remap і автогрупування — лише власні), `routes/analysis/matching.ts` і dev-CLI `llmEval.ts`, `jevProbe.ts`, `jevPilot.ts --export`. Спільні кроки remap (парс операцій, план, переписування пунктів оголошень, `local_filters`, `base_disabled` і поглинутих базовим власних пунктів пошуку — `remapOwnGroups`) — `analysis/remap.ts`: його використовують remap пошуку й remap категорії. |
| `analysis/criteriaRemap.ts` + `analysis/remap.ts` | Remap критеріїв без AI (об’єднати / перейменувати / видалити формулювання): `remapSearchCriteria` (`POST /api/searches/:id/criteria/remap`) і `remapCategoryCriteria` (`POST /api/categories/:id/criteria/remap` — пошуки піддерева автокатегорії, `base_disabled`, поглинуті власні пункти). Чисті кроки плану й переписування пунктів — `remap.ts`; записи — одним `applyStatements`, набір/пошук — останнім (повтор після часткового збою дає той самий результат). Помилки — `BadRequestError`/`NotFoundError`. |
| `scraper/olxCategories.ts` | Чисті перетворення facet категорій OLX: `facetToOptions(cats) → CategoryOption[]` (id + шлях назв root→leaf + OLX-лічильник; ієрархія з url-слагів) і `facetToNodes(cats) → CategoryNode[]` (id, parentId, label, власний slug). Сам facet тягне `scraper/graphql/categories.ts` (`fetchCategoryFacet(query)` — GraphQL `metadata.facets.category`, `olx-api.md` §2.11; best-effort: збій → `logWarn` + `null`). `scanner/scanFinalize.ts` (`refreshCategoryFacet`) після скану кешує `CategoryOption[]` у `searches.category_facet` і через `categories/tree.ts` (`upsertCategories`) оновлює глобальну таблицю `olx_categories` (пише лише нові/змінені вузли). |
| `scraper/audit.ts` | **Аудит запитів до OLX** (P-017): `runOlxAudit(query, etalon)` по черзі шле запити застосунку — GraphQL пошук, GraphQL facet категорій, HTML пошуку, HTML оголошення (URL — з відповіді пошуку) — тими самими побудовниками, що й скан, з паузами звичайного скану; знімок `{status, contentType, shape}` (JSON — шляхи полів, HTML — знайдені `SELECTORS`) звіряється з `scraper/olxAuditEtalon.json`. Процедура — `instructions/olx-api-audit.md`. |
| `scraper/verifier.ts` | `probeListingPage(url)` (Етап 2, A3) — пряма проба сторінки оголошення: `fetch` з `redirect:'manual'`; `404`/`410` → `dead`; `200` + `[data-testid="ad_description"]` → `alive` (опис/продавець для backfill); інше → `unknown`. Маркер верифіковано live 2026-06-12 (`olx-api.md` §3.4). |
| `scanner/` | Модулі сканування (розбитий `scanner.ts`; SQL — у `db/repos/` `scanRuns`/`searches`/`listings`): **`abortControl.ts`** — `Map<searchId, boolean>` abort-прапорці, `requestStopScan`; **`searchLoader.ts`** — `loadSearch` (рядок пошуку → `SearchConfig`), `requireScanSearch` (немає пошуку → `NotFoundError` 404), `dedupeQueries`; **`fetchOrchestrator.ts`** — `fetchWithFallback` (GraphQL→HTML; HTML лише при `HTML_FALLBACK_ENABLED`, зараз вимкнено), `fetchAllQueries` (мульти-query з синонімами + злиття по `olxId`) і спільні цеглини циклу по варіантах для синонімів, аналізу й скану за планом: `MergedVariants` (злиття по `olxId` + лічильники), `variantStage`, `pauseBetweenVariants`, `multiQueryNote`/`UNION_COVERAGE_NOTE`; **`scanRunLifecycle.ts`** — `withScanRun<T>(searchId, kind, body)` — спільний lifecycle `scan_runs` (insert/`onProgress`/error-handling/abort cleanup/keep-alive; збій insert теж знімає прапорець скану), `closeInterruptedScanRuns()` — закриття обірваних сканів на старті сервера (`index.ts`); **`keepAlive.ts`** — `acquireKeepAlive()`: поки йде скан, самопінг публічного `/health` раз на 5 хв (`RENDER_EXTERNAL_URL`), щоб free-інстанс Render не заснув (`business-rules.md`); **`listingWrites.ts`** — запис результату скану: `upsertListings` (чисті рішення `normalizer.planListingWrites` + `db/repos/listings`, інвалідація кешу корпусу) і `applyScanStatuses` (рішення `statusEngine` + один атомарний `db.batch`); **`scanFinalize.ts`** — `finalizeScanResult` (спільний хвіст `runScan` і `runDeepScanFromPlan`: `upsertListings` → `applyScanStatuses` → `refreshCategoryFacet` → `refreshBaseCategory` (лише коли є нові оголошення або автокатегорії ще немає) → `UPDATE scan_runs`); **`runScan.ts`** — `runScan(searchId, {deep?})` — спільна логіка для HTTP-роута і CLI; GraphQL→HTML fallback; `scan_runs.kind` (`normal`/`deep`); **`planCache.ts`** — in-memory кеш планів deep-скану (TTL 30 хв): `cachePlans`, `takeCachedPlan`, `isPlanCached`, `isAnalysisFresh`; **`analyzeScan.ts`** — двофазний deep-скан: `analyzeScan` (probe-фаза), `runDeepScanFromPlan` (допагінація за планом; застарілий план → `GoneError` 410 з `PLAN_STALE_ERROR`); **`verifyScan.ts`** — `runVerify` (P1+P2, проба сторінок, батчі), `countVerifyCandidates`; **`index.ts`** — barrel реекспорт усіх публічних функцій. |
| `routes/searches.ts` | CRUD `/api/searches[/:id]` (PATCH з `local_filters` → ретроактивний перерахунок `filtered_out`; PATCH `archived` → архів/розархів, `plans/archive-searches.md`; PATCH `project_id` → призначення/відв'язування проєкту, `plans/projects.md`) + `POST /:id/move` (сусід серед `archived = 0` ТА того ж `project_id`) + `POST /:id/scan` (`?deep=true`) + `POST /:id/scan/analyze` + `POST /:id/scan/run-plan` + `POST /:id/scan/stop` (зупинка, `docs/plans/old/deep-scan-stop-and-history.md`) + `GET /:id/scan-status` + `GET /:id/last-analysis` + `GET /:id/param-keys` + `GET /:id/filter-options` + `GET /:id/stats`. Помилки scan/analyze/run-plan/verify — одним хелпером `runScanRoute`: `HttpError` → свій код (невідомий пошук → `404`, застарілий план → `410`), інше → `500`. |
| `routes/projects.ts` | CRUD `/api/projects[/:id]` (групування пошуків в акордеони, `docs/plans/old/projects.md`): `GET` (сорт `sort_order ASC`), `POST` (нова згори), `PATCH` (перейменування), `DELETE` (відв'язує пошуки `project_id=NULL`, НЕ видаляє), `POST /:id/move` (реордер сусідом). |
| `cache/` | **Кеш пошуку в описі** (`plans/redis-description-search-cache.md`, P-011): `redis.ts` — клієнт за `REDIS_URL` (порожній → без Redis), таймаут команд, префікс ключів за базою, `INFO`/`MEMORY USAGE`, лічильник трафіку; `textCorpus.ts` — корпус пошуку (назви й описи без HTML, нижній регістр): пам'ять процесу (L1) → Redis gzip (L2) → Turso; версія пошуку в Redis (`INCR` в `upsertListings` при нових/змінених рядках і при видаленні пошуку). Збій Redis (недоступний, таймаут, OOM) → `logWarn` і Turso. Логи `scope: "cache"` (розміри, пам'ять Redis, трафік, джерело відповіді) — лише stdout |
| `routes/listings.ts` | `GET /api/searches/:id/listings` (легкі рядки, фрагмент опису) з білим списком колонок для сортування + деталі на вимогу (`/details`) і пошук у назві/описі (`/listings/search`) + `PATCH /api/listings/:id` (`{status?, note?, pros?, cons?, ai_relevant?, olx_status?}`, валідація `LISTING_STATUSES`, зміна статусу → `status_source='manual'`, `miss_count=0`; `ai_relevant` → `ai_relevant_source='manual'`, ручний override семантичного фільтра; `olx_status` (`active`/`inactive`/`removed`/`null`) — ручна «Активність», разова підказка без source-захисту). |
| `analysis/*` | **LLM-аналіз** (план `plans/llm-analysis.md`, доповнено `plans/analysis-wizard-review-rework.md`): `constants.ts` (ЄДИНЕ джерело magic-значень: модель, `AUTO_CHUNK_SIZE=12`, `MANUAL_ZIP_CHUNK_SIZE=50`, `MAX_ANALYZE_IDS=200`, мапи режиму, scaffold, повідомлення про помилки, `MIME_ZIP`), `config.ts` (лише завантаження `server/.env` через `process.loadEnvFile` + `hasApiKey`/`getApiKey`), `prompts.ts` (єдине джерело промптів `buildCriteriaPrompt`/`buildMatchingPrompt`/`pickSample`/`buildManualZipInstructions`/`buildChunkListings`/`PATTERNS_EXAMPLE_JSON` для авто Й ручного), `analyze.py` (готовий детермінований Python-движок для ZIP-пакета: regex-матчинг критеріїв з клауза-скоуп запереченнями, морфологічними стемами, дослівним evidence; читається з диску як `schema.sql` і кладеться в ZIP), `openrouter.ts` (`chat()` — POST `/chat/completions`, `response_format:json_object`, таймаут `OPENROUTER_TIMEOUT_MS`, ретрай лише 5xx/408/429 і мережевих збоїв — інші 4xx одразу помилка, зняття code-fence), `llm.ts` (`ask(prompt, {model, reasoning})` — один запит користувача з дефолтною моделлю; через нього йдуть усі AI-маршрути), `json.ts` (`stripCodeFence`/`extractJson`/`unwrapList` — витягання JSON з відповіді), `matching.ts` (`runMatching` — крок 2 авто-режиму порціями `AUTO_CHUNK_SIZE`), `parse.ts` (парс відповідей критеріїв/matching + верифікація `evidence` як підрядок опису і проти заперечення критерію, відкидання критеріїв поза списком і згенерованих, що є в протилежному режимі, + мерж кількох вставок), `text.ts` (`stripHtml`/`normalizeForMatch`/`evidenceConfirmed`). PII продавця в промпт не йде; `evidence` у БД не зберігається. |
| `export/xlsx.ts` | `buildXlsxBuffer(sheet, columns, rows)` на **ExcelJS** — спільний Excel-експорт (превʼю аналізу + майбутній експорт усієї таблиці): заголовки/ширини, заморожений рядок заголовків, перенос тексту. |
| `routes/analysis/*` | Ендпойнти LLM-аналізу (нижче §6), розбиті по файлах: `index.ts` (реєстрація + `GET /api/analysis/status`), `criteria.ts` (категорії критеріїв: читання/збереження, генерація/імпорт, автогрупування, `remap`), `matching.ts` (`analyze`/`package.zip`/`import`/`export`), `commit.ts` (запис у БД). Критерії читаються/пишуться у `searches.analysis_criteria` (власні; аналіз отримує ефективні — з базовими, `analysis/baseCriteria.ts`); commit пише `pros`/`cons` + `analysis_at/source/model`, `analysis_stale=0`. |
| `analysis/aiPicks.ts` + `routes/aiPicks.ts` | **AI Вибір** (план `plans/AI-auto-top.md`) — окрема від matching фіча ранжування: кандидати без мінусів/не відфільтровані/активні/релевантні (`ai_relevant IS NOT 0` — як вкладка «Найкращі кандидати»), сортовані за ціною, до `PICK_CANDIDATES_LIMIT=500` (`repo.ts: listPickCandidates`) йдуть у промпт; LLM обирає й сортує фінальний ТОП-`PICK_TOP_N=30`. `buildPickPrompt`/`parsePickResponse`/`runAiPicks` — спільні для авто (OpenRouter) й ручного режиму. Ручний режим: один промпт (`GET /ai-picks/prompt`) для пулів ≤`MANUAL_PICKS_ZIP_CHUNK_SIZE=50`; для більших — ZIP-пакет (`GET /ai-picks/package.zip`, `prompt.txt` + `candidates/chunk-NNN.json` по 50). На відміну від matching тут немає детермінованого скрипта (ранжування вимагає LLM-судження, не літерального матчингу) — `buildPickManualZipInstructions` замість цього кладе в `prompt.txt` 2-етапні map-reduce інструкції: етап 1 — LLM номінує до `PICKS_NOMINEES_PER_CHUNK=10` кращих із кожного чанку; етап 2 — фінальний ТОП-30 серед усіх номінантів; усе виконується всередині одної агент/чат-сесії, у застосунок вставляється рівно ОДНА фінальна JSON-відповідь (без нової UI-логіки накопичення). `POST /ai-picks/commit` пише `ai_rank`/`ai_pick_reason`/`ai_ranked_at`, скидаючи попередні результати пошуку. |
| `analysis/relevance.ts` + `routes/relevance.ts` | **Семантичний фільтр релевантності** (план `plans/semantic-relevance-filter.md`) — окрема від matching/AI Вибору фіча: для кожного оголошення класифікує «чи цей лот ПРОДАЄ цільовий товар» (а не аксесуар/запчастину/згадку сумісності). Цільовий товар — на рівні пошуку (`searches.relevance_target`, порожній → `query`, `repo.ts: getRelevanceTarget`/`setRelevanceTarget`). `buildRelevancePrompt`/`buildRelevanceZipInstructions`/`parseRelevanceResponse`/`runRelevance` — спільні для авто (OpenRouter, чанки по `AUTO_CHUNK_SIZE=12`) й ручного режиму (ZIP `prompt.txt` + `descriptions/chunk-NNN.json` по `MANUAL_ZIP_CHUNK_SIZE=50`, без `analyze.py` — класифікація семантична, не літеральний матчинг). **Евристичний пре-фільтр перед ШІ** (`prefilterCandidates`): для цілей формату «бренд + номер моделі» відсіює оголошення, де бренд і номер моделі НЕ стоять поруч (`RELEVANCE_PROXIMITY_WINDOW=4` слів) — напр. «iPhone 1**5**», «батарея **5**%» для цілі «iphone 5»; до ШІ йдуть лише кандидати, відсіяні одразу `relevant=false` (reason «Авто-відсіяно…»). Обережний: ціль без номера моделі/бренду або «відкинуло б усе» → пропускає всіх до ШІ. Застосовується в `runRelevance` (авто), `package.zip` (у ZIP лише кандидати) і `relevance/import` (інжектує відсіяних за scope `ids`). `POST /relevance/preview` віддає розбивку (total/candidates/autoRejected) для UI. **Ручний ZIP** для агентного CLI (Antigravity, слабкі моделі типу Gemini Flash): крім `prompt.txt` + чанків кладе готові `relevance_merge.py`/`relevance_verify.py` (у ZIP — `merge.py`/`verify.py`); інструкція — жорстка покрокова процедура (класифікуй чанк → `classifications/result-NNN.json` → `merge.py` → `verify.py`), що обходить ліміт довжини відповіді й забороняє вигадувати власні скрипти. `POST /relevance/import` мерж відповіді в накопичене за `id`. `POST /relevance/commit` пише `ai_relevant`/`ai_relevant_reason`/`ai_relevant_at`/`ai_relevant_source`; рядки з `ai_relevant_source='manual'` НЕ перетираються (умова в `UPDATE`). PII продавця в промпт не йде. |
| `auth/*` | **Google OAuth «ворота»** single-user (план `plans/google-oauth-gate.md`) — замок доступу, НЕ мультиюзер (жодної таблиці `users`/`user_id`). `config.ts` — env `GOOGLE_CLIENT_ID`/`ALLOWED_EMAILS`/`SESSION_SECRET`/`AUTH_COOKIE_SECURE`/`AUTH_DISABLED`, кукі-флаги (прод cross-site: `Secure`+`SameSite=None`; локал http: `Lax`), `assertAuthConfigured()` (fail-fast, якщо auth on без ключів). `plugin.ts` — `fastify-plugin` (non-encapsulated, щоб глобальний хук бачив усі роути): реєструє `@fastify/cookie`+`@fastify/jwt` (сесійний JWT у httpOnly-кукі `olx_session`), декоратор `verifyGoogleIdToken` (`google-auth-library` `OAuth2Client.verifyIdToken` → перевірка `aud`+`email_verified`+allowlist), глобальний `onRequest`-замок на `/api/*` (пропускає `/health`, `/api/auth/*`, CORS-preflight). `routes.ts` — `POST /api/auth/google` (обмін Google ID-token на сесійну кукі), `GET /api/auth/me`, `POST /api/auth/logout`. `AUTH_DISABLED=true` (лише dev) вимикає замок повністю. |
| `index.ts` | Fastify bootstrap, `assertAuthConfigured()` (fail-fast), CORS для `WEB_ORIGIN` з `credentials:true`, реєстрація `authPlugin`+`authRoutes` ДО доменних роутів (`searchesRoutes`/`projectsRoutes`/`listingsRoutes`/`analysisRoutes`/`aiPicksRoutes`/`relevanceRoutes`), `/health`, слухає `:3001`. |
| `utils.ts` | Спільні чисті утиліти: `chunk` (порції), `runBatched(items, size, fn)` (порції по черзі; помилка порції → `errors`, решта йде далі — matching і релевантність авто-режиму), `numbersFrom(raw, keep)` (числа з довільного масиву — `ids` у тілі запиту). |
| `cliArgs.ts` | Спільне для `cli/`: `arg`/`hasFlag` (argv), `dataDir` (server/data), `requireOrExit` (умову, напр. `hasApiKey()`, дає викликач). Конфіг не імпортує, тож `.env` через нього не читається; лежить поза `cli/`, бо `cli/` ніхто не імпортує (`layers:check`). |
| `cli/scan.ts` | CLI-обгортка над `runScan` (`npm run scan -- --search <id>`). |
| `cli/collectCategories.ts` | CLI збирача дерева категорій (`npm run categories:collect`, `-- --words "a,b"` — свій список замість `SEED_WORDS`). |
| `cli/olxAudit.ts` | CLI аудиту запитів до OLX (`npm run olx:audit`, `-- --query` — інше слово, `-- --update` — записати еталон): таблиця в stdout, код виходу `1` при розбіжності. |
| `cli/jevPilot.ts` | CLI-пілот Jev (`npm run jev:pilot`, план `plans/old/jev-model.md`): читає JSON-вибірку (не БД), ганяє варіанти L (поточний LLM) / A (релевантність на короткому state → критерії для релевантних) / B (усе одним запитом), пише звіт вартості й згоди з еталоном; сам звіт рендерить чиста `analysis/jevPilotReport.ts` (`renderReport`). |
| `cli/jevProbe.ts` | CLI-проба кроку 2 рушієм Jev (`npm run jev:probe -- --search <id> [--top N \| --ids a,b]`, етап 3 плану `plans/old/jev-model.md`): лише SELECT із БД, викликає продовий `runJevMatching`, перехоплює `fetch` до Decisions API і пише дослівні запит/відповідь + ймовірність по кожному критерію в JSON (server/data/jev-pilot/). |
| `analysis/jev.ts` | Клієнт **Jev** (decision-модель, [`jev.md`](./jev.md)) через OpenRouter Decisions API: `decide` (валідація відповіді, ретраї 429/5xx/402-in-flight зі спільною паузою), `runPool`, state оголошення без PII, noul-питання релевантності й критеріїв. |
| `analysis/jevEngine.ts` | **Рушій «Jev»** кроків 1–2 ([`ai-flow.md`](./ai-flow.md) → «Рушій Jev»): `runJevRelevance` (префільтр → Jev на короткому state, поріг `JEV_RELEVANCE_THRESHOLD`, `reason` «Jev 0.xx») і `runJevMatching` (noul на кожен критерій, поріг `JEV_CRITERIA_THRESHOLD`, `probability` замість `evidence`); відповідь — той самий контракт + `usage`/`model`. Викликається з `routes/relevance.ts` і `routes/analysis/matching.ts` при `engine: 'jev'`. |
| `cli/llmEval.ts` | CLI-замір точності LLM-кроків «критерії» і «мінуси/плюси» (`npm run llm:eval -- run --search <id> --tag <t> [--models a,b] [--budget 0.15]` / `report <файли>`, план `plans/old/llm-haiku-prompt-audit.md`): лише SELECT із БД, продові промпти й парс, запобіжник бюджету за `usage.cost`; суддя розмічає server/data/llm-eval/labels.json, метрики — `analysis/llmEval.ts` ([`ai-flow.md`](./ai-flow.md) → «Замір точності LLM»). |
| `cli/migratePostedAt.ts` | Одноразова CLI-міграція (`npm run migrate:posted-at`): конвертує наявні текстові `posted_at` (старий HTML-fallback) через `dateParser.parseOlxDate` в ISO; нерозпізнане → `NULL`. Виводить кількість конвертованих/занулених. |
| `cli/copyProd.ts` + `db/copyDb.ts` | CLI-копія прод-БД у локальний файл (`npm run db:copy-prod`, план `plans/old/db-copy-prod.md`): джерело — `PROD_DB_URL`/`PROD_DB_TOKEN` (не `TURSO_*`, не імпортує `db/db.ts`), лише SELECT — схема з `sqlite_master`, дані сторінками по `COPY_PAGE_SIZE` за `rowid` (кожен рядок Turso читається раз), індекси/тригери наприкінці. Відмова, якщо працює локальний сервер `:3001`; наявний `olx.db` → `olx-bak-<час>.db`, запис прямо в `olx.db` (libSQL на Windows тримає файл до виходу з процесу — тимчасовий файл не перейменувати). |

## 5. Схема БД

Канон — [`server/src/db/schema.sql`](../server/src/db/schema.sql) (коментарі до полів — у самому файлі; доменні правила — [`business-rules.md`](./business-rules.md)). Таблиці: `projects`, `searches`, `listings`,
`price_history`, `scan_runs`.

Ключові інваріанти (коротко — [`../AGENTS.md`](../AGENTS.md), механіка — [`business-rules.md`](./business-rules.md)):
- `listings.olx_id` UNIQUE — ключ дедуплікації (upsert).
- `status` ∈ `new|interested|contacted|rejected|disabled`; `status_source` ∈ `auto|manual`;
  `miss_count` — лічильник сканів поспіль без оголошення у вікні покриття.
- `params` зберігається сирим JSON.
- `filtered_out` — прапорець локальних фільтрів (`local_filters`), рядок не видаляється.
- Індекси `listings`: `idx_listings_search_status` (список/фільтр), `idx_listings_search_refresh`
  (`search_id, last_refresh_at` — кандидати вікна покриття у `statusEngine`). `olx_id` UNIQUE
  уже проіндексований (bulk-upsert лукапи). Індекс по `last_seen_at` **навмисно прибрано**
  (`plans/turso-write-optimization.md`): він перезаписувався на кожному скані (бо `last_seen_at`
  оновлюється завжди) і множив Turso "rows written"; verify-прохід P1 обходиться scan+sort.
  DROP наявного — у `initDb` (`db.ts`).
- `searches.project_id` — FK на `projects.id` (NULL = «Без проєкту»); видалення проєкту відв'язує
  пошуки (`project_id=NULL`), не видаляє їх (`docs/plans/old/projects.md`).
- `searches.sort_order` — ручний порядок у списку (менше → вище); нові пошуки отримують
  `MIN(sort_order) - 1` (з'являються згори). Історичний одноразовий бекфіл у `db.ts` прибрано
  при міграції на libSQL (порожня Turso/нова БД не має чого бекфілити; наявна локальна БД уже
  заповнена).

> `price_history` створена у схемі, але кодом ще не наповнюється (Етап 3).

- LLM-аналіз (план `plans/llm-analysis.md`): `searches.analysis_criteria` (JSON
  `{cons:[{name,aliases,enabled}], pros:[…]}` — категорії критеріїв, [`ai-flow.md`](ai-flow.md) → «Категорії»); `listings.pros`/`cons` (масив criterion, TEXT
  `• …\n• …`), `analysis_at`/`analysis_source` (`api`|`import`)/`analysis_model`/
  `analysis_stale`. Нові колонки для вже наявних БД — лише явним `ALTER TABLE … ADD COLUMN` (`initDb` виконує тільки
  `schema.sql`, див. `AGENTS.md` → «Міграції схеми»). `evidence` у БД не зберігається. `normalizer` ставить `analysis_stale=1`, якщо
  `analysis_at` непорожній і title/опис змінились (бейдж «застарілий аналіз»).
- Базові плюси/мінуси (`docs/plans/old/base-criteria.md`): `base_criteria (category_id, criteria, updated_at)` — набір на
  категорію `olx_categories`; `searches.base_category_id` — автокатегорія, `searches.base_disabled` (JSON
  `{cons:[], pros:[]}`) — вимкнені пошуком базові пункти. Злиття — `analysis/baseCriteria.ts`.

## 6. REST API

| Метод | Шлях | Стан |
| --- | --- | --- |
| `POST` | `/api/auth/google` | ✅ Auth (`plans/google-oauth-gate.md`) — body `{credential}` (Google ID-token); verify + allowlist → ставить httpOnly-кукі сесії, повертає `{email}`; не в allowlist → 403, невалідний токен → 401 |
| `GET` | `/api/auth/me` | ✅ — поточна сесія `{email}` з кукі (для гейта на фронті); немає/прострочена → 401 |
| `POST` | `/api/auth/logout` | ✅ — чистить сесійну кукі |
| `GET/POST/PATCH/DELETE` | `/api/searches[/:id]` | ✅ Етап 1/2 — `GET` сортує за `sort_order ASC, created_at DESC, id DESC`; `DELETE` каскадний (`price_history` → `scan_runs` → `listings` → `searches`, у транзакції); `PATCH` з `local_filters` (Етап 2) → зберігає + синхронно перераховує `filtered_out` для всіх рядків пошуку, повертає `filtered_out_count` |
| `POST` | `/api/searches/:id/move` | ✅ — `{direction: 'up'\|'down'}`, міняє `sort_order` із сусідом (серед `archived=0` ТА того ж `project_id`, для кнопок ↑/↓ у sidebar) |
| `GET/POST/PATCH/DELETE` | `/api/projects[/:id]` | ✅ Проєкти (`docs/plans/old/projects.md`) — групування пошуків в акордеони; `GET` сорт `sort_order ASC, created_at DESC, id DESC`; `POST {name}` (нова згори); `PATCH {name}` (перейменування); `DELETE` відв'язує пошуки (`project_id=NULL`), пошуки НЕ видаляє |
| `POST` | `/api/projects/:id/move` | ✅ — `{direction: 'up'\|'down'}`, реордер проєктів сусідом (кнопки ↑/↓ у заголовку акордеону) |
| `POST` | `/api/searches/:id/scan?deep=true` | ✅ Етап 1/2 — повертає `{found, new_count, rawFound?, requestsUsed, disabled_count, stopped?}`; `deep=true` — глибокий скан (§2.9 `olx-api.md`); `rawFound` — сирих до дедупу між синонімами (`rawFound-found`=злито дублів); `disabled_count` — результат `statusEngine` (Етап 2, лише GraphQL-скани); невідомий пошук → 404 |
| `POST` | `/api/searches/:id/scan/analyze?deep=true` | ✅ — двофазний deep-скан (`docs/plans/old/two-phase-deep-scan.md`): лише probe-фаза (root + цінові бакети, без допагінації), повертає `ScanPlan` (розбивка по синонімах, ETA, `estimatedNew`); план кешується сервером (TTL 30 хв) під `planToken` + зберігається у `scan_runs.scan_plan` (історія); невідомий пошук → 404 |
| `POST` | `/api/searches/:id/scan/run-plan` | ✅ — body `{planToken}`, перевикористовує кешований план (без повторного зондування) → повертає `ScanResult` як звичайний deep-скан; прострочений/невідомий токен → 410 |
| `POST` | `/api/searches/:id/scan/stop` | ✅ — зупинка активного скану (`docs/plans/old/deep-scan-stop-and-history.md`): ставить abort-прапорець, скан завершується частковим успіхом і зберігає вже зібране; повертає `{stopped}` |
| `POST` | `/api/searches/:id/verify` | ✅ Етап 2 (A3) — verify-прохід (кандидати P1+P2, ≤50 сторінок); повертає `VerifyResult {checked, alive, dead, unknown, reactivated, disabled_count, backfilled}` |
| `GET` | `/api/searches/:id/scan-status` | ✅ Етап 1/2 — останній рядок `scan_runs` (для поллінгу прогресу глибокого скану/verify) |
| `GET` | `/api/searches/:id/last-analysis` | ✅ — останній збережений `ScanPlan` (`kind='analyze'`): `{plan, analyzedAt, planValid}`; `planValid=false` → план протермінований (лише перегляд); 404, якщо аналізів не було |
| `GET` | `/api/searches/:id/listings?sort=&order=` | ✅ Етап 1 — легкі рядки: без `description`/`photo_urls`, натомість `description_preview` (початок опису чистим текстом) + `has_description` (`docs/plans/old/listings-light-payload.md`) |
| `GET` | `/api/listings/:id/details` | ✅ — `{id, description, photo_urls}` на вимогу (підказка/діалог опису, галерея) |
| `POST` | `/api/searches/:id/listings/details` | ✅ — те саме пакетом за `{ids}` (≤500, лише рядки пошуку; крок перегляду AI-майстра) |
| `GET` | `/api/searches/:id/listings/search?q=&title=&description=` | ✅ — `{ids}` збігів булевого запиту (оператори як у пошуку таблиці) у назві/описі по корпусу пошуку з кешу (`cache/textCorpus.ts`: пам'ять процесу → Redis → Turso порціями за `id`) |
| `GET` | `/api/searches/:id/param-keys` | ✅ Етап 2 — `{key, samples}[]` для конструктора діапазонів локальних фільтрів (UI закомментовано, заплановано на майбутнє) |
| `GET` | `/api/searches/:id/filter-options` | ✅ Етап 2 — `{cities, sellers, pros, cons, categories}` для Drawer'а локальних фільтрів; `cities/sellers/pros/cons` — **один прохід** по listings із дедупом у JS (раніше 4 окремі скани; економія читань Turso); `categories` — кешований facet OLX (`searches.category_facet`, без мережі/окремого скану); локальні лічильники накладає фронт у пам'яті |
| `GET` | `/api/searches/:id/stats` | ✅ Етап 2 — `{in_db, stale_count, verify_candidates, last_scan}` для панелі дій пошуку; `in_db/stale_count/verify_candidates` рахуються **одним агрегатом** `SUM(CASE…)` (раніше 4 окремі COUNT-скани listings — на Turso вчетверо менше читань), `verify_candidates` = P1+P2 (`P1_CONDITION`/`P2_CONDITION` — у `db/repos/listings.ts`); `last_scan` — окремий `scan_runs … LIMIT 1` |
| `PATCH` | `/api/listings/:id` | ✅ Етап 2 — `{status?, note?, pros?, cons?, ai_relevant?, olx_status?}`; зміна `status` → `status_source='manual'`, `miss_count=0`; `ai_relevant` → `ai_relevant_source='manual'` (ручний override семантичного фільтра); `olx_status` (`active`/`inactive`/`removed`/`null`) — ручна «Активність» (разова підказка, без source-захисту) |
| `GET` | `/api/analysis/status` | ✅ LLM-аналіз — `{apiAvailable, defaultModel, jevAvailable, jevModel}` (наявність `OPENROUTER_API_KEY`; Jev — той самий ключ) |
| `GET/PUT` | `/api/searches/:id/criteria` | ✅ — категорії критеріїв (`{cons:[{name,aliases,enabled,base?}], pros}`), ефективні: базові набори автокатегорії й предків (з `base: {categoryId, label}`) + власні; GET додає `category: {id, path[]} \| null`. PUT замінює список режиму: пункти з `base` не пишуться, їх вимкнення → `searches.base_disabled`; власні пункти, поглинуті базовими, лишаються збереженими; відповідь — як GET; оголошень не чіпає |
| `POST` | `/api/searches/:id/criteria/remap` | ✅ — `{mode, from[], to\|null, listings?}`: об'єднати/перейменувати (`to`) або видалити (`null`) — категорії + пункти в `listings.cons/pros` і `local_filters`, далі `recomputeFilteredOut`; або `{mode, merges: [{from[], to}]}` — кілька об'єднань одним проходом (автогрупування). Лише власні пункти: формулювання базового в `from` → 400; `criteria` у відповіді — ефективний список |
| `GET` | `/api/categories` | ✅ — вузли `olx_categories` (`{id, parentId, label, slug, hasSet}`; `hasSet` — є непорожній базовий набір) для вікна «Базові плюси й мінуси» |
| `GET/PUT` | `/api/categories/:id/criteria` | ✅ — базовий набір категорії: GET → `{own, inherited}` (`inherited` — злиті набори предків з `base`); PUT — тіло як у `PUT /api/searches/:id/criteria`, upsert у `base_criteria`, пункти з `base` не пишуться, оголошень не чіпає; невідома категорія → 404 |
| `POST` | `/api/categories/:id/criteria/remap` | ✅ — тіло як у remap пошуку (`{mode, from[], to\|null}` або `merges`): перейменувати/об'єднати/видалити **власний** пункт набору категорії; пункти в оголошеннях, `local_filters` і `base_disabled` пошуків із автокатегорією-нащадком (рекурсивний CTE вниз) переписуються одним батчем, пошуки в предках не чіпаються; видалення оголошень не чіпає. Пункт предка → 400, невідома категорія → 404; відповідь `{criteria, updated, searches}`. Спільні кроки — `analysis/remap.ts` |
| `POST` | `/api/categories/:id/criteria/generate` | ✅ — чернетка базового набору категорії від LLM: body `{mode, model?, reasoning?}` → `{criteria: string[]}` (лише пропозиція, нічого не зберігає). Промпт `buildBaseCriteriaPrompt` — шлях категорії, без описів оголошень; власні й успадковані пункти режиму — «вже є», протилежного — «НЕ включай»; відповідь без наявних і протилежних, не більше `BASE_CRITERIA_DRAFT`. Невідома категорія → 404, невалідний режим → 400, немає ключа → 409, збій LLM → 502 |
| `POST` | `/api/categories/collect` | ✅ — синхронний збір дерева категорій за `SEED_WORDS`; паралельний виклик або активний скан → 409 |
| `POST` | `/api/searches/:id/criteria/group-suggest` | ✅ — `{mode, model?, reasoning?}` → `{groups: [{name, members[]}]}`: пропозиції автогрупування (LLM, лише назви критеріїв); не зберігає; < 2 критеріїв → `[]` без LLM; без ключа → 409 |
| `POST` | `/api/searches/:id/criteria/generate` | ✅ — авто-генерація критеріїв (OpenRouter), без ключа → 409 |
| `GET` | `/api/searches/:id/criteria/prompt?mode=` | ✅ — готовий промпт генерації (ручний режим) |
| `POST` | `/api/searches/:id/criteria/import` | ✅ — парс вставленої відповіді LLM у список критеріїв (ліміт — `MAX_IMPORTED_CRITERIA`, не `MAX_CRITERIA` генерації) |
| `POST` | `/api/searches/:id/analyze` | ✅ — авто matching (чанки по 12), верифікація `evidence`; `{results, errors}`, НЕ пише в БД. `engine: 'jev'` — рушій Jev (ймовірність замість evidence, + `usage`, `model`); `threshold` — поріг Jev із налаштувань (поза межами → типовий) |
| `GET` | `/api/searches/:id/analyze/package.zip?mode=&ids=` | ✅ — ZIP-пакет ручного режиму: `prompt.txt` (інструкція з 2 варіантами) + `analyze.py` (готовий детермінований движок) + `patterns.example.json` (приклад мапи) + `descriptions/chunk-NNN.json` (по 50 оголошень) |
| `POST` | `/api/searches/:id/analyze/import` | ✅ — парс однієї вставленої відповіді + верифікація + мерж у накопичене |
| `POST` | `/api/searches/:id/analyze/export` | ✅ — експорт превʼю (`xlsx` через ExcelJS \| `json`) |
| `POST` | `/api/listings/analyze/commit` | ✅ — запис `pros`/`cons` + `analysis_*` (chunked з боку клієнта); `merge='append'` (дефолт UI — додати до наявних без дублів) \| `'replace'` (перезаписати) |
| `POST` | `/api/searches/:id/ai-picks/prompt` | ✅ — готовий промпт ручного режиму (один файл, пули ≤50 кандидатів); body `{ids?}` обсягу (порожній → дефолтний пул кандидатів) |
| `POST` | `/api/searches/:id/ai-picks/package.zip` | ✅ — ZIP-пакет ручного режиму для пулів >50: `prompt.txt` (map-reduce НА ФАЙЛАХ без скриптів, уніфіковано з кроками 1–2 через `manualZip.ts`) + `candidates/chunk-NNN.json` (по 50) + ПОРОЖНІ заготовки `nominations/nominees-NNN.json` (`[]`, по одній на чанк — агент заповнює, тоді сам пише `output.json`); body `{ids?}` обсягу |
| `POST` | `/api/searches/:id/ai-picks/rank` | ✅ — авто-режим (OpenRouter) → `PickResult {picks, summary}`, НЕ пише в БД; 409 без `OPENROUTER_API_KEY`; body `{model?, ids?}` обсягу |
| `POST` | `/api/searches/:id/ai-picks/import` | ✅ — парс вставленої відповіді ручного режиму → `PickResult`, НЕ пише в БД; body `{raw, ids?}` обсягу |
| `POST` | `/api/searches/:id/ai-picks/commit` | ✅ — запис `ai_rank`/`ai_pick_reason`/`ai_ranked_at`; скидає попередні результати пошуку перед записом нових |
| `GET/PUT` | `/api/searches/:id/relevance/target` | ✅ Семантичний фільтр — читання/збереження `searches.relevance_target` (порожній → `query` як передзаповнення) |
| `POST` | `/api/searches/:id/relevance/preview` | ✅ — розбивка пре-фільтра для UI: `{total, candidates, autoRejected}` (скільки піде в ШІ vs авто-відсіється), НЕ пише в БД |
| `POST` | `/api/searches/:id/relevance/analyze` | ✅ — авто-класифікація «лот продає <товар>?» (пре-фільтр + чанки по 12), `{results, errors}`, НЕ пише в БД; без ключа → 409. `engine: 'jev'` — рушій Jev (+ `usage`, `model`) |
| `POST` | `/api/searches/:id/relevance/package.zip` | ✅ — ZIP ручного режиму: `prompt.txt` + готові `merge.py`/`verify.py` + `descriptions/chunk-NNN.json` (лише кандидати по 50) + ПОРОЖНІ заготовки `classifications/result-NNN.json` (`[]`, по одній на чанк — агент заповнює). Покрокова процедура для агентного CLI (Antigravity): заповни result-NNN.json → `merge.py` → `verify.py` |
| `POST` | `/api/searches/:id/relevance/import` | ✅ — парс вставленої відповіді + інжект авто-відсіяних (пре-фільтр за scope `ids`) + мерж у накопичене за `id` |
| `POST` | `/api/searches/:id/relevance/commit` | ✅ — запис `ai_relevant`/`ai_relevant_*`; рядки з `ai_relevant_source='manual'` НЕ перетираються |
| `GET` | `/health` | ✅ |
| `GET` | `/api/listings/:id/price-history` | ⏳ Етап 3 |
| `GET` | `/api/listings/:id/export/markdown` | ⏳ Етап 3 |
| `POST` | `/api/searches/:id/export/notion` | ⏳ Етап 4 |

## 7. Frontend

- `main.tsx` — `QueryClient` з дефолтами `staleTime: QUERY_STALE_TIME_MS` (60 с; часи кешу й опитування — у `constants.ts`) + `refetchOnWindowFocus: false`
  (щоб не перезавантажувати весь список оголошень при кожному фокусі вікна; дані оновлюються
  явно через скан/мутації з точковою інвалідацією). Локальні `staleTime` (`useSession` —
  `Infinity`, `useAnalysisStatus` — 5 хв) перекривають ці дефолти.
- `api/*.ts` (реекспорт — `api/index.ts`; fetch-обгортка — `api/base.ts`; ключі кешу — `qk` з `api/keys.ts`, рядкових ключів у хуках немає) — TanStack Query хуки: `useSearches`, `useCreateSearch`,
  `useDeleteSearch`, `useReorderSearches`, `useScan`, `useVerify`, `useScanStatus`,
  `useSearchStats`, `useListings`, `useUpdateListing`, `useParamKeys`, `usePatchSearch`.
  Легка таблиця (`api/listings.ts`, `docs/plans/old/listings-light-payload.md`): `useListingDetails(id)` —
  повний опис і галерея на вимогу (підказка, діалог опису, `PhotoCell`), `useListingsDetails(searchId, ids)` —
  пакетом порціями по 500 (крок перегляду AI-майстра), `useListingSearch(searchId, query, scope)` — id збігів
  серверного пошуку в описі (запит — з паузою через `hooks/useDebouncedValue.ts`; збіги застосовуються у
  `visibleRows` `ListingsTable`).
  LLM-аналіз: `useAnalysisStatus`, `useSavedCriteria`, `useGenerateCriteria`,
  `useImportCriteria`, `useSaveCriteria`, `useAnalyze` (клієнтське чанкування по 200),
  `useImportAnalysis`, `useCommitAnalysis` (chunked) + плоскі хелпери `fetchCriteriaPrompt`/
  `fetchAnalyzePackageZip`/`exportPreview` (GET/blob за кнопкою). Всі типи DTO імпортуються з `types/index.ts`. Форма пошуку маппить «ціна від/до» у
  `api_filters.ranges.price`. `useScan` приймає `{searchId, deep?}` і має
  `mutationKey: ['scan']` (щоб `useAutoRefresh` міг перевірити `queryClient.isMutating`),
  інвалідовує `['listings', searchId]` і `['search-stats', searchId]`; `useVerify` (Етап 2,
  A3) — `POST /api/searches/:id/verify` (`mutationKey: ['verify']`), та сама інвалідація;
  `useScanStatus(searchId, enabled)` поллить `GET .../scan-status` раз на ~1.5с, поки
  `enabled`; `useSearchStats(searchId)` тягне `GET /api/searches/:id/stats` для панелі дій.
  `useAnalyzeScan()` (двофазний deep-скан, `docs/plans/old/two-phase-deep-scan.md`) — `POST
  /scan/analyze?deep=true` → `ScanPlan`; `useRunScanPlan()` — `POST /scan/run-plan` з
  `{planToken}`, та сама інвалідація, що й `useScan`. `useUpdateListing()` —
  `PATCH /api/listings/:id` (`{status?, note?}`) з оптимістичним апдейтом кешу
  `['listings', searchId]`. `useFilterOptions(searchId, enabled)` — `GET .../filter-options`
  (`{cities, sellers}` для дропдаунів Drawer'а, увімкнено лише коли відкрито
  `SearchFiltersDrawer`). `useParamKeys` — закомментовано (заплановано на майбутнє разом з
  UI діапазонів params).
  `usePatchSearch()` — єдиний `PATCH /api/searches/:id` (редагування, синоніми, архів, проєкт, `local_filters`),
  інвалідовує `['searches']`; із `local_filters` — ще й `['listings', searchId]` і повертає `filtered_out_count`. `useDeleteSearch`
  інвалідовує `['searches']` і прибирає кеш `['listings', id]`; `useReorderSearches` шле
  `POST /api/searches/:id/move` і інвалідовує `['searches']`.
- `types/index.ts` — централізований файл з усіма фронтенд-типами: `Listing` (включно з
  `status`, `status_source`, `note`, `filtered_out`, `miss_count`, `olx_status`),
  `ListingStatus`/`LISTING_STATUSES`, `ListingPatch`, `LocalFilters` (`price_range`, `cities`,
  `sellers`; старі `exclude_keywords`/`ranges` закомментовано), `FilterOptions`,
  `LastScanInfo`, `SearchStats`, `Search` (включно з `sort_order`, `visible_total_count`,
  `local_filters`), `NewSearchInput`, `StoredTableState` тощо — дзеркало відповідних типів
  `server/src/types.ts`.
- `stores/settingsStore.ts` — глобальний Zustand-стор (`useSettingsStore`) з `persist` middleware: зберігає налаштування інтерфейсу (`columnVisibility`, `columnOrder`, `descriptionExpandEnabled`, `searchesVisible`), налаштування автооновлення (`autoRefreshEnabled`, `autoRefreshIntervalMin`), параметри AI (`analysisModel`, `analysisReasoning`, `analysisExtraCriteria`) у `localStorage`. Також містить ефемерний стан вибраного пошуку (`selectedSearchId`) та виділених рядків таблиці (`rowSelection`).
- `utils/storage.ts` — хелпери для `localStorage` виключно для специфічного стану таблиці `TABLE_STORAGE_KEY` (сортування, розміри колонок).
- `utils/format.ts` — хелпери форматування ціни (`formatPrice`), форматування дати
  (`formatDate`), відносного часу (`formatRelativeTime`, напр. «3 год тому» — для рядка
  стану панелі дій), чисел/тривалості/короткої дати звіту аналізу (`formatNumber`, `formatDuration`,
  `formatShortDateTime`) та чистки HTML-опису (`stripDescriptionHtml`).
- `utils/status.ts` — `STATUS_LABELS`/`STATUS_COLORS` (Record по `ListingStatus`: `new` blue,
  `interested` green, `contacted` purple, `rejected` gray, `disabled` red) та
  `isMutedStatus(status)` (`disabled`/`rejected` → приглушений рядок).
- `stores/listingsUiStore.ts` — Zustand-стор `useListingsUiStore`: `statusFilter: ListingStatus | 'all' | 'ai_picks'`
  (дефолт `'all'`), `showFilteredOut`, `showIrrelevant` + сетери. Спільний in-memory стан фільтрів
  списку, що читається і в `ListingsTable` (видимі рядки), і в `ListingsFilterBar` (`SegmentGroup` +
  перемикачі шуму), і в `useAiScope` (обсяг AI-кроків). Жодного persist (in-memory).
- `utils/listingVisibility.ts` — ЄДИНЕ джерело правди видимості рядка: `passesNoiseFilters` (перемикачі
  відфільтрованих/нерелевантних), `isAiPickCandidate` (предикат вкладки «Найкращі кандидати»),
  `isListingVisible` (вкладка + шум), `previewHideReason` (прев'ю незбережених локальних фільтрів у
  шухляді «Локальні фільтри» поверх `passesNoiseFilters`). Цим самим предикатом керується і таблиця,
  і лічильники вкладок, і scope майстра — тому «число в дужках вкладки» завжди = «скільки піде в AI-аналіз».
- `stores/analysisWizardStore.ts` — Zustand-стор `useAnalysisWizardStore`: прогрес AI-Flow
  (`mode`, `scope: 'selected'|'all'|'tab'`, `step`, `available`, `selected: Set<string>`,
  `customInput`, `accumulated`, `includedOverrides: Map<string,boolean>`), `boundSearchId`,
  `criteriaLoadedMode`. Дії: `bindSearch(id)` — скидає лише якщо змінився пошук;
  `reset()` — повне скидання. In-memory (не persisted): переживає закриття/відкриття
  модалки, але скидається при refresh сторінки.
- `hooks/useListingsTableState.ts` — кастомний React-хук для збереження та завантаження стану сортування, розмірів колонок та пагінації (`pageSize` персиститься, `pageIndex` — ні) таблиці.
- `hooks/useAutoRefresh.ts` — `useAutoRefresh(enabled, intervalMin)`: поки увімкнено і вкладка
  видима, раз на `intervalMin` хвилин послідовно запускає `useScan({deep:false})` для всіх
  пошуків (пауза 5–10с між ними), пропускаючи тік якщо вже триває скан
  (`queryClient.isMutating({mutationKey:['scan']})`). Toast на старті і підсумковий
  (`+N нових` або тихий «новин немає»). Глибокий скан/verify не запускає.
- `hooks/useIsMobile.ts` — `useIsMobile()`: `useBreakpointValue({ base: true, md: false }) ??
  false` — єдине джерело "мобільний/desktop" для умовного рендеру (size/layout
  branching), напр. у `Searches.tsx` та `AnalysisWizardDialog.tsx`. Breakpoint —
  Chakra default `md`.
- `components/table/` — ізольовані компоненти таблиці оголошень:
  - `HeaderLabel.tsx` — заголовок колонки з відповідною Lucide-іконкою.
  - `columns.tsx` — визначення колонок для TanStack Table (включно з display-колонкою
    `select` для bulk-дій, `enableSorting/enableResizing/enableHiding: false`) та
    список `TOGGLEABLE_COLUMNS` (без `select`).
  - `ListingsTableHeader.tsx` — заголовок таблиці `<thead>` із підтримкою сортування та
    ресайзу колонок (`columnResizeMode: 'onEnd'`); ресайз-хендл рендериться лише якщо
    `header.column.getCanResize()`.
  - `ListingsTableBody.tsx` — тіло таблиці `<tbody>`, яке рендерить рядки.
  - `ListingsTableRow.tsx` — рядок таблиці, обгорнутий у `React.memo` (економія ререндерів
    на вибір рядка/typing/пагінацію). **Увага:** TanStack Table НЕ перестворює об'єкт `row`
    при зміні порядку чи видимості колонок, тож `arePropsEqual` ОБОВ'ЯЗКОВО має містити
    `columnLayoutKey` (підпис `table.getVisibleLeafColumns()`, прокидається з
    `ListingsTable.tsx` через `ListingsTableBody`). Без нього memo пропускає ререндер і тіло
    розсинхронізовується із заголовком при reorder/toggle колонок (доводиться робити
    refresh). Рядки `status='disabled'`/`'rejected'` — приглушені (`isMutedStatus`).
  - `StatusCell.tsx` — компактний `NativeSelect` зі статусом у вигляді кольорового
    бейджа (`STATUS_COLORS`); зміна → `useUpdateListing()` (`status_source='manual'`,
    `miss_count=0`).
  - `NoteCell.tsx` — обрізаний текст нотатки (`lineClamp 2`); клік відкриває
    `Popover.Root`/`Portal` з `Textarea` + кнопкою «Зберегти» (PATCH `note`). Portal —
    рендериться в `document.body`, не обмежений `overflow:auto` контейнером таблиці.
  - `ProsConsCell.tsx` — комірки для колонок «Плюси» та «Мінуси», поведінка аналогічна
    до `NoteCell.tsx`, але з відповідними іконками та кольорами. Колонки сортовані за
    кількістю пунктів (`countProsConsItems` з `utils/format.ts`, один непорожній рядок =
    один пункт) із `sortDescFirst: true` — перший клік ставить угору оголошення з
    найбільшою кількістю плюсів/мінусів.
  - `HighlightText.tsx` — підсвічує всі збіги пошукового запиту в тексті через
    `<Mark bg="yellow.subtle">`; використовується в колонках «Назва»/«Опис» і в
    `DescriptionTooltip`.
  - `ListingsFilterBar.tsx` — панель над таблицею: `SegmentGroup` фільтра статусів (Всі +
    `LISTING_STATUSES`, з лічильниками з урахуванням toggle filtered_out) — читає/пише
    `statusFilter` через `useListingsUiStore` напряму (не через props); `Switch`
    «Показати відфільтровані», `Input` текстового пошуку із кнопкою очищення.
  - `BulkActionBar.tsx` — з'являється, коли є вибрані рядки: «Вибрано: N» + `Menu` зі
    статусами (`LISTING_STATUSES`/`STATUS_LABELS` з відповідними іконками) → `Promise.allSettled` з
    `useUpdateListing().mutateAsync()` по кожному `id` (підсумковий toast), і «Скасувати»
    (`setRowSelection({})`).
  - `DescriptionTooltip.tsx` — інтерактивний тултіп з прокруткою для попереднього перегляду тексту опису. Клік по вмісту відкриває `DescriptionDialog`.
  - `TablePagination.tsx` — панель пагінації під таблицею: `Pagination.Root` (Chakra UI v3) з номерами сторінок, prev/next, текстом «N–M з T» та селектором розміру сторінки (25/50/100/200). Прихована, якщо рядків ≤ 25.
- `App.tsx` — компоновка сторінки (Header, Searches sidebar, ListingsTable). Керує станом видимості бічної панелі (`searchesVisible`). `selectedId` може стати `null` (видалення активного пошуку) — тоді `ListingsTable` показує заглушку «Обери пошук зліва». `useAutoRefresh(autoRefreshEnabled, autoRefreshIntervalMin)` викликається тут.
- `components/Header.tsx` — шапка сайту: назва, бейдж автооновлення, кнопка бічної панелі, активний пошук,
  `SearchActionPanel` («Сканувати»; усередині — `ScanStatusChip`, індикатор скану при згорнутій модалці), хаб AI
  (`AiToolsHub`), журнал (`LogsDialog`), `SettingsDrawer`, вихід. На вузьких екранах права група кнопок
  переноситься на новий рядок, назва ховається.
- `components/DescriptionDialog.tsx` — модальне вікно повного опису оголошення (`DialogRoot
  size="lg" placement="center" scrollBehavior="inside"`): фото/назва/ціна/місто в хедері,
  повний текст опису (скрол) у тілі, «Відкрити на OLX» + «Закрити» у футері. Відкривається
  кліком по комірці «Опис» (`ListingsTable.tsx` тримає `descriptionListing` стан).
- `components/SearchActionPanel.tsx` — модальне вікно дій вибраного пошуку (`DialogRoot`),
  що викликається кнопкою "Сканувати" з `Header.tsx`. Містить рядок стану з `useSearchStats()`
  (статистика бази, останній скан), прогрес-бар поточного скану та три кнопки дій:
  «Швидкий скан» / «Глибокий скан» / «Перевірити неактивні (N)». Глибокий скан відкриває
  додатковий `ConfirmActionDialog`. Усі кнопки блокуються під час активного скану.
- `components/ConfirmActionDialog.tsx` — спільний діалог підтвердження довгої дії
  (`DialogRoot role="alertdialog"`, патерн діалогу видалення пошуку): title/description/
  confirmLabel + `Checkbox` «Більше не питати» (`onConfirm(skipNextTime)`). Використовується
  для глибокого скану в `SearchActionPanel` і в майстрі AI (`AnalysisWizardDialog`).
- `components/ErrorBoundary.tsx` — глобальний перехоплювач помилок рендеру React (замість білого екрана).
- `components/analysis/hub/` — хаб AI: кнопка «AI» у шапці (`AiToolsHub`) відкриває `AiHubDialog` з картками
  кроків workflow (`AiHubStepCard`); клік по кроку закриває хаб і відкриває діалог цього кроку.
- `components/searches/` — бічна панель (sidebar), розбита на дрібні компоненти:
  - `Searches.tsx` — точка входу: на мобільному (`useIsMobile()`) вміст (`SearchesPanel`)
    рендериться всередині overlay `DrawerRoot` (керується пропом
    `visible`/`onVisibleChange` з `App.tsx`); на desktop — постійна панель. Тримає
    `useNewSearchForm()` і рендерить його `SearchVariantsDialog` окремо від акордеону (Dialog
    через Portal, незалежно від Drawer/aside-обгортки).
  - `SearchesPanel.tsx` — `Accordion.Root`: секції-проєкти (`ProjectAccordionItem` на кожен
    проєкт із `useProjects()`) + «Без проєкту»/«Архів» (`SearchGroupAccordionItem`, спільний) +
    кнопки «Новий проєкт» (`LuFolderPlus` → `ProjectNameDialog`) і «Новий пошук». Активні пошуки
    групуються за `project_id`; усі секції розкриті за замовчуванням (`docs/plans/old/projects.md`).
  - `SearchGroupAccordionItem.tsx` — список `SearchRow` з `isFirst`/`isLast` за індексом
    (стрілки реордеру `LuChevronUp`/`LuChevronDown`, `useReorderSearches`, disabled на краях —
    лише для активних, архівні їх не показують).
  - `ProjectAccordionItem.tsx` — секція-акордеон одного проєкту: заголовок із меню проєкту
    (`LuEllipsisVertical` → «Перейменувати»/«Видалити», `ProjectNameDialog`/`ConfirmDeleteDialog`)
    і стрілками реордеру проєкту (`useReorderProjects`) ПОЗА тригером (тригер — `<button>`),
    усередині — список `SearchRow` цього проєкту.
  - `ProjectNameDialog.tsx` — діалог створення/перейменування (поле «Назва»; запит і тости — у `SearchesPanel` /
    `ProjectAccordionItem`);
    видалення проєкту підтверджує спільний `components/ConfirmDeleteDialog.tsx` (пошуки переходять у
    «Без проєкту», не видаляються).
  - `SearchCreateDialog.tsx` — модалка створення пошуку (назва/запит/ціна/варіанти), відкривається кнопкою
    «Новий пошук» у `SearchesPanel`; стан і `submit` — у хуку `hooks/useNewSearchForm.ts`.
  - `SearchRow.tsx` — назва/запит/ціна, бейдж синонімів (тултіп зі списком), крапка-індикатор
    активних `local_filters`; мутації архівування/видалення/реордеру — хук
    `hooks/useSearchRowActions.ts`.
  - `SearchRowMenu.tsx` — 3-dot меню (`Menu.Root`, іконка `LuEllipsisVertical`) — «Редагувати»/
    «Фільтри» (`LuFilter`, відкриває `SearchFiltersDrawer`)/«Варіанти пошуку»/«Перемістити в
    проєкт» (вкладене підменю `Menu.TriggerItem` зі списком проєктів + «Без проєкту»,
    `usePatchSearch` з `project_id`)/«Архівувати»/«Видалити» (`LuTrash2`, `color="fg.error"`).
  - Видалення пошуку підтверджує `components/ConfirmDeleteDialog.tsx` (`DialogRoot role="alertdialog"`; каскадно
    через `useDeleteSearch`; якщо видалено активний пошук — `onSelect(null)`).
  - `SearchFiltersDrawer.tsx` — Drawer редактора `local_filters`: діапазон цін (`Input` мін/макс),
    місто і продавець — `NativeSelect` (варіанти з `useFilterOptions`) + `Tag.Root` chips з
    видаленням. «Зберегти» → `usePatchSearch()` з `local_filters` → toast з `filtered_out_count`.
    Прев'ю незбережених фільтрів — у пам'яті через `previewHideReason` (`utils/listingVisibility.ts`):
    «Всього» = скільки покаже таблиця (підказка — у базі / приховано нерелевантних / приховано
    фільтрами); число біля категорії в `local-filters/CategoryFilter.tsx` = скільки покаже таблиця,
    якщо обрати цю категорію (ті самі фільтри без групи «Категорії», `withoutCategoryFilter`), тож без
    обраних категорій сума коренів + «Без категорії» + «Інші категорії» = «Всього»; число OLX — у підказці.
    Стоп-слова й діапазони params — закомментовано, заплановано на майбутнє.
  - `SearchVariantsDialog.tsx`, `SearchEditDialog.tsx` — без змін логіки, лише перенесені сюди.
  - Спільні парсери `searches.local_filters`/`query_synonyms` винесено в
    `utils/localFilters.ts` (`parseLocalFilters`/`hasActiveLocalFilters`) і
    `utils/searchSynonyms.ts` (`parseSearchSynonyms`) — раніше дублювались у кількох файлах.
- `pages/ListingsTable.tsx` — відображення списку оголошень: збирає разом
  `useListingsTableState`, колонки, `ListingsFilterBar` (фільтр статусу з `useListingsUiStore` +
  toggle filtered_out + текстовий пошук → `globalFilter`/`globalFilterFn` по title+description),
  `BulkActionBar` (за наявності `rowSelection`), `ListingsTableHeader`/`ListingsTableBody`/
  `TablePagination`/`DescriptionDialog`. `rowSelection` (`getRowId: row => String(row.id)`,
  `enableRowSelection: true`) скидається при зміні `searchId`. Клієнтська пагінація через
  `getPaginationRowModel()` (TanStack Table v8) тримає DOM обмеженим розміром сторінки навіть
  для великих пошуків (фікс зависання UI після глибокого скану — `docs/plans/old/listings-pagination.md`).
  Експортує `TOGGLEABLE_COLUMNS` для збереження зворотньої сумісності з `SettingsDrawer`.
- `components/settings/SettingsDrawer.tsx` — Drawer «Налаштування» (іконка-шестерня в шапці, `App.tsx`), що єднає три підкомпоненти з `web/src/components/settings/sections/`:
  - `VisualSection.tsx` — розділ «Візуальний вигляд»: перемикач теми light/dark (`useColorMode` з `@chakra-ui/react`), перемикач «Розширений перегляд опису (тултіп + модалка)» (`descriptionExpandEnabled`);
  - `AutoRefreshSection.tsx` — розділ «Автооновлення»: `Switch` автооновлення + `NativeSelect` вибору інтервалу (15/30/60 хв);
  - `ColumnsSection.tsx` — розділ «Колонки таблиці»: підтримка drag-and-drop перевпорядкування колонок (на базі `@dnd-kit`) та чекбокси видимості колонок таблиці (`TOGGLEABLE_COLUMNS`).
  Усі налаштування персистяться в `localStorage` (за допомогою хелперів із `web/src/utils/storage.ts`).
- `theme/` — **система стилів** (єдина точка керування візуалом). `palette.ts` тримає
  `ACCENT_BASE` (базова Chakra-палітра акценту), `FEEDBACK_BASE` (success/warning/danger/info →
  green/orange/red/accent), `THEME_PALETTES` (ім'я→база, з якого генеруються токени) і
  `STATUS_PALETTE`. `tokens.ts` через `defineConfig` будує для кожної кастомної палітри
  (`accent`, `success`, `warning`, `danger`, `info`) числову шкалу (`<name>.50…950`) і семантичні
  аліаси (`<name>.solid`/`fg`/`subtle`/…) на її базу, тож `colorPalette="warning"` і прямі
  відтінки `warning.500` поводяться як базова палітра, але керуються з одного рядка.
  `system.ts` (`createSystem(defaultConfig, customConfig)`) підключається у `ui/provider.tsx`
  замість `defaultSystem`. `layout.ts` — стильові константи розмірів/відступів
  (`SIDEBAR_WIDTH`, `CONTENT_PAD_*`, `EMPTY_STATE_PAD`, `DIALOG_SIZE`, `DRAWER_SIZE`).
  Семантика замість буквальних кольорів: акцент → `accent` (не `"blue"`), попередження →
  `warning` (не `"orange"`), помилка/мінуси → `danger` (не `"red"`), успіх/плюси → `success`
  (не `"green"`); доменні `purple`/`cyan`/`teal`/`gray`/`yellow` лишаються як є.
  `utils/status.ts` бере `STATUS_COLORS` з `theme/palette` (interested→success, disabled→danger).
  План — `plans/theme-and-constants-refactor.md`.
- `components/ui/` — Chakra UI v3 snippets, здебільшого додані через
  `npx @chakra-ui/cli snippet add` (`provider`, `color-mode`, `toaster`, `tooltip`, `drawer`,
  `switch`, `checkbox`, `close-button`); `dialog.tsx` написаний вручну за тим самим патерном
  (`DialogRoot`/`DialogContent`/`DialogHeader`/`DialogBody`/`DialogFooter`/`DialogCloseTrigger`/
  `DialogBackdrop`) — використовується `DescriptionDialog`, `ConfirmActionDialog` і діалогом
  підтвердження видалення.
- `components/analysis/` — майстер LLM-аналізу: `AnalysisWizardDialog.tsx` (`DialogRoot
  size={isMobile ? 'full' : 'xl'}`, `closeOnInteractOutside={false}` — прогрес не втрачається
  при кліку повз вікно; X і Esc лишаються); степер Критерії→Пошук→Перевірка→Вставка.
  **Тільки на кроці 1** — перемикачі Мінуси/Плюси та scope (Вибрані / [Назва вкладки] /
  Весь пошук); кнопка «Назва вкладки (N)» видима лише коли `statusFilter !== 'all'` (стор
  `listingsUiStore`); кроки 2–4 — read-only рядок «{режим} · {scope} (N)» у хедері.
  **Прогрес Flow в Zustand** (`analysisWizardStore`): `bindSearch(id)` скидає лише при зміні
  пошуку, закриття без commit зберігає крок/критерії/результати; після commit (крок 4) та
  «Почати заново» — `reset()`. Scope «tab» → `effectiveIds` = оголошення з поточним
  статусом вкладки (fallback на весь пошук якщо `statusFilter === 'all'`).
  Крок 2 (ручний режим) — кнопка «Завантажити ZIP-пакет»
  (`fetchAnalyzePackageZip`, `prompt.txt` + `analyze.py` + `patterns.example.json` +
  `descriptions/chunk-NNN.json`), `ManualAssistant`
  без `parts` (`emptyHint` з підказкою прогнати ZIP через агента/чат і вставити єдиний JSON); крок 3 —
  спільні рендер-фрагменти рядка (`renderPhotoTitle`/`renderDescriptionBlock`/
  `renderCriteriaTags`, без дублювання логіки toggle/evidence) рендеряться або в
  desktop-таблиці (Chakra `Table.Root` зі скролом), або —
  на мобільному — як стек карток зі вмістом фото+назва → опис → теги): фото+назва |
  опис (`DescriptionTooltip`+`DescriptionDialog`, підсвітка `HighlightText` за evidence
  включених критеріїв, `lineClamp` 3 на desktop / 4 на мобільному) | теги критеріїв (клік —
  toggle include/exclude через
  `includedOverrides`, hover — tooltip з `evidence`, закреслення для виключених,
  пунктирна рамка для `!ok`); рядки без результатів (`items.length === 0`) приховані
  (лічильник «Показано N із M»); експорт Excel/JSON враховує toggle-стан; крок 4 — commit
  chunked (лише включені критерії) + `ConfirmActionDialog` при перезаписі непорожніх
  `pros`/`cons`) і `ManualAssistant.tsx` (панель ручного режиму: копіювати/завантажити
  промпт(и) + вставити відповідь, опціональний `emptyHint`). Кнопка «AI» (`LuSparkles`) —
  у `Header`; `rowSelection` піднято в `App.tsx` (передається в `ListingsTable` і як
  `selectedIds` у майстер).
- `components/settings/sections/AnalysisSection.tsx` — секція «AI-аналіз»: статус ключа
  (`useAnalysisStatus`), поле «Модель», `Switch` «reasoning», `Textarea` «Додаткові критерії»;
  персист у `SETTINGS_STORAGE_KEY` (`analysisModel`/`analysisReasoning`/`analysisExtraCriteria`). Кнопка «Базові плюси й
  мінуси» відкриває вікно `components/analysis/base/BaseCriteriaDialog.tsx` (дерево категорій `olx_categories` + набір
  обраної категорії; логіка — `hooks/analysis/useBaseCriteriaManager.ts`, API — `api/categories.ts`).
- `components/table/ProsConsCell.tsx` — додано бейдж `LuTriangleAlert` (tooltip) при
  `analysis_stale=1` та tooltip «Аналіз: <model|ручний імпорт>, <дата>» при `analysis_at`.
- Vite proxy `/api → http://localhost:3001` (див. `web/vite.config.ts`).

## 8. Обробка помилок збору

- Ланцюжок стратегій: **GraphQL → HTML (автоматично в scanner) → `__NEXT_DATA__` →
  headed Playwright** (останні два не реалізовані — рішення людини).
- **Ретрай транзієнтних збоїв (`client.fetchPage`, 2026-06-30):** мережа / HTTP `429`/`5xx` /
  `200` з не-JSON тілом (анти-бот) повторюються до 3 спроб із бекофом ПЕРШ ніж кидати виняток —
  один блип серед десятків запитів deep-скану не валить прохід. Детерміновані помилки
  (`400`/`404`, `errors[]`, `ListingError`) кидаються одразу.
- GraphQL-помилки (HTTP ≠ 200, `errors[]`, `ListingError` після вичерпання ретраю) → виняток →
  scanner пробує `HtmlOlxFetcher`; при успіху fallback скан вважається успішним, а в
  `scan_runs.warning` пишеться позначка `graphql failed: ...; fallback html OK`.
- Падіння обох стратегій не валить процес: повна помилка у `scan_runs.error` (поле `warning`
  лишається `NULL`), скан failed, попередні дані лишаються. **`runDeepScanFromPlan` (запуск з
  плану) тепер теж формує об'єднану помилку** `graphql failed: ...; html fallback failed: ...`
  — раніше inline-fallback ковтав причину GraphQL і спливала лише оманлива HTML-помилка
  (інцидент 2026-06-30, `olx-api.md` §6).
- Частковий успіх GraphQL — скан вважається успішним, зібрані дані зберігаються, `warning`
  пишеться у `scan_runs.warning`. Два випадки: (1) вікно пагінації `offset≤1000` вичерпано
  посеред скану (`graphql window cap hit at offset=<N>`, `docs/plans/old/graphql-offset-window.md`);
  (2) **транзієнтний виняток посеред пагінації** (вичерпані ретраї) за наявності зібраних даних
  — `fetchSearch` → `graphql transient fail at offset=<N>: <причина>`, `scanSingleBucket` →
  `capHit`; throw лишається лише коли даних ще нема (`offset=0`), щоб HTML-fallback дістав шанс.
- **Розрізнення `error` vs `warning`:** `scan_runs.error` — ТІЛЬКИ реальний збій (обидві
  стратегії впали); частковий успіх (multi-query синоніми, price-split, HTML-fallback, window
  cap) → `scan_runs.warning`. UI показує перше червоним («Помилка»), друге — amber
  («Попередження»). Старі рядки до міграції можуть мати warning-текст у `error` — виправиться
  наступним сканом.
- Якщо HTML-сторінка не дала карток і немає `empty-state` — `HtmlOlxFetcher` **кидає виняток із
  зразком HTML** і ознакою наявності `__NEXT_DATA__`, а не переходить на браузер автоматично.
- Діагностика поломок — чекліст [`olx-api.md` §5](./olx-api.md).

## 9. Відомі відхилення від початкового канону

- 2026-06-10: заголовок HTML-картки OLX мігрував з `h6` на `h4` — селектор розширено до
  `h6, h4` (`server/src/scraper/selectors.ts`). Решта селекторів підтверджені робочими.
- 2026-06-10: канон змінено — основним методом збору став GraphQL (раніше: static HTML;
  заборону `api/v1/offers` знято після підтвердження живим тестом). Деталі —
  [`olx-api.md`](./olx-api.md), план — [`plans/graphql-migration.md`](./plans/old/graphql-migration.md).
