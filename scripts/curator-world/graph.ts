import type { ScrollBook, ScrollPage } from "../curator-scroll/source";
import type { LedgerFactRecord } from "../../nde-v5/types";
import { status, toggle, type Session } from "./runtime";

type Hint = Pick<LedgerFactRecord, "floor" | "swipeId" | "source" | "involvedEntities" | "supersededById">;

// One-way projection. Hints are candidates for literal spans, never labels,
// relationship verdicts or implied knowledge. No macro/Curator inputs to the view.
export function publicIndex(pages: ScrollPage[], hints: Hint[], swipe: (f: number) => number) {
  const text = new Map(pages.filter((p) => p.role === "assistant" && p.text).map((p) => [p.floor, p.text]));
  const names = new Map<string, number>();
  for (const h of hints) {
    if (h.source !== "sync" || h.supersededById || !text.has(h.floor) || h.swipeId !== swipe(h.floor))
      continue;
    const prose = text.get(h.floor)!;
    for (const candidate of h.involvedEntities ?? []) {
      if (typeof candidate !== "string" || !candidate.trim()) continue;
      const at = prose.indexOf(candidate);
      if (at < 0) continue;
      const visible = prose.slice(at, at + candidate.length);
      names.set(visible, Math.min(names.get(visible) ?? h.floor, h.floor));
    }
  }
  return names;
}

export function network(pages: ScrollPage[], index: Map<string, number>, end: number) {
  const names = [...index].filter(([, first]) => first <= end).map(([name]) => name);
  const map = new Map<string, Map<string, ScrollPage[]>>();
  for (const p of pages) {
    if (p.floor > end || p.role !== "assistant") continue;
    const seen = names.filter((n) => p.text.includes(n));
    for (const a of seen) {
      const links = map.get(a) ?? new Map<string, ScrollPage[]>();
      map.set(a, links);
      for (const b of seen) {
        if (a === b || a.includes(b) || b.includes(a)) continue;
        if (!links.has(b)) links.set(b, []);
        links.get(b)!.push(p);
      }
    }
  }
  return map;
}

// Verbatim shared passage. Never infer who likes, owns or trusts whom from proximity.
export function shared(p: ScrollPage, a: string, b: string) {
  return p.text
    .split("\n")
    .find((line) => line.includes(a) && line.includes(b))
    ?.trim();
}

const css = `
.cw-tabs{margin:0 var(--pad) 10px;display:flex;gap:5px;flex-wrap:wrap;border-bottom:1px solid var(--line)}
.cw-tabs button{padding:0 9px;color:var(--quiet);border-radius:0}
.cw-tabs [aria-pressed=true]{color:var(--accent);border-bottom:2px solid currentColor}
.cw-pane{overflow:auto;overscroll-behavior:contain;flex:1;min-height:0;padding:2px var(--pad) 20px}
.cw-pane p{font-size:13px;color:var(--quiet);margin:8px 0 14px}
.cw-pane h3{color:var(--ink);margin:10px 0 0;font:600 18px/1.4 var(--nde5-font-serif,serif)}
.cw-pane small{color:var(--accent);font:13px var(--nde5-font-mono,monospace)}
.cw-pane label{display:flex;gap:10px}.cw-pane input[type=range]{flex:1;accent-color:var(--accent);min-width:60px}
.cw-pane select,.cw-pane button,.cw-pane option{background:var(--paper);color:var(--ink);font:inherit;border:1px solid var(--line);border-radius:9px;padding:7px 11px}
.cw-pane select{width:100%}.cw-pane button:hover,.cw-pane button:focus-visible{border-color:var(--accent)}
.cw-stage{overflow:auto;max-height:42dvh;border:1px solid var(--line);border-radius:16px;background:radial-gradient(ellipse at center,var(--wash),transparent 72%);margin:12px 0}
.cw-orbit{position:relative;min-width:284px;max-width:510px;margin:auto}
.cw-orbit svg{width:100%;height:100%;position:absolute;inset:0;pointer-events:none}
.cw-orbit button{position:absolute;transform:translate(-50%,-50%);width:30%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;padding:5px 3px;box-shadow:0 2px 8px #0001}
.cw-orbit .cw-main{background:var(--accent);color:var(--paper);font-weight:650}
.cw-orbit button[aria-pressed=true]{border-color:var(--accent);color:var(--accent)}
.cw-pane details{padding:9px 0;border-top:1px solid var(--line);overflow-wrap:anywhere;white-space:pre-wrap}
.cw-pane summary{cursor:pointer;white-space:normal;color:var(--quiet);font-size:14px}
.cw-pane mark{color:var(--accent);background:var(--wash);border-radius:4px}
.cw-pane .cw-enable{display:block;width:100%;color:var(--accent);background:var(--wash);padding:11px 4px}
`;

