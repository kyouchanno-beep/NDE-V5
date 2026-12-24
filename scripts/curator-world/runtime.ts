import type { ApiSettings, HarvestedContext } from "../../nde-v5/types";
import type { LlmCallParams, LlmCallResult } from "../../nde-v5/llm";
import { accept, collect, forBrain, readWorld, type Question, type State, type World } from "./world";
import { periodAt, type Survey } from "./period";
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

// A late result is a private, one-shot question for a later Tick. It never
// carries the World object, move authority, old entries, or retirement edits.
type Review = {
  floor: number;
  prefix: string;
  player: string;
  text: string;
};
function reviewOf(w: World, player: string): Review | undefined {
  const items = w.entries
    .filter((e) => e.floor === w.floor && e.kind !== "pursuit")
    .map((e) => ({
      人物: e.actor,
      [e.kind === "move" ? "行动假设" : e.kind === "belief" ? "认知假设" : "局面假设"]: e.development,
      可能影响: e.effect,
      知情前提: e.access,
      适用与失效条件: e.condition,
    }));
  if (!items.length) return;
  const text = [
    "【迟到的世界推演 · 仅供编剧复核】只看到了 F" + w.floor + "，下列全是未成立的假设。",
    "先核对此后实演、知情渠道和当前约束。冲突、过时或证据不足就舍弃。即使仍有可能，也只作备选，绝不能据此认定发生、授予权限、写进事实或透露幕后。",
    JSON.stringify(items),
  ].join("\n");
  return { floor: w.floor, prefix: w.prefix, player, text };
}

type Control = {
  key: string;
  session: string;
  pending?: Review;
  enabled: boolean;
  status: string;
  request?: AbortController;
  attempted?: Survey & { prefix: string };
  questions?: { floor: number; prefix: string; player: string; items: Question[] };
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
  if (c.request || c.pending || c.questions) c.status = "上次已中止";
  delete c.request;
  delete c.pending;
  delete c.questions;
  if (reset) controls.delete(o);
  else controls.set(o, { ...c }); // Invalidate earlier Brain tickets as well.
}
export function toggle(o: Session) {
  if (control(o).enabled) cancel(o);
  const c = control(o);
  c.enabled = !c.enabled;
  c.status = c.enabled ? "等待跨阶段的变化" : "关闭，仅保留已成立的变化";
}
export function status(o: Session) {
  const c = control(o);
  const usage = o.state.usage as State["usage"] & { worldCalls?: number };
  return { enabled: c.enabled, label: c.status + " · 已尝试 " + (usage.worldCalls || 0) + " 次" };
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
    const q = c.questions;
    if (q && (q.player !== ctx.userName.trim() || q.prefix !== stamp(chat, q.floor) || (w && w.floor >= q.floor))) {
      delete c.questions;
    }
    const p = c.pending;
    if (
      p &&
      (p.floor >= ctx.lastFloor ||
        p.player !== ctx.userName.trim() ||
        stamp(chat, p.floor) !== p.prefix ||
        (w && w.floor >= p.floor))
    ) {
      delete c.pending;
      c.status = "推演依据已变，已放弃待核材料";
    }
    // Do not turn on an in-flight request retroactively.
    return {
      floor: ctx.lastFloor,
      prefix,
      // Brain commits on a cloned state. Take Curator's material from before
      // that commit, without feeding it the answer Brain has just written.
      source: o.state,
      prior: w,
      attached: undefined as Review | undefined,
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
    ticket.attached = undefined;
    if (!tail || !user.endsWith("\n" + tail) || ctx.lastFloor !== ticket.floor) return user;
    const c = control(o);
    if (ticket.consent.key !== c.key || ticket.consent.session !== c.session) return user;
    const chat = current(o, ctx);
    if (!chat || stamp(chat, ctx.lastFloor) !== ticket.prefix) return user;
    const enabled = ticket.enabled && ticket.consent === c && c.enabled;
    // Expire a lost review window before checking prompt size. It must not
    // prevent a fresh eligible request just because the prompt is still full.
    if (enabled && c.pending && !canReview(c.pending, ctx, chat, user)) {
      delete c.pending;
      c.status = "新楼依据不完整，已放弃待核材料";
    }
    let block = "";
    const fits = (text: string) => room(ctx, system.length + user.length + block.length + text.length + 2);
    if (ticket.prior) {
      const entries = ticket.prior.entries.filter((e) => enabled || e.kind === "move");
      const text = forBrain({ ...ticket.prior, entries });
      if (text && !fits(text)) return user;
      if (text) block = text + "\n\n";
    }
    if (enabled && c.pending && fits(c.pending.text)) {
      block += c.pending.text + "\n\n";
      ticket.attached = c.pending;
    }
    return block ? user.slice(0, -tail.length) + block + tail : user;
  } catch {
    return user;
  }
}

// Detached from the narrative request. Only after an accepted Brain commit.
// Reuse its authorized API profile and transport, with a single POST budget.
export async function after(o: Session, ctx: HarvestedContext, ticket: Ticket, api: Engine) {
  const c = control(o);
  if (!ticket?.enabled || ticket.consent !== c || !c.enabled || c.request) return;
  const floor = ticket.floor;
  const ctrl = new AbortController();
  try {
    const chat = liveChat(o, c.key);
    if (!chat || floor !== ctx.lastFloor || stamp(chat, floor) !== ticket.prefix) return;
    // This callback runs only on an accepted Brain commit. A late arrival
    // during that Brain call cannot have been read by it. Keep it for next time.
    if (c.pending) {
      if (ticket.attached !== c.pending) return;
      delete c.pending;
      c.status = "待核材料已交接至 F" + floor + " 编排，采纳情况未知";
    }
    const profile = o.apiSettings.brain;
    if (
      chat.length !== floor + 1 ||
      (ticket.prior && floor <= ticket.prior.floor) ||
      c.attempted?.prefix === ticket.prefix
    ) return;
    const period = periodAt(ticket.source, o.state.macro, floor, ticket.prior, c.attempted);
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
    const input = collect(ctx, ticket.source, ticket.prior, c.questions?.items);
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
      timeoutMs: 180000,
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
    const w =
      reply.ok &&
      !reply.aborted &&
      reply.finishReason !== "length" &&
      accept(input, reply.parsedJson, ticket.prefix);
    if (!w) {
      c.status = "未通过核验，沿用原有编排";
      return;
    }
    if (at === "advanced") {
      c.pending = reviewOf(w, input.player);
      // No quote, authority or retirement from a late answer. These questions
      // can only return to Curator, never to the author or a saved checkpoint.
      const items = w.entries.filter(e => e.floor === floor && e.kind === "pursuit")
        .map(({ actor, development, condition, effect }) => ({ actor, development, condition, effect }));
      c.questions = items.length ? { items, floor, prefix: ticket.prefix, player: input.player } : undefined;
      c.status = c.pending ? "F" + floor + " 推演待下次编排复核，未入账"
        : c.questions ? "仅供下期推演复核，未入账" : "没有新增待核材料";
      return;
    }
    delete c.questions;
    w.period = period;
    const next = { ...o.state, macro: { ...o.state.macro, curatorWorld: w } };
    o.state = api.saveFloorCheckpoint(next, floor, ctx.latestAssistantTurn!.swipeId);
    o.persistState();
    c.status = "已核对至 F" + floor;
  } catch {
    if (!ctrl.signal.aborted) c.status = "本次未完成，正常游玩不受影响";
  } finally {
    if (c.request === ctrl) delete c.request;
  }
}
