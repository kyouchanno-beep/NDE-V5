/**
 * Read-Only External Memory Bridge (NDE V5.1.4):
 * - Auto-probes SillyTavern long-term memory plugins strictly in read-only mode (zero writes, zero mutations):
 *   1. ST-BaiBai-Book (`topWindow.STBaiBaiBook`: `getHistory({ before })` + `getSnapshot()`)
 *   2. MemoGraph (live `${account}::${characterKey}::${chat}` resolution + read-only IndexedDB `memograph-v1`: `deltas` / `chapters` / `overrides`)
 *   3. AlbusKen/shujuku ACU (`topWindow.AutoCardUpdaterAPI` / `AutoCardUpdaterV2API`: `exportTableAsJson()`)
 *   4. SillyTavern native Summarize fallback (`chatMetadata.extensions.summarize.memory`)
 * - Strictly budgeted with prose-mentioned entity prioritization so 200+ floor databases NEVER overflow Brain context.
 * - Intended ONLY for backstage Brain & Writers' Room prompts (NEVER injected into Sync or @D0).
 */

export interface ExternalMemorySnapshot {
  /** Human-readable names of external memory providers that contributed data. */
  sources: string[];
  /** Multi-layer compressed earlier chronicle (strictly prior to recent prose window). */
  chronicleText: string;
  /** Compact structured factual ledger (timeline, active plans/hooks, NPC awareness, key tasks/entities). */
  ledgerText: string;
  /** True when chronicleText covers earlier floors reliably so redundant early `<summary>` lines can be skipped. */
  replacesEarlySummaries: boolean;
}

export interface HarvestExternalMemoryOptions {
  /** Top/host window where SillyTavern extensions register global APIs. */
  topWindow?: Record<string, any> | null;
  /** Live SillyTavern context (used for read-only native summarize fallback). */
  stContext?: Record<string, any> | null;
  /** Floor index where the recent full-prose window begins (chronicle fetches strictly `< beforeFloor`). */
  beforeFloor: number;
  /** Recent story text used to prioritize mentioned NPCs/tasks/entities inside large snapshots. */
  recentScanText?: string;
  /** Maximum characters for external chronicle text. */
  maxChronicleChars?: number;
  /** Maximum characters for external structured ledger text. */
  maxLedgerChars?: number;
  /** Master switch (false disables all external memory probing immediately). */
  enabled?: boolean;
  /** Optional IndexedDB factory override (used for legacy MemoGraph probing & unit tests). */
  indexedDB?: IDBFactory | null;
  /** Optional fetch implementation override (used for ChronoWeave v2 local file store & unit tests). */
  fetchImpl?: typeof fetch | null;
}

const ACU_SKIP_TABLE_RE =
  /(?:更新规则|填表规则|提示词|模板|系统配置|表头说明|格式说明|NSFW元数据|样式|UI|剧情推进|格林推演|prompt|template|config)/i;

const ACU_CHRONICLE_TABLE_RE =
  /(?:纪要|总结|大事记|编年史|剧情回顾|历史记录|chronicle|summary|history)/i;

const ACU_LEDGER_TABLE_RE =
  /(?:全局|世界|状态|主角|重要角色|人物|角色|关系|NPC|任务|事件|悬念|契约|约定|目标|计划|阵营|势力|地点|场景|物品|道具|背包|技能|global|world|status|state|protagonist|character|npc|relation|quest|event|plan|hook|faction|location|item|inventory|skill)/i;

const DONE_STATUS_RE =
  /^(?:done|completed|complete|finished|resolved|closed|cancelled|canceled|failed|abandoned|archived|expired|已完结|已完成|已解决|已了结|已取消|已作废|已废弃|已失败|已结束|已过期)(?:$|\s|[\(（\[【:：,，。;；\-—])/i;

const OPEN_DEFAULT_STATUS_RE = /^(?:open|active|ongoing|in_progress|进行中|未了结|开启)$/i;

const EMPTY_CELL_RE = /^(?:-|—|--|无|暂无|未知|无变化|n\/a|none|null|undefined)$/i;

const NPC_INTERNAL_SKIP_KEYS = new Set([
  "id",
  "name",
  "gender",
  "age",
  "ageTime",
  "follow",
  "important",
  "createdAt",
  "updatedAt",
  "affinityInner",
  "affinityOuter",
  "affinityNote",
]);

const AFFINITY_INNER_LABELS: Record<number, string> = {
  [-2]: "强烈反感",
  [-1]: "不喜欢",
  [0]: "无明显好恶",
  [1]: "有好感",
  [2]: "感情深厚",
};

const AFFINITY_OUTER_LABELS: Record<number, string> = {
  [-2]: "明显敌对",
  [-1]: "冷淡疏远",
  [0]: "中性克制",
  [1]: "友善亲近",
  [2]: "明显亲近",
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function cleanInline(val: unknown, maxLen = 140): string {
  if (val === null || val === undefined) return "";
  const s = String(val).replace(/\s+/g, " ").trim();
  if (!s) return "";
  return s.length > maxLen ? s.slice(0, maxLen - 1) + "…" : s;
}

function clipHeadTail(text: string, maxChars: number): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  if (maxChars < 120) return clean.slice(0, maxChars);
  const headCap = Math.floor(maxChars * 0.28);
  const tailCap = maxChars - headCap - 24;
  return `${clean.slice(0, headCap).trimEnd()}\n…[中段省略]…\n${clean.slice(-tailCap).trimStart()}`;
}

function formatCompactValue(val: unknown, maxLen = 120): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
    const s = cleanInline(val, maxLen);
    return EMPTY_CELL_RE.test(s) ? "" : s;
  }
  if (Array.isArray(val)) {
    const items = val
      .slice(0, 6)
      .map((item) => formatCompactValue(item, 48))
      .filter(Boolean);
    if (items.length === 0) return "";
    const joined = items.join("、") + (val.length > 6 ? `…(+${val.length - 6})` : "");
    return cleanInline(joined, maxLen);
  }
  if (isPlainObject(val)) {
    const pairs: string[] = [];
    for (const [k, v] of Object.entries(val)) {
      if (pairs.length >= 4) break;
      const fv = formatCompactValue(v, 48);
      if (fv) pairs.push(`${k}:${fv}`);
    }
    return cleanInline(pairs.join("｜"), maxLen);
  }
  return "";
}

function pickFirstValue(obj: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    if (Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined && obj[k] !== null) {
      return obj[k];
    }
  }
  return undefined;
}

function isMentioned(name: string, recentLower: string): boolean {
  const clean = name.trim().toLowerCase();
  if (clean.length < 2 || !recentLower) return false;
  return recentLower.includes(clean);
}

// ============================================================================
// Bridge A: ST-BaiBai-Book (`STBaiBaiBook`)
// ============================================================================

function normalizeBaiBaiHistoryResult(raw: unknown): { text: string; reliableCoverage: boolean } {
  if (!raw) return { text: "", reliableCoverage: false };
  if (typeof raw === "string") {
    return { text: raw.trim(), reliableCoverage: raw.trim().length > 0 };
  }
  if (Array.isArray(raw)) {
    const lines = raw
      .map((item) => {
        if (typeof item === "string") return item.trim();
        if (isPlainObject(item)) {
          const range = cleanInline(
            pickFirstValue(item, ["range", "floors", "floor", "title", "label"]),
            40
          );
          const body = cleanInline(
            pickFirstValue(item, ["summary", "text", "content", "body", "note"]),
            600
          );
          if (!body) return "";
          return range ? `[${range}] ${body}` : body;
        }
        return "";
      })
      .filter(Boolean);
    return { text: lines.join("\n"), reliableCoverage: lines.length > 0 };
  }
  if (isPlainObject(raw)) {
    let reliableCoverage = true;
    const cov = raw.coverage;
    if (isPlainObject(cov)) {
      if (cov.complete === false) {
        reliableCoverage = false;
      } else if (Array.isArray(cov.missingAiFloors) && cov.missingAiFloors.length > 0) {
        reliableCoverage = false;
      } else if (typeof cov.missing === "number" && cov.missing > 0) {
        reliableCoverage = false;
      } else if (typeof cov.ratio === "number" && cov.ratio < 0.5) {
        reliableCoverage = false;
      } else if (
        typeof cov.covered === "number" &&
        typeof cov.total === "number" &&
        cov.total > 0 &&
        cov.covered / cov.total < 0.5
      ) {
        reliableCoverage = false;
      }
    }
    // Prefer relativeText (with natural "昨天/三天前" anchors) over raw absolute text
    const directText = pickFirstValue(raw, [
      "relativeText",
      "text",
      "history",
      "content",
      "markdown",
      "summary",
    ]);
    if (typeof directText === "string" && directText.trim()) {
      return { text: directText.trim(), reliableCoverage };
    }
    const listVal = pickFirstValue(raw, ["items", "entries", "nodes", "summaries"]);
    if (Array.isArray(listVal)) {
      const nested = normalizeBaiBaiHistoryResult(listVal);
      return { text: nested.text, reliableCoverage: nested.reliableCoverage && reliableCoverage };
    }
  }
  return { text: "", reliableCoverage: false };
}

