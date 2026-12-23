/**
 * Isolated in-memory source transforms for Build B's V5.4 P1-A focus-handoff fix
 * (`d2c2784`, zero production file edits, zero wordlists, zero new Sync JSON fields).
 *
 * Strictly separates TWO experimental tracks so they are verified independently against
 * untouched production `nde-v5` (`baseline`):
 *
 * 1) `handoff_fix` (Description & Exit Handoff Fix ONLY — zero scheduling rule changes):
 *    - Separates focus identity (`focus` + `aliases`) from model-facing display label
 *      (`displayFocus`) in `reconcileFunnelOnBrainMerge`: when Brain supplies a clearer
 *      focus name on a same-focus merge (`converge` or `keep`), adopts `displayFocus`
 *      while keeping `focus`, `enteredFloor`, `unengagedBoxes`, `pierceConsumed`, and
 *      reopen-protection aliases intact (renaming NEVER resets counters or bypasses refusal).
 *    - Improves Sync's `player_stance` verification prompt in `buildSyncPrompt` for BOTH
 *      `candidate` and `converged`: displays `getFocusDisplayLabel`, bound spark status
 *      (consumed/inProgress != player wants to continue), strictly filtered same-line
 *      confirmed `fact` records (excluding `belief`/`hypothesis`/`plan`/`uncertain`),
 *      explicit mixed-floor guard, and permission to remain uncertain (`observing`).
 *    - Records factual, backward-compatible `exitReason` + `aliases` on `FunnelClosedRecord`
 *      so Brain's `⑦ 近期焦点松手记录` only asserts evidenced facts (never falsely claiming
 *      "经玩家主动转向" when only `scene_shifted` occurred or on legacy saves lacking reason),
 *      and reopen protection checks all aliases.
 *    - Tightens free-text Spread Candidate seeding to confirmed objective `fact` (excluding
 *      subjective `belief` without spark/improv hook).
 *    - Never injects backstage motive, `directive.reason`, or guessed preferences into
 *      onstage-reachable `spark.focusTag`.
 *
 * 2) `handoff_fix_plus_shift_observe` (Track 1 + Controlled Scene-Shift Observation Rule):
 *    - Applies all of `handoff_fix`, PLUS a single tightly-guarded scheduling adjustment:
 *      when `scene_shifted: true` occurs while the player is actively continuing the SAME
 *      still-unfinished matter (`player_stance === "investing"` + bound `in_progress` spark
 *      + NOT consumed + confirmed `fact` + NOT breather + NOT safe-exit):
 *        * Old venue stage STILL mutes (`staleOnstageDirection = true`, old venue sparks
 *          still filtered by `state.ts`), so retiring the old stage and continuing the
 *          unfinished matter coexist cleanly.
 *        * In `candidate`: holds `mode: "candidate"` (continues observing WITHOUT promoting
 *          to `converged` or piercing Brain cooldown).
 *        * In `converged`: stays `mode: "converged"` without falsely exiting to `spread`.
 *      Whenever evidence is insufficient (consumed/finished errand, future appointment without
 *      ongoing `in_progress`, finished meal, breather, `plan`/`belief`/`uncertain`, or non-investing),
 *      falls back strictly to baseline scheduling.
 *
 * Every patch hunk enforces exact-1-match (`count === 1`) and throws loudly if any upstream
 * production anchor moves or changes.
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import * as esbuild from "esbuild";
import {
  PROD_FIREWALL,
  PROD_LLM,
  PROD_PROMPTS,
  PROD_STATE,
  REPO_ROOT,
  countLiteralOccurrences,
  transformFirewallSourceForLiveScene,
  transformLlmSourceForLiveScene,
  transformStateSourceForLiveScene,
} from "../scene-playtest/transforms.mjs";
import {
  CHOICE_CANDIDATE_MODULE,
  transformPromptsSourceForChoice,
} from "../choice-playtest/transforms.mjs";

export const PROD_TYPES = path.join(REPO_ROOT, "nde-v5", "types.ts");
export const PROD_FUNNEL = path.join(REPO_ROOT, "nde-v5", "funnel.ts");

export { PROD_FIREWALL, PROD_LLM, PROD_PROMPTS, PROD_STATE, REPO_ROOT };

/**
 * Exact-1-match replacement helper: throws loudly if target occurs 0 times or >1 times.
 */
export function replaceExactOnceStrict(source, target, replacement, label) {
  const hits = countLiteralOccurrences(source, target);
  if (hits !== 1) {
    throw new Error(
      `[focus-handoff] 锚点 "${label}" 必须恰好命中 1 次，实际命中 ${hits} 次；拒绝静默跳过或错位替换`
    );
  }
  const idx = source.indexOf(target);
  return source.slice(0, idx) + replacement + source.slice(idx + target.length);
}

/**
 * Minimal, additive, backward-compatible type extensions in `nde-v5/types.ts`:
 * - `FunnelFocusState`: optional `displayFocus` & `aliases`
 * - `FunnelExitReason` union + optional `exitReason` & `aliases` on `FunnelClosedRecord`
 */
export function transformTypesSourceForFocusHandoff(source) {
  let next = source;

  next = replaceExactOnceStrict(
    next,
    `export interface FunnelFocusState {
  focus: string;
  entities: string[];`,
    `export interface FunnelFocusState {
  focus: string;
  /** Model-facing display label refined by Brain on same-focus merge (separate from immutable identity \`focus\`; never writes backstage motive into onstage \`focusTag\`). */
  displayFocus?: string;
  /** All known identity labels of this focus so renaming never resets counters or bypasses reopen protection. */
  aliases?: string[];
  entities: string[];`,
    "types:funnel_focus_state_display_and_aliases"
  );

  next = replaceExactOnceStrict(
    next,
    `export interface FunnelClosedRecord {
  focus: string;
  floor: number;
  outcome: "paid_off" | "aborted" | "pivoted";
}`,
    `export type FunnelExitReason =
  | "player_withdrawing"
  | "safe_exit"
  | "scene_shifted"
  | "unengaged_timeout"
  | "brain_spread"
  | "brain_abort"
  | "directed_ended";

export interface FunnelClosedRecord {
  focus: string;
  floor: number;
  outcome: "paid_off" | "aborted" | "pivoted";
  /** Factual deterministic exit basis (optional for 100% legacy V5.3.2/V5.3.3 save compatibility). */
  exitReason?: FunnelExitReason;
  /** All identity aliases preserved at exit so renaming never bypasses reopen protection. */
  aliases?: string[];
}`,
    "types:funnel_closed_record_exit_reason_and_aliases"
  );

  return next;
}

/**
 * Transforms `nde-v5/funnel.ts` in memory.
 * - `enableShiftObserve = false`: Track 1 (`handoff_fix`, description & exit handoff only)
 * - `enableShiftObserve = true`:  Track 2 (`handoff_fix_plus_shift_observe`, adds strictly-guarded
 *   scene-shift observation hold for ongoing unfinished bound sparks)
 */
