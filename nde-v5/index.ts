import { NdeV5Orchestrator, type RuntimeHost } from "./orchestrator";
import { NdeV5PanelUI } from "./ui";

declare const eventOn: ((event: string, fn: (...args: any[]) => void) => void) | undefined;
declare const eventOff: ((event: string, fn: (...args: any[]) => void) => void) | undefined;
declare const tavern_events: Record<string, string> | undefined;
declare const injectPrompts: ((prompts: Array<Record<string, unknown>>) => void) | undefined;
declare const uninjectPrompts: ((ids: string[]) => void) | undefined;
declare const getCharWorldbookNames: (() => { primary?: string; additional?: string[] } | null) | undefined;
declare const getChatWorldbookName: (() => string | null) | undefined;
declare const getGlobalWorldbookNames: (() => string[] | null) | undefined;
declare const getWorldbook: ((name: string) => Promise<any[]> | any[]) | undefined;
declare const generateRaw: ((opts: { ordered_prompts: Array<{ role: string; content: string }> }) => Promise<string>) | undefined;
declare const getButtonEvent: ((label: string) => string) | undefined;

function getTopWin(): Window & Record<string, any> {
  try {
    if (window.top && window.top.document) {
      return window.top as Window & Record<string, any>;
    }
  } catch {
    // cross-origin iframe fallback
  }
  let cur: Window = window;
  try {
    while (cur.parent && cur.parent !== cur && cur.parent.document) {
      cur = cur.parent;
    }
  } catch {
    // stop at same-origin boundary
  }
  return cur as Window & Record<string, any>;
}

export function bootstrapNdeV5(customHost?: Partial<RuntimeHost>): {
  orchestrator: NdeV5Orchestrator;
  ui: NdeV5PanelUI;
  destroy: () => void;
} {
  const topW = getTopWin();

  // Tear down any previous live V5 instance (unregisters eventOn listeners & cancels timers)
  try {
    if (topW.__NDE_V5_INSTANCE__ && typeof topW.__NDE_V5_INSTANCE__.destroy === "function") {
      topW.__NDE_V5_INSTANCE__.destroy();
    } else if (topW.__NDE_V5_INSTANCE__?.orchestrator?.destroy) {
      topW.__NDE_V5_INSTANCE__.orchestrator.destroy();
    }
  } catch {
    // ignore
  }

  // Clean up any legacy V4 or stale V5 DOM remnants (handles hot-reload without page refresh)
  try {
    [
      "nde-v4-qr-btn",
      "nde-v4-edge-ball",
      "nde-v4-panel",
      "nde-v4-styles",
      "nde5-dock-btn",
      "nde5-wand-item",
      "nde5-panel-root",
      "nde5-styles",
    ].forEach((id) => {
      topW.document.getElementById(id)?.remove();
    });
  } catch {
    // ignore
  }

  const host: RuntimeHost = {
    topWindow: topW,
    getSTContext: () => {
      try {
        if (topW.SillyTavern && typeof topW.SillyTavern.getContext === "function") {
          return topW.SillyTavern.getContext();
        }
      } catch {
        // ignore
      }
      return null;
    },
    injectPrompts: typeof injectPrompts === "function" ? injectPrompts : topW.injectPrompts,
    uninjectPrompts: typeof uninjectPrompts === "function" ? uninjectPrompts : topW.uninjectPrompts,
    getCharWorldbookNames:
      typeof getCharWorldbookNames === "function"
        ? getCharWorldbookNames
        : topW.getCharWorldbookNames,
    getChatWorldbookName:
      typeof getChatWorldbookName === "function"
        ? getChatWorldbookName
        : topW.getChatWorldbookName,
    getGlobalWorldbookNames:
      typeof getGlobalWorldbookNames === "function"
        ? getGlobalWorldbookNames
        : topW.getGlobalWorldbookNames,
    getWorldbook: typeof getWorldbook === "function" ? getWorldbook : topW.getWorldbook,
    generateRaw: typeof generateRaw === "function" ? generateRaw : topW.generateRaw,
    eventOn: typeof eventOn === "function" ? eventOn : topW.eventOn,
    eventOff: typeof eventOff === "function" ? eventOff : topW.eventOff,
    tavernEvents: typeof tavern_events !== "undefined" ? tavern_events : topW.tavern_events,
    getButtonEvent: typeof getButtonEvent === "function" ? getButtonEvent : topW.getButtonEvent,
    ejsTemplate: topW.EjsTemplate,
    ...customHost,
  };

  const orchestrator = new NdeV5Orchestrator(host);
  orchestrator.loadStateFromChat();
  orchestrator.bindTavernEvents();

  // Bind SillyTavern script button open event if available (tracked for clean teardown)
  const boundButtonEvents: Array<{ ev: string; fn: () => void }> = [];
  if (host.eventOn) {
    const openFn = () => {
      if (orchestrator.isDisposed) return;
      orchestrator.syncApiSettingsFromServer();
      orchestrator.ensureActiveChatSynced();
      orchestrator.saveUiConfig({ panelOpen: true });
    };
    const labels = ["NDE", "打开 NDE 故事生态", "❄️ 打开故事生态面板", "❄️ 打开雪花导演面板"];
    const bound = new Set<string>();
    for (const label of labels) {
      const evName = host.getButtonEvent ? host.getButtonEvent(label) : label;
      if (evName && !bound.has(evName)) {
        bound.add(evName);
        host.eventOn(evName, openFn);
        boundButtonEvents.push({ ev: evName, fn: openFn });
      }
      if (!bound.has(label)) {
        bound.add(label);
        host.eventOn(label, openFn);
        boundButtonEvents.push({ ev: label, fn: openFn });
      }
    }
  }

  const ui = new NdeV5PanelUI(orchestrator, topW.document);
  const destroy = () => {
    try {
      ui.destroy();
    } catch {
      // ignore UI destroy errors
    }
    orchestrator.destroy();
    for (const { ev, fn } of boundButtonEvents) {
      try {
        host.eventOff?.(ev, fn);
      } catch {
        // ignore
      }
    }
    boundButtonEvents.length = 0;
  };
  topW.__NDE_V5_INSTANCE__ = { orchestrator, ui, destroy };
  return { orchestrator, ui, destroy };
}

// Auto-boot in browser / SillyTavern runtime (skipped during Node unit tests)
if (typeof window !== "undefined" && typeof document !== "undefined") {
  const w = getTopWin();
  if (!w.__NDE_V5_DISABLE_AUTOBOOT__) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => bootstrapNdeV5());
    } else {
      setTimeout(() => bootstrapNdeV5(), 120);
    }
  }
}
