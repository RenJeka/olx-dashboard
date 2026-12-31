// Тексти помилок сервісів — єдине джерело: код кидає їх через HttpError, тести порівнюють відповіді з ними
// (docs/development.md §7). Тексти AI-маршрутів — ANALYSIS_ERRORS в analysis/constants.ts.
import { LISTING_DETAILS_MAX_IDS } from '../constants.js';

export const SERVICE_ERRORS = {
  SEARCH_NOT_FOUND: 'Пошук не знайдено',
  SEARCH_FIELDS_REQUIRED: 'Поля name і query обовʼязкові',
  /** Останній збережений аналіз глибокого скану. */
  NO_ANALYSIS_YET: 'Аналізів ще не було',
  ANALYSIS_CORRUPTED: 'Збережений аналіз пошкоджено',
  PROJECT_NOT_FOUND: 'Проєкт не знайдено',
  PROJECT_NAME_REQUIRED: 'Поле name обовʼязкове',
  LISTING_NOT_FOUND: 'Оголошення не знайдено',
  /** Деталі оголошень пакетом. */
  TOO_MANY_DETAIL_IDS: `Забагато id (максимум ${LISTING_DETAILS_MAX_IDS})`,
  /** Ручна правка оголошення: значення поза дозволеним набором. */
  UNKNOWN_STATUS: (status: string) => `Невідомий статус: ${status}`,
  UNKNOWN_OLX_STATUS: (olxStatus: string) => `Невідоме значення olx_status: ${olxStatus}`,
  /** Статус скану, коли в пошуку ще не було жодного. */
  NO_SCANS_YET: 'Сканів ще не було',
  /** Ручний порядок пошуків і проєктів. */
  BAD_DIRECTION: 'direction має бути "up" або "down"',
} as const;
