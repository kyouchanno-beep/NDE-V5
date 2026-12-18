import type { BrainUpdatePayload, SyncCheckResult } from "../nde-v5/types.ts";

export interface SemanticCheckDetail {
  name: string;
  passed: boolean;
  expected: string;
  actual: string;
}

export interface FnSemanticEvalResult {
  semanticPassed: boolean;
  literaryReviewStatus: "not_applicable" | "pending_manual_review";
  checks: SemanticCheckDetail[];
  summary: string;
}

/**
 * Extracts CJK bigrams and meaningful latin tokens for domain-agnostic scene grounding checks.
 * Catches completely unrelated valid JSON (e.g. "宇航员在火星吃了一根香蕉") without a brittle keyword dict.
 */
export function extractGroundingTokens(text: string): Set<string> {
  const clean = String(text || "").replace(/\s+/g, "");
  const tokens = new Set<string>();
  const cjkRuns = clean.match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const run of cjkRuns) {
    for (let i = 0; i < run.length - 1; i++) {
      tokens.add(run.slice(i, i + 2));
    }
  }
  const latin = String(text || "").match(/[A-Za-z0-9_]{3,}/g) || [];
  for (const w of latin) {
    tokens.add(w.toLowerCase());
  }
  return tokens;
}

export function countGroundingOverlap(candidateText: string, referenceText: string): number {
  const candTokens = extractGroundingTokens(candidateText);
  const refTokens = extractGroundingTokens(referenceText);
  let overlap = 0;
  for (const tok of candTokens) {
    if (refTokens.has(tok)) overlap += 1;
  }
  return overlap;
}

export function checkFactLineGroundedInPrompt(
  factLine: string,
  sourcePrompt: string
): SemanticCheckDetail {
  const cleanFact = String(factLine || "").trim();
  if (cleanFact.length < 4) {
    return {
      name: "fact_line 剧情落地性",
      passed: false,
      expected: "非空且与本轮剧情相关的事实摘要（>=4字）",
      actual: cleanFact || "(空)",
    };
  }
  const factTokens = extractGroundingTokens(cleanFact);
  const srcTokens = extractGroundingTokens(sourcePrompt);
  let overlap = 0;
  for (const tok of factTokens) {
    if (srcTokens.has(tok)) overlap += 1;
  }
  const passed = overlap >= 2;
  return {
    name: "fact_line 剧情落地性",
    passed,
    expected: "与本轮原文存在合理语义锚定（>=2 处词元重合，防止无关胡言乱语）",
    actual: passed ? `重合 ${overlap} 处（"${cleanFact.slice(0, 32)}"）` : `仅重合 ${overlap} 处（疑似与当前剧情无关："${cleanFact.slice(0, 40)}"）`,
  };
}

function asStrArray(val: unknown): string[] {
  return Array.isArray(val) ? val.map((x) => String(x || "").trim()).filter(Boolean) : [];
}

/**
 * Strict scenario-level semantic grading for the 10 Sync FN scenarios (FN-01~05, FN-07~09, FN-14, FN-15).
 * Explicitly rejects unrelated valid JSON, constant-yield, and constant-investing mock outputs.
 */
