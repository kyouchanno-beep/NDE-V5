import type { WorldbookEntryLike } from "./types";
import { getCompiledWorldbookRegex, normalizeWorldbookKeys } from "./harvester";

export interface HostEjsTemplateLike {
  prepareContext?: (
    customData?: Record<string, unknown>
  ) => Promise<Record<string, unknown>> | Record<string, unknown>;
  evalTemplate?: (
    code: string,
    context?: Record<string, unknown>,
    options?: Record<string, unknown>
  ) => Promise<string> | string;
}

export interface ResolveControllersOptions {
  /**
   * Optional pre-scan text (recent chat + char bio + directives + vault).
   * When provided, keyword-triggered (non-constant) EJS entries are only evaluated when their
   * keys match this text, constant entries, or 1-pass recursive hits — avoiding running evalTemplate
   * on 100+ dormant blue-light EJS entries.
   */
  activeScanText?: string;
  /** Optional override for total host evalTemplate budget in ms (defaults to EJS_TOTAL_HOST_BUDGET_MS). */
  hostBudgetMs?: number;
}

export interface ResolvedControllerWorldbook {
  /** Worldbook entries with raw EJS controllers/entries replaced by clean rendered entries. */
  entries: WorldbookEntryLike[];
  /** Sorted unique titles of dynamically pulled/rendered constant controller entries. */
  activeTitles: string[];
  /** Deterministic digit-normalized render hash of active constant controllers. */
  renderSig: string;
  /** Compact digit-normalized skeleton of active constant controllers for bigram similarity gating. */
  renderSkeleton: string;
  /** True when at least one constant EJS controller entry was detected in char/chat worldbooks. */
  hasControllers: boolean;
}

