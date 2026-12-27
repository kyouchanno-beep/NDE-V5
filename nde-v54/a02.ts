import type {
  A02VerdictOutcome,
  BrainUpdatePayload,
  HardLedgerRecord,
  HardLedgerStatus,
  SyncCheckResult,
} from "./types";

import { WHITE_BEAR_SPOILER_RE } from "../nde-v5/a02";
export { WHITE_BEAR_SPOILER_RE, reconcileA02StagePresence } from "../nde-v5/a02";

const VALID_LEDGER_STATUSES = new Set<HardLedgerStatus>([
  "active",
  "resolved",
  "invalidated",
  "dormant",
]);
const VALID_A02_OUTCOMES = new Set<A02VerdictOutcome>([
  "unchanged",
  "blocked",
  "gray_success",
  "breakthrough",
  "creative_bypass",
  "invalidated",
  "npc_pivot",
]);

const BACKSTAGE_TAG_LEAK_RE = /(?:幕后真相|后台底牌|隐藏阴谋|真正目的是|实则暗中|secret_truth|backstage)/i;

function sanitizeList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const clean = String(item || "").trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

/**
 * Scrubs Tier B onstage behavioral boundary strings so backstage spoilers or White-Bear
 * negative prohibitions ("严禁透露XX秘密") never cross the @D0 firewall.
 */
export function sanitizeA02OnstageBoundary(raw: unknown): string {
  const src = String(raw || "").trim();
  if (!src) return "";
  let cleaned = src.replace(/[（(][^（）()]*[）)]/g, (m) =>
    WHITE_BEAR_SPOILER_RE.test(m) || BACKSTAGE_TAG_LEAK_RE.test(m) ? "" : m
  );
  if (WHITE_BEAR_SPOILER_RE.test(cleaned) || BACKSTAGE_TAG_LEAK_RE.test(cleaned)) {
    const clauses = cleaned
      .split(/(?<=[。；;！!？?，,])\s*/)
      .map((c) => c.trim())
      .filter((c) => c && !WHITE_BEAR_SPOILER_RE.test(c) && !BACKSTAGE_TAG_LEAK_RE.test(c));
    cleaned = clauses.join("");
  }
  return cleaned.replace(/[，,；;、\s]+$/, "").trim();
}

export function sanitizeHardLedgers(raw: unknown): HardLedgerRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: HardLedgerRecord[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const title = typeof r.title === "string" ? r.title.trim() : "";
    if (!title) continue;
    let id =
      typeof r.id === "string" && r.id.trim()
        ? r.id.trim().slice(0, 32)
        : `HL_${out.length + 1}`;
    if (seenIds.has(id.toLowerCase())) continue;
    seenIds.add(id.toLowerCase());

    const rawStatus =
      typeof r.status === "string" ? (r.status.trim().toLowerCase() as HardLedgerStatus) : "active";
    const status: HardLedgerStatus = VALID_LEDGER_STATUSES.has(rawStatus) ? rawStatus : "active";
    out.push({
      id,
      title,
      parties: sanitizeList(r.parties),
      coreInterests: sanitizeList(r.coreInterests),
      redLines: sanitizeList(r.redLines),
      chipsAndLeverage: sanitizeList(r.chipsAndLeverage),
      exchangeTerms: sanitizeList(r.exchangeTerms),
      invalidationTriggers: sanitizeList(r.invalidationTriggers),
      onstageBoundary: sanitizeA02OnstageBoundary(r.onstageBoundary),
      ...(typeof r.backstageVerdict === "string" && r.backstageVerdict.trim()
        ? { backstageVerdict: r.backstageVerdict.trim() }
        : {}),
      ...(r.onstageMuted === true ? { onstageMuted: true } : {}),
      status,
      createdFloor:
        typeof r.createdFloor === "number" && Number.isFinite(r.createdFloor)
          ? Math.max(0, Math.round(r.createdFloor))
          : 0,
      lastUpdatedFloor:
        typeof r.lastUpdatedFloor === "number" && Number.isFinite(r.lastUpdatedFloor)
          ? Math.max(0, Math.round(r.lastUpdatedFloor))
          : 0,
      staleBoxes:
        typeof r.staleBoxes === "number" && Number.isFinite(r.staleBoxes)
          ? Math.max(0, Math.round(r.staleBoxes))
          : 0,
    });
  }
  return orderHardLedgers(out);
}

