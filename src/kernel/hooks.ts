import { useEffect, useSyncExternalStore } from 'react';
import { kernel, type KernelState } from './kernel';

export function useKernelState(): KernelState {
  return useSyncExternalStore(kernel.subscribe, kernel.getSnapshot, kernel.getSnapshot);
}

export function useProcVersion(): number {
  return useSyncExternalStore(kernel.subscribeProc, kernel.getProcVersion, kernel.getProcVersion);
}

export function useKernelBoot(): void {
  useEffect(() => {
    void kernel.boot();
  }, []);
}
