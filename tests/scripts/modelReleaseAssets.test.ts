import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_REPO,
  collectManifestEntries,
  resolveModelRepos,
} from '../../scripts/model-release-assets.mjs';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('model release repository resolution', () => {
  it('prefers the configured primary repository and keeps fallbacks in order', () => {
    const repos = resolveModelRepos({
      config: {
        repo: 'wxcdxmn/tianqiaimanfan',
        fallbackRepos: ['DonutShinobu/ShinobuTranslator'],
      },
      env: {},
    });
    expect(repos).toEqual(['wxcdxmn/tianqiaimanfan', 'DonutShinobu/ShinobuTranslator']);
  });

  it('lets MODEL_REPO override the config primary repo', () => {
    const repos = resolveModelRepos({
      config: { repo: 'wxcdxmn/tianqiaimanfan', fallbackRepos: ['DonutShinobu/ShinobuTranslator'] },
      env: { MODEL_REPO: 'someone/fork' },
    });
    expect(repos).toEqual(['someone/fork', 'DonutShinobu/ShinobuTranslator']);
  });

  it('lets --repo override without dropping configured fallbacks and dedupes entries', () => {
    const repos = resolveModelRepos({
      explicitRepo: 'DonutShinobu/ShinobuTranslator',
      config: { repo: 'wxcdxmn/tianqiaimanfan', fallbackRepos: ['DonutShinobu/ShinobuTranslator'] },
      env: {},
    });
    expect(repos).toEqual(['DonutShinobu/ShinobuTranslator']);
  });

  it('falls back to the upstream repository when nothing is configured', () => {
    expect(resolveModelRepos({ config: {}, env: {} })).toEqual([DEFAULT_REPO]);
  });

  it('ignores malformed repository slugs', () => {
    const repos = resolveModelRepos({
      config: { repo: 'not a repo', fallbackRepos: ['ok/repo', '', 42 as unknown as string] },
      env: { MODEL_REPO: 'bad' },
    });
    expect(repos).toEqual(['ok/repo']);
  });
});

describe('model manifest asset expectations', () => {
  function fixture(manifest: unknown) {
    const directory = mkdtempSync(join(tmpdir(), 'shinobu-model-manifest-'));
    temporaryDirectories.push(directory);
    const path = join(directory, 'models.json');
    writeFileSync(path, JSON.stringify(manifest), 'utf8');
    return path;
  }

  it('collects size and sha256 for both model files and dictionaries', async () => {
    const hash = 'a'.repeat(64);
    const dictHash = 'b'.repeat(64);
    const entries = await collectManifestEntries(fixture({
      models: {
        detector: { url: '/models/detector.ort', size: 10, sha256: hash },
        ocr: {
          url: '/models/ocr.onnx',
          size: 20,
          sha256: hash.toUpperCase(),
          dictUrl: '/models/ocr_dict.txt',
          dictSize: 30,
          dictSha256: dictHash,
        },
      },
    }));
    expect([...entries.keys()].sort()).toEqual(['detector.ort', 'ocr.onnx', 'ocr_dict.txt']);
    expect(entries.get('detector.ort')).toEqual({ size: 10, sha256: hash });
    expect(entries.get('ocr.onnx')).toEqual({ size: 20, sha256: hash });
    expect(entries.get('ocr_dict.txt')).toEqual({ size: 30, sha256: dictHash });
  });

  it('rejects manifest entries without a declared size or sha256', async () => {
    await expect(collectManifestEntries(fixture({
      models: { detector: { url: '/models/detector.ort', size: 10 } },
    }))).rejects.toThrow(/must declare size and sha256/);
  });

  it('rejects conflicting declarations for the same asset', async () => {
    const hash = 'a'.repeat(64);
    const other = 'c'.repeat(64);
    await expect(collectManifestEntries(fixture({
      models: {
        first: { url: '/models/shared.onnx', size: 10, sha256: hash },
        second: { url: '/models/shared.onnx', size: 10, sha256: other },
      },
    }))).rejects.toThrow(/conflicting size\/sha256/);
  });
});
