import type { Atlas } from "../world-atlas/data";
import { passages } from "../world-atlas/view";
export { style } from "./style";

// Columns refer to the same visible scenes in the same order on every row.
// No relationship, identity, causal direction or importance inferred.
export function connections(atlas: Atlas, focus: string) {
  const positions = new Map(atlas.scenes.map(({ floor }, i) => [floor, i]));
  const tracks = new Map<string, number[]>();
  const { rows } = passages(atlas, focus);
  for (const row of rows) {
    for (const name of row.names) {
      if (name === focus) continue;
      const trail = tracks.get(name) ?? [];
      trail.push(positions.get(row.floor)!);
      tracks.set(name, trail);
    }
  }
  return [...tracks].sort(([, a], [, b]) => b.at(-1)! - a.at(-1)!);
}

// Prefer a map with an actual connection on first open. This never hides
// solitary names from the picker or their passages from the timeline.
export function initialFocus(atlas: Atlas) {
  for (let i = atlas.scenes.length - 1; i >= 0; --i) {
    const scene = atlas.scenes[i];
    if (scene.names.length < 2) continue;
    const here = { names: scene.names, scenes: [scene] };
    for (const name of scene.names) if (passages(here, name).alongside.size) return name;
  }
  return atlas.names[0];
}

// Each projected scene is one floor. Keep each paragraph's own names, even
// for a filtered list, so opening a group never implies additional links.
export function storyGroups(atlas: Atlas, focus: string, peer?: string) {
  const scenes = focus ? passages(atlas, focus, peer).rows : atlas.scenes;
  return scenes.map(scene => scene.quotes.map(quote => ({
    names: scene.names.filter(name => quote.includes(name)), quote,
  })));
}

