/**
 * Isolated in-memory source transforms for Build A's live-scene continuation candidate
 * (`v5-timing + live_scene`).
 *
 * Architectural guarantees:
 * - Zero modifications to `nde-v5/*`, `scripts/brain-playtest/*`, `eval/*`, or release bundles.
 * - Reuses `rewriteProductionPromptsSource` from `scripts/brain-playtest/build-playtest-bundle.mjs`
 *   so Brain Init/Tick runs the EXACT same `v5-timing` prompt as the baseline control.
 * - Adds ONE explicit `next_stage_mode` value (`"live_scene"`) along `prompts.ts -> llm.ts -> state.ts -> firewall.ts`.
 * - ZERO new persisted fields, ZERO new user settings, ZERO new LLM calls, ZERO wordlists.
 * - Stores state inside existing `nextD0Action: "keep_blank"` + `nextD0ReasonCode: "live_scene_continue"`
 *   so old saves load cleanly and switching back to production packages degrades safely without data loss.
 * - Every replacement enforces exact-1-match (`count === 1`) and throws loudly on 0 or >1 hits.
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { rewriteProductionPromptsSource } from "../brain-playtest/build-playtest-bundle.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "../..");
export const PROD_ENTRY = path.join(REPO_ROOT, "nde-v5", "index.ts");
export const PROD_PROMPTS = path.join(REPO_ROOT, "nde-v5", "prompts.ts");
export const PROD_LLM = path.join(REPO_ROOT, "nde-v5", "llm.ts");
export const PROD_STATE = path.join(REPO_ROOT, "nde-v5", "state.ts");
export const PROD_FIREWALL = path.join(REPO_ROOT, "nde-v5", "firewall.ts");
export const BRAIN_CANDIDATE_MODULE = path.join(
  REPO_ROOT,
  "scripts",
  "brain-playtest",
  "candidate.ts"
);

export const LIVE_SCENE_MODE_VALUE = "live_scene";
export const LIVE_SCENE_REASON_CODE = "live_scene_continue";
export const BASELINE_BRAIN_VARIANT = "v5-timing";

export function countLiteralOccurrences(haystack, needle) {
  if (!needle) return 0;
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    count += 1;
    pos = idx + needle.length;
  }
  return count;
}

/**
 * Exact-1-match replacement helper: throws loudly if target occurs 0 times OR >1 times.
 */
export function replaceExactOnce(source, target, replacement, label) {
  const hits = countLiteralOccurrences(source, target);
  if (hits !== 1) {
    throw new Error(
      `[scene-playtest] 锚点 "${label}" 必须恰好命中 1 次，实际命中 ${hits} 次；拒绝静默跳过或错位替换`
    );
  }
  const idx = source.indexOf(target);
  return source.slice(0, idx) + replacement + source.slice(idx + target.length);
}

/**
 * Transforms `nde-v5/prompts.ts` in memory:
 * 1) Wraps Brain Init/Tick with the exact same `v5-timing` candidate from `scripts/brain-playtest/`.
 * 2) Adds `"live_scene"` as an explicit mutually-exclusive Sync `next_stage_mode` option while
 *    preserving `"play_picks"` priority whenever an in-box card genuinely enriches the current scene.
 */
