import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { qk } from './keys';
import { api } from './base';
import { SCAN_STATUS_POLL_MS } from '../constants';
import type { ScanResult, ScanStatus, VerifyResult, ScanPlan, LastAnalysis } from '../types';

/**
 * Що застаріває після скану чи verify: оголошення й статистика пошуку, а також лічильник видимих у списку
 * пошуків (`searches.visible_total_count`) і фасети категорій (FilterOptions), які сервер теж оновлює.
 */
function invalidateAfterScan(qc: QueryClient, searchId: number) {
  qc.invalidateQueries({ queryKey: qk.listings(searchId) });
  qc.invalidateQueries({ queryKey: qk.searchStats(searchId) });
  qc.invalidateQueries({ queryKey: qk.searches() });
  qc.invalidateQueries({ queryKey: qk.filterOptions(searchId) });
}

export function useScan() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: ['scan'],
    mutationFn: ({ searchId, deep }: { searchId: number; deep?: boolean }) =>
      api<ScanResult>(`/api/searches/${searchId}/scan${deep ? '?deep=true' : ''}`, {
        method: 'POST',
      }),
    onSuccess: (_data, { searchId }) => invalidateAfterScan(qc, searchId),
  });
}

/** Verify-прохід (A3): перевірка живості + дозаповнення опису/продавця для давно не бачених. */
export function useVerify() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: ['verify'],
    mutationFn: (searchId: number) =>
      api<VerifyResult>(`/api/searches/${searchId}/verify`, { method: 'POST' }),
    onSuccess: (_data, searchId) => invalidateAfterScan(qc, searchId),
  });
}

/**
 * Аналітична (probe) фаза двофазного глибокого скану (docs/plans/old/two-phase-deep-scan.md):
 * лише зондування + бісекція, повертає звіт ScanPlan для ScanPlanReportDialog.
 */
export function useAnalyzeScan() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: ['scan-analyze'],
    mutationFn: ({ searchId, deep = true }: { searchId: number; deep?: boolean }) =>
      api<ScanPlan>(`/api/searches/${searchId}/scan/analyze${deep ? '?deep=true' : ''}`, {
        method: 'POST',
      }),
    onSuccess: (_plan, { searchId }) => {
      void qc.invalidateQueries({ queryKey: qk.lastAnalysis(searchId) });
    },
  });
}

/** Запуск повного глибокого скану за раніше зібраним планом (без повторного зондування). */
export function useRunScanPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: ['scan-run-plan'],
    mutationFn: ({ searchId, planToken }: { searchId: number; planToken: string }) =>
      api<ScanResult>(`/api/searches/${searchId}/scan/run-plan`, {
        method: 'POST',
        json: { planToken },
      }),
    onSuccess: (_data, { searchId }) => {
      invalidateAfterScan(qc, searchId);
      // План одноразовий — після запуску збережений аналіз стає невалідним для повторного run.
      qc.invalidateQueries({ queryKey: qk.lastAnalysis(searchId) });
    },
  });
}

/** Поллінг прогресу глибокого скану (раз на ~1.5с, поки enabled). */
export function useScanStatus(searchId: number | null, enabled: boolean) {
  return useQuery({
    queryKey: qk.scanStatus(searchId),
    queryFn: () => api<ScanStatus>(`/api/searches/${searchId}/scan-status`),
    enabled: enabled && searchId != null,
    refetchInterval: SCAN_STATUS_POLL_MS,
  });
}

/** Зупинка активного скану (docs/plans/old/deep-scan-stop-and-history.md): зібране зберігається у БД. */
export function useStopScan() {
  return useMutation({
    mutationKey: ['scan-stop'],
    mutationFn: (searchId: number) =>
      api<{ stopped: boolean }>(`/api/searches/${searchId}/scan/stop`, { method: 'POST' }),
  });
}

/**
 * Останній збережений аналіз пошуку (для перегляду без повторного зондування).
 * 404 (аналізів ще не було) ловиться у queryFn → null. `enabled` лише при відкритому діалозі.
 */
export function useLastAnalysis(searchId: number | null, enabled: boolean) {
  return useQuery({
    queryKey: qk.lastAnalysis(searchId),
    queryFn: async (): Promise<LastAnalysis | null> => {
      try {
        return await api<LastAnalysis>(`/api/searches/${searchId}/last-analysis`);
      } catch {
        return null;
      }
    },
    enabled: enabled && searchId != null,
  });
}
