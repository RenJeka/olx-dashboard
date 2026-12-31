import { evaluateFilteredOut } from './localFilters.js';
import { parseOlxDate } from './dateParser.js';
import type {
  ExistingListingFields,
  ListingUpsertArgs,
  LocalFilters,
  NormalizedPrice,
  RawListing,
} from '../types.js';

/**
 * Нормалізує сирий рядок ціни OLX.
 * "6 000 грн." → { price: 6000, currency: 'UAH' }
 * "Договірна" / "" → { price: null, currency: 'UAH' }
 */
export function parsePrice(raw: string): NormalizedPrice {
  const text = (raw ?? '').replace(/ /g, ' ');

  let currency = 'UAH';
  if (/грн/i.test(text)) currency = 'UAH';
  else if (/\$|usd/i.test(text)) currency = 'USD';
  else if (/€|eur/i.test(text)) currency = 'EUR';

  // Лишаємо тільки цифри (прибираючи пробіли-роздільники тисяч).
  const digits = text.replace(/[^\d]/g, '');
  const price = digits.length > 0 ? Number(digits) : null;

  return { price, currency };
}

/**
 * Розбиває блок "location-date" на місто та сирий рядок дати.
 * "Київ - Сьогодні о 12:00" → { city: 'Київ', postedAt: 'Сьогодні о 12:00' }
 */
function parseLocationDate(raw?: string): {
  city: string | null;
  postedAt: string | null;
} {
  if (!raw) return { city: null, postedAt: null };

  const idx = raw.indexOf(' - ');
  if (idx === -1) {
    return { city: raw.trim() || null, postedAt: null };
  }

  const city = raw.slice(0, idx).trim() || null;
  const postedAt = raw.slice(idx + 3).trim() || null;
  return { city, postedAt };
}

/** Обчислені (нормалізовані + злиті) значення GraphQL-рядка — для діфу проти ExistingFields. */
interface ComputedFields {
  title: string | null;
  url: string | null;
  price: number | null;
  currency: string;
  city: string | null;
  district: string | null;
  sellerType: string | null;
  params: string | null;
  categoryId: number | null;
  categoryType: string | null;
  photoUrl: string | null;
  photoUrls: string | null;
  description: string | null;
  sellerName: string | null;
  contactName: string | null;
  olxStatus: string | null;
  postedAt: string | null;
  lastRefreshAt: string | null;
  filteredOut: number;
  olxStatusInactive: boolean;
}

/**
 * Чи реально щось змінилось у GraphQL-рядку проти збереженого — дзеркало семантики UPSERT_SQL
 * (db/repos/listings.ts).
 * `true` (= потрібен повний upsert), якщо: будь-яке завжди-перезаписуване поле відрізняється;
 * GraphQL-дата відрізняється; filtered_out відрізняється; COALESCE-поле має новий НЕ-null,
 * що відрізняється; або статусний CASE дав би перехід (миттєвий disable / auto-реактивація).
 * За будь-якого сумніву віддаємо перевагу повному upsert — зайвий запис безпечний, пропуск ні.
 */
function hasBusinessChange(e: ExistingListingFields, c: ComputedFields): boolean {
  // Завжди-перезаписувані (без COALESCE) — зміна, якщо значення відрізняється.
  if (c.title !== e.title) return true;
  if (c.url !== e.url) return true;
  if (c.price !== e.price) return true;
  if (c.currency !== e.currency) return true;
  if (c.city !== e.city) return true;
  if (c.photoUrl !== e.photo_url) return true;
  // GraphQL-перезаписувані дати (posted_at/last_refresh_at).
  if (c.postedAt !== e.posted_at) return true;
  if (c.lastRefreshAt !== e.last_refresh_at) return true;
  // filtered_out (перерахований у JS на злитих значеннях).
  if (c.filteredOut !== e.filtered_out) return true;
  // COALESCE-поля: новий НЕ-null, що відрізняється від наявного → перезапис.
  if (c.olxStatus !== null && c.olxStatus !== e.olx_status) return true;
  if (c.description !== null && c.description !== e.description) return true;
  if (c.sellerName !== null && c.sellerName !== e.seller_name) return true;
  if (c.contactName !== null && c.contactName !== e.contact_name) return true;
  if (c.district !== null && c.district !== e.district) return true;
  if (c.sellerType !== null && c.sellerType !== e.seller_type) return true;
  if (c.params !== null && c.params !== e.params) return true;
  if (c.categoryId !== null && c.categoryId !== e.category_id) return true;
  if (c.categoryType !== null && c.categoryType !== e.category_type) return true;
  if (c.photoUrls !== null && c.photoUrls !== e.photo_urls) return true;
  // Статусні переходи (дзеркало CASE-гілок status у UPSERT_SQL):
  // миттєвий disable за olx_status≠active для auto/rejected, ще не disabled.
  if (
    c.olxStatusInactive &&
    e.status !== 'disabled' &&
    (e.status_source === 'auto' || e.status === 'rejected')
  ) {
    return true;
  }
  // auto-реактивація: disabled-auto знову живий → 'new'.
  if (!c.olxStatusInactive && e.status === 'disabled' && e.status_source === 'auto') return true;
  return false;
}

/**
 * Рішення upsert-у розпарсених оголошень (чиста функція; запис — scanner/listingWrites.ts → upsertListings):
 * нормалізація полів (GraphQL — структуровані, HTML-fallback — розбір рядків), new_count, filtered_out на злитих
 * (COALESCE) значеннях і класифікація «повний UPSERT» / «дешевий touch» (незмінні GraphQL-рядки,
 * docs/plans/old/turso-write-optimization.md). `existing` — наявні рядки за olx_id.
 */