export function transformFunnelSourceForFocusHandoff(source, { enableShiftObserve = false } = {}) {
  let next = source;

  // 1) Import FunnelExitReason from ./types
  next = replaceExactOnceStrict(
    next,
    `  FunnelClosedRecord,
  FunnelLayer,`,
    `  FunnelClosedRecord,
  FunnelExitReason,
  FunnelLayer,`,
    "funnel:import_exit_reason"
  );

  // 2) Export pure identity/display helpers + valid exit reasons set right after LAYER_ORDER
  next = replaceExactOnceStrict(
    next,
    `const LAYER_ORDER: Record<FunnelLayer, number> = {
  L1: 1,
  L2: 2,
  L3: 3,
};`,
    `const LAYER_ORDER: Record<FunnelLayer, number> = {
  L1: 1,
  L2: 2,
  L3: 3,
};

const VALID_FUNNEL_EXIT_REASONS = new Set<FunnelExitReason>([
  "player_withdrawing",
  "safe_exit",
  "scene_shifted",
  "unengaged_timeout",
  "brain_spread",
  "brain_abort",
  "directed_ended",
]);

export function getFocusDisplayLabel(
  target: { focus: string; displayFocus?: string } | null | undefined
): string {
  if (!target) return "";
  const disp = typeof target.displayFocus === "string" ? target.displayFocus.trim() : "";
  return (disp || String(target.focus || "").trim()).slice(0, 80);
}

export function getFocusIdentityNames(
  target: { focus: string; displayFocus?: string; aliases?: string[] } | null | undefined
): string[] {
  if (!target) return [];
  const raw = [
    target.focus,
    ...(typeof target.displayFocus === "string" ? [target.displayFocus] : []),
    ...(Array.isArray(target.aliases) ? target.aliases : []),
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = String(item || "").trim().slice(0, 80);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out.slice(0, 6);
}`,
    "funnel:helpers_display_and_identity"
  );

  // 3) Preserve displayFocus/aliases/exitReason in sanitizeFunnelState (100% backward-compatible)
  next = replaceExactOnceStrict(
    next,
    `    if (focus) {
      converged = {
        focus,
        entities: Array.isArray(cv.entities)`,
    `    if (focus) {
      const displayFocus =
        typeof cv.displayFocus === "string" && cv.displayFocus.trim()
          ? cv.displayFocus.trim().slice(0, 80)
          : undefined;
      const aliases = Array.isArray(cv.aliases)
        ? Array.from(
            new Set(
              cv.aliases
                .map((x) => String(x || "").trim().slice(0, 80))
                .filter(Boolean)
            )
          ).slice(0, 6)
        : undefined;
      converged = {
        focus,
        ...(displayFocus ? { displayFocus } : {}),
        ...(aliases && aliases.length > 0 ? { aliases } : {}),
        entities: Array.isArray(cv.entities)`,
    "funnel:sanitize_converged_display_aliases"
  );

  next = replaceExactOnceStrict(
    next,
    `          const outcome: FunnelClosedRecord["outcome"] =
            rawOut === "paid_off" || rawOut === "aborted" ? rawOut : "pivoted";
          return { focus, floor, outcome };`,
    `          const outcome: FunnelClosedRecord["outcome"] =
            rawOut === "paid_off" || rawOut === "aborted" ? rawOut : "pivoted";
          const rawExitReason =
            typeof rec.exitReason === "string" ? (rec.exitReason.trim() as FunnelExitReason) : undefined;
          const exitReason =
            rawExitReason && VALID_FUNNEL_EXIT_REASONS.has(rawExitReason) ? rawExitReason : undefined;
          const aliases = Array.isArray(rec.aliases)
            ? Array.from(
                new Set(
                  rec.aliases
                    .map((x) => String(x || "").trim().slice(0, 80))
                    .filter(Boolean)
                )
              ).slice(0, 6)
            : undefined;
          return {
            focus,
            floor,
            outcome,
            ...(exitReason ? { exitReason } : {}),
            ...(aliases && aliases.length > 0 ? { aliases } : {}),
          };`,
    "funnel:sanitize_closed_exit_reason_aliases"
  );

  // 4) Extend AdvanceFunnelSyncOutcome with exitedAliases + exitedReason for clean downstream spark retirement
  next = replaceExactOnceStrict(
    next,
    `  /** Focus label that was exited when \`softExitTriggered\` is true (used to retire obsolete depth cards). */
  exitedFocus?: string;
  exitedEntities?: string[];`,
    `  /** Focus label that was exited when \`softExitTriggered\` is true (used to retire obsolete depth cards). */
  exitedFocus?: string;
  exitedEntities?: string[];
  exitedAliases?: string[];
  exitedReason?: FunnelExitReason;`,
    "funnel:outcome_exited_aliases_and_reason"
  );

  // 5) Converged Case 1: match across ALL identity aliases + stamp factual exitReason & aliases
  next = replaceExactOnceStrict(
    next,
    `  // Case 1: Currently in Converged depth-first exploration
  if (cur.mode === "converged" && cur.converged) {
    const cv = { ...cur.converged };
    // Semantic player stance override (V5.3.3): explicit withdrawal immediately releases Converged
    // without waiting for regex heuristics or 2-box timeout.
    if (input.playerStance === "withdrawing") {
      return {
        funnel: {
          mode: "spread",
          candidate: null,
          converged: null,
          directed: cur.directed ?? null,
          recentClosedFocuses: pushClosed(cur.recentClosedFocuses, {
            focus: cv.focus,
            floor: input.floor,
            outcome: "pivoted",
          }),
        },
        convergePierceTriggered: false,
        convergePierceReason: "",
        softExitTriggered: true,
        exitedFocus: cv.focus,
        exitedEntities: [...cv.entities],
      };
    }
    const sparkMatchesConvergedFocus = (s: SparkItem): boolean =>
      Boolean(s.funnelLayer) ||
      Boolean(s.focusTag && doesFocusMatch(cv.focus, cv.entities, s.focusTag)) ||
      Boolean(s.sourceId && doesFocusMatch(cv.focus, cv.entities, s.sourceId)) ||
      hasSemanticOverlap(cv.focus, cv.entities, s.onstage_spark, []);

    const matchedConvergedSpark = consumedPlotSparks.some(sparkMatchesConvergedFocus);
    const matchedConvergedImprov =
      Boolean(improvSeed) &&
      hasSemanticOverlap(
        cv.focus,
        cv.entities,
        improvSeed,
        factInvolved,
        cv.landedL0Summary ? [cv.landedL0Summary] : [],
        3
      );
    const matchedTurnProse = hasSemanticOverlap(
      cv.focus,
      cv.entities,
      turnSignalText,
      factInvolved,
      cv.landedL0Summary ? [cv.landedL0Summary] : []
    );

    // Player took a safe-exit / breather spark -> smooth soft rebound back to Spread!
    if (consumedSafeExit && !matchedConvergedSpark) {
      return {
        funnel: {
          mode: "spread",
          candidate: null,
          converged: null,
          recentClosedFocuses: pushClosed(cur.recentClosedFocuses, {
            focus: cv.focus,
            floor: input.floor,
            outcome: "pivoted",
          }),
        },
        convergePierceTriggered: false,
        convergePierceReason: "",
        softExitTriggered: true,
        exitedFocus: cv.focus,
        exitedEntities: [...cv.entities],
      };
    }

    // Player shifted scene or explicitly abandoned the converged focus (\`scene_shifted: true\`):
    // Stay Converged ONLY if this turn produced structured forward continuation on the SAME focus
    // (consumed a converged plot spark or a matching improv_seed — e.g. moving from hall exterior
    // into hall interior while pursuing the arc). Otherwise honor \`scene_shifted: true\` cleanly
    // even if withdrawal prose still mentions the abandoned location/object ("撤去虚天殿外的隐匿阵，放弃入殿").
    if (input.sceneShifted && !matchedConvergedSpark && !matchedConvergedImprov) {
      return {
        funnel: {
          mode: "spread",
          candidate: null,
          converged: null,
          recentClosedFocuses: pushClosed(cur.recentClosedFocuses, {
            focus: cv.focus,
            floor: input.floor,
            outcome: "pivoted",
          }),
        },
        convergePierceTriggered: false,
        convergePierceReason: "",
        softExitTriggered: true,
        exitedFocus: cv.focus,
        exitedEntities: [...cv.entities],
      };
    }`,
    `  // Case 1: Currently in Converged depth-first exploration
  if (cur.mode === "converged" && cur.converged) {
    const cv = { ...cur.converged };
    const cvDisplay = getFocusDisplayLabel(cv);
    const cvAliases = getFocusIdentityNames(cv);
    const isBreatherStageConverged =
      input.nextStageMode === "decelerate" || input.nextStageMode === "climax_blank";
    // Semantic player stance override (V5.3.3): explicit withdrawal immediately releases Converged
    // without waiting for regex heuristics or 2-box timeout.
    if (input.playerStance === "withdrawing") {
      return {
        funnel: {
          mode: "spread",
          candidate: null,
          converged: null,
          directed: cur.directed ?? null,
          recentClosedFocuses: pushClosed(cur.recentClosedFocuses, {
            focus: cvDisplay,
            floor: input.floor,
            outcome: "pivoted",
            exitReason: "player_withdrawing",
            aliases: cvAliases,
          }),
        },
        convergePierceTriggered: false,
        convergePierceReason: "",
        softExitTriggered: true,
        exitedFocus: cvDisplay,
        exitedEntities: [...cv.entities],
        exitedAliases: cvAliases,
        exitedReason: "player_withdrawing",
      };
    }
    const sparkMatchesConvergedFocus = (s: SparkItem): boolean =>
      Boolean(s.funnelLayer) ||
      cvAliases.some(
        (alias) =>
          Boolean(s.focusTag && doesFocusMatch(alias, cv.entities, s.focusTag)) ||
          Boolean(s.sourceId && doesFocusMatch(alias, cv.entities, s.sourceId)) ||
          hasSemanticOverlap(alias, cv.entities, s.onstage_spark, [])
      );

    const matchedConvergedSpark = consumedPlotSparks.some(sparkMatchesConvergedFocus);
    const matchedConvergedImprov =
      Boolean(improvSeed) &&
      cvAliases.some((alias) =>
        hasSemanticOverlap(
          alias,
          cv.entities,
          improvSeed,
          factInvolved,
          cv.landedL0Summary ? [cv.landedL0Summary] : [],
          3
        )
      );
    const matchedTurnProse = cvAliases.some((alias) =>
      hasSemanticOverlap(
        alias,
        cv.entities,
        turnSignalText,
        factInvolved,
        cv.landedL0Summary ? [cv.landedL0Summary] : []
      )
    );
    const isConfirmedFactTurnConverged =
      (!input.factEpistemic || input.factEpistemic === "fact") &&
      input.factCertainty !== "uncertain";
    const matchedConvergedOngoingShift = ${
      enableShiftObserve
        ? `Boolean(
      !consumedSafeExit &&
        !isBreatherStageConverged &&
        input.playerStance === "investing" &&
        isConfirmedFactTurnConverged &&
        turnInProgressPlotSparks.some(sparkMatchesConvergedFocus) &&
        !matchedConvergedSpark
    );`
        : `false;`
    }

    // Player took a safe-exit / breather spark -> smooth soft rebound back to Spread!
    if (consumedSafeExit && !matchedConvergedSpark) {
      return {
        funnel: {
          mode: "spread",
          candidate: null,
          converged: null,
          directed: cur.directed ?? null,
          recentClosedFocuses: pushClosed(cur.recentClosedFocuses, {
            focus: cvDisplay,
            floor: input.floor,
            outcome: "pivoted",
            exitReason: "safe_exit",
            aliases: cvAliases,
          }),
        },
        convergePierceTriggered: false,
        convergePierceReason: "",
        softExitTriggered: true,
        exitedFocus: cvDisplay,
        exitedEntities: [...cv.entities],
        exitedAliases: cvAliases,
        exitedReason: "safe_exit",
      };
    }

    // Scene/stage shift without structured continuation on the same focus -> release Converged
    // and stamp factual \`exitReason: "scene_shifted"\` (never falsely claiming active player refusal).
    if (
      input.sceneShifted &&
      !matchedConvergedSpark &&
      !matchedConvergedImprov &&
      !matchedConvergedOngoingShift
    ) {
      return {
        funnel: {
          mode: "spread",
          candidate: null,
          converged: null,
          directed: cur.directed ?? null,
          recentClosedFocuses: pushClosed(cur.recentClosedFocuses, {
            focus: cvDisplay,
            floor: input.floor,
            outcome: "pivoted",
            exitReason: "scene_shifted",
            aliases: cvAliases,
          }),
        },
        convergePierceTriggered: false,
        convergePierceReason: "",
        softExitTriggered: true,
        exitedFocus: cvDisplay,
        exitedEntities: [...cv.entities],
        exitedAliases: cvAliases,
        exitedReason: "scene_shifted",
      };
    }`,
    "funnel:converged_exit_reasons_and_aliases"
  );

  // 6) Optional Track 2 scheduling experiment in Candidate Case 2 (strictly off in Track 1)
  if (enableShiftObserve) {
    next = replaceExactOnceStrict(
      next,
      `    if (
      input.sceneShifted ||
      consumedSafeExit ||
      isBreatherWithoutHook ||
      input.playerStance === "withdrawing" ||
      input.playerStance === "uninvolved"
    ) {
      return {
        funnel: {
          ...cur,
          mode: "spread",
          candidate: null,
        },
        convergePierceTriggered: false,
        convergePierceReason: "",
        softExitTriggered: false,
      };
    }`,
      `    const isConfirmedFactTurnCandidate =
      (!input.factEpistemic || input.factEpistemic === "fact") &&
      input.factCertainty !== "uncertain";
    const canHoldCandidateAcrossSceneShift =
      input.sceneShifted &&
      !consumedSafeExit &&
      !isBreatherStage &&
      input.playerStance === "investing" &&
      isConfirmedFactTurnCandidate &&
      inProgressWithPlayerInvesting &&
      matchedConsumedSparks.length === 0;

    if (canHoldCandidateAcrossSceneShift) {
      const mergedShiftEntities = Array.from(new Set([...cand.entities, ...factInvolved])).slice(0, 6);
      const mergedShiftExcerpts = [
        ...cand.evidenceExcerpts,
        ...(factLine ? [\`F\${input.floor}: \${factLine.slice(0, 110)}\`] : []),
      ].slice(-4);
      const mergedShiftSparkIds = Array.from(
        new Set([...cand.sourceSparkIds, ...matchedInProgressSparks.map((s) => s.id)])
      ).slice(-4);
      return {
        funnel: {
          ...cur,
          mode: "candidate",
          candidate: {
            ...cand,
            entities: mergedShiftEntities,
            lastActiveFloor: input.floor,
            evidenceExcerpts: mergedShiftExcerpts,
            sourceSparkIds: mergedShiftSparkIds,
            hasStructuredHook: true,
          },
        },
        convergePierceTriggered: false,
        convergePierceReason: "",
        softExitTriggered: false,
      };
    }

    if (
      input.sceneShifted ||
      consumedSafeExit ||
      isBreatherWithoutHook ||
      input.playerStance === "withdrawing" ||
      input.playerStance === "uninvolved"
    ) {
      return {
        funnel: {
          ...cur,
          mode: "spread",
          candidate: null,
        },
        convergePierceTriggered: false,
        convergePierceReason: "",
        softExitTriggered: false,
      };
    }`,
      "funnel:candidate_shift_observe_hold"
    );
  }

  // 7) Tighten free-text Spread Candidate seeding to confirmed objective `fact` (exclude subjective `belief` without hook)
  next = replaceExactOnceStrict(
    next,
    `    const isConfirmedGroundedTurn =
      (!input.factEpistemic || input.factEpistemic === "fact" || input.factEpistemic === "belief") &&
      input.factCertainty !== "uncertain";`,
    `    const isConfirmedGroundedTurn =
      (!input.factEpistemic || input.factEpistemic === "fact") &&
      input.factCertainty !== "uncertain";`,
    "funnel:spread_grounded_fact_only"
  );

  // 8) reconcileFunnelOnBrainMerge: adopt Brain's refined `displayFocus` on same-focus merge WITHOUT resetting state,
  //    record factual `exitReason` + `aliases` on all closes, and check ALL aliases in reopen protection.
  next = replaceExactOnceStrict(
    next,
    `  if (directive) {
    if (directive.action === "spread" || directive.action === "abort") {
      const closedFocus =
        cur.converged?.focus || directive.focus?.trim() || cur.candidate?.focus || "";
      return {
        mode: "spread",
        candidate: null,
        converged: null,
        directed: cur.directed ?? null,
        recentClosedFocuses: closedFocus
          ? pushClosed({
              focus: closedFocus,
              floor,
              outcome: directive.action === "abort" ? "aborted" : "paid_off",
            })
          : cur.recentClosedFocuses || [],
      };
    }
    if (directive.action === "converge" && directive.focus?.trim()) {
      const focusName = directive.focus.trim().slice(0, 80);
      const keepSame = Boolean(
        cur.converged &&
          (cur.converged.focus.trim().toLowerCase() === focusName.toLowerCase() ||
            hasSemanticOverlap(
              cur.converged.focus,
              cur.converged.entities,
              focusName,
              [],
              cur.converged.landedL0Summary ? [cur.converged.landedL0Summary] : [],
              3
            ))
      );
      if (keepSame && cur.converged) {
        // Brain repeating \`- [聚焦状态] 收束｜原焦点\` MUST NOT bypass TS-authoritative player engagement tracking
        // or reset \`unengagedBoxes\` (prevents sunk-cost lock-in when the player is ignoring the arc).
        const cv = { ...cur.converged };
        if (!cv.pierceConsumed) {
          cv.pierceConsumed = true;
          cv.engagedInCurrentBox = false;
          cv.unengagedBoxes = 0;
          return { ...cur, mode: "converged", converged: cv };
        }
        const nextUnengaged = cv.engagedInCurrentBox ? 0 : cv.unengagedBoxes + 1;
        if (nextUnengaged >= 2) {
          return {
            mode: "spread",
            candidate: null,
            converged: null,
            recentClosedFocuses: pushClosed({
              focus: cv.focus,
              floor,
              outcome: "aborted",
            }),
          };
        }
        cv.unengagedBoxes = nextUnengaged;
        cv.engagedInCurrentBox = false;
        return { ...cur, mode: "converged", converged: cv };
      }

      // P1-3 (V5.3.2 Final Seal): Decouple world activity from player participation.
      // Prevent Brain from unilaterally re-activating a recently aborted/pivoted focus across ALL
      // non-same-focus states (both \`spread\` AND unrelated \`candidate\`, e.g. chatting with family).
      // NPC rumors/hypotheses, offstage world facts, or 1-turn abandonment/destruction facts MUST NOT
      // count as player re-engagement. Only positive post-exit player funnel evidence unlocks return:
      // 1) a consumed plot spark bound to \`focusName\` minted after exit, OR
      // 2) a post-exit \`candidate\` matching \`focusName\` backed by a structured hook or >= 2 engaged turns.
      const latestClosedMatch = [...(cur.recentClosedFocuses || [])]
        .reverse()
        .find(
          (rec) =>
            rec.focus.trim().toLowerCase() === focusName.toLowerCase() ||
            hasSemanticOverlap(rec.focus, [], focusName, [], [], 3)
        );`,
    `  if (directive) {
    if (directive.action === "spread" || directive.action === "abort") {
      const closedFocus =
        (cur.converged ? getFocusDisplayLabel(cur.converged) : "") ||
        directive.focus?.trim() ||
        cur.candidate?.focus ||
        "";
      const closedAliases = cur.converged
        ? getFocusIdentityNames({
            ...cur.converged,
            aliases: [
              ...(cur.converged.aliases || []),
              ...(directive.focus?.trim() ? [directive.focus.trim()] : []),
            ],
          })
        : closedFocus
          ? [closedFocus]
          : [];
      return {
        mode: "spread",
        candidate: null,
        converged: null,
        directed: cur.directed ?? null,
        recentClosedFocuses: closedFocus
          ? pushClosed({
              focus: closedFocus,
              floor,
              outcome: directive.action === "abort" ? "aborted" : "paid_off",
              exitReason: directive.action === "abort" ? "brain_abort" : "brain_spread",
              ...(closedAliases.length > 0 ? { aliases: closedAliases } : {}),
            })
          : cur.recentClosedFocuses || [],
      };
    }
    if (directive.action === "keep" && directive.focus?.trim() && cur.converged) {
      const keepName = directive.focus.trim().slice(0, 80);
      const matchesCur = getFocusIdentityNames(cur.converged).some(
        (alias) =>
          alias.toLowerCase() === keepName.toLowerCase() ||
          hasSemanticOverlap(
            alias,
            cur.converged!.entities,
            keepName,
            [],
            cur.converged!.landedL0Summary ? [cur.converged!.landedL0Summary] : [],
            3
          )
      );
      if (matchesCur) {
        cur.converged = {
          ...cur.converged,
          displayFocus: keepName,
          aliases: getFocusIdentityNames({
            ...cur.converged,
            displayFocus: keepName,
          }),
        };
      }
    }
    if (directive.action === "converge" && directive.focus?.trim()) {
      const focusName = directive.focus.trim().slice(0, 80);
      const keepSame = Boolean(
        cur.converged &&
          getFocusIdentityNames(cur.converged).some(
            (alias) =>
              alias.toLowerCase() === focusName.toLowerCase() ||
              hasSemanticOverlap(
                alias,
                cur.converged!.entities,
                focusName,
                [],
                cur.converged!.landedL0Summary ? [cur.converged!.landedL0Summary] : [],
                3
              )
          )
      );
      if (keepSame && cur.converged) {
        // Same-focus merge: adopt Brain's clearer displayFocus & record alias while strictly preserving
        // immutable identity \`cv.focus\` and TS-authoritative \`unengagedBoxes\` / \`pierceConsumed\` tracking.
        const cv = {
          ...cur.converged,
          displayFocus: focusName,
          aliases: getFocusIdentityNames({
            ...cur.converged,
            displayFocus: focusName,
          }),
        };
        if (!cv.pierceConsumed) {
          cv.pierceConsumed = true;
          cv.engagedInCurrentBox = false;
          cv.unengagedBoxes = 0;
          return { ...cur, mode: "converged", converged: cv };
        }
        const nextUnengaged = cv.engagedInCurrentBox ? 0 : cv.unengagedBoxes + 1;
        if (nextUnengaged >= 2) {
          return {
            mode: "spread",
            candidate: null,
            converged: null,
            directed: cur.directed ?? null,
            recentClosedFocuses: pushClosed({
              focus: getFocusDisplayLabel(cv),
              floor,
              outcome: "aborted",
              exitReason: "unengaged_timeout",
              aliases: getFocusIdentityNames(cv),
            }),
          };
        }
        cv.unengagedBoxes = nextUnengaged;
        cv.engagedInCurrentBox = false;
        return { ...cur, mode: "converged", converged: cv };
      }

      // P1-3 (V5.3.2 Final Seal) + Alias-Aware Reopen Guard:
      // Neither the original name nor any Brain-refined alias can bypass reopen protection
      // without verified post-exit player funnel evidence.
      const latestClosedMatch = [...(cur.recentClosedFocuses || [])]
        .reverse()
        .find((rec) =>
          getFocusIdentityNames(rec).some(
            (alias) =>
              alias.toLowerCase() === focusName.toLowerCase() ||
              hasSemanticOverlap(alias, [], focusName, [], [], 3)
          )
        );`,
    "funnel:reconcile_brain_merge_display_and_alias_guard"
  );

  // 9) Automatic 2-box unengaged timeout in reconcileFunnelOnBrainMerge: stamp exitReason + aliases
  next = replaceExactOnceStrict(
    next,
    `    if (nextUnengaged >= 2) {
      return {
        mode: "spread",
        candidate: null,
        converged: null,
        recentClosedFocuses: pushClosed({
          focus: cv.focus,
          floor,
          outcome: "aborted",
        }),
      };
    }`,
    `    if (nextUnengaged >= 2) {
      return {
        mode: "spread",
        candidate: null,
        converged: null,
        directed: cur.directed ?? null,
        recentClosedFocuses: pushClosed({
          focus: getFocusDisplayLabel(cv),
          floor,
          outcome: "aborted",
          exitReason: "unengaged_timeout",
          aliases: getFocusIdentityNames(cv),
        }),
      };
    }`,
    "funnel:reconcile_auto_timeout_exit_reason"
  );

  // 10) Use getFocusDisplayLabel(cv) in A09 lens and formatFunnelBoardSummary
  next = replaceExactOnceStrict(
    next,
    `  if (lenses.length < 2 && funnel.mode === "converged" && funnel.converged) {
    const cv = funnel.converged;
    lenses.push({
      id: "A09_CONVERGE_DEPTH",
      title: \`主轴展开与防倒带（当前聚焦：\${cv.focus}）\`,
      prompt: \`玩家已围绕「\${cv.focus}」连续实质推进（已落地 L0：\${cv.landedL0Summary || "前两轮已演完"}）`,
    `  if (lenses.length < 2 && funnel.mode === "converged" && funnel.converged) {
    const cv = funnel.converged;
    const cvLabel = getFocusDisplayLabel(cv);
    lenses.push({
      id: "A09_CONVERGE_DEPTH",
      title: \`主轴展开与防倒带（当前聚焦：\${cvLabel}）\`,
      prompt: \`玩家已围绕「\${cvLabel}」连续实质推进（已落地 L0：\${cv.landedL0Summary || "前两轮已演完"}）`,
    "funnel:a09_use_display_label"
  );

  next = replaceExactOnceStrict(
    next,
    `  if (safe.mode === "converged" && safe.converged) {
    return {
      modeLabel: "纵深聚焦",
      detail: \`聚焦「\${safe.converged.focus}」（F\${safe.converged.enteredFloor} 起\${`,
    `  if (safe.mode === "converged" && safe.converged) {
    return {
      modeLabel: "纵深聚焦",
      detail: \`聚焦「\${getFocusDisplayLabel(safe.converged)}」（F\${safe.converged.enteredFloor} 起\${`,
    "funnel:board_summary_use_display_label"
  );

  return next;
}

