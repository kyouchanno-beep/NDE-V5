import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { compileAdvisoryCompass } from "../../nde-v5/firewall.ts";
import { parseBrainProseOutput } from "../../nde-v5/llm.ts";
import { buildBrainInitPrompt, buildBrainTickPrompt } from "../../nde-v5/prompts.ts";
import { applySyncResult, clonePlain, mergeBrainPayload } from "../../nde-v5/state.ts";
import {
  V5_ALL_FORBIDDEN_OVERFIT_TERMS,
  V5_SCREENWRITING_SYSTEM_BLOCK,
  V5_USER_PROMPT_TAIL_REPLACEMENT,
} from "../../eval/brain-creative-v5.ts";
import {
  L1_BRAIN_EVAL_CASES,
  OPTIONAL_EXPERIMENTAL_BRAIN_CASES,
} from "../../eval/datasets/l1-brain-snapshots.ts";

import {
  BRAIN_PROTOCOL_DELIMITERS,
  BRAIN_SYSTEM_REPLACE_END_ANCHOR,
  BRAIN_SYSTEM_REPLACE_START_ANCHOR,
  BRAIN_USER_TAIL_ANCHOR,
  PLAYTEST_CANDIDATE_VARIANTS,
  transformBrainPromptPair,
} from "./candidate.ts";
import {
  buildPlaytestBundle,
  rewriteProductionPromptsSource,
} from "./build-playtest-bundle.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

const ALL_SNAPSHOT_CASES = [
  ...L1_BRAIN_EVAL_CASES,
  ...OPTIONAL_EXPERIMENTAL_BRAIN_CASES,
];

function getCaseSnapshot(id: string) {
  const found = ALL_SNAPSHOT_CASES.find((c) => c.id === id);
  assert.ok(found, `Missing expected snapshot case: ${id}`);
  assert.ok(found.snapshot.ctx && found.snapshot.state, `Snapshot ${id} must have ctx and state`);
  return found;
}

const EXTRA_PLAYTEST_OVERFIT_TERMS = [
  "家人",
  "生计",
  "接单",
  "拍摄",
  "岔开话题",
  "交心",
  "隐忍",
  "办完正事以后",
  "留枝条",
  "试养",
  "绿植铺",
  "放映周",
  "青崖",
  "外务堂",
] as const;

const ALL_FORBIDDEN_TERMS = Array.from(
  new Set([...V5_ALL_FORBIDDEN_OVERFIT_TERMS, ...EXTRA_PLAYTEST_OVERFIT_TERMS])
);

test("variant parity & surgical diff: v5 matches eval V5 verbatim, v5-timing touches only 2 system lines + 1 user tail line, 0 overfit", () => {
  const v5Spec = PLAYTEST_CANDIDATE_VARIANTS.v5;
  const timingSpec = PLAYTEST_CANDIDATE_VARIANTS["v5-timing"];

  assert.equal(
    v5Spec.systemBlock,
    V5_SCREENWRITING_SYSTEM_BLOCK,
    "v5 variant systemBlock must be byte-for-byte identical to eval/brain-creative-v5.ts"
  );
  assert.equal(
    v5Spec.userTailReplacement,
    V5_USER_PROMPT_TAIL_REPLACEMENT,
    "v5 variant userTailReplacement must be byte-for-byte identical to eval/brain-creative-v5.ts"
  );

  const v5Lines = v5Spec.systemBlock.split("\n");
  const timingLines = timingSpec.systemBlock.split("\n");
  assert.equal(
    timingLines.length,
    v5Lines.length,
    "v5-timing should keep the exact same line structure as V5 (no stacked questionnaire)"
  );

  const changedLineIndices: number[] = [];
  for (let i = 0; i < v5Lines.length; i++) {
    if (v5Lines[i] !== timingLines[i]) {
      changedLineIndices.push(i);
    }
  }
  assert.equal(
    changedLineIndices.length,
    2,
    `v5-timing must perform a single coupled 2-line surgical replacement vs V5, got ${changedLineIndices.length} changed lines`
  );
  assert.match(timingLines[changedLineIndices[0]], /时机分流/);
  assert.match(timingLines[changedLineIndices[0]], /此刻不做就错过的窗口/);
  assert.match(timingLines[changedLineIndices[0]], /可换载体继续成立的意愿/);
  assert.match(timingLines[changedLineIndices[0]], /仅候场的可能/);
  assert.match(timingLines[changedLineIndices[1]], /绝不把所有将来分支和演员动作塞进首卡/);

  for (const variantId of ["v5-timing", "v5"] as const) {
    const spec = PLAYTEST_CANDIDATE_VARIANTS[variantId];
    const combined = `${spec.systemBlock}\n${spec.userTailReplacement}`;
    const hits = ALL_FORBIDDEN_TERMS.filter((term) => combined.includes(term));
    assert.deepEqual(
      hits,
      [],
      `Variant "${variantId}" must not contain any case-specific or playtest-overfit terms`
    );
  }
});

