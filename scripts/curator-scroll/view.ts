import { openScroll as readBook, type ScrollBook, type ScrollPage, type ScrollSession } from "./source";
import { scrollStyle } from "./style";

type Ui = { doc: Document; orch: ScrollSession; getTheme(): string };
const readers = new WeakMap<Ui, { check(): boolean; close(): void }>();
const wandId = "nde5-scroll-wand";
const bookIcon = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h14v16H5a2 2 0 0 1 0-4h14M3 18V6a2 2 0 0 1 2-2M10 4v8l2.5-2 2.5 2V4"/></svg>`;

// When rereading old messages, scope the book to the last visible floor.
// Never infer a reading position from a character name or the message text.
export function readingFloor(doc: Document): number {
  const chat = doc.getElementById("chat");
  if (!chat) return -1;
  const rect = chat.getBoundingClientRect();
  const top = Math.max(rect.top, 0), bottom = Math.min(rect.bottom, doc.defaultView!.innerHeight);
  if (top >= bottom || !rect.width) return -1;
  for (let row = chat.lastElementChild; row; row = row.previousElementSibling) {
    if (!row.matches(".mes[mesid]")) continue;
    const box = row.getBoundingClientRect();
    if (box.width && box.height && box.top < bottom && box.bottom > top) {
      const id = row.getAttribute("mesid");
      return id && /^\d+$/.test(id) && Number.isSafeInteger(Number(id)) ? Number(id) : -1;
    }
  }
  return -1; // Host is loading a chat or position is unavailable. Don't guess the newest floor.
}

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
<style>${scrollStyle}</style>
<dialog aria-labelledby="book-title">
  <header><h2 id="book-title">${bookIcon}世界绘卷</h2><button type="button" id="close" aria-label="收起绘卷" autofocus>×</button></header>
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
      for (const name of ["menu-bg", "ink", "ink-2", "accent", "accent-on", "accent-soft",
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
    const check = () => {
      try {
        if (mount!.isConnected && dialog.open && (!book || book.isCurrent())) return true;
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
    if (book) bindReader(doc, dialog, book, check);
    else {
      dialog.querySelector<HTMLElement>(".bar")!.hidden = true;
      dialog.querySelector("#status")!.textContent = "请在单人聊天中等楼层显示完毕，再打开绘卷。";
    }
  } catch {
    readers.get(ui)?.close();
    mount?.remove();
  }
}

function bindReader(doc: Document, dialog: HTMLDialogElement, book: ScrollBook, check: () => boolean) {
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const query = get<HTMLInputElement>("#query"), limit = get<HTMLInputElement>("#limit");
  const bar = get(".bar"), status = get("#status"), list = get("#list"), nav = get("nav"), pages = get("#pages");
  const prev = get<HTMLButtonElement>("#prev"), next = get<HTMLButtonElement>("#next");
  limit.value = limit.max = String(book.throughFloor);
  let term = "", through = book.throughFloor, savedTop = 0;
  let origin: HTMLElement | null = null;

  function write(el: HTMLElement, page: ScrollPage, detail: boolean) {
    const label = doc.createElement("small");
    label.textContent = "F" + page.floor + "　" + ({ user: "我的输入", assistant: "当时正文", gap: "缺页" })[page.role];
    el.append(label);
    el.classList.add(page.role);
    if (page.role === "gap") { el.append("这楼没有可核对的公开原文。"); return; }
    const quote = doc.createElement("span");
    if (!detail) quote.className = "excerpt";
    el.append(quote);
    const text = page.text, start = term ? text.indexOf(term) : -1;
    if (start < 0) { quote.textContent = text; return; }
    const hit = doc.createElement("mark");
    hit.textContent = term;
    const before = text.slice(0, start);
    // Keep the match visible in a compact preview even deep in a long reply.
    quote.append(!detail && before.length > 12 ? "…" + Array.from(before).slice(-12).join("") : before,
      hit, text.slice(start + term.length));
  }

  function browse(i: number) {
    if (!check()) return;
    const rows = book.pages;
    bar.hidden = status.hidden = list.hidden = true;
    nav.hidden = pages.hidden = false;
    prev.disabled = i === 0;
    next.disabled = !rows[i + 1] || rows[i + 1].floor > through;
    prev.onclick = () => { if (!prev.disabled) browse(i - 1); };
    next.onclick = () => { if (!next.disabled) browse(i + 1); };
    pages.replaceChildren();
    for (let j = Math.max(0, i - 1); j <= i + 1 && rows[j]?.floor <= through; j++) {
      const page = doc.createElement("article");
      if (i === j) page.className = "here";
      write(page, rows[j], true);
      pages.append(page);
    }
    const point = pages.querySelector(".here mark") || pages.querySelector(".here")!;
    pages.scrollTop += point.getBoundingClientRect().top - pages.getBoundingClientRect().top - pages.clientHeight / 4;
    pages.focus({ preventScroll: true });
  }
  function back() {
    if (!check()) return;
    nav.hidden = pages.hidden = true;
    pages.replaceChildren();
    bar.hidden = status.hidden = list.hidden = false;
    origin?.focus({ preventScroll: true });
    list.scrollTop = savedTop;
  }
  get("#back").onclick = back;
  dialog.oncancel = ev => {
    if (!pages.hidden) { ev.preventDefault(); back(); }
  };

  function find() {
    if (!check()) return;
    list.replaceChildren();
    list.scrollTop = 0;
    term = query.value.trim();
    through = limit.valueAsNumber;
    if (!Number.isSafeInteger(through) || through < 0 || through > book.throughFloor) {
      status.textContent = "请选择 F0 到 F" + book.throughFloor + " 之间的楼号。";
      return;
    }
    const hits: number[] = [];
    for (let i = book.pages.length - 1; i >= 0; i--) {
      const page = book.pages[i];
      if (page.floor <= through && (!term || page.text.includes(term))) hits.push(i);
    }
    status.textContent = hits.length
      ? (term ? "找到 " + hits.length + " 楼" : "当前分支 · 从近到远") + "　点开看前后文"
      : term ? "已读原文中没有找到这句话。" : "到这楼还没有可翻阅的原文。";

    const more = doc.createElement("button");
    more.id = "more";
    more.textContent = "继续往前翻";
    let cursor = 0;
    function appendRows() {
      if (!check()) return;
      const previous = more.previousElementSibling;
      more.remove();
      // Page only the DOM. Every selected floor is searched, including unloaded rows.
      for (const i of hits.slice(cursor, cursor + 24)) {
        const page = book.pages[i];
        const row = doc.createElement(page.role === "gap" ? "div" : "button");
        row.className = "row";
        if (page.role !== "gap") row.onclick = () => {
          origin = row;
          savedTop = list.scrollTop;
          browse(i);
        };
        write(row, page, false);
        list.append(row);
        cursor++;
      }
      if (cursor < hits.length) list.append(more);
      if (previous?.nextElementSibling) {
        const first = previous.nextElementSibling as HTMLElement;
        if (first.tagName !== "BUTTON") first.tabIndex = -1;
        first.focus({ preventScroll: true });
      }
    }
    more.onclick = appendRows;
    appendRows();
  }
  query.oninput = limit.oninput = find;
  find();
}