/**
 * Minimal, reversible `nde-v5/state.ts` transform:
 * - Retire exited focus sparks across ALL aliases of the exited focus (`exitedAliases`),
 *   not only a single label string.
 * - Recognize `displayFocus` / `aliases` when evaluating `convergeDirectiveAccepted`.
 * - NEVER writes backstage motive, `directive.reason`, or guessed preferences into `focusTag`.
 */
export function transformStateSourceForFocusHandoff(source) {
  let next = source;

  next = replaceExactOnceStrict(
    next,
    `  formatFunnelBoardSummary,
  isSparkBoundToFocus,`,
    `  formatFunnelBoardSummary,
  getFocusDisplayLabel,
  getFocusIdentityNames,
  isSparkBoundToFocus,`,
    "state:import_focus_helpers"
  );

  next = replaceExactOnceStrict(
    next,
    `    retireExitedFocusSparks(
      next,
      funnelOutcome.exitedFocus || "",
      funnelOutcome.exitedEntities || [],
      "玩家已取道退路离开旧焦点，暂留白承接当前转向"
    );`,
    `    retireExitedFocusSparks(
      next,
      funnelOutcome.exitedFocus || "",
      funnelOutcome.exitedEntities || [],
      funnelOutcome.exitedReason === "scene_shifted"
        ? "场景或阶段已切换并退出旧焦点，暂留白承接当前局面"
        : "已退出旧焦点，暂留白承接当前局面",
      funnelOutcome.exitedAliases || []
    );`,
    "state:retire_exited_sparks_call_sync"
  );

  next = replaceExactOnceStrict(
    next,
    `function retireExitedFocusSparks(
  next: NdeV5State,
  exitedFocus: string,
  exitedEntities: string[],
  blankReason: string
): void {
  const retiredFocusIds = new Set<string>();
  for (const sp of next.macro.sparks) {
    if (sp.status !== "available") continue;
    if (isSparkBoundToFocus(sp, exitedFocus, exitedEntities)) {`,
    `function retireExitedFocusSparks(
  next: NdeV5State,
  exitedFocus: string,
  exitedEntities: string[],
  blankReason: string,
  exitedAliases: string[] = []
): void {
  const retiredFocusIds = new Set<string>();
  const labelsToMatch = Array.from(
    new Set([exitedFocus, ...exitedAliases].map((x) => String(x || "").trim()).filter(Boolean))
  );
  for (const sp of next.macro.sparks) {
    if (sp.status !== "available") continue;
    if (
      labelsToMatch.length === 0
        ? isSparkBoundToFocus(sp, exitedFocus, exitedEntities)
        : labelsToMatch.some((lbl) => isSparkBoundToFocus(sp, lbl, exitedEntities))
    ) {`,
    "state:retire_exited_sparks_alias_aware"
  );

  next = replaceExactOnceStrict(
    next,
    `  const convergeDirectiveAccepted = Boolean(
    requestedConvergeFocus &&
      nextFunnel.mode === "converged" &&
      nextFunnel.converged &&
      doesFocusMatch(
        nextFunnel.converged.focus,
        nextFunnel.converged.entities || [],
        requestedConvergeFocus,
        nextFunnel.converged.landedL0Summary ? [nextFunnel.converged.landedL0Summary] : []
      )
  );`,
    `  const convergeDirectiveAccepted = Boolean(
    requestedConvergeFocus &&
      nextFunnel.mode === "converged" &&
      nextFunnel.converged &&
      getFocusIdentityNames(nextFunnel.converged).some((alias) =>
        doesFocusMatch(
          alias,
          nextFunnel.converged!.entities || [],
          requestedConvergeFocus,
          nextFunnel.converged!.landedL0Summary ? [nextFunnel.converged!.landedL0Summary] : []
        )
      )
  );`,
    "state:converge_accepted_alias_aware"
  );

  next = replaceExactOnceStrict(
    next,
    `  if (prevConverged && nextFunnel.mode === "spread") {
    retireExitedFocusSparks(
      next,
      prevConverged.focus,
      prevConverged.entities || [],
      "旧焦点已自动放手退出收束，暂留白承接铺开节奏"
    );`,
    `  if (prevConverged && nextFunnel.mode === "spread") {
    retireExitedFocusSparks(
      next,
      getFocusDisplayLabel(prevConverged),
      prevConverged.entities || [],
      "旧焦点已退出收束，暂留白承接铺开节奏",
      getFocusIdentityNames(prevConverged)
    );`,
    "state:retire_exited_sparks_call_brain_merge"
  );

  return next;
}

