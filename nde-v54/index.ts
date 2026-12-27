import {
  BRIDGE_STORAGE_KEY, NdeV5Orchestrator, PROMPT_D0_ID, PROMPT_D0_CUES_ID, type RuntimeHost,
} from "./orchestrator";
import { NdeV5PanelUI } from "./ui";

type HostWindow = RuntimeHost["topWindow"];
type Instance = { orchestrator: NdeV5Orchestrator; ui: NdeV5PanelUI; destroy(): void };

function accessibleHost(): HostWindow {
  let cur: Window = window;
  try {
    while (cur.parent && cur.parent !== cur && cur.parent.document) cur = cur.parent;
  } catch { /* stop at the last same-origin ancestor */ }
  return cur;
}

function browserHost(top: HostWindow): RuntimeHost {
  // Tavern Helper binds some functions to the script iframe. Prefer those
  // bindings so eventOff uses the same event scope as eventOn.
  const here = window as HostWindow;
  const api = (name: string) => typeof here[name] === "function" ? here[name] : top[name];
  return {
    topWindow: top,
    getSTContext: () => {
      try { return top.SillyTavern?.getContext?.() ?? null; } catch { return null; }
    },
    injectPrompts: api("injectPrompts"),
    uninjectPrompts: api("uninjectPrompts"),
    getCharWorldbookNames: api("getCharWorldbookNames"),
    getChatWorldbookName: api("getChatWorldbookName"),
    getGlobalWorldbookNames: api("getGlobalWorldbookNames"),
    getWorldbook: api("getWorldbook"),
    generateRaw: api("generateRaw"),
    eventOn: api("eventOn"),
    eventOff: api("eventOff"),
    tavernEvents: here.tavern_events ?? top.tavern_events,
    getButtonEvent: api("getButtonEvent"),
    ejsTemplate: top.EjsTemplate,
  };
}

const controls = ["nde5-dock-btn", "nde5-wand-item", "nde5-panel-root", "nde5-styles", "nde5-scroll",
  "nde5-scroll-wand", "nde5-ios-serif-font"];
const legacy = ["nde-v4-qr-btn", "nde-v4-edge-ball", "nde-v4-panel", "nde-v4-styles"];
const labels = ["NDE", "打开 NDE 故事生态", "❄️ 打开故事生态面板", "❄️ 打开雪花导演面板"];

function safely(dispose: () => void) {
  try { dispose(); } catch { /* the host may already have removed the iframe or its own listeners */ }
}

function removeControls(doc: Document, ids: string[]) {
  for (const id of ids) safely(() => doc.getElementById(id)?.remove());
}

// Watch the iframe running this script, not the host page containing the
// panel. A detached frame's observers and timers may never run. If a webview
// only reports visibilitychange, check from the parent microtask queue after
// detachment. Switching tabs or hiding an intact iframe leaves it running.
function onRemoval(top: HostWindow, dispose: () => void) {
  const frame = window.frameElement as HTMLIFrameElement | null;
  const owner = document;
  function checkDetached() {
    if (frame && owner.hidden) {
      void top.Promise.resolve().then(() => {
        if (!frame.isConnected || frame.contentDocument !== owner) dispose();
      });
    }
  }
  window.addEventListener("pagehide", dispose, { once: true });
  if (frame) owner.addEventListener("visibilitychange", checkDetached);
  return () => {
    window.removeEventListener("pagehide", dispose);
    owner.removeEventListener("visibilitychange", checkDetached);
  };
}

export function bootstrapNdeV5(customHost?: Partial<RuntimeHost>): Instance {
  const top = customHost?.topWindow ?? accessibleHost();
  top.__NDE_V5_CANCEL_BOOT__?.();
  const previous = top.__NDE_V5_INSTANCE__;
  safely(() => previous?.destroy ? previous.destroy() : previous?.orchestrator?.destroy?.());
  removeControls(top.document, [...legacy, ...controls]);

  const host = { ...browserHost(top), ...customHost };
  const orchestrator = new NdeV5Orchestrator(host);
  const open = () => {
    if (orchestrator.isDisposed) return;
    orchestrator.syncApiSettingsFromServer();
    orchestrator.ensureActiveChatSynced();
    orchestrator.saveUiConfig({ panelOpen: true });
  };
  const buttons = new Set<string>();
  let stopped = false;
  let stopWatching: (() => void) | undefined;
  let ui: NdeV5PanelUI | undefined;
  function destroy() {
    if (stopped) return;
    stopped = true;
    safely(() => stopWatching?.());
    safely(() => orchestrator.destroy());
    for (const event of buttons) safely(() => host.eventOff?.(event, open));
    buttons.clear();

    // A predecessor's late pagehide must never remove its successor's
    // prompts, registration, panel, or local bridge. Neither unloading nor
    // hot reload is the chat's persistent on/off button.
    if (top.__NDE_V5_INSTANCE__?.orchestrator !== orchestrator) return;
    safely(() => ui?.destroy());
    safely(() => host.uninjectPrompts?.([PROMPT_D0_ID, PROMPT_D0_CUES_ID]));
    removeControls(top.document, controls);
    safely(() => top.localStorage?.removeItem(BRIDGE_STORAGE_KEY));
    delete top.__NDE_V5_BRIDGE__;
    delete top.__NDE_V5_INSTANCE__;
  }

  // Keep ownership through startup so even a failed mount can roll back.
  const instance = { orchestrator, get ui() { return ui!; }, destroy };
  top.__NDE_V5_INSTANCE__ = instance;
  try {
    stopWatching = onRemoval(top, destroy);
    orchestrator.loadStateFromChat();
    orchestrator.bindTavernEvents();
    if (host.eventOn) {
      for (const label of labels) {
        for (const event of [host.getButtonEvent?.(label), label]) {
          if (!event || buttons.has(event)) continue;
          host.eventOn(event, open);
          buttons.add(event);
        }
      }
    }
    ui = new NdeV5PanelUI(orchestrator, top.document);
    return instance;
  } catch (error) {
    destroy();
    throw error;
  }
}

function scheduleBootstrap(top: HostWindow) {
  if (top.__NDE_V5_DISABLE_AUTOBOOT__) return;
  top.__NDE_V5_CANCEL_BOOT__?.();
  let timer: ReturnType<typeof setTimeout> | undefined;
  function cancel() {
    if (timer !== undefined) clearTimeout(timer);
    document.removeEventListener("DOMContentLoaded", start);
    stopWatching();
    if (top.__NDE_V5_CANCEL_BOOT__ === cancel) delete top.__NDE_V5_CANCEL_BOOT__;
  }
  function start() {
    if (top.__NDE_V5_CANCEL_BOOT__ !== cancel) return;
    cancel();
    bootstrapNdeV5();
  }
  top.__NDE_V5_CANCEL_BOOT__ = cancel;
  const stopWatching = onRemoval(top, cancel);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else timer = setTimeout(start, 120);
}

if (typeof window !== "undefined" && typeof document !== "undefined") scheduleBootstrap(accessibleHost());
