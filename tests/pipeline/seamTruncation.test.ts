import { describe, expect, it } from 'vitest';
import {
  filterSeamTruncatedRegions,
  isSeamTruncatedRegion,
  seamTruncationTolerancePx,
} from '../../packages/image-pipeline/src/pipeline/seamTruncation';
import type { TextRegion } from '../../packages/image-pipeline/src/types';

function region(x: number, y: number, width: number, height: number, id = 'r1'): TextRegion {
  return {
    id,
    box: { x, y, width, height },
    sourceText: 'お前はもう死んでいる',
    translatedText: '你已经死了',
  };
}

describe('seamTruncation', () => {
  const W = 800;
  const H = 1200;

  it('普通居中区域不判截断', () => {
    expect(isSeamTruncatedRegion(region(100, 200, 300, 80), W, H)).toBe(false);
  });

  it('盒子贴到图像边缘判为可能截断', () => {
    expect(isSeamTruncatedRegion(region(0, 200, 300, 80), W, H)).toBe(true); // 左边缘
    expect(isSeamTruncatedRegion(region(100, 0, 300, 80), W, H)).toBe(true); // 顶边缘
    expect(isSeamTruncatedRegion(region(100, H - 80, 300, 80), W, H)).toBe(true); // 底边缘
    expect(isSeamTruncatedRegion(region(W - 300, 200, 300, 80), W, H)).toBe(true); // 右边缘
  });

  it('超出容差 2px 即不算贴边', () => {
    expect(isSeamTruncatedRegion(region(seamTruncationTolerancePx + 1, 200, 300, 80), W, H)).toBe(false);
    expect(isSeamTruncatedRegion(region(seamTruncationTolerancePx, 200, 300, 80), W, H)).toBe(true);
    expect(isSeamTruncatedRegion(region(60, 200, 300, 80), W, H, 90)).toBe(true); // 自定义容差
    expect(isSeamTruncatedRegion(region(100, 200, 300, 80), W, H, 90)).toBe(false);
  });

  it('无效尺寸或空盒子不判截断', () => {
    expect(isSeamTruncatedRegion(region(0, 0, 0, 80), W, H)).toBe(false);
    expect(isSeamTruncatedRegion(region(Number.NaN, 0, 300, 80), W, H)).toBe(false);
    expect(isSeamTruncatedRegion(region(0, 200, 300, 80), 0, H)).toBe(false);
  });

  it('filterSeamTruncatedRegions 分离结果并保持顺序', () => {
    const input = [
      region(100, 200, 300, 80, 'keep-1'),
      region(0, 400, 200, 80, 'cut-left'),
      region(100, 600, 300, 80, 'keep-2'),
      region(100, H - 40, 300, 40, 'cut-bottom'),
    ];
    const result = filterSeamTruncatedRegions(input, W, H);
    expect(result.kept.map((r) => r.id)).toEqual(['keep-1', 'keep-2']);
    expect(result.truncated.map((r) => r.id)).toEqual(['cut-left', 'cut-bottom']);
  });

  it('全部贴边时 kept 为空，全部居中时 truncated 为空', () => {
    expect(filterSeamTruncatedRegions([region(0, 0, 100, 100)], W, H).kept).toHaveLength(0);
    expect(filterSeamTruncatedRegions([region(50, 60, 100, 100)], W, H).truncated).toHaveLength(0);
    expect(filterSeamTruncatedRegions([], W, H)).toEqual({ kept: [], truncated: [] });
  });
});
