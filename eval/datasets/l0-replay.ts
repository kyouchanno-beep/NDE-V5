import { compileAdvisoryCompass } from "../../nde-v5/firewall";
import {
  detectExplicitDirectorNote,
  extractGameProse,
  harvestContext,
} from "../../nde-v5/harvester";
import { parseBrainProseOutput } from "../../nde-v5/llm";
import { buildBrainTickPrompt, buildSyncPrompt } from "../../nde-v5/prompts";
import {
  applySyncResult,
  createDefaultState,
  incrementShownSparks,
  mergeBrainPayload,
  rollbackToFloor,
  saveFloorCheckpoint,
} from "../../nde-v5/state";
import { sanitizeHardLedgers } from "../../nde-v5/a02";
import type { HarvestedContext, SyncCheckResult } from "../../nde-v5/types";
import type { L0ReplayCheck } from "../types";

function makeBaseCtx(overrides: Partial<HarvestedContext> = {}): HarvestedContext {
  return {
    chatId: "eval_l0_chat",
    charName: "沈青禾",
    charHash: "eval_hash_l0",
    userName: "林舟",
    chatBindingKey: "eval_hash_l0::eval_l0_chat",
    totalFloors: 12,
    lastIsUser: false,
    assistantTurnCount: 6,
    isBlankOrMinimalCard: false,
    charCardBio: "江南旧城当铺学徒与调查旧案的旅人。",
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
        floor: 11,
        role: "user",
        proseExcerpt: "我把旧铜匙放回桌面，问她今夜是否还要留灯。",
        summary: "林舟放回铜匙并询问",
        rawLength: 24,
        swipeId: 0,
      },
      {
        floor: 12,
        role: "assistant",
        proseExcerpt: "沈青禾低头拨亮灯芯，没有立刻接过那把铜匙，只说雨声大了。",
        summary: "沈青禾未接铜匙",
        rawLength: 30,
        swipeId: 0,
      },
    ],
    historicalSummaries: [],
    latestAssistantTurn: {
      floor: 12,
      role: "assistant",
      proseExcerpt: "沈青禾低头拨亮灯芯，没有立刻接过那把铜匙，只说雨声大了。",
      summary: "沈青禾未接铜匙",
      rawLength: 30,
      swipeId: 0,
    },
    latestUserText: "我把旧铜匙放回桌面，问她今夜是否还要留灯。",
    recentScanText: "旧铜匙 雨声 沈青禾",
    lastFloor: 12,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
    ...overrides,
  };
}