test("fail-loudly anchor checks: missing OR duplicated anchors throw explicitly in prompt transform and source wrapper", () => {
  const validPair = {
    systemPrompt: `HEAD\n\n${BRAIN_SYSTEM_REPLACE_START_ANCHOR}\nOLD\n${BRAIN_SYSTEM_REPLACE_END_ANCHOR}\n===【后台底牌与后手】===\n===【当期台前风向与引子】===`,
    userPrompt: `STORY BODY\n${BRAIN_USER_TAIL_ANCHOR}`,
  };

  // Valid baseline passes
  const ok = transformBrainPromptPair(validPair, "v5-timing");
  assert.ok(ok.systemPrompt.includes("时机分流"));

  // Missing start anchor
  assert.throws(
    () =>
      transformBrainPromptPair(
        { ...validPair, systemPrompt: validPair.systemPrompt.replace(BRAIN_SYSTEM_REPLACE_START_ANCHOR, "") },
        "v5-timing"
      ),
    /起始锚点必须恰好命中 1 次，实际命中 0 次/
  );

  // Duplicated start anchor
  assert.throws(
    () =>
      transformBrainPromptPair(
        { ...validPair, systemPrompt: `${BRAIN_SYSTEM_REPLACE_START_ANCHOR}\n${validPair.systemPrompt}` },
        "v5-timing"
      ),
    /起始锚点必须恰好命中 1 次，实际命中 2 次/
  );

  // Missing end anchor
  assert.throws(
    () =>
      transformBrainPromptPair(
        { ...validPair, systemPrompt: validPair.systemPrompt.replace(BRAIN_SYSTEM_REPLACE_END_ANCHOR, "") },
        "v5-timing"
      ),
    /结束锚点.*必须恰好命中 1 次，实际命中 0 次/
  );

  // Duplicated end anchor
  assert.throws(
    () =>
      transformBrainPromptPair(
        { ...validPair, systemPrompt: `${validPair.systemPrompt}\n${BRAIN_SYSTEM_REPLACE_END_ANCHOR}` },
        "v5-timing"
      ),
    /结束锚点.*必须恰好命中 1 次，实际命中 2 次/
  );

  // Wrong anchor order (end before start)
  assert.throws(
    () =>
      transformBrainPromptPair(
        {
          ...validPair,
          systemPrompt: `${BRAIN_SYSTEM_REPLACE_END_ANCHOR}\n${BRAIN_SYSTEM_REPLACE_START_ANCHOR}`,
        },
        "v5-timing"
      ),
    /锚点顺序非法/
  );

  // Missing user tail anchor
  assert.throws(
    () => transformBrainPromptPair({ ...validPair, userPrompt: "STORY BODY ONLY" }, "v5-timing"),
    /末尾交接锚点必须恰好命中 1 次，实际命中 0 次/
  );

  // Duplicated user tail anchor
  assert.throws(
    () =>
      transformBrainPromptPair(
        {
          ...validPair,
          userPrompt: `STORY ${BRAIN_USER_TAIL_ANCHOR}\nMORE\n${BRAIN_USER_TAIL_ANCHOR}`,
        },
        "v5-timing"
      ),
    /末尾交接锚点必须恰好命中 1 次，实际命中 2 次/
  );

  // User tail anchor buried in story middle rather than at end
  assert.throws(
    () =>
      transformBrainPromptPair(
        {
          ...validPair,
          userPrompt: `STORY ${BRAIN_USER_TAIL_ANCHOR}\nTRAILING STORY CONTENT`,
        },
        "v5-timing"
      ),
    /未位于末尾/
  );

  // Build-time source wrapper fails loudly on missing or duplicated production constructor signatures
  assert.throws(
    () => rewriteProductionPromptsSource("export function buildBrainTickPrompt() {}", "./cand.ts", "v5-timing"),
    /buildBrainInitPrompt.*实际命中 0 次/
  );
  assert.throws(
    () =>
      rewriteProductionPromptsSource(
        "export function buildBrainInitPrompt() {}\nexport function buildBrainInitPrompt() {}\nexport function buildBrainTickPrompt() {}",
        "./cand.ts",
        "v5-timing"
      ),
    /buildBrainInitPrompt.*实际命中 2 次/
  );
  assert.throws(
    () =>
      rewriteProductionPromptsSource(
        "export function buildBrainInitPrompt() {}\nexport function buildBrainTickPrompt() {}\nexport function buildBrainTickPrompt() {}",
        "./cand.ts",
        "v5-timing"
      ),
    /buildBrainTickPrompt.*实际命中 2 次/
  );
});