const EJS_TAG_RE = /<%[\s\S]+?%>/;
const EJS_DYNAMIC_CALL_RE = /\b(?:getwi|getvar)\s*\(|\b(?:stat_data|variables)\s*(?:\?\.|\.|\[)/;
const EJS_SKIP_TITLE_RE =
  /(?:^\[mvu_update\]|^TavernDB-ACU-|^ACU[-_]|变量更新规则|变量输出格式|变量列表|状态栏|-(?:开始|结束|表头|索引)$|Wrapper(?:Start|End)$|包裹-(?:上|下)$|内容指导控制器|癖好指导控制器|NPC生成规则|NSFW元数据|破甲|越狱|防抢话|思维链|输出格式|格式要求|字数要求|系统指令|行文规范|行文规则|文风要求|扮演须知|自动(?:剧情)?总结|第三方总结)/i;
const EJS_SKIP_CONTENT_RE =
  /(?:TavernDB-ACU-|ACU-CustomExport|<!--\s*ACU|<UpdateVariable\b|自动剧情总结生成)/i;

function hashText(input: string): string {
  let h1 = 2166136261;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ (c + i), 2246822519);
  }
  return `${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
}

function deepCloneReadOnly<T>(val: T): T {
  if (val === null || val === undefined || typeof val !== "object") return val;
  try {
    return JSON.parse(JSON.stringify(val)) as T;
  } catch {
    return val;
  }
}

const EJS_MAX_DEPTH = 4;
const EJS_MAX_GETWI_CALLS = 64;
const EJS_HOST_PREPARE_TIMEOUT_MS = 1_500;
const EJS_HOST_EVAL_TIMEOUT_MS = 1_200;
const EJS_TOTAL_HOST_BUDGET_MS = 2_800;
const EJS_YIELD_SLICE_MS = 14;

function withEjsTimeout<T>(work: Promise<T> | T, timeoutMs: number): Promise<T> {
  if (!work || typeof (work as PromiseLike<T>).then !== "function") {
    return Promise.resolve(work);
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("EJS_HOST_TIMEOUT"));
    }, timeoutMs);
    if (typeof (timer as { unref?: () => void }).unref === "function") {
      (timer as { unref: () => void }).unref();
    }
    Promise.resolve(work).then(
      (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Normalizes volatile numeric counters/timestamps (`10 -> #`, `14:30 -> #:#`) and collapses whitespace
 * so pure numeric/time interpolation inside a constant EJS controller never causes per-turn wakeup jitter.
 */
export function normalizeControllerSkeleton(text: string): string {
  if (!text) return "";
  return String(text)
    .replace(/\d+(?:\.\d+)?/g, "#")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Computes character-bigram Dice similarity (0..1) between two normalized controller skeletons.
 * Used to distinguish small inline interpolations (e.g. weather/location word tweaks -> >= 0.75)
 * from genuine inline `if/else` stage/route branch switches (< 0.75).
 */
export function computeTextBigramSimilarity(a: string, b: string): number {
  const na = normalizeControllerSkeleton(a);
  const nb = normalizeControllerSkeleton(b);
  if (na === nb) return 1;
  if (na.length < 2 || nb.length < 2) return 0;

  const mapA = new Map<string, number>();
  let totalA = 0;
  for (let i = 0; i < na.length - 1; i++) {
    const bg = na.slice(i, i + 2);
    mapA.set(bg, (mapA.get(bg) || 0) + 1);
    totalA += 1;
  }

  let intersection = 0;
  let totalB = 0;
  for (let i = 0; i < nb.length - 1; i++) {
    const bg = nb.slice(i, i + 2);
    totalB += 1;
    const cnt = mapA.get(bg) || 0;
    if (cnt > 0) {
      intersection += 1;
      mapA.set(bg, cnt - 1);
    }
  }
  return totalA + totalB > 0 ? (2 * intersection) / (totalA + totalB) : 1;
}

export function stripResidualEjsTags(text: string): string {
  if (!text) return "";
  return String(text)
    .replace(/<%#[\s\S]*?%>/g, "")
    .replace(/<%[\s\S]*?%>/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isConstantWorldbookEntry(entry: WorldbookEntryLike | null | undefined): boolean {
  return Boolean(entry && (entry.constant || entry.strategy?.type === "constant"));
}

/**
 * Returns true for any enabled non-global worldbook entry containing dynamic EJS logic
 * (whether constant controller or keyword-triggered conditional entry).
 */
export function isEjsWorldbookEntry(entry: WorldbookEntryLike | null | undefined): boolean {
  if (!entry || entry.enabled === false || entry.disable === true) return false;
  if (entry.__ndeBookSource === "global") return false;
  const content = String(entry.content || "");
  if (!content || !EJS_TAG_RE.test(content)) return false;
  const title = String(entry.name || entry.comment || "").trim();
  if (EJS_SKIP_TITLE_RE.test(title)) return false;
  if (EJS_SKIP_CONTENT_RE.test(content)) return false;
  return EJS_DYNAMIC_CALL_RE.test(content);
}

/**
 * Returns true ONLY for constant (always-on) EJS controller entries that dynamically mount
 * stage/route lore. Keyword-triggered EJS entries (e.g. conditional NPC bios) are pre-rendered
 * in place without being promoted to constant or top-priority controllers.
 */
export function isEjsControllerEntry(entry: WorldbookEntryLike | null | undefined): boolean {
  return isEjsWorldbookEntry(entry) && isConstantWorldbookEntry(entry);
}

function extractGetvarDefault(opts: unknown): unknown {
  if (opts === null || opts === undefined) return undefined;
  if (typeof opts === "object") {
    return "defaults" in (opts as Record<string, unknown>)
      ? (opts as { defaults?: unknown }).defaults
      : undefined;
  }
  // Support shorthand primitive defaults like `getvar('stat_data.stage', 'init')` or `getvar('level', 1)`
  return opts;
}

/**
 * Read-only dot/bracket path lookup into cloned MVU variables.
 * Supports `stat_data.a.b`, shorthand `a.b`, `{ defaults }` option objects, AND primitive default values.
 */
export function readVarByPath(
  vars: Record<string, unknown> | null | undefined,
  rawPath: unknown,
  opts?: unknown
): unknown {
  const defaultVal = extractGetvarDefault(opts);
  const pathStr = String(rawPath || "").trim();
  if (!pathStr || !vars || typeof vars !== "object") {
    return defaultVal;
  }
  const parseSegments = (p: string): string[] => {
    const out: string[] = [];
    const re = /[^.[\]]+|\[(?:'([^']*)'|"([^"]*)"|([^\]]+))\]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(p)) !== null) {
      const seg = m[1] ?? m[2] ?? m[3] ?? m[0];
      if (seg !== undefined && seg !== "") out.push(seg.trim());
    }
    return out;
  };
  const walk = (root: unknown, segs: string[]): { found: boolean; value: unknown } => {
    let cur: unknown = root;
    for (const s of segs) {
      if (cur === null || cur === undefined || typeof cur !== "object") {
        return { found: false, value: undefined };
      }
      if (!Object.prototype.hasOwnProperty.call(cur, s)) {
        return { found: false, value: undefined };
      }
      cur = (cur as Record<string, unknown>)[s];
    }
    return { found: true, value: cur };
  };

  const segs = parseSegments(pathStr);
  if (segs.length === 0) return defaultVal;

  const direct = walk(vars, segs);
  if (direct.found && direct.value !== undefined) return direct.value;

  // Fallback: if path omits `stat_data.`, look inside `vars.stat_data`
  if (segs[0] !== "stat_data" && vars.stat_data && typeof vars.stat_data === "object") {
    const nested = walk(vars.stat_data, segs);
    if (nested.found && nested.value !== undefined) return nested.value;
  }
  // Reverse fallback: if path starts with `stat_data.` but caller passed unwrapped stat_data
  if (segs[0] === "stat_data" && segs.length > 1) {
    const unwrapped = walk(vars, segs.slice(1));
    if (unwrapped.found && unwrapped.value !== undefined) return unwrapped.value;
  }
  return defaultVal;
}

// ============================================================================
// Pure Zero-eval / Zero-Function Fallback Evaluator for Standard EJS Controllers
// ============================================================================

interface EjsToken {
  type: "text" | "code" | "output";
  value: string;
}

function tokenizeEjs(template: string): EjsToken[] {
  const tokens: EjsToken[] = [];
  const re = /<%([#_\-=]?)([\s\S]*?)([_\-]?)%>/g;
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(template)) !== null) {
    if (m.index > lastIdx) {
      tokens.push({ type: "text", value: template.slice(lastIdx, m.index) });
    }
    const prefix = m[1];
    const body = m[2].trim();
    if (prefix === "#") {
      // EJS comment
    } else if (prefix === "=" || prefix === "-") {
      if (body) tokens.push({ type: "output", value: body });
    } else {
      if (body) tokens.push({ type: "code", value: body });
    }
    lastIdx = m.index + m[0].length;
  }
  if (lastIdx < template.length) {
    tokens.push({ type: "text", value: template.slice(lastIdx) });
  }
  return tokens;
}

function splitTopLevel(expr: string, sep: string): string[] {
  const parts: string[] = [];
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (quote) {
      if (ch === "\\" && i + 1 < expr.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "(") depthParen += 1;
    else if (ch === ")") depthParen = Math.max(0, depthParen - 1);
    else if (ch === "[") depthBracket += 1;
    else if (ch === "]") depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === "{") depthBrace += 1;
    else if (ch === "}") depthBrace = Math.max(0, depthBrace - 1);
    else if (
      depthParen === 0 &&
      depthBracket === 0 &&
      depthBrace === 0 &&
      expr.slice(i, i + sep.length) === sep
    ) {
      // Guard multi-char operators against partial prefix/suffix collisions
      if (
        sep === "=" &&
        (expr[i + 1] === "=" || expr[i - 1] === "=" || expr[i - 1] === "!" || expr[i - 1] === "<" || expr[i - 1] === ">")
      ) {
        continue;
      }
      if (sep === "==" && (expr[i + 2] === "=" || expr[i - 1] === "=" || expr[i - 1] === "!")) {
        continue;
      }
      if (sep === "!=" && expr[i + 2] === "=") {
        continue;
      }
      if ((sep === ">" || sep === "<") && expr[i + 1] === "=") {
        continue;
      }
      if (sep === "?" && (expr[i + 1] === "?" || expr[i - 1] === "?" || expr[i + 1] === ".")) {
        continue;
      }
      parts.push(expr.slice(start, i).trim());
      i += sep.length - 1;
      start = i + 1;
    }
  }
  parts.push(expr.slice(start).trim());
  return parts;
}

/**
 * Splits a top-level ternary expression `cond ? whenTrue : whenFalse`,
 * properly skipping `??` (nullish coalescing), `?.` (optional chaining), and nested ternaries.
 */
function splitTopLevelTernary(expr: string): [string, string, string] | null {
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  let quote: string | null = null;
  let qIdx = -1;
  let nestedQ = 0;

  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (quote) {
      if (ch === "\\" && i + 1 < expr.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "(") depthParen += 1;
    else if (ch === ")") depthParen = Math.max(0, depthParen - 1);
    else if (ch === "[") depthBracket += 1;
    else if (ch === "]") depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === "{") depthBrace += 1;
    else if (ch === "}") depthBrace = Math.max(0, depthBrace - 1);
    else if (depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
      if (ch === "?") {
        // Skip `??` and `?.`
        if (expr[i + 1] === "?" || expr[i - 1] === "?" || expr[i + 1] === ".") continue;
        if (qIdx === -1) {
          qIdx = i;
        } else {
          nestedQ += 1;
        }
      } else if (ch === ":" && qIdx !== -1) {
        if (nestedQ === 0) {
          const cond = expr.slice(0, qIdx).trim();
          const whenTrue = expr.slice(qIdx + 1, i).trim();
          const whenFalse = expr.slice(i + 1).trim();
          if (cond && whenTrue && whenFalse) {
            return [cond, whenTrue, whenFalse];
          }
          return null;
        }
        nestedQ -= 1;
      }
    }
  }
  return null;
}

function stripOuterParens(expr: string): string {
  let s = expr.trim();
  while (s.startsWith("(") && s.endsWith(")")) {
    let depth = 0;
    let quote: string | null = null;
    let wrapsAll = true;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (quote) {
        if (ch === "\\") {
          i += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === "`") {
        quote = ch;
        continue;
      }
      if (ch === "(") depth += 1;
      else if (ch === ")") {
        depth -= 1;
        if (depth === 0 && i < s.length - 1) {
          wrapsAll = false;
          break;
        }
      }
    }
    if (!wrapsAll) break;
    s = s.slice(1, -1).trim();
  }
  return s;
}

function resolveLocalPath(expr: string, locals: Record<string, unknown>): { matched: boolean; value: unknown } {
  if (Object.prototype.hasOwnProperty.call(locals, expr)) {
    return { matched: true, value: locals[expr] };
  }
  // Match `base` followed by `.prop`, `?.prop`, `['prop']`, `["prop"]`, `?.['prop']`, or `[0]`
  const baseMatch = expr.match(/^([a-zA-Z_$\u4e00-\u9fff][\w$\u4e00-\u9fff]*)([\s\S]*)$/);
  if (!baseMatch) return { matched: false, value: undefined };
  const base = baseMatch[1];
  const rest = baseMatch[2];
  if (!rest) return { matched: false, value: undefined };
  if (!Object.prototype.hasOwnProperty.call(locals, base)) {
    return { matched: false, value: undefined };
  }

  let cur: unknown = locals[base];
  let idx = 0;
  while (idx < rest.length) {
    let part = rest.slice(idx);
    // Optional chaining prefix `?.`
    if (part.startsWith("?.")) {
      idx += 2;
      part = rest.slice(idx);
      if (part.startsWith("[")) {
        // `?.[key]`
      } else {
        const idM = part.match(/^([a-zA-Z_$\u4e00-\u9fff][\w$\u4e00-\u9fff]*)/);
        if (!idM) return { matched: false, value: undefined };
        if (cur === null || cur === undefined || typeof cur !== "object") {
          return { matched: true, value: undefined };
        }
        cur = (cur as Record<string, unknown>)[idM[1]];
        idx += idM[1].length;
        continue;
      }
    } else if (part.startsWith(".")) {
      idx += 1;
      part = rest.slice(idx);
      const idM = part.match(/^([a-zA-Z_$\u4e00-\u9fff][\w$\u4e00-\u9fff]*)/);
      if (!idM) return { matched: false, value: undefined };
      if (cur === null || cur === undefined || typeof cur !== "object") {
        return { matched: true, value: undefined };
      }
      cur = (cur as Record<string, unknown>)[idM[1]];
      idx += idM[1].length;
      continue;
    }

    if (part.startsWith("[")) {
      const brM = part.match(/^\[\s*(?:'([^']*)'|"([^"]*)"|(-?\d+))\s*\]/);
      if (!brM) return { matched: false, value: undefined };
      const key = brM[1] ?? brM[2] ?? brM[3];
      if (cur === null || cur === undefined || typeof cur !== "object") {
        return { matched: true, value: undefined };
      }
      cur = (cur as Record<string, unknown>)[key];
      idx += brM[0].length;
      continue;
    }

    return { matched: false, value: undefined };
  }

  return { matched: true, value: cur };
}

interface FallbackEvalScope {
  locals: Record<string, unknown>;
  getvar: (path: unknown, opts?: unknown) => unknown;
  getwi: (book: unknown, title?: unknown) => string;
}

function evalSimpleExpr(rawExpr: string, scope: FallbackEvalScope, depth = 0): unknown {
  if (depth > 16) return undefined;
  const expr = stripOuterParens(rawExpr).replace(/^await\s+/, "").trim();
  if (!expr) return undefined;

  // 1. Ternary `cond ? a : b` (lowest precedence — MUST split BEFORE ??, ||, && so `a ? b || c : d` works!)
  const ternary = splitTopLevelTernary(expr);
  if (ternary) {
    const cond = evalSimpleExpr(ternary[0], scope, depth + 1);
    return evalSimpleExpr(cond ? ternary[1] : ternary[2], scope, depth + 1);
  }

  // 2. Nullish coalescing `a ?? b`
  const nullishParts = splitTopLevel(expr, "??");
  if (nullishParts.length > 1) {
    for (const p of nullishParts) {
      const v = evalSimpleExpr(p, scope, depth + 1);
      if (v !== null && v !== undefined) return v;
    }
    return undefined;
  }

  // 3. Logical OR `||`
  const orParts = splitTopLevel(expr, "||");
  if (orParts.length > 1) {
    let last: unknown = false;
    for (const p of orParts) {
      last = evalSimpleExpr(p, scope, depth + 1);
      if (last) return last;
    }
    return last;
  }

  // 4. Logical AND `&&`
  const andParts = splitTopLevel(expr, "&&");
  if (andParts.length > 1) {
    let last: unknown = true;
    for (const p of andParts) {
      last = evalSimpleExpr(p, scope, depth + 1);
      if (!last) return last;
    }
    return last;
  }

  // 5. Comparison operators (strict & loose)
  const cmpOps = ["===", "!==", ">=", "<=", "==", "!=", ">", "<"] as const;
  for (const op of cmpOps) {
    const parts = splitTopLevel(expr, op);
    if (parts.length === 2 && parts[0] && parts[1]) {
      const l = evalSimpleExpr(parts[0], scope, depth + 1);
      const r = evalSimpleExpr(parts[1], scope, depth + 1);
      switch (op) {
        case "===":
          return l === r;
        case "!==":
          return l !== r;
        case "==":
          // eslint-disable-next-line eqeqeq
          return l == r;
        case "!=":
          // eslint-disable-next-line eqeqeq
          return l != r;
        case ">=":
          return Number(l) >= Number(r);
        case "<=":
          return Number(l) <= Number(r);
        case ">":
          return Number(l) > Number(r);
        case "<":
          return Number(l) < Number(r);
      }
    }
  }

  // 6. Unary `!expr`
  if (expr.startsWith("!") && !expr.startsWith("!=")) {
    return !evalSimpleExpr(expr.slice(1), scope, depth + 1);
  }

  // 7. Method call `.includes(...)` / `.startsWith(...)` / `.endsWith(...)` (supports optional `?.`)
  const methodMatch = expr.match(/^([\s\S]+?)\??\.(includes|startsWith|endsWith)\(([\s\S]*)\)$/);
  if (methodMatch) {
    const target = evalSimpleExpr(methodMatch[1], scope, depth + 1);
    const arg = evalSimpleExpr(methodMatch[3], scope, depth + 1);
    if (methodMatch[2] === "includes") {
      if (Array.isArray(target)) return target.includes(arg);
      if (typeof target === "string") return target.includes(String(arg ?? ""));
      return false;
    }
    if (typeof target === "string") {
      const needle = String(arg ?? "");
      return methodMatch[2] === "startsWith" ? target.startsWith(needle) : target.endsWith(needle);
    }
    return false;
  }

  // 8. Built-in safe calls: getvar(...), getwi(...), String(...), Number(...), Boolean(...)
  const callMatch = expr.match(/^(getvar|getwi|String|Number|Boolean)\(([\s\S]*)\)$/);
  if (callMatch) {
    const fn = callMatch[1];
    const argsRaw = callMatch[2].trim();
    const args = argsRaw ? splitTopLevel(argsRaw, ",").map((a) => evalSimpleExpr(a, scope, depth + 1)) : [];
    if (fn === "getvar") {
      return scope.getvar(args[0], args[1]);
    }
    if (fn === "getwi") {
      if (args.length >= 2) return scope.getwi(args[0], args[1]);
      return scope.getwi(null, args[0]);
    }
    if (fn === "String") return String(args[0] ?? "");
    if (fn === "Number") return Number(args[0]);
    if (fn === "Boolean") return Boolean(args[0]);
  }

  // 9. Literals
  if ((expr.startsWith("'") && expr.endsWith("'")) || (expr.startsWith('"') && expr.endsWith('"'))) {
    return expr.slice(1, -1).replace(/\\(['"\\nrt])/g, (_m, c) => (c === "n" ? "\n" : c === "r" ? "\r" : c === "t" ? "\t" : c));
  }
  if (expr === "true") return true;
  if (expr === "false") return false;
  if (expr === "null") return null;
  if (expr === "undefined") return undefined;
  if (/^-?\d+(?:\.\d+)?$/.test(expr)) return Number(expr);

  // Array literal `[a, b, c]`
  if (expr.startsWith("[") && expr.endsWith("]")) {
    const inner = expr.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevel(inner, ",").map((item) => evalSimpleExpr(item, scope, depth + 1));
  }

  // Object literal `{ defaults: ... }`
  if (expr.startsWith("{") && expr.endsWith("}")) {
    const inner = expr.slice(1, -1).trim();
    const obj: Record<string, unknown> = {};
    if (!inner) return obj;
    for (const pair of splitTopLevel(inner, ",")) {
      const colonIdx = pair.indexOf(":");
      if (colonIdx <= 0) continue;
      const rawK = pair.slice(0, colonIdx).trim().replace(/^['"]|['"]$/g, "");
      const rawV = pair.slice(colonIdx + 1).trim();
      obj[rawK] = evalSimpleExpr(rawV, scope, depth + 1);
    }
    return obj;
  }

  // 10. Local variable or dotted/optional-chained/bracketed path (e.g. `stat_data?.天机?.岁时`, `stat_data['阶段']`)
  const localResolved = resolveLocalPath(expr, scope.locals);
  if (localResolved.matched) {
    return localResolved.value;
  }

  return undefined;
}

interface ControlFrame {
  kind: "if" | "switch";
  parentActive: boolean;
  /** Whether current branch is executing. */
  active: boolean;
  /** For `if`: whether any previous branch matched. For `switch`: whether a case matched and hasn't hit `break`. */
  matchedAny: boolean;
  switchVal?: unknown;
  switchBroken?: boolean;
}

function renderEjsFallback(template: string, scope: FallbackEvalScope): string {
  const tokens = tokenizeEjs(template);
  const out: string[] = [];
  const stack: ControlFrame[] = [];

  const isCurrentlyActive = () => stack.every((f) => f.active);

  const splitStatements = (code: string): string[] => {
    const clean = code.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
    const stmts: string[] = [];
    let cur = "";
    let depthParen = 0;
    let quote: string | null = null;
    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (quote) {
        cur += ch;
        if (ch === "\\" && i + 1 < clean.length) {
          cur += clean[++i];
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === "`") {
        quote = ch;
        cur += ch;
        continue;
      }
      if (ch === "(") depthParen += 1;
      else if (ch === ")") depthParen = Math.max(0, depthParen - 1);

      if (depthParen === 0 && (ch === ";" || ch === "\n")) {
        const trimmed = cur.trim();
        if (trimmed) stmts.push(trimmed);
        cur = "";
      } else if (depthParen === 0 && ch === "{") {
        cur += "{";
        const trimmed = cur.trim();
        if (trimmed) stmts.push(trimmed);
        cur = "";
      } else if (depthParen === 0 && ch === "}") {
        const before = cur.trim();
        if (before) stmts.push(before);
        stmts.push("}");
        cur = "";
      } else {
        cur += ch;
      }
    }
    const tail = cur.trim();
    if (tail) stmts.push(tail);
    return stmts;
  };

  for (const tok of tokens) {
    if (tok.type === "text") {
      if (isCurrentlyActive()) out.push(tok.value);
      continue;
    }
    if (tok.type === "output") {
      if (isCurrentlyActive()) {
        const val = evalSimpleExpr(tok.value, scope);
        if (val !== undefined && val !== null) out.push(String(val));
      }
      continue;
    }

    // Code block
    const stmts = splitStatements(tok.value);
    for (let i = 0; i < stmts.length; i++) {
      const stmt = stmts[i];

      // Handle `} else if (...) {` or `} else {` split across `}` + next stmt
      if (stmt === "}") {
        const next = stmts[i + 1] || "";
        const elseIfMatch = next.match(/^else\s+if\s*\(([\s\S]+)\)\s*\{$/);
        const elseMatch = /^else\s*\{$/.test(next);
        if ((elseIfMatch || elseMatch) && stack.length > 0 && stack[stack.length - 1].kind === "if") {
          const top = stack[stack.length - 1];
          if (!top.parentActive || top.matchedAny) {
            top.active = false;
          } else if (elseIfMatch) {
            const cond = Boolean(evalSimpleExpr(elseIfMatch[1], scope));
            top.active = cond;
            if (cond) top.matchedAny = true;
          } else {
            top.active = true;
            top.matchedAny = true;
          }
          i += 1;
          continue;
        }
        if (stack.length > 0) stack.pop();
        continue;
      }

      const ifMatch = stmt.match(/^if\s*\(([\s\S]+)\)\s*\{$/);
      if (ifMatch) {
        const parentActive = isCurrentlyActive();
        const cond = parentActive ? Boolean(evalSimpleExpr(ifMatch[1], scope)) : false;
        stack.push({
          kind: "if",
          parentActive,
          active: parentActive && cond,
          matchedAny: cond,
        });
        continue;
      }

      const switchMatch = stmt.match(/^switch\s*\(([\s\S]+)\)\s*\{$/);
      if (switchMatch) {
        const parentActive = isCurrentlyActive();
        const val = parentActive ? evalSimpleExpr(switchMatch[1], scope) : undefined;
        stack.push({
          kind: "switch",
          parentActive,
          active: false,
          matchedAny: false,
          switchVal: val,
          switchBroken: false,
        });
        continue;
      }

      const caseMatch = stmt.match(/^case\s+([\s\S]+):([\s\S]*)$/);
      if (caseMatch && stack.length > 0 && stack[stack.length - 1].kind === "switch") {
        const top = stack[stack.length - 1];
        if (top.parentActive && !top.switchBroken) {
          const cv = evalSimpleExpr(caseMatch[1], scope);
          if (top.active || cv === top.switchVal) {
            top.active = true;
            top.matchedAny = true;
          }
        }
        const trailing = caseMatch[2].trim();
        if (trailing) stmts.splice(i + 1, 0, trailing);
        continue;
      }

      const defaultMatch = stmt.match(/^default\s*:([\s\S]*)$/);
      if (defaultMatch && stack.length > 0 && stack[stack.length - 1].kind === "switch") {
        const top = stack[stack.length - 1];
        if (top.parentActive && !top.switchBroken && !top.matchedAny) {
          top.active = true;
          top.matchedAny = true;
        }
        const trailing = defaultMatch[1].trim();
        if (trailing) stmts.splice(i + 1, 0, trailing);
        continue;
      }

      if (stmt === "break" && stack.length > 0 && stack[stack.length - 1].kind === "switch") {
        const top = stack[stack.length - 1];
        if (top.active) {
          top.active = false;
          top.switchBroken = true;
        }
        continue;
      }

      if (!isCurrentlyActive()) continue;

      // Variable declaration `const/let/var x = expr`
      const declMatch = stmt.match(/^(?:const|let|var)\s+([a-zA-Z_$\u4e00-\u9fff][\w$\u4e00-\u9fff]*)\s*=\s*([\s\S]+)$/);
      if (declMatch) {
        scope.locals[declMatch[1]] = evalSimpleExpr(declMatch[2], scope);
        continue;
      }

      // Re-assignment `x = expr`
      const assignMatch = stmt.match(/^([a-zA-Z_$\u4e00-\u9fff][\w$\u4e00-\u9fff]*)\s*=\s*([\s\S]+)$/);
      if (assignMatch && Object.prototype.hasOwnProperty.call(scope.locals, assignMatch[1])) {
        scope.locals[assignMatch[1]] = evalSimpleExpr(assignMatch[2], scope);
        continue;
      }
    }
  }

  return out.join("");
}

// ============================================================================
// Public Read-Only Worldbook Controller Resolver
// ============================================================================

interface EvalTemplateOutcome {
  text: string;
  pulledTitles: Set<string>;
  pulledRefs: Set<WorldbookEntryLike>;
}

function extractEntryRawKeys(entry: WorldbookEntryLike): string[] {
  const candidates: unknown[] = [entry.keys, entry.key, entry.strategy?.keys];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const src of candidates) {
    for (const k of normalizeWorldbookKeys(src)) {
      if (!seen.has(k)) {
        seen.add(k);
        out.push(k);
      }
    }
  }
  return out;
}

const PREFILTER_REGEX_RE = /^\/(.+)\/([gimsuy]*)$/;

function entryMatchesPreScan(
  entry: WorldbookEntryLike,
  scanText: string,
  scanLower: string
): boolean {
  if (!scanText) return false;
  const keys = extractEntryRawKeys(entry);
  if (keys.length === 0) return false;
  for (const rawKey of keys) {
    const rm = rawKey.match(PREFILTER_REGEX_RE);
    if (rm) {
      const pattern = rm[1];
      if (!pattern || pattern.length > 240) continue;
      const safeFlags = Array.from(new Set((rm[2] || "").replace(/[gy]/g, "").split(""))).join("");
      const re = getCompiledWorldbookRegex(pattern, safeFlags);
      if (re) {
        const target = scanText.length > 48_000 ? scanText.slice(-48_000) : scanText;
        if (re.test(target)) return true;
      }
      continue;
    }
    const low = rawKey.toLowerCase();
    if (low.length >= 1 && scanLower.includes(low)) return true;
  }
  return false;
}

export async function resolveWorldbookControllers(
  rawEntries: WorldbookEntryLike[],
  mvuVariables: Record<string, unknown> | null,
  hostEjs?: HostEjsTemplateLike,
  options?: ResolveControllersOptions
): Promise<ResolvedControllerWorldbook> {
  if (!Array.isArray(rawEntries) || rawEntries.length === 0) {
    return { entries: [], activeTitles: [], renderSig: "", renderSkeleton: "", hasControllers: false };
  }

  const hasAnyEjs = rawEntries.some((e) => isEjsWorldbookEntry(e));
  if (!hasAnyEjs) {
    return { entries: rawEntries, activeTitles: [], renderSig: "", renderSkeleton: "", hasControllers: false };
  }

  // Index ALL raw entries (including disable: true / enabled: false!) for read-only getwi lookup
  const exactMap = new Map<string, WorldbookEntryLike>();
  const lowerMap = new Map<string, WorldbookEntryLike>();
  for (const e of rawEntries) {
    if (!e || typeof e !== "object") continue;
    const candidates = [e.name, e.comment]
      .map((s) => String(s || "").trim())
      .filter(Boolean);
    for (const key of candidates) {
      if (!exactMap.has(key)) exactMap.set(key, e);
      const low = key.toLowerCase();
      if (!lowerMap.has(low)) lowerMap.set(low, e);
    }
  }

  const clonedVars = deepCloneReadOnly(mvuVariables || {}) as Record<string, unknown>;
  const activeTitlesSet = new Set<string>();
  const absorbedTargetRefs = new Set<WorldbookEntryLike>();
  const renderedDynamicChunks: string[] = [];
  let hasConstantControllers = false;

  // Prepare host base context once if ST-Prompt-Template is available (timeout-guarded)
  let hostBaseEnv: Record<string, unknown> | null = null;
  let hostElapsedMs = 0;
  const totalHostBudgetMs =
    typeof options?.hostBudgetMs === "number" && Number.isFinite(options.hostBudgetMs)
      ? Math.max(0, options.hostBudgetMs)
      : EJS_TOTAL_HOST_BUDGET_MS;
  if (hostEjs && typeof hostEjs.evalTemplate === "function") {
    const prepStart = Date.now();
    try {
      if (typeof hostEjs.prepareContext === "function") {
        const prepared = await withEjsTimeout(
          hostEjs.prepareContext(),
          EJS_HOST_PREPARE_TIMEOUT_MS
        );
        if (prepared && typeof prepared === "object") {
          hostBaseEnv = { ...prepared };
        }
      } else {
        hostBaseEnv = {};
      }
    } catch {
      hostBaseEnv = null;
    } finally {
      hostElapsedMs += Date.now() - prepStart;
    }
  }

  const evalTemplateSafe = async (
    template: string,
    depth: number,
    visitedTitles: Set<string>,
    callBudget: { remaining: number },
    allowHostEval: boolean
  ): Promise<EvalTemplateOutcome> => {
    if (depth > EJS_MAX_DEPTH || callBudget.remaining <= 0) {
      return {
        text: stripResidualEjsTags(template),
        pulledTitles: new Set(),
        pulledRefs: new Set(),
      };
    }

    const getvar = (path: unknown, opts?: unknown) => readVarByPath(clonedVars, path, opts);

    const makeGetwiSync = (
      attemptTitles: Set<string>,
      attemptRefs: Set<WorldbookEntryLike>,
      curDepth: number,
      curVisited: Set<string>
    ) => {
      return (_book: unknown, titleRaw?: unknown): string => {
        if (callBudget.remaining <= 0) return "";
        const lookup = String((titleRaw === undefined ? _book : titleRaw) || "").trim();
        if (!lookup) return "";
        const target = exactMap.get(lookup) || lowerMap.get(lookup.toLowerCase());
        if (!target) return "";
        const canonicalTitle = String(target.name || target.comment || lookup).trim();
        if (curVisited.has(canonicalTitle)) return "";
        if (EJS_SKIP_TITLE_RE.test(canonicalTitle)) return "";
        const rawContent = String(target.content || "");
        if (!rawContent || EJS_SKIP_CONTENT_RE.test(rawContent)) return "";

        callBudget.remaining -= 1;
        attemptTitles.add(canonicalTitle);
        attemptRefs.add(target);
        if (EJS_TAG_RE.test(rawContent) && curDepth < EJS_MAX_DEPTH) {
          const nextVisited = new Set(curVisited);
          nextVisited.add(canonicalTitle);
          try {
            const nestedRendered = renderEjsFallback(rawContent, {
              locals: { stat_data: clonedVars.stat_data ?? clonedVars, variables: clonedVars },
              getvar,
              getwi: makeGetwiSync(attemptTitles, attemptRefs, curDepth + 1, nextVisited),
            });
            return stripResidualEjsTags(nestedRendered);
          } catch {
            return stripResidualEjsTags(rawContent);
          }
        }
        return stripResidualEjsTags(rawContent);
      };
    };

    const makeGetwiAsync = (
      attemptTitles: Set<string>,
      attemptRefs: Set<WorldbookEntryLike>,
      curDepth: number,
      curVisited: Set<string>
    ) => {
      return async (_book: unknown, titleRaw?: unknown): Promise<string> => {
        if (callBudget.remaining <= 0) return "";
        const lookup = String((titleRaw === undefined ? _book : titleRaw) || "").trim();
        if (!lookup) return "";
        const target = exactMap.get(lookup) || lowerMap.get(lookup.toLowerCase());
        if (!target) return "";
        const canonicalTitle = String(target.name || target.comment || lookup).trim();
        if (curVisited.has(canonicalTitle)) return "";
        if (EJS_SKIP_TITLE_RE.test(canonicalTitle)) return "";
        const rawContent = String(target.content || "");
        if (!rawContent || EJS_SKIP_CONTENT_RE.test(rawContent)) return "";

        callBudget.remaining -= 1;
        attemptTitles.add(canonicalTitle);
        attemptRefs.add(target);
        if (EJS_TAG_RE.test(rawContent) && curDepth < EJS_MAX_DEPTH) {
          const nextVisited = new Set(curVisited);
          nextVisited.add(canonicalTitle);
          const nested = await evalTemplateSafe(
            rawContent,
            curDepth + 1,
            nextVisited,
            callBudget,
            allowHostEval
          );
          for (const t of nested.pulledTitles) attemptTitles.add(t);
          for (const r of nested.pulledRefs) attemptRefs.add(r);
          return nested.text;
        }
        return stripResidualEjsTags(rawContent);
      };
    };

    // Tier 1: Delegate to host ST-Prompt-Template in strict read-only overlay
    // Uses isolated attempt sets so a mid-execution throw NEVER leaks ghost titles into activeTitles!
    if (allowHostEval && hostEjs && typeof hostEjs.evalTemplate === "function" && hostBaseEnv) {
      const hostTitles = new Set<string>();
      const hostRefs = new Set<WorldbookEntryLike>();
      const usesAsyncGetwi =
        /\bawait\s+getwi\b|\bawait\s+Promise\.(?:all|allSettled|race)\s*\([\s\S]{0,200}\bgetwi\s*\(/.test(
          template
        );
      const evalStart = Date.now();
      try {
        const readOnlyEnv: Record<string, unknown> = {
          ...hostBaseEnv,
          variables: clonedVars,
          stat_data: clonedVars.stat_data ?? clonedVars,
          getvar,
          getwi: usesAsyncGetwi
            ? makeGetwiAsync(hostTitles, hostRefs, depth, visitedTitles)
            : makeGetwiSync(hostTitles, hostRefs, depth, visitedTitles),
          // Strictly NO-OP all mutators so NDE NEVER pollutes live SillyTavern variables!
          setvar: () => undefined,
          incvar: () => undefined,
          decvar: () => undefined,
          delvar: () => undefined,
        };
        const rendered = await withEjsTimeout(
          hostEjs.evalTemplate(template, readOnlyEnv),
          EJS_HOST_EVAL_TIMEOUT_MS
        );
        if (typeof rendered === "string") {
          return {
            text: stripResidualEjsTags(rendered),
            pulledTitles: hostTitles,
            pulledRefs: hostRefs,
          };
        }
      } catch {
        // Fall back gracefully to zero-eval evaluator with clean sets
      } finally {
        hostElapsedMs += Date.now() - evalStart;
      }
    }

    // Tier 2: Pure zero-eval fallback evaluator (defensively guarded so malformed templates never crash harvest)
    const fbTitles = new Set<string>();
    const fbRefs = new Set<WorldbookEntryLike>();
    try {
      const fallbackRendered = renderEjsFallback(template, {
        locals: { stat_data: clonedVars.stat_data ?? clonedVars, variables: clonedVars },
        getvar,
        getwi: makeGetwiSync(fbTitles, fbRefs, depth, visitedTitles),
      });
      return {
        text: stripResidualEjsTags(fallbackRendered),
        pulledTitles: fbTitles,
        pulledRefs: fbRefs,
      };
    } catch {
      return {
        text: stripResidualEjsTags(template),
        pulledTitles: new Set(),
        pulledRefs: new Set(),
      };
    }
  };

  const slots: Array<WorldbookEntryLike | null> = rawEntries.map((e) => e);
  const keywordEjsIndices: number[] = [];
  const staticConstantTexts: string[] = [];
  const staticKeywordEntries: WorldbookEntryLike[] = [];
  let lastYieldAt = Date.now();

  // Pass 1: Evaluate all constant EJS controllers first (and record keyword EJS entries for Pass 2)
  for (let idx = 0; idx < rawEntries.length; idx++) {
    const entry = rawEntries[idx];
    if (!isEjsWorldbookEntry(entry)) {
      if (entry.enabled !== false && entry.disable !== true) {
        if (isConstantWorldbookEntry(entry)) {
          const c = String(entry.content || "").trim();
          if (c) staticConstantTexts.push(c);
        } else {
          staticKeywordEntries.push(entry);
        }
      }
      continue;
    }

    if (!isConstantWorldbookEntry(entry)) {
      keywordEjsIndices.push(idx);
      continue;
    }

    if (Date.now() - lastYieldAt >= EJS_YIELD_SLICE_MS) {
      await yieldToMainThread();
      lastYieldAt = Date.now();
    }

    hasConstantControllers = true;
    const ctrlTitle = String(entry.name || entry.comment || "动态控制器").trim();
    const allowHostEval = hostElapsedMs < totalHostBudgetMs;
    const outcome = await evalTemplateSafe(
      String(entry.content || ""),
      0,
      new Set([ctrlTitle]),
      { remaining: EJS_MAX_GETWI_CALLS },
      allowHostEval
    );
    const rendered = outcome.text.trim();
    if (!rendered) {
      // Conditional constant controller evaluated to empty -> omit cleanly WITHOUT polluting activeTitlesSet!
      slots[idx] = null;
      continue;
    }

    const newlyPulled: string[] = [];
    if (outcome.pulledTitles.size > 0) {
      for (const t of outcome.pulledTitles) {
        if (!activeTitlesSet.has(t)) newlyPulled.push(t);
        activeTitlesSet.add(t);
      }
    } else {
      activeTitlesSet.add(ctrlTitle);
    }
    for (const ref of outcome.pulledRefs) {
      if (ref !== entry) absorbedTargetRefs.add(ref);
    }

    const displayTitle =
      newlyPulled.length > 0
        ? `${ctrlTitle} → ${newlyPulled.slice(0, 3).join(" / ")}${newlyPulled.length > 3 ? "…" : ""}`
        : outcome.pulledTitles.size > 0
          ? `${ctrlTitle} → ${Array.from(outcome.pulledTitles).slice(0, 3).join(" / ")}${outcome.pulledTitles.size > 3 ? "…" : ""}`
          : ctrlTitle;

    renderedDynamicChunks.push(`${displayTitle}\n${rendered}`);
    slots[idx] = {
      ...entry,
      name: displayTitle,
      comment: displayTitle,
      content: rendered,
      constant: true,
      enabled: true,
      disable: false,
      __ndeDynamicController: true,
    };
  }

  // Pass 2 (+ 1-pass recursive blue-light check): Evaluate keyword-triggered EJS entries.
  // When `options.activeScanText` is supplied, only evaluate entries whose keys match live scan text
  // or constant entries (preserving 1-pass recursive activation while skipping 100+ dormant entries).
  if (keywordEjsIndices.length > 0) {
    const usePreFilter = typeof options?.activeScanText === "string";
    const evaluateKeywordIdx = async (idx: number): Promise<string> => {
      const entry = rawEntries[idx];
      if (Date.now() - lastYieldAt >= EJS_YIELD_SLICE_MS) {
        await yieldToMainThread();
        lastYieldAt = Date.now();
      }
      const ctrlTitle = String(entry.name || entry.comment || "动态条目").trim();
      const allowHostEval = hostElapsedMs < totalHostBudgetMs;
      const outcome = await evalTemplateSafe(
        String(entry.content || ""),
        0,
        new Set([ctrlTitle]),
        { remaining: EJS_MAX_GETWI_CALLS },
        allowHostEval
      );
      const rendered = outcome.text.trim();
      if (!rendered) {
        slots[idx] = null;
        return "";
      }
      slots[idx] = {
        ...entry,
        content: rendered,
      };
      return `${ctrlTitle}\n${rendered}`;
    };

    if (!usePreFilter) {
      for (const idx of keywordEjsIndices) {
        await evaluateKeywordIdx(idx);
      }
    } else {
      // Put capped static/dynamic constant entries BEFORE activeScanText so mega green-light lore
      // can NEVER evict recent chat / directives / Writers' Room prompts from the tail scan window.
      const staticConstBlock = staticConstantTexts.join("\n").slice(0, 32_000);
      const dynamicConstBlock = renderedDynamicChunks.join("\n").slice(0, 32_000);
      const activeBlock = (options!.activeScanText || "").slice(-64_000);
      const basePreScan = [staticConstBlock, dynamicConstBlock, activeBlock]
        .filter(Boolean)
        .join("\n");
      const basePreScanLower = basePreScan.toLowerCase();

      const deferredIndices: number[] = [];
      const newlyRenderedBlue: string[] = [];

      for (let i = 0; i < keywordEjsIndices.length; i++) {
        if ((i & 31) === 31 && Date.now() - lastYieldAt >= EJS_YIELD_SLICE_MS) {
          await yieldToMainThread();
          lastYieldAt = Date.now();
        }
        const idx = keywordEjsIndices[i];
        const entry = rawEntries[idx];
        if (absorbedTargetRefs.has(entry)) continue;
        if (entryMatchesPreScan(entry, basePreScan, basePreScanLower)) {
          const txt = await evaluateKeywordIdx(idx);
          if (txt) newlyRenderedBlue.push(txt);
        } else {
          deferredIndices.push(idx);
        }
      }

      // 1-pass recursive activation check for deferred blue-light EJS entries
      // (covers both static blue -> EJS blue and EJS blue -> EJS blue chains)
      if (deferredIndices.length > 0) {
        const matchedStaticBlue: string[] = [];
        for (let i = 0; i < staticKeywordEntries.length; i++) {
          if ((i & 31) === 31 && Date.now() - lastYieldAt >= EJS_YIELD_SLICE_MS) {
            await yieldToMainThread();
            lastYieldAt = Date.now();
          }
          const se = staticKeywordEntries[i];
          if (absorbedTargetRefs.has(se)) continue;
          if (entryMatchesPreScan(se, basePreScan, basePreScanLower)) {
            const c = String(se.content || "").trim();
            if (c) matchedStaticBlue.push(c);
          }
        }
        const recScan = [
          matchedStaticBlue.join("\n\n").slice(0, 32_000),
          newlyRenderedBlue.join("\n\n").slice(0, 32_000),
        ]
          .filter(Boolean)
          .join("\n\n");
        if (recScan) {
          const recScanLower = recScan.toLowerCase();
          const stillDormant: number[] = [];
          for (let i = 0; i < deferredIndices.length; i++) {
            if ((i & 31) === 31 && Date.now() - lastYieldAt >= EJS_YIELD_SLICE_MS) {
              await yieldToMainThread();
              lastYieldAt = Date.now();
            }
            const idx = deferredIndices[i];
            const entry = rawEntries[idx];
            if (entryMatchesPreScan(entry, recScan, recScanLower)) {
              await evaluateKeywordIdx(idx);
            } else {
              stillDormant.push(idx);
            }
          }
          for (const idx of stillDormant) {
            const entry = rawEntries[idx];
            slots[idx] = {
              ...entry,
              content: stripResidualEjsTags(String(entry.content || "")),
            };
          }
        } else {
          for (const idx of deferredIndices) {
            const entry = rawEntries[idx];
            slots[idx] = {
              ...entry,
              content: stripResidualEjsTags(String(entry.content || "")),
            };
          }
        }
      }
    }
  }

  const outEntries = slots.filter((e): e is WorldbookEntryLike => e !== null);

  // Deduplicate enabled: true target entries already absorbed into an active constant controller
  // so they are never injected twice or leaked into the unmatched catalog.
  const finalEntries =
    absorbedTargetRefs.size > 0
      ? outEntries.filter((e) => Boolean(e.__ndeDynamicController) || !absorbedTargetRefs.has(e))
      : outEntries;

  const activeTitles = Array.from(activeTitlesSet).sort();
  const fullNormalizedSkeleton = normalizeControllerSkeleton(renderedDynamicChunks.join("\n---\n"));
  const renderSkeleton = fullNormalizedSkeleton.slice(0, 1200);
  const renderSig =
    hasConstantControllers && (fullNormalizedSkeleton.length > 0 || activeTitles.length > 0)
      ? hashText(`${activeTitles.join("|")}::${fullNormalizedSkeleton}`)
      : hasConstantControllers
        ? "empty"
        : "";

  return {
    entries: finalEntries,
    activeTitles,
    renderSig,
    renderSkeleton,
    hasControllers: hasConstantControllers,
  };
}
