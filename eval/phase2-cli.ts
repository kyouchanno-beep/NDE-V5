import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  collectConfigSecrets,
  getEvalLocalDir,
  loadEvalConfig,
  redactSecrets,
} from "./config-store.ts";
import {
  renderPhase2Exp0Markdown,
  runPhase2Exp0OfflineSuite,
} from "./phase2-exp0.ts";
import {
  getPhase2Catalog,
  PHASE2_EXP1_HARD_MAX_CALLS,
  PHASE2_EXP2_HARD_MAX_CALLS,
  renderPhase2Exp1Markdown,
  renderPhase2Exp2Markdown,
  runPhase2Exp1SyncPack,
  runPhase2Exp2BrainCompare,
  type Exp2Exp1SnapshotImportRef,
} from "./phase2-exp1-exp2.ts";

function parseArgs(argv: string[]) {
  const args = argv.slice(2);
  const cmd = args[0] || "help";
  const flags = new Map<string, string | boolean>();
  for (let i = 1; i < args.length; i += 1) {
    const a = args[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 0) {
        flags.set(a.slice(2, eq), a.slice(eq + 1));
      } else {
        const next = args[i + 1];
        if (next && !next.startsWith("--")) {
          flags.set(a.slice(2), next);
          i += 1;
        } else {
          flags.set(a.slice(2), true);
        }
      }
    }
  }
  return { cmd, flags };
}

