import { describe, expect } from 'vitest';
import { runCases } from '../test/table';
import { errorMessage, errorToastOptions } from './toastOptions';

// Замінює частину ручного кроку 6 плану review-simplify-2026-12: тост без id не має ключа `id`
// (інакше тостер отримує id: undefined, і закриття одного тосту закриває всі).
describe('errorToastOptions', () => {
  runCases([
    {
      name: 'без id — ключа id немає',
      run: () => Object.hasOwn(errorToastOptions('Помилка', new Error('збій')), 'id'),
      expected: false,
    },
    {
      name: 'з id — id передано',
      run: () => errorToastOptions('Помилка', new Error('збій'), 'listing-update-error'),
      expected: { id: 'listing-update-error', type: 'error', title: 'Помилка', description: 'збій' },
    },
    {
      name: 'не Error — опис рядком',
      run: () => errorToastOptions('Помилка', 'текст').description,
      expected: 'текст',
    },
  ]);
});

describe('errorMessage', () => {
  runCases([
    { name: 'Error — message', run: () => errorMessage(new Error('x')), expected: 'x' },
    { name: 'число — рядок', run: () => errorMessage(404), expected: '404' },
  ]);
});
