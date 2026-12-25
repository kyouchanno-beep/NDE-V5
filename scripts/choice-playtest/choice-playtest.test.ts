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
import { buildScenePlaytestBundle } from "../scene-playtest/build-scene-playtest.mjs";
import { loadTransformedSceneRuntime } from "../scene-playtest/transforms.mjs";
import { buildChoicePlaytestBundle } from "./build-choice-playtest.mjs";
import {
  BRAIN_PROTOCOL_DELIMITERS,
  BRAIN_SYSTEM_REPLACE_END_ANCHOR,
  BRAIN_SYSTEM_REPLACE_START_ANCHOR,
  BRAIN_USER_TAIL_ANCHOR,
  CHOICE_CANDIDATE_SPEC,
  CHOICE_VARIANT_ID,
  transformBrainPromptPairForChoice,
} from "./candidate.ts";
import {
  LIVE_SCENE_MODE_VALUE,
  LIVE_SCENE_REASON_CODE,
  PROD_PROMPTS,
  REPO_ROOT,
  loadTransformedChoiceRuntime,
  transformPromptsSourceForChoice,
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
];

function makeColdStorageBrainProseOutput(): string {
  return [
    "【第一阶段创作草稿】",
    "凌晨四点半，旧菜场冷库明天停电检修的消息刚落地，老魏放话要包下全部备用位挤走散户。",
    "六轮前压缩机半夜跳闸时，陈砚先替许明岚抢出快化腥的冰鲜黄鱼、宁可自己赔了早市违约金也没收她补的现钱，还当面说「先保容易坏的那边，账慢算」。许明岚当时在场听得清清楚楚。",
    "精明的许明岚没有干等陈砚拿主意，也没去跟老魏拼单：她趁老魏签字前自己押出半个月货款，先把隔壁肉联厂的二手柴油发电机租回来拉到冷库后门，给陈砚按旧价留好不断电的干货位，同时把富余电量高价转租给南排鲜花摊回血，自己攥着总闸钥匙准备扛天亮物业核查。",
    "她已经先干完了自己这一半，但总闸归谁管、花摊负荷会不会拉跳闸、天亮物业查违章接线怎么应付，都还来得及由陈砚回应、插手、改道或直接放手。",
    "",
    "===【导演便签】===",
    "卷名：旧冷库夜班",
    "潮汐：涨潮发酵",
    "当前主调：停电检修前夜，许明岚先垫押金拉来备用发电机并留出旧价货位，顺手埋下总闸与物业核查的新变量。",
    "永久锚点：许明岚记着陈砚先前先抢黄鱼的情分，停电前夜自行垫款租回柴油发电机替两人保住冷库。",
    "",
    "===【后台底牌与后手】===",
    "①【题材底色与红线】：市井小本生意与邻里合作日常，守住资金周转与物业合规现实成本。",
    "②【远景主轴与长期关系】：陈砚与许明岚从纯合租算清账，逐步转向遇事敢互托后背但仍保留各自算盘的实用搭档。",
    "③【当前中观一幕与选定局面】：围绕停电检修日临时供电展开；许明岚已自担风险拉来发电机并转租余电给花摊，若陈砚退租或另找冷链车转运，原货位安排直接作废，她转为自行消化押金与花摊负荷。",
    "④【各方力场、热账与演化条件】：许明岚（私下动因：PRIVATE_MOTIVE_CASHFLOW_CRUNCH 押出半个月货款后手头其实很紧，才急着转租花摊回血；主观推测：PRIVATE_GUESS_LAOWEI_MARGIN 怀疑老魏跟物业早通了气才借检修抬价；已确认知情：F4 现场亲历陈砚先抢黄鱼并退回补偿款）；老魏（尚未得知许明岚已单独租到机子，天亮巡库发现后会另找物业施压）。",
    "⑤【休眠闲笔仓】：- 肉联厂旧电表：底数走字偏快，结账时可能多出零头争议。",
    "- [权限与分寸] 许明岚：NOTE_ONLY_FOR_BRAIN_PERMISSION_ANCHOR 认可陈砚遇事不先算小账，愿先替其垫底保位，但涉及现金流与总闸仍习惯自己攥主动权",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：凌晨冷库后门柴油机低鸣、白气混着淡淡柴油味，急事已先办出一半但天亮前仍藏着负荷与查线的紧绷感。",
    "关系与分寸：许明岚精明利落、认账不拖泥带水，遇大事愿替合租老熟人扛一头，但仍爱自己攥着实权与小算盘，对方若拒绝或另作安排也会爽快认下不死缠。",
    "世界重力：旧冷库停电检修期间私拉临时柴油发电机须在天亮前接受物业安全与负荷核查，违规接线会被当场断闸罚款。",
    "1. 冷库后门已嗡嗡架起一台二手柴油发电机，电工刚收线撤走；许明岚蹲在机箱旁抄电表底数，手里掂着总闸钥匙，把一份手写分摊单夹在铁皮上，告知老魏那头不用理、机子她先垫押金拉来了，干货按旧价保不断电，富余电量已转租给南排鲜花摊回血，天亮前物业查线她来出头顶锅，总闸先由她攥着。｜适用时机：凌晨拉干货进院撞见冷库后门多出临时发电机时｜角色当下态度：利落干脆带着几分自得，既认之前先抢黄鱼的情分也护着自己的现金流算盘；若陈砚想共担押金、拆花摊接线或挑明不愿冒违章风险，当场就事论事接招；若陈砚干脆改道转运或退租，骂两句不早说便爽快松手，自己另算花摊的账。",
    "2. [退路] 院口早点摊刚支起蒸笼，许明岚收好电表本直起身拍掉裤脚灰，指了指冒热气的豆浆摊问要不要先垫一口，库温表半小时后再回头看也来得及。｜适用时机：双方刚碰完头想缓一拍或玩家暂时不想在机箱边细算账时｜角色当下态度：松弛务实，不催表态也不硬扣在现场，把节奏交给当下。",
  ].join("\n");
}