function formatBaiBaiSnapshot(
  rawSnap: unknown,
  recentLower: string,
  maxChars: number
): string {
  if (!isPlainObject(rawSnap)) return "";
  const snap = (
    isPlainObject(rawSnap.snapshot)
      ? rawSnap.snapshot
      : isPlainObject(rawSnap.data)
        ? rawSnap.data
        : rawSnap
  ) as Record<string, unknown>;

  const sections: string[] = [];
  let usedChars = 0;

  const pushSection = (header: string, lines: string[]) => {
    const cleanLines = lines.map((l) => l.trim()).filter(Boolean);
    if (cleanLines.length === 0) return;
    const blockLines: string[] = [header];
    let blockLen = header.length + 1;
    for (const line of cleanLines) {
      if (usedChars + blockLen + line.length + 2 > maxChars) break;
      blockLines.push(line);
      blockLen += line.length + 1;
    }
    if (blockLines.length > 1) {
      const joined = blockLines.join("\n");
      sections.push(joined);
      usedChars += joined.length + 2;
    }
  };

  // 1) Timeline, current scene/location & sceneFocus (ST-BaiBai-Book v1 nests these under `snap.state`)
  const stateObj = isPlainObject(snap.state) ? snap.state : snap;
  const timeVal = formatCompactValue(
    pickFirstValue(stateObj, ["time", "worldTime", "inWorldTime", "currentTime", "timeline", "时间", "时间线"]) ??
      pickFirstValue(snap, ["time", "worldTime", "inWorldTime", "currentTime", "timeline", "时间", "时间线"]),
    140
  );
  const rawLocPath = pickFirstValue(stateObj, ["locationPath", "path"]) ?? pickFirstValue(snap, ["locationPath"]);
  const locPathStr =
    Array.isArray(rawLocPath) && rawLocPath.length > 0
      ? rawLocPath
          .map((seg) => cleanInline(seg, 40))
          .filter(Boolean)
          .join(" / ")
      : "";
  const locVal =
    locPathStr ||
    formatCompactValue(
      pickFirstValue(stateObj, ["location", "currentLocation", "scene", "currentScene", "place", "地点", "场景"]) ??
        pickFirstValue(snap, ["location", "currentLocation", "scene", "currentScene", "place", "地点", "场景"]),
      140
    );
  const sceneMetaLines: string[] = [];
  const metaParts = [timeVal ? `时间：${timeVal}` : "", locVal ? `地点：${locVal}` : ""].filter(Boolean);
  if (metaParts.length > 0) {
    sceneMetaLines.push(`- ${metaParts.join("｜")}`);
  }
  const rawSceneFocus = stateObj.sceneFocus ?? snap.sceneFocus;
  if (isPlainObject(rawSceneFocus)) {
    const sfParts: string[] = [];
    const sit = cleanInline(rawSceneFocus.situation ?? rawSceneFocus.currentFocus, 140);
    const participants = Array.isArray(rawSceneFocus.participants)
      ? rawSceneFocus.participants
          .map((p) => cleanInline(p, 30))
          .filter(Boolean)
          .slice(0, 8)
          .join("、")
      : "";
    const tension = cleanInline(rawSceneFocus.tension, 100);
    const pendingBeat = cleanInline(rawSceneFocus.pendingBeat, 120);
    if (sit) sfParts.push(`局面=${sit}`);
    if (participants) sfParts.push(`在场=${participants}`);
    if (tension) sfParts.push(`张力=${tension}`);
    if (pendingBeat) sfParts.push(`待发节点=${pendingBeat}`);
    if (sfParts.length > 0) {
      sceneMetaLines.push(`- 当前局势：${sfParts.join("｜")}`);
    }
  }
  if (isPlainObject(snap.protagonist)) {
    const pParts: string[] = [];
    const pId = cleanInline(snap.protagonist.identity, 50);
    const pCond = cleanInline(snap.protagonist.condition, 80);
    const pOutfit = cleanInline(snap.protagonist.outfit, 60);
    if (pId) pParts.push(`身份=${pId}`);
    if (pCond) pParts.push(`状态=${pCond}`);
    if (pOutfit) pParts.push(`着装=${pOutfit}`);
    if (pParts.length > 0) {
      sceneMetaLines.push(`- 主角现况：${pParts.join("｜")}`);
    }
  }
  if (sceneMetaLines.length > 0) {
    pushSection("▸ 时间与场景", sceneMetaLines);
  }

  // 2) Active plans / mysteries / promises / hooks (`MemPlan`: kind, content, status, targetTime)
  const rawPlans = pickFirstValue(snap, ["plans", "hooks", "mysteries", "quests", "promises", "threads", "悬念", "计划", "约定"]);
  if (rawPlans) {
    const planEntries: Array<{ text: string; priority: number }> = [];
    const list: Array<[string, unknown]> = Array.isArray(rawPlans)
      ? rawPlans.map((v, idx) => [String(idx), v])
      : isPlainObject(rawPlans)
        ? Object.entries(rawPlans)
        : [];
    for (const [k, v] of list) {
      if (typeof v === "string") {
        const clean = cleanInline(v, 140);
        if (clean) planEntries.push({ text: `- ${clean}`, priority: isMentioned(clean, recentLower) ? 0 : 1 });
        continue;
      }
      if (!isPlainObject(v)) continue;
      const status = cleanInline(pickFirstValue(v, ["status", "state", "状态"]), 30);
      if (status && DONE_STATUS_RE.test(status)) continue;
      const kindRaw = cleanInline(pickFirstValue(v, ["kind", "type", "类别"]), 20).toLowerCase();
      const kindTag =
        kindRaw === "suspense" || kindRaw === "悬念"
          ? "[悬念] "
          : kindRaw === "plan" || kindRaw === "计划"
            ? "[计划] "
            : "";
      const title = cleanInline(
        pickFirstValue(v, ["title", "name", "topic", "subject", "标题", "名称"]) ??
          (Number.isNaN(Number(k)) ? k : ""),
        60
      );
      const detail = formatCompactValue(
        pickFirstValue(v, ["content", "detail", "description", "summary", "note", "内容", "描述", "进展"]),
        140
      );
      const targetTime = cleanInline(pickFirstValue(v, ["targetTime", "deadline", "dueTime", "目标时间", "期限"]), 40);
      const nonDefaultStatus = status && !OPEN_DEFAULT_STATUS_RE.test(status) ? `[${status}]` : "";
      const mainBody = [title, detail].filter(Boolean).join("：");
      const suffixParts = [targetTime ? `目标时间=${targetTime}` : "", nonDefaultStatus].filter(Boolean);
      const line = `${kindTag}${mainBody}${suffixParts.length > 0 ? `（${suffixParts.join("｜")}）` : ""}`.trim();
      if (line) {
        const hit =
          (title && isMentioned(title, recentLower)) ||
          (detail && isMentioned(detail.slice(0, 16), recentLower));
        planEntries.push({ text: `- ${line}`, priority: hit ? 0 : 1 });
      }
    }
    planEntries.sort((a, b) => a.priority - b.priority);
    pushSection(
      "▸ 未了结悬念与计划簿",
      planEntries.slice(0, 14).map((p) => p.text)
    );
  }

  // 3) NPC Awareness & Status Ledger (real `MemNpc` fields + legacy awareness keys; prose-mentioned/important FIRST)
  const rawNpcs = pickFirstValue(snap, ["npcs", "characters", "relations", "people", "人物", "角色", "角色认知"]);
  if (rawNpcs) {
    const npcRows: Array<{ name: string; line: string; priority: number }> = [];
    const list: Array<[string, unknown]> = Array.isArray(rawNpcs)
      ? rawNpcs.map((v, idx) => [String(idx), v])
      : isPlainObject(rawNpcs)
        ? Object.entries(rawNpcs)
        : [];
    for (const [k, v] of list) {
      if (typeof v === "string") {
        const name = Number.isNaN(Number(k)) ? k : "";
        const valStr = cleanInline(v, 140);
        if (valStr) {
          const line = name ? `- ${name}：${valStr}` : `- ${valStr}`;
          const mentioned = isMentioned(name || valStr, recentLower);
          npcRows.push({ name: name || valStr.slice(0, 8), line, priority: mentioned ? 0 : 2 });
        }
        continue;
      }
      if (!isPlainObject(v)) continue;
      const name = cleanInline(
        pickFirstValue(v, ["name", "charName", "姓名", "名称"]) ?? (Number.isNaN(Number(k)) ? k : ""),
        40
      );
      if (!name) continue;
      const mentioned = isMentioned(name, recentLower);
      const isCore = v.important === true || v.follow === true;
      const parts: string[] = [];

      const title = formatCompactValue(pickFirstValue(v, ["title", "role", "identity", "身份", "职业"]), 50);
      const rel = formatCompactValue(pickFirstValue(v, ["relation", "relationship", "attitude", "impression", "关系", "态度", "立场"]), 60);
      const ties = formatCompactValue(pickFirstValue(v, ["ties", "人际关系"]), mentioned ? 80 : 48);
      const condition = formatCompactValue(pickFirstValue(v, ["condition", "health", "伤势", "身体状态"]), mentioned ? 80 : 50);
      const outfit = formatCompactValue(pickFirstValue(v, ["outfit", "着装"]), mentioned ? 60 : 0);
      const loc = formatCompactValue(pickFirstValue(v, ["location", "位置", "地点"]), 48);
      const status = formatCompactValue(pickFirstValue(v, ["status", "state", "summary", "notes", "状态", "现况"]), mentioned ? 100 : 50);

      // ST-BaiBai-Book v1 inner/outer affinity (-2..2, null/undefined = unknown -> never coerce to 0!)
      const innerRaw = v.affinityInner;
      const outerRaw = v.affinityOuter;
      const affNote = cleanInline(v.affinityNote, mentioned ? 90 : 48);
      const affParts: string[] = [];
      if (typeof innerRaw === "number" && Object.prototype.hasOwnProperty.call(AFFINITY_INNER_LABELS, innerRaw)) {
        affParts.push(`内心${AFFINITY_INNER_LABELS[innerRaw]}(${innerRaw > 0 ? `+${innerRaw}` : innerRaw})`);
      }
      if (typeof outerRaw === "number" && Object.prototype.hasOwnProperty.call(AFFINITY_OUTER_LABELS, outerRaw)) {
        affParts.push(`外在${AFFINITY_OUTER_LABELS[outerRaw]}(${outerRaw > 0 ? `+${outerRaw}` : outerRaw})`);
      }
      if (affNote) affParts.push(affNote);

      const knows = formatCompactValue(
        pickFirstValue(v, ["knows", "known", "knowledge", "knowsAboutUser", "awareness", "认知", "已知", "对玩家认知"]),
        mentioned ? 160 : 80
      );
      const deceived = formatCompactValue(
        pickFirstValue(v, [
          "believes",
          "deceived",
          "deceptions",
          "deception",
          "lies",
          "misconceptions",
          "blindspots",
          "unaware",
          "secretsKept",
          "误以为",
          "被隐瞒",
          "被骗",
          "未知",
        ]),
        mentioned ? 120 : 60
      );

      if (title) parts.push(`身份=${title}`);
      if (rel) parts.push(`关系=${rel}`);
      if (affParts.length > 0) parts.push(`好感/态度=${affParts.join("；")}`);
      if (condition) parts.push(`即时状态=${condition}`);
      if (status) parts.push(`现况=${status}`);
      if (loc) parts.push(`位置=${loc}`);
      if (ties) parts.push(`人际=${ties}`);
      if (outfit && mentioned) parts.push(`着装=${outfit}`);
      if (knows) parts.push(`已知=${knows}`);
      if (deceived) parts.push(`误以为/被瞒=${deceived}`);

      // Safe fallback excluding internal metadata keys (`id`, `name`, `gender`, `age`, etc.)
      if (parts.length === 0) {
        const safeObj: Record<string, unknown> = {};
        for (const [fk, fv] of Object.entries(v)) {
          if (NPC_INTERNAL_SKIP_KEYS.has(fk)) continue;
          safeObj[fk] = fv;
        }
        const fallback = formatCompactValue(safeObj, mentioned ? 140 : 70);
        if (fallback) parts.push(fallback);
      }
      if (parts.length > 0) {
        npcRows.push({
          name,
          line: `- ${name}：${parts.join("｜")}`,
          priority: mentioned ? 0 : isCore ? 1 : 2,
        });
      }
    }
    const prioritized = npcRows.filter((n) => n.priority <= 1).sort((a, b) => a.priority - b.priority);
    const others = npcRows.filter((n) => n.priority > 1);
    const orderedNpcs = [...prioritized, ...others.slice(0, 10)];
    const npcLines = orderedNpcs.map((n) => n.line);
    if (others.length > 10) {
      npcLines.push(`- …另有 ${others.length - 10} 名未出场角色档案`);
    }
    pushSection("▸ 角色档案与态度状态", npcLines);
  }

  // 3b) ST-BaiBai-Book v1 `knowledge` ledger (what each NPC knows or mistakenly believes about the protagonist)
  const rawKnowledge = pickFirstValue(snap, ["knowledge", "userKnowledge", "了解清单"]);
  if (rawKnowledge && usedChars < maxChars - 180) {
    const byWho = new Map<string, string[]>();
    if (Array.isArray(rawKnowledge)) {
      for (const entry of rawKnowledge) {
        if (!isPlainObject(entry)) continue;
        const who = cleanInline(pickFirstValue(entry, ["who", "npc", "name", "subject", "角色"]), 36);
        const text = cleanInline(pickFirstValue(entry, ["text", "fact", "content", "detail", "内容"]), 120);
        if (!who || !text) continue;
        const arr = byWho.get(who) || [];
        if (arr.length < 6) arr.push(text);
        byWho.set(who, arr);
      }
    } else if (isPlainObject(rawKnowledge)) {
      for (const [who, val] of Object.entries(rawKnowledge)) {
        const cleanWho = cleanInline(who, 36);
        const text = formatCompactValue(val, 180);
        if (cleanWho && text) byWho.set(cleanWho, [text]);
      }
    }
    if (byWho.size > 0) {
      const kRows = Array.from(byWho.entries())
        .map(([who, facts]) => ({
          who,
          mentioned: isMentioned(who, recentLower),
          line: `- ${who}：${facts.join("；")}`,
        }))
        .sort((a, b) => Number(b.mentioned) - Number(a.mentioned));
      pushSection(
        "▸ 角色对主角的了解清单（严守已知/未知信息边界）",
        kRows.slice(0, 12).map((r) => r.line)
      );
    }
  }

  // 4) Key items / inventory (`MemItem`: name, desc, qty, carried, location)
  const rawItems = pickFirstValue(snap, ["items", "inventory", "belongings", "物品", "道具", "背包"]);
  if (rawItems && usedChars < maxChars - 160) {
    const itemLines: Array<{ line: string; mentioned: boolean }> = [];
    const list: Array<[string, unknown]> = Array.isArray(rawItems)
      ? rawItems.map((v, idx) => [String(idx), v])
      : isPlainObject(rawItems)
        ? Object.entries(rawItems)
        : [];
    for (const [k, v] of list) {
      if (typeof v === "string") {
        const clean = cleanInline(v, 80);
        if (clean) itemLines.push({ line: `- ${clean}`, mentioned: isMentioned(clean, recentLower) });
      } else if (isPlainObject(v)) {
        const name = cleanInline(
          pickFirstValue(v, ["name", "title", "item", "名称"]) ?? (Number.isNaN(Number(k)) ? k : ""),
          40
        );
        if (!name) continue;
        const qtyVal = typeof v.qty === "number" && Number.isFinite(v.qty) ? `×${v.qty}` : "";
        const desc = formatCompactValue(
          pickFirstValue(v, ["desc", "description", "note", "status", "owner", "holder", "说明", "状态"]),
          90
        );
        const locStr = cleanInline(v.location, 40);
        const whereTag =
          v.carried === false
            ? locStr
              ? `存放:${locStr}`
              : "未随身"
            : locStr
              ? `位置:${locStr}`
              : "";
        const detailParts = [desc, whereTag].filter(Boolean);
        const head = `${name}${qtyVal}`;
        const line = detailParts.length > 0 ? `${head}：${detailParts.join("｜")}` : head;
        itemLines.push({ line: `- ${line}`, mentioned: isMentioned(name, recentLower) });
      }
    }
    itemLines.sort((a, b) => Number(b.mentioned) - Number(a.mentioned));
    pushSection(
      "▸ 关键物品变动",
      itemLines.slice(0, 12).map((i) => i.line)
    );
  }

  return sections.join("\n\n").slice(0, maxChars).trim();
}

