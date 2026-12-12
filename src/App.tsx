import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, Download, Settings as Gear, KeyRound, Lock, Moon, Plus, Sun, Upload, X,
} from 'lucide-react';
import Gate from './components/Gate';
import StatsBar from './components/StatsBar';
import Toolbar from './components/Toolbar';
import type { SortKey } from './components/Toolbar';
import KeyCard from './components/KeyCard';
// Lazy: the AI SDK + markdown bundle chunk only loads on first visit to the chat tab.
const ChatBot = lazy(() => import('./components/ChatBot'));
import KeyEditorModal from './components/KeyEditorModal';
import ImportModal from './components/ImportModal';
import ExportModal from './components/ExportModal';
import SettingsModal from './components/SettingsModal';
import ConfirmModal from './components/ConfirmModal';
import type { ConfirmState } from './components/ConfirmModal';
import { vaultAdapter } from './lib/api';
import { encryptExport, toPlainExport } from './lib/importExport';
import { copyText, sleep, stamp } from './lib/utils';
import type { ImportItem, KeyInput, KeyRecord, VaultMode, VaultSettings } from './types';

type GateState = 'setup' | 'lock' | 'app';
interface Toast { id: number; msg: string; kind: 'ok' | 'error' }

let toastSeq = 0;

export default function App() {
  const [loading, setLoading] = useState(true);
  const [gate, setGate] = useState<GateState>('setup');
  const [view, setView] = useState<'keys' | 'chat'>('keys');
  const [chatVisited, setChatVisited] = useState(false);
  const [mode, setMode] = useState<VaultMode>('encrypted');
  const [keys, setKeys] = useState<KeyRecord[]>([]);
  const [settings, setSettings] = useState<VaultSettings>({ autoLockMinutes: 0 });
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortKey>('created-desc');
  const [filter, setFilter] = useState('__all');
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [testingIds, setTestingIds] = useState<Set<string>>(new Set());
  const [testingAll, setTestingAll] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const confirmResolveRef = useRef<((v: boolean) => void) | null>(null);
  const revealTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const autoLockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const isPlain = mode === 'plain';

  const toast = useCallback((msg: string, kind: 'ok' | 'error' = 'ok') => {
    const id = ++toastSeq;
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 2800);
  }, []);

  const toastError = useCallback((err: unknown) => {
    toast(err instanceof Error ? err.message : String(err), 'error');
  }, [toast]);

  const askConfirm = useCallback((title: string, message: string, okLabel = '确认'): Promise<boolean> => {
    return new Promise((resolve) => {
      confirmResolveRef.current = resolve;
      setConfirmState({ title, message, okLabel });
    });
  }, []);
  const settleConfirm = useCallback((v: boolean) => {
    setConfirmState(null);
    const r = confirmResolveRef.current;
    confirmResolveRef.current = null;
    r?.(v);
  }, []);

  const refreshKeys = useCallback(async () => {
    const [list, s] = await Promise.all([vaultAdapter.listKeys(), vaultAdapter.getSettings()]);
    setKeys(list);
    setSettings(s);
  }, []);

  const enterApp = useCallback(async (m: VaultMode) => {
    setMode(m);
    await refreshKeys();
    setGate('app');
  }, [refreshKeys]);

  /* ---------- init ---------- */
  useEffect(() => {
    (async () => {
      try {
        const st = await vaultAdapter.status();
        if (!st.exists) {
          setGate('setup');
        } else if (st.mode === 'plain') {
          await vaultAdapter.unlock('');
          await enterApp('plain');
        } else {
          setMode('encrypted');
          setGate('lock');
        }
      } catch {
        setGate('setup');
      } finally {
        setLoading(false);
      }
    })();
  }, [enterApp]);

  /* ---------- theme ---------- */
  useEffect(() => {
    const saved = (() => { try { return localStorage.getItem('orkm:v1:theme'); } catch { return null; } })();
    const initial = saved === 'dark' || saved === 'light'
      ? saved
      : (saved === null && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    setTheme(initial);
    document.documentElement.setAttribute('data-theme', initial);
  }, []);
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('orkm:v1:theme', next); } catch { /* ignore */ }
  };

  /* ---------- auto-lock ---------- */
  const armAutoLock = useCallback(() => {
    if (autoLockTimerRef.current) { clearTimeout(autoLockTimerRef.current); autoLockTimerRef.current = null; }
    if (gate !== 'app' || isPlain) return;
    const mins = settings.autoLockMinutes || 0;
    if (!mins) return;
    autoLockTimerRef.current = setTimeout(() => { void doLock(); }, mins * 60000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gate, isPlain, settings.autoLockMinutes]);

  useEffect(() => {
    armAutoLock();
    if (gate !== 'app') return;
    const reset = () => armAutoLock();
    const opts: AddEventListenerOptions = { passive: true };
    document.addEventListener('click', reset, opts);
    document.addEventListener('keydown', reset, opts);
    return () => {
      document.removeEventListener('click', reset);
      document.removeEventListener('keydown', reset);
    };
  }, [gate, armAutoLock]);

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (gate === 'app' && view === 'keys') searchRef.current?.focus();
      } else if (e.key === 'Escape') {
        if (confirmResolveRef.current) settleConfirm(false);
        else { setEditorOpen(false); setImportOpen(false); setExportOpen(false); setSettingsOpen(false); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [gate, view, settleConfirm]);

  /* ---------- gate actions ---------- */
  const doCreate = useCallback(async (password: string) => {
    const st = await vaultAdapter.createVault(password);
    await enterApp(st.mode ?? 'encrypted');
    toast('保险库已创建');
    setTimeout(() => { setEditingId(null); setEditorOpen(true); }, 350);
  }, [enterApp, toast]);

  const doCreatePlain = useCallback(async () => {
    const ok = await askConfirm('使用明文模式', '将不设密码，密钥以明文形式保存在本机。任何能打开此设备应用数据的人都可能读取它们。仅建议在个人专属设备、且你清楚风险时使用。确定继续？', '使用明文模式');
    if (!ok) return;
    const st = await vaultAdapter.createVault(null);
    await enterApp(st.mode ?? 'plain');
    toast('已进入（明文模式）');
    setTimeout(() => { setEditingId(null); setEditorOpen(true); }, 350);
  }, [askConfirm, enterApp, toast]);

  const doUnlock = useCallback(async (password: string) => {
    const st = await vaultAdapter.unlock(password);
    await enterApp(st.mode ?? 'encrypted');
  }, [enterApp]);

  const doLock = useCallback(async () => {
    if (autoLockTimerRef.current) { clearTimeout(autoLockTimerRef.current); autoLockTimerRef.current = null; }
    revealTimersRef.current.forEach((t) => clearTimeout(t));
    revealTimersRef.current.clear();
    await vaultAdapter.lock().catch(() => {});
    setView('keys');
    setKeys([]);
    setRevealed(new Set());
    setGate('lock');
  }, []);

  const doReset = useCallback(async () => {
    const first = await askConfirm('清空全部数据', '此操作将永久删除本机保险库中的全部密钥，无法恢复。建议先导出加密备份。确定要继续吗？', '继续清空');
    if (!first) return;
    const second = await askConfirm('再次确认清空', '真的要清空全部数据并重新开始吗？删除后无法找回任何已保存的密钥。', '确认清空');
    if (!second) return;
    await vaultAdapter.destroyVault().catch(() => {});
    setKeys([]);
    setMode('encrypted');
    setGate('setup');
    toast('保险库已清空');
  }, [askConfirm, toast]);

  /* ---------- filtering ---------- */
  const tags = useMemo(() => {
    return [...new Set(keys.map((k) => (k.group || '').trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }, [keys]);

  const visibleKeys = useMemo(() => {
    let list = [...keys];
    if (filter === '__enabled') list = list.filter((k) => k.enabled);
    else if (filter === '__disabled') list = list.filter((k) => !k.enabled);
    else if (filter.startsWith('tag:')) list = list.filter((k) => (k.group || '').trim() === filter.slice(4));
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((k) =>
        k.name.toLowerCase().includes(q) || k.group.toLowerCase().includes(q) ||
        k.notes.toLowerCase().includes(q) || k.apiKey.toLowerCase().includes(q));
    }
    list.sort((a, b) => {
      if (sort === 'name-asc') return a.name.localeCompare(b.name, 'zh-CN');
      if (sort === 'usage-desc') return (b.usage ?? -1) - (a.usage ?? -1);
      if (sort === 'checked-desc') return new Date(b.lastCheckedAt ?? 0).getTime() - new Date(a.lastCheckedAt ?? 0).getTime();
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
    return list;
  }, [keys, filter, search, sort]);

  const editingRecord = useMemo(
    () => (editingId ? keys.find((k) => k.id === editingId) ?? null : null),
    [editingId, keys],
  );

  /* ---------- key actions ---------- */
  const toggleReveal = (id: string) => {
    setRevealed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        const t = revealTimersRef.current.get(id);
        if (t) clearTimeout(t);
        revealTimersRef.current.delete(id);
      } else {
        next.add(id);
        const old = revealTimersRef.current.get(id);
        if (old) clearTimeout(old);
        revealTimersRef.current.set(id, setTimeout(() => {
          setRevealed((s) => { const n = new Set(s); n.delete(id); return n; });
          revealTimersRef.current.delete(id);
        }, 10000));
      }
      return next;
    });
  };

  const handleSave = async (input: KeyInput) => {
    if (editingId) await vaultAdapter.updateKey(editingId, input);
    else await vaultAdapter.addKey(input);
    await refreshKeys();
    toast(editingId ? '已保存修改' : '密钥已保存在本地');
  };

  const handleDelete = async (id: string) => {
    const rec = keys.find((k) => k.id === id);
    if (!rec) return;
    const ok = await askConfirm('删除密钥', `确定要删除「${rec.name}」吗？本地保存的该密钥将永久移除，无法恢复。`, '删除');
    if (!ok) return;
    try {
      await vaultAdapter.deleteKey(id);
      await refreshKeys();
      toast('密钥已删除');
    } catch (err) { toastError(err); }
  };

  const handleToggle = async (id: string, enabled: boolean) => {
    try {
      await vaultAdapter.setEnabled(id, enabled);
      await refreshKeys();
      const rec = keys.find((k) => k.id === id);
      toast(enabled ? `已启用「${rec?.name ?? ''}」` : `已停用「${rec?.name ?? ''}」`);
    } catch (err) { toastError(err); }
  };

  const handleDuplicate = async (id: string) => {
    try {
      await vaultAdapter.duplicateKey(id);
      await refreshKeys();
      toast('已创建副本');
    } catch (err) { toastError(err); }
  };

  const handleTest = async (id: string) => {
    setTestingIds((s) => new Set(s).add(id));
    try {
      const rec = await vaultAdapter.testKey(id);
      await refreshKeys();
      toast(`${rec.name}：${rec.checkMessage || (rec.checkStatus === 'ok' ? '密钥有效' : '')}`,
        rec.checkStatus === 'ok' ? 'ok' : 'error');
    } catch (err) { toastError(err); }
    finally {
      setTestingIds((s) => { const n = new Set(s); n.delete(id); return n; });
    }
  };

  const handleTestAll = async () => {
    const targets = keys.filter((k) => k.enabled);
    if (!targets.length) { toast('没有已启用的密钥可以测试', 'error'); return; }
    setTestingAll(true);
    let ok = 0, bad = 0;
    for (const k of targets) {
      setTestingIds((s) => new Set(s).add(k.id));
      try {
        const rec = await vaultAdapter.testKey(k.id);
        if (rec.checkStatus === 'ok') ok++; else bad++;
      } catch { bad++; }
      setTestingIds((s) => { const n = new Set(s); n.delete(k.id); return n; });
      await sleep(250);
    }
    await refreshKeys();
    setTestingAll(false);
    toast(`检测完成：${ok} 个有效${bad ? `，${bad} 个异常` : ''}`, bad ? 'error' : 'ok');
  };

  const loadDemo = async () => {
    const fake = (hex: string) => 'sk-or-v1-' + hex;
    const items: ImportItem[] = [
      { name: '个人博客（示例）', apiKey: fake('a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7'), group: '个人', notes: '这是虚构示例密钥，不能真实调用。请删除后添加你自己的 Key。', enabled: true },
      { name: '生产环境（示例）', apiKey: fake('00112233445566778899aabbccddeeff00112233445566778899aabbccddee'), group: '工作', notes: '示例数据 · 正式使用前请替换', enabled: true },
      { name: '临时测试（示例）', apiKey: fake('ffeeffeeffeeffeeffeeffeeffeeffeeffeeffeeffeeffeeffeeffeecc'), group: '个人', notes: '用于体验停用状态', enabled: false },
    ];
    try {
      await vaultAdapter.importKeys(items);
      await refreshKeys();
      toast('示例数据已添加，均为虚构密钥');
    } catch (err) { toastError(err); }
  };

  /* ---------- import / export ---------- */
  const handleImport = async (items: ImportItem[]) => {
    const outcome = await vaultAdapter.importKeys(items);
    await refreshKeys();
    if (outcome.added > 0) toast(`成功导入 ${outcome.added} 个密钥`);
    return outcome;
  };

  const handleExportPlain = async () => {
    if (!keys.length) throw new Error('还没有可导出的密钥。');
    const ok = await askConfirm('明文导出确认', '即将保存包含全部明文密钥的 JSON 文件。请仅保存在你自己掌控的位置，切勿上传或转发给他人。确定继续？', '仍然导出');
    if (!ok) throw new Error('已取消明文导出。');
    const saved = await vaultAdapter.saveTextFile(
      `keyvault-openrouter-${stamp()}.json`,
      JSON.stringify(toPlainExport(keys), null, 2),
    );
    if (!saved) throw new Error('已取消保存。');
  };

  const handleExportEncrypted = async (password: string) => {
    if (!keys.length) throw new Error('还没有可导出的密钥。');
    const envelope = await encryptExport(password, JSON.stringify(toPlainExport(keys)));
    const saved = await vaultAdapter.saveTextFile(
      `keyvault-openrouter-encrypted-${stamp()}.json`,
      JSON.stringify(envelope, null, 2),
    );
    if (!saved) throw new Error('已取消保存。');
  };

  const handleCopyEnvAll = async () => {
    const list = keys.filter((k) => k.enabled);
    if (!list.length) throw new Error('没有已启用的密钥可复制。');
    const text = list.map((k) => `# ${k.name}${k.group ? ` [${k.group}]` : ''}\nOPENROUTER_API_KEY=${k.apiKey}`).join('\n\n');
    await copyText(text);
  };

  /* ---------- settings ---------- */
  const handleUpdateAutoLock = async (minutes: number) => {
    await vaultAdapter.updateSettings({ autoLockMinutes: minutes });
    setSettings({ autoLockMinutes: minutes });
  };
  const handleSetPassword = async (current: string | null, next: string | null) => {
    const st = await vaultAdapter.setPassword(current, next);
    setMode(st.mode ?? 'encrypted');
    if (next) toast('密码设置已保存');
  };
  const handleRemovePassword = async (current: string | null) => {
    const ok = await askConfirm('改为明文存储', '确定要移除主密码吗？此后密钥将以明文形式保存在本机，任何能访问应用数据的人都可读取。', '改为明文');
    if (!ok) throw new Error('已取消。');
    const st = await vaultAdapter.setPassword(current, null);
    setMode(st.mode ?? 'plain');
    toast('已切换为明文存储');
  };

  /* ---------- render ---------- */
  if (loading) {
    return (
      <section className="gate-wrap">
        <div className="gate-card" style={{ textAlign: 'center' }}>
          <p style={{ color: 'var(--ink-2)', padding: '18px 0' }}>正在读取保险库…</p>
        </div>
      </section>
    );
  }

  if (gate !== 'app') {
    return (
      <>
        <Gate variant={gate} onCreate={doCreate} onCreatePlain={doCreatePlain} onUnlock={doUnlock} onReset={doReset} />
        {confirmState && <ConfirmModal state={confirmState} onOk={() => settleConfirm(true)} onCancel={() => settleConfirm(false)} />}
        <Toasts toasts={toasts} />
      </>
    );
  }

  const emptyFiltered = keys.length > 0 && visibleKeys.length === 0;

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-lockup small">
            <span className="brand-mark"><KeyRound /></span>
            <div>
              <h1>KeyVault</h1>
              <p>OpenRouter · <span>{vaultAdapter.isTauri ? '桌面端' : '浏览器预览'} · {isPlain ? '本地明文' : '本地加密'}</span></p>
            </div>
          </div>
          <div className="view-tabs" role="tablist" aria-label="视图切换">
            <button type="button" role="tab" aria-selected={view === 'keys'}
              className={'view-tab' + (view === 'keys' ? ' active' : '')} onClick={() => setView('keys')}>
              密钥管理
            </button>
            <button type="button" role="tab" aria-selected={view === 'chat'}
              className={'view-tab' + (view === 'chat' ? ' active' : '')} onClick={() => { setView('chat'); setChatVisited(true); }}>
              Chat 测试
            </button>
          </div>
          <div className="topbar-actions">
            <button className="icon-btn" type="button" onClick={toggleTheme} title="切换深浅色" aria-label="切换深浅色">
              {theme === 'dark' ? <Sun /> : <Moon />}
            </button>
            <button className="btn btn-secondary" type="button" onClick={() => setImportOpen(true)}><Upload /><span className="btn-label">导入</span></button>
            <button className="btn btn-secondary" type="button" onClick={() => setExportOpen(true)}><Download /><span className="btn-label">导出</span></button>
            <button className="btn btn-secondary" type="button" onClick={() => setSettingsOpen(true)}><Gear /><span className="btn-label">设置</span></button>
            {!isPlain && (
              <button className="btn btn-secondary" type="button" onClick={() => void doLock()}><Lock /><span className="btn-label">锁定</span></button>
            )}
            <button className="btn btn-primary" type="button" onClick={() => { setEditingId(null); setEditorOpen(true); }}>
              <Plus /><span className="btn-label">添加密钥</span>
            </button>
          </div>
        </div>
      </header>

      <main className={view === 'chat' ? 'page page-chat' : 'page'}>
        {isPlain && (
          <div className="banner banner-warn">
            <AlertTriangle />
            <div><strong>当前为明文模式。</strong>密钥未加密地保存在本机应用数据中。任何能访问该数据的人都可读取它们。</div>
            <button className="btn btn-secondary btn-sm" type="button" onClick={() => setSettingsOpen(true)}>改为加密</button>
          </div>
        )}

        <div hidden={view !== 'keys'}>
        <StatsBar keys={keys} />
        <Toolbar search={search} onSearch={setSearch} sort={sort} onSort={setSort}
          onTestAll={() => void handleTestAll()} testingAll={testingAll}
          searchRef={searchRef} keys={keys} filter={filter} onFilter={setFilter} tags={tags} />

        {visibleKeys.length > 0 && (
          <ul className="key-list">
            {visibleKeys.map((rec) => (
              <KeyCard key={rec.id} rec={rec} revealed={revealed.has(rec.id)} testing={testingIds.has(rec.id)}
                onReveal={toggleReveal}
                onCopy={(id) => { const r = keys.find((k) => k.id === id); if (r) void copyText(r.apiKey).then(() => toast('已复制完整密钥')); }}
                onCopyEnv={(id) => { const r = keys.find((k) => k.id === id); if (r) void copyText('OPENROUTER_API_KEY=' + r.apiKey).then(() => toast('已复制为 .env 片段')); }}
                onEdit={(id) => { setEditingId(id); setEditorOpen(true); }}
                onTest={(id) => void handleTest(id)}
                onDuplicate={(id) => void handleDuplicate(id)}
                onDelete={(id) => void handleDelete(id)}
                onToggle={(id, en) => void handleToggle(id, en)} />
            ))}
          </ul>
        )}

        {(keys.length === 0 || emptyFiltered) && (
          <div className="empty-state">
            <span className="empty-icon"><KeyRound /></span>
            <h2>{keys.length === 0 ? '还没有任何密钥' : '没有符合条件的密钥'}</h2>
            <p>{keys.length === 0
              ? '添加你的第一个 OpenRouter API Key，保存在本机，随时一键复制到你的应用里。'
              : '试试清除搜索或切换筛选条件。'}</p>
            {keys.length === 0 && (
              <div className="empty-actions">
                <button className="btn btn-primary" type="button" onClick={() => { setEditingId(null); setEditorOpen(true); }}>
                  <Plus /> 添加 OpenRouter 密钥
                </button>
                <button className="btn btn-secondary" type="button" onClick={() => setImportOpen(true)}><Upload /> 从文件 / .env 导入</button>
                <button className="btn btn-ghost" type="button" onClick={() => void loadDemo()}>先看看示例数据</button>
              </div>
            )}
            {keys.length === 0 && (
              <p className="empty-tip">
                还没有 Key？前往 <a href="https://openrouter.ai/keys" target="_blank" rel="noreferrer">openrouter.ai/keys</a> 创建
                （建议开启 provisioning key 限制与额度上限）。
              </p>
            )}
          </div>
        )}

        <footer className="page-foot">
          数据仅保存在本机{vaultAdapter.isTauri ? '的应用数据目录' : '浏览器存储'}中，不经过任何第三方服务器；
          「测试连接」由 Rust 后端直连 OpenRouter 的 <code>/auth/key</code> 接口校验密钥。
          复制并粘贴到代码中时，请不要把真实密钥提交进 Git 仓库。
        </footer>
        </div>
        {chatVisited && (
          <div hidden={view !== 'chat'}>
            <Suspense fallback={<p style={{ color: 'var(--ink-2)', padding: '24px 4px' }}>正在加载 Chat 测试模块…</p>}>
              <ChatBot keys={keys} onGoToKeys={() => setView('keys')} />
            </Suspense>
          </div>
        )}
      </main>

      {editorOpen && (
        <KeyEditorModal
          key={editingId ?? 'new'}
          editing={editorOpen ? editingRecord : null}
          tags={tags}
          onClose={() => { setEditorOpen(false); setEditingId(null); }}
          onSave={handleSave}
          onTestValue={(k) => vaultAdapter.testKeyValue(k)} />
      )}
      {importOpen && (
        <ImportModal onClose={() => setImportOpen(false)} onImport={handleImport} />
      )}
      {exportOpen && (
        <ExportModal enabledCount={keys.filter((k) => k.enabled).length} totalCount={keys.length}
          onClose={() => setExportOpen(false)}
          onExportPlain={handleExportPlain}
          onExportEncrypted={handleExportEncrypted}
          onCopyEnvAll={handleCopyEnvAll} />
      )}
      {settingsOpen && (
        <SettingsModal mode={mode} autoLockMinutes={settings.autoLockMinutes} keyCount={keys.length}
          onClose={() => setSettingsOpen(false)}
          onUpdateAutoLock={handleUpdateAutoLock}
          onSetPassword={handleSetPassword}
          onRemovePassword={handleRemovePassword}
          onReset={doReset} />
      )}
      {confirmState && (
        <ConfirmModal state={confirmState} onOk={() => settleConfirm(true)} onCancel={() => settleConfirm(false)} />
      )}
      <Toasts toasts={toasts} />
    </>
  );
}

function Toasts({ toasts }: { toasts: Toast[] }) {
  if (!toasts.length) return null;
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={'toast' + (t.kind === 'error' ? ' error' : '')}>
          {t.kind === 'error' ? <X /> : <CheckCircle2 />}
          <span>{t.msg}</span>
        </div>
      ))}
    </div>
  );
}
