import { toaster } from '../components/ui/toaster';
import type { ScanResult } from '../types';
import { describeScanResult, isUserAbort } from './scanRun';
import { showErrorToast } from './toast';

/** Тост підсумку скану: успіх або зупинка людиною (тоді info — зібране збережено). */
export function toastScanResult(result: ScanResult, deep: boolean) {
  const { title, description } = describeScanResult(result, deep);
  toaster.create({ type: result.stopped ? 'info' : 'success', title, description });
}

/** Тост збою скан-операції: зупинка людиною — нейтральний info `stoppedTitle`, решта — error `errorTitle`. */
export function toastScanFailure(err: unknown, stoppedTitle: string, errorTitle: string) {
  if (isUserAbort(err)) toaster.create({ type: 'info', title: stoppedTitle });
  else showErrorToast(errorTitle, err);
}
