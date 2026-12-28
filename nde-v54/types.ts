import type * as V5 from "../nde-v5/types";
import type { AtlasIndex } from "../scripts/world-atlas/data";

export * from "../nde-v5/types";

// Only additive, optional fields go to V5 chat metadata. In particular, no
// new content goes into the prompt bridge or the per-floor checkpoint ring.
export interface SessionExtras {
  worldAtlas?: AtlasIndex;
}

export interface LedgerFactRecord extends V5.LedgerFactRecord {
  /** Empty means a verified continuation. Missing means unknown (legacy). */
  replyInputFloors?: number[];
}

export interface HarvestedContext extends V5.HarvestedContext {
  replyInputFloors?: number[];
  /** Only the boundary's role is used, never its hidden contents. */
  precedingReplyFloor?: number;
}

export interface SparkItem extends V5.SparkItem {
  /** Read-only compatibility for a partially retired card in an old save. */
  stanceOnly?: boolean;
  reviewedPremiseAt?: number;
  reviewFromFloor?: number;
  /** Unseen proposal from a previous route. Only the writer can reuse it. */
  redraft?: { idea?: string };
}

export type Choice = { origin: number[]; latest: number[] };
export interface FunnelCandidateState extends V5.FunnelCandidateState {
  choice?: Choice;
}
export interface FunnelFocusState extends V5.FunnelFocusState {
  choice?: Choice;
}
export interface FunnelClosedRecord extends V5.FunnelClosedRecord {
  release?: "withdrawn" | "elsewhere" | "spread";
  lastInputs?: number[];
  lastActiveFloor?: number;
}
export interface NarrativeFunnelState extends V5.NarrativeFunnelState {
  candidate: FunnelCandidateState | null;
  converged: FunnelFocusState | null;
  recentClosedFocuses?: FunnelClosedRecord[];
}

export interface MacroBoard extends V5.MacroBoard {
  sparks: SparkItem[];
  funnel?: NarrativeFunnelState;
}

export type PlotSupply = { total: number; ordinary: number };

export type D0ReasonCode = V5.D0ReasonCode | "live_scene_continue";
export interface MicroLedger extends Omit<V5.MicroLedger, "nextD0ReasonCode"> {
  nextD0ReasonCode?: D0ReasonCode;
  recentFacts: LedgerFactRecord[];
  retiredPremiseFrame?: boolean;
  /** Last successful Sync, not the last save. Only the settled text extent and an edit check. */
  settledPage?: { floor: number; size: number; digest: string };
  /** A settled opening withdrew the current public relationship snapshot. */
  retiredRelationGuard?: boolean;
  lateReview?: PlotSupply & { turn: number; baseFloor: number };
}

export interface D0AuditEntry extends V5.D0AuditEntry {
  brainFloorAtSend?: number;
}

export interface FloorCheckpoint extends Omit<V5.FloorCheckpoint, "micro"> {
  macro: MacroBoard;
  micro: MicroLedger;
}
export interface NdeV5State extends Omit<V5.NdeV5State, "micro" | "checkpoints">, SessionExtras {
  // Session telemetry only. No prompts, reply content or story decisions.
  usage: V5.UsageStats & { lastSyncStatus?: string; lastBrainStatus?: string; syncCoverage?:string; brainCoverage?:string };
  macro: MacroBoard;
  micro: MicroLedger;
  checkpoints: FloorCheckpoint[];
  d0AuditTrail?: D0AuditEntry[];
}

export type SyncStageMode = V5.SyncStageMode | "live_scene";
export interface SyncCheckResult extends Omit<V5.SyncCheckResult, "next_stage_mode" | "player_stance"> {
  next_stage_mode?: SyncStageMode;
  player_stance?: V5.PlayerStance | "starting" | `F${number}`;
}
