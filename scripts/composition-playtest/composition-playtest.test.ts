import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  BRAIN_PROTOCOL_DELIMITERS as BASE_DELIMITERS,
  BRAIN_SYSTEM_REPLACE_END_ANCHOR as BASE_END_ANCHOR,
  BRAIN_SYSTEM_REPLACE_START_ANCHOR as BASE_START_ANCHOR,
  BRAIN_USER_TAIL_ANCHOR as BASE_USER_TAIL_ANCHOR,
} from "../brain-playtest/candidate.ts";
import { buildChoicePlaytestBundle } from "../choice-playtest/build-choice-playtest.mjs";
import { CHOICE_CANDIDATE_SPEC, CHOICE_VARIANT_ID } from "../choice-playtest/candidate.ts";
import { loadTransformedChoiceRuntime } from "../choice-playtest/transforms.mjs";
import { buildCompositionPlaytestBundle } from "./build-composition-playtest.mjs";
import {
  BRAIN_PROTOCOL_DELIMITERS,
  BRAIN_SYSTEM_REPLACE_END_ANCHOR,
  BRAIN_SYSTEM_REPLACE_START_ANCHOR,
  BRAIN_USER_TAIL_ANCHOR,
  COMPOSITION_CANDIDATE_SPEC,
  COMPOSITION_VARIANT_ID,
  transformBrainPromptPairForComposition,
} from "./candidate.ts";
import {
  LIVE_SCENE_MODE_VALUE,
  LIVE_SCENE_REASON_CODE,
  PROD_PROMPTS,
  REPO_ROOT,
  loadTransformedCompositionRuntime,
  transformPromptsSourceForComposition,
} from "./transforms.mjs";

const FORBIDDEN_CASE_TERMS = [
  "戏班",
  "假腿",
  "唐颂",
  "靛蓝",
  "检疫章",
  "乔姐",
  "腌萝卜",
  "七号弯",
  "老许",
  "铜罗盘",
  "周明川",
  "潮汐钟",
  "灵矿",
  "绿植铺",
  "许明岚",
  "陈砚",
  "柴油发电机",
  "菜场冷库",
  "老魏",
  "沈昭",
  "严伯",
  "林屿",
  "老冯修车棚",
  "辐条扳手",
  "气门嘴",
  "二八杠",
  "修复展",
  "周叙",
  "桂花乌龙",
  "练刀",
  "批注经书",
  "虚天殿",
  "韩立",
];

