import { hashFullString } from "../../curator/isolation";
import type { HarvestedContext } from "../../nde-v5/types";
import type { Session } from "./attach";
import { isHiddenRow } from "./visibility";

// One private, transient receipt per running orchestrator. No prompts, quotations,
// actor names, replies, inferred intent or prior chat objects survive here.
type Receipt = {
  key: string; floor: number; stamp: string; status: string; requested: boolean;
};
const latest = /* @__PURE__ */ new WeakMap<Session, Receipt>();
const reasons: Record<string, string> = {
  already_recent: "线索还在近期对话里",
  already_present: "本轮已经包含原文",
  no_public_anchor: "这轮没有可核对的人物称呼",
  no_intersection: "没有找到共同线索",
  ambiguous: "人物或旧事的对应不够明确",
  competing_topics: "几件旧事都可能相关",
  incomplete_exchange: "缺少当时的问答或紧接的回应",
  conflicting_swipe: "原楼版本不一致",
  source_hidden: "原楼版本或公开范围不一致",
  source_mismatch: "聊天与结算进度不一致",
  current_mismatch: "当前楼层版本或正文不完整",
  no_current_record: "这轮缺少可核对的结算记录",
  unverified_record: "旧记录无法核对",
  unverified_trace: "线索对不上本分支原文",
  over_budget: "没有足够空间容纳完整引文",
  tail_mismatch: "未找到预期的任务末尾",
  host: "本次取材未完成",
};

function stamp(session: Session, floor: number): string {
  const { chat } = session.host.getSTContext();
  if (!Number.isSafeInteger(floor) || floor < 0 || floor >= chat.length) return "";
  // A normal continuation preserves the prefix. Even edits to unquoted turns
  // can change the ambiguity of a lookup. Exclude unselected swipes entirely.
  const marks = [];
  for (let i = 0; i <= floor; i++) {
    const row = chat[i];
    if (isHiddenRow(row)) { marks.push("-"); continue; }
    const swipe = row.swipe_id ?? 0;
    if (!Number.isSafeInteger(swipe) || swipe < 0) return "";
    const stable = !row.swipes?.length || row.swipes[swipe] === row.mes;
    marks.push([!!row.is_user, swipe, stable, hashFullString(row.mes ?? "")].join(","));
  }
  return hashFullString(marks.join(";"));
}

export function forget(session: Session) {
  latest.delete(session);
}

export function begin(session: Session, ctx: HarvestedContext, size: number) {
  forget(session);
  try {
    const floor = ctx.lastFloor;
    const fingerprint = stamp(session, floor);
    if (!fingerprint) return;
    const status = !ctx.recentTurns.length || ctx.recentTurns[0].floor <= 2 ? reasons.already_recent
      : ctx.latestAssistantTurn?.wasTruncated ? reasons.current_mismatch
      : size >= (ctx.budgets?.totalChars ?? Infinity) ? reasons.over_budget : "本次重编不具备取材条件";
    latest.set(session, { key: ctx.chatBindingKey, floor, stamp: fingerprint, status: "未附旧楼 · " + status, requested: false });
  } catch { /* Diagnostics must never gate a Tick. */ }
}

export function skipped(session: Session, reason: string) {
  const r = latest.get(session);
  if (r) r.status = "未附旧楼 · " + (reasons[reason] ?? reasons.host);
}

export function included(session: Session, turns: { floor: number; swipeId: number }[], prompt: string, from: number) {
  const r = latest.get(session);
  if (!r) return;
  try {
    // Only the new, generated block. Its quoted content is JSON escaped, so
    // embedded line breaks cannot forge a floor header. Recent pairs named
    // without being copied are deliberately left out of this list.
    const block = prompt.slice(from);
    const refs = turns.map(t => `F${t.floor}/S${t.swipeId}`).filter(id => block.includes("\n" + id + " "));
    r.status = refs.length ? "附入 " + refs.join("、") : "已附旧楼";
  } catch { forget(session); }
}

// Bind this callback to the specific request. A late retry cannot move the
// next Tick from "assembled" to "requested".
export function onRequest(session: Session) {
  const r = latest.get(session);
  return r ? () => { r.requested = true; } : undefined;
}

export function describe(session: Session): string {
  const r = latest.get(session);
  if (r) {
    try {
      const live = session.resolveLiveChatIdentity();
      if (live.isReliable && !live.groupId && live.bindingKey === r.key && session.state.chatBindingKey === r.key &&
        stamp(session, r.floor) === r.stamp) {
        const stage = r.requested ? "已发起请求，是否采用未知" : "仅见组装，尚未观察到请求";
        return `史官取材 · F${r.floor} 重编 · ${stage}。\n${r.status}。`;
      }
    } catch { /* A missing or transitional host invalidates the receipt. */ }
    forget(session);
  }
  return "史官取材 · 当前分支暂无可核对的重编记录。";
}
