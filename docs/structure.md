# Структура проєкту — OLX Dashboard

> Дерево файлів і призначення кожного елемента. Технічний огляд — у
> [`architecture.md`](./architecture.md); вимоги/рішення — у [`olx-monitor-spec.md`](./olx-monitor-spec.md).

## Дерево

```
olx-dashboard/
├── package.json              # root workspace: скрипти dev/build/scan/migrate:posted-at/docs:check/typecheck/check/skills:sync/skills:check/layers:check, deps: concurrently
├── package-lock.json
├── tsconfig.base.json        # спільні strict-опції TS (без module/moduleResolution)
├── .nvmrc                    # Node 22 LTS (локально, CI, Render); package.json engines: >=22
├── .github/workflows/ci.yml  # CI: npm ci → npm run check → npm run build на кожен push
├── .github/dependabot.yml    # Dependabot: PR оновлень ≈ раз на 2 тижні (npm + GitHub Actions)
├── render.yaml               # еталон налаштувань обох сервісів Render (НЕ підключений як Blueprint; секрети — sync: false)
├── .gitignore                # + server/data/*.db, *.db-shm, *.db-wal
├── AGENTS.md                 # канон інваріантів/конвенцій для агентів (читають Claude Code, Codex тощо)
├── README.md                 # огляд + швидкий старт
├── scripts/
│   ├── check-doc-links.mjs   # `npm run docs:check`: биті посилання в .md (plans/old і handoffs — лише лінки на доки, заархівований план валідний)
│   ├── check-layers.mjs      # `npm run layers:check`: напрям залежностей між шарами server/src (порушення → вихід 1; --report — лише звіт)
│   ├── smoke.mjs             # `npm run smoke -- [api-url] [web-url]`: smoke-перевірка деплою (за замовчуванням — прод)
│   ├── sync-skills.mjs       # `npm run skills:sync|skills:check`: обгортки скілів з skills/ у .claude/ і .agents/
│   └── test-changed.mjs      # `npm run test:changed [-- <гілка>]`: Vitest лише для тестів змінених файлів в обох workspace
├── skills/                   # ЄДИНЕ джерело скілів (<name>/SKILL.md + references/), skills.json — цілі, README.md
├── .claude/skills/           # згенеровані обгортки для Claude Code (не редагувати)
├── .claude/agents/           # сабагент playwright-tester (UI/E2E за запитом)
├── .claude/settings.json     # проєктні налаштування Claude Code (увімкнений плагін turso)
├── .agents/skills/           # згенеровані обгортки для Antigravity (не редагувати)
│
├── docs/
│   ├── olx-monitor-spec.md           # специфікація продукту: вимоги ✅/⏳, етапи, поза скоупом, ризики
│   ├── architecture.md               # технічна архітектура (цей рівень опису)
│   ├── olx-api.md                    # API OLX: GraphQL (основний) + HTML fallback
│   ├── development.md                # процес: цикл задачі, драбина перевірок, DoD, робота з OLX/БД
│   ├── business-rules.md             # доменна механіка: скани, вікно покриття, verify, override, синоніми
│   ├── ai-flow.md                    # AI-кроки (фільтр, мінуси/плюси, AI Вибір) + детальні AI-інваріанти
│   ├── styles.md                     # семантичні токени Chakra UI v3
│   ├── naming.md                     # правила найменування й словник понять (скіл naming-consistency-audit)
│   ├── naming-audit/audit.md         # знімок аудиту найменування (історія рішень для naming.md)
│   ├── module-design.md              # каталог примітивів перероблених модулів (принципи — development.md §8)
│   ├── refactor-audit/audit.md       # знімок аудиту універсальності модулів (історія рішень для module-design.md)
│   ├── deploy-render-turso.md        # покроковий деплой Render + Turso
│   ├── google-oauth-setup.md         # налаштування Google OAuth
│   ├── olx-graphql-fields-reference.md # довідник усіх полів GraphQL-відповіді (introspection вимкнено)
│   ├── structure.md                  # цей файл
│   ├── current.md                    # поточний стан «на зараз» (перезаписує скіл session-close)
│   ├── rules.md                      # стабільні правила: документація, секрети, прод, хендофи, парковка, git (імпорт в AGENTS.md)
│   ├── parking.md                    # відкладені бажані зміни й бекло (P-NNN, скіл parking-add)
│   ├── instructions/                 # по файлу на пастку/глухий кут + README.md (скіл instruction-add)
│   ├── templates/                    # шаблони: handoff.md, instruction.md, parking-entry.md
│   ├── handoffs/                     # handoff-знімки сесій (стан, рішення, наступний крок); ім'я — docs/rules.md → «Хендофи»
│   └── plans/                        # активні плани (зі статусом у шапці); old/ — архів виконаних
│       └── old/                      # архів виконаних планів (історичний знімок, README.md)
│
├── server/                   # workspace "server" (Node + Fastify), type: module
│   ├── package.json          # test: vitest (тести — src/**/*.test.ts, хелпери — src/test/); deps: fastify, @fastify/cors, @libsql/client (Turso/libSQL), cheerio, exceljs, archiver
│   ├── tsconfig.json         # module/moduleResolution: NodeNext (typecheck, включно з тестами)
│   ├── tsconfig.build.json   # production-збірка в dist/ без *.test.ts і src/test/
│   ├── vitest.config.ts      # Vitest: тимчасова БД libSQL (TURSO_DATABASE_URL), послідовні файли, прибирання (src/test/globalSetup.ts)
│   ├── scripts/
│   │   └── copyAssets.mjs    # postbuild: копіює не-TS асети (schema.sql, analyze.py) у dist (tsc їх не копіює)
│   ├── data/
│   │   └── olx.db            # локальна libSQL/SQLite БД (gitignored; file: дефолт, створюється initDb при старті)
│   ├── .env.example          # OPENROUTER_API_KEY + TURSO_DATABASE_URL/TURSO_AUTH_TOKEN/WEB_ORIGIN + REDIS_URL
│   └── src/
│       ├── env.ts            # side-effect: process.loadEnvFile(server/.env) — імпортується ПЕРШИМ у db.ts/точках входу
│       ├── logger.ts         # єдиний сервіс логування (pino): getLogger(scope), logError/logWarn(scope, stage, …) → stdout + app_logs, retention 14 днів
│       ├── index.ts          # Fastify bootstrap, assertAuthConfigured(), CORS (WEB_ORIGIN + credentials), authPlugin+authRoutes ДО доменних, /health, await initDb(), listen :3001 host 0.0.0.0
│       ├── constants.ts      # налаштовувані числа сервера поза AI і збором з OLX: ліміти відповідей, порції, таймаути Redis, зберігання журналу
│       ├── errors.ts         # HttpError + BadRequest/NotFound/Conflict/GoneError — сервіси кидають, routes/errorHandler.ts відповідає {error} з кодом; errorMessage(err) — текст кинутого значення
│       ├── bullets.ts        # формат TEXT-полів pros/cons: BULLET_PREFIX, parseBullets/formatBullets/appendBullets (спільний для scraper/analysis/services/routes)
│       ├── utils.ts          # спільні чисті утиліти: chunk (порції), runBatched (порції по черзі, помилка порції → errors), numbersFrom (числа з довільного масиву)
│       ├── cliArgs.ts        # спільне для cli/: arg/hasFlag (argv), dataDir (server/data), requireOrExit; без імпорту конфігу; поза cli/, бо cli/ ніхто не імпортує
│       ├── services/         # use-cases для роутів: searches, projects, listings, logs, refilter (recomputeFilteredOut — перерахунок filtered_out через repos), relevance (ціль, обсяг і злиття імпорту семантичного фільтра; валідація → HttpError, без Fastify); constants.ts — SERVICE_ERRORS (тексти помилок)
│       ├── cache/            # кеш пошуку в описі (docs/plans/redis-description-search-cache.md)
│       │   ├── redis.ts      # клієнт Redis за REDIS_URL (best-effort, таймаут, префікс ключів, INFO/трафік); setCacheStoreForTests
│       │   └── textCorpus.ts # корпус пошуку: пам'ять процесу → Redis (gzip) → Turso; invalidateCorpus у upsertListings/видаленні пошуку
│       ├── auth/             # Google OAuth «ворота» single-user (docs/plans/old/google-oauth-gate.md)
│       │   ├── config.ts     # env: GOOGLE_CLIENT_ID/ALLOWED_EMAILS/SESSION_SECRET, кукі-флаги, isAuthDisabled, assertAuthConfigured (fail-fast)
│       │   ├── plugin.ts     # fastify-plugin (non-encapsulated): @fastify/cookie+@fastify/jwt, verifyGoogleIdToken (google-auth-library), глобальний onRequest-замок /api/*
│       │   └── routes.ts     # POST /api/auth/google (verify→allowlist→сесійна кукі), GET /api/auth/me, POST /api/auth/logout
│       ├── types/            # доменні типи (core, listings, scan, analysis) за принципом DDD
│       │   ├── core.ts       # базові сутності (SearchConfig, Project, фільтри)
│       │   ├── listings.ts   # оголошення, статуси
│       │   ├── scan.ts       # типи сканування, прогрес, план глибокого скану
│       │   └── analysis.ts   # AI аналіз, relevance, aiPicks
│       ├── types.ts          # barrel-файл експорту доменних типів + інтерфейс OlxFetcher
│       ├── categories/        # глобальне дерево категорій OLX (таблиця olx_categories)
│       │   ├── tree.ts       # upsertCategories (лише нові/змінені вузли), pickBaseCategory, ancestorIds, refreshBaseCategory
│       │   ├── collector.ts  # collectCategories(words, {delayMs}): збирач дерева по списку слів (facet → upsert по слову, пауза 1–2 с)
│       │   └── seedWords.ts  # SEED_WORDS: стартові слова по кореневих розділах OLX
│       ├── scanner/           # модулі сканування (розбитий scanner.ts)
│       │   ├── index.ts      # barrel: реекспорт runScan/analyzeScan/runDeepScanFromPlan/runVerify/requestStopScan/isPlanCached/isAnalysisFresh/countVerifyCandidates
│       │   ├── abortControl.ts # abort-прапорці (Map<searchId, boolean>), requestStopScan
│       │   ├── searchLoader.ts # loadSearch (рядок пошуку → SearchConfig), requireScanSearch (404), dedupeQueries
│       │   ├── fetchOrchestrator.ts # fetchWithFallback (GraphQL→HTML; HTML вимкнено — HTML_FALLBACK_ENABLED), fetchAllQueries (синоніми + злиття по olxId); спільні цеглини циклу по варіантах: MergedVariants, variantStage, pauseBetweenVariants, multiQueryNote/UNION_COVERAGE_NOTE
│       │   ├── scanRunLifecycle.ts  # withScanRun — спільний lifecycle scan_runs (insert/progress/error/abort/keep-alive) + closeInterruptedScanRuns
│       │   ├── keepAlive.ts         # самопінг публічного /health під час скану (free-тариф Render не засинає)
│       │   ├── scanPersister.ts    # ScanPersister — інкрементальне збереження по ходу скану (flushSafe/flush, дедуп olx_id)
│       │   ├── listingWrites.ts    # upsertListings (рішення normalizer → repos/listings, інвалідація корпусу), applyScanStatuses (рішення statusEngine → один db.batch)
│       │   ├── scanFinalize.ts     # finalizeScanResult (upsert→statuses→facet→update), refreshCategoryFacet
│       │   ├── runScan.ts    # runScan (normal/deep): fetchAllQueries → finalizeScanResult
│       │   ├── planCache.ts  # in-memory кеш планів deep-скану (TTL 30 хв): cachePlans/takeCachedPlan/isPlanCached/isAnalysisFresh
│       │   ├── analyzeScan.ts # analyzeScan (probe-фаза), runDeepScanFromPlan (запуск за планом; застарілий план → GoneError 410)
│       │   └── verifyScan.ts # runVerify (P1+P2 кандидати, probeListingPage), countVerifyCandidates
│       ├── cli/              # точки входу npm-скриптів (CLI); аргументи й шлях до server/data — ../cliArgs.ts (copyProd.ts рахує шлях сам)
│       │   ├── scan.ts           # CLI: npm run scan -- --search <id>
│       │   ├── collectCategories.ts # CLI: npm run categories:collect [-- --words "a,b"] — збір дерева категорій OLX
│       │   ├── olxAudit.ts       # CLI: npm run olx:audit [-- --query "<слово>"] [-- --update] — аудит запитів до OLX (docs/instructions/olx-api-audit.md)
│       │   ├── jevPilot.ts       # CLI-пілот Jev (npm run jev:pilot): вартість і згода Jev vs LLM на вибірці з JSON, звіт у server/data/jev-pilot/ (рендер — analysis/jevPilotReport.ts; docs/plans/old/jev-model.md)
│       │   ├── jevProbe.ts       # CLI-проба кроку 2 Jev (npm run jev:probe): сирий запит/відповідь і ймовірності по критеріях, JSON у server/data/jev-pilot/ (docs/plans/old/jev-model.md)
│       │   ├── llmEval.ts        # CLI-замір точності LLM (npm run llm:eval -- run|report): генерація + пошук, бюджет, файли в server/data/llm-eval/ (docs/plans/old/llm-haiku-prompt-audit.md)
│       │   ├── migratePostedAt.ts # CLI одноразова міграція: текстовий posted_at (HTML-fallback) → ISO, npm run migrate:posted-at
│       │   └── copyProd.ts       # CLI копія прод-БД (Turso, лише SELECT) у server/data/olx.db, npm run db:copy-prod (docs/plans/old/db-copy-prod.md)
│       ├── db/
│       │   ├── schema.sql    # КАНОН схеми БД — джерело істини
│       │   ├── repos/        # SQL по таблицях (єдине місце SQL, layers:check): searches, projects, listings (у т.ч. запис скану, вікно покриття, verify P1/P2, filtered_out), scanRuns (життєвий цикл скану/аналізу/verify), logs, analysis (AI: вибірки, записи результатів, критерії), categories (дерево, base_criteria), batch (applyStatements), manualOrder (ручний порядок ↑/↓ і «нове — згори» для будь-якого списку)
│       │   ├── copyDb.ts     # copyDatabase: схема з sqlite_master + дані keyset-пагінацією за rowid в іншу libSQL-БД (Vitest)
│       │   └── db.ts         # createClient (@libsql/client; file: локально / Turso у проді), dbGet/dbAll/dbRun обгортки, dbBatchChunked (batch порціями), initDb (executeMultiple schema.sql)
│       ├── analysis/        # LLM-аналіз (план docs/plans/old/llm-analysis.md, доповнено docs/plans/old/analysis-wizard-review-rework.md)
│       │   ├── constants.ts  # magic-значення (моделі, ліміти, чанки, MIME, ANALYSIS_ERRORS — усі тексти помилок AI-маршрутів) + isMode() type guard
│       │   ├── config.ts     # завантаження server/.env (process.loadEnvFile) + hasApiKey/getApiKey
│       │   ├── criteria.ts   # категорії критеріїв (docs/plans/old/criteria-categories.md): парс analysis_criteria, синоніми, phrasesOf/phraseKeys, planRemap/remapBullets/remapLocalFilters
│       │   ├── baseCriteria.ts # базові плюси/мінуси категорій (docs/plans/old/base-criteria.md): mergeBaseCriteria/stripBaseCriteria/applyCriteriaBody/retainAbsorbedOwn/resolveEffectiveCriteria/loadOwnAndInherited, парс searches.base_disabled
│       │   ├── remap.ts      # спільні кроки remap критеріїв: parseRemapOps/planRemapSteps/remapListingStatements/remapBaseDisabled (пошук і категорія)
│       │   ├── criteriaRemap.ts # use-cases remap критеріїв без AI: remapSearchCriteria (пошук), remapCategoryCriteria (базовий набір категорії)
│       │   ├── promptData.ts # трансформації для промптів: toPromptListing/descriptionMap + ANALYZE_PY_PATH (chunk — у ../utils.ts)
│       │   ├── prompts.ts    # buildCriteriaPrompt/buildMatchingPrompt/pickSample/buildManualZipInstructions/buildChunkListings/buildSynonymsPrompt/PATTERNS_EXAMPLE_JSON — ЄДИНЕ джерело промптів
│       │   ├── guards.ts     # передумови AI-запитів: requireSearch (404) / requireApiKey (409) / requireMode (400) / requireParsed (помилка парсу імпорту → 400) — кидають HttpError
│       │   ├── manualZip.ts  # імена файлів ZIP-пакета (ZIP_FILES, numberedFile) + спільні фрагменти ручних (ZIP) промптів усіх 3 AI-кроків: mechanicalIntro/packageContents/forbidden(+FORBID_*)/resultLine/fallbackBlock/OUTPUT_FILE (уніфікація map→файли→reduce→output.json, docs/ai-flow.md)
│       │   ├── analyze.py     # готовий детермінований Python-движок для ZIP-пакета ручного режиму (regex-матчинг, клауза-скоуп заперечення, морфологічні стеми, evidence з опису, без stdout); кладеться в ZIP
│       │   ├── openrouter.ts # chat()/chatWithUsage() — POST /chat/completions (json_object, таймаут, ретрай лише 5xx/408/429/мережа, зняття code-fence; usage.cost для замірів)
│       │   ├── llm.ts        # ask(prompt, {model, reasoning}) — один запит користувача до LLM (дефолтна модель); усі AI-маршрути кличуть його
│       │   ├── json.ts       # stripCodeFence/extractJson/unwrapList — спільне витягання JSON з відповіді LLM
│       │   ├── matching.ts   # runMatching: крок 2 авто-режиму (порції → ask → parseMatchingResponse, помилки порцій окремо)
│       │   ├── jev.ts        # Jev через OpenRouter Decisions API (docs/jev.md): decide (ретраї, спільна пауза на 429), runPool, listingState, relevanceQuestion/criteriaQuestions/criteriaAbove
│       │   ├── jevEngine.ts  # рушій «Jev» кроків 1–2: runJevRelevance / runJevMatching (пороги JEV_*_THRESHOLD, usage + model у відповіді)
│       │   ├── parse.ts      # парс відповідей LLM (критерії/matching/синоніми) + верифікація evidence (substring, заперечення) + критерії поза списком / протилежного режиму + мерж результатів
│       │   ├── jevPilotReport.ts # renderReport: report.md Jev-пілота (вартість, метрики релевантності й критеріїв) — чиста функція
│       │   ├── llmEval.ts    # формат файлів llm:eval, ключі міток, підрахунок метрик (чисті функції, Vitest)
│       │   ├── text.ts       # stripHtml/normalizeForMatch/evidenceConfirmed/parseParams (pros/cons-пункти — ../bullets.ts)
│       │   ├── aiPicks.ts    # AI Вибір (план docs/plans/old/AI-auto-top.md): buildPickPrompt/parsePickResponse/runAiPicks/toPickItems/buildPickManualZipInstructions (map-reduce НА ФАЙЛАХ без скриптів: агент заповнює ПОРОЖНІ nominations/nominees-NNN.json заготовки в ZIP→сам пише output.json; уніфіковано з кроками 1–2 через manualZip.ts, docs/ai-flow.md)
│       │   ├── relevance.ts  # семантичний фільтр: prefilterCandidates (евристичний пре-фільтр бренд+модель перед ШІ, тепер з aliases-синонімами), buildRelevancePrompt/parseRelevanceResponse/runRelevance/buildRelevanceZipInstructions (ZIP пре-сідить ПОРОЖНІ classifications/result-NNN.json заготовки — агент заповнює; уніфіковано з AI Вибір через manualZip.ts, docs/ai-flow.md) (docs/plans/old/semantic-relevance-filter.md, docs/plans/old/search-synonyms.md)
│       │   ├── relevance_merge.py  # ZIP-скрипт ручного режиму: classifications/result-*.json → output.json
│       │   └── relevance_verify.py # ZIP-скрипт: перевірка, що output.json покриває всі id з descriptions/chunk-*.json
│       ├── export/
│       │   └── xlsx.ts       # buildXlsxBuffer (ExcelJS) — спільний Excel-експорт
│       ├── scraper/
│       │   ├── constants.ts    # спільні константи скраперів (BATCH_SIZE, затримки, USER_AGENT)
│       │   ├── utils.ts        # спільні утиліти (sleep, randomDelayMs, slugify)
│       │   ├── graphql/        # GraphQL-збирач (основний метод збору)
│       │   │   ├── index.ts    # реекспорт GraphqlOlxFetcher
│       │   │   ├── client.ts   # GraphqlClient: HTTP запити та парсинг параметрів; graphqlHeaders() — спільні заголовки
│       │   │   ├── categories.ts # fetchCategoryFacet(query): дерево категорій через GraphQL `facets` (olx-api.md §2.11), best-effort
│       │   │   ├── mapper.ts   # GraphqlListingMapper: перетворення сирих даних GraphQL
│       │   │   ├── split.ts    # SplitScanner: зондування, бісекція цін, допагінація бакетів
│       │   │   ├── fetcher.ts  # GraphqlOlxFetcher (Facade): fetchSearch/fetchSearchSplit, оркеструє client та split
│       │   │   ├── constants.ts # GraphQL-специфічні: URL, ліміти, query, split-пороги
│       │   │   └── types.ts    # типи відповіді GraphQL API (SearchParameter, GraphqlListing, PriceBucket)
│       │   ├── selectors.ts    # OLX-селектори + заголовки HTML-запиту (fallback)
│       │   ├── olxFetcher.ts   # HtmlOlxFetcher: URL-білдер, fetch, cheerio (fallback)
│       │   ├── dateParser.ts   # parseOlxDate(): текстові дати HTML-fallback → ISO ("Сьогодні/Вчора о HH:MM", "D <місяць> YYYY р.")
│       │   ├── normalizer.ts   # чисті рішення upsert по olx_id (planListingWrites, hasBusinessChange, parsePrice): olx_status auto-disable; filtered_out; postedAt HTML-fallback через parseOlxDate (SQL — db/repos/listings.ts)
│       │   ├── statusEngine.ts # чисті рішення вікна покриття: coverageWindowFloor/decideCoverageMisses (miss_count, auto-disable; Етап 2); запис — scanner/listingWrites.ts
│       │   ├── localFilters.ts # parseLocalFilters() (єдиний парсер searches.local_filters) + evaluateFilteredOut(): price_range/cities/sellers/pros/cons/categories (Етап 2; стоп-слова+ranges по params закомментовано)
│       │   ├── olxCategories.ts # facetToOptions/facetToNodes: чисті перетворення facet категорій OLX (olx-api.md §2.11) → CategoryOption[] / CategoryNode[]; facet тягне graphql/categories.ts, кеш у searches.category_facet
│       │   ├── audit.ts        # runOlxAudit(): аудит усіх запитів до OLX (статус, тип, шляхи полів / селектори) проти еталону olxAuditEtalon.json (P-017)
│       │   └── verifier.ts     # probeListingPage(): проба сторінки оголошення, детект мертвих/живих (Етап 2, A3)
│       └── routes/
│           ├── errorHandler.ts # httpErrorHandler: глобальний обробник помилок (index.ts і тести через test/app.ts)
│           ├── http.ts       # спільна HTTP-механіка маршрутів: parseIds (ids із тіла), sendZip (відповідь ZIP-архівом зі списку файлів)
│           ├── searches.ts   # CRUD /api/searches (каскадний DELETE) + POST /scan(+deep)/scan/analyze/scan/run-plan/verify + scan-status + move (у межах project_id) + param-keys + filter-options + stats (лише last_scan; агрегати рахує клієнт — docs/plans/old/turso-stats-clientside.md) + PATCH (filters, query_synonyms, project_id)
│           ├── projects.ts   # CRUD /api/projects (проєкти — групи пошуків, docs/plans/old/projects.md): GET/POST/PATCH/DELETE(відв'язує пошуки) + move
│           ├── logs.ts       # GET /api/logs (журнал app_logs: фільтри level/scope) + DELETE /api/logs (очистити)
│           ├── listings.ts   # GET /api/searches/:id/listings (легкі рядки) + details/search на вимогу + PATCH /api/listings/:id (статус/нотатка/плюси-мінуси/ai_relevant override)
│           ├── aiPicks.ts    # AI Вибір: POST .../ai-picks/prompt + .../package.zip (ZIP map-reduce, пули >50) + .../rank(авто)/import(ручний)/commit; усі приймають опц. ids обсягу (listPickCandidates(id, ids?))
│           ├── relevance.ts  # Семантичний фільтр: GET/PUT .../relevance/target, POST .../analyze/.../package.zip/.../import/.../commit (aliases з query_synonyms)
│           ├── categories.ts # GET /api/categories, GET/PUT /api/categories/:id/criteria (базові набори), POST /api/categories/:id/criteria/remap, POST /api/categories/collect (збір дерева; паралельний → 409)
│           ├── searchSynonyms.ts # Синоніми пошукового запиту (docs/plans/old/search-synonyms.md), stateless: POST .../prompt/.../generate/.../import
│           └── analysis/     # LLM-аналіз (розбитий на файли за призначенням)
│               ├── index.ts  # реєструє всі роути + GET /api/analysis/status (A1)
│               ├── criteria.ts # A4: GET/PUT /criteria, POST .../generate/.../import/.../group-suggest/.../remap, GET .../prompt
│               ├── matching.ts # A5: POST /analyze, GET /analyze/package.zip, POST /analyze/import+export
│               └── commit.ts   # POST /api/listings/analyze/commit (запис cons/pros у БД)
│
└── web/                      # workspace "web" (React + Vite), type: module
    ├── package.json          # test: vitest (чисті функції, без браузера); deps: react, @tanstack/react-query, @tanstack/react-table,
    │                          #   @chakra-ui/react, next-themes, react-icons, zustand
    ├── tsconfig.json         # module: ESNext, moduleResolution: Bundler, jsx
    ├── vite.config.ts        # react plugin, proxy /api → :3001
    ├── vitest.config.ts      # Vitest фронтенду: середовище node (без jsdom), тести — src/**/*.test.ts
    ├── index.html            # точка входу Vite
    └── src/
        ├── main.tsx          # ReactDOM + GoogleOAuthProvider + ChakraProvider + QueryClientProvider
        ├── vite-env.d.ts     # типи import.meta.env (VITE_GOOGLE_CLIENT_ID, VITE_API_BASE) + vite/client
        ├── App.tsx           # AuthGate-обгортка → Dashboard (Header, Searches sidebar, ListingsTable);
        │                      #   useAutoRefresh лише після проходження гейта
        ├── auth/             # Google OAuth «ворота» (docs/plans/old/google-oauth-gate.md)
        │   ├── useAuth.ts    # useSession (GET /api/auth/me, слухає подію 401) + useLogin + useLogout
        │   └── AuthGate.tsx  # гейт-екран із <GoogleLogin> (рендериться поки немає сесії)
        ├── constants.ts      # magic-значення фронту (ключі localStorage, дефолти, константи LLM-аналізу, паузи й ліміти таблиці та скану, локаль дат)
        ├── theme/            # система стилів Chakra: єдина точка керування кольорами/розмірами
        │   ├── palette.ts    # ACCENT_BASE, FEEDBACK_BASE (success/warning/danger/info), THEME_PALETTES, STATUS_PALETTE
        │   ├── tokens.ts     # defineConfig: для кожної палітри (accent/success/warning/danger/info) числова шкала + семантичні аліаси на базу
        │   ├── system.ts     # createSystem(defaultConfig, customConfig) — підключається у ui/provider.tsx
        │   ├── layout.ts     # стильові константи розмірів/відступів (SIDEBAR_WIDTH, CONTENT_PAD_*, DIALOG_SIZE, DRAWER_SIZE)
        │   └── index.ts      # barrel
        ├── api/
        │   ├── index.ts      # барель-експорт усіх API хуків
        │   ├── base.ts       # HTTP-клієнт: спільний request (credentials: 'include', VITE_API_BASE-префікс, тіло з `json`, подія auth:unauthorized на 401, ApiError зі статусом) → api<T> (JSON) і apiBlob (файл)
        │   ├── keys.ts       # qk — ключі кешу TanStack Query (з id — один запис, без аргументу — префікс для інвалідації)
        │   ├── searches.ts   # CRUD пошуків, статистика, usePatchSearch — єдиний PATCH пошуку
        │   ├── projects.ts   # CRUD проєктів (docs/plans/old/projects.md); пошук у проєкт — usePatchSearch з project_id
        │   ├── listings.ts   # оголошення, фільтри
        │   ├── scanner.ts    # скан, verify, прогрес сканування, useAnalyzeScan/useRunScanPlan (двофазний deep-скан)
        │   ├── analysis.ts   # LLM-аналіз (мінуси/плюси)
        │   ├── categories.ts # дерево категорій OLX і базові набори (GET/PUT/remap/generate, збір дерева; docs/plans/old/base-criteria.md)
        │   ├── aiPicks.ts    # AI Вибір
        │   ├── relevance.ts  # семантичний фільтр
        │   └── synonyms.ts   # синоніми пошукового запиту
        ├── components/
        │   ├── searches/         # бічна панель «Пошуки» (акордеон + архів + форма створення), розбита на дрібні компоненти
        │   │   ├── Searches.tsx           # точка входу: mobile (Drawer) / desktop (aside), useNewSearchForm + SearchVariantsDialog для нового пошуку
        │   │   ├── SearchesPanel.tsx       # Accordion.Root: секції-проєкти + «Без проєкту»/«Архів» + кнопки «Новий проєкт»/«Новий пошук»
        │   │   ├── SearchGroupAccordionItem.tsx # спільна секція акордеону зі списком SearchRow (без проєкту/архівовані)
        │   │   ├── ProjectAccordionItem.tsx # секція-акордеон проєкту: меню (перейменувати/видалити) + реордер + список SearchRow (docs/plans/old/projects.md)
        │   │   ├── MoveButtons.tsx         # пара стрілок ручного порядку ↑/↓ (проєкт, пошук)
        │   │   ├── ProjectNameDialog.tsx   # модалка назви проєкту — створення і перейменування (запит — у викликача)
        │   │   ├── SearchCreateDialog.tsx  # модалка створення пошуку (кнопка «Новий пошук»; стан — useNewSearchForm)
        │   │   ├── SearchRow.tsx           # рядок пошуку: назва/запит/ціна, бейдж синонімів, реордер ↑/↓, SearchRowMenu
        │   │   ├── SearchRowMenu.tsx       # 3-dot меню рядка (редагувати/фільтри/варіанти/перемістити в проєкт/архів/видалення)
        │   │   ├── SearchVariantsDialog.tsx # контрольований модал «Варіанти пошуку»: синоніми query (docs/plans/old/search-synonyms.md) — список + генерація авто/ручна (ManualAssistant)
        │   │   ├── SearchFiltersDrawer.tsx # Drawer "Фільтри пошуку" (обгортка)
        │   │   ├── local-filters/          # компоненти локальних фільтрів
        │   │   │   ├── CollapsibleFilter.tsx # згортувана секція фільтра (шапка + перемикач інверсії)
        │   │   │   ├── CategoryFilter.tsx  # фільтр категорій (дерево: скільки покаже таблиця; OLX — у підказці)
        │   │   │   ├── category-tree/      # рядок дерева (CategoryRow, рекурсивно) і лічильник із підказкою OLX (CountChip)
        │   │   │   ├── PriceFilter.tsx     # фільтр діапазону цін
        │   │   │   └── TagsFilter.tsx      # універсальний фільтр тегів (міста, продавці, плюси/мінуси)
        │   │   ├── SearchEditDialog.tsx    # контрольований діалог «Редагувати пошук»: назва/запит/ціна/синоніми (docs/plans/old/search-row-edit.md)
        │   │   ├── SearchActionPanel.tsx   # модалка «Сканування та статистика»: стати + ScanProgressPanel + ActionPanelButtons + ConfirmActionDialog + ScanPlanReportDialog
        │   │   ├── action-panel/           # дрібні компоненти панелі дій (стан — useSearchActionPanel.ts)
        │   │   │   ├── ActionPanelStats.tsx      # картки лічильників (у БД / застарілі / verify-кандидати)
        │   │   │   ├── ActionPanelLastScan.tsx   # банер останнього скану (помилка/попередження, ScanWarningSummary)
        │   │   │   ├── ScanWarningSummary.tsx    # людино-зрозуміле зведення scan_runs.warning (стат-чипи + акордеон нотаток)
        │   │   │   ├── ActionPanelButtons.tsx    # картки-кнопки: швидкий/глибокий скан, аналіз перед сканом, перевірка неактивних
        │   │   │   ├── ScanStatusChip.tsx        # індикатор активного скану в шапці, коли модалку згорнуто
        │   │   │   ├── ScanProgressPanel.tsx     # деталізований прогрес скану (сегментована смуга + ETA + кнопка «Зупинити»)
        │   │   │   ├── ScanPlanReportDialog.tsx  # звіт двофазного deep-скану: ціновий спектр + ETA + розбивка по синонімах; «Зробити новий аналіз», planValid (docs/plans/old/deep-scan-stop-and-history.md)
        │   │   │   └── scan-plan/                # частини звіту: ScanPlanSummary (ETA, картки, примітки), QuerySection + PriceSpectrum (варіант запиту), ScanPlanWarnings, StatChip, InfoTooltip, scanPlanText (describeFallback)
        │   │   └── index.ts                # барель: export { Searches }
        │   ├── Header.tsx        # шапка (кнопка бічної панелі, SearchActionPanel-модалка, SettingsDrawer)
        │   ├── analysis/        # AI-workflow діалоги (кожен workflow — окрема директорія)
        │   │   ├── index.ts                 # барель-експорт головних діалогів (AnalysisWizardDialog, AiPicksDialog, RelevanceFilterDialog)
        │   │   ├── ManualAssistant.tsx      # спільна панель-помічник ручного режиму (копіювати/завантажити промпт(и) + вставити відповідь)
        │   │   ├── AiPickCard.tsx           # спільна картка AI-обраного оголошення (rank/reason)
        │   │   ├── ScopeSelector.tsx        # спільний селектор «Обсяг» (all/tab/selected/candidates) — однаковий на всіх 3 етапах AI
        │   │   ├── ModeToggle.tsx           # перемикач «Мінуси / Плюси» (крок 1 майстра, вікно «Плюси та мінуси»)
        │   │   ├── hub/                     # хаб AI: кнопка «AI» у шапці → картки кроків workflow
        │   │   │   ├── AiToolsHub.tsx       # кнопка «AI» + перемикання хаб → діалог кроку
        │   │   │   ├── AiHubDialog.tsx      # діалог хабу з картками кроків
        │   │   │   └── AiHubStepCard.tsx    # картка одного кроку
        │   │   ├── relevance/               # workflow «Семантична класифікація (AI Фільтр)»
        │   │   │   ├── RelevanceFilterDialog.tsx # оболонка діалогу (DialogRoot)
        │   │   │   ├── RelevanceSetupForm.tsx    # форма запуску (авто + ручний ZIP)
        │   │   │   └── RelevanceResultsList.tsx  # список результатів з ручним коригуванням
        │   │   ├── ai-picks/               # workflow «AI Вибір» (план docs/plans/old/AI-auto-top.md)
        │   │   │   ├── AiPicksDialog.tsx    # оболонка діалогу (DialogRoot + trigger)
        │   │   │   ├── AiPicksIdleStep.tsx  # UI кроку idle (кнопка запуску, ManualAssistant)
        │   │   │   └── AiPicksResultStep.tsx # UI кроку done (картки AiPickCard, збереження)
        │   │   ├── base/                   # вікно «Базові плюси й мінуси» — набори категорій OLX (docs/plans/old/base-criteria.md)
        │   │   │   ├── BaseCriteriaDialog.tsx # вікно: дерево ліворуч / набір праворуч (мобільний — одне під одним), вхід з «Налаштування» → «AI-аналіз»
        │   │   │   ├── CategoryTree.tsx     # дерево: пошук за назвою, згортання, позначка «є набір», «Оновити дерево категорій»
        │   │   │   ├── BaseCriteriaPane.tsx # набір категорії: «Мінуси / Плюси», власні пункти (CriteriaList, CriteriaInputBar, об'єднання/видалення)
        │   │   │   └── InheritedCriteriaList.tsx # розділ «Успадковано» (пункти предків, лише перегляд)
        │   │   ├── criteria/               # вікно «Плюси та мінуси» + вибір згенерованого (docs/plans/old/criteria-categories.md)
        │   │   │   ├── BaseBadge.tsx        # бейдж «базовий» + підказка категорії-джерела (рядок вікна, чип майстра, «Успадковано»)
        │   │   │   ├── CriteriaManagerDialog.tsx # вікно: режим, фільтр, «в аналізі», об'єднання/видалення (монтувати лише відкритим)
        │   │   │   ├── CriteriaList.tsx     # розділи: категорії → окремі → «лише в оголошеннях», кожен за алфавітом
        │   │   │   ├── CriterionRow.tsx     # рядок: категорія з синонімами або пункт «лише в оголошеннях»
        │   │   │   ├── CriteriaInputBar.tsx # свій критерій + «Згенерувати» + помічник + вибір згенерованого — спільне з кроком 1
        │   │   │   ├── NestedDialog.tsx     # обгортка діалогу поверх модалки (portalRef, modal=false, без закриття кліком повз)
        │   │   │   ├── NewCriteriaDialog.tsx    # вибір згенерованих/розпізнаних критеріїв перед додаванням
        │   │   │   ├── MergeCriteriaDialog.tsx  # об'єднати / перейменувати (назва + синоніми + «зачепить N»)
        │   │   │   ├── GroupSuggestionsDialog.tsx # «Згрупувати автоматично»: прийняти групи/членів, назва, merges (docs/plans/old/criteria-auto-group.md)
        │   │   │   └── DeleteCriteriaDialog.tsx # видалити зі списку (і з оголошень за галочкою)
        │   │   └── wizard/                 # workflow «AI-аналіз» (4-етапний майстер мінуси/плюси)
        │   │       ├── AnalysisWizardDialog.tsx # оболонка діалогу (DialogRoot + степер + switch по кроках)
        │   │       ├── WizardStepper.tsx    # UI степеру (4 кроки: критерії→пошук→перевірка→вставка)
        │   │       ├── CriteriaStep.tsx     # крок 1: режим (Мінуси/Плюси) + <ScopeSelector> + критерії, генерація
        │   │       ├── MatchingStep.tsx     # крок 2: авто-аналіз або ZIP + ручний імпорт
        │   │       ├── ReviewStep.tsx       # крок 3: перевірка (таблиця desktop / картки mobile)
        │   │       └── CommitStep.tsx       # крок 4: merge mode + запис у БД
        │   ├── settings/         # папка компонентів налаштувань
        │   │   ├── index.ts           # барель: export { SettingsDrawer }
        │   │   ├── SettingsDrawer.tsx # Drawer "Налаштування", об'єднує секції з sections/
        │   │   └── sections/
        │   │       ├── VisualSection.tsx      # секція "Візуальний вигляд" (тема, розширений опис)
        │   │       ├── AutoRefreshSection.tsx # секція "Автооновлення" (перемикач, інтервал)
        │   │       ├── AnalysisSection.tsx    # секція "AI-аналіз" (статус ключа, рушій LLM/Jev, модель, поріг Jev, reasoning, додаткові критерії, вхід у вікно «Базові плюси й мінуси»)
        │   │       └── ColumnsSection.tsx     # секція "Колонки таблиці" (перевпорядкування drag-and-drop, видимість колонок)
        │   ├── DescriptionDialog.tsx # модалка повного опису оголошення (фото/ціна/опис/посилання)
        │   ├── ConfirmActionDialog.tsx # alertdialog підтвердження довгої дії з «Більше не питати» (глибокий скан, перезапис)
        │   ├── ConfirmDeleteDialog.tsx # alertdialog підтвердження видалення (проєкт, пошук): заголовок і наслідки — від викликача
        │   ├── ErrorBoundary.tsx  # глобальний перехоплювач помилок рендеру React
        │   ├── table/             # компоненти таблиці оголошень
        │   │   ├── index.ts       # барель-експорт основних частин таблиці (Header, Body, Pagination, FilterBar)
        │   │   ├── HeaderLabel.tsx # заголовок колонки з іконкою
        │   │   ├── columns.tsx     # опис колонок (TanStack Table), колонка select, TOGGLEABLE_COLUMNS
        │   │   ├── ListingsTableHeader.tsx # заголовок таблиці з ресайзером (onEnd)
        │   │   ├── ListingsTableBody.tsx # тіло таблиці (відображення рядків)
        │   │   ├── ListingsTableRow.tsx # рядок таблиці (React.memo), приглушений стиль для disabled/rejected
        │   │   ├── StatusCell.tsx # інлайн-едіт статусу (NativeSelect) + status_source
        │   │   ├── ActivityCell.tsx # інлайн-едіт «Активності» (olx_status, NativeSelect) — разова підказка без захисту (docs/plans/old/honest-olx-status.md)
        │   │   ├── NoteCell.tsx   # інлайн-едіт нотатки (Popover + textarea)
        │   │   ├── PhotoCell.tsx  # мініатюра фото + Tooltip-галерея (збільшення при наведенні, photo_urls)
        │   │   ├── ProsConsCell.tsx # інлайн-едіт плюсів/мінусів (Popover + textarea)
        │   │   ├── HighlightText.tsx # підсвітка збігів пошукового запиту (Mark)
        │   │   ├── topbar/        # панель над таблицею
        │   │   │   ├── ListingsFilterBar.tsx # рядок фільтрів: статус (SegmentGroup з useListingsUiStore), "показати filtered_out", пошук
        │   │   │   ├── SearchInput.tsx # поле пошуку по таблиці (у назві / в описі)
        │   │   │   └── BulkActionBar.tsx # панель масових дій над виділеними рядками (зміна статусу)
        │   │   ├── DescriptionTooltip.tsx # тултіп для попереднього перегляду опису
        │   │   └── TablePagination.tsx # панель пагінації (Chakra Pagination + вибір pageSize)
        │   └── ui/                # Chakra UI v3 snippets
        │       ├── provider.tsx
        │       ├── color-mode.tsx
        │       ├── toaster.tsx
        │       ├── tooltip.tsx
        │       ├── drawer.tsx
        │       ├── dialog.tsx     # також основа для ConfirmActionDialog
        │       ├── switch.tsx
        │       ├── checkbox.tsx
        │       └── close-button.tsx
        ├── test/
        │   ├── factories.ts      # фабрики тестових даних: оголошення, пошук, результати AI, категорії, форма фільтрів, попередження скану
        │   └── table.ts          # runCases(): таблиця випадків модуля («назва, виклик, очікуване») через it.each
        ├── stores/
        │   ├── settingsStore.ts       # useSettingsStore: глобальне сховище UI-налаштувань та опцій AI (Zustand + persist)
        │   ├── listingsUiStore.ts     # useListingsUiStore: statusFilter (вкладка таблиці), showFilteredOut, showIrrelevant — спільний стан між таблицею і AI-майстром
        │   └── analysisWizardStore.ts # useAnalysisWizardStore: прогрес AI-Flow (mode/scope/step/критерії/результати); bindSearch/reset
        ├── hooks/
        │   ├── useListingsTableState.ts # збереження/завантаження стану таблиці (сортування, sizing)
        │   ├── useAutoRefresh.ts # періодичний автоскан усіх пошуків (інтервал з налаштувань, пауза 5-10с між пошуками)
        │   ├── useSearchActionPanel.ts # стан панелі дій пошуку: швидкий/глибокий скан, verify, зупинка; двофазний deep-скан — useScanPlanReport
        │   ├── useScanPlanReport.ts # двофазний deep-скан: збережений/свіжий аналіз → звіт → запуск за планом (planValid, застарілий план)
        │   ├── useIsMobile.ts    # useBreakpointValue < md — для responsive JS-розгалужень
        │   ├── useDebouncedValue.ts # значення з паузою (серверний пошук в описі)
        │   ├── useListingsMap.ts  # мемоїзована Map<id, Listing> з масиву listings (спільний для AI-діалогів)
        │   ├── useZipDownload.ts  # хук для паттерну «завантажити ZIP» (downloading/downloaded/download)
        │   ├── useAiPicksFlow.ts  # бізнес-логіка AI Вибір (стан step/picks, handleRun/Import/Commit)
        │   ├── analysis/          # AI-аналіз логіка (кроки майстра)
        │   │   ├── useWizard.ts        # тонкий оркестратор логіки AI-аналізу (об'єднує useAnalysis*)
        │   │   ├── useAiScope.ts       # спільний хук обсягу (counts/effectiveIds) — релевантність + майстер + AI Picks
        │   │   ├── useAnalysisCriteria.ts # логіка кроку 1 (чипи = категорії, позначка «в аналізі», поглинання синонімів)
        │   │   ├── useCriteriaGeneration.ts # генерація/ручний імпорт критеріїв — спільне для кроку 1 і вікна «Плюси та мінуси»; useCriteriaCandidates — вибір згенерованого (і для базових наборів)
        │   │   ├── useCriteriaManager.ts # логіка вікна «Плюси та мінуси» (лічильники з кешу, PUT/remap)
        │   │   ├── useBaseCriteriaManager.ts # логіка набору категорії у вікні «Базові плюси й мінуси» — інтерфейс як у useCriteriaManager
        │   │   ├── useAnalysisMatching.ts # логіка кроку 2 (авто-аналіз, завантаження ZIP, імпорт)
        │   │   ├── useAnalysisReview.ts # логіка кроку 3 (перевірка збігів, overrides, експорт)
        │   │   └── useAnalysisCommit.ts # логіка кроку 4 (режими запису, запис у БД)
        │   ├── useRelevanceFlow.ts # логіка семантичної класифікації (AI Фільтр)
        │   ├── useNewSearchForm.ts # стан і сабміт форми створення нового пошуку (SearchCreateDialog)
        │   ├── useLocalFiltersForm.ts # стан форми локальних фільтрів (SearchFiltersDrawer)
        │   └── useSearchRowActions.ts # мутації рядка пошуку: архівування/видалення/пересортування (SearchRow)
        ├── pages/
        │   └── ListingsTable.tsx # таблиця оголошень + ListingsFilterBar + BulkActionBar + DescriptionDialog
        ├── types/                # спільні типи фронтенду за принципом DDD
        │   ├── core.ts           # базові сутності (Search, Project, фільтри, стан UI)
        │   ├── listings.ts       # оголошення, статуси
        │   ├── scan.ts           # статистика скану, результати, план глибокого скану
        │   ├── analysis.ts       # AI аналіз, relevance, aiPicks
        │   └── index.ts          # barrel-файл експорту типів
        └── utils/                # тести чистих функцій — поруч: <модуль>.test.ts (docs/development.md §7)
            ├── format.ts         # хелпери форматування (ціна, дата/відносний час, чистка HTML-опису, вартість AI — formatAiUsage/sumAiUsage, daysSince — календарні дні від дати)
            ├── scanRun.ts        # isUserAbort(), describeScanResult() (тости скану), estimateDeepScan() (оцінка діапазонів/запитів/хвилин), describeDeepScanConfirm() (текст підтвердження)
            ├── scanToast.ts      # toastScanResult()/toastScanFailure() — тости підсумку й збою скану, перевірки, аналізу
            ├── toast.ts          # showErrorToast() — error-тост із текстом помилки (обгортка над тостером Chakra)
            ├── toastOptions.ts   # errorMessage(), errorToastOptions() — чисті параметри error-тосту (id лише коли заданий)
            ├── status.ts         # STATUS_LABELS, STATUS_COLORS (re-export із theme/palette), isMutedStatus()
            ├── listingVisibility.ts # єдиний предикат видимості рядка (passesNoiseFilters/isAiPickCandidate/isListingVisible/previewHideReason) — спільний для таблиці, лічильників вкладок і обсягу AI-аналізу
            ├── aiScope.ts        # єдине джерело обсягу AI (AiScope all/tab/selected/candidates, getScopeIds/Counts, getDefaultScope, buildScopeLabel)
            ├── storage.ts        # збереження/завантаження стану сортування та розмірів колонок таблиці у localStorage
            ├── text.ts           # escapeRegExp() — спільне для HighlightText та підсвітки evidence
            ├── array.ts          # chunk() — клієнтське чанкування; runInChunks() — послідовні запити порціями з прогресом; toggleInSet()
            ├── criteria.ts       # критерії плюсів/мінусів: ключ формулювання, поглинання синонімів, лічильники, toggleGroupEnabled/detachGroupAlias/matchesCriterionFilter (обидва вікна критеріїв)
            ├── download.ts       # downloadBlob()/downloadText() — завантаження файлів (експорт, ручний пакет)
            ├── clipboard.ts      # copyToClipboard() — копіювання + toast «Скопійовано»
            ├── olxCategoryTree.ts # дерево категорій OLX з плоского списку: індекс, предки, шлях, пошук, плаский показ
            ├── sort.ts           # sortAlpha() — алфавітне сортування (укр. колація, латиниця в кінці) для синонімів і критеріїв AI
            ├── search.ts         # локальний пошук зі спецсимволами && / || / ! (matchesQuery/toHighlightQuery)
            ├── localFilters.ts   # parseLocalFilters()/hasActiveLocalFilters()/evaluateLocalFilters()/withoutCategoryFilter() — парсинг і прев'ю searches.local_filters (SearchFiltersDrawer, SearchRow)
            ├── searchSynonyms.ts # parseSearchSynonyms() — парсинг searches.query_synonyms (SearchRow, SearchEditDialog)
            ├── relevance.ts      # чисті функції для AI-фільтра (getEffectiveRelevanceIds, getRelevanceStats)
            ├── searchStats.ts    # computeListingStats() — клієнтський аналог агрегату /stats (in_db/stale/verify) з масиву listings, щоб не робити 408-рядковий прохід на сервері (docs/plans/old/turso-stats-clientside.md)
            └── analysis.ts       # чисті функції кроку перегляду AI-аналізу (criterionKey, isIncludedFn)
```