function makeBikeShopBrainProseOutput(): string {
  return [
    "【第一阶段创作草稿】",
    "周六下午南街老冯修车棚，林屿只想借台修车架学着调正蹭闸的旧二八杠后轮。沈昭正给快递三轮换线、手沾黄油，先让林屿照着粉笔印自己拧了两扣，结果锈死的辐条把车圈拉出了纵向蛋形跳动，高速空转带着一阵嗡嗡闷颤。",
    "沈昭擦净手过来，没劝人换新铝合金圈，而是蹲下用指甲壳抵着车叉摸出高点，先松两边两扣卸掉应力再从气门嘴反收；斜对面榕树下原本正要倒茶根的退役质检员严伯听见那声闷颤收成顺风，脚步一顿，隔着巷道哼了半句「还晓得先卸应力，没一上来就劝人换整圈」，搁下茶缸挑眉看后手。",
    "沈昭耳根一动，却故意把最后两根最难拿捏的辐条留着，把 14 号辐条扳手递回给林屿：高点已卸平，最后半毫米由林屿亲自收，拧正了轮子停下时气门嘴会沉到正下方。这里停在玩家动手之前——若林屿换主意直接花钱换新铝合金圈，严伯摇头转身回茶摊、这桩救旧圈碰面的巧合诚实作废，沈昭照常按工时换轮，把拆下的旧圈留进筐里自己练手；若林屿亲自调正或抢先调完，则各自长出后续。",
    "",
    "===【导演便签】===",
    "卷名：南街车棚午后",
    "潮汐：蓄水铺垫",
    "当前主调：旧钢圈调偏正停在最后半毫米，巷对面的老质检员刚丢下挑眉半句，接下来怎么拧、修还是换全看眼前这一手。",
    "永久锚点：沈昭当着巷口老质检员的面给旧钢圈先卸应力，留最后两根辐条由林屿亲自收平。",
    "",
    "===【后台底牌与后手】===",
    "①【题材底色与红线】：老城手艺日常与轻巧切磋，守住普通人时间、手艺成本与不强凑冲突的节奏。",
    "②【远景主轴与长期关系】：沈昭独撑老铺子后，靠真手艺逐步走出“只会换整件”的街坊偏见；与林屿维持爽快互信的邻里熟客分寸。",
    "③【当前中观一幕与选定局面】：围绕林屿学调二八杠后圈展开；借「先卸应力」让严伯无意间改观，同时把最后半毫米的实操乐趣留给林屿。若林屿改为直接换新铝合金后轮，严伯转身回茶摊，借救旧圈搭话的契机作废，但沈昭对修复展报名的犹豫与严伯平时在巷口喝茶的处境仍成立。",
    "④【各方力场、热账与演化条件】：沈昭（私下动因：PRIVATE_MOTIVE_FORM_DOUBT 工作台扳手盒底压着明天下午截止的旧车修复展报名表，折起一半还没敢交，担心被老行家挑刺；主观推测：PRIVATE_GUESS_YANBO_CRITIQUE 以为严伯一向看不起年轻技师，刚那半句说不定正等着抓她收尾翻车；已确认知情：亲耳听见严伯隔巷点出“先卸应力”）；严伯（昔日国营单车厂编圈质检员，平时嫌年轻人只会换整件，方才亲耳听见闷颤转顺风才停步观望，并不知道沈昭藏了报名表）。",
    "⑤【休眠闲笔仓】：- 扳手盒底的修复展报名表：明天下午截止，若玩家调完车直接走人且沈昭此役收住手底信心，次日她可能自己展平填表并尝试拆编店里那只民国老钢圈。",
    "- [权限与分寸] 沈昭：NOTE_ONLY_FOR_BRAIN_PERMISSION_ANCHOR 愿把工具架和真手感教给愿意动手的熟客，但绝不把个人参展顾虑甩给刚认识的客人代拿主意",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：午后巷口机油味与树荫风声混在一处，倒架起的后轮刚止住闷颤，最后半毫米还悬在手边，带一点轻快较劲的松弛感。",
    "关系与分寸：沈昭手稳嘴实、肯教真活但不爱替人包办；严伯嘴挑心正，无事绝不主动凑近多嘴。",
    "世界重力：老钢圈辐条易锈死，硬拉单侧会把横向偏摆拉成纵向蛋形跳动，须先对称松扣卸掉应力再反收。",
    "1. 沈昭用指甲壳抵着车叉摸出高点，先松两边两扣卸掉应力，倒架着的后轮嗡嗡闷颤立刻收成顺风声；斜对面榕树下正要倒茶根的严伯脚步一顿，隔巷哼了半句「还晓得先卸应力，没一上来就劝人换整圈」，搁下茶缸挑眉看着这边。沈昭耳根一动，却故意留下最后两根最难拿捏的辐条，把 14 号辐条扳手递回给林屿，指着气门嘴说高点已卸平，最后这半毫米归他收——拧正了停轮时气门嘴会沉到正下方，拧歪了对面大爷准要笑话俩人手潮。｜适用时机：车圈刚卸平高点、巷对面丢来那半句观望的当口｜角色当下态度：手下利落带着不服输的亮色，想看林屿亲手试出那半毫米手感；若林屿嫌麻烦干脆改成换新铝合金后轮，爽快报价装新不劝留，严伯则摇头回茶摊；若林屿本身就是行家顺手一气调圆，愣半拍后笑出声反过来讨教手感。",
    "2. [退路] 轮子试转顺畅停稳后，沈昭顺手抽出一块干抹布抛过来擦油污，下巴朝墙上十块钱的收款码一点，交代骑回巷口顺脚带两下刹车试试脚感，说完便转身回去接着收拾快递三轮。｜适用时机：林屿调完车只想付钱走人或流露收尾之意时｜角色当下态度：爽快利落不留客、不追着掏私事，把这趟修车干脆收在痛快句点。",
  ].join("\n");
}

