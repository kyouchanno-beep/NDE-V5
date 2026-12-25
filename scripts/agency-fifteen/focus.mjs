import { edit } from "../agency-ten/edit.mjs";

// A change of editorial scope says nothing about a player's satisfaction.
// Reuse the existing checkpoint ring. Only exact, visible user turns can be
// offered again. The request-bound selection in playerFocus still owns depth.
export function keepChoice(source) {
  const { replace, done } = edit(source);
  replace('        const closedFocus = cur.converged?.focus || cur.candidate?.focus || "";',
    `        const lead = cur.mode === "converged" ? cur.converged : cur.mode === "candidate" ? cur.candidate : null;
        const closedFocus = lead?.focus || "";
        const keep = directive.action === "spread" && lead?.choice && lead.lastActiveFloor <= floor;`);
  replace('            outcome: directive.action === "abort" ? "aborted" : "paid_off"',
    `            ...(keep ? { outcome: "pivoted", release: "spread",
              lastInputs: [...lead.choice.latest], lastActiveFloor: lead.lastActiveFloor }
              : { outcome: directive.action === "abort" ? "aborted" : "paid_off" })`);
  // Unlike a later change of interest, a Brain response may apply on
  // the very same assistant floor that registered the new choice.
  replace('    const saved = restoreRelease(raw);',
    `    const spread = raw.outcome === "pivoted" && raw.release === "spread";
    const saved = restoreRelease(spread ? { ...raw, release: "elsewhere" } : raw);`);
  replace('last >= raw.floor) return saved;\n    return { ...saved, lastActiveFloor: last };',
    'last > raw.floor || (!spread && last === raw.floor)) return spread ? {} : saved;\n' +
    '    return { ...saved, release: spread ? "spread" : saved.release, lastActiveFloor: last };');
  replace('record.release === "elsewhere" && record.floor < inputs2[0]',
    '(record.release === "elsewhere" || record.release === "spread") && record.floor < inputs2[0]');
  replace('pausedAt: record.floor }, "曾搁下");',
    'pausedAt: record.floor }, record.release === "spread" ? "铺开前" : "曾搁下");');
  // A switch and a spread can both close a focus on one floor. The floor
  // alone would give the new link the wrong tag and remove the other record.
  replace('cur.recentClosedFocuses?.find((r) => r.floor === link.pausedAt);',
    'cur.recentClosedFocuses?.find((r) => r.floor === link.pausedAt && r.lastActiveFloor === link.floor && r.lastInputs?.join() === link.refs.join());');
  replace('r.floor >= since && r.release === "elsewhere" && r.lastInputs?.length',
    'r.floor >= since && (r.release === "elsewhere" || r.release === "spread") && r.lastInputs?.length');
  replace('labels2(r.lastInputs) + "（F" + r.floor + " 让位）"',
    'labels2(r.lastInputs) + "（F" + r.floor + (r.release === "spread" ? " 编排铺开）" : " 让位）")');
  replace('暂时搁下的玩家选择见 ', '可回看玩家选择 ');
  replace('。不算拒绝。若有人仍受影响，', '。换事或重新铺开都不代表本人满足或拒绝。若有人仍受影响，');
  replace('const latestClosedFocus = (funnel.recentClosedFocuses || []).at(-1);',
    'const latestClosedFocus = (funnel.recentClosedFocuses || []).filter(r => r.release !== "spread").at(-1);');
  return done();
}
