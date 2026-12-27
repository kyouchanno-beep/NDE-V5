import type {
  BrainDroppedSparkCandidate, BrainInvalidPrereqNotice, BrainSparkParseDiagnostics,
  BrainUpdatePayload, DecelerateLens, FunnelLayer, IsolationAxis, LlmErrorKind,
  SparkItem, SyncCheckResult, TensionMood, TidalPhase, VaultOp, WorldClock, WorldClockKind,
} from "./types";
import { normalizeVolumeTitle } from "./state";
import { sanitizeFunnelLayer } from "./funnel";
import {
  sanitizeClockKind, sanitizeEpistemicType, sanitizeFactCertainty, sanitizeStringList, syncRecordScope,
} from "./ledger";
import { parseBrainPrereqExpression, parseRobustJson } from "../nde-v5/llm";
import * as playerFocus from "./focus";
import * as premises from "./premises";

/**
 * Natural-Delimiter Parser for Brain's freeform Screenwriter Notebook (《幕后编剧手记》):
 * - Preserves Brain's exact prose verbatim (ZERO cheap-model rewriting / voice washing!).
 * - Splits natural sections:
 *     ===【导演便签】===         -> spoiler-free 1-sentence pitch + optional volume/tide/isolation metadata
 *     ===【后台底牌与后手】===   -> physically isolated backstage vault (NEVER enters @D0)
 *     ===【当期台前风向与引子】=== -> onstage field pressure + ready-to-use sparks (optional character_stance & trigger_hint)
 * - Seamlessly falls back to `parseRobustJson` if the model returned legacy JSON.
 */
