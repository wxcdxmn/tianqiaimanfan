#!/usr/bin/env node
import { createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import {
  CHECKSUM_ASSET,
  DEFAULT_MANIFEST,
  DEFAULT_MODEL_DIR,
  DEFAULT_RELEASE_CONFIG,
  assetNameFromModelUrl,
  collectManifestEntries,
  fileExists,
  normalizeModelTag,
  parseChecksumText,
  parseCliArgs,
  readModelReleaseConfig,
  resolveModelRepos,
  sha256File,
} from "./model-release-assets.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function usage() {
  console.log(`Usage: node scripts/download-models.mjs [version] [options]

Downloads model assets listed in public/models/models.json from a models-* GitHub Release.
Repositories are resolved from ${DEFAULT_RELEASE_CONFIG} (repo + fallbackRepos).
Each asset must match the size and SHA-256 declared in models.json.

Version:
  latest                 Find the newest models-* release (default)
  0.4.0 | v0.4.0         Normalized to models-v0.4.0
  models-v0.4.0          Used as-is

Options:
  --repo=<owner/name>    Override the primary GitHub repository (fallbacks from config still apply)
  --manifest=<path>      Model manifest (default: ${DEFAULT_MANIFEST})
  --dest=<path>          Download directory (default: ${DEFAULT_MODEL_DIR})
  --force                Re-download existing files
  --use-verified-existing
                         Skip network when every existing asset matches models.json size/SHA-256
  --dry-run              Print what would be downloaded
  --help                 Show this help
`);
}

function resolveFromRoot(path) {
  return resolve(ROOT, path);
}

function githubHeaders(extra = {}) {
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  return {
    "Accept": "application/vnd.github+json",
    "User-Agent": "ShinobuTranslator-model-scripts",
    ...(token ? { "Authorization": `Bearer ${token}` } : {}),
    ...extra,
  };
}

async function resolveLatestModelTag(repo) {
  const url = `https://api.github.com/repos/${repo}/releases?per_page=100`;
  const response = await fetch(url, { headers: githubHeaders() });
  if (!response.ok) {
    throw new Error(`Failed to list releases: ${response.status} ${response.statusText}`);
  }
  const releases = await response.json();
  const release = releases.find(
    (item) => typeof item.tag_name === "string" && item.tag_name.startsWith("models-"),
  );
  if (!release) {
    throw new Error(`No models-* release found in ${repo}`);
  }
  return release.tag_name;
}

async function fetchTextIfExists(url) {
  const response = await fetch(url, {
    headers: githubHeaders({ "Accept": "text/plain,application/octet-stream,*/*" }),
  });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
  }
  return response.text();
}

async function downloadFile(url, targetPath) {
  const tempPath = `${targetPath}.download-${process.pid}.tmp`;
  const response = await fetch(url, { headers: githubHeaders({ "Accept": "application/octet-stream" }) });
  if (!response.ok) {
    throw new Error(`Failed to download ${url}: ${response.status} ${response.statusText}`);
  }
  if (!response.body) {
    throw new Error(`No response body for ${url}`);
  }
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(tempPath));
    await rename(tempPath, targetPath);
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
}

function releaseUrl(repo, tag, asset) {
  return `https://github.com/${repo}/releases/download/${tag}/${asset}`;
}

async function verifyAsset(filePath, asset, expected) {
  const info = await stat(filePath);
  if (info.size !== expected.size) {
    throw new Error(`Size mismatch for ${asset}: expected ${expected.size}, got ${info.size}`);
  }
  const actual = await sha256File(filePath);
  if (actual !== expected.sha256) {
    throw new Error(`SHA-256 mismatch for ${asset}: expected ${expected.sha256}, got ${actual}`);
  }
}

