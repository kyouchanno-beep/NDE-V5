import React, { useEffect, useState } from "react";
import { Check, RefreshCw, Save, ShieldCheck, Trash2, Wifi } from "lucide-react";
import type { PromptStudioTheme } from "../PromptPreviewStudio";
import {
  fetchRoleModels,
  KEEP_STORED_KEY_SENTINEL,
  saveEvalWorkbenchConfig,
  testRoleConnection,
  type EvalProviderType,
  type EvalRoleKey,
  type EvalRolePatch,
  type EvalRolePublicConfig,
  type EvalServerRuntimeInfo,
  type EvalWorkbenchPublicConfig,
  type RoleConnectionTestResponse,
} from "../../utils/evalWorkbenchClient";

interface EvalModelConfigPanelProps {
  theme: PromptStudioTheme;
  config: EvalWorkbenchPublicConfig | null;
  serverRuntime: EvalServerRuntimeInfo | null;
  accessToken: string;
  onConfigSaved: (next: EvalWorkbenchPublicConfig) => void;
}

interface RoleDraft {
  provider: EvalProviderType;
  baseUrl: string;
  apiKeyInput: string;
  clearApiKey: boolean;
  model: string;
  temperature: number;
  maxTokens: number;
  useArmor: boolean;
  allowAuthlessLocal: boolean;
  timeoutMs: number;
  inputUsdPer1M: string;
  outputUsdPer1M: string;
  reuseBrain: boolean;
  enabled: boolean;
}

function toRoleDraft(
  role: EvalRolePublicConfig & { reuseBrain?: boolean; enabled?: boolean }
): RoleDraft {
  return {
    provider: role.provider,
    baseUrl: role.baseUrl,
    apiKeyInput: "",
    clearApiKey: false,
    model: role.model,
    temperature: role.temperature,
    maxTokens: role.maxTokens,
    useArmor: role.useArmor,
    allowAuthlessLocal: Boolean(role.allowAuthlessLocal),
    timeoutMs: role.timeoutMs,
    inputUsdPer1M: role.inputUsdPer1M === null ? "" : String(role.inputUsdPer1M),
    outputUsdPer1M: role.outputUsdPer1M === null ? "" : String(role.outputUsdPer1M),
    reuseBrain: Boolean(role.reuseBrain),
    enabled: Boolean(role.enabled),
  };
}

function draftToPatch(d: RoleDraft, includeReuse?: boolean, includeEnabled?: boolean): EvalRolePatch {
  const inNum = d.inputUsdPer1M.trim() === "" ? null : Number(d.inputUsdPer1M);
  const outNum = d.outputUsdPer1M.trim() === "" ? null : Number(d.outputUsdPer1M);
  const patch: EvalRolePatch = {
    provider: d.provider,
    baseUrl: d.baseUrl.trim(),
    apiKey: d.clearApiKey
      ? ""
      : d.apiKeyInput.trim()
        ? d.apiKeyInput.trim()
        : KEEP_STORED_KEY_SENTINEL,
    clearApiKey: d.clearApiKey,
    model: d.model.trim(),
    temperature: Number.isFinite(d.temperature) ? d.temperature : 0.2,
    maxTokens: Number.isFinite(d.maxTokens) ? Math.max(0, Math.round(d.maxTokens)) : 0,
    useArmor: d.useArmor,
    allowAuthlessLocal: d.allowAuthlessLocal,
    timeoutMs: Number.isFinite(d.timeoutMs) ? d.timeoutMs : 90_000,
    inputUsdPer1M: inNum !== null && Number.isFinite(inNum) && inNum >= 0 ? inNum : null,
    outputUsdPer1M: outNum !== null && Number.isFinite(outNum) && outNum >= 0 ? outNum : null,
  };
  if (includeReuse) patch.reuseBrain = d.reuseBrain;
  if (includeEnabled) patch.enabled = d.enabled;
  return patch;
}

