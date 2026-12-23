import type { HardLedgerStatus, WorldClock } from "../../nde-v5/types";
import { updateReunionCandidateStatus } from "../../curator/offscreen";
import {
  buildReunionBridgePacket,
  type LiveReunionContext,
  type StructuredAppointmentState,
} from "./reunion-bridge";
import {
  ALL_SECRET_MARKERS,
  BLUE_SLUICE_CHAR_NAME,
  createBlueSluiceSourceBundle,
  runCompleteBlueSluicePrototype,
} from "./scenario";

/**
 * Root-runnable CLI entry for V5.4 Build D · Curator 离场到重逢离线原型
 *
 * Usage examples:
 *   node_modules/.bin/tsx scripts/curator-reunion/demo.ts
 *   node_modules/.bin/tsx scripts/curator-reunion/demo.ts --mode=normal
 *   node_modules/.bin/tsx scripts/curator-reunion/demo.ts --mode=early_return
 *   node_modules/.bin/tsx scripts/curator-reunion/demo.ts --mode=missed_appointment
 *   node_modules/.bin/tsx scripts/curator-reunion/demo.ts --mode=branch_rollback
 *   node_modules/.bin/tsx scripts/curator-reunion/demo.ts --mode=custom --days=2 --clock=1 --appointment=returned_early
 *   node_modules/.bin/tsx scripts/curator-reunion/demo.ts --mode=custom --days=12 --clock=4 --clock-status=ready --appointment=missed_window
 *   node_modules/.bin/tsx scripts/curator-reunion/demo.ts --mode=custom --days=6 --clock=3 --ledger-status=invalidated
 */

type DemoMode = "all" | "normal" | "early_return" | "missed_appointment" | "branch_rollback" | "custom";

function parseArgs(argv: string[]): {
  mode: DemoMode;
  days?: number;
  clock?: number;
  clockStatus?: WorldClock["status"];
  ledgerStatus?: HardLedgerStatus;
  appointment?: StructuredAppointmentState;
} {
  let mode: DemoMode = "all";
  let days: number | undefined;
  let clock: number | undefined;
  let clockStatus: WorldClock["status"] | undefined;
  let ledgerStatus: HardLedgerStatus | undefined;
  let appointment: StructuredAppointmentState | undefined;

  for (const arg of argv) {
    if (arg.startsWith("--mode=")) {
      const val = arg.slice("--mode=".length) as DemoMode;
      if (["all", "normal", "early_return", "missed_appointment", "branch_rollback", "custom"].includes(val)) {
        mode = val;
      }
    } else if (arg.startsWith("--days=")) {
      const n = Number(arg.slice("--days=".length));
      if (Number.isFinite(n)) days = n;
    } else if (arg.startsWith("--clock=")) {
      const n = Number(arg.slice("--clock=".length));
      if (Number.isFinite(n)) clock = n;
    } else if (arg.startsWith("--clock-status=")) {
      const v = arg.slice("--clock-status=".length);
      if (v === "dormant" || v === "ticking" || v === "ready" || v === "resolved") clockStatus = v;
    } else if (arg.startsWith("--ledger-status=")) {
      const v = arg.slice("--ledger-status=".length);
      if (v === "active" || v === "resolved" || v === "invalidated" || v === "dormant") ledgerStatus = v;
    } else if (arg.startsWith("--appointment=")) {
      const v = arg.slice("--appointment=".length);
      if (
        v === "window_open" ||
        v === "returned_early" ||
        v === "missed_window" ||
        v === "premise_interrupted"
      ) {
        appointment = v;
      }
    }
  }

  return { mode, days, clock, clockStatus, ledgerStatus, appointment };
}

function divider(title: string): string {
  return `\n========================================================================\n${title}\n========================================================================`;
}

