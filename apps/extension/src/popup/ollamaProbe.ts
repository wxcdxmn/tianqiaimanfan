/**
 * 本机 Ollama 探测：弹窗打开（或切到「本地 Ollama」服务）时请求 `/api/tags`，
 * 判断服务是否已启动、目标模型是否已安装，并给出中文状态/解决提示。
 *
 * 扩展清单声明了 `<all_urls>` 主机权限，弹窗页面可直接跨域访问本机地址，
 * 不依赖 Ollama 的 CORS 配置；若仍被拦截（例如企业策略限制），提示中会给出
 * `OLLAMA_ORIGINS` 的排查办法。
 */

export type OllamaProbeState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'ok'; models: string[]; modelPresent: boolean; model: string }
  | { kind: 'error'; message: string };

/** 把 OpenAI 兼容端点（http://127.0.0.1:11434/v1）换成 Ollama 原生根地址。 */
export function resolveOllamaRoot(baseUrl: string): string {
  return baseUrl
    .trim()
    .replace(/\/+$/u, '')
    .replace(/\/v1(?:\/chat\/completions)?$/iu, '')
    .replace(/\/+$/u, '');
}

/** 解析 `/api/tags` 响应体中的模型名列表。 */
export function parseOllamaModelNames(payload: unknown): string[] {
  const models = (payload as { models?: unknown } | null)?.models;
  if (!Array.isArray(models)) return [];
  const names: string[] = [];
  for (const item of models) {
    const name = (item as { name?: unknown; model?: unknown } | null)?.name ??
      (item as { name?: unknown; model?: unknown } | null)?.model;
    if (typeof name === 'string' && name.trim()) names.push(name.trim());
  }
  return names;
}

function isModelPresent(models: string[], model: string): boolean {
  const want = model.trim().toLowerCase();
  const bare = want.replace(/:latest$/u, '');
  return models.some((name) => {
    const have = name.toLowerCase();
    return have === want || have === bare || have.replace(/:latest$/u, '') === bare;
  });
}

export async function probeOllama(
  baseUrl: string,
  model: string,
  timeoutMs = 3000,
): Promise<OllamaProbeState> {
  const root = resolveOllamaRoot(baseUrl);
  if (!root) {
    return { kind: 'error', message: '本地 Ollama 地址为空，无法探测' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${root}/api/tags`, { signal: controller.signal });
    if (!response.ok) {
      return {
        kind: 'error',
        message: `本机 Ollama 响应异常（HTTP ${response.status}），请确认 Ollama 已启动`,
      };
    }
    const payload: unknown = await response.json();
    const models = parseOllamaModelNames(payload);
    return { kind: 'ok', models, modelPresent: isModelPresent(models, model), model };
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    return {
      kind: 'error',
      message: aborted
        ? `连接本机 Ollama 超时（${root}）。请确认 Ollama 已启动；若浏览器请求被拦截，请设置 OLLAMA_ORIGINS=chrome-extension://* 后重启 Ollama`
        : `未检测到本机 Ollama（${root}）。请先启动 Ollama；若已启动仍失败，请设置 OLLAMA_ORIGINS=chrome-extension://* 后重启 Ollama`,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** 把探测结果转成界面展示的一行中文状态提示。 */
export function describeOllamaProbe(state: OllamaProbeState): string {
  switch (state.kind) {
    case 'idle':
    case 'checking':
      return '正在检查本机 Ollama…';
    case 'ok':
      if (state.modelPresent) {
        return `已连接本机 Ollama，模型 ${state.model} 可用`;
      }
      return state.models.length > 0
        ? `已连接本机 Ollama，但未找到模型 ${state.model}。已安装：${state.models.join('、')}`
        : `已连接本机 Ollama，但未安装模型 ${state.model}`;
    case 'error':
      return state.message;
  }
}
