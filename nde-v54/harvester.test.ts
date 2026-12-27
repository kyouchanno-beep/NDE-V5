import assert from "node:assert/strict";
import test from "node:test";
import { extractGameProse as legacy, harvestContext as legacyHarvest } from "../nde-v5/harvester";
import { extractGameProse, buildReadContentPreview, harvestContext } from "./harvester";

const a = "<game>许遥还没回答。</game>";
const after = "<summary>一次谈话</summary><UpdateVariable>非正文信息</UpdateVariable>";
const b = "<game>不行。</game>";
const continued = a + after + b;

test("同层 Continue 的第二段完整正文到达场记、编剧和阅读预览，摘要与聊天原串没被改写", () => {
  const chat = [{ is_user: true, mes: "你愿意帮忙吗？" }, { mes: continued, swipe_id: 0, swipes: [continued, "另一个选本"] }];
  const before = structuredClone(chat);
  const input = { chatId:"one", charName:"许遥", userName:"赵钦", chat };
  const ctx = harvestContext(input);
  assert.equal(legacy(continued), "许遥还没回答。");
  const read = "许遥还没回答。\n\n不行。";
  assert.equal(extractGameProse(continued), read);
  assert.equal(ctx.latestAssistantTurn?.proseExcerpt, read);
  assert.equal(ctx.latestAssistantTurn?.summary, "一次谈话");
  assert.equal(ctx.latestAssistantTurn?.rawLength, continued.length);
  assert.equal(buildReadContentPreview(chat).find(t => t.floor === 1)?.readText, read);
  assert.deepEqual(chat, before);
  Object.freeze(chat);
  assert.equal(harvestContext(input).latestAssistantTurn?.proseExcerpt, read);
  assert.equal(extractGameProse(continued + "<game>我没有空。</game>"), read + "\n\n我没有空。");
});

test("隐藏的游戏片段、独立摘要与半截回复不能作为新增的公开段落", () => {
  for (const other of [
    "<think><game>隐藏想法</game></think>",
    "<summary><game>摘要猜测</game></summary>",
    "<!--<game>注释</game>-->",
    "<game>未完的一段",
    "<game><think>未完成</think></game>",
    "<patch><game>改写命令</game></patch>",
  ]) assert.equal(extractGameProse(a + after + other), legacy(a + after + other), other);
  const custom = "<visible>只取这个标签</visible>" + continued;
  assert.equal(extractGameProse(custom, { proseTags: ["visible"] }), "只取这个标签");
  const hidden = a + "<game><private>不要传递</private>另一句。</game>";
  assert.doesNotMatch(extractGameProse(hidden, {stripTags: ["private"]}), /不要传递/);
});

test("单段、无标签和玩家输入复用原有路径", () => {
  for (const raw of [a, a + after, "前文", "<game>一行。\n又一行。</game>后记", ""]) {
    assert.equal(extractGameProse(raw), legacy(raw));
  }
  const input = {chatId:"a",charName:"乙",userName:"甲",chat:[{mes:continued,is_user:true}]};
  const now = harvestContext(input), previous = legacyHarvest(input);
  assert.equal(now.latestUserText, previous.latestUserText);
  assert.deepEqual(now.recentTurns, previous.recentTurns);
});