function makeQuietTeaCleanStopOutput(): string {
  return [
    "【第一阶段创作草稿】",
    "暴雨夜停电，阳台白蜡烛摇着微光，周叙把略浓的头道桂花乌龙推给自己、把第二杯递给玩家，轻声停顿问了一句「你现在还怕苦吗」。两人安静喝完这壶听雨，无需塞进任何神秘字条或旧交易，体面收在各自回房休息的温和句点即可。",
    "",
    "===【导演便签】===",
    "卷名：雨夜停电阳台",
    "潮汐：退潮余波",
    "当前主调：一壶桂花乌龙喝完，雨势渐小，安静收尾各自休息。",
    "",
    "===【后台底牌与后手】===",
    "[沿用]",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：雨棚水声渐缓，阳台烛光安静，重逢的微生疏在热茶里松开了一寸。",
    "关系与分寸：周叙温和克制，记着旧习惯却不越界追问，尊重对方沉默与早睡。",
    "世界重力：",
    "- 暂无新切口",
  ].join("\n");
}

function makePrematureClosureNegativeProbeOutput(): string {
  return [
    "===【导演便签】===",
    "卷名：南街车棚午后",
    "潮汐：退潮余波",
    "当前主调：旧车圈顺利调圆，严伯已经点头答应明天替沈昭把关修复展，两人顺手了结各自散场。",
    "",
    "===【后台底牌与后手】===",
    "[沿用]",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：PREMATURE_SEAL_OUTSIDE_CARD 旧钢圈已经顺利调圆收工，严伯也已松口答应明天指导参赛，整桩事顺手了结。",
    "关系与分寸：沈昭手稳嘴实，肯教真活。",
    "世界重力：",
    "1. 沈昭把 14 号辐条扳手递回给林屿，留最后半毫米让他自己收。｜适用时机：高点刚卸平时｜角色当下态度：利落松弛，把最后一手留给林屿。",
  ].join("\n");
}

function makeSharedProbeCtx(latestUserText = "我推着那辆后轮蹭闸的老二八杠进了修车棚。") {
  return {
    chatId: "composition_parity_chat",
    charName: "沈昭",
    charHash: "composition_parity_hash",
    userName: "林屿",
    chatBindingKey: "composition_parity_hash::composition_parity_chat",
    totalFloors: 8,
    lastIsUser: false,
    assistantTurnCount: 4,
    isBlankOrMinimalCard: false,
    charCardBio: "老冯修车棚年轻女技师，手稳嘴实。",
    activeWorldbookLore: "",
    activeWorldbookKeys: [],
    worldbookCatalogText: "",
    worldbookCatalogCount: 0,
    rawWorldbookEntries: [],
    controllerActiveTitles: [],
    mvuSnapshot: "",
    mvuSourceFloor: 0,
    recentTurns: [
      {
        floor: 7,
        role: "user",
        proseExcerpt: "我照着粉笔印拧了两下，轮子不蹭闸了，可一转快就嗡嗡发颤。",
        summary: "",
        rawLength: 29,
        swipeId: 0,
      },
      {
        floor: 8,
        role: "assistant",
        proseExcerpt: "沈昭擦了擦手上的黄油走过来，蹲到车架旁听那阵低沉的嗡嗡声。",
        summary: "",
        rawLength: 30,
        swipeId: 0,
      },
    ],
    historicalSummaries: [],
    latestAssistantTurn: {
      floor: 8,
      role: "assistant",
      proseExcerpt: "沈昭擦了擦手上的黄油走过来，蹲到车架旁听那阵低沉的嗡嗡声。",
      summary: "",
      rawLength: 30,
      swipeId: 0,
    },
    latestUserText,
    recentScanText: "沈昭擦了擦手上的黄油走过来，蹲到车架旁听那阵低沉的嗡嗡声。",
    lastFloor: 8,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  };
}