// Keep every open condition. Omission from a partial update is not resolution.
export function orderHardLedgers(ledgers: HardLedgerRecord[]): HardLedgerRecord[] {
  const active: HardLedgerRecord[] = [];
  const others: HardLedgerRecord[] = [];
  for (const item of ledgers) {
    if (item.status === "active") {
      active.push({ ...item });
    } else {
      others.push({ ...item });
    }
  }
  active.sort((a, b) => b.lastUpdatedFloor - a.lastUpdatedFloor);
  return [...active, ...others];
}

export function getActiveHardLedgers(
  ledgers: HardLedgerRecord[] | null | undefined
): HardLedgerRecord[] {
  if (!Array.isArray(ledgers) || ledgers.length === 0) return [];
  return ledgers.filter((l) => l && l.status === "active");
}

/**
 * Brain legislative merge for A02 qualitative hard ledgers:
 * - Supports upsert / retire / invalidate.
 * - Updates the age of untouched records without retiring them.
 * - Rejects new active onstage ledgers belonging to a rejected old-focus reactivation.
 */
export function mergeBrainHardLedgers(
  existing: HardLedgerRecord[] | undefined,
  updates: BrainUpdatePayload["hard_ledger_updates"] | undefined,
  floorNow: number,
  opts?: { rejectedFocus?: string; focusMatcher?: (focus: string, text: string) => boolean }
): HardLedgerRecord[] {
  const floor = Math.max(0, Math.round(floorNow));
  const list: HardLedgerRecord[] = Array.isArray(existing)
    ? existing.map((l) => ({
        ...l,
        parties: [...l.parties],
        coreInterests: [...l.coreInterests],
        redLines: [...l.redLines],
        chipsAndLeverage: [...l.chipsAndLeverage],
        exchangeTerms: [...l.exchangeTerms],
        invalidationTriggers: [...l.invalidationTriggers],
      }))
    : [];
  const touchedIds = new Set<string>();

  if (Array.isArray(updates) && updates.length > 0) {
    for (let i = 0; i < updates.length; i++) {
      const u = updates[i];
      if (!u || typeof u !== "object") continue;
      const op = (u.op || "upsert").toLowerCase();
      const rawId = typeof u.id === "string" ? u.id.trim() : "";
      const rawTitle = typeof u.title === "string" ? u.title.trim() : "";

      const idx = list.findIndex(
        (l) =>
          (rawId && l.id.toLowerCase() === rawId.toLowerCase()) ||
          (!rawId && rawTitle && l.title.toLowerCase() === rawTitle.toLowerCase())
      );

      if (op === "retire" || op === "invalidate") {
        if (idx >= 0) {
          list[idx] = {
            ...list[idx],
            status: op === "invalidate" ? "invalidated" : "resolved",
            lastUpdatedFloor: floor,
            staleBoxes: 0,
            ...(typeof u.reason === "string" && u.reason.trim()
              ? { backstageVerdict: u.reason.trim() }
              : {}),
          };
          touchedIds.add(list[idx].id.toLowerCase());
        }
        continue;
      }

      // Guard: if Brain's converge directive for a rejected old focus was blocked, do NOT mount a
      // brand-new active onstage hard ledger for that rejected focus.
      if (
        opts?.rejectedFocus &&
        opts.focusMatcher &&
        idx < 0 &&
        opts.focusMatcher(
          opts.rejectedFocus,
          `${rawTitle} ${(u.parties || []).join(" ")} ${u.onstage_boundary || ""}`
        )
      ) {
        continue;
      }

      if (idx >= 0) {
        const prev = list[idx];
        const nextBoundary =
          typeof u.onstage_boundary === "string" && u.onstage_boundary.trim()
            ? sanitizeA02OnstageBoundary(u.onstage_boundary)
            : prev.onstageBoundary;
        // Preserve offstage muting while Brain maintains an active background ledger;
        // only flip onstageMuted when Brain explicitly specifies onstage_present or revives a non-active ledger.
        const nextMuted =
          typeof u.onstage_present === "boolean"
            ? !u.onstage_present
            : prev.status === "active"
              ? Boolean(prev.onstageMuted)
              : false;
        list[idx] = {
          ...prev,
          title: rawTitle || prev.title,
          parties: u.parties ? sanitizeList(u.parties) : prev.parties,
          coreInterests: u.core_interests
            ? sanitizeList(u.core_interests)
            : prev.coreInterests,
          redLines: u.red_lines ? sanitizeList(u.red_lines) : prev.redLines,
          chipsAndLeverage: u.chips_and_leverage
            ? sanitizeList(u.chips_and_leverage)
            : prev.chipsAndLeverage,
          exchangeTerms: u.exchange_terms
            ? sanitizeList(u.exchange_terms)
            : prev.exchangeTerms,
          invalidationTriggers: u.invalidation_triggers
            ? sanitizeList(u.invalidation_triggers)
            : prev.invalidationTriggers,
          onstageBoundary: nextBoundary,
          onstageMuted: nextMuted,
          status: "active",
          lastUpdatedFloor: floor,
          staleBoxes: 0,
        };
        touchedIds.add(list[idx].id.toLowerCase());
      } else if (rawTitle) {
        const usedIds = new Set(list.map((l) => l.id.toLowerCase()));
        let mintedId = rawId || `HL_${floor}_${i + 1}`;
        let rev = 2;
        while (usedIds.has(mintedId.toLowerCase())) {
          mintedId = `HL_${floor}r${rev++}_${i + 1}`;
        }
        const boundary = sanitizeA02OnstageBoundary(u.onstage_boundary);
        list.push({
          id: mintedId,
          title: rawTitle,
          parties: sanitizeList(u.parties),
          coreInterests: sanitizeList(u.core_interests),
          redLines: sanitizeList(u.red_lines),
          chipsAndLeverage: sanitizeList(u.chips_and_leverage),
          exchangeTerms: sanitizeList(u.exchange_terms),
          invalidationTriggers: sanitizeList(u.invalidation_triggers),
          onstageBoundary: boundary,
          ...(u.onstage_present === false ? { onstageMuted: true } : {}),
          status: "active",
          createdFloor: floor,
          lastUpdatedFloor: floor,
          staleBoxes: 0,
        });
        touchedIds.add(mintedId.toLowerCase());
      }
    }
  }

  for (let i = 0; i < list.length; i++) {
    const l = list[i];
    if (l.status === "active" && !touchedIds.has(l.id.toLowerCase())) {
      const nextStale = (l.staleBoxes || 0) + 1;
      list[i] = { ...l, staleBoxes: nextStale };
    }
  }

  return orderHardLedgers(list);
}