/**
 * Minimal, reversible `nde-v5/prompts.ts` transform:
 * 1) Brain Tick `⑦` handoff line: uses `getFocusDisplayLabel(converged)` and strictly factual
 *    `exitReason`-based wording for `recentClosedFocuses` (neutral on legacy saves without `exitReason`).
 * 2) Sync `syncConvergedHint`: builds an evidence-grounded verification block for BOTH `converged`
 *    and `candidate` using existing sources (displayFocus, bound sparks, strictly filtered confirmed
 *    same-line facts excluding `belief`/`hypothesis`/`plan`/`uncertain`, explicit mixed-floor warning,
 *    and explicit permission to remain uncertain).
 */
export function transformPromptsSourceForFocusHandoff(source) {
  let next = source;

  next = replaceExactOnceStrict(
    next,
    `import {
  filterEligibleSparksByPrerequisites,
  formatTailConditionalOperatorsSection,
  sanitizeFunnelState,
} from "./funnel";`,
    `import {
  doesFocusMatch,
  filterEligibleSparksByPrerequisites,
  formatTailConditionalOperatorsSection,
  getFocusDisplayLabel,
  getFocusIdentityNames,
  isSparkBoundToFocus,
  sanitizeFunnelState,
} from "./funnel";`,
    "prompts:import_focus_helpers"
  );

  // 1) Brain Tick `⑦` handoff line (factual exit reasons + displayFocus)
  next = replaceExactOnceStrict(
    next,
    `  const funnelHandoffLine =
    funnelState.mode === "converged" && funnelState.converged
      ? \`⑦ 自然收束焦点（大披萨纵深模式）：当前聚焦「\${funnelState.converged.focus}」（F\${funnelState.converged.enteredFloor} 起；已落地 L0：\${funnelState.converged.landedL0Summary || "前两轮已实质推进"}；请以玩家真实选择为起点向下深挖并兼顾横向衍生，按需保留少量有价值的平行方向与标 [退路] 的低重力换气/转场切口，切忌倒带重演 L0 或强行锁死恋爱/阴谋线\${
          funnelState.converged.unengagedBoxes > 0
            ? \`；⚠️ 已连续 \${funnelState.converged.unengagedBoxes} 盒未见玩家继续碰此焦点，若本盒仍冷请无痛放手\`
            : ""
        }）\`
      : funnelState.mode === "candidate" && funnelState.candidate
        ? \`⑦ 当前观察焦点（尚未收束）：正在观察玩家对「\${funnelState.candidate.focus}」的兴趣（\${
            !funnelState.candidate.hasStructuredHook &&
            (funnelState.candidate.sourceSparkIds?.length || 0) > 0
              ? (funnelState.candidate.sourceSparkIds || []).every((id) => {
                  const sp = (state.macro.sparks || []).find((s) => s.id === id);
                  return Boolean(sp && sp.status === "consumed");
                })
                ? "前序切口已核销，尚未确认玩家本人投入"
                : "正文已起手，尚未确认玩家本人投入"
              : \`已见 \${funnelState.candidate.engagedTurns} 轮信号\`
          }\${
            funnelState.candidate.evidenceExcerpts?.length
              ? \`：\${funnelState.candidate.evidenceExcerpts.slice(-1)[0]}\`
              : ""
          }）；保持多向铺开，同时保留自然二次接触机会，切忌提前锁线\`
        : (funnelState.recentClosedFocuses || []).length > 0
          ? (() => {
              const latestClosed = funnelState.recentClosedFocuses![funnelState.recentClosedFocuses!.length - 1];
              if (ctx.lastFloor - latestClosed.floor <= 8) {
                return \`⑦ 近期焦点松手记录：「\${latestClosed.focus}」已于 F\${latestClosed.floor} \${
                  latestClosed.outcome === "aborted"
                    ? "因玩家无意深挖而无痛放手（勿再反复推销）"
                    : latestClosed.outcome === "pivoted"
                      ? "经玩家主动转向安全退回多向铺开"
                      : "自然收束落幕"
                }\`;
              }
              return "";
            })()
          : "";`,
    `  const funnelHandoffLine =
    funnelState.mode === "converged" && funnelState.converged
      ? \`⑦ 自然收束焦点（大披萨纵深模式）：当前聚焦「\${getFocusDisplayLabel(funnelState.converged)}」（F\${funnelState.converged.enteredFloor} 起；已落地 L0：\${funnelState.converged.landedL0Summary || "前两轮已实质推进"}；请以玩家真实选择为起点向下深挖并兼顾横向衍生，按需保留少量有价值的平行方向与标 [退路] 的低重力换气/转场切口，切忌倒带重演 L0 或强行锁死恋爱/阴谋线\${
          funnelState.converged.unengagedBoxes > 0
            ? \`；⚠️ 已连续 \${funnelState.converged.unengagedBoxes} 盒未见玩家继续碰此焦点，若本盒仍冷请无痛放手\`
            : ""
        }）\`
      : funnelState.mode === "candidate" && funnelState.candidate
        ? \`⑦ 当前观察焦点（尚未收束）：正在观察玩家对「\${funnelState.candidate.focus}」的兴趣（\${
            !funnelState.candidate.hasStructuredHook &&
            (funnelState.candidate.sourceSparkIds?.length || 0) > 0
              ? (funnelState.candidate.sourceSparkIds || []).every((id) => {
                  const sp = (state.macro.sparks || []).find((s) => s.id === id);
                  return Boolean(sp && sp.status === "consumed");
                })
                ? "前序切口已核销，尚未确认玩家本人投入"
                : "正文已起手，尚未确认玩家本人投入"
              : state.micro.staleOnstageDirection
                ? \`已见 \${funnelState.candidate.engagedTurns} 轮信号，旧舞台已因换场静音，继续观察同一未完事项\`
                : \`已见 \${funnelState.candidate.engagedTurns} 轮信号\`
          }\${
            funnelState.candidate.evidenceExcerpts?.length
              ? \`：\${funnelState.candidate.evidenceExcerpts.slice(-1)[0]}\`
              : ""
          }）；保持多向铺开，同时保留自然二次接触机会，切忌提前锁线\`
        : (funnelState.recentClosedFocuses || []).length > 0
          ? (() => {
              const latestClosed = funnelState.recentClosedFocuses![funnelState.recentClosedFocuses!.length - 1];
              if (ctx.lastFloor - latestClosed.floor <= 8) {
                const reasonDesc = (() => {
                  switch (latestClosed.exitReason) {
                    case "player_withdrawing":
                      return "退出聚焦并退回多向铺开（依据：场记标记 player_stance=withdrawing；除非玩家后续主动重提，勿再反复推销旧线）";
                    case "safe_exit":
                      return "通过低重力退路退出聚焦并退回多向铺开（依据：已核销退路切口；勿立刻拉回旧焦点）";
                    case "scene_shifted":
                      return "因场景或阶段切换退出当前聚焦并退回多向铺开（依据：scene_shifted=true，本轮未见明确拒绝信号；旧舞台载体可能已失效，但是否已办完、改换做法、暂存未来约定或另有去向，请以近期正文与台账为准，勿臆断玩家已主动放弃）";
                    case "unengaged_timeout":
                      return "因连续 2 盒未见玩家继续碰此焦点而无痛退出并退回多向铺开（防沉没成本，勿反复推销）";
                    case "brain_spread":
                      return "由编剧标记收束并退回多向铺开（事项可能已告一段落或转入常规承接）";
                    case "brain_abort":
                      return "由编剧标记止损并退回多向铺开（勿再反复推销）";
                    case "directed_ended":
                      return "结束圆桌授权序列并退回多向铺开";
                    default:
                      return latestClosed.outcome === "aborted"
                        ? "结束聚焦并退回多向铺开（旧档记录：未再深挖或止损；勿强行反复推销）"
                        : latestClosed.outcome === "pivoted"
                          ? "退出聚焦并退回多向铺开（旧档记录未细分具体原因，请结合近期正文判断是换场、已办完还是主动转向）"
                          : "结束当前聚焦并退回多向铺开（旧档记录：阶段收束）";
                  }
                })();
                return \`⑦ 近期焦点松手记录：「\${latestClosed.focus}」已于 F\${latestClosed.floor} \${reasonDesc}\`;
              }
              return "";
            })()
          : "";`,
    "prompts:brain_tick_factual_exit_handoff"
  );

  // 2) Sync verification block: evidence-grounded target for BOTH converged and candidate
  next = replaceExactOnceStrict(
    next,
    `  const syncConvergedHint =
    syncFunnel.mode === "converged" && syncFunnel.converged
      ? \`【当前聚焦焦点】「\${syncFunnel.converged.focus}」（player_stance 核验对象：务必先核对【本轮玩家输入】，仅评估玩家本人对本焦点的真实态度，勿把同场谈另一件事或 NPC 单方面拉回算作持续投入；若玩家已明显抽身或转向别处，请优先选标有「低重力退路/换气切口」的卡平滑过渡，不必动辄 replan_urgent）\`
      : syncFunnel.mode === "candidate" && syncFunnel.candidate
        ? \`【当前观察焦点（未收束）】正在观察玩家是否对「\${syncFunnel.candidate.focus}」产生持续兴趣\${candidateProseOnlyTag}\${boundCandidateBrief}\${
            syncFunnel.candidate.evidenceExcerpts?.length
              ? \`；前序线索：\${syncFunnel.candidate.evidenceExcerpts.slice(-1)[0]}\`
              : ""
          }。核验 player_stance 时务必对照下方【本轮玩家输入】，只看玩家本人对这一个观察对象做过什么：若玩家在同场认真追问/投入的是另一件事、而本对象只是 NPC 顺手推进或拉回，绝不可填 "investing"（按玩家对本对象的实际态度填 "observing" / "uninvolved" / "withdrawing"）；若玩家主动围绕本对象推进、协商或改换地点/方式参与，即使更换载体也填 "investing"。若气氛合适可顺手提供自然二次接触机会，但严禁强行推卡或替玩家锁线。\`
        : "";`,
    `  const collectSameLineGroundedFacts = (
    focusLabels: string[],
    focusEntities: string[],
    relevantFloors: number[],
    boundSparks: SparkItem[]
  ): { groundedLines: string[]; excludedNonFactCount: number; hasMixedFloorRisk: boolean } => {
    const floorSet = new Set(relevantFloors.filter((f) => typeof f === "number" && f >= 0));
    const recentFacts = Array.isArray(state.micro.recentFacts) ? state.micro.recentFacts : [];
    const recentSeeds = Array.isArray(state.micro.improvSeeds) ? state.micro.improvSeeds : [];
    const groundedLines: string[] = [];
    let excludedNonFactCount = 0;
    let hasMixedFloorRisk = false;

    for (const rec of recentFacts.slice(-10)) {
      if (!rec || !rec.fact?.trim()) continue;
      const matchesLine =
        floorSet.has(rec.floor) ||
        focusLabels.some((lbl) => doesFocusMatch(lbl, focusEntities, rec.fact, [])) ||
        boundSparks.some((sp) =>
          Boolean(
            (sp.focusTag && rec.fact.includes(sp.focusTag)) ||
              (sp.sourceId && sp.sourceId.length >= 2 && rec.fact.includes(sp.sourceId))
          )
        );
      if (!matchesLine) continue;
      const isObjectiveFact =
        (!rec.epistemicType || rec.epistemicType === "fact") && rec.certainty !== "uncertain";
      if (!isObjectiveFact) {
        excludedNonFactCount += 1;
        continue;
      }
      const sameFloorForeignSeed = recentSeeds.some(
        (seed) =>
          seed &&
          seed.floor === rec.floor &&
          seed.detail?.trim() &&
          !focusLabels.some((lbl) => doesFocusMatch(lbl, focusEntities, seed.detail, []))
      );
      if (sameFloorForeignSeed) {
        hasMixedFloorRisk = true;
      }
      groundedLines.push(\`F\${rec.floor}: \${rec.fact.trim().slice(0, 96)}\`);
    }
    return {
      groundedLines: groundedLines.slice(-2),
      excludedNonFactCount,
      hasMixedFloorRisk,
    };
  };

  const syncConvergedHint =
    syncFunnel.mode === "converged" && syncFunnel.converged
      ? (() => {
          const cv = syncFunnel.converged;
          const cvDisplay = getFocusDisplayLabel(cv);
          const cvAliases = getFocusIdentityNames(cv);
          const cvBoundSparks = (state.macro.sparks || []).filter(
            (s) =>
              s &&
              s.sourceType !== "trace" &&
              !s.isSafeExit &&
              (s.status === "consumed" || s.inProgress) &&
              cvAliases.some((alias) => isSparkBoundToFocus(s, alias, cv.entities || []))
          );
          const cvSparkBrief =
            cvBoundSparks.length > 0
              ? \`；同线切口回执（仅表演出状态，不等于玩家仍想继续）：\${cvBoundSparks
                  .slice(-2)
                  .map(
                    (s) =>
                      \`\${s.id}\${s.status === "consumed" ? "（已核销）" : "（进行中）"}「\${(
                        s.focusTag ||
                        s.sourceId ||
                        s.onstage_spark
                      )
                        .trim()
                        .slice(0, 48)}」\`
                  )
                  .join("、")}\`
              : "";
          const { groundedLines, excludedNonFactCount, hasMixedFloorRisk } =
            collectSameLineGroundedFacts(
              cvAliases,
              cv.entities || [],
              [...(cv.landedL0Floors || []), cv.enteredFloor, cv.lastActiveFloor],
              cvBoundSparks
            );
          const landedEvidencePart =
            groundedLines.length > 0
              ? \`；同线已落地事实（仅表已发生，不等于玩家本人想继续）：\${groundedLines.join(" / ")}\`
              : cv.landedL0Summary
                ? \`；前序已落地背景（仅作事实参照）：\${cv.landedL0Summary.slice(0, 120)}\`
                : "";
          const nonFactGuardPart =
            excludedNonFactCount > 0
              ? "；同阶段主观判断/推测/NPC未执行计划已排除出兴趣依据"
              : "";
          const mixedGuardPart = hasMixedFloorRisk
            ? "；⚠️ 相关楼层混有别事，严禁把整段混合事实绑给本焦点"
            : "";
          return \`【当前聚焦焦点】「\${cvDisplay}」\${cvSparkBrief}\${landedEvidencePart}\${nonFactGuardPart}\${mixedGuardPart}（player_stance 核验对象：务必先核对【本轮玩家输入】，分清“已发生/正文替说/NPC单方计划”与“玩家本人想继续”——仅玩家本人围绕本未完事项继续推进或换地点/换办法办理时填 "investing"；明确拒绝、撤回旧玩法或改道放弃填 "withdrawing"；同场忙另一件事或仅 NPC 单方拉回填 "uninvolved"；若事情已自然办完、仅暂定未来约定或材料不足拿不准，容许不确定按实填 "observing"，勿硬判 "investing" 或 "withdrawing"；若玩家已明显抽身或转向别处，请优先选标有「低重力退路/换气切口」的卡平滑过渡，不必动辄 replan_urgent）\`;
        })()
      : syncFunnel.mode === "candidate" && syncFunnel.candidate
        ? (() => {
            const cand = syncFunnel.candidate;
            const { groundedLines, excludedNonFactCount, hasMixedFloorRisk } =
              collectSameLineGroundedFacts(
                [cand.focus],
                cand.entities || [],
                [cand.originFloor, cand.lastActiveFloor],
                boundCandidateSparks
              );
            const landedPart =
              groundedLines.length > 0
                ? \`；同线已落地事实（仅表已发生，不等于玩家想继续）：\${groundedLines.join(" / ")}\`
                : cand.evidenceExcerpts?.length
                  ? \`；前序线索：\${cand.evidenceExcerpts.slice(-1)[0]}\`
                  : "";
            const nonFactGuardPart =
              excludedNonFactCount > 0
                ? "；同阶段主观判断/推测/NPC未执行计划已排除出兴趣依据"
                : "";
            const mixedGuardPart = hasMixedFloorRisk
              ? "；⚠️ 同楼层混有另一件事，严禁把整段混合事实绑给本观察对象"
              : "";
            return \`【当前观察焦点（未收束）】正在观察玩家是否对「\${cand.focus}」产生持续兴趣\${candidateProseOnlyTag}\${boundCandidateBrief}\${landedPart}\${nonFactGuardPart}\${mixedGuardPart}。核验 player_stance 时务必对照下方【本轮玩家输入】，只看玩家本人对这一个观察对象做过什么，分清“发生过/正文替说/NPC计划”与“玩家本人想继续”：若玩家在同场认真追问/投入的是另一件事、而本对象只是 NPC 顺手推进或拉回，绝不可填 "investing"（按玩家对本对象的实际态度填 "observing" / "uninvolved" / "withdrawing"）；若玩家主动围绕本未完对象推进、协商或改换地点/方式参与，即使更换载体也填 "investing"；若事情已自然办完、仅留未来约定或材料不足，容许不确定填 "observing"。若气氛合适可顺手提供自然二次接触机会，但严禁强行推卡或替玩家锁线。\`;
          })()
        : "";`,
    "prompts:sync_grounded_verification_target"
  );

  return next;
}

