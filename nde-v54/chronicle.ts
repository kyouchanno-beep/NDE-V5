// Optional, reader-facing edition. Compilation of the core or local atlas
// does not require this module. There is no route from this history to D0.
import { localHooks, type AtlasHooks, type Session } from "./atlas";
import { callLlmApi, estimateTokens, resolveHostFetch } from "./llm";
import { checkCircuitBreaker } from "./state";
import type { ApiProfile, NdeV5State } from "./types";
import {
  acceptChronicle, cancelChronicle, isChronicleCurrent, prepareChronicle,
  prepareManualChronicle, pruneChronicle, readChronicle, type ChronicleHistory, type ChronicleTicket,
} from "../scripts/chronicle-54/editor";

declare module "./types" {
  interface SessionExtras {
    chronicle?: ChronicleHistory;
    chronicleCalls?: number;
  }
}

// Consent and in-flight requests never go in a save, preset, or branch.
interface Control {
  binding: string;
  session: string;
  route: ApiProfile;
  auto: boolean;
  notice: string;
  job?: { controller: AbortController; ticket: ChronicleTicket };
}
const controls = new WeakMap<Session, Control>();
const edited = new WeakSet<Session>();

// One user's opt-in cannot be carried to another provider, model or
// authorization context. Only keep this in memory, never in the chat.
function sameRoute(a: ApiProfile, b: ApiProfile) {
  return a.provider === b.provider && a.proxyMode === b.proxyMode && a.baseUrl === b.baseUrl &&
    a.model === b.model && a.apiKey === b.apiKey && a.customHeaders === b.customHeaders;
}

function current(o: Session, c: Control): boolean {
  if (o.isDisposed || !o.state.enabled || controls.get(o) !== c || !sameRoute(c.route, o.apiSettings.brain) ||
      !c.session || o.state.chatSessionId !== c.session || o.state.chatBindingKey !== c.binding) return false;
  const id = o.resolveLiveChatIdentity();
  return !!id.isReliable && !!id.bindingKey && !id.groupId && id.bindingKey === c.binding;
}

function cancel(o: Session, c: Control) {
  const pending = c.job;
  if (!pending) return;
  delete c.job;
  pending.controller.abort();
  cancelChronicle(o, pending.ticket);
  c.notice = "已停止整理，已发出的请求可能计费。";
}

function control(o: Session) {
  const { chatBindingKey: binding, chatSessionId: session } = o.state;
  let c = controls.get(o);
  if (!c || c.binding !== binding || c.session !== session || !sameRoute(c.route, o.apiSettings.brain)) {
    if (c) cancel(o, c);
    c = { binding, session, route: { ...o.apiSettings.brain }, auto: false, notice: "" };
    controls.set(o, c);
  }
  return c;
}

export function chronicleStatus(o: Session) {
  const c = control(o);
  return { auto: c.auto, busy: !!c.job, notice: c.notice, calls: o.state.chronicleCalls ?? 0 };
}

export function readForPlayer(o: Session) {
  return readChronicle(o, o.state.worldAtlas, o.state.chronicle);
}

function recheckHistory(o: Session) {
  edited.delete(o);
  const history = o.state.chronicle;
  if (!history || !current(o, control(o))) return;
  const verified = pruneChronicle(o, o.state.worldAtlas, history);
  if (!verified || verified.batches.length === history.batches?.length) return;
  if (verified.batches.length) o.state.chronicle = verified;
  else delete o.state.chronicle;
}

export function setAutomatic(o: Session, enabled: boolean) {
  const c = control(o);
  if (enabled && !current(o, c)) return;
  c.auto = enabled;
  if (!enabled) cancel(o, c);
  if (!c.job) c.notice = enabled ? "等故事告一段落，再整理这段经历。" : "已关闭自动整理。";
}

export function stopChronicle(o: Session) {
  cancel(o, control(o));
}

// Explicit one-off use is independent of permission to run on future arcs.
export function collectNow(o: Session) {
  return collect(o);
}