export function transformPromptsSourceForLiveScene(source, brainCandidateImportPath) {
  let next = rewriteProductionPromptsSource(
    source,
    brainCandidateImportPath,
    BASELINE_BRAIN_VARIANT
  );

  next = replaceExactOnce(
    next,
    '`  "next_stage_mode": "play_picks|climax_blank|replan_now|replan_urgent|decelerate",`,',
    '`  "next_stage_mode": "play_picks|live_scene|climax_blank|replan_now|replan_urgent|decelerate",`,',
    "prompts:sync_schema_next_stage_mode"
  );

  next = replaceExactOnce(
    next,
    "② 决定下一轮 @D0 路由（递牌推进 / 降速留韵 / 静默让戏 / 立即叫醒总编剧换盒）",
    "② 决定下一轮 @D0 路由（递牌推进 / 现场续演 / 降速留韵 / 静默让戏 / 立即叫醒总编剧换盒）",
    "prompts:sync_intro_routing_list"
  );

  next = replaceExactOnce(
    next,
    '"2. 下一轮台前 @D0 路由与摇人（向前看下一轮，next_stage_mode 互斥五选一）：",',
    '"2. 下一轮台前 @D0 路由与摇人（向前看下一轮，next_stage_mode 互斥六选一）：",',
    "prompts:sync_routing_heading"
  );

  const playPicksRuleAnchor =
    '`   - "play_picks"（正常递牌推进，不唤醒总编剧）：当下一轮适合自然承接推进，且盒子里至少有 1 张卡能无违和接上本轮收尾后的场面时（含半途未演完需继续推进的卡、契合结尾场面的候选卡，或处于温存/日常/交心时盒里恰有贴合当下互动的情绪拉扯/贴身细节/日常延续卡），选 "play_picks"，${plotPickRule}`,';

  const liveSceneRuleLine =
    '    "   - \\"live_scene\\"（现场续演，暂留无关旧卡、不唤醒总编剧）：当本轮正文刚长出或正在展开一段明显有看头、值得玩家和人物趁热接下去的眼前互动（无论来自玩家即兴、正文临场变化或人物刚带出的新互动机会），而盒内剩余切口卡都是另一件事、另一地点或前提未到的旧安排（硬塞会抢戏或替玩家切走现场）时选此项，d0_pick_ids 填 []；盒内旧卡暂留后台不作废且不计展示，也不附带降温或封锁新变化。若盒内恰有能直接给眼前互动添彩或前提已到的同场卡，仍优先选 \\"play_picks\\" 递上台；纯余波放慢选 \\"decelerate\\"，高潮/温存沉浸静默选 \\"climax_blank\\"，旧盒整体过时或原地复读选 \\"replan_now\\"/\\"replan_urgent\\"。",';

  next = replaceExactOnce(
    next,
    playPicksRuleAnchor,
    `${playPicksRuleAnchor}\n${liveSceneRuleLine}`,
    "prompts:sync_insert_live_scene_rule"
  );

  return next;
}

/**
 * Transforms `nde-v5/llm.ts` in memory:
 * Allows `"live_scene"` in `VALID_SYNC_STAGE_MODES` and `hasStandaloneStageMode`,
 * while keeping ALL bad-response / unknown-enum / truncated-output / empty-object rejections intact.
 */
export function transformLlmSourceForLiveScene(source) {
  let next = source;

  next = replaceExactOnce(
    next,
    [
      "const VALID_SYNC_STAGE_MODES = new Set([",
      '  "play_picks",',
      '  "decelerate",',
      '  "climax_blank",',
      '  "replan_now",',
      '  "replan_urgent",',
      "]);",
    ].join("\n"),
    [
      "const VALID_SYNC_STAGE_MODES = new Set([",
      '  "play_picks",',
      '  "live_scene",',
      '  "decelerate",',
      '  "climax_blank",',
      '  "replan_now",',
      '  "replan_urgent",',
      "]);",
    ].join("\n"),
    "llm:valid_sync_stage_modes"
  );

  next = replaceExactOnce(
    next,
    [
      "  const hasStandaloneStageMode =",
      '    normalizedStageMode === "decelerate" ||',
      '    normalizedStageMode === "climax_blank" ||',
      '    normalizedStageMode === "replan_now" ||',
      '    normalizedStageMode === "replan_urgent";',
    ].join("\n"),
    [
      "  const hasStandaloneStageMode =",
      '    (normalizedStageMode as string | undefined) === "live_scene" ||',
      '    normalizedStageMode === "decelerate" ||',
      '    normalizedStageMode === "climax_blank" ||',
      '    normalizedStageMode === "replan_now" ||',
      '    normalizedStageMode === "replan_urgent";',
    ].join("\n"),
    "llm:standalone_stage_mode"
  );

  return next;
}

