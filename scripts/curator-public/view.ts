// Offline reader for a projected edition. No chat, raw reply or model access.
// Nodes join a person to a story, never two people by mere co-occurrence.
import type { Change, Reading, Thread } from "./editor";
import { readingStyle } from "./view-style";

export function sharedName(threads: Thread[]) {
  return threads[0]?.names.find(name => threads.every(t => t.names.includes(name)));
}

export function mountReading(root: HTMLElement, reading: Reading, art?: SVGElement) {
  const doc = root.ownerDocument;
  const { threads, echo } = reading;
  // A single fork works for one or two strands. On longer lists each story
  // shows its own complete cast, avoiding implied links between strands.
  const center = threads.length <= 2 ? sharedName(threads) : undefined;
  const body = el("div", "cr");
  root.replaceChildren(el("style", "", readingStyle), body);

  function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") {
    const node = doc.createElement(tag);
    node.className = cls;
    node.textContent = text;
    return node;
  }

  function button(cls: string, label: string, act: () => void) {
    const node = el("button", cls, label);
    node.type = "button";
    node.onclick = act;
    return node;
  }

  function annotation(change: Change) {
    const item = el("details", "cr-entry");
    const title = el("summary");
    title.append(el("span", "", change.text), el("small", "", "出处"));
    item.append(title);
    for (const source of change.sources) item.append(el("blockquote", "", source.quote));
    return item;
  }

  function actor(name: string) {
    const btn = button("cr-person", name, () => showPerson(name));
    btn.setAttribute("aria-label", "看" + name + "的往来");
    return btn;
  }

  function story(thread: Thread) {
    const btn = button("cr-story", thread.title, () => showThread(thread));
    btn.setAttribute("aria-label", "看经过 · " + thread.title);
    return btn;
  }

  function showMap(restore = false) {
    const map = el("div", "cr-map");
    body.replaceChildren(map);
    if (!threads.length) {
      map.append(el("p", "cr-note", "这一卷还没有收录的往来。"));
      return;
    }
    if (center) map.append(actor(center));
    const branches = el("div", "cr-branches");
    for (const thread of threads) {
      const branch = el("div", "cr-branch");
      branch.append(story(thread));
      const cast = el("div", "cr-cast");
      for (const name of thread.names) if (name !== center) cast.append(actor(name));
      if (cast.childElementCount) branch.append(cast);
      branches.append(branch);
    }
    map.append(branches);
    if (art) map.append(art);
    body.append(el("p", "cr-note", "点名字看往来，点题名看经过"));
    if (echo) {
      const option = el("details", "cr-echo");
      option.append(el("summary", "", "世界回响"), annotation(echo));
      body.append(option);
    }
    if (restore) map.querySelector("button")?.focus({ preventScroll: true });
  }

  function detail(title: string) {
    const paper = el("div", "cr-page");
    const back = button("cr-back", "‹ 回到图中", () => showMap(true));
    paper.append(back, el("h2", "", title));
    body.replaceChildren(paper);
    back.focus({ preventScroll: true });
    return paper;
  }

  function showPerson(name: string) {
    const paper = detail(name + "的往来");
    for (const thread of threads) {
      if (!thread.names.includes(name)) continue;
      const row = el("section", "cr-row");
      row.append(story(thread));
      const latest = thread.changes.at(-1);
      if (latest) row.append(el("p", "", latest.text));
      paper.append(row);
    }
  }

  function showThread(thread: Thread) {
    const paper = detail(thread.title);
    const cast = el("div", "cr-cast");
    for (const name of thread.names) cast.append(actor(name));
    paper.append(cast);
    const line = el("div", "cr-line");
    for (const item of thread.changes) line.append(annotation(item));
    paper.append(line);
  }
  showMap();
}