function makeCleanStopBrainProseOutput(): string {
  return [
    "【第一阶段创作草稿】",
    "停电检修已经顺利度过，电费与花摊余电分摊全部结清，两家冷库恢复市电正常运转。眼下并无新的未决冲突，也无需再硬添物业风波，体面收在收工喝茶的平静句点即可。",
    "",
    "===【导演便签】===",
    "卷名：旧冷库夜班",
    "潮汐：退潮余波",
    "当前主调：检修停电顺利收尾，各家恢复市电与正常早市节奏。",
    "",
    "===【后台底牌与后手】===",
    "[沿用]",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：市电恢复后的清晨院子安静下来，各自归位收尾。",
    "关系与分寸：许明岚精明利落、认账不拖泥带水，遇大事愿替合租老熟人扛一头。",
    "世界重力：",
    "- 暂无新切口",
  ].join("\n");
}

function makeSharedProbeCtx(latestUserText = "我拉着干货车进了院。") {
  return {
    chatId: "choice_parity_chat",
    charName: "许明岚",
    charHash: "choice_parity_hash",
    userName: "陈砚",
    chatBindingKey: "choice_parity_hash::choice_parity_chat",
    totalFloors: 10,
    lastIsUser: false,
    assistantTurnCount: 5,
    isBlankOrMinimalCard: false,
    charCardBio: "城东旧菜场冷库二房东兼水产批发货主，精明利落。",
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
        floor: 9,
        role: "user",
        proseExcerpt: "我把昨晚拉回来的干货车停到院口，朝冷库后门走了过去。",
        summary: "",
        rawLength: 25,
        swipeId: 0,
      },
      {
        floor: 10,
        role: "assistant",
        proseExcerpt: "冷库后门传来一阵低沉的柴油机声，电工刚把最后一捆线收进工具包离开。",
        summary: "",
        rawLength: 33,
        swipeId: 0,
      },
    ],
    historicalSummaries: [],
    latestAssistantTurn: {
      floor: 10,
      role: "assistant",
      proseExcerpt: "冷库后门传来一阵低沉的柴油机声，电工刚把最后一捆线收进工具包离开。",
      summary: "",
      rawLength: 33,
      swipeId: 0,
    },
    latestUserText,
    recentScanText: "冷库后门传来一阵低沉的柴油机声，电工刚把最后一捆线收进工具包离开。",
    lastFloor: 10,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  };
}

