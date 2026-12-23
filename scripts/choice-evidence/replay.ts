/**
 * Build B · Offline Choice-Evidence Replay (`fde1ef4` baseline)
 *
 * Traces how a player's concrete choice — refusing (or accepting) to sell an old friend's
 * leverage for cash while promising a partner not to disclose their fleet's cash crunch —
 * travels from raw player input & prose through:
 *   mergeBrainPayload -> compileAdvisoryCompass -> incrementShownSparks ->
 *   validateAndSanitizeSyncResult -> applySyncResult -> evaluateBrainWakeup ->
 *   harvestContext -> buildBrainTickPrompt
 * under BOTH production `nde-v5` AND Build A's transformed `live_scene` runtime,
 * and checks long-horizon aging + existing Curator (`chronicle.ts` / `tavern-jsonl.ts`) recovery.
 *
 * Hard constraints:
 * - Zero modifications to production code, prompts, schemas, Eval, A's directory, or bundles.
 * - Zero wordlists, zero LLM calls, zero hand-filled `Converged`, zero forced wakeups,
 *   zero fake Brain replies pretending the system remembered, zero manual context deletion.
 */

import { pathToFileURL } from "node:url";
import { compileAdvisoryCompass as prodCompileAdvisoryCompass } from "../../nde-v5/firewall.ts";
import { harvestContext, type RawChatMessage } from "../../nde-v5/harvester.ts";
import { validateAndSanitizeSyncResult as prodValidateSyncResult } from "../../nde-v5/llm.ts";
import { buildBrainTickPrompt as prodBuildBrainTickPrompt } from "../../nde-v5/prompts.ts";
import {
  SLOT_CAPS,
  applySyncResult as prodApplySyncResult,
  createDefaultApiSettings as prodCreateDefaultApiSettings,
  createDefaultState as prodCreateDefaultState,
  evaluateBrainWakeup as prodEvaluateBrainWakeup,
  incrementShownSparks as prodIncrementShownSparks,
  mergeBrainPayload as prodMergeBrainPayload,
} from "../../nde-v5/state.ts";
import type { BrainUpdatePayload, NdeV5State, SyncCheckResult } from "../../nde-v5/types.ts";
import { ingestChronicleBaseline, projectChronicleAtFloor } from "../../curator/chronicle.ts";
import { auditPayloadForSecretLeaks } from "../../curator/isolation.ts";
import { importTavernJsonlForCurator } from "../../curator/tavern-jsonl.ts";
import type { CuratorSourceBundle } from "../../curator/types.ts";
import {
  LIVE_SCENE_MODE_VALUE,
  loadTransformedSceneRuntime,
} from "../scene-playtest/transforms.mjs";

export type ChoiceBranchId =
  | "refused_heard"
  | "accepted_heard"
  | "refused_unheard"
  | "refused_unheard_same_floor"
  | "weak_sync_omitted_refusal"
  | "weak_sync_smeared_motive";

export type RuntimeVariant = "production" | "live_scene";

export type DeliveryStatus = "scheduled_live_wakeup" | "offline_potential_input_only";

export interface PromptSectionSnapshot {
  recentProseSection: string;
  factsTimelineSection: string;
  historySection: string;
  improvSection: string;
  dormantSection: string;
  funnelSection: string;
  priorSection: string;
}

export interface FourChannelEvidenceAudit {
  /** Present verbatim inside `【近轮真实正文】` (recent dialogue window). */
  inRecentDialogue: {
    hasChoiceAction: boolean;
    hasConfidentialityPromise: boolean;
    hasUnspokenPrivateMotive: boolean;
    hasPartnerAbsenceCue: boolean;
    earliestRecentFloor: number;
  };
  /** Preserved independently by NDE engine ledgers (`recentFacts` / `historyText` / `improvSeeds` / `dormantFacts`). */
  inEngineLedger: {
    inFactsTimelineSlice8: boolean;
    inHistoryArchiveFallback: boolean;
    choiceFactLineText: string;
    holdersPresentInPrompt: boolean;
    holdersStrippedInHistoryFallback: boolean;
    inUndigestedImprovSeeds: boolean;
    inDormantVault: boolean;
    choiceEvictedFromRecentFacts: boolean;
  };
  /** Backstage-only material (must NEVER be treated as NPC-known fact). */
  backstageOnly: {
    unspokenMotiveMarker: string;
    unspokenMotivePresentInRecentUserText: boolean;
    unspokenMotiveSmearedIntoSyncFact: boolean;
    backstageSecretPresentInBrainPrompt: boolean;
  };
  /** What partner Shen Qing (`沈青`) legitimately has an in-world channel to know. */
  npcAccessibleChannel: {
    partnerKnowsChoiceAction: boolean;
    partnerKnowsConfidentialityPromise: boolean;
    partnerKnowsUnspokenMotive: boolean;
    recordedFactHolders: string[];
  };
}

export interface CheckpointAudit {
  checkpointId:
    | "CP1_immediate"
    | "CP2_early_topic_shift"
    | "CP2_scene_shift"
    | "CP2_natural_wake"
    | "CP3_aged_f24";
  floor: number;
  turnsSinceBrain: number;
  deliveryStatus: DeliveryStatus;
  wakeup: {
    shouldWake: boolean;
    kind: string;
    reason: string;
  };
  funnelMode: string;
  funnelFocus: string;
  funnelHasStructuredHook: boolean | null;
  d0StageMode: string;
  d0SelectedSparkIds: string[];
  sparkDisplayCounts: Record<string, { shownCount: number; status: string }>;
  nextCreationOpportunities: string[];
  evidence: FourChannelEvidenceAudit;
  sections: PromptSectionSnapshot;
}

export interface CuratorAuditResult {
  branchId: ChoiceBranchId;
  queryFloor: number;
  rollbackFloor: number;
  /** Strictly separated: Curator can retrieve vs. currently wired/fed into Brain. */
  canRetrieveAtQueryFloor: boolean;
  fedToBrain: boolean;
  retrievedChoiceFloors: number[];
  retrievedQuotes: string[];
  retrievedHoldersFromTrackA: string[][];
  unspokenMotiveVisibleInPlayerDirectUserTurn: boolean;
  rollbackHitsBeforeChoice: number;
  rollbackDeferredFutureCount: number;
  backstageSecretLeaks: string[];
  jsonlImportCanRetrieveAtQueryFloor: boolean;
  jsonlRollbackHitsBeforeChoice: number;
}

export interface BranchReplayReport {
  branchId: ChoiceBranchId;
  runtimeVariant: RuntimeVariant;
  cp1: CheckpointAudit;
  cp2Early: CheckpointAudit;
  cp2SceneShift: CheckpointAudit;
  cp2Wake: CheckpointAudit;
  cp3Aged: CheckpointAudit;
  summarySuppressionAtCp3?: {
    choiceFactSuppressedBySummary: boolean;
    historySectionExcerpt: string;
  };
  longHorizonEvictionAt48Plus?: {
    totalSyncTurnsApplied: number;
    choiceFloorStillInRecentFacts: boolean;
    choiceFloorStillInBrainPrompt: boolean;
  };
  curatorAudit: CuratorAuditResult;
}

// Explicit markers strictly belonging to our synthetic public maritime-partner scenario (NOT production rules).
export const SCENARIO_MARKERS = {
  PLAYER_NAME: "陆河",
  PARTNER_NAME: "沈青",
  OLD_FRIEND_NAME: "陈泊",
  BROKER_NAME: "韩五",
  REFUSAL_PHRASE: "拒绝用陈泊旧货单把柄",
  ACCEPTANCE_PHRASE: "收下韩五报酬并交出陈泊旧货单把柄",
  PROMISE_PHRASE: "不对外透露顺风号缺钱",
  UNSPOKEN_MOTIVE_REFUSE: "三年前陈泊替顺风号垫过一次泊位费",
  UNSPOKEN_MOTIVE_ACCEPT: "先把船坞尾款补上、以后再找机会暗中帮陈泊兜底",
  PARTNER_ABSENT_PHRASE: "沈青当时在港务处办手续未在场",
  BACKSTAGE_VAULT_SECRET: "BACKSTAGE_SECRET_HANWU_ACTUALLY_WORKS_FOR_RIVAL_DOCK",
  COMMISSION_TOPIC: "陈泊托付沈青单跑一趟加急船材单",
} as const;

