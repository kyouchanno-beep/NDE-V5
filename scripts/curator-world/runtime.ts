import type { ApiSettings, HarvestedContext } from "../../nde-v5/types";
import type { LlmCallParams, LlmCallResult } from "../../nde-v5/llm";
import { accept, collect, readWorld, type State } from "./world";
import { periodAt, type Survey } from "./period";
import { forReview, pending, readReview, type Review } from "./retention";
import { deliver } from "./delivery";
import { isHiddenRow, hasUnmergedPatch } from "../curator-live/visibility";
import type { ScrollSession } from "../curator-scroll/source";

export type Session = ScrollSession & {
  state: State;
  apiSettings: ApiSettings;
  disposed?: boolean;
  host: { fetchImpl?: typeof fetch };
  persistState(): void;
};
export type Engine = {
  callLlmApi(p: LlmCallParams): Promise<LlmCallResult>;
  resolveHostFetch(f?: typeof fetch): typeof fetch | null;
  checkCircuitBreaker(s: State, limit: number): { allowed: boolean };
  saveFloorCheckpoint(s: State, floor: number, swipe: number): State;
};
type Chat = ReturnType<Session["host"]["getSTContext"]>["chat"];

// Change detector for the selected prefix, including old edits, roles and swipes.
// Do not keep copies of private messages or read hidden bodies into the model input.
export function stamp(chat: Chat, end: number) {
  if (!Number.isSafeInteger(end) || end < 0 || end >= chat.length) return "";
  let a = 0x811c9dc5,
    b = 5381;
  for (let i = 0; i <= end; i++) {
    const row = chat[i];
    if (!row) return "";
    const id = row.swipe_id ?? 0;
    const hidden = isHiddenRow(row);
    if (i === end && (hidden || row.is_user || hasUnmergedPatch(row.mes ?? ""))) return "";
    if (
      !hidden &&
      (typeof row.mes !== "string" ||
        (row.swipes !== undefined && !Array.isArray(row.swipes)) ||
        (row.swipes && row.swipes.length > 1 && row.swipe_id == null) ||
        !Number.isSafeInteger(id) ||
        id < 0 ||
        (row.swipes?.length ? row.swipes[id] !== row.mes : id !== 0))
    )
      return "";
    const text = hidden ? "-" : (row.is_user ? "u" : "a") + id + "/" + row.mes!.length + "/" + row.mes;
    for (let j = 0; j < text.length; j++) {
      a = Math.imul(a ^ text.charCodeAt(j), 16777619);
      b = Math.imul(b, 33) ^ text.charCodeAt(j);
    }
  }
  return a.toString(36) + "." + b.toString(36);
}

type Control = {
  key: string;
  session: string;
  enabled: boolean;
  status: string;
  request?: AbortController;
  attempted?: Survey & { prefix: string };
};
const controls = new WeakMap<Session, Control>();
function control(o: Session) {
  const { chatBindingKey: key, chatSessionId: session } = o.state;
  let c = controls.get(o);
  if (!c || c.key !== key || c.session !== session) {
    c?.request?.abort();
    c = { key, session, enabled: false, status: "未开启" };
    controls.set(o, c);
  }
  return c;
}
export function cancel(o: Session, reset = false) {
  const c = controls.get(o);
  if (!c) return;
  c.request?.abort();
  if (c.request) c.status = "上次已中止";
  delete c.request;
  if (reset) controls.delete(o);
  else controls.set(o, { ...c }); // Invalidate earlier Brain tickets as well.
}
export function toggle(o: Session) {
  if (control(o).enabled) {
    cancel(o);
    const c = control(o);
    c.enabled = false;
    c.status = "关闭，仅保留已成立的变化";
    // Only an explicit opt-out discards the review. A reload or chat
    // switch revokes consent but leaves the untrusted record dormant.
    // Older checkpoints must not resurrect it after opt-out.
    if (liveChat(o, o.state.chatBindingKey)) {
      const boards = [o.state.macro, ...o.state.checkpoints.map(cp => cp.macro as State["macro"])];
      if (boards.some(board => board.curatorReview)) {
        for (const board of boards) delete board.curatorReview;
        o.persistState();
      }
    }
    return;
  }
  const c = control(o);
  c.enabled = true;
  c.status = o.state.macro.curatorReview ? "下次编排时核对存档中的待核材料" : "等待跨阶段的变化";
}
export function status(o: Session) {
  const c = control(o);
  const usage = o.state.usage as State["usage"] & { worldCalls?: number };
  const active = c.request;
  // A dialog left open must not stop a different survey or revoke consent.
  const stop = active && (() => {
    if (controls.get(o) !== c || c.request !== active) return;
    active.abort();
    delete c.request;
    c.status = "本次已停止，等下一次阶段变化";
  });
  return { enabled: c.enabled, label: c.status + " · 已尝试 " + (usage.worldCalls || 0) + " 次", stop };
}