/**
 * Applies Sync's conditional two-column A02 adjudication updates deterministically:
 * - Strict ACL: ONLY modifies existing active ledger IDs (hallucinated IDs are ignored & reported).
 * - Anti-Retcon: honors landed prose facts (breakthrough / creative_bypass / invalidated / gray_success / npc_pivot).
 * - Two-column isolation: `backstage_verdict` stays strictly in backstage state (0-byte across @D0),
 *   while `onstage_boundary` is scrubbed via `sanitizeA02OnstageBoundary` before saving.
 */
export function applySyncA02Updates(
  existing: HardLedgerRecord[] | undefined,
  updates: SyncCheckResult["a02_updates"] | undefined,
  floorNow: number
): {
  ledgers: HardLedgerRecord[];
  appliedIds: string[];
  ignoredIds: string[];
  explicitOnstageIds: string[];
  explicitOffstageIds: string[];
  implicitConfrontationIds: string[];
} {
  const list: HardLedgerRecord[] = Array.isArray(existing)
    ? existing.map((l) => ({
        ...l,
        parties: [...l.parties],
        coreInterests: [...l.coreInterests],
        redLines: [...l.redLines],
        chipsAndLeverage: [...l.chipsAndLeverage],
        exchangeTerms: [...l.exchangeTerms],
        invalidationTriggers: [...l.invalidationTriggers],
      }))
    : [];
  const appliedIds: string[] = [];
  const ignoredIds: string[] = [];
  const explicitOnstageIds: string[] = [];
  const explicitOffstageIds: string[] = [];
  const implicitConfrontationIds: string[] = [];
  if (!Array.isArray(updates) || updates.length === 0) {
    return {
      ledgers: list,
      appliedIds,
      ignoredIds,
      explicitOnstageIds,
      explicitOffstageIds,
      implicitConfrontationIds,
    };
  }

  const floor = Math.max(0, Math.round(floorNow));
  for (const upd of updates) {
    if (!upd || typeof upd !== "object" || typeof upd.id !== "string" || !upd.id.trim()) {
      continue;
    }
    const targetId = upd.id.trim();
    const idx = list.findIndex((l) => l.id.toLowerCase() === targetId.toLowerCase());
    if (idx < 0 || list[idx].status !== "active") {
      ignoredIds.push(targetId);
      continue;
    }

    const prev = list[idx];
    const outcome: A02VerdictOutcome =
      typeof upd.outcome === "string" && VALID_A02_OUTCOMES.has(upd.outcome as A02VerdictOutcome)
        ? (upd.outcome as A02VerdictOutcome)
        : "unchanged";

    const hasRawBoundaryStr =
      typeof upd.onstage_boundary === "string" && upd.onstage_boundary.trim().length > 0;
    let nextStatus: HardLedgerStatus = prev.status;
    if (
      typeof upd.status === "string" &&
      VALID_LEDGER_STATUSES.has(upd.status as HardLedgerStatus)
    ) {
      nextStatus = upd.status as HardLedgerStatus;
    } else if (outcome === "invalidated") {
      nextStatus = "invalidated";
    } else if (outcome === "breakthrough" || outcome === "creative_bypass") {
      // If Sync didn't provide an ongoing next-turn boundary for a breakthrough/bypass, resolve it cleanly
      nextStatus = hasRawBoundaryStr ? "active" : "resolved";
    }

    const nextChips = [...prev.chipsAndLeverage];
    if (typeof upd.chips_note === "string" && upd.chips_note.trim()) {
      const cleanChip = upd.chips_note.trim();
      if (!nextChips.includes(cleanChip)) {
        nextChips.push(cleanChip);
      }
    }

    const nextRedLines = [...prev.redLines];
    if (typeof upd.redline_note === "string" && upd.redline_note.trim()) {
      const cleanRed = upd.redline_note.trim();
      if (!nextRedLines.includes(cleanRed)) {
        nextRedLines.push(cleanRed);
      }
    }

    const scrubbedBoundary = hasRawBoundaryStr
      ? sanitizeA02OnstageBoundary(upd.onstage_boundary)
      : "";
    // Weak-model / spoiler-leak safety: if the incoming boundary was scrubbed empty because it
    // leaked backstage secrets, fall back to the previous safe boundary rather than injecting a leak.
    const nextBoundary = scrubbedBoundary || prev.onstageBoundary;

    const verdictText =
      typeof upd.backstage_verdict === "string" && upd.backstage_verdict.trim()
        ? `[${outcome}] ${upd.backstage_verdict.trim()}`
        : prev.backstageVerdict;

    // End-of-turn presence discipline:
    // - Explicit `onstage_present` boolean is authoritative (reflects whether this ledger still directly
    //   constrains the current scene or an ongoing live channel like phone/telepathy at end of turn).
    // - When `onstage_present` is omitted, NEVER pre-unmute here! Preserve `prev.onstageMuted` and pass
    //   direct confrontation outcomes (`blocked`/`gray_success`/active `breakthrough`/`creative_bypass`)
    //   as `implicitConfrontationIds` so `reconcileA02StagePresence` can yield to same-turn departures.
    const isDirectConfrontation =
      outcome === "blocked" ||
      outcome === "gray_success" ||
      ((outcome === "breakthrough" || outcome === "creative_bypass") && nextStatus === "active");

    let nextMuted: boolean;
    if (nextStatus !== "active") {
      nextMuted = false;
    } else if (typeof upd.onstage_present === "boolean") {
      nextMuted = !upd.onstage_present;
      if (upd.onstage_present) {
        explicitOnstageIds.push(prev.id);
      } else {
        explicitOffstageIds.push(prev.id);
      }
    } else {
      nextMuted = Boolean(prev.onstageMuted);
      if (isDirectConfrontation) {
        implicitConfrontationIds.push(prev.id);
      }
    }

    list[idx] = {
      ...prev,
      status: nextStatus,
      chipsAndLeverage: nextChips,
      redLines: nextRedLines,
      onstageBoundary: nextBoundary,
      onstageMuted: nextMuted,
      ...(verdictText ? { backstageVerdict: verdictText } : {}),
      lastUpdatedFloor: floor,
      staleBoxes: 0,
    };
    appliedIds.push(prev.id);
  }

  return {
    ledgers: orderHardLedgers(list),
    appliedIds,
    ignoredIds,
    explicitOnstageIds,
    explicitOffstageIds,
    implicitConfrontationIds,
  };
}

