import type { TextRegion } from "../types";

/** 盒子贴边判定容差（px）：被接缝切开的检测框通常会被钳制到图像边缘 0 或 width/height。 */
export const seamTruncationTolerancePx = 2;

const CJK_SEAM_CHAR_PATTERN = /[\u3040-\u30ff\u3105-\u312f\u3130-\u318f\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/gu;

export type SeamTruncationResult = {
  kept: TextRegion[];
  truncated: TextRegion[];
};

/**
 * 判断区域盒子是否贴到图像边缘且大概率为被接缝切开的残片。
 *
 * 长条漫切片中，完整气泡、多行对话或包含足够有效韩/日/中字符的台词也可能紧贴
 * 切片边缘，这类区域放行翻译；仅当贴边且既不在气泡内、又非多行、且有效 CJK
 * 字符少于 3 个时，判定为接缝截断残片/边缘水印并跳过。
 */
export function isSeamTruncatedRegion(
  region: TextRegion,
  imageWidth: number,
  imageHeight: number,
  tolerancePx = seamTruncationTolerancePx,
): boolean {
  const { x, y, width, height } = region.box;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height)) {
    return false;
  }
  if (width <= 0 || height <= 0) {
    return false;
  }
  if (!Number.isFinite(imageWidth) || !Number.isFinite(imageHeight) || imageWidth <= 0 || imageHeight <= 0) {
    return false;
  }
  const touchesEdge = (
    x <= tolerancePx
    || y <= tolerancePx
    || x + width >= imageWidth - tolerancePx
    || y + height >= imageHeight - tolerancePx
  );
  if (!touchesEdge) {
    return false;
  }
  if (region.bubbleBox !== undefined || (region.originalLineCount ?? 1) >= 2) {
    return false;
  }
  const cjkCount = ((region.sourceText ?? "").match(CJK_SEAM_CHAR_PATTERN) ?? []).length;
  return cjkCount < 3;
}

/**
 * 分离「贴边可能被截断」的区域。
 * 被截断的区域不进入翻译与去字：原文原样保留，宁缺毋乱，
 * 避免把半句话翻译成残句碎片渲染到页面上。
 */
export function filterSeamTruncatedRegions(
  regions: TextRegion[],
  imageWidth: number,
  imageHeight: number,
  tolerancePx = seamTruncationTolerancePx,
): SeamTruncationResult {
  const kept: TextRegion[] = [];
  const truncated: TextRegion[] = [];
  for (const region of regions) {
    if (isSeamTruncatedRegion(region, imageWidth, imageHeight, tolerancePx)) {
      truncated.push(region);
    } else {
      kept.push(region);
    }
  }
  return { kept, truncated };
}
