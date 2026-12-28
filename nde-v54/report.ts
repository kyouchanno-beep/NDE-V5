import type { ApiSettings, ContextTokenSnapshot, NdeV5State } from "./types";
import {
  formatPlantedTraceProvenanceBadge, formatNarrativeProfileSummary, formatRhythmProfileSummary,
  DECELERATE_LENS_LABELS, NDE_DISPLAY_VERSION, resolveEffectiveD0PressureMode, resolveEffectiveNarrativeProfile,
  resolveEffectiveRhythmProfile, sanitizeD0MaxPlotSparks,
} from "./state";
import { formatFunnelBoardSummary } from "./funnel";
import { formatLedgerFactLine, CLOCK_KIND_LABELS, CLOCK_STATUS_LABELS, resolveClockKind } from "./ledger";
import { historyInscription } from "./history";

export function requestStatus(state: NdeV5State): string[] {
  const { usage, micro, macro } = state;
  const floor = (n: number) => n >= 0 ? "F" + n : "暂无";
  return [
    "最近结算 " + floor(micro.lastSyncedFloor) + " · 最近编排 " +
      (macro.initialized ? floor(macro.lastBrainFloor) + " · 此后 " + micro.turnsSinceBrain + " 轮" : "未开卷"),
    ...(usage.lastSyncStatus ? ["场记 · " + usage.lastSyncStatus] : []),
    ...(usage.syncCoverage ? ["场记取材 · " + usage.syncCoverage] : []),
    ...(usage.brainCoverage ? ["总编剧取材 · " + usage.brainCoverage] : []),
    ...(usage.lastBrainStatus ? ["总编剧 · " + usage.lastBrainStatus] : []),
    "两项次数按发起的任务统计。取消、作废也计次，同一任务重试合计一次。费用以接口账单为准。",
  ];
}

/**
 * Generates a full Markdown diagnostic & critique report (like V5.2's export bundle)
 * covering macro board, secret truths, micro ledger, ECG, @D0 compass, writers' room,
 * and recent debug logs (prompts, thinking chains, raw responses).
 * SECURITY: Strictly omits API keys and custom headers.
 */
