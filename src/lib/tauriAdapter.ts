/* Desktop adapter: every operation is a Tauri command executed by the
   Rust backend, which owns the encrypted vault file in the app-data dir. */
import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import type {
  ImportItem, ImportOutcome, KeyInput, KeyRecord, TestResult, VaultAdapter, VaultSettings, VaultStatus,
} from '../types';

export class TauriAdapter implements VaultAdapter {
  readonly isTauri = true;

  async status(): Promise<VaultStatus> { return invoke<VaultStatus>('vault_status'); }
  async createVault(password: string | null): Promise<VaultStatus> {
    return invoke<VaultStatus>('create_vault', { password });
  }
  async unlock(password: string): Promise<VaultStatus> {
    return invoke<VaultStatus>('unlock_vault', { password });
  }
  async lock(): Promise<void> { await invoke('lock_vault'); }
  async destroyVault(): Promise<void> { await invoke('destroy_vault'); }
  async listKeys(): Promise<KeyRecord[]> { return invoke<KeyRecord[]>('list_keys'); }
  async getSettings(): Promise<VaultSettings> { return invoke<VaultSettings>('get_settings'); }
  async updateSettings(settings: VaultSettings): Promise<void> {
    await invoke('update_settings', { settings });
  }
  async addKey(input: KeyInput): Promise<KeyRecord> { return invoke<KeyRecord>('add_key', { input }); }
  async updateKey(id: string, input: KeyInput): Promise<KeyRecord> {
    return invoke<KeyRecord>('update_key', { id, input });
  }
  async deleteKey(id: string): Promise<void> { await invoke('delete_key', { id }); }
  async duplicateKey(id: string): Promise<KeyRecord> { return invoke<KeyRecord>('duplicate_key', { id }); }
  async setEnabled(id: string, enabled: boolean): Promise<KeyRecord> {
    return invoke<KeyRecord>('set_enabled', { id, enabled });
  }
  async testKey(id: string): Promise<KeyRecord> { return invoke<KeyRecord>('test_key', { id }); }
  async testKeyValue(apiKey: string): Promise<TestResult> {
    return invoke<TestResult>('test_key_value', { apiKey });
  }
  async importKeys(items: ImportItem[]): Promise<ImportOutcome> {
    return invoke<ImportOutcome>('import_keys', { items });
  }
  async setPassword(currentPassword: string | null, newPassword: string | null): Promise<VaultStatus> {
    return invoke<VaultStatus>('set_password', { currentPassword, newPassword });
  }
  async pickTextFile(): Promise<string | null> {
    const selected = await open({
      multiple: false,
      filters: [{ name: 'KeyVault 备份 / JSON / .env', extensions: ['json', 'env', 'txt'] }],
    });
    if (!selected || typeof selected !== 'string') return null;
    return invoke<string>('read_text_file', { path: selected });
  }
  async saveTextFile(defaultName: string, content: string): Promise<boolean> {
    const path = await save({
      defaultPath: defaultName,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (!path) return false;
    await invoke('write_text_file', { path, content });
    return true;
  }
}