/**
 * Transforms `nde-v5/state.ts` in memory:
 * 1) Routes explicit `next_stage_mode === "live_scene"` to `nextD0Action = "keep_blank"` +
 *    `nextD0ReasonCode = "live_scene_continue"` (0 new persisted fields; old `play_picks + []`
 *    recovery stays 100% untouched).
 * 2) Exports `isLiveSceneContinue(micro)` helper.
 * 3) Excludes `isLiveSceneContinue` from the `climax_blank` Brain wakeup lock so live scenes
 *    still honor normal cooldown without trapping convergence/empty-box/post-cooldown wakeups.
 */
export function transformStateSourceForLiveScene(source) {
  let next = source;

  next = replaceExactOnce(
    next,
    [
      '  let stageMode: "play_picks" | "decelerate" | "climax_blank" | "replan_now" | "" =',
      '    rawMode === "play_picks" || rawMode === "decelerate" || rawMode === "climax_blank"',
      "      ? rawMode",
      '      : rawMode === "replan_now" || rawMode === "replan_urgent"',
      '        ? "replan_now"',
      '        : "";',
    ].join("\n"),
    [
      '  let stageMode: "play_picks" | "live_scene" | "decelerate" | "climax_blank" | "replan_now" | "" =',
      '    rawMode === "play_picks" ||',
      '    rawMode === "live_scene" ||',
      '    rawMode === "decelerate" ||',
      '    rawMode === "climax_blank"',
      "      ? rawMode",
      '      : rawMode === "replan_now" || rawMode === "replan_urgent"',
      '        ? "replan_now"',
      '        : "";',
    ].join("\n"),
    "state:parse_stage_mode"
  );

  next = replaceExactOnce(
    next,
    '  } else if (stageMode === "climax_blank") {',
    [
      '  } else if (stageMode === "live_scene") {',
      "    if (!isStaleBoxPendingReplan) {",
      '      next.micro.lastPartnerWakeDecision = "no";',
      '      next.micro.lastPartnerWakeReason = "";',
      "      next.micro.pendingTopologyChange = false;",
      '      next.micro.topologyChangeReason = "";',
      '    } else if (next.micro.lastPartnerWakeDecision === "no") {',
      '      next.micro.lastPartnerWakeDecision = "soft";',
      "      next.micro.lastPartnerWakeReason =",
      '        next.micro.lastPartnerWakeReason || next.micro.topologyDriftReason || "旧卡盒待总编剧重编";',
      "    }",
      "    next.micro.nextD0PickIds = [];",
      '    next.micro.nextD0PickId = "";',
      '    next.micro.nextD0Action = "keep_blank";',
      '    next.micro.nextD0Reason = "当前现场互动正活跃，暂不插播无关旧卡";',
      '    next.micro.nextD0ReasonCode = "live_scene_continue" as any;',
      '  } else if (stageMode === "climax_blank") {',
    ].join("\n"),
    "state:branch_live_scene"
  );

  next = replaceExactOnce(
    next,
    [
      "export function isUnreviewedUnlockHold(micro: D0ReasonFields): boolean {",
      '  if (micro.nextD0Action !== "keep_blank") return false;',
      "  if (micro.nextD0ReasonCode !== undefined) {",
      '    return micro.nextD0ReasonCode === "unreviewed_unlock_hold";',
      "  }",
      '  return Boolean(micro.nextD0Reason?.includes("待下轮场记核验"));',
      "}",
    ].join("\n"),
    [
      "export function isUnreviewedUnlockHold(micro: D0ReasonFields): boolean {",
      '  if (micro.nextD0Action !== "keep_blank") return false;',
      "  if (micro.nextD0ReasonCode !== undefined) {",
      '    return micro.nextD0ReasonCode === "unreviewed_unlock_hold";',
      "  }",
      '  return Boolean(micro.nextD0Reason?.includes("待下轮场记核验"));',
      "}",
      "",
      "export function isLiveSceneContinue(micro: D0ReasonFields | null | undefined): boolean {",
      '  if (!micro || micro.nextD0Action !== "keep_blank") return false;',
      '  return (micro.nextD0ReasonCode as string | undefined) === "live_scene_continue";',
      "}",
    ].join("\n"),
    "state:export_is_live_scene_continue"
  );

  next = replaceExactOnce(
    next,
    [
      "  const isCooldownReserveHoldBlank = isCooldownReserveHold(state.micro);",
      "  if (",
      '    state.micro.nextD0Action === "keep_blank" &&',
      '    state.micro.lastPartnerWakeDecision === "no" &&',
      "    !isDirectiveFreezeBlankNow &&",
      "    !isCooldownReserveHoldBlank &&",
      "    (apiSettings.d0RespectClimaxBlank !== false || isManualKeepBlank)",
      "  ) {",
    ].join("\n"),
    [
      "  const isCooldownReserveHoldBlank = isCooldownReserveHold(state.micro);",
      "  const isLiveSceneContinueBlank = isLiveSceneContinue(state.micro);",
      "  if (",
      '    state.micro.nextD0Action === "keep_blank" &&',
      '    state.micro.lastPartnerWakeDecision === "no" &&',
      "    !isDirectiveFreezeBlankNow &&",
      "    !isCooldownReserveHoldBlank &&",
      "    !isLiveSceneContinueBlank &&",
      "    (apiSettings.d0RespectClimaxBlank !== false || isManualKeepBlank)",
      "  ) {",
    ].join("\n"),
    "state:wakeup_exclude_live_scene_from_climax_lock"
  );

  return next;
}