test("anchor parity, fail-loudly guards, and zero case/overfit terms in v5-choice prompt", () => {
  assert.equal(BRAIN_SYSTEM_REPLACE_START_ANCHOR, BASE_START_ANCHOR);
  assert.equal(BRAIN_SYSTEM_REPLACE_END_ANCHOR, BASE_END_ANCHOR);
  assert.equal(BRAIN_USER_TAIL_ANCHOR, BASE_USER_TAIL_ANCHOR);
  assert.deepEqual(BRAIN_PROTOCOL_DELIMITERS, BASE_DELIMITERS);

  // Zero case words or overfit tropes
  const promptText = `${CHOICE_CANDIDATE_SPEC.systemBlock}\n${CHOICE_CANDIDATE_SPEC.userTailReplacement}`;
  for (const term of FORBIDDEN_CASE_TERMS) {
    assert.equal(
      promptText.includes(term),
      false,
      `Brain 创作提示不得夹带案例词 "${term}"`
    );
  }

  const validBaseline = {
    systemPrompt: `前缀准则\n\n${BRAIN_SYSTEM_REPLACE_START_ANCHOR}\n旧手记\n${BRAIN_SYSTEM_REPLACE_END_ANCHOR}\n===【后台底牌与后手】===\n===【当期台前风向与引子】===`,
    userPrompt: `故事材料\n${BRAIN_USER_TAIL_ANCHOR}`,
  };

  // Invalid variant ID fails loudly
  assert.throws(
    () => transformBrainPromptPairForChoice(validBaseline, "v5-timing"),
    /未知的 Brain 候选变体 ID/
  );
  // Missing start anchor fails loudly
  assert.throws(
    () =>
      transformBrainPromptPairForChoice({
        ...validBaseline,
        systemPrompt: validBaseline.systemPrompt.replace(BRAIN_SYSTEM_REPLACE_START_ANCHOR, "MISSING"),
      }),
    /起始锚点必须恰好命中 1 次，实际命中 0 次/
  );
  // Duplicate end anchor fails loudly
  assert.throws(
    () =>
      transformBrainPromptPairForChoice({
        ...validBaseline,
        systemPrompt: `${validBaseline.systemPrompt}\n${BRAIN_SYSTEM_REPLACE_END_ANCHOR}`,
      }),
    /结束锚点.*实际命中 2 次/
  );
  // Non-tail user anchor fails loudly
  assert.throws(
    () =>
      transformBrainPromptPairForChoice({
        ...validBaseline,
        userPrompt: `${validBaseline.userPrompt}\n尾巴多出文字`,
      }),
    /未位于末尾/
  );

  // Missing Sync or Brain wrapper anchor in prompts.ts source fails loudly
  const promptsSrc = fs.readFileSync(PROD_PROMPTS, "utf8");
  assert.throws(
    () =>
      transformPromptsSourceForChoice(
        promptsSrc.replace("next_stage_mode 互斥五选一", "已改动"),
        "../scripts/choice-playtest/candidate.ts"
      ),
    /prompts:sync_routing_heading/
  );
});