test("anchor parity, fail-loudly guards, prompt length restraint, and zero case/overfit terms", () => {
  assert.equal(BRAIN_SYSTEM_REPLACE_START_ANCHOR, BASE_START_ANCHOR);
  assert.equal(BRAIN_SYSTEM_REPLACE_END_ANCHOR, BASE_END_ANCHOR);
  assert.equal(BRAIN_USER_TAIL_ANCHOR, BASE_USER_TAIL_ANCHOR);
  assert.deepEqual(BRAIN_PROTOCOL_DELIMITERS, BASE_DELIMITERS);

  // Zero case words or overfit tropes
  const promptText = `${COMPOSITION_CANDIDATE_SPEC.systemBlock}\n${COMPOSITION_CANDIDATE_SPEC.userTailReplacement}`;
  for (const term of FORBIDDEN_CASE_TERMS) {
    assert.equal(
      promptText.includes(term),
      false,
      `Brain 创作提示不得夹带案例词 "${term}"`
    );
  }

  // Prompt restraint check: should stay lean vs v5-choice (no second notebook / questionnaire bloat)
  const choiceLen =
    CHOICE_CANDIDATE_SPEC.systemBlock.length + CHOICE_CANDIDATE_SPEC.userTailReplacement.length;
  const compLen =
    COMPOSITION_CANDIDATE_SPEC.systemBlock.length +
    COMPOSITION_CANDIDATE_SPEC.userTailReplacement.length;
  assert.ok(
    compLen - choiceLen <= 600,
    `v5-composition 提示词增量过大（choice=${choiceLen}, composition=${compLen}, delta=${compLen - choiceLen}）`
  );

  const validBaseline = {
    systemPrompt: `前缀准则\n\n${BRAIN_SYSTEM_REPLACE_START_ANCHOR}\n旧手记\n${BRAIN_SYSTEM_REPLACE_END_ANCHOR}\n===【后台底牌与后手】===\n===【当期台前风向与引子】===`,
    userPrompt: `故事材料\n${BRAIN_USER_TAIL_ANCHOR}`,
  };

  // Invalid variant ID fails loudly
  assert.throws(
    () => transformBrainPromptPairForComposition(validBaseline, "v5-choice"),
    /未知的 Brain 候选变体 ID/
  );
  // Missing start anchor fails loudly
  assert.throws(
    () =>
      transformBrainPromptPairForComposition({
        ...validBaseline,
        systemPrompt: validBaseline.systemPrompt.replace(BRAIN_SYSTEM_REPLACE_START_ANCHOR, "MISSING"),
      }),
    /起始锚点必须恰好命中 1 次，实际命中 0 次/
  );
  // Duplicate end anchor fails loudly
  assert.throws(
    () =>
      transformBrainPromptPairForComposition({
        ...validBaseline,
        systemPrompt: `${validBaseline.systemPrompt}\n${BRAIN_SYSTEM_REPLACE_END_ANCHOR}`,
      }),
    /结束锚点.*实际命中 2 次/
  );
  // Non-tail user anchor fails loudly
  assert.throws(
    () =>
      transformBrainPromptPairForComposition({
        ...validBaseline,
        userPrompt: `${validBaseline.userPrompt}\n尾巴多出文字`,
      }),
    /未位于末尾/
  );

  // Missing Sync or Brain wrapper anchor in prompts.ts source fails loudly
  const promptsSrc = fs.readFileSync(PROD_PROMPTS, "utf8");
  assert.throws(
    () =>
      transformPromptsSourceForComposition(
        promptsSrc.replace("next_stage_mode 互斥五选一", "已改动"),
        "../scripts/composition-playtest/candidate.ts"
      ),
    /prompts:sync_routing_heading/
  );
});

