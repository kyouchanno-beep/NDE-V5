import assert from "node:assert/strict";
import test from "node:test";
import {
  buildD0PreviewText,
  buildLivePromptCatalog,
  computeLineDiff,
  computePromptMetrics,
  parsePromptSections,
  searchAcrossPrompts,
} from "./promptInspector";

test("buildLivePromptCatalog returns 7 live V5.3.2 prompts + 4 isolated experimental sandbox drafts", () => {
  const catalog = buildLivePromptCatalog();
  assert.equal(catalog.length, 11);

  const prod = catalog.filter((c) => c.group === "production");
  const exp = catalog.filter((c) => c.group === "experimental");
  assert.deepEqual(
    prod.map((c) => c.id),
    [
      "brain_tick",
      "brain_init",
      "brain_init_replan",
      "brain_replan",
      "partner_sync",
      "writers_room",
      "d0_compass",
    ]
  );
  assert.deepEqual(
    exp.map((c) => c.id),
    ["exp_vnext4_tick", "exp_vnext4_init", "exp_vnext4_init_replan", "exp_vnext4_replan"]
  );

  for (const item of catalog) {
    assert.ok(item.systemPrompt.length > 50, `${item.id} systemPrompt should be non-empty`);
    assert.ok(item.userPrompt.length > 50, `${item.id} userPrompt should be non-empty`);
    assert.equal(item.systemMetrics.chars, item.systemPrompt.length);
    assert.ok(item.systemSections.length >= 2, `${item.id} should parse into sections`);
  }

  // Live production V5.3.0 structural & constitution invariants (4 orthogonal Brain states)
  const init = catalog.find((c) => c.id === "brain_init")!;
  const initReplan = catalog.find((c) => c.id === "brain_init_replan")!;
  const tick = catalog.find((c) => c.id === "brain_tick")!;
  const replan = catalog.find((c) => c.id === "brain_replan")!;
  for (const b of [init, initReplan, tick, replan]) {
    assert.ok(b.systemPrompt.includes("===【导演便签】==="));
    assert.ok(b.systemPrompt.includes("===【后台底牌与后手】==="));
    assert.ok(b.systemPrompt.includes("===【当期台前风向与引子】==="));
    assert.ok(b.systemPrompt.includes("⑤【休眠闲笔仓】"));
    assert.ok(b.systemPrompt.includes("挑 0~1 张"));
    assert.ok(b.systemPrompt.includes("敞开的门"));
    assert.ok(b.systemPrompt.includes("方向罗盘非即时点菜单"));
    assert.ok(b.systemPrompt.includes("双轨联动"));
    assert.ok(b.systemPrompt.includes("把推演折成台前可演的抓手"));
    assert.ok(b.systemPrompt.includes("世界重力："));
    assert.ok(b.systemPrompt.includes("先读人："));
    assert.ok(b.systemPrompt.includes("再读关系："));
    assert.ok(b.systemPrompt.includes("当下姿态"));
    assert.ok(b.systemPrompt.includes("外显的态度倾向"));
    assert.equal(b.systemPrompt.includes("私下正盘算"), false);
    assert.ok(b.systemPrompt.includes("<active_narrative_modules>"));
    assert.ok(!b.systemPrompt.includes("不替正文代笔"));
    assert.ok(!b.systemPrompt.includes("盒空早醒"));
    assert.ok(!b.systemPrompt.includes("移出世界书扫描"));
  }
  for (const initEntry of [init, initReplan]) {
    assert.ok(!initEntry.systemPrompt.includes("永久锚点："), "init mode must not render 永久锚点：");
    assert.ok(!initEntry.systemPrompt.includes("上期底牌"));
    assert.ok(!initEntry.systemPrompt.includes("微痕待命回执"));
    assert.ok(!initEntry.systemPrompt.includes("多次登台未落笔切口"));
    assert.ok(initEntry.systemPrompt.includes("对玩家的初始印象"));
    assert.ok(!initEntry.systemPrompt.includes("已传到哪几方"));
  }
  assert.ok(tick.systemPrompt.includes("已传到哪几方"));
  assert.ok(tick.systemPrompt.includes("对玩家近来举动的现行读法"));
  assert.notEqual(init.systemPrompt, initReplan.systemPrompt);
  assert.notEqual(init.systemPrompt, tick.systemPrompt);
  assert.notEqual(replan.systemPrompt, tick.systemPrompt, "replan mode must differ from normal tick");
  assert.ok(replan.systemPrompt.includes("对照废案禁区避开刚被打回的旧套路"));
  assert.ok(replan.userPrompt.includes("废案禁区"));

  // Prefix-cache ordering check on live V5.3.0 Tick userPrompt
  assert.ok(
    tick.userPrompt.indexOf("【角色卡设定】") < tick.userPrompt.indexOf("【当前楼层】"),
    "Live V5.3.0 Tick userPrompt must keep static charCardBio ahead of volatile floor header"
  );
  assert.ok(
    tick.userPrompt.indexOf("【冷层永久锚点碑】") < tick.userPrompt.indexOf("【当前楼层】"),
    "Live V5.3.0 Tick userPrompt must keep append-only cold milestones ahead of volatile floor header"
  );

  // Isolated sandbox check
  const expTick = catalog.find((c) => c.id === "exp_vnext4_tick")!;
  assert.ok(expTick.experimentalNote?.includes("未写入 NDE-V5.3.3.json"));
});

