export type ModelReleaseConfig = {
  repo?: string;
  fallbackRepos?: string[];
  tag?: string;
  manifestVersion?: string;
};

export type ModelManifestExpectation = {
  size: number;
  sha256: string;
};

export const DEFAULT_REPO: string;
export const DEFAULT_RELEASE_CONFIG: string;
export const DEFAULT_MODEL_DIR: string;
export const DEFAULT_MANIFEST: string;
export const CHECKSUM_ASSET: string;

export function normalizeModelTag(input: string): string;

export function parseCliArgs(argv: string[]): {
  options: Record<string, string | true>;
  positionals: string[];
};

export function readModelReleaseConfig(configPath?: string): Promise<ModelReleaseConfig>;

export function resolveModelRepos(options?: {
  explicitRepo?: string;
  config?: ModelReleaseConfig;
  env?: Record<string, string | undefined>;
}): string[];

export function collectManifestEntries(
  manifestPath?: string,
): Promise<Map<string, ModelManifestExpectation>>;

export function collectModelAssets(manifestPath?: string): Promise<string[]>;

export function assetNameFromModelUrl(value: string): string;

export function fileExists(path: string): Promise<boolean>;

export function sha256File(path: string): Promise<string>;

export function writeChecksumFile(
  files: Array<{ name: string; path: string }>,
  outputPath: string,
): Promise<Map<string, string>>;

export function parseChecksumText(text: string): Map<string, string>;
