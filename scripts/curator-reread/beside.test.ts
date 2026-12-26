import assert from "node:assert/strict";
import { test } from "node:test";
import { compareReadings } from "./beside";
import { fromCheckedEditions } from "./batches";
import { prepareReread } from "./reader";
import { rooftop } from "./rooftop";

test("同一份开场与全部原文逐字保留，并读仅增加出处分组，不传判断、边界或续写", () => {
  const { session, baseline } = rooftop();
  assert.equal(compareReadings(baseline, session), undefined);
  const draft = { discoveries: [{
    reading: "未经证实的解释", support: [4, 10, 11], counter: [3], limit: "私下的评语",
  }] };
  assert.ok(session.review(draft));
  const result = compareReadings(baseline, session)!;
  assert.equal(result.baseline, baseline);
  assert.ok(result.chronology.startsWith(baseline + "\n\n"));
  assert.ok(result.paired.startsWith(result.chronology + "\n\n"));
  assert.deepEqual(JSON.parse(result.chronology.split("\n").at(-1)!), session.sources);
  assert.deepEqual(JSON.parse(result.paired.split("\n").at(-1)!), [{ together: [4, 10, 11], compare: [3] }]);
  assert.ok(!result.paired.includes(draft.discoveries[0].reading));
  assert.ok(!result.paired.includes(draft.discoveries[0].limit));
  session.revoke();
  assert.equal(compareReadings(baseline, session), undefined);
});

test("没有发现就不制作并读对照", () => {
  const { session, baseline } = rooftop();
  assert.ok(session.review({ discoveries: [] }));
  assert.equal(compareReadings(baseline, session), undefined);
});

const link = { floor: 2, quote: "掌柜说阿朔就是老钟。" };
const task = { floor: 4, quote: "老钟领了夜班。" };
const correction = { floor: 6, quote: "掌柜改口说两人是同乡，昨天认错了阿朔。" };
const first = {
  fromFloor: 2, throughFloor: 4,
  threads: [{ changes: [{ kind: "report", sources: [link] }, { kind: "event", sources: [task] }] }],
  aliases: [{ op: "link" as const, sources: [link] }],
};
const later = {
  fromFloor: 5, throughFloor: 6, threads: [],
  aliases: [{ op: "unlink" as const, sources: [correction], alias: "不递给重读者" }],
};

test("按经核实的各期引文重读，保留仅出现于撤回的证据，不传别称映射", () => {
  const current = { branch: "here", revision: "this", reading: fromCheckedEditions([first, later])! };
  const s = prepareReread(() => current)!;
  assert.deepEqual(s.sources.map(x => x.quote), [link.quote, task.quote, correction.quote]);
  assert.deepEqual(s.sources[2].kinds, ["revision"]);
  assert.ok(!s.messages[1].content.includes(later.aliases[0].alias));
  assert.ok(s.review({ discoveries: [{
    reading: "听见掌柜先前那句话时，很容易以为领班的是阿朔。", support: [1, 2],
    counter: [3], limit: "掌柜已经更正，不能将差事算给阿朔。",
  }] }));
  current.reading = fromCheckedEditions([first, { ...later, aliases: [] }])!;
  assert.equal(s.read(), undefined);
  assert.equal(compareReadings("不动这里", s), undefined);
});

test("拒绝断档、倒序和借早期整理偷看后文", () => {
  assert.equal(fromCheckedEditions([]), undefined);
  assert.equal(fromCheckedEditions([first, { ...later, fromFloor: 6 }]), undefined);
  assert.equal(fromCheckedEditions([later, first]), undefined);
  assert.equal(fromCheckedEditions([{ ...first, aliases: later.aliases }, later]), undefined);
});
