import { useState } from 'react';
import { Copy, Download, Lock } from 'lucide-react';
import Modal from './Modal';

interface Props {
  enabledCount: number;
  totalCount: number;
  onClose(): void;
  onExportPlain(): Promise<void>;
  onExportEncrypted(password: string): Promise<void>;
  onCopyEnvAll(): Promise<void>;
}

interface Feedback { kind: 'ok' | 'err' | 'info'; text: string }

export default function ExportModal(p: Props) {
  const [password, setPassword] = useState('');
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>, okText: string) {
    setBusy(true); setFeedback(null);
    try {
      await fn();
      setFeedback({ kind: 'ok', text: okText });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="导出备份" onClose={p.onClose}>
      <p className="modal-intro">
        推荐导出<strong>加密备份</strong>：文件在你的设备上加密后再保存，泄露也难以还原密钥。
        明文导出仅用于迁移到自己掌控的环境，用后请妥善保管。当前共有 {p.totalCount} 个密钥。
      </p>
      <div className="export-options">
        <div className="export-option">
          <div>
            <strong>加密备份（推荐）</strong>
            <p>JSON 文件，AES-GCM + PBKDF2 加密</p>
          </div>
          <div className="pw-fields">
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
              placeholder="导出密码（至少 8 位）" autoComplete="new-password" />
            <button className="btn btn-primary" type="button" disabled={busy}
              onClick={() => run(async () => {
                if (password.length < 8) throw new Error('导出密码至少需要 8 位。');
                await p.onExportEncrypted(password);
                setPassword('');
              }, '加密备份已保存。导入时需要同一个密码，请单独保管好密码。')}>
              <Lock /> 加密导出
            </button>
          </div>
        </div>
        <div className="export-option">
          <div>
            <strong>明文 JSON</strong>
            <p>包含完整密钥，未加密</p>
          </div>
          <button className="btn btn-secondary" type="button" disabled={busy}
            onClick={() => run(p.onExportPlain, '明文备份已保存，请妥善保管。')}>
            <Download /> 明文导出
          </button>
        </div>
        <div className="export-option">
          <div>
            <strong>复制为 .env 片段</strong>
            <p>全部已启用密钥（{p.enabledCount} 个），每行一条</p>
          </div>
          <button className="btn btn-secondary" type="button" disabled={busy}
            onClick={() => run(p.onCopyEnvAll, '已复制到剪贴板。注意同名变量后者覆盖前者，通常单条复制更合适。')}>
            <Copy /> 复制 .env
          </button>
        </div>
      </div>
      {feedback && <p className={'form-feedback ' + feedback.kind}>{feedback.text}</p>}
    </Modal>
  );
}