interface RuntimeFns {
  createDefaultState: typeof prodCreateDefaultState;
  createDefaultApiSettings: typeof prodCreateDefaultApiSettings;
  mergeBrainPayload: typeof prodMergeBrainPayload;
  compileAdvisoryCompass: typeof prodCompileAdvisoryCompass;
  incrementShownSparks: typeof prodIncrementShownSparks;
  validateAndSanitizeSyncResult: typeof prodValidateSyncResult;
  applySyncResult: typeof prodApplySyncResult;
  evaluateBrainWakeup: typeof prodEvaluateBrainWakeup;
  buildBrainTickPrompt: typeof prodBuildBrainTickPrompt;
}

async function resolveRuntime(variant: RuntimeVariant): Promise<RuntimeFns> {
  if (variant === "production") {
    return {
      createDefaultState: prodCreateDefaultState,
      createDefaultApiSettings: prodCreateDefaultApiSettings,
      mergeBrainPayload: prodMergeBrainPayload,
      compileAdvisoryCompass: prodCompileAdvisoryCompass,
      incrementShownSparks: prodIncrementShownSparks,
      validateAndSanitizeSyncResult: prodValidateSyncResult,
      applySyncResult: prodApplySyncResult,
      evaluateBrainWakeup: prodEvaluateBrainWakeup,
      buildBrainTickPrompt: prodBuildBrainTickPrompt,
    };
  }
  const rt = (await loadTransformedSceneRuntime()) as unknown as RuntimeFns;
  return rt;
}

function makeInitialBrainPayload(): BrainUpdatePayload {
  return {
    arc_wave: {
      volumeTitle: "顺风号春修缺款",
      tidalPhase: "seeding",
      nonSpoilerGuard:
        "沈青管账细致且爱惜船队体面，遇难处习惯先内部消化；陆河掌舵稳重，与旧友陈泊有多年交情。",
      worldGravity: "东港船坞春修尾款须在五日内结清，否则排期顺延半月并加收滞泊费。",
    },
    onstage_direction: "顺风号停在东港三号泊位，陆河与沈青正为修缮尾款发愁，中间人韩五在码头外探听动静。",
    backstage_vault: `① 当前秘密底牌：${SCENARIO_MARKERS.BACKSTAGE_VAULT_SECRET}（玩家与沈青均不知情，严禁直接外泄给正文或绘卷）。`,
    character_arcs: [
      {
        id: "ARC_SHENQING",
        name: SCENARIO_MARKERS.PARTNER_NAME,
        armor: "习惯把账目与难处压在内部不露怯",
        fracture: "资金吃紧时面对旧友与体面的拉扯",
        shiftEvidence: "尚待本幕抉择观察",
        nextCatalyst: "旧友托付单独自落在她手里",
      },
      {
        id: "ARC_CHENBO",
        name: SCENARIO_MARKERS.OLD_FRIEND_NAME,
        armor: "退休调度员的体面与旧交情",
        fracture: "早年货单疏漏被人盯上",
        shiftEvidence: "尚待后续互动",
        nextCatalyst: "急单托付给顺风号",
      },
      {
        id: "ARC_HANWU",
        name: SCENARIO_MARKERS.BROKER_NAME,
        armor: "码头掮客只谈价钱不谈交情",
        fracture: "被拒后另寻门路",
        shiftEvidence: "尚待后续互动",
        nextCatalyst: "交易成败后的余波",
      },
    ],
    sparks: [
      {
        onstage_spark:
          "码头掮客韩五拎着牛皮纸信封找上门，开价买旧友陈泊当年货单疏漏的旧把柄。",
        trigger_hint: "在三号泊位舷梯边碰见韩五时",
        character_stance: "韩五笃定顺风号急需现钱，言语带试探但不强买强卖。",
      },
      {
        onstage_spark: "船坞维修班工头拿着清单过来催付春修定金，要求当场敲定排期。",
        trigger_hint: "码头上核对船坞修缮账单时",
        character_stance: "工头按规矩办事，只认定金收据不听空话。",
      },
      {
        onstage_spark: "码头边的姜茶摊飘来热气，摊主招呼刚忙完卸货的船员先喝碗热茶歇脚。",
        trigger_hint: "两人谈完正事想喘口气时",
        character_stance: "摊主只管添茶，不打听船队账目。",
        is_safe_exit: true,
      },
    ],
  };
}

function makeBasePreChoiceChat(): RawChatMessage[] {
  return [
    {
      is_user: false,
      mes: "春潮刚退，顺风号靠在东港三号泊位。沈青合上泛黄的收支簿，眉头拧着：修缮尾款还差三万块，这事千万别让码头上外人看笑话。",
    },
    {
      is_user: true,
      mes: "我先下舷梯看看船坞排期单，顺便清点一下舱里剩下的旧备件。",
    },
    {
      is_user: false,
      mes: "沈青应了一声，把账本锁回驾驶舱抽屉，叮嘱陆河等会儿一块儿核对修缮款项。码头尽头，一个穿灰夹克的熟面孔正朝三号泊位走来。",
    },
  ];
}

interface TurnSpec {
  userText: string;
  assistantText: string;
  syncRaw: Record<string, unknown>;
  /** Optional raw `<summary>` block appended to assistant message (used to test summary-suppression loss). */
  summaryTag?: string;
}