// ============================================================================
// Bridge B: AlbusKen/shujuku ACU (`AutoCardUpdaterAPI` / `AutoCardUpdaterV2API`)
// ============================================================================

interface NormalizedAcuTable {
  name: string;
  headers: string[];
  rows: string[][];
}

function normalizeAcuTables(rawJson: unknown): NormalizedAcuTable[] {
  let parsed: unknown = rawJson;
  if (typeof rawJson === "string") {
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return [];
    }
  }
  if (!parsed || typeof parsed !== "object") return [];

  const tables: NormalizedAcuTable[] = [];
  const resolveCellCap = (tableName: string) =>
    ACU_CHRONICLE_TABLE_RE.test(tableName) ? 600 : 180;

  const pushGridTable = (name: string, grid: unknown[]) => {
    const cellCap = resolveCellCap(name);
    const cleanRows: string[][] = [];
    for (const r of grid) {
      if (Array.isArray(r)) {
        cleanRows.push(r.map((c) => cleanInline(c, cellCap)));
      }
    }
    if (cleanRows.length < 2) return;
    const headers = cleanRows[0];
    const dataRows = cleanRows.slice(1).filter((row) => row.some((cell) => cell && !EMPTY_CELL_RE.test(cell)));
    if (dataRows.length === 0) return;
    tables.push({ name, headers, rows: dataRows });
  };

  const pushObjectRowsTable = (name: string, rowsArr: Record<string, unknown>[]) => {
    const cellCap = resolveCellCap(name);
    const headersSet = new Set<string>();
    for (const r of rowsArr) {
      for (const k of Object.keys(r)) headersSet.add(k);
    }
    const headers = Array.from(headersSet);
    if (headers.length === 0) return;
    const dataRows = rowsArr
      .map((r) => headers.map((h) => formatCompactValue(r[h], cellCap)))
      .filter((row) => row.some((cell) => cell && !EMPTY_CELL_RE.test(cell)));
    if (dataRows.length === 0) return;
    tables.push({ name, headers, rows: dataRows });
  };

  const inspectEntry = (fallbackName: string, entry: unknown) => {
    if (!entry || typeof entry !== "object") return;
    if (Array.isArray(entry)) {
      if (entry.length === 0) return;
      if (Array.isArray(entry[0])) {
        pushGridTable(fallbackName, entry);
      } else if (isPlainObject(entry[0])) {
        pushObjectRowsTable(fallbackName, entry as Record<string, unknown>[]);
      }
      return;
    }
    const obj = entry as Record<string, unknown>;
    const name = cleanInline(pickFirstValue(obj, ["name", "tableName", "title", "sheetName"]) ?? fallbackName, 60);
    if (!name) return;
    if (Array.isArray(obj.content)) {
      pushGridTable(name, obj.content);
      return;
    }
    if (Array.isArray(obj.headers) && Array.isArray(obj.rows)) {
      const cellCap = resolveCellCap(name);
      const headers = obj.headers.map((h) => cleanInline(h, 40));
      const dataRows = (obj.rows as unknown[])
        .map((r) =>
          Array.isArray(r)
            ? r.map((c) => cleanInline(c, cellCap))
            : isPlainObject(r)
              ? headers.map((h) => formatCompactValue(r[h], cellCap))
              : []
        )
        .filter((row) => row.some((cell) => cell && !EMPTY_CELL_RE.test(cell)));
      if (dataRows.length > 0) {
        tables.push({ name, headers, rows: dataRows });
      }
      return;
    }
    if (Array.isArray(obj.rows) && obj.rows.length > 0 && isPlainObject(obj.rows[0])) {
      pushObjectRowsTable(name, obj.rows as Record<string, unknown>[]);
    }
  };

  if (Array.isArray(parsed)) {
    parsed.forEach((item, idx) => inspectEntry(`表${idx + 1}`, item));
  } else {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.tables)) {
      obj.tables.forEach((item, idx) => inspectEntry(`表${idx + 1}`, item));
    } else if (Array.isArray(obj.sheets)) {
      obj.sheets.forEach((item, idx) => inspectEntry(`表${idx + 1}`, item));
    } else {
      for (const [k, v] of Object.entries(obj)) {
        if (k === "mate" || k === "meta" || k === "version" || k === "config") continue;
        inspectEntry(k, v);
      }
    }
  }
  return tables;
}

