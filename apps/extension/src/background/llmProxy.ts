import type { ExtensionSettings } from '../shared/config';
import type {
  LlmChatCompletionRequestBody,
  LlmChatCompletionsProxyConfig,
  RuntimeErrorCode,
} from '../shared/messages';
import {
  adaptLlmThinkingChatCompletionRequest,
  isLlmThinkingConfigurationRejection,
} from '@shinobu/text-translation';

export class LlmChatCompletionHttpError extends Error {
  readonly status: number;
  readonly statusText: string;
  readonly contentType: string;
  readonly responseText: string;
  readonly errorCode?: RuntimeErrorCode;
  readonly retryAfterMs?: number;

  constructor(
    status: number,
    statusText: string,
    contentType: string,
    responseText: string,
    detail: string | null,
    errorCode?: RuntimeErrorCode,
    retryAfterMs?: number,
  ) {
    super(
      errorCode === 'llm_thinking_config'
        ? `当前模型不支持所选思考设置: ${detail ?? `HTTP ${status}`}`
        : `LLM 翻译请求失败: ${
          status === 413
            ? `HTTP 413${detail ? `: ${detail}` : ''}`
            : detail ?? `HTTP ${status}`
        }`,
    );
    this.name = 'LlmChatCompletionHttpError';
    this.status = status;
    this.statusText = statusText;
    this.contentType = contentType;
    this.responseText = responseText;
    this.errorCode = errorCode;
    this.retryAfterMs = retryAfterMs;
  }
}

export class LlmChatCompletionParseError extends Error {
  readonly status: number;
  readonly contentType: string;
  readonly responseText: string;

  constructor(status: number, contentType: string, responseText: string) {
    super('LLM 响应解析失败');
    this.name = 'LlmChatCompletionParseError';
    this.status = status;
    this.contentType = contentType;
    this.responseText = responseText;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function extractApiErrorMessage(data: unknown): string | null {
  if (!isRecord(data)) {
    return null;
  }
  const error = data.error;
  if (isRecord(error) && typeof error.message === 'string') {
    return error.message;
  }
  if (typeof data.message === 'string') {
    return data.message;
  }
  if (typeof data.detail === 'string') {
    return data.detail;
  }
  if (typeof data.error_description === 'string') {
    return data.error_description;
  }
  if (typeof data.error === 'string') {
    return data.error;
  }
  return null;
}

function parseMaybeJson(text: string): unknown {
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { error: { message: text } };
  }
}

function parseRetryAfterMs(value: string | null): number | undefined {
  const retryAfter = value?.trim();
  if (!retryAfter) return undefined;
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000;
  const at = Date.parse(retryAfter);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined;
}

export function resolveLlmChatCompletionsEndpoint(baseUrl: string): string {
  return `${baseUrl.trim().replace(/\/+$/u, '')}/chat/completions`;
}

/**
 * 判断是否为本地 Ollama 端点（127.0.0.1 / localhost）。
 *
 * 本地 Ollama 走 OpenAI 兼容的 `/v1/chat/completions`，但：
 *  - 不需要 API Key；
 *  - 冷启动加载模型可能超过 10s，需要更长的真实超时；
 *  - 对 Hy-MT3 等模型有专属的采样参数（temperature/top_p/top_k/repeat_penalty/num_ctx）。
 * 因此本地地址走独立分支，不套用云厂商的 key 校验与思考档位适配。
 */
export function isLocalOllamaBaseUrl(baseUrl: string): boolean {
  return /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\b/i.test(baseUrl.trim());
}

/**
 * 本地 Ollama 请求超时（毫秒）。
 *
 * 默认 60s：冷启动加载 Hy-MT3 等模型时，首次推理可能要十几秒到几十秒，
 * 14s/18s 的短超时会在模型还没加载完时就误杀请求，造成“僵尸请求”堆积。
 * 可通过全局 `__shinobuLocalLlmTimeoutMs` 覆盖（下限 20s），便于真机调试。
 */
function resolveLocalOllamaTimeoutMs(): number {
  const override = (globalThis as { __shinobuLocalLlmTimeoutMs?: unknown })
    .__shinobuLocalLlmTimeoutMs;
  if (typeof override === 'number' && override >= 20_000) {
    return override;
  }
  return 60_000;
}

function stripModelTag(name: string): string {
  return String(name ?? '').replace(/:latest$/i, '');
}

/**
 * 本地 Ollama 专用请求：
 *  - 串行队列避免并发把单机 Ollama 打崩；
 *  - 60s 真实 AbortController（超时即断连，不再堆积僵尸请求）；
 *  - 采样参数修正（temperature 0.7 / top_p 0.6 / top_k 20 / repeat_penalty 1.05 / num_ctx 4096，
 *    frequency_penalty=0，不做 512 的 max_tokens 封顶）；
 *  - 不劫持模型名；仅当返回 404 时查 `/api/tags` 匹配本地实际模型名重试一次。
 */
async function proxyLocalOllamaChatCompletions(
  baseUrl: string,
  body: LlmChatCompletionRequestBody,
): Promise<unknown> {
  const endpoint = resolveLlmChatCompletionsEndpoint(baseUrl);
  // 统一还原到 Ollama 根地址：既支持 http://127.0.0.1:11434/v1，也支持完整的 /v1/chat/completions。
  const rootUrl = baseUrl
    .trim()
    .replace(/\/+$/u, '')
    .replace(/\/v1\/chat\/completions$/i, '')
    .replace(/\/v1$/i, '')
    .replace(/\/+$/u, '');

  const requestBody: LlmChatCompletionRequestBody = { ...body };
  requestBody.think = false;
  requestBody.reasoning_effort = 'none';
  if (requestBody.keep_alive === undefined) requestBody.keep_alive = '30m';
  if (requestBody.temperature === undefined) requestBody.temperature = 0.7;
  if (requestBody.top_p === undefined) requestBody.top_p = 0.6;
  requestBody.frequency_penalty = 0;
  requestBody.presence_penalty = 0;
  requestBody.options = {
    num_ctx: 4096,
    top_k: 20,
    repeat_penalty: 1.05,
    ...(requestBody.options ?? {}),
  };
  if (!requestBody.max_tokens) requestBody.max_tokens = 1024;
  delete requestBody.response_format;

  const timeoutMs = resolveLocalOllamaTimeoutMs();

  const doFetch = async (model: string): Promise<{ response: Response; text: string }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      try {
        controller.abort(new Error('本地 Ollama 响应超时，已断开连接'));
      } catch {
        // ignore
      }
    }, timeoutMs);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ollama',
        },
        body: JSON.stringify({ ...requestBody, model }),
        signal: controller.signal,
      });
      const text = await response.text();
      return { response, text };
    } finally {
      clearTimeout(timer);
    }
  };

  let result = await doFetch(requestBody.model);

  if (result.response.status === 404) {
    // 模型名不匹配：查 /api/tags 匹配本地实际模型名（大小写/标签差异）重试一次。
    try {
      const tagsResponse = await fetch(`${rootUrl}/api/tags`, {
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
          ? AbortSignal.timeout(3000)
          : undefined,
      });
      const tagsJson = (await tagsResponse.json()) as {
        models?: Array<{ name?: string }>;
      };
      const models = Array.isArray(tagsJson?.models) ? tagsJson.models : [];
      let alternative = models.find((m) => stripModelTag(m.name ?? '') === stripModelTag(requestBody.model));
      if (!alternative && /hy-mt/i.test(String(requestBody.model ?? ''))) {
        alternative = models.find((m) => /hy-mt/i.test(String(m.name ?? '')));
      }
      if (alternative?.name && alternative.name !== requestBody.model) {
        result = await doFetch(alternative.name);
      }
    } catch {
      // 查询失败则保留原始 404 结果
    }
  }

  const { response, text } = result;
  const contentType = response.headers.get('content-type') ?? '';

  if (!response.ok) {
    const detail = extractApiErrorMessage(parseMaybeJson(text));
    throw new LlmChatCompletionHttpError(
      response.status,
      response.statusText,
      contentType,
      text,
      detail,
      undefined,
      parseRetryAfterMs(response.headers.get('retry-after')),
    );
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new LlmChatCompletionParseError(response.status, contentType, text);
  }
}

