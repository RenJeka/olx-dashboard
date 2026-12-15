import { describe, expect } from 'vitest';
import { DEEP_SCAN_MAX_PAGES, DEEP_SCAN_SPLIT_THRESHOLD } from '../constants';
import { runCases } from '../test/table';
import { describeDeepScanConfirm, estimateDeepScan } from './scanRun';
import { formatNumber } from './format';

// Пробіли-розділювачі розрядів залежать від даних локалі — зводимо їх до звичайного пробілу.
const plain = (text: string) => text.replace(/\s/g, ' ');
const big = DEEP_SCAN_SPLIT_THRESHOLD * 2 + 500;
const bigEstimate = estimateDeepScan(big);
const unknownEstimate = estimateDeepScan(null);

describe('describeDeepScanConfirm', () => {
  runCases([
    {
      name: 'describeDeepScanConfirm — великий пошук: кількість на OLX, діапазони, запити й хвилини з оцінки',
      run: () => plain(describeDeepScanConfirm(big)),
      expected: expect.stringContaining(
        `${plain(formatNumber(big))} на OLX) — скан розіб'є його на ~${bigEstimate.deepScanBuckets} цінових діапазони, ~${bigEstimate.deepScanRequests} запитів з паузами (~${bigEstimate.deepScanMinutes} хв)`,
      ),
    },
    {
      name: 'describeDeepScanConfirm — кількість невідома: стеля запитів без розбиття',
      run: () => describeDeepScanConfirm(null),
      expected: expect.stringContaining(`до ~${DEEP_SCAN_MAX_PAGES} запитів до OLX з паузами (~${unknownEstimate.deepScanMinutes} хв)`),
    },
    {
      name: 'describeDeepScanConfirm — малий пошук: без розбиття',
      run: () => describeDeepScanConfirm(80).includes('діапазон'),
      expected: false,
    },
  ]);
});
