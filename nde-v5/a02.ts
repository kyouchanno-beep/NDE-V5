import type {
  A02VerdictOutcome,
  BrainUpdatePayload,
  EpistemicType,
  HardLedgerRecord,
  HardLedgerStatus,
  PlayerStance,
  SyncCheckResult,
} from "./types";

export const MAX_ACTIVE_HARD_LEDGERS = 2;
export const MAX_STORED_HARD_LEDGERS = 8;
/** Auto-demote untouched active ledgers to dormant after N Brain boxes to avoid permanent sparse Sync tax. */
export const STALE_LEDGER_BOXES_AUTO_DORMANT = 3;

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

export const WHITE_BEAR_SPOILER_RE =
  /(?:严禁|不可|不要|切忌|切勿|禁止|绝不|不得|不能|尚未到|勿在台前).{0,14}(?:点破|剧透|揭穿|揭露|揭开|透露|泄露|泄密|走漏|透风|吐露|抖出|说出|暴露|挑明|拆穿|道出|戳破|知晓)/;
const BACKSTAGE_TAG_LEAK_RE = /(?:幕后真相|后台底牌|隐藏阴谋|真正目的是|实则暗中|secret_truth|backstage)/i;

function sanitizeList(raw: unknown, maxItems = 5, maxLen = 90): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const clean = String(item || "").trim().slice(0, maxLen);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxItems) break;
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
  return cleaned.replace(/[，,；;、\s]+$/, "").trim().slice(0, 220);
}

export function sanitizeHardLedgers(raw: unknown): HardLedgerRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: HardLedgerRecord[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const title = typeof r.title === "string" ? r.title.trim().slice(0, 72) : "";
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
      parties: sanitizeList(r.parties, 6, 36),
      coreInterests: sanitizeList(r.coreInterests, 4, 100),
      redLines: sanitizeList(r.redLines, 4, 100),
      chipsAndLeverage: sanitizeList(r.chipsAndLeverage, 5, 100),
      exchangeTerms: sanitizeList(r.exchangeTerms, 4, 100),
      invalidationTriggers: sanitizeList(r.invalidationTriggers, 4, 100),
      onstageBoundary: sanitizeA02OnstageBoundary(r.onstageBoundary),
      ...(typeof r.backstageVerdict === "string" && r.backstageVerdict.trim()
        ? { backstageVerdict: r.backstageVerdict.trim().slice(0, 240) }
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
    if (out.length >= MAX_STORED_HARD_LEDGERS) break;
  }
  return enforceHardLedgerCaps(out);
}

/**
 * Keeps at most MAX_ACTIVE_HARD_LEDGERS active at once; any overflow active ledgers are
 * cleanly demoted to `dormant` (never silently deleted) to honor L0 sparse gating.
 */
export function enforceHardLedgerCaps(ledgers: HardLedgerRecord[]): HardLedgerRecord[] {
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
  const keptActive = active.slice(0, MAX_ACTIVE_HARD_LEDGERS);
  const overflowDormant = active
    .slice(MAX_ACTIVE_HARD_LEDGERS)
    .map((item) => ({ ...item, status: "dormant" as const }));
  const combined = [...keptActive, ...overflowDormant, ...others];
  return combined.slice(0, MAX_STORED_HARD_LEDGERS);
}

export function getActiveHardLedgers(
  ledgers: HardLedgerRecord[] | null | undefined
): HardLedgerRecord[] {
  if (!Array.isArray(ledgers) || ledgers.length === 0) return [];
  return ledgers.filter((l) => l && l.status === "active").slice(0, MAX_ACTIVE_HARD_LEDGERS);
}