/**
 * Formats compact Sync context ONLY when active hard ledgers exist (0 bytes otherwise).
 */
export function formatA02SyncBrief(ledgers: HardLedgerRecord[] | null | undefined): string {
  const active = getActiveHardLedgers(ledgers);
  if (active.length === 0) return "";
  const lines = active.map((l) => {
    const stageTag = l.onstageMuted ? "台前暂隐·未在场" : "台前在场";
    const parts = [
      `[${l.id}｜${stageTag}] ${l.title}${l.parties.length ? `（关联方：${l.parties.join("、")}）` : ""}`,
      l.coreInterests.length ? `诉求：${l.coreInterests.join("；")}` : "",
      l.redLines.length ? `底线/顾忌：${l.redLines.join("；")}` : "",
      l.chipsAndLeverage.length ? `筹码：${l.chipsAndLeverage.join("；")}` : "",
      l.exchangeTerms.length ? `可交换口：${l.exchangeTerms.join("；")}` : "",
      l.invalidationTriggers.length ? `失效条件：${l.invalidationTriggers.join("；")}` : "",
      l.onstageBoundary ? `当前台前边界：${l.onstageBoundary}` : "",
    ].filter(Boolean);
    return `- ${parts.join(" | ")}`;
  });
  return [
    `【当前活跃局势硬底账（A02 · 仅事后核验已落地事实，绝不反悔推翻正文）】`,
    ...lines,
  ].join("\n");
}

/**
 * Formats Tier B camera-visible, zero-spoiler behavioral boundaries for @D0 (0 bytes if none active).
 * SECURITY: NEVER prepends backstage `ledger.title` (which may name hidden culprits/secrets),
 * and skips active ledgers currently marked `onstageMuted` (offstage camera).
 */
export function formatA02D0Boundaries(
  ledgers: HardLedgerRecord[] | null | undefined
): string[] {
  const active = getActiveHardLedgers(ledgers);
  if (active.length === 0) return [];
  const out: string[] = [];
  for (const l of active) {
    if (l.onstageMuted) continue;
    const clean = sanitizeA02OnstageBoundary(l.onstageBoundary);
    if (!clean) continue;
    if (!out.includes(clean)) out.push(clean);
  }
  return out;
}