function formatAcuRow(headers: string[], row: string[], skipIndexCol: boolean): string {
  const startCol = skipIndexCol ? 1 : 0;
  const parts: string[] = [];
  let lead = "";
  for (let i = startCol; i < row.length; i++) {
    const cell = row[i]?.trim() || "";
    if (!cell || EMPTY_CELL_RE.test(cell)) continue;
    const h = (headers[i] || "").trim();
    if (!lead) {
      lead = cell;
    } else {
      parts.push(h && !/^(?:row_id|id|序号|#)$/i.test(h) ? `${h}=${cell}` : cell);
    }
  }
  if (!lead) return "";
  return parts.length > 0 ? `- ${lead}：${parts.join("｜")}` : `- ${lead}`;
}

function extractFromAcuTables(
  tables: NormalizedAcuTable[],
  recentLower: string,
  needChronicle: boolean,
  maxChronicleChars: number,
  maxLedgerChars: number
): { chronicleText: string; ledgerText: string } {
  let chronicleText = "";
  const ledgerBlocks: string[] = [];
  let ledgerUsed = 0;

  for (const tbl of tables) {
    if (!tbl.name || ACU_SKIP_TABLE_RE.test(tbl.name)) continue;
    const firstHeader = (tbl.headers[0] || "").trim();
    const skipIndexCol =
      /^(?:row_id|id|序号|#|index)$/i.test(firstHeader) ||
      (tbl.rows.length > 0 && tbl.rows.every((r) => /^\d+$/.test((r[0] || "").trim())));

    // Chronicle / summary table
    if (ACU_CHRONICLE_TABLE_RE.test(tbl.name)) {
      if (!needChronicle || chronicleText) continue;
      const lines = tbl.rows
        .map((r) => formatAcuRow(tbl.headers, r, skipIndexCol))
        .filter(Boolean);
      if (lines.length === 0) continue;
      const full = lines.join("\n");
      if (full.length <= maxChronicleChars) {
        chronicleText = full;
      } else {
        // Keep earliest anchor + newest chronicle rows
        const anchor = lines[0];
        let budget = maxChronicleChars - anchor.length - 16;
        const tail: string[] = [];
        for (let i = lines.length - 1; i >= 1; i--) {
          if (budget - lines[i].length - 1 < 0) break;
          tail.unshift(lines[i]);
          budget -= lines[i].length + 1;
        }
        chronicleText = [anchor, "…[中段省略]…", ...tail].join("\n");
      }
      continue;
    }

    // High-value narrative ledger tables
    if (!ACU_LEDGER_TABLE_RE.test(tbl.name)) continue;
    if (ledgerUsed >= maxLedgerChars - 120) continue;

    const isTaskLikeTable = /(?:任务|事件|悬念|契约|约定|目标|计划|quest|event|plan|hook|task)/i.test(tbl.name);
    const statusColIdx = isTaskLikeTable
      ? tbl.headers.findIndex((h) => /(?:状态|进度|status|state)/i.test(h.trim()))
      : -1;

    const formattedRows = tbl.rows
      .filter((r) => {
        if (statusColIdx >= 0) {
          const stVal = cleanInline(r[statusColIdx], 40);
          if (stVal && DONE_STATUS_RE.test(stVal)) return false;
        }
        return true;
      })
      .map((r) => {
        const line = formatAcuRow(tbl.headers, r, skipIndexCol);
        const leadCol = (r[skipIndexCol ? 1 : 0] || "").trim();
        return {
          line,
          mentioned: isMentioned(leadCol, recentLower),
        };
      })
      .filter((x) => Boolean(x.line));

    if (formattedRows.length === 0) continue;

    const mentionedRows = formattedRows.filter((x) => x.mentioned);
    const otherRows = formattedRows.filter((x) => !x.mentioned);
    // Prioritize prose-mentioned rows first, then newest rows (up to 12 total per table)
    const maxRowsPerTable = 12;
    const keptOther = otherRows.slice(-Math.max(0, maxRowsPerTable - mentionedRows.length));
    const chosen = [...mentionedRows.slice(0, maxRowsPerTable), ...keptOther];

    const headerLine = `▸ ${tbl.name}`;
    const blockLines = [headerLine];
    let blockLen = headerLine.length + 1;
    for (const item of chosen) {
      if (ledgerUsed + blockLen + item.line.length + 2 > maxLedgerChars) break;
      blockLines.push(item.line);
      blockLen += item.line.length + 1;
    }
    const omitted = formattedRows.length - (blockLines.length - 1);
    if (omitted > 0 && ledgerUsed + blockLen + 24 <= maxLedgerChars) {
      blockLines.push(`- …另有 ${omitted} 条未展开记录`);
      blockLen += 24;
    }
    if (blockLines.length > 1) {
      const joined = blockLines.join("\n");
      ledgerBlocks.push(joined);
      ledgerUsed += joined.length + 2;
    }
  }

  return {
    chronicleText: chronicleText.trim(),
    ledgerText: ledgerBlocks.join("\n\n").slice(0, maxLedgerChars).trim(),
  };
}

// ============================================================================
// Bridge B2: MemoGraph (Read-Only IndexedDB `memograph-v1` Projection)
// ============================================================================

export interface MemoGraphEntity {
  id: string;
  name: string;
  kind?: "character" | "item" | "location" | "faction" | "concept" | string;
  aliases?: string[];
  summary?: string;
  firstFloor?: number;
  lastFloor?: number;
  locked?: boolean;
}

export interface MemoGraphOpenLoop {
  id?: string;
  description?: string;
  triggerCondition?: string;
  status?: "open" | "resolved" | "broken" | string;
  resolvedAtFloor?: number;
}

export interface MemoGraphEvent {
  id: string;
  floorId: number;
  swipeId?: number;
  modality?: "FACT" | "CLAIM" | "BELIEF" | "PLAN" | string;
  actorIds?: string[];
  targetIds?: string[];
  atom: string;
  causalNotes?: string;
  sceneTag?: string;
  openLoop?: MemoGraphOpenLoop;
  salience?: number;
  locked?: boolean;
}

export interface MemoGraphEdge {
  id: string;
  kind:
    | "STATE"
    | "CAUSES"
    | "ENABLES"
    | "FULFILLS"
    | "CONTRADICTS"
    | "KNOWS"
    | "UNAWARE_OF"
    | "MISBELIEVES"
    | "CONCEALS"
    | "SYNONYM"
    | string;
  fromId: string;
  toId: string;
  label?: string;
  detail?: string;
  validFromFloor?: number;
  invalidAtFloor?: number;
  sourceFloor?: number;
  sourceSwipeId?: number;
  weight?: number;
  locked?: boolean;
}

export interface MemoGraphTimeMark {
  days?: number;
  slot?: string;
  jump?: string;
  anchor?: string;
}

export interface MemoGraphFloorDelta {
  chatId?: string;
  floorId: number;
  swipeId?: number;
  proseHash?: string;
  extractedAt?: number;
  status?: "ok" | "stale_mvu" | "stale_edit" | "pending" | "error" | string;
  timeMark?: MemoGraphTimeMark;
  upsertEntities?: MemoGraphEntity[];
  upsertEvents?: MemoGraphEvent[];
  upsertEdges?: MemoGraphEdge[];
  invalidateEdgeIds?: Array<{ edgeId: string; invalidAtFloor: number }>;
  resolveLoopIds?: Array<{ eventId: string; status: "resolved" | "broken" | string; resolvedAtFloor?: number }>;
}

export interface MemoGraphChapterNode {
  id?: string;
  chatId?: string;
  floorStart: number;
  floorEnd: number;
  swipeSignature?: string;
  title?: string;
  storyTimeSpan?: string;
  summary?: string;
  keyEntityIds?: string[];
  milestoneEventIds?: string[];
  netStateChanges?: string[];
  status?: "ok" | "stale" | string;
  createdAt?: number;
}

export type MemoGraphChapterRecord =
  | MemoGraphChapterNode
  | { id?: string; chatId?: string; value: MemoGraphChapterNode };

export interface MemoGraphLockedSnapshots {
  entities?: Record<string, MemoGraphEntity>;
  events?: Record<string, MemoGraphEvent>;
  edges?: Record<string, MemoGraphEdge>;
}

export interface MemoGraphOverrides {
  floorTimeMarks?: Record<string, MemoGraphTimeMark | null>;
  entityPatches?: Record<string, Partial<MemoGraphEntity>>;
  eventPatches?: Record<string, Partial<MemoGraphEvent>>;
  edgePatches?: Record<string, Partial<MemoGraphEdge>>;
  lockedSnapshots?: MemoGraphLockedSnapshots;
  deletedEntityIds?: string[];
  deletedEventIds?: string[];
  deletedEdgeIds?: string[];
  mergedEntities?: Record<string, string>;
}

export interface MemoGraphRawBundle {
  deltas: MemoGraphFloorDelta[];
  chapters: MemoGraphChapterRecord[];
  overrides?: MemoGraphOverrides | { chatId?: string; value?: MemoGraphOverrides } | null;
}

export interface ProjectMemoGraphParams {
  bundle: MemoGraphRawBundle;
  /** Optional map of active swipe index per floor (from `stContext.chat[floor].swipe_id ?? 0`). */
  activeSwipes?: Map<number, number> | null;
  beforeFloor: number;
  recentLower: string;
  needChronicle: boolean;
  maxChronicleChars: number;
  maxLedgerChars: number;
  /** Display label for section headings ("ChronoWeave" or legacy "MemoGraph"). */
  providerLabel?: string;
}

const MEMOGRAPH_DB_NAME = "memograph-v1";
const MEMOGRAPH_IDB_TIMEOUT_MS = 1_500;
const CHRONOWEAVE_FILE_TIMEOUT_MS = 2_500;
const CHRONOWEAVE_SERVER_PREFIX = "user/files/";
const CHRONOWEAVE_SAFE_FILENAME_RE = /^[a-zA-Z0-9_\-.]+$/;

const MEMOGRAPH_ENTITY_KIND_LABELS: Record<string, string> = {
  character: "角色",
  faction: "势力",
  location: "地点",
  item: "物品",
  concept: "概念",
};

const MEMOGRAPH_EPISTEMIC_LABELS: Record<string, string> = {
  UNAWARE_OF: "不知情",
  MISBELIEVES: "误以为",
  CONCEALS: "隐瞒",
  KNOWS: "已知",
};

const MEMOGRAPH_EPISTEMIC_PRIORITY: Record<string, number> = {
  UNAWARE_OF: 0,
  MISBELIEVES: 0,
  CONCEALS: 0,
  KNOWS: 1,
};

const MEMOGRAPH_MODALITY_LABELS: Record<string, string> = {
  PLAN: "计划",
  BELIEF: "认知/信念",
  CLAIM: "宣称",
  FACT: "关键事实",
};

function unwrapMemoGraphOverrides(
  raw: MemoGraphRawBundle["overrides"]
): MemoGraphOverrides | null {
  if (!isPlainObject(raw)) return null;
  if (isPlainObject(raw.value)) return raw.value as MemoGraphOverrides;
  return raw as MemoGraphOverrides;
}

function unwrapMemoGraphChapter(raw: MemoGraphChapterRecord): MemoGraphChapterNode | null {
  if (!isPlainObject(raw)) return null;
  const node = (isPlainObject(raw.value) ? raw.value : raw) as Record<string, unknown>;
  if (typeof node.floorStart !== "number" || typeof node.floorEnd !== "number") return null;
  return node as unknown as MemoGraphChapterNode;
}

/**
 * Exact 64-bit FNV-1a swipeSignature matching MemoGraph `src/core/hash.ts` (`hashJson(paths)`).
 * `{"floorId":...,"swipeId":...}` keys are already in canonical alphabetical order.
 */
export function computeMemoGraphSwipeSignature(
  activeSwipes: ReadonlyMap<number, number>,
  floorStart: number,
  floorEnd: number
): string {
  const paths: Array<{ floorId: number; swipeId: number }> = [];
  for (let f = floorStart; f <= floorEnd; f++) {
    if (activeSwipes.has(f)) {
      paths.push({ floorId: f, swipeId: activeSwipes.get(f)! });
    }
  }
  const bytes = new TextEncoder().encode(JSON.stringify(paths));
  let hash = 0xcbf29ce484222325n;
  for (const byte of bytes) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, "0");
}

function mix64(value: bigint): bigint {
  value = BigInt.asUintN(64, (value ^ (value >> 30n)) * 0xbf58476d1ce4e5b9n);
  value = BigInt.asUintN(64, (value ^ (value >> 27n)) * 0x94d049bb133111ebn);
  return BigInt.asUintN(64, value ^ (value >> 31n));
}

/**
 * Exact deterministic 96-bit (24 lowercase hex) chatId hash matching ChronoWeave `src/core/hash.ts` (`hashChatId`).
 * Used to locate read-only `user/files/mg_<chatHash>_manifest.json` shards without touching any write API.
 */
export function computeChronoWeaveChatHash(chatId: string): string {
  const bytes = new TextEncoder().encode(chatId);
  let h1 = 0xcbf29ce484222325n;
  let h2 = BigInt.asUintN(64, 0x84222325cbf29ce4n ^ BigInt(bytes.length));
  for (const byte of bytes) {
    const b = BigInt(byte);
    h1 = BigInt.asUintN(64, (h1 ^ b) * 0x100000001b3n);
    h2 = BigInt.asUintN(64, (h2 ^ b) * 0x100000001b3n);
  }
  return (
    mix64(h1).toString(16).padStart(16, "0") +
    mix64(h2).toString(16).padStart(16, "0").slice(0, 8)
  );
}

function isChronoWeaveBrandDetected(
  stContext: Record<string, any> | null | undefined,
  topWindow?: Record<string, any> | null
): boolean {
  return Boolean(
    typeof topWindow?.chronoweaveGenerateInterceptor === "function" ||
      isPlainObject(stContext?.extensionSettings?.chronoweave) ||
      isPlainObject(stContext?.chatMetadata?.chronoweave)
  );
}

/**
 * Resolves the live ChronoWeave / MemoGraph `chatId` (`${account}::${characterKey}::${chat}`).
 * - Returns "" immediately if neither ChronoWeave nor legacy MemoGraph is detected (zero file/IDB overhead for non-users).
 * - Preserves multi-account handle prefix from `chatMetadata.chronoweave/memograph.chatId` when ST 1.19.1 omits `currentUser.handle` on `getContext()`,
 *   while ALWAYS binding the live chat name so opening a branch NEVER cross-reads the parent chat and imported backups work immediately.
 */
export function resolveMemoGraphChatId(
  stContext: Record<string, any> | null | undefined,
  topWindow?: Record<string, any> | null
): string {
  if (!stContext || typeof stContext !== "object") return "";
  const cwMeta = isPlainObject(stContext.chatMetadata?.chronoweave)
    ? (stContext.chatMetadata.chronoweave as Record<string, unknown>)
    : null;
  const mgMeta = isPlainObject(stContext.chatMetadata?.memograph)
    ? (stContext.chatMetadata.memograph as Record<string, unknown>)
    : null;
  const metaChatId =
    (typeof cwMeta?.chatId === "string" ? cwMeta.chatId.trim() : "") ||
    (typeof mgMeta?.chatId === "string" ? mgMeta.chatId.trim() : "");
  const isInstalled =
    typeof topWindow?.chronoweaveGenerateInterceptor === "function" ||
    typeof topWindow?.memographGenerateInterceptor === "function" ||
    isPlainObject(stContext.extensionSettings?.chronoweave) ||
    isPlainObject(stContext.extensionSettings?.memograph) ||
    Boolean(metaChatId);
  if (!isInstalled) return "";

  const chars = Array.isArray(stContext.characters) ? stContext.characters : null;
  const rawCharId = stContext.characterId;
  const charIdx =
    rawCharId !== null && rawCharId !== undefined && rawCharId !== "" ? Number(rawCharId) : -1;
  const activeChar = chars && Number.isInteger(charIdx) && charIdx >= 0 ? chars[charIdx] : null;

  const chatRaw =
    (typeof stContext.getCurrentChatId === "function" ? stContext.getCurrentChatId() : undefined) ??
    stContext.chatId ??
    activeChar?.chat;
  const chat = typeof chatRaw === "string" ? chatRaw.trim() : "";

  const groupId = typeof stContext.groupId === "string" ? stContext.groupId.trim() : "";
  const characterKey = groupId
    ? `group:${groupId}`
    : typeof activeChar?.avatar === "string" && activeChar.avatar.trim()
      ? activeChar.avatar.trim()
      : stContext.characterId != null
        ? String(stContext.characterId)
        : "";

  const metaParts = metaChatId.includes("::") ? metaChatId.split("::") : [];
  const metaAccount = metaParts.length >= 3 && metaParts[0].trim() ? metaParts[0].trim() : "";
  const metaCharKey = metaParts.length >= 3 && metaParts[1].trim() ? metaParts[1].trim() : "";
  const metaTailChat = metaParts.length >= 3 ? metaParts.slice(2).join("::").trim() : "";

  const ctxHandle =
    typeof stContext.currentUser?.handle === "string" ? stContext.currentUser.handle.trim() : "";
  const topHandle =
    typeof topWindow?.currentUser?.handle === "string" ? topWindow.currentUser.handle.trim() : "";
  const userDir =
    typeof stContext.userDirectory === "string" ? stContext.userDirectory.trim() : "";
  const account = ctxHandle || topHandle || metaAccount || userDir || "default";

  if (chat && characterKey) {
    return `${account}::${characterKey}::${chat}`;
  }
  if (chat) {
    if (metaCharKey) return `${account}::${metaCharKey}::${chat}`;
    if (metaChatId && (!metaTailChat || metaTailChat === chat)) return metaChatId;
    if (metaChatId && metaTailChat !== chat) return "";
    return `${account}::chat::${chat}`;
  }
  return metaChatId;
}

function buildActiveSwipeMap(stContext: Record<string, any> | null | undefined): Map<number, number> | null {
  const chat = stContext?.chat;
  if (!Array.isArray(chat) || chat.length === 0) return null;
  const map = new Map<number, number>();
  for (let i = 0; i < chat.length; i++) {
    const msg = chat[i];
    const sw = typeof msg?.swipe_id === "number" && Number.isFinite(msg.swipe_id) ? msg.swipe_id : 0;
    map.set(i, sw);
  }
  return map;
}

/**
 * Pure projection + budget formatter for MemoGraph `deltas` / `chapters` / `overrides`.
 * Mirrors MemoGraph's active-swipe ledger replay without writing or mutating any external store.
 */
export function projectAndFormatMemoGraph(params: ProjectMemoGraphParams): {
  chronicleText: string;
  ledgerText: string;
  replacesEarlySummaries: boolean;
} {
  const { bundle, activeSwipes, beforeFloor, recentLower, needChronicle, maxChronicleChars, maxLedgerChars } = params;
  const rawDeltas = Array.isArray(bundle?.deltas) ? bundle.deltas : [];
  const rawChapters = Array.isArray(bundle?.chapters) ? bundle.chapters : [];
  const overrides = unwrapMemoGraphOverrides(bundle?.overrides);

  // 1) Deduplicate per (floorId, swipeId) on active swipe path first so a newer stale_edit supersedes an older ok record
  const deduped = new Map<string, MemoGraphFloorDelta>();
  for (const d of rawDeltas) {
    if (!isPlainObject(d) || typeof d.floorId !== "number" || !Number.isFinite(d.floorId)) continue;
    const sw = typeof d.swipeId === "number" && Number.isFinite(d.swipeId) ? d.swipeId : 0;
    if (activeSwipes) {
      if (!activeSwipes.has(d.floorId)) continue;
      if (activeSwipes.get(d.floorId) !== sw) continue;
    }
    const key = `${d.floorId}:${sw}`;
    const prev = deduped.get(key);
    const nextTs = typeof d.extractedAt === "number" ? d.extractedAt : 0;
    const prevTs = typeof prev?.extractedAt === "number" ? prev.extractedAt : -1;
    if (!prev || nextTs >= prevTs) {
      deduped.set(key, d);
    }
  }
  const sortedDeltas = Array.from(deduped.values()).sort((a, b) => a.floorId - b.floorId);

  // 2) Replay deltas in chronological floor order + cumulative timeline replay (matching MemoGraph `replayTimeline`)
  const entities = new Map<string, MemoGraphEntity>();
  const events = new Map<string, MemoGraphEvent>();
  const edges = new Map<string, MemoGraphEdge>();
  const blockedFloors = new Set<number>();
  const floorTimeMarks = isPlainObject(overrides?.floorTimeMarks)
    ? (overrides!.floorTimeMarks as Record<string, MemoGraphTimeMark | null>)
    : null;

  let timelineActive = false;
  let timelinePhase = 1;
  let timelineDay = 1;
  let timelineSlot = "";
  let timelineAnchor = "";
  let timelineLastFloor = 0;

  for (const delta of sortedDeltas) {
    if (delta.status === "stale_edit" || delta.proseHash === "") {
      blockedFloors.add(delta.floorId);
      continue;
    }
    if (delta.status === "error" || delta.status === "pending") continue;

    // Cumulative timeline replay (supports `overrides.floorTimeMarks[key] === null` clearing via hasOwnProperty)
    const deltaSw = typeof delta.swipeId === "number" && Number.isFinite(delta.swipeId) ? delta.swipeId : 0;
    const tmKey = `${delta.floorId}:${deltaSw}`;
    const hasTmOverride = Boolean(
      floorTimeMarks && Object.prototype.hasOwnProperty.call(floorTimeMarks, tmKey)
    );
    const rawMark = hasTmOverride ? floorTimeMarks![tmKey] : delta.timeMark;
    if (isPlainObject(rawMark)) {
      const jump = typeof rawMark.jump === "string" ? cleanInline(rawMark.jump, 40) : "";
      const days =
        !jump && typeof rawMark.days === "number" && Number.isInteger(rawMark.days) && rawMark.days >= 1
          ? rawMark.days
          : 0;
      const slot = typeof rawMark.slot === "string" ? cleanInline(rawMark.slot, 20) : "";
      const anchor = typeof rawMark.anchor === "string" ? cleanInline(rawMark.anchor, 80) : "";
      if (jump || days || slot || anchor) {
        timelineActive = true;
        timelineLastFloor = delta.floorId;
        if (jump) {
          timelinePhase += 1;
          timelineDay = 1;
          timelineSlot = slot;
        } else if (days >= 1) {
          timelineDay += days;
          timelineSlot = slot;
        } else if (slot) {
          timelineSlot = slot;
        }
        if (anchor) timelineAnchor = anchor;
      }
    }

    if (Array.isArray(delta.upsertEntities)) {
      for (const rawEnt of delta.upsertEntities) {
        if (!isPlainObject(rawEnt) || typeof rawEnt.id !== "string" || !rawEnt.id.trim()) continue;
        const id = rawEnt.id.trim();
        const prev = entities.get(id);
        const aliasSet = new Set<string>([
          ...(Array.isArray(prev?.aliases) ? prev!.aliases : []),
          ...(Array.isArray(rawEnt.aliases) ? rawEnt.aliases : []),
        ]);
        const name = cleanInline(rawEnt.name ?? prev?.name, 50);
        if (!name) continue;
        aliasSet.delete(name);
        entities.set(id, {
          id,
          name,
          kind: cleanInline(rawEnt.kind ?? prev?.kind, 24) || "concept",
          aliases: Array.from(aliasSet).map((a) => cleanInline(a, 40)).filter(Boolean),
          summary: cleanInline(rawEnt.summary || prev?.summary, 140),
          firstFloor:
            typeof prev?.firstFloor === "number" && typeof rawEnt.firstFloor === "number"
              ? Math.min(prev.firstFloor, rawEnt.firstFloor)
              : (rawEnt.firstFloor ?? prev?.firstFloor ?? delta.floorId),
          lastFloor:
            typeof prev?.lastFloor === "number" && typeof rawEnt.lastFloor === "number"
              ? Math.max(prev.lastFloor, rawEnt.lastFloor)
              : (rawEnt.lastFloor ?? prev?.lastFloor ?? delta.floorId),
          locked: typeof rawEnt.locked === "boolean" ? rawEnt.locked : prev?.locked,
        });
      }
    }

    if (Array.isArray(delta.upsertEvents)) {
      for (const rawEv of delta.upsertEvents) {
        if (!isPlainObject(rawEv) || typeof rawEv.id !== "string" || !rawEv.id.trim()) continue;
        const id = rawEv.id.trim();
        const atom = cleanInline(rawEv.atom, 180);
        if (!atom) continue;
        events.set(id, {
          ...rawEv,
          id,
          floorId: typeof rawEv.floorId === "number" ? rawEv.floorId : delta.floorId,
          atom,
          actorIds: Array.isArray(rawEv.actorIds) ? rawEv.actorIds.filter((x) => typeof x === "string") : [],
          targetIds: Array.isArray(rawEv.targetIds) ? rawEv.targetIds.filter((x) => typeof x === "string") : [],
          openLoop: isPlainObject(rawEv.openLoop) ? { ...rawEv.openLoop } : undefined,
        });
      }
    }

    if (Array.isArray(delta.upsertEdges)) {
      for (const rawEdge of delta.upsertEdges) {
        if (
          !isPlainObject(rawEdge) ||
          typeof rawEdge.id !== "string" ||
          !rawEdge.id.trim() ||
          typeof rawEdge.fromId !== "string" ||
          typeof rawEdge.toId !== "string"
        ) {
          continue;
        }
        const id = rawEdge.id.trim();
        edges.set(id, {
          ...rawEdge,
          id,
          fromId: rawEdge.fromId.trim(),
          toId: rawEdge.toId.trim(),
          sourceFloor: typeof rawEdge.sourceFloor === "number" ? rawEdge.sourceFloor : delta.floorId,
        });
      }
    }

    if (Array.isArray(delta.invalidateEdgeIds)) {
      for (const inv of delta.invalidateEdgeIds) {
        if (!isPlainObject(inv) || typeof inv.edgeId !== "string") continue;
        const target = edges.get(inv.edgeId);
        if (target) {
          target.invalidAtFloor =
            typeof inv.invalidAtFloor === "number" ? inv.invalidAtFloor : delta.floorId;
        }
      }
    }

    if (Array.isArray(delta.resolveLoopIds)) {
      for (const res of delta.resolveLoopIds) {
        if (!isPlainObject(res) || typeof res.eventId !== "string") continue;
        const ev = events.get(res.eventId);
        if (ev?.openLoop) {
          ev.openLoop = {
            ...ev.openLoop,
            status: res.status || "resolved",
            resolvedAtFloor:
              typeof res.resolvedAtFloor === "number" ? res.resolvedAtFloor : delta.floorId,
          };
        }
      }
    }
  }

  const latestTimeMark = timelineActive
    ? {
        floorId: timelineLastFloor,
        text: [
          `${timelinePhase > 1 ? `阶段${timelinePhase}·` : ""}第${timelineDay}天${timelineSlot ? `·${timelineSlot}` : ""}`,
          timelineAnchor ? `锚点:${timelineAnchor}` : "",
        ]
          .filter(Boolean)
          .join("｜"),
      }
    : null;

  // 3) Apply manual overrides in MemoGraph `ledger.ts` order:
  //    patches (locking original id) -> lockedSnapshots -> mergedEntities -> deletedIds
  if (isPlainObject(overrides?.entityPatches)) {
    for (const [id, patch] of Object.entries(overrides!.entityPatches)) {
      if (!isPlainObject(patch)) continue;
      const target = entities.get(id);
      if (target) entities.set(id, { ...target, ...patch, id: target.id });
    }
  }
  if (isPlainObject(overrides?.eventPatches)) {
    for (const [id, patch] of Object.entries(overrides!.eventPatches)) {
      if (!isPlainObject(patch)) continue;
      const target = events.get(id);
      if (target) events.set(id, { ...target, ...patch, id: target.id });
    }
  }
  if (isPlainObject(overrides?.edgePatches)) {
    for (const [id, patch] of Object.entries(overrides!.edgePatches)) {
      if (!isPlainObject(patch)) continue;
      const target = edges.get(id);
      if (target) edges.set(id, { ...target, ...patch, id: target.id });
    }
  }

  // Lightweight restoration of user-locked node snapshots (skipping blocked/stale_edit or inactive-swipe floors)
  const lockedSnaps = isPlainObject(overrides?.lockedSnapshots) ? overrides!.lockedSnapshots : null;
  const floorAlive = (floor: number | undefined, swipe?: number): boolean => {
    if (typeof floor !== "number" || !Number.isFinite(floor)) return true;
    if (blockedFloors.has(floor)) return false;
    if (!activeSwipes) return true;
    if (!activeSwipes.has(floor)) return false;
    return swipe === undefined || activeSwipes.get(floor) === swipe;
  };
  if (lockedSnaps && isPlainObject(lockedSnaps.entities)) {
    for (const rawSnap of Object.values(lockedSnaps.entities)) {
      if (!isPlainObject(rawSnap)) continue;
      const snap = rawSnap as unknown as MemoGraphEntity;
      if (typeof snap.id !== "string" || !snap.id.trim() || typeof snap.name !== "string") continue;
      if (!floorAlive(snap.firstFloor) || !floorAlive(snap.lastFloor)) continue;
      entities.set(snap.id, { ...snap, locked: true });
    }
  }
  if (lockedSnaps && isPlainObject(lockedSnaps.events)) {
    for (const rawSnap of Object.values(lockedSnaps.events)) {
      if (!isPlainObject(rawSnap)) continue;
      const snap = rawSnap as unknown as MemoGraphEvent;
      if (typeof snap.id !== "string" || !snap.id.trim() || typeof snap.atom !== "string") continue;
      if (!floorAlive(snap.floorId, snap.swipeId)) continue;
      events.set(snap.id, { ...snap, locked: true });
    }
  }
  if (lockedSnaps && isPlainObject(lockedSnaps.edges)) {
    for (const rawSnap of Object.values(lockedSnaps.edges)) {
      if (!isPlainObject(rawSnap)) continue;
      const snap = rawSnap as unknown as MemoGraphEdge;
      if (typeof snap.id !== "string" || !snap.id.trim() || typeof snap.fromId !== "string" || typeof snap.toId !== "string") continue;
      if (!floorAlive(snap.sourceFloor, snap.sourceSwipeId)) continue;
      edges.set(snap.id, { ...snap, locked: true });
    }
  }

  const mergedMap = isPlainObject(overrides?.mergedEntities)
    ? (overrides!.mergedEntities as Record<string, string>)
    : {};
  const resolveEntityId = (rawId: string): string => {
    let curr = rawId;
    const seen = new Set<string>();
    while (mergedMap[curr] && typeof mergedMap[curr] === "string" && !seen.has(curr)) {
      seen.add(curr);
      curr = mergedMap[curr];
    }
    return curr;
  };

  for (const [srcId, dstRaw] of Object.entries(mergedMap)) {
    if (typeof dstRaw !== "string" || !dstRaw.trim()) continue;
    const canonId = resolveEntityId(dstRaw.trim());
    if (srcId === canonId) continue;
    const srcEnt = entities.get(srcId);
    if (!srcEnt) continue;
    const dstEnt = entities.get(canonId);
    if (dstEnt) {
      const aliasSet = new Set<string>([
        ...(dstEnt.aliases || []),
        srcEnt.name,
        ...(srcEnt.aliases || []),
      ]);
      aliasSet.delete(dstEnt.name);
      dstEnt.aliases = Array.from(aliasSet).filter(Boolean);
      if (!dstEnt.summary && srcEnt.summary) dstEnt.summary = srcEnt.summary;
      if (typeof srcEnt.firstFloor === "number") {
        dstEnt.firstFloor =
          typeof dstEnt.firstFloor === "number"
            ? Math.min(dstEnt.firstFloor, srcEnt.firstFloor)
            : srcEnt.firstFloor;
      }
      if (typeof srcEnt.lastFloor === "number") {
        dstEnt.lastFloor =
          typeof dstEnt.lastFloor === "number"
            ? Math.max(dstEnt.lastFloor, srcEnt.lastFloor)
            : srcEnt.lastFloor;
      }
      entities.delete(srcId);
    } else {
      entities.set(canonId, { ...srcEnt, id: canonId });
      entities.delete(srcId);
    }
  }

  const deletedEntitySet = new Set<string>(
    Array.isArray(overrides?.deletedEntityIds)
      ? overrides!.deletedEntityIds.map((id) => String(id))
      : []
  );
  const deletedEventSet = new Set<string>(
    Array.isArray(overrides?.deletedEventIds)
      ? overrides!.deletedEventIds.map((id) => String(id))
      : []
  );
  const deletedEdgeSet = new Set<string>(
    Array.isArray(overrides?.deletedEdgeIds)
      ? overrides!.deletedEdgeIds.map((id) => String(id))
      : []
  );

  for (const id of deletedEntitySet) {
    entities.delete(id);
    entities.delete(resolveEntityId(id));
  }
  for (const id of deletedEventSet) events.delete(id);
  for (const id of deletedEdgeSet) edges.delete(id);

  // Remap IDs across events & edges after entity merges
  for (const ev of events.values()) {
    if (Array.isArray(ev.actorIds)) {
      ev.actorIds = ev.actorIds.map(resolveEntityId);
    }
    if (Array.isArray(ev.targetIds)) {
      ev.targetIds = ev.targetIds.map(resolveEntityId);
    }
  }
  for (const [edgeId, edge] of Array.from(edges.entries())) {
    const mappedFrom = resolveEntityId(edge.fromId);
    const mappedTo = resolveEntityId(edge.toId);
    if (
      deletedEntitySet.has(edge.fromId) ||
      deletedEntitySet.has(mappedFrom) ||
      deletedEventSet.has(edge.fromId) ||
      deletedEntitySet.has(edge.toId) ||
      deletedEntitySet.has(mappedTo) ||
      deletedEventSet.has(edge.toId)
    ) {
      edges.delete(edgeId);
      continue;
    }
    edge.fromId = mappedFrom;
    edge.toId = mappedTo;
  }

  // 4) Format Chronicle (strictly `< beforeFloor`, validating `swipeSignature` & `blockedFloors`)
  let chronicleText = "";
  let replacesEarlySummaries = false;

  if (needChronicle && beforeFloor > 0) {
    const validChapters = rawChapters
      .map(unwrapMemoGraphChapter)
      .filter((c): c is MemoGraphChapterNode => {
        if (!c) return false;
        if (c.status === "stale") return false;
        if (c.floorStart < 0 || c.floorEnd < c.floorStart || c.floorEnd >= beforeFloor) return false;
        for (let f = c.floorStart; f <= c.floorEnd; f++) {
          if (blockedFloors.has(f)) return false;
        }
        if (activeSwipes) {
          if (!activeSwipes.has(c.floorStart) || !activeSwipes.has(c.floorEnd)) return false;
          if (typeof c.swipeSignature === "string" && c.swipeSignature.trim()) {
            const liveSig = computeMemoGraphSwipeSignature(activeSwipes, c.floorStart, c.floorEnd);
            if (liveSig !== c.swipeSignature.trim()) return false;
          }
        }
        return Boolean(cleanInline(c.summary, 20) || cleanInline(c.title, 20));
      })
      .sort((a, b) => a.floorStart - b.floorStart || a.floorEnd - b.floorEnd);

    if (validChapters.length > 0) {
      const coveredFloors = new Set<number>();
      const chapterLines: string[] = [];
      for (const c of validChapters) {
        for (let f = Math.max(0, c.floorStart); f <= Math.min(beforeFloor - 1, c.floorEnd); f++) {
          coveredFloors.add(f);
        }
        const span = cleanInline(c.storyTimeSpan, 40);
        const title = cleanInline(c.title, 60);
        const summary = cleanInline(c.summary, 420);
        const changes = Array.isArray(c.netStateChanges)
          ? c.netStateChanges
              .map((s) => cleanInline(s, 70))
              .filter(Boolean)
              .slice(0, 4)
              .join("；")
          : "";
        const tag = `[F${c.floorStart}-F${c.floorEnd}${span ? `｜${span}` : ""}]`;
        const body = [title, summary].filter(Boolean).join("：");
        const suffix = changes ? `（状态变化：${changes}）` : "";
        if (body) chapterLines.push(`- ${tag} ${body}${suffix}`);
      }
      if (chapterLines.length > 0) {
        chronicleText = clipHeadTail(chapterLines.join("\n"), maxChronicleChars);
        const targetSpan = Math.max(1, beforeFloor - 1);
        replacesEarlySummaries = beforeFloor >= 4 && coveredFloors.size / targetSpan >= 0.6;
      }
    } else {
      // No compiled chapters yet — synthesize compact factual chronicle from earlier FACT events
      const earlyFacts = Array.from(events.values())
        .filter(
          (ev) =>
            ev.floorId < beforeFloor &&
            (ev.modality === "FACT" || !ev.modality) &&
            (typeof ev.salience !== "number" || ev.salience >= 0.45)
        )
        .sort((a, b) => a.floorId - b.floorId);

      if (earlyFacts.length > 0) {
        const factLines = earlyFacts.map((ev) => `- [F${ev.floorId}] ${cleanInline(ev.atom, 160)}`);
        chronicleText = clipHeadTail(factLines.join("\n"), maxChronicleChars);
        replacesEarlySummaries = false;
      }
    }
  }

  // 5) Format Structured Ledger (openLoops, epistemic edges, entities, plans) within maxLedgerChars
  if (maxLedgerChars < 120) {
    return { chronicleText, ledgerText: "", replacesEarlySummaries };
  }

  const isEntMentioned = (ent: MemoGraphEntity | undefined): boolean => {
    if (!ent || !recentLower) return false;
    if (isMentioned(ent.name, recentLower)) return true;
    if (Array.isArray(ent.aliases)) {
      return ent.aliases.some((alias) => isMentioned(alias, recentLower));
    }
    return false;
  };

  const resolveNodeLabel = (id: string): string => {
    const ent = entities.get(resolveEntityId(id));
    if (ent?.name) return ent.name;
    const ev = events.get(id);
    if (ev?.atom) return cleanInline(ev.atom, 64);
    // Avoid exposing opaque synthetic IDs if unresolved
    if (/^(?:ent|evt|edg|loop|node)_[a-z0-9_-]+$/i.test(id)) return "";
    return cleanInline(id, 48);
  };

  const isNodeMentioned = (id: string): boolean => {
    const ent = entities.get(resolveEntityId(id));
    if (ent) return isEntMentioned(ent);
    const ev = events.get(id);
    if (ev) {
      if (ev.actorIds?.some((aid) => isEntMentioned(entities.get(aid)))) return true;
      if (ev.targetIds?.some((tid) => isEntMentioned(entities.get(tid)))) return true;
      return isMentioned(ev.atom.slice(0, 20), recentLower);
    }
    return false;
  };

  const sections: string[] = [];
  let usedChars = 0;

  const pushSection = (header: string, lines: string[]) => {
    const cleanLines = lines.map((l) => l.trim()).filter(Boolean);
    if (cleanLines.length === 0) return;
    const blockLines = [header];
    let blockLen = header.length + 1;
    for (const line of cleanLines) {
      if (usedChars + blockLen + line.length + 2 > maxLedgerChars) break;
      blockLines.push(line);
      blockLen += line.length + 1;
    }
    if (blockLines.length > 1) {
      const joined = blockLines.join("\n");
      sections.push(joined);
      usedChars += joined.length + 2;
    }
  };

  const providerLabel = params.providerLabel?.trim() || "MemoGraph";

  // 5a) Latest Story Time Anchor
  if (latestTimeMark) {
    pushSection(`▸ 故事时间锚点（${providerLabel}）`, [
      `- 当前时间坐标（F${latestTimeMark.floorId}）：${latestTimeMark.text}`,
    ]);
  }

  // 5b) Unresolved Open Loops (foreshadowing / hooks with triggerCondition)
  const openLoopEventIds = new Set<string>();
  const openLoopRows: Array<{ line: string; mentioned: boolean; salience: number; floor: number }> = [];
  for (const ev of events.values()) {
    if (!ev.openLoop || ev.openLoop.status !== "open") continue;
    openLoopEventIds.add(ev.id);
    const desc = cleanInline(ev.openLoop.description || ev.atom, 140);
    if (!desc) continue;
    const trigger = cleanInline(ev.openLoop.triggerCondition, 100);
    const mentioned =
      isNodeMentioned(ev.id) ||
      isMentioned(desc.slice(0, 24), recentLower) ||
      (trigger ? isMentioned(trigger.slice(0, 24), recentLower) : false);
    const line = `- [F${ev.floorId}] ${desc}${trigger ? `（触发条件：${trigger}）` : ""}`;
    openLoopRows.push({
      line,
      mentioned,
      salience: typeof ev.salience === "number" ? ev.salience : 0.5,
      floor: ev.floorId,
    });
  }
  openLoopRows.sort(
    (a, b) => Number(b.mentioned) - Number(a.mentioned) || b.salience - a.salience || b.floor - a.floor
  );
  pushSection(
    `▸ 未决伏笔与待触发悬念（${providerLabel}）`,
    openLoopRows.slice(0, 14).map((r) => r.line)
  );

  // 5c) Active Epistemic Edges (KNOWS / UNAWARE_OF / MISBELIEVES / CONCEALS)
  const epistemicRows: Array<{ line: string; tier: number; mentioned: boolean; weight: number; floor: number }> = [];
  for (const edge of edges.values()) {
    if (edge.invalidAtFloor !== undefined && edge.invalidAtFloor !== null) continue;
    const kindLabel = MEMOGRAPH_EPISTEMIC_LABELS[edge.kind];
    if (!kindLabel) continue;
    const fromLabel = resolveNodeLabel(edge.fromId);
    const toLabel = resolveNodeLabel(edge.toId);
    if (!fromLabel || !toLabel) continue;
    const detail = cleanInline(edge.detail || edge.label, 120);
    const extraDetail =
      detail && detail !== kindLabel && detail !== toLabel && detail !== edge.kind ? `：${detail}` : "";
    const mentioned = isNodeMentioned(edge.fromId) || isNodeMentioned(edge.toId);
    epistemicRows.push({
      line: `- ${fromLabel} [${kindLabel}] ${toLabel}${extraDetail}`,
      tier: MEMOGRAPH_EPISTEMIC_PRIORITY[edge.kind] ?? 1,
      mentioned,
      weight: typeof edge.weight === "number" ? edge.weight : 0.5,
      floor: typeof edge.sourceFloor === "number" ? edge.sourceFloor : 0,
    });
  }
  epistemicRows.sort(
    (a, b) =>
      a.tier - b.tier ||
      Number(b.mentioned) - Number(a.mentioned) ||
      b.weight - a.weight ||
      b.floor - a.floor
  );
  pushSection(
    "▸ 角色认知差与隐瞒关系（严守已知/未知信息边界）",
    epistemicRows.slice(0, 18).map((r) => r.line)
  );

  // 5d) Active Canonical Entities + STATE / CONTRADICTS edges
  const stateByEntity = new Map<string, string[]>();
  for (const edge of edges.values()) {
    if (edge.invalidAtFloor !== undefined && edge.invalidAtFloor !== null) continue;
    if (edge.kind !== "STATE" && edge.kind !== "CONTRADICTS") continue;
    const toLabel = resolveNodeLabel(edge.toId);
    const rel = cleanInline(edge.detail || edge.label, 64);
    const tag = edge.kind === "CONTRADICTS" ? `冲突:${rel || toLabel}` : [rel, toLabel].filter(Boolean).join("→");
    if (!tag) continue;
    const arr = stateByEntity.get(edge.fromId) || [];
    if (arr.length < 3 && !arr.includes(tag)) arr.push(tag);
    stateByEntity.set(edge.fromId, arr);
  }

  const entityRows: Array<{ line: string; mentioned: boolean; kindRank: number; lastFloor: number }> = [];
  for (const ent of entities.values()) {
    const summary = cleanInline(ent.summary, 110);
    const states = stateByEntity.get(ent.id) || [];
    if (!summary && states.length === 0) continue;
    const kindLabel = MEMOGRAPH_ENTITY_KIND_LABELS[ent.kind || ""] || "";
    const aliases =
      Array.isArray(ent.aliases) && ent.aliases.length > 0
        ? `（别名：${ent.aliases.slice(0, 3).join("/")}）`
        : "";
    const bodyParts = [summary, states.length > 0 ? `状态=${states.join("；")}` : ""].filter(Boolean);
    const head = `${ent.name}${kindLabel ? `[${kindLabel}]` : ""}${aliases}`;
    const kindRank =
      ent.kind === "character" ? 0 : ent.kind === "faction" ? 1 : ent.kind === "item" || ent.kind === "location" ? 2 : 3;
    entityRows.push({
      line: `- ${head}：${bodyParts.join("｜")}`,
      mentioned: isEntMentioned(ent),
      kindRank,
      lastFloor: typeof ent.lastFloor === "number" ? ent.lastFloor : 0,
    });
  }
  entityRows.sort(
    (a, b) =>
      Number(b.mentioned) - Number(a.mentioned) || a.kindRank - b.kindRank || b.lastFloor - a.lastFloor
  );
  const keptEntities = entityRows.slice(0, 14).map((r) => r.line);
  if (entityRows.length > 14) {
    keptEntities.push(`- …另有 ${entityRows.length - 14} 个图谱实体未展开`);
  }
  pushSection(`▸ 关键实体图谱与当前状态（${providerLabel}）`, keptEntities);

  // 5e) Plans, Claims, Beliefs & High-Salience Recent Events (if budget remains)
  if (maxLedgerChars - usedChars >= 180) {
    const planRows: Array<{ line: string; priority: number; mentioned: boolean; floor: number }> = [];
    for (const ev of events.values()) {
      if (openLoopEventIds.has(ev.id)) continue;
      const mod = ev.modality || "FACT";
      const isPlanOrStance = mod === "PLAN" || mod === "BELIEF" || mod === "CLAIM";
      const isHighSalienceFact =
        mod === "FACT" && typeof ev.salience === "number" && ev.salience >= 0.75 && ev.floorId >= Math.max(0, beforeFloor - 8);
      if (!isPlanOrStance && !isHighSalienceFact) continue;
      const modLabel = MEMOGRAPH_MODALITY_LABELS[mod] || mod;
      const actors = (ev.actorIds || [])
        .map((id) => entities.get(id)?.name || "")
        .filter(Boolean)
        .slice(0, 3)
        .join("、");
      const line = `- [F${ev.floorId}｜${modLabel}${actors ? `｜${actors}` : ""}] ${cleanInline(ev.atom, 130)}`;
      planRows.push({
        line,
        priority: mod === "PLAN" ? 0 : isPlanOrStance ? 1 : 2,
        mentioned: isNodeMentioned(ev.id),
        floor: ev.floorId,
      });
    }
    planRows.sort(
      (a, b) =>
        a.priority - b.priority || Number(b.mentioned) - Number(a.mentioned) || b.floor - a.floor
    );
    pushSection(
      `▸ 人物计划与高显著度事件（${providerLabel}）`,
      planRows.slice(0, 10).map((r) => r.line)
    );
  }

  return {
    chronicleText: chronicleText.trim(),
    ledgerText: sections.join("\n\n").slice(0, maxLedgerChars).trim(),
    replacesEarlySummaries,
  };
}

function idbRequestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB request failed"));
  });
}

