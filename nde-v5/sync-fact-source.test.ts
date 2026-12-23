import test from "node:test";
import assert from "node:assert/strict";
import { harvestContext } from "./harvester";
import { buildProviderRequestBody, validateAndSanitizeSyncResult } from "./llm";
import { buildBrainTickPrompt, buildSyncPrompt } from "./prompts";
import { focusEvidence } from "./funnel";
import { formatLedgerFactLine } from "./ledger";
import { applySyncResult, createDefaultApiSettings, createDefaultState, incrementShownSparks } from "./state";

const id = "SP_2_1";
const exchange = "何工借出备用泵，季白答应替她值两晚夜班，两个人在交接单上签了字。";
const substitute = "何工推来手电。“泵得等站长回来。先借你这个。”";
const request = "我问何工能借点什么。";

function shown(proposal: string, subject: string) {
  const state = createDefaultState("source_test");
  state.macro.initialized = true;
  state.macro.lastBrainFloor = 2;
  state.macro.sparks = [{
    id, sourceType: "thread", sourceId: subject, urgency: "ready",
    onstage_spark: proposal, trigger_hint: "当班人露面时",
    status: "available", shownCount: 0, createdFloor: 2,
  }];
  return incrementShownSparks(state, [id], 4);
}

function turn(user: string, prose: string, summary = "", continueToNextFloor = false) {
  return harvestContext({
    chatId: "source_test", charName: "旁白", userName: "季白",
    chat: [
      { is_user: false, mes: "天色渐暗。" },
      { is_user: true, mes: "我进门。" },
      { is_user: false, mes: "上一班的人把门牌翻到了背面。" },
      { is_user: true, mes: user },
      { is_user: false, mes: prose + (summary ? `<summary>${summary}</summary>` : "") },
      ...(continueToNextFloor ? [
        { is_user: true, mes: "我留在原地。" },
        { is_user: false, mes: "窗外的灯亮了。" },
      ] : []),
    ],
  });
}

test("Sync 请求体｜换掉候选、时钟和失真的摘要，补漏可用，本轮原话与正文仍独立收尾", () => {
  function wire(proposal: string, summary: string, trigger: string) {
    const ctx = turn(request, substitute, summary);
    const state = shown(proposal, "借设备");
    state.macro.clocks = [{
      id: "CLK_1", title: "备用电源", status: "ticking", progress: 1, maxSteps: 6,
      trigger_hint: trigger, onstage_sign: "应急灯闪烁", secret_consequence: "地下二层闸门失灵",
    }];
    const prompt = buildSyncPrompt(ctx, state, { missedAssistantFloors: [2] });
    const body = buildProviderRequestBody({
      ...prompt, profile: createDefaultApiSettings().sync, expectJson: true, useArmor: false,
    });
    const messages = body.messages as { role: string; content: string }[];
    const input = messages.find(m => m.role === "user")!.content;
    const index = input.indexOf(request);
    assert.ok(index >= 0);
    const references = input.slice(0, index);
    const evidence = input.slice(index);
    for (const source of [proposal, summary, trigger, "上一班的人把门牌翻到了背面。"]) {
      assert.ok(references.includes(source), `保留可核销、可补记的材料：${source}`);
      assert.ok(!evidence.includes(source), `本轮实演区混入了参考材料：${source}`);
    }
    assert.ok(references.includes(id) && references.includes('"shownCount":1'));
    assert.ok(prompt.systemPrompt.includes('"recovered_facts"'));
    assert.ok(!input.includes(state.macro.clocks[0].secret_consequence));
    assert.ok(evidence.indexOf(substitute) > 0);
    return evidence;
  }
  assert.equal(
    wire(exchange, "值夜登记完成。", "车间换班"),
    wire("何工拒绝出借任何工具。", "双方不欢而散。", "备用电源切换"),
  );
});

test("已标截断的楼层需提示材料不全，不能用摘要接尾", () => {
  const ctx = turn(request, substitute, exchange);
  const state = shown(exchange, "借设备");
  const current = () => buildSyncPrompt(ctx, state).userPrompt;
  const full = current();
  ctx.latestAssistantTurn!.wasTruncated = true;
  const partial = current();
  assert.notEqual(full, partial);
  assert.ok(partial.includes("截断") && partial.includes(substitute));
  assert.ok(partial.lastIndexOf(exchange) < partial.indexOf(request));
});

