#!/usr/bin/env node
/**
 * NDE Local Workbench One-Click Launcher CLI.
 *
 * Modes:
 *   --mode=update   Check remote `main`, fast-forward safely, maintain deps on demand, and launch workbench.
 *   --mode=direct   Skip GitHub update check (offline-safe) and launch local workbench directly.
 *
 * Optional flags:
 *   --port=<number>       Override server port (default: PORT env or 3000)
 *   --target-dir=<path>   Target directory when migrating from a non-Git ZIP folder
 *   --full-ref            Do not exclude REF/doc & REF/GAL_RESEARCH during first-time clone
 *   --setup-only          Perform migration/update/deps only without starting the server
 *   --no-browser          Do not auto-open the system browser
 *   --yes                 Auto-confirm non-Git ZIP migration prompt
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

import {
  bootstrapManagedGitRepo,
  checkEnvironment,
  DEFAULT_BRANCH,
  DEFAULT_HOST,
  DEFAULT_PORT,
  DEFAULT_REPO_URL,
  DEFAULT_SPARSE_EXCLUDE_PATHS,
  formatCommitShort,
  getGitCommitInfo,
  isGitRepo,
  isValidWorkbenchDir,
  migratePrivateDataNonDestructively,
  needsDependencyInstall,
  NPM_INSTALL_ARGS,
  probeExistingWorkbench,
  readLauncherSettings,
  resolveDefaultManagedRepoDir,
  resolveNpmCliScript,
  safeAutoUpdateGitRepo,
  validatePort,
  waitForWorkbenchReady,
  writeDependencyStamp,
} from "./workbench-launcher-core.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SCRIPT_REPO_DIR = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const opts = {
    mode: "update",
    port: validatePort(process.env.PORT, DEFAULT_PORT),
    repoUrl: process.env.NDE_WORKBENCH_REPO_URL || DEFAULT_REPO_URL,
    branch: process.env.NDE_WORKBENCH_BRANCH || DEFAULT_BRANCH,
    targetDir: "",
    migrateFrom: "",
    repairIndexes: false,
    fullRef: false,
    setupOnly: false,
    noBrowser: process.env.NDE_NO_BROWSER === "1",
    yes: false,
  };

  for (const arg of argv) {
    if (arg === "--mode=direct" || arg === "--direct") opts.mode = "direct";
    else if (arg === "--mode=update" || arg === "--update") opts.mode = "update";
    else if (arg.startsWith("--port=")) opts.port = validatePort(arg.slice(7), opts.port);
    else if (arg.startsWith("--target-dir=")) opts.targetDir = arg.slice(13).trim();
    else if (arg.startsWith("--migrate-from=")) opts.migrateFrom = arg.slice(15).trim();
    else if (arg === "--repair-indexes") opts.repairIndexes = true;
    else if (arg === "--full-ref") opts.fullRef = true;
    else if (arg === "--setup-only") opts.setupOnly = true;
    else if (arg === "--no-browser") opts.noBrowser = true;
    else if (arg === "--yes" || arg === "-y") opts.yes = true;
  }
  return opts;
}

function askLine(question) {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY) {
      resolve("");
      return;
    }
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function openBrowserSafe(url) {
  // Strictly allow only localhost HTTP URLs before passing to OS opener
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d{4,5}$/.test(url)) return;
  try {
    if (process.platform === "win32") {
      const child = spawn(
        process.env.ComSpec || "cmd.exe",
        ["/d", "/s", "/c", "start", "", url],
        { detached: true, stdio: "ignore", windowsHide: true }
      );
      child.unref();
    } else if (process.platform === "darwin") {
      const child = spawn("open", [url], { detached: true, stdio: "ignore" });
      child.unref();
    } else {
      const child = spawn("xdg-open", [url], { detached: true, stdio: "ignore" });
      child.unref();
    }
  } catch {
    // Browser open failure is non-fatal; user can open the printed URL manually.
  }
}

function runNpmInstall(repoDir) {
  const npmCli = resolveNpmCliScript(process.execPath);
  if (npmCli) {
    const res = spawnSync(process.execPath, [npmCli, ...NPM_INSTALL_ARGS], {
      cwd: repoDir,
      stdio: "inherit",
      env: process.env,
    });
    return { ok: res.status === 0, exitCode: res.status ?? -1 };
  }
  if (process.platform === "win32") {
    const res = spawnSync(
      process.env.ComSpec || "cmd.exe",
      ["/d", "/s", "/c", `npm ${NPM_INSTALL_ARGS.join(" ")}`],
      { cwd: repoDir, stdio: "inherit", env: process.env }
    );
    return { ok: res.status === 0, exitCode: res.status ?? -1 };
  }
  const res = spawnSync("npm", [...NPM_INSTALL_ARGS], {
    cwd: repoDir,
    stdio: "inherit",
    env: process.env,
  });
  return { ok: res.status === 0, exitCode: res.status ?? -1 };
}

function spawnWorkbenchServer(repoDir, childEnv) {
  const tsxCliPath = path.join(repoDir, "node_modules", "tsx", "dist", "cli.mjs");
  if (existsSync(tsxCliPath)) {
    return spawn(process.execPath, [tsxCliPath, "server.ts"], {
      cwd: repoDir,
      stdio: "inherit",
      env: childEnv,
    });
  }
  const npmCli = resolveNpmCliScript(process.execPath);
  if (npmCli) {
    return spawn(process.execPath, [npmCli, "run", "workbench"], {
      cwd: repoDir,
      stdio: "inherit",
      env: childEnv,
    });
  }
  if (process.platform === "win32") {
    return spawn(
      process.env.ComSpec || "cmd.exe",
      ["/d", "/s", "/c", "npm run workbench"],
      { cwd: repoDir, stdio: "inherit", env: childEnv }
    );
  }
  return spawn("npm", ["run", "workbench"], {
    cwd: repoDir,
    stdio: "inherit",
    env: childEnv,
  });
}

function printDivider() {
  console.log("============================================================");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const homeDir = os.homedir();

  printDivider();
  console.log(
    opts.mode === "update"
      ? "  NDE 本地开发工坊 · 自动更新并启动"
      : "  NDE 本地开发工坊 · 离线直接启动（跳过更新）"
  );
  printDivider();

  // 1. Check Node / npm / git environment
  const envCheck = checkEnvironment();
  if (!envCheck.canRunDirect) {
    console.error("\n[环境缺失] 无法启动本地工坊：");
    for (const hint of envCheck.hints) {
      console.error(`  - ${hint}`);
    }
    process.exit(1);
  }

  // 2. Single-instance & active-session protection (check BEFORE mutating any files!)
  const existingProbe = await probeExistingWorkbench(opts.port, DEFAULT_HOST);
  if (existingProbe.state === "nde_running") {
    const runningCommit = existingProbe.statusData?.codeVersion?.gitCommit;
    console.log(`\n[单实例保护] 检测到 NDE 本地工坊已在 ${existingProbe.url} 运行${runningCommit && runningCommit !== "no-git" ? `（版本 ${runningCommit}）` : ""}。`);
    if (opts.mode === "update") {
      console.log("  为避免中断正在进行的评测、单测或模型请求，本次不会在运行中热更新代码。");
      console.log("  如需更新到最新版本，请先关闭已打开的工坊黑框窗口，再重新双击「更新并启动 NDE 工坊.bat」。");
    }
    if (!opts.noBrowser && !opts.setupOnly) {
      console.log(`  正在为您打开已运行的工坊页面：${existingProbe.url}`);
      openBrowserSafe(existingProbe.url);
    }
    process.exit(0);
  }

  if (existingProbe.state === "port_occupied_other") {
    console.error(`\n[端口冲突] 本地端口 ${opts.port} 已被其他程序占用（非 NDE 本地工坊）。`);
    console.error("  解决办法：");
    console.error(`  1. 关闭占用 ${opts.port} 端口的程序后重试；`);
    console.error("  2. 或在命令行指定其他端口，例如：set PORT=3001 && 更新并启动 NDE 工坊.bat");
    process.exit(1);
  }

  // 3. Determine active repository directory (handles both Git repo and legacy GitHub ZIP folder)
  let activeRepoDir = SCRIPT_REPO_DIR;
  const currentIsGit = isGitRepo(SCRIPT_REPO_DIR);
  const savedSettings = readLauncherSettings(homeDir);

  if (!currentIsGit && opts.mode === "update") {
    // Check whether an already-migrated managed Git repo exists
    if (
      savedSettings?.repoDir &&
      savedSettings.repoDir !== SCRIPT_REPO_DIR &&
      isGitRepo(savedSettings.repoDir) &&
      isValidWorkbenchDir(savedSettings.repoDir)
    ) {
      console.log(`\n[自动切换] 当前目录为历史 ZIP 解压版，已定位到您之前建立的自动更新工坊目录：`);
      console.log(`  ${savedSettings.repoDir}`);
      console.log("  （提示：您以后也可以直接双击该目录中的「更新并启动 NDE 工坊.bat」。）");
      activeRepoDir = savedSettings.repoDir;
    } else if (!envCheck.canAutoUpdate) {
      console.log("\n[提示] 当前目录是 GitHub ZIP 解压版，且尚未安装 Git，暂时无法自动增量更新。");
      for (const hint of envCheck.hints) {
        console.log(`  - ${hint}`);
      }
      console.log("  将为您继续启动当前本地 ZIP 版本。");
    } else {
      const defaultTarget = opts.targetDir
        ? path.resolve(opts.targetDir)
        : resolveDefaultManagedRepoDir({ currentDir: SCRIPT_REPO_DIR, homeDir });

      console.log("\n[首次一键迁移] 检测到当前目录是从 GitHub 下载的 ZIP 解压版（非 Git 仓库）。");
      console.log("  执行一次性轻量建仓后，以后每次双击即可秒级检查更新，无需再手动下载整个仓库：");
      console.log(`  - 轻量建仓位置：${defaultTarget}`);
      console.log("  - 体积优化：自动跳过 REF/doc 与 REF/GAL_RESEARCH（节省约 17 MB），保留全部工坊与评测必需数据");
      console.log("  - 数据保护：自动无损复制您的模型配置、API Key、评测历史、导入快照与 .env（绝不删除原 ZIP 目录任何文件）");

      let confirmed = opts.yes;
      if (!confirmed) {
        const answer = await askLine("\n是否现在自动建立可更新工坊并无损迁移数据？[直接按回车=是 / 输入 n=暂不迁移直接启动当前目录]：");
        confirmed = answer === "" || /^y(es)?$/i.test(answer);
      }

      if (confirmed) {
        console.log("\n[1/3] 正在从 GitHub 建立轻量 Git 工坊（仅拉取运行必需文件）...");
        const boot = bootstrapManagedGitRepo({
          repoUrl: opts.repoUrl,
          branch: opts.branch,
          targetDir: defaultTarget,
          sparseExcludePaths: opts.fullRef ? [] : DEFAULT_SPARSE_EXCLUDE_PATHS,
        });

        if (boot.ok) {
          activeRepoDir = boot.repoDir;
          console.log(`  建仓完成：${formatCommitShort(boot.commit)}`);
          if (boot.sparseApplied) {
            console.log("  已启用轻量稀疏检出（跳过 REF/doc 与 REF/GAL_RESEARCH）。");
          }
          console.log(`  托管工坊目录：${activeRepoDir}`);
          console.log("  （以后既可以直接双击托管目录中的「更新并启动 NDE 工坊.bat」，继续双击当前原按钮也会自动转发过去。）");
        } else {
          console.log(`\n[降级启动] 自动建仓未能完成：${boot.error}`);
          console.log("  已保护您原有文件不变，将继续启动当前本地目录版本。");
        }
      } else {
        console.log("\n[跳过迁移] 您选择了暂不迁移，将继续启动当前本地目录版本。");
      }
    }
  }

  // 4. Non-destructively ensure stable private data directory (`NDE_EVAL_DATA_DIR`)
  const migration = migratePrivateDataNonDestructively({
    sourceDir: SCRIPT_REPO_DIR,
    targetRepoDir: activeRepoDir,
    extraSourceDir: opts.migrateFrom,
    repairIndexes: opts.repairIndexes,
    homeDir,
    envDataDir: process.env.NDE_EVAL_DATA_DIR || "",
  });

  if (migration.copiedFilesCount > 0 || migration.copiedEnvFiles.length > 0) {
    console.log(
      `\n[本地数据保护] 已无损同步 ${migration.copiedFilesCount} 份本地评测数据` +
        (migration.copiedEnvFiles.length > 0 ? `及 ${migration.copiedEnvFiles.join("、")}` : "") +
        "（原目录文件均原样保留）。"
    );
  }
  if (migration.mergedIndexEntriesCount > 0 || migration.repairedIndexEntriesCount > 0) {
    console.log(
      `[历史索引合并] 已安全合并 ${migration.mergedIndexEntriesCount} 条多来源索引记录` +
        (migration.repairedIndexEntriesCount > 0
          ? `，并补齐 ${migration.repairedIndexEntriesCount} 条缺失索引条目`
          : "") +
        "。"
    );
  }
  if (Array.isArray(migration.conflicts) && migration.conflicts.length > 0) {
    console.log(
      `[迁移冲突提示] 检测到 ${migration.conflicts.length} 处同 ID 或不同配置冲突（均已保留目标已有文件，未覆盖）：`
    );
    for (const c of migration.conflicts.slice(0, 6)) {
      console.log(`  - [${c.store}] ${c.id}：${c.reason}`);
    }
    if (migration.conflicts.length > 6) {
      console.log(`  - 其余 ${migration.conflicts.length - 6} 处冲突已省略。`);
    }
  }
  console.log(`[本地数据目录] ${migration.dataDir}`);

  // 5. Safe fast-forward auto-update (`--mode=update` only)
  if (opts.mode === "update") {
    if (!envCheck.canAutoUpdate) {
      console.log("\n[跳过更新] 未检测到 Git，已自动降级并继续启动当前本地版本。");
      for (const hint of envCheck.hints) {
        console.log(`  - ${hint}`);
      }
    } else if (isGitRepo(activeRepoDir)) {
      console.log(`\n[检查更新] 正在连接远端 ${opts.branch} 分支...`);
      const updateRes = safeAutoUpdateGitRepo({
        repoDir: activeRepoDir,
        branch: opts.branch,
      });

      if (updateRes.status === "updated") {
        console.log(`  [已更新] ${updateRes.message}`);
        console.log(`  更新前：${formatCommitShort(updateRes.beforeCommit)}`);
        console.log(`  更新后：${formatCommitShort(updateRes.afterCommit)}`);
      } else if (updateRes.status === "up_to_date") {
        console.log(`  [已是最新] ${updateRes.message}`);
      } else {
        console.log(`  [未更新，继续启动本地版本] ${updateRes.message}`);
        if (updateRes.beforeCommit) {
          console.log(`  当前本地版本：${formatCommitShort(updateRes.beforeCommit)}`);
        }
        if (updateRes.status === "skipped_dirty" && Array.isArray(updateRes.dirtySample)) {
          console.log(`  本地变动文件示例：${updateRes.dirtySample.join(" | ")}`);
        }
      }
    }
  } else {
    const localInfo = getGitCommitInfo(activeRepoDir);
    console.log(`\n[离线模式] 已跳过远端更新检查，当前版本：${formatCommitShort(localInfo)}`);
  }

  // 6. On-demand dependency maintenance (only when missing or `package.json` deps hash changed)
  const depsCheck = needsDependencyInstall(activeRepoDir);
  if (depsCheck.needed) {
    console.log(`\n[维护依赖] ${depsCheck.reasonText}，正在运行 npm install...`);
    const installRes = runNpmInstall(activeRepoDir);
    if (installRes.ok) {
      if (depsCheck.currentHash) {
        writeDependencyStamp(activeRepoDir, depsCheck.currentHash);
      }
      console.log("[维护依赖] 依赖安装/同步完成。");
    } else {
      const canFallbackExisting = existsSync(path.join(activeRepoDir, "node_modules", "tsx"));
      if (canFallbackExisting) {
        console.warn("\n[依赖安装降级] npm install 未能成功完成（可能为网络波动），但本地已有可运行依赖，将尝试继续启动现有工坊。");
      } else {
        console.error("\n[依赖安装失败] 无法安装工坊运行依赖，请检查网络连接或 npm 镜像源后重试。");
        process.exit(1);
      }
    }
  } else {
    console.log(`\n[维护依赖] ${depsCheck.reasonText}`);
  }

  if (opts.setupOnly) {
    console.log("\n[完成] --setup-only 模式已执行完毕。");
    process.exit(0);
  }

  // 7. Start the existing NDE workbench server (`tsx server.ts` / `npm run workbench`)
  const targetUrl = `http://${DEFAULT_HOST}:${opts.port}`;
  console.log(`\n[启动工坊] 正在启动本地工坊服务（${targetUrl}）...`);
  console.log("  提示：工坊运行期间请保持本黑框窗口开启；关闭本窗口即可停止服务。\n");

  const childEnv = {
    ...process.env,
    PORT: String(opts.port),
    NDE_EVAL_DATA_DIR: migration.dataDir,
  };

  let childExited = false;
  const serverChild = spawnWorkbenchServer(activeRepoDir, childEnv);
  serverChild.on("exit", (code) => {
    childExited = true;
    process.exit(typeof code === "number" ? code : 0);
  });
  serverChild.on("error", (err) => {
    childExited = true;
    console.error(`\n[启动失败] 无法拉起工坊服务：${err.message}`);
    process.exit(1);
  });

  // Forward termination signals cleanly so closing the terminal leaves no orphan server
  const forwardStop = (signal) => {
    if (!childExited && !serverChild.killed) {
      try {
        serverChild.kill(signal);
      } catch {
        // ignore
      }
    }
  };
  process.on("SIGINT", () => forwardStop("SIGINT"));
  process.on("SIGTERM", () => forwardStop("SIGTERM"));

  // Poll readiness and open browser automatically once serving
  const readyRes = await waitForWorkbenchReady({
    port: opts.port,
    host: DEFAULT_HOST,
    timeoutMs: 35_000,
    intervalMs: 400,
    isChildExited: () => childExited,
  });

  if (readyRes.ready) {
    console.log(`\n[就绪] NDE 本地工坊已启动：${readyRes.url}`);
    if (!opts.noBrowser) {
      openBrowserSafe(readyRes.url);
    }
  } else if (!childExited) {
    console.log(`\n[提示] 工坊仍在启动中，您也可以稍后手动在浏览器打开：${targetUrl}`);
  }
}

main().catch((err) => {
  console.error(`\n[启动器异常] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