function readStoreByChatId<T>(
  tx: IDBTransaction,
  storeName: string,
  chatId: string
): Promise<T[]> {
  return new Promise<T[]>((resolve) => {
    try {
      const store = tx.objectStore(storeName);
      if (store.indexNames && typeof store.indexNames.contains === "function" && store.indexNames.contains("chatId")) {
        idbRequestToPromise(store.index("chatId").getAll(chatId))
          .then((rows) => resolve(Array.isArray(rows) ? (rows as T[]) : []))
          .catch(() => resolve([]));
        return;
      }
      idbRequestToPromise(store.getAll())
        .then((rows) => {
          if (!Array.isArray(rows)) return resolve([]);
          resolve(
            rows.filter((r: any) => r && (r.chatId === chatId || r.value?.chatId === chatId)) as T[]
          );
        })
        .catch(() => resolve([]));
    } catch {
      resolve([]);
    }
  });
}

/**
 * Zero-side-effect read-only reader for MemoGraph's `memograph-v1` IndexedDB.
 * - Pre-checks `indexedDB.databases()` when available so non-users never even trigger `open()`.
 * - Aborts `onupgradeneeded` immediately if `oldVersion === 0` so an empty DB is NEVER created.
 * - Always closes the DB handle in `finally` and attaches `onversionchange` so MemoGraph upgrades are never blocked.
 */
