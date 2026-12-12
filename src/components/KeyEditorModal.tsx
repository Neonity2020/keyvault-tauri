import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, Eye, EyeOff, RefreshCw, Zap } from 'lucide-react';
import Modal from './Modal';
import type { KeyInput, KeyRecord, TestResult } from '../types';
import { fmtUSD } from '../lib/utils';

interface Props {
  editing: KeyRecord | null; // null = creating new
  tags: string[];
  onClose(): void;
  onSave(input: KeyInput): Promise<void>;
  onTestValue(apiKey: string): Promise<TestResult>;
}

interface TestUi { kind: 'ok' | 'err' | 'info'; text: string }

export default function KeyEditorModal({ editing, tags, onClose, onSave, onTestValue }: Props) {
  const [name, setName] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [group, setGroup] = useState('');
  const [notes, setNotes] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [testUi, setTestUi] = useState<TestUi | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(editing?.name ?? '');
    setApiKey(editing?.apiKey ?? '');
    setGroup(editing?.group ?? '');
    setNotes(editing?.notes ?? '');
    setEnabled(editing ? !!editing.enabled : true);
    setShowKey(false);
    setTestUi(null);
  }, [editing]);

  const hint = useMemo(() => {
    const v = apiKey.trim();
    if (!v) return null;
    if (v.startsWith('sk-or-v1-')) return { text: `看起来是 OpenRouter 密钥格式（sk-or-v1-…），共 ${v.length} 个字符。`, warn: false };
    return { text: '注意：该值不像 OpenRouter 密钥（通常以 sk-or-v1- 开头）。仍可保存，但调用 OpenRouter 时可能无效。', warn: true };
  }, [apiKey]);

  async function handleTest() {
    const v = apiKey.trim();
    if (!v) { setTestUi({ kind: 'err', text: '请先粘贴 API Key' }); return; }
    setTesting(true);
    setTestUi({ kind: 'info', text: '正在向 OpenRouter 发起校验请求…' });
    try {
      const r = await onTestValue(v);
      let text = r.message;
      if (r.ok) {
        const parts: string[] = [];
        if (r.label) parts.push(`标签：${r.label}`);
        if (typeof r.usage === 'number') parts.push(`用量 ${fmtUSD(r.usage)}`);
        if (typeof r.limit === 'number') parts.push(`上限 ${fmtUSD(r.limit)}`);
        else if (r.isFreeTier) parts.push('免费额度');
        if (parts.length) text += ' · ' + parts.join(' · ');
      }
      setTestUi({ kind: r.ok ? 'ok' : 'err', text });
    } catch (err) {
      setTestUi({ kind: 'err', text: `请求失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setTesting(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || !apiKey.trim()) return;
    setSaving(true);
    try {
      await onSave({ name: name.trim(), apiKey: apiKey.trim(), group, notes, enabled });
      onClose();
    } catch (err) {
      setTestUi({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={editing ? '编辑密钥' : '添加密钥'} onClose={onClose}>
      <form onSubmit={handleSubmit} autoComplete="off">
        <label className="field">
          <span>名称 <em>*</em></span>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)}
            placeholder="例如：个人项目、生产环境、临时测试" required autoFocus />
        </label>
        <label className="field">
          <span>OpenRouter API Key <em>*</em></span>
          <div className="input-with-btn">
            <input type={showKey ? 'text' : 'password'} value={apiKey} onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-or-v1-…" spellCheck={false} required />
            <button className="icon-btn inside" type="button" onClick={() => setShowKey((s) => !s)}
              aria-label="显示/隐藏密钥">{showKey ? <EyeOff /> : <Eye />}</button>
          </div>
        </label>
        {hint && (
          <p className="field-hint" style={hint.warn ? { color: 'var(--warn)' } : undefined}>{hint.text}</p>
        )}
        <div className="field-row">
          <label className="field">
            <span>分组 / 标签</span>
            <input type="text" value={group} onChange={(e) => setGroup(e.target.value)}
              list="kv-tag-list" placeholder="工作、个人…" />
            <datalist id="kv-tag-list">{tags.map((t) => <option key={t} value={t} />)}</datalist>
          </label>
          <span className="field field-switch">
            <span>启用</span>
            <span className="switch-row">
              <button className="switch" type="button" role="switch" aria-checked={enabled}
                onClick={() => setEnabled((v) => !v)}><span className="switch-dot" /></button>
              <span className="switch-label">{enabled ? '启用' : '停用'}</span>
            </span>
          </span>
        </div>
        <label className="field">
          <span>备注</span>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2}
            placeholder="用途、额度、创建于何处等（可选）" />
        </label>
        {testUi && (
          <div className={'test-result ' + testUi.kind}>
            {testUi.kind === 'ok' ? <CheckCircle2 /> : testUi.kind === 'info' ? <RefreshCw className="spin" /> : <AlertTriangle />}
            <span>{testUi.text}</span>
          </div>
        )}
        <div className="modal-foot">
          <button className="btn btn-secondary" type="button" onClick={handleTest} disabled={testing}>
            <Zap /> 测试此 Key
          </button>
          <span className="spacer" />
          <button className="btn btn-ghost" type="button" onClick={onClose}>取消</button>
          <button className="btn btn-primary" type="submit" disabled={saving}>{saving ? '保存中…' : '保存'}</button>
        </div>
      </form>
    </Modal>
  );
}