/**
 * Transforms `nde-v5/firewall.ts` in memory:
 * - Recognizes `isLiveSceneBlank` inside `getKeepBlankState` (distinct from `isClimaxBlank` so
 *   `d0RespectClimaxBlank=false` does NOT dump unrelated cards, and onstage A02 boundaries stay intact).
 * - Holds back unrelated cards (`selectedSparkIds = []`, `d0CuesText = ""`) and mutes old macro
 *   `onstageDirection` (preventing an old location/agenda from pulling the scene away), while
 *   preserving `relation_notes`, public `worldGravity`, onstage `a02Boundaries`, `rhythmProfile`,
 *   and `hasExplicitDirectorNote`.
 * - Emits a neutral, energetic active-continuation policy line with ZERO cooling brake, ZERO forced
 *   question-stop, ZERO blocking of objective events, and ZERO leaked internal diagnostics/seeds.
 */
export function transformFirewallSourceForLiveScene(source) {
  let next = source;

  next = replaceExactOnce(
    next,
    "  isUnreviewedUnlockHold,",
    "  isLiveSceneContinue,\n  isUnreviewedUnlockHold,",
    "firewall:import_is_live_scene_continue"
  );

  next = replaceExactOnce(
    next,
    [
      "  isUnreviewedHoldBlank: boolean;",
      "  isClimaxBlank: boolean;",
      "  isKeepBlank: boolean;",
      "} {",
    ].join("\n"),
    [
      "  isUnreviewedHoldBlank: boolean;",
      "  isLiveSceneBlank: boolean;",
      "  isClimaxBlank: boolean;",
      "  isKeepBlank: boolean;",
      "} {",
    ].join("\n"),
    "firewall:keep_blank_return_type"
  );

  next = replaceExactOnce(
    next,
    [
      "  const isUnreviewedHoldBlank =",
      "    rawKeepBlank &&",
      "    !isManualKeepBlank &&",
      "    !isDirectiveFreezeBlankNow &&",
      "    !isReplanKeepBlank &&",
      "    isUnreviewedUnlockHold(state.micro);",
      "  const isClimaxBlank =",
      "    rawKeepBlank &&",
      "    !isManualKeepBlank &&",
      "    !isDirectiveFreezeBlankNow &&",
      "    !isReplanKeepBlank &&",
      "    !isUnreviewedHoldBlank;",
      "  const respectClimaxBlank = options.d0RespectClimaxBlank !== false;",
      "  const isKeepBlank =",
      "    isDirectiveFreezeBlankNow ||",
      "    (rawKeepBlank &&",
      "      (respectClimaxBlank ||",
      "        isManualKeepBlank ||",
      "        isReplanKeepBlank ||",
      "        isUnreviewedHoldBlank));",
      "  return {",
      "    isManualKeepBlank,",
      "    isDirectiveFreezeBlank: isDirectiveFreezeBlankNow,",
      "    isReplanKeepBlank,",
      "    isUnreviewedHoldBlank,",
      "    isClimaxBlank,",
      "    isKeepBlank,",
      "  };",
    ].join("\n"),
    [
      "  const isUnreviewedHoldBlank =",
      "    rawKeepBlank &&",
      "    !isManualKeepBlank &&",
      "    !isDirectiveFreezeBlankNow &&",
      "    !isReplanKeepBlank &&",
      "    isUnreviewedUnlockHold(state.micro);",
      "  const isLiveSceneBlank =",
      "    rawKeepBlank &&",
      "    !isManualKeepBlank &&",
      "    !isDirectiveFreezeBlankNow &&",
      "    !isReplanKeepBlank &&",
      "    !isUnreviewedHoldBlank &&",
      "    isLiveSceneContinue(state.micro);",
      "  const isClimaxBlank =",
      "    rawKeepBlank &&",
      "    !isManualKeepBlank &&",
      "    !isDirectiveFreezeBlankNow &&",
      "    !isReplanKeepBlank &&",
      "    !isUnreviewedHoldBlank &&",
      "    !isLiveSceneBlank;",
      "  const respectClimaxBlank = options.d0RespectClimaxBlank !== false;",
      "  const isKeepBlank =",
      "    isDirectiveFreezeBlankNow ||",
      "    (rawKeepBlank &&",
      "      (respectClimaxBlank ||",
      "        isManualKeepBlank ||",
      "        isReplanKeepBlank ||",
      "        isUnreviewedHoldBlank ||",
      "        isLiveSceneBlank));",
      "  return {",
      "    isManualKeepBlank,",
      "    isDirectiveFreezeBlank: isDirectiveFreezeBlankNow,",
      "    isReplanKeepBlank,",
      "    isUnreviewedHoldBlank,",
      "    isLiveSceneBlank,",
      "    isClimaxBlank,",
      "    isKeepBlank,",
      "  };",
    ].join("\n"),
    "firewall:get_keep_blank_state_body"
  );

  next = replaceExactOnce(
    next,
    [
      "    isReplanKeepBlank,",
      "    isUnreviewedHoldBlank,",
      "    isClimaxBlank,",
      "    isKeepBlank,",
      "  } = getKeepBlankState(state, options);",
    ].join("\n"),
    [
      "    isReplanKeepBlank,",
      "    isUnreviewedHoldBlank,",
      "    isLiveSceneBlank,",
      "    isClimaxBlank,",
      "    isKeepBlank,",
      "  } = getKeepBlankState(state, options);",
    ].join("\n"),
    "firewall:destructure_live_scene_blank"
  );

  next = replaceExactOnce(
    next,
    [
      "  } else if (isKeepBlank) {",
      "    lines.push(",
      "      options.legacyV534RelationFormat",
      "        ? `🧭【使用原则】以下为幕后场记提供的当轮关系底线参考（幕后便签与符号勿在正文回显）：本轮正处高潮、亲密温存、日常沉浸或换盒让戏窗口，不投放额外剧情切口与宏观风向；请完全顺应玩家本轮输入与当下戏眼自然推进，仅守住下方关系与分寸底线。`",
      "        : `🧭【使用原则】以下为幕后场记提供的当轮关系与分寸参考（幕后便签与符号勿在正文回显）：本轮正处高潮、亲密温存、日常沉浸或换盒让戏窗口，不投放额外剧情切口与宏观风向；请完全顺应玩家本轮输入与当下戏眼自然推进，参考下方关系与分寸。`",
      "    );",
    ].join("\n"),
    [
      "  } else if (isLiveSceneBlank) {",
      "    lines.push(",
      "      `🧭【使用原则】以下为幕后场记提供的当轮背景参考（幕后便签与符号勿在正文回显）：眼前互动正有看头，本轮不额外插播其他候选切口，也不限制节奏快慢或客观事件发生；请结合玩家最新输入与近轮上下文直接承接当下局面，允许人物按自身处境主动行动、把事办完或回应眼前变化，把选择与决定权留给玩家。`",
      "    );",
      "  } else if (isKeepBlank) {",
      "    lines.push(",
      "      options.legacyV534RelationFormat",
      "        ? `🧭【使用原则】以下为幕后场记提供的当轮关系底线参考（幕后便签与符号勿在正文回显）：本轮正处高潮、亲密温存、日常沉浸或换盒让戏窗口，不投放额外剧情切口与宏观风向；请完全顺应玩家本轮输入与当下戏眼自然推进，仅守住下方关系与分寸底线。`",
      "        : `🧭【使用原则】以下为幕后场记提供的当轮关系与分寸参考（幕后便签与符号勿在正文回显）：本轮正处高潮、亲密温存、日常沉浸或换盒让戏窗口，不投放额外剧情切口与宏观风向；请完全顺应玩家本轮输入与当下戏眼自然推进，参考下方关系与分寸。`",
      "    );",
    ].join("\n"),
    "firewall:policy_line_live_scene"
  );

  next = replaceExactOnce(
    next,
    [
      "  const safeGravity = stripNegativeSpoilerBans(arcWave.worldGravity);",
      "  if (!isKeepBlank && safeGravity) {",
      "    lines.push(`⛰️【规则与成长重力】${safeGravity}`);",
      "  }",
    ].join("\n"),
    [
      "  const safeGravity = stripNegativeSpoilerBans(arcWave.worldGravity);",
      "  if ((!isKeepBlank || isLiveSceneBlank) && safeGravity) {",
      "    lines.push(`⛰️【规则与成长重力】${safeGravity}`);",
      "  }",
    ].join("\n"),
    "firewall:preserve_world_gravity_in_live_scene"
  );

  next = replaceExactOnce(
    next,
    [
      "        : isUnreviewedHoldBlank",
      '          ? "unreviewed_hold_blank"',
      "          : isKeepBlank && isClimaxBlank",
    ].join("\n"),
    [
      "        : isUnreviewedHoldBlank",
      '          ? "unreviewed_hold_blank"',
      "          : isLiveSceneBlank",
      '            ? "live_scene"',
      "            : isKeepBlank && isClimaxBlank",
    ].join("\n"),
    "firewall:stage_mode_live_scene"
  );

  next = replaceExactOnce(
    next,
    [
      "  } else if (isUnreviewedHoldBlank) {",
      '    suppressionReasons.push("unreviewed_hold_blank");',
      "  } else if (isKeepBlank && isClimaxBlank) {",
    ].join("\n"),
    [
      "  } else if (isUnreviewedHoldBlank) {",
      '    suppressionReasons.push("unreviewed_hold_blank");',
      "  } else if (isLiveSceneBlank) {",
      '    suppressionReasons.push("live_scene_continue");',
      "  } else if (isKeepBlank && isClimaxBlank) {",
    ].join("\n"),
    "firewall:suppression_reason_live_scene"
  );

  next = replaceExactOnce(
    next,
    [
      "      : isKeepBlank",
      '        ? ", 留白仅保底线"',
      '        : ""',
    ].join("\n"),
    [
      "      : isLiveSceneBlank",
      '        ? ", 现场续演暂留旧卡"',
      "        : isKeepBlank",
      '          ? ", 留白仅保底线"',
      '          : ""',
    ].join("\n"),
    "firewall:summary_live_scene"
  );

  return next;
}

