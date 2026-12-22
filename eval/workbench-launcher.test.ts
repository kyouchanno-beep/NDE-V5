import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import {
  bootstrapManagedGitRepo,
  checkEnvironment,
  computeLegacyEvalHashDir,
  computePackageDepsHash,
  DEFAULT_SPARSE_EXCLUDE_PATHS,
  discoverLegacyEvalHashDirs,
  getDefaultSharedDataDir,
  getGitCommitInfo,
  migratePrivateDataNonDestructively,
  needsDependencyInstall,
  NPM_INSTALL_ARGS,
  probeExistingWorkbench,
  readLauncherSettings,
  resolveNpmCliScript,
  safeAutoUpdateGitRepo,
  validateBranchName,
  validateRepoUrl,
  writeDependencyStamp,
} from "../scripts/workbench-launcher-core.mjs";
import { createApp } from "../server.ts";

function gitExec(args: string[], cwd: string): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "NDE Test",
      GIT_AUTHOR_EMAIL: "test@nde.local",
      GIT_COMMITTER_NAME: "NDE Test",
      GIT_COMMITTER_EMAIL: "test@nde.local",
      GIT_TERMINAL_PROMPT: "0",
      LC_ALL: "C",
    },
  }).trim();
}

function createTempDir(prefix: string): string {
  return mkdtempSync(path.join(os.tmpdir(), prefix));
}

/**
 * Creates a real local bare Git repo on `main` populated with representative NDE files,
 * including large excluded REF dirs (`REF/doc`, `REF/GAL_RESEARCH`) and runtime-required
 * `REF/R01`, `REF/R04`, `package.json`, `server.ts`.
 */
function createBareOriginWithSampleFiles(sandboxDir: string): {
  bareDir: string;
  seedDir: string;
  initialCommit: string;
} {
  const bareDir = path.join(sandboxDir, "origin.git");
  const seedDir = path.join(sandboxDir, "seed-work");
  mkdirSync(bareDir, { recursive: true });
  mkdirSync(seedDir, { recursive: true });

  gitExec(["init", "--bare", "--initial-branch=main"], bareDir);
  // Enable blob filter support on local bare repo so `--filter=blob:none` is exercised end-to-end
  gitExec(["config", "uploadpack.allowFilter", "true"], bareDir);

  gitExec(["init", "--initial-branch=main"], seedDir);
  gitExec(["remote", "add", "origin", bareDir], seedDir);

  const writeSeedFile = (rel: string, content: string) => {
    const full = path.join(seedDir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content, "utf-8");
  };

  writeSeedFile(
    "package.json",
    JSON.stringify(
      {
        name: "nde-test-fixture",
        version: "0.0.1",
        scripts: { workbench: "tsx server.ts" },
        dependencies: { express: "^4.21.2", react: "^19.0.1" },
        devDependencies: { tsx: "^4.21.0" },
      },
      null,
      2
    )
  );
  writeSeedFile(".gitignore", "node_modules/\n.env\n.env.local\n");
  writeSeedFile("server.ts", "// fixture server v1\n");
  writeSeedFile("DOC/guide.md", "# guide\n");
  writeSeedFile("REF/R01/sample.txt", "runtime-required-r01\n");
  writeSeedFile("REF/R04/sample.txt", "runtime-required-r04\n");
  writeSeedFile("REF/doc/huge-research.md", "excluded-ref-doc\n");
  writeSeedFile("REF/GAL_RESEARCH/corpus.md", "excluded-gal-research\n");

  gitExec(["add", "."], seedDir);
  gitExec(["commit", "-m", "feat: initial fixture commit"], seedDir);
  gitExec(["push", "-u", "origin", "main"], seedDir);

  const initialCommit = gitExec(["rev-parse", "--short=8", "HEAD"], seedDir);
  return { bareDir, seedDir, initialCommit };
}