async function readMemoGraphFromIndexedDB(
  chatId: string,
  idbFactory: IDBFactory | null | undefined
): Promise<MemoGraphRawBundle | null> {
  if (!chatId || !idbFactory || typeof idbFactory.open !== "function") return null;

  // Pre-check database existence when browser supports `indexedDB.databases()` (timeout-guarded)
  if (typeof idbFactory.databases === "function") {
    try {
      const dbs = await withExternalProbeTimeout(() => idbFactory.databases(), MEMOGRAPH_IDB_TIMEOUT_MS);
      if (Array.isArray(dbs) && !dbs.some((d) => d && d.name === MEMOGRAPH_DB_NAME)) {
        return null;
      }
    } catch {
      // Some WebViews restrict `databases()`; fall through to safe open + onupgradeneeded abort guard
    }
  }

  let db: IDBDatabase | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let txTimer: ReturnType<typeof setTimeout> | null = null;

  try {
    db = await new Promise<IDBDatabase | null>((resolve) => {
      let settled = false;
      const done = (val: IDBDatabase | null) => {
        if (settled) return;
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        resolve(val);
      };

      timer = setTimeout(() => done(null), MEMOGRAPH_IDB_TIMEOUT_MS);
      if (typeof (timer as { unref?: () => void }).unref === "function") {
        (timer as { unref: () => void }).unref();
      }

      let req: IDBOpenDBRequest;
      try {
        // Open WITHOUT version number: opens existing DB at its current schema version
        req = idbFactory.open(MEMOGRAPH_DB_NAME);
      } catch {
        done(null);
        return;
      }

      req.onupgradeneeded = (ev: IDBVersionChangeEvent) => {
        // DB did not exist yet (oldVersion === 0) — abort immediately so NDE NEVER creates a phantom DB!
        if (!ev || ev.oldVersion === 0) {
          try {
            req.transaction?.abort();
          } catch {
            // ignore
          }
          done(null);
        }
      };
      req.onsuccess = () => {
        if (settled) {
          try {
            req.result?.close();
          } catch {
            // ignore
          }
          return;
        }
        done(req.result || null);
      };
      req.onerror = () => done(null);
      req.onblocked = () => done(null);
    });

    if (!db) return null;

    db.onversionchange = () => {
      try {
        db?.close();
      } catch {
        // ignore
      }
    };

    const hasStore = (name: string) =>
      Boolean(db?.objectStoreNames && typeof db.objectStoreNames.contains === "function" && db.objectStoreNames.contains(name));

    const storeNames = ["deltas", "chapters", "overrides"].filter(hasStore);
    if (!storeNames.includes("deltas") && !storeNames.includes("chapters")) {
      return null;
    }

    const tx = db.transaction(storeNames, "readonly");
    const txReadPromise = Promise.all([
      storeNames.includes("deltas")
        ? readStoreByChatId<MemoGraphFloorDelta>(tx, "deltas", chatId)
        : Promise.resolve([]),
      storeNames.includes("chapters")
        ? readStoreByChatId<MemoGraphChapterRecord>(tx, "chapters", chatId)
        : Promise.resolve([]),
      storeNames.includes("overrides")
        ? idbRequestToPromise(tx.objectStore("overrides").get(chatId)).catch(() => null)
        : Promise.resolve(null),
    ]);

    const readResult = await new Promise<
      [MemoGraphFloorDelta[], MemoGraphChapterRecord[], unknown] | null
    >((resolve) => {
      let settled = false;
      const finish = (val: [MemoGraphFloorDelta[], MemoGraphChapterRecord[], unknown] | null) => {
        if (settled) return;
        settled = true;
        if (txTimer) {
          clearTimeout(txTimer);
          txTimer = null;
        }
        resolve(val);
      };
      txTimer = setTimeout(() => {
        try {
          tx.abort();
        } catch {
          // ignore
        }
        finish(null);
      }, MEMOGRAPH_IDB_TIMEOUT_MS);
      if (typeof (txTimer as { unref?: () => void }).unref === "function") {
        (txTimer as { unref: () => void }).unref();
      }
      txReadPromise.then(
        (vals) => finish(vals),
        () => finish(null)
      );
    });

    if (!readResult) return null;
    const [deltas, chapters, overrides] = readResult;

    return {
      deltas,
      chapters,
      overrides: (overrides as MemoGraphRawBundle["overrides"]) || null,
    };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
    if (txTimer) clearTimeout(txTimer);
    if (db) {
      try {
        db.close();
      } catch {
        // ignore
      }
    }
  }
}