async function collect(o: Session, before?: NdeV5State) {
  const c = control(o);
  if (c.job || (before && !c.auto)) return;
  const controller = new AbortController();
  let ticket: ChronicleTicket | undefined;
  try {
    if (!current(o, c)) return;
    const profile = o.apiSettings.brain;
    if (profile.provider === "st_fallback") {
      c.notice = "史官需要独立的 Brain 接口，未发送请求。";
      return;
    }
    const fetchFn = resolveHostFetch(o.host.fetchImpl);
    if (!fetchFn || !checkCircuitBreaker(o.state, o.apiSettings.maxCallsPerMinute).allowed) {
      c.notice = fetchFn ? "已按调用限流跳过整理。" : "没有可用的请求通道。";
      return;
    }
    const { worldAtlas, macro, chronicle } = o.state;
    ticket = before ? prepareChronicle(o, worldAtlas, before, macro, chronicle)
      : prepareManualChronicle(o, worldAtlas, chronicle);
    if (!ticket) {
      if (!before) c.notice = "没有新的可整理片段，或本轮还没结算。";
      return;
    }
    const systemPrompt = ticket.messages[0].content;
    const userPrompt = ticket.messages[1].content;
    const size = estimateTokens(systemPrompt) + estimateTokens(userPrompt);
    const budget = o.apiSettings.brainContextTokenBudget;
    if (budget > 0 && size > budget) {
      c.notice = "材料超过当前 Brain 上下文预算，未发送，也未跳过这段经历。";
      return;
    }
    c.job = { controller, ticket };
    c.notice = "史官正在整理，可以继续聊天。";
    const active = () => !controller.signal.aborted && c.job?.controller === controller && current(o, c);
    let sent = false;
    const reply = await callLlmApi({
      profile: { ...profile, antiRefusalMode: "off" },
      systemPrompt, userPrompt, expectJson: true, signal: controller.signal, chatSessionId: c.session,
      fetchImpl: async (url, init) => {
        if (!active() || !isChronicleCurrent(o, o.state.worldAtlas, ticket!, o.state.chronicle))
          throw Error("整理依据已改变");
        if (init?.method?.toUpperCase() === "POST") {
          // Multiple transports and automatic provider retries must not
          // multiply an optional charge. Count only an actual dispatch.
          if (sent || !checkCircuitBreaker(o.state, o.apiSettings.maxCallsPerMinute).allowed)
            throw Error("本次不再发送");
          sent = true;
          const now = Date.now();
          const u = o.state.usage;
          u.recentCallTimestamps = [...(u.recentCallTimestamps || []).filter(t => now - t < 60_000), now];
          u.estimatedPromptTokens += size;
          o.state.chronicleCalls = (o.state.chronicleCalls || 0) + 1;
          o.persistState();
        }
        return fetchFn(url, { ...init, redirect: "error" });
      },
    });
    if (!active()) return;
    if (sent) o.state.usage.estimatedCompletionTokens += reply.estCompletionTokens || 0;
    // Re-validate the selected branch after async work. Never replace the
    // live state with the snapshot captured at dispatch or advance the floor.
    const next = sent && reply.ok && !reply.aborted
      ? acceptChronicle(o, o.state.worldAtlas, ticket, reply.parsedJson, o.state.chronicle)
      : undefined;
    if (next) {
      o.state.chronicle = next;
      c.notice = "已整理，可在绘卷中查看。";
    } else {
      c.notice = !sent ? "整理未发出，请检查 Brain 接口及当前聊天。"
        : reply.ok ? "整理与现有出处未能核对，保留上次记录。"
        : "本次整理未完成，保留上次记录。";
    }
    if (sent) o.persistState();
  } catch {
    if (!controller.signal.aborted) c.notice = "本次整理未完成，聊天不受影响。";
  } finally {
    if (ticket) cancelChronicle(o, ticket);
    if (c.job?.controller === controller) delete c.job;
  }
}

export const hooks: AtlasHooks = {
  ...localHooks,
  load(o) {
    localHooks.load?.(o);
    recheckHistory(o);
  },
  settled(o, floor) {
    localHooks.settled?.(o, floor);
    // A normal append does not need a second complete walk of the chat.
    // Retrieval, dispatch and acceptance always revalidate the whole prefix.
    if (edited.has(o)) recheckHistory(o);
  },
  accepted(o, before) {
    localHooks.accepted?.(o, before);
    // Brain may correct a still-present fact without editing the message or
    // changing its ID. Revoke that reading before the fact ages out.
    if (edited.has(o) || (o.state.chronicle &&
        JSON.stringify(o.state.micro.recentFacts) !== JSON.stringify(before.micro.recentFacts)))
      recheckHistory(o);
    if (controls.get(o)?.auto) void collect(o, before);
  },
  invalidate(o, reason) {
    const c = controls.get(o);
    if (c) cancel(o, c);
    if (reason === "history_mutated") edited.add(o);
    if (reason !== "history_mutated") controls.delete(o);
  },
};
