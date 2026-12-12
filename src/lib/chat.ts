/* Chat-test helpers built on the Vercel AI SDK.
   The model is created client-side per request from the API key the user
   has already stored in the vault — this is exactly the key being tested,
   so a successful stream (or a 401/402 surfaced below) is the test result. */
import { streamText } from 'ai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { KeyRecord } from '../types';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  streaming?: boolean;
  failed?: boolean;
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number } | null;
}

export interface OpenRouterModel {
  id: string;
  name: string;
  contextLength?: number;
}

export const FALLBACK_MODELS: OpenRouterModel[] = [
  { id: 'openai/gpt-4o-mini', name: 'GPT-4o Mini (OpenAI)' },
  { id: 'openai/gpt-4o', name: 'GPT-4o (OpenAI)' },
  { id: 'anthropic/claude-sonnet-4', name: 'Claude Sonnet 4 (Anthropic)' },
  { id: 'google/gemini-2.5-flash', name: 'Gemini 2.5 Flash (Google)' },
  { id: 'deepseek/deepseek-chat-v3-0324', name: 'DeepSeek V3 (DeepSeek)' },
];

export const DEFAULT_MODEL = 'openai/gpt-4o-mini';
export const DEFAULT_SYSTEM_PROMPT =
  '你是 KeyVault 的测试助手。请简洁、直接地回答，并明确指出你已成功通过 API Key 调用运行（例如回复开头标注「(Key 测试成功)」），以便用户确认密钥可用。';

/** Fetch the live OpenRouter model catalog (no auth needed). Falls back
 *  to a small static list when offline / blocked. */
export async function fetchOpenRouterModels(signal?: AbortSignal): Promise<OpenRouterModel[]> {
  try {
    const resp = await fetch('https://openrouter.ai/api/v1/models', { signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const body = (await resp.json()) as {
      data?: Array<{ id?: string; name?: string; context_length?: number }>;
    };
    const list = (body.data ?? [])
      .filter((m) => typeof m.id === 'string')
      .map((m) => ({ id: m.id as string, name: m.name ?? (m.id as string), contextLength: m.context_length }));
    return list.length ? list : FALLBACK_MODELS;
  } catch {
    return FALLBACK_MODELS;
  }
}

export interface StreamChatOptions {
  apiKey: string;
  modelId: string;
  system: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  temperature: number;
  maxOutputTokens?: number;
  abortSignal?: AbortSignal;
  onChunk(text: string): void;
}

export interface StreamChatOutcome {
  text: string;
  usage: ChatMessage['usage'];
}

/** Stream a chat completion through OpenRouter using the AI SDK.
 *  Throws an Error with a human-readable message on provider/network failure
 *  (401 invalid key, 402 insufficient credits, 404 unknown model, …). */
export async function streamChat(opts: StreamChatOptions): Promise<StreamChatOutcome> {
  const provider = createOpenAICompatible({
    name: 'openrouter',
    baseURL: 'https://openrouter.ai/api/v1',
    apiKey: opts.apiKey,
    includeUsage: true,
    headers: { 'X-Title': 'KeyVault-Chat-Test' },
  });

  // textStream does not surface error parts (AI SDK docs): capture via onError
  // so provider failures (401/402/404…) become a thrown, describable error.
  let streamError: unknown = null;
  const result = streamText({
    model: provider(opts.modelId.trim() || DEFAULT_MODEL),
    system: opts.system.trim() || undefined,
    messages: opts.history,
    temperature: opts.temperature,
    ...(opts.maxOutputTokens && opts.maxOutputTokens > 0
      ? { maxOutputTokens: opts.maxOutputTokens }
      : {}),
    abortSignal: opts.abortSignal,
    onError: ({ error }) => { streamError = error; },
  });

  let text = '';
  for await (const chunk of result.textStream) {
    text += chunk;
    opts.onChunk(chunk);
  }
  if (streamError != null) {
    throw streamError;
  }
  const finishReason = await result.finishReason;
  if (finishReason === 'error') {
    throw streamError ?? new Error('模型调用失败（finishReason: error）');
  }

  let usage: ChatMessage['usage'] = null;
  try {
    const u = await result.usage;
    if (u) {
      usage = {
        promptTokens: u.inputTokens ?? undefined,
        completionTokens: u.outputTokens ?? undefined,
        totalTokens: u.totalTokens ?? undefined,
      };
    }
  } catch {
    usage = null;
  }
  return { text, usage };
}

export function describeChatError(err: unknown): string {
  if ((err instanceof DOMException || err instanceof Error) && err.name === 'AbortError') return '已停止生成';
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  // AI SDK APICallError carries the HTTP statusCode — trust it over message text
  // (OpenRouter says "User not found." with code 401, which naive matching misreads as 404).
  const statusCode = (err as { statusCode?: unknown } | null)?.statusCode;
  const code = typeof statusCode === 'number' ? statusCode : null;
  if (code === 401 || code === 403
    || lower.includes('unauthorized') || lower.includes('invalid api key')
    || lower.includes('user not found') || lower.includes('invalid key')) {
    return '401：API Key 无效或已吊销——请到密钥页对该 Key 点「测试连接」复核。';
  }
  if (code === 402 || lower.includes('insufficient') || lower.includes('credit')) {
    return '402：额度不足——该 Key 的 OpenRouter 账户余额/上限已用尽。';
  }
  if (code === 404 || lower.includes('no endpoints') || lower.includes('model not found')) {
    return '404：模型不可用——请检查模型 ID 是否拼写正确、是否仍在 OpenRouter 上架。';
  }
  if (code === 429 || lower.includes('rate limit') || lower.includes('too many')) {
    return '429：请求过于频繁或触发限流，稍等再试。';
  }
  return raw.length > 500 ? raw.slice(0, 500) + '…' : raw;
}

export function keyForChat(rec: KeyRecord): boolean {
  return !!rec.apiKey;
}
