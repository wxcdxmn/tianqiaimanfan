import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";

export const DEFAULT_REPO = "DonutShinobu/ShinobuTranslator";
export const DEFAULT_RELEASE_CONFIG = "apps/extension/model-release.json";
export const DEFAULT_MODEL_DIR = "public/models";
export const DEFAULT_MANIFEST = "public/models/models.json";
export const CHECKSUM_ASSET = "models.sha256";

export async function readModelReleaseConfig(configPath = DEFAULT_RELEASE_CONFIG) {
  try {
    const parsed = JSON.parse(await readFile(resolve(configPath), "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    if (error?.code === "ENOENT") {
      return {};
    }
    throw error;
  }
}

function isRepoSlug(value) {
  return typeof value === "string" && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value.trim());
}

export function resolveModelRepos({ explicitRepo, config = {}, env = process.env } = {}) {
  const repos = [];
  const add = (value) => {
    if (!isRepoSlug(value)) {
      return;
    }
    const repo = value.trim();
    if (!repos.includes(repo)) {
      repos.push(repo);
    }
  };

  if (explicitRepo !== undefined) {
    add(explicitRepo);
  } else if (isRepoSlug(env.MODEL_REPO)) {
    add(env.MODEL_REPO);
  } else {
    add(config.repo);
  }
  if (Array.isArray(config.fallbackRepos)) {
    config.fallbackRepos.forEach(add);
  }
  if (repos.length === 0) {
    add(DEFAULT_REPO);
  }
  return repos;
}

export async function collectManifestEntries(manifestPath = DEFAULT_MANIFEST) {
  const manifest = JSON.parse(await readFile(resolve(manifestPath), "utf8"));
  const entries = new Map();
  for (const [modelName, model] of Object.entries(manifest.models ?? {})) {
    for (const [urlKey, sizeKey, hashKey] of [
      ["url", "size", "sha256"],
      ["dictUrl", "dictSize", "dictSha256"],
    ]) {
      const value = model?.[urlKey];
      if (typeof value !== "string" || value.trim() === "") {
        continue;
      }
      const asset = assetNameFromModelUrl(value);
      const size = model?.[sizeKey];
      const sha256 = model?.[hashKey];
      if (!asset) {
        continue;
      }
      if (!Number.isFinite(size) || typeof sha256 !== "string" || !/^[a-fA-F0-9]{64}$/.test(sha256)) {
        throw new Error(`Model manifest entry ${modelName}.${urlKey} (${asset}) must declare size and sha256`);
      }
      const expected = { size, sha256: sha256.toLowerCase() };
      const existing = entries.get(asset);
      if (existing && (existing.size !== expected.size || existing.sha256 !== expected.sha256)) {
        throw new Error(`Model manifest declares conflicting size/sha256 for ${asset}`);
      }
      entries.set(asset, expected);
    }
  }
  return entries;
}

export function normalizeModelTag(input) {
  if (!input || input === "latest") {
    return input ?? "latest";
  }
  if (input.startsWith("models-")) {
    return input;
  }
  const version = input.startsWith("v") ? input : `v${input}`;
  return `models-${version}`;
}

export function parseCliArgs(argv) {
  const options = {};
  const positionals = [];
  for (const arg of argv) {
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const body = arg.slice(2);
    const eq = body.indexOf("=");
    if (eq === -1) {
      options[body] = true;
    } else {
      options[body.slice(0, eq)] = body.slice(eq + 1);
    }
  }
  return { options, positionals };
}

export async function collectModelAssets(manifestPath = DEFAULT_MANIFEST) {
  const manifest = JSON.parse(await readFile(resolve(manifestPath), "utf8"));
  const assets = new Set();
  for (const model of Object.values(manifest.models ?? {})) {
    for (const key of ["url", "dictUrl"]) {
      const value = model?.[key];
      if (typeof value !== "string" || value.trim() === "") {
        continue;
      }
      const asset = assetNameFromModelUrl(value);
      if (asset) {
        assets.add(asset);
      }
    }
  }
  return [...assets].sort((a, b) => a.localeCompare(b));
}

export function assetNameFromModelUrl(value) {
  try {
    const url = new URL(value, "https://example.invalid/");
    return basename(url.pathname);
  } catch {
    return basename(value);
  }
}

export async function fileExists(path) {
  try {
    const info = await stat(path);
    return info.isFile() && info.size > 0;
  } catch {
    return false;
  }
}

export function sha256File(path) {
  return new Promise((resolveHash, rejectHash) => {
    const hash = createHash("sha256");
    const stream = createReadStream(path);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", rejectHash);
    stream.on("end", () => resolveHash(hash.digest("hex")));
  });
}

export async function writeChecksumFile(files, outputPath) {
  const lines = [];
  const checksums = new Map();
  for (const file of files) {
    const hash = await sha256File(file.path);
    checksums.set(file.name, hash);
    lines.push(`${hash}  ${file.name}`);
  }
  await writeFile(outputPath, `${lines.join("\n")}\n`, "utf8");
  return checksums;
}

export function parseChecksumText(text) {
  const out = new Map();
  for (const rawLine of text.split(/\r?\n/g)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (match) {
      out.set(match[2].trim(), match[1].toLowerCase());
    }
  }
  return out;
}