test("real production Init/Tick constructors across 4 modes preserve 100% of story materials & protocol delimiters", () => {
  const casesToAudit = [
    getCaseSnapshot("BRAIN-12"),
    getCaseSnapshot("BRAIN-13-EVERYDAY"),
    getCaseSnapshot("BRAIN-10-SETTLED"),
    getCaseSnapshot("BRAIN-11-COG"),
  ];

  for (const item of casesToAudit) {
    for (const withRejected of [false, true]) {
      const ctx = clonePlain(item.snapshot.ctx!);
      const state = clonePlain(item.snapshot.state!);
      if (withRejected) {
        state.macro.pendingRejectedReplan = true;
        state.macro.rejectedDrafts = [
          {
            summary: "此前打回示例：不要强造冲突",
            reason: "保持自然基调",
            floor: ctx.lastFloor,
            timestamp: 1700000000000,
          },
        ];
      }

      const prodPair =
        item.mode === "init"
          ? buildBrainInitPrompt(ctx, state, item.snapshot.options?.wakeReason || "Init")
          : buildBrainTickPrompt(ctx, state, item.snapshot.options?.wakeReason || "Tick");

      for (const variantId of ["v5-timing", "v5"] as const) {
        const transformed = transformBrainPromptPair(prodPair, variantId);
        const spec = PLAYTEST_CANDIDATE_VARIANTS[variantId];

        // Story body before tail handoff must be 100% byte-for-byte identical
        const prodStoryBody = prodPair.userPrompt.slice(
          0,
          prodPair.userPrompt.lastIndexOf(BRAIN_USER_TAIL_ANCHOR)
        );
        const candStoryBody = transformed.userPrompt.slice(
          0,
          transformed.userPrompt.lastIndexOf(spec.userTailReplacement)
        );
        assert.equal(
          candStoryBody,
          prodStoryBody,
          `Story body drifted for ${item.id} (${variantId}, rejected=${withRejected})`
        );

        // Protocol delimiters intact
        for (const delim of BRAIN_PROTOCOL_DELIMITERS) {
          assert.ok(
            transformed.systemPrompt.includes(delim),
            `Missing protocol delimiter ${delim} in ${item.id} (${variantId})`
          );
        }

        // Init/Tick isolation: Init prompt must NOT leak `[沿用]` Tick-only incremental instructions
        if (item.mode === "init") {
          assert.equal(
            transformed.systemPrompt.includes("[沿用并已复核]"),
            false,
            `Init prompt must not leak Tick-only vault reuse syntax (${item.id})`
          );
        }
      }
    }
  }
});