## Орієнтири «куди дивитись»

| Завдання | Файли |
| --- | --- |
| GraphQL-запит до OLX (основний збір) | `server/src/scraper/graphql/` (client/mapper/split/fetcher/constants/types) + `docs/olx-api.md` §2 |
| Змінити OLX-селектори/заголовки (HTML fallback) | `server/src/scraper/selectors.ts` |
| Логіка побудови URL / парсингу HTML-списку | `server/src/scraper/olxFetcher.ts` |
| Нормалізація/дедуплікація | `server/src/scraper/normalizer.ts` |
| Порядок стратегій збору / fallback | `server/src/scanner/fetchOrchestrator.ts` |
| Схема БД | `server/src/db/schema.sql` (+ `db.ts` для застосування) |
| Нові API-ендпойнти | `server/src/routes/*.ts`, реєстрація в `server/src/index.ts` |
| Авторизація (Google OAuth «ворота») | `server/src/auth/{config,plugin,routes}.ts`, `web/src/auth/{useAuth,AuthGate}.tsx`, `web/src/api/base.ts`, env `GOOGLE_CLIENT_ID`/`ALLOWED_EMAILS`/`SESSION_SECRET`/`AUTH_DISABLED`, `docs/plans/old/google-oauth-gate.md` |
| Доменні типи | `server/src/types/` (бек), `web/src/types/` (фронт) |
| Запити з фронту | `web/src/api/*` |
| UI-сторінки | `web/src/pages/*.tsx`, `web/src/App.tsx` |
| Налаштування вигляду (тема, видимість колонок) | `web/src/components/settings/SettingsDrawer.tsx` (із секціями в `settings/sections/`), `web/src/App.tsx` (стан), `web/src/utils/storage.ts` (localStorage), `TOGGLEABLE_COLUMNS` у `web/src/components/table/columns.tsx` |
| Статуси оголошень (вікно покриття, `miss_count`, `olx_status`-disable, ручний override) | `server/src/scraper/statusEngine.ts`, `server/src/scraper/normalizer.ts` (рішення), `server/src/scanner/listingWrites.ts` + `server/src/db/repos/listings.ts` (запис), `docs/olx-monitor-spec.md` §6 |
| Локальні фільтри (`price_range`, `cities`, `sellers`, `categories`, `filtered_out`) | `server/src/scraper/localFilters.ts`, `server/src/services/refilter.ts`, `web/src/components/searches/SearchFiltersDrawer.tsx` (+ `local-filters/CategoryFilter.tsx`), `web/src/utils/localFilters.ts`, `GET /api/searches/:id/filter-options` |
| Категорії/підкатегорії з лічильниками + фільтр | `server/src/scraper/graphql/categories.ts` (GraphQL `facets`) + `server/src/scraper/olxCategories.ts` (facet → дерево назв) + `server/src/categories/tree.ts` (`olx_categories`) + `searches.category_facet` (кеш) + `listings.category_id` (локальні лічильники/фільтр), `web/src/utils/categoryCounts.ts` + `web/src/hooks/useCategoryTree.ts` (дерево: скільки покаже таблиця; OLX — у підказці), `web/src/components/searches/local-filters/CategoryFilter.tsx`, `docs/plans/old/category-counts-and-filter.md` |
| Інлайн-едіт статусу/нотатки/плюсів, масові дії, фільтри таблиці | `web/src/components/table/StatusCell.tsx`, `NoteCell.tsx`, `ProsConsCell.tsx`, `BulkActionBar.tsx`, `ListingsFilterBar.tsx` |
| Глибокий скан / прогрес сканування | `server/src/scanner/runScan.ts`, `web/src/components/searches/SearchActionPanel.tsx`, `GET /api/searches/:id/scan-status` |
| Двофазний deep-скан (аналіз → звіт → підтверджений запуск, перевикористання плану) | `server/src/scraper/graphql/fetcher.ts` (`analyzeSplit`/`scanFromPlan`), `server/src/scanner/analyzeScan.ts` (`analyzeScan`/`runDeepScanFromPlan`), `POST /api/searches/:id/scan/analyze`/`/scan/run-plan`, `web/src/hooks/useSearchActionPanel.ts`, `web/src/components/searches/action-panel/ScanPlanReportDialog.tsx` + `docs/plans/old/two-phase-deep-scan.md` |
| Зупинка скану + прозорість дедупу + історія аналізу | `server/src/scanner/abortControl.ts` (`requestStopScan`), `server/src/scanner/analyzeScan.ts` (`scan_plan`), `server/src/scanner/planCache.ts` (`isAnalysisFresh`), `server/src/scraper/graphql/fetcher.ts` + `olxFetcher.ts` (`FetchOptions.shouldAbort`), `POST /api/searches/:id/scan/stop`, `GET /api/searches/:id/last-analysis`, `web/src/hooks/useSearchActionPanel.ts`, `web/src/components/searches/action-panel/{ScanProgressPanel,ScanPlanReportDialog,ActionPanelLastScan}.tsx` + `docs/plans/old/deep-scan-stop-and-history.md` |
| Попередження vs помилка скану + людино-зрозуміле зведення warning | `scan_runs.warning` (окремо від `error`) — `server/src/scanner/scanFinalize.ts`, `server/src/db/{schema.sql,db.ts}`; UI: `web/src/utils/scanWarning.ts` (парсер), `web/src/components/searches/action-panel/{ScanWarningSummary,ActionPanelLastScan}.tsx` |
| Verify-прохід (детект неактивних, дозаповнення опису/продавця) | `server/src/scraper/verifier.ts`, `server/src/scanner/verifyScan.ts` (`runVerify`), `POST /api/searches/:id/verify`, `web/src/components/searches/SearchActionPanel.tsx` |
| Нормалізація дат HTML-fallback (`posted_at`), вікно пагінації GraphQL | `server/src/scraper/dateParser.ts`, `server/src/scraper/graphql/fetcher.ts`, `server/src/cli/migratePostedAt.ts` |
| Автооновлення (фон) | `web/src/hooks/useAutoRefresh.ts`, `web/src/components/settings/SettingsDrawer.tsx` (секція `AutoRefreshSection`), `web/src/utils/storage.ts` |
| LLM-аналіз (мінуси/плюси, OpenRouter + ручний режим) | `server/src/analysis/*`, `server/src/routes/analysis/*`, `server/src/export/xlsx.ts`, `web/src/components/analysis/*`, `web/src/components/settings/sections/AnalysisSection.tsx` + `docs/plans/old/llm-analysis.md` |
| Синоніми пошукового запиту (мульти-query скан, генерація, alias у AI-фільтрі) | `server/src/scanner/fetchOrchestrator.ts` (`fetchAllQueries`), `server/src/routes/searchSynonyms.ts`, `server/src/analysis/relevance.ts`, `server/src/db/repos/analysis.ts` (`getRelevanceAliases`), `web/src/components/searches/SearchVariantsDialog.tsx` + `docs/plans/old/search-synonyms.md` |
| Проєкти (групування пошуків в акордеони) | `server/src/routes/projects.ts`, `searches.project_id` (`server/src/db/schema.sql`/`db.ts`), `web/src/api/projects.ts`, `web/src/components/searches/{SearchesPanel,ProjectAccordionItem,ProjectNameDialog,SearchRowMenu}.tsx`, `web/src/components/ConfirmDeleteDialog.tsx` + `docs/plans/old/projects.md` |
| Чесний статус активності (`olx_status`): поріг disable deep=1/normal=2, перезапис death-детекторами, бейдж+свіжість, ручний інлайн-override | `server/src/scraper/statusEngine.ts` (`threshold`, `olx_status='inactive'`), `server/src/scanner/scanFinalize.ts` (виклик `deep?1:2`), `server/src/scanner/verifyScan.ts` (verify `olx_status='removed'/'active'`), `server/src/routes/listings.ts` (PATCH `olx_status`), `web/src/components/table/ActivityCell.tsx` + `columns.tsx` (колонка «Активність») + `docs/plans/old/honest-olx-status.md` |
| Оптимізація запису у Turso (діф перед upsert, прибраний індекс `last_seen`, батч statusEngine) | `server/src/scraper/normalizer.ts` (`hasBusinessChange`), `server/src/db/repos/listings.ts` (`TOUCH_PREFIX`/`TOUCH_SUFFIX`, touch once/day), `server/src/db/repos/listings.ts` (`writeScannedListings`, `applyCoverageMisses` — один `db.batch`), `server/src/db/{schema.sql,db.ts}` (DROP `idx_listings_search_lastseen`) + `docs/plans/old/turso-write-optimization.md` |
| Логування (журнал помилок зі scope/stage, перегляд в UI) | `server/src/logger.ts` (pino, `logError`/`logWarn`), `app_logs` у `server/src/db/schema.sql`, `server/src/routes/logs.ts`, глобальні перехоплювачі в `server/src/index.ts` (`setErrorHandler`, `unhandledRejection`/`uncaughtException`), `web/src/api/logs.ts`, `web/src/components/LogsDialog.tsx` (кнопка в `Header.tsx`) + `docs/plans/old/logging-system.md` |
| Стійкість великих сканів (інкрементальне збереження, порятунок часткових даних при збої) | `server/src/scanner/scanPersister.ts` (`ScanPersister`), `FetchOptions.onListings` (`server/src/types/scan.ts`), flush-точки у `server/src/scraper/graphql/{fetcher,split}.ts`, порятунок варіанта/бісекції у `server/src/scanner/{fetchOrchestrator,analyzeScan}.ts` + `server/src/scraper/graphql/split.ts` (`probeWarning`), чанкування `db.batch` у `normalizer.ts` + `docs/plans/old/scan-failure-recovery.md` |
| Скрипти/воркспейси | кореневий `package.json` |
