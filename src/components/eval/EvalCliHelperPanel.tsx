import React, { useMemo, useState } from "react";
import { Check, Copy, Terminal } from "lucide-react";
import type { PromptStudioTheme } from "../PromptPreviewStudio";
import {
  generateCliCommand,
  type CliBuilderConfig,
} from "../../utils/evalBrowserEngine";
import type { BrainCotVariantId } from "../../../eval/types";

interface EvalCliHelperPanelProps {
  theme: PromptStudioTheme;
}

export function EvalCliHelperPanel({ theme: t }: EvalCliHelperPanelProps) {
  const [cfg, setCfg] = useState<CliBuilderConfig>({
    layer: "all",
    live: false,
    provider: "openai",
    model: "deepseek-chat",
    baseUrl: "https://api.deepseek.com/v1",
    variants: ["A_full_notes", "B_compact_decisions", "C_direct_contract"],
    blind: true,
    includeHoldout: false,
    maxCalls: 12,
    budgetUsd: 0.5,
    moduleFilter: "",
    caseFilter: "",
  });
  const [copied, setCopied] = useState(false);

  const command = useMemo(() => generateCliCommand(cfg), [cfg]);

  const toggleVariant = (v: BrainCotVariantId) => {
    setCfg((prev) => {
      const exists = prev.variants.includes(v);
      const next = exists
        ? prev.variants.filter((x) => x !== v)
        : [...prev.variants, v];
      return {
        ...prev,
        variants: next.length > 0 ? next : [v],
      };
    });
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-5 sm:p-8">
      <div className="max-w-[960px] mx-auto flex flex-col gap-7">
        {/* Quick How-To */}
        <section className="flex flex-col gap-3 pb-6 border-b" style={{ borderColor: t.hairline }}>
          <h2 className="text-lg font-semibold" style={{ color: t.inkPrimary }}>
            两种用法：在线零 API 交互 vs 本地批量真模型实测
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-[13px] leading-relaxed" style={{ color: t.inkSecondary }}>
            <div className="flex flex-col gap-1.5">
              <div className="font-semibold" style={{ color: t.inkPrimary }}>
                1. 直接在本页面使用（推荐日常调试，0 API 消耗）
              </div>
              <p>
                切到上方「L0 工程回放 / L1-Sync / L1-Load / L1-Brain / L2 传导」即可实时运行真实 <code className="font-mono-code">nde-v5/</code> 代码。你可以复制任意快照编译出的完整 Prompt 贴给外部模型，再把模型回复贴回「手动粘贴判卷」或「匿名盲评工作台」自动判分与盲评。
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <div className="font-semibold" style={{ color: t.inkPrimary }}>
                2. 本地终端批量跑真模型 API（如 DS V4.1 Flash）
              </div>
              <p>
                仓库拉到本地后，用下方命令生成器勾选测试层级与预算刹车，通过本地环境变量 <code className="font-mono-code">NDE_EVAL_API_KEY</code> 运行 CLI，自动命中 SHA-256 缓存并导出 Markdown 报告、盲评表与失败样例 JSON（浏览器页面不收集任何 API Key）。
              </p>
            </div>
          </div>
        </section>

        {/* CLI Command Generator */}
        <section className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold flex items-center gap-2" style={{ color: t.inkPrimary }}>
              <Terminal className="w-4 h-4" style={{ color: t.accent }} />
              本地 CLI 命令生成器
            </h3>
            <span className="text-xs" style={{ color: t.inkMuted }}>
              API 密钥仅通过本地环境变量传入，严禁写入代码或提交仓库
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="cli-layer" style={{ color: t.inkMuted }}>
                运行层级
              </label>
              <select
                id="cli-layer"
                value={cfg.layer}
                onChange={(e) =>
                  setCfg((p) => ({
                    ...p,
                    layer: e.target.value as CliBuilderConfig["layer"],
                  }))
                }
                className="px-2.5 py-2 rounded-md border outline-none"
                style={{ backgroundColor: t.inputBg, borderColor: t.hairline, color: t.inkPrimary }}
              >
                <option value="all">all（全量 L0 + L1 + L2）</option>
                <option value="l0">l0（零 API 工程回放）</option>
                <option value="l1-sync">l1-sync（12 组反事实语义）</option>
                <option value="l1-load">l1-load（A→F 负载与干扰）</option>
                <option value="l1-brain">l1-brain（Brain A/B/C 对照）</option>
                <option value="l2">l2（跨层传导审计）</option>
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="cli-mode" style={{ color: t.inkMuted }}>
                执行模式
              </label>
              <select
                id="cli-mode"
                value={cfg.live ? "live" : "offline"}
                onChange={(e) => setCfg((p) => ({ ...p, live: e.target.value === "live" }))}
                className="px-2.5 py-2 rounded-md border outline-none"
                style={{ backgroundColor: t.inputBg, borderColor: t.hairline, color: t.inkPrimary }}
              >
                <option value="offline">离线预检（默认，0 API 调用）</option>
                <option value="live">连接真实模型 API（--live）</option>
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="cli-module" style={{ color: t.inkMuted }}>
                按模块筛选（可选）
              </label>
              <input
                id="cli-module"
                type="text"
                value={cfg.moduleFilter}
                onChange={(e) => setCfg((p) => ({ ...p, moduleFilter: e.target.value }))}
                placeholder="如 a02 / epistemic / pacing"
                className="px-2.5 py-2 rounded-md border outline-none"
                style={{ backgroundColor: t.inputBg, borderColor: t.hairline, color: t.inkPrimary }}
              />
            </div>

            {cfg.live && (
              <>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="cli-provider" style={{ color: t.inkMuted }}>
                    接口协议
                  </label>
                  <select
                    id="cli-provider"
                    value={cfg.provider}
                    onChange={(e) =>
                      setCfg((p) => ({
                        ...p,
                        provider: e.target.value as CliBuilderConfig["provider"],
                      }))
                    }
                    className="px-2.5 py-2 rounded-md border outline-none"
                    style={{ backgroundColor: t.inputBg, borderColor: t.hairline, color: t.inkPrimary }}
                  >
                    <option value="openai">openai（兼容 DeepSeek / OpenRouter）</option>
                    <option value="gemini">gemini</option>
                    <option value="anthropic">anthropic</option>
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="cli-model" style={{ color: t.inkMuted }}>
                    模型名称
                  </label>
                  <input
                    id="cli-model"
                    type="text"
                    value={cfg.model}
                    onChange={(e) => setCfg((p) => ({ ...p, model: e.target.value }))}
                    className="px-2.5 py-2 rounded-md border outline-none font-mono-code"
                    style={{ backgroundColor: t.inputBg, borderColor: t.hairline, color: t.inkPrimary }}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="cli-baseurl" style={{ color: t.inkMuted }}>
                    Base URL
                  </label>
                  <input
                    id="cli-baseurl"
                    type="text"
                    value={cfg.baseUrl}
                    onChange={(e) => setCfg((p) => ({ ...p, baseUrl: e.target.value }))}
                    className="px-2.5 py-2 rounded-md border outline-none font-mono-code"
                    style={{ backgroundColor: t.inputBg, borderColor: t.hairline, color: t.inkPrimary }}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="cli-maxcalls" style={{ color: t.inkMuted }}>
                    最大调用数（--max-calls）
                  </label>
                  <input
                    id="cli-maxcalls"
                    type="number"
                    min={1}
                    max={200}
                    value={cfg.maxCalls}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, maxCalls: Math.max(1, Number(e.target.value) || 1) }))
                    }
                    className="px-2.5 py-2 rounded-md border outline-none font-mono-code tabular-nums"
                    style={{ backgroundColor: t.inputBg, borderColor: t.hairline, color: t.inkPrimary }}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="cli-budget" style={{ color: t.inkMuted }}>
                    成本上限 USD（--budget-usd）
                  </label>
                  <input
                    id="cli-budget"
                    type="number"
                    min={0.05}
                    step={0.1}
                    value={cfg.budgetUsd}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, budgetUsd: Math.max(0.05, Number(e.target.value) || 0.5) }))
                    }
                    className="px-2.5 py-2 rounded-md border outline-none font-mono-code tabular-nums"
                    style={{ backgroundColor: t.inputBg, borderColor: t.hairline, color: t.inkPrimary }}
                  />
                </div>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs" style={{ color: t.inkSecondary }}>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={cfg.variants.includes("A_full_notes")}
                onChange={() => toggleVariant("A_full_notes")}
              />
              方案 A
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={cfg.variants.includes("B_compact_decisions")}
                onChange={() => toggleVariant("B_compact_decisions")}
              />
              方案 B
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={cfg.variants.includes("C_direct_contract")}
                onChange={() => toggleVariant("C_direct_contract")}
              />
              方案 C
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={cfg.blind}
                onChange={(e) => setCfg((p) => ({ ...p, blind: e.target.checked }))}
              />
              导出匿名盲评表（--blind）
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={cfg.includeHoldout}
                onChange={(e) => setCfg((p) => ({ ...p, includeHoldout: e.target.checked }))}
              />
              包含 Holdout 验证集
            </label>
          </div>

          <div
            className="p-4 rounded-lg border flex flex-col gap-3"
            style={{ backgroundColor: t.rawBg, borderColor: t.hairline }}
          >
            <pre className="text-xs font-mono-code whitespace-pre-wrap break-all" style={{ color: t.inkPrimary }}>
              {command}
            </pre>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px]" style={{ color: t.inkMuted }}>
                报告自动输出至 eval/reports/（已写入 .gitignore，不会污染正式发布）
              </span>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
                style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? "已复制命令" : "复制命令"}
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
