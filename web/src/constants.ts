// Єдине джерело magic-значень фронтенду (ключі сховища, дефолти, константи LLM-аналізу).
import type { ScanKind } from './types';

// ── localStorage: ключі та дефолти ──────────────────────────────────────────
export const SETTINGS_STORAGE_KEY = 'olx-ui-settings-v1';
export const TABLE_STORAGE_KEY = 'olx-listings-table-v1';
export const DEFAULT_PAGE_SIZE = 50;
export const DEFAULT_AUTO_REFRESH_INTERVAL_MIN = 30;
export const DEFAULT_ANALYSIS_MODEL = 'anthropic/claude-haiku-5.5';
/** Колишні дефолти моделі: збережене в браузері значення, що дорівнює одному з них, міграція налаштувань замінює на
 *  DEFAULT_ANALYSIS_MODEL (власну модель людини не чіпає; docs/plans/old/llm-haiku-prompt-audit.md). */
export const LEGACY_DEFAULT_ANALYSIS_MODELS = ['google/gemini-2.5-flash-lite'];
/** Версія персисту налаштувань (zustand persist `version`); зростає з кожною міграцією. */
export const SETTINGS_STORAGE_VERSION = 1;

// ── LLM-аналіз: майстер ──────────────────────────────────────────────────────
/** Кроки степера майстра. */
export const ANALYSIS_STEPS = ['Критерії', 'Пошук', 'Перевірка', 'Вставка'];
/** Розмір батчу запису результату в БД (chunked commit). */
export const COMMIT_CHUNK = 50;
/** Розмір батчу id за один виклик /analyze (дзеркалить MAX_ANALYZE_IDS сервера). */
export const ANALYZE_CHUNK = 200;
/** Підпис режиму (мінуси/плюси). */
export const MODE_LABELS: Record<'cons' | 'pros', string> = { cons: 'Мінуси', pros: 'Плюси' };
/** Палітра режиму (мінуси — червоні, плюси — зелені): перемикачі, чипи, теги. */
export const MODE_PALETTE: Record<'cons' | 'pros', string> = { cons: 'danger', pros: 'success' };
/** Джерело аналізу при commit (listings.analysis_source). */
export const ANALYSIS_SOURCE = { API: 'api', IMPORT: 'import' } as const;
/** Позначка моделі для ручного імпорту. */
export const MANUAL_MODEL = 'manual';
/** Підписи рушіїв авто-режиму кроків 1–2. */
export const ANALYSIS_ENGINE_LABELS = { llm: 'LLM', jev: 'Jev' } as const;
/**
 * Поріг ймовірності Jev на кроці 2 (мінуси/плюси): типовий і межі — дзеркало JEV_CRITERIA_THRESHOLD(_MIN/_MAX)
 * у server/src/analysis/constants.ts (docs/plans/old/jev-threshold-setting.md).
 */
export const JEV_CRITERIA_THRESHOLD_DEFAULT = 0.7;
export const JEV_CRITERIA_THRESHOLD_MIN = 0.3;
export const JEV_CRITERIA_THRESHOLD_MAX = 0.95;

// ── AI Вибір (ранжування) ──────────────────────────────────────────────────────
/** Підпис псевдо-вкладки/scope «Найкращі кандидати» (ai_picks) — спільний для таблиці й майстра. */
export const AI_PICKS_LABEL = 'Найкращі кандидати';
/** Скільки кандидатів (без мінусів) максимум іде в промпт (дзеркалить PICK_CANDIDATES_LIMIT сервера). */
export const PICK_CANDIDATES_LIMIT = 500;
/** Скільки найкращих кандидатів LLM повертає (дзеркалить PICK_TOP_N сервера). */
export const PICK_TOP_N = 30;
/** Понад скільки кандидатів ручний режим перемикається з одного промпту на ZIP-пакет (дзеркалить MANUAL_PICKS_ZIP_CHUNK_SIZE сервера). */
export const MANUAL_PICKS_ZIP_CHUNK_SIZE = 50;

// ── Підсвітка (HighlightText) ─────────────────────────────────────────────────
/** Мін. довжина одиночного запиту-фільтра для підсвітки. */
export const HIGHLIGHT_SINGLE_MIN_LENGTH = 1;
/** Мін. довжина фрагмента evidence у мульти-підсвітці (захист від шуму). */
export const HIGHLIGHT_MULTI_MIN_LENGTH = 3;