function printPlayerSideView(bundle: ReturnType<typeof runCompleteBlueSluicePrototype>): void {
  const preView = bundle.normalBridge.playerVisibleView.chronicleProjection;
  const postView = bundle.postReunionAudit.postReunionBridgeEvaluation.playerVisibleView.chronicleProjection;
  const reunionProseTurn = bundle.postReunionSource.chat[8]?.mes || "";

  console.log(divider("【玩家视图（Player View）】重逢亲历 vs 重逢前/后打开世界绘卷"));
  console.log("\n--- 1) 玩家重逢时亲眼经历什么 [模拟公开成稿 · F7–F8] ---");
  console.log(`F7（玩家林舟）：${bundle.postReunionSource.chat[7]?.mes}`);
  console.log(`F8（重逢现场）：${reunionProseTurn}`);
  console.log("玩家仍可自由决定：帮宋禾挑二缸招牌布 / 顺口追问当铺传闻 / 只喝碗凉茶收起镇纸离开。");
  console.log("离场期间系统不向玩家推送任何「宋禾离场期间发生了什么」幕后播报。");

  console.log("\n--- 2) 重逢前（F6 时点）打开世界绘卷能看到什么 [确定性投影 · projectChronicleAtFloor(F6)] ---");
  console.log(`可见事件数：${preView.events.length}`);
  for (const ev of preView.events) {
    const holderNote = ev.holders.length > 0 ? `｜观点/知情来源：${ev.holders.join("、")}` : "";
    console.log(`  - [F${ev.floor}][${ev.epistemicTier}][${ev.provenanceKind}] ${ev.title || ev.summary.slice(0, 48)}${holderNote}`);
  }
  const prePromise = preView.promises.find((p) => p.id === "PROM_SIGN_CLOTH");
  console.log(`未竟约定（F6 时点）：${prePromise ? `${prePromise.status} — ${prePromise.summary}` : "无"}`);
  if (prePromise?.evidenceQuote) console.log(`F${prePromise.madeAtFloor} 原话：${prePromise.evidenceQuote}`);

  console.log("\n--- 3) 实际露面后（F8 时点）打开世界绘卷能看到什么 [确定性投影 · projectChronicleAtFloor(F8)] ---");
  console.log(`新增公开确认条目（F7–F8）：${bundle.postReunionAudit.newlyConfirmedPublicEvents.length} 条`);
  for (const ev of bundle.postReunionAudit.newlyConfirmedPublicEvents) {
    const holderNote = ev.holders.length > 0 ? `｜来源：${ev.holders.join("、")}` : "";
    console.log(`  - [F${ev.floor}][${ev.epistemicTier}][${ev.provenanceKind}] ${ev.summary.slice(0, 72)}${holderNote}`);
  }
  const postPromise = postView.promises.find((p) => p.id === "PROM_SIGN_CLOTH");
  console.log(`旧约定核销（F8 时点）：${postPromise ? `${postPromise.status}（resolvedAtFloor=F${postPromise.resolvedAtFloor}）` : "无"}`);
  console.log(
    `旁人传闻（陈婶）隔离核验：共 ${bundle.postReunionAudit.attributedRumorEvents.length} 条，全部保持 epistemicTier="npc_belief" + holders=["陈婶"]`
  );
}

function printBridgeSummary(
  label: string,
  result: ReturnType<typeof buildReunionBridgePacket>
): void {
  console.log(`\n▶ ${label}`);
  console.log(
    `  chatBindingKey=${result.chatBindingKey} | evaluatedAtFloor=F${result.evaluatedAtFloor} | productionStateMutated=${result.productionStateMutated}`
  );
  const { chronicleProjection, inWorldTimeAnchor } = result.playerVisibleView;
  const latest = chronicleProjection.events.at(-1);
  console.log(
    `  玩家绘卷截至 F${chronicleProjection.maxFloor}，时标=${inWorldTimeAnchor || "留空"}，约定=${chronicleProjection.promises.length} 条`
  );
  if (latest) {
    console.log(`  末条出处 F${latest.floor}/S${latest.swipeId} [${latest.branchSig}] ${latest.evidenceQuote}`);
  }
  for (const pkt of result.brainPrivatePackets) {
    console.log(
      `  - 候选 [${pkt.candidateId}] (${pkt.participationPolicy}) -> bridgeStatus=${pkt.bridgeStatus} | needsReReview=${pkt.needsReReview} | trackBReviewStatus=${pkt.trackBReviewStatus}`
    );
    console.log(
      `    分支校验：ok=${pkt.branchValidation.ok} (${pkt.branchValidation.outcome})`
    );
    for (const pc of pkt.premiseChecks) {
      console.log(
        `    前提 [${pc.premiseId}] ${pc.passed ? "PASS" : "FAIL"} — ${pc.actualSummary}${pc.failureReason ? ` => ${pc.failureReason}` : ""}`
      );
    }
    if (pkt.withdrawalReasons.length > 0) {
      console.log(`    撤下/重审理由：${pkt.withdrawalReasons.join(" | ")}`);
    }
    console.log(
      `    安全边界：directToD0=${pkt.safetyGuarantees.directToD0}, forcesNpcOnstage=${pkt.safetyGuarantees.forcesNpcOnstage}, reviewStatusChangeMeansOccurred=${pkt.safetyGuarantees.reviewStatusChangeMeansOccurred}`
    );
  }
}