function normalizeChronoWeaveServerPath(rawPath: unknown): string | null {
  if (typeof rawPath !== "string") return null;
  const trimmed = rawPath.replace(/^\/+/, "").trim();
  if (!trimmed.startsWith(CHRONOWEAVE_SERVER_PREFIX)) return null;
  const fileName = trimmed.slice(CHRONOWEAVE_SERVER_PREFIX.length);
  if (!fileName || fileName.startsWith(".") || fileName.includes("/") || fileName.includes("\\")) {
    return null;
  }
  if (!CHRONOWEAVE_SAFE_FILENAME_RE.test(fileName)) return null;
  return `${CHRONOWEAVE_SERVER_PREFIX}${fileName}`;
}

async function fetchChronoWeaveJson(
  serverPath: string,
  fetchFn: typeof fetch,
  noCache: boolean,
  signal?: AbortSignal
): Promise<unknown | null> {
  const normalized = normalizeChronoWeaveServerPath(serverPath);
  if (!normalized) return null;
  const url = noCache ? `/${normalized}?t=${Date.now()}` : `/${normalized}`;
  try {
    const res = await fetchFn(url, {
      method: "GET",
      credentials: "same-origin",
      ...(noCache ? { cache: "no-store" as RequestCache } : {}),
      ...(signal ? { signal } : {}),
    });
    if (!res || res.status === 404 || !res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Zero-side-effect read-only reader for ChronoWeave (ex-MemoGraph v0.4+) v2 local file store.
 * - Reads `user/files/mg_<chatHash>_manifest.json` + referenced `metaFile` and `deltaChunks` via same-origin GET.
 * - Strictly validates ownership (`version === 2 && chatId === expectedChatId`) and filename patterns on every shard.
 * - Skips heavy binary `vectorChunks` completely and never calls any upload/delete API.
 */
export async function readChronoWeaveFromLocalFiles(
  chatId: string,
  fetchFn: typeof fetch | null | undefined
): Promise<MemoGraphRawBundle | null> {
  if (!chatId || typeof fetchFn !== "function") return null;

  const chatHash = computeChronoWeaveChatHash(chatId);
  const manifestPath = `${CHRONOWEAVE_SERVER_PREFIX}mg_${chatHash}_manifest.json`;

  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), CHRONOWEAVE_FILE_TIMEOUT_MS) : null;

  try {
    const rawManifest = await fetchChronoWeaveJson(manifestPath, fetchFn, true, ctrl?.signal);
    if (!isPlainObject(rawManifest)) return null;
    if (rawManifest.version !== 2 || rawManifest.chatId !== chatId) return null;

    const metaPrefix = `${CHRONOWEAVE_SERVER_PREFIX}mg_${chatHash}_meta_r`;
    const metaPath =
      typeof rawManifest.metaFile === "string"
        ? normalizeChronoWeaveServerPath(rawManifest.metaFile)
        : null;
    const validMetaPath =
      metaPath && metaPath.startsWith(metaPrefix) && metaPath.endsWith(".json") ? metaPath : null;

    const deltaEntries: Array<{ bucket: number; path: string }> = [];
    if (isPlainObject(rawManifest.deltaChunks)) {
      const deltaPrefix = `${CHRONOWEAVE_SERVER_PREFIX}mg_${chatHash}_d`;
      for (const [bucketKey, rawPath] of Object.entries(rawManifest.deltaChunks)) {
        if (!/^\d+$/.test(bucketKey)) continue;
        const norm = normalizeChronoWeaveServerPath(rawPath);
        if (
          norm &&
          norm.startsWith(`${deltaPrefix}${bucketKey}_r`) &&
          norm.endsWith(".json")
        ) {
          deltaEntries.push({ bucket: Number(bucketKey), path: norm });
        }
      }
      deltaEntries.sort((a, b) => a.bucket - b.bucket);
    }

    if (!validMetaPath && deltaEntries.length === 0) return null;

    const [rawMeta, ...rawDeltaChunks] = await Promise.all([
      validMetaPath ? fetchChronoWeaveJson(validMetaPath, fetchFn, false, ctrl?.signal) : Promise.resolve(null),
      ...deltaEntries.map((entry) => fetchChronoWeaveJson(entry.path, fetchFn, false, ctrl?.signal)),
    ]);

    let overrides: MemoGraphOverrides | null = null;
    let chapters: MemoGraphChapterRecord[] = [];
    if (isPlainObject(rawMeta) && rawMeta.version === 2 && rawMeta.chatId === chatId) {
      if (isPlainObject(rawMeta.overrides)) {
        overrides = rawMeta.overrides as MemoGraphOverrides;
      }
      if (Array.isArray(rawMeta.chapters)) {
        chapters = rawMeta.chapters as MemoGraphChapterRecord[];
      }
    }

    const deltas: MemoGraphFloorDelta[] = [];
    for (const chunk of rawDeltaChunks) {
      if (!isPlainObject(chunk) || chunk.version !== 2 || chunk.chatId !== chatId) continue;
      if (Array.isArray(chunk.deltas)) {
        for (const d of chunk.deltas) {
          if (isPlainObject(d)) deltas.push(d as unknown as MemoGraphFloorDelta);
        }
      }
    }

    if (deltas.length === 0 && chapters.length === 0 && !overrides) return null;

    return {
      deltas,
      chapters,
      overrides,
    };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ============================================================================
// Bridge C: SillyTavern Native Summarize Fallback
// ============================================================================

function readNativeSummarize(stContext: Record<string, any> | null | undefined, maxChars: number): string {
  if (!stContext || typeof stContext !== "object") return "";
  try {
    const meta = stContext.chatMetadata;
    if (!meta || typeof meta !== "object") return "";
    const candidates = [
      meta.extensions?.summarize?.memory,
      meta.summarize?.memory,
      typeof meta.summary === "string" ? meta.summary : "",
    ];
    for (const c of candidates) {
      if (typeof c === "string" && c.trim().length > 0) {
        return clipHeadTail(c.trim(), maxChars);
      }
    }
  } catch {
    // ignore
  }
  return "";
}

// ============================================================================
// Public Orchestration Entry Point
// ============================================================================

const EXTERNAL_PLUGIN_PROBE_TIMEOUT_MS = 2_000;

function withExternalProbeTimeout<T>(
  work: () => Promise<T> | T,
  timeoutMs = EXTERNAL_PLUGIN_PROBE_TIMEOUT_MS
): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(null);
    }, timeoutMs);
    if (typeof (timer as { unref?: () => void }).unref === "function") {
      (timer as { unref: () => void }).unref();
    }
    try {
      Promise.resolve(work()).then(
        (val) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(val);
        },
        () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(null);
        }
      );
    } catch {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(null);
    }
  });
}