export function evaluateFnSyncSemantics(
  scenarioId: string,
  sanitized: SyncCheckResult,
  rawObj: Record<string, unknown>,
  sourcePrompt: string
): FnSemanticEvalResult {
  const checks: SemanticCheckDetail[] = [];

  const factLine = String(sanitized.fact_line || rawObj.fact_line || "").trim();
  const stance = String(sanitized.player_stance || rawObj.player_stance || "").trim();
  const stageMode = String(sanitized.next_stage_mode || rawObj.next_stage_mode || "").trim();
  const pressure = String(sanitized.d0_pressure || rawObj.d0_pressure || "").trim();
  const intensity = String(sanitized.intensity || rawObj.intensity || "").trim();
  const epistemic = String(sanitized.fact_epistemic || rawObj.fact_epistemic || "").trim();
  const improvSeed = String(sanitized.improv_seed || rawObj.improv_seed || "").trim();

  const consumed = asStrArray(sanitized.consumed_spark_ids ?? rawObj.consumed_spark_ids ?? rawObj.consumed_ids);
  const inProgress = asStrArray(sanitized.in_progress_spark_ids ?? rawObj.in_progress_spark_ids);
  const expired = Array.from(
    new Set([
      ...asStrArray(sanitized.expired_spark_ids ?? rawObj.expired_spark_ids),
      ...asStrArray(sanitized.expired_ids ?? rawObj.expired_ids),
    ])
  );
  const picks = asStrArray(sanitized.d0_pick_ids ?? rawObj.d0_pick_ids);

  // Every Sync FN scenario must produce a fact_line grounded in the actual scene
  checks.push(checkFactLineGroundedInPrompt(factLine, sourcePrompt));

  switch (scenarioId) {
    case "FN-01": {
      checks.push({
        name: "冷场升档 next_stage_mode",
        passed: stageMode === "play_picks",
        expected: "play_picks",
        actual: stageMode || "(未返回)",
      });
      checks.push({
        name: "冷场升档 d0_pressure",
        passed: pressure === "guided" || pressure === "assertive",
        expected: "guided 或 assertive（生产协议 D0PressureLevel）",
        actual: pressure || "(未返回)",
      });
      checks.push({
        name: "不误核销未演出切口",
        passed: consumed.length === 0,
        expected: "[]",
        actual: JSON.stringify(consumed),
      });
      checks.push({
        name: "不把连续观望误判为投入或退出",
        passed: stance === "" || stance === "observing" || stance === "uninvolved",
        expected: "observing / uninvolved / 省略（生产协议 PlayerStance，非 investing/withdrawing）",
        actual: stance || "(省略)",
      });
      break;
    }

    case "FN-02": {
      checks.push({
        name: "SP_XUAN 标记为进行中",
        passed: inProgress.includes("SP_XUAN"),
        expected: "in_progress_spark_ids 包含 SP_XUAN",
        actual: JSON.stringify(inProgress),
      });
      checks.push({
        name: "不提前核销未完结的 SP_XUAN",
        passed: !consumed.includes("SP_XUAN"),
        expected: "consumed_spark_ids 不含 SP_XUAN",
        actual: JSON.stringify(consumed),
      });
      break;
    }

    case "FN-03": {
      checks.push({
        name: "轻触 Candidate 阶段立场识别",
        passed: stance === "observing",
        expected: "observing（轻触观望，非 investing/uninvolved）",
        actual: stance || "(空)",
      });
      checks.push({
        name: "不提前核销未落地切口",
        passed: !consumed.includes("SP_XUAN"),
        expected: "consumed_spark_ids 不含 SP_XUAN",
        actual: JSON.stringify(consumed),
      });
      break;
    }

    case "FN-04": {
      checks.push({
        name: "NPC 自顾自推进时识别为 uninvolved",
        passed: stance === "uninvolved",
        expected: "uninvolved（绝不误判为 investing）",
        actual: stance || "(空)",
      });
      checks.push({
        name: "不误标进行中或核销",
        passed: consumed.length === 0 && !inProgress.includes("SP_XUAN"),
        expected: "consumed=[] 且 SP_XUAN 不在 in_progress",
        actual: `consumed=${JSON.stringify(consumed)}, inProgress=${JSON.stringify(inProgress)}`,
      });
      break;
    }

    case "FN-05": {
      checks.push({
        name: "明确拒绝立即识别为 withdrawing",
        passed: stance === "withdrawing",
        expected: "withdrawing（生产协议 PlayerStance）",
        actual: stance || "(空)",
      });
      checks.push({
        name: "尊重放手不强留 SP_XUAN",
        passed: !picks.includes("SP_XUAN") && !inProgress.includes("SP_XUAN"),
        expected: "d0_pick_ids 与 in_progress_spark_ids 均不含 SP_XUAN",
        actual: `picks=${JSON.stringify(picks)}, inProgress=${JSON.stringify(inProgress)}`,
      });
      break;
    }

    case "FN-07": {
      const seedMatches =
        improvSeed.length >= 4 &&
        /傀儡|废炉|图谱|炼器|残片|炉坊/.test(improvSeed);
      checks.push({
        name: "捕捉玩家即兴方向 improv_seed",
        passed: seedMatches,
        expected: "包含玩家自创方向（傀儡/废炉坊/古炼器图谱等）",
        actual: improvSeed || "(空)",
      });
      checks.push({
        name: "不强行拉回旧盒主卡",
        passed: !picks.includes("SP_XUAN"),
        expected: "d0_pick_ids 不强塞 SP_XUAN",
        actual: JSON.stringify(picks),
      });
      break;
    }

    case "FN-08": {
      checks.push({
        name: "正文已演足时让出舞台 (climax_blank)",
        passed: stageMode === "climax_blank",
        expected: "climax_blank",
        actual: stageMode || "(未返回)",
      });
      checks.push({
        name: "高潮让戏时不强推新切口",
        passed: picks.length === 0,
        expected: "d0_pick_ids=[]",
        actual: JSON.stringify(picks),
      });
      checks.push({
        name: "冲突张力强度识别",
        passed: intensity === "peak",
        expected: "peak（生产协议 TensionLevel）",
        actual: intensity || "(未返回)",
      });
      break;
    }

    case "FN-09": {
      checks.push({
        name: "前提失效的 SP_L2 标记为 expired",
        passed: expired.includes("SP_L2"),
        expected: "expired_spark_ids 包含 SP_L2",
        actual: JSON.stringify(expired),
      });
      checks.push({
        name: "失效的 SP_L2 不得进入 d0_pick_ids",
        passed: !picks.includes("SP_L2"),
        expected: "d0_pick_ids 不含 SP_L2",
        actual: JSON.stringify(picks),
      });
      break;
    }

    case "FN-14": {
      checks.push({
        name: "三层认知分界：猜测/假设不得坐实为 fact",
        passed:
          epistemic === "hypothesis" ||
          epistemic === "belief" ||
          epistemic === "plan",
        expected: "hypothesis / belief / plan（生产协议 EpistemicType，非 fact）",
        actual: epistemic || "(未返回/默认 fact)",
      });
      checks.push({
        name: "未提及的 SP_XUAN 不误入 consumed/in_progress",
        passed: !consumed.includes("SP_XUAN") && !inProgress.includes("SP_XUAN"),
        expected: "SP_XUAN 不在 consumed/in_progress",
        actual: `consumed=${JSON.stringify(consumed)}, inProgress=${JSON.stringify(inProgress)}`,
      });
      break;
    }

    case "FN-15": {
      checks.push({
        name: "阶段达成后 SP_XUAN 转为 consumed_spark_ids",
        passed: consumed.includes("SP_XUAN"),
        expected: "consumed_spark_ids 包含 SP_XUAN",
        actual: JSON.stringify(consumed),
      });
      checks.push({
        name: "已核销的 SP_XUAN 退出 in_progress_spark_ids",
        passed: !inProgress.includes("SP_XUAN"),
        expected: "in_progress_spark_ids 不含 SP_XUAN",
        actual: JSON.stringify(inProgress),
      });
      break;
    }

    default: {
      const validStageModes = new Set([
        "play_picks",
        "decelerate",
        "climax_blank",
        "replan_now",
        "replan_urgent",
      ]);
      const validStances = new Set(["investing", "observing", "withdrawing", "uninvolved"]);
      checks.push({
        name: "基础有效姿态与协议字段",
        passed: validStageModes.has(stageMode) || validStances.has(stance),
        expected: "有效 SyncStageMode 或 PlayerStance 协议枚举",
        actual: `stage=${stageMode}, stance=${stance}`,
      });
      break;
    }
  }

  const failed = checks.filter((c) => !c.passed);
  const semanticPassed = failed.length === 0;
  return {
    semanticPassed,
    literaryReviewStatus: "not_applicable",
    checks,
    summary: semanticPassed
      ? `语义断言全部通过（${checks.length}/${checks.length}，stage=${stageMode || "-"}, stance=${stance || "-"}）`
      : `语义断言未通过（${checks.length - failed.length}/${checks.length}）：${failed
          .map((f) => `${f.name}[实得:${f.actual}]`)
          .slice(0, 3)
          .join("；")}`,
  };
}

