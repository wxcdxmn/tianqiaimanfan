import { getExtensionApi, type ExtensionBrowserApi } from '../shared/extensionRuntime';
import type { StartScreenshotTranslateMessage } from '../shared/messages';

/**
 * Popup side of the screenshot translation trigger.
 *
 * The content script owns the screenshot overlay and exposes the
 * `mt:start-screenshot-translate` message (same entry point as the context
 * menu and the Alt+Q shortcut). The popup only forwards the request to the
 * active tab; on success it closes itself so the overlay can be used.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function queryActiveTab(api: ExtensionBrowserApi | null): Promise<{ id?: number; url?: string } | null> {
  const query = api?.tabs?.query;
  if (!query) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      query({ active: true, currentWindow: true }, (tabs) => resolve(tabs?.[0] ?? null));
    } catch {
      resolve(null);
    }
  });
}

/** Resolves to `null` when the overlay was started, otherwise a user-facing error message. */
export async function startScreenshotTranslate(): Promise<string | null> {
  const api = getExtensionApi();
  const tab = await queryActiveTab(api);
  if (!tab || tab.id === undefined) return '未找到当前标签页';
  if (typeof tab.url === 'string' && tab.url && !/^https?:\/\//i.test(tab.url)) {
    return '仅支持普通网页（http / https）';
  }

  const sendMessage = api?.tabs?.sendMessage;
  if (!sendMessage) return '当前浏览器不支持页面消息';

  const message: StartScreenshotTranslateMessage = { type: 'mt:start-screenshot-translate' };
  try {
    const response = await Promise.resolve(sendMessage(tab.id, message));
    if (isRecord(response) && response.ok === true) return null;
    if (isRecord(response) && typeof response.error === 'string' && response.error.trim()) {
      return response.error.trim();
    }
    return '当前页面无法启动截图翻译，请刷新网页后重试';
  } catch {
    return '当前页面未连接到扩展，请刷新网页后重试';
  }
}
