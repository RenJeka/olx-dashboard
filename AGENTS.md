# AGENTS.md — olx-monitor

> Єдина точка входу для AI-агентів (Claude Code, Codex, Antigravity тощо); окремого CLAUDE.md
> немає ([чому](docs/instructions/agents-md-loading.md)). Тут — стек, інваріанти, які не можна порушувати, команди, конвенції й **карта
> документації**. Детальна механіка — у документах із розділу «Карта документації».

Персональна система моніторингу оголошень OLX.ua: збір → SQLite/libSQL → React-таблиця зі
статусами/нотатками/історією цін, AI-аналіз описів, експорт у Notion (етап 4). Single-user:
локальний запуск або деплой Render + Turso за Google-OAuth «воротами».

## Сесія

- **Старт:** скіл `session-start` (кроки — [`skills/session-start/SKILL.md`](skills/session-start/SKILL.md);
  без підтримки скілів — виконати їх вручну).
- **Кінець:** завжди скіл `session-close` (кроки — [`skills/session-close/SKILL.md`](skills/session-close/SKILL.md)).
- **Посеред сесії:** пастка → `instruction-add`; відкладене → `parking-add`; процедура → `skill-from-instruction`.
- **Стабільні правила роботи** (документація, прод, хендофи, парковка, git, стиль) — у
  [`docs/rules.md`](docs/rules.md); прочитати обов'язково (Claude Code підтягує імпортом нижче):

@docs/rules.md

## Стек (не відхилятися без явного запиту)

- **Monorepo:** npm workspaces — `server/` + `web/`. Node.js **22 LTS** (`.nvmrc`, `engines`), TypeScript strict.
- **Backend:** **Fastify**, **`@libsql/client`** (асинхронний; локально — файл
  `server/data/olx.db`, у проді — Turso; хелпери `dbAll`/`dbRun` у `server/src/db/db.ts`),
  **cheerio** (HTML-парсинг), **node-cron** (етап 4, ще не підключений). better-sqlite3 — більше НЕ використовується.
- **Frontend:** React 18 + **Vite** + **TanStack Table v8** + **TanStack Query v5** + **Chakra UI v3**
  (сніпети провайдера/тостера/тултіпа — `web/src/components/ui/`; токени — `docs/styles.md`),
  іконки **`react-icons/lu`**, клієнтський UI-стан між компонентами — **Zustand** (in-memory, `web/src/stores/`).
- **Auth:** Google OAuth single-user gate — `@fastify/jwt` + `@fastify/cookie` + `jose`
  (`server/src/auth/`), `@react-oauth/google` (`web/src/auth/`). Allowlist email, без таблиці users.
- **AI:** OpenRouter через звичайний `fetch` (без SDK); Excel-експорт — `exceljs` (не `xlsx`/SheetJS:
  CVE + платна модель); ZIP ручного режиму — `archiver`. `.env` — `process.loadEnvFile`, без dotenv.
- **Логування:** pino (той самий, що у Fastify) + `pino-pretty` (dev); єдиний сервіс
  `server/src/logger.ts` → stdout + таблиця `app_logs` (лише warn/error), діалог «Журнал» в UI.
