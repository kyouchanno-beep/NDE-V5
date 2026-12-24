import type { ApiSettings, HarvestedContext } from "../../nde-v5/types";
import type { LlmCallParams, LlmCallResult } from "../../nde-v5/llm";
import { accept, collect, forBrain, readWorld, type State } from "./world";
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
  enabled: boolean;
  status: string;
  request?: AbortController;
  attempted?: string;
  attemptedTopology?: string;
};
const controls = new WeakMap<Session, Control>();
function control(o: Session) {
  const key = o.state.chatBindingKey;
  let c = controls.get(o);
  if (!c || c.key !== key) {
    c?.request?.abort();
    c = { key, enabled: false, status: "未开启" };
    controls.set(o, c);
  }
  return c;
}
export function cancel(o: Session, reset = false) {
  const c = controls.get(o);
  if (!c) return;
  if (c.request) {
    c.request.abort();
    delete c.request;
    c.status = "上次已中止";
  }
  if (reset) controls.delete(o);
}
export function toggle(o: Session) {
  const c = control(o);
  if (c.enabled) cancel(o);
  c.enabled = !c.enabled;
  if (!c.enabled) controls.set(o, { ...c, status: "关闭，仅保留已成立的变化" });
  c.status = c.enabled ? "等待下一次正常编排" : "关闭，仅保留已成立的变化";
}
export function status(o: Session) {
  const c = control(o);
  const usage = o.state.usage as State["usage"] & { worldCalls?: number };
  return { enabled: c.enabled, label: c.status + " · 已发送 " + (usage.worldCalls || 0) + " 次" };
}
function current(o: Session, ctx: HarvestedContext) {
  if (
    !o.state.enabled ||
    o.disposed ||
    ctx.isBypassMode ||
    ctx.lastIsUser ||
    !ctx.chatBindingKey ||
    ctx.chatBindingKey !== o.state.chatBindingKey ||
    ctx.latestAssistantTurn?.floor !== ctx.lastFloor
  )
    return;
  const live = o.resolveLiveChatIdentity();
  const { chat } = o.host.getSTContext();
  if (
    !live.isReliable ||
    live.groupId ||
    live.bindingKey !== ctx.chatBindingKey ||
    !Array.isArray(chat) ||
    chat.length !== ctx.lastFloor + 1 ||
    (chat[ctx.lastFloor]?.swipe_id ?? 0) !== ctx.latestAssistantTurn.swipeId
  )
    return;
  return chat;
}
function topology(o: Session) {
  const m = o.state.macro;
  return JSON.stringify([m.hardLedgers?.map((h) => [h.id, h.status]), m.clocks.map((c) => [c.id, c.status])]);
}
function room(ctx: HarvestedContext, total: number) {
  return !ctx.budgets || total <= ctx.budgets.totalChars;
}

export function prepare(o: Session, ctx: HarvestedContext) {
  try {
    if (!control(o).enabled && !o.state.macro.curatorWorld) return;
    const chat = current(o, ctx);
    if (!chat) return;
    const prefix = stamp(chat, ctx.lastFloor);
    if (!prefix) return;
    const w = readWorld(o.state, ctx.lastFloor, (f) => stamp(chat, f));
    // Do not turn on an in-flight request retroactively.
    return {
      prefix,
      prior: w,
      signal:
        !!o.state.micro.pendingTopologyChange ||
        Boolean(
          ctx.controllerRenderSig &&
            o.state.micro.lastControllerRenderSig &&
            ctx.controllerRenderSig !== o.state.micro.lastControllerRenderSig,
        ),
      enabled: control(o).enabled,
      consent: control(o),
    };
  } catch {
    return;
  }
}
type Ticket = ReturnType<typeof prepare>;

export function attach(
  o: Session,
  ctx: HarvestedContext,
  ticket: Ticket,
  system: string,
  user: string,
  tail: string,
) {
  try {
    if (!ticket?.prior || !tail || !user.endsWith("\n" + tail)) return user;
    const enabled = control(o).enabled;
    const entries = ticket.prior.entries.filter((e) => enabled || e.kind === "move");
    const text = forBrain({ ...ticket.prior, entries });
    if (!text || !room(ctx, system.length + user.length + text.length + 2)) return user;
    return user.slice(0, -tail.length) + text + "\n\n" + tail;
  } catch {
    return user;
  }
}

// Detached from the narrative request. Only after an accepted Brain commit.
// Reuse its authorized API profile and transport, with a single POST budget.
export async function after(o: Session, ctx: HarvestedContext, ticket: Ticket, api: Engine) {
  const c = control(o);
  if (!ticket?.enabled || ticket.consent !== c || !c.enabled || c.request) return;
  const floor = ctx.lastFloor;
  const ctrl = new AbortController();
  try {
    const chat = current(o, ctx);
    const profile = o.apiSettings.brain;
    if (
      !chat ||
      stamp(chat, floor) !== ticket.prefix ||
      (ticket.prior && floor <= ticket.prior.floor) ||
      c.attempted === ticket.prefix ||
      (!ticket.signal && (c.attemptedTopology ?? ticket.prior?.topology) === topology(o))
    )
      return;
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
    const input = collect(ctx, o.state, ticket.prior);
    if (!room(ctx, input.userPrompt.length + input.systemPrompt.length)) {
      c.status = "超出上下文预算，已跳过";
      return;
    }
    const start = JSON.stringify([o.state.macro, o.state.micro, o.state.directives]);
    const valid = () => {
      if (ctrl.signal.aborted || controls.get(o) !== c || !c.enabled || c.request !== ctrl) return false;
      const live = current(o, ctx);
      return (
        !!live &&
        stamp(live, floor) === ticket.prefix &&
        JSON.stringify([o.state.macro, o.state.micro, o.state.directives]) === start
      );
    };
    c.request = ctrl;
    c.attempted = ticket.prefix;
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
        if (!valid()) throw Error("推演依据已改变");
        if (init?.method?.toUpperCase() === "POST") {
          if (sent) throw Error("本次独立推演已发送");
          sent = true;
          c.attemptedTopology = topology(o);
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
    if (!valid()) {
      c.status = "现场已改变，丢弃过时结果";
      return;
    }
    if (sent) {
      o.state.usage.estimatedPromptTokens += reply.estPromptTokens || 0;
      o.state.usage.estimatedCompletionTokens += reply.estCompletionTokens || 0;
      o.persistState();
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
    w.topology = topology(o);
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
