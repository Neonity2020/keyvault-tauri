import { AlertTriangle, Check, Copy, Eye, EyeOff, Pencil, RefreshCw, Trash2, X, Zap } from 'lucide-react';
import type { KeyRecord } from '../types';
import { avatarColor, avatarText, fmtDate, fmtRelative, fmtUSD, maskKey } from '../lib/utils';

interface KeyCardProps {
  rec: KeyRecord;
  revealed: boolean;
  testing: boolean;
  onReveal(id: string): void;
  onCopy(id: string): void;
  onCopyEnv(id: string): void;
  onEdit(id: string): void;
  onTest(id: string): void;
  onDuplicate(id: string): void;
  onDelete(id: string): void;
  onToggle(id: string, enabled: boolean): void;
}

function CheckPill({ rec, testing }: { rec: KeyRecord; testing: boolean }) {
  if (testing) return <span className="check-pill info"><RefreshCw className="spin" />检测中…</span>;
  if (rec.checkStatus === 'ok') return <span className="check-pill ok"><Check />有效</span>;
  if (rec.checkStatus === 'invalid') return <span className="check-pill bad"><X />无效</span>;
  if (rec.checkStatus === 'error') return <span className="check-pill warn"><AlertTriangle />检测失败</span>;
  return <span className="check-pill idle">未检测</span>;
}

function UsageBlock({ rec }: { rec: KeyRecord }) {
  if (typeof rec.usage !== 'number' && rec.limit == null) return null;
  let pct: number | null = null;
  let cls = '';
  if (typeof rec.limit === 'number' && rec.limit > 0 && typeof rec.usage === 'number') {
    pct = Math.min(100, Math.round((rec.usage / rec.limit) * 100));
    cls = pct >= 90 ? ' crit' : pct >= 70 ? ' high' : '';
  }
  const parts: string[] = [];
  if (typeof rec.usage === 'number') parts.push(`用量 ${fmtUSD(rec.usage)}`);
  if (typeof rec.limit === 'number') parts.push(`上限 ${fmtUSD(rec.limit)}`);
  else if (rec.isFreeTier) parts.push('免费额度');
  if (typeof rec.limitRemaining === 'number') parts.push(`剩余 ${fmtUSD(rec.limitRemaining)}`);
  return (
    <div className="usage-row">
      {pct != null && (
        <div className="usage-bar"><div className={'usage-fill' + cls} style={{ width: pag(pct) }} /></div>
      )}
      <div className="usage-text">{parts.join(' · ')}{pct != null ? `（${pct}%）` : ''}</div>
    </div>
  );
}
const pag = (n: number) => `${n}%`;

export default function KeyCard(p: KeyCardProps) {
  const { rec, revealed, testing } = p;
  const dotCls = rec.checkStatus === 'ok' ? 'ok' : rec.checkStatus === 'invalid' ? 'bad' : '';
  return (
    <li className={'key-card' + (rec.enabled ? '' : ' disabled')}>
      <div className="key-card-top">
        <span className="avatar" style={{ background: avatarColor(rec.name || rec.id) }}>{avatarText(rec.name)}</span>
        <div className="key-title">
          <div className="key-name-row">
            <span className={'status-dot ' + dotCls} />
            <span className="key-name">{rec.name}</span>
            <CheckPill rec={rec} testing={testing} />
          </div>
          <div className="key-sub">
            {rec.group && <span className="tag-pill">{rec.group}</span>}
            <span>{rec.enabled ? '已启用' : '已停用'}</span>
            {rec.label && <span>· OpenRouter 标签「{rec.label}」</span>}
          </div>
        </div>
      </div>

      <div className="key-value-row">
        <code className={'key-value' + (revealed ? ' revealed' : '')}>
          {revealed ? rec.apiKey : maskKey(rec.apiKey)}
        </code>
        <button className="icon-btn" type="button" onClick={() => p.onReveal(rec.id)}
          title={revealed ? '隐藏' : '显示完整密钥'} aria-label="显示或隐藏密钥">
          {revealed ? <EyeOff /> : <Eye />}
        </button>
        <button className="icon-btn" type="button" onClick={() => p.onCopy(rec.id)} title="复制完整密钥" aria-label="复制密钥">
          <Copy />
        </button>
      </div>

      {rec.notes && <p className="key-notes">{rec.notes}</p>}
      <UsageBlock rec={rec} />

      <div className="key-meta">
        <span>创建于 {fmtDate(rec.createdAt)}</span>
        <span>更新于 {fmtDate(rec.updatedAt)}</span>
        {rec.lastCheckedAt && <span>上次检测：{fmtRelative(rec.lastCheckedAt)}</span>}
        {rec.checkMessage && rec.checkStatus !== 'ok' && <span>{rec.checkMessage}</span>}
      </div>

      <div className="card-actions">
        <button className="btn btn-secondary btn-sm" type="button" onClick={() => p.onTest(rec.id)} disabled={testing}>
          <Zap /> 测试连接
        </button>
        <button className="btn btn-secondary btn-sm" type="button" onClick={() => p.onCopy(rec.id)}>
          <Copy /> 复制 Key
        </button>
        <button className="btn btn-ghost btn-sm" type="button" onClick={() => p.onCopyEnv(rec.id)}>复制为 .env</button>
        <button className="btn btn-ghost btn-sm" type="button" onClick={() => p.onEdit(rec.id)}>
          <Pencil /> 编辑
        </button>
        <button className="btn btn-ghost btn-sm" type="button" onClick={() => p.onDuplicate(rec.id)}>复制一份</button>
        <button className="btn btn-danger-ghost btn-sm" type="button" onClick={() => p.onDelete(rec.id)}>
          <Trash2 /> 删除
        </button>
        <button className="switch" type="button" role="switch" aria-checked={rec.enabled}
          onClick={() => p.onToggle(rec.id, !rec.enabled)} title="启用/停用" aria-label="启用或停用">
          <span className="switch-dot" />
        </button>
      </div>
    </li>
  );
}