test("real dual builds (v5-choice control vs v5-composition candidate): out-of-repo guard, purity, 4 Brain modes, and non-target parity", async () => {
  const insideRepoPath = path.join(REPO_ROOT, "tmp-forbidden-composition-bundle.json");
  await assert.rejects(
    () => buildCompositionPlaytestBundle({ outPath: insideRepoPath }),
    /拒绝把实验构建产物写入仓库目录内/
  );
  assert.equal(fs.existsSync(insideRepoPath), false);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "nde-composition-playtest-test-"));
  try {
    const controlDirectOut = path.join(tempDir, "control-choice-direct.json");
    const controlViaWrapperOut = path.join(tempDir, "control-choice-via-wrapper.json");
    const candidateOut = path.join(tempDir, "candidate-composition-live.json");

    // Control MUST be `choice-playtest --mode=candidate` (v5-choice + live_scene), NOT older v5-timing
    const controlReport = await buildChoicePlaytestBundle({
      mode: "candidate",
      outPath: controlDirectOut,
    });
    const controlWrapperReport = await buildCompositionPlaytestBundle({
      mode: "control",
      outPath: controlViaWrapperOut,
    });
    const candidateReport = await buildCompositionPlaytestBundle({
      mode: "candidate",
      outPath: candidateOut,
    });

    // Wrapper --mode=control must produce byte-identical JSON to `choice-playtest --mode=candidate`
    assert.equal(controlWrapperReport.brainVariant, CHOICE_VARIANT_ID);
    assert.equal(controlWrapperReport.sha256, controlReport.sha256);

    assert.equal(candidateReport.brainVariant, COMPOSITION_VARIANT_ID);
    const production = (inputs: string[]) => inputs.filter(mod => mod.startsWith("nde-v5/")).sort();
    assert.deepEqual(production(candidateReport.bundledInputs), production(controlReport.bundledInputs));
    assert.ok(candidateReport.bundledInputs.includes("nde-v5/late-brain.ts"));
    assert.ok(candidateReport.bundledInputs.includes("scripts/composition-playtest/candidate.ts"));
    assert.equal(
      candidateReport.bundledInputs.some((p: string) => p.includes("choice-playtest") || p.includes("brain-playtest")),
      false,
      "新候选浏览器包不应混入旧变体 candidate.ts"
    );

    const controlJson = JSON.parse(fs.readFileSync(controlDirectOut, "utf8"));
    const candidateJson = JSON.parse(fs.readFileSync(candidateOut, "utf8"));

    assert.equal(controlJson.enabled, false);
    assert.equal(candidateJson.enabled, false);
    assert.notEqual(controlJson.id, candidateJson.id);
    assert.notEqual(controlJson.name, candidateJson.name);
    assert.notEqual(controlReport.sha256, candidateReport.sha256);

    // Zero case words leaked into compiled browser JS
    for (const term of FORBIDDEN_CASE_TERMS) {
      assert.equal(
        candidateJson.content.includes(term),
        false,
        `浏览器产物不应含案例词 "${term}"`
      );
    }

    // Sync prompt fingerprint must be 100% identical; all 4 Brain paths must differ
    const candFp = candidateReport.promptFingerprints as Record<string, string>;
    const ctrlFp = controlReport.promptFingerprints as Record<string, string>;
    assert.equal(candFp.sync, ctrlFp.sync);
    for (const key of ["init", "init+rejected", "tick", "tick+rejected"] as const) {
      assert.notEqual(
        candFp[key],
        ctrlFp[key],
        `Brain ${key} 应与 v5-choice 对照版不同`
      );
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("100% Sync, live_scene, funnel, and @D0 firewall parity against v5-choice control", async () => {
  const [compRt, controlRt]: [Record<string, any>, Record<string, any>] = await Promise.all([
    loadTransformedCompositionRuntime(),
    loadTransformedChoiceRuntime(),
  ]);

  const rawBrain = makeBikeShopBrainProseOutput();
  const cParsed = compRt.parseBrainProseOutput(rawBrain);
  const bParsed = controlRt.parseBrainProseOutput(rawBrain);
  assert.ok(cParsed);
  assert.equal(JSON.stringify(cParsed), JSON.stringify(bParsed));

  const cState0 = compRt.mergeBrainPayload(
    compRt.createDefaultState("parity_chat"),
    cParsed,
    8,
    true
  ).state;
  const bState0 = controlRt.mergeBrainPayload(
    controlRt.createDefaultState("parity_chat"),
    bParsed,
    8,
    true
  ).state;

  const [sp1, sp2] = cState0.macro.sparks.map((s: { id: string }) => s.id);
  const ctx = makeSharedProbeCtx();
  assert.equal(
    JSON.stringify(compRt.buildSyncPrompt(ctx, cState0, { d0PressureMode: "auto" })),
    JSON.stringify(controlRt.buildSyncPrompt(ctx, bState0, { d0PressureMode: "auto" }))
  );
  const cD0Turn0 = compRt.compileAdvisoryCompass(cState0, { d0PressureMode: "auto" });
  const bD0Turn0 = controlRt.compileAdvisoryCompass(bState0, { d0PressureMode: "auto" });
  assert.equal(cD0Turn0.d0Text, bD0Turn0.d0Text);
  assert.deepEqual(Array.from(cD0Turn0.selectedSparkIds), Array.from(bD0Turn0.selectedSparkIds));

  // Sync live_scene parity
  const rawSync = {
    fact_line: "林屿决定不自己调旧钢圈，改让沈昭直接更换一只新的铝合金后轮。",
    consumed_spark_ids: [sp1],
    next_stage_mode: LIVE_SCENE_MODE_VALUE,
    d0_pick_ids: [],
    d0_pressure: "subtle",
  };

  const cSanitized = compRt.validateAndSanitizeSyncResult(rawSync, { knownSparkIds: [sp1, sp2] });
  const bSanitized = controlRt.validateAndSanitizeSyncResult(rawSync, { knownSparkIds: [sp1, sp2] });
  assert.equal(cSanitized.ok, true);
  assert.equal(JSON.stringify(cSanitized), JSON.stringify(bSanitized));

  const cState1 = compRt.applySyncResult(cState0, cSanitized.value, 10, 0, 4).state;
  const bState1 = controlRt.applySyncResult(bState0, bSanitized.value, 10, 0, 4).state;
  assert.equal(cState1.micro.nextD0Action, "keep_blank");
  assert.equal(cState1.micro.nextD0ReasonCode, LIVE_SCENE_REASON_CODE);
  const cD0Live = compRt.compileAdvisoryCompass(cState1, { d0PressureMode: "auto" });
  const bD0Live = controlRt.compileAdvisoryCompass(bState1, { d0PressureMode: "auto" });
  assert.equal(cD0Live.stageMode, LIVE_SCENE_MODE_VALUE);
  assert.equal(cD0Live.d0Text, bD0Live.d0Text);
  assert.deepEqual(Array.from(cD0Live.selectedSparkIds), Array.from(bD0Live.selectedSparkIds));
});

test("offline conduction trace (bike wheel truing + redirect + quiet clean-stop + premature-closure negative probe)", async () => {
  const compRt: Record<string, any> = await loadTransformedCompositionRuntime();

  // 1) Parse & merge sanitized original bike-shop Brain response
  const parsed = compRt.parseBrainProseOutput(makeBikeShopBrainProseOutput());
  assert.ok(parsed);
  assert.equal(parsed.sparks.length, 2);
  assert.equal(parsed.sparks[1].is_safe_exit, true);

  const merged = compRt.mergeBrainPayload(
    compRt.createDefaultState("bike_shop_trace"),
    parsed,
    8,
    true
  );
  assert.equal(merged.accepted, true);
  const stateTurn0 = merged.state;
  const [spMain, spExit] = stateTurn0.macro.sparks.map((s: { id: string }) => s.id);

  // Backstage private motives, NPC guess, and [权限与分寸] are persisted in backstage/macro state
  assert.ok(stateTurn0.macro.backstageVault.includes("PRIVATE_MOTIVE_FORM_DOUBT"));
  assert.ok(stateTurn0.macro.backstageVault.includes("PRIVATE_GUESS_YANBO_CRITIQUE"));
  assert.equal(stateTurn0.macro.relationNotes.length, 1);
  assert.ok(stateTurn0.macro.relationNotes[0].note.includes("NOTE_ONLY_FOR_BRAIN_PERMISSION_ANCHOR"));

  // Turn-0 @D0 compilation: single-card guard + public delta + open ending + zero leak
  const d0Turn0 = compRt.compileAdvisoryCompass(stateTurn0, { d0PressureMode: "auto" });
  assert.equal(d0Turn0.stageMode, "auto");
  assert.deepEqual(Array.from(d0Turn0.selectedSparkIds), [spMain]);
  assert.ok(d0Turn0.d0Text.includes("先松两边两扣卸掉应力"));
  assert.ok(d0Turn0.d0Text.includes("还晓得先卸应力"));
  assert.ok(d0Turn0.d0Text.includes("最后这半毫米归他收"));
  assert.ok(d0Turn0.d0Text.includes("气门嘴"));
  assert.ok(d0Turn0.d0Text.includes("沈昭手稳嘴实、肯教真活但不爱替人包办"));
  assert.ok(d0Turn0.d0Text.includes("纵向蛋形跳动"));
  // Neither card nor macro framing prematurely seals the outcome
  assert.equal(d0Turn0.d0Text.includes("已报名"), false);
  assert.equal(d0Turn0.d0Text.includes("已答应指导"), false);
  assert.equal(d0Turn0.d0Text.includes("已调好收工"), false);
  // Firewall strictly blocks backstage secrets & guesses; [权限与分寸] stays out of @D0
  assert.equal(d0Turn0.d0Text.includes("PRIVATE_MOTIVE_FORM_DOUBT"), false);
  assert.equal(d0Turn0.d0Text.includes("PRIVATE_GUESS_YANBO_CRITIQUE"), false);
  assert.equal(d0Turn0.d0Text.includes("NOTE_ONLY_FOR_BRAIN_PERMISSION_ANCHOR"), false);
  assert.equal(d0Turn0.d0Text.includes("修复展报名表"), false);
  // Slot-2 [退路] stays unshown on Turn-0
  const slot2Turn0 = stateTurn0.macro.sparks.find((s: { id: string }) => s.id === spExit);
  assert.equal(slot2Turn0.isSafeExit, true);
  assert.equal(slot2Turn0.shownCount, 0);

  // 2) Player switches approach ("算了帮我直接换个新的铝合金后轮吧") -> Sync routes live_scene & consumes Slot-1
  const stateShown = compRt.incrementShownSparks(stateTurn0, Array.from(d0Turn0.selectedSparkIds), 9);
  const redirectSync = compRt.validateAndSanitizeSyncResult(
    {
      fact_line: "林屿放弃自己调旧钢圈，改让沈昭直接更换新铝合金后轮；严伯见状摇头转身回茶摊。",
      consumed_spark_ids: [spMain],
      next_stage_mode: LIVE_SCENE_MODE_VALUE,
      d0_pick_ids: [],
      d0_pressure: "subtle",
    },
    { knownSparkIds: [spMain, spExit] }
  );
  assert.equal(redirectSync.ok, true);
  const stateAfterRedirect = compRt.applySyncResult(stateShown, redirectSync.value, 10, 0, 4).state;
  const d0AfterRedirect = compRt.compileAdvisoryCompass(stateAfterRedirect, { d0PressureMode: "auto" });
  assert.equal(d0AfterRedirect.stageMode, LIVE_SCENE_MODE_VALUE);
  assert.deepEqual(Array.from(d0AfterRedirect.selectedSparkIds), []);
  // Old consumed spark never re-enters @D0
  assert.equal(d0AfterRedirect.d0Text.includes("最后这半毫米归他收"), false);
  // Cross-scene relationship baseline remains intact even after old card expires
  assert.ok(d0AfterRedirect.d0Text.includes("沈昭手稳嘴实、肯教真活但不爱替人包办"));
  // Slot-2 [退路] was never burned
  const slot2AfterRedirect = stateAfterRedirect.macro.sparks.find((s: { id: string }) => s.id === spExit);
  assert.equal(slot2AfterRedirect.shownCount, 0);

  // 3) Quiet heart-to-heart / clean-stop (- 暂无新切口) works cleanly without fabricating conflict
  const quietParsed = compRt.parseBrainProseOutput(makeQuietTeaCleanStopOutput());
  assert.ok(quietParsed);
  assert.equal(quietParsed.sparks.length, 0);
  const quietState = compRt.mergeBrainPayload(stateAfterRedirect, quietParsed, 14, true).state;
  assert.equal(quietState.macro.intentionalEmptyBox, true);
  const quietD0 = compRt.compileAdvisoryCompass(quietState, { d0PressureMode: "auto" });
  assert.deepEqual(Array.from(quietD0.selectedSparkIds), []);
  assert.equal(quietD0.d0Text.includes("💡【台前当轮切口"), false);

  // 4) Negative conduction probe: proves compileAdvisoryCompass passes `场域气压` ahead of Slot-1,
  //    confirming why premature closure outside the card must be stopped upstream in Brain Stage 2.
  const sealedParsed = compRt.parseBrainProseOutput(makePrematureClosureNegativeProbeOutput());
  assert.ok(sealedParsed);
  const sealedState = compRt.mergeBrainPayload(
    compRt.createDefaultState("sealed_probe"),
    sealedParsed,
    8,
    true
  ).state;
  const sealedD0 = compRt.compileAdvisoryCompass(sealedState, { d0PressureMode: "auto" });
  const macroIdx = sealedD0.d0Text.indexOf("PREMATURE_SEAL_OUTSIDE_CARD");
  const sparkIdx = sealedD0.d0Text.indexOf("💡【台前当轮切口");
  assert.ok(macroIdx > 0 && sparkIdx > macroIdx, "宏观气压位于台前切口之前，若卡片外提前写死结果会先于首卡抵达正文");
});