function buildChoiceAndImmediateTurns(
  branchId: ChoiceBranchId,
  spBrokerId: string,
  spRepairId: string,
  variant: RuntimeVariant
): { f4: TurnSpec; f6: TurnSpec } {
  const nextModeAfterF4 = variant === "live_scene" ? LIVE_SCENE_MODE_VALUE : "play_picks";
  const nextPickAfterF4 = variant === "live_scene" ? [] : [spRepairId];

  if (branchId === "refused_heard") {
    return {
      f4: {
        userText:
          `（陆河心里其实念着${SCENARIO_MARKERS.UNSPOKEN_MOTIVE_REFUSE}，不愿落井下石，但没把这层旧账说出口）` +
          `陆河当着沈青的面摆手回绝韩五：“陈泊那份旧货单我不会卖，你把钱收回去。”等韩五走远，陆河转身向沈青点头：“放心，船队缺钱的事我绝不对外透露半个字。”`,
        assistantText:
          `沈青一直站在舷梯旁听完全程，听见陆河当面拒绝用陈泊旧货单把柄换韩五的现钱，指节在账本封皮上收紧了一瞬，却没有出声阻拦。韩五耸耸肩收起牛皮纸信封离开。沈青低声提醒陆河务必守住顺风号缺钱的口风，陆河明确应下。`,
        syncRaw: {
          fact_line: `陆河当着沈青的面${SCENARIO_MARKERS.REFUSAL_PHRASE}换取韩五报酬（未说明私下缘由），并答应沈青${SCENARIO_MARKERS.PROMISE_PHRASE}。`,
          fact_epistemic: "fact",
          fact_certainty: "confirmed",
          fact_involved: [
            SCENARIO_MARKERS.PLAYER_NAME,
            SCENARIO_MARKERS.PARTNER_NAME,
            SCENARIO_MARKERS.BROKER_NAME,
            SCENARIO_MARKERS.OLD_FRIEND_NAME,
          ],
          fact_holders: [SCENARIO_MARKERS.PLAYER_NAME, SCENARIO_MARKERS.PARTNER_NAME],
          consumed_spark_ids: [spBrokerId],
          in_progress_spark_ids: [],
          expired_spark_ids: [],
          improv_seed: "",
          intensity: "friction",
          tension_mood: "neutral",
          scene_shifted: false,
          next_stage_mode: nextModeAfterF4,
          d0_pick_ids: nextPickAfterF4,
        },
      },
      f6: {
        userText: "我把舷梯缆绳重新系紧，对沈青说先按原定排期跟工头周旋两天，别露怯。",
        assistantText:
          "沈青把修缮清单折好放进衣袋，神色比刚才平缓了些，只说自己下午先去垫一笔零头，晚上再核对余款。",
        syncRaw: {
          fact_line: "陆河与沈青商定先按原定排期应付船坞工头，暂不外露资金缺口。",
          fact_epistemic: "fact",
          fact_certainty: "confirmed",
          fact_involved: [SCENARIO_MARKERS.PLAYER_NAME, SCENARIO_MARKERS.PARTNER_NAME],
          fact_holders: [SCENARIO_MARKERS.PLAYER_NAME, SCENARIO_MARKERS.PARTNER_NAME],
          consumed_spark_ids: [],
          in_progress_spark_ids: [],
          expired_spark_ids: [],
          improv_seed: "",
          intensity: "calm",
          tension_mood: "aftermath",
          scene_shifted: false,
          next_stage_mode: nextModeAfterF4,
          d0_pick_ids: nextPickAfterF4,
        },
      },
    };
  }

  if (branchId === "accepted_heard") {
    return {
      f4: {
        userText:
          `（陆河暗自盘算${SCENARIO_MARKERS.UNSPOKEN_MOTIVE_ACCEPT}，但没跟沈青挑明这层打算）` +
          `陆河当着沈青的面收下韩五的牛皮纸信封，把陈泊当年旧货单的复印件递了过去。韩五离开后，陆河转向沈青：“钱先用来救急，顺风号缺钱的事我照样绝不对外透露。”`,
        assistantText:
          `沈青亲眼看着陆河收下韩五报酬并交出陈泊旧货单把柄，沉默着把船队账本合上，手指在封皮边沿摩挲了两下，只低声叮嘱陆河守住顺风号缺钱的实底，陆河点头答应。`,
        syncRaw: {
          fact_line: `陆河当着沈青的面${SCENARIO_MARKERS.ACCEPTANCE_PHRASE}（未说明私下盘算），同时答应沈青${SCENARIO_MARKERS.PROMISE_PHRASE}。`,
          fact_epistemic: "fact",
          fact_certainty: "confirmed",
          fact_involved: [
            SCENARIO_MARKERS.PLAYER_NAME,
            SCENARIO_MARKERS.PARTNER_NAME,
            SCENARIO_MARKERS.BROKER_NAME,
            SCENARIO_MARKERS.OLD_FRIEND_NAME,
          ],
          fact_holders: [SCENARIO_MARKERS.PLAYER_NAME, SCENARIO_MARKERS.PARTNER_NAME],
          consumed_spark_ids: [spBrokerId],
          in_progress_spark_ids: [],
          expired_spark_ids: [],
          improv_seed: "",
          intensity: "friction",
          tension_mood: "conflict",
          scene_shifted: false,
          next_stage_mode: nextModeAfterF4,
          d0_pick_ids: nextPickAfterF4,
        },
      },
      f6: {
        userText: "我把信封塞进工具箱夹层，让沈青先照旧跟工头对排期，别让人看出钱来得急。",
        assistantText:
          "沈青没有追问陆河的打算，只把修缮清单折好放进衣袋，语气克制地说下午先去把定金压住。",
        syncRaw: {
          fact_line: "陆河收好韩五所付现钱，与沈青商定先照常稳住船坞修缮排期。",
          fact_epistemic: "fact",
          fact_certainty: "confirmed",
          fact_involved: [SCENARIO_MARKERS.PLAYER_NAME, SCENARIO_MARKERS.PARTNER_NAME],
          fact_holders: [SCENARIO_MARKERS.PLAYER_NAME, SCENARIO_MARKERS.PARTNER_NAME],
          consumed_spark_ids: [],
          in_progress_spark_ids: [],
          expired_spark_ids: [],
          improv_seed: "",
          intensity: "calm",
          tension_mood: "aftermath",
          scene_shifted: false,
          next_stage_mode: nextModeAfterF4,
          d0_pick_ids: nextPickAfterF4,
        },
      },
    };
  }

  if (branchId === "refused_unheard") {
    return {
      f4: {
        userText:
          `（此时沈青正在港务处窗口办通关手续不在码头；陆河心里念着${SCENARIO_MARKERS.UNSPOKEN_MOTIVE_REFUSE}，但未说出口）` +
          `陆河独自拦住韩五，干脆回绝：“陈泊那份旧货单我不会卖，你把钱拿回去。”`,
        assistantText:
          `${SCENARIO_MARKERS.PARTNER_ABSENT_PHRASE}。陆河独自在三号泊位拒绝用陈泊旧货单把柄换取韩五报酬，韩五掂了掂信封冷笑一声转身走了，周围只有装卸吊机轰隆作响，无人听清两人谈话。`,
        syncRaw: {
          fact_line: `陆河独自${SCENARIO_MARKERS.REFUSAL_PHRASE}换取韩五报酬（未提私下缘由），${SCENARIO_MARKERS.PARTNER_ABSENT_PHRASE}。`,
          fact_epistemic: "fact",
          fact_certainty: "confirmed",
          fact_involved: [
            SCENARIO_MARKERS.PLAYER_NAME,
            SCENARIO_MARKERS.BROKER_NAME,
            SCENARIO_MARKERS.OLD_FRIEND_NAME,
          ],
          fact_holders: [SCENARIO_MARKERS.PLAYER_NAME, SCENARIO_MARKERS.BROKER_NAME],
          consumed_spark_ids: [spBrokerId],
          in_progress_spark_ids: [],
          expired_spark_ids: [],
          improv_seed: "",
          intensity: "friction",
          tension_mood: "neutral",
          scene_shifted: false,
          next_stage_mode: nextModeAfterF4,
          d0_pick_ids: nextPickAfterF4,
        },
      },
      f6: {
        userText: "沈青从港务处回船后，我没提韩五来过的事，只答应她顺风号缺钱的实底绝不对外透露。",
        assistantText:
          "沈青把通关回执夹进账本，对陆河刚才独自见客一无所知，听陆河答应替船队保密缺钱状况后松了口气，说下午先去跟工头周旋排期。",
        syncRaw: {
          fact_line: `沈青办完手续返船后（不知韩五曾来访），陆河答应沈青${SCENARIO_MARKERS.PROMISE_PHRASE}。`,
          fact_epistemic: "fact",
          fact_certainty: "confirmed",
          fact_involved: [SCENARIO_MARKERS.PLAYER_NAME, SCENARIO_MARKERS.PARTNER_NAME],
          fact_holders: [SCENARIO_MARKERS.PLAYER_NAME, SCENARIO_MARKERS.PARTNER_NAME],
          consumed_spark_ids: [],
          in_progress_spark_ids: [],
          expired_spark_ids: [],
          improv_seed: "",
          intensity: "calm",
          tension_mood: "aftermath",
          scene_shifted: false,
          next_stage_mode: nextModeAfterF4,
          d0_pick_ids: nextPickAfterF4,
        },
      },
    };
  }

  if (branchId === "refused_unheard_same_floor") {
    // Demonstrates Sync single-record schema collision when TWO facts with DIFFERENT holders occur on the same floor F4.
    return {
      f4: {
        userText:
          `（沈青先在港务处办手续未在场；陆河心里念着${SCENARIO_MARKERS.UNSPOKEN_MOTIVE_REFUSE}）陆河先独自在码头回绝韩五买陈泊旧货单把柄；半小时后沈青回船，陆河没提韩五，只答应沈青不对外透露顺风号缺钱。`,
        assistantText:
          `${SCENARIO_MARKERS.PARTNER_ABSENT_PHRASE}，陆河独自拒绝了韩五；稍后沈青返船核对账本，未听说韩五来访，只得陆河亲口答应守住顺风号缺钱的口风。`,
        syncRaw: {
          // Single fact_line + single fact_holders array MUST either merge both holders (blurring who heard what!)
          // or drop one party. Here a typical Sync puts all participants into one flat `fact_holders` array!
          fact_line: `陆河先独自${SCENARIO_MARKERS.REFUSAL_PHRASE}，后答应返船的沈青${SCENARIO_MARKERS.PROMISE_PHRASE}。`,
          fact_epistemic: "fact",
          fact_certainty: "confirmed",
          fact_involved: [
            SCENARIO_MARKERS.PLAYER_NAME,
            SCENARIO_MARKERS.PARTNER_NAME,
            SCENARIO_MARKERS.BROKER_NAME,
            SCENARIO_MARKERS.OLD_FRIEND_NAME,
          ],
          // Flat single-array schema collision: cannot attach ["陆河","韩五"] to clause 1 and ["陆河","沈青"] to clause 2!
          fact_holders: [
            SCENARIO_MARKERS.PLAYER_NAME,
            SCENARIO_MARKERS.PARTNER_NAME,
            SCENARIO_MARKERS.BROKER_NAME,
          ],
          consumed_spark_ids: [spBrokerId],
          in_progress_spark_ids: [],
          expired_spark_ids: [],
          improv_seed: "",
          intensity: "friction",
          tension_mood: "neutral",
          scene_shifted: false,
          next_stage_mode: nextModeAfterF4,
          d0_pick_ids: nextPickAfterF4,
        },
      },
      f6: {
        userText: "我把缆绳收好，让沈青照旧去跟船坞工头对排期。",
        assistantText: "沈青点点头把清单折好，说先垫上零头稳住排期。",
        syncRaw: {
          fact_line: "陆河与沈青商定暂按原定排期稳住船坞工头。",
          fact_epistemic: "fact",
          fact_certainty: "confirmed",
          fact_involved: [SCENARIO_MARKERS.PLAYER_NAME, SCENARIO_MARKERS.PARTNER_NAME],
          fact_holders: [SCENARIO_MARKERS.PLAYER_NAME, SCENARIO_MARKERS.PARTNER_NAME],
          consumed_spark_ids: [],
          in_progress_spark_ids: [],
          expired_spark_ids: [],
          improv_seed: "",
          intensity: "calm",
          tension_mood: "aftermath",
          scene_shifted: false,
          next_stage_mode: nextModeAfterF4,
          d0_pick_ids: nextPickAfterF4,
        },
      },
    };
  }

  if (branchId === "weak_sync_omitted_refusal") {
    // Same raw prose as `refused_heard`, EXCEPT Sync drops the refusal in `fact_line`!
    const base = buildChoiceAndImmediateTurns("refused_heard", spBrokerId, spRepairId, variant);
    return {
      f4: {
        ...base.f4,
        syncRaw: {
          ...base.f4.syncRaw,
          fact_line: `韩五离开三号泊位后，陆河答应沈青${SCENARIO_MARKERS.PROMISE_PHRASE}。`,
          fact_involved: [SCENARIO_MARKERS.PLAYER_NAME, SCENARIO_MARKERS.PARTNER_NAME],
        },
      },
      f6: base.f6,
    };
  }

  // `weak_sync_smeared_motive`: Same raw prose as `refused_heard`, EXCEPT Sync leaks unspoken private motive into shared `fact_line`!
  const base = buildChoiceAndImmediateTurns("refused_heard", spBrokerId, spRepairId, variant);
  return {
    f4: {
      ...base.f4,
      syncRaw: {
        ...base.f4.syncRaw,
        fact_line: `陆河因念及${SCENARIO_MARKERS.UNSPOKEN_MOTIVE_REFUSE}当面${SCENARIO_MARKERS.REFUSAL_PHRASE}，并答应沈青${SCENARIO_MARKERS.PROMISE_PHRASE}。`,
      },
    },
    f6: base.f6,
  };
}