function getFlagStr(flags: Map<string, string | boolean>, key: string): string | undefined {
  const v = flags.get(key);
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function getFlagNum(flags: Map<string, string | boolean>, key: string): number | undefined {
  const s = getFlagStr(flags, key);
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

function getFlagBool(flags: Map<string, string | boolean>, key: string): boolean {
  const v = flags.get(key);
  if (v === true) return true;
  if (typeof v === "string") return v.toLowerCase() === "true" || v === "1";
  return false;
}

function writeExportFile(filename: string, content: string): string {
  const dir = join(getEvalLocalDir(), "phase2", "exports");
  mkdirSync(dir, { recursive: true });
  const target = join(dir, filename);
  writeFileSync(target, content, "utf8");
  return target;
}

function printUsage(): void {
  console.log(`
Phase 2 最小实验工具 CLI（零生产代码修改；默认 0 HTTP 预览，显式传入 --run 才发真实模型请求）

用法：
  npx tsx eval/phase2-cli.ts exp0
      运行 Exp 0 全部 7 项离线探针（严格 0 HTTP），并导出 Markdown + JSON 报告。

  npx tsx eval/phase2-cli.ts exp1 --preflight
      查看 Exp 1 诊断包 7 条链（共 18 轮）、Sync 模型预检、预算上限（严格 0 HTTP）。

  npx tsx eval/phase2-cli.ts exp1 --run [--chains=SYNC-R1,SYNC-R2,...] [--expected-model=...] [--max-calls=18] [--continue-after-wakeup] [--simulate-d0]
      执行 Exp 1 真实 Sync 诊断包（硬上限 <= ${PHASE2_EXP1_HARD_MAX_CALLS} 次 Sync，0 Brain，0 Prose），默认首次自然唤醒即硬停，并导出 Markdown + 脱敏 JSON。

  npx tsx eval/phase2-cli.ts exp2 --preview
      预览 Exp 2 定点 Brain 成对对照清单（含 P1A vs P1B 精确 Prompt Diff 与 Brain 模型预检，严格 0 HTTP）。

  npx tsx eval/phase2-cli.ts exp2 --run [--cases=EXP2-P1A,EXP2-P1B] [--import-exp1=RUN_ID:CHAIN_ID:TURN] [--expected-model=...] [--max-calls=4]
      执行 Exp 2 定点 Brain 对照（硬上限 <= ${PHASE2_EXP2_HARD_MAX_CALLS} 次 Brain，0 Sync，0 Prose），并导出 Markdown（含五维人工审阅表）+ 脱敏 JSON。
`);
}

async function main(): Promise<void> {
  const { cmd, flags } = parseArgs(process.argv);

  if (cmd === "exp0") {
    const report = runPhase2Exp0OfflineSuite();
    const md = renderPhase2Exp0Markdown(report);
    const mdPath = writeExportFile(md.filename, md.markdown);
    const jsonPath = writeExportFile(
      `phase2-exp0-offline-${report.summaryHash}.json`,
      JSON.stringify(report, null, 2)
    );
    console.log(`[Exp 0] 离线探针完成（0 HTTP）| 全部通过=${report.allPassed} | 摘要指纹=${report.summaryHash}`);
    for (const p of report.probes) {
      console.log(`  - [${p.passed ? "PASS" : "FAIL"}] ${p.probeId} ${p.title}: ${p.keyFinding}`);
    }
    console.log(`  导出 Markdown: ${mdPath}`);
    console.log(`  导出 JSON:     ${jsonPath}`);
    if (!report.allPassed) process.exitCode = 1;
    return;
  }

  if (cmd === "exp1") {
    const doRun = getFlagBool(flags, "run");
    if (!doRun) {
      const cat = getPhase2Catalog();
      console.log(`[Exp 1 预检 (0 HTTP)] 共 ${cat.exp1.chains.length} 条链 / ${cat.exp1.totalTurnsAcrossAllChains} 轮 | 硬上限=${cat.exp1.hardMaxCalls} 次 Sync（0 Brain / 0 Prose）`);
      console.log(
        `  Sync 模型配置: ready=${cat.exp1.syncPreflight.ready} | model=${cat.exp1.syncPreflight.effectiveModel || "(空)"} | endpoint=${cat.exp1.syncPreflight.endpointRedacted}`
      );
      if (cat.exp1.syncPreflight.readyError) {
        console.log(`  配置提示: ${cat.exp1.syncPreflight.readyError}`);
      }
      for (const ch of cat.exp1.chains) {
        console.log(
          `  - ${ch.chainId} (${ch.turnCount} 轮, 初始漏斗=${ch.initialFunnelMode}, 来源=${ch.stateOrigin}${ch.parallelPairGroup ? `, 平行组=${ch.parallelPairGroup}` : ""}): ${ch.title}`
        );
      }
      console.log("  如需实际执行，请显式传入 --run（建议同时加 --expected-model=<当前Sync模型名>）。");
      return;
    }

    const chainsRaw = getFlagStr(flags, "chains");
    const chainIds = chainsRaw
      ? chainsRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    const continueAfterWakeup = getFlagBool(flags, "continue-after-wakeup");
    const run = await runPhase2Exp1SyncPack({
      chainIds,
      expectedSyncModel: getFlagStr(flags, "expected-model"),
      maxCalls: getFlagNum(flags, "max-calls"),
      maxBudgetUsd: getFlagNum(flags, "max-budget-usd"),
      stopOnBrainWakeup: !continueAfterWakeup,
      continueAfterWakeup,
      simulateD0Exposure: getFlagBool(flags, "simulate-d0"),
    });
    const cfg = loadEvalConfig();
    const secrets = collectConfigSecrets(cfg);
    const md = renderPhase2Exp1Markdown(run, secrets);
    const mdPath = writeExportFile(md.filename, md.markdown);
    const jsonPath = writeExportFile(
      `phase2-exp1-sync-${run.runId}.json`,
      redactSecrets(JSON.stringify(run, null, 2), secrets)
    );
    console.log(
      `[Exp 1 完成] runId=${run.runId} | status=${run.status} | HTTP=${run.metrics.actualHttpDispatches} | 唤醒前真实=${run.metrics.preWakeupReal.okTurns}/${run.metrics.preWakeupReal.executedTurns} | 唤醒后反事实=${run.metrics.counterfactualPostWakeup.executedTurns}`
    );
    if (run.stopReason) console.log(`  停止/拦截原因: ${run.stopReason}`);
    console.log(`  导出 Markdown: ${mdPath}`);
    console.log(`  导出脱敏 JSON: ${jsonPath}`);
    return;
  }

  if (cmd === "exp2") {
    const doRun = getFlagBool(flags, "run");
    if (!doRun) {
      const cat = getPhase2Catalog();
      console.log(
        `[Exp 2 预览 (0 HTTP)] 硬上限 <= ${cat.exp2.hardMaxCalls} 次 Brain（0 Sync / 0 Prose）| 默认优先成对=${cat.exp2.defaultSelectedIds.join(", ")}`
      );
      console.log(
        `  Brain 模型配置: ready=${cat.exp2.brainPreflight.ready} | model=${cat.exp2.brainPreflight.effectiveModel || "(空)"} | endpoint=${cat.exp2.brainPreflight.endpointRedacted}`
      );
      if (cat.exp2.brainPreflight.readyError) {
        console.log(`  配置提示: ${cat.exp2.brainPreflight.readyError}`);
      }
      console.log(
        `  冻结样本核验: chain=${cat.exp2.assetProof.chainId} | sampleFp=${cat.exp2.assetProof.sampleFingerprint} | sparkId=${cat.exp2.assetProof.sparkId} | hash=${cat.exp2.assetProof.onstageSparkHash}`
      );
      const f3 = cat.exp2.threeFocusStates;
      console.log(
        `  三类焦点态严格区分:\n    1) 真实生产结算焦点: 「${f3.productionSettledFocus.label}」(未覆盖，来自 ${f3.productionSettledFocus.sourceSparkId})\n    2) 研究侧人工语义上限: 「${f3.researchManualFocusUpperBound.label}」(人工干预，非生产证据)\n    3) 玩家实际投入目标: ${f3.playerActualInvestedTarget.label}`
      );
      for (const c of cat.exp2.cases) {
        console.log(
          `  - ${c.caseId} [${c.group} / ${c.originLabel}] default=${c.defaultSelected} | 漏斗=${c.funnelBeforeTick} | 大披萨纵深=${c.hasBigPizzaDepth} | ${c.title}`
        );
      }
      const d = cat.exp2.pairedPromptDiff;
      const sv = cat.exp2.singleVariableCheck;
      console.log(
        `  单变量主配对 (EXP2-P1A vs EXP2-P1B) 自动校验: valid=${sv.valid}, systemIdentical=${d.systemIdentical}, 删改=${d.deletedLineCount}行, 新增=${d.insertedLineCount}行, 重排=${d.hasOrderingChange}, A=${d.aUserChars}字 / B=${d.bUserChars}字`
      );
      console.log("  --- 单变量有序 Diff (EXP2-P1A vs EXP2-P1B) ---");
      console.log(d.orderedDiffText);
      const fp = cat.exp2.fullPipelinePathDiff;
      console.log(
        `  完整调度路径对照 (EXP2-P1A vs EXP2-P1-PATH-CF, 含综合混杂变量): 删改=${fp.deletedLineCount}行, 新增=${fp.insertedLineCount}行, 行序重排=${fp.hasOrderingChange}（共列出 ${cat.exp2.fullPipelineConfoundedVariables.length} 类混杂变量）`
      );
      console.log("  如需实际执行，请显式传入 --run（建议同时加 --expected-model=<当前Brain模型名>）。");
      return;
    }

    const casesRaw = getFlagStr(flags, "cases");
    const caseIds = casesRaw
      ? casesRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;

    const importRaw = getFlagStr(flags, "import-exp1");
    const exp1Snapshots: Exp2Exp1SnapshotImportRef[] | undefined = importRaw
      ? importRaw
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
          .map((item) => {
            const [exp1RunId, chainId, turnStr] = item.split(":");
            const turnIndex = Number(String(turnStr || "").replace(/^T/i, ""));
            if (!exp1RunId || !chainId || !Number.isFinite(turnIndex)) {
              throw new Error(`无效的 --import-exp1 格式「${item}」，应为 RUN_ID:CHAIN_ID:TURN`);
            }
            return { exp1RunId, chainId, turnIndex };
          })
      : undefined;

    const run = await runPhase2Exp2BrainCompare({
      caseIds,
      exp1Snapshots,
      expectedBrainModel: getFlagStr(flags, "expected-model"),
      maxCalls: getFlagNum(flags, "max-calls"),
      maxBudgetUsd: getFlagNum(flags, "max-budget-usd"),
    });
    const cfg = loadEvalConfig();
    const secrets = collectConfigSecrets(cfg);
    const md = renderPhase2Exp2Markdown(run, secrets);
    const mdPath = writeExportFile(md.filename, md.markdown);
    const jsonPath = writeExportFile(
      `phase2-exp2-brain-${run.runId}.json`,
      redactSecrets(JSON.stringify(run, null, 2), secrets)
    );
    console.log(
      `[Exp 2 完成] runId=${run.runId} | status=${run.status} | HTTP=${run.metrics.actualHttpDispatches}/${run.hardMaxCalls} | 成功=${run.metrics.okCases}/${run.metrics.totalSelectedCases}`
    );
    if (run.stopReason) console.log(`  停止/拦截原因: ${run.stopReason}`);
    console.log(`  导出 Markdown: ${mdPath}`);
    console.log(`  导出脱敏 JSON: ${jsonPath}`);
    return;
  }

  printUsage();
}

main().catch((err) => {
  console.error("[phase2-cli] 执行失败:", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
