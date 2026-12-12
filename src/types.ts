export type CheckStatus = 'unknown' | 'ok' | 'invalid' | 'error';
export type VaultMode = 'encrypted' | 'plain';

export interface KeyRecord {
  id: string;
  name: string;
  apiKey: string;
  group: string;
  notes: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  lastCheckedAt: string | null;
  checkStatus: CheckStatus;
  checkMessage: string;
  usage: number | null;
  limit: number | null;
  limitRemaining: number | null;
  label: string;
  isFreeTier: boolean | null;
}

export interface KeyInput {
  name: string;
  apiKey: string;
  group: string;
  notes: string;
  enabled: boolean;
}

export interface ImportItem {
  name: string;
  apiKey: string;
  group: string;
  notes: string;
  enabled: boolean;
}

export interface VaultSettings {
  autoLockMinutes: number;
}

export interface VaultStatus {
  exists: boolean;
  mode: VaultMode | null;
  unlocked: boolean;
}

export interface TestResult {
  statusCode: number;
  ok: boolean;
  message: string;
  usage: number | null;
  limit: number | null;
  limitRemaining: number | null;
  label: string;
  isFreeTier: boolean | null;
}

export interface ImportOutcome {
  added: number;
  skipped: number;
}

/** The single interface the React UI talks to.
 *  Desktop: Tauri commands (Rust vault in app-data dir).
 *  Browser preview (`npm run dev`): localStorage + WebCrypto vault,
 *  mirroring the exact same semantics for development convenience. */
export interface VaultAdapter {
  readonly isTauri: boolean;
  status(): Promise<VaultStatus>;
  createVault(password: string | null): Promise<VaultStatus>;
  unlock(password: string): Promise<VaultStatus>;
  lock(): Promise<void>;
  /** Full reset: delete the vault entirely. */
  destroyVault(): Promise<void>;
  listKeys(): Promise<KeyRecord[]>;
  getSettings(): Promise<VaultSettings>;
  updateSettings(settings: VaultSettings): Promise<void>;
  addKey(input: KeyInput): Promise<KeyRecord>;
  updateKey(id: string, input: KeyInput): Promise<KeyRecord>;
  deleteKey(id: string): Promise<void>;
  duplicateKey(id: string): Promise<KeyRecord>;
  setEnabled(id: string, enabled: boolean): Promise<KeyRecord>;
  /** Test a stored key, persist the outcome, return the updated record. */
  testKey(id: string): Promise<KeyRecord>;
  /** Test an arbitrary (unsaved) key value. */
  testKeyValue(apiKey: string): Promise<TestResult>;
  importKeys(items: ImportItem[]): Promise<ImportOutcome>;
  /** Change password, set a password from plain mode, or (newPassword=null) drop to plain. */
  setPassword(currentPassword: string | null, newPassword: string | null): Promise<VaultStatus>;
  /** Pick a text file and return its content, or null if cancelled.
      In the browser this resolves via the hidden <input> helper in the UI? No—
      browser impl uses a detached file input and waits for the user's choice. */
  pickTextFile(): Promise<string | null>;
  /** Save text content somewhere the user chooses. */
  saveTextFile(defaultName: string, content: string): Promise<boolean>;
}
