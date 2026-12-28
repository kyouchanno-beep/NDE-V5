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
import { pathToFileURL } from "node:url";

import {
  bootstrapManagedGitRepo,
  checkEnvironment,
  computeLegacyEvalHashDir,
  computePackageDepsHash,
  configureSparseCheckout,
  discoverLegacyEvalHashDirs,
  getDefaultSharedDataDir,
  getGitCommitInfo,
  INDEX_MIGRATION_VERSION,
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
  writeLauncherSettings,
} from "../scripts/workbench-launcher-core.mjs";
import { listEvalRuns } from "./history-store.ts";
import {
  deleteImportedSnapshot,
  importSnapshotJson,
  listImportedSnapshots,
  listSingleBrainRuns,
} from "./single-brain.ts";
import { listBatch0Runs } from "./batch0-runner.ts";
import { listPhase2Runs } from "./phase2-exp1-exp2.ts";
import { listCuProtoRuns } from "./character-understanding-proto.ts";
import { buildEvalSnapshotV1 } from "../nde-v5/snapshot-export.ts";
import {
  createDefaultApiSettings,
  createDefaultState,
  evaluateBrainWakeup,
} from "../nde-v5/state.ts";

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
 * Creates a local bare Git repo on `main` with the public workbench layout.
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
  writeSeedFile("eval/datasets/sample.ts", "// built-in example\n");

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

test("first-time ZIP migration checks out the public tree without archives and protects local data", () => {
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
      repoUrl: pathToFileURL(bareDir).href,
      branch: "main",
      targetDir: targetGitDir,
    });
    assert.equal(boot.ok, true, `bootstrap failed: ${boot.error}`);
    assert.equal(boot.sparseApplied, false);
    assert.equal(gitExec(["rev-parse", "--is-shallow-repository"], targetGitDir), "true");
    assert.equal(existsSync(path.join(targetGitDir, "DOC", "guide.md")), true);
    assert.equal(existsSync(path.join(targetGitDir, "eval", "datasets", "sample.ts")), true);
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