/**
 * Creates the esbuild plugin that applies the exact in-memory transforms to ONLY the 4 target
 * `nde-v5` modules (`prompts.ts`, `llm.ts`, `state.ts`, `firewall.ts`), tracking exact hit counts
 * so any missing or duplicate interception fails loudly.
 */
export function createScenePlaytestPlugin() {
  const targets = {
    prompts: path.resolve(PROD_PROMPTS),
    llm: path.resolve(PROD_LLM),
    state: path.resolve(PROD_STATE),
    firewall: path.resolve(PROD_FIREWALL),
  };
  const relativeCandidate = path
    .relative(path.dirname(targets.prompts), BRAIN_CANDIDATE_MODULE)
    .replace(/\\/g, "/");
  const candidateImportPath = relativeCandidate.startsWith(".")
    ? relativeCandidate
    : `./${relativeCandidate}`;

  const hits = { prompts: 0, llm: 0, state: 0, firewall: 0 };

  const plugin = {
    name: "nde-scene-playtest-live-scene-transform",
    setup(build) {
      build.onLoad({ filter: /(prompts|llm|state|firewall)\.ts$/ }, async (args) => {
        const resolved = path.resolve(args.path);
        if (resolved === targets.prompts) {
          hits.prompts += 1;
          const src = fs.readFileSync(args.path, "utf8");
          return {
            contents: transformPromptsSourceForLiveScene(src, candidateImportPath),
            loader: "ts",
            resolveDir: path.dirname(args.path),
          };
        }
        if (resolved === targets.llm) {
          hits.llm += 1;
          const src = fs.readFileSync(args.path, "utf8");
          return {
            contents: transformLlmSourceForLiveScene(src),
            loader: "ts",
            resolveDir: path.dirname(args.path),
          };
        }
        if (resolved === targets.state) {
          hits.state += 1;
          const src = fs.readFileSync(args.path, "utf8");
          return {
            contents: transformStateSourceForLiveScene(src),
            loader: "ts",
            resolveDir: path.dirname(args.path),
          };
        }
        if (resolved === targets.firewall) {
          hits.firewall += 1;
          const src = fs.readFileSync(args.path, "utf8");
          return {
            contents: transformFirewallSourceForLiveScene(src),
            loader: "ts",
            resolveDir: path.dirname(args.path),
          };
        }
        return null;
      });
    },
  };

  return {
    plugin,
    assertAllInterceptedOnce(stageLabel) {
      for (const [key, count] of Object.entries(hits)) {
        if (count !== 1) {
          throw new Error(
            `[scene-playtest:${stageLabel}] 预期拦截 nde-v5/${key}.ts 恰好 1 次，实际 ${count} 次`
          );
        }
      }
    },
    getHits() {
      return { ...hits };
    },
  };
}