test("security validation rejects argument-injection URLs and invalid branches", () => {
  assert.equal(validateRepoUrl("--upload-pack=evil").ok, false);
  assert.equal(validateRepoUrl("").ok, false);
  assert.equal(validateRepoUrl("https://github.com/kyouchanno-beep/NDE-V5.git").ok, true);

  assert.equal(validateBranchName("-evil").ok, false);
  assert.equal(validateBranchName("main..evil").ok, false);
  assert.equal(validateBranchName("main").ok, true);

  const envMissingGit = checkEnvironment({
    execCheck: (cmd: string) => {
      if (cmd === "git") return { ok: false, version: "" };
      return { ok: true, version: "v22.0.0" };
    },
  });
  assert.equal(envMissingGit.canRunDirect, true);
  assert.equal(envMissingGit.canAutoUpdate, false);
  assert.ok(envMissingGit.missing.includes("git"));
  assert.ok(envMissingGit.hints.some((h: string) => h.includes("git-scm.com")));
});

test("first-time ZIP migration: sparse-checkout skips REF/doc & REF/GAL_RESEARCH while retaining REF/R01..R04 and migrating private data non-destructively", () => {
  const sandbox = createTempDir("nde-launcher-zip-");
  try {
    const fakeHome = path.join(sandbox, "fake-home");
    const oldZipDir = path.join(sandbox, "NDE-V5-main-ZIP");
    const targetGitDir = path.join(sandbox, "NDE-V5-Workbench");
    mkdirSync(fakeHome, { recursive: true });
    mkdirSync(oldZipDir, { recursive: true });

    const { bareDir } = createBareOriginWithSampleFiles(sandbox);

    // Populate private local data in legacy hashed dir, legacy .eval-local, and .env
    const secretToken = "sk-test-super-secret-do-not-leak-999";
    const legacyHashDir = computeLegacyEvalHashDir(oldZipDir, fakeHome);
    mkdirSync(path.join(legacyHashDir, "single-brain-runs"), { recursive: true });
    mkdirSync(path.join(legacyHashDir, "snapshots"), { recursive: true });
    writeFileSync(
      path.join(legacyHashDir, "config.json"),
      JSON.stringify({ brain: { apiKey: secretToken, model: "deepseek-chat" } }),
      "utf-8"
    );
    writeFileSync(
      path.join(legacyHashDir, "single-brain-runs", "SB_demo.json"),
      JSON.stringify({ runId: "SB_demo" }),
      "utf-8"
    );
    writeFileSync(
      path.join(legacyHashDir, "snapshots", "snap_01.json"),
      JSON.stringify({ id: "snap_01" }),
      "utf-8"
    );
    mkdirSync(path.join(oldZipDir, ".eval-local"), { recursive: true });
    writeFileSync(path.join(oldZipDir, ".eval-local", "legacy-note.json"), '{"keep":true}', "utf-8");
    writeFileSync(path.join(oldZipDir, ".env"), `DEEPSEEK_API_KEY=${secretToken}\n`, "utf-8");

    // Pre-create one existing file in shared-data to prove non-overwrite guarantee
    const sharedDir = getDefaultSharedDataDir(fakeHome);
    mkdirSync(sharedDir, { recursive: true });
    writeFileSync(path.join(sharedDir, "existing-keep.json"), '{"doNotOverwrite":true}', "utf-8");
    writeFileSync(path.join(legacyHashDir, "existing-keep.json"), '{"olderVersion":true}', "utf-8");

    // 1. Bootstrap managed lightweight Git repo
    const boot = bootstrapManagedGitRepo({
      repoUrl: bareDir,
      branch: "main",
      targetDir: targetGitDir,
      sparseExcludePaths: DEFAULT_SPARSE_EXCLUDE_PATHS,
    });
    assert.equal(boot.ok, true, `bootstrap failed: ${boot.error}`);
    assert.equal(boot.sparseApplied, true);

    // Sparse-checkout verification: excluded heavy research dirs are absent, runtime REF dirs exist!
    assert.equal(existsSync(path.join(targetGitDir, "REF", "doc")), false);
    assert.equal(existsSync(path.join(targetGitDir, "REF", "GAL_RESEARCH")), false);
    assert.equal(existsSync(path.join(targetGitDir, "REF", "R01", "sample.txt")), true);
    assert.equal(existsSync(path.join(targetGitDir, "REF", "R04", "sample.txt")), true);
    assert.equal(existsSync(path.join(targetGitDir, "server.ts")), true);

    // 2. Non-destructive private data migration
    const mig = migratePrivateDataNonDestructively({
      sourceDir: oldZipDir,
      targetRepoDir: targetGitDir,
      homeDir: fakeHome,
    });
    assert.equal(mig.dataDir, sharedDir);
    assert.ok(mig.copiedFilesCount >= 4);
    assert.ok(mig.skippedExistingCount >= 1);
    assert.deepEqual(mig.copiedEnvFiles, [".env"]);

    // Verify copied files match AND existing target file was NOT overwritten
    assert.equal(
      JSON.parse(readFileSync(path.join(sharedDir, "config.json"), "utf-8")).brain.apiKey,
      secretToken
    );
    assert.equal(existsSync(path.join(sharedDir, "single-brain-runs", "SB_demo.json")), true);
    assert.equal(existsSync(path.join(sharedDir, "snapshots", "snap_01.json")), true);
    assert.equal(existsSync(path.join(sharedDir, "legacy-note.json")), true);
    assert.equal(
      JSON.parse(readFileSync(path.join(sharedDir, "existing-keep.json"), "utf-8")).doNotOverwrite,
      true
    );
    assert.equal(readFileSync(path.join(targetGitDir, ".env"), "utf-8"), `DEEPSEEK_API_KEY=${secretToken}\n`);

    // Verify original ZIP folder & legacy dir were NOT deleted or mutated
    assert.equal(existsSync(path.join(legacyHashDir, "config.json")), true);
    assert.equal(existsSync(path.join(oldZipDir, ".env")), true);

    // Verify secret NEVER leaks into migration result or launcher-settings.json
    assert.equal(JSON.stringify(mig).includes(secretToken), false);
    const savedSettings = readLauncherSettings(fakeHome);
    assert.equal(savedSettings?.repoDir, path.resolve(targetGitDir));
    assert.equal(savedSettings?.dataDir, path.resolve(sharedDir));
    assert.equal(JSON.stringify(savedSettings).includes(secretToken), false);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test("auto-update lifecycle: up-to-date, fast-forward update, dep hash unchanged vs changed, dirty/diverged/branch refusal, and unreachable remote fallback", () => {
  const sandbox = createTempDir("nde-launcher-git-");
  try {
    const { bareDir, seedDir } = createBareOriginWithSampleFiles(sandbox);
    const workDir = path.join(sandbox, "local-workbench");

    const boot = bootstrapManagedGitRepo({
      repoUrl: bareDir,
      branch: "main",
      targetDir: workDir,
    });
    assert.equal(boot.ok, true);

    // Simulate installed node_modules + tsx + deps stamp
    mkdirSync(path.join(workDir, "node_modules", "tsx"), { recursive: true });
    const initialDepsHash = computePackageDepsHash(workDir);
    assert.ok(initialDepsHash);
    writeDependencyStamp(workDir, initialDepsHash);
    assert.equal(needsDependencyInstall(workDir).needed, false);

    // Case 1: Already up-to-date
    const upToDate = safeAutoUpdateGitRepo({ repoDir: workDir, branch: "main" });
    assert.equal(upToDate.status, "up_to_date");
    assert.equal(upToDate.updatedCommitsCount, 0);
    assert.equal(upToDate.canLaunchLocal, true);

    // Case 2: Remote has a source-only commit (plus package.json script tweak, no dep change)
    writeFileSync(path.join(seedDir, "server.ts"), "// fixture server v2\n", "utf-8");
    const pkg1 = JSON.parse(readFileSync(path.join(seedDir, "package.json"), "utf-8"));
    pkg1.scripts.preview = "vite preview";
    writeFileSync(path.join(seedDir, "package.json"), JSON.stringify(pkg1, null, 2), "utf-8");
    gitExec(["add", "."], seedDir);
    gitExec(["commit", "-m", "chore: update server without new deps"], seedDir);
    gitExec(["push", "origin", "main"], seedDir);

    const updated1 = safeAutoUpdateGitRepo({ repoDir: workDir, branch: "main" });
    assert.equal(updated1.status, "updated");
    assert.equal(updated1.updatedCommitsCount, 1);
    assert.notEqual(updated1.beforeCommit.shortHash, updated1.afterCommit.shortHash);
    assert.equal(updated1.afterCommit.subject, "chore: update server without new deps");
    assert.equal(readFileSync(path.join(workDir, "server.ts"), "utf-8"), "// fixture server v2\n");
    // Dependencies did NOT change -> must skip npm install!
    assert.equal(needsDependencyInstall(workDir).needed, false);

    // Case 3: Remote adds a new dependency -> deps check MUST trigger npm install
    const pkg2 = JSON.parse(readFileSync(path.join(seedDir, "package.json"), "utf-8"));
    pkg2.dependencies.zod = "^3.24.0";
    writeFileSync(path.join(seedDir, "package.json"), JSON.stringify(pkg2, null, 2), "utf-8");
    gitExec(["add", "package.json"], seedDir);
    gitExec(["commit", "-m", "deps: add zod"], seedDir);
    gitExec(["push", "origin", "main"], seedDir);

    const updated2 = safeAutoUpdateGitRepo({ repoDir: workDir, branch: "main" });
    assert.equal(updated2.status, "updated");
    const depsAfter = needsDependencyInstall(workDir);
    assert.equal(depsAfter.needed, true);
    assert.equal(depsAfter.reason, "package_deps_changed");
    // After stamping new hash, becomes unneeded again
    writeDependencyStamp(workDir, depsAfter.currentHash);
    assert.equal(needsDependencyInstall(workDir).needed, false);

    // Case 4: Local dirty working tree -> MUST block update and NEVER discard local edit
    writeFileSync(path.join(workDir, "server.ts"), "// my uncommitted local tweak\n", "utf-8");
    const dirtyRes = safeAutoUpdateGitRepo({ repoDir: workDir, branch: "main" });
    assert.equal(dirtyRes.status, "skipped_dirty");
    assert.equal(dirtyRes.canLaunchLocal, true);
    assert.equal(readFileSync(path.join(workDir, "server.ts"), "utf-8"), "// my uncommitted local tweak\n");

    // Case 5: Diverged local commit -> MUST block update and preserve local commit
    gitExec(["add", "server.ts"], workDir);
    gitExec(["commit", "-m", "local: my private experiment"], workDir);
    const localHeadBefore = getGitCommitInfo(workDir).fullHash;

    // Also push another remote commit so local & remote truly diverge
    writeFileSync(path.join(seedDir, "DOC", "guide.md"), "# guide v2\n", "utf-8");
    gitExec(["add", "DOC/guide.md"], seedDir);
    gitExec(["commit", "-m", "docs: remote update"], seedDir);
    gitExec(["push", "origin", "main"], seedDir);

    const divergedRes = safeAutoUpdateGitRepo({ repoDir: workDir, branch: "main" });
    assert.equal(divergedRes.status, "skipped_diverged");
    assert.equal(divergedRes.canLaunchLocal, true);
    assert.equal(divergedRes.ahead, 1);
    assert.equal(divergedRes.behind, 1);
    assert.equal(getGitCommitInfo(workDir).fullHash, localHeadBefore);

    // Case 6: Non-main branch -> MUST block update cleanly
    gitExec(["checkout", "-b", "feature/my-draft"], workDir);
    const branchRes = safeAutoUpdateGitRepo({ repoDir: workDir, branch: "main" });
    assert.equal(branchRes.status, "skipped_branch");
    assert.equal(branchRes.canLaunchLocal, true);
    assert.equal(branchRes.currentBranch, "feature/my-draft");

    // Case 7: Unreachable remote -> graceful network_failed fallback
    gitExec(["checkout", "main"], workDir);
    gitExec(["remote", "set-url", "origin", path.join(sandbox, "does-not-exist-remote.git")], workDir);
    // Reset workDir cleanly to remote commit only on a second clean clone to test pure network failure
    const netWorkDir = path.join(sandbox, "net-fail-clone");
    const boot2 = bootstrapManagedGitRepo({ repoUrl: bareDir, branch: "main", targetDir: netWorkDir });
    assert.equal(boot2.ok, true);
    gitExec(["remote", "set-url", "origin", path.join(sandbox, "unreachable-origin.git")], netWorkDir);
    const netFailRes = safeAutoUpdateGitRepo({ repoDir: netWorkDir, branch: "main" });
    assert.equal(netFailRes.status, "network_failed");
    assert.equal(netFailRes.canLaunchLocal, true);
    assert.equal(existsSync(path.join(netWorkDir, "server.ts")), true);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test("single-instance port probe distinguishes free, non-NDE server, and running NDE workbench with lightweight codeVersion", async () => {
  // 1. Start a non-NDE dummy HTTP server on an ephemeral port
  const dummyServer = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("hello from another app");
  });
  await new Promise<void>((resolve) => dummyServer.listen(0, "127.0.0.1", () => resolve()));
  const dummyAddr = dummyServer.address();
  assert.ok(dummyAddr && typeof dummyAddr === "object");
  const dummyPort = dummyAddr.port;

  try {
    const occupiedProbe = await probeExistingWorkbench(dummyPort, "127.0.0.1");
    assert.equal(occupiedProbe.state, "port_occupied_other");
  } finally {
    await new Promise<void>((resolve) => dummyServer.close(() => resolve()));
  }

  // Now that dummyPort is closed, it should probe as free
  const freeProbe = await probeExistingWorkbench(dummyPort, "127.0.0.1");
  assert.equal(freeProbe.state, "free");

  // 2. Start the real NDE workbench Express app on an ephemeral port
  const tempRoot = createTempDir("nde-workbench-probe-");
  const app = await createApp({ rootDir: tempRoot, disableVite: true });
  const ndeServer = http.createServer(app);
  await new Promise<void>((resolve) => ndeServer.listen(0, "127.0.0.1", () => resolve()));
  const ndeAddr = ndeServer.address();
  assert.ok(ndeAddr && typeof ndeAddr === "object");
  const ndePort = ndeAddr.port;

  try {
    const runningProbe = await probeExistingWorkbench(ndePort, "127.0.0.1");
    assert.equal(runningProbe.state, "nde_running");
    assert.equal(runningProbe.statusData?.app, "nde-workbench");
    assert.equal(typeof runningProbe.statusData?.codeVersion?.combinedHash, "string");
    assert.ok(runningProbe.statusData.codeVersion.combinedHash.length >= 8);

    // Also verify /api/eval/config exposes lightweight serverRuntime.codeVersion cleanly
    const cfgRes = await fetch(`http://127.0.0.1:${ndePort}/api/eval/config`);
    assert.equal(cfgRes.status, 200);
    const cfgJson = (await cfgRes.json()) as {
      ok: boolean;
      serverRuntime?: {
        codeVersion?: { combinedHash?: string; gitCommit?: string };
        evalDataDirDisplay?: string;
      };
    };
    assert.equal(cfgJson.ok, true);
    assert.equal(typeof cfgJson.serverRuntime?.codeVersion?.combinedHash, "string");
    assert.equal(typeof cfgJson.serverRuntime?.evalDataDirDisplay, "string");
  } finally {
    await new Promise<void>((resolve) => ndeServer.close(() => resolve()));
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("Windows double-click .bat entrypoints exist with UTF-8 chcp 65001, CRLF endings, and correct launcher modes", () => {
  const repoRoot = process.cwd();
  const updateBat = path.join(repoRoot, "更新并启动 NDE 工坊.bat");
  const directBat = path.join(repoRoot, "直接启动 NDE 工坊.bat");

  assert.equal(existsSync(updateBat), true);
  assert.equal(existsSync(directBat), true);

  const updateContent = readFileSync(updateBat, "utf-8");
  const directContent = readFileSync(directBat, "utf-8");

  assert.ok(updateContent.includes("\r\n"), "更新并启动 NDE 工坊.bat should use CRLF line endings");
  assert.ok(directContent.includes("\r\n"), "直接启动 NDE 工坊.bat should use CRLF line endings");
  assert.ok(updateContent.startsWith("@echo off\r\nchcp 65001 >nul\r\n"));
  assert.ok(directContent.startsWith("@echo off\r\nchcp 65001 >nul\r\n"));
  assert.ok(updateContent.includes("nde-workbench-launcher.mjs\" --mode=update"));
  assert.ok(directContent.includes("nde-workbench-launcher.mjs\" --mode=direct"));
  assert.ok(existsSync(path.join(repoRoot, "DOC", "NDE_本地工坊一键安装与更新指南.md")));

  // Verify real repo .gitignore excludes generated package-lock.json
  const gitignoreContent = readFileSync(path.join(repoRoot, ".gitignore"), "utf-8");
  assert.ok(
    gitignoreContent.split(/\r?\n/).some((line) => line.trim() === "package-lock.json"),
    ".gitignore should exclude generated package-lock.json"
  );
  assert.ok(NPM_INSTALL_ARGS.includes("--no-package-lock"));
});

test("real npm install after sparse checkout does not dirty working tree; pre-existing untracked package-lock.json still auto-updates while real untracked/tracked edits remain blocked", () => {
  const sandbox = createTempDir("nde-real-npm-");
  try {
    // Create a local zero-network dependency package so real `npm install` runs 100% offline
    const localDepDir = path.join(sandbox, "local-noop-dep");
    mkdirSync(localDepDir, { recursive: true });
    writeFileSync(
      path.join(localDepDir, "package.json"),
      JSON.stringify({ name: "nde-local-noop", version: "1.0.0", main: "index.js" }),
      "utf-8"
    );
    writeFileSync(path.join(localDepDir, "index.js"), "module.exports = {};\n", "utf-8");

    // Build bare origin WITHOUT package-lock.json in .gitignore (reproduces exact advisor report!)
    const bareDir = path.join(sandbox, "origin.git");
    const seedDir = path.join(sandbox, "seed");
    mkdirSync(bareDir, { recursive: true });
    mkdirSync(seedDir, { recursive: true });
    gitExec(["init", "--bare", "--initial-branch=main"], bareDir);
    gitExec(["config", "uploadpack.allowFilter", "true"], bareDir);
    gitExec(["init", "--initial-branch=main"], seedDir);
    gitExec(["remote", "add", "origin", bareDir], seedDir);

    writeFileSync(path.join(seedDir, ".gitignore"), "node_modules/\n.env*\n", "utf-8");
    writeFileSync(
      path.join(seedDir, "package.json"),
      JSON.stringify(
        {
          name: "nde-npm-fixture",
          version: "0.0.1",
          dependencies: { "nde-local-noop": `file:${localDepDir}` },
        },
        null,
        2
      ),
      "utf-8"
    );
    writeFileSync(path.join(seedDir, "server.ts"), "// v1\n", "utf-8");
    mkdirSync(path.join(seedDir, "REF", "doc"), { recursive: true });
    mkdirSync(path.join(seedDir, "REF", "R01"), { recursive: true });
    writeFileSync(path.join(seedDir, "REF", "doc", "big.md"), "skip-me\n", "utf-8");
    writeFileSync(path.join(seedDir, "REF", "R01", "keep.txt"), "keep-me\n", "utf-8");
    gitExec(["add", "."], seedDir);
    gitExec(["commit", "-m", "init: repo without package-lock in gitignore"], seedDir);
    gitExec(["push", "-u", "origin", "main"], seedDir);

    const npmCli = resolveNpmCliScript(process.execPath);
    const runRealNpm = (cwd: string, args: string[]) => {
      if (npmCli) {
        execFileSync(process.execPath, [npmCli, ...args], {
          cwd,
          stdio: ["ignore", "pipe", "pipe"],
          env: { ...process.env, npm_config_offline: "true" },
        });
      } else {
        execFileSync("npm", args, {
          cwd,
          stdio: ["ignore", "pipe", "pipe"],
          env: { ...process.env, npm_config_offline: "true" },
        });
      }
    };

    // Clone A: Fresh user running launcher's real `npm install --no-package-lock --no-audit --no-fund`
    const workFresh = path.join(sandbox, "work-fresh");
    const bootFresh = bootstrapManagedGitRepo({ repoUrl: bareDir, branch: "main", targetDir: workFresh });
    assert.equal(bootFresh.ok, true);

    runRealNpm(workFresh, [...NPM_INSTALL_ARGS]);
    assert.equal(existsSync(path.join(workFresh, "node_modules", "nde-local-noop")), true);
    assert.equal(existsSync(path.join(workFresh, "package-lock.json")), false);
    const hashFresh = computePackageDepsHash(workFresh);
    assert.ok(hashFresh);
    writeDependencyStamp(workFresh, hashFresh);
    assert.equal(gitExec(["status", "--porcelain"], workFresh), "");

    // Clone B: Existing user who ALREADY ran legacy `npm install` (WITHOUT --no-package-lock)
    const workLegacyLock = path.join(sandbox, "work-legacy-lock");
    const bootLegacy = bootstrapManagedGitRepo({
      repoUrl: bareDir,
      branch: "main",
      targetDir: workLegacyLock,
    });
    assert.equal(bootLegacy.ok, true);

    runRealNpm(workLegacyLock, ["install", "--no-audit", "--no-fund"]);
    assert.equal(existsSync(path.join(workLegacyLock, "package-lock.json")), true);
    assert.equal(gitExec(["status", "--porcelain"], workLegacyLock), "?? package-lock.json");

    // Push a new remote commit on `main` (also adding package-lock.json to .gitignore)
    writeFileSync(path.join(seedDir, ".gitignore"), "node_modules/\npackage-lock.json\n.env*\n", "utf-8");
    writeFileSync(path.join(seedDir, "server.ts"), "// v2\n", "utf-8");
    gitExec(["add", "."], seedDir);
    gitExec(["commit", "-m", "fix: ignore package-lock and update server"], seedDir);
    gitExec(["push", "origin", "main"], seedDir);

    // Clone A updates cleanly after real npm install
    const updFresh = safeAutoUpdateGitRepo({ repoDir: workFresh, branch: "main" });
    assert.equal(updFresh.status, "updated");
    assert.equal(readFileSync(path.join(workFresh, "server.ts"), "utf-8"), "// v2\n");

    // Clone B (pre-existing untracked package-lock.json) ALSO updates cleanly without deleting lockfile!
    const updLegacy = safeAutoUpdateGitRepo({ repoDir: workLegacyLock, branch: "main" });
    assert.equal(updLegacy.status, "updated");
    assert.equal(readFileSync(path.join(workLegacyLock, "server.ts"), "utf-8"), "// v2\n");
    assert.equal(existsSync(path.join(workLegacyLock, "package-lock.json")), true);
    assert.equal(gitExec(["status", "--porcelain"], workLegacyLock), "");

    // Strict protection check 1: an arbitrary untracked user file MUST still block auto-update!
    writeFileSync(path.join(workFresh, "my-notes.md"), "do not ignore me\n", "utf-8");
    const untrackedBlock = safeAutoUpdateGitRepo({ repoDir: workFresh, branch: "main" });
    assert.equal(untrackedBlock.status, "skipped_dirty");
    assert.equal(untrackedBlock.dirtyFilesCount, 1);

    // Strict protection check 2: a TRACKED & modified package-lock.json MUST still block auto-update!
    const trackedRepo = path.join(sandbox, "tracked-lock-repo");
    mkdirSync(trackedRepo, { recursive: true });
    gitExec(["init", "--initial-branch=main"], trackedRepo);
    writeFileSync(path.join(trackedRepo, "package-lock.json"), '{"lockfileVersion":3}\n', "utf-8");
    gitExec(["add", "package-lock.json"], trackedRepo);
    gitExec(["commit", "-m", "track lockfile"], trackedRepo);
    writeFileSync(path.join(trackedRepo, "package-lock.json"), '{"lockfileVersion":3,"edited":true}\n', "utf-8");
    const trackedLockBlock = safeAutoUpdateGitRepo({ repoDir: trackedRepo, branch: "main" });
    assert.equal(trackedLockBlock.status, "skipped_dirty");
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test("old ZIP without new launcher scripts: first run in fresh Git clone auto-discovers legacy ~/.nde-eval-workbench/<hash> data, ranks configured profile first, and supports --migrate-from for .env", () => {
  const sandbox = createTempDir("nde-old-zip-noscr-");
  try {
    const fakeHome = path.join(sandbox, "fake-home");
    const oldZipDir = path.join(sandbox, "old-NDE-ZIP-no-bat");
    const blankZipDir = path.join(sandbox, "blank-NDE-ZIP");
    const freshGitDir = path.join(sandbox, "NDE-V5-Workbench");
    mkdirSync(fakeHome, { recursive: true });
    mkdirSync(oldZipDir, { recursive: true });
    mkdirSync(blankZipDir, { recursive: true });
    mkdirSync(freshGitDir, { recursive: true });

    const realSecret = "sk-real-author-key-never-log-777";
    // Legacy hash dir from author's old ZIP (has configured API key + runs + snapshots)
    const oldHashDir = computeLegacyEvalHashDir(oldZipDir, fakeHome);
    mkdirSync(path.join(oldHashDir, "single-brain-runs"), { recursive: true });
    mkdirSync(path.join(oldHashDir, "snapshots"), { recursive: true });
    writeFileSync(
      path.join(oldHashDir, "config.json"),
      JSON.stringify({
        sync: { apiKey: realSecret, model: "deepseek-chat" },
        brain: { apiKey: realSecret, model: "deepseek-reasoner" },
      }),
      "utf-8"
    );
    writeFileSync(
      path.join(oldHashDir, "single-brain-runs", "SB_legacy_01.json"),
      JSON.stringify({ runId: "SB_legacy_01" }),
      "utf-8"
    );
    writeFileSync(
      path.join(oldHashDir, "snapshots", "rp_legacy.json"),
      JSON.stringify({ id: "rp_legacy" }),
      "utf-8"
    );

    // Another newer but BLANK default hash dir (e.g. opened once without saving keys)
    const blankHashDir = computeLegacyEvalHashDir(blankZipDir, fakeHome);
    mkdirSync(blankHashDir, { recursive: true });
    writeFileSync(
      path.join(blankHashDir, "config.json"),
      JSON.stringify({
        sync: { apiKey: "", model: "deepseek-chat" },
        brain: { apiKey: "", model: "" },
      }),
      "utf-8"
    );

    // Verify discovery ranks configured legacy dir ahead of blank newer dir
    const discovered = discoverLegacyEvalHashDirs(fakeHome);
    assert.equal(discovered.length, 2);
    assert.equal(discovered[0], oldHashDir);
    assert.equal(discovered[1], blankHashDir);

    // Author runs the launcher for the FIRST time directly inside freshGitDir (old ZIP had no .bat!)
    const mig1 = migratePrivateDataNonDestructively({
      sourceDir: freshGitDir,
      targetRepoDir: freshGitDir,
      homeDir: fakeHome,
    });
    const sharedDir = getDefaultSharedDataDir(fakeHome);
    assert.equal(mig1.dataDir, sharedDir);
    assert.equal(mig1.discoveredLegacyHashDirsCount, 2);
    assert.equal(
      JSON.parse(readFileSync(path.join(sharedDir, "config.json"), "utf-8")).brain.apiKey,
      realSecret
    );
    assert.equal(existsSync(path.join(sharedDir, "single-brain-runs", "SB_legacy_01.json")), true);
    assert.equal(existsSync(path.join(sharedDir, "snapshots", "rp_legacy.json")), true);
    assert.equal(JSON.stringify(mig1).includes(realSecret), false);

    // One-time scan flag prevents deleted files from being resurrected on subsequent daily runs
    rmSync(path.join(sharedDir, "single-brain-runs", "SB_legacy_01.json"));
    const mig2 = migratePrivateDataNonDestructively({
      sourceDir: freshGitDir,
      targetRepoDir: freshGitDir,
      homeDir: fakeHome,
    });
    assert.equal(mig2.discoveredLegacyHashDirsCount, 0);
    assert.equal(existsSync(path.join(sharedDir, "single-brain-runs", "SB_legacy_01.json")), false);

    // Optional --migrate-from=<oldZipDir> also copies old .env and .eval-local non-destructively
    writeFileSync(path.join(oldZipDir, ".env"), `DEEPSEEK_API_KEY=${realSecret}\n`, "utf-8");
    mkdirSync(path.join(oldZipDir, ".eval-local"), { recursive: true });
    writeFileSync(path.join(oldZipDir, ".eval-local", "ancient.json"), '{"ok":true}', "utf-8");
    const mig3 = migratePrivateDataNonDestructively({
      sourceDir: freshGitDir,
      targetRepoDir: freshGitDir,
      extraSourceDir: oldZipDir,
      homeDir: fakeHome,
    });
    assert.deepEqual(mig3.copiedEnvFiles, [".env"]);
    assert.equal(readFileSync(path.join(freshGitDir, ".env"), "utf-8"), `DEEPSEEK_API_KEY=${realSecret}\n`);
    assert.equal(existsSync(path.join(sharedDir, "ancient.json")), true);
    // Original old ZIP files remain untouched
    assert.equal(existsSync(path.join(oldHashDir, "config.json")), true);
    assert.equal(existsSync(path.join(oldZipDir, ".env")), true);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});