test("an older sparse checkout can fast-forward to the public tree without changing local settings", () => {
  const sandbox = createTempDir("nde-launcher-upgrade-");
  try {
    const { bareDir, seedDir } = createBareOriginWithSampleFiles(sandbox);
    const repoUrl = pathToFileURL(bareDir).href;
    mkdirSync(path.join(seedDir, "archive"));
    gitExec(["mv", "DOC/guide.md", "archive/guide.md"], seedDir);
    gitExec(["commit", "-m", "fixture: legacy tree"], seedDir);
    gitExec(["push", "origin", "main"], seedDir);

    const targetDir = path.join(sandbox, "old-workbench");
    gitExec(["clone", "--filter=blob:none", "--no-checkout", "--single-branch", "--branch", "main", repoUrl, targetDir], sandbox);
    assert.equal(configureSparseCheckout(targetDir, ["archive"]).enabled, true);
    gitExec(["checkout", "main"], targetDir);
    assert.equal(gitExec(["rev-parse", "--is-shallow-repository"], targetDir), "false");
    assert.equal(existsSync(path.join(targetDir, "archive")), false);
    writeFileSync(path.join(targetDir, ".env"), "LOCAL_SETTING=keep\n");
    const sparseBefore = gitExec(["sparse-checkout", "list"], targetDir);

    mkdirSync(path.join(seedDir, "DOC"), { recursive: true });
    gitExec(["mv", "archive/guide.md", "DOC/guide.md"], seedDir);
    gitExec(["commit", "-m", "fixture: public tree"], seedDir);
    gitExec(["push", "origin", "main"], seedDir);
    assert.equal(safeAutoUpdateGitRepo({ repoDir: targetDir }).status, "updated");
    assert.equal(gitExec(["sparse-checkout", "list"], targetDir), sparseBefore);
    assert.equal(readFileSync(path.join(targetDir, "DOC", "guide.md"), "utf8"), "# guide\n");
    assert.equal(readFileSync(path.join(targetDir, ".env"), "utf8"), "LOCAL_SETTING=keep\n");
    assert.equal(gitExec(["status", "--porcelain"], targetDir), "");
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
    assert.equal(gitExec(["rev-parse", "--is-shallow-repository"], workDir), "true");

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
  const { createApp } = await import("../server.ts");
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

test("real npm install after checkout does not dirty working tree; pre-existing untracked package-lock.json still auto-updates while real untracked/tracked edits remain blocked", () => {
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

function makeValidSnapshotPayload(snapshotId: string, label: string, exportedAt: string) {
  const st = createDefaultState(`chat_${snapshotId}`);
  st.macro.initialized = true;
  st.macro.lastBrainFloor = 4;
  st.macro.backstageVault = `①底色：测试快照。\n④热账：${label}。`;
  const hCtx = {
    chatId: `chat_${snapshotId}`,
    charName: "沈宁",
    charHash: `hash_${snapshotId}`,
    userName: "沈舟",
    chatBindingKey: st.chatBindingKey,
    totalFloors: 6,
    lastIsUser: false,
    assistantTurnCount: 3,
    isBlankOrMinimalCard: false,
    charCardBio: "旧渡口客栈掌柜。",
    activeWorldbookLore: "",
    activeWorldbookKeys: [],
    worldbookCatalogText: "",
    worldbookCatalogCount: 0,
    rawWorldbookEntries: [],
    controllerActiveTitles: [],
    mvuSnapshot: "",
    mvuSourceFloor: null,
    recentTurns: [
      { floor: 5, role: "user" as const, proseExcerpt: "你好", summary: "", rawLength: 2, swipeId: 0 },
      { floor: 6, role: "assistant" as const, proseExcerpt: `来自 ${label}`, summary: "", rawLength: 10, swipeId: 0 },
    ],
    historicalSummaries: [],
    latestAssistantTurn: {
      floor: 6,
      role: "assistant" as const,
      proseExcerpt: `来自 ${label}`,
      summary: "",
      rawLength: 10,
      swipeId: 0,
    },
    latestUserText: "你好",
    recentScanText: label,
    lastFloor: 6,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  };
  const api = createDefaultApiSettings();
  const wakeOpts = { isBlankOrMinimalCard: false, assistantTurnCount: 3, controllerChanged: false };
  const wakeDecision = evaluateBrainWakeup(st, api, 6, true, wakeOpts);
  const snap = buildEvalSnapshotV1({
    state: st,
    apiSettings: api,
    hCtx,
    wakeupDecision: wakeDecision,
    wakeupOptions: wakeOpts,
    hasNewWorldbookEntries: false,
    title: label,
  });
  return { ...snap, snapshotId, exportedAt };
}

function withEvalDataDir<T>(dataDir: string, fn: () => T): T {
  const prev = process.env.NDE_EVAL_DATA_DIR;
  process.env.NDE_EVAL_DATA_DIR = dataDir;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env.NDE_EVAL_DATA_DIR;
    else process.env.NDE_EVAL_DATA_DIR = prev;
  }
}

test("multi-source ZIP migration safely merges all 6 indexed history stores verified by real list readers, preserves target & diagnoses same-ID conflicts, never splices config.json, and stays idempotent", () => {
  const sandbox = createTempDir("nde-multi-index-merge-");
  try {
    const fakeHome = path.join(sandbox, "fake-home");
    const zipADir = path.join(sandbox, "old-zip-A");
    const zipBDir = path.join(sandbox, "old-zip-B");
    const repoDir = path.join(sandbox, "NDE-V5-Workbench");
    mkdirSync(fakeHome, { recursive: true });
    mkdirSync(zipADir, { recursive: true });
    mkdirSync(zipBDir, { recursive: true });
    mkdirSync(repoDir, { recursive: true });

    const hashA = computeLegacyEvalHashDir(zipADir, fakeHome);
    const hashB = computeLegacyEvalHashDir(zipBDir, fakeHome);
    const sharedDir = getDefaultSharedDataDir(fakeHome);

    // Pre-populate target `shared-data` with one existing single-brain run & one existing config
    // to verify existing target data is NEVER overwritten even on same-ID conflict!
    const secretTarget = "sk-target-keep-only-111";
    const secretA = "sk-source-a-never-splice-222";
    const secretB = "sk-source-b-never-splice-333";
    mkdirSync(path.join(sharedDir, "single-brain-runs"), { recursive: true });
    writeFileSync(
      path.join(sharedDir, "config.json"),
      JSON.stringify({
        sync: { apiKey: secretTarget, model: "target-sync-model" },
        brain: { apiKey: "", model: "" },
      }),
      "utf-8"
    );
    const targetConflictRun = {
      runId: "SB_CONFLICT_01",
      createdAt: "2026-12-20T10:00:00.000Z",
      sourceKind: "builtin",
      sourceId: "BRAIN-10",
      title: "TARGET-VERSION-MUST-STAY",
      mode: "tick",
      baseFloor: 10,
      promptVariant: "production",
      promptVariantLabel: "生产基线",
      commitStatus: "ok",
      callStats: { requestedModel: "m-target", actualModel: "m-target", durationMs: 100, actualNetworkDispatches: 1 },
      checks: [],
    };
    writeFileSync(
      path.join(sharedDir, "single-brain-runs", "SB_CONFLICT_01.json"),
      JSON.stringify(targetConflictRun, null, 2),
      "utf-8"
    );
    writeFileSync(
      path.join(sharedDir, "single-brain-runs", "index.json"),
      JSON.stringify([
        {
          runId: "SB_CONFLICT_01",
          createdAt: "2026-12-20T10:00:00.000Z",
          sourceKind: "builtin",
          sourceId: "BRAIN-10",
          title: "TARGET-VERSION-MUST-STAY",
          mode: "tick",
          baseFloor: 10,
          promptVariant: "production",
          promptVariantLabel: "生产基线",
          commitStatus: "ok",
          requestedModel: "m-target",
          actualModel: "m-target",
          durationMs: 100,
          actualNetworkDispatches: 1,
          checksPassed: 0,
          checksTotal: 0,
        },
      ]),
      "utf-8"
    );

    // Populate Source A (ZIP A) across all 6 indexed stores + distinct config.json
    mkdirSync(path.join(hashA, "runs"), { recursive: true });
    mkdirSync(path.join(hashA, "single-brain-runs"), { recursive: true });
    mkdirSync(path.join(hashA, "batch0", "runs"), { recursive: true });
    mkdirSync(path.join(hashA, "phase2", "runs"), { recursive: true });
    mkdirSync(path.join(hashA, "cu-proto-runs"), { recursive: true });

    writeFileSync(
      path.join(hashA, "config.json"),
      JSON.stringify({
        sync: { apiKey: "", model: "" },
        brain: { apiKey: secretA, model: "source-a-brain" },
      }),
      "utf-8"
    );
    // Use real `importSnapshotJson` to write Source A snapshot
    const impA = withEvalDataDir(hashA, () =>
      importSnapshotJson(makeValidSnapshotPayload("SNAP_SRC_A", "来源A快照", "2026-12-20T08:00:00.000Z"))
    );
    assert.equal(impA.ok, true);

    // Source A has SB_RUN_A + conflicting SB_CONFLICT_01 with different content
    writeFileSync(
      path.join(hashA, "single-brain-runs", "SB_RUN_A.json"),
      JSON.stringify({ runId: "SB_RUN_A", createdAt: "2026-12-20T09:00:00.000Z", title: "Run A" }),
      "utf-8"
    );
    writeFileSync(
      path.join(hashA, "single-brain-runs", "SB_CONFLICT_01.json"),
      JSON.stringify({ runId: "SB_CONFLICT_01", createdAt: "2026-12-20T10:00:00.000Z", title: "SOURCE-A-DIFFERENT" }),
      "utf-8"
    );
    writeFileSync(
      path.join(hashA, "single-brain-runs", "index.json"),
      JSON.stringify([
        { runId: "SB_CONFLICT_01", createdAt: "2026-12-20T10:00:00.000Z", title: "SOURCE-A-DIFFERENT" },
        { runId: "SB_RUN_A", createdAt: "2026-12-20T09:00:00.000Z", title: "Run A" },
      ]),
      "utf-8"
    );

    // Source A batch eval run, batch0 run, phase2 run, cu-proto run
    writeFileSync(path.join(hashA, "runs", "EVAL_A.json"), JSON.stringify({ runId: "EVAL_A" }), "utf-8");
    writeFileSync(
      path.join(hashA, "runs-index.json"),
      JSON.stringify([
        {
          runId: "EVAL_A",
          createdAt: "2026-12-20T08:30:00.000Z",
          updatedAt: "2026-12-20T08:31:00.000Z",
          status: "completed",
          preset: "quick",
          presetLabel: "快速评测",
          includeHoldout: false,
          useCache: true,
          cachePolicy: "reuse_all",
          engineVersion: "5.3.3",
          datasetVersion: "v1",
          modelFingerprintHash: "abc",
          syncModel: "m",
          brainModel: "m",
          proseModel: "m",
          isBaseline: false,
          baselineEligible: true,
          metrics: { totalItems: 1, passedItems: 1, failedItems: 0, incompleteCount: 0, liveApiCalls: 1, cacheHits: 0 },
          stages: [],
        },
      ]),
      "utf-8"
    );
    writeFileSync(path.join(hashA, "batch0", "runs", "B0_A.json"), JSON.stringify({ runId: "B0_A" }), "utf-8");
    writeFileSync(
      path.join(hashA, "batch0", "index.json"),
      JSON.stringify([{ runId: "B0_A", createdAt: "2026-12-20T07:00:00.000Z", kind: "prose", status: "completed" }]),
      "utf-8"
    );
    writeFileSync(path.join(hashA, "phase2", "runs", "P2_A.json"), JSON.stringify({ runId: "P2_A" }), "utf-8");
    writeFileSync(
      path.join(hashA, "phase2", "index.json"),
      JSON.stringify([{ runId: "P2_A", createdAt: "2026-12-20T07:30:00.000Z", kind: "phase2_exp2_brain", status: "completed" }]),
      "utf-8"
    );
    writeFileSync(path.join(hashA, "cu-proto-runs", "CU_A.json"), JSON.stringify({ runId: "CU_A" }), "utf-8");
    writeFileSync(
      path.join(hashA, "cu-proto-runs", "index.json"),
      JSON.stringify([{ runId: "CU_A", createdAt: "2026-12-20T07:45:00.000Z", title: "CU A" }]),
      "utf-8"
    );

    // Populate Source B (ZIP B) across all 6 indexed stores + another distinct config.json
    mkdirSync(path.join(hashB, "runs"), { recursive: true });
    mkdirSync(path.join(hashB, "single-brain-runs"), { recursive: true });
    mkdirSync(path.join(hashB, "batch0", "runs"), { recursive: true });
    mkdirSync(path.join(hashB, "phase2", "runs"), { recursive: true });
    mkdirSync(path.join(hashB, "cu-proto-runs"), { recursive: true });

    writeFileSync(
      path.join(hashB, "config.json"),
      JSON.stringify({
        sync: { apiKey: "", model: "" },
        brain: { apiKey: secretB, model: "source-b-brain" },
      }),
      "utf-8"
    );
    const impB = withEvalDataDir(hashB, () =>
      importSnapshotJson(makeValidSnapshotPayload("SNAP_SRC_B", "来源B快照", "2026-12-21T08:00:00.000Z"))
    );
    assert.equal(impB.ok, true);

    writeFileSync(
      path.join(hashB, "single-brain-runs", "SB_RUN_B.json"),
      JSON.stringify({ runId: "SB_RUN_B", createdAt: "2026-12-21T09:00:00.000Z", title: "Run B" }),
      "utf-8"
    );
    writeFileSync(
      path.join(hashB, "single-brain-runs", "index.json"),
      JSON.stringify([{ runId: "SB_RUN_B", createdAt: "2026-12-21T09:00:00.000Z", title: "Run B" }]),
      "utf-8"
    );
    writeFileSync(path.join(hashB, "runs", "EVAL_B.json"), JSON.stringify({ runId: "EVAL_B" }), "utf-8");
    writeFileSync(
      path.join(hashB, "runs-index.json"),
      JSON.stringify([
        {
          runId: "EVAL_B",
          createdAt: "2026-12-21T08:30:00.000Z",
          updatedAt: "2026-12-21T08:31:00.000Z",
          status: "completed",
          preset: "full",
          presetLabel: "完整评测",
          includeHoldout: false,
          useCache: true,
          cachePolicy: "reuse_all",
          engineVersion: "5.3.3",
          datasetVersion: "v1",
          modelFingerprintHash: "def",
          syncModel: "m2",
          brainModel: "m2",
          proseModel: "m2",
          isBaseline: false,
          baselineEligible: true,
          metrics: { totalItems: 2, passedItems: 2, failedItems: 0, incompleteCount: 0, liveApiCalls: 2, cacheHits: 0 },
          stages: [],
        },
      ]),
      "utf-8"
    );
    writeFileSync(path.join(hashB, "batch0", "runs", "B0_B.json"), JSON.stringify({ runId: "B0_B" }), "utf-8");
    writeFileSync(
      path.join(hashB, "batch0", "index.json"),
      JSON.stringify([{ runId: "B0_B", createdAt: "2026-12-21T07:00:00.000Z", kind: "prose", status: "completed" }]),
      "utf-8"
    );
    writeFileSync(path.join(hashB, "phase2", "runs", "P2_B.json"), JSON.stringify({ runId: "P2_B" }), "utf-8");
    writeFileSync(
      path.join(hashB, "phase2", "index.json"),
      JSON.stringify([{ runId: "P2_B", createdAt: "2026-12-21T07:30:00.000Z", kind: "phase2_exp2_brain", status: "completed" }]),
      "utf-8"
    );
    writeFileSync(path.join(hashB, "cu-proto-runs", "CU_B.json"), JSON.stringify({ runId: "CU_B" }), "utf-8");
    writeFileSync(
      path.join(hashB, "cu-proto-runs", "index.json"),
      JSON.stringify([{ runId: "CU_B", createdAt: "2026-12-21T07:45:00.000Z", title: "CU B" }]),
      "utf-8"
    );

    // Run multi-source migration
    const mig = migratePrivateDataNonDestructively({
      sourceDir: repoDir,
      targetRepoDir: repoDir,
      homeDir: fakeHome,
    });

    assert.equal(mig.dataDir, sharedDir);
    assert.equal(mig.mergedIndexEntriesCount, 12); // 2 entries x 6 stores!
    assert.equal(readLauncherSettings(fakeHome)?.indexMigrationVersion, INDEX_MIGRATION_VERSION);

    // Verify ALL 6 REAL list-reading functions return records from BOTH Source A and Source B!
    withEvalDataDir(sharedDir, () => {
      const sbRuns = listSingleBrainRuns();
      assert.deepEqual(
        sbRuns.map((r) => r.runId),
        ["SB_RUN_B", "SB_CONFLICT_01", "SB_RUN_A"]
      );
      // Same-ID conflict preserved target's title & entity file!
      assert.equal(sbRuns.find((r) => r.runId === "SB_CONFLICT_01")?.title, "TARGET-VERSION-MUST-STAY");
      assert.equal(
        JSON.parse(readFileSync(path.join(sharedDir, "single-brain-runs", "SB_CONFLICT_01.json"), "utf-8")).title,
        "TARGET-VERSION-MUST-STAY"
      );

      const snaps = listImportedSnapshots();
      assert.deepEqual(
        snaps.map((s) => s.snapshotId),
        ["SNAP_SRC_B", "SNAP_SRC_A"]
      );

      const evalRuns = listEvalRuns();
      assert.deepEqual(
        evalRuns.map((r) => r.runId),
        ["EVAL_B", "EVAL_A"]
      );

      const b0Runs = listBatch0Runs();
      assert.deepEqual(
        b0Runs.map((r) => r.runId),
        ["B0_B", "B0_A"]
      );

      const p2Runs = listPhase2Runs();
      assert.deepEqual(
        p2Runs.map((r) => r.runId),
        ["P2_B", "P2_A"]
      );

      const cuRuns = listCuProtoRuns();
      assert.deepEqual(
        cuRuns.map((r) => r.runId),
        ["CU_B", "CU_A"]
      );
    });

    // Verify config.json was NEVER spliced across sources (brain stays blank as in target!)
    const finalCfg = JSON.parse(readFileSync(path.join(sharedDir, "config.json"), "utf-8"));
    assert.equal(finalCfg.sync.apiKey, secretTarget);
    assert.equal(finalCfg.brain.apiKey, "");
    assert.equal(finalCfg.brain.model, "");

    // Verify conflicts are diagnosable AND contain ZERO secret strings!
    const sbConflict = mig.conflicts.find(
      (c: { store: string; id: string }) => c.store === "single-brain-runs" && c.id === "SB_CONFLICT_01"
    );
    assert.ok(sbConflict, "expected diagnosable conflict for SB_CONFLICT_01");
    const cfgConflicts = mig.conflicts.filter((c: { kind: string }) => c.kind === "config_conflict");
    assert.equal(cfgConflicts.length, 2);
    const migSerialized = JSON.stringify(mig);
    assert.equal(migSerialized.includes(secretTarget), false);
    assert.equal(migSerialized.includes(secretA), false);
    assert.equal(migSerialized.includes(secretB), false);

    // Verify idempotency + user deletion protection via REAL `deleteImportedSnapshot`
    withEvalDataDir(sharedDir, () => {
      assert.equal(deleteImportedSnapshot("SNAP_SRC_A"), true);
    });
    const migAgain = migratePrivateDataNonDestructively({
      sourceDir: repoDir,
      targetRepoDir: repoDir,
      homeDir: fakeHome,
    });
    assert.equal(migAgain.copiedFilesCount, 0);
    assert.equal(migAgain.mergedIndexEntriesCount, 0);
    assert.equal(migAgain.repairedIndexEntriesCount, 0);
    withEvalDataDir(sharedDir, () => {
      // Deleted snapshot MUST stay deleted!
      assert.deepEqual(
        listImportedSnapshots().map((s) => s.snapshotId),
        ["SNAP_SRC_B"]
      );
    });
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test("v1-migrated user recovery: upgrades missing index entries for already-copied files without resurrecting user-deleted records", () => {
  const sandbox = createTempDir("nde-v1-index-repair-");
  try {
    const fakeHome = path.join(sandbox, "fake-home");
    const oldZip2Dir = path.join(sandbox, "old-zip-2");
    const repoDir = path.join(sandbox, "NDE-V5-Workbench");
    mkdirSync(fakeHome, { recursive: true });
    mkdirSync(oldZip2Dir, { recursive: true });
    mkdirSync(repoDir, { recursive: true });

    const hash2 = computeLegacyEvalHashDir(oldZip2Dir, fakeHome);
    const sharedDir = getDefaultSharedDataDir(fakeHome);

    // Simulate a user who ALREADY ran v1 migration:
    // 1. launcher-settings.json has legacyHashScanCompleted: true and NO indexMigrationVersion (0)
    writeLauncherSettings(fakeHome, {
      repoDir,
      dataDir: sharedDir,
      legacyHashScanCompleted: true,
      indexMigrationVersion: 0,
      migratedFromDirs: [],
    });

    // 2. Old ZIP 2 still has SB_FROM_ZIP2, SNAP_FROM_ZIP2, AND SNAP_DELETED_BY_USER
    mkdirSync(path.join(hash2, "single-brain-runs"), { recursive: true });
    writeFileSync(
      path.join(hash2, "single-brain-runs", "SB_FROM_ZIP2.json"),
      JSON.stringify({ runId: "SB_FROM_ZIP2", createdAt: "2026-12-21T11:00:00.000Z", title: "From ZIP 2" }),
      "utf-8"
    );
    writeFileSync(
      path.join(hash2, "single-brain-runs", "index.json"),
      JSON.stringify([{ runId: "SB_FROM_ZIP2", createdAt: "2026-12-21T11:00:00.000Z", title: "From ZIP 2" }]),
      "utf-8"
    );
    withEvalDataDir(hash2, () => {
      importSnapshotJson(makeValidSnapshotPayload("SNAP_FROM_ZIP2", "ZIP2快照", "2026-12-21T11:00:00.000Z"));
      importSnapshotJson(makeValidSnapshotPayload("SNAP_DELETED_BY_USER", "用户已删快照", "2026-12-21T12:00:00.000Z"));
    });

    // 3. In `shared-data/`, v1 copied entity files from ZIP 1 & ZIP 2, PLUS an orphaned entity whose legacy dir was removed,
    //    EXCEPT `index.json` only retained ZIP 1's entries (and the user already deleted SNAP_DELETED_BY_USER from shared-data)!
    mkdirSync(path.join(sharedDir, "single-brain-runs"), { recursive: true });
    writeFileSync(
      path.join(sharedDir, "single-brain-runs", "SB_FROM_ZIP1.json"),
      JSON.stringify({ runId: "SB_FROM_ZIP1", createdAt: "2026-12-20T11:00:00.000Z", title: "From ZIP 1" }),
      "utf-8"
    );
    writeFileSync(
      path.join(sharedDir, "single-brain-runs", "SB_FROM_ZIP2.json"),
      JSON.stringify({ runId: "SB_FROM_ZIP2", createdAt: "2026-12-21T11:00:00.000Z", title: "From ZIP 2" }),
      "utf-8"
    );
    // Orphan entity file with NO legacy source index at all -> must be reconstructed from entity JSON!
    writeFileSync(
      path.join(sharedDir, "single-brain-runs", "SB_ORPHAN_ONLY.json"),
      JSON.stringify({
        runId: "SB_ORPHAN_ONLY",
        createdAt: "2026-12-22T01:00:00.000Z",
        sourceKind: "builtin",
        sourceId: "BRAIN-11",
        title: "Orphan Reconstructed",
        mode: "tick",
        baseFloor: 34,
        promptVariant: "production",
        promptVariantLabel: "生产基线",
        commitStatus: "ok",
        callStats: { requestedModel: "m", actualModel: "m", durationMs: 50, actualNetworkDispatches: 1 },
        checks: [{ passed: true }],
      }),
      "utf-8"
    );
    writeFileSync(
      path.join(sharedDir, "single-brain-runs", "index.json"),
      JSON.stringify([{ runId: "SB_FROM_ZIP1", createdAt: "2026-12-20T11:00:00.000Z", title: "From ZIP 1" }]),
      "utf-8"
    );

    // Snapshots: ZIP 1 is indexed, ZIP 2 entity file is on disk in shared-data but MISSING from index.json!
    withEvalDataDir(sharedDir, () => {
      importSnapshotJson(makeValidSnapshotPayload("SNAP_FROM_ZIP1", "ZIP1快照", "2026-12-20T11:00:00.000Z"));
    });
    writeFileSync(
      path.join(sharedDir, "snapshots", "SNAP_FROM_ZIP2.json"),
      readFileSync(path.join(hash2, "snapshots", "SNAP_FROM_ZIP2.json"), "utf-8"),
      "utf-8"
    );

    // Before repair: real list readers only see ZIP 1!
    withEvalDataDir(sharedDir, () => {
      assert.deepEqual(listSingleBrainRuns().map((r) => r.runId), ["SB_FROM_ZIP1"]);
      assert.deepEqual(listImportedSnapshots().map((s) => s.snapshotId), ["SNAP_FROM_ZIP1"]);
    });

    // Run upgraded launcher migration -> automatic one-time index repair triggers!
    const repairRes = migratePrivateDataNonDestructively({
      sourceDir: repoDir,
      targetRepoDir: repoDir,
      homeDir: fakeHome,
    });
    assert.equal(repairRes.indexRepairRan, true);
    assert.equal(repairRes.copiedFilesCount, 0); // NEVER re-copies deleted files from legacy dirs!
    assert.equal(repairRes.mergedIndexEntriesCount, 2); // SB_FROM_ZIP2 + SNAP_FROM_ZIP2 from legacy index
    assert.equal(repairRes.repairedIndexEntriesCount, 1); // SB_ORPHAN_ONLY reconstructed from entity JSON
    assert.equal(readLauncherSettings(fakeHome)?.indexMigrationVersion, INDEX_MIGRATION_VERSION);

    // Real list readers now see all present entities, and NEVER resurrect SNAP_DELETED_BY_USER!
    withEvalDataDir(sharedDir, () => {
      const sbRuns = listSingleBrainRuns();
      assert.deepEqual(
        sbRuns.map((r) => r.runId),
        ["SB_ORPHAN_ONLY", "SB_FROM_ZIP2", "SB_FROM_ZIP1"]
      );
      assert.equal(sbRuns[0].title, "Orphan Reconstructed");
      assert.equal(sbRuns[0].checksPassed, 1);
      assert.equal(sbRuns[0].checksTotal, 1);

      const snaps = listImportedSnapshots();
      assert.deepEqual(
        snaps.map((s) => s.snapshotId),
        ["SNAP_FROM_ZIP1", "SNAP_FROM_ZIP2"]
      );
      assert.equal(existsSync(path.join(sharedDir, "snapshots", "SNAP_DELETED_BY_USER.json")), false);
    });

    // Second run is a complete idempotent no-op
    const secondRes = migratePrivateDataNonDestructively({
      sourceDir: repoDir,
      targetRepoDir: repoDir,
      homeDir: fakeHome,
    });
    assert.equal(secondRes.indexRepairRan, false);
    assert.equal(secondRes.mergedIndexEntriesCount, 0);
    assert.equal(secondRes.repairedIndexEntriesCount, 0);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});