// Controlled input at the Sync boundary. This can verify source separation and
// downstream routing, but cannot establish what a model would infer from prose.
test("同一核销结果允许不同实绩｜原案不回填事实或焦点证据，实际成立的约定也不丢", () => {
  for (const { subject, proposal, user, prose } of [
    { subject: "借设备", proposal: exchange, user: request, prose: substitute },
    {
      subject: "借设备", proposal: exchange, user: request,
      prose: "何工借出备用泵，说等排班表出来再谈替班的事。",
    },
    { subject: "", proposal: exchange, user: request, prose: substitute },
    { subject: "借设备", proposal: exchange, user: "好，我替你值夜。", prose: exchange },
    {
      subject: "首演安排", proposal: "温遥登台跟季白合唱，返场再唱故乡的歌。",
      user: "我今晚不上台。", prose: "季白谢绝登台。温遥把话筒交给台下的观众，自己弹琴伴奏。",
    },
  ]) {
    const initial = shown(proposal, subject);
    const ctx = turn(user, prose);
    const checked = validateAndSanitizeSyncResult({
      fact_line: prose, consumed_spark_ids: [id], expired_spark_ids: [],
      intensity: "calm", next_stage_mode: "climax_blank", d0_pick_ids: [],
    }, { knownSparkIds: [id] });
    assert.ok(checked.ok && checked.value, checked.reason);
    const settled = applySyncResult(initial, checked.value, 4, 0, 5, {
      floorProse: ctx.latestAssistantTurn!.proseExcerpt, playerName: ctx.userName,
    }).state;
    assert.equal(settled.macro.sparks[0].status, "consumed");
    assert.equal(settled.micro.recentFacts.at(-1)?.fact, prose);
    const candidate = settled.macro.funnel?.candidate;
    assert.ok(candidate);
    assert.deepEqual(candidate.evidenceExcerpts, [`F4: ${prose}`]);
    assert.equal(candidate.hasStructuredHook, false);
    const next = buildSyncPrompt(turn(user, prose, "", true), settled).userPrompt;
    const record = formatLedgerFactLine(settled.micro.recentFacts.at(-1)!);
    assert.ok(next.includes(id) && next.includes(record));
    if (subject) {
      assert.ok(next.includes(subject));
      if (proposal !== prose) assert.ok(!next.includes(proposal));
    } else {
      // A legacy focus label may quote the old proposal. It must not be
      // reintroduced as another copy next to the evidence.
      const title = proposal.slice(0, -1); // The compact label omits terminal punctuation.
      assert.equal(next.indexOf(title), next.lastIndexOf(title));
      assert.ok(next.lastIndexOf(title) < next.indexOf(record));
    }
  }
});

test("聚焦实发｜主观看法即使推动了聚焦，也不能改标为已发生的约定", () => {
  const belief = "剧团已同意再借大提琴三年。";
  const s = shown("请乐手代课，交换钥匙。", "大提琴借期");
  const a = applySyncResult(s, {
    fact_line: belief, fact_epistemic: "belief", fact_certainty: "uncertain",
    fact_holders: ["乐手"], fact_involved: ["乐手", "团长"],
    consumed_spark_ids: [id], intensity: "calm", next_stage_mode: "play_picks",
  }, 4, 0, 4).state;
  const ctx = turn("我想再问一句。", "乐手追问大提琴的借用期限。", "", true);
  const candidatePrompt = buildSyncPrompt(ctx, a).userPrompt;
  assert.ok(!candidatePrompt.split("\n").find(line => line.includes("【当前观察焦点"))?.includes(belief));
  assert.ok(candidatePrompt.includes("[主观][待复核] " + belief));
  const b = applySyncResult(a, {
    fact_line: "乐手追问大提琴的借用期限。", fact_involved: ["乐手", "团长"],
    consumed_spark_ids: [], intensity: "calm", player_stance: "investing", improv_seed: "乐手要求延长大提琴借用时限。",
    next_stage_mode: "play_picks",
  }, 6, 0, 4).state;
  const cv = b.macro.funnel?.converged;
  assert.ok(cv && cv.landedL0Summary.includes(belief));
  const prompt = buildBrainTickPrompt(ctx, b).userPrompt;
  assert.ok(prompt.includes("⑦ 自然收束焦点") && prompt.includes("主轴展开与防倒带"));
  assert.ok(prompt.includes("[主观][待复核] " + belief) && prompt.includes("知情/持有者：乐手"));
  assert.ok(!prompt.includes("已落地 L0"));
  assert.equal(prompt.split(belief).length - 1,
    prompt.split("\n").filter(line => line.includes("[主观][待复核] " + belief)).length);
  const legacy = structuredClone(b);
  legacy.micro.recentFacts = [];
  const previous = buildBrainTickPrompt(ctx, legacy).userPrompt;
  assert.ok(!previous.includes("已落地 L0") && !previous.includes(belief));
});

test("聚焦交接｜确认事实保留知情人，同楼换记、证据错位或指令理由不得代替聚焦实绩", () => {
  const s = applySyncResult(shown(exchange, "借设备"), {
    fact_line: substitute, fact_epistemic: "fact", fact_certainty: "confirmed",
    fact_holders: ["季白", "何工"], fact_involved: ["季白", "何工", "站长"], consumed_spark_ids: [id],
    intensity: "calm", next_stage_mode: "play_picks",
  }, 4, 0, 4).state;
  const candidate = s.macro.funnel!.candidate!;
  const original = s.micro.recentFacts.at(-1)!;
  assert.equal(focusEvidence(s, candidate), formatLedgerFactLine(original));
  const focus = {
    focus: candidate.focus, enteredFloor: 4, lastActiveFloor: 4, entities: [],
    landedL0Floors: [4], landedL0Summary: candidate.evidenceExcerpts[0],
    unengagedBoxes: 0, engagedInCurrentBox: true, pierceConsumed: false,
  };
  assert.ok(focusEvidence(s, focus).includes("知情/持有者：季白、何工"));
  assert.ok(!focusEvidence(s, { ...focus, landedL0Summary: exchange }).includes("已落地"));
  const replacement = { ...original, fact: "警报解除。", id: "changed" };
  s.micro.recentFacts.push(replacement);
  assert.ok(!focusEvidence(s, focus).includes("已落地"));
  original.supersededById = replacement.id;
  assert.ok(!focusEvidence(s, candidate).includes(replacement.fact));
  assert.ok(!focusEvidence(s, focus).includes("已落地"));
});