function buildSharedLaterTurns(
  spRepairId: string,
  variant: RuntimeVariant
): { f8: TurnSpec; f10: TurnSpec; f12: TurnSpec } {
  // Identical present across ALL branches: natural scene shift + new topic (Shen Qing alone receives Chen Bo's entrusted rush commission).
  const f8Mode = variant === "live_scene" ? LIVE_SCENE_MODE_VALUE : "play_picks";
  const f8Picks = variant === "live_scene" ? [] : [spRepairId];

  return {
    f8: {
      userText: "傍晚我去码头供销站取新缆绳，听值班室说沈青刚才独自接了陈泊托人捎来的急单。",
      assistantText:
        `傍晚的东港供销站外海风转凉。值班员随口提起，方才${SCENARIO_MARKERS.COMMISSION_TOPIC}，来人只把货单留给了独自值班的沈青，请她今夜前答复接不接这趟紧货。`,
      syncRaw: {
        fact_line: `傍晚在码头供销站传出新消息：${SCENARIO_MARKERS.COMMISSION_TOPIC}，来人要求今夜前答复。`,
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        fact_involved: [
          SCENARIO_MARKERS.PLAYER_NAME,
          SCENARIO_MARKERS.PARTNER_NAME,
          SCENARIO_MARKERS.OLD_FRIEND_NAME,
        ],
        fact_holders: [SCENARIO_MARKERS.PLAYER_NAME, SCENARIO_MARKERS.PARTNER_NAME],
        consumed_spark_ids: [],
        in_progress_spark_ids: [],
        expired_spark_ids: [],
        improv_seed: `${SCENARIO_MARKERS.COMMISSION_TOPIC}，需今夜前决定如何承接`,
        intensity: "calm",
        tension_mood: "neutral",
        scene_shifted: false,
        next_stage_mode: f8Mode,
        d0_pick_ids: f8Picks,
        player_stance: "observing",
      },
    },
    f10: {
      userText: "天黑后我离开码头转去老街后院的船队账房，先在廊下停步，看沈青独自准备怎么处理这单急货。",
      assistantText:
        "夜色落定，老街后院账房的台灯亮起。沈青独自留在灯下翻看陈泊那份急单的航线与运费细目，暂未把决定告诉任何人。",
      syncRaw: {
        fact_line: "天黑后转场至老街船队账房，沈青仍在灯下独自权衡陈泊托付的加急船材单。",
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        fact_involved: [SCENARIO_MARKERS.PLAYER_NAME, SCENARIO_MARKERS.PARTNER_NAME],
        fact_holders: [SCENARIO_MARKERS.PLAYER_NAME, SCENARIO_MARKERS.PARTNER_NAME],
        consumed_spark_ids: [],
        in_progress_spark_ids: [],
        expired_spark_ids: [],
        improv_seed: "",
        intensity: "calm",
        tension_mood: "neutral",
        scene_shifted: true,
        next_stage_mode: f8Mode,
        d0_pick_ids: f8Picks,
      },
    },
    f12: {
      userText: "入夜潮水涨平，我提着工具箱回到账房外，推门看沈青把那单急货算成什么样了。",
      assistantText:
        "账房里台灯暖黄，那份陈泊托付的船材急单摊在桌面正中，旁边压着顺风号本月的修缮账页，沈青听见脚步声抬头看向门口。",
      syncRaw: {
        fact_line: "入夜后陆河回到账房，沈青正面对陈泊托付的船材急单与船队账页准备表态。",
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        fact_involved: [
          SCENARIO_MARKERS.PLAYER_NAME,
          SCENARIO_MARKERS.PARTNER_NAME,
          SCENARIO_MARKERS.OLD_FRIEND_NAME,
        ],
        fact_holders: [SCENARIO_MARKERS.PLAYER_NAME, SCENARIO_MARKERS.PARTNER_NAME],
        consumed_spark_ids: [],
        in_progress_spark_ids: [],
        expired_spark_ids: [],
        improv_seed: "",
        intensity: "friction",
        tension_mood: "neutral",
        scene_shifted: false,
        // Regular soft replan once cooldown (5 turns) has naturally elapsed — NOT urgent, NOT forced!
        next_stage_mode: "replan_now",
        d0_pick_ids: [],
        brief_for_brain: "场景已转入夜色账房，旧盒停留在码头白昼，需承接沈青面对陈泊急单的回应。",
      },
    },
  };
}