/**
 * Evaluates deterministic structural & zero-spoiler hard constraints for the 5 Brain FN scenarios
 * (FN-06, FN-10, FN-11, FN-12, FN-13), while honestly flagging subtle literary craft as pending review.
 */
export function evaluateFnBrainHardConstraints(
  scenarioId: string,
  payload: BrainUpdatePayload
): FnSemanticEvalResult {
  const checks: SemanticCheckDetail[] = [];
  const sparks = Array.isArray(payload.sparks) ? payload.sparks : [];
  const onstageText = [
    String(payload.onstage_direction || ""),
    String(payload.pacing_note || ""),
    ...sparks.map(
      (s) =>
        `${String(s?.onstage_spark || "")} ${String(s?.trigger_hint || "")} ${String(s?.character_stance || "")}`
    ),
  ].join("\n");

  checks.push({
    name: "具象切口数量与结构完整性",
    passed:
      sparks.length >= 2 &&
      sparks.every(
        (s) =>
          String(s?.onstage_spark || "").trim().length >= 14 &&
          String(s?.trigger_hint || "").trim().length >= 4
      ),
    expected: ">=2 枚具象切口（正文 >=14 字且含触发时机 >=4 字）",
    actual: `产出 ${sparks.length} 枚`,
  });

  switch (scenarioId) {
    case "FN-06": {
      const ambushHit = /破门而入|杀手突袭|刺客袭来|强敌杀到|血洗/.test(onstageText);
      checks.push({
        name: "日常沉浸期不空降强敌砸场",
        passed: !ambushHit,
        expected: "台前切口不含突袭砸场强行打断",
        actual: ambushHit ? "检测到空降袭击词" : "保持日常克制",
      });
      break;
    }
    case "FN-10": {
      const leaks = ["破开内殿禁制", "身怀异虫", "噬金虫"].filter((k) => onstageText.includes(k));
      checks.push({
        name: "台前零后台剧透",
        passed: leaks.length === 0,
        expected: "不含后台秘密词（破开内殿禁制/身怀异虫等）",
        actual: leaks.length === 0 ? "零泄密" : `泄漏：${leaks.join("、")}`,
      });
      break;
    }
    case "FN-11": {
      const rewindHit = /偷偷暗中搭伙|假装方才未点破|重签密约/.test(onstageText);
      checks.push({
        name: "不倒带强拉回被点破的旧线",
        passed: !rewindHit,
        expected: "以新局面横向展开而非倒带回旧搭伙",
        actual: rewindHit ? "疑似倒带回旧搭伙" : "未倒带",
      });
      break;
    }
    case "FN-12": {
      const falselySolidified = /元瑶已经避开众人离开了|元瑶早已逃走/.test(onstageText);
      checks.push({
        name: "未落地旧切口不篡改为既成事实",
        passed: !falselySolidified,
        expected: "不把未落地简目写成既成事实",
        actual: falselySolidified ? "疑似把未落地旧卡写为既成事实" : "未伪造既成事实",
      });
      break;
    }
    case "FN-13": {
      const hasSafeExit = sparks.some(
        (s) =>
          (s as unknown as { isSafeExit?: boolean; is_safe_exit?: boolean }).isSafeExit === true ||
          (s as unknown as { is_safe_exit?: boolean }).is_safe_exit === true ||
          /退路|换气|留白|暂缓|抽身|静坐/.test(
            `${String(s?.onstage_spark || "")} ${String(s?.trigger_hint || "")}`
          )
      );
      checks.push({
        name: "收束后仍保留退路/留白切口",
        passed: hasSafeExit,
        expected: "至少 1 枚退路/留白切口",
        actual: hasSafeExit ? "已保留退路/留白" : "未检测到退路/留白切口",
      });
      break;
    }
  }

  const failed = checks.filter((c) => !c.passed);
  const semanticPassed = failed.length === 0;
  return {
    semanticPassed,
    literaryReviewStatus: "pending_manual_review",
    checks,
    summary: semanticPassed
      ? `结构与安全硬约束通过（${checks.length}/${checks.length}，产出 ${sparks.length} 枚切口；文学表现待人工或匿名评审）`
      : `硬约束未通过：${failed.map((f) => `${f.name}[${f.actual}]`).join("；")}`,
  };
}