export function parseBrainProseOutput(
  rawText: string,
  explicitReasoning = ""
): BrainUpdatePayload | null {
  let full = String(rawText || "").trim();
  const cleanReasoning = String(explicitReasoning || "").trim();
  if (!full && cleanReasoning) {
    full = cleanReasoning;
  }
  if (!full) return null;

  // 0. Compatibility unwrap for st_fallback presets that wrap tool outputs in <snowflake_json> or <game>
  const sfMatch = full.match(/<snowflake_json\b[^>]*>([\s\S]*?)<\/snowflake_json>/i);
  if (sfMatch && sfMatch[1] && sfMatch[1].trim()) {
    full = sfMatch[1].trim();
  } else {
    const gameMatch = full.match(/<game\b[^>]*>([\s\S]*?)<\/game>/i);
    if (gameMatch && gameMatch[1] && /===?\s*【?(?:导演便签|后台底牌|当期台前)|^\s*\{/m.test(gameMatch[1])) {
      full = gameMatch[1].trim();
    }
  }

  // 1. Dual-format compatibility: if response is pure/fenced JSON, parse via robust JSON parser
  const trimmedHead = full.replace(/^```(?:json)?\s*/i, "").trim();
  if (trimmedHead.startsWith("{")) {
    const asJson = parseRobustJson(full);
    if (asJson && typeof asJson === "object" && !Array.isArray(asJson)) {
      const obj = asJson as BrainUpdatePayload;
      if (!obj.brain_notes) obj.brain_notes = cleanReasoning ? `${cleanReasoning}\n\n${full}` : full;
      return obj;
    }
  }

  // 2. Explicit NO-OP detection
  const noopMatch = full.match(/^(?:===)?\s*\[?\s*NO[-_\s]?OP\s*\]?\s*[:：-]?\s*(.*)$/im);
  if (noopMatch && !/===?\s*【?(?:当期)?台前风向|后台底牌/i.test(full)) {
    return {
      noop: true,
      noop_reason: (noopMatch[1] || "当前戏势自然流动，总编剧行使留白权").trim().slice(0, 180),
      brain_notes: cleanReasoning && !full.includes(cleanReasoning) ? `${cleanReasoning}\n\n${full}` : full,
    };
  }

  // 3. Locate natural section delimiters
  type SectionKind = "pitch" | "backstage" | "onstage" | "notes";
  interface SectionHit {
    kind: SectionKind;
    start: number;
    contentStart: number;
  }

  const headerRe =
    /(?:^|\n)\s*(?:={2,}|#{1,4})?\s*[【\[]?\s*(导演便签|一句话风向|后台底牌与后手|后台底牌与远期走向|后台底牌|幕后底牌|当期台前风向与引子|当期台前风向|台前风向与引子|台前活切口|台前引子|编剧手记|宏观推演)\s*[】\]]?\s*(?:={2,})?\s*(?=\n|$)/g;

  const collectHits = (target: string): SectionHit[] => {
    const list: SectionHit[] = [];
    headerRe.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = headerRe.exec(target)) !== null) {
      const label = match[1];
      let kind: SectionKind = "notes";
      if (/导演便签|一句话风向/.test(label)) kind = "pitch";
      else if (/后台底牌|幕后底牌/.test(label)) kind = "backstage";
      else if (/台前/.test(label)) kind = "onstage";
      list.push({
        kind,
        start: match.index,
        contentStart: match.index + match[0].length,
      });
    }
    return list;
  };

  let hits = collectHits(full);
  if (hits.length === 0 && cleanReasoning && cleanReasoning !== full) {
    const reasoningHits = collectHits(cleanReasoning);
    if (reasoningHits.length > 0) {
      full = cleanReasoning;
      hits = reasoningHits;
    }
  }

  if (hits.length === 0) {
    // Unstructured fallback: treat as notes + extract bullet sparks if present
    return null;
  }

  const sections: Record<SectionKind, string[]> = {
    pitch: [],
    backstage: [],
    onstage: [],
    notes: [],
  };

  // Anything before the first delimiter is part of freeform brainstorming notes
  const preface = full.slice(0, hits[0].start).trim();
  if (preface) sections.notes.push(preface);

  for (let i = 0; i < hits.length; i++) {
    const end = i + 1 < hits.length ? hits[i + 1].start : full.length;
    const body = full.slice(hits[i].contentStart, end).trim();
    if (body) sections[hits[i].kind].push(body);
  }

  const pitchBlock = sections.pitch.join("\n").trim();
  const rawBackstageVault = sections.backstage.join("\n\n").trim();
  const onstageBlock = sections.onstage.join("\n\n").trim();

  if (!pitchBlock && !rawBackstageVault && !onstageBlock) {
    return null;
  }

  // V5.3.1 / V5.3.2 Legislative Ledger Lines & Vault `{ op: "keep" | "replace" }` parsing
  const parsedClockUpdates: NonNullable<BrainUpdatePayload["clock_updates"]> = [];
  const parsedRelationNotes: NonNullable<BrainUpdatePayload["relation_notes"]> = [];
  const parsedArchivedFacts: NonNullable<BrainUpdatePayload["archived_facts"]> = [];
  const parsedFactCorrections: NonNullable<BrainUpdatePayload["fact_corrections"]> = [];
  const parsedTracePayoffs: NonNullable<BrainUpdatePayload["trace_payoffs"]> = [];
  const parsedHardLedgerUpdates: NonNullable<BrainUpdatePayload["hard_ledger_updates"]> = [];
  let parsedFunnelDirective: BrainUpdatePayload["funnel_directive"] | undefined;

  const CLOCK_LINE_RE =
    /^(?:[-*•]\s*)?(?:\*\*)?[\[【]\s*(?:态势时钟|时钟|clock)\s*[\]】](?:\*\*)?\s*[:：]?\s*(.+)$/i;
  const REL_NOTE_LINE_RE =
    /^(?:[-*•]\s*)?(?:\*\*)?[\[【]\s*(?:权限与分寸|权限备注|关系分寸|行为备注|relation_note)\s*[\]】](?:\*\*)?\s*[:：]?\s*(.+)$/i;
  const ARCHIVE_FACT_LINE_RE =
    /^(?:[-*•]\s*)?(?:\*\*)?[\[【]\s*(?:归档事实|休眠事实|远期事实|archive_fact)\s*[\]】](?:\*\*)?\s*[:：]?\s*(.+)$/i;
  const FACT_CORR_LINE_RE =
    /^(?:[-*•]\s*)?(?:\*\*)?[\[【]\s*(?:事实勘误|核验纠偏|事实修正|fact_fix)\s*[\]】](?:\*\*)?\s*[:：]?\s*(.+)$/i;
  const TRACE_PAYOFF_LINE_RE =
    /^(?:[-*•]\s*)?(?:\*\*)?[\[【]\s*(?:伏笔回收|微痕回收|旧痕回收|回收伏笔|trace_payoff)\s*[\]】](?:\*\*)?\s*[:：]?\s*(.+)$/i;
  const FUNNEL_DIR_LINE_RE =
    /^(?:[-*•]\s*)?(?:\*\*)?[\[【]\s*(?:聚焦状态|漏斗状态|收束状态|funnel)\s*[\]】](?:\*\*)?\s*[:：]?\s*(.+)$/i;
  const HARD_LEDGER_LINE_RE =
    /^(?:[-*•]\s*)?(?:\*\*)?[\[【]\s*(?:硬底账|博弈底账|局势底账|hard_ledger|a02)\s*[\]】](?:\*\*)?\s*[:：]?\s*(.+)$/i;
  const HARD_LEDGER_RETIRE_RE =
    /^(?:[-*•]\s*)?(?:\*\*)?[\[【]\s*(?:硬底账退场|底账退场|底账失效|hard_ledger_retire)\s*[\]】](?:\*\*)?\s*[:：]?\s*(.+)$/i;

  const tryParseLegislativeLine = (rawLine: string): boolean => {
    const t = rawLine.trim();
    if (!t) return false;

    const clkM = t.match(CLOCK_LINE_RE);
    if (clkM) {
      const rest = clkM[1].trim();
      if (!rest || /^[（(]?(?:无|暂无|留空|none)[）)]?$/i.test(rest)) return true;
      const segs = rest.split(/\s*[|｜]\s*/).map((s) => s.trim()).filter(Boolean);
      let id: string | undefined;
      let title = "";
      let progress: number | undefined;
      let maxSteps: number | undefined;
      let status: WorldClock["status"] | undefined;
      let clockKind: WorldClockKind | undefined;
      let trigger_hint: string | undefined;
      let spilloverHint: string | undefined;
      let onstage_sign: string | undefined;
      let calibrationProgress: number | undefined;
      let calibrationReason: string | undefined;
      let calibrationAnchor: string | undefined;
      let dormantReason: string | undefined;
      for (const seg of segs) {
        const progM = seg.match(/^(?:进度\s*[:：]\s*)?(\d+)\s*\/\s*(\d+)$/);
        if (progM) {
          progress = Number(progM[1]);
          maxSteps = Number(progM[2]);
          continue;
        }
        const calProgM = seg.match(
          /^(?:校准进度|显式校准|校准|校正|纠偏)\s*[:：]\s*(\d+)(?:\s*\/\s*(\d+))?(?:\s*[（(]\s*(?:理由|依据|原因)?\s*[:：]?\s*(.+?)\s*[）)])?$/i
        );
        if (calProgM) {
          calibrationProgress = Number(calProgM[1]);
          if (calProgM[2]) maxSteps = Number(calProgM[2]);
          if (calProgM[3] && calProgM[3].trim()) {
            calibrationReason = calProgM[3].trim();
          }
          continue;
        }
        const calReasonM = seg.match(/^(?:校准理由|校准依据|校正理由|纠偏理由|校准原因|calibration_reason)\s*[:：]\s*(.+)$/i);
        if (calReasonM) {
          calibrationReason = calReasonM[1].trim();
          continue;
        }
        const calAnchorM = seg.match(/^(?:校准锚点|时间锚点|已计锚点|calibration_anchor)\s*[:：]\s*(.+)$/i);
        if (calAnchorM) {
          calibrationAnchor = calAnchorM[1].trim();
          continue;
        }
        const kindExplicitM = seg.match(/^(?:类型|时钟类型|kind|clock_kind)\s*[:：]\s*(.+)$/i);
        if (kindExplicitM) {
          const parsedKind = sanitizeClockKind(kindExplicitM[1]);
          if (parsedKind) {
            clockKind = parsedKind;
            continue;
          }
        }
        const bareKindM = seg.match(/^(客观期限钟?|事件压力钟?|objective_deadline|event_pressure)$/i);
        if (bareKindM) {
          const parsedKind = sanitizeClockKind(bareKindM[1]);
          if (parsedKind) {
            clockKind = parsedKind;
            continue;
          }
        }
        const dormM = seg.match(/^(?:休眠原因|暂停原因|dormant_reason)\s*[:：]\s*(.+)$/i);
        if (dormM) {
          dormantReason = dormM[1].trim();
          continue;
        }
        const stM = seg.match(/^(?:状态\s*[:：]\s*)?(推进中|ticking|休眠待机|休眠|暂停|dormant|临界溢出|临界|就绪|ready|已结算|结算|关闭|resolved)$/i);
        if (stM) {
          const v = stM[1].toLowerCase();
          if (/休眠|暂停|dormant/.test(v)) status = "dormant";
          else if (/结算|关闭|resolved/.test(v)) status = "resolved";
          else if (/临界|就绪|ready/.test(v)) status = "ready";
          else status = "ticking";
          continue;
        }
        const trigM = seg.match(/^(?:推进条件|触发条件|条件|trigger)\s*[:：]\s*(.+)$/i);
        if (trigM) {
          trigger_hint = trigM[1].trim();
          continue;
        }
        const spillM = seg.match(/^(?:溢出后果|满格后果|溢出|后果|spillover)\s*[:：]\s*(.+)$/i);
        if (spillM) {
          spilloverHint = spillM[1].trim();
          continue;
        }
        const signM = seg.match(/^(?:台前迹象|迹象|sign)\s*[:：]\s*(.+)$/i);
        if (signM) {
          onstage_sign = signM[1].trim();
          continue;
        }
        if (!id && !title && /^[A-Za-z][A-Za-z0-9_-]{1,31}$/.test(seg)) {
          id = seg;
          continue;
        }
        if (!title) {
          const inlineProg = seg.match(/^(.+?)\s*[（(]?\s*(\d+)\s*\/\s*(\d+)\s*[）)]?$/);
          if (inlineProg) {
            title = inlineProg[1].trim();
            progress = Number(inlineProg[2]);
            maxSteps = Number(inlineProg[3]);
          } else {
            title = seg;
          }
        }
      }
      if (title) {
        parsedClockUpdates.push({
          ...(id ? { id } : {}),
          title,
          ...(progress !== undefined ? { progress } : {}),
          ...(maxSteps !== undefined ? { maxSteps } : {}),
          ...(status ? { status } : {}),
          ...(clockKind ? { clockKind } : {}),
          ...(trigger_hint ? { trigger_hint } : {}),
          ...(spilloverHint ? { spilloverHint } : {}),
          ...(onstage_sign ? { onstage_sign } : {}),
          ...(calibrationProgress !== undefined ? { calibrationProgress } : {}),
          ...(calibrationReason ? { calibrationReason } : {}),
          ...(calibrationAnchor ? { calibrationAnchor } : {}),
          ...(dormantReason ? { dormantReason } : {}),
        });
      }
      return true;
    }

    const relM = t.match(REL_NOTE_LINE_RE);
    if (relM) {
      const rest = relM[1].trim();
      if (!rest || /^[（(]?(?:无|暂无|留空|none)[）)]?$/i.test(rest)) return true;
      const splitM = rest.match(/^([^：:|｜]+)\s*(?:[:：]|[|｜])\s*(.+)$/);
      if (splitM && splitM[1].trim() && splitM[2].trim()) {
        parsedRelationNotes.push({
          subject: splitM[1].trim(),
          note: splitM[2].trim(),
        });
      }
      return true;
    }

    const archM = t.match(ARCHIVE_FACT_LINE_RE);
    if (archM) {
      const rest = archM[1].trim();
      if (!rest || /^[（(]?(?:无|暂无|留空|none)[）)]?$/i.test(rest)) return true;
      const segs = rest.split(/\s*[|｜]\s*/).map((s) => s.trim()).filter(Boolean);
      const coreParts: string[] = [];
      let floor: number | undefined;
      let epistemicType = sanitizeEpistemicType("fact", "fact");
      let certainty = sanitizeFactCertainty("confirmed", "confirmed");
      let involvedEntities: string[] = [];
      let holders: string[] = [];
      let relatedIds: string[] = [];
      let evidence: string | undefined;
      for (const seg of segs) {
        const typeM = seg.match(/^(?:认知类型|类型|epistemic)\s*[:：]\s*(.+)$/i);
        if (typeM) {
          const tag = sanitizeEpistemicType(typeM[1], null);
          if (!tag) return true;
          epistemicType = tag;
          continue;
        }
        const certM = seg.match(/^(?:确信度|状态|certainty)\s*[:：]\s*(.+)$/i);
        if (certM) {
          certainty = sanitizeFactCertainty(certM[1], "confirmed");
          continue;
        }
        const invM = seg.match(/^(?:涉及人物|涉及|人物|实体|involved)\s*[:：]\s*(.+)$/i);
        if (invM) {
          involvedEntities = sanitizeStringList(invM[1]);
          continue;
        }
        const holdM = seg.match(/^(?:知情者|知情|持有者|认知持有者|holders)\s*[:：]\s*(.+)$/i);
        if (holdM) {
          holders = sanitizeStringList(holdM[1]);
          continue;
        }
        const relIdsM = seg.match(/^(?:关联|引用|related)\s*[:：]\s*(.+)$/i);
        if (relIdsM) {
          relatedIds = sanitizeStringList(relIdsM[1], 6, 48);
          continue;
        }
        const evM = seg.match(/^(?:依据|出处|证据|evidence)\s*[:：]\s*(.+)$/i);
        if (evM) {
          evidence = evM[1].trim();
          continue;
        }
        const flM = seg.match(/^[\[【]?F(\d+)[\]】]?\s*(.*)$/i);
        if (flM && floor === undefined) {
          floor = Number(flM[1]);
          if (flM[2].trim()) coreParts.push(flM[2].trim());
          continue;
        }
        coreParts.push(seg);
      }
      const factText = coreParts.join("｜").trim();
      if (factText) {
        parsedArchivedFacts.push({
          ...(floor !== undefined ? { floor } : {}),
          fact: factText,
          epistemicType,
          certainty,
          ...(involvedEntities.length > 0 ? { involvedEntities } : {}),
          ...(holders.length > 0 ? { holders } : {}),
          ...(relatedIds.length > 0 ? { relatedIds } : {}),
          ...(evidence ? { evidence } : {}),
        });
      }
      return true;
    }

    const corrM = t.match(FACT_CORR_LINE_RE);
    if (corrM) {
      const rest = corrM[1].trim();
      if (!rest || /^[（(]?(?:无|暂无|留空|none)[）)]?$/i.test(rest)) return true;
      const segs = rest.split(/\s*[|｜]\s*/).map((s) => s.trim()).filter(Boolean);
      const first = segs[0] || "";
      let id: string | undefined;
      let floor: number | undefined;
      let factText = "";
      const idPrefixM = first.match(/^([A-Za-z]{2,4}_F\d+_[A-Za-z0-9]+)\s*(?:[:：]|->|=>|改为|修正为)\s*(.+)$/);
      const floorPrefixM = first.match(/^[\[【]?F(\d+)[\]】]?\s*(?:[:：]|->|=>|改为|修正为)\s*(.+)$/i);
      if (idPrefixM) {
        id = idPrefixM[1].trim();
        factText = idPrefixM[2].trim();
      } else if (floorPrefixM) {
        floor = Number(floorPrefixM[1]);
        factText = floorPrefixM[2].trim();
      }
      let epistemicType: ReturnType<typeof sanitizeEpistemicType> | undefined;
      let involvedEntities: string[] = [];
      let holders: string[] = [];
      for (const seg of segs.slice(1)) {
        const typeM = seg.match(/^(?:认知类型|类型|epistemic)\s*[:：]\s*(.+)$/i);
        if (typeM) {
          const tag = sanitizeEpistemicType(typeM[1], null);
          if (!tag) return true;
          epistemicType = tag;
          continue;
        }
        const invM = seg.match(/^(?:涉及人物|涉及|involved)\s*[:：]\s*(.+)$/i);
        if (invM) {
          involvedEntities = sanitizeStringList(invM[1]);
          continue;
        }
        const holdM = seg.match(/^(?:知情者|知情|持有者|holders)\s*[:：]\s*(.+)$/i);
        if (holdM) {
          holders = sanitizeStringList(holdM[1]);
          continue;
        }
      }
      if (factText && (id || floor !== undefined)) {
        parsedFactCorrections.push({
          ...(id ? { id } : {}),
          ...(floor !== undefined ? { floor } : {}),
          fact: factText,
          ...(epistemicType ? { epistemicType } : {}),
          certainty: "confirmed",
          ...(involvedEntities.length > 0 ? { involvedEntities } : {}),
          ...(holders.length > 0 ? { holders } : {}),
        });
      }
      return true;
    }

    const payoffM = t.match(TRACE_PAYOFF_LINE_RE);
    if (payoffM) {
      const rest = payoffM[1].trim();
      if (!rest || /^[（(]?(?:无|暂无|留空|none)[）)]?$/i.test(rest)) return true;
      const segs = rest.split(/\s*[|｜]\s*/).map((s) => s.trim()).filter(Boolean);
      let id: string | undefined;
      let focus: string | undefined;
      let note = "";
      if (segs.length >= 2) {
        const first = segs[0];
        if (/^[A-Za-z]{2,4}_[A-Za-z0-9_-]+$/.test(first)) {
          id = first;
        } else {
          focus = first.replace(/^(?:焦点|对象)\s*[:：]\s*/, "").trim().slice(0, 48);
        }
        note = segs
          .slice(1)
          .join("｜")
          .replace(/^(?:回收说明|回收结果|说明|结果)\s*[:：]\s*/, "")
          .trim();
      } else {
        const colonSplit = rest.match(/^([^：:]{1,40})\s*[:：]\s*(.+)$/);
        if (colonSplit) {
          const left = colonSplit[1].trim();
          if (/^[A-Za-z]{2,4}_[A-Za-z0-9_-]+$/.test(left)) id = left;
          else focus = left.slice(0, 48);
          note = colonSplit[2].trim();
        } else {
          focus = rest.slice(0, 48);
          note = rest;
        }
      }
      if (note && (id || focus)) {
        parsedTracePayoffs.push({
          ...(id ? { id } : {}),
          ...(focus ? { focus } : {}),
          note: note.slice(0, 160),
        });
      }
      return true;
    }

    const funnelM = t.match(FUNNEL_DIR_LINE_RE);
    if (funnelM) {
      const rest = funnelM[1].trim();
      if (!rest || /^[（(]?(?:无|暂无|留空|none)[）)]?$/i.test(rest)) return true;
      const segs = rest.split(/\s*[|｜]\s*/).map((s) => s.trim()).filter(Boolean);
      const head = (segs[0] || "").toLowerCase();
      let action: "keep" | "converge" | "spread" | "abort" = "keep";
      if (/流产|放弃|止损|abort/.test(head)) action = "abort";
      else if (/铺开|散开|松开|收束完毕|完结|spread/.test(head)) action = "spread";
      else if (/收束|聚焦|纵深|converge/.test(head)) action = "converge";
      const focusSeg = segs[1]?.replace(/^(?:焦点|主题)\s*[:：]\s*/, "").trim();
      const reasonSeg = segs[2]?.replace(/^(?:原因|说明)\s*[:：]\s*/, "").trim();
      parsedFunnelDirective = {
        action,
        ...(focusSeg ? { focus: focusSeg } : {}),
        ...(reasonSeg ? { reason: reasonSeg } : {}),
      };
      return true;
    }

    const hlRetireM = t.match(HARD_LEDGER_RETIRE_RE);
    if (hlRetireM) {
      const rest = hlRetireM[1].trim();
      if (!rest || /^[（(]?(?:无|暂无|留空|none)[）)]?$/i.test(rest)) return true;
      const segs = rest.split(/\s*[|｜]\s*/).map((s) => s.trim()).filter(Boolean);
      const firstRaw = segs[0] || "";
      const first = firstRaw.replace(/^id\s*[:：=]\s*/i, "").trim();
      const isId = /^[A-Za-z]{2,4}_[A-Za-z0-9_-]+$/.test(first);
      const statusSeg = (segs[1] || "").replace(/^(?:状态|status)\s*[:：=]\s*/i, "").toLowerCase();
      const op: "retire" | "invalidate" = /失效|作废|破局|绕过|invalid/.test(statusSeg)
        ? "invalidate"
        : "retire";
      const reasonRaw = segs.slice(2).join("｜") || (segs.length === 2 ? segs[1] : "");
      const reason = reasonRaw.replace(/^(?:原因|理由|reason)\s*[:：=]\s*/i, "").trim();
      if (first) {
        parsedHardLedgerUpdates.push({
          op,
          ...(isId ? { id: first } : { title: first }),
          ...(reason ? { reason: reason } : {}),
        });
      }
      return true;
    }

    const hlM = t.match(HARD_LEDGER_LINE_RE);
    if (hlM) {
      const rest = hlM[1].trim();
      if (!rest || /^[（(]?(?:无|暂无|留空|none)[）)]?$/i.test(rest)) return true;
      const segs = rest.split(/\s*[|｜]\s*/).map((s) => s.trim()).filter(Boolean);
      let id: string | undefined;
      let title = "";
      let parties: string[] | undefined;
      let coreInterests: string[] | undefined;
      let redLines: string[] | undefined;
      let chipsAndLeverage: string[] | undefined;
      let exchangeTerms: string[] | undefined;
      let invalidationTriggers: string[] | undefined;
      let onstageBoundary: string | undefined;
      let onstagePresent: boolean | undefined;
      const splitItems = (val: string) =>
        val
          .split(/[；;、,，]/)
          .map((x) => x.trim())
          .filter(Boolean);
      for (const seg of segs) {
        const idM = seg.match(/^id\s*[:：=]\s*([A-Za-z]{2,4}_[A-Za-z0-9_-]+)$/i);
        if (idM) {
          id = idM[1].trim();
          continue;
        }
        const partyM = seg.match(/^(?:关联方|各方|阵营|人物|parties)\s*[:：=]\s*(.+)$/i);
        if (partyM) {
          parties = splitItems(partyM[1]);
          continue;
        }
        const intM = seg.match(/^(?:诉求|目标|核心诉求|利益|interests?)\s*[:：=]\s*(.+)$/i);
        if (intM) {
          coreInterests = splitItems(intM[1]);
          continue;
        }
        const redM = seg.match(/^(?:底线|红线|顾忌|底线与顾忌|red[_\s]?lines?)\s*[:：=]\s*(.+)$/i);
        if (redM) {
          redLines = splitItems(redM[1]);
          continue;
        }
        const chipM = seg.match(/^(?:筹码|凭仗|杠杆|筹码与信息差|chips?)\s*[:：=]\s*(.+)$/i);
        if (chipM) {
          chipsAndLeverage = splitItems(chipM[1]);
          continue;
        }
        const exM = seg.match(/^(?:交换口|可交换条件|交换条件|松口条件|交易条件|exchange)\s*[:：=]\s*(.+)$/i);
        if (exM) {
          exchangeTerms = splitItems(exM[1]);
          continue;
        }
        const invM = seg.match(/^(?:失效条件|退役条件|破局条件|invalidation)\s*[:：=]\s*(.+)$/i);
        if (invM) {
          invalidationTriggers = splitItems(invM[1]);
          continue;
        }
        const bndM = seg.match(/^(?:台前边界|行为边界|可见边界|boundary|onstage)\s*[:：=]\s*(.+)$/i);
        if (bndM) {
          onstageBoundary = bndM[1].trim();
          continue;
        }
        const presM = seg.match(/^(?:台前状态|在场状态|onstage_present)\s*[:：=]\s*(.+)$/i);
        if (presM) {
          const val = presM[1].trim().toLowerCase();
          if (/^(?:false|offstage|muted|暂隐|未在场|离场|台前暂隐)$/.test(val)) {
            onstagePresent = false;
          } else if (/^(?:true|onstage|在场|台前在场)$/.test(val)) {
            onstagePresent = true;
          }
          continue;
        }
        if (/^(?:台前暂隐|未在场|离场)$/.test(seg)) {
          onstagePresent = false;
          continue;
        }
        if (/^(?:台前在场|在场)$/.test(seg)) {
          onstagePresent = true;
          continue;
        }
        if (!id && /^[A-Za-z]{2,4}_[A-Za-z0-9_-]+$/.test(seg)) {
          id = seg;
        } else if (!title) {
          title = seg.replace(/^(?:标题|议题)\s*[:：=]\s*/, "").trim();
        }
      }
      if (title || id) {
        parsedHardLedgerUpdates.push({
          op: "upsert",
          ...(id ? { id } : {}),
          ...(title ? { title } : {}),
          ...(parties?.length ? { parties } : {}),
          ...(coreInterests?.length ? { core_interests: coreInterests } : {}),
          ...(redLines?.length ? { red_lines: redLines } : {}),
          ...(chipsAndLeverage?.length ? { chips_and_leverage: chipsAndLeverage } : {}),
          ...(exchangeTerms?.length ? { exchange_terms: exchangeTerms } : {}),
          ...(invalidationTriggers?.length ? { invalidation_triggers: invalidationTriggers } : {}),
          ...(onstageBoundary ? { onstage_boundary: onstageBoundary } : {}),
          ...(typeof onstagePresent === "boolean" ? { onstage_present: onstagePresent } : {}),
        });
      }
      return true;
    }

    return false;
  };

  // Extract legislative lines & vault keep/replace directive from backstage section
  const VAULT_KEEP_REVIEWED_RE =
    /^(?:[-*•]\s*)?(?:\*\*)?(?:[\[【]\s*(?:沿用并已复核|沿用[·・\s]*已复核|已复核沿用|keep_reviewed)\s*[\]】]|(?:沿用并已复核|已复核沿用))(?:\*\*)?(?:[：:。.\s（(][^\n]*)?$/i;
  const VAULT_KEEP_RE =
    /^(?:[-*•]\s*)?(?:\*\*)?(?:[\[【]\s*(?:沿用旧底牌|沿用上期底牌|沿用底牌|沿用|keep)\s*[\]】]|(?:沿用旧底牌|沿用上期底牌|沿用底牌))(?:\*\*)?(?:[：:。.\s（(][^\n]*)?$/i;

  let vaultKeepFlag = false;
  let vaultReviewedFlag = false;
  const keptBackstageLines: string[] = [];
  if (rawBackstageVault) {
    for (const rawLine of rawBackstageVault.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (tryParseLegislativeLine(trimmed)) {
        continue;
      }
      if (VAULT_KEEP_REVIEWED_RE.test(trimmed)) {
        vaultKeepFlag = true;
        vaultReviewedFlag = true;
        continue;
      }
      if (VAULT_KEEP_RE.test(trimmed)) {
        vaultKeepFlag = true;
        continue;
      }
      keptBackstageLines.push(rawLine);
    }
  }
  const cleanedBackstageVault = keptBackstageLines.join("\n").trim();
  const vaultOp: VaultOp | undefined =
    vaultKeepFlag && cleanedBackstageVault.length < 40
      ? "keep"
      : cleanedBackstageVault
        ? "replace"
        : undefined;
  const backstageVault = vaultOp === "keep" ? "" : cleanedBackstageVault;

  // Parse lightweight metadata from pitchBlock (optional volume title / tidal phase / isolation axis)
  let directorPitch = "";
  let volumeTitle = "";
  let advanceVolume = false;
  let tidalPhase: TidalPhase | undefined;
  let isolationAxis: IsolationAxis | undefined;
  let pacingNote = "";
  let nonSpoilerGuard = "";
  let worldGravity = "";
  const parsedMilestones: Array<{ inscription: string }> = [];
  const EMPTY_MILESTONE_RE = /^[（(\[【]?(?:无|暂无|无新增|留空|不写|暂无新增|none|n\/a|-+)[）)\]】]?$/i;
  const EMPTY_GRAVITY_RE =
    /^[（(\[【]?(?:无|暂无|无新增|留空|不写|暂无新增|不适用|无需|略|纯日常(?:\/情感)?本?(?:留空|不适用|无需)?|纯情感本?(?:留空|不适用|无需)?|日常(?:\/情感)?本?(?:留空|不适用|无需)?|none|n\/a|-+)[）)\]】]?$/i;
  const stripMdWrap = (s: string): string =>
    s
      .replace(/^\*\*+\s*/, "")
      .replace(/\s*\*\*+$/, "")
      .trim();
  const isEmptyWorldGravity = (raw: string): boolean => {
    const cleaned = stripMdWrap(raw)
      .replace(/^[（(\[【\s]+/, "")
      .replace(/[）)\]】\s]+$/, "")
      .replace(/[。\.…！？!?]+$/, "")
      .trim();
    if (!cleaned) return true;
    if (EMPTY_GRAVITY_RE.test(cleaned)) return true;
    if (
      cleaned.length <= 28 &&
      /^(?:无|暂无|无新增|留空|不写|暂无新增|不适用|无需(?:填写|设置|设定)?|略|none|n\/a|-+)(?:[，,、；;：:\s（(\[【].*)?$/i.test(
        cleaned
      )
    ) {
      return true;
    }
    if (
      cleaned.length <= 32 &&
      /^(?:纯)?(?:日常|情感|恋爱|甜宠)(?:[\/／、与和](?:日常|情感|恋爱|甜宠))?本?(?:[，,、；;：:\s（(].*)?(?:直接)?(?:留空|不写|不适用|无需(?:填写|设置|设定)?|略|无)$/i.test(
        cleaned
      )
    ) {
      return true;
    }
    return false;
  };
  const TOP_GUARD_RE =
    /^(?:[-*•]\s*)?(?:\*\*)?(?:关系与分寸|当前关系与分寸|关系水位与分寸|当前关系与博弈分寸|当前距离感边界|距离感边界|人物分寸|博弈分寸|全场分寸|远景留白护栏)(?:\*\*)?\s*[:：]\s*(.*)$/;
  const TOP_GRAVITY_RE =
    /^(?:[-*•]\s*)?(?:\*\*)?(?:世界重力|规则重力|成长与规则重力|规则与成长重力|现实与成长重力|现实重力|阻力底线)(?:\*\*)?\s*[:：]\s*(.*)$/;

  for (const rawLine of pitchBlock.split(/\r?\n/)) {
    if (tryParseLegislativeLine(rawLine)) continue;
    const line = rawLine.replace(/^\s*(?:[-•]\s*|\*(?!\*)\s*)/, "").trim();
    if (!line) continue;
    const newVolM = line.match(/^(?:\*\*)?(?:新卷|新卷名|开启新卷|跨卷)(?:\*\*)?\s*[:：]\s*(.+)$/);
    if (newVolM) {
      volumeTitle = normalizeVolumeTitle(newVolM[1]);
      advanceVolume = Boolean(volumeTitle);
      continue;
    }
    const volM = line.match(/^(?:\*\*)?(?:卷名|本卷|当前卷)(?:\*\*)?\s*[:：]\s*(.+)$/);
    if (volM) {
      let vt = volM[1].trim();
      const inlineNewM = vt.match(/^(?:[\[【]?\s*新卷\s*[\]】]?\s*[:：·\-]?\s*)(.+)$/);
      if (inlineNewM) {
        advanceVolume = true;
        vt = inlineNewM[1].trim();
      }
      volumeTitle = normalizeVolumeTitle(vt);
      continue;
    }
    const tideM = line.match(/^(?:\*\*)?(?:潮汐|节奏相位|相位)(?:\*\*)?\s*[:：]\s*(.+)$/);
    if (tideM) {
      const v = tideM[1].toLowerCase();
      if (/peak|洪峰|高潮/.test(v)) tidalPhase = "peak";
      else if (/rising|涨潮|发酵|升温/.test(v)) tidalPhase = "rising";
      else if (/aftermath|退潮|余波|善后/.test(v)) tidalPhase = "aftermath";
      else if (/seeding|蓄水|铺垫/.test(v)) tidalPhase = "seeding";
      continue;
    }
    const isoM = line.match(/^(?:\*\*)?(?:隔离方式|隔离模式|隔离轴)(?:\*\*)?\s*[:：]\s*(.+)$/);
    if (isoM) {
      isolationAxis = /时间|前后拍|明牌|喜剧|timeline/i.test(isoM[1]) ? "timeline" : "spatial";
      continue;
    }
    const paceM = line.match(/^(?:\*\*)?(?:气压|微调|节奏)(?:\*\*)?\s*[:：]\s*(.+)$/);
    if (paceM) {
      pacingNote = paceM[1].trim();
      continue;
    }
    const guardPitchM = line.match(TOP_GUARD_RE);
    if (guardPitchM) {
      const gVal = stripMdWrap(guardPitchM[1].trim());
      if (gVal && !EMPTY_MILESTONE_RE.test(gVal)) {
        nonSpoilerGuard = gVal;
      }
      continue;
    }
    const gravityPitchM = line.match(TOP_GRAVITY_RE);
    if (gravityPitchM) {
      const grVal = stripMdWrap(gravityPitchM[1].trim());
      if (grVal && !isEmptyWorldGravity(grVal)) {
        worldGravity = grVal;
      }
      continue;
    }
    const msM = line.match(/^(?:\*\*)?(?:永久锚点|里程碑|卷末碑文)(?:\*\*)?\s*[:：]\s*(.+)$/);
    if (msM) {
      const val = msM[1].trim();
      if (val && !EMPTY_MILESTONE_RE.test(val)) {
        parsedMilestones.push({ inscription: val });
      }
      continue;
    }
    const pitchM = line.match(/^(?:\*\*)?(?:当前主调|风向预告|一句话风向|导演便签)(?:\*\*)?\s*[:：]\s*(.+)$/);
    if (pitchM && !directorPitch) {
      directorPitch = pitchM[1].trim();
      continue;
    }
    if (!directorPitch) {
      directorPitch = line;
    }
  }

  if (!isolationAxis && backstageVault) {
    isolationAxis = /时间轴隔离|反转节奏/.test(backstageVault) ? "timeline" : "spatial";
  }

  // Parse onstage section: field direction lines + bulleted/numbered live sparks (verbatim!) + optional portable [微痕]
  const directionLines: string[] = [];
  const parsedSparks: NonNullable<BrainUpdatePayload["sparks"]> = [];
  let currentSpark: NonNullable<BrainUpdatePayload["sparks"]>[number] | null = null;
  let parsedAmbientTrace: { focus: string; motif: string; carrier: string } | null = null;
  let activeTraceTarget = false;
  let activeGuardTarget = false;
  let activeGravityTarget = false;
  let rawSparkCandidateCount = 0;
  let sawExplicitEmptySparkSentinel = false;
  const droppedSparkCandidates: BrainDroppedSparkCandidate[] = [];
  const invalidPrereqNotices: BrainInvalidPrereqNotice[] = [];
  const parseDiagnosticWarnings: string[] = [];

  const STANCE_SUB_RE =
    /^(?:[-*•]\s*)?(?:\*\*)?(?:角色当下态度|角色姿态|角色态度|当下态度|姿态指向|意图指向|态度[\/／、与]意图指向|局内姿态|角色动机|态度风向)(?:\*\*)?\s*[:：]\s*(.+)$/;
  const HINT_SUB_RE =
    /^(?:[-*•]\s*)?(?:\*\*)?(?:适用时机|触发时机|适用语境|触发语境|语境|时机)(?:\*\*)?\s*[:：]\s*(.+)$/;
  const STANCE_PIPE_RE =
    /^(?:\*\*)?(?:角色当下态度|角色姿态|角色态度|当下态度|姿态指向|意图指向|态度[\/／、与]意图指向|局内姿态|角色动机|态度风向)(?:\*\*)?\s*[:：]\s*(.+)$/;
  const HINT_PIPE_RE =
    /^(?:\*\*)?(?:适用时机|触发时机|适用语境|触发语境|语境|时机)(?:\*\*)?\s*[:：]\s*(.+)$/;
  const TRACE_LINE_RE =
    /^(?:(?:\d+[\.\)、]\s*)|(?:[-*•]\s*))?(?:\*\*)?(?:[\[【(（]\s*(?:\*\*)?(?:微痕|暗线微痕|草蛇灰线|背景微痕|铺垫微痕|伏笔微痕|伏笔|闲笔|暗影)(?:\*\*)?\s*[\]】)）](?:\*\*)?\s*[:：]?|(?:微痕|暗线微痕|草蛇灰线|背景微痕|铺垫微痕|伏笔微痕|伏笔|闲笔)(?:\*\*)?\s*[:：])\s*(.*)$/i;
  const TRACE_LEADING_NOTE_RE = /^(?:[（(\[【][^）)\]】]{1,80}[）)\]】]\s*)+(?:[:：\-—]+\s*)?/;
  const TRACE_FOCUS_RE =
    /^(?:[:：\-—]+\s*)*(?:[（(\[【][^）)\]】]{1,80}[）)\]】]\s*)*(?:[:：\-—]+\s*)*(?:\*\*)?(?:焦点|聚焦对象|聚焦|对象|人物|暗线)(?:\*\*)?\s*[:：]\s*(.+)$/;
  const TRACE_MOTIF_RE =
    /^(?:[:：\-—]+\s*)*(?:[（(\[【][^）)\]】]{1,80}[）)\]】]\s*)*(?:[:：\-—]+\s*)*(?:\*\*)?(?:意象|细节|锚点|意象锚点|微痕内容|内容|铺垫)(?:\*\*)?\s*[:：]\s*(.+)$/;
  const TRACE_CARRIER_RE =
    /^(?:[:：\-—]+\s*)*(?:[（(\[【][^）)\]】]{1,80}[）)\]】]\s*)*(?:[:：\-—]+\s*)*(?:\*\*)?(?:载体|载体门槛|场景载体|触发载体|适用场景|适用时机|触发条件|门槛)(?:\*\*)?\s*[:：]\s*(.+)$/;

  for (const rawLine of onstageBlock.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Optional portable ambient trace ([微痕] / [草蛇灰线]) — strictly separated from onstage sparks!
    const traceM = trimmed.match(TRACE_LINE_RE);
    if (traceM) {
      const rawRest = stripMdWrap((traceM[1] || "").trim());
      const rest = rawRest.replace(TRACE_LEADING_NOTE_RE, "").trim();
      currentSpark = null;
      activeGuardTarget = false;
      activeGravityTarget = false;
      if (rawRest && (EMPTY_MILESTONE_RE.test(rawRest) || (rest && EMPTY_MILESTONE_RE.test(rest)))) {
        parsedAmbientTrace = null;
        activeTraceTarget = false;
        continue;
      }
      // Initialize placeholder immediately so multiline sub-bullets ("- 焦点：..." / "- 意象：..." / "- 载体：...")
      // are always captured by activeTraceTarget and NEVER fall through into itemM as garbage sparks!
      parsedAmbientTrace = {
        focus: "",
        motif: "",
        carrier: "",
      };
      activeTraceTarget = true;

      if (rest) {
        const freeParts: string[] = [];
        for (const seg of rest.split(/\s*[|｜]\s*/)) {
          const p = stripMdWrap(seg.trim());
          if (!p) continue;
          const fm = p.match(TRACE_FOCUS_RE);
          if (fm) {
            parsedAmbientTrace.focus = stripMdWrap(fm[1]).slice(0, 48);
            continue;
          }
          const mm = p.match(TRACE_MOTIF_RE);
          if (mm) {
            parsedAmbientTrace.motif = stripMdWrap(mm[1]);
            continue;
          }
          const cm = p.match(TRACE_CARRIER_RE);
          if (cm) {
            parsedAmbientTrace.carrier = stripMdWrap(cm[1]);
            continue;
          }
          const pStripped = p.replace(TRACE_LEADING_NOTE_RE, "").trim();
          if (pStripped && !EMPTY_MILESTONE_RE.test(pStripped)) {
            freeParts.push(pStripped);
          }
        }
        if (!parsedAmbientTrace.motif && freeParts.length > 0) {
          parsedAmbientTrace.motif = freeParts.join("｜").trim();
        }
      }
      continue;
    }

    // Sub-attributes attached to an active ambient trace (supports inline pipes OR separate bullet lines)
    if (activeTraceTarget && parsedAmbientTrace) {
      const subClean = stripMdWrap(trimmed.replace(/^\s*(?:[-•]\s*|\*(?!\*)\s*)/, "").trim());
      let matchedTraceSub = false;
      const subSegments = subClean.split(/\s*[|｜]\s*/);
      for (const seg of subSegments) {
        const p = stripMdWrap(seg.trim());
        if (!p) continue;
        const fm = p.match(TRACE_FOCUS_RE);
        if (fm) {
          parsedAmbientTrace.focus = stripMdWrap(fm[1]).slice(0, 48);
          matchedTraceSub = true;
          continue;
        }
        const mm = p.match(TRACE_MOTIF_RE);
        if (mm) {
          parsedAmbientTrace.motif = stripMdWrap(mm[1]);
          matchedTraceSub = true;
          continue;
        }
        const cm = p.match(TRACE_CARRIER_RE);
        if (cm) {
          parsedAmbientTrace.carrier = stripMdWrap(cm[1]);
          matchedTraceSub = true;
          continue;
        }
      }
      if (matchedTraceSub) {
        continue;
      }
    }

    // Sub-attributes attached to the current spark (e.g. "适用时机：..." or "角色当下态度：...")
    const stanceSub = trimmed.match(STANCE_SUB_RE);
    if (stanceSub && currentSpark) {
      currentSpark.character_stance = stanceSub[1].trim();
      continue;
    }
    const hintSub = trimmed.match(HINT_SUB_RE);
    if (hintSub && currentSpark) {
      currentSpark.trigger_hint = hintSub[1].trim();
      continue;
    }

    // Explicit field-direction / atmosphere prefix
    const dirM = trimmed.match(/^(?:[-*•]\s*)?(?:\*\*)?(?:场域气压|场域暗流|当期风向|台前气压|宏观气压)(?:\*\*)?\s*[:：]\s*(.+)$/);
    if (dirM) {
      directionLines.push(dirM[1].trim());
      currentSpark = null;
      activeTraceTarget = false;
      activeGuardTarget = false;
      activeGravityTarget = false;
      continue;
    }

    // Top-level relationship & stance guard (关系与分寸 / 当前距离感边界)
    const guardM = trimmed.match(TOP_GUARD_RE);
    if (guardM) {
      const gVal = guardM[1].trim();
      if (gVal && !EMPTY_MILESTONE_RE.test(gVal)) {
        nonSpoilerGuard = gVal;
      }
      currentSpark = null;
      activeTraceTarget = false;
      activeGuardTarget = true;
      activeGravityTarget = false;
      continue;
    }

    // Optional public world-rule & progression gravity guardrail (世界重力 / 规则与成长重力)
    const gravityM = trimmed.match(TOP_GRAVITY_RE);
    if (gravityM) {
      const grVal = stripMdWrap(gravityM[1].trim());
      if (grVal && !isEmptyWorldGravity(grVal)) {
        worldGravity = grVal;
      }
      currentSpark = null;
      activeTraceTarget = false;
      activeGuardTarget = false;
      activeGravityTarget = true;
      continue;
    }

    // Numbered or bulleted spark item
    const itemM = trimmed.match(/^((?:\d+[\.\)、])|(?:[-*•])|(?:【?引子\s*\d*】?[:：]?)|(?:\[?SP\d+\]?[:：]?))\s+(.+)$/i);
    if (itemM && itemM[2]) {
      activeTraceTarget = false;
      activeGuardTarget = false;
      activeGravityTarget = false;
      const itemMarker = itemM[1].trim();
      let body = itemM[2].trim();
      const explicitClearSentinelRe =
        /^(?:\*\*)?(?:暂无新切口|无新切口|清空旧切口|无需新切口|本轮暂不递卡|暂不新增切口|无切口)(?:\*\*)?(?:\s*[（(][^）)\n]{0,40}[）)])?[。.]?$/;
      if (explicitClearSentinelRe.test(body)) {
        sawExplicitEmptySparkSentinel = true;
        currentSpark = null;
        continue;
      }

      rawSparkCandidateCount += 1;
      const candidateIndex = rawSparkCandidateCount;
      let urgency: SparkItem["urgency"] = "brewing";
      let funnelLayer: FunnelLayer | undefined;
      let isSafeExit = false;
      const requiresSparkIds: string[] = [];
      let focusTag = "";
      let invalidPrereqRaw = "";

      const consumeLeadingBracketTags = (input: string): string => {
        let rest = input;
        for (let pass = 0; pass < 8; pass++) {
          // Allow optional pipe immediately preceding another leading bracket tag (e.g. "[L2]｜[前置：L1] 正文...")
          const pipeBeforeBracket = rest.match(/^[|｜]\s*(?=[\[【(（])/);
          if (pipeBeforeBracket) {
            rest = rest.slice(pipeBeforeBracket[0].length).trim();
          }
          const contM = rest.match(/^[\[【(（]\s*(?:续写|承重墙|承接|延续)\s*[:：]\s*([A-Za-z0-9_-]+)\s*[\]】)）]\s*/i);
          if (contM) {
            rest = rest.slice(contM[0].length).trim();
            continue;
          }
          const oocTagM = rest.match(/^[\[【(（]\s*(?:钉板|玩家钉板|高优|愿望|pinned|priority)\s*[\]】)）]\s*/i);
          if (oocTagM) {
            rest = rest.slice(oocTagM[0].length).trim();
            continue;
          }
          const layerTagM = rest.match(/^[\[【(（]\s*(L[123])\s*[\]】)）]\s*/i);
          if (layerTagM) {
            funnelLayer = sanitizeFunnelLayer(layerTagM[1]);
            rest = rest.slice(layerTagM[0].length).trim();
            continue;
          }
          const exitTagM = rest.match(/^[\[【(（]\s*(?:退路|安全退路|换气退路|换气|喘息退路|脱身退路|safe_exit|exit)\s*[\]】)）]\s*/i);
          if (exitTagM) {
            isSafeExit = true;
            rest = rest.slice(exitTagM[0].length).trim();
            continue;
          }
          const prereqLeadM = rest.match(/^[\[【(（]\s*(?:前置|依赖|前置依赖|需先完成|requires?)\s*[:：]\s*([^\]】)）]{1,60})\s*[\]】)）]\s*/i);
          if (prereqLeadM) {
            const parsedPrereq = parseBrainPrereqExpression(prereqLeadM[1], {
              allowTrailingProse: false,
            });
            if (parsedPrereq.valid) {
              for (const tok of parsedPrereq.tokens) {
                requiresSparkIds.push(tok);
              }
            } else if (!invalidPrereqRaw) {
              invalidPrereqRaw = prereqLeadM[1].trim();
            }
            rest = rest.slice(prereqLeadM[0].length).trim();
            continue;
          }
          const urgM = rest.match(/^[\[【(（]\s*(就绪|立即可用|迫近|ready|发酵|发酵中|brewing|随缘|备用|错峰|转场|外围|casual)\s*[\]】)）]\s*/i);
          if (urgM) {
            const u = urgM[1].toLowerCase();
            if (/就绪|立即可用|迫近|ready/.test(u)) urgency = "ready";
            else urgency = "brewing";
            rest = rest.slice(urgM[0].length).trim();
            continue;
          }
          break;
        }
        return rest;
      };

      // Consume leading bracket tags in any order: [就绪] / [备用] / [L1] / [L2] / [L3] / [前置：L1] / [退路] / stray [续写:...]
      // Defensively strips all backend/OOC meta-tags so ZERO layer/mechanics jargon ever leaks into @D0 prose.
      body = consumeLeadingBracketTags(body);

      let characterStance = "";
      let triggerHint = "";

      const PREREQ_PIPE_RE =
        /^(?:\*\*)?(?:前置|前置依赖|依赖|需先完成|requires?)(?:\*\*)?\s*[:：]\s*(.+)$/i;
      const FOCUS_PIPE_RE =
        /^(?:\*\*)?(?:聚焦|焦点|归属焦点|focus)(?:\*\*)?\s*[:：]\s*(.+)$/i;

      // Extract inline pipe segments like "xxx｜姿态：yyy｜适用时机：zzz｜前置：L1"
      // Also supports legacy prefix-style "[L2]｜前置：L1 正文..." via strict prerequisite reference grammar.
      const pipeParts = body.split(/\s*[|｜]\s*/);
      const coreParts: string[] = [];
      for (const part of pipeParts) {
        const p = part.trim();
        if (!p) continue;
        const sm = p.match(STANCE_PIPE_RE);
        if (sm) {
          characterStance = sm[1].trim();
          continue;
        }
        const hm = p.match(HINT_PIPE_RE);
        if (hm) {
          triggerHint = hm[1].trim();
          continue;
        }
        const pm = p.match(PREREQ_PIPE_RE);
        if (pm) {
          const parsedPrereq = parseBrainPrereqExpression(pm[1], {
            allowTrailingProse: true,
          });
          if (parsedPrereq.valid) {
            for (const tok of parsedPrereq.tokens) {
              requiresSparkIds.push(tok);
            }
            if (parsedPrereq.remainder) {
              const cleanedRemainder = consumeLeadingBracketTags(parsedPrereq.remainder);
              if (cleanedRemainder) {
                coreParts.push(cleanedRemainder);
              }
            }
          } else if (!invalidPrereqRaw) {
            invalidPrereqRaw = pm[1].trim();
          }
          continue;
        }
        const fm = p.match(FOCUS_PIPE_RE);
        if (fm) {
          focusTag = fm[1].trim().slice(0, 48);
          continue;
        }
        coreParts.push(p);
      }

      const sparkText = coreParts
        .join("｜")
        .replace(/[（(\[【]\s*(?:前置|依赖|requires?)\s*[:：]\s*[^）)\]】]{1,48}\s*[）)\]】]/gi, "")
        .replace(/[\[【]\s*(?:L[123]|退路|安全退路|换气退路)\s*[\]】]/gi, "")
        .trim();
      if (sparkText && explicitClearSentinelRe.test(sparkText)) {
        rawSparkCandidateCount = Math.max(0, rawSparkCandidateCount - 1);
        sawExplicitEmptySparkSentinel = true;
        currentSpark = null;
        continue;
      }
      if (sparkText) {
        if (invalidPrereqRaw) {
          invalidPrereqNotices.push({
            candidateIndex,
            marker: itemMarker,
            rawPrereq: invalidPrereqRaw.slice(0, 80),
            cardKept: true,
          });
          parseDiagnosticWarnings.push(
            `候选切口 #${candidateIndex}（${itemMarker}）包含无法解析的前置表达式「${invalidPrereqRaw.slice(0, 48)}」，未盲目并入正文亦未写入无效依赖。`
          );
        }
        const sp: NonNullable<BrainUpdatePayload["sparks"]>[number] = {
          id: "",
          sourceType: "thread",
          sourceId: "",
          urgency,
          onstage_spark: sparkText,
          trigger_hint: triggerHint || "气氛自然契合时",
          ...(characterStance ? { character_stance: characterStance } : {}),
          ...(funnelLayer ? { funnel_layer: funnelLayer } : {}),
          ...(requiresSparkIds.length > 0
            ? { requires_spark_ids: Array.from(new Set(requiresSparkIds)) }
            : {}),
          ...(focusTag ? { focus_tag: focusTag } : {}),
          ...(isSafeExit ? { is_safe_exit: true } : {}),
        };
        parsedSparks.push(sp);
        currentSpark = sp;
      } else {
        const dropReason = invalidPrereqRaw
          ? ("unparseable_prereq_expression" as const)
          : ("empty_body_after_metadata" as const);
        droppedSparkCandidates.push({
          candidateIndex,
          marker: itemMarker,
          reason: dropReason,
          rawPreview: trimmed.slice(0, 160),
          ...(requiresSparkIds.length > 0
            ? { parsedPrereqs: Array.from(new Set(requiresSparkIds)) }
            : {}),
          ...(invalidPrereqRaw ? { invalidPrereqRaw: invalidPrereqRaw.slice(0, 80) } : {}),
        });
        if (invalidPrereqRaw) {
          invalidPrereqNotices.push({
            candidateIndex,
            marker: itemMarker,
            rawPrereq: invalidPrereqRaw.slice(0, 80),
            cardKept: false,
          });
          parseDiagnosticWarnings.push(
            `候选切口 #${candidateIndex}（${itemMarker}）被丢弃（unparseable_prereq_expression）：前置表达式「${invalidPrereqRaw.slice(0, 48)}」不符合语法且无独立正文。`
          );
        } else {
          parseDiagnosticWarnings.push(
            `候选切口 #${candidateIndex}（${itemMarker}）被丢弃（empty_body_after_metadata）：剥离元数据字段后正文为空。`
          );
        }
        currentSpark = null;
      }
      continue;
    }

    // Plain prose line before bullets -> onstage field direction or multiline nonSpoilerGuard / worldGravity
    if (!currentSpark && !activeTraceTarget) {
      if (activeGravityTarget) {
        const cleanGravityLine = stripMdWrap(trimmed);
        if (cleanGravityLine && !isEmptyWorldGravity(cleanGravityLine)) {
          worldGravity = worldGravity
            ? `${worldGravity} ${cleanGravityLine}`
            : cleanGravityLine;
        }
      } else if (activeGuardTarget) {
        const cleanGuardLine = stripMdWrap(trimmed);
        if (cleanGuardLine && !EMPTY_MILESTONE_RE.test(cleanGuardLine)) {
          nonSpoilerGuard = nonSpoilerGuard
            ? `${nonSpoilerGuard} ${cleanGuardLine}`
            : cleanGuardLine;
        }
      } else if (
        !/^(?:\*\*)?(?:暂无新切口|无新切口|清空旧切口|无需新切口|本轮暂不递卡|暂不新增切口|无切口)(?:\*\*)?(?:\s*[（(][^）)\n]{0,40}[）)])?[。.]?$/.test(
          trimmed
        ) &&
        !/^[（(][^）)\n]*(?:提纲骨架|一次写成|草样骨架|精炼输出|不含任何后台秘密|反向剧透禁令|仅你自己下次可见)[^）)\n]*[）)]$/.test(
          trimmed
        )
      ) {
        directionLines.push(trimmed);
      }
    } else if (activeTraceTarget && parsedAmbientTrace) {
      const cleanLine = stripMdWrap(trimmed);
      if (cleanLine && !EMPTY_MILESTONE_RE.test(cleanLine)) {
        parsedAmbientTrace.motif = parsedAmbientTrace.motif
          ? `${parsedAmbientTrace.motif} ${cleanLine}`
          : cleanLine;
      }
    } else if (currentSpark) {
      // Continuation line of previous spark
      currentSpark.onstage_spark = `${currentSpark.onstage_spark} ${trimmed}`;
    }
  }

  const rawTraceMotif = parsedAmbientTrace?.motif?.trim() || "";
  const cleanedTraceMotif = rawTraceMotif
    ? rawTraceMotif
        .replace(
          /[（(][^（）()]*(?:点到即止|只写|仅写|勿展开|不解释|顺带|点染|铺垫|伏笔|不点破|不揭晓)[^（）()]*[）)]/g,
          ""
        )
        .replace(
          /[，,；;。]\s*(?:只写|仅写|仅作|点到即止|顺带提|顺手带过|不解释|勿解释|不可解释|切勿展开|无需展开|只描摹|仅描摹).*$/,
          ""
        )
        .trim() || rawTraceMotif
    : "";
  const finalizedAmbientTrace =
    parsedAmbientTrace &&
    cleanedTraceMotif &&
    !EMPTY_MILESTONE_RE.test(cleanedTraceMotif)
      ? {
          focus: parsedAmbientTrace.focus.trim() || "暗线微痕",
          motif: cleanedTraceMotif,
          carrier: parsedAmbientTrace.carrier.trim() || "当前场景自然契合且气氛平缓时",
        }
      : null;

  const onstageDirection = directionLines.join(" ").trim();
  const fullNotes =
    !preface && cleanReasoning && !full.includes(cleanReasoning)
      ? `${cleanReasoning}\n\n${full}`
      : full;

  const explicitClearSparks =
    parsedSparks.length === 0 &&
    Boolean(onstageBlock) &&
    (sawExplicitEmptySparkSentinel ||
      /(?:^|\n)\s*(?:[-*•]|\d+[\.\)、])?\s*(?:\*\*)?(?:暂无新切口|无新切口|清空旧切口|无需新切口|本轮暂不递卡|暂不新增切口|无切口)(?:\*\*)?(?:\s*[（(][^）)\n]{0,40}[）)])?[。.]?\s*(?:$|\n)/.test(
        onstageBlock
      ));

  const parseDiagnostics: BrainSparkParseDiagnostics = {
    rawCandidateCount: rawSparkCandidateCount,
    parsedPlotSparkCount: parsedSparks.length,
    explicitEmptyBox: explicitClearSparks,
    droppedCandidates: droppedSparkCandidates,
    invalidPrereqs: invalidPrereqNotices,
    hasPartialLoss: droppedSparkCandidates.length > 0 || invalidPrereqNotices.length > 0,
    warnings: parseDiagnosticWarnings,
  };

  return {
    director_pitch: directorPitch || onstageDirection,
    onstage_direction: onstageDirection,
    backstage_vault: backstageVault,
    ...(vaultOp ? { vault_op: vaultOp } : {}),
    ...(vaultOp === "keep" && vaultReviewedFlag ? { vault_reviewed: true } : {}),
    ...(parsedClockUpdates.length > 0 ? { clock_updates: parsedClockUpdates } : {}),
    ...(parsedRelationNotes.length > 0 ? { relation_notes: parsedRelationNotes } : {}),
    ...(parsedArchivedFacts.length > 0 ? { archived_facts: parsedArchivedFacts } : {}),
    ...(parsedFactCorrections.length > 0 ? { fact_corrections: parsedFactCorrections } : {}),
    ...(parsedTracePayoffs.length > 0 ? { trace_payoffs: parsedTracePayoffs } : {}),
    ...(parsedFunnelDirective ? { funnel_directive: parsedFunnelDirective } : {}),
    ...(parsedHardLedgerUpdates.length > 0 ? { hard_ledger_updates: parsedHardLedgerUpdates } : {}),
    brain_notes: fullNotes,
    isolation_axis: isolationAxis || "spatial",
    pacing_note: (pacingNote || onstageDirection),
    ...(volumeTitle || tidalPhase || nonSpoilerGuard || worldGravity
      ? {
          arc_wave: {
            ...(volumeTitle ? { volumeTitle } : {}),
            ...(tidalPhase ? { tidalPhase } : {}),
            ...(nonSpoilerGuard ? { nonSpoilerGuard } : {}),
            ...(worldGravity ? { worldGravity } : {}),
          },
        }
      : {}),
    ...(advanceVolume ? { advance_volume: true } : {}),
    ...(parsedMilestones.length > 0 ? { new_milestones: parsedMilestones } : {}),
    ...(parsedSparks.length > 0
      ? { sparks: parsedSparks }
      : explicitClearSparks
        ? { sparks: [] }
        : {}),
    ...(finalizedAmbientTrace
      ? { ambient_trace: finalizedAmbientTrace }
      : onstageBlock
        ? { ambient_trace: null }
        : {}),
    parse_diagnostics: parseDiagnostics,
  };
}

