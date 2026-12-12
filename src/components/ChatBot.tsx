import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import {
  AlertTriangle, Bot, Eraser, KeyRound, Loader2, SendHorizonal, Square, User,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { KeyRecord } from '../types';
import { avatarColor, fmtUSD, maskKey, uid } from '../lib/utils';
import {
  DEFAULT_MODEL, DEFAULT_SYSTEM_PROMPT, describeChatError, fetchOpenRouterModels, streamChat,
} from '../lib/chat';
import type { ChatMessage, OpenRouterModel } from '../lib/chat';

interface Props {
  keys: KeyRecord[];
  /** Switch the top-level view back to the keys page. */
  onGoToKeys(): void;
}

export default function ChatBot({ keys, onGoToKeys }: Props) {
  const [selectedKeyId, setSelectedKeyId] = useState<string>('');
  const [modelId, setModelId] = useState(DEFAULT_MODEL);
  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [systemPrompt, setSystemPrompt] = useState(DEFAULT_SYSTEM_PROMPT);
  const [temperature, setTemperature] = useState(0.7);
  const [maxTokens, setMaxTokens] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  /* ----- model catalog ----- */
  useEffect(() => {
    const ctrl = new AbortController();
    setModelsLoading(true);
    fetchOpenRouterModels(ctrl.signal)
      .then((list) => {
        setModels(list);
        // Keep the default model only if it exists in the live catalog,
        // otherwise fall back to the first catalog entry.
        setModelId((cur) => (list.some((m) => m.id === cur) ? cur : (list[0]?.id ?? cur)));
      })
      .finally(() => setModelsLoading(false));
    return () => ctrl.abort();
  }, []);

  /* ----- selected key defaulting ----- */
  useEffect(() => {
    if (keys.length === 0) { setSelectedKeyId(''); return; }
    setSelectedKeyId((cur) => {
      if (cur && keys.some((k) => k.id === cur)) return cur;
      const firstEnabled = keys.find((k) => k.enabled);
      return (firstEnabled ?? keys[0]).id;
    });
  }, [keys]);

  const selectedKey = useMemo(
    () => keys.find((k) => k.id === selectedKeyId) ?? null,
    [keys, selectedKeyId],
  );

  /* ----- auto scroll ----- */
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  async function send(raw?: string) {
    const text = (raw ?? input).trim();
    if (!text || streaming) return;
    if (!selectedKey) { setError('请先选择一个 API Key。'); return; }
    if (!modelId.trim()) { setError('请填写模型 ID。'); return; }

    const userMsg: ChatMessage = { id: uid(), role: 'user', content: text };
    const assistantId = uid();
    const history = [
      ...messages.filter((m) => !m.failed),
      userMsg,
    ].map((m) => ({ role: m.role, content: m.content }));

    setMessages((ms) => [...ms, userMsg, { id: assistantId, role: 'assistant', content: '', streaming: true }]);
    setInput('');
    setError(null);
    setStreaming(true);

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const outcome = await streamChat({
        apiKey: selectedKey.apiKey,
        modelId: modelId.trim(),
        system: systemPrompt,
        history,
        temperature,
        maxOutputTokens: maxTokens.trim() ? Number(maxTokens) : undefined,
        abortSignal: ctrl.signal,
        onChunk: (chunk) => {
          setMessages((ms) => ms.map((m) => (m.id === assistantId ? { ...m, content: m.content + chunk } : m)));
        },
      });
      setMessages((ms) => ms.map((m) => (m.id === assistantId
        ? { ...m, streaming: false, usage: outcome.usage }
        : m)));
      if (!outcome.text.trim()) {
        setMessages((ms) => ms.map((m) => (m.id === assistantId
          ? { ...m, streaming: false, failed: true, content: '（模型返回了空内容：可能是该模型不支持当前参数，或 Key 无权调用此模型。）' }
          : m)));
      }
    } catch (err) {
      const aborted = (err instanceof DOMException || err instanceof Error) && err.name === 'AbortError';
      const msg = aborted ? '已停止生成。' : describeChatError(err);
      setMessages((ms) => ms.map((m) => {
        if (m.id !== assistantId) return m;
        const partial = m.content.trim();
        return {
          ...m,
          streaming: false,
          failed: !aborted,
          content: partial ? m.content + (aborted ? '\n\n[已停止]' : '') : (aborted ? '[已停止]' : '（无回复）'),
        };
      }));
      if (!aborted) setError(msg);
    } finally {
      setStreaming(false);
      abortRef.current = null;
      inputRef.current?.focus();
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void send();
  }
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  }

  function stop() {
    abortRef.current?.abort();
  }
  function clearChat() {
    if (streaming) abortRef.current?.abort();
    setMessages([]);
    setError(null);
    inputRef.current?.focus();
  }

  const modelHint = useMemo(() => {
    const m = models.find((x) => x.id === modelId.trim());
    if (!m) return modelsLoading ? '正在拉取模型列表…' : '自定义模型 ID（不在当前目录中）';
    return m.contextLength ? `${m.name} · 上下文 ${Math.round(m.contextLength / 1000)}K` : m.name;
  }, [models, modelId, modelsLoading]);

  if (keys.length === 0) {
    return (
      <div className="chat-wrap">
        <div className="empty-state">
          <span className="empty-icon"><KeyRound /></span>
          <h2>还没有可测试的密钥</h2>
          <p>先在密钥页添加并启用一个 OpenRouter API Key，即可在这里选它进行真实对话测试。</p>
          <div className="empty-actions">
            <button className="btn btn-primary" type="button" onClick={onGoToKeys}>去添加密钥</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="chat-wrap">
      <section className="chat-controls">
        <label className="field" style={{ marginBottom: 0 }}>
          <span>测试用 API Key</span>
          <select className="select full" value={selectedKeyId} onChange={(e) => setSelectedKeyId(e.target.value)}>
            {keys.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}{k.group ? ` · ${k.group}` : ''} — {maskKey(k.apiKey)}{k.enabled ? '' : '（已停用）'}
              </option>
            ))}
          </select>
        </label>
        <label className="field" style={{ marginBottom: 0 }}>
          <span>模型（OpenRouter）</span>
          <input type="text" value={modelId} onChange={(e) => setModelId(e.target.value)}
            list="kv-model-list" placeholder="例如 openai/gpt-4o-mini" spellCheck={false} />
          <datalist id="kv-model-list">
            {models.map((m) => <option key={m.id} value={m.id} label={m.name} />)}
          </datalist>
          <span className="field-hint">{modelHint}</span>
        </label>
        <div className="chat-control-actions">
          <button className="btn btn-secondary btn-sm" type="button" onClick={() => setShowAdvanced((v) => !v)}>
            高级参数 {showAdvanced ? '▲' : '▼'}
          </button>
          <button className="btn btn-ghost btn-sm" type="button" onClick={clearChat} disabled={messages.length === 0}>
            <Eraser /> 清空对话
          </button>
        </div>
      </section>

      {showAdvanced && (
        <section className="chat-advanced">
          <label className="field">
            <span>系统提示词</span>
            <textarea rows={3} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} />
          </label>
          <div className="field-row" style={{ gridTemplateColumns: '1fr 180px' }}>
            <label className="field">
              <span>温度 Temperature：{temperature.toFixed(1)}</span>
              <input type="range" min={0} max={2} step={0.1} value={temperature}
                onChange={(e) => setTemperature(Number(e.target.value))} style={{ width: '100%' }} />
            </label>
            <label className="field">
              <span>最大输出 Tokens（留空不限）</span>
              <input type="number" min={1} value={maxTokens} onChange={(e) => setMaxTokens(e.target.value)}
                placeholder="例如 1024" />
            </label>
          </div>
        </section>
      )}

      {selectedKey && !selectedKey.enabled && (
        <p className="notice notice-warn" style={{ marginBottom: 12 }}>
          <AlertTriangle />
          <span>该 Key 已停用 — 它在密钥列表里被禁用，但仍可用于本次聊天测试。这次调用会真实产生用量。</span>
        </p>
      )}

      {error && (
        <div className="chat-error" role="alert">
          <AlertTriangle />
          <span>{error}</span>
          <button className="btn btn-secondary btn-sm" type="button" onClick={onGoToKeys}>去密钥页复核</button>
        </div>
      )}

      <div className="chat-messages" ref={scrollRef}>
        {messages.length === 0 && (
          <div className="chat-empty">
            <span className="empty-icon"><Bot /></span>
            <h2>用「{selectedKey?.name ?? '当前 Key'}」开始对话测试</h2>
            <p>选好模型后发一句话 — 若能流式返回，说明这枚 Key 有效且可调用该模型；401/402 等错误会直接提示原因。</p>
            <button className="btn btn-secondary btn-sm" type="button"
              onClick={() => void send('你好，请用一句话回复，并确认你已通过 API Key 成功运行。')}>
              发送一条测试消息
            </button>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={'chat-msg-row ' + m.role}>
            <span className="chat-avatar" style={{ background: m.role === 'user' ? 'var(--accent)' : avatarColor(selectedKey?.name ?? 'assistant') }}>
              {m.role === 'user' ? <User /> : <Bot />}
            </span>
            <div className="chat-bubble-wrap">
              <div className={'chat-bubble' + (m.failed ? ' failed' : '')}>
                {m.content
                  ? <div className="md"><ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown></div>
                  : <span className="chat-waiting"><Loader2 className="spin" /> 等待回复…</span>}
                {m.streaming && m.content && <span className="chat-caret" aria-hidden="true" />}
              </div>
              {m.usage && (m.usage.totalTokens != null) && (
                <div className="chat-usage">
                  Tokens：输入 {m.usage.promptTokens ?? '—'} · 输出 {m.usage.completionTokens ?? '—'} · 合计 {m.usage.totalTokens ?? '—'}
                </div>
              )}
              {m.role === 'assistant' && !m.streaming && !m.failed && selectedKey && (
                <div className="chat-usage">经由密钥「{selectedKey.name}」{selectedKey.group ? ` · ${selectedKey.group}` : ''} 调用</div>
              )}
            </div>
          </div>
        ))}
      </div>

      <form className="chat-composer" onSubmit={onSubmit}>
        <textarea ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={onKeyDown}
          rows={2} placeholder="输入消息，Enter 发送，Shift+Enter 换行…" aria-label="聊天输入" />
        {streaming ? (
          <button className="btn btn-danger" type="button" onClick={stop}><Square /> 停止</button>
        ) : (
          <button className="btn btn-primary" type="submit" disabled={!input.trim()}>
            <SendHorizonal /> 发送
          </button>
        )}
      </form>
      <p className="chat-foot-hint">
        发送即以所选 Key + 模型向 OpenRouter 发起真实请求（流式），可能产生用量费用；
        测试输出 Tokens 与花费以 OpenRouter 后台为准（本地仅显示 SDK 返回的 Tokens）。{selectedKey ? ` 当前 Key 尾号 ${maskKey(selectedKey.apiKey)}，额度显示以密钥页测试结果为准。` : ''}
        {selectedKey && selectedKey.limit != null ? ` 上限 ${fmtUSD(selectedKey.limit)}。` : ''}
      </p>
    </div>
  );
}