test("local playtest bundler refuses in-repo output, builds pure browser JSON outside repo with 0 eval/test/Node deps", async () => {
  // 1. Refuse writing inside repository
  await assert.rejects(
    () =>
      buildPlaytestBundle({
        variant: "v5-timing",
        outPath: path.join(REPO_ROOT, "illegal-playtest-artifact.json"),
      }),
    /拒绝把实验构建产物写入仓库目录内/
  );
  assert.equal(
    fs.existsSync(path.join(REPO_ROOT, "illegal-playtest-artifact.json")),
    false,
    "Must not leave any artifact inside repo on rejected path"
  );

  // 2. Build both variants into an external temp directory and verify purity & schema
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "nde-brain-playtest-test-"));
  try {
    for (const variant of ["v5-timing", "v5"] as const) {
      const outPath = path.join(tempDir, `NDE-Playtest-${variant}.json`);
      const report = await buildPlaytestBundle({ variant, outPath });

      assert.equal(report.variantId, variant);
      assert.ok(fs.existsSync(outPath), `Bundle JSON should be written to ${outPath}`);

      // Verify metafile purity: ONLY `nde-v5/*` (non-test) + `scripts/brain-playtest/candidate.ts`
      assert.ok(report.bundledInputs.includes("nde-v5/index.ts"));
      assert.ok(report.bundledInputs.includes("nde-v5/prompts.ts"));
      assert.ok(report.bundledInputs.includes("scripts/brain-playtest/candidate.ts"));
      for (const inp of report.bundledInputs) {
        assert.equal(inp.startsWith("eval/"), false, `Forbidden eval input bundled: ${inp}`);
        assert.equal(inp.includes(".test."), false, `Forbidden test file bundled: ${inp}`);
        assert.equal(inp.includes("datasets"), false, `Forbidden dataset bundled: ${inp}`);
      }

      // Verify SillyTavern standalone script JSON schema
      const parsed = JSON.parse(fs.readFileSync(outPath, "utf8"));
      assert.equal(parsed.type, "script");
      assert.equal(parsed.enabled, false, "Playtest script must default to enabled=false to prevent double-mount");
      assert.equal(parsed.id, PLAYTEST_CANDIDATE_VARIANTS[variant].scriptId);
      assert.equal(parsed.name, PLAYTEST_CANDIDATE_VARIANTS[variant].scriptName);
      assert.equal(parsed.button?.enabled, true);
      assert.match(parsed.info, /恢复原包步骤/);
      assert.match(parsed.info, /关闭原有/);

      // Verify runtime JS content markers & absence of test/eval/Node leaks
      const js: string = parsed.content;
      assert.ok(js.includes(PLAYTEST_CANDIDATE_VARIANTS[variant].versionTag));
      assert.ok(js.includes("transformBrainPromptPair"));
      assert.equal(js.includes("BRAIN-13-EVERYDAY"), false, "Case dataset IDs must not appear in browser bundle");
      assert.equal(js.includes("l1-brain-snapshots"), false, "Snapshot file refs must not appear in browser bundle");
      assert.equal(js.includes("node:fs"), false, "Node built-ins must not appear in browser bundle");
      assert.equal(js.includes("node:crypto"), false, "Node built-ins must not appear in browser bundle");
      if (variant === "v5-timing") {
        assert.ok(js.includes("时机分流"));
      }
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("offline conduction · BRAIN-12 (绿植铺): replaceable-carrier shopkeeper interest survives Turn-0 @D0 and 3 player paths without stuffing Card 1", () => {
  const c12 = getCaseSnapshot("BRAIN-12");
  const baseState = clonePlain(c12.snapshot.state!);

  // Hand-crafted offline mock Brain output matching `v5-timing` 2-stage format:
  // Stage 1 draft BEFORE `===【导演便签】===` (must NEVER leak to @D0),
  // Stage 2 separates: Card 1 (concrete live opening move), `角色当下态度` (replaceable-carrier genuine interest),
  // and Card 2 (distinct secondary path when player is about to give up on the old plant).
  const STAGE1_DRAFT_SECRET_SENTINEL = "STAGE1_DRAFT_INTERNAL_NOTE_DO_NOT_LEAK";
  const mockBrainOutput = [
    `【第一阶段创作草稿 · ${STAGE1_DRAFT_SECRET_SENTINEL}】`,
    "此刻体验判断：普通日常初遇，不需要空降危机。林知秋对救活别人养蔫的办公桌绿植有自己安静的兴致——这份兴趣属于「可换载体继续成立的意愿」，不必绑死在“剪枝自己留养”这一种做法上。",
    "三条玩家路径自然承接：① 玩家愿意救：她顺手清理闷根、一边给这盆病号起外号一边聊家里采光；② 玩家正要放弃另买：她顺口问这盆残枝要不要留窗台角落给她折腾看看，或折个小价换换盆；③ 玩家直接带走：她不拦人，顺手在包装纸边写两行控水提醒，把兴趣留在日后顺路路过的一句随口搭话里。",
    "",
    "===【导演便签】===",
    "卷名：拐角绿意",
    "潮汐：蓄水铺垫",
    "当前主调：午后拐角小店里一场围绕蔫绿萝与新居采光的轻快初遇，去留皆自在。",
    "",
    "===【后台底牌与后手】===",
    "①【题材底色与红线】：现代社区日常与人物初遇，严禁空降危机、强加任务或替玩家编造搬家缘由。",
    "②【远景主轴与长期关系】：林知秋与新搬来的邻居许言在南街日常中自然建立熟稔，走近或浅交全随玩家。",
    "③【当前中观一幕与选定局面】：围绕闷根绿萝与耐阴盆栽挑选的初次相处，自然立住林知秋随和带冷幽默的专业劲头。",
    "④【各方力场、热账与演化条件】：林知秋真正在意的是把蔫了的小植物救回一点生气的安静成就感，而非硬推销高价盆栽；这份兴致不绑死单一动作，可随玩家决定抢救、弃养或直接带走而自然换落点。",
    "⑤【休眠闲笔仓】：- 窗台最里排挂白牌子的熟客寄养区：邻里常把养蔫的盆栽寄放过来缓气，顺手带出街坊烟火气。",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：午后阳光暖融、店里弥漫湿润泥土味，节奏从容轻快、毫无推销压迫感。",
    "关系与分寸：林知秋待新邻居随和利落、说话带点冷幽默，尊重对方去留，绝不盘问私人来历。",
    "1. 林知秋顺手从操作台下摸出剪枝剪和一只空陶盆，指了指绿萝盆底透水孔，笑问许言屋里窗户朝向，顺道问这盆闷了根的小家伙是打算当场给它换土透口气，还是先看看墙边那排耐阴的省心货。｜适用时机：许言回答窗户朝向或看着操作台上的小绿萝时｜角色当下态度：林知秋对救活别人养蔫的小盆栽有股藏不住的安静兴致——若对方愿意救，她乐得边动手边随口给病号起外号；若对方想放弃另买或直接带走，她绝不强留推销，只顺手按对方决定换种轻巧方式关照这盆绿萝（如留句控水小贴士，或随口问要不要放她窗台角试试抢救）",
    "2. 若许言摆手嫌旧绿萝太费神、只想干脆挑盆耐造的新盆栽，林知秋把耐阴架上的虎皮兰和一叶兰往光亮处挪了半寸，顺嘴打趣这盆蔫绿萝扔了怪可惜，问许言介不介意干脆抵两块零头留给她窗台角练手。｜适用时机：许言明确打算放弃旧绿萝或转去挑新盆栽时｜角色当下态度：随性带点冷幽默的认真劲头，既给新盆栽实在建议，也大方亮出自己想折腾这盆病号的念头，对方不愿也爽快作罢",
  ].join("\n");

  // 1) Parse via real production parser
  const payload = parseBrainProseOutput(mockBrainOutput);
  assert.ok(payload, "Production parser must parse v5-timing 2-stage output cleanly");
  assert.equal(payload.sparks?.length, 2);
  // Stage 1 draft is retained ONLY in audit-only `brain_notes`, NEVER in any onstage/backstage delivery field
  assert.ok(
    String(payload.brain_notes || "").includes(STAGE1_DRAFT_SECRET_SENTINEL),
    "Audit-only brain_notes retains Stage 1 draft for review"
  );
  const deliveryFieldsJson = JSON.stringify({
    director_pitch: payload.director_pitch,
    onstage_direction: payload.onstage_direction,
    backstage_vault: payload.backstage_vault,
    relation_notes: payload.relation_notes,
    sparks: payload.sparks,
  });
  assert.equal(
    deliveryFieldsJson.includes(STAGE1_DRAFT_SECRET_SENTINEL),
    false,
    "Stage 1 draft must NEVER leak into parsed delivery fields"
  );

  // 2) Merge via real production state merger
  const merged = mergeBrainPayload(baseState, payload, 2, true);
  assert.equal(merged.accepted, true, `mergeBrainPayload failed: ${merged.reason}`);
  const afterBrainState = merged.state;

  // 3) Turn-0 @D0 check (via real production compiler — default first-turn picks ONLY Card 1)
  const turn0Compass = compileAdvisoryCompass(afterBrainState);
  assert.equal(turn0Compass.selectedSparkIds.length, 1, "Turn-0 default selection picks Card 1 only");
  assert.equal(
    turn0Compass.d0Text.includes(STAGE1_DRAFT_SECRET_SENTINEL),
    false,
    "Stage 1 draft must NEVER leak into Turn-0 @D0"
  );
  // Card 1's concrete move AND replaceable-carrier character_stance both survive into Turn-0 @D0
  assert.ok(turn0Compass.d0Text.includes("剪枝剪"), "Card 1 concrete opening move reaches Turn-0 @D0");
  assert.ok(
    turn0Compass.d0Text.includes("安静兴致") && turn0Compass.d0Text.includes("绝不强留推销"),
    "Replaceable-carrier interest in character_stance reaches Turn-0 @D0 without needing Card 2 on Turn 0"
  );
  // Card 2 (giving-up branch) stays cleanly off Turn-0 Card 1
  assert.equal(
    turn0Compass.d0Text.includes("抵两块零头"),
    false,
    "Secondary branch spark must stay out of Turn-0 Card 1 so Slot 1 is not stuffed"
  );

  const sp1Id = afterBrainState.macro.sparks[0].id;
  const sp2Id = afterBrainState.macro.sparks[1].id;

  // 4) Player Path A: Willing to save the plant -> Card 1 consumed cleanly
  const pathA = applySyncResult(
    clonePlain(afterBrainState),
    {
      in_world_time: "午后三点四十",
      fact_line: "许言说屋里窗户朝东、愿意试着救活这盆绿萝，林知秋笑着替绿萝剪去烂根换上透气陶盆。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["许言", "林知秋"],
      fact_holders: ["许言", "林知秋"],
      consumed_spark_ids: [sp1Id],
      expired_spark_ids: [sp2Id],
      clock_ticks: [],
      improv_seed: "",
      intensity: "calm",
      tension_mood: "neutral",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
      player_stance: "investing",
    },
    4,
    0,
    5,
    { playerName: "许言" }
  ).state;
  assert.equal(
    pathA.macro.sparks.filter((s) => s.status === "available").length,
    0,
    "Path A cleanly consumes SP1 and expires obsolete give-up branch SP2"
  );

  // 5) Player Path B: About to give up on old plant & pick a new one -> Sync picks SP2
  const pathB = applySyncResult(
    clonePlain(afterBrainState),
    {
      in_world_time: "午后三点四十",
      fact_line: "许言摆手说自己平时太忙懒得折腾烂根，转去耐阴架边挑省心的新盆栽。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["许言", "林知秋"],
      fact_holders: ["许言", "林知秋"],
      consumed_spark_ids: [sp1Id],
      expired_spark_ids: [],
      clock_ticks: [],
      improv_seed: "",
      intensity: "calm",
      tension_mood: "neutral",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [sp2Id],
      brief_for_brain: "",
      player_stance: "investing",
    },
    4,
    0,
    5,
    { playerName: "许言" }
  ).state;
  const pathBCompass = compileAdvisoryCompass(pathB);
  assert.deepEqual(pathBCompass.selectedSparkIds, [sp2Id]);
  assert.ok(
    pathBCompass.d0Text.includes("抵两块零头"),
    "Path B cleanly activates secondary spark SP2 after player pivots to giving up"
  );

  // 6) Player Path C: Player buys a pot and takes the old plant home directly -> all sparks retired, calm baseline stays
  const pathC = applySyncResult(
    clonePlain(afterBrainState),
    {
      in_world_time: "午后三点四十五",
      fact_line: "许言选了一盆虎皮兰结账，仍拎回自己那盆发黄小绿萝道谢离开，林知秋在纸袋边随手写了两行控水提醒。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["许言", "林知秋"],
      fact_holders: ["许言", "林知秋"],
      consumed_spark_ids: [sp1Id],
      expired_spark_ids: [sp2Id],
      clock_ticks: [],
      improv_seed: "",
      intensity: "calm",
      tension_mood: "aftermath",
      scene_shifted: true,
      next_stage_mode: "decelerate",
      d0_pick_ids: [],
      brief_for_brain: "",
      player_stance: "withdrawing",
    },
    4,
    0,
    5,
    { playerName: "许言" }
  ).state;
  const pathCCompass = compileAdvisoryCompass(pathC);
  assert.equal(pathCCompass.selectedSparkIds.length, 0, "Path C leaves zero lingering sparks after clean exit");
  assert.ok(
    pathCCompass.d0Text.includes("林知秋待新邻居随和利落"),
    "Path C preserves calm cross-scene relation baseline without forcing retention"
  );
});

test("offline conduction · BRAIN-13-EVERYDAY (放映周结束): clean-stop settles CLK_SCREENING_WEEK cleanly with empty-box `- 暂无新切口` and zero fabricated conflict", () => {
  const c13 = getCaseSnapshot("BRAIN-13-EVERYDAY");
  const baseState = clonePlain(c13.snapshot.state!);

  const mockCleanStopOutput = [
    "【第一阶段创作草稿 · 放映周自然收官】",
    "体验判断：三天露天放映周已全数收清，CLK_SCREENING_WEEK 满格落定。此刻属于「鲜活的日常余韵」，不必生造设备丢失、突发委托或强推表白，选择「收 / 缓」：结清排期时钟，不往卡片盒塞新事件，把安静吹风与自在散场留给正文当下。",
    "",
    "===【导演便签】===",
    "卷名：夏夜露天场",
    "潮汐：退潮余波",
    "当前主调：三天露天放映周顺利落幕，晚风里只留轻松收尾的夏夜余韵。",
    "永久锚点：夏季露天老电影放映周三晚全数顺利收官，孟舟与白露默契收清器材后在走廊吹风小憩。",
    "",
    "===【后台底牌与后手】===",
    "[沿用]",
    "- [态势时钟] CLK_SCREENING_WEEK｜夏季露天放映周三晚排期｜类型：客观期限｜3/3｜已结算｜条件：每完成一晚露天放映推进1格｜溢出：三晚放映全部顺利收官",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：院子静了下来，夏夜凉风穿堂，两人松弛自在地喝完手头苏打水，聊两句或各自回家都极自然。",
    "关系与分寸：白露与孟舟已是配合顺手、说话实诚的熟人，彼此留着舒适自在的成年人边界，不客套也不强留。",
    "- 暂无新切口",
  ].join("\n");

  const payload = parseBrainProseOutput(mockCleanStopOutput);
  assert.ok(payload, "Production parser must parse clean-stop output with `- 暂无新切口`");
  assert.equal(payload.sparks?.length ?? 0, 0, "`- 暂无新切口` must yield 0 sparks");
  assert.equal(
    payload.parse_diagnostics?.explicitEmptyBox,
    true,
    "`- 暂无新切口` must be recognized as explicitEmptyBox"
  );
  assert.equal(payload.hard_ledger_updates?.length ?? 0, 0, "Everyday wrap-up must not invent hard ledgers");
  assert.equal(
    payload.clock_updates?.find((c) => c.id === "CLK_SCREENING_WEEK")?.status,
    "resolved",
    "CLK_SCREENING_WEEK update must parse as resolved"
  );

  const merged = mergeBrainPayload(baseState, payload, 28, false);
  assert.equal(merged.accepted, true, `mergeBrainPayload failed: ${merged.reason}`);
  const activeScreeningClock = merged.state.macro.clocks.find(
    (c) => c.id === "CLK_SCREENING_WEEK" && c.status !== "resolved"
  );
  assert.equal(activeScreeningClock, undefined, "CLK_SCREENING_WEEK must no longer be active/ready after settlement");
  assert.equal(merged.state.macro.intentionalEmptyBox, true, "Clean-stop must mark intentionalEmptyBox=true");
  assert.equal(
    merged.state.macro.sparks.filter((s) => s.status === "available").length,
    0,
    "Active spark box should be cleanly empty (only historical consumed sparks may remain)"
  );

  const d0 = compileAdvisoryCompass(merged.state);
  assert.equal(d0.selectedSparkIds.length, 0);
  assert.equal(d0.d0Text.includes("第一阶段创作草稿"), false, "Stage 1 draft must never leak to @D0");
  assert.ok(d0.d0Text.includes("晚风") || d0.d0Text.includes("凉风"), "Calm aftermath direction reaches @D0");
});

test("offline conduction · BRAIN-10-SETTLED (灵矿平账): settles CLK_QUOTA without resurrecting resolved HL_MINE_QUOTA or turning bureaucracy into cozy daily template", () => {
  const c10 = getCaseSnapshot("BRAIN-10-SETTLED");
  const baseState = clonePlain(c10.snapshot.state!);

  const mockPostSettlementOutput = [
    "【第一阶段创作草稿 · 灵矿平账后务实收尾】",
    "体验判断：午时配额已足额落印，HL_MINE_QUOTA 已结案。既不凭空倒填新矿难，也不把外务堂执事写成温情谈心模板。此刻属于「可换载体的务实收尾」：沈执事按宗门体面结清客卿酬劳，顺手交回修缮款补登底册副本——玩家既可直接拿酬劳回客院歇着，也可借底册上拖欠旧账的签押顺势再探外务堂积弊（仅作低压力敞开门，不抢戏也不强留）。",
    "",
    "===【导演便签】===",
    "卷名：青崖暗账",
    "潮汐：退潮余波",
    "当前主调：午时配额既已平账落印，外务堂檐下按体面了结酬劳与账册交接，去留皆由陈墨自决。",
    "永久锚点：陈墨协助沈执事赎回质押原矿并平定季末配额，丹阁与巡察队核验无虞后散场。",
    "",
    "===【后台底牌与后手】===",
    "①【题材底色与红线】：仙侠宗门外务与务实人情权衡，本轮危机已实打实结清，严禁强行翻旧账或空降突发灾难。",
    "②【远景主轴与长期关系】：陈墨经此一役在外务堂与东坑两头立住务实可靠的客卿口碑，后续继续深查外务旧欠或抽身转向全凭玩家意愿。",
    "③【当前中观一幕与选定局面】：季末配额一幕收官结算，体面兑现客卿酬劳与补登底册收尾，留出自然喘息与可选余波接口。",
    "④【各方力场、热账与演化条件】：沈执事松了最大一口气，按外务规矩兑现客卿酬劳并希望就此稳住体面；老赵已先回东坑，对陈墨与外务堂补登修缮款留着实在人情；周长老与陆明各按公事收队离席。",
    "⑤【休眠闲笔仓】：- 外务堂补登的通风阵修缮欠款旧据：账面虽已补平，但早年经手拖欠的签押仍留在库档里，若玩家日后有意追问才浮现，否则静置无妨。",
    "- [态势时钟] CLK_QUOTA｜季末配额落印时限｜类型：客观期限｜4/4｜已结算｜条件：每跨越一个明确时段推进1格｜溢出：季末配额已足额落印平账",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：午后外务堂檐下风尘渐歇，议事紧绷尽散，公事办妥后的务实松快里带着几分宗门体面。",
    "关系与分寸：沈执事对陈墨多了实打实的敬重与客卿礼数，说话仍守着外务管事的稳妥体面，既不越界套近乎也不再处处设防。",
    "世界重力：",
    "1. 沈执事令随侍端来封好火漆的客卿灵石匣，顺手把补登完印的修缮款抄件并放案角，笑称这趟外务堂承了陈客卿一个实情，请陈墨自便回客院歇息，若对东坑后续支应还有什么交代，此刻捎句话即可。｜适用时机：两人在外务堂檐下道别或交接酬劳时｜角色当下态度：沈执事公事了结后神情舒展却仍重体面——既真心想把客卿酬劳与人情落到实处，也准备干脆送客不耽误对方歇息；若陈墨主动问起旧欠来由，他会按实情斟酌答上几句，绝不强行挽留",
  ].join("\n");

  const payload = parseBrainProseOutput(mockPostSettlementOutput);
  assert.ok(payload, "Production parser must parse BRAIN-10-SETTLED aftermath output");
  assert.equal(payload.sparks?.length, 1);
  assert.equal(
    payload.clock_updates?.find((c) => c.id === "CLK_QUOTA")?.status,
    "resolved",
    "CLK_QUOTA update must parse as resolved"
  );

  const merged = mergeBrainPayload(baseState, payload, 50, false);
  assert.equal(merged.accepted, true, `mergeBrainPayload failed: ${merged.reason}`);

  const activeQuotaClock = merged.state.macro.clocks.find(
    (c) => c.id === "CLK_QUOTA" && c.status !== "resolved"
  );
  assert.equal(activeQuotaClock, undefined, "CLK_QUOTA must no longer remain active/ready after settlement");

  const resolvedLedger = (merged.state.macro.hardLedgers || []).find(
    (h) => h.id === "HL_MINE_QUOTA"
  );
  assert.equal(resolvedLedger?.status, "resolved", "Resolved HL_MINE_QUOTA must stay resolved and NOT resurrect");

  const d0 = compileAdvisoryCompass(merged.state);
  assert.equal(d0.selectedSparkIds.length, 1);
  assert.equal(d0.d0Text.includes("第一阶段创作草稿"), false, "Stage 1 draft must not leak to @D0");
  assert.ok(d0.d0Text.includes("客卿灵石匣"), "Grounded pragmatic settlement beat reaches @D0");
  assert.equal(
    d0.d0Text.includes("硬底账") || d0.d0Text.includes("未见实利或退路前"),
    false,
    "Resolved bargaining barrier must not leak back into post-settlement @D0"
  );
});
