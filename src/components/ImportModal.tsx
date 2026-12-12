import { useEffect, useState } from 'react';
import { Upload } from 'lucide-react';
import Modal from './Modal';
import type { ImportItem, ImportOutcome } from '../types';
import { vaultAdapter } from '../lib/api';
import { decryptExport, isEncryptedExport, parseImportText } from '../lib/importExport';
import type { EncryptedExport } from '../lib/importExport';

interface Props {
  onClose(): void;
  onImport(items: ImportItem[]): Promise<ImportOutcome>;
}

interface Feedback { kind: 'ok' | 'err' | 'info'; text: string }

export default function ImportModal({ onClose, onImport }: Props) {
  const [text, setText] = useState('');
  const [fileText, setFileText] = useState('');
  const [fileName, setFileName] = useState('');
  const [password, setPassword] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setText(''); setFileText(''); setFileName(''); setPassword('');
    setNeedsPassword(false); setFeedback(null); setBusy(false);
  }, []);

  function detectEncrypted(raw: string): EncryptedExport | null {
    try {
      const p: unknown = JSON.parse(raw);
      return isEncryptedExport(p) ? p : null;
    } catch { return null; }
  }

  async function pickFile() {
    setFeedback(null);
    try {
      const content = await vaultAdapter.pickTextFile();
      if (content == null) return;
      setFileText(content);
      setFileName(vaultAdapter.isTauri ? '所选文件' : '所选文件');
      const enc = detectEncrypted(content);
      setNeedsPassword(!!enc);
      setFeedback({
        kind: 'info',
        text: enc ? '已读取加密备份文件，请输入导出时的密码后点击导入。' : '文件已读取，点击「导入」确认添加。',
      });
    } catch (err) {
      setFeedback({ kind: 'err', text: `无法读取文件：${err instanceof Error ? err.message : String(err)}` });
    }
  }

  async function doImport() {
    const raw = (fileText || text).trim();
    if (!raw) { setFeedback({ kind: 'err', text: '请先选择文件，或粘贴要导入的 JSON / .env 文本。' }); return; }
    setBusy(true);
    try {
      let plain = raw;
      const enc = detectEncrypted(raw);
      if (enc) {
        setNeedsPassword(true);
        if (!password) {
          setFeedback({ kind: 'info', text: '这是一份加密备份，请输入导出时设置的密码后再次点击导入。' });
          return;
        }
        try {
          plain = await decryptExport(password, enc);
        } catch {
          setFeedback({ kind: 'err', text: '密码不正确，或备份文件已损坏，无法解密。' });
          return;
        }
      }
      const items = parseImportText(plain);
      if (!items || !items.length) {
        setFeedback({ kind: 'err', text: '未识别到可导入的密钥。请检查格式：KeyVault JSON、普通 JSON 数组，或包含 OPENROUTER_API_KEY=… 的 .env。' });
        return;
      }
      const outcome = await onImport(items);
      setFeedback({
        kind: 'ok',
        text: `导入完成：新增 ${outcome.added} 个${outcome.skipped ? `，跳过 ${outcome.skipped} 个重复` : ''}。`,
      });
      if (outcome.added > 0) setTimeout(onClose, 1000);
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="导入密钥" onClose={onClose}>
      <p className="modal-intro">
        支持三种来源：KeyVault 导出的 JSON（明文或加密）、单个 / 数组 JSON、以及 <code>.env</code> 文本
        （自动识别 <code>OPENROUTER_API_KEY=…</code>）。重复的 Key 会自动跳过。
      </p>
      <div className="dropzone" role="button" tabIndex={0} onClick={pickFile}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickFile(); } }}>
        <Upload />
        <span>{fileName ? '已选择文件，点击可重新选择' : '点击选择备份文件 / .env 文件'}</span>
      </div>
      <label className="field">
        <span>或粘贴文本（JSON / .env）</span>
        <textarea value={text} rows={5} spellCheck={false}
          placeholder="OPENROUTER_API_KEY=sk-or-v1-..."
          onChange={(e) => {
            setText(e.target.value);
            setFileText('');
            setNeedsPassword(!!detectEncrypted(e.target.value.trim()));
          }} />
      </label>
      {needsPassword && (
        <label className="field">
          <span>加密备份的密码</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
            placeholder="该备份文件导出的密码" autoComplete="off" />
        </label>
      )}
      {feedback && <p className={'form-feedback ' + feedback.kind}>{feedback.text}</p>}
      <div className="modal-foot">
        <button className="btn btn-ghost" type="button" onClick={onClose}>取消</button>
        <button className="btn btn-primary" type="button" onClick={doImport} disabled={busy}>
          {busy ? '导入中…' : '导入'}
        </button>
      </div>
    </Modal>
  );
}