export function planListingWrites(
  searchId: number,
  raw: RawListing[],
  localFilters: LocalFilters,
  existingMap: Map<number, ExistingListingFields>,
): { upserts: ListingUpsertArgs[]; touchOlxIds: number[]; newCount: number } {
  let newCount = 0;
  // Дублі в межах одного raw (одне оголошення на кількох сторінках) рахуються як новий один раз,
  // як і в попередній EXISTS-логіці (друга поява вже «існує»).
  const seen = new Set<number>();
  const upserts: ListingUpsertArgs[] = [];
  // olx_id GraphQL-рядків без бізнес-змін — їм лише дешевий touch (без повного upsert).
  const touchOlxIds: number[] = [];

  for (const item of raw) {
    const existing = existingMap.get(item.olxId);
    const isNew = existing === undefined && !seen.has(item.olxId);
    if (isNew) newCount++;
    seen.add(item.olxId);

    // Структуровані поля присутні (GraphQL-фетчер) — пріоритет їм.
    // HTML-фетчер createdAt не заповнює, тому це надійний дискримінатор.
    const hasStructuredData = item.createdAt !== undefined;

    let price: number | null;
    let currency: string;
    let city: string | null;
    let postedAt: string | null;
    let district: string | null = null;
    let sellerType: string | null = null;
    let params: string | null = null;
    let description: string | null = null;
    let sellerName: string | null = null;
    let contactName: string | null = null;
    let olxStatus: string | null = null;

    if (hasStructuredData) {
      price = item.price ?? null;
      currency = item.currency ?? 'UAH';
      city = item.city ?? null;
      district = item.district ?? null;
      postedAt = item.createdAt ?? null;
      sellerType = item.sellerType ?? null;
      params = item.params ? JSON.stringify(item.params) : null;
      description = item.description ?? null;
      sellerName = item.sellerName ?? null;
      contactName = item.contactName ?? null;
      olxStatus = item.olxStatus ?? null;
    } else {
      const parsedPrice = parsePrice(item.rawPrice);
      price = parsedPrice.price;
      currency = parsedPrice.currency;

      const parsedLocation = parseLocationDate(item.locationDate);
      city = parsedLocation.city;
      postedAt = parseOlxDate(parsedLocation.postedAt);
    }

    const olxStatusInactive = hasStructuredData && olxStatus != null && olxStatus !== 'active';
    const categoryId = hasStructuredData ? (item.categoryId ?? null) : null;
    const categoryType = hasStructuredData ? (item.categoryType ?? null) : null;
    const lastRefreshAt = hasStructuredData ? (item.lastRefreshAt ?? null) : null;
    const titleVal = item.title || null;
    const urlVal = item.url || null;
    const photoUrl = item.photoUrl ?? null;
    const photoUrls =
      item.photoUrls && item.photoUrls.length > 0 ? JSON.stringify(item.photoUrls) : null;

    // Злиті значення — дзеркало COALESCE в UPSERT_SQL (новий ?? наявний), щоб filtered_out
    // збігався з тим, що реально опиниться у рядку після upsert.
    const filteredOut = evaluateFilteredOut(localFilters, {
      title: titleVal,
      description: description ?? existing?.description ?? null,
      params: params ?? existing?.params ?? '{}',
      price,
      city,
      seller_name: sellerName ?? existing?.seller_name ?? null,
      pros: existing?.pros ?? '',
      cons: existing?.cons ?? '',
      category_id: categoryId ?? existing?.category_id ?? null,
    });
    const filteredOutInt = filteredOut ? 1 : 0;

    // Класифікація запису: повний UPSERT лише для нових / HTML-fallback / реально змінених
    // GraphQL-рядків. Незмінні GraphQL-рядки → дешевий touch (docs/plans/old/turso-write-optimization.md).
    const needsUpsert =
      existing === undefined ||
      !hasStructuredData ||
      hasBusinessChange(existing, {
        title: titleVal,
        url: urlVal,
        price,
        currency,
        city,
        district,
        sellerType,
        params,
        categoryId,
        categoryType,
        photoUrl,
        photoUrls,
        description,
        sellerName,
        contactName,
        olxStatus,
        postedAt,
        lastRefreshAt,
        filteredOut: filteredOutInt,
        olxStatusInactive,
      });

    if (!needsUpsert) {
      touchOlxIds.push(item.olxId);
      continue;
    }

    upserts.push({
      olx_id: item.olxId,
      search_id: searchId,
      title: titleVal,
      url: urlVal,
      price,
      currency,
      city,
      district,
      seller_type: sellerType,
      params,
      category_id: categoryId,
      category_type: categoryType,
      photo_url: photoUrl,
      photo_urls: photoUrls,
      description,
      seller_name: sellerName,
      contact_name: contactName,
      olx_status: olxStatus,
      posted_at: postedAt,
      last_refresh_at: lastRefreshAt,
      is_graphql: hasStructuredData ? 1 : 0,
      olx_status_inactive: olxStatusInactive ? 1 : 0,
      status_note: olxStatusInactive ? `auto-disabled: olx_status=${olxStatus}` : '',
      filtered_out: filteredOutInt,
    });
  }

  return { upserts, touchOlxIds, newCount };
}