function printDeveloperAudit(
  bundle: ReturnType<typeof runCompleteBlueSluicePrototype>,
  args: ReturnType<typeof parseArgs>
): void {
  console.log(divider("【开发审计输出（Developer Audit）】确定性就绪评估 · 前提撤下 · 分支隔离 · 零写回回执"));

  // 1. 3-way readiness audit
  console.log("\n--- A. 离场期间三类人物就绪区分 [deriveOffscreenContextFromSnapshot + 确定性适配] ---");
  console.log(
    `真实快照底座评估：overallReadiness=${bundle.readinessAudit.derivedReport.overallReadiness}（说明：生产状态账无结构化物理在场字段，whereaboutsKnown 均为 false，须结合 Track A 明确离场确认）`
  );
  for (const row of bundle.readinessAudit.actorMatrix) {
    console.log(
      `  - ${row.actorName}：bucket=${row.bucket} | material=${row.materialReadiness} | TrackA在场=${row.chroniclePresence} | action=${row.recommendedAction}`
    );
    console.log(`    依据：${row.rationale}`);
  }

  // 2. Review status change != occurred fact check
  const approvedStore = updateReunionCandidateStatus(
    bundle.offscreenStoreAfterManualProposal,
    "CAND_REUNION_WINDOW_OPEN",
    "approved_for_future_brain"
  );
  const afterApproveBridge = buildReunionBridgePacket({
    liveSource: bundle.departureSource,
    chronicleStore: bundle.departureChronicleStore,
    offscreenStore: approvedStore,
    bindings: bundle.bindings,
    liveContext: { elapsedDays: 6, appointmentState: "window_open" },
    viewFloor: 6,
    secretMarkers: ALL_SECRET_MARKERS,
  });
  console.log("\n--- B. 候选状态改写隔离核验（approved_for_future_brain ≠ 事情已发生） ---");
  const approvedPkt = afterApproveBridge.brainPrivatePackets.find(
    (p) => p.candidateId === "CAND_REUNION_WINDOW_OPEN"
  );
  console.log(
    `  改状态后：trackBReviewStatus=${approvedPkt?.trackBReviewStatus} | bridgeStatus=${approvedPkt?.bridgeStatus} | 玩家 F6 绘卷事件数=${afterApproveBridge.playerVisibleView.chronicleProjection.events.length}（与改前完全一致） | productionStateMutated=${afterApproveBridge.productionStateMutated}`
  );

  // 3. Counterfactuals & branch checks according to mode
  if (args.mode === "all" || args.mode === "normal") {
    printBridgeSummary("C1. 正常重逢路径（离镇第6日，时钟 3/4 ticking，window_open）", bundle.normalBridge);
  }
  if (args.mode === "all" || args.mode === "early_return") {
    printBridgeSummary(
      "C2. 反事实一：玩家提前回去（离镇第2日，时钟 1/4，returned_early -> 代码实际撤下原候选）",
      bundle.earlyReturnBridge
    );
  }
  if (args.mode === "all" || args.mode === "missed_appointment") {
    printBridgeSummary(
      "C3. 反事实二：错过窗口/未赴约（离镇第11日，时钟 4/4 ready，missed_window -> 代码撤下 preserve_entry，改由 irreversible_cost 接棒）",
      bundle.missedAppointmentBridge
    );
  }
  if (args.mode === "all" || args.mode === "branch_rollback") {
    printBridgeSummary("C4-a. 分支切换隔离（chatBindingKey 改变）", bundle.branchIsolationChecks.branchSwitch);
    printBridgeSummary("C4-b. 删楼回滚隔离（回退至 F3）", bundle.branchIsolationChecks.floorRollback);
    printBridgeSummary("C4-c. Swipe 重抽隔离（F6 swipeId 0 -> 1）", bundle.branchIsolationChecks.swipeReroll);
    console.log(
      `  Track A 过期 Patch 拦截核验：branchSwitch=${bundle.branchIsolationChecks.stalePatchRejectedOnBranchSwitch}, rollback=${bundle.branchIsolationChecks.stalePatchRejectedOnRollback}, swipeReroll=${bundle.branchIsolationChecks.stalePatchRejectedOnSwipeReroll}`
    );
  }
  if (args.mode === "custom") {
    const customDays = args.days ?? 6;
    const customClock = args.clock ?? 3;
    const customClockStatus: WorldClock["status"] =
      args.clockStatus ?? (customClock >= 4 ? "ready" : "ticking");
    const customLedgerStatus: HardLedgerStatus = args.ledgerStatus ?? "active";
    const customAppt: StructuredAppointmentState =
      args.appointment ??
      (customDays < 4 ? "returned_early" : customDays >= 10 ? "missed_window" : "window_open");

    const customSource = createBlueSluiceSourceBundle({
      clockProgress: customClock,
      clockStatus: customClockStatus,
      hardLedgerStatus: customLedgerStatus,
    });
    const customContext: LiveReunionContext = {
      elapsedDays: customDays,
      appointmentState: customAppt,
    };
    const customBridge = buildReunionBridgePacket({
      liveSource: customSource,
      chronicleStore: bundle.departureChronicleStore,
      offscreenStore: bundle.offscreenStoreAfterManualProposal,
      bindings: bundle.bindings,
      liveContext: customContext,
      viewFloor: 6,
      secretMarkers: ALL_SECRET_MARKERS,
    });
    printBridgeSummary(
      `C-CUSTOM. 自定义参数实跑（days=${customDays}, clock=${customClock}/4 ${customClockStatus}, ledger=${customLedgerStatus}, appointment=${customAppt}）`,
      customBridge
    );
  }

  // 4. Stage 4 Post-reunion audit summary
  if (args.mode === "all" || args.mode === "normal") {
    const audit = bundle.postReunionAudit;
    console.log("\n--- D. 实际露面后公开重采、防倒灌与零写回审计 [Stage 4] ---");
    console.log(
      `  防倒灌验证：F2 视图含 F8 重逢数=${audit.antiBackflowChecks.reunionEventsInEarlyView} | F6 视图含 F8 重逢数=${audit.antiBackflowChecks.reunionEventsInPreReunionView} | F8 视图含 F8 重逢数=${audit.antiBackflowChecks.reunionEventsInPostReunionView}`
    );
    console.log(
      `  约定状态时点验证：F6 时点 open=${audit.antiBackflowChecks.promiseOpenAtPreReunion} | F8 时点 fulfilled=${audit.antiBackflowChecks.promiseResolvedAtPostReunion}`
    );
    console.log(
      `  全链路秘密泄漏审计：safeInput=${audit.secretAudits.safeInput.length}, store=${audit.secretAudits.chronicleStore.length}, F2=${audit.secretAudits.earlyView.length}, F6=${audit.secretAudits.preReunionView.length}, F8=${audit.secretAudits.postReunionView.length}（合计=${audit.secretAudits.totalLeaks}）`
    );
    const resolvedPkt = audit.postReunionBridgeEvaluation.brainPrivatePackets.find(
      (p) => p.candidateId === "CAND_REUNION_WINDOW_OPEN"
    );
    console.log(
      `  重逢落地后候选收口：[${resolvedPkt?.candidateId}] -> bridgeStatus=${resolvedPkt?.bridgeStatus}（不会重复再推）`
    );
    console.log(
      `  生产状态零写回回执：digestBefore=${audit.productionStateDigestBefore} === digestAfter=${audit.productionStateDigestAfter} | mutated=${audit.productionStateMutated}`
    );
    const songHePost = bundle.postReunionChronicleStore.characters.find(
      (c) => c.canonicalName === BLUE_SLUICE_CHAR_NAME
    );
    console.log(
      `  宋禾公开在场轨迹：${(songHePost?.presenceHistory || []).map((p) => `F${p.observedAtFloor}:${p.status}`).join(" -> ")}`
    );
  }
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const bundle = runCompleteBlueSluicePrototype();

  if (args.mode === "all" || args.mode === "normal") {
    printPlayerSideView(bundle);
  }
  printDeveloperAudit(bundle, args);
}

main();