export function mount(dialog: HTMLDialogElement, atlas: Atlas, check: () => boolean) {
  const doc = dialog.ownerDocument;
  const header = dialog.querySelector("header")!;
  function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") {
    const node = doc.createElement(tag);
    node.className = cls;
    node.textContent = text;
    return node;
  }
  function valid() {
    try { if (check()) return true; } catch { /* host detached */ }
    dialog.replaceChildren();
    return false;
  }
  function button(label: string, cls: string, click: () => void) {
    const node = el("button", cls, label);
    node.type = "button";
    node.onclick = () => { if (valid()) click(); };
    return node;
  }
  function picker(value: string, label: string, pick: (name: string) => void, all = false) {
    const wrap = el("label", "picker");
    const select = el("select");
    select.setAttribute("aria-label", label);
    for (const name of all ? ["", ...atlas.names] : atlas.names) {
      const option = el("option", "", name || "全部称呼");
      option.value = name;
      select.append(option);
    }
    select.value = value;
    select.onchange = () => { if (valid()) pick(select.value); };
    wrap.append(el("span", "clip", value || "全部称呼"), el("i", "chevron down"), select);
    return wrap;
  }

  if (!valid()) return;
  const body = el("div", "body");
  dialog.replaceChildren(header, body);
  if (!atlas.names.length) {
    body.append(el("p", "empty", "暂无片段。已读故事中有能核对的称呼时，会在这里连成图。"));
    return;
  }
  let focus = initialFocus(atlas), sheet = 0;
  let filter = "", newest = true;
  const tabs = el("div", "tabs");
  const mapTab = button("人物图谱", "", () => map(mapTab));
  const storyTab = button("故事脉络", "", () => timeline(filter, "", true));
  tabs.append(mapTab, storyTab);
  header.insertBefore(tabs, header.lastElementChild);

  function switchPage(story: boolean, ...children: Element[]) {
    mapTab.setAttribute("aria-pressed", String(!story));
    storyTab.setAttribute("aria-pressed", String(story));
    body.replaceChildren(...children);
    body.scrollTop = 0;
  }

  function map(restore?: HTMLElement | string) {
    const bar = el("div", "bar");
    const choose = picker(focus, "切换图中称呼", name => {
      focus = name;
      sheet = 0;
      map("select");
    });
    const solo = button("相关片段", "link", () => timeline(focus));
    solo.setAttribute("aria-label", "看「" + focus + "」的片段");
    solo.append(el("i", "chevron"));
    bar.append(choose, solo);

    const links = connections(atlas, focus);
    if (!links.length) {
      switchPage(false, bar, el("p", "empty", "还没有其他称呼和「" + focus + "」在同一段出现。"));
    } else {
      // Page by available screen space only. Isolated spellings stay in the picker.
      const viewport = doc.defaultView!;
      const phone = viewport.matchMedia("(max-width:560px),(max-height:480px)").matches;
      // Leave room for the title, tabs, toolbar, axis and pagination.
      const capacity = Math.max(3, phone ? Math.floor((viewport.innerHeight - 288) / 64)
        : Math.floor((Math.min(viewport.innerHeight - 32, 690) - 238) / 62));
      const pages = Math.ceil(links.length / capacity);
      sheet = Math.min(sheet, pages - 1);
      const shown = links.slice(sheet * capacity, (sheet + 1) * capacity);
      const chart = el("div", "chart");
      const center = button("", "center", () => timeline(focus));
      center.title = focus;
      center.append(el("span", "clip", focus));
      const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("viewBox", "0 0 100 100");
      svg.setAttribute("preserveAspectRatio", "none");
      function draw(d: string, kind: string) {
        const path = doc.createElementNS(svg.namespaceURI, "path");
        path.setAttribute("d", d);
        path.setAttribute("class", kind);
        svg.append(path);
      }
      const paths = el("div", "paths");
      const times = el("div", "axis");
      if (atlas.scenes.length > 1) times.append(el("span", "", "较早"), el("span", "", "最近"));
      paths.append(svg, times);
      const peers = el("div", "peers");
      shown.forEach(([name, trail], i) => {
        const y = (i + .5) / shown.length * 100;
        const fresh = trail.at(-1) === atlas.scenes.length - 1;
        draw(`M0 50 C17 50 13 ${y} 32 ${y} H100`, fresh ? "fresh" : "");
        const dots = trail.map(t => `M${atlas.scenes.length === 1 ? 65 : 36 + 56 * t / (atlas.scenes.length - 1)} ${y}h.01`).join("");
        draw(dots, "dots");
        if (fresh) draw(`M${atlas.scenes.length === 1 ? 65 : 92} ${y}h.01`, "dots last");
        const peer = button("", fresh ? "peer fresh" : "peer", () => timeline(focus, name));
        peer.title = focus + " 与 " + name + " · 同段提及";
        peer.setAttribute("aria-label", peer.title + (fresh ? "，含最近一段" : ""));
        peer.append(el("span", "clip", name), el("i", "chevron"));
        peers.append(peer);
      });
      chart.append(center, paths, peers);
      const key = el("div", "key");
      key.append(el("span", "", "同段提及 · 点连线看片段"));
      if (pages > 1) {
        const turn = (n: number) => { sheet = (sheet + n + pages) % pages; map(n > 0 ? ".next" : ".prev"); };
        const prev = button("", "prev", () => turn(-1));
        const next = button("", "next", () => turn(1));
        prev.setAttribute("aria-label", "上一组");
        next.setAttribute("aria-label", "下一组");
        prev.append(el("i", "chevron left"));
        next.append(el("i", "chevron"));
        key.append(prev, el("span", "", (sheet + 1) + " / " + pages), next);
      }
      switchPage(false, bar, chart, key);
    }
    const target = typeof restore === "string" ? body.querySelector<HTMLElement>(restore) : restore;
    target?.focus({ preventScroll: true });
  }

  function timeline(name: string, peer = "", browse = false) {
    const bar = el("div", "bar");
    const stack = el("div", "stack");
    if (browse) {
      filter = name;
      const choose = picker(name, "筛选故事中的称呼", value => {
        timeline(value, "", true);
        body.querySelector("select")?.focus({ preventScroll: true });
      }, true);
      const order = button(newest ? "最近在前" : "从头看起", "link order", () => {
        newest = !newest;
        timeline(name, "", true);
        body.querySelector<HTMLButtonElement>(".order")!.focus({ preventScroll: true });
      });
      order.prepend(el("i", "chevron " + (newest ? "up" : "down")));
      bar.append(choose, order);
    } else {
      const back = button("返回图谱", "link", () => {
        map();
        const before = peer ? [...body.querySelectorAll<HTMLButtonElement>(".peer")].find(b => b.textContent === peer)
          : body.querySelector<HTMLButtonElement>(".center") ?? body.querySelector<HTMLButtonElement>(".link");
        before?.focus();
      });
      back.prepend(el("i", "chevron left"));
      bar.append(back);
      if (peer) {
        const jump = button("", "link jump", () => { focus = peer; sheet = 0; map("select"); });
        jump.append(el("span", "clip", "看" + peer + "的图谱"), el("i", "chevron"));
        bar.append(jump);
      }
      stack.append(el("h3", "", peer ? name + " · " + peer : name),
        el("p", "hint", peer ? "原文曾在同一段提到这两个称呼，未必相识。" : "按原文称呼串读，同名可能指向不同的人或事。"));
    }
    const groups = storyGroups(atlas, name, peer || undefined);
    const rows = browse ? groups : groups.flat().map(part => [part]);
    const ordered = browse && newest ? rows.slice().reverse() : rows;
    const trail = el("div", "trail");

    function entry(row: (typeof rows)[number], expanded: boolean) {
      const item = el("details", browse ? "story-row" : "");
      const title = el("summary");
      const first = row[0];
      const label = browse ? first.names : first.names.filter(other => other !== name && other !== peer);
      const date = rows.length === 1 ? "片段" : row === rows[0] ? "较早" : row === rows.at(-1) ? "最近" : "";
      const who = el("span", "clip", label.join(" · ") || date || "其间");
      const when = row.length > 1 ? row.length + " 段" : label.length ? date : "";
      if (browse) title.append(el("span", "fold", "收起片段"));
      title.append(who, el("span", "when", when), el("i", "chevron down"));
      const sample = el("span", "clip excerpt", first.quote);
      title.append(sample);
      item.append(title);
      function reveal(part: (typeof row)[number]) {
        const prose = el("div", "prose");
        prose.append(el("p", "", part.quote));
        const nav = el("div", "jumps");
        for (const other of browse ? part.names : label) {
          const link = button(other, "link", () => { focus = other; sheet = 0; map("select"); });
          link.setAttribute("aria-label", "看「" + other + "」的图谱");
          link.append(el("i", "chevron"));
          nav.append(link);
        }
        if (nav.childElementCount) prose.append(nav);
        item.append(prose);
      }
      if (expanded) {
        row.forEach(reveal);
        item.open = true;
      }
      item.ontoggle = () => {
        if (!valid() || !item.isConnected) return;
        if (item.open && item.childElementCount === 1) row.forEach(reveal);
        if (browse && !item.open && item.getBoundingClientRect().top < bar.getBoundingClientRect().bottom)
          item.scrollIntoView({ block: "start" });
      };
      trail.append(item);
    }
    for (const row of ordered) entry(row, !browse && (row === rows[0] || row === rows.at(-1)));
    stack.append(trail);
    switchPage(browse, bar, stack);
    (browse ? storyTab : bar.querySelector("button"))?.focus({ preventScroll: true });
  }
  map();
}
