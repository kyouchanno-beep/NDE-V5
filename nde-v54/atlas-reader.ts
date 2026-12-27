import type { Session } from "./atlas";
export const embedded: boolean = false;
import { hooks } from "./edition";
import { openScroll as readBook } from "../scripts/curator-scroll/source";
import { readingFloor } from "../scripts/curator-scroll/view";
import { style as atlasStyle } from "../scripts/atlas-ui/style";
import { scrollStyle } from "../scripts/curator-scroll/style";

type Ui = { doc: Document; orch: Session; getTheme(): string };
const readers = new WeakMap<Ui, { check(): boolean; close(): void }>();
const wandId = "nde5-scroll-wand";
// Same static glyphs and theme bindings as the existing standalone
// atlas-ui build. No dependency from the old panel back to this reader.
function folioSvg(size = 18): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="display:block;flex-shrink:0;">
    <path d="M4.2 6.4C7 5.4 9.9 5.9 12 7.5C14.1 5.9 17 5.4 19.8 6.4V18.2C17 17.2 14.1 17.7 12 19.3C9.9 17.7 7 17.2 4.2 18.2V6.4Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
    <path d="M12 7.5V19.3" stroke="currentColor" stroke-width="1.4"/>
    <path d="M15.2 6.2V11.6L16.7 10.4L18.2 11.6V6.1" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/>
  </svg>`;
}
function iconClose(): string {
  return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6L18 18M18 6L6 18" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;
}
const bookIcon = folioSvg(18);

export function ensureScroll(ui: Ui): void {
  try {
    readers.get(ui)?.check();
    const { doc } = ui;
    const menu = doc.getElementById("extensionsMenu");
    if (!menu || doc.getElementById(wandId) || !doc.defaultView?.HTMLDialogElement?.prototype.showModal) return;
    const item = doc.createElement("div");
    item.id = wandId;
    item.className = "list-group-item flex-container interactable";
    item.setAttribute("role", "menuitem");
    item.setAttribute("aria-haspopup", "dialog");
    item.tabIndex = 0;
    item.style.alignItems = "center";
    item.innerHTML = bookIcon + "<span>NDE 世界绘卷</span>";
    item.onclick = () => {
      menu.style.display = "none";
      doc.getElementById("extensionsMenuButton")?.focus({ preventScroll: true });
      openScroll(ui);
    };
    item.onkeydown = ev => {
      if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); item.click(); }
    };
    menu.append(item);
  } catch { /* Optional companion, including on hosts without a normal document. */ }
}

export function removeScroll(ui: Ui): void {
  readers.get(ui)?.close();
  ui.doc?.getElementById?.(wandId)?.remove?.();
}

// Static markup only. Quotes, user inputs and search strings are text nodes.
const layout = `
<style>${scrollStyle}${atlasStyle}</style>
<dialog aria-labelledby="book-title">
  <header><h2 id="book-title">${bookIcon}NDE 世界绘卷</h2><button type="button" id="close" aria-label="收起绘卷" autofocus>${iconClose()}</button></header>
  <div class="bar">
    <input id="query" type="search" placeholder="找人名、原话…" aria-label="搜索已读原文" autocomplete="off" spellcheck="false">
    <label>读至 F<input type="number" min="0" step="1" inputmode="numeric" id="limit" aria-label="读到的楼号"></label>
  </div>
  <div id="status" role="status"></div>
  <div id="list"></div>
  <nav hidden aria-label="原文导航">
    <button id="back">← 返回列表</button><button id="prev">上一楼</button><button id="next">下一楼</button>
  </nav>
  <div id="pages" role="region" aria-label="当时的原文" tabindex="0" hidden></div>
</dialog>`;

export function openScroll(ui: Ui): void {
  const { doc } = ui;
  let mount: HTMLElement | undefined;
  try {
    const win = doc?.defaultView;
    if (!win?.HTMLDialogElement?.prototype.showModal || !doc.body || readers.get(ui)?.check()) return;
    const floor = readingFloor(doc);
    const book = floor < 0 ? null : readBook(ui.orch, floor);
    mount = doc.createElement("div");
    mount.id = "nde5-scroll";
    mount.style.display = "contents"; // Keep the host chat layout and scroll offset untouched.
    const root = mount.attachShadow({ mode: "open" });
    root.innerHTML = layout;
    const dialog = root.querySelector("dialog")!;
    dialog.dataset.theme = ui.getTheme();
    const panel = doc.getElementById("nde5-panel-root");
    if (panel) {
      const sheet = win.getComputedStyle(panel);
      for (const name of ["bg", "shadow", "sheen", "hairline", "hover", "muted", "menu-bg", "ink", "ink-2", "accent", "accent-on", "accent-soft",
        "border", "input-bg", "font-mono", "font-sans", "font-serif"]) {
        const key = "--nde5-" + name;
        dialog.style.setProperty(key, sheet.getPropertyValue(key));
      }
    }
    let timer: number;
    const close = () => {
      if (readers.get(ui)?.close !== close) return;
      readers.delete(ui);
      win.clearInterval(timer);
      win.removeEventListener("pagehide", close);
      doc.removeEventListener("visibilitychange", check);
      if (dialog.open) dialog.close();
      root.replaceChildren();
      mount!.remove();
    };
    // The selected chat must remain the same and no freshly settled
    // reference may silently become visible in an already open book.
    const openedAtlas = ui.orch.state.worldAtlas;
    const openedSession = ui.orch.state.chatSessionId;
    const check = () => {
      try {
        if (mount!.isConnected && dialog.open && openedSession === ui.orch.state.chatSessionId &&
            openedAtlas === ui.orch.state.worldAtlas && (!book || book.isCurrent())) return true;
      } catch { /* unavailable chat */ }
      close();
      return false;
    };
    readers.set(ui, { check, close });
    dialog.onclose = close;
    // Keep text entry and interaction with the modal out of chat hotkeys.
    dialog.onkeydown = dialog.onkeyup = ev => ev.stopPropagation();
    root.querySelector<HTMLButtonElement>("#close")!.onclick = close;
    doc.body.append(mount);
    dialog.showModal();
    if (!check()) return;
    win.addEventListener("pagehide", close);
    doc.addEventListener("visibilitychange", check);
    timer = win.setInterval(check, 500); // Backstop for hosts that omit swipe/edit events.
    if (book && hooks.show) hooks.show(dialog, book, check, ui.orch);
    else {
      dialog.querySelector<HTMLElement>(".bar")!.hidden = true;
      dialog.querySelector("#status")!.textContent = "请在单人聊天中等楼层显示完毕，再打开绘卷。";
    }
  } catch {
    readers.get(ui)?.close();
    mount?.remove();
  }
}
