// Only transform pinned, unminified browser source at build time. Runtime
// content, world books, player messages and story text never pass through here.
export function edit(source) {
  let js = source;
  function replace(before, after, count = 1) {
    const parts = js.split(before);
    if (parts.length !== count + 1)
      throw Error("十稿锚点漂移 " + before.slice(0, 90) + " (" + (parts.length - 1) + " / " + count + ")");
    js = parts.join(after);
  }
  function block(start, end, after) {
    const left = js.indexOf(start), right = js.indexOf(end, left + start.length);
    if (left < 0 || right < 0 || left !== js.lastIndexOf(start) || right !== js.lastIndexOf(end))
      throw Error("十稿区间漂移 " + start);
    replace(js.slice(left, right), after);
  }
  // Match the field expression too. Do not change identity, security,
  // display previews, host storage windows, or unrelated numeric limits.
  function whole(field, length, count = 1) {
    replace(field + ".slice(0, " + length + ")", field, count);
  }
  return { replace, whole, block, done: () => js };
}