// Never print raw provider errors or private material in the player UI.
function failure(reply: LlmCallResult): string | undefined {
  if (reply.aborted) return "请求已中止";
  if (reply.finishReason === "length" || reply.errorKind === "truncated_output") return "推演输出被截断";
  if (!reply.ok) {
    switch (reply.errorKind) {
      case "timeout": return "请求超时，未取得推演结果";
      case "network_error": return "网络连接失败";
      case "rate_limit": return "接口限流或额度不足";
      case "auth_error": return "接口鉴权失败";
      case "safety_refusal": return "模型未接受请求";
      case "armor_stripped": return "接口未保留工具调用";
      case "parse_failed": return "推演返回格式无法解析";
      default: return "推演接口调用失败";
    }
  }
  if (reply.parsedJson == null) return "推演返回格式无法解析";
}
function liveChat(o: Session, key: string) {
  if (!o.state.enabled || o.disposed || !key || key !== o.state.chatBindingKey) return;
  const live = o.resolveLiveChatIdentity();
  if (!live.isReliable || live.groupId || live.bindingKey !== key) return;
  const { chat } = o.host.getSTContext();
  return Array.isArray(chat) ? chat : undefined;
}
function current(o: Session, ctx: HarvestedContext) {
  if (ctx.isBypassMode || ctx.lastIsUser || ctx.latestAssistantTurn?.floor !== ctx.lastFloor) return;
  const chat = liveChat(o, ctx.chatBindingKey);
  if (
    chat &&
    chat.length === ctx.lastFloor + 1 &&
    (chat[ctx.lastFloor]?.swipe_id ?? 0) === ctx.latestAssistantTurn.swipeId
  )
    return chat;
}
function room(ctx: HarvestedContext, total: number) {
  return !ctx.budgets || total <= ctx.budgets.totalChars;
}

export function prepare(o: Session, ctx: HarvestedContext) {
  try {
    const c = control(o);
    if (!c.enabled && !o.state.macro.curatorWorld) return;
    const chat = current(o, ctx);
    if (!chat) return;
    const prefix = stamp(chat, ctx.lastFloor);
    if (!prefix) return;
    const w = readWorld(o.state, ctx.lastFloor, (f) => stamp(chat, f));
    if (c.attempted && c.attempted.prefix !== stamp(chat, c.attempted.floor)) delete c.attempted;
    const review = c.enabled
      ? readReview(o.state, ctx.lastFloor, ctx.userName.trim(), w, f => stamp(chat, f))
      : undefined;
    // Do not turn on an in-flight request retroactively.
    return {
      floor: ctx.lastFloor,
      prefix,
      // Brain commits on a cloned state. Take Curator's material from before
      // that commit, without feeding it the answer Brain has just written.
      source: o.state,
      prior: w,
      review,
      attached: false,
      enabled: c.enabled,
      consent: c,
    };
  } catch {
    return;
  }
}
type Ticket = ReturnType<typeof prepare>;

// The reviewing Tick must actually include the intervening evidence. If a
// floor has since fallen out of context, do not ask Brain to fill the gap.
function canReview(p: Review, ctx: HarvestedContext, chat: Chat, user: string) {
  const added = ctx.recentTurns.filter((t) => t.floor > p.floor);
  return (
    added.length === ctx.lastFloor - p.floor &&
    added.every((t, i) => {
      const row = chat[t.floor];
      return (
        t.floor === p.floor + i + 1 &&
        !isHiddenRow(row) &&
        !hasUnmergedPatch(row.mes ?? "") &&
        (row.swipe_id ?? 0) === t.swipeId &&
        t.role === (row.is_user ? "user" : "assistant") &&
        !t.wasTruncated &&
        !!t.proseExcerpt.trim() &&
        user.includes(t.proseExcerpt)
      );
    })
  );
}

