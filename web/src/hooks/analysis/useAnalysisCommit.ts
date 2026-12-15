import { useState } from 'react';
import { useAnalysisWizardStore } from '../../stores/analysisWizardStore';
import { useCommitAnalysis } from '../../api';
import { useSettingsStore } from '../../stores/settingsStore';
import { showErrorToast } from '../../utils/toast';
import { toaster } from '../../components/ui/toaster';
import { MANUAL_MODEL, ANALYSIS_SOURCE } from '../../constants';
import type { CommitItem } from '../../types';

/**
 * Логіка кроку 4 (Запис): збереження верифікованих результатів аналізу в БД.
 * Керує режимом злиття (додавання до наявних або повний перезапис),
 * показує прогрес-бар запису порціями.
 */
export function useAnalysisCommit(
  searchId: number,
  commitItems: CommitItem[],
  overwriteCount: number,
  apiAvailable: boolean
) {
  const { mode, reset, runModel } = useAnalysisWizardStore();

  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [commitProgress, setCommitProgress] = useState<{ done: number; total: number } | null>(null);
  const [mergeMode, setMergeMode] = useState<'append' | 'replace'>('append');

  const commit = useCommitAnalysis();
  const model = useSettingsStore.getState().analysisModel;

  async function doCommit(closeDialog: () => void) {
    setCommitProgress({ done: 0, total: commitItems.length });
    try {
      await commit.mutateAsync({
        searchId,
        mode,
        items: commitItems,
        model: apiAvailable ? (runModel ?? model) : MANUAL_MODEL,
        source: apiAvailable ? ANALYSIS_SOURCE.API : ANALYSIS_SOURCE.IMPORT,
        merge: mergeMode,
        onProgress: (done) => setCommitProgress({ done, total: commitItems.length }),
      });
      toaster.create({
        type: 'success',
        title: `Записано в таблицю: ${commitItems.length}`,
      });
      reset();
      closeDialog();
    } catch (err) {
      showErrorToast('Помилка запису', err);
    } finally {
      setCommitProgress(null);
    }
  }

  function handleCommitClick(closeDialog: () => void) {
    if (commitItems.length === 0) {
      toaster.create({ type: 'error', title: 'Немає результатів для запису' });
      return;
    }
    if (mergeMode === 'replace' && overwriteCount > 0) setConfirmOverwrite(true);
    else void doCommit(closeDialog);
  }

  return {
    confirmOverwrite, setConfirmOverwrite,
    commitProgress,
    mergeMode, setMergeMode,
    doCommit,
    handleCommitClick,
  };
}
