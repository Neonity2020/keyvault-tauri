import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { KeyRound, Lock, LockOpen } from 'lucide-react';
import { hasWebCrypto } from '../lib/importExport';

interface GateProps {
  variant: 'setup' | 'lock';
  /** Handlers throw Error with a user-facing message on failure. */
  onCreate(password: string): Promise<void>;
  onCreatePlain(): Promise<void>;
  onUnlock(password: string): Promise<void>;
  onReset(): Promise<void>;
}

export default function Gate({ variant, onCreate, onCreatePlain, onUnlock, onReset }: GateProps) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setPassword(''); setConfirm(''); setError(''); setBusy(false);
  }, [variant]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (variant === 'setup') {
      if (password.length < 8) { setError('主密码至少需要 8 位。建议使用一句好记的长短语。'); return; }
      if (password !== confirm) { setError('两次输入的密码不一致。'); return; }
      if (!hasWebCrypto) { setError('当前运行环境不支持加密派生密钥，请在 Tauri 桌面端或 localhost/https 下打开。'); return; }
    }
    setBusy(true);
    try {
      if (variant === 'setup') await onCreate(password);
      else await onUnlock(password);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (variant === 'setup') {
    return (
      <section className="gate-wrap">
        <div className="gate-card">
          <div className="brand-lockup">
            <span className="brand-mark"><KeyRound /></span>
            <div>
              <h1>KeyVault</h1>
              <p>OpenRouter API Key 本地管理器</p>
            </div>
          </div>

          <h2 className="gate-title">创建你的本地保险库</h2>
          <p className="gate-sub">
            所有密钥只存储在这台设备的应用数据目录中，由 Rust 后端负责加密与读写，不经过任何第三方服务器。
          </p>

          <form onSubmit={handleSubmit} autoComplete="off">
            <label className="field">
              <span>主密码</span>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                placeholder="至少 8 位，建议长一点的短语" autoComplete="new-password" required />
            </label>
            <label className="field">
              <span>确认主密码</span>
              <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
                placeholder="再输入一次" autoComplete="new-password" required />
            </label>
            {error && <p className="form-error">{error}</p>}
            <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
              <Lock />{busy ? '正在派生密钥（PBKDF2）…' : '创建加密保险库并进入'}
            </button>
            <p className="field-hint">密码<strong>无法找回</strong>——忘记密码后只能清空重来。请另行妥善保管，并定期导出加密备份。</p>
          </form>

          <div className="gate-divider"><span>或者</span></div>
          <button className="btn btn-ghost btn-block" type="button"
            onClick={() => { onCreatePlain().catch((err) => setError(err instanceof Error ? err.message : String(err))); }}>
            跳过密码，明文保存在本机
          </button>
          <p className="field-hint center">方便优先：任何能打开此设备应用数据的人都可能读到密钥，请自行权衡。</p>
        </div>
      </section>
    );
  }

  return (
    <section className="gate-wrap">
      <div className="gate-card">
        <div className="brand-lockup">
          <span className="brand-mark"><Lock /></span>
          <div>
            <h1>KeyVault 已锁定</h1>
            <p>输入主密码解锁你的密钥库</p>
          </div>
        </div>
        <form onSubmit={handleSubmit} autoComplete="off">
          <label className="field">
            <span>主密码</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
              placeholder="输入主密码" autoComplete="current-password" required autoFocus />
          </label>
          {error && <p className="form-error">{error}</p>}
          <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
            <LockOpen />{busy ? '正在解锁…' : '解锁'}
          </button>
        </form>
        <div className="gate-divider"><span>忘记密码？</span></div>
        <button className="btn btn-danger-ghost btn-block" type="button"
          onClick={() => { onReset().catch(() => {}); }}>
          清空保险库，重新开始
        </button>
        <p className="field-hint center">清空将删除本机保存的全部密钥，无法恢复（此前导出的备份文件不受影响）。</p>
      </div>
    </section>
  );
}
