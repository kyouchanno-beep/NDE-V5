/**
 * NDE Local Workbench Launcher & Safe Auto-Updater Core (Zero External Dependencies).
 *
 * Pure Node.js ESM module using only built-in modules so it runs immediately on a fresh
 * machine or GitHub ZIP extract before `npm install` has ever executed.
 *
 * Safety invariants:
 * - NEVER runs destructive git operations (`git reset --hard`, `git clean`, force checkout,
 *   auto-commit, or auto-push).
 * - Fast-forward ONLY (`git merge --ff-only`) on clean `main` branch.
 * - NEVER deletes, overwrites, uploads, or logs private local data (`config.json`, `.env*`,
 *   Eval history, caches, single-brain runs, imported RP snapshots).
 * - Excludes large non-runtime research folders (`REF/doc`, `REF/GAL_RESEARCH`) via Git
 *   partial clone + sparse-checkout while retaining all runtime/test-required `REF/R01`–`R08`.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

export const DEFAULT_REPO_URL = "https://github.com/kyouchanno-beep/NDE-V5.git";
export const DEFAULT_BRANCH = "main";
export const DEFAULT_PORT = 3000;
export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_FETCH_TIMEOUT_MS = 25_000;
export const DEFAULT_CLONE_TIMEOUT_MS = 180_000;

/**
 * Large non-runtime research folders (~17 MB) excluded by sparse-checkout.
 * All runtime/test-required folders (REF/R01..REF/R08, DOC, public, nde-v5, eval, curator, src)
 * remain fully checked out.
 */
export const DEFAULT_SPARSE_EXCLUDE_PATHS = Object.freeze(["REF/doc", "REF/GAL_RESEARCH"]);

export const LAUNCHER_SETTINGS_FILENAME = "launcher-settings.json";
export const DEPS_STAMP_REL_PATH = path.join("node_modules", ".nde-deps-stamp.json");

/**
 * Shared npm install arguments used by the launcher.
 * Repo tracks `bun.lock` (not `package-lock.json`); `--no-package-lock` guarantees
 * launcher-triggered installs never generate an untracked `package-lock.json`.
 */
export const NPM_INSTALL_ARGS = Object.freeze([
  "install",
  "--no-package-lock",
  "--no-audit",
  "--no-fund",
]);

/**
 * Narrow allowlist of purely untracked (`?? `) launcher/npm-generated artifacts that must not
 * block fast-forward updates on repos created before `.gitignore` excluded `package-lock.json`.
 * Tracked modifications (e.g. ` M package-lock.json`) and ALL other untracked files STILL block.
 */
const IGNORABLE_UNTRACKED_PORCELAIN_LINES = new Set(["?? package-lock.json"]);

const PRIVATE_ENV_FILENAMES = Object.freeze([".env", ".env.local"]);
const LEGACY_HASH_DIR_RE = /^[0-9a-f]{12}$/;
const SAFE_RECORD_ID_RE = /^[A-Za-z0-9_-]{2,120}$/;

export const INDEX_MIGRATION_VERSION = 2;

/**
 * Exhaustive registry of all index-dependent local stores under `getEvalLocalDir()`.
 * `config.json` is intentionally excluded: model configs / API keys are NEVER spliced across sources.
 */
export const INDEXED_STORE_SPECS = Object.freeze([
  Object.freeze({
    key: "runs",
    indexRelPath: "runs-index.json",
    entityDirRelPath: "runs",
    mode: "object",
    idField: "runId",
    sortField: "createdAt",
  }),
  Object.freeze({
    key: "single-brain-runs",
    indexRelPath: "single-brain-runs/index.json",
    entityDirRelPath: "single-brain-runs",
    mode: "object",
    idField: "runId",
    sortField: "createdAt",
  }),
  Object.freeze({
    key: "snapshots",
    indexRelPath: "snapshots/index.json",
    entityDirRelPath: "snapshots",
    mode: "string_id",
    idField: "snapshotId",
    sortField: "createdAt",
  }),
  Object.freeze({
    key: "batch0",
    indexRelPath: "batch0/index.json",
    entityDirRelPath: "batch0/runs",
    mode: "object",
    idField: "runId",
    sortField: "createdAt",
  }),
  Object.freeze({
    key: "phase2",
    indexRelPath: "phase2/index.json",
    entityDirRelPath: "phase2/runs",
    mode: "object",
    idField: "runId",
    sortField: "createdAt",
  }),
  Object.freeze({
    key: "cu-proto-runs",
    indexRelPath: "cu-proto-runs/index.json",
    entityDirRelPath: "cu-proto-runs",
    mode: "object",
    idField: "runId",
    sortField: "createdAt",
  }),
]);

const MANAGED_INDEX_REL_PATHS = new Set(INDEXED_STORE_SPECS.map((s) => s.indexRelPath));

export function validateRepoUrl(repoUrl) {
  const raw = String(repoUrl || "").trim();
  if (!raw) {
    return { ok: false, error: "仓库地址不能为空。" };
  }
  if (raw.startsWith("-") || /[\r\n\0]/.test(raw)) {
    return { ok: false, error: "仓库地址包含非法字符。" };
  }
  if (/^https?:\/\/\S+$/i.test(raw) || /^file:\/\/\S+$/i.test(raw)) {
    return { ok: true, normalized: raw };
  }
  // Allow existing local filesystem repo paths (used by offline tests and local bare mirrors)
  if (existsSync(raw)) {
    return { ok: true, normalized: path.resolve(raw) };
  }
  return {
    ok: false,
    error: `不支持的仓库地址格式（仅支持 https:// 或本地已有仓库路径）：${raw}`,
  };
}

export function validateBranchName(branch) {
  const raw = String(branch || "").trim();
  if (!raw) {
    return { ok: false, error: "分支名不能为空。" };
  }
  if (
    raw.startsWith("-") ||
    raw.includes("..") ||
    raw.includes("@{") ||
    !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(raw)
  ) {
    return { ok: false, error: `非法分支名：${raw}` };
  }
  return { ok: true, normalized: raw };
}

export function validatePort(portInput, fallback = DEFAULT_PORT) {
  if (portInput === undefined || portInput === null || String(portInput).trim() === "") {
    return fallback;
  }
  const n = Number(portInput);
  if (!Number.isInteger(n) || n < 1024 || n > 65535) {
    return fallback;
  }
  return n;
}

function buildGitEnv(extraEnv = {}) {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
    LC_ALL: "C",
    LANG: "C",
    ...extraEnv,
  };
}

export function runGit(args, options = {}) {
  const {
    cwd,
    timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
    extraEnv,
  } = options;
  try {
    const stdout = execFileSync("git", args, {
      cwd,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: timeoutMs,
      env: buildGitEnv(extraEnv),
      windowsHide: true,
    });
    return { ok: true, stdout: stdout.trimEnd(), stderr: "", exitCode: 0 };
  } catch (err) {
    const e = err || {};
    const stderr = typeof e.stderr === "string" ? e.stderr.trim() : "";
    const stdout = typeof e.stdout === "string" ? e.stdout.trim() : "";
    const timedOut = e.code === "ETIMEDOUT" || Boolean(e.killed && e.signal);
    const notFound = e.code === "ENOENT";
    return {
      ok: false,
      stdout,
      stderr: stderr || (e instanceof Error ? e.message : String(e)),
      exitCode: typeof e.status === "number" ? e.status : -1,
      timedOut,
      notFound,
    };
  }
}

