import React, { useState } from "react";
import {
  Check,
  Clock,
  Compass,
  FileCode2,
  Lock,
  Play,
  ShieldAlert,
  X,
} from "lucide-react";
import {
  CHARACTER_PRESENCE_META,
  PARTICIPATION_POLICY_META,
  type CuratorSourceBundle,
  type OffscreenEcologyStore,
} from "../../../curator/types";
import {
  runDeterministicOffscreenReadinessCheck,
  updateReunionCandidateStatus,
} from "../../../curator/offscreen";
import { runOfflineDemoOffscreenPreview } from "../../../curator/demo-simulator";
import type { CuratorThemeTokens } from "./types";

interface OffscreenEcologyPaneProps {
  theme: CuratorThemeTokens;
  scenario: CuratorSourceBundle;
  store: OffscreenEcologyStore;
  onUpdateStore: (next: OffscreenEcologyStore) => void;
}

type DemoPresetKey = "short_gap" | "deadline_near" | "long_reunion";

const DEMO_PRESETS: Array<{ key: DemoPresetKey; label: string }> = [
  { key: "short_gap", label: "演示情景 A：短暂离别（优先保留参与入口）" },
  { key: "deadline_near", label: "演示情景 B：期限已过（展示客观窗口代价）" },
  { key: "long_reunion", label: "演示情景 C：长程重逢（多方各自转向）" },
];

const READINESS_LABEL: Record<string, string> = {
  materials_ready_whereabouts_pending: "归档材料较充分 · 在场/下落待确认",
  grounded_ready: "证据与下落较充分（可供未来模型推演）",
  partial_gaps: "部分归档材料 + 明确信息缺口",
  insufficient_cannot_simulate: "依据不足（诚实留白 · 暂不推演）",
};

const MATERIAL_READINESS_LABEL: Record<string, string> = {
  rich_materials: "归档材料较充分",
  partial_materials: "部分归档材料",
  insufficient_materials: "归档材料不足",
};