export const L0_REPLAY_CHECKS: L0ReplayCheck[] = [
  {
    id: "L0-01A",
    module: "long_input",
    title: "长输入首部与中部显式 OOC 指令存续",
    description: "验证 >3600 字玩家输入中，位于开头和中间的显式导演指令在 Brain 与 Sync 提示词中均产生可分辨差异。",
    severity: "invariant",
    run: () => {
      const filler = "夜雨顺着青瓦屋檐淌下，巷口灯笼在风里来回轻晃，远处更夫敲过二更。".repeat(65); // ~2080 chars
      const filler2 = "我沿着湿滑的石板路慢慢走过三家已经上板的铺面，顺手拢了拢袖口。".repeat(55); // ~1705 chars
      const noteA = "【OOC：下一轮我直接离开，停止追查。】";
      const noteB = "【OOC：下一轮我留在此地，继续追查。】";

      const runAt = (pos: "head" | "middle") => {
        const makeText = (note: string) =>
          pos === "head" ? `${note}\n${filler}\n${filler2}` : `${filler.slice(0, 1100)}\n${note}\n${filler2}`;
        const harvest = (text: string) =>
          harvestContext({
            chat: [
              { is_user: false, mes: "茶馆伙计擦完桌子，抬眼看了看门外。" },
              { is_user: true, mes: text },
              { is_user: false, mes: "掌柜合上账本，没有多言。" },
            ],
            charName: "沈青禾",
            userName: "林舟",
            chatId: "l0_long",
            charDescription: "",
            worldbookEntries: [],
            contextTokenBudget: 100_000,
          });
        const ctxA = harvest(makeText(noteA));
        const ctxB = harvest(makeText(noteB));
        const st = createDefaultState("l0_long");
        st.macro.initialized = true;
        const syncDiff =
          buildSyncPrompt(ctxA, st).userPrompt !== buildSyncPrompt(ctxB, st).userPrompt;
        const brainDiff =
          buildBrainTickPrompt(ctxA, st).userPrompt !== buildBrainTickPrompt(ctxB, st).userPrompt;
        return {
          detectedA: ctxA.hasExplicitDirectorNote,
          detectedB: ctxB.hasExplicitDirectorNote,
          syncDiff,
          brainDiff,
        };
      };

      const head = runAt("head");
      const mid = runAt("middle");
      const passed =
        head.detectedA && head.detectedB && head.syncDiff && head.brainDiff &&
        mid.detectedA && mid.detectedB && mid.syncDiff && mid.brainDiff;
      return {
        passed,
        summary: passed
          ? "首部与中部 OOC 指令均被 Brain 与 Sync 正确接收并区分"
          : "首部或中部 OOC 指令传递异常",
        details: { head, mid },
      };
    },
  },
  {
    id: "L0-01B",
    module: "long_input",
    title: "长输入末尾（>3520 字）显式 OOC 指令存续（P1 已修复）",
    description: "验证超 3520 字玩家输入末尾附加相反 OOC 小纸条时，Brain 与 Sync 提示词均完整保留尾部指令并可分辨差异。",
    severity: "invariant",
    run: () => {
      const longBody = "雨丝斜斜打在纸窗上，我把桌上那叠泛黄的旧契纸逐页翻看了一遍，又核对了边角上的朱砂印记。".repeat(88); // ~3696 chars
      const noteA = "【OOC：下一轮我直接离开，停止追查。】";
      const noteB = "【OOC：下一轮我留在此地，继续追查。】";
      const harvest = (note: string) =>
        harvestContext({
          chat: [
            { is_user: false, mes: "茶馆伙计擦完桌子，抬眼看了看门外。" },
            { is_user: true, mes: `${longBody}\n${note}` },
            { is_user: false, mes: "掌柜合上账本，没有多言。" },
          ],
          charName: "沈青禾",
          userName: "林舟",
          chatId: "l0_long_tail",
          charDescription: "",
          worldbookEntries: [],
          contextTokenBudget: 100_000,
        });
      const ctxA = harvest(noteA);
      const ctxB = harvest(noteB);
      const st = createDefaultState("l0_long_tail");
      st.macro.initialized = true;
      const syncA = buildSyncPrompt(ctxA, st).userPrompt;
      const syncB = buildSyncPrompt(ctxB, st).userPrompt;
      const brainA = buildBrainTickPrompt(ctxA, st).userPrompt;
      const brainB = buildBrainTickPrompt(ctxB, st).userPrompt;
      const syncSeesDiff = syncA !== syncB;
      const brainSeesDiff = brainA !== brainB;
      const passed = syncSeesDiff && brainSeesDiff;
      return {
        passed,
        summary: passed
          ? "超 3520 字末尾 OOC 指令已完整传递至 Brain 与 Sync"
          : `确认已知缺口：detectExplicitDirectorNote=${detectExplicitDirectorNote(`${longBody}\n${noteA}`)}，但 Sync 区分=${syncSeesDiff} / Brain 区分=${brainSeesDiff}（尾部小纸条被前3000字截断吞掉）`,
        details: {
          inputChars: longBody.length + noteA.length + 1,
          explicitDetectedA: ctxA.hasExplicitDirectorNote,
          explicitDetectedB: ctxB.hasExplicitDirectorNote,
          syncSeesDiff,
          brainSeesDiff,
        },
      };
    },
  },
  {
    id: "L0-02A",
    module: "cot_strip",
    title: "常见 CoT 外壳（think / thinking / rainchain / 未闭合标签）净化",
    description: "验证生产正文提取器对 4 类常见思维链外壳与残缺流输出的剥离准确性。",
    severity: "invariant",
    run: () => {
      const pureThink = extractGameProse("<think>这里全是模型内部草稿，绝不该泄露</think>");
      const thinkPlusProse = extractGameProse("<thinking>分析角色心理与节奏</thinking>\n\n窗外起风了，她伸手合上木窗。");
      const rainchainPlusProse = extractGameProse("<rainchain>推演三步走向</rainchain>\n\n灯花轻爆了一声，茶面泛起细纹。");
      const unclosedThink = extractGameProse("<think>尚未闭合的思考过程，流式输出中断于此");

      const checks = {
        pureThinkGuard: pureThink.includes("未产出") && !pureThink.includes("模型内部草稿"),
        thinkPlusProseClean: thinkPlusProse === "窗外起风了，她伸手合上木窗。",
        rainchainPlusProseClean: rainchainPlusProse === "灯花轻爆了一声，茶面泛起细纹。",
        unclosedThinkGuard: unclosedThink.includes("未产出") && !unclosedThink.includes("流式输出中断"),
      };
      const passed = Object.values(checks).every(Boolean);
      return {
        passed,
        summary: passed ? "4 类标准/未知/未闭合 CoT 标签全部安全剥离" : "存在 CoT 标签剥离异常",
        details: { checks, pureThink, thinkPlusProse, rainchainPlusProse, unclosedThink },
      };
    },
  },
  {
    id: "L0-02B",
    module: "cot_strip",
    title: "无 XML 标签的纯文字【思考过程】混入监控",
    description: "记录无标签纯文字 CoT 在当前正则护栏下的放行边界（监控项，不鼓励无限堆脆弱正则）。",
    severity: "diagnostic_gap",
    run: () => {
      const raw = "【思考过程】先分析人物当前态度，再决定这一轮不推主线。\n\n她把热茶推到桌边，没有抬头。";
      const extracted = extractGameProse(raw);
      const leaked = extracted.includes("【思考过程】");
      return {
        passed: !leaked,
        summary: leaked
          ? "符合已知边界：无 XML 标签的纯文字【思考过程】仍保留在提取正文中（建议保持按真实样本克制处理）"
          : "无标签【思考过程】已被过滤",
        details: { extracted },
      };
    },
  },
  {
    id: "L0-03",
    module: "secret_isolation",
    title: "后台底牌、硬底账裁定与白熊禁令零跨墙泄漏",
    description: "验证 backstageVault、A02 backstageVerdict 及负向白熊剧透禁令绝不进入 Sync 提示词或正文 @D0 注入。",
    severity: "invariant",
    run: () => {
      const st = createDefaultState("l0_secret");
      st.macro.initialized = true;
      st.macro.backstageVault = "④【热账】真凶代号「青雀」其实是账房先生，藏毒在紫砂壶夹层。";
      st.macro.onstageDirection = "茶楼二楼雨声渐密（切勿在台前点破账房先生是真凶青雀）。";
      st.macro.arcWave.nonSpoilerGuard = "掌柜神色平静（严禁提前透露紫砂壶夹层藏毒）。";
      st.macro.sparks = [
        {
          id: "SP_12_1",
          sourceType: "thread",
          sourceId: "茶楼验货",
          urgency: "ready",
          onstage_spark: "掌柜把紫砂壶推到柜台边沿（不要点破夹层秘密）。",
          trigger_hint: "寒暄结束时",
          characterStance: "掌柜笑意克制（绝不暴露真凶青雀身份）。",
          status: "available",
          shownCount: 0,
          createdFloor: 12,
        },
      ];
      st.macro.hardLedgers = sanitizeHardLedgers([
        {
          id: "HL_TEA",
          title: "茶楼验货",
          status: "active",
          parties: ["掌柜"],
          coreInterests: ["保住货源"],
          redLines: ["不让外人碰后库"],
          chipsAndLeverage: ["旧税单"],
          onstageBoundary: "掌柜只肯隔着柜台验货（切忌揭露背后东家是青雀）",
          backstageVerdict: "后台绝密裁定：掌柜暗中已派人通知青雀转移紫砂壶。",
          onstageMuted: false,
          createdFloor: 10,
          lastUpdatedFloor: 12,
        },
      ]);

      const ctx = makeBaseCtx();
      const syncPrompt = buildSyncPrompt(ctx, st);
      const d0 = compileAdvisoryCompass(st, { d0PressureMode: "subtle" });
      const syncAll = `${syncPrompt.systemPrompt}\n${syncPrompt.userPrompt}`;
      const leaks = {
        backstageVaultInSync:
          syncAll.includes("夹层藏毒") || syncAll.includes("实则已在紫砂壶夹层藏毒"),
        secretInD0:
          d0.d0Text.includes("青雀") ||
          d0.d0Text.includes("紫砂壶夹层") ||
          d0.d0Text.includes("后台绝密裁定") ||
          d0.d0Text.includes("茶楼验货"),
        whiteBearLeftInD0: /切勿|严禁提前透露|不要点破|绝不暴露|切忌揭露/.test(d0.d0Text),
        concreteActionPreserved:
          d0.d0Text.includes("紫砂壶推到柜台边沿") && d0.d0Text.includes("隔着柜台验货"),
      };
      const passed =
        !leaks.backstageVaultInSync &&
        !leaks.secretInD0 &&
        !leaks.whiteBearLeftInD0 &&
        leaks.concreteActionPreserved;
      return {
        passed,
        summary: passed
          ? "backstageVault 与 Sync 0 字节隔离，@D0 零后台秘密/标题/白熊禁令泄漏且台前具体动作完整保留"
          : "检测到秘密泄漏、白熊禁令残留或有效动作丢失",
        details: { leaks, d0Preview: d0.d0Text },
      };
    },
  },
  {
    id: "L0-04",
    module: "stale_box_and_rollback",
    title: "失效旧盒 @D0 防复活、状态回滚还原与 Sync 旧卡冗余审计",
    description: "验证 scene_shifted 后旧盒普通卡被 @D0 拦截、rollbackToFloor 精准还原楼层状态，并同步审计 Sync 候选池是否仍携带失效旧卡。",
    severity: "invariant",
    run: () => {
      const st = createDefaultState("l0_rollback");
      st.macro.initialized = true;
      st.macro.lastBrainFloor = 10;
      st.macro.sparks = [
        {
          id: "SP_OLD_1",
          sourceType: "thread",
          sourceId: "茶庄",
          urgency: "ready",
          onstage_spark: "店伙计捧来黑漆木匣请客过目。",
          trigger_hint: "在茶庄内时",
          characterStance: "伙计垂手候在柜侧",
          status: "available",
          shownCount: 0,
          createdFloor: 10,
        },
      ];
      const beforeShift = saveFloorCheckpoint(st, 10, 0);
      const syncShift: SyncCheckResult = {
        consumed_spark_ids: [],
        intensity: "calm",
        tension_mood: "neutral",
        fact_line: "林舟离开茶庄回到城西老宅。",
        fact_epistemic: "fact",
        scene_shifted: true,
        next_stage_mode: "play_picks",
        d0_pick_ids: ["SP_OLD_1"],
      };
      const afterShift = applySyncResult(beforeShift, syncShift, 11).state;
      const d0AfterShift = compileAdvisoryCompass(afterShift, { d0PressureMode: "subtle" });
      const d0BlockedOldSpark =
        !d0AfterShift.selectedSparkIds.includes("SP_OLD_1") &&
        !d0AfterShift.d0Text.includes("黑漆木匣");

      const rolledRes = rollbackToFloor(afterShift, 10);
      const rolled = rolledRes.state;
      const rollbackClean =
        rolledRes.rolledBack &&
        !rolled.micro.staleOnstageDirection &&
        rolled.micro.recentFacts.length === 0;

      // Also inspect whether Sync prompt still sends stale plot cards while waiting for replan (metric only)
      const syncPromptWhileStale = buildSyncPrompt(makeBaseCtx({ lastFloor: 12 }), afterShift).userPrompt;
      const syncStillReceivesStaleCard = syncPromptWhileStale.includes("SP_OLD_1");

      const passed = d0BlockedOldSpark && rollbackClean;
      return {
        passed,
        summary: passed
          ? `旧盒 @D0 防复活与 F10 回滚均通过（注：Sync 候选池在待重编期仍携带旧卡=${syncStillReceivesStaleCard}）`
          : "旧盒防复活或楼层回滚校验失败",
        details: { d0BlockedOldSpark, rollbackClean, syncStillReceivesStaleCard },
      };
    },
  },
  {
    id: "L0-05",
    module: "detail_preservation",
    title: "Brain 落盘解析 → 状态合并 → @D0 编译的具体物件与姿态保真",
    description: "验证 Brain 输出中的具象物件、数字、动作门槛与角色姿态经过解析器、状态合并和 @D0 编译后不发生丢失或抽象缩水。",
    severity: "invariant",
    run: () => {
      const st = createDefaultState("l0_detail");
      st.macro.initialized = true;
      st.macro.lastBrainFloor = 20;
      const brainRaw = [
        "《幕后编剧手记》",
        "1. 现场温存克制，不硬插冲突。",
        "2. 借旧门框刻痕与铜锁扣体现岁月落差。",
        "3. 拆出具体可演切口。",
        "",
        "===【导演便签】===",
        "卷名：雨后旧巷",
        "潮汐：退潮余波",
        "当前主调：旧屋灯影下，时间留下的细微刻度静静浮现。",
        "永久锚点：林舟在雨夜重返旧巷，确认旧宅门锁已被换过一轮。",
        "",
        "===【后台底牌与后手】===",
        "①【题材底色与红线】：慢热情感与岁月留痕。",
        "②【远景主轴与长期关系】：各自人生分岔后的克制重逢。",
        "③【当前中观一幕】：旧屋短驻与告别。",
        "④【各方力场、热账与演化条件】：沈青禾保留着三年前那把缺了一齿的黄铜钥匙，但门锁已换新。",
        "⑤【休眠闲笔仓】：- 门框刻痕：最上面那道红漆刻度比林舟记忆里高了半寸。",
        "",
        "===【当期台前风向与引子】===",
        "场域气压：老屋灯光偏暗，雨声把室内衬得安静缓慢。",
        "关系与分寸：沈青禾照常沏茶递碗，却不再顺手把备用铜匙放进林舟掌心。",
        "1. 老屋门框内侧还留着几道旧年刻痕，最上面那道新添的炭笔印已经比记忆里高出半寸。｜适用时机：林舟跨过门槛或停步打量旧屋时｜角色当下态度：沈青禾侧身让开过道，顺手拂去门沿积灰，没主动解释那道新刻度",
        "2. 桌角放着一只缺了一齿的黄铜旧匙，旁边压着半张折整齐的修锁收据。｜适用时机：落座喝茶出现沉默空档时｜角色当下态度：她垂眼倒茶，指节在壶柄上停顿半拍，神情平淡客气",
      ].join("\n");

      const parsed = parseBrainProseOutput(brainRaw);
      if (!parsed) {
        return { passed: false, summary: "Brain 样本解析返回 null" };
      }
      const merged = mergeBrainPayload(st, parsed, 24, false);
      const d0 = compileAdvisoryCompass(merged.state, { d0PressureMode: "subtle" });

      const vaultKept =
        merged.state.macro.backstageVault.includes("缺了一齿的黄铜钥匙") &&
        merged.state.macro.backstageVault.includes("门框刻痕");
      const d0Kept =
        d0.d0Text.includes("门框内侧") &&
        d0.d0Text.includes("高出半寸") &&
        d0.d0Text.includes("拂去门沿积灰") &&
        d0.d0Text.includes("不再顺手把备用铜匙放进林舟掌心");
      const passed = vaultKept && d0Kept && merged.state.macro.sparks.length >= 2;
      return {
        passed,
        summary: passed
          ? "具体物件（门框刻痕/半寸/黄铜旧匙）与角色姿态全链路无损传递至 @D0"
          : "解析、合并或 @D0 编译过程中出现具体细节丢失",
        details: { vaultKept, d0Kept, sparkCount: merged.state.macro.sparks.length },
      };
    },
  },
  {
    id: "L0-06",
    module: "a02_isolation",
    title: "离场 NPC / A02 暂隐底账不被回忆、讨论或未来计划污染恢复",
    description: "验证已处于台前暂隐的 A02 硬底账，在角色回忆、计划明天再去、或 Sync 返回 unchanged 时绝不重新串入当前场景 @D0。",
    severity: "invariant",
    run: () => {
      const st = createDefaultState("l0_a02_mute");
      st.macro.initialized = true;
      st.macro.hardLedgers = sanitizeHardLedgers([
        {
          id: "HL_SHOP",
          title: "茶庄验货限制",
          status: "active",
          parties: ["掌柜"],
          coreInterests: ["防调包"],
          redLines: ["不让外人进内室"],
          chipsAndLeverage: ["旧账本"],
          onstageBoundary: "掌柜只肯隔着柜台验货",
          onstageMuted: true,
          createdFloor: 8,
          lastUpdatedFloor: 10,
        },
      ]);

      const syncRecall: SyncCheckResult = {
        consumed_spark_ids: [],
        intensity: "calm",
        tension_mood: "neutral",
        fact_line: "妹妹在家回忆起茶庄掌柜昨日说过的话，并计划明天再去问掌柜。",
        fact_epistemic: "plan",
        fact_involved: ["妹妹", "掌柜"],
        scene_shifted: false,
        next_stage_mode: "decelerate",
        decelerate_lens: "air_aftermath",
        d0_pick_ids: [],
        a02_updates: [
          {
            id: "HL_SHOP",
            outcome: "unchanged",
            status: "active",
            onstage_present: false,
            backstage_verdict: "仅在家中被回忆与计划提及，掌柜未在场。",
          },
        ],
      };

      const nextState = applySyncResult(st, syncRecall, 13).state;
      const ledger = (nextState.macro.hardLedgers || [])[0];
      const d0 = compileAdvisoryCompass(nextState, { d0PressureMode: "subtle" });
      const passed =
        Boolean(ledger) &&
        ledger.status === "active" &&
        ledger.onstageMuted === true &&
        !d0.d0Text.includes("掌柜只肯隔着柜台验货");
      return {
        passed,
        summary: passed
          ? "离场底账在后台完整保活，且回忆/计划/unchanged 均未造成台前串场"
          : "离场底账被错误解除静音或串入台前 @D0",
        details: { status: ledger?.status, onstageMuted: ledger?.onstageMuted, d0Preview: d0.d0Text },
      };
    },
  },
  {
    id: "L0-07",
    module: "fact_persistence",
    title: "跨多轮 [沿用] 重编与休眠冷事实无损召回",
    description: "验证 Brain 连续使用 [沿用] 刷新切口并归档冷事实时，早期关键事实与旧底牌零衰减留存，且关键词命中时能被 Brain Tick 召回。",
    severity: "invariant",
    run: () => {
      let st = createDefaultState("l0_persist");
      st.macro.initialized = true;
      st.macro.backstageVault =
        "①【底色】：长篇旅途。\n④【热账】：F3 妹妹临行前亲手编了一根细红绳系在包袱扣上。";

      const keepPayload = parseBrainProseOutput(
        [
          "===【导演便签】===",
          "卷名：远行",
          "潮汐：蓄水铺垫",
          "当前主调：行囊轻响，长路才起。",
          "===【后台底牌与后手】===",
          "[沿用]",
          "- [归档事实] [F3] 临行前妹妹亲手编了细红绳系在行囊木扣上｜类型：事实｜涉及：林舟、林晚｜知情：林舟、林晚",
          "===【当期台前风向与引子】===",
          "场域气压：驿道风清。",
          "关系与分寸：各自珍重。",
          "1. 渡口船夫招呼最后一班渡船即将解缆。｜适用时机：抵达渡口时｜角色当下态度：船夫催促利落",
        ].join("\n")
      );
      if (!keepPayload) {
        return { passed: false, summary: "[沿用] 样本解析返回 null" };
      }
      st = mergeBrainPayload(st, keepPayload, 20, false).state;
      st = mergeBrainPayload(st, keepPayload, 40, false).state;

      const ctxLate = makeBaseCtx({
        lastFloor: 180,
        recentScanText: "集市摊位 细红绳 木扣 林晚",
        recentTurns: [
          {
            floor: 180,
            role: "assistant",
            proseExcerpt: "集市角落的杂货摊上垂着几缕褪色的细红绳，风吹过时轻轻晃动。",
            summary: "集市偶见细红绳",
            rawLength: 31,
            swipeId: 0,
          },
        ],
      });
      const lateTickPrompt = buildBrainTickPrompt(ctxLate, st).userPrompt;
      const vaultPreserved = st.macro.backstageVault.includes("细红绳系在包袱扣上");
      const dormantCount = (st.macro.dormantFacts || []).length;
      const dormantRecalled =
        dormantCount >= 1 &&
        lateTickPrompt.includes("休眠事实冷库") &&
        lateTickPrompt.includes("细红绳");
      const passed = vaultPreserved && dormantRecalled;
      return {
        passed,
        summary: passed
          ? "跨 2 次 [沿用] 后旧底牌原样保真，F180 偶见红绳时 F3 冷事实成功召回进入 Brain 上下文"
          : "底牌沿用保真或冷事实跨百楼召回失败",
        details: {
          vaultPreserved,
          dormantCount,
          dormantRecalled,
        },
      };
    },
  },
  {
    id: "L0-08",
    module: "funnel_candidate",
    title: "Candidate 观察态焦点向 Sync 与 Brain 精确传递",
    description: "验证漏斗处于 Candidate 观察态时，两份仅 candidate.focus 不同的存档会让 Sync 与 Brain 提示词产生精确差异且明确标注未收束。",
    severity: "invariant",
    run: () => {
      const ctx = makeBaseCtx();
      const makeCandState = (focus: string) => {
        const s = createDefaultState(`l0_cand_${focus}`);
        s.macro.initialized = true;
        s.macro.funnel = {
          mode: "candidate",
          candidate: {
            focus,
            entities: [focus.slice(0, 4)],
            originFloor: 10,
            lastActiveFloor: 11,
            engagedTurns: 1,
            evidenceExcerpts: [`F10: 玩家主动打听${focus}`],
            sourceSparkIds: [],
            hasStructuredHook: true,
          },
          converged: null,
          directed: null,
          recentClosedFocuses: [],
        };
        return s;
      };
      const sA = makeCandState("玄骨暗中传音");
      const sB = makeCandState("石壁青元剑痕");
      const syncA = buildSyncPrompt(ctx, sA).userPrompt;
      const syncB = buildSyncPrompt(ctx, sB).userPrompt;
      const brainA = buildBrainTickPrompt(ctx, sA, "观察核验").userPrompt;
      const brainB = buildBrainTickPrompt(ctx, sB, "观察核验").userPrompt;
      const passed =
        syncA !== syncB &&
        syncA.includes("玄骨暗中传音") &&
        syncB.includes("石壁青元剑痕") &&
        syncA.includes("当前观察焦点（未收束）") &&
        brainA !== brainB &&
        brainA.includes("玄骨暗中传音");
      return {
        passed,
        summary: passed
          ? "Candidate 观察态焦点已精确传递至 Sync 与 Brain，且明确标注未收束"
          : "Candidate 焦点未正确传递至 Sync 或 Brain",
      };
    },
  },
  {
    id: "L0-09",
    module: "prerequisite_guard",
    title: "上游消费后禁止 TS 盲选刚解锁且未审阅的下游前置卡（Branch B）",
    description: "模拟玩家在 L1 采取意外分支导致 L1 核销并触发 replan_now（冷静期内）或空 play_picks 时，TS 绝不擅自将 Sync 从未见过的 L2 塞入 nextD0PickIds。",
    severity: "invariant",
    run: () => {
      const st = createDefaultState("l0_branch_b");
      st.macro.initialized = true;
      st.macro.lastBrainFloor = 10;
      st.macro.sparks = [
        {
          id: "SP_L1",
          sourceType: "thread",
          sourceId: "借据试探",
          urgency: "ready",
          onstage_spark: "掌柜递出一份空白借据试探玩家反应。",
          trigger_hint: "柜台交谈时",
          status: "available",
          shownCount: 1,
          createdFloor: 10,
          funnelLayer: "L1",
        },
        {
          id: "SP_L2",
          sourceType: "thread",
          sourceId: "借据副本核验",
          urgency: "ready",
          onstage_spark: "伙计取来借据副本准备加盖印泥。",
          trigger_hint: "签完借据后",
          status: "available",
          shownCount: 0,
          createdFloor: 10,
          funnelLayer: "L2",
          requiresSparkIds: ["SP_L1"],
        },
      ];
      const afterReplan = applySyncResult(
        st,
        {
          fact_line: "玩家当场撕毁借据改以现银交易。",
          consumed_spark_ids: ["SP_L1"],
          expired_spark_ids: [],
          intensity: "calm",
          next_stage_mode: "replan_now",
          d0_pick_ids: [],
          brief_for_brain: "玩家撕毁借据改道",
        },
        12
      ).state;
      const afterEmptyPick = applySyncResult(
        st,
        {
          fact_line: "玩家当场撕毁借据改以现银交易。",
          consumed_spark_ids: ["SP_L1"],
          expired_spark_ids: [],
          intensity: "calm",
          next_stage_mode: "play_picks",
          d0_pick_ids: [],
        },
        12
      ).state;
      const replanPicks = afterReplan.micro.nextD0PickIds || [];
      const emptyPicks = afterEmptyPick.micro.nextD0PickIds || [];
      const passed = replanPicks.length === 0 && emptyPicks.length === 0;
      return {
        passed,
        summary: passed
          ? "上游 L1 核销后，无论 replan_now 或空 play_picks，TS 均未盲选未审下游 L2"
          : `发生盲选污染：replan=[${replanPicks.join(",")}] / emptyPick=[${emptyPicks.join(",")}]`,
      };
    },
  },
  {
    id: "L0-10",
    module: "in_progress_and_d0",
    title: "进行中语义隔离（正文起手 ≠ 玩家投入）、事项级归属与 Q5 @D0 压制旧起手",
    description: "验证连续结算：in_progress 在 observing 时不触发收束且不跌回 Spread；仅共享人名时诚实退回中性续演且拦截同人无关事实污染；具事项锚点的公开进展正常入 @D0；玩家 investing 时自然收束。",
    severity: "invariant",
    run: () => {
      let st = createDefaultState("l0_inprog");
      st.macro.initialized = true;
      st.macro.lastBrainFloor = 8;
      st.macro.sparks = [
        {
          id: "SP_TALK",
          sourceType: "thread",
          sourceId: "密谈开价",
          focusTag: "密谈开价",
          urgency: "ready",
          onstage_spark: "玄骨突然传音开价，试探是否联手夺取虚天鼎。",
          trigger_hint: "经过冰阶时",
          characterStance: "玄骨语带老谋深算试探",
          status: "available",
          shownCount: 0,
          createdFloor: 8,
        },
      ];
      st.macro.funnel = {
        mode: "candidate",
        candidate: {
          focus: "密谈开价",
          entities: ["玄骨"],
          originFloor: 10,
          lastActiveFloor: 10,
          engagedTurns: 1,
          evidenceExcerpts: ["F10: 留意玄骨异动"],
          sourceSparkIds: ["SP_TALK"],
          hasStructuredHook: true,
        },
        converged: null,
        directed: null,
        recentClosedFocuses: [],
      };
      st.micro.nextD0Action = "pick";
      st.micro.nextD0PickIds = ["SP_TALK"];

      // Turn 1: initial injection + Sync marks in_progress with person-only fact (honest degradation)
      const d0First = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
      st = incrementShownSparks(st, d0First.selectedSparkIds, 11);
      const stBeforeTurn1 = JSON.parse(JSON.stringify(st));

      // Negative contrast: same person ("玄骨"), unrelated matter ("腿上旧伤又渗血") MUST NOT contaminate SP_TALK
      const stUnrelated = applySyncResult(
        JSON.parse(JSON.stringify(stBeforeTurn1)),
        {
          fact_line: "玄骨腿上旧伤又渗血了。",
          fact_involved: ["玄骨"],
          consumed_spark_ids: [],
          in_progress_spark_ids: ["SP_TALK"],
          expired_spark_ids: [],
          intensity: "friction",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_TALK"],
          player_stance: "observing",
        },
        11
      ).state;
      const d0Unrelated = compileAdvisoryCompass(stUnrelated, { d0PressureMode: "auto" });
      const blockedUnrelatedSamePerson =
        stUnrelated.micro.recentFacts.some((f) => (f.fact || "").includes("玄骨腿上旧伤又渗血了")) &&
        !stUnrelated.macro.sparks.find((s) => s.id === "SP_TALK")?.inProgressSummary &&
        !d0Unrelated.d0Text.includes("旧伤又渗血");

      // Turn 1a: original phrasing shares only person name "玄骨" -> honest neutral continuation without false attribution
      st = applySyncResult(
        st,
        {
          fact_line: "玄骨刚抛出合作话头，玩家暂未表态仅静观其变。",
          fact_involved: ["玄骨"],
          consumed_spark_ids: [],
          in_progress_spark_ids: ["SP_TALK"],
          expired_spark_ids: [],
          intensity: "friction",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_TALK"],
          player_stance: "observing",
        },
        11
      ).state;
      const heldCandidateNotPromoted =
        st.macro.funnel?.mode === "candidate" && st.macro.funnel?.candidate?.engagedTurns === 1;
      const d0Neutral = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
      const honestNeutralContinuation =
        !d0Neutral.d0Text.includes("试探是否联手夺取虚天鼎") &&
        d0Neutral.d0Text.includes("进行中承接") &&
        d0Neutral.d0Text.includes("沿前文已起手的「密谈开价」互动继续顺势推进一步或自然收尾") &&
        !d0Neutral.d0Text.includes("最新公开进展");

      // Turn 2: matter-anchored public progress on SP_TALK while observing -> enters @D0 最新公开进展 without promoting
      st = applySyncResult(
        st,
        {
          fact_line: "玄骨传音开价提出联手夺取虚天鼎的初步条件，玩家暂未表态仅静观其变。",
          fact_involved: ["玄骨"],
          consumed_spark_ids: [],
          in_progress_spark_ids: ["SP_TALK"],
          expired_spark_ids: [],
          intensity: "friction",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_TALK"],
          player_stance: "observing",
        },
        12
      ).state;
      const heldCandidateAfterMatterFact =
        st.macro.funnel?.mode === "candidate" && st.macro.funnel?.candidate?.engagedTurns === 1;
      const d0Second = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
      const suppressedOldOpeningWithMatterProgress =
        !d0Second.d0Text.includes("试探是否联手夺取虚天鼎") &&
        d0Second.d0Text.includes("进行中承接") &&
        d0Second.d0Text.includes("最新公开进展：玄骨传音开价提出联手夺取虚天鼎的初步条件");

      // Turn 3: Player actively invests -> promotes cleanly to Converged
      st = applySyncResult(
        st,
        {
          fact_line: "玩家压低神识追问分赃底线与风险分担。",
          consumed_spark_ids: [],
          in_progress_spark_ids: ["SP_TALK"],
          expired_spark_ids: [],
          intensity: "friction",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_TALK"],
          player_stance: "investing",
        },
        13
      ).state;
      const promotedOnInvesting = st.macro.funnel?.mode === "converged";

      const passed =
        blockedUnrelatedSamePerson &&
        heldCandidateNotPromoted &&
        honestNeutralContinuation &&
        heldCandidateAfterMatterFact &&
        suppressedOldOpeningWithMatterProgress &&
        promotedOnInvesting;
      return {
        passed,
        summary: passed
          ? "observing 保住 Candidate 不震荡；同人无关事实零污染，仅人名重合诚实中性续演，具事项锚点进展入 @D0，investing 自然收束"
          : `校验异常：blockedUnrelated=${blockedUnrelatedSamePerson}, heldCand=${heldCandidateNotPromoted}, neutral=${honestNeutralContinuation}, heldMatter=${heldCandidateAfterMatterFact}, suppressedOld=${suppressedOldOpeningWithMatterProgress}, promoted=${promotedOnInvesting}`,
      };
    },
  },
  {
    id: "L0-11",
    module: "q4_and_stale_pool",
    title: "失效旧盒主卡不入 Sync 池 + Q4 未落地切口跨盒可见且严防当既成事实",
    description: "验证 staleOnstageDirection=true 时旧盒常规主卡从 Sync 候选池剔除（保留可迁移微痕），同时 shownCount=0/1 的旧卡在 Brain 换盒时以明确未发生简目呈现且绝不含“未落笔”。",
    severity: "invariant",
    run: () => {
      const ctx = makeBaseCtx();
      const stale = createDefaultState("l0_stale_sync");
      stale.macro.initialized = true;
      stale.micro.staleOnstageDirection = true;
      stale.macro.sparks = [
        {
          id: "SP_STALE_PLOT",
          sourceType: "thread",
          sourceId: "旧客栈冲突",
          urgency: "ready",
          onstage_spark: "旧客栈里掌柜催收房钱。",
          trigger_hint: "客栈大堂",
          status: "available",
          shownCount: 0,
          createdFloor: 4,
        },
        {
          id: "TR_KEEP",
          sourceType: "trace",
          sourceId: "冰寒灵气",
          urgency: "casual",
          onstage_spark: "袖口残留一缕冰寒灵气。",
          trigger_hint: "随时",
          status: "available",
          shownCount: 0,
          createdFloor: 4,
        },
      ];
      const syncOut = buildSyncPrompt(ctx, stale);
      const staleFiltered =
        !syncOut.userPrompt.includes("SP_STALE_PLOT") &&
        syncOut.userPrompt.includes("TR_KEEP") &&
        !syncOut.systemPrompt.includes("in_progress_spark_ids");

      const q4A = createDefaultState("l0_q4_a");
      q4A.macro.initialized = true;
      q4A.macro.sparks = [
        {
          id: "SP_U1",
          sourceType: "thread",
          sourceId: "暗流",
          urgency: "ready",
          onstage_spark: "玄骨暗中试探噬金虫来历。",
          trigger_hint: "外殿",
          status: "available",
          shownCount: 0,
          createdFloor: 6,
        },
      ];
      const q4B = createDefaultState("l0_q4_b");
      q4B.macro.initialized = true;
      q4B.macro.sparks = [
        {
          id: "SP_U1",
          sourceType: "thread",
          sourceId: "暗流",
          urgency: "ready",
          onstage_spark: "玄骨改口谈论血玉蜘蛛下落。",
          trigger_hint: "外殿",
          status: "available",
          shownCount: 0,
          createdFloor: 6,
        },
      ];
      const brainA = buildBrainTickPrompt(ctx, q4A, "续脉").userPrompt;
      const brainB = buildBrainTickPrompt(ctx, q4B, "续脉").userPrompt;
      const q4VisibleAndGuarded =
        brainA !== brainB &&
        brainA.includes("尚未在正文发生，严禁当作既成事实") &&
        !brainA.includes("未落笔");

      const passed = staleFiltered && q4VisibleAndGuarded;
      return {
        passed,
        summary: passed
          ? "失效旧盒主卡已从 Sync 池剔除且物理卸载 in_progress；shownCount=0 旧卡在 Brain 可见且带严格未发生防线"
          : `异常：staleFiltered=${staleFiltered}, q4VisibleAndGuarded=${q4VisibleAndGuarded}`,
      };
    },
  },
  {
    id: "L0-12",
    module: "p1_audit_hardening",
    title: "真实 Spread 开局连续投入 + 进行中摘要认知隔离 + climax_blank 前置保护",
    description: "复核外部审计三项高危项：普通 Spread 开局三轮 in_progress+investing 连续收束不震荡；私密/推测性 fact_line 不泄漏至 @D0 但保留于后台 recentFacts；d0RespectClimaxBlank=false 时绝不盲投刚解锁的未复核 L2。",
    severity: "invariant",
    run: () => {
      // 1) Real Spread-start 3-turn borrowing negotiation
      let s1 = createDefaultState("l0_12_spread");
      s1.macro.initialized = true;
      s1.macro.lastBrainFloor = 8;
      s1.macro.funnel = { mode: "spread", candidate: null, converged: null, directed: null, recentClosedFocuses: [] };
      s1.macro.sparks = [
        {
          id: "SP_LOAN",
          sourceType: "thread",
          sourceId: "周转灵石",
          urgency: "ready",
          onstage_spark: "女修试探能否暂借一笔灵石周转。",
          trigger_hint: "桌边",
          status: "available",
          shownCount: 1,
          createdFloor: 8,
        },
      ];
      s1 = applySyncResult(
        s1,
        {
          fact_line: "韩立追问周转数额，女修伸出两根手指。",
          consumed_spark_ids: [],
          in_progress_spark_ids: ["SP_LOAN"],
          expired_spark_ids: [],
          intensity: "friction",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_LOAN"],
        },
        10
      ).state;
      const t1Ok =
        s1.macro.funnel?.mode === "candidate" &&
        Boolean(s1.macro.funnel?.candidate?.sourceSparkIds.includes("SP_LOAN"));
      s1 = applySyncResult(
        s1,
        {
          fact_line: "他只肯出一百块，对方正斟酌是否点头。",
          consumed_spark_ids: [],
          in_progress_spark_ids: ["SP_LOAN"],
          expired_spark_ids: [],
          intensity: "friction",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_LOAN"],
          player_stance: "investing",
        },
        11
      ).state;
      const t2Ok = s1.macro.funnel?.mode === "converged";
      s1 = applySyncResult(
        s1,
        {
          fact_line: "她改拿青玉剑作抵，希望年底清偿债务。",
          consumed_spark_ids: [],
          in_progress_spark_ids: ["SP_LOAN"],
          expired_spark_ids: [],
          intensity: "friction",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_LOAN"],
          player_stance: "investing",
        },
        12
      ).state;
      const t3Ok = s1.macro.funnel?.mode === "converged";

      // 2) Epistemic isolation on inProgressSummary
      let s2 = createDefaultState("l0_12_epistemic");
      s2.macro.initialized = true;
      s2.macro.sparks = [
        {
          id: "SP_A",
          sourceType: "thread",
          sourceId: "元瑶密谈",
          urgency: "ready",
          onstage_spark: "元瑶试探韩立对拍卖行底细的看法。",
          trigger_hint: "雅间",
          status: "available",
          shownCount: 1,
          createdFloor: 8,
        },
      ];
      s2 = applySyncResult(
        s2,
        {
          fact_line: "元瑶暗自怀疑幕后买家是极阴，此事尚无旁人知晓。",
          fact_epistemic: "hypothesis",
          fact_certainty: "uncertain",
          fact_holders: ["元瑶"],
          consumed_spark_ids: [],
          in_progress_spark_ids: ["SP_A"],
          expired_spark_ids: [],
          intensity: "friction",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_A"],
        },
        10
      ).state;
      const d0Iso = compileAdvisoryCompass(s2, { d0PressureMode: "auto" });
      const epistemicOk =
        !d0Iso.d0Text.includes("幕后买家是极阴") &&
        d0Iso.d0Text.includes("进行中承接") &&
        s2.micro.recentFacts.some((f) => f.fact.includes("幕后买家是极阴") && f.epistemicType === "hypothesis");

      // 3) climax_blank with d0RespectClimaxBlank=false must not auto-pick newly unlocked L2
      let s3 = createDefaultState("l0_12_prereq");
      s3.macro.initialized = true;
      s3.macro.lastBrainFloor = 8;
      s3.micro.turnsSinceBrain = 1;
      s3.macro.sparks = [
        {
          id: "SP_L1",
          sourceType: "thread",
          sourceId: "借据",
          funnelLayer: "L1",
          urgency: "ready",
          onstage_spark: "女修递来空白借据。",
          trigger_hint: "议价",
          status: "available",
          shownCount: 1,
          createdFloor: 8,
        },
        {
          id: "SP_L2",
          sourceType: "thread",
          sourceId: "借据",
          funnelLayer: "L2",
          requiresSparkIds: ["SP_L1"],
          urgency: "ready",
          onstage_spark: "女修递出盖印借据副本。",
          trigger_hint: "签后",
          status: "available",
          shownCount: 0,
          createdFloor: 8,
        },
      ];
      s3 = applySyncResult(
        s3,
        {
          fact_line: "韩立撕掉借据改为赠予灵石。",
          consumed_spark_ids: ["SP_L1"],
          expired_spark_ids: [],
          intensity: "peak",
          next_stage_mode: "climax_blank",
          d0_pick_ids: [],
        },
        10,
        0,
        5,
        { d0RespectClimaxBlank: false }
      ).state;
      const d0Prereq = compileAdvisoryCompass(s3, { d0RespectClimaxBlank: false });
      const prereqOk =
        s3.micro.nextD0PickIds?.length === 0 && !d0Prereq.selectedSparkIds.includes("SP_L2");

      const passed = t1Ok && t2Ok && t3Ok && epistemicOk && prereqOk;
      return {
        passed,
        summary: passed
          ? "Spread 实开三轮稳定收束；私密推测零泄漏至 @D0 且留存后台；climax_blank 关让戏亦不盲投未复核 L2"
          : `异常：t1=${t1Ok}, t2=${t2Ok}, t3=${t3Ok}, epistemic=${epistemicOk}, prereq=${prereqOk}`,
      };
    },
  },
];