export function checkEnvironment(options = {}) {
  const execCheck = options.execCheck || ((cmd, args) => {
    try {
      const out = execFileSync(cmd, args, {
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 8000,
        windowsHide: true,
      });
      return { ok: true, version: out.trim().split(/\r?\n/)[0] || "" };
    } catch {
      return { ok: false, version: "" };
    }
  });

  const nodeRes = execCheck(process.execPath || "node", ["--version"]);
  const gitRes = execCheck("git", ["--version"]);

  // On Windows Node 22+, invoking `npm.cmd` directly with shell:false throws EINVAL.
  // Check bundled npm-cli.js first, then fall back to `npm --version` via shell-safe check.
  const npmCheck = () => {
    const npmCliPath = resolveNpmCliScript();
    if (npmCliPath) {
      return execCheck(process.execPath, [npmCliPath, "--version"]);
    }
    if (process.platform === "win32") {
      try {
        const res = spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", "npm --version"], {
          encoding: "utf-8",
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 8000,
          windowsHide: true,
        });
        if (res.status === 0) {
          return { ok: true, version: (res.stdout || "").trim().split(/\r?\n/)[0] || "" };
        }
      } catch {
        // fall through
      }
      return { ok: false, version: "" };
    }
    return execCheck("npm", ["--version"]);
  };

  const npmRes = options.execCheck ? execCheck("npm", ["--version"]) : npmCheck();

  const missing = [];
  const hints = [];
  if (!nodeRes.ok) {
    missing.push("node");
    hints.push("未检测到 Node.js：请访问 https://nodejs.org/ 下载安装 LTS 长期支持版，安装完成后重新双击启动脚本。");
  } else {
    const majorMatch = nodeRes.version.match(/v?(\d+)/);
    const major = majorMatch ? Number(majorMatch[1]) : 0;
    if (major > 0 && major < 18) {
      missing.push("node>=18");
      hints.push(`当前 Node.js 版本过低（${nodeRes.version}），请升级到 Node.js 18 或更高 LTS 版本：https://nodejs.org/`);
    }
  }
  if (!npmRes.ok) {
    missing.push("npm");
    hints.push("未检测到 npm：通常随 Node.js 一同安装，请重新安装 Node.js LTS：https://nodejs.org/");
  }
  if (!gitRes.ok) {
    missing.push("git");
    hints.push("未检测到 Git：自动更新需要 Git，请下载安装 Git for Windows：https://git-scm.com/download/win （安装时全部点“下一步”即可；若暂时不想安装，可直接双击「直接启动 NDE 工坊.bat」离线启动）。");
  }

  return {
    ok: missing.length === 0,
    canRunDirect: !missing.includes("node") && !missing.includes("node>=18") && !missing.includes("npm"),
    canAutoUpdate: missing.length === 0,
    missing,
    nodeVersion: nodeRes.version,
    npmVersion: npmRes.version,
    gitVersion: gitRes.version,
    hints,
  };
}