export function buildDiagnosticReportMarkdown(params: {
  state: NdeV5State;
  apiSettings: ApiSettings;
  lastD0Text: string;
  charName?: string;
  userName?: string;
  now?: Date;
  tokenSnapshot?: ContextTokenSnapshot | null;
}): string {
  const {
    state,
    apiSettings,
    lastD0Text,
    charName = "",
    userName = "",
    now = new Date(),
    tokenSnapshot = null,
  } = params;
  const m = state.macro;
  const micro = state.micro;
  const wave = m.arcWave;
  const dna = m.genreDNA;
  const stamp = now.toISOString().replace("T", " ").slice(0, 19);

  const ecgStr =
    micro.tensionHistory.length > 0
      ? micro.tensionHistory.map((x) => `F${x.floor}:${x.level}`).join(" → ")
      : "（暂无）";

  const userStripSet = new Set(
    String(apiSettings.customStripTags || "")
      .split(/[,，\s;；]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
  const unstrippedTags = (tokenSnapshot?.detectedTags || []).filter(
    (t) => !t.isBuiltinStripped && !userStripSet.has(t.tag.toLowerCase())
  );
  const unstrippedTagTokens = unstrippedTags.reduce((sum, t) => sum + (t.estTokens || 0), 0);
  const truncatedTurnCount = tokenSnapshot?.truncatedTurnCount || 0;
  const truncatedFloors = tokenSnapshot?.truncatedFloors || [];
  const factGaps: string[] = [];
  for (let i = 1; i < (micro.recentFacts || []).length; i++) {
    const prevF = micro.recentFacts[i - 1].floor;
    const curF = micro.recentFacts[i].floor;
    if (curF - prevF > 2) {
      factGaps.push(`F${prevF}→F${curF}`);
    }
  }

  const lines: string[] = [
    `# ❄️ NDE V${NDE_DISPLAY_VERSION} 动态故事生态引擎 · 全量诊断挑刺包`,
    ``,
    `## 一、基本信息与运行态（已自动剥离 API Key 与自定义请求头）`,
    `- **导出时间**: ${stamp}`,
    `- **角色 / 玩家**: ${charName || "未知角色"} / ${userName || "Player"}`,
    `- **聊天绑定键 / 会话后缀**: \`${state.chatBindingKey}\` / \`-${state.chatSessionId}\``,
    `- **引擎总开关**: ${state.enabled ? "已开启" : "已暂停"} | **已开卷**: ${m.initialized ? `是 (F${m.initializedAtFloor})` : "否"}`,
    ...(micro.lastControllerTitles && micro.lastControllerTitles.length > 0
      ? [`- **当前动态生效世界书词条**: ${micro.lastControllerTitles.join("、")}`]
      : []),
    ...(micro.externalMemorySources && micro.externalMemorySources.length > 0
      ? [`- **外部记忆只读桥接**: 已接入（${micro.externalMemorySources.join("、")}）`]
      : []),
    ...(Array.isArray(apiSettings.ignoredWorldbooks) && apiSettings.ignoredWorldbooks.length > 0
      ? [`- **已按本忽略世界书（仅 NDE 后台）**: ${apiSettings.ignoredWorldbooks.join("、")}`]
      : []),
    ...(tokenSnapshot
      ? [
          `- **正文净化与截断体检**: 未剔除标签 ${unstrippedTags.length} 个（~${unstrippedTagTokens} tok）${unstrippedTags.length > 0 ? ` [${unstrippedTags.slice(0, 6).map((t) => `<${t.tag}>~${t.estTokens}`).join("、")}]` : ""} | 触发单楼截断上限 ${truncatedTurnCount} 轮${truncatedFloors.length > 0 ? `（${truncatedFloors.map((f) => `F${f}`).join("、")}）` : ""}`,
        ]
      : []),
    `- **大脑模型**: \`${apiSettings.brain.provider}\` / \`${apiSettings.brain.model || "未填"}\` (proxy=${apiSettings.brain.proxyMode || "auto"}, armor=${apiSettings.brain.antiRefusalMode || "tool_armor"}, max_tokens=${apiSettings.brain.maxTokens > 0 ? apiSettings.brain.maxTokens : "不限"}, 上下文预算=${apiSettings.brainContextTokenBudget || 100000} tok)`,
    `- **核销模型**: \`${apiSettings.sync.provider}\` / \`${apiSettings.sync.model || "未填"}\` (proxy=${apiSettings.sync.proxyMode || "auto"}, armor=${apiSettings.sync.antiRefusalMode || "off"}, max_tokens=${apiSettings.sync.maxTokens > 0 ? apiSettings.sync.maxTokens : "不限"})`,
    `- **调用统计**: 大脑 ${state.usage.brainCalls} 次 · 核销 ${state.usage.syncCalls} 次 · 编剧圆桌 ${state.usage.writersRoomCalls} 次（累计估算入 ~${state.usage.estimatedPromptTokens} / 出 ~${state.usage.estimatedCompletionTokens} tok）`,
    ``,
    ...requestStatus(state).map(line => "- " + line),
    "",
    `---`,
    `## 二、宏观剧作生态板（含幕后底牌全透视）`,
    `### 2.1 本卷潮汐与宏观气压 (arcWave)`,
    `- **第 ${wave.volumeNumber} 卷**: ${wave.volumeTitle || "（空）"}（潮汐相位：\`${wave.tidalPhase}\`）`,
    ...(wave.dramaticQuestion ? [`- **本卷命题**: ${wave.dramaticQuestion}`] : []),
    ...(wave.readinessNotes ? [`- **成熟度笔记**: ${wave.readinessNotes}`] : []),
    ...(wave.nextHorizonHint ? [`- **下一视野线索**: ${wave.nextHorizonHint}`] : []),
    ...(wave.nonSpoilerGuard ? [`- **远景留白护栏**: ${wave.nonSpoilerGuard}`] : []),
    ...(() => {
      const fs = formatFunnelBoardSummary(m.funnel);
      return [`- **自然收束漏斗状态 (V5.3.2)**: ${fs.modeLabel} — ${fs.detail}`];
    })(),
    ...(m.pacingNote && m.pacingNote !== m.onstageDirection
      ? [`- **当下宏观气压微调 (pacingNote)**: ${m.pacingNote}`]
      : []),
    ``,
    ...(dna.primaryAxis && dna.primaryAxis !== "待开卷解码"
      ? [
          `### 2.1b 题材基因与烈度天花板 (genreDNA · 兼容字段)`,
          `- **主轴 (A线)**: ${dna.primaryAxis}`,
          ...(dna.secondaryAxis && dna.secondaryAxis !== "待开卷解码"
            ? [`- **副轴 (B线)**: ${dna.secondaryAxis}`]
            : []),
          `- **烈度上限 / 设定丰度**: ${dna.dramaCeiling} / ${dna.loreRichness}`,
          ...(dna.toneGuardrail ? [`- **基调护栏**: ${dna.toneGuardrail}`] : []),
          ``,
        ]
      : []),
    ...(m.threads.length > 0
      ? [
          `### 兼容结构 · 活跃故事线 (threads，共 ${m.threads.length} 条)`,
          ...m.threads.map(
            (t) => `- **[${t.id} · ${t.axis}线 · ${t.status}] ${t.title}**：${t.summary}${t.nextShift ? `（下一变化：${t.nextShift}）` : ""}`
          ),
          ``,
        ]
      : []),
    ...(m.characterArcs.length > 0
      ? [
          `### 兼容结构 · 人物弧光坐标 (characterArcs，共 ${m.characterArcs.length} 条)`,
          ...m.characterArcs.map(
            (c) => `- **${c.name} (${c.id})**：铠甲「${c.armor}」｜裂隙「${c.fracture}」｜现况「${c.shiftEvidence}」｜催化门槛「${c.nextCatalyst}」`
          ),
          ``,
        ]
      : []),
    ...(m.seeds.length > 0
      ? [
          `### 兼容结构 · 四态伏笔管线 (seeds，共 ${m.seeds.length} 条，含幕后真相)`,
          ...m.seeds.map(
            (s) =>
              `- **[${s.id} · ${s.stage}]** 台前切口：${s.onstage_spark}｜语境：${s.trigger_hint}｜🔒幕后真相：${s.secret_truth}`
          ),
          ``,
        ]
      : []),
    ...(m.clocks.length > 0
      ? [
          `### 2.1c 态势时钟台账 (A03 clocks，共 ${m.clocks.length} 条)`,
          ...m.clocks.map(
            (c) =>
              `- **[${c.id} · ${CLOCK_KIND_LABELS[resolveClockKind(c)]} · ${c.progress}/${c.maxSteps}${c.overflowSteps ? `(+${c.overflowSteps}溢出)` : ""} · ${CLOCK_STATUS_LABELS[c.status] || c.status}] ${c.title}**：${c.onstage_sign ? `台前迹象「${c.onstage_sign}」｜` : ""}推进条件「${c.trigger_hint}」${c.spilloverHint || c.secret_consequence ? `｜溢出后果「${c.spilloverHint || c.secret_consequence}」` : ""}${typeof c.lastTickedFloor === "number" ? `（已计锚点：F${c.lastTickedFloor}${c.lastCountedAnchor || c.lastTickReason ? ` · ${c.lastCountedAnchor || c.lastTickReason}` : ""}）` : ""}`
          ),
          ``,
        ]
      : []),
    ...(Array.isArray(m.relationNotes) && m.relationNotes.length > 0
      ? [
          `### 2.1d 人物权限与分寸备注 (A04 relationNotes，共 ${m.relationNotes.length} 条)`,
          ...m.relationNotes.map((n) => `- **[F${n.floor}] ${n.subject}**：${n.note}`),
          ``,
        ]
      : []),
    `### 2.2 卡片盒 / 台前切口与伏笔埋线 (sparks，共 ${m.sparks.length} 条)`,
    ...(m.sparks.length > 0
      ? m.sparks.map(
          (sp) =>
            `- **[${sp.id} · ${sp.sourceType === "trace" ? `🍃伏笔埋线(${sp.sourceId || "暗线"})` : "切口"} · ${sp.status}${sp.status === "expired" ? " · ⏰已过窗" : sp.engagement === "cold" ? " · ❄️已退场" : ""}${sp.blockedLeak ? " · 🚫防漏挂起" : ""} · 已曝光${sp.shownCount}轮]** ${sp.onstage_spark}${sp.characterStance ? `｜姿态指向：${sp.characterStance}` : ""}（适用时机：${sp.trigger_hint}）`
        )
      : [`- （空）`]),
    ``,
    `### 2.2b 已埋伏笔台账（plantedTraces · 核销来源与正文留档分层）`,
    ...(Array.isArray(m.plantedTraces) && m.plantedTraces.length > 0
      ? m.plantedTraces.map((p) => {
          const badge = formatPlantedTraceProvenanceBadge(p);
          const payoffTag =
            p.status === "paid_off" ? ` · 已回收@F${p.payoffFloor ?? p.floor}` : "";
          if (p.provenanceVersion === 2) {
            const floorsTag =
              Array.isArray(p.sourceFloors) && p.sourceFloors.length > 1
                ? `F${p.floor}（覆盖楼层：F${p.sourceFloors.join("/F")}）`
                : `F${p.floor}`;
            const refMeta = [
              `Swipe #${p.swipeId}`,
              p.branchSig ? `branch:${p.branchSig.slice(0, 12)}` : "",
              Array.isArray(p.relatedFactIds) && p.relatedFactIds.length > 0
                ? `场记账本:${p.relatedFactIds.join(",")}`
                : "",
            ]
              .filter(Boolean)
              .join(" · ");
            const proseBody =
              Array.isArray(p.proseRefs) && p.proseRefs.length > 0
                ? p.proseRefs
                    .map(
                      (r) =>
                        `[F${r.floor} Swipe #${r.swipeId}${r.truncated ? "·首尾截断" : ""}] 「${r.excerpt.replace(/\s+/g, " ").trim()}」`
                    )
                    .join(" / ")
                : "（核销时未捕获正文留档）";
            const gapNote =
              Array.isArray(p.uncoveredFloors) && p.uncoveredFloors.length > 0
                ? `｜漏跑缺口：F${p.uncoveredFloors.join("/F")}`
                : "";
            return `- **[${p.id} · ${floorsTag} · ${refMeta} · 焦点：${p.focus} · ${badge}${payoffTag}]** 正文留档：${proseBody}${gapNote}｜后台原案（仅供人工追溯，未当事实传给下游）：${p.motif}${p.payoffNote ? ` → 回收：${p.payoffNote}` : ""}`;
          }
          return `- **[${p.id} · F${p.floor} · 焦点：${p.focus} · ${badge}${payoffTag}]** 历史记录：${p.echo}${p.payoffNote ? ` → 回收：${p.payoffNote}` : ""}`;
        })
      : [`- **已埋伏笔台账**: （暂无）`]),
    ``,
    `### 2.3 导演便签、后台底牌与编剧手记`,
    `- **导演便签（防剧透）**: ${m.directorPitch || "（暂无）"}`,
    `- **当期台前风向**: ${m.onstageDirection || "（暂无）"}${micro.staleOnstageDirection ? "（⚠️ 场景已翻篇，@D0 已自动静音旧风向待重编）" : ""}`,
    ...(m.arcWave.nonSpoilerGuard ? [`- **关系与分寸**: ${m.arcWave.nonSpoilerGuard}`] : []),
    ...(m.arcWave.worldGravity ? [`- **规则与成长重力**: ${m.arcWave.worldGravity}`] : []),
    ...(m.backstageVault
      ? [
          `- **🔒 后台底牌与后手（连续沿用 ${m.consecutiveVaultKeeps || 0} 盒）**:\n\`\`\`text\n${m.backstageVault}\n\`\`\``,
        ]
      : [`- **🔒 后台底牌与后手**: （暂无）`]),
    ...(m.latestBrainNotes
      ? [`- **📝 贵模型编剧手记原文**:\n\`\`\`text\n${m.latestBrainNotes}\n\`\`\``]
      : []),
    ...(Array.isArray(m.rejectedDrafts) && m.rejectedDrafts.length > 0
      ? [
          `- **🚫 玩家已否决废案黑名单 (${m.rejectedDrafts.length})**:`,
          ...m.rejectedDrafts.map((r) => `  - [F${r.floor}] ${r.summary}（否决理由：${r.reason}）`),
        ]
      : []),
    ``,
    `### 2.4 冷层 · 永久锚点碑与无损休眠事实库 (coldMilestones=${m.coldMilestones.length} / dormantFacts=${(m.dormantFacts || []).length})`,
    ...(m.coldMilestones.length > 0
      ? m.coldMilestones.map((ms) => "- " + historyInscription(ms))
      : [`- （暂无永久锚点）`]),
    ...(Array.isArray(m.dormantFacts) && m.dormantFacts.length > 0
      ? [
          ``,
          `#### 休眠事实库最近条目（总计 ${m.dormantFacts.length} 条，冷存储无损不裁切）`,
          ...m.dormantFacts.slice(-16).map((df) => formatLedgerFactLine(df)),
        ]
      : []),
    ``,
    `---`,
    `## 三、微观记账、搭档反馈与玩家钉板`,
    `- **最近核销楼层**: F${micro.lastSyncedFloor} | **距上次大脑推演**: ${micro.turnsSinceBrain} 轮${micro.inWorldTimeAnchor ? ` | **站内时间锚点**: ${micro.inWorldTimeAnchor}` : ""}`,
    ...(Array.isArray(micro.missedSyncFloors) && micro.missedSyncFloors.length > 0
      ? [`- **曾送检补核销卡片/微痕的漏跑楼层**: ${micro.missedSyncFloors.map((f) => `F${f}`).join("、")}`]
      : []),
    ...(Array.isArray(micro.unrecoveredMissedFloors) && micro.unrecoveredMissedFloors.length > 0
      ? [`- **超出补核销窗口未送检楼层**: ${micro.unrecoveredMissedFloors.map((f) => `F${f}`).join("、")}`]
      : []),
    ...(factGaps.length > 0
      ? [`- **事实流水楼层跳跨检测**: ${factGaps.join("、")}`]
      : []),
    `- **搭档唤醒判断**: \`${micro.lastPartnerWakeDecision || "no"}\`${micro.lastPartnerWakeReason ? `（${micro.lastPartnerWakeReason}）` : ""} | **下轮 @D0 路由**: \`${micro.nextD0Action || "auto"}\`${micro.nextD0Action === "decelerate" ? ` (${DECELERATE_LENS_LABELS[micro.nextDecelerateLens || "air_aftermath"]}${micro.nextNonEventAnchor ? ` · 锚点:${micro.nextNonEventAnchor}` : ""})` : Array.isArray(micro.nextD0PickIds) && micro.nextD0PickIds.length > 0 ? ` (${micro.nextD0PickIds.join("、")})` : micro.nextD0PickId ? ` (${micro.nextD0PickId})` : ""}${micro.nextD0Reason ? ` — ${micro.nextD0Reason}` : ""}`,
    ...(Array.isArray(micro.lastTrimmedPickIds) && micro.lastTrimmedPickIds.length > 0
      ? [`- **单轮切口上限裁剪记录**: 已按单轮至多 ${sanitizeD0MaxPlotSparks(apiSettings.d0MaxPlotSparks)} 主切口 + 1 微痕裁剪多余推荐：${micro.lastTrimmedPickIds.join("、")}`]
      : []),
    (() => {
      const effPressure = resolveEffectiveD0PressureMode(state, apiSettings);
      const effRhythm = resolveEffectiveRhythmProfile(state, apiSettings);
      return `- **@D0 侵入度与节奏**: 模式=\`${effPressure.mode}\`${effPressure.isChatOverride ? "（当前存档独立）" : "（继承全局）"} | 单轮主切口上限=\`${sanitizeD0MaxPlotSparks(apiSettings.d0MaxPlotSparks)}张\` | 节奏偏好=${formatRhythmProfileSummary(effRhythm.profile)}${effRhythm.isChatOverride ? "（当前存档独立）" : "（继承全局）"} | 高潮/温存自动让戏=${apiSettings.d0RespectClimaxBlank !== false ? "开启" : "关闭"} | 世界书绿灯扫描=${apiSettings.d0WorldbookScan !== false ? "开启" : "关闭"}${effPressure.mode === "auto" ? ` | 场记当前判定=\`${micro.lastD0Pressure || "subtle"}\`${micro.lastD0PressureReason ? `（${micro.lastD0PressureReason}）` : ""}` : ""}`;
    })(),
    (() => {
      const eff = resolveEffectiveNarrativeProfile(state, apiSettings);
      return `- **叙事基调与重点加强 (L3)**: ${formatNarrativeProfileSummary(eff.profile)}（${eff.isChatOverride ? "当前聊天独立设定" : "默认"}）${eff.profile.customNote ? ` | 附注：${eff.profile.customNote}` : ""}`;
    })(),
    ...(micro.partnerFieldNote
      ? [`- **搭档递交简报${typeof micro.partnerFieldNoteFloor === "number" && micro.partnerFieldNoteFloor >= 0 ? ` (F${micro.partnerFieldNoteFloor})` : ""}**: ${micro.partnerFieldNote}`]
      : []),
    ...(micro.pendingTopologyChange
      ? [`- **重大拓扑变化标记**: 是 (${micro.topologyChangeReason})`]
      : []),
    ...(typeof micro.topologyDriftFloor === "number" && micro.topologyDriftFloor >= 0
      ? [`- **最近场景漂移楼层**: F${micro.topologyDriftFloor}${micro.topologyDriftReason ? `（${micro.topologyDriftReason}）` : ""}`]
      : []),
    `- **近 8 轮张力心电图**: ${ecgStr}`,
    `- **已激活世界书 Key (${micro.activatedWorldbookKeys.length})**: ${micro.activatedWorldbookKeys.join("、") || "（无）"}`,
    ...(micro.mvuSnapshot ? [`- **MVU 变量快照**: ${micro.mvuSnapshot}`] : []),
    ...(() => {
      const anchors = state.sessionMeta?.avoidanceAnchors || [];
      if (anchors.length === 0) return [];
      return [
        `- **Session 局部避雷锚点 (${anchors.length})**: ${anchors
          .map((a) => `[F${a.floor}/${a.confidence}/TTL:${a.turnsElapsed}/${a.ttlTurns}] ${a.reason}`)
          .join("；")}`,
      ];
    })(),
    ``,
    `### 3.1 玩家愿望与禁令钉板 (directives，共 ${state.directives.length} 条)`,
    ...(state.directives.length > 0
      ? state.directives.map((d) => `- [${d.enabled ? "启用" : "停用"}] ${d.text}`)
      : [`- （无）`]),
    ``,
    `### 3.2 正文即兴新苗头 (improvSeeds，共 ${(micro.improvSeeds || []).length} 条)`,
    ...(Array.isArray(micro.improvSeeds) && micro.improvSeeds.length > 0
      ? micro.improvSeeds.map((item) => `- **F${item.floor}**: ${item.detail}`)
      : [`- （暂无）`]),
    ``,
    `### 3.3 近期轻量认知事实账本 (recentFacts，共 ${micro.recentFacts.length} 条)`,
    ...(micro.recentFacts.length > 0
      ? micro.recentFacts.map((f) => formatLedgerFactLine(f))
      : [`- （暂无）`]),
    ``,
    `---`,
    `## 四、实时注入给正文 @D0 的最终灵感罗盘（物理零剧透）`,
    "```xml",
    lastD0Text || "（当前未注入 @D0 灵感罗盘 / 本轮留白）",
    "```",
    ``,
    `### 4.1 逐轮 @D0 注入与核销审计流水 (d0AuditTrail，共 ${(state.d0AuditTrail || []).length} 条)`,
    ...(Array.isArray(state.d0AuditTrail) && state.d0AuditTrail.length > 0
      ? state.d0AuditTrail.map((entry) => {
          const planned = entry.plannedIds.length > 0 ? entry.plannedIds.join("、") : "（无）";
          const injected = entry.injectedIds.length > 0 ? entry.injectedIds.join("、") : "（无）";
          const supp =
            entry.suppressionReasons.length > 0 ? entry.suppressionReasons.join(", ") : "无";
          const outcome = entry.syncOutcome
            ? entry.syncOutcome.ok
              ? `OK(F${entry.syncOutcome.floor}·S${entry.syncOutcome.swipeId}, 核销:${entry.syncOutcome.consumedIds.join("、") || "无"}, 过期:${entry.syncOutcome.expiredIds.join("、") || "无"}, 下轮:${entry.syncOutcome.nextStageMode || "auto"}${entry.syncOutcome.factLine ? `, 实绩:${entry.syncOutcome.factLine}` : ""})`
              : `FAIL(${entry.syncOutcome.errorKind || "error"}: ${entry.syncOutcome.error || "未知"})`
            : "待 Sync 核销";
          const extraLines: string[] = [];
          if (entry.userInputExcerpt) {
            extraLines.push(`  - **玩家输入节选**: ${entry.userInputExcerpt.replace(/\s+/g, " ").trim()}`);
          }
          if (entry.d0TextExcerpt) {
            extraLines.push(
              `  - <details><summary>当轮实注 @D0 原文（${entry.d0TextExcerpt.length} 字）</summary>\n\n\`\`\`xml\n${entry.d0TextExcerpt}\n\`\`\`\n</details>`
            );
          }
          if (entry.syncOutcome?.proseExcerpt) {
            extraLines.push(
              `  - **正文节选**: ${entry.syncOutcome.proseExcerpt.replace(/\s+/g, " ").trim()}`
            );
          }
          return `- **F${entry.floor} · \`${entry.generationId}\`** (${entry.genType}) | stageMode=\`${entry.stageMode}\` | 推力=\`${entry.effectivePressure}\`${entry.hasExplicitDirectorNote ? " (含显式指令)" : ""} | 计划:\`${planned}\` → 实注:\`${injected}\` | 抑制:\`${supp}\` | 绿灯分块=${entry.scopedWorldbookScan ? "是" : "否"}\n  - **实注摘要**: ${entry.injectedD0Summary}${extraLines.length > 0 ? `\n${extraLines.join("\n")}` : ""}\n  - **Sync 回执**: ${outcome}`;
        })
      : [`- （暂无逐轮 @D0 审计流水，下次正文生成后自动记录）`]),
    ``,
    `---`,
    `## 五、编剧圆桌讨论记录 (共 ${state.writersRoom.length} 条)`,
    ...(state.writersRoom.length > 0
      ? state.writersRoom.map((msg) => {
          const props = (msg.proposals || [])
            .map((p) => `  - [${p.adopted ? "已采纳" : "待选"}] ${p.text}`)
            .join("\n");
          return `- **${msg.role === "user" ? "玩家" : "总编剧"}**: ${msg.content}${props ? `\n${props}` : ""}`;
        })
      : [`- （暂无编剧圆桌记录）`]),
    ``,
    `---`,
    `## 六、近期后台运行调试记录（含入参、思考链与原始输出，共 ${state.debugLogs.length} 条）`,
    ...(state.debugLogs.length > 0
      ? state.debugLogs.flatMap((lg, idx) => [
          `### 6.${idx + 1} [${lg.ok ? "OK" : lg.errorKind ? `FAIL · ${lg.errorKind}` : "FAIL"}] ${lg.kind} · F${lg.floor} · ${lg.model} (${lg.durationMs}ms, ~${lg.estPromptTokens + lg.estCompletionTokens} tok${lg.finishReason ? `, finish=${lg.finishReason}` : ""})`,
          ...(lg.error ? [`- **错误**: ${lg.error}`] : []),
          `<details><summary>User Prompt 预览</summary>`,
          "",
          "```text",
          lg.userPromptPreview || "（空）",
          "```",
          `</details>`,
          ...(lg.thinkingPreview
            ? [
                `<details><summary>思考链预览</summary>`,
                "",
                "```text",
                lg.thinkingPreview,
                "```",
                `</details>`,
              ]
            : []),
          /^\s*[\[{]/.test(lg.rawResponsePreview || "") ? "```json" : "```text",
          lg.rawResponsePreview || "（空）",
          "```",
          ``,
        ])
      : [`- （暂无运行记录）`]),
    ``,
    `---`,
    `## 七、我的挑刺与修改意见（请直接在此补充觉得俗套、出戏或需要调整的地方）`,
    `- `,
  ];

  return lines.join("\n");
}