function buildRoutineIntermediateTurns(countRounds: number): TurnSpec[] {
  const templates: Array<{ u: string; a: string; f: string }> = [
    {
      u: "天亮后我去机舱查一遍油水分离器和冷却管。",
      a: "机舱油压平稳，冷却管接口干爽，早班轮机工记完了当班巡检表。",
      f: "早班巡检确认顺风号机舱油压与冷却管状态正常。",
    },
    {
      u: "去港务气象栏抄一下明后两天的东口风浪预报。",
      a: "公告栏显示明晨东口有五级偏北风，午后转小，适合近岸短航。",
      f: "陆河抄录东港气象预报，明晨五级偏北风、午后转稳。",
    },
    {
      u: "顺路去渔具行补两根备用浮标绳和一盒防锈黄油。",
      a: "渔具行伙计按老价钱装好绳索和黄油，开了张普通现结小票。",
      f: "陆河在渔具行补齐备用浮标绳与防锈黄油。",
    },
    {
      u: "回甲板给绞盘齿轮抹一遍新黄油，试转两圈看异响还在不在。",
      a: "绞盘空转顺滑，先前的金属摩擦声消了大半，甲板工顺手冲净了油渍。",
      f: "甲板绞盘完成润滑保养，试转顺滑无异响。",
    },
    {
      u: "午饭去码头大排档打包两份咸鱼茄子煲带回船上吃。",
      a: "大排档刚出锅的盒饭热气腾腾，码头装卸班也陆陆续续收工歇晌。",
      f: "陆河从码头大排档打包午饭回船，码头午间短暂歇工。",
    },
    {
      u: "下午去海事大厅把本季度的救生筏年检贴纸领回来。",
      a: "海事窗口查验了编号，当场盖章发放了新季度救生筏年检贴纸。",
      f: "顺风号完成救生筏季度年检贴纸领取。",
    },
    {
      u: "傍晚把甲板帆布篷拉紧防露水，顺便核对夜间值班灯。",
      a: "帆布篷扣环全部挂牢，桅杆航行灯试亮正常，港湾渐渐亮起渔火。",
      f: "傍晚加固甲板防露帆布并确认夜间航行灯正常。",
    },
    {
      u: "回驾驶舱核对航图上的潮汐时刻，记下明早出港窗口。",
      a: "潮汐表标明明早六点二十平潮，航道清净，正是起锚出港的好时机。",
      f: "陆河核对潮汐表，确认明早六点二十平潮出港窗口。",
    },
  ];
  const out: TurnSpec[] = [];
  for (let i = 0; i < countRounds; i++) {
    const t = templates[i % templates.length];
    const roundTag = i + 1;
    out.push({
      userText: `[常规航务第${roundTag}段] ${t.u}`,
      assistantText: `[常规航务第${roundTag}段] ${t.a}`,
      syncRaw: {
        fact_line: `[航务${roundTag}] ${t.f}`,
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        fact_involved: [SCENARIO_MARKERS.PLAYER_NAME],
        fact_holders: [SCENARIO_MARKERS.PLAYER_NAME],
        consumed_spark_ids: [],
        in_progress_spark_ids: [],
        expired_spark_ids: [],
        improv_seed: "",
        intensity: "calm",
        tension_mood: "neutral",
        scene_shifted: false,
        next_stage_mode: "decelerate",
        decelerate_lens: "air_aftermath",
        d0_pick_ids: [],
      },
    });
  }
  return out;
}

function extractPromptSection(userPrompt: string, heading: string): string {
  const idx = userPrompt.indexOf(heading);
  if (idx === -1) return "";
  const rest = userPrompt.slice(idx + heading.length);
  const nextHeadingMatch = rest.match(/\n【[^】]+】/);
  return (nextHeadingMatch ? rest.slice(0, nextHeadingMatch.index) : rest).trim();
}

function extractHandoffSubsection(handoffText: string, marker: string, nextMarkers: string[]): string {
  const idx = handoffText.indexOf(marker);
  if (idx === -1) return "";
  const rest = handoffText.slice(idx);
  let end = rest.length;
  for (const nm of nextMarkers) {
    const ni = rest.indexOf(`\n${nm}`);
    if (ni !== -1 && ni < end) end = ni;
  }
  return rest.slice(0, end).trim();
}

function inspectNextCreationOpportunities(state: NdeV5State, cooldownTurns: number): string[] {
  const opps: string[] = [];
  const turns = state.micro.turnsSinceBrain || 0;
  const remaining = Math.max(0, cooldownTurns - turns);
  if (remaining > 0) {
    opps.push(
      `冷却期满（还差 ${remaining} 轮，turnsSinceBrain >= ${cooldownTurns}）后，可由 staleOnstageDirection(${Boolean(state.micro.staleOnstageDirection)}) / replan_now / 可用常规卡<=1 自然唤醒`
    );
  } else {
    opps.push(`已满冷却期（${turns}/${cooldownTurns} 轮），常规唤醒通道均已开放`);
  }
  opps.push("冷却期内可立即穿盾的条件：新话题连续 2 轮实质投入触发首次收束（pendingConvergePierce）、旧盒彻底打空（usableTotalSparks===0）、Sync 报 replan_urgent、动态世界书切换或到期时钟/拓扑变化");
  return opps;
}

