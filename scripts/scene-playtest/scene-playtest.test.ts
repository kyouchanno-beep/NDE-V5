import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { compileAdvisoryCompass as prodCompileAdvisoryCompass } from "../../nde-v5/firewall.ts";
import { validateAndSanitizeSyncResult as prodValidateSyncResult } from "../../nde-v5/llm.ts";
import {
  applySyncResult as prodApplySyncResult,
  createDefaultApiSettings as prodCreateDefaultApiSettings,
  createDefaultState as prodCreateDefaultState,
  evaluateBrainWakeup as prodEvaluateBrainWakeup,
  mergeBrainPayload as prodMergeBrainPayload,
} from "../../nde-v5/state.ts";
import type { BrainUpdatePayload } from "../../nde-v5/types.ts";
import { buildScenePlaytestBundle } from "./build-scene-playtest.mjs";
import {
  LIVE_SCENE_MODE_VALUE,
  LIVE_SCENE_REASON_CODE,
  PROD_FIREWALL,
  PROD_LLM,
  PROD_PROMPTS,
  PROD_STATE,
  REPO_ROOT,
  loadTransformedSceneRuntime,
  replaceExactOnce,
  transformFirewallSourceForLiveScene,
  transformLlmSourceForLiveScene,
  transformPromptsSourceForLiveScene,
  transformStateSourceForLiveScene,
} from "./transforms.mjs";

function makeHarborBrainPayload(): BrainUpdatePayload {
  return {
    arc_wave: {
      volumeTitle: "归港夜潮",
      tidalPhase: "seeding",
      nonSpoilerGuard: "大副务实重规矩，遇突发状况会先听清再拍板；老许干活利落，收工不爱多留。",
      worldGravity: "港务夜航须提前一小时报备配员与航线，未经核准不得私自启锚。",
    },
    onstage_direction: "船坞旧道上老许刚交回罗盘，大副准备带陆河上楼核对夜航预算。",
    sparks: [
      {
        onstage_spark: "老许把修好的铜罗盘递回陆河手里，顺口交代校验误差后准备收工。",
        trigger_hint: "船坞边取罗盘时",
        character_stance: "老许手上还沾着机油，交代完就急着赶末班渡船。",
      },
      {
        onstage_spark: "大副拿着夜航账本招呼陆河上楼开会，把下周补给和夜班工钱一次敲定。",
        trigger_hint: "准备上楼商议夜航安排时",
        character_stance: "大副手里捏着铅笔和预算表，希望尽快把正事落定。",
      },
      {
        onstage_spark: "老厨师端出刚热好的海鲜面，招呼船坞边还没吃晚饭的人先垫垫肚子。",
        trigger_hint: "众人收工稍歇时",
        character_stance: "老厨师笑呵呵把碗往长凳上摆，不催人也不打听公事。",
        is_safe_exit: true,
      },
    ],
    hard_ledger_updates: [
      {
        op: "upsert",
        id: "led_harbor_radio",
        title: "港务频段静默期",
        parties: ["大副", "陆河"],
        onstage_present: true,
        onstage_boundary: "大副在场听见旧频道呼号时不会当场编造来历，必先核实频道与信号来源",
      },
    ],
  };
}

function makeHarborLiveSyncRaw(spA: string) {
  return {
    fact_line: "老许交还修好的罗盘后告辞，船坞边的船队电台忽然收到一阵早已停用的陌生呼号。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    consumed_spark_ids: [spA],
    expired_spark_ids: [],
    improv_seed: "INTERNAL_SEED_RADIO_ORIGIN_NEVER_LEAK",
    intensity: "calm",
    next_stage_mode: LIVE_SCENE_MODE_VALUE,
    d0_pick_ids: [],
    d0_pressure: "subtle",
    d0_pressure_reason: "INTERNAL_PRESSURE_REASON_WAIT_ON_RADIO_NEVER_LEAK",
  };
}

