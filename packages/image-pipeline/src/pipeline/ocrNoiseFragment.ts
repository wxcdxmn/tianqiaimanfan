/**
 * OCR 噪声碎片门禁。
 *
 * 真实运行日志（2027-01-01）证实：检测器会把页面噪点、拟声词残迹、水印文字
 * 识别成大量微型"文本区域"（「F」「r」「o」「2」「7」「SI」「cmb」「SP.NE」
 * 「RTE!」「MMM-」……）。这些碎片被送进翻译后，模型会复述原文或瞎编出
 * 语义正确的"译文"（如「RTE!」→「喂！」），渲染后满页都是无意义文字，
 * 也是用户感知到的"译文出现在奇怪位置"的重要来源。
 *
 * 门禁规则（保守，宁可放过不可误杀正常台词）：
 *  - 不含任何 CJK 汉字 / 假名 / 谚文，且字母数字总数 ≤ 4 的短碎片 → 噪声；
 *  - 不含任何字母数字或 CJK（纯标点/符号）→ 噪声；
 *  - 其余一律保留（含 CJK 的短句如「啊」「は？」是真台词，绝不误杀）。
 *
 * 命中噪声的区域跳过翻译与去字，保留原文。
 */

const CJK_OR_KANA_OR_HANGUL = /[\u3040-\u30ff\u3105-\u312f\u3130-\u318f\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/u;

export function isOcrNoiseFragment(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (!CJK_OR_KANA_OR_HANGUL.test(trimmed)) {
    const alnumCount = (trimmed.match(/[\p{L}\p{N}]/gu) ?? []).length;
    if (alnumCount <= 4) return true;
    if (alnumCount === 0) return true;
  } else if (!/[\p{L}\p{N}]/u.test(trimmed)) {
    // 含 CJK 但全是符号/标点（理论上少见），保守放行——不视为噪声。
    return false;
  }
  return false;
}

export function filterOcrNoiseFragments<T extends { sourceText: string; translationFailed?: boolean }>(
  regions: readonly T[],
): { kept: T[]; filtered: T[] } {
  const kept: T[] = [];
  const filtered: T[] = [];
  for (const region of regions) {
    if (region.translationFailed || isOcrNoiseFragment(region.sourceText)) {
      filtered.push(region);
    } else {
      kept.push(region);
    }
  }
  return { kept, filtered };
}