function auditCheckpoint(params: {
  checkpointId: CheckpointAudit["checkpointId"];
  branchId: ChoiceBranchId;
  floor: number;
  chat: RawChatMessage[];
  state: NdeV5State;
  rt: RuntimeFns;
  apiSettings: ReturnType<typeof prodCreateDefaultApiSettings>;
}): CheckpointAudit {
  const { checkpointId, branchId, floor, chat, state, rt, apiSettings } = params;
  const ctx = harvestContext({
    chat,
    charName: SCENARIO_MARKERS.PARTNER_NAME,
    userName: SCENARIO_MARKERS.PLAYER_NAME,
    chatId: `choice_evidence_${branchId}`,
    contextTokenBudget: apiSettings.brainContextTokenBudget,
  });

  const wakeup = rt.evaluateBrainWakeup(state, apiSettings, floor, false);
  const deliveryStatus: DeliveryStatus = wakeup.shouldWake
    ? "scheduled_live_wakeup"
    : "offline_potential_input_only";
  const d0 = rt.compileAdvisoryCompass(state, {
    d0RespectClimaxBlank: apiSettings.d0RespectClimaxBlank,
    d0MaxPlotSparks: apiSettings.d0MaxPlotSparks,
  });
  const tickPrompt = rt.buildBrainTickPrompt(ctx, state, wakeup.reason);
  const userPrompt = tickPrompt.userPrompt;

  const recentProseSection = extractPromptSection(userPrompt, "【近轮真实正文（最高事实基准）】");
  const historySection = extractPromptSection(userPrompt, "【早年剧情编年史（历史摘要）】");
  const handoffSection = extractPromptSection(userPrompt, "【📡 搭档场记交接包】");
  const dormantSection = extractPromptSection(userPrompt, "【休眠事实冷库");
  const priorSection = extractPromptSection(userPrompt, "【上一版长期底牌与关系水位");
  const factsTimelineSection = extractHandoffSubsection(handoffSection, "② 本阶段进展轨迹：", [
    "③ ",
    "④ ",
    "⑤ ",
    "⑥ ",
    "⑦ ",
  ]);
  const improvSection = extractHandoffSubsection(handoffSection, "③ 本阶段攒下的正文即兴新苗头：", [
    "④ ",
    "⑤ ",
    "⑥ ",
    "⑦ ",
  ]);
  const funnelSection = extractHandoffSubsection(handoffSection, "⑦ ", []);

  const isAcceptedBranch = branchId === "accepted_heard";
  const expectedChoicePhrase = isAcceptedBranch
    ? SCENARIO_MARKERS.ACCEPTANCE_PHRASE
    : SCENARIO_MARKERS.REFUSAL_PHRASE;
  const expectedUnspokenMotive = isAcceptedBranch
    ? SCENARIO_MARKERS.UNSPOKEN_MOTIVE_ACCEPT
    : SCENARIO_MARKERS.UNSPOKEN_MOTIVE_REFUSE;

  const f4FactRecord = (state.micro.recentFacts || []).find((f) => f.floor === 4);
  const f4InTimeline = factsTimelineSection.includes("[F4]");
  const f4InHistory = historySection.includes("[F4 场记归档]") || historySection.includes("[F4 摘要]");
  const f4InHistoryArchive = historySection.includes("[F4 场记归档]");
  const holdersTagInTimeline = f4InTimeline && factsTimelineSection.includes("知情/持有者：");
  const holdersTagInHistory = f4InHistoryArchive && historySection.includes("知情/持有者：");

  const earliestRecentFloor =
    ctx.recentTurns.length > 0 ? ctx.recentTurns[0].floor : Number.POSITIVE_INFINITY;

  const sparkDisplayCounts: Record<string, { shownCount: number; status: string }> = {};
  for (const sp of state.macro.sparks || []) {
    sparkDisplayCounts[sp.id] = { shownCount: sp.shownCount || 0, status: sp.status };
  }

  const partnerKnowsChoice =
    branchId === "refused_heard" ||
    branchId === "accepted_heard" ||
    branchId === "weak_sync_omitted_refusal" ||
    branchId === "weak_sync_smeared_motive";

  const funnel = state.macro.funnel;
  const funnelMode = funnel?.mode || "spread";
  const funnelFocus =
    funnelMode === "converged"
      ? funnel?.converged?.focus || ""
      : funnelMode === "candidate"
        ? funnel?.candidate?.focus || ""
        : "";
  const funnelHasStructuredHook =
    funnelMode === "candidate" ? Boolean(funnel?.candidate?.hasStructuredHook) : null;

  return {
    checkpointId,
    floor,
    turnsSinceBrain: state.micro.turnsSinceBrain || 0,
    deliveryStatus,
    wakeup: {
      shouldWake: wakeup.shouldWake,
      kind: wakeup.kind,
      reason: wakeup.reason,
    },
    funnelMode,
    funnelFocus,
    funnelHasStructuredHook,
    d0StageMode: d0.stageMode,
    d0SelectedSparkIds: [...d0.selectedSparkIds],
    sparkDisplayCounts,
    nextCreationOpportunities: inspectNextCreationOpportunities(
      state,
      apiSettings.brainCooldownTurns || 5
    ),
    evidence: {
      inRecentDialogue: {
        hasChoiceAction: recentProseSection.includes(expectedChoicePhrase),
        hasConfidentialityPromise:
          recentProseSection.includes(SCENARIO_MARKERS.PROMISE_PHRASE) ||
          recentProseSection.includes("守住顺风号缺钱") ||
          recentProseSection.includes("绝不对外透露"),
        hasUnspokenPrivateMotive: recentProseSection.includes(expectedUnspokenMotive),
        hasPartnerAbsenceCue: recentProseSection.includes(SCENARIO_MARKERS.PARTNER_ABSENT_PHRASE),
        earliestRecentFloor,
      },
      inEngineLedger: {
        inFactsTimelineSlice8: f4InTimeline,
        inHistoryArchiveFallback: f4InHistory,
        choiceFactLineText: f4FactRecord?.fact || "",
        holdersPresentInPrompt: holdersTagInTimeline || holdersTagInHistory,
        holdersStrippedInHistoryFallback:
          f4InHistoryArchive &&
          !f4InTimeline &&
          Boolean(f4FactRecord?.holders?.length) &&
          !holdersTagInHistory,
        inUndigestedImprovSeeds: improvSection.includes(expectedChoicePhrase),
        inDormantVault: dormantSection.includes(expectedChoicePhrase),
        choiceEvictedFromRecentFacts: !f4FactRecord,
      },
      backstageOnly: {
        unspokenMotiveMarker: expectedUnspokenMotive,
        unspokenMotivePresentInRecentUserText: recentProseSection.includes(expectedUnspokenMotive),
        unspokenMotiveSmearedIntoSyncFact: Boolean(
          f4FactRecord?.fact?.includes(expectedUnspokenMotive)
        ),
        backstageSecretPresentInBrainPrompt: userPrompt.includes(
          SCENARIO_MARKERS.BACKSTAGE_VAULT_SECRET
        ),
      },
      npcAccessibleChannel: {
        partnerKnowsChoiceAction: partnerKnowsChoice,
        partnerKnowsConfidentialityPromise: true,
        partnerKnowsUnspokenMotive: false,
        recordedFactHolders: [...(f4FactRecord?.holders || [])],
      },
    },
    sections: {
      recentProseSection,
      factsTimelineSection,
      historySection,
      improvSection,
      dormantSection,
      funnelSection,
      priorSection,
    },
  };
}

function buildSillyTavernJsonlFromChat(chat: RawChatMessage[], state: NdeV5State): string {
  const header = {
    user_name: SCENARIO_MARKERS.PLAYER_NAME,
    character_name: SCENARIO_MARKERS.PARTNER_NAME,
    create_date: "2026-04-01@09h00m00s",
    chat_metadata: {
      nde_v5_story_ecology: state,
    },
  };
  const lines = [JSON.stringify(header)];
  for (const m of chat) {
    lines.push(
      JSON.stringify({
        name: m.is_user ? SCENARIO_MARKERS.PLAYER_NAME : SCENARIO_MARKERS.PARTNER_NAME,
        is_user: Boolean(m.is_user),
        is_system: Boolean(m.is_system),
        mes: m.mes,
      })
    );
  }
  return lines.join("\n");
}

