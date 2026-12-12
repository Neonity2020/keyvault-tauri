/* Browser-preview adapter: same vault semantics as the Rust backend,
   backed by localStorage + WebCrypto. Only used when the app runs in a
   plain browser (`npm run dev`); the desktop build uses TauriAdapter. */
import type {
  ImportItem, ImportOutcome, KeyInput, KeyRecord, TestResult, VaultAdapter, VaultSettings, VaultStatus,
} from '../types';
import { deriveKey, hasWebCrypto } from './importExport';
import { b64ToBytes, bytesToB64, nowISO, uid } from './utils';

const LS_META = 'orkm:v1:meta';
const LS_VAULT = 'orkm:v1:vault';

interface Meta { mode: 'encrypted' | 'plain'; salt?: string; createdAt: string }
interface VaultData { version: number; keys: KeyRecord[]; settings: VaultSettings }

function emptyData(): VaultData {
  return { version: 1, keys: [], settings: { autoLockMinutes: 0 } };
}
function blankRecord(input: KeyInput): KeyRecord {
  const t = nowISO();
  return {
    id: uid(), name: input.name.trim(), apiKey: input.apiKey.trim(),
    group: (input.group || '').trim(), notes: (input.notes || '').trim(),
    enabled: input.enabled !== false, createdAt: t, updatedAt: t,
    lastCheckedAt: null, checkStatus: 'unknown', checkMessage: '',
    usage: null, limit: null, limitRemaining: null, label: '', isFreeTier: null,
  };
}
function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)) as T; }

async function fetchKeyInfo(apiKey: string): Promise<{ status: number; body: unknown }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const resp = await fetch('https://openrouter.ai/api/v1/auth/key', {
      method: 'GET',
      headers: {
        Authorization: 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
        'X-Title': 'KeyVault-Local',
      },
      signal: ctrl.signal,
    });
    let body: unknown = null;
    try { body = await resp.json(); } catch { body = null; }
    return { status: resp.status, body };
  } finally {
    clearTimeout(timer);
  }
}

function applyInfo(target: KeyRecord, status: number, body: unknown): TestResult {
  target.lastCheckedAt = nowISO();
  const d = (body as { data?: Record<string, unknown> } | null)?.data ?? null;
  const num = (v: unknown) => (v == null ? null : Number(v));
  if (status === 200 && d) {
    target.checkStatus = 'ok';
    target.checkMessage = '';
    target.usage = num(d.usage) ?? target.usage;
    target.limit = num(d.limit);
    target.limitRemaining = num(d.limit_remaining);
    target.label = String(d.label ?? '');
    target.isFreeTier = !!d.is_free_tier;
    return {
      statusCode: 200, ok: true,
      message: '密钥有效' + (target.label ? `（标签：${target.label}）` : ''),
      usage: target.usage, limit: target.limit, limitRemaining: target.limitRemaining,
      label: target.label, isFreeTier: target.isFreeTier,
    };
  }
  if (status === 401 || status === 403) {
    target.checkStatus = 'invalid';
    target.checkMessage = `OpenRouter 返回 ${status}，密钥可能无效或已吊销`;
  } else {
    target.checkStatus = 'error';
    const em = (body as { error?: { message?: unknown } } | null)?.error?.message;
    target.checkMessage = `OpenRouter 返回 HTTP ${status}` + (em ? `：${String(em).slice(0, 120)}` : '');
  }
  return {
    statusCode: status, ok: false, message: target.checkMessage,
    usage: null, limit: null, limitRemaining: null, label: '', isFreeTier: null,
  };
}

export class BrowserAdapter implements VaultAdapter {
  readonly isTauri = false;
  private meta: Meta | null = null;
  private vaultKey: CryptoKey | null = null;
  private data: VaultData | null = null;

