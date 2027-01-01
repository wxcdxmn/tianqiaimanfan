import { describe, expect, it } from 'vitest';
import { filterOcrNoiseFragments, isOcrNoiseFragment } from '../../packages/image-pipeline/src/pipeline/ocrNoiseFragment';

describe('isOcrNoiseFragment', () => {
  it('flags blank and whitespace-only sources', () => {
    expect(isOcrNoiseFragment('')).toBe(true);
    expect(isOcrNoiseFragment('   ')).toBe(true);
  });

  it('flags short latin/digit fragments seen in production logs', () => {
    for (const fragment of ['F', 'r', 'o', '2', '7', 'SI', 'cmb', 'SP.NE', 'RTE!', 'MMM-', 'GN 0', '000', 'OK!', 'V-VA...']) {
      expect(isOcrNoiseFragment(fragment), fragment).toBe(true);
    }
  });

  it('flags pure punctuation or symbol runs', () => {
    for (const fragment of ['...', '?!!', '——', '『』']) {
      expect(isOcrNoiseFragment(fragment), fragment).toBe(true);
    }
  });

  it('keeps real short lines that contain CJK, kana or hangul', () => {
    for (const line of ['啊', '你', 'は？', '출발!', '嗯。', '嘘…']) {
      expect(isOcrNoiseFragment(line), line).toBe(false);
    }
  });

  it('keeps longer latin text for other defenses to handle', () => {
    expect(isOcrNoiseFragment('ESCANESPNE')).toBe(false);
    expect(isOcrNoiseFragment('I AM FINE')).toBe(false);
  });
});

describe('filterOcrNoiseFragments', () => {
  it('splits regions into kept and filtered with translationFailed always filtered', () => {
    const regions = [
      { id: 'noise', sourceText: 'RTE!', translationFailed: false },
      { id: 'line', sourceText: '출발!', translationFailed: false },
      { id: 'failed', sourceText: '这是正常台词', translationFailed: true },
      { id: 'blank', sourceText: '  ', translationFailed: false },
    ];
    const { kept, filtered } = filterOcrNoiseFragments(regions);
    expect(kept.map((r) => r.id)).toEqual(['line']);
    expect(filtered.map((r) => r.id)).toEqual(['noise', 'failed', 'blank']);
  });
});
