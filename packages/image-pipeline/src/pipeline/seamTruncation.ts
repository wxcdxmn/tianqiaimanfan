import type { TextRegion } from "../types";

/** 盒子贴边判定容差（px）：被接缝切开的检测框通常会被钳制到图像边缘 0 或 width/height。 */
export const seamTruncationTolerancePx = 2;

export type SeamTruncationResult = {
  kept: TextRegion[];
  truncated: TextRegion[];
};

/**
 * 判断区域盒子是否贴到图像边缘（可能被图像接缝切开）。
 *
 * 长条漫/对页拼图站点按图片逐张处理：一个气泡跨过两张图的接缝时，
 * 两半会分别进入流水线，OCR 只能看到半句话，翻译结果是残句碎片；
 * 截图框选切到半个气泡同理。正常排版下完整文本不会贴到图片边缘，
 * 盒子四边任一贴边（容差 2px）即视为可能被截断。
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
  return (
    x <= tolerancePx
    || y <= tolerancePx
    || x + width >= imageWidth - tolerancePx
    || y + height >= imageHeight - tolerancePx
  );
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
