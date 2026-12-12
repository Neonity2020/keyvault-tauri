import type { RefObject } from 'react';
import { Search, Zap } from 'lucide-react';
import type { KeyRecord } from '../types';

export type SortKey = 'created-desc' | 'name-asc' | 'usage-desc' | 'checked-desc';

interface ToolbarProps {
  search: string;
  onSearch(v: string): void;
  sort: SortKey;
  onSort(v: SortKey): void;
  onTestAll(): void;
  testingAll: boolean;
  searchRef: RefObject<HTMLInputElement | null>;
  keys: KeyRecord[];
  filter: string;
  onFilter(v: string): void;
  tags: string[];
}

export default function Toolbar(p: ToolbarProps) {
  const counts: Record<string, number> = {};
  p.keys.forEach((k) => { if (k.group) counts[k.group] = (counts[k.group] || 0) + 1; });
  const defs = [
    { id: '__all', label: '全部', count: p.keys.length },
    { id: '__enabled', label: '已启用', count: p.keys.filter((k) => k.enabled).length },
    { id: '__disabled', label: '已停用', count: p.keys.filter((k) => !k.enabled).length },
    ...p.tags.map((t) => ({ id: 'tag:' + t, label: t, count: counts[t] || 0 })),
  ];
  return (
    <>
      <section className="toolbar">
        <div className="search-box">
          <Search />
          <input ref={p.searchRef} type="search" value={p.search} onChange={(e) => p.onSearch(e.target.value)}
            placeholder="搜索名称、分组、备注，或粘贴密钥尾号…（Ctrl + K）" aria-label="搜索密钥" />
        </div>
        <select className="select" value={p.sort} onChange={(e) => p.onSort(e.target.value as SortKey)} aria-label="排序方式">
          <option value="created-desc">最近创建</option>
          <option value="name-asc">名称 A–Z</option>
          <option value="usage-desc">用量从高到低</option>
          <option value="checked-desc">最近检测</option>
        </select>
        <button className="btn btn-secondary" type="button" onClick={p.onTestAll} disabled={p.testingAll}>
          <Zap />{p.testingAll ? '检测中…' : '测试全部已启用'}
        </button>
      </section>
      <div className="chips" role="tablist" aria-label="筛选">
        {defs.map((d) => (
          <button key={d.id} type="button" className={'chip' + (p.filter === d.id ? ' active' : '')}
            onClick={() => p.onFilter(d.id)}>
            {d.label}<span className="count">{d.count}</span>
          </button>
        ))}
      </div>
    </>
  );
}
