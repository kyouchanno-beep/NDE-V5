import {
  getKeepBlankState,
  isDecelerateASuppressedByAssertive,
  resolveEffectiveD0Pressure,
  selectDefaultFirstTurnSparks,
} from "./firewall";
import { buildContextTokenBreakdown, formatCompactTokenCount, parseTagList } from "./harvester";
import { parseCustomHeaders, previewResolvedEndpoint } from "./llm";
import type { NdeV5Orchestrator } from "./orchestrator";
import {
  computeDirectivesSig,
  DECELERATE_LENS_PLAY_LABELS,
  formatNarrativeProfileSummary,
  hasActiveNarrativeModules,
  LONG_ARC_PACE_LABELS,
  NARRATIVE_FOCUS_LABELS,
  NARRATIVE_TONE_LABELS,
  sanitizeD0MaxPlotSparks,
  sanitizeNarrativeProfile,
  sanitizeRhythmProfile,
  SCENE_PACE_LABELS,
  TURN_BEAT_LENGTH_LABELS,
} from "./state";
import { CLOCK_STATUS_LABELS, EPISTEMIC_SHORT_BADGE } from "./ledger";
import { getActiveDirectedBeat } from "./directed";
import { formatFunnelBoardSummary, isSparkPrerequisiteMet } from "./funnel";
import type {
  AntiRefusalMode,
  ApiProvider,
  ApiSettings,
  BrainTriggerMode,
  D0PressureLevel,
  D0PressureMode,
  LongArcPace,
  NarrativeFocusId,
  NarrativeProfile,
  NarrativeToneId,
  ProxyTransportMode,
  ScenePace,
  TensionLevel,
  TidalPhase,
  TurnBeatLength,
  UiThemeId,
} from "./types";

const PANEL_ID = "nde5-panel-root";
const DOCK_ID = "nde5-dock-btn";
const WAND_ITEM_ID = "nde5-wand-item";
const STYLE_ID = "nde5-styles";
const WRITERS_DRAFT_STORAGE_KEY = "nde_v5_wr_drafts";
const IOS_FONT_LINK_ID = "nde5-ios-serif-font";
const IOS_SERIF_FONT_HREFS = [
  "https://fonts.googleapis.cn/css2?family=Noto+Serif+SC:wght@400;500;600&display=swap",
  "https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400;500;600&display=swap",
];

export const COMPANION_PROSE_STYLE_SNIPPET = [
  "【NDE V5.3 伴侣文风建议（可选粘贴至酒馆主预设末尾）】",
  "- 节奏与停笔：允许场景留白、停顿与生活细节自然呼吸，不必每轮强行制造冲突或一口气演完结局；推进到情绪落点或留给对方接球的瞬间即可自然收笔。",
  "- 导演便签配合：若上下文出现 <director_guidance> / <director_stage_cues>，请将其视作低侵入幕后参考——优先100%顺应玩家本轮输入与情感流向，契合时自然化用台前切口或降速留韵，绝不照搬提示原文、不生硬转场、不提前点破未落地悬念。",
].join("\n");

export function isIOSUserAgent(ua: string, platform = "", maxTouchPoints = 0): boolean {
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  if (/Macintosh/i.test(ua) && maxTouchPoints > 1) return true;
  if (platform === "MacIntel" && maxTouchPoints > 1) return true;
  return false;
}

type SettingsSectionId = "appearance" | "models" | "cadence" | "telemetry";

const TIDAL_LABEL: Record<TidalPhase, string> = {
  seeding: "蓄水铺垫",
  rising: "涨潮发酵",
  peak: "洪峰质变",
  aftermath: "退潮余波",
};

const TENSION_LABEL: Record<TensionLevel, string> = {
  calm: "平缓",
  friction: "摩擦",
  peak: "高潮",
};

const D0_PRESSURE_MODE_LABEL: Record<D0PressureMode, string> = {
  subtle: "克制",
  guided: "积极",
  assertive: "强推",
  auto: "自适应",
};

const D0_PRESSURE_LEVEL_LABEL: Record<D0PressureLevel, string> = {
  subtle: "克制",
  guided: "积极",
  assertive: "强推",
};

const THEME_META: Array<{
  id: UiThemeId;
  name: string;
  tagline: string;
  swatchBg: string;
  swatchInk: string;
  swatchAccent: string;
  swatchLine: string;
}> = [
  {
    id: "obsidian",
    name: "炭墨铂金",
    tagline: "松烟纯黑 · 淡香槟铂金",
    swatchBg: "#0F1012",
    swatchInk: "#F3F2EE",
    swatchAccent: "#DDD1BC",
    swatchLine: "rgba(240,240,244,0.16)",
  },
  {
    id: "velvet",
    name: "午夜暮紫",
    tagline: "黑曜墨蓝 · 烟熏暮紫",
    swatchBg: "#101016",
    swatchInk: "#F1F2F7",
    swatchAccent: "#A696D8",
    swatchLine: "rgba(232,232,246,0.16)",
  },
  {
    id: "slate",
    name: "冷月钛银",
    tagline: "深墨钛灰 · 冰玉青",
    swatchBg: "#101419",
    swatchInk: "#EFF3F6",
    swatchAccent: "#7BB5AE",
    swatchLine: "rgba(220,232,242,0.16)",
  },
  {
    id: "parchment",
    name: "宣纸书稿",
    tagline: "暖白宣纸 · 朱砂印章",
    swatchBg: "#FAF7F2",
    swatchInk: "#1B1917",
    swatchAccent: "#A13D2B",
    swatchLine: "rgba(28,25,23,0.14)",
  },
];

const QUICK_STEERS = [
  "太紧绷 · 往日常缓一缓",
  "太闷了 · 加点变数",
  "别绕弯 · 准备推高潮",
];

function esc(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escAttr(s: unknown): string {
  return esc(s).replace(/"/g, "&quot;");
}

function renderWritersText(raw: string): string {
  const normalized = String(raw ?? "").replace(/\r\n?/g, "\n").trim();
  if (!normalized) return "";
  const lines = normalized.split("\n");
  const blocks: string[] = [];
  let para: string[] = [];
  let listItems: string[] = [];

  const fmtInline = (line: string): string =>
    esc(line)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");

  const flushPara = () => {
    if (para.length > 0) {
      blocks.push(`<p class="nde5-chat-p">${para.map(fmtInline).join("<br/>")}</p>`);
      para = [];
    }
  };
  const flushList = () => {
    if (listItems.length > 0) {
      blocks.push(`<ul class="nde5-chat-ul">${listItems.map((it) => `<li>${fmtInline(it)}</li>`).join("")}</ul>`);
      listItems = [];
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushPara();
      flushList();
      continue;
    }
    const hMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (hMatch) {
      flushPara();
      flushList();
      blocks.push(`<div class="nde5-chat-h">${fmtInline(hMatch[1])}</div>`);
      continue;
    }
    const liMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (liMatch) {
      flushPara();
      listItems.push(liMatch[1]);
      continue;
    }
    flushList();
    para.push(trimmed);
  }
  flushPara();
  flushList();
  return blocks.join("");
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, "0");
}

function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  return n.toLocaleString("en-US");
}

/**
 * Exclusive NDE V5 Brand Mark: Folded Folio (折页剧本).
 * Clean geometric 1.5px stroke open screenplay folio with bookmark ribbon.
 */
function folioSvg(size = 18): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="display:block;flex-shrink:0;">
    <path d="M4.2 6.4C7 5.4 9.9 5.9 12 7.5C14.1 5.9 17 5.4 19.8 6.4V18.2C17 17.2 14.1 17.7 12 19.3C9.9 17.7 7 17.2 4.2 18.2V6.4Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
    <path d="M12 7.5V19.3" stroke="currentColor" stroke-width="1.4"/>
    <path d="M15.2 6.2V11.6L16.7 10.4L18.2 11.6V6.1" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/>
  </svg>`;
}

function iconMore(): string {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="5" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/></svg>`;
}

function iconClose(): string {
  return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6L18 18M18 6L6 18" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;
}

function iconSliders(): string {
  return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7H20M4 17H20" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="9" cy="7" r="2.2" fill="var(--nde5-bg)" stroke="currentColor" stroke-width="1.5"/><circle cx="15" cy="17" r="2.2" fill="var(--nde5-bg)" stroke="currentColor" stroke-width="1.5"/></svg>`;
}

function iconEye(off = false): string {
  if (off) {
    return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 3L21 21M10.6 10.6A2.5 2.5 0 0 0 13.4 13.4M9.4 5.3A10.2 10.2 0 0 1 12 5C16.8 5 20.4 8.6 21.5 12C20.9 13.8 19.6 15.6 17.8 17M6.3 7C4.5 8.3 3.2 10.1 2.5 12C3.6 15.4 7.2 19 12 19C13.6 19 15 18.6 16.3 18" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M2.5 12C3.6 8.6 7.2 5 12 5C16.8 5 20.4 8.6 21.5 12C20.4 15.4 16.8 19 12 19C7.2 19 3.6 15.4 2.5 12Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.8" stroke="currentColor" stroke-width="1.5"/></svg>`;
}

function iconPlus(): string {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 5V19M5 12H19" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`;
}

function iconTrash(): string {
  return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7H20M9.5 4H14.5M6.5 7L7.3 19C7.4 19.8 8 20.5 8.8 20.5H15.2C16 20.5 16.6 19.8 16.7 19L17.5 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function iconStageUp(): string {
  return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 19V5M12 5L6.5 10.5M12 5L17.5 10.5M5 20H19" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function iconChevron(open = false): string {
  return open
    ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 9L12 15L18 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`
    : `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 6L15 12L9 18" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function iconSend(): string {
  return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M21 3L10 14M21 3L14.5 21L10 14L3 9.5L21 3Z" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function iconCheck(size = 13): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="display:block;flex-shrink:0;"><path d="M5 12.5L9.8 17.2L19 7.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function iconMeterRefresh(size = 12): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true" class="nde5-meter-refresh-ico"><path d="M20 12A8 8 0 1 1 17.6 6.3M20 4V9H15" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function iconPalette(): string {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="flex-shrink:0;"><path d="M12 3a9 9 0 0 0 0 18h1.5a2.2 2.2 0 0 0 1.6-3.7 1.8 1.8 0 0 1 1.3-3h2.1A4.5 4.5 0 0 0 21 9.8 9 9 0 0 0 12 3Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><circle cx="7.5" cy="11.5" r="1" fill="currentColor"/><circle cx="10.5" cy="7.8" r="1" fill="currentColor"/><circle cx="15.2" cy="8.2" r="1" fill="currentColor"/></svg>`;
}

function iconCpu(): string {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="flex-shrink:0;"><rect x="6" y="6" width="12" height="12" rx="2" stroke="currentColor" stroke-width="1.5"/><rect x="9.5" y="9.5" width="5" height="5" rx="0.8" stroke="currentColor" stroke-width="1.3"/><path d="M9 2.5V6M15 2.5V6M9 18V21.5M15 18V21.5M2.5 9H6M2.5 15H6M18 9H21.5M18 15H21.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`;
}

function iconGauge(): string {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="flex-shrink:0;"><path d="M4.5 16.5a8.5 8.5 0 1 1 15 0" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M12 14L16 9.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="14" r="1.5" fill="currentColor"/></svg>`;
}

function iconActivity(): string {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="flex-shrink:0;"><path d="M3 12h4l2.5-6.5L14.5 18.5 17 12h4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function iconPlug(): string {
  return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="flex-shrink:0;"><path d="M12 22v-5M9 8V3M15 8V3M18 8H6v3a6 6 0 0 0 12 0V8Z" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function iconDownload(): string {
  return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="flex-shrink:0;"><path d="M12 4v11m0 0l-4-4m4 4l4-4M4 19h16" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function iconRefresh(): string {
  return `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="flex-shrink:0;"><path d="M20 11a8 8 0 1 0 2 5.3M20 4v7h-7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function iconUndo(): string {
  return `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="flex-shrink:0;"><path d="M9 14L4 9l5-5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function iconBolt(size = 12): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="flex-shrink:0;"><path d="M13 2L4.5 13.5H12L11 22L19.5 10.5H12L13 2Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

/**
 * Tactile noise overlay (inline SVG data URI) for subtle editorial paper/stone depth.
 */
const GRAIN_SVG_URI =
  "url(\"data:image/svg+xml,%3Csvg viewBox='0 0 180 180' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.88' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";

/**
 * Fully namespaced (`nde5-*`) luxury styles with 4 built-in themes (`obsidian`, `velvet`, `slate`, `parchment`).
 * 100% immune to SillyTavern / Tailwind `.fixed` / `.hidden` collisions.
 */
const NDE5_CSS = `
#${DOCK_ID}, #${PANEL_ID} {
  --nde5-bg: rgba(15, 16, 18, 0.96);
  --nde5-sheen: radial-gradient(68% 42% at 24% 0%, rgba(221, 209, 188, 0.085) 0%, rgba(221, 209, 188, 0) 100%);
  --nde5-border: rgba(240, 240, 244, 0.1);
  --nde5-shadow: 0 36px 92px rgba(0, 0, 0, 0.84), inset 0 1px 0 rgba(255, 253, 248, 0.08);
  --nde5-grain: 0.016;
  --nde5-subtle: rgba(240, 240, 244, 0.032);
  --nde5-hover: rgba(240, 240, 244, 0.056);
  --nde5-hairline: rgba(240, 240, 244, 0.08);
  --nde5-ink: #F3F2EE;
  --nde5-ink-2: #B6B6BA;
  --nde5-muted: #7C7D84;
  --nde5-ghost: rgba(240, 240, 244, 0.22);
  --nde5-accent: #DDD1BC;
  --nde5-accent-soft: rgba(221, 209, 188, 0.11);
  --nde5-accent-on: #0F1012;
  --nde5-danger: #D97A76;
  --nde5-danger-soft: rgba(217, 122, 118, 0.12);
  --nde5-success: #8EB597;
  --nde5-input-bg: rgba(9, 10, 12, 0.66);
  --nde5-veil: linear-gradient(180deg, rgba(15,16,18,0.45) 0%, rgba(15,16,18,0.85) 55%, rgba(15,16,18,0.94) 100%);
  --nde5-raw-bg: #0A0B0D;
  --nde5-fab-bg: rgba(15, 16, 18, 0.95);
  --nde5-menu-bg: #17181B;
  --nde5-meter-track: rgba(255, 255, 255, 0.07);
  --nde5-seg-wb: var(--nde5-accent);
  --nde5-seg-story: #6F8CA6;
  --nde5-seg-mem: #7DA48E;
  --nde5-seg-char: #B89572;
  --nde5-seg-fw: rgba(240, 240, 244, 0.30);
  --nde5-font-sans: "Plus Jakarta Sans", "Noto Sans SC", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
  --nde5-font-serif: "Noto Serif SC", Georgia, "Source Han Serif SC", "STZhongsong", "Songti SC", "STSong", "Hiragino Mincho ProN", serif;
  --nde5-font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color-scheme: dark;
}
#${DOCK_ID}[data-theme="velvet"], #${PANEL_ID}[data-theme="velvet"] {
  --nde5-bg: rgba(16, 16, 22, 0.95);
  --nde5-sheen: radial-gradient(68% 42% at 24% 0%, rgba(166, 150, 216, 0.1) 0%, rgba(166, 150, 216, 0) 100%);
  --nde5-border: rgba(232, 232, 246, 0.105);
  --nde5-shadow: 0 36px 92px rgba(0, 0, 0, 0.85), inset 0 1px 0 rgba(242, 240, 255, 0.08);
  --nde5-grain: 0.018;
  --nde5-subtle: rgba(232, 232, 246, 0.032);
  --nde5-hover: rgba(232, 232, 246, 0.056);
  --nde5-hairline: rgba(232, 232, 246, 0.08);
  --nde5-ink: #F1F2F7;
  --nde5-ink-2: #B8BAC8;
  --nde5-muted: #7C7F91;
  --nde5-ghost: rgba(232, 232, 246, 0.22);
  --nde5-accent: #A696D8;
  --nde5-accent-soft: rgba(166, 150, 216, 0.13);
  --nde5-accent-on: #101016;
  --nde5-danger: #DE7A8B;
  --nde5-danger-soft: rgba(222, 122, 139, 0.12);
  --nde5-success: #86B8A8;
  --nde5-input-bg: rgba(9, 9, 14, 0.66);
  --nde5-veil: linear-gradient(180deg, rgba(16,16,22,0.45) 0%, rgba(16,16,22,0.85) 55%, rgba(16,16,22,0.94) 100%);
  --nde5-raw-bg: #0B0B10;
  --nde5-fab-bg: rgba(16, 16, 22, 0.95);
  --nde5-menu-bg: #171720;
  color-scheme: dark;
}
#${DOCK_ID}[data-theme="slate"], #${PANEL_ID}[data-theme="slate"] {
  --nde5-bg: rgba(16, 20, 25, 0.94);
  --nde5-sheen: radial-gradient(68% 42% at 24% 0%, rgba(123, 181, 174, 0.09) 0%, rgba(123, 181, 174, 0) 100%);
  --nde5-border: rgba(220, 232, 242, 0.11);
  --nde5-shadow: 0 36px 92px rgba(0, 0, 0, 0.82), inset 0 1px 0 rgba(236, 244, 252, 0.09);
  --nde5-grain: 0.025;
  --nde5-subtle: rgba(220, 232, 242, 0.032);
  --nde5-hover: rgba(220, 232, 242, 0.055);
  --nde5-hairline: rgba(220, 232, 242, 0.08);
  --nde5-ink: #EFF3F6;
  --nde5-ink-2: #BDC8D2;
  --nde5-muted: #798794;
  --nde5-ghost: rgba(220, 232, 242, 0.22);
  --nde5-accent: #7BB5AE;
  --nde5-accent-soft: rgba(123, 181, 174, 0.12);
  --nde5-accent-on: #0A1012;
  --nde5-danger: #DE7C82;
  --nde5-danger-soft: rgba(222, 124, 130, 0.12);
  --nde5-success: #7BB5AE;
  --nde5-input-bg: rgba(9, 12, 16, 0.62);
  --nde5-veil: linear-gradient(180deg, rgba(16,20,25,0.45) 0%, rgba(16,20,25,0.84) 55%, rgba(16,20,25,0.92) 100%);
  --nde5-raw-bg: #0A0D11;
  --nde5-fab-bg: rgba(16, 20, 25, 0.94);
  --nde5-menu-bg: #151B22;
  color-scheme: dark;
}
#${DOCK_ID}[data-theme="parchment"], #${PANEL_ID}[data-theme="parchment"] {
  --nde5-bg: #FAF7F2;
  --nde5-sheen: radial-gradient(68% 42% at 24% 0%, rgba(161, 61, 43, 0.045) 0%, rgba(161, 61, 43, 0) 100%);
  --nde5-border: rgba(28, 25, 23, 0.12);
  --nde5-shadow: 0 28px 72px rgba(42, 34, 24, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.9);
  --nde5-grain: 0;
  --nde5-subtle: rgba(28, 25, 23, 0.028);
  --nde5-hover: rgba(28, 25, 23, 0.055);
  --nde5-hairline: rgba(28, 25, 23, 0.09);
  --nde5-ink: #1A1816;
  --nde5-ink-2: #3F3933;
  --nde5-muted: #766C61;
  --nde5-ghost: rgba(28, 25, 23, 0.14);
  --nde5-accent: #A13D2B;
  --nde5-accent-soft: rgba(161, 61, 43, 0.08);
  --nde5-accent-on: #FAF7F2;
  --nde5-danger: #B93829;
  --nde5-danger-soft: rgba(185, 56, 41, 0.09);
  --nde5-success: #2F6B48;
  --nde5-input-bg: rgba(255, 255, 255, 0.82);
  --nde5-veil: linear-gradient(180deg, rgba(250,247,242,0.45) 0%, rgba(250,247,242,0.85) 55%, rgba(250,247,242,0.95) 100%);
  --nde5-raw-bg: #F3EEE5;
  --nde5-fab-bg: rgba(250, 247, 242, 0.97);
  --nde5-menu-bg: #F6F2EA;
  --nde5-meter-track: rgba(28, 25, 23, 0.08);
  --nde5-seg-wb: var(--nde5-accent);
  --nde5-seg-story: #4E6A82;
  --nde5-seg-mem: #47735D;
  --nde5-seg-char: #9B7349;
  --nde5-seg-fw: rgba(28, 25, 23, 0.28);
  -webkit-font-smoothing: auto;
  -moz-osx-font-smoothing: auto;
  color-scheme: light;
}
#${DOCK_ID}, #${DOCK_ID} *, #${PANEL_ID}, #${PANEL_ID} * {
  text-shadow: none !important;
  -webkit-text-stroke: 0 !important;
}

@keyframes nde5-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

/* Floating Entry Badge (48px circular badge + 24px Folded Folio icon) */
#${DOCK_ID} {
  position: fixed !important;
  z-index: 2147483002 !important;
  margin: 0 !important;
  bottom: auto !important;
  width: 48px;
  height: 48px;
  padding: 0;
  border-radius: 999px;
  border: 1px solid var(--nde5-border);
  background: var(--nde5-fab-bg);
  color: var(--nde5-accent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  touch-action: none;
  user-select: none;
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  transition: transform 0.2s ease, border-color 0.2s ease, opacity 0.2s ease;
  box-sizing: border-box;
}
#${DOCK_ID} > *,
#${DOCK_ID} svg {
  pointer-events: none;
}
@media (hover: hover) and (pointer: fine) {
  #${DOCK_ID}:not(.nde5-dock-inline):hover {
    transform: translateY(-2px);
    border-color: var(--nde5-accent);
  }
}
#${DOCK_ID}.nde5-dock-paused {
  opacity: 0.62;
  color: var(--nde5-muted);
}
#${DOCK_ID} .nde5-fab-orbit {
  position: absolute;
  inset: -1px;
  border-radius: 999px;
  border: 1.5px solid transparent;
  border-top-color: var(--nde5-accent);
  border-right-color: var(--nde5-accent);
  animation: nde5-spin 1.4s linear infinite;
  will-change: transform;
  transform: translateZ(0);
  pointer-events: none;
}
#${DOCK_ID} .nde5-fab-dot {
  position: absolute;
  right: 3px;
  bottom: 3px;
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--nde5-success);
  box-shadow: 0 0 0 2px var(--nde5-bg);
  pointer-events: none;
}
#${DOCK_ID}.nde5-dock-inline {
  position: relative !important;
  z-index: 20 !important;
  top: auto !important;
  left: auto !important;
  right: auto !important;
  bottom: auto !important;
  transform: none !important;
  pointer-events: auto !important;
  touch-action: manipulation !important;
  flex-shrink: 0 !important;
  align-self: center !important;
  justify-self: center;
  vertical-align: middle;
  width: auto;
  height: 30px;
  padding: 0 11px;
  border-radius: 8px;
  gap: 6px;
  box-shadow: none;
  font-family: var(--nde5-font-sans);
  font-size: 12px;
  font-weight: 500;
  color: var(--nde5-ink);
}
#${DOCK_ID}.nde5-dock-hidden {
  display: none !important;
}
#${DOCK_ID}.nde5-dock-inline:hover {
  transform: none;
}
#${DOCK_ID}.nde5-dock-inline .nde5-inline-mark {
  color: var(--nde5-accent);
  display: inline-flex;
}
#${DOCK_ID}.nde5-dock-inline .nde5-inline-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--nde5-success);
}
#${DOCK_ID}.nde5-dock-inline.nde5-dock-paused .nde5-inline-dot {
  background: var(--nde5-muted);
}

/* SillyTavern Magic Wand (#extensionsMenu) Composite Entry */
#${WAND_ITEM_ID} {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  cursor: pointer;
  user-select: none;
}
#${WAND_ITEM_ID} .nde5-wand-main {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}
#${WAND_ITEM_ID} .nde5-wand-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  opacity: 0.92;
}
#${WAND_ITEM_ID}.nde5-wand-paused .nde5-wand-icon {
  opacity: 0.48;
}
#${WAND_ITEM_ID} .nde5-wand-label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
#${WAND_ITEM_ID} .nde5-wand-busy {
  font-size: 11px;
  opacity: 0.72;
  white-space: nowrap;
  flex-shrink: 0;
}
#${WAND_ITEM_ID} .nde5-wand-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 32px;
  height: 18px;
  padding: 2px;
  border: 1px solid rgba(128, 128, 128, 0.36);
  border-radius: 999px;
  background: rgba(128, 128, 128, 0.28);
  cursor: pointer;
  flex-shrink: 0;
  margin: 0;
  box-sizing: border-box;
  transition: background 0.16s ease, border-color 0.16s ease;
}
#${WAND_ITEM_ID} .nde5-wand-switch:hover {
  border-color: rgba(128, 128, 128, 0.62);
}
#${WAND_ITEM_ID} .nde5-wand-switch.is-on {
  background: #2f9e6f;
  border-color: rgba(47, 158, 111, 0.85);
}
#${WAND_ITEM_ID} .nde5-wand-knob {
  width: 12px;
  height: 12px;
  border-radius: 999px;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.28);
  transform: translateX(0);
  transition: transform 0.16s ease;
  pointer-events: none;
}
#${WAND_ITEM_ID} .nde5-wand-switch.is-on .nde5-wand-knob {
  transform: translateX(14px);
}

/* Main Floating Studio Panel */
#${PANEL_ID} {
  position: fixed !important;
  top: 24px;
  left: 16px;
  right: auto;
  bottom: auto;
  margin: 0 !important;
  transform: none !important;
  float: none !important;
  clear: none !important;
  width: min(960px, calc(100vw - 32px));
  height: min(690px, calc(100vh - 48px));
  max-height: calc(100vh - 24px);
  z-index: 2147483001 !important;
  display: flex;
  flex-direction: column;
  border-radius: 16px;
  border: 1px solid var(--nde5-border);
  background: var(--nde5-bg);
  color: var(--nde5-ink);
  font-family: var(--nde5-font-sans);
  font-size: 13px;
  font-weight: 400;
  line-height: 1.6;
  font-variant-numeric: tabular-nums;
  box-shadow: var(--nde5-shadow);
  overflow: hidden;
  contain: layout style;
  box-sizing: border-box;
  -webkit-font-smoothing: antialiased;
}
#${PANEL_ID}[data-theme="obsidian"],
#${PANEL_ID}[data-theme="velvet"],
#${PANEL_ID}[data-theme="slate"] {
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
}
#${PANEL_ID}::before {
  content: "";
  position: absolute;
  inset: 0;
  background: var(--nde5-sheen);
  pointer-events: none;
  z-index: 0;
}
#${PANEL_ID}::after {
  content: "";
  position: absolute;
  inset: 0;
  background-image: ${GRAIN_SVG_URI};
  background-size: 180px 180px;
  background-repeat: repeat;
  opacity: var(--nde5-grain);
  contain: strict;
  pointer-events: none;
  z-index: 0;
}
#${PANEL_ID} *, #${PANEL_ID} *::before, #${PANEL_ID} *::after {
  box-sizing: border-box;
}
#${PANEL_ID}.nde5-is-closed {
  display: none !important;
}

/* Single-row Whisper Header */
.nde5-header {
  position: relative;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  height: 52px;
  padding: 0 20px;
  border-bottom: 1px solid var(--nde5-hairline);
  cursor: grab;
  user-select: none;
  touch-action: none;
  flex-shrink: 0;
}
.nde5-header:active {
  cursor: grabbing;
}
.nde5-brand {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  color: var(--nde5-accent);
}
.nde5-brand-title {
  margin: 0;
  font-size: 13px;
  font-weight: 500;
  letter-spacing: 0.02em;
  color: var(--nde5-ink);
  white-space: nowrap;
  user-select: none;
  -webkit-user-select: none;
}
.nde5-tabs-desktop {
  display: flex;
  align-items: stretch;
  gap: 24px;
  height: 100%;
}
.nde5-tabs-mobile {
  display: none;
  position: relative;
  z-index: 20;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  border-bottom: 1px solid var(--nde5-hairline);
  flex-shrink: 0;
}
.nde5-tab-btn {
  position: relative;
  border: none;
  background: transparent;
  color: var(--nde5-muted);
  padding: 0 2px;
  height: 100%;
  font-family: var(--nde5-font-sans);
  font-size: 13px;
  font-weight: 400;
  cursor: pointer;
  white-space: nowrap;
  transition: color 0.16s ease;
}
.nde5-tab-btn:hover {
  color: var(--nde5-ink);
}
.nde5-tab-btn.nde5-tab-active {
  color: var(--nde5-ink);
  font-weight: 500;
}
.nde5-tab-btn.nde5-tab-active::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 1.5px;
  background: var(--nde5-accent);
}
.nde5-header-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.nde5-status-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--nde5-ink-2);
  font-family: var(--nde5-font-sans);
  font-size: 12px;
  font-weight: 400;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.15s ease, color 0.15s ease;
}
.nde5-status-toggle:hover {
  background: var(--nde5-hover);
  color: var(--nde5-ink);
}
.nde5-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--nde5-success);
  flex-shrink: 0;
}
.nde5-dot-paused {
  background: var(--nde5-muted);
}
.nde5-dot-busy {
  background: var(--nde5-accent);
}
.nde5-vdiv {
  width: 1px;
  height: 14px;
  background: var(--nde5-hairline);
}
.nde5-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--nde5-muted);
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.nde5-icon-btn:hover {
  background: var(--nde5-hover);
  color: var(--nde5-ink);
}
.nde5-icon-btn.is-active {
  background: var(--nde5-accent-soft);
  color: var(--nde5-accent);
}
.nde5-icon-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.nde5-menu-wrap {
  position: relative;
}
.nde5-menu-pop {
  position: absolute;
  top: 34px;
  right: 0;
  width: 204px;
  padding: 6px;
  border-radius: 10px;
  border: 1px solid var(--nde5-border);
  background: var(--nde5-menu-bg);
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
  z-index: 60;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.nde5-menu-item {
  width: 100%;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--nde5-ink-2);
  padding: 7px 10px;
  font-family: var(--nde5-font-sans);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  transition: background 0.14s ease, color 0.14s ease;
}
.nde5-menu-item:hover:not(:disabled) {
  background: var(--nde5-hover);
  color: var(--nde5-ink);
}
.nde5-menu-item:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.nde5-menu-item-danger {
  color: var(--nde5-danger);
}
.nde5-menu-item-danger:hover:not(:disabled) {
  background: var(--nde5-danger-soft);
  color: var(--nde5-danger);
}
.nde5-menu-sep {
  height: 1px;
  margin: 4px 6px;
  background: var(--nde5-hairline);
}

/* Floating Auto-Dismiss Toast (non-layout-shifting) */
.nde5-toast {
  position: absolute;
  left: 16px;
  right: 16px;
  bottom: 16px;
  margin: 0 auto;
  width: fit-content;
  max-width: calc(100% - 32px);
  z-index: 55;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: nowrap;
  gap: 8px 10px;
  padding: 9px 13px;
  border-radius: 10px;
  border: 1px solid var(--nde5-border);
  background: var(--nde5-menu-bg);
  color: var(--nde5-ink);
  font-size: 12px;
  line-height: 1.45;
  box-shadow: 0 14px 38px rgba(0, 0, 0, 0.34);
  box-sizing: border-box;
  transition: opacity 0.26s ease, transform 0.26s ease;
}
.nde5-toast-confirm {
  flex-wrap: wrap;
}
.nde5-toast-main {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
}
.nde5-toast-text {
  min-width: 0;
  word-break: break-word;
}
.nde5-toast-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  margin-left: auto;
}
.nde5-toast-err {
  border-color: rgba(214, 123, 110, 0.45);
  color: var(--nde5-danger);
}
.nde5-toast-out {
  opacity: 0;
  transform: translateY(8px);
  pointer-events: none;
}
.nde5-toast-close {
  border: none;
  background: transparent;
  color: var(--nde5-muted);
  padding: 2px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  cursor: pointer;
}
.nde5-toast-close:hover {
  color: var(--nde5-ink);
}

/* Scrollable Main Canvas */
.nde5-body {
  position: relative;
  z-index: 10;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  scrollbar-width: thin;
  scrollbar-color: var(--nde5-ghost) transparent;
}
#${PANEL_ID} .nde5-body.nde5-atlas-body {
  padding: 0;
  overflow: hidden;
}
#${PANEL_ID} .nde5-atlas-body > [data-nde-reader="tab"] {
  display: block;
  flex: 1;
  min-height: 0;
  min-width: 0;
}
#${PANEL_ID} .nde5-atlas-body > .nde5-export-drawer {
  max-height: 60%;
  overflow: auto;
}
.nde5-body::-webkit-scrollbar,
.nde5-settings-pane::-webkit-scrollbar,
.nde5-pre::-webkit-scrollbar,
.nde5-chat-log::-webkit-scrollbar,
.nde5-veil-content::-webkit-scrollbar {
  width: 4px;
  height: 4px;
}
.nde5-body::-webkit-scrollbar-thumb,
.nde5-settings-pane::-webkit-scrollbar-thumb,
.nde5-pre::-webkit-scrollbar-thumb,
.nde5-chat-log::-webkit-scrollbar-thumb,
.nde5-veil-content::-webkit-scrollbar-thumb {
  background: var(--nde5-ghost);
  border-radius: 999px;
}
.nde5-body::-webkit-scrollbar-track,
.nde5-settings-pane::-webkit-scrollbar-track,
.nde5-pre::-webkit-scrollbar-track,
.nde5-chat-log::-webkit-scrollbar-track,
.nde5-veil-content::-webkit-scrollbar-track {
  background: transparent;
}

/* Editorial Typography */
.nde5-serif {
  font-family: var(--nde5-font-serif);
}
.nde5-mono {
  font-family: var(--nde5-font-mono);
}
.nde5-kicker {
  font-size: 11.5px;
  font-weight: 500;
  letter-spacing: 0.04em;
  color: var(--nde5-muted);
}
.nde5-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
}
.nde5-section-title {
  margin: 0;
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.04em;
  color: var(--nde5-muted);
}
.nde5-spark-edit-btn {
  display: block;
  width: calc(100% + 8px);
  padding: 1px 4px;
  margin: -1px -4px;
  border: none;
  border-radius: 5px;
  background: transparent;
  font: inherit;
  color: inherit;
  line-height: inherit;
  text-align: left;
  cursor: text;
  transition: background 0.14s ease;
}
.nde5-spark-edit-btn:hover {
  background: var(--nde5-hover);
}
.nde5-muted {
  color: var(--nde5-muted);
  font-size: 12px;
}

/* Buttons (Zero-Pill Calm Discipline) */
.nde5-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 7px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-subtle);
  color: var(--nde5-ink-2);
  font-family: var(--nde5-font-sans);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.nde5-btn:hover:not(:disabled) {
  background: var(--nde5-hover);
  border-color: var(--nde5-border);
  color: var(--nde5-ink);
}
.nde5-btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}
.nde5-btn-primary {
  background: var(--nde5-accent);
  border-color: var(--nde5-accent);
  color: var(--nde5-accent-on);
}
.nde5-btn-primary:hover:not(:disabled) {
  opacity: 0.92;
  background: var(--nde5-accent);
  border-color: var(--nde5-accent);
  color: var(--nde5-accent-on);
}
.nde5-btn-text {
  border: none;
  background: transparent;
  padding: 4px 6px;
  color: var(--nde5-muted);
  font-size: 12px;
  font-weight: 400;
}
.nde5-btn-text:hover:not(:disabled) {
  background: var(--nde5-hover);
  color: var(--nde5-ink);
}
.nde5-btn-danger {
  border-color: rgba(214, 123, 110, 0.3);
  background: var(--nde5-danger-soft);
  color: var(--nde5-danger);
}
.nde5-btn-danger:hover:not(:disabled) {
  border-color: var(--nde5-danger);
  background: var(--nde5-danger-soft);
  color: var(--nde5-danger);
}
.nde5-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

/* Inputs */
.nde5-input, .nde5-select, .nde5-textarea {
  width: 100%;
  padding: 8px 11px;
  border-radius: 8px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-input-bg);
  color: var(--nde5-ink);
  font-family: var(--nde5-font-sans);
  font-size: 12.5px;
  line-height: 1.5;
  transition: border-color 0.16s ease;
}
.nde5-input:focus, .nde5-select:focus, .nde5-textarea:focus {
  outline: none;
  border-color: var(--nde5-accent);
}
.nde5-input:disabled, .nde5-select:disabled, .nde5-textarea:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.nde5-key-eye:disabled {
  opacity: 0.35;
  cursor: not-allowed;
  pointer-events: none;
}
.nde5-input-line {
  width: 100%;
  padding: 7px 2px;
  border: none;
  border-bottom: 1px solid var(--nde5-hairline);
  border-radius: 0;
  background: transparent;
  color: var(--nde5-ink);
  font-family: var(--nde5-font-sans);
  font-size: 12.5px;
}
.nde5-input-line:focus {
  outline: none;
  border-bottom-color: var(--nde5-accent);
}
.nde5-input::placeholder, .nde5-textarea::placeholder, .nde5-input-line::placeholder {
  color: var(--nde5-muted);
  opacity: 0.78;
}
.nde5-num-input {
  height: 32px;
  padding: 4px 10px;
  border-radius: 8px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-input-bg);
  color: var(--nde5-ink);
  font-family: var(--nde5-font-mono);
  font-size: 12px;
  line-height: 1.2;
  text-align: center;
  appearance: textfield;
  -moz-appearance: textfield;
  transition: border-color 0.16s ease;
}
.nde5-num-input:focus {
  outline: none;
  border-color: var(--nde5-accent);
}
.nde5-num-input::-webkit-inner-spin-button,
.nde5-num-input::-webkit-outer-spin-button {
  -webkit-appearance: none;
  margin: 0;
}
.nde5-num-unit {
  display: inline-flex;
  align-items: center;
  height: 32px;
  padding: 0 10px 0 4px;
  border-radius: 8px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-input-bg);
  gap: 2px;
  transition: border-color 0.16s ease;
}
.nde5-num-unit:focus-within {
  border-color: var(--nde5-accent);
}
.nde5-num-unit .nde5-num-input {
  height: 100%;
  border: none;
  background: transparent;
  padding: 0 4px;
  width: 44px;
}
.nde5-num-unit-suffix {
  font-size: 11.5px;
  color: var(--nde5-muted);
  user-select: none;
}
.nde5-budget-control {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.nde5-pref-row.nde5-pref-row-stack {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 12px;
}
.nde5-pref-row-top {
  width: 100%;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.nde5-meter {
  width: 100%;
  box-sizing: border-box;
  border-radius: 12px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-subtle);
  padding: 12px 14px;
}
.nde5-meter-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.nde5-meter-summary {
  display: flex;
  align-items: baseline;
  gap: 7px;
  flex-wrap: wrap;
  min-width: 0;
}
.nde5-meter-label {
  font-size: 11.5px;
  color: var(--nde5-muted);
}
.nde5-meter-used {
  font-family: var(--nde5-font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--nde5-ink);
}
.nde5-meter-cap {
  font-family: var(--nde5-font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  color: var(--nde5-muted);
}
.nde5-meter-sep {
  color: var(--nde5-hairline);
  user-select: none;
}
.nde5-meter-pct {
  font-family: var(--nde5-font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  font-weight: 500;
  color: var(--nde5-ink-2);
}
.nde5-meter-pct.is-tight {
  color: var(--nde5-accent);
}
.nde5-meter-pct.is-overflow {
  color: var(--nde5-danger);
}
.nde5-meter-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  border-radius: 7px;
  border: 1px solid var(--nde5-hairline);
  background: transparent;
  color: var(--nde5-ink-2);
  font-size: 11px;
  font-family: inherit;
  line-height: 1.2;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background 140ms ease, color 140ms ease, border-color 140ms ease;
}
.nde5-meter-btn:hover {
  background: var(--nde5-hover);
  color: var(--nde5-ink);
}
.nde5-meter-btn:disabled {
  opacity: 0.6;
  cursor: default;
}
.nde5-meter-refresh-ico {
  display: block;
  flex-shrink: 0;
}
.nde5-meter-btn.is-spinning .nde5-meter-refresh-ico {
  animation: nde5-spin 700ms linear infinite;
  will-change: transform;
}
.nde5-meter-track {
  margin-top: 10px;
  height: 8px;
  width: 100%;
  border-radius: 999px;
  background: var(--nde5-meter-track);
  overflow: hidden;
  display: flex;
  align-items: stretch;
  gap: 2px;
}
.nde5-meter-seg {
  height: 100%;
  border: 0;
  padding: 0;
  margin: 0;
  cursor: pointer;
  min-width: 3px;
  transition: opacity 150ms ease;
}
.nde5-meter-seg:first-child {
  border-top-left-radius: 999px;
  border-bottom-left-radius: 999px;
}
.nde5-meter-seg:last-child {
  border-top-right-radius: 999px;
  border-bottom-right-radius: 999px;
}
.nde5-meter-seg.is-dim {
  opacity: 0.28;
}
.nde5-meter-legend {
  margin-top: 10px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 14px;
}
.nde5-meter-leg-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0;
  border: 0;
  background: transparent;
  font-family: inherit;
  font-size: 11px;
  line-height: 1.3;
  cursor: pointer;
  white-space: nowrap;
  transition: opacity 150ms ease;
}
.nde5-meter-leg-item.is-dim {
  opacity: 0.42;
}
.nde5-meter-swatch {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  flex-shrink: 0;
}
.nde5-meter-leg-name {
  color: var(--nde5-ink-2);
}
.nde5-meter-leg-item.is-active .nde5-meter-leg-name {
  color: var(--nde5-ink);
}
.nde5-meter-leg-val {
  font-family: var(--nde5-font-mono);
  font-variant-numeric: tabular-nums;
  color: var(--nde5-muted);
}
.nde5-meter-foot {
  margin-top: 9px;
  padding-top: 8px;
  border-top: 1px solid var(--nde5-hairline);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  flex-wrap: wrap;
  font-size: 11px;
  line-height: 1.5;
  color: var(--nde5-muted);
}
.nde5-meter-foot.is-overflow {
  color: var(--nde5-danger);
}
.nde5-meter-foot.is-tight {
  color: var(--nde5-accent);
}
.nde5-meter-foot strong {
  font-weight: 500;
  color: var(--nde5-ink);
}
.nde5-meter-foot.is-overflow strong {
  color: var(--nde5-danger);
}
.nde5-meter-foot.is-tight strong {
  color: var(--nde5-accent);
}
.nde5-meter-upgrade {
  border: 0;
  background: transparent;
  padding: 0;
  font-family: inherit;
  font-size: 11px;
  font-weight: 500;
  color: var(--nde5-ink);
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}
.nde5-meter-empty-note {
  margin-top: 10px;
  font-size: 11px;
  line-height: 1.55;
  color: var(--nde5-muted);
}
.nde5-read-toggle-row {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed var(--nde5-hairline);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.nde5-read-toggle-btn {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border: 0;
  background: transparent;
  padding: 2px 0;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--nde5-ink-2);
  cursor: pointer;
  text-align: left;
  transition: color 0.15s ease;
}
.nde5-read-toggle-btn:hover {
  color: var(--nde5-ink);
}
.nde5-read-drawer {
  margin-top: 10px;
  padding: 10px 11px;
  border-radius: 10px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-bg);
}
.nde5-read-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.nde5-read-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 7px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-surface);
}
.nde5-read-tab {
  border: 0;
  background: transparent;
  color: var(--nde5-muted);
  font-family: inherit;
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 5px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.nde5-read-tab.is-active {
  background: var(--nde5-surface-hover);
  color: var(--nde5-ink);
  font-weight: 500;
}
.nde5-read-note {
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--nde5-muted);
  margin-bottom: 8px;
}
.nde5-read-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.nde5-read-item {
  border: 1px solid var(--nde5-hairline);
  border-radius: 8px;
  background: var(--nde5-surface);
  overflow: hidden;
}
.nde5-read-item-head {
  width: 100%;
  border: 0;
  background: transparent;
  padding: 7px 9px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
  font-family: inherit;
  text-align: left;
  color: var(--nde5-ink);
}
.nde5-read-item-head:hover {
  background: var(--nde5-surface-hover);
}
.nde5-read-item-title {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--nde5-ink);
  white-space: nowrap;
}
.nde5-read-item-meta {
  font-size: 10.5px;
  font-family: var(--nde5-font-mono);
  font-variant-numeric: tabular-nums;
  color: var(--nde5-muted);
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.nde5-read-item-body {
  padding: 0 9px 9px;
  border-top: 1px solid var(--nde5-hairline);
}
.nde5-read-mode-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 0 6px;
  flex-wrap: wrap;
}
.nde5-read-pre {
  margin: 0;
  padding: 8px 9px;
  border-radius: 7px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-bg);
  color: var(--nde5-ink-2);
  font-family: var(--nde5-font-mono);
  font-size: 11px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 210px;
  overflow-y: auto;
}
.nde5-read-filter-row {
  margin-top: 7px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 10.5px;
  color: var(--nde5-muted);
}
.nde5-read-empty {
  padding: 10px 6px;
  font-size: 11px;
  line-height: 1.55;
  color: var(--nde5-muted);
}
.nde5-tag-radar {
  border-radius: 9px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-subtle);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.nde5-tag-radar-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.nde5-tag-radar-title {
  font-size: 11.5px;
  color: var(--nde5-ink-2);
  line-height: 1.45;
}
.nde5-tag-radar-title strong {
  font-weight: 500;
  color: var(--nde5-ink);
}
.nde5-tag-radar-actions {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}
.nde5-tag-radar-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.nde5-tag-chip-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-surface);
  color: var(--nde5-ink);
  font-size: 11.5px;
  font-family: inherit;
  line-height: 1.25;
  cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}
.nde5-tag-chip-btn:hover {
  background: var(--nde5-hover);
  border-color: var(--nde5-accent);
}
.nde5-tag-chip-btn.is-leaking {
  border-color: color-mix(in srgb, var(--nde5-accent) 42%, var(--nde5-hairline));
}
.nde5-tag-chip-btn.is-stripped {
  background: var(--nde5-accent-soft);
  border-color: color-mix(in srgb, var(--nde5-accent) 48%, var(--nde5-hairline));
  color: var(--nde5-accent);
}
.nde5-tag-chip-ico {
  font-family: var(--nde5-font-mono);
  font-weight: 600;
  font-size: 11px;
}
.nde5-tag-chip-tok {
  font-family: var(--nde5-font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 10.5px;
  color: var(--nde5-muted);
}
.nde5-tag-chip-btn.is-stripped .nde5-tag-chip-tok {
  color: var(--nde5-accent);
  opacity: 0.85;
}
.nde5-tag-radar-foot {
  font-size: 11px;
  line-height: 1.45;
  color: var(--nde5-muted);
  padding-top: 6px;
  border-top: 1px solid var(--nde5-hairline);
}
.nde5-tag-radar-warn {
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--nde5-danger);
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--nde5-danger) 32%, var(--nde5-hairline));
  background: color-mix(in srgb, var(--nde5-danger) 7%, var(--nde5-surface));
}
.nde5-tag-alert-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 12px;
  padding: 8px 11px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--nde5-accent) 42%, var(--nde5-hairline));
  background: var(--nde5-subtle);
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--nde5-ink-2);
}
.nde5-tag-alert-bar.is-truncated {
  border-color: color-mix(in srgb, var(--nde5-danger) 42%, var(--nde5-hairline));
  background: color-mix(in srgb, var(--nde5-danger) 6%, var(--nde5-surface));
}
.nde5-tag-alert-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.nde5-wb-src-tag {
  font-size: 10px;
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--nde5-hover);
  color: var(--nde5-muted);
}
.nde5-wb-chip-btn.is-ignored {
  border-style: dashed;
  opacity: 0.72;
  color: var(--nde5-muted);
}
.nde5-wb-chip-btn.is-ignored .nde5-wb-name {
  text-decoration: line-through;
}
.nde5-select option {
  background: var(--nde5-menu-bg);
  color: var(--nde5-ink);
}

/* Tab 1: Director Stage (Act Masthead + Hairline Split) */
.nde5-masthead {
  padding: 26px 32px 22px;
  border-bottom: 1px solid var(--nde5-hairline);
}
.nde5-masthead-grid {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
}
.nde5-masthead-main {
  flex: 1;
  min-width: 0;
}
.nde5-act-title {
  margin: 10px 0 10px;
  font-family: var(--nde5-font-serif);
  font-size: 32px;
  font-weight: 500;
  font-synthesis-weight: none;
  line-height: 1.26;
  letter-spacing: 0.06em;
  color: var(--nde5-ink);
}
.nde5-act-pitch {
  margin: 0;
  font-family: var(--nde5-font-serif);
  font-size: 15.5px;
  font-weight: 400;
  line-height: 1.8;
  letter-spacing: 0.02em;
  color: var(--nde5-ink-2);
  max-width: 56ch;
}
.nde5-folio-meta {
  text-align: right;
  flex-shrink: 0;
  padding-top: 2px;
}
.nde5-folio-num {
  font-family: var(--nde5-font-serif);
  font-size: 24px;
  font-weight: 400;
  line-height: 1;
  letter-spacing: 0.06em;
  font-variant-numeric: lining-nums tabular-nums;
  color: var(--nde5-ghost);
}
.nde5-folio-stats {
  margin-top: 7px;
  font-size: 11px;
  letter-spacing: 0.04em;
  color: var(--nde5-muted);
  white-space: nowrap;
}
.nde5-masthead-actions {
  margin-top: 14px;
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.nde5-steer-drawer {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid var(--nde5-hairline);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.nde5-steer-chips {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.nde5-steer-btn {
  padding: 5px 10px;
  border-radius: 6px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-subtle);
  color: var(--nde5-ink-2);
  font-family: var(--nde5-font-sans);
  font-size: 12px;
  cursor: pointer;
  transition: border-color 0.15s ease, color 0.15s ease, background 0.15s ease;
}
.nde5-steer-btn:hover:not(:disabled) {
  border-color: var(--nde5-accent);
  color: var(--nde5-ink);
  background: var(--nde5-accent-soft);
}
.nde5-steer-btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.nde5-stage-split {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
}
.nde5-stage-col {
  padding: 20px 28px 24px;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.nde5-stage-col + .nde5-stage-col {
  border-left: 1px solid var(--nde5-hairline);
}

/* Segmented Text Toggle */
.nde5-seg {
  display: inline-flex;
  align-items: center;
  gap: 12px;
}
.nde5-seg-btn {
  border: none;
  background: transparent;
  padding: 2px 0;
  font-family: var(--nde5-font-sans);
  font-size: 12px;
  color: var(--nde5-muted);
  cursor: pointer;
  border-bottom: 1.5px solid transparent;
  transition: color 0.15s ease, border-color 0.15s ease;
}
.nde5-seg-btn:hover {
  color: var(--nde5-ink);
}
.nde5-seg-btn.nde5-seg-active {
  color: var(--nde5-ink);
  font-weight: 500;
  border-bottom-color: var(--nde5-accent);
}

/* Field Pressure & Numbered Sparks */
.nde5-pressure-line {
  padding-bottom: 14px;
  margin-bottom: 14px;
  border-bottom: 1px solid var(--nde5-hairline);
  font-size: 12.5px;
  font-weight: 400;
  line-height: 1.7;
  color: var(--nde5-ink-2);
}
.nde5-spark-list {
  display: flex;
  flex-direction: column;
}
.nde5-spark-row {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr) auto;
  gap: 12px;
  padding: 13px 0;
  border-bottom: 1px solid var(--nde5-hairline);
  align-items: start;
}
.nde5-spark-row:last-child {
  border-bottom: none;
}
.nde5-spark-actions-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}
.nde5-spark-actions-row {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}
.nde5-spark-idx {
  font-family: var(--nde5-font-serif);
  font-size: 16px;
  font-weight: 400;
  line-height: 1;
  padding-top: 3px;
  letter-spacing: 0.04em;
  font-variant-numeric: lining-nums tabular-nums;
  color: var(--nde5-accent);
}
.nde5-spark-idx.nde5-spark-idx-sub {
  color: var(--nde5-ghost);
}
.nde5-spark-text {
  font-size: 13.5px;
  font-weight: 400;
  line-height: 1.72;
  color: var(--nde5-ink);
}
.nde5-spark-row-secondary .nde5-spark-text {
  color: var(--nde5-ink-2);
}
.nde5-spark-sub {
  margin-top: 4px;
  font-size: 12px;
  font-weight: 400;
  color: var(--nde5-muted);
}
.nde5-tag-inline {
  font-size: 11px;
  font-weight: 500;
  color: var(--nde5-accent);
}
.nde5-tag-danger {
  color: var(--nde5-danger);
}

/* Silk Spoiler Veil */
.nde5-veil-section {
  padding-bottom: 20px;
  margin-bottom: 20px;
  border-bottom: 1px solid var(--nde5-hairline);
}
.nde5-veil-box {
  position: relative;
  border-radius: 10px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-subtle);
  padding: 16px;
  overflow: hidden;
  min-height: 118px;
}
.nde5-veil-content {
  display: flex;
  flex-direction: column;
  gap: 10px;
  filter: blur(6.5px);
  opacity: 0.36;
  user-select: none;
  pointer-events: none;
  max-height: 92px;
  overflow: hidden;
  transition: opacity 0.28s ease;
}
.nde5-veil-box.nde5-veil-lifted {
  padding: 16px 4px 16px 16px;
}
.nde5-veil-box.nde5-veil-lifted .nde5-veil-content {
  filter: none;
  will-change: auto;
  opacity: 1;
  user-select: text;
  pointer-events: auto;
  max-height: min(56vh, 520px);
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  padding-right: 12px;
  scrollbar-width: thin;
  scrollbar-color: var(--nde5-ghost) transparent;
}
.nde5-veil-content .nde5-pre {
  max-height: none;
  overflow-y: visible;
}
.nde5-veil-curtain {
  position: absolute;
  inset: 0;
  background: var(--nde5-veil);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 14px;
  text-align: center;
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transition: opacity 0.32s ease, visibility 0.32s ease;
}
.nde5-veil-box.nde5-veil-lifted .nde5-veil-curtain {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
}
.nde5-vault-head-action {
  display: inline-flex;
  align-items: center;
}
.nde5-hidden {
  display: none !important;
}
.nde5-vault-text {
  margin: 0;
  font-size: 12.5px;
  font-weight: 400;
  line-height: 1.72;
  color: var(--nde5-ink-2);
  white-space: pre-wrap;
  word-break: break-word;
}

/* Directives Pinboard */
.nde5-dir-input-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-bottom: 6px;
  margin-bottom: 6px;
  border-bottom: 1px solid var(--nde5-hairline);
  transition: border-color 0.16s ease;
}
.nde5-dir-input-row:focus-within {
  border-bottom-color: var(--nde5-accent);
}
.nde5-dir-input-row .nde5-input-line {
  border-bottom: none;
  padding: 4px 2px;
}
.nde5-dir-add-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 6px;
  background: var(--nde5-accent-soft);
  color: var(--nde5-accent);
  cursor: pointer;
  flex-shrink: 0;
  transition: opacity 0.15s ease, transform 0.15s ease;
}
.nde5-dir-add-btn:hover {
  opacity: 0.85;
}
.nde5-dir-add-btn:active {
  transform: scale(0.94);
}
.nde5-dir-item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 0;
  border-bottom: 1px solid var(--nde5-hairline);
}
.nde5-dir-item:last-child {
  border-bottom: none;
}
.nde5-dir-check-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin: -1px 0 -1px -4px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
  flex-shrink: 0;
}
.nde5-dir-check-btn:hover .nde5-dir-box {
  border-color: var(--nde5-accent);
}
.nde5-dir-box {
  width: 14px;
  height: 14px;
  border-radius: 4px;
  border: 1px solid var(--nde5-hairline);
  background: transparent;
  color: var(--nde5-accent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}
.nde5-dir-check-btn[aria-checked="true"] .nde5-dir-box {
  border-color: var(--nde5-accent);
  background: var(--nde5-accent-soft);
}
.nde5-dir-text-btn {
  display: block;
  flex: 1;
  min-width: 0;
  padding: 1px 4px;
  margin: -1px 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  font-family: var(--nde5-font-sans);
  font-size: 12.5px;
  font-weight: 400;
  line-height: 1.5;
  color: var(--nde5-ink-2);
  text-align: left;
  cursor: text;
  word-break: break-word;
  transition: color 0.15s ease, background-color 0.15s ease;
}
.nde5-dir-text-btn:hover {
  color: var(--nde5-ink);
  background: var(--nde5-hover);
}
.nde5-dir-text-btn.is-disabled {
  text-decoration: line-through;
  color: var(--nde5-muted);
  opacity: 0.72;
}
.nde5-dir-edit-input {
  flex: 1;
  min-width: 0;
  width: 100%;
  padding: 2px 6px;
  margin: -2px 0;
  border: 1px solid var(--nde5-accent);
  border-radius: 6px;
  background: var(--nde5-input-bg);
  font-family: var(--nde5-font-sans);
  font-size: 12.5px;
  font-weight: 400;
  line-height: 1.5;
  color: var(--nde5-ink);
  resize: none;
  overflow: hidden;
  outline: none;
  box-sizing: border-box;
}

/* Monospaced Pre (strictly for Raw @D0 & Debug) */
.nde5-pre {
  margin: 0;
  padding: 12px 14px;
  border-radius: 8px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-raw-bg);
  color: var(--nde5-ink-2);
  font-family: var(--nde5-font-mono);
  font-size: 11.5px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 480px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

/* Tab 2: Board (Full-Width Waveform Card + Structured Editorial Ledger) */
.nde5-board-top {
  padding: 20px 28px 22px;
  border-bottom: 1px solid var(--nde5-hairline);
}
.nde5-wave-card {
  border-radius: 12px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-subtle);
  padding: 16px 20px 14px;
  display: flex;
  flex-direction: column;
  justify-content: center;
}
.nde5-wave-wrap {
  position: relative;
  width: 100%;
  height: 58px;
}
.nde5-wave-svg {
  width: 100%;
  height: 100%;
  display: block;
  overflow: visible;
}
.nde5-wave-dot {
  position: absolute;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--nde5-bg);
  border: 1.7px solid var(--nde5-accent);
  transform: translate(-50%, -50%);
  box-sizing: border-box;
  cursor: default;
  z-index: 1;
}
.nde5-wave-dot.nde5-wave-dot-peak {
  width: 8px;
  height: 8px;
}
.nde5-board-section {
  padding: 20px 28px 22px;
  border-bottom: 1px solid var(--nde5-hairline);
}
.nde5-board-section:last-child {
  border-bottom: none;
}
.nde5-spark-cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.nde5-spark-cards.nde5-spark-cards-single {
  grid-template-columns: 1fr;
}
.nde5-spark-card {
  border-radius: 10px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-subtle);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.nde5-spark-card.nde5-spark-card-dim {
  opacity: 0.68;
}
.nde5-board-spark-body {
  font-size: 13px;
  font-weight: 400;
  line-height: 1.65;
  color: var(--nde5-ink);
  word-break: break-word;
}
.nde5-ledger-body {
  font-size: 12.5px;
  font-weight: 400;
  line-height: 1.6;
  color: var(--nde5-ink-2);
  word-break: break-word;
}
.nde5-board-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
}
.nde5-board-cell {
  padding: 20px 28px 22px;
  min-width: 0;
  border-bottom: 1px solid var(--nde5-hairline);
}
.nde5-board-cell:nth-child(even) {
  border-left: 1px solid var(--nde5-hairline);
}
.nde5-ledger-row {
  padding: 10px 0;
  border-bottom: 1px solid var(--nde5-hairline);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.nde5-ledger-row:last-child {
  border-bottom: none;
}
.nde5-ledger-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.nde5-spoiler-reveal {
  margin-top: 6px;
  padding: 8px 10px;
  border-radius: 7px;
  border: 1px dashed rgba(214, 123, 110, 0.4);
  background: var(--nde5-danger-soft);
  color: var(--nde5-danger);
  font-size: 12px;
  line-height: 1.6;
}

/* Tab 3: Writers' Room */
.nde5-room-wrap {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 20px 28px 22px;
  gap: 14px;
}
.nde5-chat-log {
  flex: 1;
  min-height: 180px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-right: 4px;
}
.nde5-chat-bubble {
  flex-shrink: 0;
  max-width: 86%;
  padding: 10px 14px;
  border-radius: 10px;
  font-size: 13px;
  line-height: 1.65;
  white-space: normal;
  word-break: break-word;
}
.nde5-chat-text {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.nde5-chat-p {
  margin: 0;
}
.nde5-chat-h {
  font-size: 13px;
  font-weight: 600;
  color: var(--nde5-ink);
  margin-top: 2px;
}
.nde5-chat-ul {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.nde5-chat-text strong {
  color: var(--nde5-ink);
  font-weight: 600;
}
#${PANEL_ID} code {
  color: var(--nde5-ink) !important;
}
#${PANEL_ID} .nde5-chat-text code {
  font-family: var(--nde5-font-mono);
  font-size: 11.5px;
  padding: 1px 5px;
  border-radius: 4px;
  color: var(--nde5-ink) !important;
  background: var(--nde5-bg) !important;
  border: 1px solid var(--nde5-hairline);
}
.nde5-chat-proposals {
  margin-top: 10px;
  padding-top: 9px;
  border-top: 1px solid var(--nde5-hairline);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.nde5-chat-prop-btn {
  width: 100%;
  height: auto !important;
  min-height: 32px;
  padding: 7px 11px !important;
  justify-content: flex-start !important;
  align-items: flex-start !important;
  text-align: left;
  white-space: normal !important;
  line-height: 1.45 !important;
}
.nde5-chat-prop-badge {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.nde5-chat-prop-text {
  flex: 1;
  min-width: 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}
.nde5-chat-prop-btn.is-adopted {
  border-color: var(--nde5-accent);
  background: var(--nde5-accent-soft);
  color: var(--nde5-accent);
}
.nde5-chat-prop-btn.is-adopted:hover:not(:disabled) {
  border-color: var(--nde5-border);
  background: var(--nde5-hover);
  color: var(--nde5-ink);
}
.nde5-chat-user {
  align-self: flex-end;
  background: var(--nde5-accent-soft);
  border: 1px solid var(--nde5-border);
  color: var(--nde5-ink);
}
.nde5-chat-ai {
  align-self: flex-start;
  background: var(--nde5-subtle);
  border: 1px solid var(--nde5-hairline);
  color: var(--nde5-ink-2);
}
.nde5-chat-actions {
  margin-top: 8px;
  padding-top: 7px;
  border-top: 1px solid var(--nde5-hairline);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
}
.nde5-chat-ai .nde5-chat-actions {
  justify-content: flex-start;
}
.nde5-chat-act-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 0;
  border: none;
  background: transparent;
  color: var(--nde5-muted);
  font-family: var(--nde5-font-sans);
  font-size: 11.5px;
  line-height: 1.2;
  cursor: pointer;
  transition: color 0.14s ease, opacity 0.14s ease;
}
.nde5-chat-act-btn.is-primary {
  color: var(--nde5-accent);
  font-weight: 500;
}
.nde5-chat-act-btn:hover:not(:disabled) {
  color: var(--nde5-ink);
}
.nde5-chat-act-btn.is-primary:hover:not(:disabled) {
  color: var(--nde5-accent);
  opacity: 0.86;
}
.nde5-chat-act-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.nde5-room-composer {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-top: 12px;
  border-top: 1px solid var(--nde5-hairline);
}
.nde5-room-input {
  flex: 1;
  min-width: 0;
  height: 40px;
  min-height: 40px;
  max-height: 96px;
  padding: 9px 13px;
  margin: 0 !important;
  border-radius: 9px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-input-bg);
  color: var(--nde5-ink);
  font-family: var(--nde5-font-sans);
  font-size: 12.5px;
  line-height: 20px;
  resize: none;
  box-sizing: border-box;
  vertical-align: middle;
  transition: border-color 0.16s ease;
}
.nde5-room-input:focus {
  outline: none;
  border-color: var(--nde5-accent);
}
.nde5-room-input::placeholder {
  color: var(--nde5-muted);
  opacity: 0.78;
}
#${PANEL_ID} textarea.nde5-room-input,
#${PANEL_ID} input.nde5-input,
#${PANEL_ID} select.nde5-select,
#${PANEL_ID} textarea.nde5-textarea,
#${PANEL_ID} textarea.nde5-dir-edit-input {
  background: var(--nde5-input-bg) !important;
  color: var(--nde5-ink) !important;
  -webkit-text-fill-color: var(--nde5-ink) !important;
  caret-color: var(--nde5-accent) !important;
}
#${PANEL_ID} input.nde5-input-line {
  background: transparent !important;
  color: var(--nde5-ink) !important;
  -webkit-text-fill-color: var(--nde5-ink) !important;
  caret-color: var(--nde5-accent) !important;
}
#${PANEL_ID} textarea.nde5-room-input::placeholder,
#${PANEL_ID} input.nde5-input::placeholder,
#${PANEL_ID} textarea.nde5-textarea::placeholder,
#${PANEL_ID} input.nde5-input-line::placeholder,
#${PANEL_ID} textarea.nde5-dir-edit-input::placeholder {
  color: var(--nde5-muted) !important;
  -webkit-text-fill-color: var(--nde5-muted) !important;
  opacity: 0.78 !important;
}
.nde5-room-send {
  height: 40px;
  min-height: 40px;
  padding: 0 16px;
  margin: 0 !important;
  border-radius: 9px;
  flex-shrink: 0;
  box-sizing: border-box;
}

/* Tab 4: Settings Studio (Left Rail + Editorial Preference Rows) */
.nde5-settings-shell {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 164px minmax(0, 1fr);
}
.nde5-settings-rail {
  padding: 20px 12px;
  border-right: 1px solid var(--nde5-hairline);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.nde5-rail-btn {
  width: 100%;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--nde5-muted);
  padding: 8px 11px;
  font-family: var(--nde5-font-sans);
  font-size: 12.5px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 9px;
  white-space: nowrap;
  transition: background 0.14s ease, color 0.14s ease;
}
.nde5-rail-btn:hover {
  background: var(--nde5-hover);
  color: var(--nde5-ink);
}
.nde5-rail-btn.nde5-rail-active {
  background: var(--nde5-accent-soft);
  color: var(--nde5-accent);
  font-weight: 500;
}
.nde5-settings-pane {
  padding: 24px 30px 28px;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: 22px;
  min-width: 0;
  scrollbar-width: thin;
  scrollbar-color: var(--nde5-ghost) transparent;
}
.nde5-settings-pane > * {
  flex-shrink: 0;
}
.nde5-settings-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.nde5-settings-heading {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  color: var(--nde5-ink);
  line-height: 1.4;
}
.nde5-settings-sub {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--nde5-muted);
  line-height: 1.5;
}
.nde5-divider {
  height: 1px;
  background: var(--nde5-hairline);
  border: none;
  margin: 0;
}
.nde5-pref-list {
  display: flex;
  flex-direction: column;
}
.nde5-pref-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 13px 0;
}
.nde5-pref-row + .nde5-pref-row {
  border-top: 1px solid var(--nde5-hairline);
}
.nde5-pref-list.nde5-pref-flush .nde5-pref-row:first-child {
  padding-top: 0;
}
.nde5-pref-meta {
  min-width: 0;
  flex: 1;
}
.nde5-pref-title {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--nde5-ink);
  line-height: 1.45;
}
.nde5-pref-desc {
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--nde5-muted);
  line-height: 1.5;
}
.nde5-seg-track {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 9px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-subtle);
  flex-shrink: 0;
}
.nde5-seg-opt {
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--nde5-muted);
  padding: 5px 11px;
  font-family: var(--nde5-font-sans);
  font-size: 12px;
  font-weight: 400;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.15s ease, color 0.15s ease;
}
.nde5-seg-opt:hover {
  color: var(--nde5-ink);
}
.nde5-seg-opt.nde5-seg-opt-active {
  background: var(--nde5-bg);
  color: var(--nde5-ink);
  font-weight: 500;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16);
}
.nde5-d0-ctrl-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  margin-bottom: 12px;
  padding: 7px 10px;
  border-radius: 9px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-subtle);
}
.nde5-d0-ctrl-meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.nde5-d0-ctrl-badge {
  font-size: 11px;
  font-weight: 500;
  color: var(--nde5-accent);
  background: var(--nde5-accent-soft);
  padding: 2px 7px;
  border-radius: 999px;
  white-space: nowrap;
}
.nde5-d0-seg .nde5-seg-opt {
  padding: 3px 8px;
  font-size: 11.5px;
}
.nde5-nar-section {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--nde5-hairline);
}
.nde5-nar-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  background: transparent;
  border: 0;
  padding: 0;
  color: inherit;
  cursor: pointer;
  text-align: left;
}
.nde5-nar-head:hover .nde5-nar-toggle {
  color: var(--nde5-ink);
}
.nde5-nar-head-right {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  flex: 1;
  min-width: 0;
}
.nde5-nar-summary {
  font-size: 11.5px;
  color: var(--nde5-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.nde5-nar-summary.is-active {
  color: var(--nde5-accent);
  font-weight: 500;
}
.nde5-nar-toggle {
  font-size: 11.5px;
  color: var(--nde5-muted);
  flex-shrink: 0;
  white-space: nowrap;
  transition: color 0.15s ease;
}
.nde5-nar-body {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 11px;
}
.nde5-nar-group-label {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--nde5-muted);
  margin-bottom: 6px;
}
.nde5-nar-seg {
  display: flex;
  flex-wrap: wrap;
  width: 100%;
  box-sizing: border-box;
}
.nde5-nar-seg .nde5-seg-opt {
  flex: 1 1 auto;
  text-align: center;
  padding: 5px 6px;
  font-size: 11.5px;
}
.nde5-nar-seg .nde5-seg-opt.is-dark.nde5-seg-opt-active {
  color: var(--nde5-danger);
}
.nde5-nar-focus-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}
.nde5-nar-focus-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 7px 10px;
  min-width: 0;
  line-height: 1.3;
}
.nde5-nar-focus-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.nde5-nar-focus-btn.nde5-choice-active .nde5-dir-box {
  border-color: var(--nde5-accent);
  background: var(--nde5-accent);
  color: var(--nde5-bg);
}
.nde5-nar-note-input {
  width: 100%;
  padding: 7px 10px !important;
  font-size: 12px !important;
  min-height: 32px;
  box-sizing: border-box;
}
.nde5-nar-warn {
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--nde5-danger);
  padding: 6px 10px;
  border-radius: 7px;
  background: var(--nde5-danger-soft);
  border: 1px solid var(--nde5-danger);
}
.nde5-nar-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 2px;
}
.nde5-d0-check-btn {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--nde5-hairline);
  border-radius: 7px;
  background: transparent;
  color: var(--nde5-muted);
  padding: 4px 8px;
  font-family: var(--nde5-font-sans);
  font-size: 11.5px;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}
.nde5-d0-check-btn:hover {
  background: var(--nde5-hover);
  color: var(--nde5-ink);
}
.nde5-d0-check-btn.is-checked {
  color: var(--nde5-ink);
  border-color: var(--nde5-accent);
}
.nde5-d0-check-btn.is-checked .nde5-dir-box {
  background: var(--nde5-accent);
  border-color: var(--nde5-accent);
  color: var(--nde5-accent-on);
}
.nde5-chan-track {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border-radius: 9px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-subtle);
}
.nde5-chan-opt {
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--nde5-muted);
  padding: 6px 12px;
  font-family: var(--nde5-font-sans);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.15s ease, color 0.15s ease;
}
.nde5-chan-opt:hover {
  color: var(--nde5-ink);
}
.nde5-chan-opt.nde5-chan-active {
  background: var(--nde5-accent);
  color: var(--nde5-accent-on);
}
.nde5-adv-details {
  width: 100%;
}
.nde5-adv-details > summary::-webkit-details-marker,
.nde5-adv-details > summary::marker {
  display: none;
  content: "";
}
.nde5-adv-summary {
  list-style: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 6px 2px;
  cursor: pointer;
  color: var(--nde5-ink);
  font-size: 12px;
  font-weight: 500;
  user-select: none;
  transition: color 0.14s ease;
}
.nde5-adv-summary:hover {
  color: var(--nde5-accent);
}
.nde5-adv-body {
  padding-top: 6px;
}
.nde5-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.nde5-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--nde5-ink-2);
}
.nde5-grid-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
}
.nde5-theme-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.nde5-models-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.nde5-models-actions {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-shrink: 0;
}
.nde5-model-input-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.nde5-model-btns {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.nde5-steer-input-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.nde5-telemetry-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.nde5-theme-card {
  position: relative;
  border-radius: 12px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-subtle);
  padding: 12px;
  text-align: left;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 11px;
  transition: border-color 0.16s ease, background 0.16s ease;
}
.nde5-theme-card:hover {
  border-color: var(--nde5-border);
}
.nde5-theme-card.nde5-theme-active {
  border-color: var(--nde5-accent);
  background: var(--nde5-accent-soft);
}
.nde5-swatch-preview {
  height: 64px;
  border-radius: 8px;
  padding: 10px 12px;
  display: flex;
  flex-direction: row;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  border: 1px solid rgba(128, 128, 128, 0.18);
  overflow: hidden;
}
.nde5-swatch-left {
  flex: 1;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}
.nde5-swatch-accent-bar {
  width: 8px;
  height: 28px;
  border-radius: 999px;
  flex-shrink: 0;
}
.nde5-choice-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.nde5-choice-btn {
  border-radius: 8px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-subtle);
  color: var(--nde5-ink-2);
  padding: 8px 12px;
  text-align: left;
  cursor: pointer;
  font-family: var(--nde5-font-sans);
  font-size: 12px;
  transition: border-color 0.15s ease, color 0.15s ease, background 0.15s ease;
}
.nde5-choice-btn:hover {
  border-color: var(--nde5-border);
  color: var(--nde5-ink);
}
.nde5-choice-btn.nde5-choice-active {
  border-color: var(--nde5-accent);
  background: var(--nde5-accent-soft);
  color: var(--nde5-accent);
  font-weight: 500;
}
.nde5-provider-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.nde5-key-wrap {
  position: relative;
  display: flex;
  align-items: center;
}
.nde5-key-wrap .nde5-input {
  padding-right: 36px;
}
.nde5-key-eye {
  position: absolute;
  right: 6px;
  border: none;
  background: transparent;
  color: var(--nde5-muted);
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.nde5-key-eye:hover {
  color: var(--nde5-ink);
}
.nde5-accordion {
  border-radius: 11px;
  border: 1px solid var(--nde5-hairline);
  overflow: hidden;
}
.nde5-accordion-head {
  width: 100%;
  border: none;
  background: var(--nde5-subtle);
  color: var(--nde5-ink-2);
  padding: 10px 14px;
  font-family: var(--nde5-font-sans);
  font-size: 12px;
  font-weight: 500;
  display: flex;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.nde5-accordion-head:hover {
  background: var(--nde5-hover);
  color: var(--nde5-ink);
}
.nde5-accordion-body {
  padding: 14px 16px;
  border-top: 1px solid var(--nde5-hairline);
  display: flex;
  flex-direction: column;
  gap: 13px;
}
.nde5-diag-notice {
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--nde5-border);
  background: var(--nde5-subtle);
  font-size: 12px;
  color: var(--nde5-ink-2);
  word-break: break-word;
}
.nde5-diag-err {
  border-color: rgba(214, 123, 110, 0.4);
  background: var(--nde5-danger-soft);
  color: var(--nde5-danger);
}
.nde5-kpi-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.nde5-kpi-card {
  border-radius: 12px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-subtle);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.nde5-kpi-label {
  font-size: 11px;
  color: var(--nde5-muted);
}
.nde5-kpi-val {
  font-family: var(--nde5-font-sans);
  font-size: 16px;
  font-weight: 500;
  color: var(--nde5-ink);
  line-height: 1.3;
}
.nde5-log-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.nde5-log-card {
  border-radius: 11px;
  border: 1px solid var(--nde5-hairline);
  background: var(--nde5-subtle);
  overflow: hidden;
}
.nde5-log-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-right: 6px;
}
.nde5-log-toggle {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  color: inherit;
  padding: 10px 8px 10px 14px;
  font-family: var(--nde5-font-sans);
  font-size: 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  cursor: pointer;
  text-align: left;
}
.nde5-log-toggle:hover {
  background: var(--nde5-hover);
}
.nde5-log-main {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.nde5-log-model {
  font-family: var(--nde5-font-mono);
  font-size: 11px;
  color: var(--nde5-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nde5-log-body {
  padding: 12px 14px;
  border-top: 1px solid var(--nde5-hairline);
  background: var(--nde5-raw-bg);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.nde5-link-accent {
  border: none;
  background: transparent;
  padding: 3px 4px;
  color: var(--nde5-accent);
  font-family: var(--nde5-font-sans);
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  white-space: nowrap;
}
.nde5-link-accent:hover {
  opacity: 0.82;
}
.nde5-export-drawer {
  margin: 14px 24px 0;
  padding: 14px 16px;
  border-radius: 10px;
  border: 1px solid var(--nde5-accent);
  background: var(--nde5-accent-soft);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* Compact class fallback driven by JS visualViewport state */
#${PANEL_ID}.nde5-is-compact,
#${PANEL_ID}.nde5-is-compact[data-theme="obsidian"],
#${PANEL_ID}.nde5-is-compact[data-theme="velvet"],
#${PANEL_ID}.nde5-is-compact[data-theme="slate"],
#${DOCK_ID}.nde5-is-compact {
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}
#${PANEL_ID}.nde5-is-compact::after {
  display: none !important;
}
#${PANEL_ID}.nde5-is-compact[data-theme="obsidian"],
#${DOCK_ID}.nde5-is-compact[data-theme="obsidian"] {
  --nde5-bg: #0F1012;
  --nde5-fab-bg: #0F1012;
}
#${PANEL_ID}.nde5-is-compact[data-theme="velvet"],
#${DOCK_ID}.nde5-is-compact[data-theme="velvet"] {
  --nde5-bg: #101016;
  --nde5-fab-bg: #101016;
}
#${PANEL_ID}.nde5-is-compact[data-theme="slate"],
#${DOCK_ID}.nde5-is-compact[data-theme="slate"] {
  --nde5-bg: #101419;
  --nde5-fab-bg: #101419;
}
#${PANEL_ID}.nde5-is-compact {
  border-radius: 16px !important;
  border: 1px solid var(--nde5-border) !important;
  box-shadow: var(--nde5-shadow) !important;
}
#${PANEL_ID}.nde5-is-compact .nde5-header {
  cursor: default;
  height: 46px;
  padding: 0 12px;
  gap: 8px;
}
#${PANEL_ID}.nde5-is-compact .nde5-header:active {
  cursor: default;
}
#${PANEL_ID}.nde5-is-compact .nde5-brand {
  gap: 7px;
}
#${PANEL_ID}.nde5-is-compact .nde5-brand-title {
  font-size: 12.5px;
}
#${PANEL_ID}.nde5-is-compact .nde5-header-right {
  gap: 4px;
}
#${PANEL_ID}.nde5-is-compact .nde5-status-toggle {
  padding: 4px 6px;
  font-size: 11.5px;
}
#${PANEL_ID}.nde5-is-compact .nde5-tabs-desktop {
  display: none;
}
#${PANEL_ID}.nde5-is-compact .nde5-tabs-mobile {
  display: grid;
}
#${PANEL_ID}.nde5-is-compact .nde5-tabs-mobile .nde5-tab-btn {
  padding: 9px 4px;
  font-size: 12.5px;
  height: auto;
}
#${PANEL_ID}.nde5-is-compact .nde5-body {
  padding-bottom: 12px;
}
#${PANEL_ID}.nde5-is-compact .nde5-masthead {
  padding: 16px 16px 14px;
}
#${PANEL_ID}.nde5-is-compact .nde5-masthead-grid {
  flex-direction: column;
  gap: 8px;
}
#${PANEL_ID}.nde5-is-compact .nde5-folio-meta {
  width: 100%;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  text-align: left;
  padding-top: 6px;
  border-top: 1px dashed var(--nde5-hairline);
}
#${PANEL_ID}.nde5-is-compact .nde5-folio-num {
  font-size: 18px;
}
#${PANEL_ID}.nde5-is-compact .nde5-folio-stats {
  margin-top: 0;
}
#${PANEL_ID}.nde5-is-compact .nde5-act-title {
  font-size: 24px;
  margin: 8px 0 8px;
}
#${PANEL_ID}.nde5-is-compact .nde5-act-pitch {
  font-size: 14px;
  line-height: 1.72;
}
#${PANEL_ID}.nde5-is-compact .nde5-steer-input-row {
  flex-direction: column;
  align-items: stretch;
}
#${PANEL_ID}.nde5-is-compact .nde5-stage-split,
#${PANEL_ID}.nde5-is-compact .nde5-board-grid,
#${PANEL_ID}.nde5-is-compact .nde5-spark-cards,
#${PANEL_ID}.nde5-is-compact .nde5-grid-2 {
  grid-template-columns: 1fr;
}
#${PANEL_ID}.nde5-is-compact .nde5-stage-col {
  padding: 16px;
}
#${PANEL_ID}.nde5-is-compact .nde5-stage-col + .nde5-stage-col,
#${PANEL_ID}.nde5-is-compact .nde5-board-cell:nth-child(even) {
  border-left: none;
  border-top: 1px solid var(--nde5-hairline);
}
#${PANEL_ID}.nde5-is-compact .nde5-spark-row {
  grid-template-columns: 22px minmax(0, 1fr) auto;
  gap: 8px;
}
#${PANEL_ID}.nde5-is-compact .nde5-section-head {
  flex-wrap: wrap;
  gap: 6px 10px;
}
#${PANEL_ID}.nde5-is-compact .nde5-board-top {
  padding: 16px;
}
#${PANEL_ID}.nde5-is-compact .nde5-wave-card {
  padding: 14px 14px 12px;
}
#${PANEL_ID}.nde5-is-compact .nde5-board-section,
#${PANEL_ID}.nde5-is-compact .nde5-board-cell {
  padding: 16px;
}
#${PANEL_ID}.nde5-is-compact .nde5-room-wrap {
  padding: 14px 14px 16px;
  gap: 10px;
}
#${PANEL_ID}.nde5-is-compact .nde5-chat-bubble {
  max-width: 92%;
  padding: 9px 12px;
}
#${PANEL_ID}.nde5-is-compact .nde5-room-composer {
  gap: 8px;
  padding-top: 10px;
}
#${PANEL_ID}.nde5-is-compact .nde5-room-send {
  padding: 0 13px;
}
#${PANEL_ID}.nde5-is-compact .nde5-settings-shell {
  display: flex;
  flex-direction: column;
  flex: 0 0 auto;
  min-height: auto;
}
#${PANEL_ID}.nde5-is-compact .nde5-settings-pane {
  overflow-y: visible;
  min-height: auto;
  flex: 0 0 auto;
  padding: 16px 16px 28px;
  gap: 18px;
}
#${PANEL_ID}.nde5-is-compact .nde5-settings-rail {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  border-right: none;
  border-bottom: 1px solid var(--nde5-hairline);
  padding: 10px 12px;
  gap: 6px;
  flex-shrink: 0;
}
#${PANEL_ID}.nde5-is-compact .nde5-rail-btn {
  padding: 7px 10px;
  justify-content: flex-start;
  font-size: 12px;
}
#${PANEL_ID}.nde5-is-compact .nde5-settings-head {
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
#${PANEL_ID}.nde5-is-compact .nde5-pref-row {
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
}
#${PANEL_ID}.nde5-is-compact .nde5-seg-track {
  width: 100%;
  display: flex;
}
#${PANEL_ID}.nde5-is-compact .nde5-seg-opt {
  flex: 1;
  text-align: center;
  padding: 6px 6px;
  font-size: 11.5px;
}
#${PANEL_ID}.nde5-is-compact .nde5-pref-row-top {
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
}
#${PANEL_ID}.nde5-is-compact .nde5-budget-control {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
}
#${PANEL_ID}.nde5-is-compact .nde5-budget-control .nde5-seg-track {
  flex: 1;
  width: auto;
}
#${PANEL_ID}.nde5-is-compact .nde5-budget-control .nde5-num-input {
  width: 82px;
  flex-shrink: 0;
}
#${PANEL_ID}.nde5-is-compact .nde5-meter {
  padding: 11px 12px;
}
#${PANEL_ID}.nde5-is-compact .nde5-theme-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
#${PANEL_ID}.nde5-is-compact .nde5-theme-card {
  padding: 10px;
  gap: 8px;
}
#${PANEL_ID}.nde5-is-compact .nde5-swatch-preview {
  height: 48px;
  padding: 8px;
}
#${PANEL_ID}.nde5-is-compact .nde5-models-toolbar {
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
}
#${PANEL_ID}.nde5-is-compact .nde5-chan-track {
  display: grid;
  grid-template-columns: 1fr 1fr;
  width: 100%;
}
#${PANEL_ID}.nde5-is-compact .nde5-chan-opt {
  padding: 7px 6px;
  font-size: 11.5px;
  text-align: center;
  white-space: normal;
  line-height: 1.3;
}
#${PANEL_ID}.nde5-is-compact .nde5-models-actions {
  width: 100%;
  justify-content: flex-end;
}
#${PANEL_ID}.nde5-is-compact .nde5-provider-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
#${PANEL_ID}.nde5-is-compact .nde5-model-input-row {
  flex-direction: column;
  align-items: stretch;
}
#${PANEL_ID}.nde5-is-compact .nde5-model-btns {
  display: grid;
  grid-template-columns: 1fr 1fr;
  width: 100%;
}
#${PANEL_ID}.nde5-is-compact .nde5-kpi-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
#${PANEL_ID}.nde5-is-compact .nde5-kpi-card {
  padding: 10px;
}
#${PANEL_ID}.nde5-is-compact .nde5-kpi-val {
  font-size: 14px;
}
#${PANEL_ID}.nde5-is-compact .nde5-telemetry-head {
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}
#${PANEL_ID}.nde5-is-compact .nde5-log-toggle {
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 10px 8px 10px 12px;
}
#${PANEL_ID}.nde5-is-compact .nde5-log-main {
  width: 100%;
}
#${PANEL_ID}.nde5-is-compact .nde5-export-drawer {
  margin: 12px 14px 0;
}
#${PANEL_ID}.nde5-is-compact .nde5-toast {
  left: 10px;
  right: 10px;
  bottom: 10px;
  width: auto;
  max-width: none;
}
#${PANEL_ID}.nde5-is-compact .nde5-toast-confirm {
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
  padding: 12px 14px;
}
#${PANEL_ID}.nde5-is-compact .nde5-toast-confirm .nde5-toast-main {
  flex: 0 0 auto;
  align-items: flex-start;
}
#${PANEL_ID}.nde5-is-compact .nde5-toast-confirm .nde5-toast-main .nde5-dot {
  margin-top: 5px;
}
#${PANEL_ID}.nde5-is-compact .nde5-toast-confirm .nde5-toast-actions {
  width: 100%;
  justify-content: flex-end;
  gap: 8px;
}

@media (prefers-reduced-motion: reduce) {
  #${PANEL_ID},
  #${PANEL_ID}[data-theme="obsidian"],
  #${PANEL_ID}[data-theme="velvet"],
  #${PANEL_ID}[data-theme="slate"],
  #${DOCK_ID} {
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
  }
  #${PANEL_ID}::after {
    display: none !important;
  }
}

/* Portrait & Compact Mobile Layout (floating rounded sheet with clean proportions) */
@media (orientation: portrait), (max-width: 768px), (max-height: 540px), (pointer: coarse) and (max-width: 1024px) {
  #${PANEL_ID},
  #${PANEL_ID}[data-theme="obsidian"],
  #${PANEL_ID}[data-theme="velvet"],
  #${PANEL_ID}[data-theme="slate"],
  #${DOCK_ID} {
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
  }
  #${PANEL_ID}::after {
    display: none !important;
  }
  #${PANEL_ID}[data-theme="obsidian"],
  #${DOCK_ID}[data-theme="obsidian"] {
    --nde5-bg: #0F1012;
    --nde5-fab-bg: #0F1012;
  }
  #${PANEL_ID}[data-theme="velvet"],
  #${DOCK_ID}[data-theme="velvet"] {
    --nde5-bg: #101016;
    --nde5-fab-bg: #101016;
  }
  #${PANEL_ID}[data-theme="slate"],
  #${DOCK_ID}[data-theme="slate"] {
    --nde5-bg: #101419;
    --nde5-fab-bg: #101419;
  }
  #${PANEL_ID} {
    top: max(10px, env(safe-area-inset-top, 10px));
    right: 10px;
    bottom: max(10px, env(safe-area-inset-bottom, 10px));
    left: 10px;
    width: auto;
    height: auto;
    max-height: calc(100vh - 20px);
    max-height: calc(100dvh - 20px);
    border-radius: 16px !important;
    border: 1px solid var(--nde5-border) !important;
    box-shadow: var(--nde5-shadow) !important;
  }
  .nde5-header {
    cursor: default;
    height: 46px;
    padding: 0 12px;
    gap: 8px;
  }
  .nde5-header:active {
    cursor: default;
  }
  .nde5-brand {
    gap: 7px;
  }
  .nde5-brand-title {
    font-size: 12.5px;
  }
  .nde5-header-right {
    gap: 4px;
  }
  .nde5-status-toggle {
    padding: 4px 6px;
    font-size: 11.5px;
  }
  .nde5-tabs-desktop {
    display: none;
  }
  .nde5-tabs-mobile {
    display: grid;
  }
  .nde5-tabs-mobile .nde5-tab-btn {
    padding: 9px 4px;
    font-size: 12.5px;
    height: auto;
  }
  .nde5-body {
    padding-bottom: 12px;
  }
  .nde5-masthead {
    padding: 16px 16px 14px;
  }
  .nde5-masthead-grid {
    flex-direction: column;
    gap: 8px;
  }
  .nde5-folio-meta {
    width: 100%;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    text-align: left;
    padding-top: 6px;
    border-top: 1px dashed var(--nde5-hairline);
  }
  .nde5-folio-num {
    font-size: 18px;
  }
  .nde5-folio-stats {
    margin-top: 0;
  }
  .nde5-act-title {
    font-size: 24px;
    margin: 8px 0 8px;
  }
  .nde5-act-pitch {
    font-size: 14px;
    line-height: 1.72;
  }
  .nde5-steer-input-row {
    flex-direction: column;
    align-items: stretch;
  }
  .nde5-stage-split,
  .nde5-board-grid,
  .nde5-spark-cards,
  .nde5-grid-2 {
    grid-template-columns: 1fr;
  }
  .nde5-stage-col {
    padding: 16px;
  }
  .nde5-stage-col + .nde5-stage-col,
  .nde5-board-cell:nth-child(even) {
    border-left: none;
    border-top: 1px solid var(--nde5-hairline);
  }
  .nde5-spark-row {
    grid-template-columns: 22px minmax(0, 1fr) auto;
    gap: 8px;
  }
  .nde5-section-head {
    flex-wrap: wrap;
    gap: 6px 10px;
  }
  .nde5-board-top {
    padding: 16px;
  }
  .nde5-wave-card {
    padding: 14px 14px 12px;
  }
  .nde5-board-section,
  .nde5-board-cell {
    padding: 16px;
  }
  .nde5-room-wrap {
    padding: 14px 14px 16px;
    gap: 10px;
  }
  .nde5-chat-bubble {
    max-width: 92%;
    padding: 9px 12px;
  }
  .nde5-room-composer {
    gap: 8px;
    padding-top: 10px;
  }
  .nde5-room-send {
    padding: 0 13px;
  }
  .nde5-settings-shell {
    display: flex;
    flex-direction: column;
    flex: 0 0 auto;
    min-height: auto;
  }
  .nde5-settings-pane {
    padding: 16px 16px 28px;
    gap: 18px;
    overflow-y: visible;
    min-height: auto;
    flex: 0 0 auto;
  }
  .nde5-settings-rail {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    border-right: none;
    border-bottom: 1px solid var(--nde5-hairline);
    padding: 10px 12px;
    gap: 6px;
    flex-shrink: 0;
  }
  .nde5-rail-btn {
    padding: 7px 10px;
    justify-content: flex-start;
    font-size: 12px;
  }
  .nde5-settings-head {
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }
  .nde5-pref-row {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }
  .nde5-seg-track {
    width: 100%;
    display: flex;
  }
  .nde5-seg-opt {
    flex: 1;
    text-align: center;
    padding: 6px 6px;
    font-size: 11.5px;
  }
  .nde5-pref-row-top {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }
  .nde5-budget-control {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .nde5-budget-control .nde5-seg-track {
    flex: 1;
    width: auto;
  }
  .nde5-budget-control .nde5-num-input {
    width: 82px;
    flex-shrink: 0;
  }
  .nde5-meter {
    padding: 11px 12px;
  }
  .nde5-theme-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  .nde5-theme-card {
    padding: 10px;
    gap: 8px;
  }
  .nde5-swatch-preview {
    height: 48px;
    padding: 8px;
  }
  .nde5-models-toolbar {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }
  .nde5-chan-track {
    display: grid;
    grid-template-columns: 1fr 1fr;
    width: 100%;
  }
  .nde5-chan-opt {
    padding: 7px 6px;
    font-size: 11.5px;
    text-align: center;
    white-space: normal;
    line-height: 1.3;
  }
  .nde5-models-actions {
    width: 100%;
    justify-content: flex-end;
  }
  .nde5-provider-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .nde5-model-input-row {
    flex-direction: column;
    align-items: stretch;
  }
  .nde5-model-btns {
    display: grid;
    grid-template-columns: 1fr 1fr;
    width: 100%;
  }
  .nde5-kpi-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }
  .nde5-kpi-card {
    padding: 10px;
  }
  .nde5-kpi-val {
    font-size: 14px;
  }
  .nde5-telemetry-head {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }
  .nde5-log-toggle {
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    padding: 10px 8px 10px 12px;
  }
  .nde5-log-main {
    width: 100%;
  }
  .nde5-export-drawer {
    margin: 12px 14px 0;
  }
  .nde5-toast {
    left: 10px;
    right: 10px;
    bottom: 10px;
    width: auto;
    max-width: none;
  }
  .nde5-toast-confirm {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
    padding: 12px 14px;
  }
  .nde5-toast-confirm .nde5-toast-main {
    flex: 0 0 auto;
    align-items: flex-start;
  }
  .nde5-toast-confirm .nde5-toast-main .nde5-dot {
    margin-top: 5px;
  }
  .nde5-toast-confirm .nde5-toast-actions {
    width: 100%;
    justify-content: flex-end;
    gap: 8px;
  }
}
`;

export class NdeV5PanelUI {
  public get hasAtlasTab(): boolean { return false; }
  private orch: NdeV5Orchestrator;
  private doc: Document;
  private revealedSpoilers = new Set<string>();
  private expandedDebugId = "";
  private showExportDrawer = false;
  private exportNotice = "";
  private companionCopyState: "idle" | "copied" | "failed" = "idle";
  private companionCopyTimer: ReturnType<typeof setTimeout> | null = null;
  private companionPreviewOpen = false;
  private cadenceScope: "chat" | "global" = "chat";
  private cadenceAdvancedOpen = false;
  private confirmResetArmed = false;
  private vaultOpen = false;
  private steerOpen = false;
  private narrativeEditorOpen = true;
  private menuOpen = false;
  private modelChannel: "brain" | "sync" = "brain";
  private showApiKey = false;
  private advancedOpen = false;
  private lastSeenBanner = "";
  private toastDismissed = true;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private dismissedTagAlertSig = "";
  private dockDragging = false;
  private viewportSyncRaf: number | null = null;
  private boundViewportListeners: Array<() => void> = [];
  private qrObserver: MutationObserver | null = null;
  private observedQrBar: HTMLElement | null = null;
  private qrSyncing = false;
  private qrResyncTimer: ReturnType<typeof setTimeout> | null = null;
  private qrWaitObserver: MutationObserver | null = null;
  private qrWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private wandWaitObserver: MutationObserver | null = null;
  private wandWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private iosFontTimer: ReturnType<typeof setTimeout> | null = null;
  private iosFontEpoch = 0;
  private uiDisposed = false;
  private unsubOrch: (() => void) | null = null;
  private lastRenderTab = "";
  private lastRenderSettingsSec = "";
  private lastRenderChatKey = "";
  private lastWritersCount = 0;
  private selectedMeterSeg: string | null = null;
  private readPreviewOpen = false;
  private directedEditorOpen = false;
  private readPreviewTab: "turns" | "worldbook" | "memory" = "turns";
  private readPreviewExpandedFloor: number | null = null;
  private readPreviewFloorMode = new Map<number, "read" | "raw">();
  private writersDrafts = new Map<string, string>();
  private wrComposing = false;
  private pendingDeferredRender = false;
  private activeInlineEditorCleanup: (() => void) | null = null;
  private deferredRenderFlushCleanup: (() => void) | null = null;
  private brandTapCount = 0;
  private brandTapLastAt = 0;
  private lastHeaderDragAt = 0;

  constructor(orch: NdeV5Orchestrator, doc: Document) {
    this.orch = orch;
    this.doc = doc;
    this.loadWritersDrafts();
    this.injectStyles();
    const win = this.doc.defaultView;
    if (win) {
      const onViewportChange = () => this.scheduleViewportSync();
      win.addEventListener("resize", onViewportChange, { passive: true });
      win.addEventListener("orientationchange", onViewportChange, { passive: true });
      this.boundViewportListeners.push(
        () => win.removeEventListener("resize", onViewportChange),
        () => win.removeEventListener("orientationchange", onViewportChange)
      );
      if (win.visualViewport) {
        win.visualViewport.addEventListener("resize", onViewportChange, { passive: true });
        win.visualViewport.addEventListener("scroll", onViewportChange, { passive: true });
        this.boundViewportListeners.push(
          () => win.visualViewport?.removeEventListener("resize", onViewportChange),
          () => win.visualViewport?.removeEventListener("scroll", onViewportChange)
        );
      }
    }
    this.unsubOrch = this.orch.subscribe(() => this.render());
    this.render();
  }

  public destroy(): void {
    this.uiDisposed = true;
    this.activeInlineEditorCleanup?.();
    this.activeInlineEditorCleanup = null;
    this.deferredRenderFlushCleanup?.();
    this.deferredRenderFlushCleanup = null;
    this.iosFontEpoch += 1;
    if (this.iosFontTimer) {
      clearTimeout(this.iosFontTimer);
      this.iosFontTimer = null;
    }
    const pendingFontLink = this.doc.getElementById(IOS_FONT_LINK_ID);
    if (pendingFontLink && pendingFontLink.getAttribute("data-loaded") !== "1") {
      pendingFontLink.remove();
    }
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    if (this.companionCopyTimer) {
      clearTimeout(this.companionCopyTimer);
      this.companionCopyTimer = null;
    }
    if (this.viewportSyncRaf !== null) {
      try {
        this.doc.defaultView?.cancelAnimationFrame?.(this.viewportSyncRaf);
      } catch {
        // ignore
      }
      this.viewportSyncRaf = null;
    }
    for (const off of this.boundViewportListeners) {
      try {
        off();
      } catch {
        // ignore
      }
    }
    this.boundViewportListeners = [];
    if (this.qrResyncTimer) {
      clearTimeout(this.qrResyncTimer);
      this.qrResyncTimer = null;
    }
    if (this.qrObserver) {
      try {
        this.qrObserver.disconnect();
      } catch {
        // ignore
      }
      this.qrObserver = null;
      this.observedQrBar = null;
    }
    this.stopQrWaitObserver();
    this.stopWandWaitObserver();
    try {
      this.doc.getElementById(WAND_ITEM_ID)?.remove();
    } catch {
      // ignore
    }
    this.syncDuplicateQrButtons(this.doc.getElementById("qr--bar"), false);
    if (typeof this.unsubOrch === "function") {
      try {
        this.unsubOrch();
      } catch {
        // ignore
      }
      this.unsubOrch = null;
    }
  }

  private getDraftStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | null {
    if ("privateCache" in this.orch && typeof this.orch.privateCache === "function") {
      return this.orch.privateCache();
    }
    try {
      const win = this.doc.defaultView;
      if (win?.localStorage) return win.localStorage;
    } catch {
      // ignore
    }
    try {
      if (typeof localStorage !== "undefined") return localStorage;
    } catch {
      // ignore
    }
    return null;
  }

  private getDraftChatKey(chatKey?: string): string {
    return (chatKey || this.orch.state.chatBindingKey || "__default__").trim() || "__default__";
  }

  private loadWritersDrafts(): void {
    const storage = this.getDraftStorage();
    if (!storage) return;
    try {
      const raw = storage.getItem(WRITERS_DRAFT_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof k === "string" && k.trim() && typeof v === "string" && v.length > 0) {
          this.writersDrafts.set(k, v.slice(0, 20000));
        }
      }
      while (this.writersDrafts.size > 16) {
        const oldest = this.writersDrafts.keys().next().value;
        if (oldest !== undefined) this.writersDrafts.delete(oldest);
        else break;
      }
    } catch {
      // ignore corrupt storage
    }
  }

  private persistWritersDrafts(): void {
    const storage = this.getDraftStorage();
    if (!storage) return;
    try {
      if (this.writersDrafts.size === 0) {
        storage.removeItem(WRITERS_DRAFT_STORAGE_KEY);
        return;
      }
      const obj: Record<string, string> = {};
      for (const [k, v] of this.writersDrafts.entries()) {
        if (v) obj[k] = v;
      }
      storage.setItem(WRITERS_DRAFT_STORAGE_KEY, JSON.stringify(obj));
    } catch {
      // ignore quota/storage errors
    }
  }

  private getWritersDraft(chatKey?: string): string {
    return this.writersDrafts.get(this.getDraftChatKey(chatKey)) || "";
  }

  private setWritersDraft(value: string, chatKey?: string): void {
    const key = this.getDraftChatKey(chatKey);
    const prev = this.writersDrafts.get(key) || "";
    const next = value ? value.slice(0, 20000) : "";
    if (prev === next) return;
    if (!next) {
      this.writersDrafts.delete(key);
    } else {
      this.writersDrafts.delete(key);
      this.writersDrafts.set(key, next);
      while (this.writersDrafts.size > 16) {
        const oldest = this.writersDrafts.keys().next().value;
        if (oldest !== undefined) this.writersDrafts.delete(oldest);
        else break;
      }
    }
    this.persistWritersDrafts();
  }

  private captureLiveWritersDraft(panel: HTMLElement | null): void {
    if (!panel) return;
    const liveTa = panel.querySelector("#nde5-wr-input") as HTMLTextAreaElement | null;
    if (!liveTa) return;
    const key = this.lastRenderChatKey || this.orch.state.chatBindingKey;
    this.setWritersDraft(liveTa.value, key);
  }

  private stopQrWaitObserver(): void {
    if (this.qrWaitTimer) {
      clearTimeout(this.qrWaitTimer);
      this.qrWaitTimer = null;
    }
    if (this.qrWaitObserver) {
      try {
        this.qrWaitObserver.disconnect();
      } catch {
        // ignore
      }
      this.qrWaitObserver = null;
    }
  }

  private stopWandWaitObserver(): void {
    if (this.wandWaitTimer) {
      clearTimeout(this.wandWaitTimer);
      this.wandWaitTimer = null;
    }
    if (this.wandWaitObserver) {
      try {
        this.wandWaitObserver.disconnect();
      } catch {
        // ignore
      }
      this.wandWaitObserver = null;
    }
  }

  /**
   * When SillyTavern mounts #extensionsMenu (the magic wand menu) asynchronously after boot,
   * watch document.body briefly so our composite entry & wand-only dockMode catch up immediately.
   */
  private ensureWandWaitObserver(): void {
    if (this.wandWaitObserver || this.doc.getElementById("extensionsMenu")) return;
    const win = this.doc.defaultView;
    const ObserverCtor =
      win?.MutationObserver || (typeof MutationObserver !== "undefined" ? MutationObserver : null);
    const root = this.doc.body || this.doc.documentElement;
    if (!ObserverCtor || !root) return;

    this.wandWaitObserver = new ObserverCtor(() => {
      if (this.doc.getElementById("extensionsMenu")) {
        this.stopWandWaitObserver();
        this.ensureDock();
      }
    });
    try {
      this.wandWaitObserver.observe(root, { childList: true, subtree: true });
      this.wandWaitTimer = setTimeout(() => {
        this.stopWandWaitObserver();
      }, 15_000);
    } catch {
      this.stopWandWaitObserver();
    }
  }

  /**
   * Mounts and synchronizes a persistent composite menu item inside SillyTavern's magic wand menu
   * (#extensionsMenu): click left/label to open/toggle panel; click right switch to toggle NDE on/off.
   */
  private ensureWandEntry(): boolean {
    const extMenu = this.doc.getElementById("extensionsMenu");
    if (!extMenu) {
      this.ensureWandWaitObserver();
      return false;
    }
    this.stopWandWaitObserver();

    let item = this.doc.getElementById(WAND_ITEM_ID) as HTMLDivElement | null;
    if (!item) {
      item = this.doc.createElement("div");
      item.id = WAND_ITEM_ID;
      item.className = "list-group-item flex-container flexGap5 interactable nde5-wand-item";
      item.setAttribute("role", "menuitem");
      item.setAttribute("tabindex", "0");
      item.innerHTML = `
        <span class="nde5-wand-main">
          <span class="nde5-wand-icon" aria-hidden="true">${folioSvg(15)}</span>
          <span class="nde5-wand-label">NDE 故事生态</span>
          <span class="nde5-wand-busy" data-slot="wand-busy" style="display:none;"></span>
        </span>
        <button type="button" class="nde5-wand-switch" data-act="wand-toggle" role="switch" aria-checked="true" aria-label="切换 NDE 故事生态开关">
          <span class="nde5-wand-knob" aria-hidden="true"></span>
        </button>
      `;

      const sw = item.querySelector(".nde5-wand-switch") as HTMLButtonElement | null;
      if (sw) {
        const stop = (ev: Event) => {
          ev.stopPropagation();
        };
        sw.addEventListener("pointerdown", stop);
        sw.addEventListener("mousedown", stop);
        sw.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          this.orch.ensureActiveChatSynced();
          this.orch.setEnabled(!this.orch.state.enabled);
        });
      }

      item.addEventListener("click", (ev) => {
        const target = ev.target as HTMLElement | null;
        if (target?.closest?.(".nde5-wand-switch")) return;
        const opening = !this.orch.uiConfig.panelOpen;
        if (opening) {
          this.orch.syncApiSettingsFromServer();
          this.orch.ensureActiveChatSynced();
        }
        const menuEl = this.doc.getElementById("extensionsMenu");
        if (menuEl) menuEl.style.display = "none";
        this.menuOpen = false;
        this.orch.saveUiConfig({ panelOpen: opening });
      });

      item.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          const target = ev.target as HTMLElement | null;
          if (target?.closest?.(".nde5-wand-switch")) return;
          ev.preventDefault();
          item!.click();
        }
      });
    }

    if (item.parentElement !== extMenu) {
      extMenu.appendChild(item);
    }

    const enabled = Boolean(this.orch.state.enabled);
    const busy = this.orch.busyKind;
    item.classList.toggle("nde5-wand-paused", !enabled);

    const busyEl = item.querySelector('[data-slot="wand-busy"]') as HTMLElement | null;
    if (busyEl) {
      if (busy) {
        const busyText =
          busy === "sync"
            ? "核销中"
            : busy === "writers"
              ? "圆桌中"
              : busy === "test"
                ? "测试中"
                : "推演中";
        busyEl.textContent = `· ${busyText}`;
        busyEl.style.display = "";
      } else {
        busyEl.textContent = "";
        busyEl.style.display = "none";
      }
    }

    const swBtn = item.querySelector(".nde5-wand-switch") as HTMLButtonElement | null;
    if (swBtn) {
      swBtn.classList.toggle("is-on", enabled);
      swBtn.setAttribute("aria-checked", enabled ? "true" : "false");
      swBtn.title = enabled ? "已开启 · 点击暂停当前聊天 NDE" : "已暂停 · 点击开启当前聊天 NDE";
    }
    return true;
  }

  /**
   * When SillyTavern finishes mounting #qr--bar asynchronously after script startup,
   * watch document.body briefly so dock deduping / inline QR mounting catches up immediately.
   */
  private ensureQrWaitObserver(): void {
    if (this.qrWaitObserver || this.doc.getElementById("qr--bar")) return;
    const win = this.doc.defaultView;
    const ObserverCtor =
      win?.MutationObserver || (typeof MutationObserver !== "undefined" ? MutationObserver : null);
    const root = this.doc.body || this.doc.documentElement;
    if (!ObserverCtor || !root) return;

    this.qrWaitObserver = new ObserverCtor(() => {
      if (this.doc.getElementById("qr--bar")) {
        this.stopQrWaitObserver();
        this.ensureDock();
      }
    });
    try {
      this.qrWaitObserver.observe(root, { childList: true, subtree: true });
      this.qrWaitTimer = setTimeout(() => {
        this.stopQrWaitObserver();
      }, 15_000);
    } catch {
      this.stopQrWaitObserver();
    }
  }

  private ensureQrObserver(qrBar: HTMLElement | null): void {
    if (!qrBar || this.observedQrBar === qrBar) return;
    if (this.qrObserver) {
      try {
        this.qrObserver.disconnect();
      } catch {
        // ignore
      }
      this.qrObserver = null;
    }
    const win = this.doc.defaultView;
    const ObserverCtor =
      win?.MutationObserver || (typeof MutationObserver !== "undefined" ? MutationObserver : null);
    if (!ObserverCtor) return;
    this.observedQrBar = qrBar;
    this.qrObserver = new ObserverCtor((records) => {
      if (this.qrSyncing) return;
      const hasExternalChange =
        Array.isArray(records) &&
        records.some((rec) => {
          const targetEl = rec.target as HTMLElement | null;
          if (targetEl && (targetEl.id === DOCK_ID || targetEl.closest?.(`#${DOCK_ID}`))) return false;
          for (const n of Array.from(rec.addedNodes || [])) {
            if (n && (n as HTMLElement).id !== DOCK_ID) return true;
          }
          for (const n of Array.from(rec.removedNodes || [])) {
            if (n && (n as HTMLElement).id !== DOCK_ID) return true;
          }
          return false;
        });
      if (!hasExternalChange) return;
      if (this.qrResyncTimer) return;
      this.qrResyncTimer = setTimeout(() => {
        this.qrResyncTimer = null;
        this.ensureDock();
      }, 80);
    });
    try {
      this.qrObserver.observe(qrBar, { childList: true, subtree: true });
    } catch {
      // ignore
    }
  }

  private syncDuplicateQrButtons(qrBar: HTMLElement | null, hide: boolean): number {
    if (!qrBar) return 0;
    const dupLabels = new Set(["NDE", "打开 NDE 故事生态", "❄️ 打开故事生态面板", "❄️ 打开雪花导演面板"]);
    const nodes = qrBar.querySelectorAll<HTMLElement>(".qr--button, .menu_button, button, div, a");
    let foundCount = 0;
    const matched = new Set<HTMLElement>();
    for (const el of Array.from(nodes)) {
      if (!el || el.id === DOCK_ID) continue;
      if (typeof el.closest === "function" && el.closest(`#${DOCK_ID}`)) continue;
      const isQrItem =
        (typeof el.matches === "function" && el.matches(".qr--button, .menu_button, button")) ||
        el.parentElement === qrBar ||
        Boolean(el.parentElement?.classList?.contains("qr--buttons"));
      if (!isQrItem) continue;
      if (el.children && el.children.length > 3) continue;
      const txt = (el.textContent || "").trim();
      if (!dupLabels.has(txt)) continue;
      if (matched.has(el)) continue;
      matched.add(el);
      foundCount += 1;
      if (hide) {
        if (!el.dataset.nde5HiddenDup) {
          el.dataset.nde5PrevDisplay = el.style.display || "";
          el.dataset.nde5HiddenDup = "1";
        }
        el.style.display = "none";
      } else if (el.dataset.nde5HiddenDup === "1") {
        el.style.display = el.dataset.nde5PrevDisplay || "";
        delete el.dataset.nde5HiddenDup;
        delete el.dataset.nde5PrevDisplay;
      }
    }
    return foundCount;
  }

  private getMountRoot(): HTMLElement | null {
    return this.doc.documentElement || this.doc.body;
  }

  private getViewportMetrics(): {
    width: number;
    height: number;
    offsetLeft: number;
    offsetTop: number;
    layoutW: number;
    layoutH: number;
    hasVisualViewport: boolean;
  } {
    const win = this.doc.defaultView;
    const docEl = this.doc.documentElement;
    const layoutW = Math.max(1, Math.round(win?.innerWidth || docEl?.clientWidth || 1280));
    const layoutH = Math.max(1, Math.round(win?.innerHeight || docEl?.clientHeight || 800));
    const vv = win?.visualViewport;
    if (vv && Number.isFinite(vv.width) && Number.isFinite(vv.height) && vv.width > 0 && vv.height > 0) {
      return {
        width: Math.round(vv.width),
        height: Math.round(vv.height),
        offsetLeft: Math.max(0, Math.round(vv.offsetLeft || 0)),
        offsetTop: Math.max(0, Math.round(vv.offsetTop || 0)),
        layoutW,
        layoutH,
        hasVisualViewport: true,
      };
    }
    return {
      width: layoutW,
      height: layoutH,
      offsetLeft: 0,
      offsetTop: 0,
      layoutW,
      layoutH,
      hasVisualViewport: false,
    };
  }

  private scheduleViewportSync(): void {
    const win = this.doc.defaultView;
    const raf = win?.requestAnimationFrame;
    if (!raf) {
      this.clampDockToViewport();
      this.clampPanelToViewport(false);
      return;
    }
    if (this.viewportSyncRaf !== null) return;
    this.viewportSyncRaf = raf(() => {
      this.viewportSyncRaf = null;
      this.clampDockToViewport();
      this.clampPanelToViewport(false);
    });
  }

  private getTheme(): UiThemeId {
    const t = this.orch.uiConfig.theme;
    if (t === "slate" || t === "parchment" || t === "obsidian" || t === "velvet") return t;
    return "obsidian";
  }

  private getD0ViewMode(): "readable" | "raw" {
    return this.orch.uiConfig.d0ViewMode === "raw" ? "raw" : "readable";
  }

  private getSettingsSection(): SettingsSectionId {
    const s = this.orch.uiConfig.settingsSection;
    if (s === "models" || s === "cadence" || s === "telemetry" || s === "appearance") return s;
    return "appearance";
  }

  private isPortraitOrCompact(): boolean {
    const win = this.doc.defaultView;
    if (!win) return false;
    const vp = this.getViewportMetrics();
    let coarse = false;
    try {
      coarse = Boolean(
        win.matchMedia?.("(pointer: coarse)")?.matches || win.matchMedia?.("(hover: none)")?.matches
      );
    } catch {
      coarse = false;
    }
    return vp.width <= 768 || vp.height <= 540 || vp.height > vp.width || (coarse && vp.width <= 1024);
  }

  private clampCoords(left: number, top: number, width: number, height: number): { left: number; top: number } {
    const vp = this.getViewportMetrics();
    const pad = 8;
    const minLeft = vp.offsetLeft + pad;
    const minTop = vp.offsetTop + pad;
    const maxLeft = Math.max(minLeft, vp.offsetLeft + vp.width - width - pad);
    const maxTop = Math.max(minTop, vp.offsetTop + vp.height - height - pad);
    return {
      left: Math.min(Math.max(minLeft, Math.round(left)), Math.round(maxLeft)),
      top: Math.min(Math.max(minTop, Math.round(top)), Math.round(maxTop)),
    };
  }

  private clampDockToViewport(): void {
    const btn = this.doc.getElementById(DOCK_ID) as HTMLButtonElement | null;
    if (!btn || btn.classList.contains("nde5-dock-inline") || this.dockDragging) return;
    const compact = this.isPortraitOrCompact();
    btn.classList.toggle("nde5-is-compact", compact);
    const vp = this.getViewportMetrics();
    const minTop = vp.offsetTop + (compact ? 16 : 8);
    const maxTop = Math.max(minTop, vp.offsetTop + vp.height - 64);
    const savedTop =
      typeof this.orch.uiConfig.edgeTop === "number" && Number.isFinite(this.orch.uiConfig.edgeTop)
        ? this.orch.uiConfig.edgeTop
        : 180;
    const topPos = Math.min(Math.max(minTop, vp.offsetTop + savedTop), maxTop);
    const side = this.orch.uiConfig.edgeSide === "left" ? "left" : "right";
    btn.style.top = `${topPos}px`;
    btn.style.bottom = "auto";
    const trackVisualLeft =
      vp.hasVisualViewport && (vp.offsetLeft > 0 || Math.abs(vp.width - vp.layoutW) > 2);
    if (side === "left") {
      btn.style.left = `${vp.offsetLeft + 6}px`;
      btn.style.right = "auto";
    } else if (trackVisualLeft) {
      const rightLeft = Math.max(vp.offsetLeft + 6, vp.offsetLeft + vp.width - 54);
      btn.style.left = `${rightLeft}px`;
      btn.style.right = "auto";
    } else {
      btn.style.left = "auto";
      btn.style.right = "6px";
    }
  }

  private clampPanelToViewport(persist = false): void {
    const panel = this.doc.getElementById(PANEL_ID) as HTMLDivElement | null;
    if (!panel || panel.classList.contains("nde5-is-closed")) return;
    const compact = this.isPortraitOrCompact();
    panel.classList.toggle("nde5-is-compact", compact);
    const vp = this.getViewportMetrics();
    if (compact) {
      const padX = vp.width <= 420 ? 8 : 10;
      const padY = vp.height <= 460 ? 6 : 10;
      const width = Math.max(240, vp.width - padX * 2);
      const left = Math.max(0, vp.offsetLeft + padX);
      panel.style.left = `${left}px`;
      panel.style.right = "auto";
      panel.style.bottom = "auto";
      panel.style.width = `${width}px`;
      if (vp.offsetTop > 0) {
        const top = Math.max(0, vp.offsetTop + padY);
        const height = Math.max(180, vp.height - padY * 2);
        panel.style.top = `${top}px`;
        panel.style.height = `${height}px`;
        panel.style.maxHeight = `${height}px`;
      } else {
        const safeTop = `max(${padY}px, env(safe-area-inset-top, ${padY}px))`;
        const safeBottom = `max(${padY}px, env(safe-area-inset-bottom, ${padY}px))`;
        const safeHeight = `calc(${vp.height}px - ${safeTop} - ${safeBottom})`;
        panel.style.top = safeTop;
        panel.style.height = safeHeight;
        panel.style.maxHeight = safeHeight;
      }
      return;
    }
    panel.style.width = "";
    panel.style.height = "";
    panel.style.maxHeight = "";
    const rect = panel.getBoundingClientRect();
    const w = rect.width || Math.min(960, vp.width - 32);
    const h = rect.height || Math.min(690, vp.height - 48);
    const curLeft =
      typeof this.orch.uiConfig.panelLeft === "number"
        ? this.orch.uiConfig.panelLeft
        : Math.round(vp.offsetLeft + (vp.width - w) / 2);
    const curTop =
      typeof this.orch.uiConfig.panelTop === "number"
        ? this.orch.uiConfig.panelTop
        : Math.round(vp.offsetTop + (vp.height - h) / 2);
    const clamped = this.clampCoords(curLeft, curTop, w, h);
    panel.style.left = `${clamped.left}px`;
    panel.style.top = `${clamped.top}px`;
    panel.style.right = "auto";
    panel.style.bottom = "auto";
    if (persist) {
      this.orch.saveUiConfig({ panelLeft: clamped.left, panelTop: clamped.top });
    }
  }

  private injectIOSSerifFontIfNeeded(): void {
    const win = this.doc.defaultView;
    const nav = win?.navigator || (typeof navigator !== "undefined" ? navigator : undefined);
    const ua = nav?.userAgent || "";
    const platform = nav?.platform || "";
    const maxTouchPoints = typeof nav?.maxTouchPoints === "number" ? nav.maxTouchPoints : 0;
    if (!isIOSUserAgent(ua, platform, maxTouchPoints)) return;
    const prevLink = this.doc.getElementById(IOS_FONT_LINK_ID);
    if (prevLink) {
      if (prevLink.getAttribute("data-loaded") === "1") return;
      prevLink.remove();
    }
    const head = this.doc.head || this.doc.documentElement;
    if (!head) return;

    const epoch = ++this.iosFontEpoch;
    const clearFontTimer = () => {
      if (this.iosFontTimer) {
        clearTimeout(this.iosFontTimer);
        this.iosFontTimer = null;
      }
    };
    const trySource = (idx: number) => {
      if (this.uiDisposed || epoch !== this.iosFontEpoch || idx >= IOS_SERIF_FONT_HREFS.length) {
        clearFontTimer();
        return;
      }
      const existing = this.doc.getElementById(IOS_FONT_LINK_ID);
      if (existing) existing.remove();
      const link = this.doc.createElement("link");
      link.id = IOS_FONT_LINK_ID;
      link.rel = "stylesheet";
      link.href = IOS_SERIF_FONT_HREFS[idx];
      let settled = false;
      const failAndNext = () => {
        if (settled || this.uiDisposed || epoch !== this.iosFontEpoch) return;
        settled = true;
        clearFontTimer();
        link.remove();
        trySource(idx + 1);
      };
      link.onload = () => {
        if (settled || this.uiDisposed || epoch !== this.iosFontEpoch) return;
        settled = true;
        clearFontTimer();
        link.setAttribute("data-loaded", "1");
      };
      link.onerror = failAndNext;
      clearFontTimer();
      this.iosFontTimer = setTimeout(failAndNext, 5000);
      head.appendChild(link);
    };
    trySource(0);
  }

  private injectStyles(): void {
    const old = this.doc.getElementById(STYLE_ID);
    if (old) old.remove();
    const style = this.doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = NDE5_CSS;
    this.doc.head.appendChild(style);
    this.injectIOSSerifFontIfNeeded();
  }

  private cleanNoticeText(raw: string): string {
    return raw
      .replace(/^[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F\u2705\u274C\u26A0\s]+/gu, "")
      .trim();
  }

  private scheduleToastAutoDismiss(durationMs: number): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.toastTimer = setTimeout(() => {
      this.toastTimer = null;
      this.toastDismissed = true;
      const el = this.doc.querySelector(`#${PANEL_ID} .nde5-toast`) as HTMLElement | null;
      if (el) {
        el.classList.add("nde5-toast-out");
        setTimeout(() => el.remove(), 280);
      }
    }, durationMs);
  }

  private ensureDock(): HTMLButtonElement {
    let btn = this.doc.getElementById(DOCK_ID) as HTMLButtonElement | null;
    if (!btn) {
      btn = this.doc.createElement("button");
      btn.id = DOCK_ID;
      btn.type = "button";
      btn.setAttribute("aria-label", "打开 NDE 故事生态面板");

      btn.addEventListener("pointerdown", (e: PointerEvent) => {
        if (btn!.classList.contains("nde5-dock-inline")) return;
        if (e.button !== 0 && e.pointerType === "mouse") return;
        const win = this.doc.defaultView;
        const startX = e.clientX;
        const startY = e.clientY;
        const rect = btn!.getBoundingClientRect();
        const offX = startX - rect.left;
        const offY = startY - rect.top;
        let moved = false;
        let captured = false;

        const onMove = (ev: PointerEvent) => {
          const dx = Math.abs(ev.clientX - startX);
          const dy = Math.abs(ev.clientY - startY);
          if (!moved && dx + dy < 6) return;
          if (!moved) {
            moved = true;
            this.dockDragging = true;
            try {
              btn!.setPointerCapture(e.pointerId);
              captured = true;
            } catch {
              // ignore
            }
          }
          const vp = this.getViewportMetrics();
          const minTop = vp.offsetTop + 12;
          const maxTop = Math.max(minTop, vp.offsetTop + vp.height - 64);
          const minLeft = vp.offsetLeft + 4;
          const maxLeft = Math.max(minLeft, vp.offsetLeft + vp.width - 52);
          const nextTop = Math.min(Math.max(minTop, Math.round(ev.clientY - offY)), maxTop);
          const nextLeft = Math.min(Math.max(minLeft, Math.round(ev.clientX - offX)), maxLeft);
          btn!.style.top = `${nextTop}px`;
          btn!.style.left = `${nextLeft}px`;
          btn!.style.right = "auto";
        };

        const cleanup = () => {
          win?.removeEventListener("pointermove", onMove);
          win?.removeEventListener("pointerup", onUp);
          win?.removeEventListener("pointercancel", onUp);
          if (captured) {
            try {
              btn!.releasePointerCapture(e.pointerId);
            } catch {
              // ignore
            }
          }
        };

        const onUp = (ev: PointerEvent) => {
          cleanup();
          if (moved) {
            const vp = this.getViewportMetrics();
            const snapSide: "left" | "right" = ev.clientX < vp.offsetLeft + vp.width / 2 ? "left" : "right";
            const minTop = vp.offsetTop + 12;
            const maxTop = Math.max(minTop, vp.offsetTop + vp.height - 64);
            const clampedAbsTop = Math.min(Math.max(minTop, Math.round(ev.clientY - offY)), maxTop);
            const relTop = Math.max(12, clampedAbsTop - vp.offsetTop);
            setTimeout(() => {
              this.dockDragging = false;
              this.clampDockToViewport();
            }, 80);
            this.orch.saveUiConfig({ edgeSide: snapSide, edgeTop: relTop });
          }
        };

        win?.addEventListener("pointermove", onMove);
        win?.addEventListener("pointerup", onUp);
        win?.addEventListener("pointercancel", onUp);
      });

      btn.addEventListener("click", () => {
        if (this.dockDragging) return;
        const opening = !this.orch.uiConfig.panelOpen;
        if (opening) {
          this.orch.syncApiSettingsFromServer();
          this.orch.ensureActiveChatSynced();
        }
        this.menuOpen = false;
        this.orch.saveUiConfig({ panelOpen: opening });
      });
    }

    const theme = this.getTheme();
    btn.setAttribute("data-theme", theme);
    btn.classList.toggle("nde5-dock-paused", !this.orch.state.enabled);

    const qrBar = this.doc.getElementById("qr--bar");
    if (qrBar) {
      this.stopQrWaitObserver();
      this.ensureQrObserver(qrBar);
    } else {
      this.ensureQrWaitObserver();
    }
    const dockMode = this.orch.uiConfig.dockMode || "edge";
    const busy = Boolean(this.orch.busyKind);
    const wandMounted = this.ensureWandEntry();

    this.qrSyncing = true;
    try {
      const nativeCount = this.syncDuplicateQrButtons(qrBar, dockMode !== "native");
      const useNativeOnly = dockMode === "native" && Boolean(qrBar) && nativeCount > 0;
      const useWandOnly = dockMode === "wand" && wandMounted;
      const isInline = dockMode === "qr" && Boolean(qrBar);
      const overReader = this.hasAtlasTab && this.orch.uiConfig.panelOpen && this.orch.uiConfig.activeTab === "atlas";
      const hideDockBtn = useNativeOnly || useWandOnly || (overReader && !isInline);

      btn.classList.toggle("nde5-dock-hidden", hideDockBtn);

      if (hideDockBtn) {
        btn.classList.remove("nde5-dock-inline");
        const mountRoot = this.getMountRoot();
        if (mountRoot && btn.parentElement !== mountRoot) mountRoot.appendChild(btn);
      } else if (isInline && qrBar) {
        btn.classList.add("nde5-dock-inline");
        btn.style.top = "";
        btn.style.right = "";
        btn.style.left = "";
        const qrHost = (qrBar.querySelector(".qr--buttons") as HTMLElement | null) || qrBar;
        if (btn.parentElement !== qrHost) qrHost.appendChild(btn);
        const nextRenderKey = `inline:${busy ? 1 : 0}`;
        if (btn.dataset.nde5RenderKey !== nextRenderKey) {
          btn.dataset.nde5RenderKey = nextRenderKey;
          btn.innerHTML = `<span class="nde5-inline-mark">${folioSvg(16)}</span><span>NDE${busy ? " · 推演中" : ""}</span><span class="nde5-inline-dot"></span>`;
        }
      } else {
        btn.classList.remove("nde5-dock-inline");
        const mountRoot = this.getMountRoot();
        const panelEl = this.doc.getElementById(PANEL_ID);
        const precedesPanel =
          Boolean(panelEl && btn.parentElement === mountRoot && panelEl.parentElement === mountRoot) &&
          Boolean(btn.compareDocumentPosition(panelEl!) & 4);
        if (mountRoot && (btn.parentElement !== mountRoot || precedesPanel)) {
          mountRoot.appendChild(btn);
        }
        this.clampDockToViewport();
        const nextRenderKey = `edge:${busy ? 1 : 0}:${this.orch.state.enabled ? 1 : 0}`;
        if (btn.dataset.nde5RenderKey !== nextRenderKey) {
          btn.dataset.nde5RenderKey = nextRenderKey;
          btn.innerHTML = `
        ${busy ? `<span class="nde5-fab-orbit" aria-hidden="true"></span>` : ""}
        ${folioSvg(24)}
        ${this.orch.state.enabled && !busy ? `<span class="nde5-fab-dot" aria-hidden="true"></span>` : ""}
      `;
        }
      }
    } finally {
      try {
        this.qrObserver?.takeRecords();
      } catch {
        // ignore
      }
      this.qrSyncing = false;
    }
    return btn;
  }

  private ensurePanel(): HTMLDivElement {
    let panel = this.doc.getElementById(PANEL_ID) as HTMLDivElement | null;
    if (!panel) {
      panel = this.doc.createElement("div");
      panel.id = PANEL_ID;
      panel.setAttribute("data-nde5-panel", "true");
      panel.setAttribute("aria-label", "NDE 故事生态");
      // Single persistent listener on reused panel root (never leaks across render() calls
      // and dismisses the overflow menu in-place without destroying input focus or scroll position)
      panel.addEventListener("click", (ev) => {
        if (!this.menuOpen) return;
        const targetEl = ev.target as HTMLElement | null;
        if (!targetEl?.closest(".nde5-menu-wrap")) {
          this.menuOpen = false;
          panel!.querySelector(".nde5-menu-pop")?.remove();
          const toggleBtn = panel!.querySelector('[data-act="toggle-menu"]');
          if (toggleBtn) toggleBtn.setAttribute("aria-expanded", "false");
        }
      });
      const mountRoot = this.getMountRoot();
      (mountRoot || this.doc.body).appendChild(panel);
    } else {
      const mountRoot = this.getMountRoot();
      if (mountRoot && panel.parentElement !== mountRoot) mountRoot.appendChild(panel);
    }
    panel.setAttribute("data-theme", this.getTheme());
    return panel;
  }

  public render(): void {
    this.ensureDock();
    const panel = this.ensurePanel();

    const st = this.orch.state;
    const selected = this.orch.uiConfig.activeTab || "play";
    const tab = selected === "atlas" && !this.hasAtlasTab ? "play" : selected;
    const curSettingsSec = this.getSettingsSection();
    const busy = Boolean(this.orch.busyKind);

    // Always capture any live Writers' Room textarea text under the chat key it belonged to
    // before closing, switching tabs, switching chats, or re-rendering the panel DOM.
    const liveWrInput = panel.querySelector("#nde5-wr-input") as HTMLTextAreaElement | null;
    if (liveWrInput) {
      this.captureLiveWritersDraft(panel);
    }

    if (!this.orch.uiConfig.panelOpen) {
      this.wrComposing = false;
      this.pendingDeferredRender = false;
      this.activeInlineEditorCleanup?.();
      this.activeInlineEditorCleanup = null;
      this.deferredRenderFlushCleanup?.();
      this.deferredRenderFlushCleanup = null;
      panel.classList.add("nde5-is-closed");
      return;
    }

    // Protect active Chinese/IME composition inside Writers' Room from being aborted by background renders
    if (
      this.wrComposing &&
      liveWrInput &&
      !panel.classList.contains("nde5-is-closed") &&
      tab === "writers" &&
      this.lastRenderTab === "writers" &&
      this.lastRenderChatKey === st.chatBindingKey &&
      this.doc.activeElement === liveWrInput
    ) {
      this.pendingDeferredRender = true;
      return;
    }
    const liveInlineEdit = (panel.querySelector("[data-edit-dir-input]") ||
      panel.querySelector("[data-edit-spark-input]") ||
      panel.querySelector("input[data-nar-note]")) as HTMLTextAreaElement | HTMLInputElement | null;
    if (
      liveInlineEdit &&
      !panel.classList.contains("nde5-is-closed") &&
      (tab === "play" || tab === "board" || tab === "lab") &&
      this.lastRenderTab === tab &&
      this.lastRenderChatKey === st.chatBindingKey &&
      this.doc.activeElement === liveInlineEdit
    ) {
      this.pendingDeferredRender = true;
      return;
    }
    this.pendingDeferredRender = false;
    this.activeInlineEditorCleanup?.();
    this.activeInlineEditorCleanup = null;
    this.deferredRenderFlushCleanup?.();
    this.deferredRenderFlushCleanup = null;

    panel.classList.remove("nde5-is-closed");
    this.clampPanelToViewport(false);

    const preserveScroll =
      this.lastRenderTab === tab && (tab !== "lab" || this.lastRenderSettingsSec === curSettingsSec);
    const prevBodyScroll = preserveScroll
      ? (panel.querySelector(".nde5-body") as HTMLElement | null)?.scrollTop || 0
      : 0;
    const prevSettingsScroll = preserveScroll
      ? (panel.querySelector(".nde5-settings-pane") as HTMLElement | null)?.scrollTop || 0
      : 0;
    const prevChatScroll = preserveScroll
      ? (panel.querySelector(".nde5-chat-log") as HTMLElement | null)?.scrollTop || 0
      : 0;
    const sameWritersView =
      preserveScroll && tab === "writers" && this.lastRenderChatKey === st.chatBindingKey;
    const wrWasFocused = Boolean(sameWritersView && liveWrInput && this.doc.activeElement === liveWrInput);
    const wrSelStart = wrWasFocused ? liveWrInput!.selectionStart : null;
    const wrSelEnd = wrWasFocused ? liveWrInput!.selectionEnd : null;
    const wrScrollTop = wrWasFocused ? liveWrInput!.scrollTop : 0;
    const restoredWrDraft = tab === "writers" ? this.getWritersDraft(st.chatBindingKey) : "";
    const sameView = preserveScroll && this.lastRenderChatKey === st.chatBindingKey;
    const liveDirInput =
      sameView && tab === "play"
        ? (panel.querySelector("#nde5-dir-input") as HTMLInputElement | null)
        : null;
    const prevDirDraft = liveDirInput ? liveDirInput.value : "";
    const dirWasFocused = Boolean(liveDirInput && this.doc.activeElement === liveDirInput);
    const dirSelStart = dirWasFocused ? liveDirInput!.selectionStart : null;
    const dirSelEnd = dirWasFocused ? liveDirInput!.selectionEnd : null;
    const liveRejectInput =
      sameView && tab === "play"
        ? (panel.querySelector("#nde5-reject-input") as HTMLInputElement | null)
        : null;
    const prevRejectDraft = liveRejectInput ? liveRejectInput.value : "";
    const rejectWasFocused = Boolean(liveRejectInput && this.doc.activeElement === liveRejectInput);
    const rejectSelStart = rejectWasFocused ? liveRejectInput!.selectionStart : null;
    const rejectSelEnd = rejectWasFocused ? liveRejectInput!.selectionEnd : null;
    const activeEl = sameView && tab === "lab" ? (this.doc.activeElement as HTMLElement | null) : null;
    const activeSettingsInput =
      activeEl &&
      panel.contains(activeEl) &&
      (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA") &&
      activeEl.id
        ? {
            id: activeEl.id,
            value: (activeEl as HTMLInputElement | HTMLTextAreaElement).value,
            selStart:
              typeof (activeEl as HTMLInputElement | HTMLTextAreaElement).selectionStart === "number"
                ? (activeEl as HTMLInputElement | HTMLTextAreaElement).selectionStart
                : null,
            selEnd:
              typeof (activeEl as HTMLInputElement | HTMLTextAreaElement).selectionEnd === "number"
                ? (activeEl as HTMLInputElement | HTMLTextAreaElement).selectionEnd
                : null,
          }
        : null;

    const tabsHtml = (
      [
        { id: "play", label: "导演台" },
        { id: "board", label: "生态板" },
        ...(this.hasAtlasTab ? [{ id: "atlas", label: "世界绘卷" }] : []),
        { id: "writers", label: "编剧圆桌" },
        { id: "lab", label: "设置" },
      ] as const
    )
      .map(
        (t) =>
          `<button type="button" role="tab" aria-selected="${tab === t.id}" class="nde5-tab-btn ${tab === t.id ? "nde5-tab-active" : ""}" data-tab="${t.id}">${t.label}</button>`
      )
      .join("");

    const rawBanner = (this.orch.statusBanner || "").trim();
    const bannerText = this.cleanNoticeText(rawBanner);
    const isErrBanner = rawBanner.includes("❌") || bannerText.includes("失败") || bannerText.includes("错误");
    const isDefaultIdleBanner =
      !bannerText ||
      bannerText === "就绪" ||
      bannerText === "NDE V5 就绪" ||
      bannerText.includes("待首轮正文后自动开卷") ||
      bannerText.includes("已加载当前聊天");

    if (rawBanner !== this.lastSeenBanner) {
      this.lastSeenBanner = rawBanner;
      if (!isDefaultIdleBanner) {
        this.toastDismissed = false;
        if (!busy && !this.confirmResetArmed) {
          this.scheduleToastAutoDismiss(isErrBanner ? 6500 : 3200);
        } else if (this.toastTimer) {
          clearTimeout(this.toastTimer);
          this.toastTimer = null;
        }
      } else {
        this.toastDismissed = true;
      }
    }

    const showToast = busy || this.confirmResetArmed || (!this.toastDismissed && !isDefaultIdleBanner);

    const statusLabel = busy
      ? this.orch.busyKind === "sync"
        ? "场记核销中"
        : this.orch.busyKind === "writers"
          ? "圆桌思考中"
          : this.orch.busyKind === "test"
            ? "连接测试中"
            : "总编剧推演中"
      : st.enabled
        ? "运行中"
        : "已暂停";

    const chrome = `
      <header class="nde5-header">
        <div class="nde5-brand">
          ${folioSvg(18)}
          <h2 class="nde5-brand-title">NDE 故事生态</h2>
        </div>

        <nav class="nde5-tabs-desktop" role="tablist">${tabsHtml}</nav>

        <div class="nde5-header-right">
          <button type="button" class="nde5-status-toggle" data-act="toggle-enabled" aria-label="切换引擎总开关">
            <span class="nde5-dot ${busy ? "nde5-dot-busy" : st.enabled ? "" : "nde5-dot-paused"}"></span>
            <span>${esc(statusLabel)}</span>
          </button>
          <span class="nde5-vdiv" aria-hidden="true"></span>
          <div class="nde5-menu-wrap" data-slot="menu-wrap">
            ${this.renderMenuWrapInnerHtml(busy)}
          </div>
          <button type="button" class="nde5-icon-btn" data-act="close-panel" aria-label="关闭面板">
            ${iconClose()}
          </button>
        </div>
      </header>

      <nav class="nde5-tabs-mobile" role="tablist">${tabsHtml}</nav>`;
    const before = (this.showExportDrawer ? this.renderExportDrawer() : "") +
      (tab !== "lab" ? this.renderMainTagHygieneAlertBanner(this.orch.apiSettings) : "");
    const toast = `
      ${
        showToast
          ? `<div class="nde5-toast ${isErrBanner ? "nde5-toast-err" : ""} ${this.confirmResetArmed ? "nde5-toast-confirm" : ""}" role="status">
              <span class="nde5-toast-main">
                <span class="nde5-dot ${busy ? "nde5-dot-busy" : isErrBanner ? "" : ""}" style="${isErrBanner ? "background:var(--nde5-danger);" : ""}"></span>
                <span class="nde5-toast-text">${esc(bannerText || statusLabel)}</span>
              </span>
              ${
                this.confirmResetArmed
                  ? `<span class="nde5-toast-actions">
                      <button type="button" class="nde5-btn nde5-btn-text" style="padding:4px 8px;font-size:12px;" data-act="dismiss-toast">取消</button>
                      <button type="button" class="nde5-btn nde5-btn-danger" style="padding:4px 10px;font-size:12px;" data-act="reset-chat">确认清空</button>
                    </span>`
                  : busy
                    ? `<span class="nde5-toast-actions">
                        <button type="button" class="nde5-btn nde5-btn-danger" style="padding:4px 10px;font-size:12px;" data-act="abort-active" aria-label="停止当前运行">停止</button>
                      </span>`
                    : `<button type="button" class="nde5-toast-close" data-act="dismiss-toast" aria-label="关闭提示">${iconClose()}</button>`
              }
            </div>`
          : ""
      }
    `;

    // The reading pane owns focus, IME composition and native secondary dialogs.
    // Keep it connected across status renders, even while the header changes.
    const slot = tab === "atlas" && this.lastRenderChatKey === st.chatBindingKey
      ? panel.querySelector<HTMLElement>('.nde5-atlas-body > [data-nde-reader="tab"]') : null;
    const body = slot?.parentElement;
    if (slot && body?.parentElement === panel) {
      for (const node of Array.from(panel.childNodes)) if (node !== body) node.remove();
      for (const node of Array.from(body.childNodes)) if (node !== slot) node.remove();
      body.insertAdjacentHTML("beforebegin", chrome);
      slot.insertAdjacentHTML("beforebegin", before);
      body.insertAdjacentHTML("afterend", toast);
    } else {
      const page = tab === "atlas" ? '<div data-nde-reader="tab" role="tabpanel" aria-label="世界绘卷"></div>'
        : tab === "play" ? this.renderPlayTab(busy)
        : tab === "board" ? this.renderBoardTab()
        : tab === "writers" ? this.renderWritersTab(busy)
        : this.renderSettingsTab(busy);
      panel.innerHTML = chrome + `<div class="nde5-body${tab === "atlas" ? " nde5-atlas-body" : ""}">` +
        before + page + "</div>" + toast;
    }
    this.bindPanelEvents(panel);

    if (preserveScroll) {
      const nextBody = panel.querySelector(".nde5-body") as HTMLElement | null;
      if (nextBody && prevBodyScroll > 0) nextBody.scrollTop = prevBodyScroll;
      const nextSettings = panel.querySelector(".nde5-settings-pane") as HTMLElement | null;
      if (nextSettings && prevSettingsScroll > 0) nextSettings.scrollTop = prevSettingsScroll;
    }
    if (tab === "writers") {
      const chatLog = panel.querySelector(".nde5-chat-log") as HTMLElement | null;
      if (chatLog) {
        if (st.writersRoom.length > this.lastWritersCount || !preserveScroll) {
          chatLog.scrollTop = chatLog.scrollHeight;
        } else if (prevChatScroll > 0) {
          chatLog.scrollTop = prevChatScroll;
        }
      }
      const nextWrInput = panel.querySelector("#nde5-wr-input") as HTMLTextAreaElement | null;
      if (nextWrInput) {
        if (restoredWrDraft) {
          nextWrInput.value = restoredWrDraft;
        }
        if (wrWasFocused) {
          try {
            nextWrInput.focus({ preventScroll: true });
            if (typeof wrSelStart === "number" && typeof wrSelEnd === "number") {
              const maxLen = nextWrInput.value.length;
              nextWrInput.setSelectionRange(Math.min(wrSelStart, maxLen), Math.min(wrSelEnd, maxLen));
            }
            nextWrInput.scrollTop = wrScrollTop;
          } catch {
            // ignore focus/selection errors in detached DOMs
          }
        }
      }
    }
    if (tab === "play" && (prevDirDraft || dirWasFocused)) {
      const nextDirInput = panel.querySelector("#nde5-dir-input") as HTMLInputElement | null;
      if (nextDirInput) {
        if (prevDirDraft) nextDirInput.value = prevDirDraft;
        if (dirWasFocused) {
          try {
            nextDirInput.focus({ preventScroll: true });
            if (typeof dirSelStart === "number" && typeof dirSelEnd === "number") {
              const maxLen = nextDirInput.value.length;
              nextDirInput.setSelectionRange(Math.min(dirSelStart, maxLen), Math.min(dirSelEnd, maxLen));
            }
          } catch {
            // ignore
          }
        }
      }
    }
    if (tab === "play" && (prevRejectDraft || rejectWasFocused)) {
      const nextRejectInput = panel.querySelector("#nde5-reject-input") as HTMLInputElement | null;
      if (nextRejectInput) {
        if (prevRejectDraft) nextRejectInput.value = prevRejectDraft;
        if (rejectWasFocused) {
          try {
            nextRejectInput.focus({ preventScroll: true });
            if (typeof rejectSelStart === "number" && typeof rejectSelEnd === "number") {
              const maxLen = nextRejectInput.value.length;
              nextRejectInput.setSelectionRange(
                Math.min(rejectSelStart, maxLen),
                Math.min(rejectSelEnd, maxLen)
              );
            }
          } catch {
            // ignore
          }
        }
      }
    }
    if (tab === "lab" && activeSettingsInput) {
      const nextInp = panel.querySelector("#" + activeSettingsInput.id) as
        | HTMLInputElement
        | HTMLTextAreaElement
        | null;
      if (nextInp && (nextInp.tagName === "INPUT" || nextInp.tagName === "TEXTAREA")) {
        nextInp.value = activeSettingsInput.value;
        try {
          nextInp.focus({ preventScroll: true });
          if (typeof activeSettingsInput.selStart === "number" && typeof activeSettingsInput.selEnd === "number") {
            const maxLen = nextInp.value.length;
            nextInp.setSelectionRange(
              Math.min(activeSettingsInput.selStart, maxLen),
              Math.min(activeSettingsInput.selEnd, maxLen)
            );
          }
        } catch {
          // ignore
        }
      }
    }

    this.lastRenderTab = tab;
    this.lastRenderSettingsSec = curSettingsSec;
    this.lastRenderChatKey = st.chatBindingKey;
    this.lastWritersCount = st.writersRoom.length;

    const raf = this.doc.defaultView?.requestAnimationFrame;
    if (raf) raf(() => this.clampPanelToViewport(false));
    else this.clampPanelToViewport(false);
  }

  private renderMenuWrapInnerHtml(busy: boolean): string {
    const st = this.orch.state;
    return `
      <button type="button" class="nde5-icon-btn" data-act="toggle-menu" aria-label="更多操作" aria-expanded="${this.menuOpen}">
        ${iconMore()}
      </button>
      ${
        this.menuOpen
          ? `
        <div class="nde5-menu-pop" role="menu">
          <button type="button" class="nde5-menu-item" data-act="brain-tick" ${busy || !st.macro.initialized ? "disabled" : ""}>
            <span>重跑总编剧</span>
          </button>
          <button type="button" class="nde5-menu-item" data-act="micro-sync" ${busy || !st.macro.initialized ? "disabled" : ""}>
            <span>重跑场记搭档</span>
          </button>
          <div class="nde5-menu-sep"></div>
          <button type="button" class="nde5-menu-item" data-act="open-export">
            <span>导出诊断报告</span>
          </button>
          <div class="nde5-menu-sep"></div>
          <button type="button" class="nde5-menu-item nde5-menu-item-danger" data-act="reset-chat" ${busy ? "disabled" : ""}>
            <span>${this.confirmResetArmed ? "再点确认清空本聊" : "清空本聊数据"}</span>
          </button>
        </div>`
          : ""
      }
    `;
  }

  private renderExportDrawer(): string {
    const md = this.orch.exportDiagnosticMarkdown();
    return `
      <div class="nde5-export-drawer">
        <div class="nde5-section-head" style="margin-bottom:0;">
          <span class="nde5-label">全量脱敏诊断报告（不含 API Key）</span>
          <button type="button" class="nde5-btn nde5-btn-text" data-act="close-export">收起</button>
        </div>
        <div class="nde5-row">
          <button type="button" class="nde5-btn nde5-btn-primary" data-act="copy-export">复制全文</button>
          <button type="button" class="nde5-btn" data-act="download-export">下载 .md 文件</button>
          <button type="button" class="nde5-btn" data-act="export-eval-snapshot">导出评测快照 (.json)</button>
        </div>
        ${this.exportNotice ? `<div class="nde5-muted">${esc(this.exportNotice)}</div>` : ""}
        <textarea id="nde5-export-ta" class="nde5-textarea nde5-mono" rows="7" readonly>${esc(md)}</textarea>
      </div>
    `;
  }

  private triggerTauriSafeCopy(openDrawer = true): void {
    this.showExportDrawer = openDrawer;
    this.menuOpen = false;
    const md = this.orch.exportDiagnosticMarkdown();
    this.exportNotice = "";
    this.render();

    const ta = this.doc.getElementById("nde5-export-ta") as HTMLTextAreaElement | null;
    if (ta) {
      ta.value = md;
      ta.focus();
      ta.select();
      try {
        ta.setSelectionRange(0, md.length);
      } catch {
        // ignore
      }
    }

    let copied = false;
    try {
      copied = Boolean(this.doc.execCommand && this.doc.execCommand("copy"));
    } catch {
      copied = false;
    }
    const nav = this.doc.defaultView?.navigator;
    if (!copied && nav?.clipboard?.writeText) {
      nav.clipboard.writeText(md).catch(() => {});
    }

    this.exportNotice = copied
      ? `已复制到剪贴板（共 ${md.length} 字），可直接粘贴，或点击「下载 .md 文件」。`
      : `已展开并全选全文（共 ${md.length} 字），可按 Ctrl+C 复制或下载 .md 文件。`;
    this.orch.statusBanner = copied ? "已复制诊断报告到剪贴板" : "已展开脱敏诊断报告";
    this.render();
    const taAfter = this.doc.getElementById("nde5-export-ta") as HTMLTextAreaElement | null;
    if (taAfter) {
      taAfter.focus();
      taAfter.select();
    }
  }

  private copyCompanionStyleSnippet(): void {
    const text = COMPANION_PROSE_STYLE_SNIPPET;
    const markResult = (ok: boolean) => {
      this.companionCopyState = ok ? "copied" : "failed";
      if (!ok) {
        this.companionPreviewOpen = true;
      }
      if (this.companionCopyTimer) {
        clearTimeout(this.companionCopyTimer);
      }
      this.companionCopyTimer = setTimeout(() => {
        this.companionCopyState = "idle";
        this.companionCopyTimer = null;
        this.render();
      }, 2400);
      this.orch.statusBanner = ok
        ? "已复制兼容提示条，可直接粘贴至酒馆主预设末尾"
        : "剪贴板权限受限，已展开下方预览框，请手动全选复制";
      this.render();
    };

    let copied = false;
    try {
      const ta = this.doc.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "readonly");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      ta.style.pointerEvents = "none";
      this.doc.body.appendChild(ta);
      ta.focus();
      ta.select();
      try {
        ta.setSelectionRange(0, text.length);
      } catch {
        // ignore
      }
      copied = Boolean(this.doc.execCommand && this.doc.execCommand("copy"));
      this.doc.body.removeChild(ta);
    } catch {
      copied = false;
    }

    if (copied) {
      markResult(true);
      return;
    }

    const nav = this.doc.defaultView?.navigator;
    if (nav?.clipboard?.writeText) {
      Promise.resolve(nav.clipboard.writeText(text)).then(
        () => markResult(true),
        () => markResult(false)
      );
      return;
    }
    markResult(false);
  }

  private downloadExportMarkdown(): void {
    const md = this.orch.exportDiagnosticMarkdown();
    try {
      const win = this.doc.defaultView;
      const BlobCtor = win?.Blob || Blob;
      const UrlApi = win?.URL || URL;
      const blob = new BlobCtor([md], { type: "text/markdown;charset=utf-8" });
      const url = UrlApi.createObjectURL(blob);
      const a = this.doc.createElement("a");
      const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 16);
      a.href = url;
      a.download = `NDE-V5-Diagnostic-${stamp}.md`;
      a.style.display = "none";
      this.doc.body.appendChild(a);
      a.click();
      setTimeout(() => {
        try {
          UrlApi.revokeObjectURL(url);
          a.remove();
        } catch {
          // ignore
        }
      }, 300);
      this.exportNotice = `已触发下载 NDE-V5-Diagnostic-${stamp}.md（若客户端拦截下载，请点左侧「复制全文」）。`;
      this.orch.statusBanner = "已导出 Markdown 诊断报告";
      this.showExportDrawer = true;
      this.render();
    } catch {
      this.triggerTauriSafeCopy(true);
    }
  }

  private async downloadEvalSnapshotJson(): Promise<void> {
    try {
      const res = await this.orch.exportEvalSnapshot();
      if (!res.ok) {
        this.exportNotice = `⚠️ 快照导出未完成：${res.error}`;
        this.orch.statusBanner = "评测快照导出已中止";
        this.showExportDrawer = true;
        this.render();
        return;
      }
      const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 16);
      const filename = `NDE-V5-EvalSnapshot-F${res.snapshot.baseFloor}-${stamp}.json`;
      try {
        const win = this.doc.defaultView;
        const BlobCtor = win?.Blob || Blob;
        const UrlApi = win?.URL || URL;
        const blob = new BlobCtor([res.json], { type: "application/json;charset=utf-8" });
        const url = UrlApi.createObjectURL(blob);
        const a = this.doc.createElement("a");
        a.href = url;
        a.download = filename;
        a.style.display = "none";
        this.doc.body.appendChild(a);
        a.click();
        setTimeout(() => {
          try {
            UrlApi.revokeObjectURL(url);
            a.remove();
          } catch {
            // ignore
          }
        }, 300);
        this.exportNotice = `已导出当前节点评测快照 ${filename}（不含密钥、历史底牌池、检查点与调试日志，未改动存档）。`;
      } catch {
        const nav = this.doc.defaultView?.navigator;
        if (nav?.clipboard?.writeText) {
          await nav.clipboard.writeText(res.json).catch(() => {});
        }
        this.exportNotice = `浏览器拦截了直接下载，已尝试将 ${filename} 内容复制到剪贴板。`;
      }
      this.orch.statusBanner = "已导出当前节点评测快照 (.json)";
      this.showExportDrawer = true;
      this.render();
    } catch (err) {
      this.exportNotice = `⚠️ 导出评测快照失败：${err instanceof Error ? err.message : "未知错误"}`;
      this.showExportDrawer = true;
      this.render();
    }
  }

  private renderPlayTab(busy: boolean): string {
    const st = this.orch.state;
    const m = st.macro;
    const micro = st.micro;
    const wave = m.arcWave;
    const tideLabel = TIDAL_LABEL[wave.tidalPhase] || "蓄水铺垫";
    const pickedList =
      Array.isArray(micro.nextD0PickIds) && micro.nextD0PickIds.length > 0
        ? micro.nextD0PickIds
        : micro.nextD0PickId
          ? [micro.nextD0PickId]
          : [];
    const cfg = this.orch.apiSettings;
    const keepBlankState = getKeepBlankState(st, {
      d0RespectClimaxBlank: cfg.d0RespectClimaxBlank,
    });
    const effPressureInfo = this.orch.getEffectiveD0PressureMode();
    const d0PressureMode: D0PressureMode = effPressureInfo.mode;
    const respectClimaxBlank = cfg.d0RespectClimaxBlank !== false;
    const effectivePressure: D0PressureLevel = resolveEffectiveD0Pressure(st, {
      d0PressureMode,
      d0RespectClimaxBlank: respectClimaxBlank,
    });
    const d0PressureReason = String(micro.lastD0PressureReason || "").trim();
    const d0ModeBadgeText =
      d0PressureMode === "auto"
        ? `自适应 → ${D0_PRESSURE_LEVEL_LABEL[effectivePressure]}`
        : D0_PRESSURE_MODE_LABEL[d0PressureMode];
    const d0PressureBadgeTitle =
      d0PressureMode === "auto"
        ? d0PressureReason || "自适应模式：由场记按当前潮汐与僵局动态切档"
        : `当前档位：${D0_PRESSURE_MODE_LABEL[d0PressureMode]}${effPressureInfo.isChatOverride ? "（当前存档独立）" : ""}`;

    const isDecelASuppressed =
      !keepBlankState.isDirectiveFreezeBlank &&
      isDecelerateASuppressedByAssertive(st, d0PressureMode);
    const isActiveDecelerateUi =
      !keepBlankState.isDirectiveFreezeBlank &&
      micro.nextD0Action === "decelerate" &&
      !isDecelASuppressed;
    const deceleratePlayLabel =
      DECELERATE_LENS_PLAY_LABELS[micro.nextDecelerateLens || "air_aftermath"];

    const directedSeq = m.funnel?.directed || null;
    const isDirectedActive =
      m.funnel?.mode === "directed" && directedSeq?.status === "active";
    const isDirectedPaused = directedSeq?.status === "paused";
    const activeDirectedBeat = isDirectedActive ? getActiveDirectedBeat(m.funnel) : null;

    const d0RouteLabel = isActiveDecelerateUi
      ? `降速留韵 · ${deceleratePlayLabel}`
      : isDecelASuppressed
        ? "强势推进 · 自动续推"
        : keepBlankState.isDirectiveFreezeBlank
          ? "新钉板待重编 · 暂缓旧切口"
          : keepBlankState.isKeepBlank
            ? "暂不递弹"
            : isDirectedActive && directedSeq
              ? `圆桌推进 · 第 ${Math.min(directedSeq.currentBeatIndex + 1, directedSeq.beats.length)}/${directedSeq.beats.length} 拍`
              : pickedList.length > 0
                ? `场记选弹 ${pickedList.join("、")}`
                : keepBlankState.isClimaxBlank
                  ? "高潮续弹"
                  : (micro.turnsSinceBrain || 0) === 0
                    ? "首轮待选"
                    : "自然节奏";

    const d0View = this.getD0ViewMode();
    const activeSparks = m.sparks.filter((s) => s.status === "available");
    const isAutoFallback =
      !isDirectedActive &&
      pickedList.length === 0 &&
      !isActiveDecelerateUi &&
      !keepBlankState.isKeepBlank &&
      ((micro.turnsSinceBrain || 0) === 0 || keepBlankState.isClimaxBlank || isDecelASuppressed);
    const autoFirstTurnIds = new Set(
      isAutoFallback ? selectDefaultFirstTurnSparks(st).map((s) => s.id) : []
    );

    const directedStripHtml =
      directedSeq && (isDirectedActive || isDirectedPaused)
        ? (() => {
            const totalBeats = directedSeq.beats.length;
            const curIdx = Math.min(Math.max(0, directedSeq.currentBeatIndex), Math.max(0, totalBeats - 1));
            const curBeat = activeDirectedBeat?.beat || directedSeq.beats[curIdx] || null;
            const editorHtml = this.directedEditorOpen
              ? `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--nde5-line);display:flex;flex-direction:column;gap:6px;">
                  <div class="nde5-muted" style="font-size:11px;">已完成节拍不可改写；仅可调整当前及后续未完成节拍（留空将自动略过）。</div>
                  ${directedSeq.beats
                    .map((b, bIdx) => {
                      const locked = b.status === "completed" || b.status === "skipped_satisfied";
                      if (locked) {
                        return `<div class="nde5-muted" style="font-size:12px;">✓ 第 ${bIdx + 1} 拍（${b.status === "skipped_satisfied" ? "已跳过" : "已完成"}）：${esc(b.goal)}</div>`;
                      }
                      return `<div style="display:flex;flex-direction:column;gap:4px;">
                        <input type="text" class="nde5-input" data-directed-edit-goal="${bIdx}" value="${escAttr(b.goal)}" placeholder="第 ${bIdx + 1} 拍目标" />
                        <input type="text" class="nde5-input" data-directed-edit-cue="${bIdx}" value="${escAttr(b.onstageCue || "")}" placeholder="可选台前提示（零剧透）" style="font-size:11px;opacity:0.88;" />
                      </div>`;
                    })
                    .join("")}
                  <div class="nde5-row" style="gap:6px;justify-content:flex-end;margin-top:2px;">
                    <button type="button" class="nde5-btn nde5-btn-text" data-act="cancel-edit-directed" style="font-size:11px;">取消</button>
                    <button type="button" class="nde5-btn nde5-btn-primary" data-act="save-edit-directed" ${busy ? "disabled" : ""} style="font-size:11px;padding:3px 10px;">保存剩余节拍</button>
                  </div>
                </div>`
              : "";
            return `<div class="nde5-pressure-line" data-directed-strip style="margin-bottom:8px;border-left:2px solid var(--nde5-accent);padding-left:10px;">
              <div class="nde5-row" style="justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap;">
                <span class="nde5-kicker" style="color:var(--nde5-accent);">
                  ${isDirectedActive ? `🎬 圆桌推进 · ${esc(directedSeq.title)}（${curIdx + 1}/${totalBeats}）` : `⏸️ 圆桌推进已暂停 · ${esc(directedSeq.title)}`}
                </span>
                <div class="nde5-row" style="gap:6px;">
                  ${
                    isDirectedActive
                      ? `<button type="button" class="nde5-btn nde5-btn-text" data-act="pause-directed" ${busy ? "disabled" : ""} style="padding:0 4px;font-size:11px;">暂停</button>`
                      : `<button type="button" class="nde5-btn nde5-btn-text" data-act="resume-directed" ${busy ? "disabled" : ""} style="padding:0 4px;font-size:11px;">继续</button>`
                  }
                  <button type="button" class="nde5-btn nde5-btn-text" data-act="toggle-edit-directed" ${busy ? "disabled" : ""} style="padding:0 4px;font-size:11px;">${this.directedEditorOpen ? "收起编辑" : "改写剩余拍"}</button>
                  <button type="button" class="nde5-btn nde5-btn-text" data-act="abort-directed" ${busy ? "disabled" : ""} style="padding:0 4px;font-size:11px;">结束</button>
                </div>
              </div>
              <div style="font-size:12px;line-height:1.5;">
                ${
                  isDirectedActive && curBeat
                    ? `当前第 ${curIdx + 1} 拍：${esc(curBeat.goal)}${curBeat.onstageCue && curBeat.onstageCue !== curBeat.goal ? `<span class="nde5-muted"> · ${esc(curBeat.onstageCue)}</span>` : ""}`
                    : `${esc(directedSeq.statusReason || "已回归自然生态；随时可点「继续」或「结束」。")}`
                }
              </div>
              ${editorHtml}
            </div>`;
          })()
        : "";

    const readableD0Html = `
      ${directedStripHtml}
      ${
        isActiveDecelerateUi
          ? `<div class="nde5-pressure-line" style="margin-bottom:8px;border-left:2px solid var(--nde5-accent);padding-left:10px;">
              <div class="nde5-row" style="justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;">
                <span class="nde5-kicker" style="color:var(--nde5-accent);">本轮放慢节奏 · ${esc(deceleratePlayLabel)}</span>
                <button type="button" class="nde5-btn nde5-btn-text" data-act="clear-decelerate" ${busy ? "disabled" : ""} style="padding:0 4px;font-size:11px;">恢复自然节奏</button>
              </div>
              <div>${esc(
                micro.nextNonEventAnchor
                  ? `可选临场细节：${micro.nextNonEventAnchor}`
                  : micro.nextDecelerateReason ||
                      "本轮建议留出余温与细节呼吸；若你主动推进或切换场景，正文会自动顺应你的节奏。"
              )}</div>
            </div>`
          : isDecelASuppressed
            ? `<div class="nde5-pressure-line" style="margin-bottom:8px;border-left:2px solid var(--nde5-accent);padding-left:10px;">
                <span class="nde5-kicker" style="display:block;margin-bottom:4px;color:var(--nde5-accent);">强势推进已覆盖留白建议 · 自动续推切口</span>
                当前锁定「强推」，已自动跳过常规余波留白并续推首顺位切口。
              </div>`
            : keepBlankState.isDirectiveFreezeBlank
              ? `<div class="nde5-pressure-line" style="margin-bottom:8px;border-left:2px solid var(--nde5-accent);padding-left:10px;">
                  <span class="nde5-kicker" style="display:block;margin-bottom:4px;color:var(--nde5-accent);">新钉板待重编 · 已暂缓旧切口</span>
                  已自动暂缓旧切口防撞车，下轮结算后总编剧将自动按新方向重编；也可点上方「总编剧刷新」立即重编。
                </div>`
              : ""
      }
      ${
        m.onstageDirection
          ? `<div class="nde5-pressure-line"><span class="nde5-kicker" style="display:block;margin-bottom:4px;">场域气压${micro.staleOnstageDirection ? " · 场景已翻篇（@D0 已自动静音旧风向待刷新）" : ""}</span>${esc(m.onstageDirection)}</div>`
          : ""
      }
      ${
        wave.nonSpoilerGuard
          ? `<div class="nde5-pressure-line" style="margin-top:6px;"><span class="nde5-kicker" style="display:block;margin-bottom:4px;">关系与分寸</span>${esc(wave.nonSpoilerGuard)}</div>`
          : ""
      }
      ${
        wave.worldGravity
          ? `<div class="nde5-pressure-line" style="margin-top:6px;"><span class="nde5-kicker" style="display:block;margin-bottom:4px;">规则与成长重力</span>${esc(wave.worldGravity)}</div>`
          : ""
      }
      ${
        activeSparks.length > 0
          ? `<div class="nde5-spark-list">${activeSparks
              .map((sp, idx) => {
                const isTrace = sp.sourceType === "trace";
                const isPicked =
                  !sp.blockedLeak &&
                  !keepBlankState.isKeepBlank &&
                  (pickedList.includes(sp.id) || autoFirstTurnIds.has(sp.id));
                const pickDisabled = this.orch.busyKind === "brain" || this.orch.busyKind === "sync";
                const statusTag = sp.blockedLeak
                  ? `<span class="nde5-tag-inline nde5-tag-danger">防漏挂起</span>`
                  : isTrace
                    ? `<span class="nde5-tag-inline">🍃 伏笔埋线</span>`
                    : `<span class="nde5-muted">可选切口</span>`;
                const isPrimary = isPicked || idx === 0;
                const pickBtnHtml = !sp.blockedLeak
                  ? `<button type="button" class="nde5-icon-btn${isPicked ? " is-active" : ""}" data-pick-spark-id="${escAttr(sp.id)}" ${pickDisabled ? "disabled" : ""} aria-pressed="${isPicked ? "true" : "false"}" aria-label="${isPicked ? "取消下轮预推" : "下轮预推至台前"} ${escAttr(sp.id)}" title="${isPicked ? "取消下轮预推" : "下轮预推至台前（仅生效一次）"}">${iconStageUp()}</button>`
                  : "";
                return `
                  <div class="nde5-spark-row${isPrimary ? "" : " nde5-spark-row-secondary"}">
                    <div class="nde5-spark-idx${isPrimary ? "" : " nde5-spark-idx-sub"}">${pad2(idx + 1)}</div>
                    <div style="min-width:0;">
                      <div class="nde5-row" style="gap:8px;margin-bottom:3px;">
                        ${isPicked ? `<span class="nde5-tag-inline">下轮预推</span>` : ""}
                        ${statusTag}
                        ${sp.trigger_hint ? `<span class="nde5-muted">${esc(sp.trigger_hint)}</span>` : ""}
                      </div>
                      ${
                        !sp.blockedLeak && this.orch.uiConfig.sparkInlineEdit
                          ? `<button type="button" class="nde5-spark-text nde5-spark-edit-btn" data-edit-spark-id="${escAttr(sp.id)}" data-edit-spark-field="onstage_spark">${esc(sp.onstage_spark)}</button>`
                          : `<div class="nde5-spark-text">${esc(sp.onstage_spark)}</div>`
                      }
                      ${
                        sp.characterStance
                          ? !sp.blockedLeak && this.orch.uiConfig.sparkInlineEdit
                            ? `<button type="button" class="nde5-spark-sub nde5-spark-edit-btn" data-edit-spark-id="${escAttr(sp.id)}" data-edit-spark-field="characterStance">姿态指向 · ${esc(sp.characterStance)}</button>`
                            : `<div class="nde5-spark-sub">姿态指向 · ${esc(sp.characterStance)}</div>`
                          : ""
                      }
                    </div>
                    <div class="nde5-spark-actions-col">
                      ${pickBtnHtml}
                      <button type="button" class="nde5-icon-btn" data-del-board-col="sparks" data-del-board-id="${escAttr(sp.id)}" aria-label="移除引子 ${escAttr(sp.id)}" title="移除该引子">${iconTrash()}</button>
                    </div>
                  </div>`;
              })
              .join("")}</div>`
          : `<div class="nde5-muted" style="line-height:1.75;">${
              this.orch.lastD0Text
                ? "当前台前仅维持柔和场域气压，或切换「原始文本」查看完整注入内容。"
                : "开卷解码完成后，此处将以零剧透方式呈现给正文模型的非强制现场切口与伏笔埋线；若搭档判定当前戏势正顺，亦会保持干净留白。"
            }</div>`
      }
    `;

    const rawD0Html = `<pre class="nde5-pre">${esc(
      this.orch.lastD0Text || "（当前尚未注入 @D0 文本；若本轮处于留白让戏态，则保持完全留白）"
    )}</pre>`;

    const directivesHtml =
      st.directives.length > 0
        ? st.directives
            .map(
              (d) => `
          <div class="nde5-dir-item">
            <button type="button" role="checkbox" aria-checked="${d.enabled ? "true" : "false"}" class="nde5-dir-check-btn" data-toggle-dir="${escAttr(d.id)}" aria-label="${d.enabled ? "停用愿望" : "启用愿望"}" title="${d.enabled ? "点击停用" : "点击启用"}">
              <span class="nde5-dir-box" aria-hidden="true">${d.enabled ? iconCheck(10) : ""}</span>
            </button>
            <button type="button" class="nde5-dir-text-btn ${d.enabled ? "" : "is-disabled"}" data-edit-dir="${escAttr(d.id)}" title="点击直接修改">${esc(d.text)}</button>
            <button type="button" class="nde5-icon-btn" data-del-dir="${escAttr(d.id)}" aria-label="删除愿望">${iconTrash()}</button>
          </div>`
            )
            .join("")
        : `<div class="nde5-muted">可写下偏好的叙事基调、节奏或禁区，下次大脑推演时优先遵从（编剧圆桌即时可见），不污染正文对话。</div>`;

    const latestFloor = Math.max(0, micro.lastSyncedFloor, m.lastBrainFloor);

    return `
      <section class="nde5-masthead">
        <div class="nde5-masthead-grid">
          <div class="nde5-masthead-main">
            <div class="nde5-kicker">第 ${wave.volumeNumber || 1} 卷 &nbsp;/&nbsp; ${esc(tideLabel)} &nbsp;/&nbsp; <span style="color:var(--nde5-accent);">${esc(d0RouteLabel)}</span></div>
            <h1 class="nde5-act-title">${esc(wave.volumeTitle || (m.initialized ? "未命名卷章" : "尚未开卷解码"))}</h1>
            <p class="nde5-act-pitch">${esc(
              m.directorPitch ||
                m.onstageDirection ||
                (m.initialized
                  ? wave.dramaticQuestion || "当前卷章已就绪，正随正文自然推进。"
                  : "空白或极简开局前 1–2 轮将自然留白等待正文生长，也可直接点击下方「立即开卷解码」。")
            )}</p>
          </div>
          <div class="nde5-folio-meta">
            <div class="nde5-folio-num">${pad2(wave.volumeNumber || 1)}</div>
            <div class="nde5-folio-stats">F${latestFloor} · 总编剧 ${st.usage.brainCalls} · 场记 ${st.usage.syncCalls}</div>
          </div>
        </div>

        <div data-slot="steer-area">
          ${this.renderSteerAreaInnerHtml(busy)}
        </div>
      </section>

      <div class="nde5-stage-split">
        <section class="nde5-stage-col">
          <div class="nde5-section-head">
            <h3 class="nde5-section-title">台前灵感 · 零剧透</h3>
            <div class="nde5-seg">
              <button type="button" class="nde5-seg-btn ${d0View === "readable" ? "nde5-seg-active" : ""}" data-d0-view="readable">可读视图</button>
              <button type="button" class="nde5-seg-btn ${d0View === "raw" ? "nde5-seg-active" : ""}" data-d0-view="raw">原始文本${this.orch.lastD0Text ? ` (${this.orch.lastD0Text.length})` : ""}</button>
            </div>
          </div>
          <div class="nde5-d0-ctrl-bar">
            <div class="nde5-d0-ctrl-meta">
              <span class="nde5-muted" style="font-size:11.5px;">侵入度</span>
              <span class="nde5-d0-ctrl-badge" title="${escAttr(d0PressureBadgeTitle)}">${esc(d0ModeBadgeText)}</span>
            </div>
            <div class="nde5-seg-track nde5-d0-seg">
              ${(["subtle", "auto", "guided", "assertive"] as const)
                .map(
                  (mode) =>
                    `<button type="button" class="nde5-seg-opt ${d0PressureMode === mode ? "nde5-seg-opt-active" : ""}" data-pick-d0-pressure="${mode}">${
                      mode === "subtle"
                        ? "克制"
                        : mode === "auto"
                          ? "自适应"
                          : mode === "guided"
                            ? "积极"
                            : "强推"
                    }</button>`
                )
                .join("")}
            </div>
            <button type="button" role="checkbox" aria-checked="${respectClimaxBlank ? "true" : "false"}" class="nde5-d0-check-btn ${respectClimaxBlank ? "is-checked" : ""}" data-toggle-climax-blank="1" title="高潮或亲密温存期间自动暂缓递卡，让位给角色互动">
              <span class="nde5-dir-box" aria-hidden="true">${respectClimaxBlank ? iconCheck(10) : ""}</span>
              <span>高潮/温存让戏</span>
            </button>
          </div>
          ${d0View === "readable" ? readableD0Html : rawD0Html}
        </section>

        <section class="nde5-stage-col">
          <div class="nde5-veil-section" data-slot="vault">
            ${this.renderVaultSectionInnerHtml()}
          </div>

          <div>
            <div class="nde5-section-head">
              <h3 class="nde5-section-title">场外愿望与禁令</h3>
              <span data-slot="dir-status" data-status-sig="${this.getDirectivesStatusSig()}">${this.renderDirectivesStatusHtml()}</span>
            </div>
            <div class="nde5-dir-input-row">
              <input id="nde5-dir-input" class="nde5-input-line" placeholder="写下一条希望后台遵从的节奏或偏好…" />
              <button type="button" class="nde5-dir-add-btn" data-act="add-directive" aria-label="添加到钉板" title="添加">${iconPlus()}</button>
            </div>
            <div>${directivesHtml}</div>
          </div>

          ${this.renderNarrativeProfileControl(busy)}
        </section>
      </div>
    `;
  }

  private renderNarrativeProfileControl(busy = false): string {
    const eff = this.orch.getEffectiveNarrativeProfile();
    const p = eff.profile;
    const isActive = hasActiveNarrativeModules(p);
    const fullSummary = formatNarrativeProfileSummary(p);
    const shortFocusLabels: Record<NarrativeFocusId, string> = {
      intimacy: "暧昧亲密",
      social_depth: "组织人情",
      scheme_tactics: "权谋智斗",
      mystery_loop: "悬疑回环",
    };
    const compactSummary = (() => {
      if (!isActive) return "跟随原卡";
      const parts: string[] = [];
      if (p.tone !== "auto") parts.push(NARRATIVE_TONE_LABELS[p.tone]);
      if (p.focuses.length === 1) {
        parts.push(shortFocusLabels[p.focuses[0]]);
      } else if (p.focuses.length > 1) {
        parts.push(`${p.focuses.length} 项加强`);
      }
      if (p.customNote) parts.push("含附注");
      return parts.join(" · ");
    })();

    const toneIds: NarrativeToneId[] = [
      "auto",
      "light_humor",
      "slow_healing",
      "grounded_deep",
      "dark_pressure",
    ];
    const focusIds: NarrativeFocusId[] = [
      "intimacy",
      "social_depth",
      "scheme_tactics",
      "mystery_loop",
    ];

    const bodyHtml = `
      <div>
        <div class="nde5-nar-group-label">故事基调</div>
        <div class="nde5-seg-track nde5-nar-seg">
          ${toneIds
            .map(
              (tid) =>
                `<button type="button" class="nde5-seg-opt${tid === "dark_pressure" ? " is-dark" : ""}${p.tone === tid ? " nde5-seg-opt-active" : ""}" data-pick-nar-tone="${tid}">${esc(NARRATIVE_TONE_LABELS[tid])}</button>`
            )
            .join("")}
        </div>
      </div>
      ${
        p.tone === "dark_pressure"
          ? `<div class="nde5-nar-warn">深水区模式：解锁高张力压迫、越界博弈与心理反噬。</div>`
          : ""
      }
      <div>
        <div class="nde5-nar-group-label">重点加强</div>
        <div class="nde5-nar-focus-grid">
          ${focusIds
            .map((fid) => {
              const checked = p.focuses.includes(fid);
              return `<button type="button" role="checkbox" aria-checked="${checked ? "true" : "false"}" class="nde5-choice-btn nde5-nar-focus-btn${checked ? " nde5-choice-active" : ""}" data-toggle-nar-focus="${fid}"><span class="nde5-nar-focus-label">${esc(NARRATIVE_FOCUS_LABELS[fid])}</span><span class="nde5-dir-box" aria-hidden="true">${checked ? iconCheck(10) : ""}</span></button>`;
            })
            .join("")}
        </div>
      </div>
      <div>
        <div class="nde5-nar-group-label">风味附注</div>
        <input type="text" class="nde5-input nde5-nar-note-input" maxlength="300" data-nar-note="chat" value="${escAttr(p.customNote || "")}" placeholder="如：少苦大仇深、多带点市井冷幽默…" />
      </div>
      <div class="nde5-nar-actions">
        ${
          isActive
            ? `<button type="button" class="nde5-btn" style="padding:4px 10px;min-height:0;font-size:11.5px;" data-reset-chat-nar="1">恢复默认</button>`
            : ""
        }
        <button type="button" class="nde5-btn" style="padding:4px 10px;min-height:0;font-size:11.5px;" data-replan-chat-nar="1" ${busy ? "disabled" : ""}>立即推演</button>
      </div>
    `;

    return `
      <div class="nde5-nar-section">
        <button type="button" class="nde5-nar-head" data-toggle-nar-panel="1" aria-expanded="${this.narrativeEditorOpen ? "true" : "false"}">
          <span class="nde5-section-title" style="margin:0;flex-shrink:0;">叙事基调与重点加强</span>
          <span class="nde5-nar-head-right">
            <span class="nde5-nar-summary${isActive ? " is-active" : ""}" title="${escAttr(fullSummary)}">${esc(compactSummary)}</span>
            <span class="nde5-nar-toggle">${this.narrativeEditorOpen ? "收起 ▴" : "调整 ▾"}</span>
          </span>
        </button>
        ${this.narrativeEditorOpen ? `<div class="nde5-nar-body">${bodyHtml}</div>` : ""}
      </div>
    `;
  }

  private renderContextBudgetMeter(budget: number): string {
    const breakdown = buildContextTokenBreakdown(this.orch.lastContextSnapshot, budget);
    const measuring = this.orch.measuringContext;
    const segColorVar: Record<string, string> = {
      worldbook: "var(--nde5-seg-wb)",
      story: "var(--nde5-seg-story)",
      memory: "var(--nde5-seg-mem)",
      charCard: "var(--nde5-seg-char)",
      framework: "var(--nde5-seg-fw)",
    };

    const pinnedSeg = this.selectedMeterSeg
      ? breakdown.segments.find((s) => s.key === this.selectedMeterSeg) || null
      : null;

    const readPreviewTriggerHtml = `
      <div class="nde5-read-toggle-row" data-read-preview-root>
        <button type="button" class="nde5-read-toggle-btn" data-act="toggle-read-preview" aria-expanded="${this.readPreviewOpen}">
          <span>查看 NDE 读取的内容</span>
          <span class="nde5-muted" style="font-size:11px;">${this.readPreviewOpen ? "收起 ▴" : "展开 ›"}</span>
        </button>
      </div>
      ${this.readPreviewOpen ? this.renderReadContentPreviewDrawer() : ""}
    `;

    if (breakdown.status === "empty") {
      return `
        <div class="nde5-meter" data-meter-root>
          <div class="nde5-meter-head">
            <div class="nde5-meter-summary">
              <span class="nde5-meter-label" style="color:var(--nde5-ink-2);font-weight:500;">尚未测算当前对话占用</span>
            </div>
            <button type="button" class="nde5-meter-btn ${measuring ? "is-spinning" : ""}" data-act="measure-context-budget" ${measuring ? "disabled" : ""}>
              ${iconMeterRefresh()}
              <span>${measuring ? "测算中…" : "测算当前对话"}</span>
            </button>
          </div>
          <div class="nde5-meter-track" role="img" aria-label="尚未测算上下文占用"></div>
          <div class="nde5-meter-empty-note">总编剧首次推演后会自动记录实测分项；点右上角「测算当前对话」可按当前世界书与正文立即估算，零写入、不消耗 API。</div>
          ${readPreviewTriggerHtml}
        </div>
      `;
    }

    const pctCls =
      breakdown.status === "overflow"
        ? "is-overflow"
        : breakdown.status === "tight"
          ? "is-tight"
          : "";
    const pctTag =
      breakdown.status === "overflow"
        ? " · 有截断"
        : breakdown.status === "tight"
          ? " · 偏满"
          : "";

    const defaultFootCls =
      breakdown.status === "overflow"
        ? "is-overflow"
        : breakdown.status === "tight"
          ? "is-tight"
          : "";

    const defaultFootHtml = breakdown.advisoryText
      ? `<span><strong>${breakdown.status === "overflow" ? "触及上限：" : "余量提醒："}</strong>${esc(breakdown.advisoryText)}</span>${
          breakdown.status === "overflow" && breakdown.suggestedBudget
            ? `<button type="button" class="nde5-meter-upgrade" data-pick-budget="${breakdown.suggestedBudget}">切到 ${formatCompactTokenCount(breakdown.suggestedBudget)}</button>`
            : ""
        }`
      : `<span>基于 F${breakdown.measuredAtFloor} 最近收割估算（约 1.45 字 ≈ 1 tok）· 世界书余量会自动流回近轮正文</span>`;

    const activeFootHtml = pinnedSeg
      ? `<span><strong>${esc(pinnedSeg.label)}</strong> · 约 ${formatCompactTokenCount(pinnedSeg.tokens)}（占预算 ${Math.max(1, Math.round(pinnedSeg.shareOfBudgetPct))}%）· ${esc(pinnedSeg.detail)}</span>`
      : defaultFootHtml;

    const footCls = pinnedSeg ? "" : defaultFootCls;

    return `
      <div class="nde5-meter" data-meter-root>
        <div class="nde5-meter-head">
          <div class="nde5-meter-summary">
            <span class="nde5-meter-label">预计占用</span>
            <span class="nde5-meter-used">~${formatCompactTokenCount(breakdown.usedTokens)}</span>
            <span class="nde5-meter-cap">/ ${formatCompactTokenCount(breakdown.budgetTokens)}</span>
            <span class="nde5-meter-sep" aria-hidden="true">·</span>
            <span class="nde5-meter-pct ${pctCls}">${breakdown.usagePct}%${pctTag}</span>
          </div>
          <button type="button" class="nde5-meter-btn ${measuring ? "is-spinning" : ""}" data-act="measure-context-budget" ${measuring ? "disabled" : ""}>
            ${iconMeterRefresh()}
            <span>${measuring ? "测算中…" : "重测"}</span>
          </button>
        </div>
        <div class="nde5-meter-track" role="img" aria-label="上下文预计占用 ${breakdown.usagePct}%，约 ${formatCompactTokenCount(breakdown.usedTokens)} / ${formatCompactTokenCount(breakdown.budgetTokens)}">
          ${breakdown.segments
            .map((seg) => {
              const widthPct = Math.max(seg.shareOfBudgetPct, 1.2).toFixed(2);
              const dimCls = pinnedSeg && pinnedSeg.key !== seg.key ? "is-dim" : "";
              const detailText = `${seg.label} · 约 ${formatCompactTokenCount(seg.tokens)}（占预算 ${Math.max(1, Math.round(seg.shareOfBudgetPct))}%）· ${seg.detail}`;
              return `<button type="button" class="nde5-meter-seg ${dimCls}" data-meter-seg="${seg.key}" data-meter-detail="${escAttr(detailText)}" style="width:${widthPct}%;background:${segColorVar[seg.key] || "var(--nde5-muted)"};" aria-label="${escAttr(detailText)}" title="${escAttr(detailText)}"></button>`;
            })
            .join("")}
        </div>
        <div class="nde5-meter-legend">
          ${breakdown.segments
            .map((seg) => {
              const dimCls = pinnedSeg && pinnedSeg.key !== seg.key ? "is-dim" : "";
              const actCls = pinnedSeg && pinnedSeg.key === seg.key ? "is-active" : "";
              const detailText = `${seg.label} · 约 ${formatCompactTokenCount(seg.tokens)}（占预算 ${Math.max(1, Math.round(seg.shareOfBudgetPct))}%）· ${seg.detail}`;
              return `<button type="button" class="nde5-meter-leg-item ${dimCls} ${actCls}" data-meter-seg="${seg.key}" data-meter-detail="${escAttr(detailText)}"><span class="nde5-meter-swatch" style="background:${segColorVar[seg.key] || "var(--nde5-muted)"};" aria-hidden="true"></span><span class="nde5-meter-leg-name">${esc(seg.label)}</span><span class="nde5-meter-leg-val">${formatCompactTokenCount(seg.tokens)}</span></button>`;
            })
            .join("")}
        </div>
        <div class="nde5-meter-foot ${footCls}" data-meter-foot data-default-cls="nde5-meter-foot ${defaultFootCls}">${activeFootHtml}</div>
        <template data-meter-default-foot>${defaultFootHtml}</template>
        ${readPreviewTriggerHtml}
      </div>
    `;
  }

  private renderReadContentPreviewDrawer(): string {
    const preview =
      typeof this.orch.getReadContentPreview === "function"
        ? this.orch.getReadContentPreview()
        : {
            generatedAt: Date.now(),
            budgetTokens: this.orch.apiSettings.brainContextTokenBudget || 100_000,
            recentTurns: [],
            worldbookEntries: [],
            worldbookTotalCount: 0,
            externalMemorySummary: "",
            externalMemoryChars: 0,
          };

    const tab = this.readPreviewTab;
    const defaultExpanded =
      this.readPreviewExpandedFloor !== null &&
      preview.recentTurns.some((t) => t.floor === this.readPreviewExpandedFloor)
        ? this.readPreviewExpandedFloor
        : preview.recentTurns[0]?.floor ?? null;

    let bodyHtml = "";
    if (tab === "turns") {
      if (preview.recentTurns.length === 0) {
        bodyHtml = `<div class="nde5-read-empty">当前对话尚无可预览的近轮消息。</div>`;
      } else {
        bodyHtml = `
          <div class="nde5-read-note">纯文本展示清洗结果（不渲染预设 HTML），方便核对正文是否被误删、思考链或选项是否混入；最终发往场记/总编剧时还会再按各自预算拼装。</div>
          <div class="nde5-read-list">
            ${preview.recentTurns
              .map((turn) => {
                const isOpen = defaultExpanded === turn.floor;
                const mode = this.readPreviewFloorMode.get(turn.floor) || "read";
                const roleText = turn.role === "user" ? "玩家输入" : "角色回复";
                const statusBadge = turn.isApiErrorPlaceholder
                  ? `<span style="color:var(--nde5-danger);">报错占位</span>`
                  : turn.wasTruncated
                    ? `<span style="color:var(--nde5-accent);">已裁剪</span>`
                    : "";
                const shownText =
                  mode === "raw"
                    ? turn.rawText + (turn.rawTrimmed ? "\n\n…（原始消息较长，预览仅截取前 12,000 字）" : "")
                    : turn.readText || "（清洗后为空）";
                const filterSummary =
                  turn.filteredLabels.length > 0
                    ? `已过滤：${turn.filteredLabels.join(" · ")}`
                    : "未触发额外标签剥离";
                return `
                  <div class="nde5-read-item" data-read-floor="${turn.floor}">
                    <button type="button" class="nde5-read-item-head" data-read-toggle-floor="${turn.floor}" aria-expanded="${isOpen}">
                      <span class="nde5-read-item-title">F${turn.floor} · ${roleText}</span>
                      <span class="nde5-read-item-meta">
                        <span>原始 ${turn.rawLength.toLocaleString()} 字 → 读取 ${turn.readLength.toLocaleString()} 字</span>
                        ${statusBadge}
                        <span>${isOpen ? "▾" : "›"}</span>
                      </span>
                    </button>
                    ${
                      isOpen
                        ? `
                          <div class="nde5-read-item-body">
                            <div class="nde5-read-mode-bar">
                              <div class="nde5-read-tabs" role="tablist">
                                <button type="button" class="nde5-read-tab ${mode === "read" ? "is-active" : ""}" data-read-floor-mode="${turn.floor}:read">读取结果</button>
                                <button type="button" class="nde5-read-tab ${mode === "raw" ? "is-active" : ""}" data-read-floor-mode="${turn.floor}:raw">原始消息</button>
                              </div>
                              <button type="button" class="nde5-link-accent" data-act="focus-filter-rules">调整过滤规则</button>
                            </div>
                            <pre class="nde5-read-pre">${esc(shownText)}</pre>
                            <div class="nde5-read-filter-row">
                              <span>${esc(filterSummary)}</span>
                            </div>
                          </div>
                        `
                        : ""
                    }
                  </div>
                `;
              })
              .join("")}
          </div>
        `;
      }
    } else if (tab === "worldbook") {
      if (preview.worldbookEntries.length === 0) {
        bodyHtml = `<div class="nde5-read-empty">暂无世界书读取缓存（展开预览不会触发世界书重扫）。点上方「测算当前对话」或运行一次总编剧后即可在此查看已激活条目摘要。</div>`;
      } else {
        bodyHtml = `
          <div class="nde5-read-note">仅读取最近一次测算/推演缓存的已激活世界书条目（共 ${preview.worldbookTotalCount} 条，此处展示前 ${preview.worldbookEntries.length} 条摘要，零额外扫描）。</div>
          <div class="nde5-read-list">
            ${preview.worldbookEntries
              .map(
                (wb) => `
                  <div class="nde5-read-item">
                    <div class="nde5-read-item-head" style="cursor:default;">
                      <span class="nde5-read-item-title">${esc(wb.title)}</span>
                      <span class="nde5-read-item-meta">${wb.chars.toLocaleString()} 字</span>
                    </div>
                    <div class="nde5-read-item-body" style="padding-top:6px;">
                      <pre class="nde5-read-pre" style="max-height:110px;">${esc(wb.preview)}</pre>
                    </div>
                  </div>
                `
              )
              .join("")}
          </div>
        `;
      }
    } else {
      bodyHtml = preview.externalMemorySummary
        ? `
          <div class="nde5-read-note">仅读取最近一次测算/推演缓存的外部记忆摘要（约 ${preview.externalMemoryChars.toLocaleString()} 字，零额外扫描）。</div>
          <pre class="nde5-read-pre">${esc(preview.externalMemorySummary)}</pre>
        `
        : `<div class="nde5-read-empty">当前未探测到已缓存的外部记忆摘要（点上方「测算当前对话」后若已安装外部记忆插件将显示摘要）。</div>`;
    }

    return `
      <div class="nde5-read-drawer" data-read-preview-drawer>
        <div class="nde5-read-head">
          <div class="nde5-read-tabs" role="tablist" aria-label="NDE 读取内容分类">
            <button type="button" class="nde5-read-tab ${tab === "turns" ? "is-active" : ""}" data-read-tab="turns">近轮正文 (${preview.recentTurns.length})</button>
            <button type="button" class="nde5-read-tab ${tab === "worldbook" ? "is-active" : ""}" data-read-tab="worldbook">世界书${preview.worldbookTotalCount > 0 ? ` (${preview.worldbookTotalCount})` : ""}</button>
            <button type="button" class="nde5-read-tab ${tab === "memory" ? "is-active" : ""}" data-read-tab="memory">外部记忆</button>
          </div>
          <button type="button" class="nde5-meter-btn" data-act="refresh-read-preview">按当前规则刷新</button>
        </div>
        ${bodyHtml}
      </div>
    `;
  }

  private renderSteerAreaInnerHtml(busy: boolean): string {
    const m = this.orch.state.macro;
    return `
      <div class="nde5-masthead-actions">
        ${
          !m.initialized
            ? `<button type="button" class="nde5-btn nde5-btn-primary" data-act="brain-init" ${busy ? "disabled" : ""}>立即开卷解码</button>`
            : ""
        }
        <button type="button" class="nde5-btn nde5-btn-text" data-act="toggle-steer" aria-expanded="${this.steerOpen}" style="padding-left:0;">
          ${iconSliders()}
          <span>微调风向或打回重编</span>
          ${iconChevron(this.steerOpen)}
        </button>
      </div>

      ${
        this.steerOpen
          ? `
        <div class="nde5-steer-drawer">
          <div class="nde5-steer-chips">
            ${QUICK_STEERS.map(
              (cap) =>
                `<button type="button" class="nde5-steer-btn" data-reject-capsule="${escAttr(cap)}" ${busy ? "disabled" : ""}>${esc(cap)}</button>`
            ).join("")}
          </div>
          <div class="nde5-steer-input-row">
            <input id="nde5-reject-input" class="nde5-input" style="flex:1;min-width:0;" placeholder="一句自然语言说明想要的风向变化（将记录至废案禁区并另起炉灶）…" />
            <button type="button" class="nde5-btn nde5-btn-danger" data-act="reject-replan" ${busy ? "disabled" : ""}>打回重编</button>
          </div>
        </div>`
          : ""
      }
    `;
  }

  private renderVaultSectionInnerHtml(): string {
    const m = this.orch.state.macro;
    const micro = this.orch.state.micro;
    const hasVault = Boolean((m.backstageVault || "").trim());
    const vaultDisplayText = hasVault
      ? m.backstageVault
      : this.vaultOpen
        ? "（暂无后台底牌记录）"
        : "暗线底牌与远期后手仅存后台，永远与台前 @D0 物理隔离，防止剧透或角色提前抢答。";
    return `
      <div class="nde5-section-head">
        <h3 class="nde5-section-title">幕后底牌与手记</h3>
        <div class="nde5-vault-head-action">
          <button type="button" class="nde5-btn nde5-btn-text ${this.vaultOpen ? "" : "nde5-hidden"}" data-act="toggle-vault" data-vault-hide-btn>${iconEye(true)}<span>遮蔽</span></button>
          <span class="nde5-muted ${this.vaultOpen ? "nde5-hidden" : ""}" data-vault-iso-tag>物理隔离</span>
        </div>
      </div>

      <div class="nde5-veil-box ${this.vaultOpen ? "nde5-veil-lifted" : ""}" data-vault-box>
        <div class="nde5-veil-content" data-vault-content ${this.vaultOpen ? "" : 'aria-hidden="true"'}>
          <p class="nde5-vault-text" data-vault-main-text data-has-vault="${hasVault ? "1" : "0"}">${esc(vaultDisplayText)}</p>
          ${
            micro.partnerFieldNote
              ? `<div class="nde5-muted">场记最新摘记 · ${esc(micro.partnerFieldNote)}</div>`
              : ""
          }
          ${
            (micro.improvSeeds || []).length > 0
              ? `<div class="nde5-muted">即兴新苗头 · ${esc(
                  micro.improvSeeds
                    .slice(-4)
                    .map((s) => `F${s.floor} ${s.detail}`)
                    .join(" / ")
                )}</div>`
              : ""
          }
          ${
            (m.rejectedDrafts || []).length > 0
              ? `<div class="nde5-muted">废案避让记录 · ${esc(
                  m.rejectedDrafts.map((r) => `F${r.floor}「${r.reason}」`).join("；")
                )}</div>`
              : ""
          }
          ${
            m.latestBrainNotes
              ? `<details style="margin-top:4px;"><summary class="nde5-muted" style="cursor:pointer;">展开总编剧完整手记</summary><pre class="nde5-pre" style="margin-top:8px;">${esc(m.latestBrainNotes)}</pre></details>`
              : ""
          }
        </div>
        <div class="nde5-veil-curtain" data-vault-curtain ${this.vaultOpen ? 'aria-hidden="true"' : ""}>
          <button type="button" class="nde5-btn" data-act="toggle-vault" data-vault-open-btn ${this.vaultOpen ? 'tabindex="-1"' : ""}>${iconEye(false)}<span>揭开幕后底牌</span></button>
          <span class="nde5-muted" style="font-size:11px;">仅限玩家审阅，永不注入正文</span>
        </div>
      </div>
    `;
  }

  private renderTensionSvg(): string {
    const history = this.orch.state.micro.tensionHistory || [];
    if (history.length === 0) {
      return `<div class="nde5-wave-card"><div class="nde5-muted" style="padding:4px 0;line-height:1.7;">尚无张力采样。开卷解码后记录基准点，随后每轮场记核销将连续绘制近期张力走势。</div></div>`;
    }
    const pts = history.slice(-10);
    const w = 600;
    const padX = 16;
    const step = pts.length > 1 ? (w - padX * 2) / (pts.length - 1) : 0;
    const coords = pts.map((p, i) => {
      const x = pts.length === 1 ? padX + 42 : padX + i * step;
      const y = p.level === "peak" ? 10 : p.level === "friction" ? 30 : 50;
      return { x, y, floor: p.floor, level: p.level };
    });
    const pathD =
      coords.length > 1
        ? coords.map((c, i) => `${i === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(" ")
        : `M ${padX} ${coords[0].y.toFixed(1)} L ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
    const dots = coords
      .map((c) => {
        const leftPct = ((c.x / w) * 100).toFixed(3);
        const topPct = ((c.y / 60) * 100).toFixed(3);
        const peakCls = c.level === "peak" ? " nde5-wave-dot-peak" : "";
        return `<span class="nde5-wave-dot${peakCls}" style="left:${leftPct}%;top:${topPct}%;" title="F${c.floor} · ${TENSION_LABEL[c.level]}"></span>`;
      })
      .join("");
    const labels = coords
      .map(
        (c) =>
          `<span class="nde5-muted" style="font-size:10.5px;">F${c.floor} ${TENSION_LABEL[c.level]}</span>`
      )
      .join("");

    return `
      <div class="nde5-wave-card">
        <div class="nde5-wave-wrap" aria-label="近期张力走势">
          <svg class="nde5-wave-svg" viewBox="0 0 ${w} 60" preserveAspectRatio="none" aria-hidden="true">
            <line x1="0" y1="10" x2="${w}" y2="10" stroke="var(--nde5-hairline)" stroke-dasharray="2 4" vector-effect="non-scaling-stroke"/>
            <line x1="0" y1="30" x2="${w}" y2="30" stroke="var(--nde5-hairline)" stroke-dasharray="2 4" vector-effect="non-scaling-stroke"/>
            <line x1="0" y1="50" x2="${w}" y2="50" stroke="var(--nde5-hairline)" stroke-dasharray="2 4" vector-effect="non-scaling-stroke"/>
            <path d="${pathD}" fill="none" stroke="var(--nde5-accent)" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
          </svg>
          ${dots}
        </div>
        <div class="nde5-row" style="gap:6px 14px;margin-top:10px;">
          ${labels}
          ${pts.length === 1 ? `<span class="nde5-muted" style="font-size:10.5px;">· 下一轮场记核销后连成走势曲线</span>` : ""}
        </div>
      </div>
    `;
  }

  private renderBoardTab(): string {
    const m = this.orch.state.macro;
    const micro = this.orch.state.micro;

    const factsHtml =
      (micro.recentFacts || []).length > 0
        ? micro.recentFacts
            .slice(-8)
            .reverse()
            .map((f) => {
              const badges: string[] = [];
              if (f.epistemicType && f.epistemicType !== "fact") {
                badges.push(EPISTEMIC_SHORT_BADGE[f.epistemicType] || f.epistemicType);
              }
              if (f.certainty === "uncertain") {
                badges.push("待复核");
              }
              const badgeHtml = badges.length
                ? `<span class="nde5-tag-inline" style="margin-right:4px;">${esc(badges.join("·"))}</span>`
                : "";
              const metaParts: string[] = [];
              if (f.involvedEntities && f.involvedEntities.length > 0) {
                metaParts.push(`涉及：${f.involvedEntities.join("、")}`);
              }
              if (f.holders && f.holders.length > 0) {
                metaParts.push(`知情：${f.holders.join("、")}`);
              }
              const metaHtml =
                metaParts.length > 0
                  ? `<div class="nde5-muted" style="font-size:11px;margin-top:2px;">${esc(metaParts.join(" ｜ "))}</div>`
                  : "";
              return `
            <div class="nde5-ledger-row">
              <div style="display:flex;align-items:baseline;gap:6px;flex-wrap:wrap;">
                <span class="nde5-kicker" style="color:var(--nde5-accent);">F${f.floor}</span>
                ${badgeHtml}<span class="nde5-ledger-body">${esc(f.fact)}</span>
              </div>
              ${metaHtml}
            </div>`;
            })
            .join("")
        : `<div class="nde5-muted">暂无既成事实记录。</div>`;

    const improvHtml =
      (micro.improvSeeds || []).length > 0
        ? micro.improvSeeds
            .slice(-8)
            .reverse()
            .map(
              (s) => `
            <div class="nde5-ledger-row">
              <span class="nde5-kicker" style="color:var(--nde5-accent);">F${s.floor}</span>
              <span class="nde5-ledger-body">${esc(s.detail)}</span>
            </div>`
            )
            .join("")
        : `<div class="nde5-muted">尚未捕捉到可回响的即兴新苗头。</div>`;

    const boardKeepBlankState = getKeepBlankState(this.orch.state, {
      d0RespectClimaxBlank: this.orch.apiSettings.d0RespectClimaxBlank,
    });
    const boardPressureMode = this.orch.getEffectiveD0PressureMode().mode;
    const boardDecelASuppressed =
      !boardKeepBlankState.isDirectiveFreezeBlank &&
      isDecelerateASuppressedByAssertive(this.orch.state, boardPressureMode);
    const boardActiveDecelerate =
      !boardKeepBlankState.isDirectiveFreezeBlank &&
      micro.nextD0Action === "decelerate" &&
      !boardDecelASuppressed;
    const boardPickedIds =
      Array.isArray(micro.nextD0PickIds) && micro.nextD0PickIds.length > 0
        ? micro.nextD0PickIds
        : micro.nextD0PickId
          ? [micro.nextD0PickId]
          : [];
    const boardAutoFirstTurnIds = new Set(
      boardPickedIds.length === 0 &&
        !boardActiveDecelerate &&
        !boardKeepBlankState.isKeepBlank &&
        ((micro.turnsSinceBrain || 0) === 0 ||
          boardKeepBlankState.isClimaxBlank ||
          boardDecelASuppressed)
        ? selectDefaultFirstTurnSparks(this.orch.state).map((s) => s.id)
        : []
    );

    const sparksHtml =
      m.sparks.length > 0
        ? `<div class="nde5-spark-cards${m.sparks.length === 1 ? " nde5-spark-cards-single" : ""}">${m.sparks
            .map((sp) => {
              const tags: string[] = [];
              let dim = false;
              const isPicked =
                sp.status === "available" &&
                !sp.blockedLeak &&
                !boardActiveDecelerate &&
                !boardKeepBlankState.isKeepBlank &&
                (boardPickedIds.includes(sp.id) || boardAutoFirstTurnIds.has(sp.id));
              const pickDisabled = this.orch.busyKind === "brain" || this.orch.busyKind === "sync";
              if (isPicked) {
                tags.push("下轮预推");
              }
              if (sp.sourceType === "trace") {
                tags.push("🍃 伏笔埋线");
              }
              if (sp.funnelLayer) {
                tags.push(sp.funnelLayer);
              }
              if (sp.isSafeExit) {
                tags.push("退路");
              }
              if (
                sp.status === "available" &&
                !sp.blockedLeak &&
                !isSparkPrerequisiteMet(sp, m.sparks)
              ) {
                tags.push("待前置解锁");
              }
              if (sp.status === "consumed") {
                tags.push(sp.sourceType === "trace" ? "已埋入正文" : "已核销");
                dim = true;
              } else if (sp.status === "expired") {
                tags.push("⏰ 已过窗");
                dim = true;
              } else if (sp.engagement === "cold" || sp.status === "cold") {
                tags.push("已沉寂");
                dim = true;
              } else if (sp.status === "available" && sp.sourceType !== "trace") {
                tags.push("候选切口");
              }
              if (sp.blockedLeak) tags.push("防漏挂起");
              const statusHtml = tags.length
                ? `<span class="nde5-tag-inline ${sp.blockedLeak ? "nde5-tag-danger" : ""}">${esc(tags.join(" · "))}</span>`
                : `<span class="nde5-muted">待触碰</span>`;
              const pickBtnHtml =
                sp.status === "available" && !sp.blockedLeak
                  ? `<button type="button" class="nde5-icon-btn${isPicked ? " is-active" : ""}" data-pick-spark-id="${escAttr(sp.id)}" ${pickDisabled ? "disabled" : ""} aria-pressed="${isPicked ? "true" : "false"}" aria-label="${isPicked ? "取消下轮预推" : "下轮预推至台前"} ${escAttr(sp.id)}" title="${isPicked ? "取消下轮预推" : "下轮预推至台前（仅生效一次）"}">${iconStageUp()}</button>`
                  : "";
              return `
            <div class="nde5-spark-card${dim ? " nde5-spark-card-dim" : ""}">
              <div class="nde5-ledger-head">
                <div class="nde5-row" style="gap:8px;min-width:0;">
                  <span class="nde5-mono" style="font-size:11.5px;color:var(--nde5-muted);">${esc(sp.id)}</span>
                  ${statusHtml}
                </div>
                <div class="nde5-spark-actions-row">
                  ${pickBtnHtml}
                  <button type="button" class="nde5-icon-btn" data-del-board-col="sparks" data-del-board-id="${escAttr(sp.id)}" aria-label="删除引子">${iconTrash()}</button>
                </div>
              </div>
              ${
                sp.status === "available" && !sp.blockedLeak && this.orch.uiConfig.sparkInlineEdit
                  ? `<button type="button" class="nde5-board-spark-body nde5-spark-edit-btn" data-edit-spark-id="${escAttr(sp.id)}" data-edit-spark-field="onstage_spark">${esc(sp.onstage_spark)}</button>`
                  : `<div class="nde5-board-spark-body">${esc(sp.onstage_spark)}</div>`
              }
              ${
                sp.characterStance
                  ? sp.status === "available" && !sp.blockedLeak && this.orch.uiConfig.sparkInlineEdit
                    ? `<button type="button" class="nde5-muted nde5-spark-edit-btn" style="line-height:1.55;" data-edit-spark-id="${escAttr(sp.id)}" data-edit-spark-field="characterStance">姿态指向 · ${esc(sp.characterStance)}</button>`
                    : `<div class="nde5-muted" style="line-height:1.55;">姿态指向 · ${esc(sp.characterStance)}</div>`
                  : ""
              }
              <div class="nde5-muted" style="font-size:11px;margin-top:auto;padding-top:2px;">${esc(sp.trigger_hint || "随时自然融入")} · 已曝光 ${sp.shownCount} 轮</div>
            </div>`;
            })
            .join("")}</div>`
        : `<div class="nde5-muted">当前切口卡盒为空。</div>`;

    const coldHtml =
      m.coldMilestones.length > 0
        ? m.coldMilestones
            .map(
              (ms) => `
            <div class="nde5-ledger-row">
              <div class="nde5-ledger-head">
                <span class="nde5-kicker" style="color:var(--nde5-accent);">第 ${ms.volume} 卷 · F${ms.floor}</span>
                <button type="button" class="nde5-icon-btn" data-del-board-col="coldMilestones" data-del-board-id="${escAttr(ms.id)}" aria-label="删除锚点">${iconTrash()}</button>
              </div>
              <div class="nde5-ledger-body">${esc(ms.inscription)}</div>
            </div>`
            )
            .join("")
        : `<div class="nde5-muted">重大转折发生后，此处将镌刻跨百轮常驻的永久锚点。</div>`;

    const liveClocks = (m.clocks || []).filter((c) => c.status !== "resolved");
    const activeRelNotes = (m.relationNotes || []).filter((n) => n.status === "active");
    const dormantFactsList = Array.isArray(m.dormantFacts) ? m.dormantFacts : [];

    const v531LiveLedgerHtml =
      liveClocks.length > 0 || activeRelNotes.length > 0
        ? `
      <div class="nde5-board-grid">
        ${
          liveClocks.length > 0
            ? `
        <div class="nde5-board-cell">
          <div class="nde5-section-head">
            <h3 class="nde5-section-title">态势时钟</h3>
            <span class="nde5-muted">${liveClocks.length} 条</span>
          </div>
          ${liveClocks
            .map(
              (c) => `
            <div class="nde5-ledger-row">
              <div class="nde5-ledger-head">
                <div class="nde5-row" style="gap:6px;min-width:0;">
                  <span style="font-weight:500;">${esc(c.title)}</span>
                  <span class="nde5-tag-inline">${esc(`${c.progress}/${c.maxSteps} · ${CLOCK_STATUS_LABELS[c.status] || c.status}`)}</span>
                </div>
                <button type="button" class="nde5-icon-btn" data-del-board-col="clocks" data-del-board-id="${escAttr(c.id)}" aria-label="删除时钟">${iconTrash()}</button>
              </div>
              <div class="nde5-muted">${esc(c.onstage_sign || c.trigger_hint || "后台持续演进中")}</div>
            </div>`
            )
            .join("")}
        </div>`
            : ""
        }
        ${
          activeRelNotes.length > 0
            ? `
        <div class="nde5-board-cell">
          <div class="nde5-section-head">
            <h3 class="nde5-section-title">人物权限与分寸备注</h3>
            <span class="nde5-muted">${activeRelNotes.length} 条</span>
          </div>
          ${activeRelNotes
            .slice(-6)
            .reverse()
            .map(
              (n) => `
            <div class="nde5-ledger-row">
              <div class="nde5-ledger-head">
                <span style="font-weight:500;">${esc(n.subject)}</span>
                <span class="nde5-muted" style="font-size:11px;">F${n.floor}</span>
              </div>
              <div class="nde5-ledger-body">${esc(n.note)}</div>
            </div>`
            )
            .join("")}
        </div>`
            : ""
        }
      </div>`
        : "";

    const dormantVaultHtml =
      dormantFactsList.length > 0
        ? `
      <details class="nde5-adv-details" style="margin-top:10px;">
        <summary class="nde5-adv-summary">
          <span>休眠事实冷库（无损长期归档）</span>
          <span class="nde5-muted">${dormantFactsList.length} 条 · 按人物/关键词自动召回</span>
        </summary>
        <div class="nde5-adv-body">
          ${dormantFactsList
            .slice(-12)
            .reverse()
            .map(
              (df) => `
            <div class="nde5-ledger-row">
              <span class="nde5-kicker" style="color:var(--nde5-muted);">F${df.floor}${df.epistemicType && df.epistemicType !== "fact" ? ` · ${esc(EPISTEMIC_SHORT_BADGE[df.epistemicType])}` : ""}</span>
              <span class="nde5-ledger-body">${esc(df.fact)}</span>
            </div>`
            )
            .join("")}
        </div>
      </details>`
        : "";

    const hasLegacyStructured =
      m.threads.length > 0 ||
      m.characterArcs.length > 0 ||
      m.seeds.length > 0;

    const legacyStructuredHtml = hasLegacyStructured
      ? `
      <div class="nde5-board-grid">
        <div class="nde5-board-cell">
          <div class="nde5-section-head"><h3 class="nde5-section-title">故事线</h3></div>
          ${
            m.threads.length > 0
              ? m.threads
                  .map(
                    (t) => `
                <div class="nde5-ledger-row">
                  <div class="nde5-ledger-head">
                    <span style="font-weight:500;">[${esc(t.axis)}线] ${esc(t.title)}</span>
                    <button type="button" class="nde5-icon-btn" data-del-board-col="threads" data-del-board-id="${escAttr(t.id)}" aria-label="删除故事线">${iconTrash()}</button>
                  </div>
                  <div class="nde5-muted">${esc(t.summary)}</div>
                </div>`
                  )
                  .join("")
              : ""
          }
        </div>
        <div class="nde5-board-cell">
          <div class="nde5-section-head"><h3 class="nde5-section-title">人物弧光与四态伏笔</h3></div>
          ${
            m.characterArcs.length > 0
              ? m.characterArcs
                  .map(
                    (c) => `
                <div class="nde5-ledger-row">
                  <div class="nde5-ledger-head">
                    <span style="font-weight:500;">${esc(c.name)}</span>
                    <button type="button" class="nde5-icon-btn" data-del-board-col="characterArcs" data-del-board-id="${escAttr(c.id)}" aria-label="删除人物弧光">${iconTrash()}</button>
                  </div>
                  <div class="nde5-muted">铠甲：${esc(c.armor)} / 裂隙：${esc(c.fracture)}</div>
                </div>`
                  )
                  .join("")
              : ""
          }
          ${
            m.seeds.length > 0
              ? m.seeds
                  .map(
                    (s) =>
                      `<div class="nde5-ledger-row" data-seed-row="${escAttr(s.id)}">${this.renderSeedRowInnerHtml(s)}</div>`
                  )
                  .join("")
              : ""
          }
        </div>
      </div>`
      : "";

    const plantedTraces = Array.isArray(m.plantedTraces) ? m.plantedTraces : [];
    const activeTrace =
      m.sparks.find((s) => s.sourceType === "trace" && s.status === "available") || null;
    const traceSectionHtml =
      activeTrace || plantedTraces.length > 0
        ? `
      <section class="nde5-board-section">
        <div class="nde5-section-head" style="margin-bottom:10px;">
          <h3 class="nde5-section-title">伏笔埋线与已埋台账</h3>
          <span class="nde5-muted">${plantedTraces.length} 条已埋${activeTrace ? " · 1 条盒内待选" : ""}</span>
        </div>
        ${
          activeTrace
            ? `
          <div class="nde5-ledger-row">
            <div class="nde5-ledger-head">
              <div class="nde5-row" style="gap:8px;min-width:0;">
                <span class="nde5-kicker" style="color:var(--nde5-accent);">盒内伏笔埋线 · ${esc(activeTrace.id)}</span>
                <span class="nde5-muted">焦点：${esc(activeTrace.sourceId || "暗线伏笔")}</span>
                <span class="nde5-tag-inline">${(activeTrace.shownCount || 0) >= 2 ? "已达登台上限" : (activeTrace.shownCount || 0) > 0 ? `已登台 ${activeTrace.shownCount} 次` : "盒内待选"}</span>
              </div>
              <button type="button" class="nde5-icon-btn" data-del-board-col="sparks" data-del-board-id="${escAttr(activeTrace.id)}" aria-label="删除待埋伏笔">${iconTrash()}</button>
            </div>
            <div class="nde5-ledger-body">${esc(activeTrace.onstage_spark)}</div>
            <div class="nde5-muted" style="font-size:11px;margin-top:2px;">载体门槛 · ${esc(activeTrace.trigger_hint || "气氛自然契合时")}</div>
          </div>`
            : ""
        }
        ${
          plantedTraces.length > 0
            ? plantedTraces
                .slice(-8)
                .reverse()
                .map((pt) => {
                  const isV2 = pt.provenanceVersion === 2;
                  const provBadge = !isV2
                    ? "旧档记录"
                    : pt.provenanceStatus === "prose_attached"
                      ? "切口已用·附正文留档"
                      : pt.provenanceStatus === "prose_partial_gap"
                        ? "切口已用·漏跑有缺口"
                        : "切口已用·缺正文留档";
                  const primaryText = isV2
                    ? Array.isArray(pt.proseRefs) && pt.proseRefs.length > 0
                      ? pt.proseRefs
                          .map((r) => `[F${r.floor}] ${r.excerpt.replace(/\s+/g, " ").trim().slice(0, 140)}`)
                          .join(" / ")
                      : "核销时未捕获对应楼层正文（无法确认实际落笔，未向 AI 传入原案）"
                    : pt.echo;
                  return `
          <div class="nde5-ledger-row">
            <div class="nde5-ledger-head">
              <div class="nde5-row" style="gap:6px;min-width:0;flex-wrap:wrap;">
                <span class="nde5-kicker" style="color:var(--nde5-muted);">F${pt.floor} ${isV2 ? "微痕索引" : "已埋伏笔"} · ${esc(pt.focus)}</span>
                <span class="nde5-tag-inline">${esc(provBadge)}</span>
                ${pt.status === "paid_off" ? `<span class="nde5-tag-inline">已回收${typeof pt.payoffFloor === "number" ? ` @F${pt.payoffFloor}` : ""}</span>` : ""}
              </div>
              <button type="button" class="nde5-icon-btn" data-del-board-col="plantedTraces" data-del-board-id="${escAttr(`${pt.id}@${pt.floor}`)}" aria-label="删除微痕记录">${iconTrash()}</button>
            </div>
            <div class="nde5-ledger-body">${esc(primaryText)}</div>
            ${isV2 && pt.motif ? `<div class="nde5-muted" style="font-size:11px;margin-top:2px;">后台原案（仅供追溯，未当事实传给AI）：${esc(pt.motif)}</div>` : ""}
            ${pt.payoffNote ? `<div class="nde5-muted" style="font-size:11px;margin-top:2px;">回收：${esc(pt.payoffNote)}</div>` : ""}
          </div>`;
                })
                .join("")
            : ""
        }
      </section>`
        : "";

    const funnelInfo = formatFunnelBoardSummary(m.funnel);
    const funnelBannerHtml =
      m.funnel && m.funnel.mode !== "spread"
        ? `<div class="nde5-muted" style="font-size:12px;margin:-4px 0 10px;line-height:1.5;">
            <span class="nde5-tag-inline" style="margin-right:6px;">${esc(funnelInfo.modeLabel)}</span>${esc(funnelInfo.detail)}
          </div>`
        : "";

    const hardLedgers = Array.isArray(m.hardLedgers) ? m.hardLedgers : [];
    const hardLedgerStatusLabel: Record<string, string> = {
      active: "生效中",
      dormant: "休眠",
      resolved: "已兑现",
      invalidated: "已失效",
    };
    const hardLedgerSectionHtml =
      hardLedgers.length > 0
        ? `
      <section class="nde5-board-section" data-hard-ledgers-section>
        <div class="nde5-section-head" style="margin-bottom:10px;">
          <h3 class="nde5-section-title">局势硬底账（定性底线与筹码）</h3>
          <span class="nde5-muted">${hardLedgers.filter((l) => l.status === "active").length} 条生效 · 共 ${hardLedgers.length} 条</span>
        </div>
        ${hardLedgers
          .map(
            (hl) => `
          <div class="nde5-ledger-row">
            <div class="nde5-ledger-head">
              <div class="nde5-row" style="gap:6px;min-width:0;flex-wrap:wrap;">
                <span style="font-weight:500;">${esc(hl.title)}</span>
                <span class="nde5-tag-inline">${esc(hardLedgerStatusLabel[hl.status] || hl.status)}</span>
                ${hl.status === "active" && hl.onstageMuted ? `<span class="nde5-tag-inline">台前暂隐</span>` : ""}
                <span class="nde5-muted" style="font-size:11px;">${esc(hl.id)}</span>
              </div>
            </div>
            <div class="nde5-muted" style="font-size:12px;line-height:1.5;margin-top:2px;">
              各方：${esc((hl.parties || []).join("、") || "—")} ｜ 底线：${esc((hl.redLines || []).join("；") || "—")} ｜ 筹码：${esc((hl.chipsAndLeverage || []).join("；") || "—")}
              ${hl.exchangeTerms && hl.exchangeTerms.length > 0 ? ` ｜ 交换条件：${esc(hl.exchangeTerms.join("；"))}` : ""}
            </div>
            ${
              hl.onstageBoundary
                ? `<div class="nde5-ledger-body" style="margin-top:4px;font-size:12px;">台前边界：${esc(hl.onstageBoundary)}</div>`
                : ""
            }
            ${
              hl.backstageVerdict
                ? `<details style="margin-top:4px;"><summary class="nde5-muted" style="font-size:11px;cursor:pointer;">查看后台最近裁决（剧透折叠）</summary><div class="nde5-muted" style="font-size:11px;margin-top:2px;">${esc(hl.backstageVerdict)}</div></details>`
                : ""
            }
          </div>`
          )
          .join("")}
      </section>`
        : "";

    return `
      <section class="nde5-board-top">
        <div class="nde5-section-head" style="margin-bottom:12px;">
          <h3 class="nde5-section-title">近期叙事张力波形</h3>
          <span class="nde5-muted">近 ${Math.min(10, micro.tensionHistory.length)} 轮 · 平缓 / 摩擦 / 高潮</span>
        </div>
        ${this.renderTensionSvg()}
      </section>

      <section class="nde5-board-section">
        <div class="nde5-section-head">
          <h3 class="nde5-section-title">当期台前切口与伏笔卡盒</h3>
          <span class="nde5-muted">${m.sparks.length} 条</span>
        </div>
        ${funnelBannerHtml}
        ${sparksHtml}
      </section>

      ${hardLedgerSectionHtml}

      ${traceSectionHtml}

      ${v531LiveLedgerHtml}

      <div class="nde5-board-grid">
        <div class="nde5-board-cell">
          <div class="nde5-section-head">
            <h3 class="nde5-section-title">近期认知与事实流水</h3>
            <span class="nde5-muted">${micro.recentFacts.length} 条</span>
          </div>
          ${factsHtml}
        </div>
        <div class="nde5-board-cell">
          <div class="nde5-section-head">
            <h3 class="nde5-section-title">正文即兴新苗头</h3>
            <span class="nde5-muted">${(micro.improvSeeds || []).length} 条</span>
          </div>
          ${improvHtml}
        </div>
      </div>

      <section class="nde5-board-section">
        <div class="nde5-section-head" style="margin-bottom:10px;">
          <h3 class="nde5-section-title">永久锚点碑</h3>
          <span class="nde5-muted">${m.coldMilestones.length} 条</span>
        </div>
        ${coldHtml}
        ${dormantVaultHtml}
      </section>

      ${legacyStructuredHtml}
    `;
  }

  private renderSeedRowInnerHtml(s: {
    id: string;
    stage: string;
    onstage_spark: string;
    secret_truth: string;
  }): string {
    const open = this.revealedSpoilers.has(s.id);
    return `
      <div class="nde5-ledger-head">
        <span style="font-weight:500;">${esc(s.id)} · ${esc(s.stage)}</span>
        <div class="nde5-row" style="gap:4px;">
          <button type="button" class="nde5-btn nde5-btn-text" data-spoiler="${escAttr(s.id)}">${open ? "遮蔽真相" : "查看底牌"}</button>
          <button type="button" class="nde5-icon-btn" data-del-board-col="seeds" data-del-board-id="${escAttr(s.id)}" aria-label="删除伏笔">${iconTrash()}</button>
        </div>
      </div>
      <div style="color:var(--nde5-ink-2);">${esc(s.onstage_spark)}</div>
      ${open ? `<div class="nde5-spoiler-reveal">幕后真相：${esc(s.secret_truth)}</div>` : ""}
    `;
  }

  private renderWritersTab(busy: boolean): string {
    const msgs = this.orch.state.writersRoom;
    const currentDirSig = computeDirectivesSig(this.orch.state.directives);
    const directivesPendingReplan =
      !this.orch.state.macro.initialized ||
      this.orch.state.macro.appliedDirectivesSig !== currentDirSig;
    const logHtml =
      msgs.length > 0
        ? msgs
            .map((m, idx) => {
              const isLast = idx === msgs.length - 1;
              const hasPrevUser = idx > 0 && msgs[idx - 1]?.role === "user";
              const proposals = m.proposals || [];
              const hasAdoptedProposal = proposals.some((p) => p.adopted);
              const propsHtml =
                proposals.length > 0
                  ? `<div class="nde5-chat-proposals">${proposals
                      .map((p) => {
                        let repNote = "";
                        if (!p.adopted) {
                          if (Array.isArray(p.replacesDirectiveIds)) {
                            const activeIds = new Set(
                              (this.orch.state.directives || [])
                                .filter((d) => d.enabled)
                                .map((d) => d.id)
                            );
                            const activeHitCount = p.replacesDirectiveIds.filter((id) =>
                              activeIds.has(id)
                            ).length;
                            if (activeHitCount > 0) {
                              repNote = `（替换 ${activeHitCount} 条旧规则）`;
                            }
                          } else if (
                            p.replacesDirectiveIndices &&
                            p.replacesDirectiveIndices.length > 0
                          ) {
                            repNote = `（替换旧规则 #${p.replacesDirectiveIndices.join(",#")}）`;
                          }
                        }
                        const titleHint = `${p.adopted ? "再次点击取消采纳" : "点击采纳到愿望板"}\n${p.text}${repNote}`;
                        return `<button type="button" class="nde5-btn nde5-chat-prop-btn ${p.adopted ? "is-adopted" : ""}" data-adopt-msg="${escAttr(m.id)}" data-adopt-prop="${escAttr(p.id)}" title="${escAttr(titleHint)}" ${busy ? "disabled" : ""}><span class="nde5-chat-prop-badge">${p.adopted ? `${iconCheck()}<span>已采纳</span>` : `<span>采纳</span>`}</span><span class="nde5-chat-prop-text">· ${esc(p.text)}${esc(repNote)}</span></button>`;
                      })
                      .join("")}</div>`
                  : "";
              const l3Sugs = m.l3Suggestions || [];
              const l3SugsHtml =
                l3Sugs.length > 0
                  ? `<div class="nde5-chat-proposals" style="margin-top:6px;">${l3Sugs
                      .map(
                        (s) =>
                          `<button type="button" class="nde5-btn nde5-chat-prop-btn ${s.applied ? "is-adopted" : ""}" data-apply-l3-msg="${escAttr(m.id)}" data-apply-l3-kind="${escAttr(s.kind)}" data-apply-l3-id="${escAttr(s.id)}" ${busy || s.applied ? "disabled" : ""}><span class="nde5-chat-prop-badge">${s.applied ? `${iconCheck()}<span>已应用到当前存档</span>` : `<span>应用到当前存档</span>`}</span><span class="nde5-chat-prop-text">· ${esc(s.label)}</span></button>`
                      )
                      .join("")}</div>`
                  : "";
              const directedDraft = m.directedDraft;
              const directedDraftHtml =
                directedDraft && Array.isArray(directedDraft.beats) && directedDraft.beats.length >= 2
                  ? `<div class="nde5-pressure-line" data-directed-draft-card="${escAttr(m.id)}" style="margin-top:8px;border-left:2px solid var(--nde5-accent);padding-left:10px;">
                      <div class="nde5-row" style="justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap;">
                        <span class="nde5-kicker" style="color:var(--nde5-accent);">🎬 推进序列草案 · ${esc(directedDraft.title)}（${directedDraft.beats.length} 拍）</span>
                        <button type="button" class="nde5-btn nde5-chat-prop-btn ${directedDraft.adopted ? "is-adopted" : ""}" data-adopt-directed-msg="${escAttr(m.id)}" ${busy ? "disabled" : ""} style="padding:3px 10px;">
                          <span class="nde5-chat-prop-badge">${directedDraft.adopted ? `${iconCheck()}<span>已采纳</span>` : `<span>采纳为推进序列</span>`}</span>
                        </button>
                      </div>
                      <div style="display:flex;flex-direction:column;gap:3px;font-size:12px;line-height:1.5;">
                        ${directedDraft.beats
                          .map(
                            (b, bIdx) =>
                              `<div><span class="nde5-muted">第 ${bIdx + 1} 拍：</span>${esc(b.goal)}${b.onstageCue ? `<span class="nde5-muted">（提示：${esc(b.onstageCue)}）</span>` : ""}</div>`
                          )
                          .join("")}
                      </div>
                    </div>`
                  : "";
              const bodyHtml =
                m.role === "user"
                  ? `<div class="nde5-chat-text"><p class="nde5-chat-p">${esc(m.content).replace(/\r?\n/g, "<br/>")}</p></div>`
                  : `<div class="nde5-chat-text">${renderWritersText(m.content)}</div>`;
              const replanBtnHtml =
                m.role === "assistant" && hasAdoptedProposal
                  ? `<button type="button" class="nde5-chat-act-btn ${directivesPendingReplan ? "is-primary" : ""}" data-act="replan-wr" ${busy ? "disabled" : ""}>${directivesPendingReplan ? iconBolt() : iconCheck(12)}<span>${directivesPendingReplan ? "立即推演" : "已推演"}</span></button>`
                  : "";
              const actionsHtml = isLast
                ? m.role === "assistant"
                  ? `<div class="nde5-chat-actions">
                      ${replanBtnHtml}
                      ${
                        hasPrevUser
                          ? `<button type="button" class="nde5-chat-act-btn" data-act="regen-wr" ${busy ? "disabled" : ""}>${iconRefresh()}<span>重新生成</span></button>`
                          : ""
                      }
                      <button type="button" class="nde5-chat-act-btn" data-act="retract-wr" ${busy ? "disabled" : ""}>${iconUndo()}<span>撤回重问</span></button>
                    </div>`
                  : `<div class="nde5-chat-actions">
                      <button type="button" class="nde5-chat-act-btn" data-act="retract-wr" ${busy ? "disabled" : ""}>${iconUndo()}<span>撤回重编辑</span></button>
                    </div>`
                : replanBtnHtml
                  ? `<div class="nde5-chat-actions">${replanBtnHtml}</div>`
                  : "";
              return `<div class="nde5-chat-bubble ${m.role === "user" ? "nde5-chat-user" : "nde5-chat-ai"}">${bodyHtml}${propsHtml}${l3SugsHtml}${directedDraftHtml}${actionsHtml}</div>`;
            })
            .join("")
        : `<div class="nde5-muted" style="padding:28px 0;text-align:center;line-height:1.8;">
            直接与幕后总编剧探讨剧情构思、人物张力或下阶段走向。<br/>此对话独立于主聊天记录，不会污染角色上下文。
          </div>`;

    return `
      <div class="nde5-room-wrap">
        <div class="nde5-section-head" style="margin-bottom:0;">
          <h3 class="nde5-section-title">编剧圆桌 · 直连总编剧通道</h3>
          ${
            msgs.length > 0
              ? `<button type="button" class="nde5-btn nde5-btn-text" data-act="clear-wr" ${busy ? "disabled" : ""}>清空对话</button>`
              : ""
          }
        </div>
        <div class="nde5-chat-log">${logHtml}</div>
        <div class="nde5-room-composer">
          <textarea id="nde5-wr-input" class="nde5-room-input" rows="1" placeholder="和幕后总编剧商量接下来的走向、节奏或伏笔（Enter 发送，Shift+Enter 换行）…"></textarea>
          <button type="button" class="nde5-btn nde5-btn-primary nde5-room-send" data-act="send-wr" ${busy ? "disabled" : ""}>
            ${iconSend()}
            <span>发送</span>
          </button>
        </div>
      </div>
    `;
  }

  private renderSettingsTab(busy: boolean): string {
    const sec = this.getSettingsSection();
    const navItems: Array<{ id: SettingsSectionId; label: string; icon: string }> = [
      { id: "appearance", label: "外观与主题", icon: iconPalette() },
      { id: "models", label: "双模型通道", icon: iconCpu() },
      { id: "cadence", label: "编排与节奏", icon: iconGauge() },
      { id: "telemetry", label: "用量与日志", icon: iconActivity() },
    ];

    const paneHtml =
      sec === "appearance"
        ? this.renderSettingsAppearance()
        : sec === "models"
          ? this.renderSettingsModels(busy)
          : sec === "cadence"
            ? this.renderSettingsCadence()
            : this.renderSettingsTelemetry();

    return `
      <div class="nde5-settings-shell">
        <aside class="nde5-settings-rail" role="tablist">
          ${navItems
            .map(
              (item) => `
            <button type="button" class="nde5-rail-btn ${sec === item.id ? "nde5-rail-active" : ""}" data-settings-sec="${item.id}">
              ${item.icon}
              <span>${item.label}</span>
            </button>`
            )
            .join("")}
        </aside>
        <div class="nde5-settings-pane">
          ${paneHtml}
        </div>
      </div>
    `;
  }

  private renderSettingsAppearance(): string {
    const curTheme = this.getTheme();
    const curDock = this.orch.uiConfig.dockMode;
    const curSide = this.orch.uiConfig.edgeSide || "right";
    const curD0 = this.getD0ViewMode();

    return `
      <section style="display:flex;flex-direction:column;gap:14px;">
        <div>
          <h3 class="nde5-settings-heading">界面主题</h3>
          <p class="nde5-settings-sub">内置四套视觉皮肤，一键切换以贴合你的酒馆背景。</p>
        </div>
        <div class="nde5-theme-grid">
          ${THEME_META.map(
            (th) => `
            <button type="button" class="nde5-theme-card ${curTheme === th.id ? "nde5-theme-active" : ""}" data-pick-theme="${th.id}">
              <div class="nde5-swatch-preview" style="background:${th.swatchBg};">
                <div class="nde5-swatch-left">
                  <span style="width:40px;height:5px;border-radius:999px;background:${th.swatchInk};opacity:0.86;"></span>
                  <div style="display:flex;flex-direction:column;gap:5px;">
                    <span style="width:88%;height:5px;border-radius:999px;background:${th.swatchLine};"></span>
                    <span style="width:62%;height:4px;border-radius:999px;background:${th.swatchLine};"></span>
                  </div>
                </div>
                <span class="nde5-swatch-accent-bar" style="background:${th.swatchAccent};" aria-hidden="true"></span>
              </div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <div style="min-width:0;">
                  <div style="font-size:12.5px;font-weight:500;color:var(--nde5-ink);">${th.name}</div>
                  <div class="nde5-muted" style="font-size:11px;margin-top:2px;">${th.tagline}</div>
                </div>
                ${curTheme === th.id ? `<span style="color:var(--nde5-accent);flex-shrink:0;">${iconCheck()}</span>` : ""}
              </div>
            </button>`
          ).join("")}
        </div>
      </section>

      <hr class="nde5-divider" />

      <section class="nde5-pref-list nde5-pref-flush">
        <div class="nde5-pref-row">
          <div class="nde5-pref-meta">
            <div class="nde5-pref-title">面板入口方式</div>
            <div class="nde5-pref-desc">四选一自动避重：悬浮圆标、快捷栏徽标、酒馆原生按钮，或仅从魔法棒菜单进出（魔法棒内始终常驻快捷开关）</div>
          </div>
          <div class="nde5-seg-track">
            <button type="button" class="nde5-seg-opt ${curDock === "edge" ? "nde5-seg-opt-active" : ""}" data-pick-dock="edge">悬浮圆标</button>
            <button type="button" class="nde5-seg-opt ${curDock === "qr" ? "nde5-seg-opt-active" : ""}" data-pick-dock="qr">快捷栏</button>
            <button type="button" class="nde5-seg-opt ${curDock === "native" ? "nde5-seg-opt-active" : ""}" data-pick-dock="native">原生按钮</button>
            <button type="button" class="nde5-seg-opt ${curDock === "wand" ? "nde5-seg-opt-active" : ""}" data-pick-dock="wand">仅魔法棒</button>
          </div>
        </div>

        ${
          curDock === "edge"
            ? `
          <div class="nde5-pref-row">
            <div class="nde5-pref-meta">
              <div class="nde5-pref-title">悬浮圆标停靠边</div>
              <div class="nde5-pref-desc">选择圆标默认吸附在屏幕左侧还是右侧边缘</div>
            </div>
            <div class="nde5-seg-track">
              <button type="button" class="nde5-seg-opt ${curSide === "left" ? "nde5-seg-opt-active" : ""}" data-pick-side="left">左侧边缘</button>
              <button type="button" class="nde5-seg-opt ${curSide === "right" ? "nde5-seg-opt-active" : ""}" data-pick-side="right">右侧边缘</button>
            </div>
          </div>`
            : ""
        }

        <div class="nde5-pref-row">
          <div class="nde5-pref-meta">
            <div class="nde5-pref-title">台前 @D0 默认展示</div>
            <div class="nde5-pref-desc">日常推荐可读灵感视图，排错时可在导演台一键切原始文本</div>
          </div>
          <div class="nde5-seg-track">
            <button type="button" class="nde5-seg-opt ${curD0 === "readable" ? "nde5-seg-opt-active" : ""}" data-d0-view="readable">可读视图</button>
            <button type="button" class="nde5-seg-opt ${curD0 === "raw" ? "nde5-seg-opt-active" : ""}" data-d0-view="raw">原始文本</button>
          </div>
        </div>
      </section>
    `;
  }

  private renderSettingsModels(busy: boolean): string {
    const cfg = this.orch.apiSettings;
    const isBrain = this.modelChannel === "brain";
    const profile = isBrain ? cfg.brain : cfg.sync;
    const prefix = isBrain ? "brain" : "sync";
    const fetched = isBrain ? this.orch.fetchedModels.brain : this.orch.fetchedModels.sync;
    const endpointPreview = previewResolvedEndpoint(profile);

    const providers: Array<{ id: ApiProvider; label: string }> = [
      { id: "openai", label: "OpenAI 兼容" },
      { id: "anthropic", label: "Anthropic" },
      { id: "gemini", label: "Gemini 原生" },
      { id: "st_fallback", label: "酒馆主连接" },
    ];

    const isStFallback = profile.provider === "st_fallback";

    return `
      ${
        this.orch.testResultMsg
          ? `<div class="nde5-diag-notice ${this.orch.testResultMsg.startsWith("❌") ? "nde5-diag-err" : ""}">${esc(this.orch.testResultMsg)}</div>`
          : ""
      }

      <div class="nde5-models-toolbar">
        <div class="nde5-chan-track">
          <button type="button" class="nde5-chan-opt ${isBrain ? "nde5-chan-active" : ""}" data-model-chan="brain">幕后总编剧（慢思考）</button>
          <button type="button" class="nde5-chan-opt ${!isBrain ? "nde5-chan-active" : ""}" data-model-chan="sync">场记搭档（每轮巡场）</button>
        </div>
        <div class="nde5-models-actions">
          <button type="button" class="nde5-btn nde5-btn-primary" data-act="save-api">保存配置</button>
        </div>
      </div>

      <div class="nde5-field">
          <span class="nde5-label">接口协议</span>
          <input type="hidden" id="nde5-${prefix}-provider" value="${escAttr(profile.provider)}" />
          <div class="nde5-provider-grid">
            ${providers
              .map(
                (p) => `
              <button type="button" class="nde5-choice-btn ${profile.provider === p.id ? "nde5-choice-active" : ""}" data-pick-provider="${p.id}" style="text-align:center;padding:8px 6px;">
                ${p.label}
              </button>`
              )
              .join("")}
          </div>
          ${
            isStFallback
              ? `<div class="nde5-muted" style="font-size:11.5px;">当前沿用酒馆主连接：端点、密钥、模型及下方高级参数均跟随酒馆当前设置，切回独立 API 时自动恢复原配置。</div>`
              : ""
          }
        </div>

        <div class="nde5-grid-2">
          <div class="nde5-field">
            <label class="nde5-label" for="nde5-${prefix}-url">API 地址（Base URL）</label>
            <input id="nde5-${prefix}-url" class="nde5-input nde5-mono" value="${escAttr(profile.baseUrl)}" placeholder="https://api.openai.com/v1" ${isStFallback ? "disabled" : ""} />
            <div class="nde5-muted nde5-mono" style="font-size:11px;word-break:break-all;">POST ${esc(endpointPreview)}</div>
          </div>

          <div class="nde5-field">
            <label class="nde5-label" for="nde5-${prefix}-key">API 密钥（请保护好酒馆设置和备份）</label>
            <div class="nde5-key-wrap">
              <input id="nde5-${prefix}-key" type="${this.showApiKey ? "text" : "password"}" class="nde5-input nde5-mono" value="${escAttr(profile.apiKey)}" placeholder="sk-... 或 AIza..." ${isStFallback ? "disabled" : ""} />
              <button type="button" class="nde5-key-eye" data-act="toggle-key-vis" aria-label="显示或隐藏密钥" ${isStFallback ? "disabled" : ""}>${iconEye(this.showApiKey)}</button>
            </div>
          </div>
        </div>

        <div class="nde5-field">
          <label class="nde5-label" for="nde5-${prefix}-model">模型名称</label>
          <div class="nde5-model-input-row">
            <input id="nde5-${prefix}-model" class="nde5-input nde5-mono" style="flex:1;min-width:0;" value="${escAttr(profile.model)}" placeholder="${isStFallback ? "沿用酒馆当前所选模型" : isBrain ? "如 claude-opus-4 / gemini-2.5-pro" : "如 gemini-2.5-flash / deepseek-chat"}" ${isStFallback ? "disabled" : ""} />
            <div class="nde5-model-btns">
              <button type="button" class="nde5-btn" data-act="${isBrain ? "fetch-brain-models" : "fetch-sync-models"}" ${busy || isStFallback ? "disabled" : ""}>拉取列表</button>
              <button type="button" class="nde5-btn nde5-btn-primary" data-act="${isBrain ? "test-brain" : "test-sync"}" ${busy ? "disabled" : ""}>${iconPlug()}<span>测试连通</span></button>
            </div>
          </div>
        </div>

        ${
          fetched.length > 0 && !isStFallback
            ? `
          <div class="nde5-field">
            <label class="nde5-label" for="nde5-${prefix}-model-pick">已拉取模型（共 ${fetched.length} 个，点选即填入）</label>
            <select id="nde5-${prefix}-model-pick" class="nde5-select nde5-mono" data-pick-model="${prefix}">
              <option value="">-- 选择模型 --</option>
              ${fetched
                .map((id) => `<option value="${escAttr(id)}" ${profile.model === id ? "selected" : ""}>${esc(id)}</option>`)
                .join("")}
            </select>
          </div>`
            : ""
        }

        <div class="nde5-accordion" data-slot="advanced-accordion">
          ${this.renderAdvancedAccordionInnerHtml()}
        </div>
    `;
  }

  private renderAdvancedAccordionInnerHtml(): string {
    const cfg = this.orch.apiSettings;
    const isBrain = this.modelChannel === "brain";
    const profile = isBrain ? cfg.brain : cfg.sync;
    const prefix = isBrain ? "brain" : "sync";
    const chatSid = this.orch.state.chatSessionId || "";
    const parsedHdr = parseCustomHeaders(profile.customHeaders || "", chatSid);
    const sessionPreview = Object.entries(parsedHdr.headers)
      .filter(([k]) => /session/i.test(k))
      .map(([k, v]) => `${k}: ${v}`)
      .join(" | ");
    const isStFallback = profile.provider === "st_fallback";
    const savedArmor = profile.antiRefusalMode || (isBrain ? "tool_armor" : "off");
    const savedProxy = profile.proxyMode || "auto";
    return `
      <button type="button" class="nde5-accordion-head" data-act="toggle-advanced" aria-expanded="${this.advancedOpen}">
        <span>高级网络、代理与防拒答选项</span>
        ${iconChevron(this.advancedOpen)}
      </button>
      ${
        this.advancedOpen
          ? `
        <div class="nde5-accordion-body">
          <div class="nde5-grid-2">
            <div class="nde5-field">
              <label class="nde5-label" for="nde5-${prefix}-proxy">跨域传输通道</label>
              <select id="nde5-${prefix}-proxy" class="nde5-select" data-live-api="1" ${isStFallback ? "disabled" : ""}>
                ${
                  isStFallback
                    ? `<option value="${escAttr(savedProxy)}" selected>由酒馆后端转发（免跨域）</option>`
                    : `<option value="auto" ${savedProxy === "auto" ? "selected" : ""}>自动免跨域（直连 / 酒馆后端兜底）</option>
                <option value="proxy" ${savedProxy === "proxy" ? "selected" : ""}>强制走酒馆 /proxy/</option>
                <option value="direct" ${savedProxy === "direct" ? "selected" : ""}>仅浏览器直连</option>`
                }
              </select>
            </div>
            <div class="nde5-field">
              <label class="nde5-label" for="nde5-${prefix}-maxtok">最大输出 Token（留空=不限）</label>
              <input id="nde5-${prefix}-maxtok" type="number" min="0" step="256" inputmode="numeric" placeholder="不限（交由渠道默认）" class="nde5-input nde5-num-input" style="height:36px;text-align:left;" value="${profile.maxTokens > 0 ? profile.maxTokens : ""}" ${isStFallback ? "disabled" : ""} />
            </div>
          </div>
          <div class="nde5-field">
            <label class="nde5-label" for="nde5-${prefix}-armor">内置防拒答工具护甲${isStFallback ? "" : "（不兼容接口自动回退）"}</label>
            <select id="nde5-${prefix}-armor" class="nde5-select" data-live-api="1" ${isStFallback ? "disabled" : ""}>
              ${
                isStFallback
                  ? `<option value="${escAttr(savedArmor)}" selected>跟随当前酒馆预设配置</option>`
                  : `<option value="tool_armor" ${savedArmor === "tool_armor" ? "selected" : ""}>开启 · 剧作总监工具壳</option>
              <option value="off" ${savedArmor === "off" ? "selected" : ""}>关闭 · 原生纯文本请求</option>`
              }
            </select>
          </div>
          <div class="nde5-field">
            <label class="nde5-label" for="nde5-${prefix}-headers">自定义请求头${isStFallback ? "" : `（逐行 Header: Value 或 JSON；含 session 自动追加 -${esc(chatSid)}）`}</label>
            <textarea id="nde5-${prefix}-headers" class="nde5-textarea nde5-mono" rows="2" placeholder="x-session-id: my-nde" ${isStFallback ? "disabled" : ""}>${esc(profile.customHeaders || "")}</textarea>
            ${
              parsedHdr.error
                ? `<div class="nde5-diag-notice nde5-diag-err">${esc(parsedHdr.error)}</div>`
                : sessionPreview
                  ? `<div class="nde5-muted nde5-mono" style="font-size:11px;">当前聊天发送：${esc(sessionPreview)}</div>`
                  : `<div class="nde5-muted" style="font-size:11px;">当前聊天固定后缀：-${esc(chatSid)}（亦可使用 {{chat_id}} 占位）</div>`
            }
          </div>
        </div>`
          : ""
      }
    `;
  }

  private renderSettingsCadence(): string {
    const cfg = this.orch.apiSettings;
    const budget = cfg.brainContextTokenBudget || 100000;
    const presets = [
      { label: "64K", val: 64000 },
      { label: "100K", val: 100000 },
      { label: "200K", val: 200000 },
    ];

    const effRhythmInfo = this.orch.getEffectiveRhythmProfile();
    const effPressureInfo = this.orch.getEffectiveD0PressureMode();
    const isChatScope = this.cadenceScope === "chat";
    const hasAnyChatOverride = effRhythmInfo.isChatOverride || effPressureInfo.isChatOverride;
    const displayRhythm = isChatScope
      ? effRhythmInfo.profile
      : sanitizeRhythmProfile(cfg.rhythmProfile);
    const displayPressure: D0PressureMode = isChatScope
      ? effPressureInfo.mode
      : cfg.d0PressureMode || "auto";
    const scopeAttr = isChatScope ? "chat" : "global";
    const copyLabel =
      this.companionCopyState === "copied"
        ? "已复制 ✓"
        : this.companionCopyState === "failed"
          ? "复制失败，请检查剪贴板权限"
          : "复制兼容条";

    return `
      <div class="nde5-settings-head">
        <div>
          <h3 class="nde5-settings-heading">节奏与导演偏好</h3>
          <p class="nde5-settings-sub">常规游玩保持默认「自适应」即可；可按个人喜好微调，并支持当前存档独立覆盖全局默认。</p>
        </div>
        <button type="button" class="nde5-btn nde5-btn-primary" data-act="save-api">保存配置</button>
      </div>

      <div class="nde5-row" style="justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap;">
        <div class="nde5-seg-track">
          <button type="button" class="nde5-seg-opt ${isChatScope ? "nde5-seg-opt-active" : ""}" data-cadence-scope="chat">当前存档${hasAnyChatOverride ? "（已独立）" : "（继承全局）"}</button>
          <button type="button" class="nde5-seg-opt ${!isChatScope ? "nde5-seg-opt-active" : ""}" data-cadence-scope="global">全局默认</button>
        </div>
        ${
          isChatScope && hasAnyChatOverride
            ? `<button type="button" class="nde5-btn nde5-btn-text" data-act="reset-chat-pacing" style="font-size:11.5px;">恢复继承全局</button>`
            : `<span class="nde5-muted" style="font-size:11px;">${isChatScope ? "当前存档跟随全局默认，点击下方选项即为本存档独立设定" : "修改将作为所有未单独覆盖存档的默认值"}</span>`
        }
      </div>

      <section class="nde5-pref-list nde5-pref-flush">
        <div class="nde5-pref-row">
          <div class="nde5-pref-meta">
            <div class="nde5-pref-title">整体剧情节奏</div>
            <div class="nde5-pref-desc">控制长线主线与关系的发酵疏密；自适应由导演按题材与气氛动态拿捏</div>
          </div>
          <div class="nde5-seg-track">
            ${(["slow_burn", "balanced", "brisk"] as const)
              .map(
                (v) =>
                  `<button type="button" class="nde5-seg-opt ${displayRhythm.longArcPace === v ? "nde5-seg-opt-active" : ""}" data-pick-rhythm-long="${v}" data-scope="${scopeAttr}">${LONG_ARC_PACE_LABELS[v]}</button>`
              )
              .join("")}
          </div>
        </div>

        <div class="nde5-pref-row">
          <div class="nde5-pref-meta">
            <div class="nde5-pref-title">单轮演出习惯</div>
            <div class="nde5-pref-desc">控制每轮回复在接球处提早留白，还是把当前一拍充分展开</div>
          </div>
          <div class="nde5-seg-track">
            ${(["leave_space", "standard", "full_beat"] as const)
              .map(
                (v) =>
                  `<button type="button" class="nde5-seg-opt ${displayRhythm.turnBeatLength === v ? "nde5-seg-opt-active" : ""}" data-pick-rhythm-turn="${v}" data-scope="${scopeAttr}">${TURN_BEAT_LENGTH_LABELS[v]}</button>`
              )
              .join("")}
          </div>
        </div>

        <div class="nde5-pref-row">
          <div class="nde5-pref-meta">
            <div class="nde5-pref-title">导演主动性</div>
            <div class="nde5-pref-desc">控制幕后导演对台前正文的推动存在感；自适应会随局势与高潮自动伸缩</div>
          </div>
          <div class="nde5-seg-track">
            <button type="button" class="nde5-seg-opt ${displayPressure === "subtle" ? "nde5-seg-opt-active" : ""}" data-pick-d0-pressure="subtle" data-scope="${scopeAttr}">克制</button>
            <button type="button" class="nde5-seg-opt ${displayPressure === "auto" ? "nde5-seg-opt-active" : ""}" data-pick-d0-pressure="auto" data-scope="${scopeAttr}">自适应</button>
            <button type="button" class="nde5-seg-opt ${displayPressure === "guided" ? "nde5-seg-opt-active" : ""}" data-pick-d0-pressure="guided" data-scope="${scopeAttr}">积极</button>
            ${
              displayPressure === "assertive"
                ? `<button type="button" class="nde5-seg-opt nde5-seg-opt-active" data-pick-d0-pressure="assertive" data-scope="${scopeAttr}">强推</button>`
                : ""
            }
          </div>
        </div>
      </section>

      <hr class="nde5-divider" />

      <details class="nde5-adv-details" data-cadence-adv ${this.cadenceAdvancedOpen ? "open" : ""}>
        <summary class="nde5-btn nde5-btn-text" style="cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;width:100%;padding:6px 2px;font-weight:500;">
          <span>高级参数与兼容选项（默认无需调整）</span>
          <span class="nde5-muted" style="font-size:11px;">${this.cadenceAdvancedOpen ? "收起 ▴" : "展开 ▾"}</span>
        </summary>

        <div style="display:flex;flex-direction:column;gap:14px;margin-top:12px;">
          <section class="nde5-pref-list nde5-pref-flush">
            <div class="nde5-pref-row">
              <div class="nde5-pref-meta">
                <div class="nde5-pref-title">当前场景流速</div>
                <div class="nde5-pref-desc">默认由 NDE 按剧情动态判断；需要时可手动覆盖眼前单场戏的细品或利落程度</div>
              </div>
              <div class="nde5-seg-track">
                ${(["linger", "balanced", "crisp"] as const)
                  .map(
                    (v) =>
                      `<button type="button" class="nde5-seg-opt ${displayRhythm.scenePace === v ? "nde5-seg-opt-active" : ""}" data-pick-rhythm-scene="${v}" data-scope="${scopeAttr}">${SCENE_PACE_LABELS[v]}</button>`
                  )
                  .join("")}
              </div>
            </div>

            <div class="nde5-pref-row">
              <div class="nde5-pref-meta">
                <div class="nde5-pref-title">精细侵入度档位（含强推锁定）</div>
                <div class="nde5-pref-desc">强推档会强制推动剧情并覆盖常规余波留白，仅在明确希望高密度强推时使用</div>
              </div>
              <div class="nde5-seg-track">
                ${(["subtle", "guided", "assertive", "auto"] as const)
                  .map(
                    (mode) =>
                      `<button type="button" class="nde5-seg-opt ${displayPressure === mode ? "nde5-seg-opt-active" : ""}" data-pick-d0-pressure="${mode}" data-scope="${scopeAttr}">${
                        mode === "subtle"
                          ? "克制"
                          : mode === "guided"
                            ? "积极"
                            : mode === "assertive"
                              ? "强推"
                              : "自适应"
                      }</button>`
                  )
                  .join("")}
              </div>
            </div>
          </section>

          <div class="nde5-row" style="justify-content:space-between;align-items:center;padding-top:8px;border-top:1px solid var(--nde5-hairline);">
            <span class="nde5-kicker">全局通用参数 · 跨存档生效</span>
            ${isChatScope ? `<span class="nde5-muted" style="font-size:11px;">以下选项作用于所有存档，不受上方「当前存档」范围限制</span>` : ""}
          </div>

          <section class="nde5-pref-list nde5-pref-flush">
            <div class="nde5-pref-row">
              <div class="nde5-pref-meta">
                <div class="nde5-pref-title">单轮自动主切口上限 <span class="nde5-muted" style="font-size:11px;font-weight:400;">· 全局</span></div>
                <div class="nde5-pref-desc">约束场记自动调度时单轮最多并推几张主切口（不含微痕）；玩家主动手选不受此限制</div>
              </div>
              <div class="nde5-seg-track">
                ${([1, 2, 3] as const)
                  .map(
                    (cap) =>
                      `<button type="button" class="nde5-seg-opt ${sanitizeD0MaxPlotSparks(cfg.d0MaxPlotSparks) === cap ? "nde5-seg-opt-active" : ""}" data-pick-max-plot-sparks="${cap}">${cap === 1 ? "1张（默认）" : `${cap}张`}</button>`
                  )
                  .join("")}
              </div>
            </div>

            <div class="nde5-pref-row">
              <div class="nde5-pref-meta">
                <div class="nde5-pref-title">高潮 / 温存自动静默让戏</div>
                <div class="nde5-pref-desc">高潮或亲密温存期间自动暂缓递卡，让位给角色互动</div>
              </div>
              <div class="nde5-seg-track">
                <button type="button" class="nde5-seg-opt ${cfg.d0RespectClimaxBlank !== false ? "nde5-seg-opt-active" : ""}" data-pick-climax-blank="on">开启</button>
                <button type="button" class="nde5-seg-opt ${cfg.d0RespectClimaxBlank === false ? "nde5-seg-opt-active" : ""}" data-pick-climax-blank="off">关闭</button>
              </div>
            </div>

            <div class="nde5-pref-row">
              <div class="nde5-pref-meta">
                <div class="nde5-pref-title">总编剧唤醒方式</div>
                <div class="nde5-pref-desc">智能自动会在冷静期满且需要续脉时静默推演，遇重大转折或新钉板可自动重编</div>
              </div>
              <input type="hidden" id="nde5-trigger-mode" value="${escAttr(cfg.brainTriggerMode)}" />
              <div class="nde5-seg-track">
                <button type="button" class="nde5-seg-opt ${cfg.brainTriggerMode === "auto" ? "nde5-seg-opt-active" : ""}" data-pick-trigger="auto">智能自动</button>
                <button type="button" class="nde5-seg-opt ${cfg.brainTriggerMode === "manual" ? "nde5-seg-opt-active" : ""}" data-pick-trigger="manual">仅手动</button>
                <button type="button" class="nde5-seg-opt ${cfg.brainTriggerMode === "paused" ? "nde5-seg-opt-active" : ""}" data-pick-trigger="paused">暂停</button>
              </div>
            </div>

            <div class="nde5-pref-row">
              <div class="nde5-pref-meta">
                <div class="nde5-pref-title">冷静保护轮数</div>
                <div class="nde5-pref-desc">两次常规自动推演之间的最小间隔轮数（重大转折、动态世界书切换、新钉板或无卡可用时可自动穿盾）</div>
              </div>
              <div class="nde5-num-unit">
                <input id="nde5-cooldown" type="number" min="2" max="20" inputmode="numeric" class="nde5-num-input" value="${cfg.brainCooldownTurns}" aria-label="冷静保护轮数" />
                <span class="nde5-num-unit-suffix">轮</span>
              </div>
            </div>

            <div class="nde5-pref-row nde5-pref-row-stack">
              <div class="nde5-pref-row-top">
                <div class="nde5-pref-meta">
                  <div class="nde5-pref-title">上下文收割预算</div>
                  <div class="nde5-pref-desc">动态分配世界书、MVU、编年史与近轮正文；保最新两轮完整原文，超限时更早楼层自动退回摘要防爆窗</div>
                </div>
                <div class="nde5-budget-control">
                  <div class="nde5-seg-track">
                    ${presets
                      .map(
                        (p) =>
                          `<button type="button" class="nde5-seg-opt ${budget === p.val ? "nde5-seg-opt-active" : ""}" data-pick-budget="${p.val}">${p.label}</button>`
                      )
                      .join("")}
                  </div>
                  <input id="nde5-ctx-budget" type="number" min="4000" max="1000000" step="4000" inputmode="numeric" class="nde5-num-input" style="width:86px;" value="${budget}" aria-label="上下文收割预算" />
                </div>
              </div>
              ${this.renderContextBudgetMeter(budget)}
            </div>

            <div class="nde5-pref-row">
              <div class="nde5-pref-meta">
                <div class="nde5-pref-title">台前切口触发酒馆世界书扫描</div>
                <div class="nde5-pref-desc">仅扫描当前投放切口中的关键词，帮助正文读取未出场人物或地点设定</div>
              </div>
              <div class="nde5-seg-track">
                <button type="button" class="nde5-seg-opt ${cfg.d0WorldbookScan !== false ? "nde5-seg-opt-active" : ""}" data-pick-d0-wb-scan="on">开启</button>
                <button type="button" class="nde5-seg-opt ${cfg.d0WorldbookScan === false ? "nde5-seg-opt-active" : ""}" data-pick-d0-wb-scan="off">关闭</button>
              </div>
            </div>

            <div class="nde5-pref-row">
              <div class="nde5-pref-meta">
                <div class="nde5-pref-title">导演便签注入深度</div>
                <div class="nde5-pref-desc">默认 @D0 贴近最新回复；如与其它脚本冲突可调整至 @D1/@D2</div>
              </div>
              <div class="nde5-seg-track">
                ${([0, 1, 2] as const)
                  .map(
                    (d) =>
                      `<button type="button" class="nde5-seg-opt ${(cfg.injectDepth ?? 0) === d ? "nde5-seg-opt-active" : ""}" data-pick-depth="${d}">@D${d}</button>`
                  )
                  .join("")}
              </div>
            </div>

            <div class="nde5-pref-row">
              <div class="nde5-pref-meta">
                <div class="nde5-pref-title">注入消息角色</div>
                <div class="nde5-pref-desc">严格限制中间 system 消息的反代渠道可切换为 user</div>
              </div>
              <div class="nde5-seg-track">
                <button type="button" class="nde5-seg-opt ${(cfg.injectRole || "system") === "system" ? "nde5-seg-opt-active" : ""}" data-pick-role="system">system</button>
                <button type="button" class="nde5-seg-opt ${cfg.injectRole === "user" ? "nde5-seg-opt-active" : ""}" data-pick-role="user">user</button>
              </div>
            </div>

            <div class="nde5-pref-row">
              <div class="nde5-pref-meta">
                <div class="nde5-pref-title">外部记忆只读桥接</div>
                <div class="nde5-pref-desc">自动只读探测柏宝书、ChronoWeave、龙血玄黄(ACU)或酒馆内置摘要，仅喂给总编剧与圆桌防长程失忆</div>
              </div>
              <div class="nde5-seg-track">
                <button type="button" class="nde5-seg-opt ${cfg.externalMemoryBridge !== false ? "nde5-seg-opt-active" : ""}" data-pick-extmem="on">自动探测</button>
                <button type="button" class="nde5-seg-opt ${cfg.externalMemoryBridge === false ? "nde5-seg-opt-active" : ""}" data-pick-extmem="off">关闭</button>
              </div>
            </div>
          </section>

          <div class="nde5-grid-2">
            <div class="nde5-field">
              <label class="nde5-label" for="nde5-prose-tags">自定义正文标签（可选，逗号分隔）</label>
              <input id="nde5-prose-tags" type="text" class="nde5-input nde5-mono" value="${escAttr(cfg.customProseTags || "")}" placeholder="默认识别 <game>，如 story, content" />
            </div>
            <div class="nde5-field">
              <label class="nde5-label" for="nde5-strip-tags">额外剔除标签（可选，防状态栏干扰）</label>
              <input id="nde5-strip-tags" type="text" class="nde5-input nde5-mono" value="${escAttr(cfg.customStripTags || "")}" placeholder="已默认剥离思考链/details/status" />
            </div>
          </div>
          ${this.renderDetectedChatTagsInspector(cfg)}
          ${this.renderDetectedWorldbooksInspector(cfg)}

          <section class="nde5-pref-list nde5-pref-flush">
            <div class="nde5-pref-row">
              <div class="nde5-pref-meta">
                <div class="nde5-pref-title">强冲突主预设兼容条（仅极端预设冲突时可选）</div>
                <div class="nde5-pref-desc">NDE 已将核心配合原则融入 @D0 注入，常规无需改动主预设；仅当所用酒馆主预设强制每轮制造大冲突时，可复制补充</div>
              </div>
              <div class="nde5-row" style="gap:6px;">
                <button type="button" class="nde5-btn" data-act="copy-companion-style">${copyLabel}</button>
              </div>
            </div>
            <details class="nde5-adv-details" data-companion-preview ${this.companionPreviewOpen ? "open" : ""} style="margin-top:8px;">
              <summary class="nde5-adv-summary" style="font-size:12px;">
                <span>展开查看 / 手动复制兼容条全文</span>
                <span class="nde5-muted" style="font-size:11px;">${this.companionPreviewOpen ? "收起 ▴" : "展开 ▾"}</span>
              </summary>
              <div class="nde5-adv-body" style="padding-top:6px;">
                <textarea id="nde5-companion-preview-ta" class="nde5-textarea nde5-mono" readonly rows="4" style="width:100%;font-size:11.5px;">${esc(COMPANION_PROSE_STYLE_SNIPPET)}</textarea>
              </div>
            </details>
          </section>
        </div>
      </details>
    `;
  }

  private computeTagHygieneAlertState(cfg: ApiSettings, allowLiveScan = false) {
    const detected = allowLiveScan
      ? typeof this.orch.getDetectedChatTags === "function"
        ? this.orch.getDetectedChatTags()
        : []
      : typeof this.orch.getCachedDetectedChatTags === "function"
        ? this.orch.getCachedDetectedChatTags()
        : this.orch.lastContextSnapshot?.detectedTags || [];
    const customTags = detected.filter((d) => !d.isBuiltinStripped);
    const builtinTags = detected.filter((d) => d.isBuiltinStripped);
    const stripSet = new Set(parseTagList(cfg.customStripTags).map((s) => s.toLowerCase()));
    const unstripped = customTags.filter((d) => !stripSet.has(d.tag.toLowerCase()));
    const unstrippedTok = unstripped.reduce((sum, d) => sum + d.estTokens, 0);
    const snap = this.orch.lastContextSnapshot || null;
    const truncatedFloors = Array.isArray(snap?.truncatedFloors) ? snap.truncatedFloors : [];
    const truncatedTurnCount = Number(snap?.truncatedTurnCount || truncatedFloors.length || 0);
    const MAIN_PANEL_TAG_ALERT_MIN_TOKENS = 5_000;
    const shouldAlertMain = truncatedTurnCount > 0 || unstrippedTok >= MAIN_PANEL_TAG_ALERT_MIN_TOKENS;
    const alertSig = `${this.orch.state.chatBindingKey}::${truncatedFloors.join(",")}::${unstripped
      .map((d) => d.tag.toLowerCase())
      .sort()
      .join(",")}`;
    return {
      detected,
      customTags,
      builtinTags,
      stripSet,
      unstripped,
      unstrippedTok,
      truncatedFloors,
      truncatedTurnCount,
      shouldAlertMain,
      alertSig,
    };
  }

  private renderMainTagHygieneAlertBanner(cfg: ApiSettings): string {
    const info = this.computeTagHygieneAlertState(cfg, false);
    if (!info.shouldAlertMain || info.alertSig === this.dismissedTagAlertSig) return "";
    const floorPreview = info.truncatedFloors
      .slice(-3)
      .map((f) => `F${f}`)
      .join("、");
    const msg =
      info.truncatedTurnCount > 0
        ? `检测到 <strong>${info.truncatedTurnCount} 层正文触发单楼裁剪</strong>${floorPreview ? `（${floorPreview}）` : ""}${
            info.unstripped.length > 0
              ? `，且有 ${info.unstripped.length} 个未剔除标签约占 ~${formatCompactTokenCount(info.unstrippedTok)} tok`
              : ""
          }`
        : `检测到 <strong>${info.unstripped.length} 个未剔除注入标签</strong>（约占 ~${formatCompactTokenCount(info.unstrippedTok)} tok），可能拖慢响应或挤占预算`;
    return `
      <div class="nde5-tag-alert-bar ${info.truncatedTurnCount > 0 ? "is-truncated" : ""}" data-main-tag-alert role="status">
        <span>${msg}</span>
        <span class="nde5-tag-alert-actions">
          ${
            info.unstripped.length > 0
              ? `<button type="button" class="nde5-link-accent" data-act="strip-all-detected-tags">一键剔除 (${info.unstripped.length})</button>`
              : ""
          }
          <button type="button" class="nde5-meter-btn" data-act="goto-read-preview">查看读取内容</button>
          <button type="button" class="nde5-meter-btn" data-act="goto-tag-radar">查看</button>
          <button type="button" class="nde5-icon-btn" style="width:22px;height:22px;font-size:13px;" data-act="dismiss-tag-alert" data-alert-sig="${escAttr(info.alertSig)}" aria-label="忽略此提醒">×</button>
        </span>
      </div>
    `;
  }

  private renderDetectedChatTagsInspector(cfg: ApiSettings): string {
    const info = this.computeTagHygieneAlertState(cfg, true);
    const {
      detected,
      customTags,
      builtinTags,
      stripSet,
      unstripped,
      unstrippedTok,
      truncatedFloors,
      truncatedTurnCount,
    } = info;
    const truncWarnHtml =
      truncatedTurnCount > 0
        ? `<div class="nde5-tag-radar-warn" data-tag-trunc-warn>⚠️ 检测到近期有 <strong>${truncatedTurnCount} 层</strong>正文超出单楼上限发生裁剪（${truncatedFloors
            .slice(-4)
            .map((f) => `F${f}`)
            .join("、")}）；${
            unstripped.length > 0
              ? "建议先一键剔除上方未过滤大标签，再视情况调高上下文预算。"
              : "建议在上方适当调高上下文预算或排查长文本注入。"
          }</div>`
        : "";

    if (detected.length === 0) {
      return `
        <div class="nde5-tag-radar" data-tag-radar>
          <div class="nde5-tag-radar-head">
            <span class="nde5-tag-radar-title" style="color:var(--nde5-muted);">自动扫描当前对话内的 <code>&lt;标签&gt;</code> 注入块并估算体积，发现未过滤标签时可在此一键点选剔除</span>
            <button type="button" class="nde5-meter-btn" data-act="rescan-chat-tags">扫描当前对话</button>
          </div>
          ${truncWarnHtml}
        </div>
      `;
    }

    const headTextHtml =
      unstripped.length > 0
        ? `检测到 <strong>${unstripped.length} 个进入正文的未过滤标签</strong>（约 ~${formatCompactTokenCount(unstrippedTok)} tok · 点击一键剔除）`
        : customTags.length > 0
          ? `检测到的 <strong>${customTags.length} 个扩展标签均已剔除</strong>（点击可恢复）`
          : `当前未发现漏入正文的额外噪音标签`;

    const chipsHtml =
      customTags.length > 0
        ? `<div class="nde5-tag-radar-list">${customTags
            .map((d) => {
              const isStripped = stripSet.has(d.tag.toLowerCase());
              const isUserOnly = d.roles.includes("user") && !d.roles.includes("assistant");
              const isBothRoles = d.roles.includes("user") && d.roles.includes("assistant");
              const roleNote = isBothRoles ? "双向消息" : isUserOnly ? "用户消息侧注入" : "助手回复内注入";
              const previewPart = d.samplePreview ? `｜内容预览：${d.samplePreview}` : "";
              const actionPart = isStripped
                ? "已加入额外剔除标签（点击取消）"
                : "当前会进入 NDE 正文读取（点击一键剔除）";
              const tooltip = `<${d.tag}> · 近轮共 ${d.count} 处（${roleNote}，约 ~${formatCompactTokenCount(d.estTokens)} tok）${previewPart}｜${actionPart}`;
              return `<button type="button" class="nde5-tag-chip-btn ${isStripped ? "is-stripped" : "is-leaking"}" data-toggle-strip-tag="${escAttr(d.tag)}" title="${escAttr(tooltip)}"><span class="nde5-tag-chip-ico">${isStripped ? "✓" : "+"}</span><span class="nde5-mono">&lt;${esc(d.tag)}&gt;</span><span class="nde5-tag-chip-tok">${isUserOnly ? "用户侧·" : ""}~${formatCompactTokenCount(d.estTokens)}</span></button>`;
            })
            .join("")}</div>`
        : "";

    const footHtml =
      builtinTags.length > 0
        ? `<div class="nde5-tag-radar-foot">已自动忽略/剥离：${builtinTags
            .map((b) => {
              const reasonHint =
                b.autoStrippedReason === "outside_prose_tag"
                  ? "位于正文标签外，NDE 已自动忽略"
                  : b.autoStrippedReason === "root_match"
                    ? "词根自动识别"
                    : b.autoStrippedReason === "content_fingerprint"
                      ? "提纲指纹自动识别"
                      : "内置默认规则";
              return `<span class="nde5-mono" title="${escAttr(reasonHint)}">&lt;${esc(b.tag)}&gt;</span> (~${formatCompactTokenCount(b.estTokens)})`;
            })
            .join("、")}</div>`
        : "";

    return `
      <div class="nde5-tag-radar" data-tag-radar>
        <div class="nde5-tag-radar-head">
          <span class="nde5-tag-radar-title">${headTextHtml}</span>
          <div class="nde5-tag-radar-actions">
            ${
              unstripped.length > 0
                ? `<button type="button" class="nde5-link-accent" data-act="strip-all-detected-tags">一键剔除未过滤项 (${unstripped.length})</button>`
                : ""
            }
            <button type="button" class="nde5-meter-btn" data-act="rescan-chat-tags">重扫</button>
          </div>
        </div>
        ${truncWarnHtml}
        ${chipsHtml}
        ${footHtml}
      </div>
    `;
  }

  private renderDetectedWorldbooksInspector(cfg: ApiSettings): string {
    const books = this.orch.getDetectedWorldbooks();
    const ignoredList = Array.isArray(cfg.ignoredWorldbooks)
      ? cfg.ignoredWorldbooks.map((s) => String(s || "").trim()).filter(Boolean)
      : [];
    const ignoredSet = new Set(ignoredList);
    const scanning = this.orch.scanningWorldbooks;
    const srcLabelMap: Record<string, string> = {
      char: "主书",
      extra: "附加",
      chat: "聊天",
      global: "全局",
    };

    const otherIgnored = ignoredList.filter((name) => !books.some((b) => b.name === name));

    if (books.length === 0 && otherIgnored.length === 0) {
      return `
        <div class="nde5-tag-radar" data-wb-radar>
          <div class="nde5-tag-radar-head">
            <span class="nde5-tag-radar-title" style="color:var(--nde5-muted);">按本列出当前抓取的世界书（主书 / 附加 / 聊天 / 全局），可按书名排除文风/前端/工具书，不影响酒馆正文</span>
            <button type="button" class="nde5-meter-btn" data-act="rescan-worldbooks" ${scanning ? "disabled" : ""}>${scanning ? "扫描中…" : "扫描世界书"}</button>
          </div>
        </div>
      `;
    }

    const activeBooks = books.filter((b) => !ignoredSet.has(b.name));
    const ignoredInChat = books.filter((b) => ignoredSet.has(b.name));
    const anyUnmeasured = books.some((b) => !b.measured);

    const headTextHtml =
      books.length > 0
        ? `当前探测到 <strong>${books.length} 本世界书</strong>（NDE 读取 ${activeBooks.length} 本${ignoredInChat.length > 0 ? ` · 已忽略 ${ignoredInChat.length} 本` : ""} · 点击书名即可排除/恢复，不影响酒馆正文）`
        : `当前对话未绑定世界书（下方保留跨聊天全局忽略名单，点击可恢复）`;

    const chipsHtml =
      books.length > 0
        ? `<div class="nde5-tag-radar-list">${books
            .map((b) => {
              const isIgnored = ignoredSet.has(b.name);
              const srcLabel = srcLabelMap[b.source] || b.source;
              const statsText = b.measured
                ? `${b.enabledCount}条 · ~${formatCompactTokenCount(b.estTokens)}`
                : "";
              const metaHtml = isIgnored
                ? `<span class="nde5-tag-chip-tok">已忽略${statsText ? ` · ${statsText}` : ""}</span>`
                : statsText
                  ? `<span class="nde5-tag-chip-tok">${statsText}</span>`
                  : "";
              const tooltip = `${b.name}（来源：${srcLabel}${b.measured ? `，启用 ${b.enabledCount}/${b.entryCount} 条，全量约 ~${formatCompactTokenCount(b.estTokens)} tok` : "，点击右侧扫描可估算体积"}）｜${
                isIgnored
                  ? "已从 NDE 后台排除，不影响酒馆正文（点击恢复抓取）"
                  : "当前参与 NDE 后台抓取（点击排除，不影响酒馆正文）"
              }`;
              return `<button type="button" class="nde5-tag-chip-btn nde5-wb-chip-btn ${isIgnored ? "is-ignored" : ""}" data-toggle-ignore-wb="${escAttr(b.name)}" title="${escAttr(tooltip)}"><span class="nde5-tag-chip-ico">${isIgnored ? "×" : "✓"}</span><span class="nde5-wb-src-tag">${srcLabel}</span><span class="nde5-wb-name">${esc(b.name)}</span>${metaHtml}</button>`;
            })
            .join("")}</div>`
        : "";

    const footHtml =
      otherIgnored.length > 0
        ? `<div class="nde5-tag-radar-foot" style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;"><span>跨聊天已忽略（本聊未绑定，点击恢复）：</span>${otherIgnored
            .map(
              (name) =>
                `<button type="button" class="nde5-tag-chip-btn nde5-wb-chip-btn is-ignored" style="padding:2px 6px;font-size:11px;" data-toggle-ignore-wb="${escAttr(name)}" title="点击从全局忽略名单移除"><span class="nde5-tag-chip-ico">×</span><span class="nde5-wb-name">${esc(name)}</span></button>`
            )
            .join("")}</div>`
        : "";

    return `
      <div class="nde5-tag-radar" data-wb-radar>
        <div class="nde5-tag-radar-head">
          <span class="nde5-tag-radar-title">${headTextHtml}</span>
          <div class="nde5-tag-radar-actions">
            <button type="button" class="nde5-meter-btn" data-act="rescan-worldbooks" ${scanning ? "disabled" : ""}>${scanning ? "扫描中…" : anyUnmeasured ? "扫描体积" : "重扫"}</button>
          </div>
        </div>
        ${chipsHtml}
        ${footHtml}
      </div>
    `;
  }

  private renderSettingsTelemetry(): string {
    const u = this.orch.state.usage;
    const logs = this.orch.state.debugLogs;
    const totalTok = (u.estimatedPromptTokens || 0) + (u.estimatedCompletionTokens || 0);

    const logsHtml =
      logs.length > 0
        ? `<div class="nde5-log-list">${logs
            .map(
              (lg) =>
                `<div class="nde5-log-card" data-log-card="${escAttr(lg.id)}">${this.renderDebugLogCardInnerHtml(lg)}</div>`
            )
            .join("")}</div>`
        : `<div class="nde5-muted" style="padding:8px 0;">暂无运行记录。完成一次开卷解码或场记核销后，可在此点击展开完整入参、思考链与原始返回。</div>`;

    return `
      <div class="nde5-kpi-grid">
        <div class="nde5-kpi-card">
          <span class="nde5-kpi-label">总编剧推演</span>
          <span class="nde5-kpi-val">${u.brainCalls} 次</span>
        </div>
        <div class="nde5-kpi-card">
          <span class="nde5-kpi-label">场记核销</span>
          <span class="nde5-kpi-val">${u.syncCalls} 次</span>
        </div>
        <div class="nde5-kpi-card">
          <span class="nde5-kpi-label">本聊累计 Token</span>
          <span class="nde5-kpi-val">${formatTokens(totalTok)}</span>
        </div>
      </div>

      <div style="display:flex;flex-direction:column;gap:12px;">
        <div class="nde5-telemetry-head">
          <h3 class="nde5-section-title">近期后台调用记录${logs.length > 0 ? ` (${logs.length})` : ""}</h3>
          <div class="nde5-row" style="gap:10px;">
            <button type="button" class="nde5-link-accent" data-act="open-export">${iconDownload()}<span>导出脱敏诊断报告</span></button>
            <button type="button" class="nde5-btn nde5-btn-text" data-act="download-export" style="padding:2px 4px;">下载 .md</button>
            <button type="button" class="nde5-btn nde5-btn-text" data-act="export-eval-snapshot" style="padding:2px 4px;">导出评测快照</button>
            ${logs.length > 0 ? `<button type="button" class="nde5-btn nde5-btn-text" data-act="clear-logs" style="padding:2px 4px;">清空</button>` : ""}
          </div>
        </div>
        ${logsHtml}
      </div>
    `;
  }

  private renderDebugLogCardInnerHtml(lg: {
    id: string;
    kind: string;
    floor: number;
    ok: boolean;
    model: string;
    durationMs: number;
    error?: string;
    estPromptTokens?: number;
    estCompletionTokens?: number;
    userPromptPreview: string;
    thinkingPreview?: string;
    rawResponsePreview: string;
  }): string {
    const kindLabels: Record<string, string> = {
      brain_init: "总编剧开卷",
      brain_tick: "总编剧续脉",
      sync: "场记核销",
      writers_room: "编剧圆桌",
    };
    const fmtDur = (ms: number): string =>
      ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.max(0, Math.round(ms))}ms`;
    const open = this.expandedDebugId === lg.id;
    const label = kindLabels[lg.kind] || lg.kind;
    const tok = formatTokens((lg.estPromptTokens || 0) + (lg.estCompletionTokens || 0));
    return `
      <div class="nde5-log-head">
        <button type="button" class="nde5-log-toggle" data-debug-id="${escAttr(lg.id)}" aria-expanded="${open}">
          <div class="nde5-log-main">
            <span style="flex-shrink:0;color:${lg.ok ? "var(--nde5-accent)" : "var(--nde5-danger)"};">F${lg.floor}</span>
            <span style="flex-shrink:0;font-weight:500;color:${lg.ok ? "var(--nde5-ink)" : "var(--nde5-danger)"};">${esc(label)}${lg.ok ? "" : " · 异常"}</span>
            <span class="nde5-log-model">${esc(lg.model)}</span>
          </div>
          <span class="nde5-muted" style="flex-shrink:0;font-size:11.5px;">~${tok} tok · ${fmtDur(lg.durationMs)}</span>
        </button>
        <button type="button" class="nde5-icon-btn" data-del-debug="${escAttr(lg.id)}" aria-label="删除日志" title="删除该记录">${iconTrash()}</button>
      </div>
      ${
        open
          ? `
        <div class="nde5-log-body">
          ${lg.error ? `<div class="nde5-diag-notice nde5-diag-err">${esc(lg.error)}</div>` : ""}
          <span class="nde5-kicker">User Prompt 预览</span>
          <pre class="nde5-pre">${esc(lg.userPromptPreview)}</pre>
          ${lg.thinkingPreview ? `<span class="nde5-kicker">思考链预览</span><pre class="nde5-pre">${esc(lg.thinkingPreview)}</pre>` : ""}
          <span class="nde5-kicker">原始返回预览</span>
          <pre class="nde5-pre">${esc(lg.rawResponsePreview)}</pre>
        </div>`
          : ""
      }
    `;
  }

  private readApiForm(
    panel: HTMLElement,
    silent = false,
    forceSync = false
  ): { syncedServer: boolean; changed: boolean } {
    const cur = this.orch.apiSettings;
    const val = (id: string, fallback: string) => {
      const el = panel.querySelector(`#${id}`) as
        | HTMLInputElement
        | HTMLSelectElement
        | HTMLTextAreaElement
        | null;
      return el ? el.value : fallback;
    };
    const next = {
      ...cur,
      brainTriggerMode: val("nde5-trigger-mode", cur.brainTriggerMode) as BrainTriggerMode,
      brainCooldownTurns: Math.max(2, Number(val("nde5-cooldown", String(cur.brainCooldownTurns))) || 5),
      brainContextTokenBudget: Math.max(
        4000,
        Math.min(1_000_000, Number(val("nde5-ctx-budget", String(cur.brainContextTokenBudget || 100_000))) || 100_000)
      ),
      customProseTags: val("nde5-prose-tags", cur.customProseTags || "").trim(),
      customStripTags: val("nde5-strip-tags", cur.customStripTags || "").trim(),
      brain: {
        ...cur.brain,
        provider: val("nde5-brain-provider", cur.brain.provider) as ApiProvider,
        proxyMode: val("nde5-brain-proxy", cur.brain.proxyMode || "auto") as ProxyTransportMode,
        antiRefusalMode: val("nde5-brain-armor", cur.brain.antiRefusalMode || "tool_armor") as AntiRefusalMode,
        model: val("nde5-brain-model", cur.brain.model).trim(),
        baseUrl: val("nde5-brain-url", cur.brain.baseUrl).trim(),
        apiKey: val("nde5-brain-key", cur.brain.apiKey).trim(),
        customHeaders: val("nde5-brain-headers", cur.brain.customHeaders || "").trim(),
        maxTokens: (() => {
          const raw = val("nde5-brain-maxtok", cur.brain.maxTokens > 0 ? String(cur.brain.maxTokens) : "").trim();
          if (!raw) return 0;
          const n = Number(raw);
          return Number.isFinite(n) && n > 0 ? Math.max(256, Math.round(n)) : 0;
        })(),
      },
      sync: {
        ...cur.sync,
        provider: val("nde5-sync-provider", cur.sync.provider) as ApiProvider,
        proxyMode: val("nde5-sync-proxy", cur.sync.proxyMode || "auto") as ProxyTransportMode,
        antiRefusalMode: val("nde5-sync-armor", cur.sync.antiRefusalMode || "off") as AntiRefusalMode,
        model: val("nde5-sync-model", cur.sync.model).trim(),
        baseUrl: val("nde5-sync-url", cur.sync.baseUrl).trim(),
        apiKey: val("nde5-sync-key", cur.sync.apiKey).trim(),
        customHeaders: val("nde5-sync-headers", cur.sync.customHeaders || "").trim(),
        maxTokens: (() => {
          const raw = val("nde5-sync-maxtok", cur.sync.maxTokens > 0 ? String(cur.sync.maxTokens) : "").trim();
          if (!raw) return 0;
          const n = Number(raw);
          return Number.isFinite(n) && n > 0 ? Math.max(256, Math.round(n)) : 0;
        })(),
      },
    };
    return this.orch.updateApiSettings(next, { silent, forceSync });
  }

  private renderDirectivesStatusHtml(): string {
    const st = this.orch.state;
    const m = st.macro;
    const busy = Boolean(this.orch.busyKind);
    const enabledDirCount = st.directives.filter((d) => d.enabled).length;
    const currentDirSig = computeDirectivesSig(st.directives);
    const appliedDirSig =
      typeof m.appliedDirectivesSig === "string"
        ? m.appliedDirectivesSig
        : m.initialized
          ? currentDirSig
          : "";
    if (currentDirSig === appliedDirSig) {
      return `<span class="nde5-muted">${enabledDirCount > 0 ? `${enabledDirCount} 条已生效` : "0 条启用"}</span>`;
    }
    return `<span class="nde5-muted" style="display:inline-flex;align-items:center;gap:6px;"><span style="color:var(--nde5-accent);">${enabledDirCount} 条 · 变更待推演生效</span>${
      !busy
        ? `<button type="button" class="nde5-btn nde5-btn-text" style="padding:0;min-height:0;font-size:11.5px;color:var(--nde5-accent);text-decoration:underline;text-underline-offset:2px;" data-act="${m.initialized ? "brain-tick" : "brain-init"}">立即推演</button>`
        : ""
    }</span>`;
  }

  private getDirectivesStatusSig(): string {
    const st = this.orch.state;
    const m = st.macro;
    const busy = Boolean(this.orch.busyKind);
    const enabledDirCount = st.directives.filter((d) => d.enabled).length;
    const currentDirSig = computeDirectivesSig(st.directives);
    const appliedDirSig =
      typeof m.appliedDirectivesSig === "string"
        ? m.appliedDirectivesSig
        : m.initialized
          ? currentDirSig
          : "";
    return `${currentDirSig !== appliedDirSig ? 1 : 0}:${enabledDirCount}:${busy ? 1 : 0}:${m.initialized ? 1 : 0}`;
  }

  private refreshDirectivesStatusSlot(panel: HTMLElement): void {
    const slot = panel?.querySelector('[data-slot="dir-status"]') as HTMLElement | null;
    if (!slot) return;
    const sig = this.getDirectivesStatusSig();
    if (slot.getAttribute("data-status-sig") === sig) return;
    slot.setAttribute("data-status-sig", sig);
    slot.innerHTML = this.renderDirectivesStatusHtml();
    slot.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const act = btn.getAttribute("data-act");
        if (act === "brain-tick") void this.orch.runBrain("brain_tick", true);
        else if (act === "brain-init") void this.orch.runBrain("brain_init", true);
      });
    });
  }

  private scheduleDeferredRenderFlush(waitForPointerUp: boolean): void {
    this.deferredRenderFlushCleanup?.();
    this.deferredRenderFlushCleanup = null;

    let tickTimer: ReturnType<typeof setTimeout> | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;

    const cleanup = () => {
      if (tickTimer !== null) {
        clearTimeout(tickTimer);
        tickTimer = null;
      }
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      this.doc.removeEventListener("pointerup", onUp, true);
      this.doc.removeEventListener("pointercancel", onUp, true);
      this.doc.removeEventListener("mouseup", onUp, true);
    };

    const flush = () => {
      tickTimer = null;
      if (this.deferredRenderFlushCleanup === cleanup) {
        this.deferredRenderFlushCleanup = null;
      }
      if (this.uiDisposed || !this.pendingDeferredRender) return;
      this.pendingDeferredRender = false;
      this.render();
    };

    const scheduleTick = () => {
      if (this.uiDisposed) return;
      tickTimer = setTimeout(flush, 0);
    };

    const finishWait = () => {
      if (settled) return;
      settled = true;
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      this.doc.removeEventListener("pointerup", onUp, true);
      this.doc.removeEventListener("pointercancel", onUp, true);
      this.doc.removeEventListener("mouseup", onUp, true);
      scheduleTick();
    };

    const onUp = () => finishWait();
    this.deferredRenderFlushCleanup = cleanup;

    if (!waitForPointerUp) {
      scheduleTick();
      return;
    }

    fallbackTimer = setTimeout(finishWait, 1500);
    this.doc.addEventListener("pointerup", onUp, true);
    this.doc.addEventListener("pointercancel", onUp, true);
    this.doc.addEventListener("mouseup", onUp, true);
  }

  private openInlineDirectiveEditor(panel: HTMLElement, btn: HTMLButtonElement, id: string): void {
    const item = (this.orch.state.directives || []).find((d) => d.id === id);
    if (!item || !btn.parentElement) return;
    this.activeInlineEditorCleanup?.();
    this.activeInlineEditorCleanup = null;

    const ta = this.doc.createElement("textarea");
    ta.className = "nde5-dir-edit-input";
    ta.setAttribute("data-edit-dir-input", id);
    ta.setAttribute("rows", "1");
    ta.setAttribute("aria-label", "编辑愿望");
    ta.value = item.text;
    const resize = () => {
      ta.style.height = "auto";
      ta.style.height = `${Math.max(22, ta.scrollHeight)}px`;
    };

    let pointerDown = false;
    const onDocPointerDown = (e: Event) => {
      if (e.target !== ta) pointerDown = true;
    };
    const onDocPointerUp = () => {
      pointerDown = false;
    };
    const detachPointerTrackers = () => {
      this.doc.removeEventListener("pointerdown", onDocPointerDown, true);
      this.doc.removeEventListener("mousedown", onDocPointerDown, true);
      this.doc.removeEventListener("pointerup", onDocPointerUp, true);
      this.doc.removeEventListener("pointercancel", onDocPointerUp, true);
      this.doc.removeEventListener("mouseup", onDocPointerUp, true);
    };
    this.doc.addEventListener("pointerdown", onDocPointerDown, true);
    this.doc.addEventListener("mousedown", onDocPointerDown, true);
    this.doc.addEventListener("pointerup", onDocPointerUp, true);
    this.doc.addEventListener("pointercancel", onDocPointerUp, true);
    this.doc.addEventListener("mouseup", onDocPointerUp, true);
    this.activeInlineEditorCleanup = detachPointerTrackers;

    let closed = false;
    const close = (save: boolean, deferForPointer = false) => {
      if (closed) return;
      closed = true;
      detachPointerTrackers();
      if (this.activeInlineEditorCleanup === detachPointerTrackers) {
        this.activeInlineEditorCleanup = null;
      }
      const changed = save ? this.orch.updateDirective(id, ta.value, true) : false;
      const latest = (this.orch.state.directives || []).find((d) => d.id === id);
      btn.textContent = latest ? latest.text : item.text;
      if (ta.parentElement) ta.replaceWith(btn);
      if (changed) this.refreshDirectivesStatusSlot(panel);
      if (this.pendingDeferredRender) {
        this.scheduleDeferredRenderFlush(deferForPointer);
      }
    };
    ta.addEventListener("input", resize);
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(false, false);
      } else if (!e.isComposing && e.keyCode !== 229 && e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        close(true, false);
      }
    });
    ta.addEventListener("blur", () => close(true, pointerDown));
    btn.replaceWith(ta);
    resize();
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }

  private openInlineSparkEditor(
    panel: HTMLElement,
    btn: HTMLButtonElement,
    id: string,
    field: "onstage_spark" | "characterStance"
  ): void {
    const item = (this.orch.state.macro.sparks || []).find((s) => s.id === id);
    if (!item || !btn.parentElement) return;
    this.activeInlineEditorCleanup?.();
    this.activeInlineEditorCleanup = null;

    const initialVal = field === "characterStance" ? String(item.characterStance || "") : item.onstage_spark;
    const ta = this.doc.createElement("textarea");
    ta.className = "nde5-dir-edit-input";
    ta.setAttribute("data-edit-spark-input", id);
    ta.setAttribute("rows", "2");
    ta.setAttribute("aria-label", field === "characterStance" ? "微调姿态指向" : "微调切口文案");
    ta.value = initialVal;
    const resize = () => {
      ta.style.height = "auto";
      ta.style.height = `${Math.max(24, ta.scrollHeight)}px`;
    };

    let pointerDown = false;
    const onDocPointerDown = (e: Event) => {
      if (e.target !== ta) pointerDown = true;
    };
    const onDocPointerUp = () => {
      pointerDown = false;
    };
    const detachPointerTrackers = () => {
      this.doc.removeEventListener("pointerdown", onDocPointerDown, true);
      this.doc.removeEventListener("mousedown", onDocPointerDown, true);
      this.doc.removeEventListener("pointerup", onDocPointerUp, true);
      this.doc.removeEventListener("pointercancel", onDocPointerUp, true);
      this.doc.removeEventListener("mouseup", onDocPointerUp, true);
    };
    this.doc.addEventListener("pointerdown", onDocPointerDown, true);
    this.doc.addEventListener("mousedown", onDocPointerDown, true);
    this.doc.addEventListener("pointerup", onDocPointerUp, true);
    this.doc.addEventListener("pointercancel", onDocPointerUp, true);
    this.doc.addEventListener("mouseup", onDocPointerUp, true);
    this.activeInlineEditorCleanup = detachPointerTrackers;

    let closed = false;
    const close = (save: boolean, deferForPointer = false) => {
      if (closed) return;
      closed = true;
      detachPointerTrackers();
      if (this.activeInlineEditorCleanup === detachPointerTrackers) {
        this.activeInlineEditorCleanup = null;
      }
      const changed = save
        ? this.orch.updateSparkItem(
            id,
            field === "characterStance"
              ? { characterStance: ta.value }
              : { onstage_spark: ta.value },
            true
          )
        : false;
      const latest = (this.orch.state.macro.sparks || []).find((s) => s.id === id);
      if (field === "characterStance") {
        const nextStance = String(latest?.characterStance || "").trim();
        if (!nextStance) {
          if (ta.parentElement) ta.remove();
        } else {
          btn.textContent = `姿态指向 · ${nextStance}`;
          if (ta.parentElement) ta.replaceWith(btn);
        }
      } else {
        btn.textContent = latest ? latest.onstage_spark : item.onstage_spark;
        if (ta.parentElement) ta.replaceWith(btn);
      }
      if (changed) {
        const rawViewBtn = panel.querySelector('[data-d0-view="raw"]');
        if (rawViewBtn) {
          rawViewBtn.textContent = `原始文本${this.orch.lastD0Text ? ` (${this.orch.lastD0Text.length})` : ""}`;
        }
      }
      if (this.pendingDeferredRender) {
        this.scheduleDeferredRenderFlush(deferForPointer);
      }
    };
    ta.addEventListener("input", resize);
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(false, false);
      } else if (!e.isComposing && e.keyCode !== 229 && e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        close(true, false);
      }
    });
    ta.addEventListener("blur", () => close(true, pointerDown));
    btn.replaceWith(ta);
    resize();
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }

  private bindPanelEvents(panel: HTMLElement): void {
    // Draggable header bar with strict viewport boundary clamping
    const header = panel.querySelector(".nde5-header") as HTMLElement | null;
    if (header) {
      header.addEventListener("pointerdown", (e: PointerEvent) => {
        const targetEl = e.target as HTMLElement | null;
        if (targetEl && targetEl.closest("button, input, select, textarea, a, .nde5-menu-pop")) return;
        if (this.isPortraitOrCompact()) return;

        const startX = e.clientX;
        const startY = e.clientY;
        const startRect = panel.getBoundingClientRect();
        const offsetX = startX - startRect.left;
        const offsetY = startY - startRect.top;
        let lastLeft = startRect.left;
        let lastTop = startRect.top;
        let moved = false;
        let captured = false;

        const onMove = (ev: PointerEvent) => {
          if (!moved && Math.abs(ev.clientX - startX) + Math.abs(ev.clientY - startY) < 4) return;
          if (!moved) {
            moved = true;
            try {
              header.setPointerCapture(e.pointerId);
              captured = true;
            } catch {
              // ignore
            }
          }
          const rect = panel.getBoundingClientRect();
          const clamped = this.clampCoords(ev.clientX - offsetX, ev.clientY - offsetY, rect.width, rect.height);
          lastLeft = clamped.left;
          lastTop = clamped.top;
          panel.style.left = `${clamped.left}px`;
          panel.style.top = `${clamped.top}px`;
          panel.style.right = "auto";
        };

        const onUp = () => {
          header.removeEventListener("pointermove", onMove);
          header.removeEventListener("pointerup", onUp);
          header.removeEventListener("pointercancel", onUp);
          if (captured) {
            try {
              header.releasePointerCapture(e.pointerId);
            } catch {
              // ignore
            }
          }
          if (moved) {
            this.lastHeaderDragAt = Date.now();
            this.orch.saveUiConfig({ panelLeft: lastLeft, panelTop: lastTop });
          }
        };

        header.addEventListener("pointermove", onMove);
        header.addEventListener("pointerup", onUp);
        header.addEventListener("pointercancel", onUp);
      });
    }

    const brandTitle = panel.querySelector(".nde5-brand-title") as HTMLElement | null;
    if (brandTitle) {
      brandTitle.addEventListener("click", () => {
        const now = Date.now();
        if (now - this.lastHeaderDragAt < 300) return;
        if (now - this.brandTapLastAt > 900) {
          this.brandTapCount = 0;
        }
        this.brandTapCount += 1;
        this.brandTapLastAt = now;
        if (this.brandTapCount >= 3) {
          this.brandTapCount = 0;
          this.brandTapLastAt = 0;
          const next = !this.orch.uiConfig.sparkInlineEdit;
          this.orch.statusBanner = next ? "已开启切口编辑模式" : "已关闭切口编辑模式";
          this.orch.saveUiConfig({ sparkInlineEdit: next });
        }
      });
    }

    // (Overflow menu click-outside dismissal is handled by the single persistent listener in ensurePanel())

    panel.querySelectorAll<HTMLSelectElement>("[data-live-api]").forEach((sel) => {
      sel.addEventListener("change", () => {
        this.readApiForm(panel);
      });
    });

    // Silently persist typed API / cadence fields on blur/change so closing or refreshing never loses edits
    [
      "#nde5-brain-url",
      "#nde5-brain-key",
      "#nde5-brain-model",
      "#nde5-brain-headers",
      "#nde5-brain-maxtok",
      "#nde5-sync-url",
      "#nde5-sync-key",
      "#nde5-sync-model",
      "#nde5-sync-headers",
      "#nde5-sync-maxtok",
      "#nde5-trigger-mode",
      "#nde5-cooldown",
      "#nde5-prose-tags",
      "#nde5-strip-tags",
    ].forEach((sel) => {
      const el = panel.querySelector(sel);
      if (el) {
        el.addEventListener("change", () => {
          this.readApiForm(panel, true);
        });
      }
    });

    const budgetInp = panel.querySelector("#nde5-ctx-budget") as HTMLInputElement | null;
    if (budgetInp) {
      budgetInp.addEventListener("change", () => {
        this.readApiForm(panel);
        if (this.orch.lastContextSnapshot) {
          void this.orch.measureContextBudget();
        }
      });
    }

    panel.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (this.orch.uiConfig.activeTab === "lab") {
          this.readApiForm(panel);
        }
        this.captureLiveWritersDraft(panel);
        this.wrComposing = false;
        this.confirmResetArmed = false;
        this.menuOpen = false;
        const nextTab = btn.getAttribute("data-tab") as "play" | "board" | "atlas" | "writers" | "lab";
        if (nextTab) this.orch.saveUiConfig({ activeTab: nextTab });
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-settings-sec]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.readApiForm(panel);
        const sec = btn.getAttribute("data-settings-sec") as SettingsSectionId;
        if (sec) this.orch.saveUiConfig({ settingsSection: sec });
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-pick-theme]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const theme = btn.getAttribute("data-pick-theme") as UiThemeId;
        if (theme) this.orch.saveUiConfig({ theme });
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-pick-dock]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const dockMode = btn.getAttribute("data-pick-dock") as "edge" | "qr" | "native" | "wand";
        if (dockMode) this.orch.saveUiConfig({ dockMode });
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-pick-side]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const edgeSide = btn.getAttribute("data-pick-side") as "left" | "right";
        if (edgeSide) this.orch.saveUiConfig({ edgeSide });
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-d0-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const d0ViewMode = btn.getAttribute("data-d0-view") as "readable" | "raw";
        if (d0ViewMode) this.orch.saveUiConfig({ d0ViewMode });
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-pick-depth]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const d = Number(btn.getAttribute("data-pick-depth"));
        const injectDepth: 0 | 1 | 2 = d === 1 || d === 2 ? d : 0;
        this.readApiForm(panel);
        this.orch.updateApiSettings({ ...this.orch.apiSettings, injectDepth });
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-cadence-scope]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sc = btn.getAttribute("data-cadence-scope");
        this.cadenceScope = sc === "global" ? "global" : "chat";
        this.render();
      });
    });

    const cadenceAdvDetails = panel.querySelector("[data-cadence-adv]") as HTMLDetailsElement | null;
    if (cadenceAdvDetails) {
      cadenceAdvDetails.addEventListener("toggle", () => {
        this.cadenceAdvancedOpen = cadenceAdvDetails.open;
        const indicator = cadenceAdvDetails.querySelector("summary span:last-child");
        if (indicator) {
          indicator.textContent = cadenceAdvDetails.open ? "收起 ▴" : "展开 ▾";
        }
      });
    }

    const companionPreviewDetails = panel.querySelector(
      "[data-companion-preview]"
    ) as HTMLDetailsElement | null;
    if (companionPreviewDetails) {
      companionPreviewDetails.addEventListener("toggle", () => {
        this.companionPreviewOpen = companionPreviewDetails.open;
        const indicator = companionPreviewDetails.querySelector("summary span:last-child");
        if (indicator) {
          indicator.textContent = companionPreviewDetails.open ? "收起 ▴" : "展开 ▾";
        }
      });
    }

    panel.querySelectorAll<HTMLButtonElement>("[data-pick-d0-pressure]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const raw = btn.getAttribute("data-pick-d0-pressure");
        const scope = btn.getAttribute("data-scope") || "chat";
        const d0PressureMode: D0PressureMode =
          raw === "guided" || raw === "assertive" || raw === "auto" ? raw : "subtle";
        if (scope === "global") {
          if (panel.querySelector("#nde5-trigger-mode")) {
            this.readApiForm(panel);
          }
          this.orch.updateApiSettings({ ...this.orch.apiSettings, d0PressureMode });
        } else {
          this.orch.updateChatD0PressureMode(d0PressureMode);
        }
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-toggle-climax-blank]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const curRespect = this.orch.apiSettings.d0RespectClimaxBlank !== false;
        this.orch.updateApiSettings({
          ...this.orch.apiSettings,
          d0RespectClimaxBlank: !curRespect,
        });
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-pick-climax-blank]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const d0RespectClimaxBlank = btn.getAttribute("data-pick-climax-blank") !== "off";
        if (panel.querySelector("#nde5-trigger-mode")) {
          this.readApiForm(panel);
        }
        this.orch.updateApiSettings({ ...this.orch.apiSettings, d0RespectClimaxBlank });
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-pick-d0-wb-scan]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const d0WorldbookScan = btn.getAttribute("data-pick-d0-wb-scan") !== "off";
        if (panel.querySelector("#nde5-trigger-mode")) {
          this.readApiForm(panel);
        }
        this.orch.updateApiSettings({ ...this.orch.apiSettings, d0WorldbookScan });
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-pick-max-plot-sparks]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const d0MaxPlotSparks = sanitizeD0MaxPlotSparks(
          btn.getAttribute("data-pick-max-plot-sparks")
        );
        if (panel.querySelector("#nde5-trigger-mode")) {
          this.readApiForm(panel);
        }
        this.orch.updateApiSettings({ ...this.orch.apiSettings, d0MaxPlotSparks });
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-pick-rhythm-long]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.getAttribute("data-pick-rhythm-long") as LongArcPace;
        const scope = btn.getAttribute("data-scope") || "global";
        if (scope === "chat") {
          const cur = this.orch.getEffectiveRhythmProfile().profile;
          this.orch.updateChatRhythmProfile({ ...cur, longArcPace: val });
        } else {
          if (panel.querySelector("#nde5-trigger-mode")) {
            this.readApiForm(panel);
          }
          const cur = sanitizeRhythmProfile(this.orch.apiSettings.rhythmProfile);
          this.orch.updateApiSettings({
            ...this.orch.apiSettings,
            rhythmProfile: sanitizeRhythmProfile({ ...cur, longArcPace: val }),
          });
        }
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-pick-rhythm-scene]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.getAttribute("data-pick-rhythm-scene") as ScenePace;
        const scope = btn.getAttribute("data-scope") || "global";
        if (scope === "chat") {
          const cur = this.orch.getEffectiveRhythmProfile().profile;
          this.orch.updateChatRhythmProfile({ ...cur, scenePace: val });
        } else {
          if (panel.querySelector("#nde5-trigger-mode")) {
            this.readApiForm(panel);
          }
          const cur = sanitizeRhythmProfile(this.orch.apiSettings.rhythmProfile);
          this.orch.updateApiSettings({
            ...this.orch.apiSettings,
            rhythmProfile: sanitizeRhythmProfile({ ...cur, scenePace: val }),
          });
        }
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-pick-rhythm-turn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.getAttribute("data-pick-rhythm-turn") as TurnBeatLength;
        const scope = btn.getAttribute("data-scope") || "global";
        if (scope === "chat") {
          const cur = this.orch.getEffectiveRhythmProfile().profile;
          this.orch.updateChatRhythmProfile({ ...cur, turnBeatLength: val });
        } else {
          if (panel.querySelector("#nde5-trigger-mode")) {
            this.readApiForm(panel);
          }
          const cur = sanitizeRhythmProfile(this.orch.apiSettings.rhythmProfile);
          this.orch.updateApiSettings({
            ...this.orch.apiSettings,
            rhythmProfile: sanitizeRhythmProfile({ ...cur, turnBeatLength: val }),
          });
        }
      });
    });

    const readCurrentChatProfile = (): NarrativeProfile => {
      const base = this.orch.getEffectiveNarrativeProfile().profile;
      const noteInput = panel.querySelector(
        'input[data-nar-note="chat"]'
      ) as HTMLInputElement | null;
      return sanitizeNarrativeProfile(
        {
          ...base,
          ...(noteInput ? { customNote: noteInput.value } : {}),
        },
        { allowDarkPressure: true }
      );
    };

    panel.querySelectorAll<HTMLButtonElement>("[data-toggle-nar-panel]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.narrativeEditorOpen = !this.narrativeEditorOpen;
        this.render();
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-pick-nar-tone]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tone = btn.getAttribute("data-pick-nar-tone") as NarrativeToneId | null;
        if (!tone) return;
        const cur = readCurrentChatProfile();
        this.orch.updateChatNarrativeProfile({ ...cur, tone }, false, false);
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-toggle-nar-focus]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const focus = btn.getAttribute("data-toggle-nar-focus") as NarrativeFocusId | null;
        if (!focus) return;
        const cur = readCurrentChatProfile();
        const nextFocuses = cur.focuses.includes(focus)
          ? cur.focuses.filter((f) => f !== focus)
          : [...cur.focuses, focus];
        this.orch.updateChatNarrativeProfile({ ...cur, focuses: nextFocuses }, false, false);
      });
    });

    panel.querySelectorAll<HTMLInputElement>("[data-nar-note]").forEach((inp) => {
      let pointerDown = false;
      let ignoreNextBlur = false;
      const onDocPointerDown = (e: Event) => {
        if (e.target !== inp) pointerDown = true;
      };
      const onDocPointerUp = () => {
        pointerDown = false;
      };
      const detachPointerTrackers = () => {
        pointerDown = false;
        this.doc.removeEventListener("pointerdown", onDocPointerDown, true);
        this.doc.removeEventListener("mousedown", onDocPointerDown, true);
        this.doc.removeEventListener("pointerup", onDocPointerUp, true);
        this.doc.removeEventListener("pointercancel", onDocPointerUp, true);
        this.doc.removeEventListener("mouseup", onDocPointerUp, true);
        if (this.activeInlineEditorCleanup === detachPointerTrackers) {
          this.activeInlineEditorCleanup = null;
        }
      };
      inp.addEventListener("focus", () => {
        this.activeInlineEditorCleanup?.();
        this.doc.addEventListener("pointerdown", onDocPointerDown, true);
        this.doc.addEventListener("mousedown", onDocPointerDown, true);
        this.doc.addEventListener("pointerup", onDocPointerUp, true);
        this.doc.addEventListener("pointercancel", onDocPointerUp, true);
        this.doc.addEventListener("mouseup", onDocPointerUp, true);
        this.activeInlineEditorCleanup = detachPointerTrackers;
      });
      const saveNote = (silent: boolean, waitForPointerUp: boolean) => {
        const cur = this.orch.getEffectiveNarrativeProfile().profile;
        const nextVal = inp.value.trim().slice(0, 300);
        const changed = nextVal !== (cur.customNote || "");
        if (changed) {
          this.orch.updateChatNarrativeProfile({ ...cur, customNote: nextVal }, false, silent);
          if (silent) {
            this.pendingDeferredRender = true;
          }
        }
        if (this.pendingDeferredRender) {
          this.scheduleDeferredRenderFlush(waitForPointerUp);
        }
      };
      // Save silently on blur so we NEVER tear down panel DOM mid-click (desktop, Safari/iOS, WebViews),
      // then defer UI summary sync until pointerup (or flush immediately on keyboard Tab blur).
      inp.addEventListener("blur", () => {
        const deferForPointer = pointerDown;
        detachPointerTrackers();
        if (ignoreNextBlur) {
          ignoreNextBlur = false;
          return;
        }
        saveNote(true, deferForPointer);
      });
      inp.addEventListener("keydown", (e) => {
        if (!e.isComposing && e.keyCode !== 229 && e.key === "Enter") {
          e.preventDefault();
          ignoreNextBlur = true;
          detachPointerTrackers();
          inp.blur();
          saveNote(false, false);
        }
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-reset-chat-nar]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (hasActiveNarrativeModules(this.orch.apiSettings.defaultNarrativeProfile)) {
          this.orch.updateApiSettings(
            {
              ...this.orch.apiSettings,
              defaultNarrativeProfile: { tone: "auto", focuses: [], customNote: "" },
            },
            { silent: true }
          );
        }
        this.orch.updateChatNarrativeProfile(null, false);
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-replan-chat-nar]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cur = readCurrentChatProfile();
        const eff = this.orch.getEffectiveNarrativeProfile();
        if (eff.isChatOverride || (cur.customNote || "") !== (eff.profile.customNote || "")) {
          this.orch.updateChatNarrativeProfile(cur, true);
        } else {
          const kind = this.orch.state.macro.initialized ? "brain_tick" : "brain_init";
          void this.orch.runBrain(kind, true, "玩家按当前叙事基调与重点加强模块触发推演");
        }
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-pick-role]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const role = btn.getAttribute("data-pick-role") === "user" ? "user" : "system";
        this.readApiForm(panel);
        this.orch.updateApiSettings({ ...this.orch.apiSettings, injectRole: role });
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-pick-extmem]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const enabled = btn.getAttribute("data-pick-extmem") !== "off";
        this.readApiForm(panel);
        this.orch.updateApiSettings({ ...this.orch.apiSettings, externalMemoryBridge: enabled });
        if (this.orch.lastContextSnapshot) {
          void this.orch.measureContextBudget();
        }
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-model-chan]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.readApiForm(panel);
        const chan = btn.getAttribute("data-model-chan") as "brain" | "sync";
        if (chan) {
          this.modelChannel = chan;
          this.render();
        }
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-pick-provider]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const provider = btn.getAttribute("data-pick-provider") as ApiProvider;
        const prefix = this.modelChannel === "brain" ? "brain" : "sync";
        const hidden = panel.querySelector(`#nde5-${prefix}-provider`) as HTMLInputElement | null;
        if (hidden && provider) {
          hidden.value = provider;
          this.readApiForm(panel);
        }
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-pick-budget]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const valStr = btn.getAttribute("data-pick-budget");
        const inp = panel.querySelector("#nde5-ctx-budget") as HTMLInputElement | null;
        if (inp && valStr) {
          inp.value = valStr;
          this.readApiForm(panel);
          if (this.orch.lastContextSnapshot) {
            void this.orch.measureContextBudget();
          }
        }
      });
    });

    const meterRoot = panel.querySelector("[data-meter-root]") as HTMLElement | null;
    if (meterRoot) {
      const foot = meterRoot.querySelector("[data-meter-foot]") as HTMLElement | null;
      const defaultFootTpl = meterRoot.querySelector("[data-meter-default-foot]") as HTMLTemplateElement | null;
      const defaultFootHtml = defaultFootTpl ? defaultFootTpl.innerHTML : foot ? foot.innerHTML : "";
      const defaultFootClass = (foot?.getAttribute("data-default-cls") || "nde5-meter-foot").trim();
      const allSegEls = Array.from(meterRoot.querySelectorAll<HTMLElement>("[data-meter-seg]"));

      const applyMeterFocus = (key: string | null) => {
        for (const el of allSegEls) {
          const elKey = el.getAttribute("data-meter-seg");
          el.classList.toggle("is-dim", Boolean(key && elKey !== key));
          el.classList.toggle("is-active", Boolean(key && elKey === key));
        }
        if (foot) {
          if (key) {
            const match = allSegEls.find((el) => el.getAttribute("data-meter-seg") === key);
            const detail = match?.getAttribute("data-meter-detail") || "";
            const sepIdx = detail.indexOf(" · ");
            foot.className = "nde5-meter-foot";
            foot.innerHTML =
              sepIdx > 0
                ? `<span><strong>${esc(detail.slice(0, sepIdx))}</strong>${esc(detail.slice(sepIdx))}</span>`
                : `<span>${esc(detail)}</span>`;
          } else {
            foot.className = defaultFootClass;
            foot.innerHTML = defaultFootHtml;
            foot.querySelectorAll<HTMLButtonElement>("[data-pick-budget]").forEach((upBtn) => {
              upBtn.addEventListener("click", () => {
                const valStr = upBtn.getAttribute("data-pick-budget");
                const inp = panel.querySelector("#nde5-ctx-budget") as HTMLInputElement | null;
                if (inp && valStr) {
                  inp.value = valStr;
                  this.readApiForm(panel);
                  void this.orch.measureContextBudget();
                }
              });
            });
          }
        }
      };

      allSegEls.forEach((el) => {
        const segKey = el.getAttribute("data-meter-seg");
        if (!segKey) return;
        el.addEventListener("mouseenter", () => applyMeterFocus(segKey));
        el.addEventListener("mouseleave", () => applyMeterFocus(this.selectedMeterSeg));
        el.addEventListener("click", () => {
          this.selectedMeterSeg = this.selectedMeterSeg === segKey ? null : segKey;
          applyMeterFocus(this.selectedMeterSeg);
        });
      });
    }

    panel.querySelectorAll<HTMLButtonElement>("[data-pick-trigger]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.getAttribute("data-pick-trigger") as BrainTriggerMode | null;
        const hidden = panel.querySelector("#nde5-trigger-mode") as HTMLInputElement | null;
        if (hidden && mode) {
          hidden.value = mode;
          this.readApiForm(panel);
        }
      });
    });

    this.bindActionButtons(panel, panel);
    this.bindSteerSubEvents(panel);

    const wrTa = panel.querySelector("#nde5-wr-input") as HTMLTextAreaElement | null;
    if (wrTa) {
      wrTa.addEventListener("input", () => {
        this.setWritersDraft(wrTa.value, this.orch.state.chatBindingKey);
      });
      wrTa.addEventListener("compositionstart", () => {
        this.wrComposing = true;
      });
      wrTa.addEventListener("compositionend", () => {
        this.wrComposing = false;
        this.setWritersDraft(wrTa.value, this.orch.state.chatBindingKey);
        if (this.pendingDeferredRender) {
          this.pendingDeferredRender = false;
          this.render();
        }
      });
      wrTa.addEventListener("keydown", (e) => {
        if (!e.isComposing && !this.wrComposing && e.key === "Enter" && !e.shiftKey) {
          if (this.orch.busyKind) {
            e.preventDefault();
            return;
          }
          if (wrTa.value.trim()) {
            e.preventDefault();
            const q = wrTa.value;
            this.wrComposing = false;
            wrTa.value = "";
            this.setWritersDraft("", this.orch.state.chatBindingKey);
            void this.orch.sendWritersRoomMessage(q);
          }
        }
      });
    }

    panel.querySelectorAll<HTMLSelectElement>("[data-pick-model]").forEach((sel) => {
      sel.addEventListener("change", () => {
        const target = sel.getAttribute("data-pick-model");
        const chosen = sel.value.trim();
        if (!chosen) return;
        const inp = panel.querySelector(
          target === "sync" ? "#nde5-sync-model" : "#nde5-brain-model"
        ) as HTMLInputElement | null;
        if (inp) inp.value = chosen;
        this.readApiForm(panel);
      });
    });

    const dirInp = panel.querySelector("#nde5-dir-input") as HTMLInputElement | null;
    if (dirInp) {
      dirInp.addEventListener("keydown", (e) => {
        if (!e.isComposing && e.key === "Enter" && dirInp.value.trim()) {
          e.preventDefault();
          const txt = dirInp.value;
          dirInp.value = "";
          this.orch.addDirective(txt);
        }
      });
    }

    panel.querySelectorAll<HTMLButtonElement>("[data-toggle-dir]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-toggle-dir");
        if (id) this.orch.toggleDirective(id);
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-edit-dir]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-edit-dir");
        if (id) this.openInlineDirectiveEditor(panel, btn, id);
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-del-dir]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-del-dir");
        if (id) this.orch.removeDirective(id);
      });
    });

    this.bindSpoilerButtons(panel);
    this.bindDebugLogControls(panel);

    panel.querySelectorAll<HTMLButtonElement>("[data-pick-spark-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-pick-spark-id");
        if (id) this.orch.toggleManualPickSpark(id);
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-edit-spark-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-edit-spark-id");
        const field =
          btn.getAttribute("data-edit-spark-field") === "characterStance"
            ? "characterStance"
            : "onstage_spark";
        if (id) this.openInlineSparkEditor(panel, btn, id, field);
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-del-board-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const col = btn.getAttribute("data-del-board-col") as
          | "threads"
          | "characterArcs"
          | "seeds"
          | "clocks"
          | "sparks"
          | "coldMilestones"
          | "plantedTraces"
          | null;
        const id = btn.getAttribute("data-del-board-id") || "";
        if (col && id) this.orch.deleteBoardItem(col, id);
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-adopt-prop]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mId = btn.getAttribute("data-adopt-msg") || "";
        const pId = btn.getAttribute("data-adopt-prop") || "";
        if (mId && pId) this.orch.adoptWritersProposal(mId, pId);
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-apply-l3-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mId = btn.getAttribute("data-apply-l3-msg") || "";
        const kind = btn.getAttribute("data-apply-l3-kind") === "tone" ? "tone" : "focus";
        const id = btn.getAttribute("data-apply-l3-id") as
          | NarrativeToneId
          | NarrativeFocusId
          | null;
        if (mId && id) this.orch.applyWritersRoomL3Suggestion(mId, kind, id);
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-adopt-directed-msg]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mId = btn.getAttribute("data-adopt-directed-msg") || "";
        if (mId) {
          this.directedEditorOpen = false;
          this.orch.adoptWritersDirectedDraft(mId);
        }
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-toggle-strip-tag]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tag = btn.getAttribute("data-toggle-strip-tag") || "";
        if (!tag) return;
        this.readApiForm(panel, true);
        this.orch.toggleCustomStripTag(tag);
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-toggle-ignore-wb]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const bookName = btn.getAttribute("data-toggle-ignore-wb") || "";
        if (!bookName) return;
        this.readApiForm(panel, true);
        this.orch.toggleIgnoredWorldbook(bookName);
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-read-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextTab = btn.getAttribute("data-read-tab");
        if (nextTab === "turns" || nextTab === "worldbook" || nextTab === "memory") {
          this.readPreviewTab = nextTab;
          this.render();
        }
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-read-toggle-floor]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const fl = Number(btn.getAttribute("data-read-toggle-floor"));
        if (!Number.isFinite(fl)) return;
        this.readPreviewExpandedFloor = this.readPreviewExpandedFloor === fl ? -1 : fl;
        this.render();
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-read-floor-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const raw = btn.getAttribute("data-read-floor-mode") || "";
        const [flStr, mode] = raw.split(":");
        const fl = Number(flStr);
        if (!Number.isFinite(fl) || (mode !== "read" && mode !== "raw")) return;
        this.readPreviewFloorMode.set(fl, mode);
        this.readPreviewExpandedFloor = fl;
        this.render();
      });
    });
  }

  private bindSteerSubEvents(scope: HTMLElement): void {
    scope.querySelectorAll<HTMLButtonElement>("[data-reject-capsule]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cap = btn.getAttribute("data-reject-capsule") || "";
        if (cap) {
          this.steerOpen = false;
          void this.orch.rejectAndReplan(cap);
        }
      });
    });

    const rejectInp = scope.querySelector("#nde5-reject-input") as HTMLInputElement | null;
    if (rejectInp) {
      rejectInp.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229 && rejectInp.value.trim()) {
          e.preventDefault();
          const reason = rejectInp.value.trim();
          rejectInp.value = "";
          this.steerOpen = false;
          void this.orch.rejectAndReplan(reason);
        }
      });
    }
  }

  private bindSpoilerButtons(scope: HTMLElement): void {
    scope.querySelectorAll<HTMLButtonElement>("[data-spoiler]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-spoiler");
        if (!id) return;
        if (this.revealedSpoilers.has(id)) this.revealedSpoilers.delete(id);
        else this.revealedSpoilers.add(id);
        const seed = this.orch.state.macro.seeds.find((item) => item.id === id);
        const row = btn.closest("[data-seed-row]") as HTMLElement | null;
        if (seed && row) {
          row.innerHTML = this.renderSeedRowInnerHtml(seed);
          this.bindSpoilerButtons(row);
          row.querySelectorAll<HTMLButtonElement>("[data-del-board-id]").forEach((delBtn) => {
            delBtn.addEventListener("click", () => {
              const delId = delBtn.getAttribute("data-del-board-id") || "";
              if (delId) this.orch.deleteBoardItem("seeds", delId);
            });
          });
        } else {
          this.render();
        }
      });
    });
  }

  private bindDebugLogControls(scope: HTMLElement): void {
    scope.querySelectorAll<HTMLButtonElement>("[data-debug-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-debug-id") || "";
        const prevId = this.expandedDebugId;
        this.expandedDebugId = prevId === id ? "" : id;
        const panel = this.doc.getElementById(PANEL_ID);
        if (panel) {
          const toPatch = new Set<string>();
          if (prevId) toPatch.add(prevId);
          if (id) toPatch.add(id);
          let patchedAll = true;
          for (const targetId of toPatch) {
            const lg = this.orch.state.debugLogs.find((item) => item.id === targetId);
            const card = panel.querySelector(`[data-log-card="${targetId}"]`) as HTMLElement | null;
            if (lg && card) {
              card.innerHTML = this.renderDebugLogCardInnerHtml(lg);
              this.bindDebugLogControls(card);
            } else if (lg) {
              patchedAll = false;
            }
          }
          if (patchedAll) return;
        }
        this.render();
      });
    });

    scope.querySelectorAll<HTMLButtonElement>("[data-del-debug]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-del-debug") || "";
        if (!id) return;
        if (this.expandedDebugId === id) this.expandedDebugId = "";
        this.orch.deleteDebugLog(id);
      });
    });
  }

  private bindActionButtons(scope: HTMLElement, panel: HTMLElement): void {
    scope.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        const act = btn.getAttribute("data-act");
        if (act === "toggle-menu") {
          ev.stopPropagation();
          this.menuOpen = !this.menuOpen;
          const slot = panel.querySelector('[data-slot="menu-wrap"]') as HTMLElement | null;
          if (slot) {
            slot.innerHTML = this.renderMenuWrapInnerHtml(Boolean(this.orch.busyKind));
            this.bindActionButtons(slot, panel);
          } else {
            this.render();
          }
          return;
        }
        if (act !== "reset-chat" && this.confirmResetArmed) {
          this.confirmResetArmed = false;
          this.toastDismissed = true;
          panel.querySelector(".nde5-toast-confirm")?.remove();
        }
        if (act === "close-panel") {
          if (this.orch.uiConfig.activeTab === "lab") {
            this.readApiForm(panel, true);
          }
          this.captureLiveWritersDraft(panel);
          this.wrComposing = false;
          this.menuOpen = false;
          this.orch.saveUiConfig({ panelOpen: false });
        } else if (act === "dismiss-toast") {
          this.confirmResetArmed = false;
          this.toastDismissed = true;
          if (this.toastTimer) {
            clearTimeout(this.toastTimer);
            this.toastTimer = null;
          }
          panel.querySelector(".nde5-toast")?.remove();
        } else if (act === "toggle-enabled") {
          this.orch.setEnabled(!this.orch.state.enabled);
        } else if (act === "toggle-steer") {
          this.steerOpen = !this.steerOpen;
          const slot = panel.querySelector('[data-slot="steer-area"]') as HTMLElement | null;
          if (slot) {
            slot.innerHTML = this.renderSteerAreaInnerHtml(Boolean(this.orch.busyKind));
            this.bindActionButtons(slot, panel);
            this.bindSteerSubEvents(slot);
          } else {
            this.render();
          }
        } else if (act === "toggle-vault") {
          this.vaultOpen = !this.vaultOpen;
          const slot = panel.querySelector('[data-slot="vault"]') as HTMLElement | null;
          const box = slot?.querySelector("[data-vault-box]") as HTMLElement | null;
          if (slot && box) {
            box.classList.toggle("nde5-veil-lifted", this.vaultOpen);
            const hideBtn = slot.querySelector("[data-vault-hide-btn]") as HTMLElement | null;
            const isoTag = slot.querySelector("[data-vault-iso-tag]") as HTMLElement | null;
            const contentEl = slot.querySelector("[data-vault-content]") as HTMLElement | null;
            const curtainEl = slot.querySelector("[data-vault-curtain]") as HTMLElement | null;
            const openBtn = slot.querySelector("[data-vault-open-btn]") as HTMLElement | null;
            const mainText = slot.querySelector("[data-vault-main-text]") as HTMLElement | null;
            if (hideBtn) hideBtn.classList.toggle("nde5-hidden", !this.vaultOpen);
            if (isoTag) isoTag.classList.toggle("nde5-hidden", this.vaultOpen);
            if (contentEl) {
              if (this.vaultOpen) contentEl.removeAttribute("aria-hidden");
              else contentEl.setAttribute("aria-hidden", "true");
            }
            if (curtainEl) {
              if (this.vaultOpen) curtainEl.setAttribute("aria-hidden", "true");
              else curtainEl.removeAttribute("aria-hidden");
            }
            if (openBtn) {
              if (this.vaultOpen) openBtn.setAttribute("tabindex", "-1");
              else openBtn.removeAttribute("tabindex");
            }
            if (mainText && mainText.getAttribute("data-has-vault") === "0") {
              mainText.textContent = this.vaultOpen
                ? "（暂无后台底牌记录）"
                : "暗线底牌与远期后手仅存后台，永远与台前 @D0 物理隔离，防止剧透或角色提前抢答。";
            }
          } else {
            this.render();
          }
        } else if (act === "toggle-key-vis") {
          this.readApiForm(panel, true);
          this.showApiKey = !this.showApiKey;
          const prefix = this.modelChannel === "brain" ? "brain" : "sync";
          const keyInp = panel.querySelector(`#nde5-${prefix}-key`) as HTMLInputElement | null;
          if (keyInp) {
            keyInp.type = this.showApiKey ? "text" : "password";
            btn.innerHTML = iconEye(this.showApiKey);
          } else {
            this.render();
          }
        } else if (act === "toggle-advanced") {
          this.readApiForm(panel, true);
          this.advancedOpen = !this.advancedOpen;
          const slot = panel.querySelector('[data-slot="advanced-accordion"]') as HTMLElement | null;
          if (slot) {
            slot.innerHTML = this.renderAdvancedAccordionInnerHtml();
            this.bindActionButtons(slot, panel);
            slot.querySelectorAll<HTMLSelectElement>("[data-live-api]").forEach((sel) => {
              sel.addEventListener("change", () => {
                this.readApiForm(panel);
              });
            });
            slot.querySelectorAll("input, textarea").forEach((el) => {
              el.addEventListener("change", () => {
                this.readApiForm(panel, true);
              });
            });
          } else {
            this.render();
          }
        } else if (act === "abort-active") {
          this.orch.abortActiveTask();
        } else if (act === "brain-init") {
          this.menuOpen = false;
          void this.orch.runBrain("brain_init", true);
        } else if (act === "brain-tick") {
          this.menuOpen = false;
          void this.orch.runBrain("brain_tick", true);
        } else if (act === "micro-sync") {
          this.menuOpen = false;
          void this.orch.runMicroSync(true);
        } else if (act === "reset-chat") {
          if (!this.confirmResetArmed) {
            this.confirmResetArmed = true;
            this.menuOpen = false;
            this.orch.statusBanner = "再点一次「确认清空本聊」将重置生态板、日志与 @D0（保留 API 配置）";
            this.render();
          } else {
            this.confirmResetArmed = false;
            this.menuOpen = false;
            this.expandedDebugId = "";
            const liveWr = panel.querySelector("#nde5-wr-input") as HTMLTextAreaElement | null;
            if (liveWr) liveWr.value = "";
            this.setWritersDraft("", this.orch.state.chatBindingKey);
            this.orch.resetChatState();
          }
        } else if (act === "clear-logs") {
          this.expandedDebugId = "";
          this.orch.clearDebugLogs();
        } else if (act === "clear-wr") {
          this.orch.clearWritersRoom();
        } else if (act === "retract-wr") {
          const restored = this.orch.retractLastWritersTurn();
          if (restored) {
            this.setWritersDraft(restored, this.orch.state.chatBindingKey);
            const wrInput = panel.querySelector("#nde5-wr-input") as HTMLTextAreaElement | null;
            if (wrInput) {
              wrInput.value = restored;
              wrInput.focus();
              const len = restored.length;
              try {
                wrInput.setSelectionRange(len, len);
              } catch {
                // ignore
              }
            }
          }
        } else if (act === "regen-wr") {
          void this.orch.regenerateLastWritersReply();
        } else if (act === "replan-wr") {
          void this.orch.replanFromWritersRoom();
        } else if (act === "add-directive") {
          const inp = panel.querySelector("#nde5-dir-input") as HTMLInputElement | null;
          if (inp && inp.value.trim()) {
            const txt = inp.value;
            inp.value = "";
            this.orch.addDirective(txt);
          }
        } else if (act === "send-wr") {
          const ta = panel.querySelector("#nde5-wr-input") as HTMLTextAreaElement | null;
          if (ta && ta.value.trim()) {
            const q = ta.value;
            this.wrComposing = false;
            ta.value = "";
            this.setWritersDraft("", this.orch.state.chatBindingKey);
            void this.orch.sendWritersRoomMessage(q);
          }
        } else if (act === "save-api") {
          const { syncedServer } = this.readApiForm(panel, false, true);
          this.orch.testResultMsg = syncedServer
            ? "✅ 已交给酒馆保存，请保护好当前账号的设置和备份"
            : "⚠️ 当前配置已生效，未能确认酒馆保存。刷新后可能需要重填。";
          this.orch.statusBanner = syncedServer ? "已交给酒馆保存" : "仅本次生效，保存未确认";
          this.orch.emit();
        } else if (act === "test-brain") {
          this.readApiForm(panel);
          void this.orch.testApiConnection("brain");
        } else if (act === "test-sync") {
          this.readApiForm(panel);
          void this.orch.testApiConnection("sync");
        } else if (act === "fetch-brain-models") {
          this.readApiForm(panel);
          void this.orch.fetchModelsFor("brain");
        } else if (act === "fetch-sync-models") {
          this.readApiForm(panel);
          void this.orch.fetchModelsFor("sync");
        } else if (act === "open-export" || act === "copy-export") {
          this.triggerTauriSafeCopy(true);
        } else if (act === "download-export") {
          this.downloadExportMarkdown();
        } else if (act === "export-eval-snapshot") {
          void this.downloadEvalSnapshotJson();
        } else if (act === "reject-replan") {
          const inp = panel.querySelector("#nde5-reject-input") as HTMLInputElement | null;
          const reason = (inp?.value || "").trim() || "方向不对味，另辟蹊径";
          if (inp) inp.value = "";
          this.steerOpen = false;
          void this.orch.rejectAndReplan(reason);
        } else if (act === "measure-context-budget") {
          this.readApiForm(panel, true);
          this.selectedMeterSeg = null;
          void this.orch.measureContextBudget();
        } else if (act === "toggle-read-preview") {
          this.readApiForm(panel, true);
          this.readPreviewOpen = !this.readPreviewOpen;
          this.render();
        } else if (act === "refresh-read-preview") {
          this.readApiForm(panel, true);
          this.render();
        } else if (act === "focus-filter-rules") {
          const stripInp = panel.querySelector("#nde5-strip-tags") as HTMLInputElement | null;
          if (stripInp) {
            stripInp.scrollIntoView({ behavior: "smooth", block: "center" });
            stripInp.focus();
          }
        } else if (act === "strip-all-detected-tags") {
          this.readApiForm(panel, true);
          this.orch.stripAllDetectedChatTags();
        } else if (act === "goto-read-preview") {
          this.cadenceAdvancedOpen = true;
          this.readPreviewOpen = true;
          this.orch.saveUiConfig({ activeTab: "lab", settingsSection: "cadence" });
          this.render();
          const previewEl = panel.querySelector("[data-read-preview-root]") as HTMLElement | null;
          if (previewEl) {
            previewEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
          }
        } else if (act === "goto-tag-radar") {
          this.cadenceAdvancedOpen = true;
          this.orch.saveUiConfig({ activeTab: "lab", settingsSection: "cadence" });
          this.render();
        } else if (act === "dismiss-tag-alert") {
          this.dismissedTagAlertSig = btn.getAttribute("data-alert-sig") || "";
          this.render();
        } else if (act === "rescan-chat-tags") {
          this.readApiForm(panel, true);
          this.orch.getDetectedChatTags(true);
          this.render();
        } else if (act === "rescan-worldbooks") {
          this.readApiForm(panel, true);
          void this.orch.rescanDetectedWorldbooks();
        } else if (act === "clear-decelerate") {
          this.orch.clearDecelerateMode();
        } else if (act === "pause-directed") {
          this.directedEditorOpen = false;
          this.orch.pauseDirectedSequence();
        } else if (act === "resume-directed") {
          this.directedEditorOpen = false;
          this.orch.resumeDirectedSequence();
        } else if (act === "toggle-edit-directed") {
          this.directedEditorOpen = !this.directedEditorOpen;
          this.render();
        } else if (act === "cancel-edit-directed") {
          this.directedEditorOpen = false;
          this.render();
        } else if (act === "save-edit-directed") {
          const goalInputs = Array.from(
            panel.querySelectorAll<HTMLInputElement>("[data-directed-edit-goal]")
          );
          const editedBeats: Array<{ goal: string; onstageCue?: string }> = [];
          for (const gInp of goalInputs) {
            const idxAttr = gInp.getAttribute("data-directed-edit-goal") || "";
            const cInp = panel.querySelector(
              `[data-directed-edit-cue="${idxAttr}"]`
            ) as HTMLInputElement | null;
            const goal = gInp.value.trim();
            if (!goal) continue;
            const onstageCue = (cInp?.value || "").trim();
            editedBeats.push({ goal, ...(onstageCue ? { onstageCue } : {}) });
          }
          if (editedBeats.length > 0) {
            this.directedEditorOpen = false;
            this.orch.editDirectedRemainingBeats(editedBeats);
          }
        } else if (act === "abort-directed") {
          this.directedEditorOpen = false;
          this.orch.abortDirectedSequence();
        } else if (act === "reset-chat-pacing") {
          this.orch.resetChatPacingOverrides();
        } else if (act === "copy-companion-style") {
          this.copyCompanionStyleSnippet();
        } else if (act === "close-export") {
          this.showExportDrawer = false;
          this.exportNotice = "";
          this.render();
        }
      });
    });
  }
}
