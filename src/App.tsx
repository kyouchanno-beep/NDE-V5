import React, { useState } from "react";
import {
  Eye,
  EyeOff,
  SlidersHorizontal,
  MoreHorizontal,
  Plus,
  X,
  Check,
  Trash2,
  Monitor,
  Smartphone,
  ArrowUpRight,
  RotateCcw,
  Download,
  RefreshCw,
  Send,
  ChevronDown,
  ChevronRight,
  Plug,
  Cpu,
  Palette,
  Activity,
  Gauge,
} from "lucide-react";
import { TokenBudgetMeter } from "./components/TokenBudgetMeter";
import { PromptPreviewStudio } from "./components/PromptPreviewStudio";
import { EvalWorkbenchStudio } from "./components/EvalWorkbenchStudio";
import { CuratorStudio } from "./components/curator/CuratorStudio";

type WorkspaceMode = "eval" | "prompts" | "curator" | "ui_draft";
type ThemeId = "obsidian" | "velvet" | "slate" | "parchment";
type TabId = "stage" | "board" | "room" | "settings";
type SettingsSectionId = "appearance" | "models" | "cadence" | "telemetry";
type FabState = "idle" | "thinking" | "updated";

/**
 * Exclusive NDE V5 Brand Mark: Folded Folio (折页剧本)
 * Clean geometric 1.5px stroke open screenplay folio with bookmark ribbon.
 */
function FolioEmblem({
  className = "w-[18px] h-[18px]",
  color = "currentColor",
}: {
  className?: string;
  color?: string;
}) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M4.2 6.4C7 5.4 9.9 5.9 12 7.5C14.1 5.9 17 5.4 19.8 6.4V18.2C17 17.2 14.1 17.7 12 19.3C9.9 17.7 7 17.2 4.2 18.2V6.4Z"
        stroke={color}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M12 7.5V19.3" stroke={color} strokeWidth="1.4" />
      <path
        d="M15.2 6.2V11.6L16.7 10.4L18.2 11.6V6.1"
        stroke={color}
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
    </svg>
  );
}

interface ThemeTokens {
  id: ThemeId;
  name: string;
  shortLabel: string;
  cardSubtitle: string;
  tagline: string;
  isLight: boolean;
  outerBg: string;
  topBarBg: string;
  topBarBorder: string;
  panelBg: string;
  panelSheen: string;
  panelBorder: string;
  panelShadow: string;
  panelGlass: boolean;
  grainOpacity: number;
  surfaceSubtle: string;
  surfaceHover: string;
  hairline: string;
  inkPrimary: string;
  inkSecondary: string;
  inkMuted: string;
  inkGhost: string;
  accent: string;
  accentSoft: string;
  accentTextOnSolid: string;
  danger: string;
  success: string;
  inputBg: string;
  veilGradient: string;
  rawBg: string;
  fabBg: string;
}

const THEMES: Record<ThemeId, ThemeTokens> = {
  obsidian: {
    id: "obsidian",
    name: "炭墨铂金",
    shortLabel: "炭墨铂金",
    cardSubtitle: "松烟纯黑 · 淡香槟铂金",
    tagline: "纯净松烟黑 · 中性银灰字 · 淡香槟铂金微光",
    isLight: false,
    outerBg: "#08090B",
    topBarBg: "#0E0F11",
    topBarBorder: "rgba(240, 240, 244, 0.07)",
    panelBg: "rgba(15, 16, 18, 0.96)",
    panelSheen:
      "radial-gradient(68% 42% at 24% 0%, rgba(221, 209, 188, 0.085) 0%, rgba(221, 209, 188, 0) 100%)",
    panelBorder: "rgba(240, 240, 244, 0.1)",
    panelShadow:
      "0 36px 92px rgba(0, 0, 0, 0.84), inset 0 1px 0 rgba(255, 253, 248, 0.08)",
    panelGlass: true,
    grainOpacity: 0.016,
    surfaceSubtle: "rgba(240, 240, 244, 0.032)",
    surfaceHover: "rgba(240, 240, 244, 0.056)",
    hairline: "rgba(240, 240, 244, 0.08)",
    inkPrimary: "#F3F2EE",
    inkSecondary: "#B6B6BA",
    inkMuted: "#7C7D84",
    inkGhost: "rgba(240, 240, 244, 0.22)",
    accent: "#DDD1BC",
    accentSoft: "rgba(221, 209, 188, 0.11)",
    accentTextOnSolid: "#0F1012",
    danger: "#D97A76",
    success: "#8EB597",
    inputBg: "rgba(9, 10, 12, 0.66)",
    veilGradient:
      "linear-gradient(180deg, rgba(15,16,18,0.45) 0%, rgba(15,16,18,0.85) 55%, rgba(15,16,18,0.94) 100%)",
    rawBg: "#0A0B0D",
    fabBg: "rgba(15, 16, 18, 0.95)",
  },
  velvet: {
    id: "velvet",
    name: "午夜暮紫",
    shortLabel: "午夜暮紫",
    cardSubtitle: "黑曜墨蓝 · 烟熏暮紫",
    tagline: "午夜黑曜底 · 利落冷白字 · 烟熏暮紫微光",
    isLight: false,
    outerBg: "#08080D",
    topBarBg: "#0E0E14",
    topBarBorder: "rgba(232, 232, 246, 0.075)",
    panelBg: "rgba(16, 16, 22, 0.95)",
    panelSheen:
      "radial-gradient(68% 42% at 24% 0%, rgba(166, 150, 216, 0.1) 0%, rgba(166, 150, 216, 0) 100%)",
    panelBorder: "rgba(232, 232, 246, 0.105)",
    panelShadow:
      "0 36px 92px rgba(0, 0, 0, 0.85), inset 0 1px 0 rgba(242, 240, 255, 0.08)",
    panelGlass: true,
    grainOpacity: 0.018,
    surfaceSubtle: "rgba(232, 232, 246, 0.032)",
    surfaceHover: "rgba(232, 232, 246, 0.056)",
    hairline: "rgba(232, 232, 246, 0.08)",
    inkPrimary: "#F1F2F7",
    inkSecondary: "#B8BAC8",
    inkMuted: "#7C7F91",
    inkGhost: "rgba(232, 232, 246, 0.22)",
    accent: "#A696D8",
    accentSoft: "rgba(166, 150, 216, 0.13)",
    accentTextOnSolid: "#101016",
    danger: "#DE7A8B",
    success: "#86B8A8",
    inputBg: "rgba(9, 9, 14, 0.66)",
    veilGradient:
      "linear-gradient(180deg, rgba(16,16,22,0.45) 0%, rgba(16,16,22,0.85) 55%, rgba(16,16,22,0.94) 100%)",
    rawBg: "#0B0B10",
    fabBg: "rgba(16, 16, 22, 0.95)",
  },
  slate: {
    id: "slate",
    name: "冷月钛银",
    shortLabel: "冷月钛银",
    cardSubtitle: "深墨钛灰 · 冰玉青",
    tagline: "深墨钛灰 · 冰玉青微光 · 现代画廊",
    isLight: false,
    outerBg: "#080A0C",
    topBarBg: "#0D1014",
    topBarBorder: "rgba(220, 232, 242, 0.07)",
    panelBg: "rgba(16, 20, 25, 0.94)",
    panelSheen:
      "radial-gradient(68% 42% at 24% 0%, rgba(123, 181, 174, 0.09) 0%, rgba(123, 181, 174, 0) 100%)",
    panelBorder: "rgba(220, 232, 242, 0.11)",
    panelShadow:
      "0 36px 92px rgba(0, 0, 0, 0.82), inset 0 1px 0 rgba(236, 244, 252, 0.09)",
    panelGlass: true,
    grainOpacity: 0.025,
    surfaceSubtle: "rgba(220, 232, 242, 0.032)",
    surfaceHover: "rgba(220, 232, 242, 0.055)",
    hairline: "rgba(220, 232, 242, 0.08)",
    inkPrimary: "#EFF3F6",
    inkSecondary: "#BDC8D2",
    inkMuted: "#798794",
    inkGhost: "rgba(220, 232, 242, 0.22)",
    accent: "#7BB5AE",
    accentSoft: "rgba(123, 181, 174, 0.12)",
    accentTextOnSolid: "#0A1012",
    danger: "#DE7C82",
    success: "#7BB5AE",
    inputBg: "rgba(9, 12, 16, 0.62)",
    veilGradient:
      "linear-gradient(180deg, rgba(16,20,25,0.45) 0%, rgba(16,20,25,0.84) 55%, rgba(16,20,25,0.92) 100%)",
    rawBg: "#0A0D11",
    fabBg: "rgba(16, 20, 25, 0.94)",
  },
  parchment: {
    id: "parchment",
    name: "宣纸书稿",
    shortLabel: "宣纸书稿",
    cardSubtitle: "暖白宣纸 · 朱砂印",
    tagline: "暖白宣纸 · 朱砂印章 · 日间精装书",
    isLight: true,
    outerBg: "#E8E2D7",
    topBarBg: "#F2EDE3",
    topBarBorder: "rgba(28, 25, 23, 0.08)",
    panelBg: "#FAF7F2",
    panelSheen:
      "radial-gradient(68% 42% at 24% 0%, rgba(161, 61, 43, 0.05) 0%, rgba(161, 61, 43, 0) 100%)",
    panelBorder: "rgba(28, 25, 23, 0.11)",
    panelShadow:
      "0 28px 72px rgba(42, 34, 24, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.85)",
    panelGlass: false,
    grainOpacity: 0.028,
    surfaceSubtle: "rgba(28, 25, 23, 0.028)",
    surfaceHover: "rgba(28, 25, 23, 0.048)",
    hairline: "rgba(28, 25, 23, 0.085)",
    inkPrimary: "#1B1917",
    inkSecondary: "#4A433C",
    inkMuted: "#84796E",
    inkGhost: "rgba(28, 25, 23, 0.22)",
    accent: "#A13D2B",
    accentSoft: "rgba(161, 61, 43, 0.08)",
    accentTextOnSolid: "#FAF7F2",
    danger: "#B93829",
    success: "#2F6B48",
    inputBg: "rgba(255, 255, 255, 0.72)",
    veilGradient:
      "linear-gradient(180deg, rgba(250,247,242,0.45) 0%, rgba(250,247,242,0.85) 55%, rgba(250,247,242,0.95) 100%)",
    rawBg: "#F3EEE5",
    fabBg: "rgba(250, 247, 242, 0.96)",
  },
};