function makeHarborCtx(latestUserText = "我听听是谁。") {
  return {
    chatId: "harbor_repro_chat",
    charName: "大副",
    charHash: "harbor_hash",
    userName: "陆河",
    chatBindingKey: "harbor_hash::harbor_repro_chat",
    totalFloors: 10,
    lastIsUser: false,
    assistantTurnCount: 5,
    isBlankOrMinimalCard: false,
    charCardBio: "归港商船大副，稳重务实。",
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
        proseExcerpt: "我接过罗盘，抬头看了一眼亮起指示灯的电台。",
        summary: "",
        rawLength: 21,
        swipeId: 0,
      },
      {
        floor: 10,
        role: "assistant",
        proseExcerpt: "老许摆摆手收工走了，电台里却突然炸出一声停用多年的旧呼号。",
        summary: "",
        rawLength: 29,
        swipeId: 0,
      },
    ],
    historicalSummaries: [],
    latestAssistantTurn: {
      floor: 10,
      role: "assistant",
      proseExcerpt: "老许摆摆手收工走了，电台里却突然炸出一声停用多年的旧呼号。",
      summary: "",
      rawLength: 29,
      swipeId: 0,
    },
    latestUserText,
    recentScanText: "老许摆摆手收工走了，电台里却突然炸出一声停用多年的旧呼号。",
    lastFloor: 10,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  };
}

test("exact-1-match guards fail loudly on 0 matches and duplicate matches across all 4 transforms", () => {
  assert.throws(
    () => replaceExactOnce("hello world", "missing", "x", "missing_anchor"),
    /必须恰好命中 1 次，实际命中 0 次/
  );
  assert.throws(
    () => replaceExactOnce("dup dup", "dup", "x", "dup_anchor"),
    /必须恰好命中 1 次，实际命中 2 次/
  );

  const promptsSrc = fs.readFileSync(PROD_PROMPTS, "utf8");
  const llmSrc = fs.readFileSync(PROD_LLM, "utf8");
  const stateSrc = fs.readFileSync(PROD_STATE, "utf8");
  const firewallSrc = fs.readFileSync(PROD_FIREWALL, "utf8");

  assert.throws(
    () =>
      transformPromptsSourceForLiveScene(
        promptsSrc.replace("next_stage_mode 互斥五选一", "已改名"),
        "../scripts/brain-playtest/candidate.ts"
      ),
    /prompts:sync_routing_heading/
  );
  assert.throws(
    () =>
      transformLlmSourceForLiveScene(
        llmSrc.replace("const VALID_SYNC_STAGE_MODES = new Set([", "const RENAMED = new Set([")
      ),
    /llm:valid_sync_stage_modes/
  );
  assert.throws(
    () =>
      transformStateSourceForLiveScene(
        stateSrc.replace('} else if (stageMode === "climax_blank") {', '} else if (stageMode === "x") {')
      ),
    /state:branch_live_scene/
  );
  assert.throws(
    () =>
      transformFirewallSourceForLiveScene(
        firewallSrc.replace("if (!isKeepBlank && safeGravity) {", "if (!isKeepBlank && other) {")
      ),
    /firewall:preserve_world_gravity_in_live_scene/
  );
});