export function OffscreenEcologyPane({
  theme: t,
  scenario,
  store,
  onUpdateStore,
}: OffscreenEcologyPaneProps) {
  const [selectedPreset, setSelectedPreset] = useState<DemoPresetKey>("short_gap");
  const [showPromptPreview, setShowPromptPreview] = useState(false);

  const latestRun = store.runs[0] || null;
  const isBuiltinDemo = scenario.sourceOrigin === "builtin_demo" && store.demoActors.length > 0;
  const { derivedEvidence } = store;

  const handleRunSimulation = () => {
    if (isBuiltinDemo) {
      const preset = DEMO_PRESETS.find((p) => p.key === selectedPreset) || DEMO_PRESETS[0];
      const { store: nextStore } = runOfflineDemoOffscreenPreview(scenario, store, {
        presetKey: preset.key,
        elapsedTimeLabel: preset.label,
      });
      onUpdateStore(nextStore);
      return;
    }

    const { store: nextStore } = runDeterministicOffscreenReadinessCheck(
      scenario,
      store,
      "真实快照上下文证据核验（不编造场外剧情）"
    );
    onUpdateStore(nextStore);
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Explicit Quarantine Header */}
      <section
        className="border-b pb-5 flex flex-col gap-4"
        style={{ borderColor: t.hairline }}
      >
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="min-w-0">
            <div
              className="text-[11px] uppercase tracking-[0.14em] font-mono-code mb-1.5"
              style={{ color: t.danger }}
            >
              TRACK B · ISOLATED BACKSTAGE SIMULATION · ZERO PRODUCTION WRITEBACK
            </div>
            <h2
              className="font-editorial text-2xl sm:text-3xl font-medium tracking-tight"
              style={{ color: t.inkPrimary }}
            >
              场外生态与世界推演（隔离草稿）
            </h2>
            <p className="text-[13px] mt-1 leading-relaxed max-w-3xl" style={{ color: t.inkSecondary }}>
              与玩家侧绘卷物理分轨。优先从真实生产状态账直接提取场外人物依据与信息缺口，绝不用固定天数公式或模板伪造剧情；
              内置场景额外提供明确标注为「离线演示脚本」的效果示例。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {isBuiltinDemo && (
              <select
                aria-label="选择离线演示情景"
                value={selectedPreset}
                onChange={(e) => setSelectedPreset(e.target.value as DemoPresetKey)}
                className="px-3 py-2 rounded-md border text-xs cursor-pointer"
                style={{
                  backgroundColor: t.inputBg,
                  borderColor: t.hairline,
                  color: t.inkPrimary,
                }}
              >
                {DEMO_PRESETS.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={handleRunSimulation}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium cursor-pointer transition-opacity hover:opacity-90 whitespace-nowrap shrink-0"
              style={{
                backgroundColor: t.accent,
                color: t.accentTextOnSolid,
              }}
            >
              <Play className="w-3.5 h-3.5" />
              {isBuiltinDemo ? "运行离线演示预览（Mock）" : "运行真实快照证据核验"}
            </button>
          </div>
        </div>

        {/* Production Isolation Guarantee Line */}
        <div
          className="rounded-lg border px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{ backgroundColor: t.surfaceSubtle, borderColor: t.hairline }}
        >
          <div className="flex items-center gap-2">
            <Lock className="w-3.5 h-3.5 shrink-0" style={{ color: t.success }} />
            <span style={{ color: t.inkPrimary }}>
              生产状态写回隔离：不写入 <span className="font-mono-code">recentFacts</span>、
              <span className="font-mono-code">MacroBoard</span>、Brain、Sync、
              <span className="font-mono-code">@D0</span> 或玩家侧世界绘卷。
            </span>
          </div>
          {latestRun && (
            <span
              className="font-mono-code"
              style={{
                color: latestRun.isolationReceipt.productionStateMutated ? t.danger : t.success,
              }}
            >
              状态哈希核验：{latestRun.isolationReceipt.productionStateDigestBefore} →{" "}
              {latestRun.isolationReceipt.productionStateDigestAfter}（
              {latestRun.isolationReceipt.productionStateMutated ? "检测到变更" : "0 字段写回"}）
            </span>
          )}
        </div>
      </section>

      {/* REAL EVIDENCE-GROUNDED CONTEXT EXTRACTION (works on real NdeEvalSnapshotV1 too!) */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2" style={{ borderColor: t.hairline }}>
          <h3 className="font-editorial text-lg font-medium" style={{ color: t.inkPrimary }}>
            生产状态账场外证据提取（真实确定性 · {derivedEvidence.actors.length} 位人物）
          </h3>
          <span
            className="font-mono-code text-xs font-medium"
            style={{
              color:
                derivedEvidence.overallReadiness === "grounded_ready"
                  ? t.success
                  : derivedEvidence.overallReadiness === "materials_ready_whereabouts_pending" ||
                      derivedEvidence.overallReadiness === "partial_gaps"
                    ? t.accent
                    : t.danger,
            }}
          >
            {READINESS_LABEL[derivedEvidence.overallReadiness] || derivedEvidence.overallReadiness}
          </span>
        </div>

        <div
          className="rounded-lg border px-4 py-3 text-xs flex flex-col gap-1.5"
          style={{ backgroundColor: t.surfaceSubtle, borderColor: t.hairline }}
        >
          <p style={{ color: t.inkPrimary }}>{derivedEvidence.summaryReason}</p>
          <div className="font-mono-code" style={{ color: t.inkMuted }}>
            基准 F{derivedEvidence.baseFloor} · 活跃时钟 {derivedEvidence.activeClocksCount} · 活跃硬底账{" "}
            {derivedEvidence.activeHardLedgersCount} · 时间锚点：
            {derivedEvidence.inWorldTimeAnchor || "（缺失）"}
          </div>
          {derivedEvidence.globalMissingInformation.length > 0 && (
            <div style={{ color: t.danger }}>
              全局信息缺口：{derivedEvidence.globalMissingInformation.join("；")}
            </div>
          )}
        </div>

        {derivedEvidence.actors.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {derivedEvidence.actors.map((actor) => (
              <article
                key={actor.id}
                className="rounded-lg border p-4 flex flex-col gap-2 text-xs"
                style={{ backgroundColor: t.panelBg, borderColor: t.panelBorder }}
              >
                <div className="flex items-baseline justify-between gap-2 border-b pb-2" style={{ borderColor: t.hairline }}>
                  <div>
                    <h4 className="font-editorial text-base font-medium" style={{ color: t.inkPrimary }}>
                      {actor.name}
                    </h4>
                    <div className="font-mono-code text-[11px]" style={{ color: t.inkMuted }}>
                      首次提及 F{actor.firstMentionedFloor} · 最近提及 F{actor.lastMentionedFloor}（距今{" "}
                      {actor.floorsSinceLastMention} 楼）·{" "}
                      {CHARACTER_PRESENCE_META[actor.presenceAssessment].label}
                    </div>
                  </div>
                  <span
                    className="font-mono-code text-[11px] font-medium shrink-0"
                    style={{
                      color:
                        actor.materialReadiness === "rich_materials"
                          ? t.success
                          : actor.materialReadiness === "partial_materials"
                            ? t.accent
                            : t.danger,
                    }}
                  >
                    {MATERIAL_READINESS_LABEL[actor.materialReadiness] || actor.materialReadiness}
                  </span>
                </div>

                <div>
                  <span className="font-medium" style={{ color: t.inkPrimary }}>在场与下落核验：</span>
                  <span style={{ color: actor.whereaboutsKnown ? t.success : t.inkMuted }}>
                    {actor.whereaboutsKnown ? "已有明确结构化下落" : "在场/离场与下落未确认"}
                  </span>
                  <span style={{ color: t.inkMuted }}> · {actor.presenceRationale}</span>
                </div>

                {actor.evidencedArcNotes.length > 0 && (
                  <div>
                    <span className="font-medium" style={{ color: t.inkPrimary }}>弧光依据：</span>
                    <span style={{ color: t.inkSecondary }}>{actor.evidencedArcNotes.join("；")}</span>
                  </div>
                )}
                {actor.evidencedRelationNotes.length > 0 && (
                  <div>
                    <span className="font-medium" style={{ color: t.inkPrimary }}>关系注记：</span>
                    <span style={{ color: t.inkSecondary }}>{actor.evidencedRelationNotes.join("；")}</span>
                  </div>
                )}
                {(actor.linkedClockTitles.length > 0 || actor.linkedHardLedgerTitles.length > 0) && (
                  <div>
                    <span className="font-medium" style={{ color: t.inkPrimary }}>绑定时钟/硬底账：</span>
                    <span style={{ color: t.accent }}>
                      {[...actor.linkedClockTitles, ...actor.linkedHardLedgerTitles].join("；")}
                    </span>
                  </div>
                )}
                {actor.missingInformation.length > 0 && (
                  <div className="pt-1.5 border-t" style={{ borderColor: t.hairline, color: t.inkMuted }}>
                    明确信息缺口：{actor.missingInformation.join("；")}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Demo-only supplementary actor dossiers (ONLY shown for built-in demo scenarios) */}
      {isBuiltinDemo && (
        <details className="rounded-lg border p-4 text-xs" style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}>
          <summary className="cursor-pointer font-medium" style={{ color: t.inkPrimary }}>
            展开查看内置演示补充档案（{store.demoActors.length} 位 · 仅用于演示模拟，真实存档默认为空）
          </summary>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
            {store.demoActors.map((actor) => (
              <div
                key={actor.id}
                className="rounded border p-3 flex flex-col gap-1.5"
                style={{ backgroundColor: t.panelBg, borderColor: t.hairline }}
              >
                <div className="font-medium" style={{ color: t.inkPrimary }}>
                  {actor.name} · 离场 F{actor.departedAtFloor} · {actor.lastKnownLocation}
                </div>
                <div style={{ color: t.inkSecondary }}>自身目标：{actor.ownGoals.join("；")}</div>
                <div style={{ color: t.inkMuted }}>信息盲区：{actor.blindSpots.join("；")}</div>
              </div>
            ))}
          </div>
        </details>
      )}

      {/* Simulation / Readiness Check Results */}
      {latestRun && (
        <section className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5" style={{ borderColor: t.hairline }}>
            <div className="flex flex-wrap items-center gap-2">
              <Compass className="w-4 h-4" style={{ color: t.accent }} />
              <h3 className="font-editorial text-lg font-medium" style={{ color: t.inkPrimary }}>
                {latestRun.runMode === "offline_demo_mock"
                  ? `离线演示预览（Mock 脚本 · 非真实模型）· ${latestRun.elapsedTimeLabel}`
                  : `真实快照证据核验记录 · 基准 F${latestRun.baseFloor}`}
              </h3>
              <span className="font-mono-code text-xs" style={{ color: t.inkMuted }}>
                {latestRun.runId}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowPromptPreview((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs cursor-pointer"
              style={{ color: t.accent }}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              {showPromptPreview ? "收起 Track B 幕后 Prompt" : "检视 Track B 独立 Prompt"}
            </button>
          </div>

          {showPromptPreview && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <pre
                className="p-3 rounded-md border overflow-x-auto whitespace-pre-wrap font-mono-code text-[11px] leading-relaxed max-h-60"
                style={{ backgroundColor: t.rawBg, borderColor: t.hairline, color: t.inkSecondary }}
              >
                {latestRun.promptPreview.systemPrompt}
              </pre>
              <pre
                className="p-3 rounded-md border overflow-x-auto whitespace-pre-wrap font-mono-code text-[11px] leading-relaxed max-h-60"
                style={{ backgroundColor: t.rawBg, borderColor: t.hairline, color: t.inkSecondary }}
              >
                {latestRun.promptPreview.userPrompt}
              </pre>
            </div>
          )}

          <div className="flex flex-col divide-y" style={{ borderColor: t.hairline }}>
            {latestRun.evolutions.map((ev) => {
              const policyMeta = PARTICIPATION_POLICY_META[ev.participationPolicy];
              return (
                <article key={ev.id} className="py-4 first:pt-1 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono-code">
                    <span
                      className="font-sans font-medium"
                      style={{
                        color:
                          ev.participationPolicy === "irreversible_cost" ||
                          ev.participationPolicy === "insufficient_info"
                            ? t.danger
                            : ev.participationPolicy === "preserve_entry"
                              ? t.accent
                              : ev.participationPolicy === "discoverable_shift"
                                ? t.success
                                : t.inkMuted,
                      }}
                    >
                      {policyMeta.label}
                    </span>
                    <span style={{ color: t.inkMuted }}>·</span>
                    <span style={{ color: t.inkMuted }}>
                      来源：{ev.origin === "offline_demo_mock" ? "离线演示模拟" : "确定性依据核验"}
                    </span>
                    <span style={{ color: t.inkMuted }}>·</span>
                    <span style={{ color: t.inkMuted }}>幕后未揭（不入绘卷）</span>
                  </div>

                  <h4 className="font-editorial text-base font-medium" style={{ color: t.inkPrimary }}>
                    {ev.title}
                  </h4>

                  <p className="text-sm leading-relaxed max-w-prose" style={{ color: t.inkSecondary }}>
                    {ev.offscreenChange}
                  </p>

                  <div className="text-xs leading-relaxed" style={{ color: t.inkPrimary }}>
                    <span className="font-medium" style={{ color: t.accent }}>未来参与入口：</span>
                    {ev.futurePlayerEntryHook}
                  </div>

                  {ev.discoverableCues.length > 0 && (
                    <div className="text-xs" style={{ color: t.inkMuted }}>
                      重逢可自然察觉的台面细痕：{ev.discoverableCues.join(" ｜ ")}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Quarantined Brain Reunion Candidates */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2" style={{ borderColor: t.hairline }}>
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4" style={{ color: t.accent }} />
            <h3 className="font-editorial text-lg font-medium" style={{ color: t.inkPrimary }}>
              隔离区：待审阅 Brain 重逢提案（{store.reunionCandidates.length}）
            </h3>
          </div>
          <span className="text-xs" style={{ color: t.inkMuted }}>
            仅作人工审阅队列，不自动注入生产 Brain 或 @D0
          </span>
        </div>

        {store.reunionCandidates.length === 0 ? (
          <p className="text-xs py-3 flex items-center gap-1.5" style={{ color: t.inkMuted }}>
            <Clock className="w-3.5 h-3.5" />
            {isBuiltinDemo
              ? "点击上方「运行离线演示预览（Mock）」可查看带来源标识的示例重逢提案。"
              : "真实快照需待后续授权模型推演后生成重逢提案；当前保持隔离空队列。"}
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {store.reunionCandidates.map((cand) => (
              <article
                key={cand.id}
                className="rounded-lg border p-4 flex flex-col gap-2.5"
                style={{
                  backgroundColor: t.panelBg,
                  borderColor: t.panelBorder,
                  opacity: cand.reviewStatus === "dismissed" ? 0.55 : 1,
                }}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium" style={{ color: t.inkPrimary }}>
                    {cand.targetFocus}
                  </span>
                  <span
                    className="font-mono-code"
                    style={{
                      color:
                        cand.reviewStatus === "approved_for_future_brain"
                          ? t.success
                          : cand.reviewStatus === "dismissed"
                            ? t.inkMuted
                            : t.accent,
                    }}
                  >
                    {cand.reviewStatus === "approved_for_future_brain"
                      ? "已标记可供给未来 Brain"
                      : cand.reviewStatus === "dismissed"
                        ? "已搁置"
                        : "隔离待审"}
                  </span>
                </div>

                <div className="text-xs leading-relaxed" style={{ color: t.inkSecondary }}>
                  <strong style={{ color: t.inkPrimary }}>自然触发条件：</strong>
                  {cand.naturalTriggerCondition}
                </div>
                <div className="text-xs leading-relaxed" style={{ color: t.inkSecondary }}>
                  <strong style={{ color: t.inkPrimary }}>无剧透台面征兆：</strong>
                  {cand.spoilerSafeSurfaceCue}
                </div>
                <div className="text-xs leading-relaxed" style={{ color: t.inkMuted }}>
                  <strong style={{ color: t.inkSecondary }}>幕后上下文：</strong>
                  {cand.backstageContextForBrain}
                </div>

                <div className="flex items-center gap-2 pt-2 border-t" style={{ borderColor: t.hairline }}>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateStore(
                        updateReunionCandidateStatus(store, cand.id, "approved_for_future_brain")
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border text-xs cursor-pointer"
                    style={{
                      borderColor: cand.reviewStatus === "approved_for_future_brain" ? t.success : t.hairline,
                      color: cand.reviewStatus === "approved_for_future_brain" ? t.success : t.inkPrimary,
                    }}
                  >
                    <Check className="w-3.5 h-3.5" />
                    审阅通过（保留隔离）
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateStore(updateReunionCandidateStatus(store, cand.id, "dismissed"))
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border text-xs cursor-pointer"
                    style={{ borderColor: t.hairline, color: t.inkMuted }}
                  >
                    <X className="w-3.5 h-3.5" />
                    暂不采纳
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
