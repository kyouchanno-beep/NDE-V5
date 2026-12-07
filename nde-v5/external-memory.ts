/**
 * Read-Only External Memory Bridge (NDE V5.1.1):
 * - Auto-probes SillyTavern long-term memory plugins strictly in read-only mode (zero writes, zero mutations):
 *   1. ST-BaiBai-Book (`topWindow.STBaiBaiBook`: `getHistory({ before })` + `getSnapshot()`)
 *   2. AlbusKen/shujuku ACU (`topWindow.AutoCardUpdaterAPI` / `AutoCardUpdaterV2API`: `exportTableAsJson()`)
 *   3. SillyTavern native Summarize fallback (`chatMetadata.extensions.summarize.memory`)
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

  // 1. Probe ST-BaiBai-Book (`topWindow.STBaiBaiBook`)
  try {
    const bbs = topW?.STBaiBaiBook;
    if (bbs && typeof bbs === "object") {
      let bbsContributed = false;

      if (beforeFloor > 0 && typeof bbs.getHistory === "function") {
        try {
          const rawHist = await Promise.resolve(bbs.getHistory({ before: beforeFloor }));
          const norm = normalizeBaiBaiHistoryResult(rawHist);
          if (norm.text) {
            chronicleText = clipHeadTail(norm.text, maxChronicleChars);
            replacesEarlySummaries = norm.reliableCoverage;
            bbsContributed = true;
          }
        } catch {
          // ignore getHistory errors gracefully
        }
      }

      if (typeof bbs.getSnapshot === "function" && ledgerBudgetLeft >= 400) {
        try {
          const rawSnap = await Promise.resolve(bbs.getSnapshot());
          const formatted = formatBaiBaiSnapshot(rawSnap, recentLower, ledgerBudgetLeft);
          if (formatted) {
            ledgerParts.push(formatted);
            ledgerBudgetLeft = Math.max(0, ledgerBudgetLeft - formatted.length - 4);
            bbsContributed = true;
          }
        } catch {
          // ignore getSnapshot errors gracefully
        }
      }

      if (bbsContributed) sources.push("柏宝书");
    }
  } catch {
    // ignore BaiBai-Book probe errors
  }

  // 2. Probe AlbusKen/shujuku ACU (`topWindow.AutoCardUpdaterAPI` / `AutoCardUpdaterV2API`)
  try {
    const acu = topW?.AutoCardUpdaterAPI || topW?.AutoCardUpdaterV2API;
    if (acu && typeof acu === "object" && typeof acu.exportTableAsJson === "function") {
      const rawExport = await Promise.resolve(acu.exportTableAsJson());
      const tables = normalizeAcuTables(rawExport);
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

  // 3. Fallback to SillyTavern native Summarize (`chatMetadata.extensions.summarize.memory`)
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