async function downloadAssetWithFallback(asset, expected, { repos, tag, targetPath }) {
  const failures = [];
  for (const repo of repos) {
    const url = releaseUrl(repo, tag, asset);
    try {
      console.log(`Download ${asset} from ${repo}/${tag}`);
      await downloadFile(url, targetPath);
      await verifyAsset(targetPath, asset, expected);
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${repo}: ${message}`);
      await rm(targetPath, { force: true });
      console.warn(`Attempt failed for ${asset} on ${repo}/${tag}: ${message}`);
    }
  }
  throw new Error(
    `Failed to download ${asset} from all configured model releases:\n${failures.map((line) => `  - ${line}`).join("\n")}`,
  );
}

async function existingAssetsMatchManifest(manifestPath, destDir) {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  for (const model of Object.values(manifest.models ?? {})) {
    for (const [urlKey, sizeKey, hashKey] of [
      ["url", "size", "sha256"],
      ["dictUrl", "dictSize", "dictSha256"],
    ]) {
      const url = model?.[urlKey];
      if (typeof url !== "string" || !url) continue;
      const expectedSize = model?.[sizeKey];
      const expectedHash = model?.[hashKey];
      if (!Number.isFinite(expectedSize) || typeof expectedHash !== "string") return false;
      const path = join(destDir, assetNameFromModelUrl(url));
      if (!await fileExists(path) || (await stat(path)).size !== expectedSize) return false;
      if (await sha256File(path) !== expectedHash.toLowerCase()) return false;
    }
  }
  return true;
}

async function main() {
  const { options, positionals } = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    usage();
    return;
  }

  const config = await readModelReleaseConfig(resolveFromRoot(DEFAULT_RELEASE_CONFIG));
  const explicitRepo = typeof options.repo === "string" ? options.repo : undefined;
  const repos = resolveModelRepos({ explicitRepo, config });
  const manifestPath = resolveFromRoot(String(options.manifest ?? DEFAULT_MANIFEST));
  const destDir = resolveFromRoot(String(options.dest ?? DEFAULT_MODEL_DIR));
  const force = options.force === true;
  const useVerifiedExisting = options["use-verified-existing"] === true;
  const dryRun = options["dry-run"] === true;
  const requestedTag = positionals[0] ?? process.env.MODEL_RELEASE_TAG ?? "latest";

  let tag = normalizeModelTag(requestedTag);
  if (tag === "latest") {
    let lastError;
    for (const repo of repos) {
      try {
        tag = await resolveLatestModelTag(repo);
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (tag === "latest") {
      throw lastError instanceof Error ? lastError : new Error("No models-* release found");
    }
  }

  const entries = await collectManifestEntries(manifestPath);
  const assets = [...entries.keys()].sort((a, b) => a.localeCompare(b));

  console.log(`Model release: ${tag}`);
  console.log(`Repositories (in order): ${repos.join(", ")}`);
  console.log(`Manifest: ${manifestPath}`);
  console.log(`Destination: ${destDir}`);
  for (const asset of assets) {
    const expected = entries.get(asset);
    console.log(`  - ${asset} (${expected.size} bytes, sha256 ${expected.sha256.slice(0, 12)}...)`);
  }

  if (dryRun) {
    for (const asset of assets) {
      for (const repo of repos) {
        console.log(`  ${asset} <- ${releaseUrl(repo, tag, asset)}`);
      }
    }
    return;
  }

  await mkdir(destDir, { recursive: true });

  if (!force && useVerifiedExisting && await existingAssetsMatchManifest(manifestPath, destDir)) {
    console.log("All existing model assets match models.json; network download skipped.");
    return;
  }

  let checksumText = null;
  let checksumRepo = null;
  for (const repo of repos) {
    try {
      const text = await fetchTextIfExists(releaseUrl(repo, tag, CHECKSUM_ASSET));
      if (text) {
        checksumText = text;
        checksumRepo = repo;
        break;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`Could not read ${CHECKSUM_ASSET} from ${repo}/${tag}: ${message}`);
    }
  }
  const checksums = checksumText ? parseChecksumText(checksumText) : new Map();
  if (checksumText) {
    await writeFile(join(destDir, CHECKSUM_ASSET), checksumText, "utf8");
    console.log(`Saved ${CHECKSUM_ASSET} from ${checksumRepo}/${tag}`);
    for (const [asset, expected] of entries) {
      const declared = checksums.get(asset);
      if (declared && declared !== expected.sha256) {
        throw new Error(
          `${CHECKSUM_ASSET} from ${checksumRepo} disagrees with models.json for ${asset}: ${declared} !== ${expected.sha256}`,
        );
      }
    }
  } else {
    console.log(`${CHECKSUM_ASSET} not found in any configured repository; verifying against models.json only`);
  }

  for (const asset of assets) {
    const expected = entries.get(asset);
    const targetPath = join(destDir, asset);
    if (!force && await fileExists(targetPath)) {
      try {
        await verifyAsset(targetPath, asset, expected);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Existing ${asset} failed verification (${message}). Re-run with --force to re-download.`);
      }
      console.log(`Skip existing ${asset} (verified)`);
      continue;
    }

    await downloadAssetWithFallback(asset, expected, { repos, tag, targetPath });
    console.log(`Verified ${asset} (size + sha256)`);
  }

  console.log("Model download complete.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
