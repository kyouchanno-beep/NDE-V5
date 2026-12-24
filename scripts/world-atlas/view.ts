import type { Atlas, AtlasScene } from "./data";
import { atlasStyle } from "./view-style";

// A shared passage is a place to open the book. No actor IDs, relationships,
// promises or causal edges can be inferred from two spellings in one paragraph.
export function passages(atlas: Atlas, focus: string, peer?: string) {
  const rows: AtlasScene[] = [];
  const alongside = new Set<string>(), fresh = new Set<string>();
  for (const scene of atlas.scenes) {
    if (!scene.names.includes(focus)) continue;
    const quotes = scene.quotes.filter(q => q.includes(focus) && (!peer || q.includes(peer)));
    if (!quotes.length) continue;
    const names = scene.names.filter(name => {
      if (name === focus) return true;
      if (focus.includes(name) || name.includes(focus) || !quotes.some(q => q.includes(name))) return false;
      alongside.add(name);
      if (scene === atlas.scenes.at(-1)) fresh.add(name);
      return true;
    });
    if (!peer || names.includes(peer)) rows.push({ ...scene, names, quotes });
  }
  return { rows, alongside, fresh };
}

// Slots control spacing on one screen only. All spellings stay accessible via
// the selector and the next/previous sheet, including those with no links.
const slots = [[75, 19], [24, 80], [14, 45], [86, 50], [26, 16.5], [72, 81]];
const cx = 49, cy = 46;
const ns = "http://www.w3.org/2000/svg";