/**
 * Compiles the exact transformed production modules in memory and loads them into a clean
 * Node VM sandbox (0 files written, 0 Node built-in requires allowed). Used by both the
 * build-time self-check AND offline tests so tests exercise the EXACT code shipped to SillyTavern.
 */
export async function loadTransformedSceneRuntime() {
  const { plugin, assertAllInterceptedOnce } = createScenePlaytestPlugin();
  const entrySource = `
    export { buildBrainInitPrompt, buildBrainTickPrompt, buildSyncPrompt } from "./nde-v5/prompts.ts";
    export { validateAndSanitizeSyncResult, parseBrainProseOutput } from "./nde-v5/llm.ts";
    export {
      createDefaultState,
      createDefaultApiSettings,
      applySyncResult,
      mergeBrainPayload,
      incrementShownSparks,
      evaluateBrainWakeup,
      adoptDirectedDraftState,
      isLiveSceneContinue,
    } from "./nde-v5/state.ts";
    export { compileAdvisoryCompass, getKeepBlankState } from "./nde-v5/firewall.ts";
    export {
      PLAYTEST_CANDIDATE_VARIANTS,
      BRAIN_PROTOCOL_DELIMITERS,
      BRAIN_USER_TAIL_ANCHOR,
    } from "./scripts/brain-playtest/candidate.ts";
  `;

  const result = await esbuild.build({
    stdin: {
      contents: entrySource,
      resolveDir: REPO_ROOT,
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    target: ["node20"],
    plugins: [plugin],
  });

  assertAllInterceptedOnce("runtime-probe");

  const code = result.outputFiles[0].text;
  const sandboxModule = { exports: {} };
  const script = new vm.Script(code, { filename: "scene-playtest-runtime.cjs" });
  script.runInNewContext({
    exports: sandboxModule.exports,
    module: sandboxModule,
    require: () => {
      throw new Error("[scene-playtest] 运行时产物不得动态 require 任何 Node 模块");
    },
    console,
    Date,
    Math,
    JSON,
    RegExp,
    Array,
    Object,
    Map,
    Set,
    String,
    Number,
    Boolean,
    Error,
    TypeError,
    Promise,
  });

  return sandboxModule.exports;
}
