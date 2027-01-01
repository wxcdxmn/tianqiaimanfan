import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  describeOllamaProbe,
  parseOllamaModelNames,
  probeOllama,
  resolveOllamaRoot,
} from '../../apps/extension/src/popup/ollamaProbe';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ollamaProbe', () => {
  it('strips /v1 from an OpenAI-compatible base URL', () => {
    expect(resolveOllamaRoot('http://127.0.0.1:11434/v1')).toBe('http://127.0.0.1:11434');
    expect(resolveOllamaRoot('http://127.0.0.1:11434/v1/')).toBe('http://127.0.0.1:11434');
    expect(resolveOllamaRoot('http://localhost:11434')).toBe('http://localhost:11434');
  });

  it('parses model names from /api/tags payload', () => {
    expect(parseOllamaModelNames({ models: [{ name: 'hy-mt3-local:latest' }, { model: 'qwen:7b' }] }))
      .toEqual(['hy-mt3-local:latest', 'qwen:7b']);
    expect(parseOllamaModelNames({})).toEqual([]);
    expect(parseOllamaModelNames(null)).toEqual([]);
  });

  it('reports ok when the target model is installed', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ models: [{ name: 'hy-mt3-local:latest' }] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const state = await probeOllama('http://127.0.0.1:11434/v1', 'hy-mt3-local:latest');

    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:11434/api/tags',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(state).toMatchObject({ kind: 'ok', modelPresent: true });
    expect(describeOllamaProbe(state)).toContain('hy-mt3-local:latest 可用');
  });

  it('matches model names without the :latest suffix', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ models: [{ name: 'hy-mt3-local' }] }),
      }),
    );
    const state = await probeOllama('http://127.0.0.1:11434/v1', 'hy-mt3-local:latest');
    expect(state).toMatchObject({ kind: 'ok', modelPresent: true });
  });

  it('lists installed models when the target model is missing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ models: [{ name: 'qwen2.5:7b' }] }),
      }),
    );
    const state = await probeOllama('http://127.0.0.1:11434/v1', 'hy-mt3-local:latest');
    expect(state).toMatchObject({ kind: 'ok', modelPresent: false });
    const text = describeOllamaProbe(state);
    expect(text).toContain('未找到模型 hy-mt3-local:latest');
    expect(text).toContain('qwen2.5:7b');
  });

  it('explains how to start Ollama / configure OLLAMA_ORIGINS when unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const state = await probeOllama('http://127.0.0.1:11434/v1', 'hy-mt3-local:latest');
    expect(state.kind).toBe('error');
    const text = describeOllamaProbe(state);
    expect(text).toContain('未检测到本机 Ollama');
    expect(text).toContain('OLLAMA_ORIGINS');
  });

  it('reports HTTP errors from Ollama', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    const state = await probeOllama('http://127.0.0.1:11434/v1', 'hy-mt3-local:latest');
    expect(state).toMatchObject({ kind: 'error' });
    expect(describeOllamaProbe(state)).toContain('HTTP 500');
  });
});