export function attach(
  o: Session,
  ctx: HarvestedContext,
  ticket: Ticket,
  system: string,
  user: string,
  tail: string,
) {
  try {
    if (!ticket) return user;
    ticket.attached = false;
    if (!tail || !user.endsWith("\n" + tail) || ctx.lastFloor !== ticket.floor) return user;
    const c = control(o);
    if (ticket.consent.key !== c.key || ticket.consent.session !== c.session) return user;
    const chat = current(o, ctx);
    if (!chat || stamp(chat, ctx.lastFloor) !== ticket.prefix) return user;
    const enabled = ticket.enabled && ticket.consent === c && c.enabled;
    const prior = ticket.prior && !enabled
      ? { ...ticket.prior, entries: ticket.prior.entries.filter(e => e.kind === "move") }
      : ticket.prior;
    const review = enabled && ticket.review?.player === ctx.userName.trim() ? ticket.review : undefined;
    const late = review && forReview(review);
    const complete = !!(late && canReview(review, ctx, chat, user));
    const delivery = deliver(ctx, system, user, tail, prior, complete ? late : undefined,
      enabled ? ticket.source : undefined, review?.deliveredAt !== undefined ? review.retire : undefined);
    ticket.attached = delivery.attached;
    if (late && !delivery.attached)
      c.status = complete ? "本次编排容量不足，保留待核材料" : "新楼依据不完整，留待下期推演";
    return delivery.user;
  } catch {
    return user;
  }
}

