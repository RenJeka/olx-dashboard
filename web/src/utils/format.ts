import type { AiUsage, Listing } from '../types';
import { DISPLAY_LOCALE, DISPLAY_TIME_ZONE } from '../constants';

/**
 * Форматує ціну оголошення у локалізований вигляд з валютою.
 */
export function formatPrice(l: Listing): string {
  if (l.price == null) return '—';
  return `${l.price.toLocaleString(DISPLAY_LOCALE)} ${l.currency}`;
}

/**
 * Витягує діапазон цін із `search.api_filters` (`{ ranges: { price: { from, to } } }`).
 * Повертає `null`, якщо діапазону немає або обидві межі порожні.
 */
export function parsePriceRange(apiFiltersRaw: string): { from?: number; to?: number } | null {
  try {
    const parsed = JSON.parse(apiFiltersRaw || '{}') as {
      ranges?: { price?: { from?: number; to?: number } };
    };
    const price = parsed.ranges?.price;
    if (!price) return null;
    if (price.from == null && price.to == null) return null;
    return price;
  } catch {
    return null;
  }
}

/**
 * Форматує діапазон цін для відображення (валюта не зберігається → «грн»):
 *   обидві межі → «1 000 – 5 000 грн», лише from → «від 1 000 грн»,
 *   лише to → «до 5 000 грн», порожньо → `null`.
 */
export function formatPriceRange(from?: number | null, to?: number | null): string | null {
  const hasFrom = from != null;
  const hasTo = to != null;
  if (!hasFrom && !hasTo) return null;
  const fmt = (n: number) => n.toLocaleString(DISPLAY_LOCALE);
  if (hasFrom && hasTo) return `${fmt(from)} – ${fmt(to)} грн`;
  if (hasFrom) return `від ${fmt(from)} грн`;
  return `до ${fmt(to as number)} грн`;
}

/**
 * Українська множина за числом: `pluralUk(1, ['синонім','синоніми','синонімів']) → 'синонім'`.
 * forms = [однина, 2–4, 5+/0].
 */
export function pluralUk(n: number, forms: [string, string, string]): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return forms[0];
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return forms[1];
  return forms[2];
}


/**
 * Форматує ISO дату у читабельну коротку дату (київський час).
 * Повертає { short, full } де:
 *   short — тільки дата (напр. «11 черв. 2026»)
 *   full  — дата + час для tooltip (напр. «11 черв. 2026, 10:45»)
 */
export function formatDate(value: string | null): { short: string; full: string } | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return { short: value, full: value };
  const short = date.toLocaleDateString(DISPLAY_LOCALE, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: DISPLAY_TIME_ZONE,
  });
  const full = date.toLocaleString(DISPLAY_LOCALE, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: DISPLAY_TIME_ZONE,
  });
  return { short, full };
}

/**
 * Форматує ISO-дату (UTC) у відносний час «X тому» для рядка останнього скану.
 */
export function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const diffMin = Math.floor((Date.now() - date.getTime()) / 60000);
  if (diffMin < 1) return 'щойно';
  if (diffMin < 60) return `${diffMin} хв тому`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} год тому`;
  const diffDay = Math.floor(diffHour / 24);
  return `${diffDay} дн тому`;
}

/** Число з розділювачами розрядів (uk-UA). */
export function formatNumber(n: number): string {
  return n.toLocaleString(DISPLAY_LOCALE);
}

/** Орієнтовна тривалість: «~N с» до хвилини, далі «~N хв». */
export function formatDuration(sec: number): string {
  if (sec < 60) return `~${Math.max(1, Math.round(sec))} с`;
  return `~${Math.round(sec / 60)} хв`;
}

/** Коротка дата й час (напр. «22 жовт., 17:30») — коли зроблено аналіз. */
export function formatShortDateTime(iso: string): string {
  return new Date(iso).toLocaleString(DISPLAY_LOCALE, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Рахує кількість пунктів у тексті «Плюси»/«Мінуси» (формат `• criterion\n• …`,
 * сумісний з ручним едітом). Один непорожній рядок = один пункт; маркер `•` і
 * пробіли не впливають на підрахунок. Порожнє/`null` → 0.
 */
export function countProsConsItems(text: string | null): number {
  if (!text) return 0;
  return text.split('\n').filter((line) => line.trim() !== '').length;
}

/**
 * Конвертує HTML-опис OLX (з <br /> тегами) у plain text для безпечного рендеру.
 * <br>/<br/> → перенос рядка; решта тегів видаляється; основні HTML-ентіті декодуються.
 * Результат рендериться як текстовий вузол React (НЕ dangerouslySetInnerHTML) — XSS неможливий.
 */
export function stripDescriptionHtml(html: string | null): string {
  if (!html) return '';
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

/** Опис вартості прогону Jev для тосту: «Jev: 120 запитів · $0.0042». */
export function formatAiUsage(usage: AiUsage): string {
  return `Jev: ${usage.requests} запитів · $${usage.cost.toFixed(4)}`;
}

/** Сумарна вартість прогону з кількох порцій (відповідь без `usage` — нуль). */
export function sumAiUsage(parts: { usage?: AiUsage }[]): AiUsage {
  return parts.reduce(
    (sum, { usage }) => ({ requests: sum.requests + (usage?.requests ?? 0), cost: sum.cost + (usage?.cost ?? 0) }),
    { requests: 0, cost: 0 },
  );
}

/**
 * Скільки календарних днів минуло від `iso` до `now` за годинником браузера (0 — сьогодні, від'ємне — майбутнє).
 * Межа дня — локальна північ, як у підсвітці свіжих дат таблиці.
 */
export function daysSince(iso: string, now: Date): number {
  const day = new Date(iso);
  const today = new Date(now);
  day.setHours(0, 0, 0, 0);
  today.setHours(0, 0, 0, 0);
  return Math.floor((today.getTime() - day.getTime()) / (1000 * 60 * 60 * 24));
}