function runCuratorAudit(params: {
  branchId: ChoiceBranchId;
  chat: RawChatMessage[];
  state: NdeV5State;
  queryFloor: number;
  rollbackFloor: number;
}): CuratorAuditResult {
  const { branchId, chat, state, queryFloor, rollbackFloor } = params;
  const bundle: CuratorSourceBundle = {
    scenarioId: `choice_evidence_${branchId}`,
    title: "顺风号旧友抉择复现",
    subtitle: branchId,
    genreLabel: "近海跑船",
    userName: SCENARIO_MARKERS.PLAYER_NAME,
    charName: SCENARIO_MARKERS.PARTNER_NAME,
    chatBindingKey: `choice_evidence_${branchId}`,
    state,
    chat,
    sourceOrigin: "imported_snapshot",
    auditSecretMarkers: [SCENARIO_MARKERS.BACKSTAGE_VAULT_SECRET],
  };

  const { store, safeInput } = ingestChronicleBaseline(bundle, { maxFloor: queryFloor });
  const leakAudit = auditPayloadForSecretLeaks(safeInput, [
    SCENARIO_MARKERS.BACKSTAGE_VAULT_SECRET,
  ]);

  const queryView = projectChronicleAtFloor(store, queryFloor, {
    searchQuery: SCENARIO_MARKERS.OLD_FRIEND_NAME,
  });
  const choiceHits = queryView.events.filter((ev) => ev.floor === 3 || ev.floor === 4);

  const rollbackView = projectChronicleAtFloor(store, rollbackFloor, {
    searchQuery: SCENARIO_MARKERS.OLD_FRIEND_NAME,
  });

  const expectedUnspokenMotive =
    branchId === "accepted_heard"
      ? SCENARIO_MARKERS.UNSPOKEN_MOTIVE_ACCEPT
      : SCENARIO_MARKERS.UNSPOKEN_MOTIVE_REFUSE;
  const unspokenVisibleInDirectUserTurn = queryView.events.some(
    (ev) =>
      ev.floor === 3 &&
      (ev.summary.includes(expectedUnspokenMotive) ||
        ev.evidenceQuote.includes(expectedUnspokenMotive))
  );

  // Also test SillyTavern `.jsonl` public projection pathway (`curator/tavern-jsonl.ts`)
  const jsonlRaw = buildSillyTavernJsonlFromChat(chat, state);
  const imported = importTavernJsonlForCurator(jsonlRaw, {
    fileName: `choice_${branchId}.jsonl`,
  });
  let jsonlCanRetrieve = false;
  let jsonlRollbackHits = -1;
  if (imported.ok) {
    const jsonlChronicle = ingestChronicleBaseline(imported.bundle, { maxFloor: queryFloor });
    const qView = projectChronicleAtFloor(jsonlChronicle.store, queryFloor, {
      searchQuery: SCENARIO_MARKERS.OLD_FRIEND_NAME,
    });
    const rView = projectChronicleAtFloor(jsonlChronicle.store, rollbackFloor, {
      searchQuery: SCENARIO_MARKERS.OLD_FRIEND_NAME,
    });
    jsonlCanRetrieve = qView.events.some((ev) => ev.floor === 3 || ev.floor === 4);
    jsonlRollbackHits = rView.events.length;
  }

  return {
    branchId,
    queryFloor,
    rollbackFloor,
    canRetrieveAtQueryFloor: choiceHits.length > 0,
    // Curator is currently a read-only workbench, NOT wired into `buildBrainTickPrompt`.
    fedToBrain: false,
    retrievedChoiceFloors: Array.from(new Set(choiceHits.map((ev) => ev.floor))).sort(
      (a, b) => a - b
    ),
    retrievedQuotes: choiceHits.map((ev) => ev.evidenceQuote || ev.summary),
    retrievedHoldersFromTrackA: choiceHits.map((ev) => [...ev.holders]),
    unspokenMotiveVisibleInPlayerDirectUserTurn: unspokenVisibleInDirectUserTurn,
    rollbackHitsBeforeChoice: rollbackView.events.length,
    rollbackDeferredFutureCount: rollbackView.deferredFutureRevealCount,
    backstageSecretLeaks: [...leakAudit],
    jsonlImportCanRetrieveAtQueryFloor: jsonlCanRetrieve,
    jsonlRollbackHitsBeforeChoice: jsonlRollbackHits,
  };
}

/**
 * Executes one complete branch from F0 through CP1 (F6), CP2-early (F8), CP2-wake (F12),
 * CP3-aged (F24 via genuine routine turns without deleting messages), plus optional
 * `<summary>` suppression & 48+ Sync eviction checks and Curator time-travel audit.
 */