const ROLE_META: Array<{
  key: EvalRoleKey;
  title: string;
  desc: string;
  supportsReuse?: boolean;
  optionalRole?: boolean;
}> = [
  {
    key: "sync",
    title: "Sync 模型（场记核销与状态抽取）",
    desc: "负责每轮提取公开事实、切口状态与玩家立场，默认推荐 DeepSeek V4.1 Flash 或快速 JSON 模型。",
  },
  {
    key: "brain",
    title: "Brain 模型（总编剧后台构思）",
    desc: "负责后台大/小披萨构思、张力判断与跨层剧本推演，推荐本机 aistudio2api 接入的主力推理/写作模型。",
  },
  {
    key: "prose",
    title: "正文模型（台前写作与零剧透演出）",
    desc: "负责台前正文生成与多轮真实连续演出，可直接复用 Brain 配置。",
    supportsReuse: true,
  },
  {
    key: "judge",
    title: "独立匿名文学评审模型（可选）",
    desc: "在规则判定之外提供匿名文学自然度辅助点评，不影响工程与语义通过率。",
    supportsReuse: true,
    optionalRole: true,
  },
];

export function EvalModelConfigPanel({
  theme: t,
  config,
  serverRuntime,
  accessToken,
  onConfigSaved,
}: EvalModelConfigPanelProps) {
  const [drafts, setDrafts] = useState<Record<EvalRoleKey, RoleDraft> | null>(null);
  const [execDraft, setExecDraft] = useState({
    delayMsBetweenCalls: 600,
    maxCallsPerRun: 120,
    maxBudgetUsd: 3,
    defaultUseCache: true,
  });
  const [showJudge, setShowJudge] = useState(false);
  const [showPricing, setShowPricing] = useState<Record<EvalRoleKey, boolean>>({
    sync: false,
    brain: false,
    prose: false,
    judge: false,
  });
  const [fetchedModels, setFetchedModels] = useState<Record<EvalRoleKey, string[]>>({
    sync: [],
    brain: [],
    prose: [],
    judge: [],
  });
  const [modelFetchStatus, setModelFetchStatus] = useState<
    Record<EvalRoleKey, { loading: boolean; error?: string; info?: string }>
  >({
    sync: { loading: false },
    brain: { loading: false },
    prose: { loading: false },
    judge: { loading: false },
  });
  const [testResults, setTestResults] = useState<
    Record<EvalRoleKey, { loading: boolean; result?: RoleConnectionTestResponse; error?: string }>
  >({
    sync: { loading: false },
    brain: { loading: false },
    prose: { loading: false },
    judge: { loading: false },
  });
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    if (!config) return;
    setDrafts({
      sync: toRoleDraft(config.sync),
      brain: toRoleDraft(config.brain),
      prose: toRoleDraft(config.prose),
      judge: toRoleDraft(config.judge),
    });
    setExecDraft({ ...config.execution });
    setShowJudge(config.judge.enabled);
  }, [config]);

  if (!config || !drafts) {
    return (
      <div className="p-6 text-xs" style={{ color: t.inkMuted }}>
        正在读取本机模型配置...
      </div>
    );
  }

  const updateRole = (role: EvalRoleKey, patch: Partial<RoleDraft>) => {
    setDrafts((prev) => (prev ? { ...prev, [role]: { ...prev[role], ...patch } } : prev));
    setSaveMessage(null);
  };

  const applyQuickPreset = (role: EvalRoleKey, preset: "aistudio2api" | "deepseek") => {
    if (preset === "aistudio2api") {
      updateRole(role, {
        provider: "openai",
        baseUrl: "http://127.0.0.1:7860/v1",
        model: drafts[role].model || "gemini-2.5-pro",
        allowAuthlessLocal: true,
        inputUsdPer1M: "",
        outputUsdPer1M: "",
      });
    } else {
      updateRole(role, {
        provider: "openai",
        baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-chat",
        allowAuthlessLocal: false,
      });
    }
  };

  const handleFetchModels = async (role: EvalRoleKey) => {
    setModelFetchStatus((prev) => ({ ...prev, [role]: { loading: true } }));
    try {
      const targetDraft =
        (role === "prose" || role === "judge") && drafts[role].reuseBrain
          ? drafts.brain
          : drafts[role];
      const override = draftToPatch(
        targetDraft,
        role === "prose" || role === "judge",
        role === "judge"
      );
      if ((role === "prose" || role === "judge") && drafts[role].reuseBrain) {
        override.reuseBrain = true;
      }
      const res = await fetchRoleModels(role, override, accessToken);
      if (res.ok) {
        setFetchedModels((prev) => ({ ...prev, [role]: res.models }));
        setModelFetchStatus((prev) => ({
          ...prev,
          [role]: {
            loading: false,
            info:
              res.models.length > 0
                ? `已获取 ${res.models.length} 个可用模型`
                : "连接成功，但接口未返回模型列表，可手动输入模型 ID",
          },
        }));
      } else {
        setModelFetchStatus((prev) => ({
          ...prev,
          [role]: { loading: false, error: res.error || "获取模型列表失败" },
        }));
      }
    } catch (err) {
      setModelFetchStatus((prev) => ({
        ...prev,
        [role]: {
          loading: false,
          error: err instanceof Error ? err.message : "无法获取模型列表",
        },
      }));
    }
  };

  const handleTestConnection = async (role: EvalRoleKey) => {
    setTestResults((prev) => ({ ...prev, [role]: { loading: true } }));
    try {
      const override = draftToPatch(
        drafts[role],
        role === "prose" || role === "judge",
        role === "judge"
      );
      const res = await testRoleConnection(role, override, accessToken);
      setTestResults((prev) => ({
        ...prev,
        [role]: { loading: false, result: res, error: res.ok ? undefined : res.error },
      }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [role]: {
          loading: false,
          error: err instanceof Error ? err.message : "连接测试失败",
        },
      }));
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveMessage(null);
    try {
      const res = await saveEvalWorkbenchConfig(
        {
          sync: draftToPatch(drafts.sync),
          brain: draftToPatch(drafts.brain),
          prose: draftToPatch(drafts.prose, true, false),
          judge: draftToPatch(drafts.judge, true, true),
          execution: execDraft,
        },
        accessToken
      );
      onConfigSaved(res.config);
      setSaveMessage({
        kind: "ok",
        text: `已安全保存到本机 ${res.config.configFilePath}（密钥仅留在本机磁盘，已加入 .gitignore）`,
      });
    } catch (err) {
      setSaveMessage({
        kind: "err",
        text: err instanceof Error ? err.message : "保存失败，请检查通道地址与参数。",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Header & Security Note */}
        <div
          className="pb-4 border-b flex flex-wrap items-start justify-between gap-4"
          style={{ borderColor: t.hairline }}
        >
          <div>
            <h2 className="text-base font-semibold" style={{ color: t.inkPrimary }}>
              模型配置中心
            </h2>
            <p className="text-xs mt-1 leading-relaxed" style={{ color: t.inkSecondary }}>
              一次配置 Sync、Brain 与正文模型，后续评测自动按职责路由。所有请求均复用 NDE 真实生产协议与解析路径。
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]" style={{ color: t.inkMuted }}>
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" style={{ color: t.success }} />
                独立隔离存储：{config.configFilePath}（位于项目目录外，权限 0600，绝不进入仓库/静态服务/报告）
              </span>
              {serverRuntime && !serverRuntime.isLocalRequest && (
                <>
                  <span aria-hidden="true">·</span>
                  <span style={{ color: t.accent }}>
                    当前在云端预览打开：若需直连本机 aistudio2api，请在本机运行{" "}
                    <code className="font-mono-code">npm run workbench</code> 后访问{" "}
                    <code className="font-mono-code">http://127.0.0.1:3000</code>
                  </span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md cursor-pointer disabled:opacity-50 shrink-0"
            style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? "保存中..." : "保存到本机配置"}
          </button>
        </div>

        {saveMessage && (
          <div
            className="px-3.5 py-2.5 text-xs rounded-md border"
            style={{
              borderColor: saveMessage.kind === "ok" ? t.success : t.danger,
              backgroundColor: t.surfaceSubtle,
              color: saveMessage.kind === "ok" ? t.success : t.danger,
            }}
          >
            {saveMessage.text}
          </div>
        )}

        {/* Role Sections */}
        <div className="space-y-5">
          {ROLE_META.map((meta) => {
            const roleKey = meta.key;
            const draft = drafts[roleKey];
            const stored = config[roleKey];
            const isOptionalCollapsed = meta.optionalRole && !showJudge;
            const isReusingBrain = Boolean(meta.supportsReuse && draft.reuseBrain);
            const models = fetchedModels[roleKey];
            const mStatus = modelFetchStatus[roleKey];
            const tStatus = testResults[roleKey];

            return (
              <section
                key={roleKey}
                className="rounded-lg border p-4 sm:p-5"
                style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <h3 className="text-sm font-semibold" style={{ color: t.inkPrimary }}>
                        {meta.title}
                      </h3>
                      {meta.optionalRole && (
                        <button
                          type="button"
                          onClick={() => setShowJudge((v) => !v)}
                          className="text-[11px] underline cursor-pointer"
                          style={{ color: t.inkMuted }}
                        >
                          {showJudge ? "收起" : "展开配置"}
                        </button>
                      )}
                    </div>
                    <p className="text-xs mt-0.5" style={{ color: t.inkSecondary }}>
                      {meta.desc}
                    </p>
                  </div>

                  {!isOptionalCollapsed && !isReusingBrain && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span style={{ color: t.inkMuted }}>快速填入：</span>
                      <button
                        type="button"
                        onClick={() => applyQuickPreset(roleKey, "aistudio2api")}
                        className="px-2 py-1 rounded border cursor-pointer hover:opacity-80"
                        style={{ borderColor: t.hairline, color: t.inkSecondary, backgroundColor: t.panelBg }}
                      >
                        本机 aistudio2api
                      </button>
                      <button
                        type="button"
                        onClick={() => applyQuickPreset(roleKey, "deepseek")}
                        className="px-2 py-1 rounded border cursor-pointer hover:opacity-80"
                        style={{ borderColor: t.hairline, color: t.inkSecondary, backgroundColor: t.panelBg }}
                      >
                        DeepSeek 官方
                      </button>
                    </div>
                  )}
                </div>

                {meta.optionalRole && (
                  <div className="mt-3 flex flex-wrap items-center gap-5 text-xs">
                    <label className="inline-flex items-center gap-2 cursor-pointer" style={{ color: t.inkPrimary }}>
                      <input
                        type="checkbox"
                        checked={draft.enabled}
                        onChange={(e) => {
                          updateRole("judge", { enabled: e.target.checked });
                          if (e.target.checked) setShowJudge(true);
                        }}
                      />
                      启用独立模型匿名文学评审
                    </label>
                  </div>
                )}

                {!isOptionalCollapsed && (
                  <div className="mt-4 space-y-3.5">
                    {meta.supportsReuse && (
                      <label
                        className="inline-flex items-center gap-2 text-xs cursor-pointer"
                        style={{ color: t.inkPrimary }}
                      >
                        <input
                          type="checkbox"
                          checked={draft.reuseBrain}
                          onChange={(e) => updateRole(roleKey, { reuseBrain: e.target.checked })}
                        />
                        复用 Brain 通道与模型配置（仅保留下方独立温度设置）
                      </label>
                    )}

                    {!isReusingBrain ? (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                          <label className="sm:col-span-3 block">
                            <span className="block text-[11px] mb-1" style={{ color: t.inkMuted }}>
                              接口协议
                            </span>
                            <select
                              value={draft.provider}
                              onChange={(e) =>
                                updateRole(roleKey, {
                                  provider: e.target.value as EvalProviderType,
                                })
                              }
                              className="w-full px-2.5 py-1.5 text-xs rounded border"
                              style={{
                                borderColor: t.hairline,
                                backgroundColor: t.inputBg,
                                color: t.inkPrimary,
                              }}
                            >
                              <option value="openai">OpenAI 兼容（推荐）</option>
                              <option value="gemini">Gemini 原生</option>
                              <option value="anthropic">Anthropic</option>
                            </select>
                          </label>

                          <label className="sm:col-span-5 block">
                            <span className="block text-[11px] mb-1" style={{ color: t.inkMuted }}>
                              Base URL（支持本机 http://127.0.0.1 或远程 https://）
                            </span>
                            <input
                              type="text"
                              value={draft.baseUrl}
                              onChange={(e) => updateRole(roleKey, { baseUrl: e.target.value })}
                              placeholder="http://127.0.0.1:7860/v1 或 https://api.deepseek.com/v1"
                              className="w-full px-2.5 py-1.5 text-xs rounded border font-mono-code"
                              style={{
                                borderColor: t.hairline,
                                backgroundColor: t.inputBg,
                                color: t.inkPrimary,
                              }}
                            />
                          </label>

                          <div className="sm:col-span-4">
                            <div className="flex items-center justify-between mb-1">
                              <span className="text-[11px]" style={{ color: t.inkMuted }}>
                                API Key
                              </span>
                              {stored.hasApiKey && !draft.clearApiKey && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateRole(roleKey, { apiKeyInput: "", clearApiKey: true })
                                  }
                                  className="inline-flex items-center gap-0.5 text-[11px] cursor-pointer"
                                  style={{ color: t.inkMuted }}
                                  title="清除已保存密钥"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  清除
                                </button>
                              )}
                            </div>
                            <input
                              type="password"
                              autoComplete="off"
                              value={draft.apiKeyInput}
                              onChange={(e) =>
                                updateRole(roleKey, {
                                  apiKeyInput: e.target.value,
                                  clearApiKey: false,
                                })
                              }
                              placeholder={
                                draft.clearApiKey
                                  ? "保存后将清空密钥"
                                  : stored.hasApiKey
                                    ? `已保存 (${stored.apiKeyMasked})，留空保持不变`
                                    : "填写密钥（本机无鉴权代理可留空）"
                              }
                              className="w-full px-2.5 py-1.5 text-xs rounded border font-mono-code"
                              style={{
                                borderColor: t.hairline,
                                backgroundColor: t.inputBg,
                                color: t.inkPrimary,
                              }}
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                          <label className="sm:col-span-6 block">
                            <span className="block text-[11px] mb-1" style={{ color: t.inkMuted }}>
                              模型 ID
                            </span>
                            <input
                              type="text"
                              value={draft.model}
                              onChange={(e) => updateRole(roleKey, { model: e.target.value })}
                              placeholder="例如 deepseek-chat 或 gemini-2.5-pro"
                              className="w-full px-2.5 py-1.5 text-xs rounded border font-mono-code"
                              style={{
                                borderColor: t.hairline,
                                backgroundColor: t.inputBg,
                                color: t.inkPrimary,
                              }}
                            />
                          </label>

                          <div className="sm:col-span-6 flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={mStatus.loading}
                              onClick={() => handleFetchModels(roleKey)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded border cursor-pointer disabled:opacity-50"
                              style={{
                                borderColor: t.hairline,
                                backgroundColor: t.panelBg,
                                color: t.inkPrimary,
                              }}
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${mStatus.loading ? "animate-spin" : ""}`}
                              />
                              {mStatus.loading ? "拉取中..." : "获取模型列表"}
                            </button>

                            <button
                              type="button"
                              disabled={tStatus.loading}
                              onClick={() => handleTestConnection(roleKey)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded border cursor-pointer disabled:opacity-50"
                              style={{
                                borderColor: t.accent,
                                backgroundColor: t.panelBg,
                                color: t.accent,
                              }}
                            >
                              <Wifi className="w-3.5 h-3.5" />
                              {tStatus.loading ? "测试中..." : "测试连接"}
                            </button>
                          </div>
                        </div>

                        {models.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px]" style={{ color: t.inkMuted }}>
                              从列表选择：
                            </span>
                            <select
                              value={models.includes(draft.model) ? draft.model : ""}
                              onChange={(e) => {
                                if (e.target.value) updateRole(roleKey, { model: e.target.value });
                              }}
                              className="px-2.5 py-1 text-xs rounded border font-mono-code max-w-full"
                              style={{
                                borderColor: t.hairline,
                                backgroundColor: t.inputBg,
                                color: t.inkPrimary,
                              }}
                            >
                              <option value="">-- 请选择模型 ({models.length}) --</option>
                              {models.map((m) => (
                                <option key={m} value={m}>
                                  {m}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs py-1">
                        <span style={{ color: t.inkSecondary }}>
                          当前跟随 Brain：
                          <code className="font-mono-code ml-1" style={{ color: t.inkPrimary }}>
                            {drafts.brain.model || "未配置"} @ {drafts.brain.baseUrl || "未配置"}
                          </code>
                        </span>
                        <button
                          type="button"
                          disabled={tStatus.loading}
                          onClick={() => handleTestConnection(roleKey)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded border cursor-pointer disabled:opacity-50"
                          style={{
                            borderColor: t.accent,
                            backgroundColor: t.panelBg,
                            color: t.accent,
                          }}
                        >
                          <Wifi className="w-3.5 h-3.5" />
                          {tStatus.loading ? "测试中..." : "测试连接"}
                        </button>
                      </div>
                    )}

                    {/* Generation parity params */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                      <label className="block">
                        <span className="block text-[11px] mb-1" style={{ color: t.inkMuted }}>
                          温度 Temperature
                        </span>
                        <input
                          type="number"
                          step="0.05"
                          min="0"
                          max="2"
                          value={draft.temperature}
                          onChange={(e) =>
                            updateRole(roleKey, { temperature: Number(e.target.value) })
                          }
                          className="w-full px-2.5 py-1 text-xs rounded border font-mono-code tabular-nums"
                          style={{
                            borderColor: t.hairline,
                            backgroundColor: t.inputBg,
                            color: t.inkPrimary,
                          }}
                        />
                      </label>

                      {!isReusingBrain && (
                        <>
                          <label className="block">
                            <span className="block text-[11px] mb-1" style={{ color: t.inkMuted }}>
                              Max Tokens（0 = 不限）
                            </span>
                            <input
                              type="number"
                              min="0"
                              max="200000"
                              value={draft.maxTokens}
                              onChange={(e) =>
                                updateRole(roleKey, { maxTokens: Number(e.target.value) })
                              }
                              className="w-full px-2.5 py-1 text-xs rounded border font-mono-code tabular-nums"
                              style={{
                                borderColor: t.hairline,
                                backgroundColor: t.inputBg,
                                color: t.inkPrimary,
                              }}
                            />
                          </label>

                          <label className="block">
                            <span className="block text-[11px] mb-1" style={{ color: t.inkMuted }}>
                              超时（毫秒）
                            </span>
                            <input
                              type="number"
                              min="5000"
                              max="300000"
                              step="5000"
                              value={draft.timeoutMs}
                              onChange={(e) =>
                                updateRole(roleKey, { timeoutMs: Number(e.target.value) })
                              }
                              className="w-full px-2.5 py-1 text-xs rounded border font-mono-code tabular-nums"
                              style={{
                                borderColor: t.hairline,
                                backgroundColor: t.inputBg,
                                color: t.inkPrimary,
                              }}
                            />
                          </label>

                          <div className="flex flex-col justify-end gap-1 pb-1">
                            <label
                              className="inline-flex items-center gap-1.5 text-xs cursor-pointer"
                              style={{ color: t.inkSecondary }}
                            >
                              <input
                                type="checkbox"
                                checked={draft.useArmor}
                                onChange={(e) =>
                                  updateRole(roleKey, { useArmor: e.target.checked })
                                }
                              />
                              反截断协议 (Armor)
                            </label>
                            {draft.provider === "openai" && (
                              <label
                                className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer"
                                style={{ color: t.inkSecondary }}
                                title="仅对 127.0.0.1 / localhost / ::1 生效；远程 https 端点仍强制要求 API Key"
                              >
                                <input
                                  type="checkbox"
                                  checked={draft.allowAuthlessLocal}
                                  onChange={(e) =>
                                    updateRole(roleKey, {
                                      allowAuthlessLocal: e.target.checked,
                                    })
                                  }
                                />
                                本机无鉴权代理（仅限 localhost）
                              </label>
                            )}
                          </div>
                        </>
                      )}
                    </div>

                    {/* Optional pricing */}
                    {!isReusingBrain && (
                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            setShowPricing((prev) => ({ ...prev, [roleKey]: !prev[roleKey] }))
                          }
                          className="text-[11px] underline cursor-pointer"
                          style={{ color: t.inkMuted }}
                        >
                          {showPricing[roleKey]
                            ? "收起单价设置"
                            : "可选：填写单价以估算费用（留空将如实显示“费用未知”）"}
                        </button>
                        {showPricing[roleKey] && (
                          <div className="grid grid-cols-2 gap-3 mt-2 max-w-md">
                            <label className="block">
                              <span className="block text-[11px] mb-1" style={{ color: t.inkMuted }}>
                                输入单价（USD / 1M Tokens）
                              </span>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={draft.inputUsdPer1M}
                                onChange={(e) =>
                                  updateRole(roleKey, { inputUsdPer1M: e.target.value })
                                }
                                placeholder="留空=费用未知"
                                className="w-full px-2.5 py-1 text-xs rounded border font-mono-code"
                                style={{
                                  borderColor: t.hairline,
                                  backgroundColor: t.inputBg,
                                  color: t.inkPrimary,
                                }}
                              />
                            </label>
                            <label className="block">
                              <span className="block text-[11px] mb-1" style={{ color: t.inkMuted }}>
                                输出单价（USD / 1M Tokens）
                              </span>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={draft.outputUsdPer1M}
                                onChange={(e) =>
                                  updateRole(roleKey, { outputUsdPer1M: e.target.value })
                                }
                                placeholder="留空=费用未知"
                                className="w-full px-2.5 py-1 text-xs rounded border font-mono-code"
                                style={{
                                  borderColor: t.hairline,
                                  backgroundColor: t.inputBg,
                                  color: t.inkPrimary,
                                }}
                              />
                            </label>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Fetch / Test Feedback */}
                    {mStatus.info && (
                      <div className="text-[11px]" style={{ color: t.success }}>
                        {mStatus.info}
                      </div>
                    )}
                    {mStatus.error && (
                      <div className="text-[11px]" style={{ color: t.danger }}>
                        {mStatus.error}
                      </div>
                    )}
                    {tStatus.result && (
                      <div
                        className="text-xs px-3 py-2 rounded border font-mono-code"
                        style={{
                          borderColor: tStatus.result.ok ? t.success : t.danger,
                          backgroundColor: t.panelBg,
                          color: tStatus.result.ok ? t.success : t.danger,
                        }}
                      >
                        {tStatus.result.ok ? (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="inline-flex items-center gap-1 font-sans font-medium">
                              <Check className="w-3.5 h-3.5" />
                              连接正常
                            </span>
                            <span>耗时 {tStatus.result.durationMs}ms</span>
                            <span>
                              实际返回模型：
                              {tStatus.result.actualModelKnown
                                ? tStatus.result.actualModel
                                : "未知（上游未返回）"}
                            </span>
                          </div>
                        ) : (
                          <span>连接失败：{tStatus.result.error}</span>
                        )}
                      </div>
                    )}
                    {!tStatus.result && tStatus.error && (
                      <div className="text-[11px]" style={{ color: t.danger }}>
                        {tStatus.error}
                      </div>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>

        {/* Execution Guardrails */}
        <section
          className="rounded-lg border p-4 sm:p-5"
          style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
        >
          <h3 className="text-sm font-semibold" style={{ color: t.inkPrimary }}>
            默认执行保护与限速
          </h3>
          <p className="text-xs mt-0.5 mb-3" style={{ color: t.inkSecondary }}>
            用于防止误触高费用或触发渠道限流；启动每轮评测前仍可临时覆盖。
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <label className="block">
              <span className="block text-[11px] mb-1" style={{ color: t.inkMuted }}>
                单轮默认调用上限
              </span>
              <input
                type="number"
                min="1"
                max="1000"
                value={execDraft.maxCallsPerRun}
                onChange={(e) =>
                  setExecDraft((prev) => ({ ...prev, maxCallsPerRun: Number(e.target.value) }))
                }
                className="w-full px-2.5 py-1.5 text-xs rounded border font-mono-code tabular-nums"
                style={{
                  borderColor: t.hairline,
                  backgroundColor: t.inputBg,
                  color: t.inkPrimary,
                }}
              />
            </label>

            <label className="block">
              <span className="block text-[11px] mb-1" style={{ color: t.inkMuted }}>
                单轮默认费用上限 (USD)
              </span>
              <input
                type="number"
                step="0.01"
                min="0.001"
                max="200"
                value={execDraft.maxBudgetUsd}
                onChange={(e) =>
                  setExecDraft((prev) => ({ ...prev, maxBudgetUsd: Number(e.target.value) }))
                }
                className="w-full px-2.5 py-1.5 text-xs rounded border font-mono-code tabular-nums"
                style={{
                  borderColor: t.hairline,
                  backgroundColor: t.inputBg,
                  color: t.inkPrimary,
                }}
              />
            </label>

            <label className="block">
              <span className="block text-[11px] mb-1" style={{ color: t.inkMuted }}>
                请求间隔限速 (ms)
              </span>
              <input
                type="number"
                min="0"
                max="15000"
                step="100"
                value={execDraft.delayMsBetweenCalls}
                onChange={(e) =>
                  setExecDraft((prev) => ({
                    ...prev,
                    delayMsBetweenCalls: Number(e.target.value),
                  }))
                }
                className="w-full px-2.5 py-1.5 text-xs rounded border font-mono-code tabular-nums"
                style={{
                  borderColor: t.hairline,
                  backgroundColor: t.inputBg,
                  color: t.inkPrimary,
                }}
              />
            </label>

            <div className="flex flex-col justify-end pb-1.5">
              <label
                className="inline-flex items-center gap-1.5 text-xs cursor-pointer"
                style={{ color: t.inkPrimary }}
              >
                <input
                  type="checkbox"
                  checked={execDraft.defaultUseCache}
                  onChange={(e) =>
                    setExecDraft((prev) => ({ ...prev, defaultUseCache: e.target.checked }))
                  }
                />
                默认复用同配置缓存
              </label>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