test("bundler refuses in-repo output and builds pure baseline + candidate with identical v5-timing Brain", async () => {
  const insideRepoPath = path.join(REPO_ROOT, "tmp-forbidden-scene-bundle.json");
  await assert.rejects(
    () => buildScenePlaytestBundle({ mode: "candidate", outPath: insideRepoPath }),
    /拒绝把实验构建产物写入仓库目录内/
  );
  assert.equal(fs.existsSync(insideRepoPath), false);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "nde-scene-playtest-test-"));
  try {
    const baselineOut = path.join(tempDir, "baseline.json");
    const candidateOut = path.join(tempDir, "candidate.json");

    const baselineReport = await buildScenePlaytestBundle({ mode: "baseline", outPath: baselineOut });
    const candidateReport = await buildScenePlaytestBundle({ mode: "candidate", outPath: candidateOut });

    // Identical v5-timing Brain across all 4 modes
    const baseFp = baselineReport.promptFingerprints as Record<string, string>;
    const candFp = candidateReport.promptFingerprints as Record<string, string>;
    for (const modeKey of ["init", "init+rejected", "tick", "tick+rejected"] as const) {
      assert.equal(
        candFp[modeKey],
        baseFp[modeKey],
        `Brain ${modeKey} 指纹必须与 v5-timing 基准版完全一致`
      );
    }
    assert.ok(candFp.sync, "候选版应输出 Sync Prompt 指纹");

    // Verify SillyTavern JSON schema & distinct identity
    const baselineJson = JSON.parse(fs.readFileSync(baselineOut, "utf8"));
    const candidateJson = JSON.parse(fs.readFileSync(candidateOut, "utf8"));
    assert.equal(baselineJson.type, "script");
    assert.equal(candidateJson.type, "script");
    assert.equal(baselineJson.enabled, false);
    assert.equal(candidateJson.enabled, false);
    assert.notEqual(baselineJson.id, candidateJson.id);
    assert.notEqual(baselineJson.name, candidateJson.name);
    assert.match(candidateJson.info, /恢复原包/);
    assert.match(candidateJson.info, /live_scene/);

    // Verify zero forbidden inputs (eval/, test files, Node built-ins)
    for (const mod of candidateReport.bundledInputs) {
      assert.equal(mod.includes(".test."), false, `不得打入测试文件: ${mod}`);
      assert.equal(mod.startsWith("eval/"), false, `不得打入 eval 模块: ${mod}`);
      assert.equal(mod.startsWith("curator/"), false, `不得打入 curator 模块: ${mod}`);
    }
    assert.ok(candidateReport.bundledInputs.includes("nde-v5/index.ts"));
    assert.ok(candidateReport.bundledInputs.includes("scripts/brain-playtest/candidate.ts"));
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("harbor repro: production forces unrelated Card C or cooling/silence brakes, while candidate live_scene holds Card C cleanly across all 3 player inputs and recovers next turn", async () => {
  const rt: Record<string, any> = await loadTransformedSceneRuntime();

  // --- BEFORE: Unmodified production Sync -> @D0 ---
  const prodSeeded = prodMergeBrainPayload(
    prodCreateDefaultState("harbor_repro_chat"),
    makeHarborBrainPayload(),
    8,
    true
  ).state;
  const [prodSpA, prodSpC] = prodSeeded.macro.sparks.map((s) => s.id);

  // (1) Production `play_picks + []` falls back to Card C
  const prodEmptyPickSync = prodValidateSyncResult(
    {
      fact_line: "老许交还罗盘后告辞，电台响起旧呼号。",
      consumed_spark_ids: [prodSpA],
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    { knownSparkIds: [prodSpA, prodSpC] }
  );
  assert.ok(prodEmptyPickSync.ok && prodEmptyPickSync.value);
  const prodAfterEmptyPick = prodApplySyncResult(prodSeeded, prodEmptyPickSync.value, 10, 0, 5).state;
  const prodD0EmptyPick = prodCompileAdvisoryCompass(prodAfterEmptyPick, {
    d0PressureMode: "auto",
    latestUserInput: "我听听是谁。",
  });
  assert.deepEqual(
    prodD0EmptyPick.selectedSparkIds,
    [prodSpC],
    "基线对照：生产版 play_picks + [] 会自动兜底推出无关旧卡 C"
  );

  // (2) Production `decelerate` attaches cooling brake and mutes worldGravity
  const prodDecelSync = prodValidateSyncResult(
    {
      fact_line: "老许交还罗盘后告辞，电台响起旧呼号。",
      consumed_spark_ids: [prodSpA],
      next_stage_mode: "decelerate",
      d0_pick_ids: [],
    },
    { knownSparkIds: [prodSpA, prodSpC] }
  );
  assert.ok(prodDecelSync.ok && prodDecelSync.value);
  const prodAfterDecel = prodApplySyncResult(prodSeeded, prodDecelSync.value, 10, 0, 5).state;
  const prodD0Decel = prodCompileAdvisoryCompass(prodAfterDecel, {
    d0PressureMode: "auto",
    latestUserInput: "我听听是谁。",
  });
  assert.match(prodD0Decel.d0Text, /不必制造新事件/, "基线对照：decelerate 会附带降温刹车");
  assert.equal(
    prodD0Decel.d0Text.includes("港务夜航须提前一小时报备配员"),
    false,
    "基线对照：decelerate 会一并关掉公共规则重力"
  );

  // (3) Production `climax_blank` mutes worldGravity + A02, and is overridden when d0RespectClimaxBlank=false
  const prodClimaxSync = prodValidateSyncResult(
    {
      fact_line: "老许交还罗盘后告辞，电台响起旧呼号。",
      consumed_spark_ids: [prodSpA],
      next_stage_mode: "climax_blank",
      d0_pick_ids: [],
    },
    { knownSparkIds: [prodSpA, prodSpC] }
  );
  assert.ok(prodClimaxSync.ok && prodClimaxSync.value);
  const prodAfterClimax = prodApplySyncResult(prodSeeded, prodClimaxSync.value, 10, 0, 5).state;
  const prodD0ClimaxMuted = prodCompileAdvisoryCompass(prodAfterClimax, {
    d0PressureMode: "auto",
    d0RespectClimaxBlank: true,
    latestUserInput: "我听听是谁。",
  });
  assert.equal(prodD0ClimaxMuted.d0Text.includes("港务夜航须提前一小时报备配员"), false);
  assert.equal(prodD0ClimaxMuted.d0Text.includes("局内行为边界"), false);
  const prodD0ClimaxOverridden = prodCompileAdvisoryCompass(prodAfterClimax, {
    d0PressureMode: "auto",
    d0RespectClimaxBlank: false,
    latestUserInput: "我听听是谁。",
  });
  assert.deepEqual(
    prodD0ClimaxOverridden.selectedSparkIds,
    [prodSpC],
    "基线对照：关闭尊重高潮留白时，climax_blank 会被顶回无关旧卡 C"
  );

  // (4) Production `replan_now` inside cooldown with ordinary sparks remaining falls back to Card C
  const prodReplanSync = prodValidateSyncResult(
    {
      fact_line: "老许交还罗盘后告辞，电台响起旧呼号。",
      consumed_spark_ids: [prodSpA],
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
    },
    { knownSparkIds: [prodSpA, prodSpC] }
  );
  assert.ok(prodReplanSync.ok && prodReplanSync.value);
  const prodAfterReplan = prodApplySyncResult(prodSeeded, prodReplanSync.value, 10, 0, 5).state;
  const prodD0Replan = prodCompileAdvisoryCompass(prodAfterReplan, {
    d0PressureMode: "auto",
    latestUserInput: "我听听是谁。",
  });
  assert.deepEqual(
    prodD0Replan.selectedSparkIds,
    [prodSpC],
    "基线对照：冷却期内 replan_now 遇普通卡剩余仍会兜底塞回旧卡 C"
  );

  // --- AFTER: Candidate `live_scene` ---
  const candSeeded = rt.mergeBrainPayload(
    rt.createDefaultState("harbor_repro_chat"),
    makeHarborBrainPayload(),
    8,
    true
  ).state;
  const [spA, spC, spZ] = candSeeded.macro.sparks.map((s: any) => s.id);

  // Sync Prompt contains `live_scene` while preserving `play_picks` priority
  const syncPrompt = rt.buildSyncPrompt(makeHarborCtx(), candSeeded, { d0PressureMode: "auto" });
  assert.match(syncPrompt.systemPrompt, /"live_scene"/);
  assert.match(syncPrompt.systemPrompt, /仍优先选 "play_picks"/);

  const liveValidated = rt.validateAndSanitizeSyncResult(makeHarborLiveSyncRaw(spA), {
    knownSparkIds: [spA, spC, spZ],
  });
  assert.equal(liveValidated.ok, true);
  assert.equal(liveValidated.value.next_stage_mode, LIVE_SCENE_MODE_VALUE);

  const afterLive = rt.applySyncResult(
    rt.incrementShownSparks(candSeeded, [spA], 10),
    liveValidated.value,
    10,
    0,
    5,
    { playerName: "陆河", d0PressureMode: "auto" }
  ).state;

  // Encoded strictly in existing fields (zero new schema fields)
  assert.equal(afterLive.micro.nextD0Action, "keep_blank");
  assert.equal(afterLive.micro.nextD0ReasonCode, LIVE_SCENE_REASON_CODE);
  assert.deepEqual(Array.from(afterLive.micro.nextD0PickIds), []);
  assert.equal(afterLive.micro.lastPartnerWakeDecision, "no");

  // Pre-generation refresh across all 3 harbor player inputs (zero wordlist intent guessing)
  const threePlayerInputs = [
    "我听听是谁。",
    "先不管电台了，大副我们直接上楼开会。",
    "算了，吃完夜宵各自散了吧。",
  ];

  for (const playerInput of threePlayerInputs) {
    const compiled = rt.compileAdvisoryCompass(afterLive, {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: false, // Even if climax blank override is off, live_scene holds unrelated cards
      rhythmProfile: { turnBeatLength: "leave_space" },
      hasExplicitDirectorNote: playerInput.includes("直接上楼开会"),
      latestUserInput: playerInput,
    });

    assert.equal(compiled.stageMode, LIVE_SCENE_MODE_VALUE);
    assert.deepEqual(Array.from(compiled.selectedSparkIds), []);
    assert.equal(compiled.d0CuesText, "");
    assert.ok(compiled.suppressionReasons.includes(LIVE_SCENE_REASON_CODE));

    // Held back: unrelated Card C, Card Z, and old macro onstage_direction
    assert.equal(compiled.d0Text.includes("上楼开会"), false);
    assert.equal(compiled.d0Text.includes("夜航账本"), false);
    assert.equal(compiled.d0Text.includes("海鲜面"), false);
    assert.equal(compiled.d0Text.includes("船坞旧道上老许刚交回罗盘"), false);
    assert.equal(compiled.d0Text.includes("🌊【宏观气压】"), false);

    // Zero cooling brake / zero forced question stop / zero internal leak
    assert.equal(compiled.d0Text.includes("不必制造新事件"), false);
    assert.equal(compiled.d0Text.includes("减速"), false);
    assert.equal(compiled.d0Text.includes("高潮、亲密温存"), false);
    assert.equal(compiled.d0Text.includes("INTERNAL_SEED_RADIO_ORIGIN_NEVER_LEAK"), false);
    assert.equal(compiled.d0Text.includes("INTERNAL_PRESSURE_REASON_WAIT_ON_RADIO_NEVER_LEAK"), false);
    assert.equal(compiled.d0Text.includes("老许交还修好的罗盘后告辞"), false);

    // Preserved: relation guard, worldGravity, onstage A02 boundary, rhythm profile, active continuation principle
    assert.match(compiled.d0Text, /不限制节奏快慢或客观事件发生/);
    assert.match(compiled.d0Text, /把选择与决定权留给玩家/);
    assert.match(compiled.d0Text, /⚖️【关系与分寸】.*大副务实重规矩/);
    assert.match(compiled.d0Text, /⛰️【规则与成长重力】.*港务夜航须提前一小时报备配员/);
    assert.match(compiled.d0Text, /⚔️【局内行为边界】.*必先核实频道与信号来源/);
    assert.match(compiled.d0Text, /⏱️【节奏偏好】/);
    if (playerInput.includes("直接上楼开会")) {
      assert.match(compiled.d0Text, /【⚡ 玩家本轮显式指令最高优先】/);
    }

    // Unshown cards NEVER increment shownCount
    const afterShow = rt.incrementShownSparks(afterLive, compiled.selectedSparkIds, 11);
    const cardC = afterShow.macro.sparks.find((s: any) => s.id === spC);
    const cardZ = afterShow.macro.sparks.find((s: any) => s.id === spZ);
    assert.equal(cardC.status, "available");
    assert.equal(cardC.shownCount, 0);
    assert.equal(cardZ.status, "available");
    assert.equal(cardZ.shownCount, 0);
  }

  // Next-turn normal recovery: on F12 when player actually wants the upstairs meeting, Sync picks Card C
  const nextTurnValidated = rt.validateAndSanitizeSyncResult(
    {
      fact_line: "电台旧呼号核实完是一段误发的旧港试播，大副收起耳机示意现在可以上楼谈正事。",
      consumed_spark_ids: [],
      next_stage_mode: "play_picks",
      d0_pick_ids: [spC],
      d0_pressure: "guided",
    },
    { knownSparkIds: [spA, spC, spZ] }
  );
  assert.equal(nextTurnValidated.ok, true);
  const afterRecovery = rt.applySyncResult(afterLive, nextTurnValidated.value, 12, 0, 5).state;
  assert.equal(afterRecovery.micro.nextD0Action, "pick");
  assert.equal(afterRecovery.micro.nextD0ReasonCode, undefined);
  const recoveredD0 = rt.compileAdvisoryCompass(afterRecovery, {
    d0PressureMode: "auto",
    latestUserInput: "走吧，上楼看账本。",
  });
  assert.equal(recoveredD0.stageMode, "play_picks");
  assert.deepEqual(Array.from(recoveredD0.selectedSparkIds), [spC]);
  assert.match(recoveredD0.d0Text, /夜航账本/);
});

test("Brain creative power stays intact: useful old card still fires in daily proactive and stagnation-breaking scenes", async () => {
  const rt: Record<string, any> = await loadTransformedSceneRuntime();

  // Case 1: Daily proactive scene where an in-box card genuinely enriches the current moment
  const dailySeeded = rt.mergeBrainPayload(
    rt.createDefaultState("daily_proactive_chat"),
    {
      arc_wave: {
        volumeTitle: "秋日合租",
        tidalPhase: "seeding",
        nonSpoilerGuard: "室友阿岚嘴硬心软，习惯自己先动手把事安排妥当。",
      },
      onstage_direction: "傍晚厨房里准备做晚饭，阿岚刚从菜市场提回一袋新鲜排骨。",
      sparks: [
        {
          onstage_spark: "阿岚把刚炖上的莲藕排骨汤盛出一小碗先试咸淡，顺手把汤勺递到玩家嘴边让评一评火候。",
          trigger_hint: "厨房备菜闲聊时",
          character_stance: "阿岚表面嫌玩家站着碍事，其实很在意这顿汤合不合胃口。",
        },
      ],
    },
    4,
    true
  ).state;
  const [dailySp] = dailySeeded.macro.sparks.map((s: any) => s.id);
  const dailyPick = rt.validateAndSanitizeSyncResult(
    {
      fact_line: "玩家洗完手靠在灶台边和阿岚搭话，锅里的汤正好滚开。",
      consumed_spark_ids: [],
      next_stage_mode: "play_picks",
      d0_pick_ids: [dailySp],
      d0_pressure: "guided",
    },
    { knownSparkIds: [dailySp] }
  );
  assert.equal(dailyPick.ok, true);
  const afterDaily = rt.applySyncResult(dailySeeded, dailyPick.value, 6, 0, 5).state;
  const dailyD0 = rt.compileAdvisoryCompass(afterDaily, {
    d0PressureMode: "auto",
    latestUserInput: "闻着挺香的，今晚加餐？",
  });
  assert.equal(dailyD0.stageMode, "play_picks");
  assert.deepEqual(Array.from(dailyD0.selectedSparkIds), [dailySp]);
  assert.match(dailyD0.d0Text, /莲藕排骨汤/);
  assert.match(dailyD0.d0Text, /🌊【宏观气压】/);

  // Case 2: Stagnation / deadlock where Brain card brings a concrete new event
  const stagSeeded = rt.mergeBrainPayload(
    rt.createDefaultState("stagnation_chat"),
    {
      arc_wave: {
        volumeTitle: "旧书街雨夜",
        tidalPhase: "rising",
        nonSpoilerGuard: "店老板沈桥谨慎护短，不会轻易把底账亮给外人。",
      },
      onstage_direction: "书店打烊前的静滞空档，两人一时没再提账本的事。",
      sparks: [
        {
          onstage_spark: "门外雨声里有人急促敲响卷帘门，递进一封贴着旧邮戳、指名沈桥亲启的湿信封。",
          trigger_hint: "店内对话陷入停顿或准备收摊时",
          character_stance: "沈桥认出邮戳后神色一紧，却先下意识把信封翻面扣在柜台上。",
        },
      ],
    },
    10,
    true
  ).state;
  const [stagSp] = stagSeeded.macro.sparks.map((s: any) => s.id);
  const stagPick = rt.validateAndSanitizeSyncResult(
    {
      fact_line: "两人在柜台前各扫各的尘，几分钟没说出新话，气氛发闷。",
      consumed_spark_ids: [],
      next_stage_mode: "play_picks",
      d0_pick_ids: [stagSp],
      d0_pressure: "assertive",
    },
    { knownSparkIds: [stagSp] }
  );
  assert.equal(stagPick.ok, true);
  const afterStag = rt.applySyncResult(stagSeeded, stagPick.value, 12, 0, 5).state;
  const stagD0 = rt.compileAdvisoryCompass(afterStag, {
    d0PressureMode: "auto",
    latestUserInput: "我靠在柜台边发了会儿呆，看窗外下大雨。",
  });
  assert.equal(stagD0.stageMode, "play_picks");
  assert.equal(stagD0.effectivePressure, "assertive");
  assert.deepEqual(Array.from(stagD0.selectedSparkIds), [stagSp]);
  assert.match(stagD0.d0Text, /急促敲响卷帘门/);
});

test("genuine bad-response recovery stays untouched (empty/invalid/play_picks+[] never silently become live_scene)", async () => {
  const rt: Record<string, any> = await loadTransformedSceneRuntime();
  const seeded = rt.mergeBrainPayload(
    rt.createDefaultState("bad_packet_chat"),
    makeHarborBrainPayload(),
    8,
    true
  ).state;
  const [spA, spC, spZ] = seeded.macro.sparks.map((s: any) => s.id);

  // 1) Empty object still rejected
  const emptyRes = rt.validateAndSanitizeSyncResult({}, { knownSparkIds: [spA, spC, spZ] });
  assert.equal(emptyRes.ok, false);

  // 2) Unknown / typo stage mode still rejected
  const bogusRes = rt.validateAndSanitizeSyncResult(
    { fact_line: "测试", next_stage_mode: "live_scene_typo", d0_pick_ids: [] },
    { knownSparkIds: [spA, spC, spZ] }
  );
  assert.equal(bogusRes.ok, false);

  // 3) `play_picks` + `[]` still triggers production fallback to Card C (never misread as live_scene)
  const playEmptyRes = rt.validateAndSanitizeSyncResult(
    {
      fact_line: "老许走了。",
      consumed_spark_ids: [spA],
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    { knownSparkIds: [spA, spC, spZ] }
  );
  assert.equal(playEmptyRes.ok, true);
  const afterPlayEmpty = rt.applySyncResult(seeded, playEmptyRes.value, 10, 0, 5).state;
  assert.equal(afterPlayEmpty.micro.nextD0Action, "pick");
  assert.notEqual(afterPlayEmpty.micro.nextD0ReasonCode, LIVE_SCENE_REASON_CODE);
  const d0Fallback = rt.compileAdvisoryCompass(afterPlayEmpty, {
    d0PressureMode: "auto",
    latestUserInput: "我点点头。",
  });
  assert.deepEqual(Array.from(d0Fallback.selectedSparkIds), [spC]);
});

test("boundaries: box-swap turn-0, manual pick, Directed authorization/yield, Brain wakeup, and cross-version save compatibility", async () => {
  const rt: Record<string, any> = await loadTransformedSceneRuntime();
  const seeded = rt.mergeBrainPayload(
    rt.createDefaultState("boundary_chat"),
    makeHarborBrainPayload(),
    8,
    true
  ).state;
  const [spA, spC, spZ] = seeded.macro.sparks.map((s: any) => s.id);

  const liveValidated = rt.validateAndSanitizeSyncResult(makeHarborLiveSyncRaw(spA), {
    knownSparkIds: [spA, spC, spZ],
  });
  assert.equal(liveValidated.ok, true);
  const liveState = rt.applySyncResult(seeded, liveValidated.value, 10, 0, 5).state;
  assert.equal(rt.isLiveSceneContinue(liveState.micro), true);

  // 1) Box-swap Turn-0 clears live_scene_continue and renders default Card 1
  const swapped = rt.mergeBrainPayload(liveState, makeHarborBrainPayload(), 14, true).state;
  assert.equal(rt.isLiveSceneContinue(swapped.micro), false);
  assert.equal(swapped.micro.nextD0Action, "auto");
  const turn0D0 = rt.compileAdvisoryCompass(swapped, { d0PressureMode: "auto" });
  assert.equal(turn0D0.selectedSparkIds.length, 1);

  // 2) Manual pick overrides live_scene cleanly
  const manualState = structuredClone(liveState);
  manualState.micro.nextD0Action = "pick";
  manualState.micro.nextD0PickIds = [spC];
  manualState.micro.nextD0PickId = spC;
  manualState.micro.nextD0ReasonCode = "manual_pick";
  const manualD0 = rt.compileAdvisoryCompass(manualState, { d0PressureMode: "auto" });
  assert.equal(manualD0.stageMode, "play_picks");
  assert.deepEqual(Array.from(manualD0.selectedSparkIds), [spC]);

  // 3) Directed authorization clears live_scene so Beat 1 renders; mild_detour + live_scene yields 1 turn
  const directedState = rt.adoptDirectedDraftState(
    liveState,
    {
      title: "查清旧呼号来源",
      beats: [
        {
          id: "b1",
          goal: "调出船队旧通信日志核对频段",
          onstageCue: "大副翻出压在抽屉底的旧通信本核对呼号归属",
        },
        {
          id: "b2",
          goal: "联系值班港务确认是否误播",
          onstageCue: "两人回拨港务值班台核验信号来源",
        },
      ],
    },
    10
  );
  assert.equal(rt.isLiveSceneContinue(directedState.micro), false);
  const beat1D0 = rt.compileAdvisoryCompass(directedState, { d0PressureMode: "auto" });
  assert.equal(beat1D0.stageMode, "directed_beat");
  assert.match(beat1D0.d0Text, /旧通信本/);

  // Yield 1 beat during active Directed via mild_detour + live_scene
  const yieldSync = rt.validateAndSanitizeSyncResult(
    {
      fact_line: "玩家先顺手拆开老许刚还回的铜罗盘检查刻度，大副在旁等着。",
      consumed_spark_ids: [],
      next_stage_mode: LIVE_SCENE_MODE_VALUE,
      d0_pick_ids: [],
      directed_step: {
        action: "mild_detour",
        reason: "先看罗盘让出一拍",
      },
    },
    { knownSparkIds: [spA, spC, spZ] }
  );
  assert.equal(yieldSync.ok, true);
  const yieldedDirected = rt.applySyncResult(directedState, yieldSync.value, 11, 0, 5).state;
  assert.equal(yieldedDirected.macro.funnel.directed.status, "active");
  assert.equal(yieldedDirected.macro.funnel.directed.deferCount, 1);
  const yieldedD0 = rt.compileAdvisoryCompass(yieldedDirected, { d0PressureMode: "auto" });
  assert.equal(yieldedD0.stageMode, LIVE_SCENE_MODE_VALUE);
  assert.equal(yieldedD0.d0Text.includes("旧通信本"), false);

  // off_track + live_scene pauses Directed cleanly
  const offTrackSync = rt.validateAndSanitizeSyncResult(
    {
      fact_line: "玩家明确放弃查通信本，转身去处理码头新来的紧急杂事。",
      consumed_spark_ids: [],
      next_stage_mode: LIVE_SCENE_MODE_VALUE,
      d0_pick_ids: [],
      directed_step: {
        action: "off_track",
        reason: "玩家改道处理眼前杂事",
      },
    },
    { knownSparkIds: [spA, spC, spZ] }
  );
  assert.equal(offTrackSync.ok, true);
  const pausedDirected = rt.applySyncResult(directedState, offTrackSync.value, 11, 0, 5).state;
  assert.equal(pausedDirected.macro.funnel.directed.status, "paused");

  // 4) Brain wakeup: inside cooldown with remaining sparks -> NO wake; empty box -> wakes cleanly (not trapped by climax lock)
  const settings = rt.createDefaultApiSettings();
  const wakeInCooldown = rt.evaluateBrainWakeup(liveState, settings, 10, false);
  assert.equal(wakeInCooldown.shouldWake, false);

  const emptyBoxLiveState = structuredClone(liveState);
  for (const sp of emptyBoxLiveState.macro.sparks) {
    sp.status = "consumed";
  }
  const wakeEmptyBox = rt.evaluateBrainWakeup(emptyBoxLiveState, settings, 11, false);
  assert.equal(
    wakeEmptyBox.shouldWake,
    true,
    "盒内弹药耗尽时 live_scene 不应像 climax_blank 一样锁死 Brain 换盒"
  );

  // 5) Cross-version save compatibility: candidate live_scene state loads safely into UNMODIFIED production runtime
  const prodCompatD0 = prodCompileAdvisoryCompass(liveState, {
    d0PressureMode: "auto",
    latestUserInput: "我听听是谁。",
  });
  assert.equal(prodCompatD0.selectedSparkIds.length, 0);
  assert.ok(prodCompatD0.d0Text.includes("大副务实重规矩"));

  const prodNextSync = prodValidateSyncResult(
    {
      fact_line: "切回原包后继续正常推演。",
      consumed_spark_ids: [],
      next_stage_mode: "play_picks",
      d0_pick_ids: [spC],
    },
    { knownSparkIds: [spA, spC, spZ] }
  );
  assert.ok(prodNextSync.ok && prodNextSync.value);
  const prodRecovered = prodApplySyncResult(liveState, prodNextSync.value, 12, 0, 5).state;
  assert.equal(prodRecovered.micro.nextD0Action, "pick");
  assert.equal(prodRecovered.micro.nextD0ReasonCode, undefined);

  // Production wakeup also does not crash on candidate state
  const prodWakeCheck = prodEvaluateBrainWakeup(
    liveState,
    prodCreateDefaultApiSettings(),
    10,
    false
  );
  assert.equal(typeof prodWakeCheck.shouldWake, "boolean");

  // Legacy V5.3.3 state (without nextD0ReasonCode) loads cleanly into candidate
  const legacyState = prodCreateDefaultState("legacy_v533_chat");
  legacyState.macro.initialized = true;
  legacyState.micro.nextD0Action = "keep_blank";
  legacyState.micro.nextD0Reason = "当前处在高潮温存阶段";
  delete (legacyState.micro as any).nextD0ReasonCode;
  assert.equal(rt.isLiveSceneContinue(legacyState.micro), false);
  const legacyD0 = rt.compileAdvisoryCompass(legacyState, { d0PressureMode: "auto" });
  assert.equal(legacyD0.stageMode, "climax_blank");
});