/**
 * Brain legislative merge for A02 qualitative hard ledgers:
 * - Supports upsert / retire / invalidate.
 * - Preserves untouched ledgers and increments `staleBoxes`, auto-demoting stale untouched ledgers
 *   after STALE_LEDGER_BOXES_AUTO_DORMANT boxes so obsolete ledgers never hold permanent Sync tax.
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
      const rawTitle = typeof u.title === "string" ? u.title.trim().slice(0, 72) : "";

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
              ? { backstageVerdict: u.reason.trim().slice(0, 240) }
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
          parties: u.parties ? sanitizeList(u.parties, 6, 36) : prev.parties,
          coreInterests: u.core_interests
            ? sanitizeList(u.core_interests, 4, 100)
            : prev.coreInterests,
          redLines: u.red_lines ? sanitizeList(u.red_lines, 4, 100) : prev.redLines,
          chipsAndLeverage: u.chips_and_leverage
            ? sanitizeList(u.chips_and_leverage, 5, 100)
            : prev.chipsAndLeverage,
          exchangeTerms: u.exchange_terms
            ? sanitizeList(u.exchange_terms, 4, 100)
            : prev.exchangeTerms,
          invalidationTriggers: u.invalidation_triggers
            ? sanitizeList(u.invalidation_triggers, 4, 100)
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
          parties: sanitizeList(u.parties, 6, 36),
          coreInterests: sanitizeList(u.core_interests, 4, 100),
          redLines: sanitizeList(u.red_lines, 4, 100),
          chipsAndLeverage: sanitizeList(u.chips_and_leverage, 5, 100),
          exchangeTerms: sanitizeList(u.exchange_terms, 4, 100),
          invalidationTriggers: sanitizeList(u.invalidation_triggers, 4, 100),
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

  // Increment staleBoxes for untouched active ledgers and auto-demote zombie ledgers to dormant
  for (let i = 0; i < list.length; i++) {
    const l = list[i];
    if (l.status === "active" && !touchedIds.has(l.id.toLowerCase())) {
      const nextStale = (l.staleBoxes || 0) + 1;
      if (nextStale >= STALE_LEDGER_BOXES_AUTO_DORMANT) {
        list[i] = { ...l, status: "dormant", staleBoxes: nextStale };
      } else {
        list[i] = { ...l, staleBoxes: nextStale };
      }
    }
  }

  return enforceHardLedgerCaps(list);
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
      const cleanChip = upd.chips_note.trim().slice(0, 100);
      if (!nextChips.includes(cleanChip)) {
        nextChips.push(cleanChip);
        if (nextChips.length > 5) nextChips.shift();
      }
    }

    const nextRedLines = [...prev.redLines];
    if (typeof upd.redline_note === "string" && upd.redline_note.trim()) {
      const cleanRed = upd.redline_note.trim().slice(0, 100);
      if (!nextRedLines.includes(cleanRed)) {
        nextRedLines.push(cleanRed);
        if (nextRedLines.length > 4) nextRedLines.shift();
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
        ? `[${outcome}] ${upd.backstage_verdict.trim()}`.slice(0, 240)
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
    ledgers: enforceHardLedgerCaps(list),
    appliedIds,
    ignoredIds,
    explicitOnstageIds,
    explicitOffstageIds,
    implicitConfrontationIds,
  };
}

const GENERIC_PARTY_STOPWORDS = new Set<string>([
  "玩家",
  "主角",
  "用户",
  "双方",
  "各方",
  "众人",
  "自己",
  "对方",
  "我方",
  "敌方",
  "他人",
  "player",
  "user",
]);

function buildExcludedPartyTokens(playerName?: string): Set<string> {
  const excluded = new Set<string>(GENERIC_PARTY_STOPWORDS);
  const raw = String(playerName || "").trim();
  if (!raw) return excluded;
  const fullNorm = raw.toLowerCase();
  excluded.add(fullNorm);
  const stripped = raw.replace(/[（(][^（）()]*[）)]/g, "").trim();
  if (stripped) {
    excluded.add(stripped.toLowerCase());
    for (const part of stripped.split(/[、,，/＆&\s·・]+/).filter(Boolean)) {
      if (part.length >= 2) excluded.add(part.toLowerCase());
    }
  }
  return excluded;
}

function extractConcretePartyTokens(ledger: HardLedgerRecord, playerName?: string): string[] {
  const excluded = buildExcludedPartyTokens(playerName);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const rawParty of ledger.parties || []) {
    const clean = String(rawParty || "")
      .replace(/[（(][^（）()]*[）)]/g, "")
      .trim();
    if (!clean) continue;
    const pieces = clean.split(/[、,，/＆&\s]+/).filter(Boolean);
    for (const p of pieces) {
      const norm = p.toLowerCase();
      if (p.length < 2 || excluded.has(norm) || seen.has(norm)) continue;
      seen.add(norm);
      out.push(p);
    }
  }
  return out;
}

/**
 * Separates backstage continuity (`status === "active"`) from onstage camera applicability (`onstageMuted`):
 * - `explicitOnstageIds` / `explicitOffstageIds` (Sync's `onstage_present` boolean) represent whether the
 *   ledger still directly constrains the current scene or an ongoing live channel (face-to-face, phone,
 *   telepathy/传音, remote standoff) at the END of the turn, and always take top precedence.
 * - Same-turn negotiate-then-depart (`playerStance === "withdrawing"` or `sceneShifted === true` without
 *   explicit `onstage_present: true`) NEVER keeps or auto-restores an old boundary from `blocked` etc.
 * - Party name matching is strictly auxiliary evidence: the player's own name (`playerName`) is excluded,
 *   `improv_seed` / `brief_for_brain` are never scanned, and name hits alone (even on `sceneShifted: true`)
 *   NEVER unmute an already-offstage ledger.
 */