test("real dual builds (control vs v5-choice): out-of-repo guard, purity, 4 Brain modes, and non-target byte parity", async () => {
  const insideRepoPath = path.join(REPO_ROOT, "tmp-forbidden-choice-bundle.json");
  await assert.rejects(
    () => buildChoicePlaytestBundle({ outPath: insideRepoPath }),
    /拒绝把实验构建产物写入仓库目录内/
  );
  assert.equal(fs.existsSync(insideRepoPath), false);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "nde-choice-playtest-test-"));
  try {
    const controlOut = path.join(tempDir, "control-scene-live.json");
    const candidateOut = path.join(tempDir, "candidate-choice-live.json");

    // Control MUST be `scene-playtest --mode=candidate` (includes live_scene + B fix), NOT `--mode=baseline`
    const controlReport = await buildScenePlaytestBundle({ mode: "candidate", outPath: controlOut });
    const candidateReport = await buildChoicePlaytestBundle({ outPath: candidateOut });

    assert.equal(candidateReport.brainVariant, CHOICE_VARIANT_ID);
    const production = (inputs: string[]) => inputs.filter(mod => mod.startsWith("nde-v5/")).sort();
    assert.deepEqual(production(candidateReport.bundledInputs), production(controlReport.bundledInputs));
    assert.ok(candidateReport.bundledInputs.includes("nde-v5/late-brain.ts"));

    const controlJson = JSON.parse(fs.readFileSync(controlOut, "utf8"));
    const candidateJson = JSON.parse(fs.readFileSync(candidateOut, "utf8"));

    assert.equal(candidateJson.type, "script");
    assert.equal(candidateJson.enabled, false);
    assert.notEqual(candidateJson.id, controlJson.id);
    assert.notEqual(candidateJson.name, controlJson.name);
    assert.match(candidateJson.info, /防止双开|避免双开/);
    assert.match(candidateJson.info, /关闭并删除/);

    // Bundle purity: 0 tests, 0 eval, 0 curator, 0 brain-playtest dead strings, 0 case words
    for (const mod of candidateReport.bundledInputs) {
      assert.equal(mod.includes(".test."), false, `不得打入测试文件: ${mod}`);
      assert.equal(mod.startsWith("eval/"), false, `不得打入 eval 模块: ${mod}`);
      assert.equal(mod.startsWith("curator/"), false, `不得打入 curator 模块: ${mod}`);
      assert.equal(mod.startsWith("scripts/brain-playtest/"), false, `不得打入旧 candidate 死字符串: ${mod}`);
    }
    assert.ok(candidateReport.bundledInputs.includes("nde-v5/index.ts"));
    assert.ok(candidateReport.bundledInputs.includes("scripts/choice-playtest/candidate.ts"));

    for (const term of FORBIDDEN_CASE_TERMS) {
      assert.equal(
        candidateJson.content.includes(term),
        false,
        `浏览器产物不得包含测试/案例词 "${term}"`
      );
    }

    // Compare fingerprints: all 4 Brain paths differ cleanly; Sync fingerprint is 100% identical
    const ctrlFp = controlReport.promptFingerprints as Record<string, string>;
    const candFp = candidateReport.promptFingerprints as Record<string, string>;
    for (const key of ["init", "init+rejected", "tick", "tick+rejected"] as const) {
      assert.ok(candFp[key]);
      assert.notEqual(candFp[key], ctrlFp[key], `Brain ${key} 应体现 v5-choice 创作替换`);
    }
    assert.equal(candFp.sync, ctrlFp.sync, "Sync Prompt 指纹必须与对照版逐字节一致");
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("Sync, live_scene, B focus-attribution, and @D0 compilation are 100% identical between control and v5-choice", async () => {
  const controlRt: Record<string, any> = await loadTransformedSceneRuntime();
  const choiceRt: Record<string, any> = await loadTransformedChoiceRuntime();

  const payload = {
    arc_wave: {
      volumeTitle: "旧冷库夜班",
      tidalPhase: "seeding",
      nonSpoilerGuard: "许明岚精明利落，认账不拖泥带水。",
      worldGravity: "旧冷库临时接线须经物业天亮前核查。",
    },
    onstage_direction: "冷库后门刚架好柴油发电机。",
    sparks: [
      {
        onstage_spark: "电工收线离开，许明岚掂着总闸钥匙递来分摊单。",
        trigger_hint: "凌晨进院时",
        character_stance: "利落干脆。",
      },
      {
        onstage_spark: "老魏带人来盘点备用发电机位。",
        trigger_hint: "天亮巡库时",
        character_stance: "老魏想压价。",
      },
    ],
  };

  const ctrlSeeded = controlRt.mergeBrainPayload(controlRt.createDefaultState("p"), payload, 8, true).state;
  const candSeeded = choiceRt.mergeBrainPayload(choiceRt.createDefaultState("p"), payload, 8, true).state;
  const [sp1, sp2] = candSeeded.macro.sparks.map((s: any) => s.id);

  // 1) Sync prompt identical
  const ctx = makeSharedProbeCtx();
  const ctrlSyncPrompt = controlRt.buildSyncPrompt(ctx, ctrlSeeded, { d0PressureMode: "auto" });
  const candSyncPrompt = choiceRt.buildSyncPrompt(ctx, candSeeded, { d0PressureMode: "auto" });
  assert.equal(candSyncPrompt.systemPrompt, ctrlSyncPrompt.systemPrompt);
  assert.equal(candSyncPrompt.userPrompt, ctrlSyncPrompt.userPrompt);

  // 2) `live_scene` route identical (preserves live_scene regression!)
  const liveRaw = {
    fact_line: "电工撤走后，冷库院子里刚冒出南排花摊老板匆忙跑来借电的新插曲。",
    consumed_spark_ids: [sp1],
    next_stage_mode: LIVE_SCENE_MODE_VALUE,
    d0_pick_ids: [],
    d0_pressure: "subtle",
  };
  const ctrlVal = controlRt.validateAndSanitizeSyncResult(liveRaw, { knownSparkIds: [sp1, sp2] });
  const candVal = choiceRt.validateAndSanitizeSyncResult(liveRaw, { knownSparkIds: [sp1, sp2] });
  assert.equal(ctrlVal.ok, true);
  assert.equal(candVal.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(candVal.value)), JSON.parse(JSON.stringify(ctrlVal.value)));

  const ctrlAfterLive = controlRt.applySyncResult(ctrlSeeded, ctrlVal.value, 10, 0, 5, {
    playerName: "陈砚",
    d0PressureMode: "auto",
  }).state;
  const candAfterLive = choiceRt.applySyncResult(candSeeded, candVal.value, 10, 0, 5, {
    playerName: "陈砚",
    d0PressureMode: "auto",
  }).state;

  const ctrlD0Live = controlRt.compileAdvisoryCompass(ctrlAfterLive, {
    d0PressureMode: "auto",
    latestUserInput: "我先听听花摊老板怎么说。",
  });
  const candD0Live = choiceRt.compileAdvisoryCompass(candAfterLive, {
    d0PressureMode: "auto",
    latestUserInput: "我先听听花摊老板怎么说。",
  });
  assert.equal(candD0Live.stageMode, LIVE_SCENE_MODE_VALUE);
  assert.equal(candD0Live.d0Text, ctrlD0Live.d0Text);
  assert.deepEqual(Array.from(candD0Live.selectedSparkIds), Array.from(ctrlD0Live.selectedSparkIds));
  assert.deepEqual(Array.from(candD0Live.suppressionReasons), Array.from(ctrlD0Live.suppressionReasons));

  // 3) `play_picks` route identical
  const pickRaw = {
    fact_line: "花摊老板谈妥离开，天色发白老魏走近冷库门。",
    consumed_spark_ids: [],
    next_stage_mode: "play_picks",
    d0_pick_ids: [sp2],
    d0_pressure: "guided",
  };
  const ctrlAfterPick = controlRt.applySyncResult(
    ctrlAfterLive,
    controlRt.validateAndSanitizeSyncResult(pickRaw, { knownSparkIds: [sp1, sp2] }).value,
    12,
    0,
    5
  ).state;
  const candAfterPick = choiceRt.applySyncResult(
    candAfterLive,
    choiceRt.validateAndSanitizeSyncResult(pickRaw, { knownSparkIds: [sp1, sp2] }).value,
    12,
    0,
    5
  ).state;
  const ctrlD0Pick = controlRt.compileAdvisoryCompass(ctrlAfterPick, { d0PressureMode: "auto" });
  const candD0Pick = choiceRt.compileAdvisoryCompass(candAfterPick, { d0PressureMode: "auto" });
  assert.equal(candD0Pick.d0Text, ctrlD0Pick.d0Text);
  assert.equal(candD0Pick.stageMode, ctrlD0Pick.stageMode);
  assert.deepEqual(Array.from(candD0Pick.selectedSparkIds), Array.from(ctrlD0Pick.selectedSparkIds));
});

