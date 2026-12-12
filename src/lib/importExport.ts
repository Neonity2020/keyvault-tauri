import type { ImportItem, KeyRecord } from '../types';
import { b64ToBytes, bytesToB64, nowISO } from './utils';

const PBKDF2_ITERATIONS = 310_000;
const subtle = typeof window !== 'undefined' ? window.crypto?.subtle : undefined;

export const hasWebCrypto = !!subtle;

export async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  if (!subtle) throw new Error('当前环境不支持 Web Crypto');
  const base = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export interface EncryptedExport {
  type: 'orkm-encrypted-export-v1';
  salt: string;
  iv: string;
  cipher: string;
  exportedAt: string;
}

export async function encryptExport(password: string, plaintext: string): Promise<EncryptedExport> {
  if (!subtle) throw new Error('当前环境不支持 Web Crypto，无法加密导出');
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(password, salt);
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const cipher = await subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, new TextEncoder().encode(plaintext));
  return {
    type: 'orkm-encrypted-export-v1',
    salt: bytesToB64(salt),
    iv: bytesToB64(iv),
    cipher: bytesToB64(new Uint8Array(cipher)),
    exportedAt: nowISO(),
  };
}

export async function decryptExport(password: string, envelope: EncryptedExport): Promise<string> {
  if (!subtle) throw new Error('当前环境不支持 Web Crypto，无法解密导入');
  const key = await deriveKey(password, b64ToBytes(envelope.salt));
  const pt = await subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytes(envelope.iv) as BufferSource },
    key,
    b64ToBytes(envelope.cipher) as BufferSource,
  );
  return new TextDecoder().decode(pt);
}

export function isEncryptedExport(v: unknown): v is EncryptedExport {
  return !!v && typeof v === 'object' && (v as { type?: string }).type === 'orkm-encrypted-export-v1'
    && typeof (v as EncryptedExport).salt === 'string'
    && typeof (v as EncryptedExport).cipher === 'string';
}

export interface PlainExport {
  app: string;
  version: number;
  exportedAt: string;
  keys: Array<Pick<KeyRecord, 'name' | 'apiKey' | 'group' | 'notes' | 'enabled' | 'createdAt'>>;
}

export function toPlainExport(keys: KeyRecord[]): PlainExport {
  return {
    app: 'keyvault-openrouter',
    version: 1,
    exportedAt: nowISO(),
    keys: keys.map((k) => ({
      name: k.name, apiKey: k.apiKey, group: k.group, notes: k.notes, enabled: k.enabled, createdAt: k.createdAt,
    })),
  };
}

export function parseEnvText(text: string): ImportItem[] {
  const out: ImportItem[] = [];
  let pendingName = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#')) {
      const c = line.replace(/^#+\s*/, '');
      if (c && !/^[-=]+$/.test(c)) pendingName = c;
      continue;
    }
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/);
    if (m) {
      let val = m[2].trim().replace(/\s+#.*$/, '');
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
      val = val.trim();
      if (/KEY|TOKEN|SECRET/i.test(m[1]) && val) {
        out.push({ apiKey: val, name: pendingName || m[1], group: '', notes: `从 .env 导入（${m[1]}）`, enabled: true });
        pendingName = '';
      }
    } else if (/^sk-or-/i.test(line)) {
      out.push({ apiKey: line, name: pendingName || '导入的密钥', group: '', notes: '从文本导入', enabled: true });
      pendingName = '';
    }
  }
  return out;
}

function normalizeImportedArray(arr: unknown[]): ImportItem[] {
  const out: ImportItem[] = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const apiKey = String(o.apiKey ?? o.key ?? o.value ?? '').trim();
    if (!apiKey) continue;
    out.push({
      apiKey,
      name: String(o.name ?? o.label ?? '导入的密钥').trim() || '导入的密钥',
      group: String(o.group ?? o.tag ?? '').trim(),
      notes: String(o.notes ?? '').trim(),
      enabled: o.enabled !== false,
    });
  }
  return out;
}

/** Parse JSON (array / {keys} / single) or .env text into import items.
 *  Encrypted exports must be decrypted by the caller first. */
export function parseImportText(text: string): ImportItem[] | null {
  let parsed: unknown = null;
  try { parsed = JSON.parse(text); } catch { parsed = null; }
  if (parsed && typeof parsed === 'object') {
    if (Array.isArray(parsed)) return normalizeImportedArray(parsed);
    const o = parsed as Record<string, unknown>;
    if (Array.isArray(o.keys)) return normalizeImportedArray(o.keys);
    if (o.apiKey || o.key) return normalizeImportedArray([o]);
    return null;
  }
  const env = parseEnvText(text);
  return env.length ? env : null;
}