export function reconcileA02StagePresence(
  existing: HardLedgerRecord[] | undefined,
  ctx: {
    sceneShifted?: boolean;
    playerStance?: PlayerStance;
    factEpistemic?: EpistemicType;
    explicitOnstageIds?: string[];
    explicitOffstageIds?: string[];
    implicitConfrontationIds?: string[];
    factLine?: string;
    factInvolved?: string[];
    playerName?: string;
    floorNow?: number;
  }
): HardLedgerRecord[] {
  if (!Array.isArray(existing) || existing.length === 0) return [];
  const explicitOnstageSet = new Set(
    (ctx.explicitOnstageIds || []).map((id) => id.toLowerCase())
  );
  const explicitOffstageSet = new Set(
    (ctx.explicitOffstageIds || []).map((id) => id.toLowerCase())
  );
  const implicitConfrontationSet = new Set(
    (ctx.implicitConfrontationIds || []).map((id) => id.toLowerCase())
  );
  const isObjectiveFact = (ctx.factEpistemic || "fact") === "fact";
  const involvedList = (ctx.factInvolved || []).map((s) => String(s || "").trim()).filter(Boolean);
  const auxiliaryHaystack = (
    involvedList.length > 0 ? involvedList.join(" ") : String(ctx.factLine || "")
  ).toLowerCase();
  const floor =
    typeof ctx.floorNow === "number" && Number.isFinite(ctx.floorNow)
      ? Math.max(0, Math.round(ctx.floorNow))
      : undefined;

  const unmute = (ledger: HardLedgerRecord): HardLedgerRecord => ({
    ...ledger,
    onstageMuted: false,
    ...(floor !== undefined ? { lastUpdatedFloor: Math.max(ledger.lastUpdatedFloor, floor) } : {}),
  });
  const mute = (ledger: HardLedgerRecord): HardLedgerRecord =>
    ledger.onstageMuted ? ledger : { ...ledger, onstageMuted: true };

  return existing.map((ledger) => {
    if (!ledger || ledger.status !== "active") return ledger;
    const idKey = ledger.id.toLowerCase();

    // 1) Explicit end-of-turn `onstage_present` boolean from Sync takes absolute precedence
    if (explicitOnstageSet.has(idKey)) {
      return ledger.onstageMuted ? unmute(ledger) : ledger;
    }
    if (explicitOffstageSet.has(idKey)) {
      return mute(ledger);
    }

    // 2) Same-turn withdrawal ALWAYS mutes (even if `blocked` / `gray_success` happened earlier in the turn)
    if (ctx.playerStance === "withdrawing") {
      return mute(ledger);
    }

    // 3) Auxiliary non-player party match (player's real name & generic stopwords excluded)
    const partyTokens = extractConcretePartyTokens(ledger, ctx.playerName);
    const partyMatched =
      partyTokens.length > 0 &&
      partyTokens.some((tok) => auxiliaryHaystack.includes(tok.toLowerCase()));
    const partyInObjectiveFact = isObjectiveFact && partyMatched;

    // 4) Already muted (offstage):
    //    - Name matching alone (even on `sceneShifted: true`) NEVER unmutes (prevents casual mention on
    //      scene transition and player-name false positives without keyword lists).
    //    - Only unmute when Sync omitted `onstage_present` yet adjudicated a live confrontation on the
    //      current non-shifted scene (`!sceneShifted`, objective fact, player not uninvolved, and not
    //      contradicted by concrete non-player party tokens).
    if (ledger.onstageMuted) {
      if (
        implicitConfrontationSet.has(idKey) &&
        ctx.sceneShifted !== true &&
        ctx.playerStance !== "uninvolved" &&
        isObjectiveFact &&
        (partyTokens.length === 0 || involvedList.length === 0 || partyMatched)
      ) {
        return unmute(ledger);
      }
      return ledger;
    }

    // 5) Currently onstage:
    //    - `sceneShifted === true` without explicit `onstage_present: true` mutes the old boundary
    //      (covers both leaving the scene and same-turn negotiate-then-depart even if withdrawing was omitted).
    //    - `playerStance === "uninvolved"` without non-player party in objective fact also mutes.
    if (ctx.sceneShifted === true) {
      return mute(ledger);
    }
    if (ctx.playerStance === "uninvolved" && !partyInObjectiveFact) {
      return mute(ledger);
    }

    return ledger;
  });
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
  ledgers: HardLedgerRecord[] | null | undefined,
  maxLines = 2
): string[] {
  const active = getActiveHardLedgers(ledgers);
  if (active.length === 0) return [];
  const out: string[] = [];
  for (const l of active) {
    if (l.onstageMuted) continue;
    const clean = sanitizeA02OnstageBoundary(l.onstageBoundary);
    if (!clean) continue;
    out.push(clean);
    if (out.length >= maxLines) break;
  }
  return out;
}