export async function harvestExternalMemory(
  opts: HarvestExternalMemoryOptions
): Promise<ExternalMemorySnapshot> {
  const empty: ExternalMemorySnapshot = {
    sources: [],
    chronicleText: "",
    ledgerText: "",
    replacesEarlySummaries: false,
  };
  if (opts.enabled === false) return empty;

  const topW = opts.topWindow || null;
  const beforeFloor = Math.max(0, Math.floor(opts.beforeFloor || 0));
  const recentLower = String(opts.recentScanText || "").toLowerCase();
  const maxChronicleChars = Math.max(1_200, Math.round(opts.maxChronicleChars || 18_000));
  const maxLedgerChars = Math.max(1_200, Math.round(opts.maxLedgerChars || 10_000));

  const sources: string[] = [];
  let chronicleText = "";
  let replacesEarlySummaries = false;
  const ledgerParts: string[] = [];
  let ledgerBudgetLeft = maxLedgerChars;

  // 1. Probe ST-BaiBai-Book (`topWindow.STBaiBaiBook`) with timeout guard
  try {
    const bbs = topW?.STBaiBaiBook;
    if (bbs && typeof bbs === "object") {
      let bbsContributed = false;

      if (beforeFloor > 0 && typeof bbs.getHistory === "function") {
        const rawHist = await withExternalProbeTimeout(() =>
          bbs.getHistory({ before: beforeFloor })
        );
        if (rawHist !== null && rawHist !== undefined) {
          const norm = normalizeBaiBaiHistoryResult(rawHist);
          if (norm.text) {
            chronicleText = clipHeadTail(norm.text, maxChronicleChars);
            replacesEarlySummaries = norm.reliableCoverage;
            bbsContributed = true;
          }
        }
      }

      if (typeof bbs.getSnapshot === "function" && ledgerBudgetLeft >= 400) {
        const rawSnap = await withExternalProbeTimeout(() => bbs.getSnapshot());
        if (rawSnap !== null && rawSnap !== undefined) {
          const formatted = formatBaiBaiSnapshot(rawSnap, recentLower, ledgerBudgetLeft);
          if (formatted) {
            ledgerParts.push(formatted);
            ledgerBudgetLeft = Math.max(0, ledgerBudgetLeft - formatted.length - 4);
            bbsContributed = true;
          }
        }
      }

      if (bbsContributed) sources.push("柏宝书");
    }
  } catch {
    // ignore BaiBai-Book probe errors
  }

  // 2. Probe ChronoWeave (v0.4+ local file store `user/files/mg_<hash>_manifest.json`) with legacy MemoGraph IndexedDB (`memograph-v1`) fallback
  try {
    const mgChatId = resolveMemoGraphChatId(opts.stContext, topW);
    if (mgChatId && (!chronicleText || ledgerBudgetLeft >= 300)) {
      const fetchFn: typeof fetch | null | undefined =
        opts.fetchImpl !== undefined
          ? opts.fetchImpl
          : typeof topW?.fetch === "function"
            ? (topW.fetch.bind(topW) as typeof fetch)
            : typeof window !== "undefined" && typeof window.fetch === "function"
              ? window.fetch.bind(window)
              : undefined;
      const idbFactory: IDBFactory | null | undefined =
        opts.indexedDB !== undefined
          ? opts.indexedDB
          : (topW?.indexedDB as IDBFactory | undefined) ??
            (typeof globalThis !== "undefined" ? (globalThis as Record<string, any>).indexedDB : undefined);

      let bundle = await readChronoWeaveFromLocalFiles(mgChatId, fetchFn);
      let loadedFromV2Files = Boolean(bundle);
      if (!bundle) {
        bundle = await readMemoGraphFromIndexedDB(mgChatId, idbFactory);
      }

      if (bundle) {
        const providerName =
          loadedFromV2Files || isChronoWeaveBrandDetected(opts.stContext, topW)
            ? "ChronoWeave"
            : "MemoGraph";
        const mgRes = projectAndFormatMemoGraph({
          bundle,
          activeSwipes: buildActiveSwipeMap(opts.stContext),
          beforeFloor,
          recentLower,
          needChronicle: !chronicleText && beforeFloor > 0,
          maxChronicleChars,
          maxLedgerChars: ledgerBudgetLeft,
          providerLabel: providerName,
        });
        let mgContributed = false;
        if (mgRes.chronicleText && !chronicleText) {
          chronicleText = mgRes.chronicleText;
          replacesEarlySummaries = mgRes.replacesEarlySummaries;
          mgContributed = true;
        }
        if (mgRes.ledgerText) {
          ledgerParts.push(mgRes.ledgerText);
          ledgerBudgetLeft = Math.max(0, ledgerBudgetLeft - mgRes.ledgerText.length - 4);
          mgContributed = true;
        }
        if (mgContributed) sources.push(providerName);
      }
    }
  } catch {
    // ignore ChronoWeave / MemoGraph probe errors
  }

  // 3. Probe AlbusKen/shujuku ACU (`topWindow.AutoCardUpdaterAPI` / `AutoCardUpdaterV2API`) with timeout guard
  try {
    const acu = topW?.AutoCardUpdaterAPI || topW?.AutoCardUpdaterV2API;
    if (acu && typeof acu === "object" && typeof acu.exportTableAsJson === "function") {
      const rawExport = await withExternalProbeTimeout(() => acu.exportTableAsJson());
      const tables = rawExport !== null && rawExport !== undefined ? normalizeAcuTables(rawExport) : [];
      if (tables.length > 0) {
        const acuRes = extractFromAcuTables(
          tables,
          recentLower,
          !chronicleText,
          maxChronicleChars,
          ledgerBudgetLeft
        );
        let acuContributed = false;
        if (acuRes.chronicleText && !chronicleText) {
          chronicleText = acuRes.chronicleText;
          replacesEarlySummaries = false; // ACU chronicle complements rather than assuming floor-complete coverage
          acuContributed = true;
        }
        if (acuRes.ledgerText) {
          ledgerParts.push(acuRes.ledgerText);
          ledgerBudgetLeft = Math.max(0, ledgerBudgetLeft - acuRes.ledgerText.length - 4);
          acuContributed = true;
        }
        if (acuContributed) sources.push("龙血玄黄(ACU)");
      }
    }
  } catch {
    // ignore ACU probe errors
  }

  // 4. Fallback to SillyTavern native Summarize (`chatMetadata.extensions.summarize.memory`)
  if (!chronicleText) {
    const nativeSum = readNativeSummarize(opts.stContext, maxChronicleChars);
    if (nativeSum) {
      chronicleText = nativeSum;
      replacesEarlySummaries = false;
      sources.push("酒馆内置摘要");
    }
  }

  return {
    sources,
    chronicleText,
    ledgerText: ledgerParts.join("\n\n").slice(0, maxLedgerChars).trim(),
    replacesEarlySummaries,
  };
}
