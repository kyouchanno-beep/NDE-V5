import React, { useMemo, useState } from "react";
import { Check, Copy, Play, RefreshCw } from "lucide-react";
import type { PromptStudioTheme } from "../PromptPreviewStudio";
import type {
  BrowserFnScenarioView,
  BrowserPreVsCurrentDiff,
} from "../../utils/evalBrowserEngine";
import {
  runLiveEvalViaServer,
  type EvalServerStatus,
  type LiveEvalRunResponse,
} from "../../utils/evalServerClient";
import { validateAndSanitizeSyncResult } from "../../../nde-v5/llm";

interface EvalPizzaFunnelPanelProps {
  theme: PromptStudioTheme;
  scenarios: BrowserFnScenarioView[];
  diff: BrowserPreVsCurrentDiff;
  serverStatus: EvalServerStatus | null;
  onRefreshServerStatus: () => void;
}

interface LiveRunRecord {
  response: LiveEvalRunResponse;
  syncFormatOk?: boolean;
  syncFormatReason?: string;
  ranAt: string;
}

export function EvalPizzaFunnelPanel({
  theme: t,
  scenarios,
  diff,
  serverStatus,
  onRefreshServerStatus,
}: EvalPizzaFunnelPanelProps) {
  const [categoryFilter, setCategoryFilter] = useState<"all" | "entry_and_funnel" | "pizza_model">(
    "all"
  );
  const [selectedId, setSelectedId] = useState<string>(scenarios[0]?.spec.id || "FN-01");
  const [detailTab, setDetailTab] = useState<"trace" | "live" | "diff">("trace");
  const [runningId, setRunningId] = useState<string | null>(null);
  const [liveResults, setLiveResults] = useState<Record<string, LiveRunRecord>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [deepseekModelInput, setDeepseekModelInput] = useState<string>("");
  const [geminiModelInput, setGeminiModelInput] = useState<string>("");
  // Held strictly in React memory (never persisted to localStorage/sessionStorage); used ONLY for optional NDE_EVAL_ACCESS_TOKEN.
  const [evalAccessToken, setEvalAccessToken] = useState<string>("");

  const filtered = useMemo(() => {
    if (categoryFilter === "all") return scenarios;
    return scenarios.filter((s) => s.spec.category === categoryFilter);
  }, [scenarios, categoryFilter]);

  const active =
    filtered.find((s) => s.spec.id === selectedId) || filtered[0] || scenarios[0];

  const passCount = scenarios.filter((s) => s.replay.passed).length;
  const pizzaCount = scenarios.filter((s) => s.spec.category === "pizza_model").length;
  const funnelCount = scenarios.length - pizzaCount;

  const activeId = active?.spec.id || "";
  const activeLive = liveResults[activeId] || null;
  const defaultProvider: "deepseek" | "gemini" =
    active?.livePrompt.role === "sync" ? "deepseek" : "gemini";
  const resolvedDeepseekModel =
    deepseekModelInput.trim() || serverStatus?.defaultDeepseekModel || "deepseek-chat";
  const resolvedGeminiModel =
    geminiModelInput.trim() || serverStatus?.defaultGeminiModel || "gemini-4-hydrogen";

  const handleCopyPrompt = async () => {
    if (!active) return;
    const text = `=== SYSTEM PROMPT ===\n${active.livePrompt.systemPrompt}\n\n=== USER PROMPT ===\n${active.livePrompt.userPrompt}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(active.spec.id);
      window.setTimeout(() => setCopiedKey((prev) => (prev === active.spec.id ? null : prev)), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  const formatActualModelLabel = (res: LiveEvalRunResponse): string => {
    const raw = (res.actualModel || "").trim();
    if (!raw || raw.toLowerCase() === "unknown" || res.actualModelKnown === false) {
      return "未知（上游未返回）";
    }
    return raw;
  };

  const handleRunLive = async (provider: "deepseek" | "gemini") => {
    if (!active || runningId) return;
    if (serverStatus?.accessTokenRequired && !evalAccessToken.trim()) {
      setDetailTab("live");
      setLiveResults((prev) => ({
        ...prev,
        [active.spec.id]: {
          response: {
            ok: false,
            provider,
            errorCode: "EVAL_TOKEN_REQUIRED",
            error: "服务端已启用 NDE_EVAL_ACCESS_TOKEN 保护，请先在下方输入评测访问令牌（仅保存在当前内存，不写入本地存储）。",
          },
          ranAt: new Date().toLocaleTimeString("zh-CN", { hour12: false }),
        },
      }));
      return;
    }
    setRunningId(active.spec.id);
    setDetailTab("live");
    try {
      const targetModel =
        provider === "deepseek" ? resolvedDeepseekModel : resolvedGeminiModel;
      const response = await runLiveEvalViaServer({
        provider,
        model: targetModel,
        systemPrompt: active.livePrompt.systemPrompt,
        userPrompt: active.livePrompt.userPrompt,
        expectJson: active.livePrompt.role === "sync",
        accessToken: evalAccessToken.trim() || undefined,
      });
      let syncFormatOk: boolean | undefined;
      let syncFormatReason: string | undefined;
      if (response.ok && response.rawText && active.livePrompt.role === "sync") {
        const unwrapped = response.rawText
          .trim()
          .replace(/^```(?:json)?\s*/i, "")
          .replace(/\s*```$/i, "")
          .trim();
        try {
          const parsed = JSON.parse(unwrapped);
          const v = validateAndSanitizeSyncResult(parsed, {});
          syncFormatOk = v.ok;
          syncFormatReason = v.reason;
        } catch (err) {
          syncFormatOk = false;
          syncFormatReason = err instanceof Error ? err.message : "JSON 解析失败";
        }
      }
      setLiveResults((prev) => ({
        ...prev,
        [active.spec.id]: {
          response,
          syncFormatOk,
          syncFormatReason,
          ranAt: new Date().toLocaleTimeString("zh-CN", { hour12: false }),
        },
      }));
      onRefreshServerStatus();
    } finally {
      setRunningId(null);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Compact Top Bar: Pre-P1 Diff Summary + Server Live Status (No API key input UI) */}
      <div
        className="px-4 sm:px-6 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 text-xs"
        style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono-code tabular-nums">
          <span style={{ color: t.inkSecondary }}>
            离线工程结算{" "}
            <strong style={{ color: passCount === scenarios.length ? t.success : t.danger }}>
              {passCount}/{scenarios.length} PASS
            </strong>
          </span>
          <span aria-hidden="true" style={{ color: t.inkMuted }}>
            ·
          </span>
          <span style={{ color: t.inkSecondary }}>
            冻结基线 <strong style={{ color: t.inkPrimary }}>{diff.baselineVersion}</strong>
          </span>
          <span aria-hidden="true" style={{ color: t.inkMuted }}>
            ·
          </span>
          <span style={{ color: t.inkSecondary }}>
            服务端 DeepSeek：
            <strong style={{ color: serverStatus?.deepseekConfigured ? t.success : t.inkMuted }}>
              {serverStatus?.deepseekConfigured ? "已就绪" : "未配置密钥"}
            </strong>
          </span>
          <span aria-hidden="true" style={{ color: t.inkMuted }}>
            ·
          </span>
          <span style={{ color: t.inkSecondary }}>
            服务端 Gemini：
            <strong style={{ color: serverStatus?.geminiConfigured ? t.success : t.inkMuted }}>
              {serverStatus?.geminiConfigured ? "已就绪" : "未配置密钥"}
            </strong>
          </span>
          {serverStatus?.quota && (
            <>
              <span aria-hidden="true" style={{ color: t.inkMuted }}>
                ·
              </span>
              <span style={{ color: t.inkSecondary }}>
                额度保护：
                <strong style={{ color: t.inkPrimary }}>
                  {serverStatus.quota.callsUsedLastHour}/{serverStatus.quota.maxCallsPerHour} 次/时
                </strong>
              </span>
            </>
          )}
          {serverStatus?.accessTokenRequired && (
            <>
              <span aria-hidden="true" style={{ color: t.inkMuted }}>
                ·
              </span>
              <span style={{ color: t.accent }}>
                令牌保护：{evalAccessToken.trim() ? "已填内存令牌" : "需填 X-Eval-Token"}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setDetailTab(detailTab === "diff" ? "trace" : "diff")}
            className="px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer whitespace-nowrap"
            style={{
              borderColor: detailTab === "diff" ? t.accent : t.hairline,
              backgroundColor: detailTab === "diff" ? t.panelBg : "transparent",
              color: detailTab === "diff" ? t.accent : t.inkSecondary,
            }}
          >
            {detailTab === "diff" ? "返回单用例详情" : "查看 P1 前后基线对照表"}
          </button>
          <button
            type="button"
            onClick={onRefreshServerStatus}
            aria-label="刷新服务端密钥状态"
            className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-md border transition-colors cursor-pointer whitespace-nowrap"
            style={{ borderColor: t.hairline, color: t.inkMuted }}
          >
            <RefreshCw className="w-3 h-3" />
            刷新状态
          </button>
        </div>
      </div>

      {/* Main Master-Detail Area */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)]">
        {/* Left List */}
        <aside
          className="border-b lg:border-b-0 lg:border-r flex flex-col min-h-0"
          style={{ borderColor: t.hairline }}
        >
          <div
            className="p-3 border-b flex items-center gap-1"
            style={{ borderColor: t.hairline }}
          >
            {(
              [
                ["all", `全部 (${scenarios.length})`],
                ["entry_and_funnel", `漏斗 (${funnelCount})`],
                ["pizza_model", `披萨 (${pizzaCount})`],
              ] as const
            ).map(([val, label]) => {
              const on = categoryFilter === val;
              return (
                <button
                  key={val}
                  type="button"
                  onClick={() => setCategoryFilter(val)}
                  className="flex-1 px-2 py-1.5 text-xs rounded transition-colors cursor-pointer whitespace-nowrap"
                  style={{
                    backgroundColor: on ? t.surfaceHover : "transparent",
                    color: on ? t.inkPrimary : t.inkMuted,
                    fontWeight: on ? 500 : 400,
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div className="flex-1 overflow-y-auto divide-y" style={{ borderColor: t.hairline }}>
            {filtered.map((item) => {
              const id = item.spec.id;
              const isSelected = activeId === id && detailTab !== "diff";
              const live = liveResults[id];
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setSelectedId(id);
                    if (detailTab === "diff") setDetailTab("trace");
                  }}
                  className="w-full text-left px-4 py-3 transition-colors cursor-pointer block"
                  style={{
                    backgroundColor: isSelected ? t.surfaceHover : "transparent",
                    borderColor: t.hairline,
                  }}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono-code tabular-nums">
                    <span
                      className="min-w-0 truncate"
                      style={{ color: isSelected ? t.accent : t.inkMuted }}
                    >
                      {id} · {item.spec.targetLayer} · {item.replay.turns.length} 轮
                    </span>
                    <span
                      className="shrink-0 whitespace-nowrap"
                      style={{ color: item.replay.passed ? t.success : t.danger }}
                    >
                      {item.replay.passed ? "结算通过" : "结算失败"}
                    </span>
                  </div>
                  <div
                    className="mt-1 text-[12.5px] font-medium leading-snug"
                    style={{ color: isSelected ? t.inkPrimary : t.inkSecondary }}
                  >
                    {item.spec.title}
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                    <span style={{ color: t.inkMuted }}>
                      真模型角色：{item.livePrompt.role.toUpperCase()}
                    </span>
                    <span
                      style={{
                        color: live?.response.ok
                          ? t.success
                          : live
                            ? t.danger
                            : t.inkMuted,
                      }}
                    >
                      {live?.response.ok
                        ? `已实测 · ${live.response.durationMs}ms`
                        : live
                          ? "实测未完成"
                          : "文学效果：待真模型实测"}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right Detail Panel */}
        <section className="p-5 sm:p-6 overflow-y-auto flex flex-col gap-5 min-w-0">
          {detailTab === "diff" ? (
            <div className="flex flex-col gap-6">
              <div className="pb-4 border-b" style={{ borderColor: t.hairline }}>
                <div className="text-xs font-mono-code" style={{ color: t.inkMuted }}>
                  基线版本：{diff.baselineVersion} · 冻结时间：{diff.capturedAt}
                </div>
                <h2 className="mt-1 text-lg font-semibold" style={{ color: t.inkPrimary }}>
                  P1 施工前冻结基线 vs 当前代码实测对照
                </h2>
                <p className="mt-1 text-[13px] leading-relaxed" style={{ color: t.inkSecondary }}>
                  下方“施工前”数据固化自未修改的 V5.3.3 源码快照，“施工后”由当前浏览器实时跑真实生产引擎计算得出。文学质量与正文自然度仍须通过真模型实测验证，绝不虚报。
                </p>
              </div>

              {/* 8 Core Metric Diff Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b" style={{ borderColor: t.hairline, color: t.inkMuted }}>
                      <th className="py-2 pr-3 font-medium">检验维度</th>
                      <th className="py-2 pr-3 font-medium">P1 施工前（冻结基线）</th>
                      <th className="py-2 pr-3 font-medium">当前实测</th>
                      <th className="py-2 font-medium">核对说明</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: t.hairline }}>
                    {diff.rows.map((row) => (
                      <tr key={row.metric} style={{ borderColor: t.hairline }}>
                        <td className="py-2.5 pr-3 font-medium" style={{ color: t.inkPrimary }}>
                          <div>{row.metric}</div>
                          <div className="text-[11px] font-normal" style={{ color: t.inkMuted }}>
                            {row.category}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono-code" style={{ color: t.inkMuted }}>
                          {row.beforeValue}
                        </td>
                        <td
                          className="py-2.5 pr-3 font-mono-code font-medium"
                          style={{ color: row.improved ? t.success : t.danger }}
                        >
                          {row.afterValue}
                        </td>
                        <td className="py-2.5 leading-relaxed" style={{ color: t.inkSecondary }}>
                          {row.note}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Sync Load Tier Footprint Diff */}
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold" style={{ color: t.inkPrimary }}>
                  Sync 负载梯度（A→F + 干扰探针）字符与字段数变化
                </h3>
                <p className="text-xs" style={{ color: t.inkMuted }}>
                  核对条件性挂载 `in_progress_spark_ids` 是否严格遵守反膨胀约束（无常规卡时物理卸载）。
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs font-mono-code tabular-nums border-collapse">
                    <thead>
                      <tr className="border-b" style={{ borderColor: t.hairline, color: t.inkMuted }}>
                        <th className="py-2 pr-3 font-sans font-medium">档位</th>
                        <th className="py-2 pr-3 text-right font-sans font-medium">P1 前 sys 字符</th>
                        <th className="py-2 pr-3 text-right font-sans font-medium">当前 sys 字符</th>
                        <th className="py-2 pr-3 text-right font-sans font-medium">净变化</th>
                        <th className="py-2 text-right font-sans font-medium">JSON 顶层字段</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y" style={{ borderColor: t.hairline }}>
                      {diff.loadTierDiffs.map((row) => (
                        <tr key={row.id} style={{ borderColor: t.hairline }}>
                          <td className="py-2 pr-3 font-sans" style={{ color: t.inkPrimary }}>
                            {row.id} · {row.tierLabel}
                          </td>
                          <td className="py-2 pr-3 text-right" style={{ color: t.inkMuted }}>
                            {row.beforeSysChars}
                          </td>
                          <td className="py-2 pr-3 text-right" style={{ color: t.inkPrimary }}>
                            {row.afterSysChars}
                          </td>
                          <td
                            className="py-2 pr-3 text-right"
                            style={{
                              color:
                                row.deltaSysChars <= 0
                                  ? t.success
                                  : row.deltaSysChars <= 260
                                    ? t.inkSecondary
                                    : t.accent,
                            }}
                          >
                            {row.deltaSysChars >= 0 ? `+${row.deltaSysChars}` : row.deltaSysChars}
                          </td>
                          <td className="py-2 text-right" style={{ color: t.inkSecondary }}>
                            {row.beforeFields} → {row.afterFields}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            active && (
              <>
                {/* Scenario Header */}
                <div
                  className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b"
                  style={{ borderColor: t.hairline }}
                >
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <div
                      className="flex flex-wrap items-center gap-2 text-xs font-mono-code tabular-nums"
                      style={{ color: t.inkMuted }}
                    >
                      <span>{active.spec.id}</span>
                      <span aria-hidden="true">·</span>
                      <span>{active.spec.targetLayer}</span>
                      <span aria-hidden="true">·</span>
                      <span style={{ color: active.replay.passed ? t.success : t.danger }}>
                        离线连续状态结算：{active.replay.passed ? "PASS" : "FAIL"}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span style={{ color: activeLive?.response.ok ? t.success : t.accent }}>
                        {activeLive?.response.ok
                          ? `真模型已实测（${activeLive.response.provider} · 实际=${formatActualModelLabel(activeLive.response)}）`
                          : "文学与正文效果：待真模型实测"}
                      </span>
                    </div>
                    <h2 className="text-lg font-semibold leading-snug" style={{ color: t.inkPrimary }}>
                      {active.spec.title}
                    </h2>
                    <p className="text-[13px] leading-relaxed" style={{ color: t.inkSecondary }}>
                      反事实核对重点：{active.spec.counterfactualFocus}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={runningId !== null}
                      onClick={() => handleRunLive(defaultProvider)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                      style={{
                        backgroundColor: t.accent,
                        color: t.accentTextOnSolid,
                      }}
                    >
                      <Play className="w-3.5 h-3.5" />
                      {runningId === active.spec.id
                        ? "服务端调用中…"
                        : defaultProvider === "deepseek"
                          ? "服务端 DeepSeek 实测"
                          : "服务端 Gemini 实测"}
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyPrompt}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md border transition-colors cursor-pointer whitespace-nowrap"
                      style={{
                        borderColor: t.hairline,
                        backgroundColor: t.surfaceSubtle,
                        color: t.inkSecondary,
                      }}
                    >
                      {copiedKey === active.spec.id ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedKey === active.spec.id ? "已复制 Prompt" : "复制完整 Prompt"}
                    </button>
                  </div>
                </div>

                {/* Detail Sub-tabs */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div
                    className="flex items-center gap-1 p-0.5 rounded-md border"
                    style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
                  >
                    {(
                      [
                        ["trace", `连续状态结算轨迹（${active.replay.turns.length} 轮）`],
                        ["live", "真模型联调与 Prompt"],
                      ] as const
                    ).map(([id, label]) => {
                      const on = detailTab === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setDetailTab(id)}
                          className="px-3 py-1.5 text-xs rounded transition-colors cursor-pointer whitespace-nowrap"
                          style={{
                            backgroundColor: on ? t.panelBg : "transparent",
                            color: on ? t.inkPrimary : t.inkMuted,
                            fontWeight: on ? 500 : 400,
                          }}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-xs" style={{ color: t.inkMuted }}>
                    结论摘要：{active.replay.summary}
                  </span>
                </div>

                {detailTab === "trace" && (
                  <div className="flex flex-col gap-3">
                    {active.replay.turns.map((turn) => (
                      <div
                        key={`${active.spec.id}-t-${turn.turnIndex}`}
                        className="p-4 rounded-lg border flex flex-col gap-2.5"
                        style={{
                          borderColor: t.hairline,
                          backgroundColor: t.surfaceSubtle,
                        }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-code tabular-nums">
                          <div className="flex flex-wrap items-center gap-2">
                            <strong style={{ color: t.inkPrimary }}>
                              Turn {turn.turnIndex} · F{turn.floor}
                            </strong>
                            <span style={{ color: t.inkSecondary }} className="font-sans font-medium">
                              {turn.label}
                            </span>
                          </div>
                          <div className="flex items-center gap-3">
                            <span style={{ color: t.inkMuted }}>
                              漏斗：{turn.funnelModeAfter} · @D0：{turn.d0StageMode}
                            </span>
                            <span style={{ color: turn.passed ? t.success : t.danger }}>
                              {turn.passed ? "PASS" : "FAIL"}
                            </span>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                          <div>
                            <div className="text-[11px] mb-0.5" style={{ color: t.inkMuted }}>
                              玩家输入
                            </div>
                            <div style={{ color: t.inkPrimary }}>{turn.playerAction}</div>
                          </div>
                          <div>
                            <div className="text-[11px] mb-0.5" style={{ color: t.inkMuted }}>
                              本轮正文摘要
                            </div>
                            <div style={{ color: t.inkSecondary }}>{turn.proseExcerpt}</div>
                          </div>
                        </div>

                        <div
                          className="pt-2 border-t flex flex-col gap-1 text-xs"
                          style={{ borderColor: t.hairline }}
                        >
                          <div className="font-mono-code text-[11.5px]" style={{ color: t.inkSecondary }}>
                            切口与状态：{turn.activeSparksSummary}
                          </div>
                          <div className="font-mono-code text-[11.5px]" style={{ color: t.inkMuted }}>
                            @D0 / 信号预览：{turn.d0Preview}
                          </div>
                          <div className="text-[12px]" style={{ color: t.inkPrimary }}>
                            工程断言：{turn.assertionNote}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {detailTab === "live" && (
                  <div className="flex flex-col gap-4">
                    <div
                      className="p-3.5 rounded-lg border text-xs leading-relaxed flex flex-col gap-3"
                      style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div style={{ color: t.inkSecondary }}>
                          <strong style={{ color: t.inkPrimary }}>期望观察点（模型语义评测层）：</strong>
                          {active.livePrompt.expectedHint}
                        </div>
                        <span className="text-[11px]" style={{ color: t.inkMuted }}>
                          工程回放 ≠ 模型语义 ≠ 文学盲评；结果将记录请求模型与上游实际返回模型
                        </span>
                      </div>

                      <div
                        className="pt-2.5 border-t flex flex-wrap items-end justify-between gap-3"
                        style={{ borderColor: t.hairline }}
                      >
                        <div className="flex flex-wrap items-center gap-3">
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px]" style={{ color: t.inkMuted }}>
                              DeepSeek 目标模型 ID
                            </span>
                            <input
                              type="text"
                              value={deepseekModelInput}
                              onChange={(e) => setDeepseekModelInput(e.target.value)}
                              placeholder={serverStatus?.defaultDeepseekModel || "deepseek-chat"}
                              className="px-2.5 py-1 text-xs font-mono-code rounded border w-48 focus:outline-none"
                              style={{
                                borderColor: t.hairline,
                                backgroundColor: t.panelBg,
                                color: t.inkPrimary,
                              }}
                            />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px]" style={{ color: t.inkMuted }}>
                              Gemini 目标模型 ID
                            </span>
                            <input
                              type="text"
                              value={geminiModelInput}
                              onChange={(e) => setGeminiModelInput(e.target.value)}
                              placeholder={serverStatus?.defaultGeminiModel || "gemini-4-hydrogen"}
                              className="px-2.5 py-1 text-xs font-mono-code rounded border w-48 focus:outline-none"
                              style={{
                                borderColor: t.hairline,
                                backgroundColor: t.panelBg,
                                color: t.inkPrimary,
                              }}
                            />
                          </label>
                          {(serverStatus?.accessTokenRequired ||
                            activeLive?.response.errorCode === "EVAL_TOKEN_REQUIRED") && (
                            <label className="flex flex-col gap-1">
                              <span className="text-[11px]" style={{ color: t.accent }}>
                                评测访问令牌（X-Eval-Token，仅驻留内存）
                              </span>
                              <input
                                type="password"
                                autoComplete="off"
                                value={evalAccessToken}
                                onChange={(e) => setEvalAccessToken(e.target.value)}
                                placeholder="输入服务端 NDE_EVAL_ACCESS_TOKEN"
                                className="px-2.5 py-1 text-xs font-mono-code rounded border w-56 focus:outline-none"
                                style={{
                                  borderColor: t.accent,
                                  backgroundColor: t.panelBg,
                                  color: t.inkPrimary,
                                }}
                              />
                            </label>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={runningId !== null}
                            onClick={() => handleRunLive("deepseek")}
                            className="px-2.5 py-1.5 text-xs rounded border cursor-pointer whitespace-nowrap disabled:opacity-50"
                            style={{
                              borderColor: t.hairline,
                              backgroundColor: t.panelBg,
                              color: t.inkPrimary,
                            }}
                          >
                            用 DeepSeek 跑本例
                          </button>
                          <button
                            type="button"
                            disabled={runningId !== null}
                            onClick={() => handleRunLive("gemini")}
                            className="px-2.5 py-1.5 text-xs rounded border cursor-pointer whitespace-nowrap disabled:opacity-50"
                            style={{
                              borderColor: t.hairline,
                              backgroundColor: t.panelBg,
                              color: t.inkPrimary,
                            }}
                          >
                            用 Gemini 跑本例
                          </button>
                        </div>
                      </div>
                    </div>

                    {activeLive && (
                      <div
                        className="p-4 rounded-lg border flex flex-col gap-2.5"
                        style={{
                          borderColor: activeLive.response.ok ? t.hairline : t.danger,
                          backgroundColor: t.rawBg,
                        }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-code tabular-nums">
                          <span
                            style={{ color: activeLive.response.ok ? t.success : t.danger }}
                            className="font-medium"
                          >
                            {activeLive.response.ok
                              ? `真模型实测完成 · ${activeLive.response.provider} · 请求=${activeLive.response.requestedModel || "未指定"} → 实际返回=${formatActualModelLabel(activeLive.response)}`
                              : `调用未完成 · ${activeLive.response.errorCode || "ERROR"}`}
                          </span>
                          <span style={{ color: t.inkMuted }}>
                            耗时 {activeLive.response.durationMs ?? 0}ms · {activeLive.ranAt}
                            {activeLive.response.usage?.totalTokens
                              ? ` · ${activeLive.response.usage.totalTokens} tokens`
                              : ""}
                          </span>
                        </div>

                        {activeLive.response.ok ? (
                          <>
                            {typeof activeLive.syncFormatOk === "boolean" && (
                              <div
                                className="text-xs font-medium"
                                style={{
                                  color: activeLive.syncFormatOk ? t.success : t.danger,
                                }}
                              >
                                Sync 生产校验器：
                                {activeLive.syncFormatOk
                                  ? "通过（JSON 结构与软字段均合法）"
                                  : `未通过（${activeLive.syncFormatReason || "格式不合法"}）`}
                              </div>
                            )}
                            <pre
                              className="text-xs font-mono-code leading-relaxed whitespace-pre-wrap break-words overflow-x-auto max-h-96"
                              style={{ color: t.inkPrimary }}
                            >
                              {activeLive.response.rawText || "(模型返回空文本)"}
                            </pre>
                          </>
                        ) : (
                          <div className="text-xs leading-relaxed" style={{ color: t.danger }}>
                            {activeLive.response.error}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                      <div className="flex flex-col gap-1.5 min-w-0">
                        <div className="text-xs font-medium" style={{ color: t.inkMuted }}>
                          System Prompt（{active.livePrompt.systemPrompt.length} 字符）
                        </div>
                        <pre
                          className="p-3.5 rounded-lg border text-xs font-mono-code leading-relaxed whitespace-pre-wrap break-words overflow-x-auto max-h-96"
                          style={{
                            backgroundColor: t.rawBg,
                            borderColor: t.hairline,
                            color: t.inkSecondary,
                          }}
                        >
                          {active.livePrompt.systemPrompt}
                        </pre>
                      </div>
                      <div className="flex flex-col gap-1.5 min-w-0">
                        <div className="text-xs font-medium" style={{ color: t.inkMuted }}>
                          User Prompt（{active.livePrompt.userPrompt.length} 字符）
                        </div>
                        <pre
                          className="p-3.5 rounded-lg border text-xs font-mono-code leading-relaxed whitespace-pre-wrap break-words overflow-x-auto max-h-96"
                          style={{
                            backgroundColor: t.rawBg,
                            borderColor: t.hairline,
                            color: t.inkSecondary,
                          }}
                        >
                          {active.livePrompt.userPrompt}
                        </pre>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )
          )}
        </section>
      </div>
    </div>
  );
}
