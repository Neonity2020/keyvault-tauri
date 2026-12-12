import type { VaultAdapter } from '../types';
import { BrowserAdapter } from './browserAdapter';
import { TauriAdapter } from './tauriAdapter';

export const isTauriRuntime =
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export const vaultAdapter: VaultAdapter = isTauriRuntime ? new TauriAdapter() : new BrowserAdapter();