export function mountAtlas(container: HTMLElement, atlas: Atlas, check: () => boolean) {
  const doc = container.ownerDocument;
  function el<K extends keyof HTMLElementTagNameMap>(tag: K, kind = "", text = "") {
    const node = doc.createElement(tag);
    node.className = kind;
    node.textContent = text;
    return node;
  }
  function valid() {
    try { if (check()) return true; } catch { /* The host may have detached. */ }
    container.replaceChildren();
    return false;
  }
  function button(label: string, kind: string, act: () => void) {
    const node = el("button", kind, label);
    node.type = "button";
    if (label) node.title = label;
    node.onclick = () => { if (valid()) act(); };
    return node;
  }
  if (!valid()) return;
  const root = el("div", "wa");
  container.replaceChildren(el("style", "", atlasStyle), root);
  if (!atlas.names.length) {
    root.append(el("p", "wa-note", "还没有能从已读正文核对的称呼。"));
    return;
  }
  let focus = atlas.names[0], page = 0;
  const latest = atlas.scenes.at(-1);
  function position(node: HTMLElement, x: number, y: number) {
    node.style.left = x + "%";
    node.style.top = y + "%";
  }
  function showMap(restore = false) {
    const { alongside, fresh } = passages(atlas, focus);
    const rest = atlas.names.filter(n => n !== focus);
    const peers = [...rest.filter(n => alongside.has(n)), ...rest.filter(n => !alongside.has(n))];
    const pages = Math.ceil(peers.length / slots.length);
    const bar = el("div", "wa-bar");
    const picker = el("select");
    picker.setAttribute("aria-label", "选择图心的称呼");
    for (const name of atlas.names) {
      const option = el("option", "", name);
      option.value = name;
      picker.append(option);
    }
    picker.value = focus;
    picker.onchange = () => {
      if (!valid()) return;
      page = 0;
      focus = picker.value;
      showMap(true);
    };
    bar.append(el("span", "", "查看"), picker);
    if (pages > 1) {
      const turn = (n: number) => { page = (page + n + pages) % pages; showMap(true); };
      const prev = button("‹", "wa-turn", () => turn(-1)), next = button("›", "wa-turn", () => turn(1));
      prev.setAttribute("aria-label", "上一组");
      next.setAttribute("aria-label", "下一组");
      bar.append(prev, el("span", "", (page + 1) + " / " + pages), next);
    }
    const sky = el("div", "wa-sky");
    const lines = doc.createElementNS(ns, "svg");
    lines.setAttribute("aria-hidden", "true");
    lines.setAttribute("viewBox", "0 0 100 100");
    lines.setAttribute("preserveAspectRatio", "none");
    sky.append(lines);
    function path(d: string, kind: string) {
      const node = doc.createElementNS(ns, "path");
      node.setAttribute("d", d);
      node.setAttribute("class", kind);
      lines.append(node);
    }
    // The background is decorative. No position, colour or size is a score.
    path("M0 97L9 91L13 93L27 85L43 93L57 90L63 91L81 85L100 95V100H0Z", "wa-far");
    path("M0 91L16 94L21 93L31 96L45 93L59 97L73 94L85 95L100 89V100H0Z", "wa-near");
    function pin(name: string, x: number, y: number) {
      const isFocus = name === focus;
      const node = button("", "wa-pin" + (isFocus ? " wa-center" : ""), () => {
        if (!isFocus) page = 0;
        focus = name;
        showStory(name);
      });
      node.title = name;
      node.setAttribute("aria-label", "看与「" + name + "」有关的片段");
      if (y < cy / 2) node.classList.add("wa-north");
      // Decorative ink tint, stable across changes of focus.
      if (!isFocus) node.style.setProperty("--tint", String(166 + name.codePointAt(0)! % 132));
      const seal = el("span", "wa-seal", Array.from(name)[0]);
      seal.setAttribute("aria-hidden", "true");
      node.append(seal, el("span", "wa-name", name));
      position(node, x, y);
      sky.append(node);
    }
    pin(focus, cx, cy);
    peers.slice(page * slots.length, (page + 1) * slots.length).forEach((name, i) => {
      const [x, y] = slots[i];
      pin(name, x, y);
      if (!alongside.has(name)) return;
      // One diamond opens every shared paragraph of these two spellings.
      const bend = y < cy / 2 ? 4 : y > cy + 25 ? -6 : 0;
      const mx = (x + cx) / 2 + (x < cx ? bend : -bend);
      const my = (y + cy) / 2 + (y < cy / 2 ? -1 : -2);
      const recent = fresh.has(name);
      path(`M${cx} ${cy} Q${2 * mx - (x + cx) / 2} ${2 * my - (y + cy) / 2} ${x} ${y}`, recent ? "wa-new" : "");
      const gem = button("", "wa-gem" + (recent ? " wa-new" : ""), () => showStory(focus, name));
      gem.title = focus + " 与 " + name + " · 同段提及";
      gem.setAttribute("aria-label", gem.title);
      position(gem, mx, my);
      sky.append(gem);
    });
    const key = el("div", "wa-key");
    key.append(el("span", "", "◎ 点称呼看片段"));
    if (alongside.size) key.append(el("span", "", "◇ 同段提及"));
    if (sky.querySelector(".wa-gem.wa-new")) key.append(el("span", "wa-new", "◆ 最近一段"));
    root.replaceChildren(bar, sky, key);
    container.scrollTop = 0;
    if (restore) picker.focus({ preventScroll: true });
  }

  function showStory(name: string, peer?: string) {
    const { rows } = passages(atlas, name, peer);
    const bar = el("div", "wa-bar");
    const back = button("‹ 回到图中", "wa-link", () => showMap(true));
    bar.append(back);
    const stream = el("div", "wa-stream");
    const title = el("h3", "", peer ? name + " · " + peer : name);
    const note = el("p", "wa-note", "按称呼串读。同名可能指向不同的人，同段提及也未必相识。");
    const openName = (next: string) => button(next + " ›", "wa-link", () => {
      if (next !== focus) page = 0;
      focus = next;
      showStory(next);
    });
    if (peer) bar.append(openName(name), openName(peer));
    function entry(row: AtlasScene, i: number) {
      const section = el("section");
      const recent = row.floor === latest?.floor;
      if (recent) section.className = "wa-recent";
      const label = rows.length === 1 ? "原文" : !i ? "较早" : i === rows.length - 1 ? "最近" : "后来";
      section.append(el("small", "", label));
      for (const quote of row.quotes) section.append(el("p", "", quote));
      const links = el("div", "wa-links");
      for (const next of row.names) {
        if (next !== name && next !== peer) links.append(openName(next));
      }
      if (links.childElementCount) section.append(links);
      return section;
    }
    // Juxtapose the earliest and latest visible mention. Intermediate quotes
    // remain available without initially rendering a whole long-running chat.
    if (rows.length) stream.append(entry(rows[0], 0));
    if (rows.length > 2) {
      const more = button("展开中间的片段", "wa-link wa-more", () => {
        const middle = doc.createDocumentFragment();
        for (let i = 1; i < rows.length - 1; i++) middle.append(entry(rows[i], i));
        more.replaceWith(middle);
      });
      stream.append(more);
    }
    if (rows.length > 1) stream.append(entry(rows.at(-1)!, rows.length - 1));
    bar.classList.add("wa-sticky");
    root.replaceChildren(bar, title, note, stream);
    container.scrollTop = 0;
    back.focus({ preventScroll: true });
  }
  showMap();
}