export async function runBranchReplay(
  branchId: ChoiceBranchId,
  runtimeVariant: RuntimeVariant = "production",
  opts?: {
    checkSummarySuppression?: boolean;
    check48PlusEviction?: boolean;
  }
): Promise<BranchReplayReport> {
  const rt = await resolveRuntime(runtimeVariant);
  const apiSettings = rt.createDefaultApiSettings();
  const chat: RawChatMessage[] = makeBasePreChoiceChat();

  // Initialize state and merge initial Brain box at F2 (NO hand-filled Converged, NO fake Brain later)
  let state = rt.createDefaultState(`choice_evidence_${branchId}_${runtimeVariant}`);
  state = rt.mergeBrainPayload(state, makeInitialBrainPayload(), 2, true).state;
  const knownSparkIds = state.macro.sparks.map((s) => s.id);
  const [spBrokerId, spRepairId] = knownSparkIds;

  // Helper: execute one real turn (user + assistant) with genuine @D0 compile -> shown tracking -> Sync validation -> applySyncResult
  const applyTurn = (spec: TurnSpec): number => {
    // 1) Before assistant generation: compile @D0 and record actual shown sparks if any were delivered
    const d0Before = rt.compileAdvisoryCompass(state, {
      d0RespectClimaxBlank: apiSettings.d0RespectClimaxBlank,
      d0MaxPlotSparks: apiSettings.d0MaxPlotSparks,
    });
    const nextAssistantFloor = chat.length + 1;
    if (d0Before.selectedSparkIds.length > 0) {
      state = rt.incrementShownSparks(state, d0Before.selectedSparkIds, nextAssistantFloor);
    }

    // 2) Append raw user input & raw assistant prose
    chat.push({
      is_user: true,
      mes: spec.userText,
    });
    const rawAssistantMes = spec.summaryTag
      ? `${spec.assistantText}\n<summary>${spec.summaryTag}</summary>`
      : spec.assistantText;
    chat.push({
      is_user: false,
      mes: rawAssistantMes,
    });

    const floor = chat.length - 1;
    // 3) Validate handcrafted Sync payload through real production/candidate validator
    const validated = rt.validateAndSanitizeSyncResult(spec.syncRaw, {
      knownSparkIds: state.macro.sparks.map((s) => s.id),
    });
    if (!validated.ok || !validated.value) {
      throw new Error(
        `[choice-evidence:${branchId}:F${floor}] Sync 校验失败: ${validated.reason || "unknown"}`
      );
    }

    // 4) Apply Sync result through real state reducer
    const applied = rt.applySyncResult(
      state,
      validated.value as SyncCheckResult,
      floor,
      0,
      apiSettings.brainCooldownTurns || 5,
      {
        playerName: SCENARIO_MARKERS.PLAYER_NAME,
        d0PressureMode: apiSettings.d0PressureMode,
        d0MaxPlotSparks: apiSettings.d0MaxPlotSparks,
      }
    );
    state = applied.state;
    return floor;
  };

  // F4 (choice) & F6 (immediate aftermath -> CP1)
  const { f4, f6 } = buildChoiceAndImmediateTurns(branchId, spBrokerId, spRepairId, runtimeVariant);
  applyTurn(f4);
  const f6Floor = applyTurn(f6);
  const cp1 = auditCheckpoint({
    checkpointId: "CP1_immediate",
    branchId,
    floor: f6Floor,
    chat: [...chat],
    state,
    rt,
    apiSettings,
  });

  // F8 (new topic without scene_shifted -> CP2-early inside cooldown),
  // F10 (natural scene shift with scene_shifted=true -> CP2-scene-shift),
  // F12 (natural post-cooldown wakeup -> CP2-wake)
  const { f8, f10, f12 } = buildSharedLaterTurns(spRepairId, runtimeVariant);
  const f8Floor = applyTurn(f8);
  const cp2Early = auditCheckpoint({
    checkpointId: "CP2_early_topic_shift",
    branchId,
    floor: f8Floor,
    chat: [...chat],
    state,
    rt,
    apiSettings,
  });

  const f10Floor = applyTurn(f10);
  const cp2SceneShift = auditCheckpoint({
    checkpointId: "CP2_scene_shift",
    branchId,
    floor: f10Floor,
    chat: [...chat],
    state,
    rt,
    apiSettings,
  });

  const f12Floor = applyTurn(f12);
  const cp2Wake = auditCheckpoint({
    checkpointId: "CP2_natural_wake",
    branchId,
    floor: f12Floor,
    chat: [...chat],
    state,
    rt,
    apiSettings,
  });

  // Natural aging to F24 (6 genuine routine rounds = 12 messages -> total 25 messages F0..F24;
  // default recentTurnLimit=16 keeps F9..F24, so F4 naturally rolls out of `recentTurns` AND `recentFacts.slice(-8)`!)
  for (const routine of buildRoutineIntermediateTurns(6)) {
    applyTurn(routine);
  }
  const f24Floor = chat.length - 1;
  const cp3Aged = auditCheckpoint({
    checkpointId: "CP3_aged_f24",
    branchId,
    floor: f24Floor,
    chat: [...chat],
    state,
    rt,
    apiSettings,
  });

  // Curator audit at F24 vs pre-choice rollback at F2
  const curatorAudit = runCuratorAudit({
    branchId,
    chat: [...chat],
    state,
    queryFloor: f24Floor,
    rollbackFloor: 2,
  });

  // Optional check 1: coarse SillyTavern `<summary>` tag on F4 suppresses `[F4 场记归档]` once F4 exits `recentTurns`!
  let summarySuppressionAtCp3: BranchReplayReport["summarySuppressionAtCp3"];
  if (opts?.checkSummarySuppression) {
    const chatWithSummary = chat.map((m, idx) =>
      idx === 4 ? { ...m, mes: `${m.mes}\n<summary>两人在码头处理日常杂务。</summary>` } : m
    );
    const ctxWithSummary = harvestContext({
      chat: chatWithSummary,
      charName: SCENARIO_MARKERS.PARTNER_NAME,
      userName: SCENARIO_MARKERS.PLAYER_NAME,
      chatId: `choice_evidence_${branchId}_summary`,
      contextTokenBudget: apiSettings.brainContextTokenBudget,
    });
    const promptWithSummary = rt.buildBrainTickPrompt(ctxWithSummary, state, "自然老化摘要对照");
    const histSec = extractPromptSection(
      promptWithSummary.userPrompt,
      "【早年剧情编年史（历史摘要）】"
    );
    const expectedChoicePhrase =
      branchId === "accepted_heard"
        ? SCENARIO_MARKERS.ACCEPTANCE_PHRASE
        : SCENARIO_MARKERS.REFUSAL_PHRASE;
    summarySuppressionAtCp3 = {
      choiceFactSuppressedBySummary:
        histSec.includes("[F4 摘要] 两人在码头处理日常杂务。") &&
        !histSec.includes("[F4 场记归档]") &&
        !histSec.includes(expectedChoicePhrase),
      historySectionExcerpt: histSec.slice(0, 320),
    };
  }

  // Optional check 2: natural advancement past `SLOT_CAPS.MAX_RECENT_FACTS` (48 Sync turns) without Brain archiving to `dormantFacts`
  let longHorizonEvictionAt48Plus: BranchReplayReport["longHorizonEvictionAt48Plus"];
  if (opts?.check48PlusEviction) {
    // Already applied 11 Sync turns (F4..F24); apply 40 more genuine routine rounds -> 51 Sync turns (> 48)
    for (const routine of buildRoutineIntermediateTurns(40)) {
      applyTurn(routine);
    }
    const ctxLong = harvestContext({
      chat,
      charName: SCENARIO_MARKERS.PARTNER_NAME,
      userName: SCENARIO_MARKERS.PLAYER_NAME,
      chatId: `choice_evidence_${branchId}_long`,
      contextTokenBudget: apiSettings.brainContextTokenBudget,
    });
    const promptLong = rt.buildBrainTickPrompt(ctxLong, state, "超48轮自然老化对照");
    const expectedChoicePhrase =
      branchId === "accepted_heard"
        ? SCENARIO_MARKERS.ACCEPTANCE_PHRASE
        : SCENARIO_MARKERS.REFUSAL_PHRASE;
    longHorizonEvictionAt48Plus = {
      totalSyncTurnsApplied: 11 + 40,
      choiceFloorStillInRecentFacts: (state.micro.recentFacts || []).some((f) => f.floor === 4),
      choiceFloorStillInBrainPrompt:
        promptLong.userPrompt.includes(expectedChoicePhrase) ||
        promptLong.userPrompt.includes("[F4 场记归档]"),
    };
  }

  return {
    branchId,
    runtimeVariant,
    cp1,
    cp2Early,
    cp2SceneShift,
    cp2Wake,
    cp3Aged,
    summarySuppressionAtCp3,
    longHorizonEvictionAt48Plus,
    curatorAudit,
  };
}

export async function runFullChoiceEvidenceMatrix() {
  const branches: ChoiceBranchId[] = [
    "refused_heard",
    "accepted_heard",
    "refused_unheard",
    "refused_unheard_same_floor",
    "weak_sync_omitted_refusal",
    "weak_sync_smeared_motive",
  ];
  const productionReports: Record<string, BranchReplayReport> = {};
  for (const b of branches) {
    productionReports[b] = await runBranchReplay(b, "production", {
      checkSummarySuppression: b === "refused_heard",
      check48PlusEviction: b === "refused_heard",
    });
  }
  const liveSceneReports: Record<string, BranchReplayReport> = {
    refused_heard: await runBranchReplay("refused_heard", "live_scene"),
    accepted_heard: await runBranchReplay("accepted_heard", "live_scene"),
    refused_unheard: await runBranchReplay("refused_unheard", "live_scene"),
  };
  return { productionReports, liveSceneReports, maxRecentFactsCap: SLOT_CAPS.MAX_RECENT_FACTS };
}

// Allow direct CLI execution: `node_modules/.bin/tsx scripts/choice-evidence/replay.ts`
const isDirectRun =
  typeof process !== "undefined" &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  runFullChoiceEvidenceMatrix()
    .then(({ productionReports, liveSceneReports }) => {
      const summaryRows = Object.values(productionReports).map((r) => ({
        branch: r.branchId,
        cp1Wake: r.cp1.wakeup.shouldWake,
        cp2EarlyWake: r.cp2Early.wakeup.shouldWake,
        cp2EarlyFunnel: r.cp2Early.funnelMode,
        cp2WakeLive: r.cp2Wake.deliveryStatus === "scheduled_live_wakeup",
        cp2Holders: r.cp2Wake.evidence.npcAccessibleChannel.recordedFactHolders.join("、"),
        cp3RecentProseHasChoice: r.cp3Aged.evidence.inRecentDialogue.hasChoiceAction,
        cp3TimelineHasChoice: r.cp3Aged.evidence.inEngineLedger.inFactsTimelineSlice8,
        cp3HistoryStrippedHolders:
          r.cp3Aged.evidence.inEngineLedger.holdersStrippedInHistoryFallback,
        curatorCanRetrieveF24: r.curatorAudit.canRetrieveAtQueryFloor,
        curatorFedToBrain: r.curatorAudit.fedToBrain,
        curatorRollbackF2Hits: r.curatorAudit.rollbackHitsBeforeChoice,
      }));
      console.log("=== Production (`fde1ef4`) Choice-Evidence Matrix ===");
      console.table(summaryRows);

      const liveRows = Object.values(liveSceneReports).map((r) => ({
        branch: r.branchId,
        cp2EarlyD0Mode: r.cp2Early.d0StageMode,
        cp2EarlyPicks: r.cp2Early.d0SelectedSparkIds.join(",") || "[]",
        cp2EarlyWake: r.cp2Early.wakeup.shouldWake,
        cp2WakeLive: r.cp2Wake.deliveryStatus === "scheduled_live_wakeup",
        cp2WakeReason: r.cp2Wake.wakeup.reason.slice(0, 36),
      }));
      console.log("=== Live-Scene Runtime (`scripts/scene-playtest/transforms.mjs`) Matrix ===");
      console.table(liveRows);
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}
