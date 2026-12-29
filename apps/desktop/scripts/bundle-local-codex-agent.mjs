#!/usr/bin/env node
// Stages the prebuilt Local Codex Agent into the Desktop resources directory.
// The agent is built by deploy/local-agent/build.py on a native CI runner.
// Local development remains optional so frontend-only work does not require
// PyInstaller.

import { execFileSync } from "node:child_process";
import { access, chmod, copyFile, mkdir, readdir } from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..", "..");
const desktopRoot = join(repoRoot, "apps", "desktop");
const outputDir = join(desktopRoot, "resources", "local-codex-agent");

const args = process.argv.slice(2);
function argValue(name) {
  const index = args.indexOf(name);
  return index === -1 ? null : args[index + 1] ?? null;
}

const targetPlatform = argValue("--target-platform") ?? process.platform;
const targetArch = argValue("--target-arch") ?? process.arch;
const targetSpecified = args.includes("--target-platform") || args.includes("--target-arch");
const required = args.includes("--required");
const binaryName = targetPlatform === "win32" ? "multica-local-codex-agent.exe" : "multica-local-codex-agent";
const platformName = targetPlatform === "darwin" ? "mac" : targetPlatform === "win32" ? "windows" : "linux";
const archName = targetArch === "x64" ? "x64" : targetArch === "arm64" ? "arm64" : targetArch;

async function exists(path) {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function findAgent() {
  const explicit = process.env.MULTICA_LOCAL_CODEX_AGENT_BIN?.trim();
  const candidates = [
    explicit,
    join(repoRoot, "deploy", "local-agent", "dist", `${platformName}-${archName}`, binaryName),
    join(repoRoot, "deploy", "local-agent", "dist", binaryName),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (await exists(candidate)) return candidate;
  }
  // A CI job may stage the artifact under a platform directory with a
  // different filename extension. Accept exactly one executable candidate.
  const stagedDir = join(repoRoot, "deploy", "local-agent", "dist", `${platformName}-${archName}`);
  if (await exists(stagedDir)) {
    const entries = (await readdir(stagedDir)).filter((entry) => entry.startsWith("multica-local-codex-agent"));
    if (entries.length === 1) return join(stagedDir, entries[0]);
  }
  return null;
}

const source = await findAgent();
await mkdir(outputDir, { recursive: true });
if (!source) {
  if (!targetSpecified && (await exists(join(outputDir, binaryName)))) {
    console.log(`[bundle-local-codex-agent] using existing ${join(outputDir, binaryName)}`);
    process.exit(0);
  }
  const message = `[bundle-local-codex-agent] no ${platformName}/${archName} agent artifact found`;
  if (required) throw new Error(`${message}. Build deploy/local-agent/build.py on a native runner first.`);
  console.warn(`${message}; Desktop will run without local Codex support.`);
  process.exit(0);
}

const destination = join(outputDir, binaryName);
if (resolve(source) !== resolve(destination)) {
  await copyFile(source, destination);
}
await chmod(destination, 0o755);
if (targetPlatform === "darwin") {
  try {
    execFileSync("codesign", ["-s", "-", "--force", destination], { stdio: "pipe" });
  } catch {
    // Release signing is handled by electron-builder. Ad-hoc signing is best
    // effort for local development where codesign may be unavailable.
  }
}
console.log(`[bundle-local-codex-agent] bundled ${source} → ${destination}`);