test("buildD0PreviewText reflects each @D0 scenario accurately in V5.3.3", () => {
  const normal = buildD0PreviewText("normal_picks");
  const withTrace = buildD0PreviewText("with_trace");
  const decelerate = buildD0PreviewText("decelerate");
  const keepBlank = buildD0PreviewText("keep_blank");
  const breathing = buildD0PreviewText("breathing_dip");
  const explicitNote = buildD0PreviewText("explicit_note");
  const directedBeat = buildD0PreviewText("directed_beat");
  const a02Boundary = buildD0PreviewText("a02_boundary");

  assert.ok(normal.includes("💡【台前当轮切口"));
  assert.ok(normal.includes("🧭【使用原则】"));
  assert.ok(
    normal.includes(
      "若玩家本轮输入正转向亲密互动、独处交心或自选日常，请直接跳过任何会打断气氛的外部事件或转场切口，100% 顺着玩家演"
    )
  );
  assert.ok(withTrace.includes("🍃【低重力背景微痕"));
  assert.ok(decelerate.includes("降速留韵"));
  assert.ok(decelerate.includes("炭盆里半截松枝发出轻响"));
  assert.ok(!keepBlank.includes("🌊【宏观气压】"));
  assert.ok(keepBlank.includes("⚖️【关系与分寸】"));
  assert.ok(!keepBlank.includes("💡【台前当轮切口"));
  assert.ok(breathing.includes("近期连续高张力"));
  assert.ok(explicitNote.includes("玩家本轮显式指令最高优先"));
  assert.ok(directedBeat.includes("🎬【玩家已确认当前节拍"));
  assert.ok(!directedBeat.includes("💡【台前当轮切口"));
  assert.ok(a02Boundary.includes("⚔️【局内行为边界】"));
  assert.ok(a02Boundary.includes("四两拨千斤转移话头"));
});

test("parsePromptSections preserves headings and computes accurate section metrics", () => {
  const sample = [
    "开篇第一句",
    "",
    "【创作准则】",
    "1. 第一条原则",
    "2. 第二条原则",
    "",
    "===【导演便签】===",
    "卷名：测试卷",
  ].join("\n");

  const sections = parsePromptSections(sample);
  assert.equal(sections.length, 3);
  assert.equal(sections[0].kind, "intro");
  assert.equal(sections[1].heading, "【创作准则】");
  assert.equal(sections[1].kind, "guideline");
  assert.equal(sections[2].heading, "===【导演便签】===");
  assert.equal(sections[2].kind, "protocol");
  assert.equal(sections[1].chars, computePromptMetrics(sections[1].rawText).chars);
});

test("searchAcrossPrompts finds real occurrences across production and experimental prompts", () => {
  const catalog = buildLivePromptCatalog();
  const hits = searchAcrossPrompts(catalog, "底牌");
  const tickHits = hits.find((h) => h.entryId === "brain_tick")!;
  const expHits = hits.find((h) => h.entryId === "exp_vnext4_tick")!;
  const d0Hits = hits.find((h) => h.entryId === "d0_compass")!;

  assert.ok(tickHits.systemHits >= 4, "brain_tick should contain multiple '底牌' occurrences");
  assert.ok(expHits.systemHits >= 4, "exp_vnext4_tick should contain multiple '底牌' occurrences");
  assert.ok(d0Hits.userHits >= 1, "d0_compass boundary note should mention '底牌'");
});

test("computeLineDiff identifies clear differences between V5.3.2 Init and Tick modes", () => {
  const catalog = buildLivePromptCatalog();
  const prodInit = catalog.find((c) => c.id === "brain_init")!;
  const prodTick = catalog.find((c) => c.id === "brain_tick")!;
  const diff = computeLineDiff(prodInit.systemPrompt, prodTick.systemPrompt);

  const added = diff.filter((d) => d.kind === "added").length;
  const removed = diff.filter((d) => d.kind === "removed").length;
  assert.ok(added >= 5 && removed >= 5, "V5.3.2 Init and Tick should produce meaningful diff");
});