const QUICK_STEERS = [
  {
    label: "太紧绷 · 往日常缓一缓",
    nextPitch:
      "把试探的弦稍稍松半扣：借雨夜温茶与账本琐事铺开几拍松弛默契，留出呼吸缝隙。",
  },
  {
    label: "太闷了 · 加点变数",
    nextPitch:
      "打破静默僵局：一名不速之客叩响茶庄后门，迫使两人在外人面前临时站到同一边。",
  },
  {
    label: "别绕弯 · 准备推高潮",
    nextPitch: "收束迂回试探，顺着库房钥匙与青瓷杯底的墨渍直逼核心摊牌。",
  },
];

const RAW_D0_SAMPLE = `<director_guidance version="5.0" mode="advisory_compass">
🧭【使用原则】本卡仅为后台非强制灵感参考（非任务清单）：玩家意图绝对优先，普通轮次0条采用完全正常，单轮最多轻融1条，正文无需输出任何导演标签。
🌊【宏观气压】第1卷·涨潮发酵；场域风向：雨夜炭火微弱，茶香里藏着克制试探
💡【可选现场引子】
  1. [进行中·承接动机 | 语境:喝茶间隙] 师姐借递茶顺口问起昨夜库房灯亮
     ↳ 角色局内姿态指向：语气温和但目光未离你袖口，留出主动开口的台阶
</director_guidance>`;