/**
 * Creates an esbuild plugin loading production `nde-v5` with:
 * - mode === "baseline": untouched production `nde-v5` (`d2c2784`)
 * - mode === "handoff_fix": Track 1 description & exit handoff fix ONLY
 * - mode === "handoff_fix_plus_shift_observe": Track 1 + Track 2 scene-shift observation hold
 * - optional `withLiveScene`: also layers Build A's `live_scene` transforms underneath to verify
 *   anchor compatibility with `v5-choice + live_scene`.
 */
export function createFocusHandoffPlugin({ mode = "handoff_fix", withLiveScene = false } = {}) {
  if (!["baseline", "handoff_fix", "handoff_fix_plus_shift_observe"].includes(mode)) {
    throw new Error(`[focus-handoff] 未知运行时模式: ${String(mode)}`);
  }

  const enableHandoffFix = mode !== "baseline";
  const enableShiftObserve = mode === "handoff_fix_plus_shift_observe";

  const targets = {
    types: path.resolve(PROD_TYPES),
    funnel: path.resolve(PROD_FUNNEL),
    prompts: path.resolve(PROD_PROMPTS),
    state: path.resolve(PROD_STATE),
    llm: path.resolve(PROD_LLM),
    firewall: path.resolve(PROD_FIREWALL),
  };

  const relativeChoiceCandidate = path
    .relative(path.dirname(targets.prompts), CHOICE_CANDIDATE_MODULE)
    .replace(/\\/g, "/");
  const choiceImportPath = relativeChoiceCandidate.startsWith(".")
    ? relativeChoiceCandidate
    : `./${relativeChoiceCandidate}`;

  const hits = { types: 0, funnel: 0, prompts: 0, state: 0, llm: 0, firewall: 0 };

  // `nde-v5/types.ts` exports pure TypeScript types (elided by esbuild), so validate its anchors
  // eagerly right when the plugin is created so any upstream drift in `types.ts` fails loudly.
  if (enableHandoffFix) {
    transformTypesSourceForFocusHandoff(fs.readFileSync(targets.types, "utf8"));
    hits.types = 1;
  }

  const plugin = {
    name: `nde-focus-handoff-${mode}${withLiveScene ? "-live-scene" : ""}`,
    setup(build) {
      build.onLoad({ filter: /(types|funnel|prompts|state|llm|firewall)\.ts$/ }, async (args) => {
        const resolved = path.resolve(args.path);
        if (resolved === targets.types && enableHandoffFix) {
          const src = fs.readFileSync(args.path, "utf8");
          return {
            contents: transformTypesSourceForFocusHandoff(src),
            loader: "ts",
            resolveDir: path.dirname(args.path),
          };
        }
        if (resolved === targets.funnel && enableHandoffFix) {
          hits.funnel += 1;
          const src = fs.readFileSync(args.path, "utf8");
          return {
            contents: transformFunnelSourceForFocusHandoff(src, { enableShiftObserve }),
            loader: "ts",
            resolveDir: path.dirname(args.path),
          };
        }
        if (resolved === targets.prompts && (enableHandoffFix || withLiveScene)) {
          hits.prompts += 1;
          let src = fs.readFileSync(args.path, "utf8");
          if (withLiveScene) {
            src = transformPromptsSourceForChoice(src, choiceImportPath);
          }
          if (enableHandoffFix) {
            src = transformPromptsSourceForFocusHandoff(src);
          }
          return {
            contents: src,
            loader: "ts",
            resolveDir: path.dirname(args.path),
          };
        }
        if (resolved === targets.state && (enableHandoffFix || withLiveScene)) {
          hits.state += 1;
          let src = fs.readFileSync(args.path, "utf8");
          if (withLiveScene) {
            src = transformStateSourceForLiveScene(src);
          }
          if (enableHandoffFix) {
            src = transformStateSourceForFocusHandoff(src);
          }
          return {
            contents: src,
            loader: "ts",
            resolveDir: path.dirname(args.path),
          };
        }
        if (resolved === targets.llm && withLiveScene) {
          hits.llm += 1;
          const src = fs.readFileSync(args.path, "utf8");
          return {
            contents: transformLlmSourceForLiveScene(src),
            loader: "ts",
            resolveDir: path.dirname(args.path),
          };
        }
        if (resolved === targets.firewall && withLiveScene) {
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
    assertExpectedIntercepts() {
      const expected = {
        types: enableHandoffFix ? 1 : 0,
        funnel: enableHandoffFix ? 1 : 0,
        prompts: enableHandoffFix || withLiveScene ? 1 : 0,
        state: enableHandoffFix || withLiveScene ? 1 : 0,
        llm: withLiveScene ? 1 : 0,
        firewall: withLiveScene ? 1 : 0,
      };
      for (const [key, exp] of Object.entries(expected)) {
        if (hits[key] !== exp) {
          throw new Error(
            `[focus-handoff:${mode}] 预期拦截 nde-v5/${key}.ts ${exp} 次，实际 ${hits[key]} 次`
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
 * Loads the target runtime (`baseline`, `handoff_fix`, or `handoff_fix_plus_shift_observe`,
 * optionally layered over `live_scene`) into a clean in-memory Node VM sandbox.
 * Zero files written to disk; zero Node built-ins accessible inside the sandbox.
 */
export async function loadFocusHandoffRuntime({
  mode = "handoff_fix",
  withLiveScene = false,
} = {}) {
  const { plugin, assertExpectedIntercepts, getHits } = createFocusHandoffPlugin({
    mode,
    withLiveScene,
  });

  const extraFunnelExports =
    mode === "baseline" ? "" : ", getFocusDisplayLabel, getFocusIdentityNames";
  const extraStateExports = withLiveScene ? ", isLiveSceneContinue" : "";

  const entrySource = `
    export { buildBrainInitPrompt, buildBrainTickPrompt, buildSyncPrompt } from "./nde-v5/prompts.ts";
    export { validateAndSanitizeSyncResult, parseBrainProseOutput } from "./nde-v5/llm.ts";
    export {
      advanceFunnelOnSync,
      doesFocusMatch,
      formatFunnelBoardSummary,
      isSparkBoundToFocus,
      migrateV533StateFields,
      reconcileFunnelOnBrainMerge,
      sanitizeFunnelState,
      selectTailConditionalOperators${extraFunnelExports}
    } from "./nde-v5/funnel.ts";
    export {
      adoptDirectedDraftState,
      applySyncResult,
      createDefaultApiSettings,
      createDefaultState,
      evaluateBrainWakeup,
      incrementShownSparks,
      mergeBrainPayload,
      rollbackToFloor,
      saveFloorCheckpoint${extraStateExports}
    } from "./nde-v5/state.ts";
    export { compileAdvisoryCompass, getKeepBlankState } from "./nde-v5/firewall.ts";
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

  assertExpectedIntercepts();

  const code = result.outputFiles[0].text;
  const sandboxModule = { exports: {} };
  const script = new vm.Script(code, {
    filename: `focus-handoff-${mode}${withLiveScene ? "-live" : ""}.cjs`,
  });
  script.runInNewContext({
    exports: sandboxModule.exports,
    module: sandboxModule,
    require: () => {
      throw new Error("[focus-handoff] 运行时产物不得动态 require 任何 Node 模块");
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

  return {
    mode,
    withLiveScene,
    hits: getHits(),
    ...sandboxModule.exports,
  };
}