// Detached from the narrative request. Only after an accepted Brain commit.
// Reuse its authorized API profile and transport, with a single POST budget.
export async function after(o: Session, ctx: HarvestedContext, ticket: Ticket, api: Engine) {
  const c = control(o);
  if (!ticket?.enabled || ticket.consent !== c || !c.enabled) return;
  const floor = ticket.floor;
  const ctrl = new AbortController();
  try {
    const chat = liveChat(o, c.key);
    if (!chat || floor !== ctx.lastFloor || stamp(chat, floor) !== ticket.prefix) return;
    // The host clones macro during a commit. A response that arrived during
    // this Brain call belongs to a later review, never to this receipt.
    const review = readReview(o.state, floor, ctx.userName.trim(), ticket.prior, f => stamp(chat, f));
    if (ticket.attached && review && ticket.review?.floor === review.floor &&
      ticket.review.prefix === review.prefix && review.deliveredAt === undefined) {
      const current = o.state.macro.curatorReview!;
      current.deliveredAt = floor;
      // The normal commit has just checkpointed this same floor. Record
      // only its delivery receipt. Earlier snapshots must remain replayable.
      for (const cp of o.state.checkpoints) {
        if (cp.floor !== floor || cp.swipeId !== ctx.latestAssistantTurn!.swipeId) continue;
        const saved = (cp.macro as State["macro"]).curatorReview;
        if (saved?.floor === current.floor && saved.prefix === current.prefix) saved.deliveredAt = floor;
      }
      o.persistState();
      c.status = "待核材料已交接至 F" + floor + " 编排，采纳情况未知";
    }
    // An older review can still be delivered while a new survey is
    // running. Only the new survey is exclusive, not the receipt.
    if (c.request) return;
    const profile = o.apiSettings.brain;
    if (
      chat.length !== floor + 1 ||
      (ticket.prior && floor <= ticket.prior.floor) ||
      c.attempted?.prefix === ticket.prefix
    ) return;
    const last = review && (!c.attempted || review.floor > c.attempted.floor)
      ? { ...review.period, floor: review.floor }
      : c.attempted;
    const period = periodAt(ticket.source, o.state.macro, floor, ticket.prior, last, review);
    if (!period) return;
    if (profile.provider === "st_fallback") {
      c.status = "请使用独立 Brain 接口，未发出请求";
      return;
    }
    if (!api.checkCircuitBreaker(o.state, o.apiSettings.maxCallsPerMinute).allowed) {
      c.status = "已按调用限流跳过";
      return;
    }
    const fetchFn = api.resolveHostFetch(o.host.fetchImpl);
    if (!fetchFn) return;
    const input = collect(ctx, ticket.source, ticket.prior, review);
    if (!room(ctx, input.userPrompt.length + input.systemPrompt.length)) {
      c.status = "超出上下文预算，已跳过";
      return;
    }
    const start = JSON.stringify([o.state.macro, o.state.micro]);
    const directives = JSON.stringify(o.state.directives);
    const world = JSON.stringify(o.state.macro.curatorWorld);
    const position = () => {
      if (
        ctrl.signal.aborted ||
        controls.get(o) !== c ||
        !c.enabled ||
        c.request !== ctrl ||
        c.session !== o.state.chatSessionId ||
        directives !== JSON.stringify(o.state.directives)
      )
        return;
      const live = liveChat(o, c.key);
      if (!live || stamp(live, floor) !== ticket.prefix) return;
      if (live.length > floor + 1) {
        if (!o.state.macro.initialized || o.state.macro.lastBrainFloor < floor) return;
        return world === JSON.stringify(o.state.macro.curatorWorld) ? "advanced" : undefined;
      }
      if (JSON.stringify([o.state.macro, o.state.micro]) === start) return "same";
    };
    c.request = ctrl;
    c.status = "后台推演中";
    let sent = false;
    const reply = await api.callLlmApi({
      profile: { ...profile },
      expectJson: true,
      signal: ctrl.signal,
      // Use the Brain transport's normal lifetime. The single-flight request
      // belongs to this chat and can be stopped even while play continues.
      systemPrompt: input.systemPrompt,
      userPrompt: input.userPrompt,
      chatSessionId: o.state.chatSessionId,
      fetchImpl: async (url, init) => {
        if (position() !== "same") throw Error("推演依据已改变");
        if (init?.method?.toUpperCase() === "POST") {
          if (sent) throw Error("本次独立推演已发送");
          sent = true;
          c.attempted = { ...period, floor, prefix: ticket.prefix };
          const u = o.state.usage as State["usage"] & { worldCalls?: number };
          const now = Date.now();
          u.worldCalls = (u.worldCalls || 0) + 1;
          u.recentCallTimestamps = [...(u.recentCallTimestamps || []).filter((t) => now - t < 60000), now];
          o.persistState();
        }
        return fetchFn(url, { ...init, redirect: "error" });
      },
    });
    if (ctrl.signal.aborted) return;
    const at = position();
    if (!at) {
      c.status = "现场已改变，丢弃过时结果";
      return;
    }
    if (sent) {
      o.state.usage.estimatedPromptTokens += reply.estPromptTokens || 0;
      o.state.usage.estimatedCompletionTokens += reply.estCompletionTokens || 0;
      if (at === "same") o.persistState();
    }
    const error = failure(reply);
    if (error) {
      c.status = error + "，沿用原有编排";
      return;
    }
    const w = accept(input, reply.parsedJson, ticket.prefix);
    if (!w) {
      c.status = "推演条目或依据未通过核验，沿用原有编排";
      return;
    }
    if (at === "advanced") {
      // Do not rewind to the old floor or checkpoint a partially written
      // user turn. Save only the pending record on the live branch. The
      // next normal checkpoint inherits it along with the rest of macro.
      const r = pending(w, c.session, input.player, period, ticket.prior);
      o.state.macro.curatorReview = r;
      o.persistState();
      c.status = forReview(r) ? "F" + floor + " 推演待下次编排复核，未入账"
        : r.entries.length || r.retire.length ? "仅供下期推演复核，未入账" : "没有新增待核材料";
      return;
    }
    w.period = period;
    const next = { ...o.state, macro: { ...o.state.macro, curatorWorld: w } };
    delete next.macro.curatorReview;
    o.state = api.saveFloorCheckpoint(next, floor, ctx.latestAssistantTurn!.swipeId);
    o.persistState();
    c.status = "已核对至 F" + floor;
  } catch {
    if (!ctrl.signal.aborted) c.status = "本次未完成，正常游玩不受影响";
  } finally {
    if (c.request === ctrl) delete c.request;
  }
}
