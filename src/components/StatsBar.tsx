import type { KeyRecord } from '../types';
import { fmtUSD } from '../lib/utils';

export default function StatsBar({ keys }: { keys: KeyRecord[] }) {
  const enabled = keys.filter((k) => k.enabled);
  const valid = keys.filter((k) => k.checkStatus === 'ok');
  const checked = keys.filter((k) => k.lastCheckedAt).length;
  const totalUsage = keys.reduce((s, k) => s + (typeof k.usage === 'number' ? k.usage : 0), 0);
  return (
    <section className="stats" aria-label="概览">
      <div className="stat-card">
        <span className="stat-label">密钥总数</span>
        <span className="stat-value">{keys.length}</span>
        <span className="stat-sub">{keys.length ? `${enabled.length} 个已启用` : '添加第一个密钥'}</span>
      </div>
      <div className="stat-card">
        <span className="stat-label">已启用</span>
        <span className="stat-value">{enabled.length}</span>
        <span className="stat-sub">{keys.filter((k) => !k.enabled).length} 个已停用</span>
      </div>
      <div className="stat-card">
        <span className="stat-label">验证有效</span>
        <span className="stat-value">{valid.length}</span>
        <span className="stat-sub">{checked ? `已检测 ${checked} / ${keys.length}` : '点「测试连接」后更新'}</span>
      </div>
      <div className="stat-card">
        <span className="stat-label">累计用量（已验证）</span>
        <span className="stat-value">{fmtUSD(totalUsage)}</span>
        <span className="stat-sub">{checked ? '来自已验证密钥' : '来自 OpenRouter（需先测试）'}</span>
      </div>
    </section>
  );
}