// ── Описи локальних фільтрів (SearchFiltersDrawer) ────────────────────────────
export const LOCAL_FILTER_DESCRIPTIONS = {
  price: {
    normal: 'Оголошення з ціною поза межами діапазону — будуть приховані. Оголошення без ціни цим правилом не приховуються.',
    invert: 'Оголошення з ціною в межах діапазону — будуть приховані. Оголошення без ціни цим правилом не приховуються.',
  },
  cities: {
    normal: 'Якщо обрано хоча б одне місто — показуються лише оголошення з цих міст.',
    invert: 'Оголошення з обраних міст — будуть приховані.',
  },
  sellers: {
    normal: 'Якщо обрано хоча б одного продавця — показуються лише оголошення цих продавців.',
    invert: 'Оголошення обраних продавців — будуть приховані.',
  },
  pros: {
    normal: 'Показуються лише оголошення з обраними плюсами. Необрані — приховуються.',
    invert: 'Оголошення з обраними плюсами — будуть приховані. Необрані — показуються.',
  },
  cons: {
    normal: 'Показуються лише оголошення з обраними мінусами. Необрані — приховуються.',
    invert: 'Оголошення з обраними мінусами — будуть приховані. Необрані — показуються.',
  },
  categories: {
    normal: 'Якщо обрано хоча б одну категорію — показуються лише оголошення з цих категорій.',
    invert: 'Оголошення з обраних категорій — будуть приховані.',
  },
} as const;

// ── Сканування (SearchActionPanel) ──────────────────────────────────────────
export const SCAN_KIND_LABELS: Record<ScanKind, string> = {
  normal: 'швидкий',
  deep: 'глибокий',
  verify: 'перевірка',
  analyze: 'аналіз',
};

export const DEEP_SCAN_SECONDS_PER_REQUEST = 3;
/**
 * Verify-прохід («Перевірити неактивні») доступний. Вимкнено: OLX відповідає 403 на сторінки оголошень —
 * дзеркало HTML_FALLBACK_ENABLED сервера (той самий HTML-канал); повернути true при закритті P-005
 * (docs/plans/old/verify-403-guard.md).
 */
export const VERIFY_PROBE_AVAILABLE = false;
/** Скільки хвилин живе закешований план аналізу скану (дзеркалить PLAN_TTL_MIN у server/src/scanner.ts). */
export const SCAN_PLAN_TTL_MIN = 30;
export const DEEP_SCAN_PAGE_LIMIT = 40;
/** Межа вікна пагінації GraphQL OLX (offset ≤ 1000) — дзеркалить MAX_PAGES у graphqlOlxFetcher.ts. */
export const DEEP_SCAN_MAX_PAGES = 26;
/** Поріг розбиття по ціні (= вікно пагінації OLX) — дзеркалить SPLIT_THRESHOLD у graphqlOlxFetcher.ts. */
export const DEEP_SCAN_SPLIT_THRESHOLD = 1000;

// ── Таблиця оголошень ────────────────────────────────────────────────────────
/** Пауза після останнього символу в полі пошуку таблиці, перш ніж текст піде у фільтр (мс). */
export const SEARCH_INPUT_DEBOUNCE_MS = 500;
/** Пауза після набору перед серверним пошуком в описі (мс). */
export const SEARCH_DEBOUNCE_MS = 400;
/** Скільки чипів показувати в комірці «Плюси» / «Мінуси»; решта — чипом «+N» (рядок таблиці не розростається). */
export const MAX_CELL_CHIPS = 3;
/** Скільки id в одному запиті деталей оголошень (ліміт сервера — LISTING_DETAILS_MAX_IDS). */
export const LISTING_DETAILS_CHUNK = 500;
/** Оголошення, якого скан не бачив довше за цей час, рахується застарілим (дзеркало сервера). */
export const STALE_LISTING_MS = 3 * 24 * 60 * 60 * 1000;

// ── Дати й час ───────────────────────────────────────────────────────────────
/** Локаль і часовий пояс показу дат — завжди київські, незалежно від браузера. */
export const DISPLAY_LOCALE = 'uk-UA';
export const DISPLAY_TIME_ZONE = 'Europe/Kyiv';

// ── Скан: автооновлення й прогрес ────────────────────────────────────────────
/** Пауза між пошуками під час автооновлення (мс) — випадкова в цих межах. */
export const AUTO_REFRESH_PAUSE_MIN_MS = 5000;
export const AUTO_REFRESH_PAUSE_MAX_MS = 10000;
/** Сегменти прогресу показуємо лише до цієї кількості — більше (напр. десятки цінових бакетів) злилося б у кашу. */
export const SCAN_PROGRESS_MAX_SEGMENTS = 16;

// ── Кеш і опитування (TanStack Query) ────────────────────────────────────────
/** Типовий час свіжості кешу: у його межах дані не перезапитуються (дефолт QueryClient і пошук в описі). */
export const QUERY_STALE_TIME_MS = 60_000;
/** Свіжість даних, що змінюються рідко (статус AI-ключа, дерево категорій). */
export const RARE_DATA_STALE_TIME_MS = 5 * 60 * 1000;
/** Як часто опитувати прогрес активного скану (мс). */
export const SCAN_STATUS_POLL_MS = 1500;
/** Як часто оновлювати відкритий журнал (мс). */
export const LOGS_POLL_MS = 5000;

// ── Тости ────────────────────────────────────────────────────────────────────
/** Скільки висить тост автооновлення без нових оголошень (мс); з новими — типова тривалість тостера. */
export const AUTO_REFRESH_EMPTY_TOAST_MS = 3000;