export function resolveNpmCliScript(nodeExecPath = process.execPath) {
  if (!nodeExecPath) return null;
  const binDir = path.dirname(nodeExecPath);
  const candidates = [
    path.join(binDir, "node_modules", "npm", "bin", "npm-cli.js"),
    path.resolve(binDir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Matches `eval/config-store.ts` `getEvalLocalDir()` legacy hash formula verbatim
 * so existing ZIP/repo user data is discovered accurately during migration.
 */
export function computeLegacyEvalHashDir(repoDir, homeDir = os.homedir()) {
  const repoHash = createHash("sha256")
    .update(path.resolve(repoDir))
    .digest("hex")
    .slice(0, 12);
  return path.join(homeDir, ".nde-eval-workbench", repoHash);
}

export function getDefaultSharedDataDir(homeDir = os.homedir()) {
  return path.join(homeDir, ".nde-eval-workbench", "shared-data");
}

export function getLauncherSettingsPath(homeDir = os.homedir()) {
  return path.join(homeDir, ".nde-eval-workbench", LAUNCHER_SETTINGS_FILENAME);
}

export function readLauncherSettings(homeDir = os.homedir()) {
  const settingsPath = getLauncherSettingsPath(homeDir);
  if (!existsSync(settingsPath)) return null;
  try {
    const raw = readFileSync(settingsPath, "utf-8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return {
      version: 1,
      repoDir: typeof parsed.repoDir === "string" && parsed.repoDir.trim() ? path.resolve(parsed.repoDir) : "",
      dataDir: typeof parsed.dataDir === "string" && parsed.dataDir.trim() ? path.resolve(parsed.dataDir) : "",
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
      legacyHashScanCompleted: Boolean(parsed.legacyHashScanCompleted),
      indexMigrationVersion:
        typeof parsed.indexMigrationVersion === "number" && Number.isFinite(parsed.indexMigrationVersion)
          ? parsed.indexMigrationVersion
          : 0,
      migratedFromDirs: Array.isArray(parsed.migratedFromDirs)
        ? parsed.migratedFromDirs.filter((x) => typeof x === "string")
        : [],
    };
  } catch {
    return null;
  }
}

export function writeLauncherSettings(homeDir = os.homedir(), settings) {
  const settingsPath = getLauncherSettingsPath(homeDir);
  const dir = path.dirname(settingsPath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const payload = {
    version: 1,
    repoDir: settings.repoDir ? path.resolve(settings.repoDir) : "",
    dataDir: settings.dataDir ? path.resolve(settings.dataDir) : "",
    updatedAt: new Date().toISOString(),
    legacyHashScanCompleted: Boolean(settings.legacyHashScanCompleted),
    indexMigrationVersion:
      typeof settings.indexMigrationVersion === "number" && Number.isFinite(settings.indexMigrationVersion)
        ? settings.indexMigrationVersion
        : 0,
    migratedFromDirs: Array.from(
      new Set((settings.migratedFromDirs || []).filter((x) => typeof x === "string" && x.trim()))
    ),
  };
  const tmpPath = `${settingsPath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: "utf-8", mode: 0o600 });
  renameSync(tmpPath, settingsPath);
  try {
    chmodSync(settingsPath, 0o600);
  } catch {
    // Windows ACLs ignore POSIX chmod
  }
  return payload;
}

export function isPathInside(candidatePath, parentPath) {
  const rel = path.relative(path.resolve(parentPath), path.resolve(candidatePath));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function hashFileSha256Short(filePath) {
  try {
    return createHash("sha256").update(readFileSync(filePath)).digest("hex").slice(0, 12);
  } catch {
    return "";
  }
}

function hashCanonicalJsonShort(value) {
  return createHash("sha256")
    .update(JSON.stringify(sortObjectKeysDeep(value)))
    .digest("hex")
    .slice(0, 12);
}

function toPosixRelPath(rootDir, fullPath) {
  return path.relative(rootDir, fullPath).split(path.sep).join("/");
}

function detectStoreAndIdFromRelPath(relPosix) {
  if (relPosix === "config.json") {
    return { store: "config", id: "config.json" };
  }
  for (const spec of INDEXED_STORE_SPECS) {
    const prefix = `${spec.entityDirRelPath}/`;
    if (relPosix.startsWith(prefix) && relPosix.endsWith(".json")) {
      const rest = relPosix.slice(prefix.length);
      if (!rest.includes("/") && rest !== "index.json") {
        return { store: spec.key, id: rest.slice(0, -5) };
      }
    }
  }
  return { store: "other", id: relPosix };
}

/**
 * Recursively copies missing files from `srcDir` into `destDir`.
 * Strictly non-destructive:
 * - Never overwrites an existing file in `destDir`.
 * - Never deletes or modifies anything in `srcDir`.
 * - Skips symbolic links to avoid symlink traversal hazards.
 * - Never logs file contents or API keys; compares SHA-256 hashes only to diagnose same-ID conflicts.
 */
export function copyMissingTreeNonDestructive(srcDir, destDir, stats = null, options = null) {
  const counter = stats || { copiedFiles: 0, skippedExisting: 0, skippedSymlinks: 0 };
  const opts = options || {};
  const resolvedSrc = path.resolve(srcDir);
  const resolvedDest = path.resolve(destDir);
  const rootSrc = path.resolve(opts.rootSrcDir || resolvedSrc);
  const skipRelativePaths = opts.skipRelativePaths || null;
  const conflicts = Array.isArray(opts.conflicts) ? opts.conflicts : null;

  if (!existsSync(resolvedSrc)) return counter;
  if (resolvedSrc === resolvedDest || isPathInside(resolvedDest, resolvedSrc)) {
    return counter;
  }

  mkdirSync(resolvedDest, { recursive: true, mode: 0o700 });
  const entries = readdirSync(resolvedSrc);
  for (const name of entries) {
    const srcEntry = path.join(resolvedSrc, name);
    const destEntry = path.join(resolvedDest, name);
    let st;
    try {
      st = lstatSync(srcEntry);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) {
      counter.skippedSymlinks += 1;
      continue;
    }
    if (st.isDirectory()) {
      copyMissingTreeNonDestructive(srcEntry, destEntry, counter, {
        ...opts,
        rootSrcDir: rootSrc,
      });
    } else if (st.isFile()) {
      const relPosix = toPosixRelPath(rootSrc, srcEntry);
      if (skipRelativePaths && skipRelativePaths.has(relPosix)) {
        continue;
      }
      if (existsSync(destEntry)) {
        counter.skippedExisting += 1;
        if (conflicts) {
          const srcHash = hashFileSha256Short(srcEntry);
          const destHash = hashFileSha256Short(destEntry);
          if (srcHash && destHash && srcHash !== destHash) {
            const { store, id } = detectStoreAndIdFromRelPath(relPosix);
            conflicts.push({
              kind: store === "config" ? "config_conflict" : "entity_conflict",
              store,
              id,
              relativePath: relPosix,
              sourceDir: rootSrc,
              targetHash: destHash,
              sourceHash: srcHash,
              reason:
                store === "config"
                  ? "多来源存在不同的模型配置，已保留目标 config.json（不自动拼接不同来源的模型配置与 API Key）"
                  : "同 ID 记录文件内容不同，已保留目标已有文件，未覆盖",
            });
          }
        }
      } else {
        copyFileSync(srcEntry, destEntry);
        if (name === "config.json" || name.startsWith(".env")) {
          try {
            chmodSync(destEntry, 0o600);
          } catch {
            // ignore on Windows
          }
        }
        counter.copiedFiles += 1;
      }
    }
  }
  return counter;
}

function readJsonFileSafe(filePath) {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf-8"));
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf-8");
  renameSync(tmpPath, filePath);
}

/**
 * Reconstructs a valid index entry directly from an entity `.json` file inside `shared-data/`
 * when recovering orphaned files (e.g., users who migrated under v1 before index merging existed
 * and whose original legacy index file is no longer present).
 */
export function reconstructIndexEntryFromEntityFile(spec, entityFilePath, expectedId) {
  const rec = readJsonFileSafe(entityFilePath);
  if (!rec || typeof rec !== "object" || Array.isArray(rec)) return null;

  if (spec.key === "snapshots") {
    const snapId = typeof rec.snapshotId === "string" ? rec.snapshotId.trim() : "";
    if (!snapId || snapId !== expectedId || !SAFE_RECORD_ID_RE.test(snapId)) return null;
    return snapId;
  }

  const runId = typeof rec.runId === "string" ? rec.runId.trim() : "";
  if (!runId || runId !== expectedId || !SAFE_RECORD_ID_RE.test(runId)) return null;

  if (spec.key === "single-brain-runs") {
    const checks = Array.isArray(rec.checks) ? rec.checks : [];
    const callStats = rec.callStats && typeof rec.callStats === "object" ? rec.callStats : {};
    return {
      runId,
      createdAt: typeof rec.createdAt === "string" ? rec.createdAt : "",
      sourceKind: rec.sourceKind || "snapshot",
      sourceId: rec.sourceId || "",
      title: rec.title || runId,
      mode: rec.mode || "tick",
      baseFloor: typeof rec.baseFloor === "number" ? rec.baseFloor : 0,
      promptVariant: rec.promptVariant || "production",
      promptVariantLabel: rec.promptVariantLabel || "生产基线",
      commitStatus: rec.commitStatus || "ok",
      requestedModel: callStats.requestedModel || "",
      actualModel: callStats.actualModel || "",
      durationMs: typeof callStats.durationMs === "number" ? callStats.durationMs : 0,
      promptTokens: typeof callStats.promptTokens === "number" ? callStats.promptTokens : 0,
      completionTokens: typeof callStats.completionTokens === "number" ? callStats.completionTokens : 0,
      estCostUsd: typeof callStats.estCostUsd === "number" ? callStats.estCostUsd : null,
      actualNetworkDispatches:
        typeof callStats.actualNetworkDispatches === "number" ? callStats.actualNetworkDispatches : 0,
      checksPassed: checks.filter((c) => c && c.passed).length,
      checksTotal: checks.length,
    };
  }

  if (spec.key === "runs") {
    const mf = rec.modelFingerprint && typeof rec.modelFingerprint === "object" ? rec.modelFingerprint : {};
    return {
      runId,
      createdAt: typeof rec.createdAt === "string" ? rec.createdAt : "",
      updatedAt: typeof rec.updatedAt === "string" ? rec.updatedAt : rec.createdAt || "",
      status: rec.status || "completed",
      preset: rec.preset || "quick",
      presetLabel: rec.presetLabel || rec.preset || "quick",
      includeHoldout: Boolean(rec.includeHoldout),
      useCache: Boolean(rec.useCache),
      cachePolicy: rec.cachePolicy || "reuse_all",
      engineVersion: rec.engineVersion || "",
      datasetVersion: rec.datasetVersion || "",
      codeFingerprint: rec.codeFingerprint,
      modelFingerprintHash: rec.modelFingerprintHash || "",
      parentRunId: rec.parentRunId,
      driftNotice: rec.driftNotice,
      syncModel: mf.sync?.model || "(未配置)",
      brainModel: mf.brain?.model || "(未配置)",
      proseModel: mf.prose?.reusedBrain
        ? `${mf.brain?.model || "(未配置)"} (复用 Brain)`
        : mf.prose?.model || "(未配置)",
      isBaseline: Boolean(rec.isBaseline),
      baselineLabel: rec.baselineLabel,
      metrics: rec.metrics || {},
      stages: Array.isArray(rec.stages) ? rec.stages : [],
    };
  }

  if (spec.key === "batch0") {
    const preflight = rec.rolePreflight && typeof rec.rolePreflight === "object" ? rec.rolePreflight : {};
    const metrics = rec.metrics && typeof rec.metrics === "object" ? rec.metrics : {};
    return {
      runId,
      kind: rec.kind || "prose",
      pack: rec.pack || "",
      packLabel: rec.packLabel || "",
      createdAt: typeof rec.createdAt === "string" ? rec.createdAt : "",
      updatedAt: typeof rec.updatedAt === "string" ? rec.updatedAt : rec.createdAt || "",
      status: rec.status || "completed",
      effectiveModel: preflight.effectiveModel || "(未配置)",
      reusedBrain: Boolean(preflight.reusedBrain),
      okUnits: Number(metrics.okUnits) || 0,
      incompleteUnits: Number(metrics.incompleteUnits) || 0,
      modelMismatchUnits: Number(metrics.modelMismatchUnits) || 0,
      totalUnits: Number(metrics.totalUnits) || 0,
      actualHttpDispatches: Number(metrics.actualHttpDispatches) || 0,
      cacheHits: Number(metrics.cacheHits) || 0,
      failedUnits: Number(metrics.failedUnits) || 0,
      ...(rec.assembledPureLocal ? { assembledPureLocal: true } : {}),
    };
  }

  if (spec.key === "phase2") {
    const preflight = rec.rolePreflight && typeof rec.rolePreflight === "object" ? rec.rolePreflight : {};
    const metrics = rec.metrics && typeof rec.metrics === "object" ? rec.metrics : {};
    return {
      runId,
      kind: rec.kind || "phase2_exp1_sync",
      createdAt: typeof rec.createdAt === "string" ? rec.createdAt : "",
      status: rec.status || "completed",
      effectiveModel: preflight.effectiveModel || "(未配置)",
      actualHttpDispatches: Number(metrics.actualHttpDispatches) || 0,
      knownEstCostUsd: typeof metrics.knownEstCostUsd === "number" ? metrics.knownEstCostUsd : null,
      summaryText: typeof rec.summaryText === "string" ? rec.summaryText : `${rec.kind || "phase2"} (${runId})`,
    };
  }

  if (spec.key === "cu-proto-runs") {
    const checks = Array.isArray(rec.lifecycleChecks) ? rec.lifecycleChecks : [];
    const decisions = Array.isArray(rec.defaultComparison?.decisions) ? rec.defaultComparison.decisions : [];
    const callStats = rec.callStats && typeof rec.callStats === "object" ? rec.callStats : {};
    return {
      runId,
      createdAt: typeof rec.createdAt === "string" ? rec.createdAt : "",
      executionMode: rec.executionMode || "offline",
      originAuthenticity: rec.originAuthenticity || "real_snapshot",
      outputFormatClassification: rec.outputFormatSummary?.classification || "unknown",
      sourceKind: rec.sourceKind || "snapshot",
      sourceId: rec.sourceId || "",
      title: rec.title || runId,
      baseFloor: typeof rec.baseFloor === "number" ? rec.baseFloor : 0,
      commitStatus: rec.commitStatus || "ok",
      extractedCount: Array.isArray(rec.extractedEntries) ? rec.extractedEntries.length : 0,
      projectedDefaultCount: decisions.filter((d) => d && d.projected).length,
      lifecyclePassed: checks.filter((c) => c && c.passed).length,
      lifecycleTotal: checks.length,
      actualNetworkDispatches:
        typeof callStats.actualNetworkDispatches === "number" ? callStats.actualNetworkDispatches : 0,
    };
  }

  return null;
}

function extractEntityTimestamp(entityFilePath) {
  const rec = readJsonFileSafe(entityFilePath);
  if (!rec || typeof rec !== "object") return "";
  if (typeof rec.createdAt === "string" && rec.createdAt) return rec.createdAt;
  if (typeof rec.exportedAt === "string" && rec.exportedAt) return rec.exportedAt;
  if (typeof rec.updatedAt === "string" && rec.updatedAt) return rec.updatedAt;
  return "";
}

function extractEntryId(spec, entry) {
  if (spec.mode === "string_id") {
    if (typeof entry !== "string") return "";
    const id = entry.trim();
    return SAFE_RECORD_ID_RE.test(id) ? id : "";
  }
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return "";
  const raw = entry[spec.idField];
  if (typeof raw !== "string") return "";
  const id = raw.trim();
  return SAFE_RECORD_ID_RE.test(id) ? id : "";
}

/**
 * Safely merges index files across all 6 NDE indexed stores:
 * - Always preserves existing target index entries untouched (deduplicated by real record ID).
 * - Only adds index entries whose entity file actually exists in `targetDataDir`
 *   (prevents dangling pointers and never resurrects deleted entity files).
 * - Diagnoses same-ID index mismatches without overwriting target entries.
 * - When `repairFromTargetEntities` is true, also repairs missing index entries for entity files
 *   already present on disk inside `targetDataDir` (recovering v1 migrated users seamlessly).
 * - 100% idempotent: writes nothing when no missing entries were added or repaired.
 */
export function mergeIndexedStoresSafe({
  targetDataDir,
  sourceDataDirs = [],
  repairFromTargetEntities = false,
  conflicts = [],
}) {
  const resolvedTarget = path.resolve(targetDataDir);
  const existingConflictKeys = new Set(
    conflicts.map((c) => `${c.store}::${c.id}::${c.sourceDir || ""}`)
  );

  const perStoreSummary = {};
  let totalAddedEntries = 0;
  let totalRepairedEntries = 0;

  for (const spec of INDEXED_STORE_SPECS) {
    const targetIndexPath = path.join(resolvedTarget, spec.indexRelPath);
    const targetEntityDir = path.join(resolvedTarget, spec.entityDirRelPath);
    const targetIndexExisted = existsSync(targetIndexPath);
    const rawTarget = targetIndexExisted ? readJsonFileSafe(targetIndexPath) : null;
    const targetEntries = Array.isArray(rawTarget) ? rawTarget : [];

    const byId = new Map();
    const existingTargetIds = [];
    for (const entry of targetEntries) {
      const id = extractEntryId(spec, entry);
      if (!id || byId.has(id)) continue;
      byId.set(id, entry);
      existingTargetIds.push(id);
    }

    let addedFromSources = 0;
    const addedIds = [];

    for (const srcDir of sourceDataDirs) {
      const resolvedSrc = path.resolve(srcDir);
      if (resolvedSrc === resolvedTarget) continue;
      const srcIndexPath = path.join(resolvedSrc, spec.indexRelPath);
      const rawSrc = readJsonFileSafe(srcIndexPath);
      if (!Array.isArray(rawSrc)) continue;

      for (const entry of rawSrc) {
        const id = extractEntryId(spec, entry);
        if (!id) continue;

        const targetEntityFile = path.join(targetEntityDir, `${id}.json`);
        if (!existsSync(targetEntityFile)) {
          // Entity file is not present in target (e.g. deleted by user or absent): never resurrect/dangle
          continue;
        }

        if (byId.has(id)) {
          if (spec.mode === "object") {
            const targetEntryHash = hashCanonicalJsonShort(byId.get(id));
            const srcEntryHash = hashCanonicalJsonShort(entry);
            const conflictKey = `${spec.key}::${id}::${resolvedSrc}`;
            if (targetEntryHash !== srcEntryHash && !existingConflictKeys.has(conflictKey)) {
              existingConflictKeys.add(conflictKey);
              conflicts.push({
                kind: "index_conflict",
                store: spec.key,
                id,
                relativePath: spec.indexRelPath,
                sourceDir: resolvedSrc,
                targetHash: targetEntryHash,
                sourceHash: srcEntryHash,
                reason: "同 ID 索引摘要内容不同，已保留目标已有索引条目，未覆盖",
              });
            }
          }
          continue;
        }

        byId.set(id, entry);
        addedIds.push(id);
        addedFromSources += 1;
      }
    }

    let repairedFromEntities = 0;
    if (repairFromTargetEntities && existsSync(targetEntityDir)) {
      let fileNames = [];
      try {
        fileNames = readdirSync(targetEntityDir);
      } catch {
        fileNames = [];
      }
      for (const fileName of fileNames) {
        if (!fileName.endsWith(".json") || fileName === "index.json") continue;
        const candidateId = fileName.slice(0, -5);
        if (!SAFE_RECORD_ID_RE.test(candidateId) || byId.has(candidateId)) continue;
        const entityPath = path.join(targetEntityDir, fileName);
        let st;
        try {
          st = lstatSync(entityPath);
        } catch {
          continue;
        }
        if (!st.isFile() || st.isSymbolicLink()) continue;

        const reconstructed = reconstructIndexEntryFromEntityFile(spec, entityPath, candidateId);
        if (reconstructed !== null) {
          byId.set(candidateId, reconstructed);
          addedIds.push(candidateId);
          repairedFromEntities += 1;
        }
      }
    }

    const changed = addedFromSources > 0 || repairedFromEntities > 0;
    if (changed) {
      let nextArray;
      if (spec.mode === "string_id") {
        // Keep existing target order intact; sort newly added snapshot IDs newest-first deterministically
        const addedWithTs = addedIds.map((id) => ({
          id,
          ts: extractEntityTimestamp(path.join(targetEntityDir, `${id}.json`)),
        }));
        addedWithTs.sort((a, b) => {
          const cmp = b.ts.localeCompare(a.ts);
          return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
        });
        nextArray = [...existingTargetIds, ...addedWithTs.map((x) => x.id)];
      } else {
        nextArray = Array.from(byId.values());
        nextArray.sort((a, b) => {
          const tsA = typeof a?.[spec.sortField] === "string" ? a[spec.sortField] : "";
          const tsB = typeof b?.[spec.sortField] === "string" ? b[spec.sortField] : "";
          const cmp = tsB.localeCompare(tsA);
          if (cmp !== 0) return cmp;
          return String(a?.[spec.idField] || "").localeCompare(String(b?.[spec.idField] || ""));
        });
      }
      writeJsonAtomic(targetIndexPath, nextArray);
    }

    totalAddedEntries += addedFromSources;
    totalRepairedEntries += repairedFromEntities;
    perStoreSummary[spec.key] = {
      totalEntries: byId.size,
      addedFromSources,
      repairedFromEntities,
    };
  }

  return {
    totalAddedEntries,
    totalRepairedEntries,
    perStoreSummary,
  };
}

/**
 * Inspects a legacy `config.json` in memory ONLY to rank configured profiles ahead of blank
 * defaults during one-time legacy migration. Never logs or returns secret values.
 */
function hasConfiguredEvalProfile(dir) {
  const cfgPath = path.join(dir, "config.json");
  if (!existsSync(cfgPath)) return false;
  try {
    const parsed = JSON.parse(readFileSync(cfgPath, "utf-8"));
    if (!parsed || typeof parsed !== "object") return false;
    for (const role of ["sync", "brain", "prose", "judge"]) {
      const r = parsed[role];
      if (!r || typeof r !== "object") continue;
      if (typeof r.apiKey === "string" && r.apiKey.trim().length > 0) return true;
      if (role === "brain" && typeof r.model === "string" && r.model.trim().length > 0) return true;
    }
  } catch {
    // ignore malformed config
  }
  return false;
}

/**
 * Discovers existing `~/.nde-eval-workbench/<12-hex-hash>` directories created by previous
 * ZIP/manual workbench runs so users whose old ZIP folder lacked the new launcher scripts still
 * migrate their model configs, API keys, run history, and imported snapshots automatically.
 *
 * Ordered by: configured profile first, then most recently modified `config.json` / directory.
 */
export function discoverLegacyEvalHashDirs(homeDir = os.homedir()) {
  const baseDir = path.join(homeDir, ".nde-eval-workbench");
  if (!existsSync(baseDir)) return [];

  const candidates = [];
  let entries;
  try {
    entries = readdirSync(baseDir);
  } catch {
    return [];
  }

  for (const name of entries) {
    if (!LEGACY_HASH_DIR_RE.test(name)) continue;
    const full = path.join(baseDir, name);
    let st;
    try {
      st = lstatSync(full);
    } catch {
      continue;
    }
    if (!st.isDirectory() || st.isSymbolicLink()) continue;

    let sortMtime = st.mtimeMs || 0;
    const cfgPath = path.join(full, "config.json");
    if (existsSync(cfgPath)) {
      try {
        const cst = statSync(cfgPath);
        sortMtime = Math.max(sortMtime, cst.mtimeMs || 0);
      } catch {
        // ignore
      }
    }
    candidates.push({
      dir: full,
      configured: hasConfiguredEvalProfile(full),
      sortMtime,
    });
  }

  candidates.sort((a, b) => {
    if (a.configured !== b.configured) return a.configured ? -1 : 1;
    return b.sortMtime - a.sortMtime;
  });

  return candidates.map((c) => c.dir);
}

/**
 * Resolves a stable `NDE_EVAL_DATA_DIR` outside the repo, non-destructively copies missing
 * entity files from previous ZIP/repo directories, and safely merges all 6 indexed history stores
 * by real record ID without overwriting existing data or splicing `config.json` across sources.
 *
 * Upgrade & idempotency behavior:
 * - First run (`!legacyHashScanCompleted`): scans legacy `~/.nde-eval-workbench/<12-hex>` dirs,
 *   copies missing entity files, and safely merges all 6 indexes.
 * - Upgrade from v1 (`legacyHashScanCompleted && indexMigrationVersion < 2`) or `repairIndexes: true`:
 *   does NOT copy deleted entity files back; only repairs missing index entries for entity files
 *   already present on disk inside `shared-data/`, using legacy indexes first and entity fallback.
 * - Subsequent daily runs (`indexMigrationVersion >= 2` and no explicit migration source):
 *   100% idempotent no-op — never resurrects user-deleted records.
 */
export function migratePrivateDataNonDestructively({
  sourceDir,
  targetRepoDir,
  extraSourceDir = "",
  repairIndexes = false,
  homeDir = os.homedir(),
  envDataDir = "",
}) {
  const existingSettings = readLauncherSettings(homeDir);
  const resolvedSource = path.resolve(sourceDir);
  const resolvedTarget = path.resolve(targetRepoDir);
  const resolvedExtra = extraSourceDir && extraSourceDir.trim()
    ? path.resolve(extraSourceDir.trim())
    : "";

  const stableDataDir = envDataDir && envDataDir.trim()
    ? path.resolve(envDataDir.trim())
    : existingSettings?.dataDir
      ? path.resolve(existingSettings.dataDir)
      : getDefaultSharedDataDir(homeDir);

  mkdirSync(stableDataDir, { recursive: true, mode: 0o700 });

  const isFirstLegacyScan = !existingSettings?.legacyHashScanCompleted;
  const needsOneTimeIndexUpgradeRepair =
    Boolean(existingSettings?.legacyHashScanCompleted) &&
    (existingSettings?.indexMigrationVersion || 0) < INDEX_MIGRATION_VERSION;
  const shouldRepairIndexes = Boolean(repairIndexes) || isFirstLegacyScan || needsOneTimeIndexUpgradeRepair;

  const copySourceOrdered = [];
  if (resolvedExtra) {
    copySourceOrdered.push(
      computeLegacyEvalHashDir(resolvedExtra, homeDir),
      path.join(resolvedExtra, ".eval-local")
    );
  }
  if (isFirstLegacyScan || resolvedSource !== resolvedTarget) {
    copySourceOrdered.push(
      computeLegacyEvalHashDir(resolvedSource, homeDir),
      path.join(resolvedSource, ".eval-local")
    );
  }
  if (isFirstLegacyScan) {
    copySourceOrdered.push(
      computeLegacyEvalHashDir(resolvedTarget, homeDir),
      path.join(resolvedTarget, ".eval-local")
    );
  }

  let discoveredLegacyDirs = [];
  if (isFirstLegacyScan) {
    discoveredLegacyDirs = discoverLegacyEvalHashDirs(homeDir);
    copySourceOrdered.push(...discoveredLegacyDirs);
  }

  const candidateCopySources = Array.from(new Set(copySourceOrdered)).filter(
    (dir) => path.resolve(dir) !== stableDataDir && existsSync(dir)
  );

  const conflicts = [];
  const copyStats = { copiedFiles: 0, skippedExisting: 0, skippedSymlinks: 0 };
  for (const src of candidateCopySources) {
    copyMissingTreeNonDestructive(src, stableDataDir, copyStats, {
      rootSrcDir: src,
      skipRelativePaths: MANAGED_INDEX_REL_PATHS,
      conflicts,
    });
  }

  // Build read-only index lookup sources (on v1->v2 repair or `--repair-indexes`, read legacy
  // indexes WITHOUT re-copying deleted entity files!).
  let indexLookupSources = [...candidateCopySources];
  let indexRepairRan = false;
  let indexMergeSummary = {
    totalAddedEntries: 0,
    totalRepairedEntries: 0,
    perStoreSummary: {},
  };

  if (candidateCopySources.length > 0 || shouldRepairIndexes) {
    if (shouldRepairIndexes && !isFirstLegacyScan) {
      const legacyForLookup = discoverLegacyEvalHashDirs(homeDir).filter(
        (dir) => path.resolve(dir) !== stableDataDir && existsSync(dir)
      );
      indexLookupSources = Array.from(new Set([...indexLookupSources, ...legacyForLookup]));
      indexRepairRan = true;
    }
    indexMergeSummary = mergeIndexedStoresSafe({
      targetDataDir: stableDataDir,
      sourceDataDirs: indexLookupSources,
      repairFromTargetEntities: shouldRepairIndexes,
      conflicts,
    });
  }

  // Non-destructively copy `.env` / `.env.local` from source dirs into targetRepoDir (never overwriting).
  const copiedEnvFiles = [];
  const envSourceDirs = Array.from(
    new Set([resolvedExtra, resolvedSource].filter((d) => d && d !== resolvedTarget))
  );
  if (existsSync(resolvedTarget)) {
    for (const envSrcDir of envSourceDirs) {
      for (const envName of PRIVATE_ENV_FILENAMES) {
        const srcEnv = path.join(envSrcDir, envName);
        const destEnv = path.join(resolvedTarget, envName);
        if (!existsSync(srcEnv) || existsSync(destEnv)) continue;
        try {
          const st = lstatSync(srcEnv);
          if (!st.isFile() || st.isSymbolicLink()) continue;
          copyFileSync(srcEnv, destEnv);
          try {
            chmodSync(destEnv, 0o600);
          } catch {
            // ignore on Windows
          }
          copiedEnvFiles.push(envName);
        } catch {
          // non-fatal
        }
      }
    }
  }

  const migratedFromDirs = [
    ...(existingSettings?.migratedFromDirs || []),
    ...(resolvedExtra ? [resolvedExtra] : []),
    ...(resolvedSource !== resolvedTarget ? [resolvedSource] : []),
  ];

  writeLauncherSettings(homeDir, {
    repoDir: resolvedTarget,
    dataDir: stableDataDir,
    legacyHashScanCompleted: true,
    indexMigrationVersion: INDEX_MIGRATION_VERSION,
    migratedFromDirs,
  });

  return {
    dataDir: stableDataDir,
    copiedFilesCount: copyStats.copiedFiles,
    skippedExistingCount: copyStats.skippedExisting,
    copiedEnvFiles,
    discoveredLegacyHashDirsCount: discoveredLegacyDirs.length,
    sourceDirsChecked: candidateCopySources,
    indexRepairRan,
    mergedIndexEntriesCount: indexMergeSummary.totalAddedEntries,
    repairedIndexEntriesCount: indexMergeSummary.totalRepairedEntries,
    indexSummaryByStore: indexMergeSummary.perStoreSummary,
    conflicts,
  };
}

function sortObjectKeysDeep(val) {
  if (!val || typeof val !== "object" || Array.isArray(val)) return val;
  const out = {};
  for (const key of Object.keys(val).sort()) {
    out[key] = sortObjectKeysDeep(val[key]);
  }
  return out;
}

/**
 * Computes a deterministic SHA-256 hash of dependency declarations in `package.json`.
 * Ignores scripts, description, or unrelated fields so pure source/doc/script updates
 * never trigger an unnecessary `npm install`.
 */
export function computePackageDepsHash(repoDir) {
  const pkgPath = path.join(path.resolve(repoDir), "package.json");
  if (!existsSync(pkgPath)) return null;
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
    const depsManifest = sortObjectKeysDeep({
      dependencies: pkg.dependencies || {},
      devDependencies: pkg.devDependencies || {},
      optionalDependencies: pkg.optionalDependencies || {},
      peerDependencies: pkg.peerDependencies || {},
      overrides: pkg.overrides || {},
    });
    return createHash("sha256")
      .update(JSON.stringify(depsManifest))
      .digest("hex")
      .slice(0, 16);
  } catch {
    return null;
  }
}

export function readDependencyStamp(repoDir) {
  const stampPath = path.join(path.resolve(repoDir), DEPS_STAMP_REL_PATH);
  if (!existsSync(stampPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(stampPath, "utf-8"));
    return typeof parsed?.depsHash === "string" ? parsed : null;
  } catch {
    return null;
  }
}

export function writeDependencyStamp(repoDir, depsHash) {
  const stampPath = path.join(path.resolve(repoDir), DEPS_STAMP_REL_PATH);
  const dir = path.dirname(stampPath);
  if (!existsSync(dir)) return false;
  try {
    writeFileSync(
      stampPath,
      JSON.stringify(
        {
          depsHash,
          nodeVersion: process.version,
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      "utf-8"
    );
    return true;
  } catch {
    return false;
  }
}

export function needsDependencyInstall(repoDir) {
  const resolved = path.resolve(repoDir);
  const currentHash = computePackageDepsHash(resolved);
  const nodeModulesDir = path.join(resolved, "node_modules");
  const tsxDir = path.join(nodeModulesDir, "tsx");

  if (!existsSync(nodeModulesDir)) {
    return {
      needed: true,
      reason: "missing_node_modules",
      reasonText: "首次启动，缺少 node_modules 依赖目录",
      currentHash,
      stampedHash: null,
    };
  }
  if (!existsSync(tsxDir)) {
    return {
      needed: true,
      reason: "missing_tsx",
      reasonText: "缺少本地工坊运行核心组件 tsx",
      currentHash,
      stampedHash: null,
    };
  }
  const stamp = readDependencyStamp(resolved);
  if (!stamp) {
    // Existing pre-installed repo (e.g. author already ran npm install earlier):
    // Do NOT force an unnecessary reinstall if core packages (`tsx`, `express`, `vite`) exist;
    // record the current stamp lazily so future `package.json` dependency edits ARE detected!
    const hasCoreDeps =
      existsSync(path.join(nodeModulesDir, "express")) &&
      existsSync(path.join(nodeModulesDir, "vite"));
    if (hasCoreDeps && currentHash) {
      writeDependencyStamp(resolved, currentHash);
      return {
        needed: false,
        reason: "initialized_stamp_from_existing_node_modules",
        reasonText: "已检测到现有依赖完整，无需重新安装",
        currentHash,
        stampedHash: currentHash,
      };
    }
    return {
      needed: true,
      reason: "incomplete_node_modules",
      reasonText: "现有依赖目录不完整，需要补齐安装",
      currentHash,
      stampedHash: null,
    };
  }
  if (currentHash && stamp.depsHash !== currentHash) {
    return {
      needed: true,
      reason: "package_deps_changed",
      reasonText: "检测到 package.json 依赖清单已更新",
      currentHash,
      stampedHash: stamp.depsHash,
    };
  }
  return {
    needed: false,
    reason: "up_to_date",
    reasonText: "依赖清单未变化，跳过 npm install",
    currentHash,
    stampedHash: stamp.depsHash,
  };
}

export function isGitRepo(dir) {
  const resolved = path.resolve(dir);
  if (!existsSync(path.join(resolved, ".git"))) return false;
  const res = runGit(["rev-parse", "--is-inside-work-tree"], { cwd: resolved, timeoutMs: 5000 });
  return res.ok && res.stdout.trim() === "true";
}

export function getGitCommitInfo(repoDir) {
  const resolved = path.resolve(repoDir);
  if (!isGitRepo(resolved)) {
    return {
      isGitRepo: false,
      shortHash: "no-git",
      fullHash: "",
      subject: "",
      date: "",
      branch: "",
      dirtyFiles: [],
      isDirty: false,
    };
  }
  const shortRes = runGit(["rev-parse", "--short=8", "HEAD"], { cwd: resolved, timeoutMs: 5000 });
  const fullRes = runGit(["rev-parse", "HEAD"], { cwd: resolved, timeoutMs: 5000 });
  const logRes = runGit(["log", "-1", "--format=%s%x1f%cs"], { cwd: resolved, timeoutMs: 5000 });
  const branchRes = runGit(["rev-parse", "--abbrev-ref", "HEAD"], { cwd: resolved, timeoutMs: 5000 });
  const statusRes = runGit(["status", "--porcelain"], { cwd: resolved, timeoutMs: 5000 });

  const [subject = "", date = ""] = (logRes.ok ? logRes.stdout : "").split("\x1f");
  const dirtyFiles = statusRes.ok && statusRes.stdout.trim()
    ? statusRes.stdout.split(/\r?\n/).filter((line) => line.trim().length > 0)
    : [];

  return {
    isGitRepo: true,
    shortHash: shortRes.ok ? shortRes.stdout.trim() : "unknown",
    fullHash: fullRes.ok ? fullRes.stdout.trim() : "",
    subject: subject.trim(),
    date: date.trim(),
    branch: branchRes.ok ? branchRes.stdout.trim() : "",
    dirtyFiles,
    isDirty: dirtyFiles.length > 0,
  };
}

export function buildSparseCheckoutPatterns(excludePaths = DEFAULT_SPARSE_EXCLUDE_PATHS) {
  const cleaned = (excludePaths || [])
    .map((p) => String(p || "").trim().replace(/^\/+|\/+$/g, ""))
    .filter((p) => p.length > 0 && !p.includes("..") && !p.startsWith("-"));
  return ["/*", ...cleaned.map((p) => `!/${p}/`)];
}

export function configureSparseCheckout(repoDir, excludePaths = DEFAULT_SPARSE_EXCLUDE_PATHS) {
  const resolved = path.resolve(repoDir);
  const patterns = buildSparseCheckoutPatterns(excludePaths);
  if (patterns.length <= 1) {
    const dis = runGit(["sparse-checkout", "disable"], { cwd: resolved, timeoutMs: 15_000 });
    return { ok: dis.ok, enabled: false, patterns: [], error: dis.ok ? "" : dis.stderr };
  }
  const initRes = runGit(["sparse-checkout", "init", "--no-cone"], {
    cwd: resolved,
    timeoutMs: 15_000,
  });
  if (!initRes.ok) {
    return { ok: false, enabled: false, patterns, error: initRes.stderr };
  }
  const setRes = runGit(["sparse-checkout", "set", "--no-cone", ...patterns], {
    cwd: resolved,
    timeoutMs: 30_000,
  });
  return {
    ok: setRes.ok,
    enabled: setRes.ok,
    patterns,
    error: setRes.ok ? "" : setRes.stderr,
  };
}

export function resolveDefaultManagedRepoDir({ currentDir, homeDir = os.homedir() }) {
  const primary = path.join(homeDir, "NDE-V5-Workbench");
  const resolvedCurrent = path.resolve(currentDir);
  if (path.resolve(primary) !== resolvedCurrent) {
    if (!existsSync(primary) || isGitRepo(primary)) {
      return primary;
    }
    try {
      if (readdirSync(primary).length === 0) return primary;
    } catch {
      // fall through
    }
  }
  return path.join(homeDir, "NDE-V5-Workbench-Git");
}

/**
 * Bootstraps a managed lightweight Git working copy using partial clone (`--filter=blob:none`)
 * + non-cone sparse-checkout so large non-runtime research folders (`REF/doc`, `REF/GAL_RESEARCH`)
 * are skipped while retaining all runtime/test files.
 */
export function bootstrapManagedGitRepo({
  repoUrl = DEFAULT_REPO_URL,
  branch = DEFAULT_BRANCH,
  targetDir,
  sparseExcludePaths = DEFAULT_SPARSE_EXCLUDE_PATHS,
  cloneTimeoutMs = DEFAULT_CLONE_TIMEOUT_MS,
}) {
  const urlCheck = validateRepoUrl(repoUrl);
  if (!urlCheck.ok) {
    return { ok: false, error: urlCheck.error };
  }
  const branchCheck = validateBranchName(branch);
  if (!branchCheck.ok) {
    return { ok: false, error: branchCheck.error };
  }
  if (!targetDir || !String(targetDir).trim()) {
    return { ok: false, error: "目标目录不能为空。" };
  }

  const resolvedTarget = path.resolve(targetDir);
  if (existsSync(resolvedTarget)) {
    if (isGitRepo(resolvedTarget)) {
      return {
        ok: true,
        alreadyExisted: true,
        repoDir: resolvedTarget,
        commit: getGitCommitInfo(resolvedTarget),
        sparseApplied: false,
        partialCloneUsed: false,
      };
    }
    const entries = readdirSync(resolvedTarget);
    if (entries.length > 0) {
      return {
        ok: false,
        error: `目标目录已存在且非空（也不是 Git 仓库），为保护您的文件已停止操作：${resolvedTarget}`,
      };
    }
  } else {
    mkdirSync(path.dirname(resolvedTarget), { recursive: true });
  }

  // Try partial clone first (`--filter=blob:none`) so excluded blobs aren't downloaded over the network.
  let partialCloneUsed = true;
  let cloneRes = runGit(
    [
      "clone",
      "--filter=blob:none",
      "--no-checkout",
      "--single-branch",
      "--branch",
      branchCheck.normalized,
      "--",
      urlCheck.normalized,
      resolvedTarget,
    ],
    { timeoutMs: cloneTimeoutMs }
  );

  if (!cloneRes.ok && /filter|uploadpack|allowfilter|unsupported/i.test(cloneRes.stderr)) {
    partialCloneUsed = false;
    cloneRes = runGit(
      [
        "clone",
        "--no-checkout",
        "--single-branch",
        "--branch",
        branchCheck.normalized,
        "--",
        urlCheck.normalized,
        resolvedTarget,
      ],
      { timeoutMs: cloneTimeoutMs }
    );
  }

  if (!cloneRes.ok) {
    return {
      ok: false,
      timedOut: Boolean(cloneRes.timedOut),
      error: cloneRes.timedOut
        ? "从 GitHub 克隆仓库超时，请检查网络或代理设置后重试。"
        : `克隆仓库失败：${cloneRes.stderr || "未知错误"}`,
    };
  }

  const sparseRes = configureSparseCheckout(resolvedTarget, sparseExcludePaths);
  const checkoutRes = runGit(["checkout", branchCheck.normalized], {
    cwd: resolvedTarget,
    timeoutMs: cloneTimeoutMs,
  });

  if (!checkoutRes.ok) {
    return {
      ok: false,
      error: `检出分支 ${branchCheck.normalized} 失败：${checkoutRes.stderr || "未知错误"}`,
    };
  }

  return {
    ok: true,
    alreadyExisted: false,
    repoDir: resolvedTarget,
    commit: getGitCommitInfo(resolvedTarget),
    sparseApplied: sparseRes.enabled,
    sparsePatterns: sparseRes.patterns,
    partialCloneUsed,
  };
}

/**
 * Safely checks remote `origin/<branch>` and fast-forwards ONLY when the local repo is clean,
 * on `<branch>`, and strictly behind remote.
 *
 * Never runs destructive git commands; on dirty/diverged/non-main/network-failure states,
 * returns `canLaunchLocal: true` with a clear Chinese explanation so the author can still start
 * their existing local workbench immediately.
 */
export function safeAutoUpdateGitRepo({
  repoDir,
  branch = DEFAULT_BRANCH,
  remoteName = "origin",
  fetchTimeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
}) {
  const resolved = path.resolve(repoDir);
  const branchCheck = validateBranchName(branch);
  if (!branchCheck.ok) {
    return {
      status: "invalid_config",
      canLaunchLocal: true,
      message: branchCheck.error,
    };
  }
  const targetBranch = branchCheck.normalized;

  if (!isGitRepo(resolved)) {
    return {
      status: "not_git_repo",
      canLaunchLocal: true,
      beforeCommit: null,
      afterCommit: null,
      message: "当前目录不是 Git 仓库（例如从 GitHub ZIP 直接解压），无法直接增量更新。",
    };
  }

  const beforeCommit = getGitCommitInfo(resolved);
  const blockingDirtyFiles = beforeCommit.dirtyFiles.filter(
    (line) => !IGNORABLE_UNTRACKED_PORCELAIN_LINES.has(line.trim())
  );

  if (blockingDirtyFiles.length > 0) {
    return {
      status: "skipped_dirty",
      canLaunchLocal: true,
      beforeCommit,
      afterCommit: beforeCommit,
      dirtyFilesCount: blockingDirtyFiles.length,
      dirtySample: blockingDirtyFiles.slice(0, 5),
      message: `检测到本地有 ${blockingDirtyFiles.length} 处未提交修改，为保护您的本地改动已自动跳过更新，将继续启动当前本地版本。`,
    };
  }

  if (beforeCommit.branch === "HEAD" || !beforeCommit.branch) {
    return {
      status: "skipped_branch",
      canLaunchLocal: true,
      beforeCommit,
      afterCommit: beforeCommit,
      currentBranch: beforeCommit.branch || "HEAD",
      expectedBranch: targetBranch,
      message: `当前处于游离提交（detached HEAD）状态而非 ${targetBranch} 分支，已停止自动更新，将继续启动当前本地版本。`,
    };
  }

  if (beforeCommit.branch !== targetBranch) {
    return {
      status: "skipped_branch",
      canLaunchLocal: true,
      beforeCommit,
      afterCommit: beforeCommit,
      currentBranch: beforeCommit.branch,
      expectedBranch: targetBranch,
      message: `当前位于分支「${beforeCommit.branch}」而非「${targetBranch}」，为避免覆盖分支工作已跳过自动更新，将继续启动当前本地版本。`,
    };
  }

  const remoteCheck = runGit(["remote", "get-url", remoteName], {
    cwd: resolved,
    timeoutMs: 5000,
  });
  if (!remoteCheck.ok) {
    return {
      status: "missing_remote",
      canLaunchLocal: true,
      beforeCommit,
      afterCommit: beforeCommit,
      message: `未配置远程源 ${remoteName}，已跳过自动更新，将继续启动当前本地版本。`,
    };
  }

  const fetchRes = runGit(["fetch", "--no-tags", "--", remoteName, targetBranch], {
    cwd: resolved,
    timeoutMs: fetchTimeoutMs,
  });
  if (!fetchRes.ok) {
    return {
      status: "network_failed",
      canLaunchLocal: true,
      beforeCommit,
      afterCommit: beforeCommit,
      timedOut: Boolean(fetchRes.timedOut),
      errorReason: fetchRes.stderr,
      message: fetchRes.timedOut
        ? "连接 GitHub 检查更新超时（网络或代理异常），已自动降级并继续启动当前本地版本。"
        : "无法连接 GitHub 获取更新（网络或代理异常），已自动降级并继续启动当前本地版本。",
    };
  }

  const countRes = runGit(["rev-list", "--left-right", "--count", "HEAD...FETCH_HEAD"], {
    cwd: resolved,
    timeoutMs: 5000,
  });
  if (!countRes.ok) {
    return {
      status: "network_failed",
      canLaunchLocal: true,
      beforeCommit,
      afterCommit: beforeCommit,
      errorReason: countRes.stderr,
      message: "对比远端提交记录失败，已跳过更新并继续启动当前本地版本。",
    };
  }

  const parts = countRes.stdout.trim().split(/\s+/);
  const ahead = Number(parts[0] || 0);
  const behind = Number(parts[1] || 0);

  if (ahead > 0) {
    return {
      status: "skipped_diverged",
      canLaunchLocal: true,
      beforeCommit,
      afterCommit: beforeCommit,
      ahead,
      behind,
      message:
        behind > 0
          ? `本地分支与远端已分叉（本地领先 ${ahead} 条提交，远端新增 ${behind} 条提交），为保护您的提交记录已停止自动更新，将继续启动当前本地版本。`
          : `本地分支领先远端 ${ahead} 条未推送提交，已保留本地版本并跳过自动更新。`,
    };
  }

  if (behind === 0) {
    return {
      status: "up_to_date",
      canLaunchLocal: true,
      beforeCommit,
      afterCommit: beforeCommit,
      updatedCommitsCount: 0,
      message: `当前已是最新版本：${formatCommitShort(beforeCommit)}`,
    };
  }

  const mergeRes = runGit(["merge", "--ff-only", "FETCH_HEAD"], {
    cwd: resolved,
    timeoutMs: 30_000,
  });
  if (!mergeRes.ok) {
    return {
      status: "skipped_conflict",
      canLaunchLocal: true,
      beforeCommit,
      afterCommit: beforeCommit,
      errorReason: mergeRes.stderr,
      message: "快速合并（fast-forward）未能直接完成（可能存在未跟踪同名文件冲突），已保护本地文件不变，将继续启动当前本地版本。",
    };
  }

  const afterCommit = getGitCommitInfo(resolved);
  return {
    status: "updated",
    canLaunchLocal: true,
    beforeCommit,
    afterCommit,
    updatedCommitsCount: behind,
    message: `已更新至最新版本：${beforeCommit.shortHash} -> ${afterCommit.shortHash}（新增 ${behind} 条提交）· ${afterCommit.subject || "无提交说明"}`,
  };
}

export function formatCommitShort(commitInfo) {
  if (!commitInfo || !commitInfo.isGitRepo) {
    return "非 Git 目录（本地 ZIP 版本）";
  }
  const dirtySuffix = commitInfo.isDirty ? " [有本地未提交修改]" : "";
  const subjectPart = commitInfo.subject ? ` · ${commitInfo.subject}` : "";
  return `${commitInfo.shortHash} (${commitInfo.branch || "main"}${dirtySuffix})${subjectPart}`;
}

/**
 * Probes `http://<host>:<port>/api/eval/status` to detect:
 * - `"nde_running"`: an NDE local workbench is already serving on this port.
 * - `"port_occupied_other"`: another non-NDE service occupies this port.
 * - `"free"`: port is available to start `server.ts`.
 */
export function probeExistingWorkbench(port = DEFAULT_PORT, host = DEFAULT_HOST, timeoutMs = 1500) {
  const url = `http://${host}:${port}`;
  return new Promise((resolvePromise) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolvePromise(result);
    };

    const req = http.request(
      {
        host,
        port,
        path: "/api/eval/status",
        method: "GET",
        timeout: timeoutMs,
        headers: { Accept: "application/json" },
      },
      (res) => {
        let body = "";
        res.setEncoding("utf-8");
        res.on("data", (chunk) => {
          if (body.length < 32_768) body += chunk;
        });
        res.on("end", () => {
          if (res.statusCode === 200) {
            try {
              const json = JSON.parse(body);
              if (
                json &&
                typeof json === "object" &&
                (json.app === "nde-workbench" || typeof json.deepseekConfigured === "boolean")
              ) {
                finish({ state: "nde_running", url, statusCode: 200, statusData: json });
                return;
              }
            } catch {
              // not JSON
            }
          }
          finish({ state: "port_occupied_other", url, statusCode: res.statusCode || 0 });
        });
      }
    );

    req.on("timeout", () => {
      req.destroy();
      finish({ state: "port_occupied_other", url, error: "timeout" });
    });

    req.on("error", (err) => {
      const code = err && typeof err === "object" ? err.code : "";
      if (code === "ECONNREFUSED" || code === "EHOSTUNREACH" || code === "ENETUNREACH") {
        finish({ state: "free", url });
      } else {
        finish({ state: "port_occupied_other", url, error: code || String(err) });
      }
    });

    req.end();
  });
}

export async function waitForWorkbenchReady({
  port = DEFAULT_PORT,
  host = DEFAULT_HOST,
  timeoutMs = 30_000,
  intervalMs = 400,
  isChildExited = () => false,
}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (isChildExited()) {
      return { ready: false, reason: "child_exited" };
    }
    const probe = await probeExistingWorkbench(port, host, 1200);
    if (probe.state === "nde_running") {
      return { ready: true, url: probe.url, statusData: probe.statusData };
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return { ready: false, reason: "timeout" };
}

export function isValidWorkbenchDir(dir) {
  if (!dir || !existsSync(dir)) return false;
  try {
    if (!statSync(dir).isDirectory()) return false;
  } catch {
    return false;
  }
  return (
    existsSync(path.join(dir, "package.json")) &&
    existsSync(path.join(dir, "server.ts"))
  );
}
