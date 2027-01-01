import { describe, expect, it } from 'vitest';
import {
  OVERSIZED_REGION_MAX_PAGE_SHARE,
  splitOversizedRegions,
} from '../../../packages/image-pipeline/src/pipeline/textlineMerge';
import type { SourceTextLineGeometry, TextRegion } from '../../../packages/image-pipeline/src/types';

const PAGE_W = 800;
const PAGE_H = 1200;
const PAGE_AREA = PAGE_W * PAGE_H;

function geometry(text: string, y: number, direction: 'h' | 'v' = 'h'): SourceTextLineGeometry {
  return {
    text,
    direction,
    box: { x: 60, y, width: direction === 'h' ? 680 : 60, height: direction === 'h' ? 60 : 680 },
    centerX: 400,
    centerY: y + 30,
    width: direction === 'h' ? 680 : 60,
    height: direction === 'h' ? 60 : 680,
    fontSize: 32,
  };
}

function oversizedRegion(geometries: SourceTextLineGeometry[]): TextRegion {
  const minX = Math.min(...geometries.map((g) => g.box.x));
  const minY = Math.min(...geometries.map((g) => g.box.y));
  const maxX = Math.max(...geometries.map((g) => g.box.x + g.box.width));
  const maxY = Math.max(...geometries.map((g) => g.box.y + g.box.height));
  return {
    id: 'giant',
    box: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
    direction: 'h',
    fontSize: 30,
    fgColor: [10, 10, 10],
    bgColor: [250, 250, 250],
    prob: 0.91,
    originalLineCount: geometries.length,
    sourceText: geometries.map((g) => g.text).join('\n'),
    translatedText: '',
    sourceLineGeometries: geometries,
    bubbleBox: { x: 0, y: 0, width: PAGE_W, height: PAGE_H },
  };
}

describe('splitOversizedRegions', () => {
  it('巨型区域按源行几何拆回独立区域，不继承可疑大气泡几何', () => {
    const giant = oversizedRegion([
      geometry('第一句台词', 50),
      geometry('第二句台词', 400),
      geometry('第三句台词', 750),
    ]);
    expect((giant.box.width * giant.box.height) / PAGE_AREA).toBeGreaterThan(OVERSIZED_REGION_MAX_PAGE_SHARE);

    const result = splitOversizedRegions([giant], PAGE_W, PAGE_H);

    expect(result).toHaveLength(3);
    expect(result.map((r) => r.id)).toEqual(['giant#s1', 'giant#s2', 'giant#s3']);
    expect(result.map((r) => r.sourceText)).toEqual(['第一句台词', '第二句台词', '第三句台词']);
    expect(result[0].box).toEqual(giant.sourceLineGeometries![0].box);
    expect(result[1].box).toEqual(giant.sourceLineGeometries![1].box);
    expect(result[0].direction).toBe('h');
    expect(result.every((r) => r.originalLineCount === 1)).toBe(true);
    expect(result.every((r) => r.translatedText === '')).toBe(true);
    expect(result.every((r) => r.bubbleBox === undefined && r.bubbleMask === undefined)).toBe(true);
    expect(result.every((r) => r.fgColor === giant.fgColor && r.bgColor === giant.bgColor)).toBe(true);
    expect(result.every((r) => r.fontSize === 32)).toBe(true);
  });

  it('正常大小区域原样保留（同一对象引用）', () => {
    const normal: TextRegion = {
      id: 'r1',
      box: { x: 100, y: 100, width: 300, height: 120 },
      direction: 'h',
      sourceText: '普通台词',
      translatedText: '',
      sourceLineGeometries: [geometry('普通台词', 100), geometry('第二行', 160)],
    };
    const result = splitOversizedRegions([normal], PAGE_W, PAGE_H);
    expect(result).toHaveLength(1);
    expect(result[0]).toBe(normal);
  });

  it('占比恰好在阈值内不拆（<= 判定）', () => {
    const share = OVERSIZED_REGION_MAX_PAGE_SHARE;
    const height = Math.floor((PAGE_AREA * share) / PAGE_W);
    const boundary: TextRegion = {
      id: 'edge',
      box: { x: 0, y: 0, width: PAGE_W, height },
      sourceText: '边界',
      translatedText: '',
      sourceLineGeometries: [geometry('边界', 0), geometry('边界2', 60)],
    };
    expect((boundary.box.width * boundary.box.height) / PAGE_AREA).toBeLessThanOrEqual(share);
    expect(splitOversizedRegions([boundary], PAGE_W, PAGE_H)).toEqual([boundary]);
  });

  it('缺少源行几何（少于 2 行）的巨型区域保守保留，不强行拆分', () => {
    const noGeometry: TextRegion = {
      id: 'single',
      box: { x: 0, y: 0, width: PAGE_W, height: PAGE_H },
      sourceText: '整页单行',
      translatedText: '',
    };
    const oneGeometry: TextRegion = {
      ...noGeometry,
      id: 'one-line',
      sourceLineGeometries: [geometry('整页单行', 0)],
    };
    const result = splitOversizedRegions([noGeometry, oneGeometry], PAGE_W, PAGE_H);
    expect(result).toEqual([noGeometry, oneGeometry]);
  });

  it('源行自带 fontSize 时优先使用，quad 按行复制', () => {
    const withQuad = geometry('带四边形', 50);
    withQuad.quad = [
      { x: 60, y: 50 }, { x: 740, y: 50 }, { x: 740, y: 110 }, { x: 60, y: 110 },
    ];
    withQuad.fontSize = 44;
    const giant = oversizedRegion([withQuad, geometry('第二行', 750)]);
    const result = splitOversizedRegions([giant], PAGE_W, PAGE_H);
    expect(result[0].fontSize).toBe(44);
    expect(result[0].quad).toEqual(withQuad.quad);
    expect(result[1].fontSize).toBe(32);
    expect(result[1].quad).toBeUndefined();
  });

  it('空列表或非法页面尺寸时原样返回', () => {
    expect(splitOversizedRegions([], PAGE_W, PAGE_H)).toEqual([]);
    const region: TextRegion = {
      id: 'r', box: { x: 0, y: 0, width: 10, height: 10 }, sourceText: 'x', translatedText: '',
    };
    expect(splitOversizedRegions([region], 0, PAGE_H)).toEqual([region]);
    expect(splitOversizedRegions([region], PAGE_W, -1)).toEqual([region]);
  });
});