export function mount(dialog: HTMLDialogElement, book: ScrollBook, check: () => boolean, o: Session) {
  const d = dialog.ownerDocument;
  function el<K extends keyof HTMLElementTagNameMap>(tag: K, label = "", className = "") {
    const node = d.createElement(tag);
    node.textContent = label;
    node.className = className;
    return node;
  }
  function button(text: string, action: () => void) {
    const b = el("button", text);
    b.type = "button";
    b.onclick = () => {
      if (check()) action();
    };
    return b;
  }
  const { chat } = o.host.getSTContext();
  const index = publicIndex(book.pages, o.state.micro.recentFacts, (f) => chat[f]?.swipe_id ?? 0);
  const tabs = el("div", "", "cw-tabs"),
    pane = el("section", "", "cw-pane");
  const reader = Array.from(dialog.querySelectorAll<HTMLElement>(".bar,#status,#list,nav,#pages"));
  const keep = new Map<HTMLElement, boolean>();
  dialog.querySelector("header")!.after(el("style", css), tabs, pane);
  let active = 0;
  const items = ["原文", "人物图谱", "世界推演"].map((label, i) => button(label, () => show(i)));
  tabs.append(...items);
  function show(i: number) {
    if (!active) for (const c of reader) keep.set(c, !!c.hidden);
    active = i;
    items.forEach((n, k) => n.setAttribute("aria-pressed", String(k === i)));
    reader.forEach((c) => {
      c.hidden = i !== 0 || !!keep.get(c);
    });
    pane.hidden = !i;
    pane.replaceChildren();
    pane.scrollTop = 0;
    if (i === 1) graph();
    if (i === 2) settings();
  }
  function settings() {
    const s = status(o);
    pane.append(
      el("h3", "世界自主推演"),
      el("p", "你离开之后，有人继续忙自己的事，可能改变别人能做的选择。世界推演会跟进这些变化，交给编剧决定何时值得演。你可以照常玩。图谱和查原文只在本地运行。"),
      el(
        "p",
        "开启后，有前后实演依据的阶段收束或换卷，可能额外调用一次 Brain 接口并产生费用。会发送本聊设定、近轮正文、历史记录和幕后材料。酒馆代发模式暂不支持。",
      ),
      button(s.enabled ? "关闭推演" : "同意额外调用，开启本聊天推演", () => {
        toggle(o);
        show(2);
      }),
      el("p", s.label),
      el(
        "p",
        "迟到的推演随本档保存，仅供复核。刷新或换档后需重新开启才会使用待核材料。手动关闭推演会中止请求并清除本档待核材料，已成立的行动保留。发出的请求可能计费。",
      ),
    );
    pane.querySelector("button")!.className = "cw-enable";
    if (s.stop) pane.append(button("仅停止本次推演，保留待核材料", () => {
      s.stop?.();
      show(2);
    }));
  }
  function graph() {
    const range = el("input");
    range.type = "range";
    range.min = "0";
    range.max = String(book.throughFloor);
    range.value = range.max;
    const cutoff = el("small"),
      label = el("label", "读至");
    label.append(range, cutoff);
    const select = el("select");
    select.setAttribute("aria-label", "以谁为中心");
    const body = el("div");
    pane.append(
      label,
      select,
      el("p", "实线表示同段提及，虚线表示仅在同楼出现。点人名看原文。称呼可能含组织、物件，连线不代表相识。"),
      body,
    );
    let center = "",
      peer = "";
    function draw() {
      if (!check()) return;
      const end = range.valueAsNumber;
      cutoff.textContent = "F" + end;
      const map = network(book.pages, index, end);
      const names = [...map.keys()].sort((a, b) => map.get(b)!.size - map.get(a)!.size);
      if (!map.has(center)) center = names[0] ?? "";
      select.replaceChildren(...names.map((n) => el("option", n)));
      select.value = center;
      select.hidden = !center;
      body.replaceChildren();
      if (!center) {
        body.append(el("p", "这段已读正文还没有能核对的称呼。可切换原文查找。"));
        return;
      }
      const neighbors = new Map(
        [...map.get(center)!].sort(
          ([a, ap], [b, bp]) =>
            Number(bp.some((p) => !!shared(p, center, b))) - Number(ap.some((p) => !!shared(p, center, a))),
        ),
      );
      if (!neighbors.has(peer)) peer = [...neighbors.keys()][0] ?? "";
      const stage = el("div", "", "cw-stage"),
        orbit = el("div", "", "cw-orbit");
      const height = Math.max(178, Math.ceil(neighbors.size / 2) * 58 + 24);
      orbit.style.height = height + "px";
      const ns = "http://www.w3.org/2000/svg";
      const svg = d.createElementNS(ns, "svg");
      orbit.append(svg);
      stage.append(orbit);
      body.append(stage);
      const evidence = el("div");
      body.append(evidence);
      const nodes = new Map<string, HTMLButtonElement>();
      function inspect() {
        nodes.forEach((b, n) => b.setAttribute("aria-pressed", String(n === peer)));
        const rows = peer
          ? neighbors.get(peer)!
          : book.pages.filter((p) => p.role === "assistant" && p.floor <= end && p.text.includes(center));
        evidence.replaceChildren(el("h3", center + (peer ? " 与 " + peer : "")));
        if (peer)
          evidence.append(
            button("以" + peer + "为中心", () => {
              [center, peer] = [peer, center];
              draw();
            }),
          );
        evidence.append(el("p", "可核对 " + rows.length + " 楼 · 仅据当前已读正文与近期场记中的同名记录"));
        for (const p of [...rows].reverse()) {
          const card = el("details");
          const excerpt = peer ? shared(p, center, peer) : undefined;
          const visible = excerpt || p.text;
          const start = Math.max(0, visible.indexOf(peer || center) - 18);
          const summary = el("summary");
          summary.append(
            el("small", "F" + p.floor + (peer ? (excerpt ? " · 同段" : " · 同楼") : "") + "　"),
            (start ? "…" : "") + visible.slice(start, start + 72) + (start + 72 < visible.length ? "…" : ""),
          );
          card.append(summary);
          card.ontoggle = () => {
            if (!card.open || card.childNodes.length !== 1 || !check()) return;
            let rest = p.text;
            while (rest) {
              const [hit] = [center, peer]
                .filter((n) => n && rest.includes(n))
                .sort((a, b) => rest.indexOf(a) - rest.indexOf(b));
              if (!hit) {
                card.append(rest);
                break;
              }
              const pos = rest.indexOf(hit);
              card.append(rest.slice(0, pos), el("mark", hit));
              rest = rest.slice(pos + hit.length);
            }
          };
          evidence.append(card);
        }
      }
      function pin(name: string, x: number, y: number, main = false) {
        const b = button(name, () => {
          peer = main ? "" : name;
          inspect();
        });
        b.title = name;
        b.style.left = x + "%";
        b.style.top = y + "px";
        if (main) b.className = "cw-main";
        else nodes.set(name, b);
        orbit.append(b);
      }
      pin(center, 50, height / 2, true);
      [...neighbors.keys()].forEach((n, i) => {
        const side = i % 2,
          count = Math.ceil((neighbors.size - side) / 2);
        const x = side ? 83 : 17,
          y = (height * (Math.floor(i / 2) + 0.5)) / count;
        const line = d.createElementNS(ns, "line");
        for (const [key, value] of [
          ["x1", "50%"],
          ["y1", "50%"],
          ["x2", x + "%"],
          ["y2", y + ""],
        ])
          line.setAttribute(key, value);
        line.setAttribute("stroke", "currentColor");
        line.setAttribute("stroke-opacity", ".72");
        if (!neighbors.get(n)!.some((p) => shared(p, center, n)))
          line.setAttribute("stroke-dasharray", "3 4");
        svg.append(line);
        pin(n, x, y);
      });
      stage.scrollTop = (height - stage.clientHeight) / 2;
      inspect();
    }
    range.oninput = draw;
    select.onchange = () => {
      center = select.value;
      peer = "";
      draw();
    };
    draw();
  }
  show(1);
}