export default function App() {
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>(() => {
    if (typeof window !== "undefined") {
      const m = new URLSearchParams(window.location.search).get("mode");
      if (m === "curator" || m === "prompts" || m === "ui_draft" || m === "eval") {
        return m;
      }
    }
    return "eval";
  });
  const [themeId, setThemeId] = useState<ThemeId>("obsidian");
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [activeTab, setActiveTab] = useState<TabId>("stage");
  const [settingsSection, setSettingsSection] =
    useState<SettingsSectionId>("appearance");
  const [engineEnabled, setEngineEnabled] = useState(true);
  const [fabState, setFabState] = useState<FabState>("thinking");

  // Stage states
  const [pitch, setPitch] = useState(
    "表面对账品茶，暗地里互相摸底昨夜库房的动静；茶意未散，试探已近临界。"
  );
  const [steerOpen, setSteerOpen] = useState(false);
  const [steerInput, setSteerInput] = useState("");
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [veilLifted, setVeilLifted] = useState(false);
  const [d0Mode, setD0Mode] = useState<"readable" | "raw">("readable");
  const [menuOpen, setMenuOpen] = useState(false);

  // Directives
  const [directives, setDirectives] = useState([
    { id: "d1", text: "保持慢热克制的古风分寸，不要突然狗血摊牌", enabled: true },
    { id: "d2", text: "给掌柜保留聪明人之间的体面与留白", enabled: true },
  ]);
  const [newDirective, setNewDirective] = useState("");

  // Writers' room
  const [roomInput, setRoomInput] = useState("");
  const [proposalAdopted, setProposalAdopted] = useState(false);
  const [roomMessages, setRoomMessages] = useState<
    { role: "user" | "brain"; text: string; proposal?: string }[]
  >([
    {
      role: "user",
      text: "感觉师姐试探得有点太温和了，怎么在不破坏古风分寸的前提下加一点压迫感？",
    },
    {
      role: "brain",
      text: "不需要让她提高音量。下一拍可以让她把那枚沾着库房松烟墨的旧算珠，不经意地压在账本折角上——一句话都不点破，压迫感自然就出来了。",
      proposal: "让沈清秋借归置物件无声亮出松烟墨线索，不口头质问",
    },
  ]);

  // Settings
  const [dockStyle, setDockStyle] = useState<"floating" | "topbar">("floating");
  const [defaultD0View, setDefaultD0View] = useState<"readable" | "raw">("readable");
  const [channelEdit, setChannelEdit] = useState<"brain" | "partner">("brain");
  const [singleModelMode, setSingleModelMode] = useState(false);
  const [provider, setProvider] = useState<"openai" | "gemini" | "anthropic">("openai");
  const [baseUrl, setBaseUrl] = useState("https://api.example.com/v1");
  const [apiKey, setApiKey] = useState("sk-demo-9f2a8c4e1b7d");
  const [showKey, setShowKey] = useState(false);
  const [modelName, setModelName] = useState("claude-opus-4-20250514");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [proxyMode, setProxyMode] = useState<"auto" | "proxy" | "direct">("auto");
  const [antiRefusal, setAntiRefusal] = useState<"auto" | "always" | "off">("auto");
  const [testResult, setTestResult] = useState<string | null>(null);
  const [triggerMode, setTriggerMode] = useState<"auto" | "manual">("auto");
  const [budgetTokens, setBudgetTokens] = useState<number>(100_000);
  const [blankBreathing, setBlankBreathing] = useState<1 | 2>(2);
  const [expandedLogId, setExpandedLogId] = useState<string | null>("log1");

  const t = THEMES[themeId];
  const isMobile = viewport === "mobile";

  const flashToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 2600);
  };

  const applySteer = (reason: string, customPitch?: string) => {
    const clean = reason.trim();
    if (!clean) return;
    setPitch(
      customPitch ||
        `已按「${clean}」重塑本卷脉络：保留库房试探的承重墙，顺势调整下一拍节奏与场域气压。`
    );
    setSteerInput("");
    setSteerOpen(false);
    setFabState("updated");
    flashToast(`已记录退回方向并重编：${clean}`);
  };

  const addDirective = () => {
    const clean = newDirective.trim();
    if (!clean) return;
    setDirectives((prev) => [
      ...prev,
      { id: `d_${Date.now()}`, text: clean, enabled: true },
    ]);
    setNewDirective("");
    flashToast("已钉入场外愿望板");
  };

  const sendRoomMessage = () => {
    const clean = roomInput.trim();
    if (!clean) return;
    setRoomMessages((prev) => [
      ...prev,
      { role: "user", text: clean },
      {
        role: "brain",
        text: "收到这个思路。可以先顺着眼前茶局的自然余波埋半步伏笔，等玩家真正接话后再让外部变量入场，既不突兀又能把层次拉厚。",
      },
    ]);
    setRoomInput("");
  };

  const adoptProposal = (proposal: string) => {
    if (proposalAdopted) return;
    setDirectives((prev) => [
      ...prev,
      { id: `prop_${Date.now()}`, text: proposal, enabled: true },
    ]);
    setProposalAdopted(true);
    flashToast("已将圆桌提案钉入愿望板");
  };

  const tensionSeries = [1, 1, 2, 1, 2, 2, 3, 2];
  const tensionPath = tensionSeries
    .map((val, i) => {
      const x = 12 + (i * 256) / (tensionSeries.length - 1);
      const y = val === 1 ? 46 : val === 2 ? 27 : 10;
      return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");

  const SETTINGS_NAV: {
    id: SettingsSectionId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: "appearance", label: "外观与主题", icon: Palette },
    { id: "models", label: "双模型通道", icon: Cpu },
    { id: "cadence", label: "编排与节奏", icon: Gauge },
    { id: "telemetry", label: "用量与日志", icon: Activity },
  ];

  const MOCK_LOGS = [
    {
      id: "log1",
      floor: "F6",
      kind: "场记核销",
      model: "gemini-2.5-flash",
      tokens: "1,420",
      ms: "680ms",
      summary: "d0_action: auto · 承接 SP1 推进中 · wake_brain: no",
    },
    {
      id: "log2",
      floor: "F4",
      kind: "总编剧续脉",
      model: "claude-opus-4",
      tokens: "8,940",
      ms: "4.2s",
      summary: "产出新卷《雨夜茶庄》· 滚动保留远期枯井底牌 · 更新 2 条台前引子",
    },
  ];

  return (
    <div
      className="min-h-screen w-full transition-colors duration-300 flex flex-col"
      style={{ backgroundColor: t.outerBg, color: t.inkPrimary }}
    >
      {/* Top Studio Bar */}
      <header
        className="w-full px-6 py-3 flex flex-wrap items-center justify-between gap-4 border-b transition-colors duration-300"
        style={{ backgroundColor: t.topBarBg, borderColor: t.topBarBorder }}
      >
        <div className="flex flex-wrap items-center gap-x-4 sm:gap-x-6 gap-y-2 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <FolioEmblem className="w-[18px] h-[18px]" color={t.accent} />
            <span
              className="text-[13px] font-medium tracking-[0.02em] whitespace-nowrap"
              style={{ color: t.inkPrimary }}
            >
              NDE V5 工坊
            </span>
          </div>

          <nav aria-label="工坊模式" className="flex flex-wrap items-center gap-x-4 sm:gap-x-5 gap-y-1.5 text-[13px] font-medium">
            {(
              [
                ["eval", "评测台"],
                ["prompts", "Prompt 预览"],
                ["curator", "世界绘卷"],
                ["ui_draft", "UI 草案"],
              ] as [WorkspaceMode, string][]
            ).map(([mode, label]) => {
              const active = workspaceMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setWorkspaceMode(mode)}
                  aria-current={active ? "page" : undefined}
                  className="relative py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  style={{ color: active ? t.inkPrimary : t.inkMuted }}
                >
                  {label}
                  {active && (
                    <span
                      className="absolute left-0 right-0 -bottom-[13px] h-[1.5px]"
                      style={{ backgroundColor: t.accent }}
                    />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Theme Switcher */}
        <div
          className="flex flex-wrap items-center gap-1 p-1 rounded-lg border"
          style={{
            backgroundColor: t.surfaceSubtle,
            borderColor: t.hairline,
          }}
        >
          {(Object.keys(THEMES) as ThemeId[]).map((id) => {
            const item = THEMES[id];
            const active = id === themeId;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setThemeId(id)}
                className="px-2.5 py-1 rounded-md text-xs font-medium transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer"
                style={{
                  backgroundColor: active ? t.accent : "transparent",
                  color: active ? t.accentTextOnSolid : t.inkMuted,
                }}
              >
                {item.shortLabel}
              </button>
            );
          })}
        </div>

        {/* Viewport Switcher (UI Draft only) */}
        {workspaceMode === "ui_draft" && (
          <div
            className="flex items-center gap-1 p-1 rounded-lg border shrink-0"
            style={{
              backgroundColor: t.surfaceSubtle,
              borderColor: t.hairline,
            }}
          >
            <button
              type="button"
              onClick={() => setViewport("desktop")}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
              style={{
                backgroundColor: !isMobile ? t.panelBg : "transparent",
                color: !isMobile ? t.inkPrimary : t.inkMuted,
              }}
            >
              <Monitor className="w-3.5 h-3.5" />
              桌面端
            </button>
            <button
              type="button"
              onClick={() => setViewport("mobile")}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
              style={{
                backgroundColor: isMobile ? t.panelBg : "transparent",
                color: isMobile ? t.inkPrimary : t.inkMuted,
              }}
            >
              <Smartphone className="w-3.5 h-3.5" />
              移动端
            </button>
          </div>
        )}
      </header>

      {workspaceMode === "eval" ? (
        <main className="flex-1 flex flex-col min-h-0">
          <EvalWorkbenchStudio theme={t} />
        </main>
      ) : workspaceMode === "prompts" ? (
        <main className="flex-1 flex flex-col min-h-0">
          <PromptPreviewStudio theme={t} />
        </main>
      ) : workspaceMode === "curator" ? (
        <main className="flex-1 flex flex-col min-h-0">
          <CuratorStudio theme={t} />
        </main>
      ) : (
        <main className="flex-1 w-full max-w-[1140px] mx-auto px-4 sm:px-8 py-6 sm:py-9 flex flex-col items-center gap-5">
        <div
          className="w-full max-w-[960px] flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{ color: t.inkMuted }}
        >
          <div className="flex items-center gap-2">
            <span style={{ color: t.inkSecondary, fontWeight: 500 }}>
              {t.shortLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span>{t.tagline}</span>
          </div>
          <div className="flex items-center gap-2">
            <span>悬浮球状态：</span>
            {(
              [
                ["idle", "静默"],
                ["thinking", "思考中"],
                ["updated", "已更新"],
              ] as [FabState, string][]
            ).map(([st, lbl]) => (
              <button
                key={st}
                type="button"
                onClick={() => setFabState(st)}
                className="px-2 py-0.5 rounded text-xs transition-colors cursor-pointer whitespace-nowrap"
                style={{
                  color: fabState === st ? t.accent : t.inkMuted,
                  backgroundColor: fabState === st ? t.accentSoft : "transparent",
                }}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {/* Panel + Breathing FAB Stage */}
        <div className="w-full max-w-[960px] flex justify-center relative pb-12">
          <div
            className="relative transition-all duration-300 flex flex-col overflow-hidden"
            style={{
              width: isMobile ? "390px" : "100%",
              height: isMobile ? "740px" : "670px",
              borderRadius: isMobile ? "24px" : "16px",
              backgroundColor: t.panelBg,
              backgroundImage: t.panelSheen,
              border: `1px solid ${t.panelBorder}`,
              boxShadow: t.panelShadow,
              backdropFilter: t.panelGlass ? "blur(28px)" : undefined,
            }}
          >
            {/* Subtle Film/Paper Tactile Grain Layer */}
            <div
              className="nde-grain pointer-events-none absolute inset-0 z-0"
              style={{ opacity: t.grainOpacity }}
              aria-hidden="true"
            />

            {/* Panel Header — Whisper-quiet single bar */}
            <div
              className="relative z-10 shrink-0 flex items-center justify-between gap-4 px-6 py-4 border-b"
              style={{ borderColor: t.hairline }}
            >
              <div className="flex items-center gap-2.5 shrink-0">
                <FolioEmblem className="w-[19px] h-[19px]" color={t.accent} />
                <span
                  className="text-[13px] font-medium tracking-[0.04em] whitespace-nowrap"
                  style={{ color: t.inkPrimary }}
                >
                  NDE 故事生态
                </span>
              </div>

              {!isMobile && (
                <nav className="flex items-center gap-7" aria-label="面板导航">
                  {(
                    [
                      ["stage", "导演台"],
                      ["board", "生态板"],
                      ["room", "编剧圆桌"],
                      ["settings", "设置"],
                    ] as [TabId, string][]
                  ).map(([id, label]) => {
                    const active = activeTab === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setActiveTab(id)}
                        className="relative py-1 text-[13px] font-medium tracking-[0.02em] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        style={{
                          color: active ? t.inkPrimary : t.inkMuted,
                        }}
                      >
                        {label}
                        {active && (
                          <span
                            className="absolute left-0 right-0 -bottom-[17px] h-[1.5px]"
                            style={{ backgroundColor: t.accent }}
                          />
                        )}
                      </button>
                    );
                  })}
                </nav>
              )}

              {/* Borderless quiet run status + overflow + close */}
              <div className="flex items-center gap-3 shrink-0 relative">
                <button
                  type="button"
                  onClick={() => {
                    setEngineEnabled((v) => !v);
                    flashToast(engineEnabled ? "引擎已暂停" : "引擎已开启运行");
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium tracking-[0.02em] transition-opacity hover:opacity-80 whitespace-nowrap cursor-pointer"
                  style={{ color: engineEnabled ? t.inkSecondary : t.inkMuted }}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{
                      backgroundColor: engineEnabled ? t.accent : t.inkGhost,
                    }}
                  />
                  {engineEnabled ? "运行中" : "已暂停"}
                </button>

                <span
                  className="h-3.5 w-[1px]"
                  style={{ backgroundColor: t.hairline }}
                  aria-hidden="true"
                />

                <button
                  type="button"
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-label="更多操作"
                  className="w-7 h-7 rounded-md inline-flex items-center justify-center transition-colors cursor-pointer"
                  style={{
                    color: menuOpen ? t.inkPrimary : t.inkMuted,
                    backgroundColor: menuOpen ? t.surfaceHover : "transparent",
                  }}
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => flashToast("示例预览模式：面板保持展开")}
                  aria-label="关闭面板"
                  className="w-7 h-7 rounded-md inline-flex items-center justify-center transition-colors cursor-pointer"
                  style={{ color: t.inkMuted }}
                >
                  <X className="w-4 h-4" />
                </button>

                {menuOpen && (
                  <div
                    className="absolute right-0 top-9 w-48 rounded-xl border py-1.5 z-30 shadow-2xl"
                    style={{
                      backgroundColor: t.isLight ? "#FFFFFF" : "#181615",
                      borderColor: t.panelBorder,
                    }}
                  >
                    {[
                      { icon: RefreshCw, label: "立即开卷解码", msg: "已触发开卷推演" },
                      { icon: ArrowUpRight, label: "唤醒总编剧续脉", msg: "已唤醒总编剧推演" },
                      { icon: Check, label: "手动核销本轮", msg: "已完成本轮场记核销" },
                      { icon: Download, label: "导出诊断报告", msg: "已复制脱敏诊断报告" },
                    ].map((act) => (
                      <button
                        key={act.label}
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          flashToast(act.msg);
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs flex items-center gap-2.5 transition-colors cursor-pointer"
                        style={{ color: t.inkSecondary }}
                        onMouseEnter={(e) =>
                          (e.currentTarget.style.backgroundColor = t.surfaceHover)
                        }
                        onMouseLeave={(e) =>
                          (e.currentTarget.style.backgroundColor = "transparent")
                        }
                      >
                        <act.icon className="w-3.5 h-3.5" style={{ color: t.inkMuted }} />
                        {act.label}
                      </button>
                    ))}
                    <div className="my-1 border-t" style={{ borderColor: t.hairline }} />
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        flashToast("需二次确认才会清空当前聊天数据");
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs flex items-center gap-2.5 transition-colors cursor-pointer"
                      style={{ color: t.danger }}
                      onMouseEnter={(e) =>
                        (e.currentTarget.style.backgroundColor = t.surfaceHover)
                      }
                      onMouseLeave={(e) =>
                        (e.currentTarget.style.backgroundColor = "transparent")
                      }
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      清空本聊数据
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Mobile Secondary Tab Row */}
            {isMobile && (
              <nav
                className="relative z-10 shrink-0 grid grid-cols-4 border-b px-2"
                style={{ borderColor: t.hairline }}
              >
                {(
                  [
                    ["stage", "导演台"],
                    ["board", "生态板"],
                    ["room", "圆桌"],
                    ["settings", "设置"],
                  ] as [TabId, string][]
                ).map(([id, label]) => {
                  const active = activeTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setActiveTab(id)}
                      className="relative py-2.5 text-xs font-medium text-center cursor-pointer whitespace-nowrap"
                      style={{ color: active ? t.inkPrimary : t.inkMuted }}
                    >
                      {label}
                      {active && (
                        <span
                          className="absolute left-5 right-5 bottom-0 h-[1.5px]"
                          style={{ backgroundColor: t.accent }}
                        />
                      )}
                    </button>
                  );
                })}
              </nav>
            )}

            {/* Inline Toast */}
            {toastMsg && (
              <div
                className="relative z-10 shrink-0 px-6 py-2 text-xs border-b flex items-center justify-between"
                style={{
                  backgroundColor: t.accentSoft,
                  borderColor: t.hairline,
                  color: t.inkPrimary,
                }}
              >
                <span>{toastMsg}</span>
                <button
                  type="button"
                  onClick={() => setToastMsg(null)}
                  className="cursor-pointer opacity-70 hover:opacity-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Panel Body */}
            <div className="relative z-10 flex-1 min-h-0 overflow-y-auto px-6 sm:px-9 py-7">
              {/* TAB 1: EDITORIAL DIRECTOR'S STAGE */}
              {activeTab === "stage" && (
                <div className="flex flex-col gap-8">
                  {/* Editorial Act Masthead — True Focal Anchor */}
                  <section className="flex flex-col gap-4">
                    <div className="flex items-start justify-between gap-6">
                      <div className="flex flex-col gap-3 min-w-0">
                        <div
                          className="flex items-center gap-2.5 text-[11.5px] tracking-[0.04em]"
                          style={{ color: t.inkMuted }}
                        >
                          <span>第一卷</span>
                          <span aria-hidden="true">/</span>
                          <span>涨潮发酵</span>
                          <span aria-hidden="true">/</span>
                          <span style={{ color: t.accent }}>稳态保戏</span>
                        </div>

                        <h1
                          className="font-editorial text-[28px] sm:text-[34px] font-medium tracking-[0.06em] leading-tight"
                          style={{ color: t.inkPrimary }}
                        >
                          雨夜茶庄
                        </h1>

                        <p
                          className="font-editorial text-[15px] sm:text-[16px] leading-[1.8] tracking-[0.02em] max-w-[54ch]"
                          style={{ color: t.inkSecondary }}
                        >
                          {pitch}
                        </p>
                      </div>

                      {/* Quiet Folio Index Mark on Desktop */}
                      {!isMobile && (
                        <div
                          className="shrink-0 flex flex-col items-end gap-1 pt-1 text-right"
                          style={{ color: t.inkMuted }}
                        >
                          <span
                            className="font-editorial text-[22px] font-normal tracking-[0.08em] leading-none"
                            style={{ color: t.inkGhost }}
                          >
                            01
                          </span>
                          <span className="text-[11px] tracking-[0.05em]">
                            第 6 轮 · 总编剧 1 · 场记 4
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Collapsible Steering Trigger */}
                    <div className="pt-0.5 flex flex-col gap-3">
                      <button
                        type="button"
                        onClick={() => setSteerOpen((v) => !v)}
                        className="self-start inline-flex items-center gap-2 text-xs tracking-[0.02em] transition-colors cursor-pointer"
                        style={{ color: steerOpen ? t.accent : t.inkMuted }}
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        <span>{steerOpen ? "收起风向微调" : "微调风向或打回重编"}</span>
                      </button>

                      {steerOpen && (
                        <div
                          className="p-4 rounded-xl border flex flex-col gap-3"
                          style={{
                            backgroundColor: t.surfaceSubtle,
                            borderColor: t.hairline,
                          }}
                        >
                          <div className="flex flex-wrap gap-2">
                            {QUICK_STEERS.map((q) => (
                              <button
                                key={q.label}
                                type="button"
                                onClick={() => applySteer(q.label, q.nextPitch)}
                                className="px-3 py-1.5 rounded-lg text-xs border transition-colors cursor-pointer"
                                style={{
                                  borderColor: t.hairline,
                                  backgroundColor: t.panelBg,
                                  color: t.inkSecondary,
                                }}
                              >
                                {q.label}
                              </button>
                            ))}
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={steerInput}
                              onChange={(e) => setSteerInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") applySteer(steerInput);
                              }}
                              placeholder="一句话说明不满意的地方（自动剥离旧稿，保留承重墙）…"
                              className="flex-1 min-w-0 px-3 py-2 rounded-lg text-xs border outline-none"
                              style={{
                                backgroundColor: t.inputBg,
                                borderColor: t.hairline,
                                color: t.inkPrimary,
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => applySteer(steerInput)}
                              className="px-4 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                              style={{
                                backgroundColor: t.accent,
                                color: t.accentTextOnSolid,
                              }}
                            >
                              打回重编
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </section>

                  <div className="w-full border-t" style={{ borderColor: t.hairline }} />

                  {/* Balanced 2-Column Editorial Split — Zero nested boxes */}
                  <div
                    className={`grid gap-9 ${
                      isMobile
                        ? "grid-cols-1"
                        : "grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]"
                    }`}
                  >
                    {/* Left: Onstage Sparks */}
                    <section className="flex flex-col gap-4 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <h2
                          className="text-[11.5px] font-medium tracking-[0.06em]"
                          style={{ color: t.inkMuted }}
                        >
                          台前灵感 · 零剧透
                        </h2>
                        <div className="flex items-center gap-3.5 text-xs">
                          <button
                            type="button"
                            onClick={() => setD0Mode("readable")}
                            className="cursor-pointer transition-colors"
                            style={{
                              color: d0Mode === "readable" ? t.inkPrimary : t.inkMuted,
                              fontWeight: d0Mode === "readable" ? 500 : 400,
                            }}
                          >
                            可读视图
                          </button>
                          <button
                            type="button"
                            onClick={() => setD0Mode("raw")}
                            className="cursor-pointer transition-colors"
                            style={{
                              color: d0Mode === "raw" ? t.inkPrimary : t.inkMuted,
                              fontWeight: d0Mode === "raw" ? 500 : 400,
                            }}
                          >
                            原始文本
                          </button>
                        </div>
                      </div>

                      {d0Mode === "readable" ? (
                        <div className="flex flex-col">
                          <div
                            className="pb-4 border-b text-[12.5px] leading-relaxed"
                            style={{
                              borderColor: t.hairline,
                              color: t.inkSecondary,
                            }}
                          >
                            <span style={{ color: t.inkMuted }}>场域气压 · </span>
                            雨夜炭火微弱，茶香里藏着克制试探
                          </div>

                          {/* Spark 01 */}
                          <div
                            className="py-4 border-b flex items-start gap-4"
                            style={{ borderColor: t.hairline }}
                          >
                            <span
                              className="font-editorial text-[16px] leading-none pt-1 shrink-0"
                              style={{ color: t.accent }}
                            >
                              01
                            </span>
                            <div className="flex flex-col gap-1.5 min-w-0">
                              <div
                                className="text-[11.5px] flex items-center gap-2 tracking-[0.02em]"
                                style={{ color: t.accent }}
                              >
                                <span>进行中 · 承接动机</span>
                                <span aria-hidden="true" style={{ color: t.inkMuted }}>
                                  ·
                                </span>
                                <span style={{ color: t.inkMuted }}>喝茶间隙</span>
                              </div>
                              <p
                                className="text-[13.5px] leading-[1.75]"
                                style={{ color: t.inkPrimary }}
                              >
                                师姐借递茶顺口问起昨夜库房灯亮，语气温和但目光未离你沾灰的袖口，留出主动开口的台阶。
                              </p>
                            </div>
                          </div>

                          {/* Spark 02 */}
                          <div className="py-4 flex items-start gap-4 opacity-80">
                            <span
                              className="font-editorial text-[16px] leading-none pt-1 shrink-0"
                              style={{ color: t.inkGhost }}
                            >
                              02
                            </span>
                            <div className="flex flex-col gap-1.5 min-w-0">
                              <div
                                className="text-[11.5px] flex items-center gap-2 tracking-[0.02em]"
                                style={{ color: t.inkMuted }}
                              >
                                <span>待触碰 · 备用切口</span>
                                <span aria-hidden="true">·</span>
                                <span>对话停顿</span>
                              </div>
                              <p
                                className="text-[13.5px] leading-[1.75]"
                                style={{ color: t.inkSecondary }}
                              >
                                柜台后传来算盘突然停住的轻响，小伙计端着热毛巾在帘外迟疑了半步。
                              </p>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <pre
                          className="p-4 rounded-xl border text-[11.5px] leading-relaxed font-mono-code whitespace-pre-wrap break-words overflow-x-auto"
                          style={{
                            backgroundColor: t.rawBg,
                            borderColor: t.hairline,
                            color: t.inkSecondary,
                          }}
                        >
                          {RAW_D0_SAMPLE}
                        </pre>
                      )}
                    </section>

                    {/* Right: Silk Spoiler Veil + Borderless Directive Pinboard */}
                    <section className="flex flex-col gap-7 min-w-0">
                      {/* Silk Tracing-Paper Spoiler Veil */}
                      <div className="flex flex-col gap-3">
                        <div className="flex items-center justify-between">
                          <h2
                            className="text-[11.5px] font-medium tracking-[0.06em]"
                            style={{ color: t.inkMuted }}
                          >
                            幕后底牌与手记
                          </h2>
                          {veilLifted && (
                            <button
                              type="button"
                              onClick={() => setVeilLifted(false)}
                              className="inline-flex items-center gap-1 text-xs cursor-pointer transition-opacity hover:opacity-80"
                              style={{ color: t.inkMuted }}
                            >
                              <EyeOff className="w-3.5 h-3.5" />
                              遮蔽
                            </button>
                          )}
                        </div>

                        <div
                          className="relative rounded-xl border p-4 overflow-hidden min-h-[118px]"
                          style={{
                            backgroundColor: t.surfaceSubtle,
                            borderColor: t.hairline,
                          }}
                        >
                          <div
                            className={`flex flex-col gap-2 text-[12.5px] leading-[1.75] transition-all duration-300 ${
                              veilLifted
                                ? "blur-0 opacity-100 select-text"
                                : "blur-[6.5px] opacity-35 select-none pointer-events-none"
                            }`}
                            style={{ color: t.inkSecondary }}
                          >
                            <p style={{ color: t.inkPrimary }}>
                              远期底牌：后院枯井下封着十年前真正改换账目的旧印泥匣。
                            </p>
                            <p>
                              下一拍后手：沈清秋其实早已核对过库房钥匙印痕，今晚留你吃茶并非问罪，而是想看你肯分几分真话。
                            </p>
                          </div>

                          {!veilLifted && (
                            <button
                              type="button"
                              onClick={() => setVeilLifted(true)}
                              className="group absolute inset-0 flex flex-col items-center justify-center gap-1.5 cursor-pointer transition-opacity"
                              style={{ background: t.veilGradient }}
                            >
                              <span
                                className="inline-flex items-center gap-2 text-xs font-medium tracking-[0.04em] transition-transform duration-200 group-hover:scale-[1.03]"
                                style={{ color: t.inkPrimary }}
                              >
                                <Eye className="w-3.5 h-3.5" style={{ color: t.accent }} />
                                揭开幕后底牌
                              </span>
                              <span
                                className="text-[11px] tracking-[0.02em]"
                                style={{ color: t.inkMuted }}
                              >
                                仅总编剧可见 · 物理防剧透
                              </span>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Hairline Minimal Directive Pinboard */}
                      <div className="flex flex-col gap-3">
                        <h2
                          className="text-[11.5px] font-medium tracking-[0.06em]"
                          style={{ color: t.inkMuted }}
                        >
                          场外愿望与禁令
                        </h2>

                        <div
                          className="flex items-center gap-2 pb-2 border-b"
                          style={{ borderColor: t.hairline }}
                        >
                          <input
                            type="text"
                            value={newDirective}
                            onChange={(e) => setNewDirective(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") addDirective();
                            }}
                            placeholder="写下想看的方向或禁区，回车钉上…"
                            className="flex-1 min-w-0 bg-transparent text-xs outline-none py-1"
                            style={{ color: t.inkPrimary }}
                          />
                          <button
                            type="button"
                            onClick={addDirective}
                            aria-label="添加愿望"
                            className="w-6 h-6 rounded-md inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                            style={{
                              color: t.accent,
                              backgroundColor: t.accentSoft,
                            }}
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <ul className="flex flex-col">
                          {directives.map((d) => (
                            <li
                              key={d.id}
                              className="py-2.5 border-b last:border-b-0 flex items-center justify-between gap-3 text-xs"
                              style={{ borderColor: t.hairline }}
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setDirectives((prev) =>
                                    prev.map((item) =>
                                      item.id === d.id
                                        ? { ...item, enabled: !item.enabled }
                                        : item
                                    )
                                  )
                                }
                                className="flex items-center gap-2.5 text-left min-w-0 cursor-pointer"
                                style={{
                                  color: d.enabled ? t.inkSecondary : t.inkMuted,
                                  textDecoration: d.enabled ? "none" : "line-through",
                                }}
                              >
                                <span
                                  className="w-3.5 h-3.5 rounded-[4px] border inline-flex items-center justify-center shrink-0"
                                  style={{
                                    borderColor: d.enabled ? t.accent : t.hairline,
                                    backgroundColor: d.enabled
                                      ? t.accentSoft
                                      : "transparent",
                                  }}
                                >
                                  {d.enabled && (
                                    <Check
                                      className="w-2.5 h-2.5"
                                      style={{ color: t.accent }}
                                    />
                                  )}
                                </span>
                                <span className="truncate">{d.text}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setDirectives((prev) =>
                                    prev.filter((item) => item.id !== d.id)
                                  )
                                }
                                aria-label="删除"
                                className="shrink-0 opacity-45 hover:opacity-100 cursor-pointer"
                                style={{ color: t.inkMuted }}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </section>
                  </div>
                </div>
              )}

              {/* TAB 2: STORY BOARD */}
              {activeTab === "board" && (
                <div className="flex flex-col gap-8">
                  <section className="flex flex-col gap-3">
                    <div className="flex items-center justify-between text-xs">
                      <span
                        className="tracking-[0.04em]"
                        style={{ color: t.inkMuted, fontWeight: 500 }}
                      >
                        近 8 轮张力走势
                      </span>
                      <span style={{ color: t.inkMuted }}>平缓 · 摩擦 · 峰值</span>
                    </div>
                    <div
                      className="rounded-xl border px-5 py-4"
                      style={{
                        backgroundColor: t.surfaceSubtle,
                        borderColor: t.hairline,
                      }}
                    >
                      <svg viewBox="0 0 280 58" className="w-full h-14 overflow-visible">
                        <line
                          x1="8"
                          y1="46"
                          x2="272"
                          y2="46"
                          stroke={t.hairline}
                          strokeDasharray="2 3"
                        />
                        <line
                          x1="8"
                          y1="27"
                          x2="272"
                          y2="27"
                          stroke={t.hairline}
                          strokeDasharray="2 3"
                        />
                        <path
                          d={tensionPath}
                          fill="none"
                          stroke={t.accent}
                          strokeWidth="1.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        {tensionSeries.map((val, i) => {
                          const cx = 12 + (i * 256) / (tensionSeries.length - 1);
                          const cy = val === 1 ? 46 : val === 2 ? 27 : 10;
                          return (
                            <circle
                              key={i}
                              cx={cx}
                              cy={cy}
                              r="2.6"
                              fill={t.panelBg}
                              stroke={t.accent}
                              strokeWidth="1.5"
                            />
                          );
                        })}
                      </svg>
                    </div>
                  </section>

                  <div className={`grid gap-9 ${isMobile ? "grid-cols-1" : "grid-cols-2"}`}>
                    <section className="flex flex-col gap-2">
                      <h3
                        className="text-[11.5px] font-medium tracking-[0.06em]"
                        style={{ color: t.inkMuted }}
                      >
                        近期既成事实流水
                      </h3>
                      {[
                        { f: "F3", text: "陈安当面否认昨夜去过西厢库房" },
                        { f: "F5", text: "青瓷茶盏底意外露出一点松烟墨渍" },
                        { f: "F6", text: "沈清秋将库房铜钥顺手放在案几边缘" },
                      ].map((row) => (
                        <div
                          key={row.f}
                          className="py-3 border-b flex items-baseline gap-3.5 text-xs"
                          style={{ borderColor: t.hairline }}
                        >
                          <span className="shrink-0" style={{ color: t.accent }}>
                            {row.f}
                          </span>
                          <span style={{ color: t.inkSecondary }}>{row.text}</span>
                        </div>
                      ))}
                    </section>

                    <section className="flex flex-col gap-2">
                      <h3
                        className="text-[11.5px] font-medium tracking-[0.06em]"
                        style={{ color: t.inkMuted }}
                      >
                        正文即兴新苗头
                      </h3>
                      {[
                        { f: "F5", text: "掌柜袖口沾了后院枯井边才有的青苔" },
                        { f: "F6", text: "茶庄小伙计听见「松烟墨」时明显顿了半拍" },
                      ].map((row) => (
                        <div
                          key={row.f}
                          className="py-3 border-b flex items-baseline gap-3.5 text-xs"
                          style={{ borderColor: t.hairline }}
                        >
                          <span className="shrink-0" style={{ color: t.inkMuted }}>
                            {row.f}
                          </span>
                          <span style={{ color: t.inkSecondary }}>{row.text}</span>
                        </div>
                      ))}
                    </section>
                  </div>
                </div>
              )}

              {/* TAB 3: WRITERS' ROOM */}
              {activeTab === "room" && (
                <div className="flex flex-col h-full justify-between gap-4">
                  <div className="flex flex-col gap-5">
                    {roomMessages.map((m, idx) => (
                      <div
                        key={idx}
                        className={`flex flex-col gap-1.5 ${
                          m.role === "user" ? "items-end" : "items-start"
                        }`}
                      >
                        <span className="text-[11px]" style={{ color: t.inkMuted }}>
                          {m.role === "user" ? "你" : "幕后总编剧"}
                        </span>
                        <div
                          className="max-w-[85%] rounded-xl px-4 py-3 text-[13px] leading-[1.75] border"
                          style={{
                            backgroundColor:
                              m.role === "user" ? t.accentSoft : t.surfaceSubtle,
                            borderColor: t.hairline,
                            color: t.inkPrimary,
                          }}
                        >
                          {m.text}
                          {m.proposal && (
                            <div
                              className="mt-3 pt-2.5 border-t flex items-center justify-between gap-3 text-xs"
                              style={{ borderColor: t.hairline }}
                            >
                              <span style={{ color: t.inkSecondary }}>
                                提案：{m.proposal}
                              </span>
                              <button
                                type="button"
                                onClick={() => adoptProposal(m.proposal!)}
                                className="px-2.5 py-1 rounded-md font-medium shrink-0 cursor-pointer"
                                style={{
                                  backgroundColor: proposalAdopted
                                    ? t.surfaceHover
                                    : t.accent,
                                  color: proposalAdopted
                                    ? t.inkMuted
                                    : t.accentTextOnSolid,
                                }}
                              >
                                {proposalAdopted ? "已钉板" : "采纳到钉板"}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div
                    className="pt-3 border-t flex items-center gap-2"
                    style={{ borderColor: t.hairline }}
                  >
                    <input
                      type="text"
                      value={roomInput}
                      onChange={(e) => setRoomInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") sendRoomMessage();
                      }}
                      placeholder="和幕后总编剧商量接下来的走向、节奏或伏笔…"
                      className="flex-1 min-w-0 px-3.5 py-2.5 rounded-lg text-xs border outline-none"
                      style={{
                        backgroundColor: t.inputBg,
                        borderColor: t.hairline,
                        color: t.inkPrimary,
                      }}
                    />
                    <button
                      type="button"
                      onClick={sendRoomMessage}
                      className="px-4 py-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                      style={{
                        backgroundColor: t.accent,
                        color: t.accentTextOnSolid,
                      }}
                    >
                      <Send className="w-3.5 h-3.5" />
                      发送
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 4: STUDIO SETTINGS (Clean, no icon-picker bloat) */}
              {activeTab === "settings" && (
                <div
                  className={`grid gap-7 h-full ${
                    isMobile
                      ? "grid-cols-1"
                      : "grid-cols-[156px_minmax(0,1fr)]"
                  }`}
                >
                  <aside
                    className={
                      isMobile
                        ? "grid grid-cols-2 gap-1.5 pb-3 border-b"
                        : "flex flex-col gap-1 pr-5 border-r"
                    }
                    style={{ borderColor: t.hairline }}
                  >
                    {SETTINGS_NAV.map((item) => {
                      const active = settingsSection === item.id;
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setSettingsSection(item.id)}
                          className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left cursor-pointer whitespace-nowrap"
                          style={{
                            backgroundColor: active ? t.accentSoft : "transparent",
                            color: active ? t.accent : t.inkMuted,
                          }}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </aside>

                  <div className="flex flex-col gap-7 min-w-0">
                    {/* SECTION 1: APPEARANCE & THEME */}
                    {settingsSection === "appearance" && (
                      <>
                        <section className="flex flex-col gap-3.5">
                          <div className="flex flex-col gap-1">
                            <h2
                              className="text-[13.5px] font-medium"
                              style={{ color: t.inkPrimary }}
                            >
                              界面主题
                            </h2>
                            <p className="text-xs" style={{ color: t.inkMuted }}>
                              内置四套视觉皮肤，一键切换以贴合你的酒馆背景。
                            </p>
                          </div>

                          <div className="grid grid-cols-2 gap-3">
                            {(Object.keys(THEMES) as ThemeId[]).map((id) => {
                              const th = THEMES[id];
                              const active = themeId === id;
                              return (
                                <button
                                  key={id}
                                  type="button"
                                  onClick={() => setThemeId(id)}
                                  className="text-left rounded-xl p-3 border transition-all cursor-pointer flex flex-col gap-3"
                                  style={{
                                    backgroundColor: active
                                      ? t.accentSoft
                                      : t.surfaceSubtle,
                                    borderColor: active ? t.accent : t.hairline,
                                  }}
                                >
                                  <div
                                    className="w-full h-16 rounded-lg border px-3 py-2.5 flex items-start justify-between gap-3 overflow-hidden"
                                    style={{
                                      backgroundColor: th.panelBg,
                                      backgroundImage: th.panelSheen,
                                      borderColor: th.panelBorder,
                                    }}
                                  >
                                    <div className="flex-1 min-w-0 h-full flex flex-col justify-between">
                                      <span
                                        className="w-10 h-1.5 rounded-full"
                                        style={{
                                          backgroundColor: th.inkPrimary,
                                          opacity: 0.86,
                                        }}
                                      />
                                      <div className="flex flex-col gap-1.5">
                                        <span
                                          className="w-[88%] h-1.5 rounded-full"
                                          style={{
                                            backgroundColor: th.inkSecondary,
                                            opacity: 0.45,
                                          }}
                                        />
                                        <span
                                          className="w-[62%] h-1 rounded-full"
                                          style={{
                                            backgroundColor: th.inkMuted,
                                            opacity: 0.45,
                                          }}
                                        />
                                      </div>
                                    </div>
                                    <span
                                      className="w-[8px] h-[28px] rounded-full shrink-0"
                                      style={{ backgroundColor: th.accent }}
                                    />
                                  </div>

                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex flex-col gap-0.5">
                                      <span
                                        className="text-xs font-medium"
                                        style={{ color: t.inkPrimary }}
                                      >
                                        {th.name}
                                      </span>
                                      <span
                                        className="text-[11px]"
                                        style={{ color: t.inkMuted }}
                                      >
                                        {th.cardSubtitle}
                                      </span>
                                    </div>
                                    {active && (
                                      <Check
                                        className="w-3.5 h-3.5 shrink-0"
                                        style={{ color: t.accent }}
                                      />
                                    )}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </section>

                        <div className="border-t" style={{ borderColor: t.hairline }} />

                        <section className="flex flex-col gap-4">
                          <div className="flex items-center justify-between gap-4">
                            <div>
                              <div
                                className="text-xs font-medium"
                                style={{ color: t.inkPrimary }}
                              >
                                面板入口位置
                              </div>
                              <div className="text-[11px] mt-0.5" style={{ color: t.inkMuted }}>
                                悬浮折页圆标可自由拖动贴边，顶栏模式则嵌入酒馆顶部
                              </div>
                            </div>
                            <div
                              className="flex items-center gap-1 p-0.5 rounded-lg border shrink-0"
                              style={{
                                backgroundColor: t.surfaceSubtle,
                                borderColor: t.hairline,
                              }}
                            >
                              {(
                                [
                                  ["floating", "悬浮圆标"],
                                  ["topbar", "嵌入顶栏"],
                                ] as ["floating" | "topbar", string][]
                              ).map(([val, lbl]) => (
                                <button
                                  key={val}
                                  type="button"
                                  onClick={() => setDockStyle(val)}
                                  className="px-2.5 py-1 rounded-md text-xs cursor-pointer whitespace-nowrap"
                                  style={{
                                    backgroundColor:
                                      dockStyle === val ? t.panelBg : "transparent",
                                    color:
                                      dockStyle === val ? t.inkPrimary : t.inkMuted,
                                  }}
                                >
                                  {lbl}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-4">
                            <div>
                              <div
                                className="text-xs font-medium"
                                style={{ color: t.inkPrimary }}
                              >
                                台前 @D0 默认展示
                              </div>
                              <div className="text-[11px] mt-0.5" style={{ color: t.inkMuted }}>
                                日常推荐可读灵感视图，排错时可在导演台一键切原始文本
                              </div>
                            </div>
                            <div
                              className="flex items-center gap-1 p-0.5 rounded-lg border shrink-0"
                              style={{
                                backgroundColor: t.surfaceSubtle,
                                borderColor: t.hairline,
                              }}
                            >
                              {(
                                [
                                  ["readable", "可读视图"],
                                  ["raw", "原始文本"],
                                ] as ["readable" | "raw", string][]
                              ).map(([val, lbl]) => (
                                <button
                                  key={val}
                                  type="button"
                                  onClick={() => {
                                    setDefaultD0View(val);
                                    setD0Mode(val);
                                  }}
                                  className="px-2.5 py-1 rounded-md text-xs cursor-pointer whitespace-nowrap"
                                  style={{
                                    backgroundColor:
                                      defaultD0View === val ? t.panelBg : "transparent",
                                    color:
                                      defaultD0View === val ? t.inkPrimary : t.inkMuted,
                                  }}
                                >
                                  {lbl}
                                </button>
                              ))}
                            </div>
                          </div>
                        </section>
                      </>
                    )}

                    {/* SECTION 2: DUAL-MODEL CHANNELS */}
                    {settingsSection === "models" && (
                      <div className="flex flex-col gap-5">
                        <div className="flex items-center justify-between gap-3 flex-wrap">
                          <div
                            className="flex items-center gap-1 p-1 rounded-lg border"
                            style={{
                              backgroundColor: t.surfaceSubtle,
                              borderColor: t.hairline,
                            }}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setChannelEdit("brain");
                                setModelName("claude-opus-4-20250514");
                              }}
                              className="px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap"
                              style={{
                                backgroundColor:
                                  channelEdit === "brain" ? t.accent : "transparent",
                                color:
                                  channelEdit === "brain"
                                    ? t.accentTextOnSolid
                                    : t.inkMuted,
                              }}
                            >
                              幕后总编剧（慢思考）
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setChannelEdit("partner");
                                setModelName("gemini-2.5-flash");
                              }}
                              className="px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap"
                              style={{
                                backgroundColor:
                                  channelEdit === "partner" ? t.accent : "transparent",
                                color:
                                  channelEdit === "partner"
                                    ? t.accentTextOnSolid
                                    : t.inkMuted,
                              }}
                            >
                              场记搭档（每轮巡场）
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => setSingleModelMode((v) => !v)}
                            className="inline-flex items-center gap-2 text-xs cursor-pointer"
                            style={{ color: t.inkSecondary }}
                          >
                            <span
                              className="w-7 h-4 rounded-full relative transition-colors inline-block"
                              style={{
                                backgroundColor: singleModelMode ? t.accent : t.hairline,
                              }}
                            >
                              <span
                                className="w-3 h-3 rounded-full absolute top-0.5 transition-all"
                                style={{
                                  backgroundColor: t.panelBg,
                                  left: singleModelMode ? "14px" : "2px",
                                }}
                              />
                            </span>
                            仅用单模型
                          </button>
                        </div>

                        <div className="flex flex-col gap-4">
                          <div className="flex flex-col gap-1.5">
                            <label
                              className="text-xs font-medium"
                              style={{ color: t.inkSecondary }}
                            >
                              接口协议
                            </label>
                            <div className="grid grid-cols-3 gap-2">
                              {(
                                [
                                  ["openai", "OpenAI 兼容"],
                                  ["gemini", "Google Gemini"],
                                  ["anthropic", "Anthropic"],
                                ] as ["openai" | "gemini" | "anthropic", string][]
                              ).map(([p, lbl]) => (
                                <button
                                  key={p}
                                  type="button"
                                  onClick={() => setProvider(p)}
                                  className="py-2 px-3 rounded-lg text-xs border transition-colors cursor-pointer"
                                  style={{
                                    backgroundColor:
                                      provider === p ? t.accentSoft : t.surfaceSubtle,
                                    borderColor: provider === p ? t.accent : t.hairline,
                                    color: provider === p ? t.accent : t.inkSecondary,
                                  }}
                                >
                                  {lbl}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div
                            className={`grid gap-3.5 ${
                              isMobile ? "grid-cols-1" : "grid-cols-2"
                            }`}
                          >
                            <div className="flex flex-col gap-1.5">
                              <label
                                className="text-xs font-medium"
                                style={{ color: t.inkSecondary }}
                              >
                                API 地址（Base URL）
                              </label>
                              <input
                                type="text"
                                value={baseUrl}
                                onChange={(e) => setBaseUrl(e.target.value)}
                                className="px-3 py-2 rounded-lg text-xs font-mono-code border outline-none"
                                style={{
                                  backgroundColor: t.inputBg,
                                  borderColor: t.hairline,
                                  color: t.inkPrimary,
                                }}
                              />
                              <span
                                className="text-[11px] font-mono-code truncate"
                                style={{ color: t.inkMuted }}
                              >
                                {baseUrl.replace(/\/$/, "")}/chat/completions
                              </span>
                            </div>

                            <div className="flex flex-col gap-1.5">
                              <label
                                className="text-xs font-medium"
                                style={{ color: t.inkSecondary }}
                              >
                                API 密钥（仅保存在本机）
                              </label>
                              <div className="relative flex items-center">
                                <input
                                  type={showKey ? "text" : "password"}
                                  value={apiKey}
                                  onChange={(e) => setApiKey(e.target.value)}
                                  className="w-full pl-3 pr-9 py-2 rounded-lg text-xs font-mono-code border outline-none"
                                  style={{
                                    backgroundColor: t.inputBg,
                                    borderColor: t.hairline,
                                    color: t.inkPrimary,
                                  }}
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowKey((v) => !v)}
                                  aria-label="显示或隐藏密钥"
                                  className="absolute right-2.5 cursor-pointer"
                                  style={{ color: t.inkMuted }}
                                >
                                  {showKey ? (
                                    <EyeOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Eye className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-col gap-1.5">
                            <label
                              className="text-xs font-medium"
                              style={{ color: t.inkSecondary }}
                            >
                              模型名称
                            </label>
                            <div className="flex items-center gap-2 flex-wrap">
                              <input
                                type="text"
                                value={modelName}
                                onChange={(e) => setModelName(e.target.value)}
                                className="flex-1 min-w-[200px] px-3 py-2 rounded-lg text-xs font-mono-code border outline-none"
                                style={{
                                  backgroundColor: t.inputBg,
                                  borderColor: t.hairline,
                                  color: t.inkPrimary,
                                }}
                              />
                              <button
                                type="button"
                                onClick={() => flashToast("已从接口拉取 14 个可用模型")}
                                className="px-3 py-2 rounded-lg text-xs border transition-colors cursor-pointer whitespace-nowrap"
                                style={{
                                  borderColor: t.hairline,
                                  backgroundColor: t.surfaceSubtle,
                                  color: t.inkSecondary,
                                }}
                              >
                                拉取列表
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setTestResult("连接成功 · 200 OK · 延迟 412ms（直连通道）")
                                }
                                className="px-3.5 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                                style={{
                                  backgroundColor: t.accent,
                                  color: t.accentTextOnSolid,
                                }}
                              >
                                <Plug className="w-3.5 h-3.5" />
                                测试连通
                              </button>
                            </div>
                            {testResult && (
                              <div
                                className="mt-1 px-3 py-2 rounded-lg border text-xs flex items-center justify-between"
                                style={{
                                  backgroundColor: t.surfaceSubtle,
                                  borderColor: t.hairline,
                                  color: t.success,
                                }}
                              >
                                <span>{testResult}</span>
                                <button
                                  type="button"
                                  onClick={() => setTestResult(null)}
                                  className="cursor-pointer opacity-70"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>

                          <div
                            className="rounded-xl border overflow-hidden"
                            style={{ borderColor: t.hairline }}
                          >
                            <button
                              type="button"
                              onClick={() => setAdvancedOpen((v) => !v)}
                              className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-medium cursor-pointer"
                              style={{
                                backgroundColor: t.surfaceSubtle,
                                color: t.inkSecondary,
                              }}
                            >
                              <span>高级网络、代理与防拒答选项</span>
                              {advancedOpen ? (
                                <ChevronDown className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" />
                              )}
                            </button>

                            {advancedOpen && (
                              <div
                                className="p-4 flex flex-col gap-3.5 border-t text-xs"
                                style={{ borderColor: t.hairline }}
                              >
                                <div className="flex items-center justify-between gap-3 flex-wrap">
                                  <span style={{ color: t.inkSecondary }}>跨域代理策略</span>
                                  <div className="flex items-center gap-1.5">
                                    {(
                                      [
                                        ["auto", "自动回退"],
                                        ["proxy", "强制代理"],
                                        ["direct", "浏览器直连"],
                                      ] as ["auto" | "proxy" | "direct", string][]
                                    ).map(([m, lbl]) => (
                                      <button
                                        key={m}
                                        type="button"
                                        onClick={() => setProxyMode(m)}
                                        className="px-2.5 py-1 rounded-md border cursor-pointer"
                                        style={{
                                          borderColor:
                                            proxyMode === m ? t.accent : t.hairline,
                                          color:
                                            proxyMode === m ? t.accent : t.inkMuted,
                                        }}
                                      >
                                        {lbl}
                                      </button>
                                    ))}
                                  </div>
                                </div>

                                <div className="flex items-center justify-between gap-3 flex-wrap">
                                  <span style={{ color: t.inkSecondary }}>防拒答工具护甲</span>
                                  <div className="flex items-center gap-1.5">
                                    {(
                                      [
                                        ["auto", "自动适配"],
                                        ["always", "始终启用"],
                                        ["off", "关闭"],
                                      ] as ["auto" | "always" | "off", string][]
                                    ).map(([m, lbl]) => (
                                      <button
                                        key={m}
                                        type="button"
                                        onClick={() => setAntiRefusal(m)}
                                        className="px-2.5 py-1 rounded-md border cursor-pointer"
                                        style={{
                                          borderColor:
                                            antiRefusal === m ? t.accent : t.hairline,
                                          color:
                                            antiRefusal === m ? t.accent : t.inkMuted,
                                        }}
                                      >
                                        {lbl}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* SECTION 3: CADENCE */}
                    {settingsSection === "cadence" && (
                      <div className="flex flex-col gap-5">
                        <div className="flex flex-col gap-1">
                          <h2
                            className="text-[13.5px] font-medium"
                            style={{ color: t.inkPrimary }}
                          >
                            推演节奏与上下文预算
                          </h2>
                          <p className="text-xs" style={{ color: t.inkMuted }}>
                            控制后台编剧何时自动介入、如何对待空白卡，以及每次读取的上下文深度。
                          </p>
                        </div>

                        <div
                          className="flex flex-col divide-y"
                          style={{ borderColor: t.hairline }}
                        >
                          <div
                            className="py-3.5 flex items-center justify-between gap-4"
                            style={{ borderColor: t.hairline }}
                          >
                            <div>
                              <div className="text-xs font-medium" style={{ color: t.inkPrimary }}>
                                总编剧唤醒方式
                              </div>
                              <div className="text-[11px] mt-0.5" style={{ color: t.inkMuted }}>
                                自动模式会在弹药见底、连续偏航或重大转折时静默续脉
                              </div>
                            </div>
                            <div
                              className="flex items-center gap-1 p-0.5 rounded-lg border shrink-0"
                              style={{
                                backgroundColor: t.surfaceSubtle,
                                borderColor: t.hairline,
                              }}
                            >
                              {(
                                [
                                  ["auto", "智能自动"],
                                  ["manual", "仅手动触发"],
                                ] as ["auto" | "manual", string][]
                              ).map(([v, lbl]) => (
                                <button
                                  key={v}
                                  type="button"
                                  onClick={() => setTriggerMode(v)}
                                  className="px-2.5 py-1 rounded-md text-xs cursor-pointer"
                                  style={{
                                    backgroundColor:
                                      triggerMode === v ? t.panelBg : "transparent",
                                    color:
                                      triggerMode === v ? t.inkPrimary : t.inkMuted,
                                  }}
                                >
                                  {lbl}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div
                            className="py-3.5 flex flex-col"
                            style={{ borderColor: t.hairline }}
                          >
                            <div
                              className={`flex ${
                                isMobile
                                  ? "flex-col gap-2.5"
                                  : "items-center justify-between gap-4"
                              }`}
                            >
                              <div>
                                <div className="text-xs font-medium" style={{ color: t.inkPrimary }}>
                                  上下文收割预算
                                </div>
                                <div className="text-[11px] mt-0.5" style={{ color: t.inkMuted }}>
                                  动态分配世界书、MVU、编年史与近轮正文；保最新两轮完整原文，超限时更早楼层自动退回摘要防爆窗
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                                <div
                                  className="flex items-center gap-1 p-0.5 rounded-lg border shrink-0"
                                  style={{
                                    backgroundColor: t.surfaceSubtle,
                                    borderColor: t.hairline,
                                  }}
                                >
                                  {(
                                    [
                                      [64_000, "64K"],
                                      [100_000, "100K"],
                                      [200_000, "200K"],
                                    ] as [number, string][]
                                  ).map(([v, lbl]) => (
                                    <button
                                      key={v}
                                      type="button"
                                      onClick={() => setBudgetTokens(v)}
                                      className="px-2.5 py-1 rounded-md text-xs font-mono tabular-nums cursor-pointer whitespace-nowrap shrink-0"
                                      style={{
                                        backgroundColor:
                                          budgetTokens === v ? t.panelBg : "transparent",
                                        color:
                                          budgetTokens === v ? t.inkPrimary : t.inkMuted,
                                      }}
                                    >
                                      {lbl}
                                    </button>
                                  ))}
                                </div>
                                <input
                                  type="number"
                                  min={4000}
                                  max={1000000}
                                  step={4000}
                                  value={budgetTokens}
                                  onChange={(e) => {
                                    const n = Number(e.target.value);
                                    if (Number.isFinite(n) && n > 0) {
                                      setBudgetTokens(Math.min(1_000_000, Math.max(4_000, Math.round(n))));
                                    }
                                  }}
                                  aria-label="自定义上下文收割预算"
                                  className="w-[84px] px-2.5 py-1 rounded-lg border text-xs font-mono tabular-nums text-right focus:outline-none"
                                  style={{
                                    backgroundColor: t.inputBg,
                                    borderColor: t.hairline,
                                    color: t.inkPrimary,
                                  }}
                                />
                              </div>
                            </div>

                            <TokenBudgetMeter
                              budgetTokens={budgetTokens}
                              theme={t}
                              isMobile={isMobile}
                              onQuickApplyBudget={(next) => {
                                setBudgetTokens(next);
                                flashToast(`已将上下文收割预算调至 ${Math.round(next / 1000)}K`);
                              }}
                            />
                          </div>

                          <div
                            className="py-3.5 flex items-center justify-between gap-4"
                            style={{ borderColor: t.hairline }}
                          >
                            <div>
                              <div className="text-xs font-medium" style={{ color: t.inkPrimary }}>
                                空白 / 极简卡开局留白
                              </div>
                              <div className="text-[11px] mt-0.5" style={{ color: t.inkMuted }}>
                                等正文先长出第一块真实设定砖块再开卷，避免凭空编造
                              </div>
                            </div>
                            <div
                              className="flex items-center gap-1 p-0.5 rounded-lg border shrink-0"
                              style={{
                                backgroundColor: t.surfaceSubtle,
                                borderColor: t.hairline,
                              }}
                            >
                              {([1, 2] as (1 | 2)[]).map((n) => (
                                <button
                                  key={n}
                                  type="button"
                                  onClick={() => setBlankBreathing(n)}
                                  className="px-3 py-1 rounded-md text-xs cursor-pointer"
                                  style={{
                                    backgroundColor:
                                      blankBreathing === n ? t.panelBg : "transparent",
                                    color:
                                      blankBreathing === n ? t.inkPrimary : t.inkMuted,
                                  }}
                                >
                                  {n} 轮
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* SECTION 4: TELEMETRY */}
                    {settingsSection === "telemetry" && (
                      <div className="flex flex-col gap-5">
                        <div className="grid grid-cols-3 gap-3">
                          {[
                            { label: "总编剧推演", val: "2 次" },
                            { label: "场记核销", val: "6 次" },
                            { label: "本聊累计 Token", val: "14,820" },
                          ].map((kpi) => (
                            <div
                              key={kpi.label}
                              className="rounded-xl border px-3.5 py-3 flex flex-col gap-1"
                              style={{
                                backgroundColor: t.surfaceSubtle,
                                borderColor: t.hairline,
                              }}
                            >
                              <span className="text-[11px]" style={{ color: t.inkMuted }}>
                                {kpi.label}
                              </span>
                              <span
                                className="text-base font-medium"
                                style={{ color: t.inkPrimary }}
                              >
                                {kpi.val}
                              </span>
                            </div>
                          ))}
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-xs font-medium" style={{ color: t.inkMuted }}>
                            近期后台调用记录
                          </h3>
                          <button
                            type="button"
                            onClick={() =>
                              flashToast("已复制脱敏诊断报告（已自动擦除 API Key）")
                            }
                            className="inline-flex items-center gap-1.5 text-xs cursor-pointer"
                            style={{ color: t.accent }}
                          >
                            <Download className="w-3.5 h-3.5" />
                            导出脱敏诊断报告
                          </button>
                        </div>

                        <div className="flex flex-col gap-2">
                          {MOCK_LOGS.map((lg) => {
                            const open = expandedLogId === lg.id;
                            return (
                              <div
                                key={lg.id}
                                className="rounded-xl border overflow-hidden"
                                style={{
                                  backgroundColor: t.surfaceSubtle,
                                  borderColor: t.hairline,
                                }}
                              >
                                <button
                                  type="button"
                                  onClick={() => setExpandedLogId(open ? null : lg.id)}
                                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs cursor-pointer"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <span className="shrink-0" style={{ color: t.accent }}>
                                      {lg.floor}
                                    </span>
                                    <span
                                      className="font-medium shrink-0"
                                      style={{ color: t.inkPrimary }}
                                    >
                                      {lg.kind}
                                    </span>
                                    <span
                                      className="font-mono-code truncate text-[11px]"
                                      style={{ color: t.inkMuted }}
                                    >
                                      {lg.model}
                                    </span>
                                  </div>
                                  <span className="shrink-0" style={{ color: t.inkMuted }}>
                                    {lg.tokens} tok · {lg.ms}
                                  </span>
                                </button>
                                {open && (
                                  <div
                                    className="px-3.5 py-2.5 border-t text-xs font-mono-code"
                                    style={{
                                      borderColor: t.hairline,
                                      backgroundColor: t.rawBg,
                                      color: t.inkSecondary,
                                    }}
                                  >
                                    {lg.summary}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Exclusive Folded Folio Floating Breathing Badge (48px circle + 24px icon) */}
          <button
            type="button"
            onClick={() =>
              setFabState((cur) =>
                cur === "idle"
                  ? "thinking"
                  : cur === "thinking"
                    ? "updated"
                    : "idle"
              )
            }
            title="点击切换悬浮球微状态演示"
            className="absolute right-0 sm:-right-4 bottom-0 z-20 w-12 h-12 rounded-full flex items-center justify-center cursor-pointer transition-transform duration-150 hover:scale-105"
            style={{
              backgroundColor: t.fabBg,
              border: `1px solid ${fabState === "idle" ? t.panelBorder : t.accent}`,
              boxShadow: t.panelShadow,
              backdropFilter: "blur(14px)",
            }}
          >
            {fabState === "thinking" && (
              <svg
                className="absolute inset-0 w-full h-full animate-nde-ring"
                viewBox="0 0 48 48"
              >
                <circle
                  cx="24"
                  cy="24"
                  r="22.2"
                  fill="none"
                  stroke={t.accent}
                  strokeWidth="1.5"
                  strokeDasharray="28 112"
                  strokeLinecap="round"
                />
              </svg>
            )}
            {fabState === "updated" && (
              <span
                className="absolute -inset-1 rounded-full border animate-nde-ready pointer-events-none"
                style={{ borderColor: t.accent }}
              />
            )}
            <FolioEmblem
              className="w-6 h-6 relative z-10"
              color={fabState === "idle" ? t.inkSecondary : t.accent}
            />
          </button>
        </div>
      </main>
      )}
    </div>
  );
}