  private readMeta(): Meta | null {
    try {
      const raw = localStorage.getItem(LS_META);
      return raw ? (JSON.parse(raw) as Meta) : null;
    } catch { return null; }
  }
  private requireData(): VaultData {
    if (!this.data) throw new Error('保险库未解锁');
    return this.data;
  }
  private statusNow(): VaultStatus {
    this.meta = this.readMeta();
    return {
      exists: !!this.meta && !!localStorage.getItem(LS_VAULT),
      mode: this.meta?.mode ?? null,
      unlocked: !!this.data,
    };
  }
  private async save(): Promise<void> {
    const data = this.requireData();
    const json = JSON.stringify(data);
    if (!this.meta || this.meta.mode === 'plain') {
      localStorage.setItem(LS_VAULT, json);
      return;
    }
    if (!this.vaultKey || !hasWebCrypto) throw new Error('保险库未解锁');
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const cipher = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource }, this.vaultKey, new TextEncoder().encode(json),
    );
    localStorage.setItem(LS_VAULT, JSON.stringify({ iv: bytesToB64(iv), cipher: bytesToB64(new Uint8Array(cipher)) }));
  }
  private async loadPlain(): Promise<void> {
    const raw = localStorage.getItem(LS_VAULT);
    this.data = raw ? (JSON.parse(raw) as VaultData) : emptyData();
    if (!Array.isArray(this.data.keys)) this.data.keys = [];
    if (!this.data.settings) this.data.settings = { autoLockMinutes: 0 };
  }

  async status(): Promise<VaultStatus> { return this.statusNow(); }

  async createVault(password: string | null): Promise<VaultStatus> {
    this.data = emptyData();
    if (!password || !hasWebCrypto) {
      this.vaultKey = null;
      this.meta = { mode: 'plain', createdAt: nowISO() };
    } else {
      const salt = window.crypto.getRandomValues(new Uint8Array(16));
      this.vaultKey = await deriveKey(password, salt);
      this.meta = { mode: 'encrypted', salt: bytesToB64(salt), createdAt: nowISO() };
    }
    localStorage.setItem(LS_META, JSON.stringify(this.meta));
    await this.save();
    return this.statusNow();
  }

  async unlock(password: string): Promise<VaultStatus> {
    const meta = this.readMeta();
    if (!meta) throw new Error('保险库不存在');
    this.meta = meta;
    if (meta.mode === 'plain') {
      await this.loadPlain();
      return this.statusNow();
    }
    if (!hasWebCrypto) throw new Error('当前环境不支持加密解锁');
    if (!meta.salt) throw new Error('保险库元数据损坏');
    const key = await deriveKey(password, b64ToBytes(meta.salt));
    const raw = localStorage.getItem(LS_VAULT);
    if (!raw) { this.data = emptyData(); this.vaultKey = key; return this.statusNow(); }
    try {
      const packed = JSON.parse(raw) as { iv: string; cipher: string };
      const pt = await window.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: b64ToBytes(packed.iv) as BufferSource }, key, b64ToBytes(packed.cipher) as BufferSource,
      );
      this.data = JSON.parse(new TextDecoder().decode(pt)) as VaultData;
      this.vaultKey = key;
    } catch {
      this.vaultKey = null; this.data = null;
      throw new Error('密码不正确');
    }
    return this.statusNow();
  }

  async lock(): Promise<void> {
    this.vaultKey = null;
    this.data = null;
  }

  async destroyVault(): Promise<void> {
    localStorage.removeItem(LS_META);
    localStorage.removeItem(LS_VAULT);
    this.meta = null; this.vaultKey = null; this.data = null;
  }

  async listKeys(): Promise<KeyRecord[]> { return clone(this.requireData().keys); }
  async getSettings(): Promise<VaultSettings> { return { ...this.requireData().settings }; }
  async updateSettings(settings: VaultSettings): Promise<void> {
    this.requireData().settings = { ...settings };
    await this.save();
  }

  private isDuplicate(apiKey: string, exceptId: string | null): boolean {
    const v = apiKey.trim();
    return this.requireData().keys.some((k) => k.id !== exceptId && k.apiKey === v);
  }

  async addKey(input: KeyInput): Promise<KeyRecord> {
    if (this.isDuplicate(input.apiKey, null)) throw new Error('已存在相同的密钥，未重复保存');
    const rec = blankRecord(input);
    this.requireData().keys.push(rec);
    await this.save();
    return clone(rec);
  }
  async updateKey(id: string, input: KeyInput): Promise<KeyRecord> {
    const data = this.requireData();
    const rec = data.keys.find((k) => k.id === id);
    if (!rec) throw new Error('密钥不存在');
    if (this.isDuplicate(input.apiKey, id)) throw new Error('已存在相同的密钥，未重复保存');
    const keyChanged = rec.apiKey !== input.apiKey.trim();
    rec.name = input.name.trim(); rec.apiKey = input.apiKey.trim();
    rec.group = (input.group || '').trim(); rec.notes = (input.notes || '').trim();
    rec.enabled = input.enabled; rec.updatedAt = nowISO();
    if (keyChanged) {
      rec.checkStatus = 'unknown'; rec.checkMessage = ''; rec.lastCheckedAt = null;
      rec.usage = null; rec.limit = null; rec.limitRemaining = null; rec.label = '';
    }
    await this.save();
    return clone(rec);
  }
  async deleteKey(id: string): Promise<void> {
    const data = this.requireData();
    data.keys = data.keys.filter((k) => k.id !== id);
    await this.save();
  }
  async duplicateKey(id: string): Promise<KeyRecord> {
    const src = this.requireData().keys.find((k) => k.id === id);
    if (!src) throw new Error('密钥不存在');
    if (this.isDuplicate(src.apiKey, null)) throw new Error('已有相同密钥，副本未创建');
    const copy = blankRecord({ name: src.name + '（副本）', apiKey: src.apiKey, group: src.group, notes: src.notes, enabled: src.enabled });
    this.requireData().keys.unshift(copy);
    await this.save();
    return clone(copy);
  }
  async setEnabled(id: string, enabled: boolean): Promise<KeyRecord> {
    const rec = this.requireData().keys.find((k) => k.id === id);
    if (!rec) throw new Error('密钥不存在');
    rec.enabled = enabled; rec.updatedAt = nowISO();
    await this.save();
    return clone(rec);
  }
  async testKey(id: string): Promise<KeyRecord> {
    const rec = this.requireData().keys.find((k) => k.id === id);
    if (!rec) throw new Error('密钥不存在');
    try {
      const { status, body } = await fetchKeyInfo(rec.apiKey);
      applyInfo(rec, status, body);
    } catch (err) {
      rec.checkStatus = 'error';
      rec.lastCheckedAt = nowISO();
      rec.checkMessage = err instanceof DOMException && err.name === 'AbortError' ? '请求超时' : `网络请求失败：${err instanceof Error ? err.message : String(err)}`;
    }
    rec.updatedAt = nowISO();
    await this.save();
    return clone(rec);
  }
  async testKeyValue(apiKey: string): Promise<TestResult> {
    const { status, body } = await fetchKeyInfo(apiKey);
    const fake = blankRecord({ name: '', apiKey, group: '', notes: '', enabled: true });
    return applyInfo(fake, status, body);
  }
  async importKeys(items: ImportItem[]): Promise<ImportOutcome> {
    const data = this.requireData();
    let added = 0, skipped = 0;
    const seen = new Set<string>();
    for (const it of items) {
      const v = it.apiKey.trim();
      if (!v || seen.has(v) || this.isDuplicate(v, null)) { skipped++; continue; }
      seen.add(v);
      data.keys.push(blankRecord(it));
      added++;
    }
    await this.save();
    return { added, skipped };
  }
  async setPassword(currentPassword: string | null, newPassword: string | null): Promise<VaultStatus> {
    const meta = this.readMeta();
    if (!meta) throw new Error('保险库不存在');
    if (meta.mode === 'encrypted') {
      if (!currentPassword) throw new Error('请输入当前密码');
      if (!hasWebCrypto || !meta.salt) throw new Error('当前环境不支持加密');
      const candidate = await deriveKey(currentPassword, b64ToBytes(meta.salt));
      const raw = localStorage.getItem(LS_VAULT);
      try {
        const packed = JSON.parse(raw!) as { iv: string; cipher: string };
        await window.crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: b64ToBytes(packed.iv) as BufferSource }, candidate, b64ToBytes(packed.cipher) as BufferSource,
        );
      } catch { throw new Error('当前密码不正确'); }
    }
    if (!newPassword) {
      this.vaultKey = null;
      this.meta = { mode: 'plain', createdAt: meta.createdAt };
    } else {
      if (newPassword.length < 8) throw new Error('新密码至少需要 8 位');
      if (!hasWebCrypto) throw new Error('当前环境不支持加密，请通过 localhost 或 https 打开');
      const salt = window.crypto.getRandomValues(new Uint8Array(16));
      this.vaultKey = await deriveKey(newPassword, salt);
      this.meta = { mode: 'encrypted', salt: bytesToB64(salt), createdAt: meta.createdAt };
    }
    localStorage.setItem(LS_META, JSON.stringify(this.meta));
    await this.save();
    return this.statusNow();
  }

  pickTextFile(): Promise<string | null> {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,.env,.txt,text/plain,application/json';
      input.style.display = 'none';
      const cleanup = () => input.remove();
      input.addEventListener('change', async () => {
        const f = input.files?.[0];
        cleanup();
        resolve(f ? await f.text() : null);
      });
      input.addEventListener('cancel', () => { cleanup(); resolve(null); });
      document.body.appendChild(input);
      input.click();
    });
  }

  async saveTextFile(defaultName: string, content: string): Promise<boolean> {
    const blob = new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = defaultName;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return true;
  }
}