/** 本地 Ollama 串行队列：单机 Ollama 并发过高会卡死，逐条串行更稳。 */
let localOllamaQueue: Promise<unknown> = Promise.resolve();

export async function proxyApiKeyChatCompletions(
  settings: ExtensionSettings,
  proxyConfig: LlmChatCompletionsProxyConfig,
  body: LlmChatCompletionRequestBody,
): Promise<unknown> {
  if (proxyConfig.provider === 'gemini') {
    throw new Error('Nano Banana 使用端到端译图流程，不支持 OCR 文本翻译流程');
  }

  if (proxyConfig.authMode !== 'api_key') {
    throw new Error('当前 LLM 认证方式不支持 API Key 请求');
  }

  const baseUrl = proxyConfig.baseUrl.trim();
  if (!baseUrl) {
    throw new Error('LLM Base URL 不能为空');
  }

  if (isLocalOllamaBaseUrl(baseUrl)) {
    localOllamaQueue = localOllamaQueue
      .catch(() => undefined)
      .then(() => proxyLocalOllamaChatCompletions(baseUrl, body));
    return localOllamaQueue;
  }

  const profile = settings.llmProfiles[proxyConfig.provider];
  const apiKey = profile.apiKey.trim();
  if (!apiKey) {
    throw new Error('LLM 模式需要填写 API Key');
  }

  const endpoint = resolveLlmChatCompletionsEndpoint(baseUrl);
  const usesCustomModel =
    proxyConfig.provider === 'custom' ||
    (proxyConfig.useCustomModel ?? profile.useCustomModel);
  const requestBody = adaptLlmThinkingChatCompletionRequest(body, {
    provider: proxyConfig.provider,
    model: body.model,
    level: proxyConfig.thinkingLevel,
    useCustomModel: usesCustomModel,
  });
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(requestBody),
  });
  const responseText = await response.text();
  const contentType = response.headers.get('content-type') ?? '';

  if (!response.ok) {
    const detail = extractApiErrorMessage(parseMaybeJson(responseText));
    const errorCode = isLlmThinkingConfigurationRejection({
      status: response.status,
      provider: proxyConfig.provider,
      model: body.model,
      useCustomModel: usesCustomModel,
      errorDetail: `${detail ?? ''}\n${responseText}`,
    })
      ? 'llm_thinking_config'
      : undefined;
    throw new LlmChatCompletionHttpError(
      response.status,
      response.statusText,
      contentType,
      responseText,
      detail,
      errorCode,
      parseRetryAfterMs(response.headers.get('retry-after')),
    );
  }

  try {
    return JSON.parse(responseText) as unknown;
  } catch {
    throw new LlmChatCompletionParseError(response.status, contentType, responseText);
  }
}