- **Кеш:** Redis Cloud Free через офіційний клієнт `redis` (`server/src/cache/`) — лише текст для пошуку в описі
  (пам'ять процесу + Redis); порожній `REDIS_URL` → лише пам'ять процесу. Redis best-effort: збій не валить запит.
- **Notion:** `@notionhq/client` (етап 4).
- **Тести:** **Vitest** в обох workspace (dev): `server/` — БД-тести на тимчасовому файлі libSQL (не `server/data/olx.db`);
  `web/` — лише чисті функції в середовищі `node`, без браузера й jsdom. Дані — з фабрик (`server/src/test/`, `web/src/test/`).
- **НЕ використовувати:** Express, Prisma/ORM, PostgreSQL, Redux, Playwright/браузер для збору.
- **Turso-економія:** кожен рядок читання/запису коштує квоти — батчити запити, не додавати
  індекси на часто оновлювані колонки, заміряти скілом `turso-reads-playbook`.

## Інваріанти (не порушувати; повна механіка — `docs/business-rules.md`)

**Збір з OLX** (деталі — `docs/olx-api.md`):
- Основний метод — **GraphQL** `POST https://www.olx.ua/apigateway/graphql` (без кукі/auth/токенів),
  `sort_by=created_at:desc`. **Fallback — HTML + cheerio — вимкнено** (`HTML_FALLBACK_ENABLED`: OLX відповідає 403,
  [P-005](docs/parking.md)); код і селектори лишаються, селектори — лише в `server/src/scraper/selectors.ts`. Усі стратегії — за інтерфейсом `OlxFetcher`.
- **Ввічливість:** звичайний скан ≤3 запити з паузою 1–2 с; глибокий — батчі по 3 з паузою 3–6 с
  і жорсткими запобіжниками (вікно пагінації OLX `offset ≤ 1000`).
- Наступні fallback (`__NEXT_DATA__` → headed Playwright) — **лише за рішенням людини**.

**Дані й статуси:**
- Канонічна схема — `server/src/db/schema.sql` (не дублювати в коді). `listings.olx_id` UNIQUE —
  ключ дедуплікації; upsert по ньому. `price_history` (зміна ціни) — ⏳ Етап 3, кодом ще не пишеться.
- `status` ∈ `new|interested|contacted|rejected|disabled`, `status_source` ∈ `auto|manual`.
- **Ручне завжди сильніше за авто:** `status_source='manual'` не перетирається auto-логікою
  (виняток — `rejected → disabled`); manual-disabled не реактивується автоматично; ручні
  `ai_relevant` / ранги не перетирає AI-прогін.
- **Auto-disable** — лише з доказом: вікно покриття на осі **`last_refresh_at`** (не `posted_at`,
  інцидент 395 хибних disable) і лише після **повного** GraphQL-скану (split-, синонімні, зупинені,
  HTML-скани його пропускають); `olx_status ≠ active`; verify-проба `410/404`. Кожен auto-disable
  пише причину в `note`.
- `local_filters` лише ставлять `filtered_out`, **ніколи не видаляють** рядки.
- Помилки скрейпінгу не валять процес: лог у `scan_runs.error` / журнал, попередні дані лишаються;
  зібране під час упалого чи зупиненого скану зберігається.

**AI** (деталі — `docs/ai-flow.md`):
- **Ніколи не авто** — лише за кнопкою (жодних викликів зі сканів/автооновлення/cron).
- **PII продавця в промпт не йде**; промпти — єдине джерело в `server/src/analysis/`.
- `evidence` верифікується як підрядок опису і **в БД не зберігається**; для рушія **Jev** (без тексту) замість
  evidence — ймовірність ≥ поріг (`JEV_*_THRESHOLD`), LLM-рушій лишається з evidence.
- Критерії — базові на рівні категорії OLX (успадковуються вгору по дереву) + власні на рівні пошуку (категорія +
  синоніми, в аналіз іде категорія; базовий пункт у пошуку лише вимикається); мінуси/плюси та вердикти — на рівні
  оголошення; об'єднання/перейменування критерію (і базового теж — в усіх пошуках категорії та нащадків) переписує
  пункти оголошень без повторного AI.

**Безпека:** секрети (`TURSO_AUTH_TOKEN`, `SESSION_SECRET`, `OPENROUTER_API_KEY`, `GOOGLE_CLIENT_ID`,
`NOTION_TOKEN`…) — лише в `.env`, ніколи в код/git. `server/data/*.db` — gitignored.
`AUTH_DISABLED=true` — лише локально.

## Команди

```bash
npm run dev                     # server (Fastify, :3001) + web (Vite, :5173) паралельно
npm run dev:server | dev:web
npm run build                   # tsc server + tsc/vite web (перевірка типів)
npm run scan -- --search <id>   # CLI-скан без UI (--deep, --verify)
npm run categories:collect      # збір дерева категорій OLX за SEED_WORDS (-- --words "a,b" — свій список; живі запити до OLX)
npm run olx:audit               # аудит запитів до OLX: живі статуси й структура проти еталону (-- --update — новий еталон; живі запити)
npm run docs:check              # биті посилання в документації (має бути 0)
npm run smoke                   # smoke-перевірка проду після деплою (-- <api-url> [web-url])
npm run db:copy-prod            # копія прод-БД у server/data/olx.db (PROD_DB_URL/PROD_DB_TOKEN; development.md §4)
npm run typecheck               # tsc --noEmit для server і web
npm test                        # Vitest: server (тимчасова БД) + web (чисті функції)
npm run test:changed            # лише тести змінених файлів (-- origin/main — відносно гілки); під час роботи
npm run check                   # typecheck + test + docs:check + skills:check + layers:check — перед комітом
npm run layers:check            # напрям залежностей між шарами server/src (поки звіт; --strict — блокує)
npm run skills:sync             # перегенерувати обгортки скілів після зміни skills/
```

**Перший запуск:** `npm install` → `cp server/.env.example server/.env` (мінімум
`AUTH_DISABLED=true`, `AUTH_COOKIE_SECURE=false`; порожній `TURSO_DATABASE_URL` → локальний файл) →
`npm run dev` → http://localhost:5173. Деплой — `docs/deploy-render-turso.md`.

**Міграції схеми:** `schema.sql` — єдине джерело. На старті `initDb()` сам додає в наявні таблиці
(локально й у Turso) колонки, яких бракує (`ADD COLUMN` з визначенням зі схеми), і створює нові
таблиці/індекси. Вручну (rebuild таблиці) — лише те, що `ADD COLUMN` не вміє: `PRIMARY KEY`,
`UNIQUE`, `NOT NULL` без дефолту, `DEFAULT (вираз)`, зміна/видалення колонок чи `CHECK` — старт
тоді падає з назвою `таблиця.колонка`. Деталі — `docs/plans/old/db-auto-migrate.md`.

**Перевірка:** CI (GitHub Actions, `.github/workflows/ci.yml`) на кожен push: `npm ci` →
`npm run check` → `npm run build`; червоний CI = не зливати. Локально мінімум — `npm run check` (включно з Vitest-тестами `server/` і `web/`), далі
smoke API / UI за `docs/development.md` (драбина перевірок, Definition of Done). Зміна доменної
логіки (статуси, upsert, фільтри, AI-парсинг) — разом із тестом. UI/E2E — сабагент
`playwright-tester`, лише за явним запитом.

**Тести — за правилами [`docs/development.md`](docs/development.md) §7 «Підхід до тестів»** (обов'язково перед тим, як
писати чи правити тест): дані з фабрик, часткове порівняння, тексти через константи, підміна лише зовнішнього;
старий тест упав — баг або погоджена зміна поведінки, тест під код не підганяти.

## Конвенції

- Без `any` у доменних типах (scraper/db/logic). Доменні типи — `server/src/types/` (реекспорт — `types.ts`),
  фронтенду — `web/src/types/`; DTO між беком і фронтом дублюються (без build-зчеплень).
- **Шари сервера:** `routes/` — лише HTTP (без SQL; помилки — `HttpError` з `server/src/errors.ts`) → `services/` і
  доменні модулі → `db/repos/` — єдине місце SQL. Напрям перевіряє `npm run layers:check`; сканер і скрейпер ще
  пишуть SQL самі (фази 5–6 [плану](docs/plans/refactor-clean-architecture.md)) — новий SQL туди не додавати.
- **Модулі й конфігурація:** спільна механіка не знає про викликача, рішення «що саме» — у викликача; налаштовувані
  числа й тексти помилок — у `constants.ts` свого шару. Правила й чотири питання — `docs/development.md` §8.
- Коментарі та UI-текст — українською; код/ідентифікатори — англійською.
- Git, коміти й PR — `docs/rules.md` → «Git».
- **Плани:** перед правками коду нової фічі/задачі — ПЕРШИМ кроком файл `docs/plans/<назва>.md`
  (контекст → файли → кроки з чекбоксами → test-cases). Під заголовком — рядок
  `> **Статус:** 🟢 активний | ✅ виконано (YYYY-MM-DD) | ⏸ відкладено` (+ примітки через ` · `).
  Ручні test-cases для людини — назвами з екрана, клік за кліком ([manual-test-cases](docs/instructions/manual-test-cases.md)).
  Невиконані ручні test-cases не відмічати «наосліп» — назвати в примітці. Після завершення —
  статус ✅ і `git mv` у `docs/plans/old/` (історичний знімок: шляхи до коду там не оновлюються).
- **Документація:** нові файли/пакети/скрипти/ендпойнти → оновити `docs/architecture.md` і
  `docs/structure.md`; зміна бізнес-правила → `docs/business-rules.md` (+ коротко тут, якщо це
  інваріант); зміна запитів/розмітки OLX → `docs/olx-api.md` (+ журнал §6). Після
  переміщень/перейменувань — `npm run docs:check`.

## Карта документації

| Питання | Документ |
|---|---|
| Як влаштовано систему, модулі, API-ендпойнти, потік даних? | [`docs/architecture.md`](docs/architecture.md) |
| Де лежить файл X / куди дивитись у коді? | [`docs/structure.md`](docs/structure.md) |
| Як працюють скани, вікно покриття, verify, override, синоніми? | [`docs/business-rules.md`](docs/business-rules.md) |
| Як ми ходимо в OLX (GraphQL, HTML, пагінація, селектори), що робити, якщо OLX щось змінив? | [`docs/olx-api.md`](docs/olx-api.md) (§5 — чекліст) |
| Які поля повертає GraphQL OLX? | [`docs/olx-graphql-fields-reference.md`](docs/olx-graphql-fields-reference.md) |
| Як працюють AI-кроки (фільтр, мінуси/плюси, AI Вибір), рушії, обсяг, ZIP? | [`docs/ai-flow.md`](docs/ai-flow.md) |
| Що таке Jev (decision-модель), ціна, обмеження, як писати питання? | [`docs/jev.md`](docs/jev.md) |
| Як вести задачу, чим перевіряти, коли «готово», як безпечно з OLX і БД? | [`docs/development.md`](docs/development.md) |
| Кольори/токени UI (світла/темна тема)? | [`docs/styles.md`](docs/styles.md) |
| Як називати змінні, функції, файли, поняття, кнопки? | [`docs/naming.md`](docs/naming.md) |
| Які примітиви мають перероблені модулі (ручний порядок тощо)? | [`docs/module-design.md`](docs/module-design.md); принципи — `docs/development.md` → «Як проєктувати модуль» |
| Вимоги продукту (що ✅ / ⏳), етапи, поза скоупом, ризики? | [`docs/olx-monitor-spec.md`](docs/olx-monitor-spec.md) |
| Деплой, реліз, відкат, бекап Turso / Google OAuth? | [`docs/deploy-render-turso.md`](docs/deploy-render-turso.md), [`docs/google-oauth-setup.md`](docs/google-oauth-setup.md) |
| Що зараз: мета, стан, відкриті питання, наступний крок? | [`docs/current.md`](docs/current.md) |
| Що в роботі / бекло? | [`docs/plans/`](docs/plans/) (активні плани), [`docs/parking.md`](docs/parking.md) (відкладене, `P-NNN`) |
| Де зупинилась попередня сесія (рішення, глухі кути, деталі)? | [`docs/handoffs/`](docs/handoffs/) — найсвіжіший за датою в імені |
| Відома пастка / глухий кут (git, Windows, Render, Turso, секрети)? | [`docs/instructions/`](docs/instructions/README.md) |
| Правила документації, сесій, git, роботи з продом? Шаблони хендофа/інструкції/парковки? | [`docs/rules.md`](docs/rules.md), [`docs/templates/`](docs/templates/) |
| Чому щось зроблено саме так (історія рішень)? | [`docs/plans/old/`](docs/plans/old/README.md) |
| Скіли й сабагенти проєкту | [`skills/`](skills/README.md) — єдине джерело; `.claude/skills/` і `.agents/skills/` — згенеровані обгортки (не редагувати); харнес сесій — розділ «Сесія» вище; сабагент `.claude/agents/playwright-tester.md` |

## Етапи (рухатись по черзі, не забігати вперед)

1. ✅ **MVP:** збір (GraphQL + HTML-fallback), схема, upsert, скан-роут + CLI, React-таблиця на Chakra UI v3.
2. ✅ **Статуси + нотатки + інлайн-едіт + локальні фільтри + verify-прохід.**
3. price_history + спарклайни + MD-експорт для аналізу в Claude.
4. Notion-експорт + node-cron + журнал scan_runs.

> Поза етапами (за окремими запитами) ✅: глибокий скан (розбиття по ціні, двофазний, зупинка),
> синоніми, проєкти, категорії, AI (фільтр релевантності, мінуси/плюси, AI Вибір), Turso + Render,
> Google OAuth, журнал помилок, відновлення часткових сканів. Історія — `docs/plans/old/`.

## Що питати перед дією

- GraphQL почав падати → діагностика за чеклістом `docs/olx-api.md` §5 (HTML-fallback вимкнено — скан
  падає з причиною GraphQL); НЕ переходити одразу на Playwright; спершу перевірити `__NEXT_DATA__` і показати
  людині зразок HTML.
- Зміни стеку, схеми БД чи інваріантів вище — лише після підтвердження.

## Обмін файлами з Claude Duet (`claude-duet/`)

Папка [`claude-duet/`](claude-duet/README.md) — спільна полиця з Claude Duet (застосунок на телефоні).

- **Старт сесії:** `git pull`, потім переглянути `claude-duet/`: якщо є нові файли (презентації, таблиці, плани), врахувати їх і сказати користувачу, що знайшов.
- **Під час роботи:** усе, що має побачити Claude Duet (звіти, плани, таблиці), класти в `claude-duet/`, назва з датою: `РРРР-ММ-ДД-назва.розширення`.
- **Кінець сесії:** запропонувати commit і push змін у `claude-duet/` (коміт — лише за словом людини; правила — [`docs/rules.md`](docs/rules.md) → «Git»).
