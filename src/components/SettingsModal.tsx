import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import Modal from './Modal';
import type { VaultMode } from '../types';

interface Props {
  mode: VaultMode;
  autoLockMinutes: number;
  keyCount: number;
  onClose(): void;
  onUpdateAutoLock(minutes: number): Promise<void>;
  onSetPassword(current: string | null, next: string | null): Promise<void>;
  onRemovePassword(current: string | null): Promise<void>;
  onReset(): Promise<void>;
}

interface Feedback { kind: 'ok' | 'err'; text: string }

export default function SettingsModal(p: Props) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [autoLock, setAutoLock] = useState(String(p.autoLockMinutes));
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const isPlain = p.mode === 'plain';

  useEffect(() => {
    setCurrent(''); setNext(''); setConfirm('');
    setAutoLock(String(p.autoLockMinutes));
    setFeedback(null);
  }, [p.autoLockMinutes]);

  async function run(fn: () => Promise<void>, okText: string) {
    setFeedback(null);
    try {
      await fn();
      setFeedback({ kind: 'ok', text: okText });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  }

  return (
    <Modal title="设置" onClose={p.onClose}>
      <section className="settings-section">
        <h3>主密码</h3>
        <p className="settings-desc">
          {isPlain ? '当前为明文存储。设置主密码后将切换为加密保险库。' : '修改后需要用新密码重新解锁。'}
        </p>
        {!isPlain && (
          <label className="field">
            <span>当前密码</span>
            <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
          </label>
        )}
        <div className="field-row">
          <label className="field">
            <span>新密码</span>
            <input type="password" value={next} onChange={(e) => setNext(e.target.value)}
              autoComplete="new-password" placeholder="至少 8 位" />
          </label>
          <label className="field">
            <span>确认新密码</span>
            <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
          </label>
        </div>
        <button className="btn btn-secondary" type="button" onClick={() => run(async () => {
          if (next.length < 8) throw new Error('新密码至少需要 8 位。');
          if (next !== confirm) throw new Error('两次输入的新密码不一致。');
          if (!isPlain && !current) throw new Error('请输入当前密码。');
          await p.onSetPassword(isPlain ? null : current, next);
          setCurrent(''); setNext(''); setConfirm('');
        }, isPlain ? '已切换为加密存储。之后打开将需要输入主密码。' : '主密码已更新。')}>
          {isPlain ? '设置密码并加密' : '更新密码'}
        </button>
        {!isPlain && (
          <div style={{ marginTop: 10 }}>
            <button className="btn btn-danger-ghost" type="button" onClick={() => run(async () => {
              if (!current) throw new Error('请输入当前密码后，再移除密码。');
              await p.onRemovePassword(current);
            }, '已切换为明文存储。')}>
              移除密码，切换为明文存储
            </button>
          </div>
        )}
      </section>

      <section className="settings-section">
        <h3>自动锁定</h3>
        <label className="field">
          <span>无操作多久后自动锁定{isPlain ? '（明文模式下不可用）' : ''}</span>
          <select className="select full" value={autoLock} disabled={isPlain}
            onChange={(e) => {
              setAutoLock(e.target.value);
              run(() => p.onUpdateAutoLock(Number(e.target.value)), '自动锁定设置已保存。');
            }}>
            <option value="0">永不（仅手动锁定）</option>
            <option value="5">5 分钟</option>
            <option value="15">15 分钟</option>
            <option value="30">30 分钟</option>
            <option value="60">60 分钟</option>
          </select>
        </label>
      </section>

      <section className="settings-section">
        <h3>关于 OpenRouter 密钥</h3>
        <p className="settings-desc">
          在 OpenRouter 创建普通 Key 用于调用模型；若需为团队分发，请使用带额度与模型白名单的{' '}
          <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noreferrer">Provisioning Key</a>{' '}
          通过 API 签发子 Key。本管理器存储的是调用密钥本身，请勿写入公开仓库。
        </p>
      </section>

      <section className="settings-section danger-zone">
        <h3>危险操作</h3>
        <p className="settings-desc">清空将删除本机保险库中的全部 {p.keyCount} 个密钥。建议先导出加密备份。</p>
        <button className="btn btn-danger" type="button" onClick={() => { p.onReset().catch(() => {}); }}>
          <Trash2 /> 清空全部数据
        </button>
      </section>

      {feedback && <p className={'form-feedback ' + feedback.kind}>{feedback.text}</p>}
    </Modal>
  );
}
