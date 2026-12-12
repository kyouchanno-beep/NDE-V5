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

test("buildLivePromptCatalog returns 6 live V5.2.2 prompts + 3 isolated experimental preview drafts", () => {
  const catalog = buildLivePromptCatalog();
  assert.equal(catalog.length, 9);

  const prod = catalog.filter((c) => c.group === "production");
  const exp = catalog.filter((c) => c.group === "experimental");
  assert.deepEqual(
    prod.map((c) => c.id),
    ["brain_tick", "brain_init", "brain_replan", "partner_sync", "writers_room", "d0_compass"]
  );
  assert.deepEqual(
    exp.map((c) => c.id),
    ["exp_vnext4_tick", "exp_vnext4_init", "exp_vnext4_replan"]
  );

  for (const item of catalog) {
    assert.ok(item.systemPrompt.length > 50, `${item.id} systemPrompt should be non-empty`);
    assert.ok(item.userPrompt.length > 50, `${item.id} userPrompt should be non-empty`);
    assert.equal(item.systemMetrics.chars, item.systemPrompt.length);
    assert.ok(item.systemSections.length >= 2, `${item.id} should parse into sections`);
  }

  // Live production vs experimental sandbox structural invariants (decoupled from mutable prose wording)
  const init = catalog.find((c) => c.id === "brain_init")!;
  const tick = catalog.find((c) => c.id === "brain_tick")!;
  const replan = catalog.find((c) => c.id === "brain_replan")!;
  assert.ok(init.systemPrompt.includes("===【导演便签】==="));
  assert.ok(tick.systemPrompt.includes("===【当期台前风向与引子】==="));
  assert.ok(!init.systemPrompt.includes("⑤【休眠闲笔仓】"), "production prompt must stay isolated from experimental sandbox");
  assert.ok(!init.systemPrompt.includes("永久锚点："), "init mode must not render 永久锚点：");
  assert.notEqual(replan.systemPrompt, tick.systemPrompt, "replan mode must differ from normal tick");
  assert.ok(replan.userPrompt.includes("废案禁区"));

  // Experimental preview-only sandbox invariants
  const expInit = catalog.find((c) => c.id === "exp_vnext4_init")!;
  const expTick = catalog.find((c) => c.id === "exp_vnext4_tick")!;
  const expReplan = catalog.find((c) => c.id === "exp_vnext4_replan")!;
  assert.ok(!expInit.systemPrompt.includes("永久锚点："));
  assert.notEqual(expInit.systemPrompt, expTick.systemPrompt);
  assert.notEqual(expReplan.systemPrompt, expTick.systemPrompt);
  assert.ok(expTick.experimentalNote?.includes("未写入 NDE-V5.2.2.json"));
});

test("buildD0PreviewText reflects each @D0 scenario accurately in V5.2.2", () => {
  const normal = buildD0PreviewText("normal_picks");
  const withTrace = buildD0PreviewText("with_trace");
  const keepBlank = buildD0PreviewText("keep_blank");
  const breathing = buildD0PreviewText("breathing_dip");
  const explicitNote = buildD0PreviewText("explicit_note");

  assert.ok(normal.includes("💡【台前当轮切口"));
  assert.ok(normal.includes("🧭【使用原则】"));
  assert.ok(withTrace.includes("🍃【低重力背景微痕"));
  assert.ok(keepBlank.includes("🌊【宏观气压】"));
  assert.ok(keepBlank.includes("⚖️【关系与分寸】"));
  assert.ok(!keepBlank.includes("💡【台前当轮切口"));
  assert.ok(breathing.includes("近期连续高张力"));
  assert.ok(explicitNote.includes("玩家本轮显式指令最高优先"));
});

test("parsePromptSections preserves headings and computes accurate section metrics", () => {
  const sample = [
    "开篇第一句",
    "",
    "【创作准星】",
    "1. 第一条原则",
    "2. 第二条原则",
    "",
    "===【导演便签】===",
    "卷名：测试卷",
  ].join("\n");

  const sections = parsePromptSections(sample);
  assert.equal(sections.length, 3);
  assert.equal(sections[0].kind, "intro");
  assert.equal(sections[1].heading, "【创作准星】");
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

test("computeLineDiff identifies clear differences between V5.2.2 and experimental vNext.4", () => {
  const catalog = buildLivePromptCatalog();
  const prodTick = catalog.find((c) => c.id === "brain_tick")!;
  const expTick = catalog.find((c) => c.id === "exp_vnext4_tick")!;
  const diff = computeLineDiff(prodTick.systemPrompt, expTick.systemPrompt);

  const added = diff.filter((d) => d.kind === "added").length;
  const removed = diff.filter((d) => d.kind === "removed").length;
  assert.ok(added >= 5 && removed >= 5, "Production V5.2.2 and vNext.4 draft should produce meaningful diff");
});