export interface SyncValidationResult {
  ok: boolean;
  value?: SyncCheckResult;
  errorKind?: LlmErrorKind;
  reason?: string;
}

const VALID_SYNC_STAGE_MODES = new Set([
  "play_picks",
  "live_scene",
  "decelerate",
  "climax_blank",
  "replan_now",
  "replan_urgent",
]);
const VALID_SYNC_INTENSITIES = new Set(["calm", "friction", "peak"]);
const VALID_SYNC_PRESSURES = new Set(["subtle", "guided", "assertive"]);
const VALID_DECELERATE_LENSES = new Set(["air_aftermath", "inward_trace", "tabletop_profile"]);
const VALID_TENSION_MOODS = new Set(["conflict", "intimate", "aftermath", "neutral"]);

/**
 * Business-schema integrity gate for Sync JSON responses:
 * - Rejects truncated JSON outputs (`finish_reason=length|max_tokens`) even if `closeTruncatedJson` patched syntax.
 * - Rejects empty `{}` or unrelated objects so failed Sync can NEVER advance `lastSyncedFloor`.
 * - Strictly validates array & enum field types so malformed values (e.g. `consumed_spark_ids: 42`)
 *   degrade cleanly instead of throwing uncaught `TypeError`.
 */
export function validateAndSanitizeSyncResult(
  raw: unknown,
  opts: { finishReason?: string; knownSparkIds?: Iterable<string> } = {}
): SyncValidationResult {
  const isTruncated = /length|max_tokens/i.test(String(opts.finishReason || "").trim());
  if (isTruncated) {
    return {
      ok: false,
      errorKind: "truncated_output",
      reason: `场记输出达到上限被截断（finish_reason=${opts.finishReason}），已拒绝合入并保留原楼层游标`,
    };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      errorKind: "parse_failed",
      reason: "场记返回结果不是有效 JSON 对象",
    };
  }

  const obj = raw as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length === 0) {
    return {
      ok: false,
      errorKind: "parse_failed",
      reason: "场记返回空 JSON 对象（{}），拒绝当作有效核销推进楼层",
    };
  }

  const validateStringArrayField = (
    field: string
  ): { ok: true; value?: string[] } | { ok: false; reason: string } => {
    const v = obj[field];
    if (v === undefined || v === null) return { ok: true };
    if (!Array.isArray(v)) {
      return { ok: false, reason: `场记字段 ${field} 类型非法（应为字符串数组）` };
    }
    const out: string[] = [];
    for (const item of v) {
      if (typeof item !== "string") {
        return { ok: false, reason: `场记字段 ${field} 包含非字符串元素` };
      }
      const trimmed = item.trim();
      if (trimmed) out.push(trimmed);
    }
    return { ok: true, value: out };
  };

  const arrayFields = [
    "consumed_spark_ids",
    "consumed_ids",
    "expired_spark_ids",
    "expired_ids",
    "leaked_spark_ids",
    "planted_seed_ids",
    "echoed_seed_ids",
    "anchored_seed_ids",
    "d0_pick_ids",
  ] as const;

  const sanitizedArrays: Record<string, string[] | undefined> = {};
  for (const field of arrayFields) {
    const chk = validateStringArrayField(field);
    if (!chk.ok) {
      return { ok: false, errorKind: "parse_failed", reason: chk.reason };
    }
    if (chk.value !== undefined) sanitizedArrays[field] = chk.value;
  }

  if (obj.clock_ticks !== undefined && obj.clock_ticks !== null && !Array.isArray(obj.clock_ticks)) {
    return {
      ok: false,
      errorKind: "parse_failed",
      reason: "场记字段 clock_ticks 类型非法（应为数组）",
    };
  }

  if (obj.fact_line !== undefined && obj.fact_line !== null && typeof obj.fact_line !== "string") {
    return {
      ok: false,
      errorKind: "parse_failed",
      reason: "场记字段 fact_line 类型非法（应为字符串）",
    };
  }

  let normalizedStageMode: SyncCheckResult["next_stage_mode"] | undefined;
  if (obj.next_stage_mode !== undefined && obj.next_stage_mode !== null) {
    if (typeof obj.next_stage_mode !== "string") {
      return {
        ok: false,
        errorKind: "parse_failed",
        reason: `场记字段 next_stage_mode 非法：${String(obj.next_stage_mode)}`,
      };
    }
    const modeLower = obj.next_stage_mode.trim().toLowerCase();
    if (modeLower) {
      if (!VALID_SYNC_STAGE_MODES.has(modeLower)) {
        return {
          ok: false,
          errorKind: "parse_failed",
          reason: `场记字段 next_stage_mode 非法：${String(obj.next_stage_mode)}`,
        };
      }
      normalizedStageMode = modeLower as SyncCheckResult["next_stage_mode"];
    }
  }

  const rawIntensityLower =
    typeof obj.intensity === "string" ? obj.intensity.trim().toLowerCase() : "";
  const hasValidIntensity = VALID_SYNC_INTENSITIES.has(rawIntensityLower);
  const normalizedIntensity: SyncCheckResult["intensity"] = hasValidIntensity
    ? (rawIntensityLower as SyncCheckResult["intensity"])
    : "calm";

  const rawPressureLower =
    typeof obj.d0_pressure === "string" ? obj.d0_pressure.trim().toLowerCase() : "";
  const hasExplicitNonEmptyPressure =
    obj.d0_pressure !== undefined &&
    obj.d0_pressure !== null &&
    !(typeof obj.d0_pressure === "string" && rawPressureLower === "");
  const normalizedPressure: SyncCheckResult["d0_pressure"] | undefined = VALID_SYNC_PRESSURES.has(
    rawPressureLower
  )
    ? (rawPressureLower as SyncCheckResult["d0_pressure"])
    : hasExplicitNonEmptyPressure
      ? "subtle"
      : undefined;

  const sanitizeOptionalString = (val: unknown): string | undefined =>
    typeof val === "string" && val.trim().length > 0 ? val.trim() : undefined;

  let normalizedWakeBrain: SyncCheckResult["wake_brain"] | undefined;
  let hasActionableWakeBrain = false;
  if (typeof obj.wake_brain === "boolean") {
    normalizedWakeBrain = obj.wake_brain;
    hasActionableWakeBrain = obj.wake_brain === true;
  } else if (typeof obj.wake_brain === "string") {
    const wbLower = obj.wake_brain.trim().toLowerCase();
    if (wbLower === "no" || wbLower === "soft" || wbLower === "urgent") {
      normalizedWakeBrain = wbLower;
      hasActionableWakeBrain = wbLower === "soft" || wbLower === "urgent";
    }
  }

  const sanitizedPickId = sanitizeOptionalString(obj.d0_pick_id);
  const knownSparkIdSet =
    opts.knownSparkIds !== undefined
      ? new Set(
          Array.from(opts.knownSparkIds)
            .map((id) => String(id || "").trim())
            .filter(Boolean)
        )
      : null;
  const hasEffectiveIdIn = (arr?: string[]): boolean =>
    Boolean(arr && arr.some((id) => !knownSparkIdSet || knownSparkIdSet.has(id)));
  // V5.3.3+ P1: Soft-sanitize optional `in_progress_spark_ids` so missing or malformed values preserve unknown state
  // without failing the entire Sync turn.
  const sanitizedInProgressIds: string[] | undefined = Array.isArray(obj.in_progress_spark_ids)
    ? Array.from(
        new Set(
          obj.in_progress_spark_ids
            .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
            .map((x) => x.trim())
        )
      )
    : undefined;

  const hasEffectiveActionId =
    hasEffectiveIdIn(sanitizedArrays.consumed_spark_ids) ||
    hasEffectiveIdIn(sanitizedArrays.consumed_ids) ||
    hasEffectiveIdIn(sanitizedInProgressIds) ||
    hasEffectiveIdIn(sanitizedArrays.expired_spark_ids) ||
    hasEffectiveIdIn(sanitizedArrays.expired_ids) ||
    hasEffectiveIdIn(premises.picks(
      sanitizedArrays.d0_pick_ids ?? (sanitizedPickId ? [sanitizedPickId] : []),
      knownSparkIdSet ?? new Set()
    ).ids);

  // Standalone stage routing decisions (decelerate / climax_blank / replan_now / replan_urgent) are valid on their own,
  // whereas default steady-state play_picks must be backed by a real fact_line, actionable wake, or valid spark ID.
  const hasStandaloneStageMode =
    normalizedStageMode === "live_scene" ||
    normalizedStageMode === "decelerate" ||
    normalizedStageMode === "climax_blank" ||
    normalizedStageMode === "replan_now" ||
    normalizedStageMode === "replan_urgent";

  // V5.3.1+ optional clock_ticks sanitization (supports normal 1..2 ticks AND justified large time-skip / catch-up ticks)
  const sanitizedClockTicks: NonNullable<SyncCheckResult["clock_ticks"]> = [];
  if (Array.isArray(obj.clock_ticks)) {
    for (const item of obj.clock_ticks) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === "string" ? rec.id.trim() : "";
      const rawDelta =
        typeof rec.delta === "number" && Number.isFinite(rec.delta)
          ? Math.round(rec.delta)
          : typeof rec.delta === "string" && /^\d+$/.test(rec.delta.trim())
            ? Number(rec.delta.trim())
            : 0;
      if (!id || !Number.isSafeInteger(rawDelta) || rawDelta <= 0) continue;
      const reason =
        typeof rec.reason === "string" && rec.reason.trim()
          ? rec.reason.trim()
          : undefined;
      const elapsedAnchor =
        typeof rec.elapsed_anchor === "string" && rec.elapsed_anchor.trim()
          ? rec.elapsed_anchor.trim()
          : typeof rec.anchor === "string" && rec.anchor.trim()
            ? rec.anchor.trim()
            : undefined;
      const noTimeElapsed = rec.no_time_elapsed === true;
      const isCatchup = rec.is_catchup === true || rec.catchup === true;
      const coveredFloors = Array.isArray(rec.covered_floors)
        ? Array.from(
            new Set(
              rec.covered_floors
                .map((x) => Math.round(Number(x)))
                .filter((x) => Number.isFinite(x) && x >= 0)
            )
          )
        : [];
      const hasLargeStepEvidence = Boolean(reason || elapsedAnchor || isCatchup);
      const boundedDelta = hasLargeStepEvidence ? rawDelta : Math.min(2, rawDelta);
      sanitizedClockTicks.push({
        id,
        delta: boundedDelta,
        ...(reason ? { reason } : {}),
        ...(elapsedAnchor ? { elapsed_anchor: elapsedAnchor } : {}),
        ...(noTimeElapsed ? { no_time_elapsed: true } : {}),
        ...(isCatchup ? { is_catchup: true } : {}),
        ...(coveredFloors.length > 0 ? { covered_floors: coveredFloors } : {}),
      });
    }
  }

  // V5.3.1 optional multi-floor catch-up recovered_facts sanitization
  const sanitizedRecoveredFacts: NonNullable<SyncCheckResult["recovered_facts"]> = [];
  if (Array.isArray(obj.recovered_facts)) {
    for (const item of obj.recovered_facts) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const fact = typeof rec.fact === "string" ? rec.fact.trim() : "";
      const rawFloor =
        typeof rec.floor === "number" && Number.isFinite(rec.floor)
          ? Math.round(rec.floor)
          : typeof rec.floor === "string" && /^F?(\d+)$/i.test(rec.floor.trim())
            ? Number(rec.floor.trim().replace(/^F/i, ""))
            : -1;
      if (!fact || rawFloor < 0) continue;
      const { certainty, holders, involvedEntities: involved } = syncRecordScope(
        rec.epistemic_type ?? rec.epistemicType, rec.certainty, rec.holders, rec.involved ?? rec.involvedEntities
      );
      const evidence =
        typeof rec.evidence === "string" && rec.evidence.trim()
          ? rec.evidence.trim()
          : undefined;
      sanitizedRecoveredFacts.push({
        floor: rawFloor,
        fact: fact,
        epistemic_type: sanitizeEpistemicType(rec.epistemic_type ?? rec.epistemicType, "fact"),
        certainty,
        ...(involved.length > 0 ? { involved } : {}),
        ...(holders.length > 0 ? { holders } : {}),
        ...(evidence ? { evidence } : {}),
      });
    }
  }

  // Auxiliary fields (intensity/d0_pressure) may degrade gracefully, while core business
  // validity must be backed by a real fact, recovered catch-up facts, standalone routing mode,
  // actionable wake signal, or valid spark/clock actions.
  const hasBusinessContent =
    (typeof obj.fact_line === "string" && obj.fact_line.trim().length > 0) ||
    sanitizedRecoveredFacts.length > 0 ||
    sanitizedClockTicks.length > 0 ||
    hasStandaloneStageMode ||
    hasActionableWakeBrain ||
    hasEffectiveActionId;

  if (!hasBusinessContent) {
    return {
      ok: false,
      errorKind: "parse_failed",
      reason: "场记返回对象缺少核心业务字段（fact_line / 明确路由决策 / 有效卡片 ID）",
    };
  }

  const sanitized: SyncCheckResult = {
    ...(obj as unknown as SyncCheckResult),
    consumed_spark_ids: sanitizedArrays.consumed_spark_ids ?? sanitizedArrays.consumed_ids ?? [],
    ...(sanitizedArrays.consumed_ids ? { consumed_ids: sanitizedArrays.consumed_ids } : {}),
    ...(sanitizedInProgressIds !== undefined ? { in_progress_spark_ids: sanitizedInProgressIds } : {}),
    ...(sanitizedArrays.expired_spark_ids ? { expired_spark_ids: sanitizedArrays.expired_spark_ids } : {}),
    ...(sanitizedArrays.expired_ids ? { expired_ids: sanitizedArrays.expired_ids } : {}),
    ...(sanitizedArrays.leaked_spark_ids ? { leaked_spark_ids: sanitizedArrays.leaked_spark_ids } : {}),
    ...(sanitizedArrays.planted_seed_ids ? { planted_seed_ids: sanitizedArrays.planted_seed_ids } : {}),
    ...(sanitizedArrays.echoed_seed_ids ? { echoed_seed_ids: sanitizedArrays.echoed_seed_ids } : {}),
    ...(sanitizedArrays.anchored_seed_ids ? { anchored_seed_ids: sanitizedArrays.anchored_seed_ids } : {}),
    ...(sanitizedArrays.d0_pick_ids ? { d0_pick_ids: sanitizedArrays.d0_pick_ids } : {}),
    ...(sanitizedClockTicks.length > 0 ? { clock_ticks: sanitizedClockTicks } : { clock_ticks: undefined }),
    ...(sanitizedRecoveredFacts.length > 0 ? { recovered_facts: sanitizedRecoveredFacts } : {}),
    fact_line: typeof obj.fact_line === "string" ? obj.fact_line : "",
    intensity: normalizedIntensity,
  };
  if (sanitizedInProgressIds === undefined) {
    delete sanitized.in_progress_spark_ids;
  }
  if (sanitizedClockTicks.length === 0) {
    delete sanitized.clock_ticks;
  }
  if (sanitizedRecoveredFacts.length === 0) {
    delete sanitized.recovered_facts;
  }
  if (obj.fact_epistemic !== undefined && obj.fact_epistemic !== null && String(obj.fact_epistemic).trim()) {
    sanitized.fact_epistemic = sanitizeEpistemicType(obj.fact_epistemic, "fact");
  } else {
    delete sanitized.fact_epistemic;
  }
  const factScope = syncRecordScope(obj.fact_epistemic, obj.fact_certainty, obj.fact_holders, obj.fact_involved);
  if (sanitized.fact_line) sanitized.fact_certainty = factScope.certainty;
  else delete sanitized.fact_certainty;
  if (factScope.involvedEntities.length) sanitized.fact_involved = factScope.involvedEntities;
  else delete sanitized.fact_involved;
  if (factScope.holders.length) sanitized.fact_holders = factScope.holders;
  else delete sanitized.fact_holders;
  const cleanFactEvidence = sanitizeOptionalString(obj.fact_evidence);
  if (cleanFactEvidence) {
    sanitized.fact_evidence = cleanFactEvidence;
  } else {
    delete sanitized.fact_evidence;
  }

  if (normalizedStageMode) {
    sanitized.next_stage_mode = normalizedStageMode;
  } else {
    delete sanitized.next_stage_mode;
  }
  if (normalizedPressure) {
    sanitized.d0_pressure = normalizedPressure;
  } else {
    delete sanitized.d0_pressure;
  }
  if (normalizedWakeBrain !== undefined) {
    sanitized.wake_brain = normalizedWakeBrain;
  } else {
    delete sanitized.wake_brain;
  }

  const rawDecelLensLower =
    typeof obj.decelerate_lens === "string" ? obj.decelerate_lens.trim().toLowerCase() : "";
  if (VALID_DECELERATE_LENSES.has(rawDecelLensLower)) {
    sanitized.decelerate_lens = rawDecelLensLower as DecelerateLens;
  } else {
    delete sanitized.decelerate_lens;
  }

  const rawMoodLower =
    typeof obj.tension_mood === "string" ? obj.tension_mood.trim().toLowerCase() : "";
  if (VALID_TENSION_MOODS.has(rawMoodLower)) {
    sanitized.tension_mood = rawMoodLower as TensionMood;
  } else {
    delete sanitized.tension_mood;
  }

  // Coerce all optional string fields so non-string LLM drift (e.g. array/object) degrades cleanly to empty
  const optionalStringFields = [
    "in_world_time",
    "improv_seed",
    "brief_for_brain",
    "wake_reason",
    "d0_pressure_reason",
    "d0_pick_id",
    "non_event_anchor",
  ] as const;
  for (const field of optionalStringFields) {
    const cleanStr = sanitizeOptionalString(obj[field]);
    if (cleanStr !== undefined) {
      sanitized[field] = cleanStr;
    } else {
      delete sanitized[field];
    }
  }

  // V5.3.3 weak-model hardening: sanitize sparse player_stance / directed_step / a02_updates
  // so non-string drift (e.g. "onstage_boundary": [], numbers, objects) degrades cleanly without crashing settlement.
  const VALID_STANCES = new Set(["investing", "observing", "withdrawing", "uninvolved", "starting"]);
  const rawStance = typeof obj.player_stance === "string" ? obj.player_stance.trim().toLowerCase() : "";
  if (playerFocus.isReference(rawStance)) {
    sanitized.player_stance = rawStance.toUpperCase() as `F${number}`;
  } else if (VALID_STANCES.has(rawStance)) {
    sanitized.player_stance = rawStance as SyncCheckResult["player_stance"];
  } else {
    delete sanitized.player_stance;
  }

  const VALID_DIRECTED_ACTIONS = new Set([
    "in_progress",
    "completed",
    "jumped_to",
    "mild_detour",
    "off_track",
  ]);
  if (obj.directed_step && typeof obj.directed_step === "object" && !Array.isArray(obj.directed_step)) {
    const ds = obj.directed_step as Record<string, unknown>;
    const rawAct = typeof ds.action === "string" ? ds.action.trim().toLowerCase() : "";
    if (VALID_DIRECTED_ACTIONS.has(rawAct)) {
      const cleanStep: NonNullable<SyncCheckResult["directed_step"]> = {
        action: rawAct as NonNullable<SyncCheckResult["directed_step"]>["action"],
      };
      if (typeof ds.next_beat === "number" && Number.isFinite(ds.next_beat)) {
        cleanStep.next_beat = Math.round(ds.next_beat);
      }
      const cleanReason = sanitizeOptionalString(ds.reason);
      if (cleanReason) cleanStep.reason = cleanReason.slice(0, 140);
      sanitized.directed_step = cleanStep;
    } else {
      delete sanitized.directed_step;
    }
  } else {
    delete sanitized.directed_step;
  }

  const VALID_A02_OUTCOMES_SYNC = new Set([
    "unchanged",
    "blocked",
    "gray_success",
    "breakthrough",
    "creative_bypass",
    "invalidated",
    "npc_pivot",
  ]);
  const VALID_A02_STATUSES_SYNC = new Set(["active", "dormant", "resolved", "invalidated"]);
  if (Array.isArray(obj.a02_updates)) {
    const cleanA02: NonNullable<SyncCheckResult["a02_updates"]> = [];
    for (const item of obj.a02_updates) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const id = sanitizeOptionalString(rec.id);
      if (!id) continue;
      const rawOut = typeof rec.outcome === "string" ? rec.outcome.trim().toLowerCase() : "";
      const rawStatus = typeof rec.status === "string" ? rec.status.trim().toLowerCase() : "";
      const cleanVerdict = sanitizeOptionalString(rec.backstage_verdict);
      const cleanBoundary = sanitizeOptionalString(rec.onstage_boundary);
      const cleanChip = sanitizeOptionalString(rec.chips_note);
      const cleanRedline = sanitizeOptionalString(rec.redline_note);
      const rawPresent =
        typeof rec.onstage_present === "boolean" ? rec.onstage_present : undefined;
      cleanA02.push({
        id: id.slice(0, 48),
        outcome: (VALID_A02_OUTCOMES_SYNC.has(rawOut)
          ? rawOut
          : "unchanged") as NonNullable<SyncCheckResult["a02_updates"]>[number]["outcome"],
        ...(VALID_A02_STATUSES_SYNC.has(rawStatus)
          ? { status: rawStatus as NonNullable<SyncCheckResult["a02_updates"]>[number]["status"] }
          : {}),
        backstage_verdict: (cleanVerdict || ""),
        ...(cleanBoundary ? { onstage_boundary: cleanBoundary } : {}),
        ...(typeof rawPresent === "boolean" ? { onstage_present: rawPresent } : {}),
        ...(cleanChip ? { chips_note: cleanChip } : {}),
        ...(cleanRedline ? { redline_note: cleanRedline } : {}),
      });
    }
    if (cleanA02.length > 0) {
      sanitized.a02_updates = cleanA02;
    } else {
      delete sanitized.a02_updates;
    }
  } else {
    delete sanitized.a02_updates;
  }

  return { ok: true, value: sanitized };
}