test("end-to-end offline conduction trace: cold-storage scene through parse -> merge -> @D0, Turn-0 single-card guard, firewall boundary, redirect, and clean-stop", async () => {
  const rt: Record<string, any> = await loadTransformedChoiceRuntime();

  // 1) Parse realistic 2-stage Brain prose output
  const parsed = rt.parseBrainProseOutput(makeColdStorageBrainProseOutput());
  assert.ok(parsed, "标准三段输出应成功解析");
  assert.equal(parsed.sparks.length, 2);
  assert.equal(parsed.sparks[1].is_safe_exit, true);
  assert.equal(parsed.relation_notes?.length, 1);

  // 2) Merge into state (F10 box swap)
  const mergedOutcome = rt.mergeBrainPayload(
    rt.createDefaultState("cold_storage_chat"),
    parsed,
    10,
    true
  );
  assert.equal(mergedOutcome.accepted, true);
  const state = mergedOutcome.state;
  const [spMain, spExit] = state.macro.sparks.map((s: any) => s.id);

  // Backstage vault & relationNotes are stored cleanly in state
  assert.match(state.macro.backstageVault, /PRIVATE_MOTIVE_CASHFLOW_CRUNCH/);
  assert.match(state.macro.backstageVault, /PRIVATE_GUESS_LAOWEI_MARGIN/);
  assert.equal(
    state.macro.relationNotes.some((n: any) =>
      String(n.note || "").includes("NOTE_ONLY_FOR_BRAIN_PERMISSION_ANCHOR")
    ),
    true,
    "[权限与分寸] 应正常落入 state.macro.relationNotes 供后续 Brain 读取"
  );

  // 3) Compile Turn-0 @D0: verifies what reaches prose, what is blocked, and Turn-0 single-card protection
  const turn0D0 = rt.compileAdvisoryCompass(state, {
    d0PressureMode: "auto",
    latestUserInput: "我拉着干货车进院，看见冷库后门嗡嗡响着一台陌生机器。",
  });

  // Turn-0 single-card protection intact (never dumps 2 cards!)
  assert.deepEqual(Array.from(turn0D0.selectedSparkIds), [spMain]);
  assert.equal(turn0D0.d0Text.includes("早点摊"), false, "首轮换盒保护只推首卡，不应同时塞入次顺位退路卡");

  // Key public delta materials genuinely reach @D0
  assert.match(turn0D0.d0Text, /二手柴油发电机/);
  assert.match(turn0D0.d0Text, /转租给南排鲜花摊/);
  assert.match(turn0D0.d0Text, /总闸钥匙/);
  assert.match(turn0D0.d0Text, /按旧价/);
  assert.match(turn0D0.d0Text, /角色局内姿态指向：.*爽快松手/);
  assert.match(turn0D0.d0Text, /⚖️【关系与分寸】.*认账不拖泥带水/);
  assert.match(turn0D0.d0Text, /⛰️【规则与成长重力】.*物业安全与负荷核查/);

  // Backstage private motive & NPC guesses NEVER leak across firewall
  assert.equal(turn0D0.d0Text.includes("PRIVATE_MOTIVE_CASHFLOW_CRUNCH"), false);
  assert.equal(turn0D0.d0Text.includes("PRIVATE_GUESS_LAOWEI_MARGIN"), false);

  // Honest firewall observation: `[权限与分寸]` (`relationNotes`) is Brain-only and does NOT enter @D0
  assert.equal(
    turn0D0.d0Text.includes("NOTE_ONLY_FOR_BRAIN_PERMISSION_ANCHOR"),
    false,
    "如实核验：[权限与分寸] 不经防火墙直投 @D0，跨场公开基线须落入『关系与分寸』"
  );

  // 4) Player redirect path: player says goods were already sold & plans to end lease -> Sync consumes Slot-1 + enters live_scene
  const afterShow = rt.incrementShownSparks(state, Array.from(turn0D0.selectedSparkIds), 11);
  const redirectSync = rt.validateAndSanitizeSyncResult(
    {
      fact_line: "陈砚告知干货昨晚已全出给城西超市、准备退租冷库，许明岚愣了一下骂句不早说，开始重算押金与花摊电费账。",
      consumed_spark_ids: [spMain],
      next_stage_mode: LIVE_SCENE_MODE_VALUE,
      d0_pick_ids: [],
    },
    { knownSparkIds: [spMain, spExit] }
  );
  assert.equal(redirectSync.ok, true);
  const afterRedirect = rt.applySyncResult(afterShow, redirectSync.value, 12, 0, 5).state;
  assert.equal(afterRedirect.micro.nextD0ReasonCode, LIVE_SCENE_REASON_CODE);
  const redirectD0 = rt.compileAdvisoryCompass(afterRedirect, {
    d0PressureMode: "auto",
    latestUserInput: "这月房租我按原数结给你，你那台发电机正好全留给花摊回本。",
  });
  assert.equal(redirectD0.stageMode, LIVE_SCENE_MODE_VALUE);
  assert.deepEqual(Array.from(redirectD0.selectedSparkIds), []);
  assert.equal(redirectD0.d0Text.includes("二手柴油发电机"), false, "旧首卡核销后不再重复拉轨");
  assert.match(redirectD0.d0Text, /⚖️【关系与分寸】.*认账不拖泥带水/);
  assert.equal(afterRedirect.macro.sparks.find((s: any) => s.id === spExit).shownCount, 0);

  // 5) Clean-stop `- 暂无新切口` preserves natural exit when no extra material is needed
  const cleanParsed = rt.parseBrainProseOutput(makeCleanStopBrainProseOutput());
  assert.ok(cleanParsed);
  assert.equal(cleanParsed.sparks.length, 0);
  const cleanMerged = rt.mergeBrainPayload(afterRedirect, cleanParsed, 16, true).state;
  assert.equal(cleanMerged.macro.intentionalEmptyBox, true);
  const cleanD0 = rt.compileAdvisoryCompass(cleanMerged, { d0PressureMode: "auto" });
  assert.deepEqual(Array.from(cleanD0.selectedSparkIds), []);
});
