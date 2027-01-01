import { afterEach, describe, expect, it, vi } from 'vitest';
import { startScreenshotTranslate } from '../../apps/extension/src/popup/screenshotTranslateClient';

type StubOptions = {
  url?: string;
  tabId?: number;
  sendMessage?: (message: Record<string, unknown>) => Promise<unknown>;
};

function stubChrome(options: StubOptions = {}) {
  const { url = 'https://manga.test/chapter/1', tabId = 7, sendMessage } = options;
  const sent: Array<{ tabId: number; message: Record<string, unknown> }> = [];

  const api = {
    tabs: {
      query: (
        _info: unknown,
        callback: (tabs: Array<{ id?: number; url?: string }>) => void,
      ) => {
        callback([{ id: tabId, url }]);
      },
      sendMessage: (id: number, message: Record<string, unknown>) => {
        sent.push({ tabId: id, message });
        if (!sendMessage) return Promise.reject(new Error('Could not establish connection. Receiving end does not exist.'));
        return sendMessage(message);
      },
    },
  };

  vi.stubGlobal('chrome', api);
  return { sent };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('popup screenshot translate client', () => {
  it('asks the active tab content script to start screenshot translation', async () => {
    const { sent } = stubChrome({
      sendMessage: async (message) => {
        expect(message.type).toBe('mt:start-screenshot-translate');
        return { ok: true, type: 'mt:start-screenshot-translate' };
      },
    });

    await expect(startScreenshotTranslate()).resolves.toBeNull();
    expect(sent).toEqual([{ tabId: 7, message: { type: 'mt:start-screenshot-translate' } }]);
  });

  it('reports the content script error when the overlay cannot start', async () => {
    stubChrome({
      sendMessage: async () => ({ ok: false, type: 'mt:start-screenshot-translate', error: '截图失败' }),
    });

    await expect(startScreenshotTranslate()).resolves.toBe('截图失败');
  });

  it('explains how to recover when the page has no reachable content script', async () => {
    stubChrome({ sendMessage: undefined });

    await expect(startScreenshotTranslate()).resolves.toBe('当前页面未连接到扩展，请刷新网页后重试');
  });

  it('rejects non-http(s) pages such as chrome:// pages', async () => {
    const { sent } = stubChrome({
      url: 'chrome://extensions/',
      sendMessage: async () => ({ ok: true }),
    });

    await expect(startScreenshotTranslate()).resolves.toBe('仅支持普通网页（http / https）');
    expect(sent).toEqual([]);
  });
});
