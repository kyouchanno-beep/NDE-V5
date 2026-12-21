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
  PARTICIPATION_POLICY_META,
  type CuratorSourceBundle,
  type OffscreenEcologyStore,
} from "../../../curator/types";
import {
  runIsolatedOffscreenSimulation,
  updateReunionCandidateStatus,
} from "../../../curator/offscreen";
import type { CuratorThemeTokens } from "./types";

interface OffscreenEcologyPaneProps {
  theme: CuratorThemeTokens;
  scenario: CuratorSourceBundle;
  store: OffscreenEcologyStore;
  onUpdateStore: (next: OffscreenEcologyStore) => void;
}

const ELAPSED_PRESETS = [
  { days: 3, label: "离别 3 日（中期推进 · 优先保留参与入口）" },
  { days: 8, label: "离别 8 日（期限逼近 · 允许客观窗口不可逆代价）" },
  { days: 14, label: "离别 14 日（长程变动 · 重逢新局面）" },
];

export function OffscreenEcologyPane({
  theme: t,
  scenario,
  store,
  onUpdateStore,
}: OffscreenEcologyPaneProps) {
  const [selectedDays, setSelectedDays] = useState<number>(3);
  const [showPromptPreview, setShowPromptPreview] = useState(false);

  const latestRun = store.runs[0] || null;

  const handleRunSimulation = () => {
    const preset = ELAPSED_PRESETS.find((p) => p.days === selectedDays) || ELAPSED_PRESETS[0];
    const shortLabel = `离别 ${preset.days} 日`;
    const { store: nextStore } = runIsolatedOffscreenSimulation(scenario, store, {
      elapsedDays: preset.days,
      elapsedTimeLabel: shortLabel,
    });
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
              与玩家侧绘卷物理分轨。依据场外人物自身目标、能力、信息盲区、资源与流逝时间推导其自主生活，
              并显式区分「保留玩家参与入口」「可自然发现的变化」「错过窗口的真实代价」与「安静略过」。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <select
              aria-label="模拟故事内流逝时间"
              value={selectedDays}
              onChange={(e) => setSelectedDays(Number(e.target.value))}
              className="px-3 py-2 rounded-md border text-xs cursor-pointer"
              style={{
                backgroundColor: t.inputBg,
                borderColor: t.hairline,
                color: t.inkPrimary,
              }}
            >
              {ELAPSED_PRESETS.map((p) => (
                <option key={p.days} value={p.days}>
                  {p.label}
                </option>
              ))}
            </select>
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
              运行隔离离线推演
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
            <span className="font-mono-code" style={{ color: latestRun.isolationReceipt.productionStateMutated ? t.danger : t.success }}>
              状态哈希核验：{latestRun.isolationReceipt.productionStateDigestBefore} →{" "}
              {latestRun.isolationReceipt.productionStateDigestAfter}（
              {latestRun.isolationReceipt.productionStateMutated ? "检测到变更" : "0 字段写回"}）
            </span>
          )}
        </div>
      </section>

      {/* Actor Dossiers & Attention Allocation */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-editorial text-lg font-medium" style={{ color: t.inkPrimary }}>
            场外人物档案与注意力分配（{store.actors.length} 位）
          </h3>
          <span className="text-xs" style={{ color: t.inkMuted }}>
            仅对存在未竟牵连或活跃态势者投入主推演，无关路人主动安静略过
          </span>
        </div>

        {store.actors.length === 0 ? (
          <div
            className="rounded-lg border p-6 text-center text-xs"
            style={{ borderColor: t.hairline, color: t.inkMuted }}
          >
            当前导入的快照未附带场外人物扩展档案。可切回内置场景《雾港旧约》或《雨夜书店》体验完整场外生态推演。
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {store.actors.map((actor) => {
              const decision = latestRun?.attentionPlan.find((d) => d.actorId === actor.id);
              return (
                <article
                  key={actor.id}
                  className="rounded-lg border p-4 flex flex-col gap-2.5"
                  style={{ backgroundColor: t.panelBg, borderColor: t.panelBorder }}
                >
                  <div className="flex items-baseline justify-between gap-2 border-b pb-2" style={{ borderColor: t.hairline }}>
                    <div>
                      <h4 className="font-editorial text-base font-medium" style={{ color: t.inkPrimary }}>
                        {actor.name}
                      </h4>
                      <div className="text-[11px] font-mono-code mt-0.5" style={{ color: t.inkMuted }}>
                        离开于 F{actor.departedAtFloor} · {actor.lastKnownLocation}
                      </div>
                    </div>
                    {decision && (
                      <span
                        className="font-mono-code text-xs font-medium shrink-0"
                        style={{
                          color:
                            decision.action === "simulate"
                              ? t.accent
                              : decision.action === "quiet_skip"
                                ? t.inkMuted
                                : t.inkSecondary,
                        }}
                      >
                        {decision.action === "simulate"
                          ? "主推演"
                          : decision.action === "light_check"
                            ? "轻量位移"
                            : "安静略过"}
                      </span>
                    )}
                  </div>

                  <dl className="grid grid-cols-1 gap-1.5 text-xs">
                    <div>
                      <dt className="inline font-medium" style={{ color: t.inkPrimary }}>自身目标：</dt>
                      <dd className="inline" style={{ color: t.inkSecondary }}>{actor.ownGoals.join("；")}</dd>
                    </div>
                    <div>
                      <dt className="inline font-medium" style={{ color: t.inkPrimary }}>资源与能力：</dt>
                      <dd className="inline" style={{ color: t.inkSecondary }}>
                        {[...actor.capabilities, ...actor.resources].join("；")}
                      </dd>
                    </div>
                    <div>
                      <dt className="inline font-medium" style={{ color: t.inkPrimary }}>信息盲区：</dt>
                      <dd className="inline" style={{ color: t.inkMuted }}>{actor.blindSpots.join("；")}</dd>
                    </div>
                    <div>
                      <dt className="inline font-medium" style={{ color: t.inkPrimary }}>与主角未竟牵连：</dt>
                      <dd className="inline" style={{ color: actor.unresolvedStakesWithPc.length > 0 ? t.accent : t.inkMuted }}>
                        {actor.unresolvedStakesWithPc.length > 0
                          ? actor.unresolvedStakesWithPc.join("；")
                          : "无（不围绕主角强行造戏）"}
                      </dd>
                    </div>
                  </dl>

                  {decision && (
                    <div
                      className="text-xs pt-2 border-t"
                      style={{ borderColor: t.hairline, color: t.inkMuted }}
                    >
                      调度理由：{decision.rationale}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Simulation Results */}
      {latestRun && (
        <section className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5" style={{ borderColor: t.hairline }}>
            <div className="flex items-center gap-2">
              <Compass className="w-4 h-4" style={{ color: t.accent }} />
              <h3 className="font-editorial text-lg font-medium" style={{ color: t.inkPrimary }}>
                最新隔离推演结果 · {latestRun.elapsedTimeLabel}
              </h3>
              <span className="font-mono-code text-xs" style={{ color: t.inkMuted }}>
                基准 F{latestRun.baseFloor} · {latestRun.runId}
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
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-mono-code">
                      <span
                        className="font-sans font-medium"
                        style={{
                          color:
                            ev.participationPolicy === "irreversible_cost"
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
                      <span style={{ color: t.inkMuted }}>幕后未揭（不入绘卷）</span>
                      <span style={{ color: t.inkMuted }}>·</span>
                      <span style={{ color: t.inkMuted }}>{ev.elapsedTimeLabel}</span>
                    </div>
                  </div>

                  <h4 className="font-editorial text-base font-medium" style={{ color: t.inkPrimary }}>
                    {ev.title}
                  </h4>

                  <p className="text-sm leading-relaxed max-w-prose" style={{ color: t.inkSecondary }}>
                    {ev.offscreenChange}
                  </p>

                  <div className="text-xs leading-relaxed" style={{ color: t.inkPrimary }}>
                    <span className="font-medium" style={{ color: t.accent }}>未来参与入口设计：</span>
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
            第一版草稿仅作人工审阅队列，不自动注入生产 Brain 或 @D0
          </span>
        </div>

        {store.reunionCandidates.length === 0 ? (
          <p className="text-xs py-3 flex items-center gap-1.5" style={{ color: t.inkMuted }}>
            <Clock className="w-3.5 h-3.5" />
            点击上方「运行隔离离线推演」后，系统会在此生成至多 2 条高价值重逢提案供审阅。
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
