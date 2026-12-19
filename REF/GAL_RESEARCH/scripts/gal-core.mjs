import crypto from 'node:crypto';

export const ENGINE_TAG_PATTERNS = [
  /^mv\d+$/i,
  /^sepia\.amp$/i,
  /^bak$/i,
  /^catch\d*$/i,
  /^エラー$/,
  /^bgm/i,
  /^se\d*/i,
  /^cg\d*/i,
];

export const NON_STORY_SCRIPT_PATTERNS = [
  /^9999\.txt$/i,
  /^LF\d+\.txt$/i,
  /^catch\d*\.txt$/i,
  /^eyetest\.s$/i,
];

export function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export function shortHash(text) {
  return sha256(text).slice(0, 12);
}

/**
 * Inspect raw buffer encoding, BOM, line endings, and replacement chars.
 */
export function inspectFileEncoding(buffer) {
  const hasUtf8Bom =
    buffer.length >= 3 &&
    buffer[0] === 0xef &&
    buffer[1] === 0xbb &&
    buffer[2] === 0xbf;
  const text = buffer.toString('utf8');
  const crlfCount = (text.match(/\r\n/g) || []).length;
  const lfTotal = (text.match(/\n/g) || []).length;
  const lfOnlyCount = lfTotal - crlfCount;
  const replacementChars = (text.match(/\uFFFD/g) || []).length;
  const nullBytes = buffer.includes(0x00);

  let lineEnding = 'NONE';
  if (crlfCount > 0 && lfOnlyCount === 0) lineEnding = 'CRLF';
  else if (crlfCount === 0 && lfOnlyCount > 0) lineEnding = 'LF';
  else if (crlfCount > 0 && lfOnlyCount > 0) lineEnding = 'MIXED';

  return {
    bytes: buffer.length,
    chars: text.length,
    encoding: replacementChars === 0 && !nullBytes ? 'UTF-8 (valid)' : 'UTF-8 (decode warnings)',
    hasUtf8Bom,
    lineEnding,
    crlfCount,
    lfOnlyCount,
    replacementChars,
    nullBytes,
    fileSha256: sha256(text),
  };
}

/**
 * Detect extraction format from sample lines.
 */
export function detectFormat(lines) {
  let hashHeaders = 0;
  let dashHeaders = 0;
  let bracketSpeakers = 0;
  let colonSpeakers = 0;
  let typeTagged = 0;

  const limit = Math.min(lines.length, 4000);
  for (let i = 0; i < limit; i++) {
    const l = lines[i];
    if (/^#{5,}\s*.+?\s*#{5,}$/.test(l)) hashHeaders++;
    else if (/^-{6,}\s*.+?\s*-{6,}$/.test(l)) dashHeaders++;
    else if (/^\[(对白|旁白|选项|對話|選項)/.test(l)) typeTagged++;
    else if (/^【[^】]{1,20}】[「『]/.test(l)) bracketSpeakers++;
    else if (/^([^「『（(【\s：:]{1,20})[：:][「『]/.test(l)) colonSpeakers++;
  }

  if (dashHeaders > 0 || typeTagged > 20) return 'zombies_dashed';
  if (hashHeaders > 0 && bracketSpeakers > colonSpeakers) return 'mangekyo_bracket';
  if (hashHeaders > 0 && colonSpeakers >= bracketSpeakers) return 'wa2_colon';
  return 'generic_plain';
}

export function isEngineTag(tag) {
  return ENGINE_TAG_PATTERNS.some((re) => re.test(tag));
}

export function isNonStoryScript(name, nonEmptyLines) {
  if (nonEmptyLines === 0) return true;
  return NON_STORY_SCRIPT_PATTERNS.some((re) => re.test(name));
}

/**
 * Infer WA2 macro-section bucket & confidence strictly from script filename & structural cues.
 * Never fabricates an unverified flowchart.
 */
export function inferWa2Bucket(scriptName, choiceCount, topSpeakers) {
  if (isNonStoryScript(scriptName, 1)) {
    return {
      arcGroup: 'NON_STORY_STUB',
      routeLabel: '非正篇/调试或空脚本',
      confidence: 'high',
      basis: '文件名与内容特征属于调试/报错/空转场脚本',
    };
  }
  const m = scriptName.match(/^(\d{4})/);
  if (!m) {
    return {
      arcGroup: 'UNKNOWN',
      routeLabel: '未识别编号区间',
      confidence: 'unknown',
      basis: '文件名不符合四位数字脚本编号规则',
    };
  }
  const num = Number(m[1]);
  if (num >= 1001 && num <= 1099) {
    return {
      arcGroup: '1xxx_IC_CANDIDATE',
      routeLabel: '1xxx 编号段（疑似序章/高中篇 IC，无选项）',
      confidence: choiceCount === 0 ? 'high' : 'medium',
      basis: '脚本号 1001-1013，全段 0 选项，主要说话人为春希/雪菜/かずさ/武也，背景为峰城付属高中',
    };
  }
  if (num >= 2001 && num <= 2024) {
    return {
      arcGroup: '20xx_CC_COMMON_OR_BRANCH',
      routeLabel: '2001-2024 编号段（CC 共通及早期分歧区间，具体跳转表缺失）',
      confidence: 'medium',
      basis: '脚本号 2001 起进入大学篇，含多个【选项】且雪菜/千晶/小春/麻理交替出场；缺少引擎跳转逻辑，无法仅凭编号确认各文件是否均必经',
    };
  }
  if (num >= 2025 && num <= 2099) {
    return {
      arcGroup: '2025+_CC_YUKINA_CANDIDATE',
      routeLabel: '2025-2033 编号段（疑似 CC 雪菜线，待精读核实）',
      confidence: 'medium',
      basis: '脚本号紧接 2024 之后，0 选项，说话人高度集中于雪菜/春希/朋/依緒',
    };
  }
  if (num >= 2301 && num <= 2399) {
    return {
      arcGroup: '23xx_CC_KOHARU_CANDIDATE',
      routeLabel: '23xx 编号段（疑似 CC 小春个人线，待精读核实）',
      confidence: 'medium',
      basis: '独立 23xx 编号段，0 选项，说话人高度集中于小春/春希',
    };
  }
  if (num >= 2401 && num <= 2499) {
    return {
      arcGroup: '24xx_CC_CHIAKI_CANDIDATE',
      routeLabel: '24xx 编号段（疑似 CC 千晶个人线，待精读核实）',
      confidence: 'medium',
      basis: '独立 24xx 编号段，0 选项，说话人高度集中于千晶/春希',
    };
  }
  if (num >= 2501 && num <= 2599) {
    return {
      arcGroup: '25xx_CC_MARI_CANDIDATE',
      routeLabel: '25xx 编号段（疑似 CC 麻理个人线，含局部选项，待精读核实）',
      confidence: 'medium',
      basis: '独立 25xx 编号段，说话人高度集中于麻理/春希/佐和子',
    };
  }
  if (num >= 3001 && num <= 3099) {
    return {
      arcGroup: '30xx_CODA_COMMON_CANDIDATE',
      routeLabel: '30xx 编号段（疑似终章 CODA 共通/分歧区间，待精读核实）',
      confidence: 'medium',
      basis: '脚本号跳至 3001，重新出现密集【选项】且かずさ/曜子/雪菜回归',
    };
  }
  if (num >= 3101 && num <= 3199) {
    return {
      arcGroup: '31xx_CODA_BRANCH_A_CANDIDATE',
      routeLabel: '31xx 编号段（疑似 CODA 分支 A，与 32xx/39xx 互斥）',
      confidence: 'low',
      basis: '与 3201/3904 共享 2 月 14 日时间节点但发展互斥，具体路线归属未精读前标记为低置信度',
    };
  }
  if (num >= 3201 && num <= 3299) {
    return {
      arcGroup: '32xx_CODA_BRANCH_B_CANDIDATE',
      routeLabel: '32xx 编号段（疑似 CODA 分支 B，与 31xx/39xx 互斥）',
      confidence: 'low',
      basis: '与 3102/3904 共享 2 月 14 日时间节点但发展互斥，具体路线归属未精读前标记为低置信度',
    };
  }
  if (num >= 3901 && num <= 3999) {
    return {
      arcGroup: '39xx_CODA_BRANCH_C_CANDIDATE',
      routeLabel: '39xx 编号段（疑似 CODA 分支 C，与 31xx/32xx 互斥）',
      confidence: 'low',
      basis: '与 3102/3201 共享 2 月 14 日时间节点但发展互斥，具体路线归属未精读前标记为低置信度',
    };
  }
  if (num >= 5000 && num <= 5199) {
    return {
      arcGroup: '5xxx_NOVEL_EXTRA',
      routeLabel: '5xxx 编号段（散文体特典/外传小说，非对话脚本格式）',
      confidence: 'high',
      basis: '无对话脚本前缀，首行含「序章」标题与全角缩进段落',
    };
  }
  return {
    arcGroup: 'UNKNOWN',
    routeLabel: `未知编号段 (${num})`,
    confidence: 'unknown',
    basis: `主要说话人: ${topSpeakers.slice(0, 3).map((s) => s.name).join('/') || '无'}`,
  };
}

/**
 * Parse lines of a single section, tracking quote continuity, speakers, choices, and leaks.
 */
export function parseSectionLines(lines, startLine, endLine, format) {
  const entries = [];
  const speakerCounts = new Map();
  const choices = [];
  const engineTagLeaks = [];
  const dateMentions = [];

  let openQuoteChar = null; // '「' or '『'
  let activeSpeaker = null;
  let blankLines = 0;
  let nonEmptyLines = 0;
  let chars = 0;
  let unlabelledQuotes = 0;
  let standaloneSpeakers = 0;
  let blankLineRuns = 0;
  let prevBlank = false;

  const updateQuoteBalance = (str) => {
    for (const ch of str) {
      if (!openQuoteChar) {
        if (ch === '「') openQuoteChar = '「';
        else if (ch === '『') openQuoteChar = '『';
      } else if (
        (openQuoteChar === '「' && ch === '」') ||
        (openQuoteChar === '『' && ch === '』')
      ) {
        openQuoteChar = null;
        activeSpeaker = null;
      }
    }
  };

  for (let ln = startLine; ln <= endLine; ln++) {
    const raw = lines[ln - 1] ?? '';
    const trimmed = raw.trim();

    if (trimmed === '') {
      blankLines++;
      if (!prevBlank) blankLineRuns++;
      prevBlank = true;
      entries.push({
        line: ln,
        kind: 'blank',
        speaker: activeSpeaker,
        inOpenQuote: openQuoteChar !== null,
        text: '',
      });
      continue;
    }
    prevBlank = false;
    nonEmptyLines++;
    chars += raw.length;

    // Date mentions (first 5 per section)
    if (
      dateMentions.length < 5 &&
      /(?:[０-９]{1,2}|\d{1,2})月(?:[０-９]{1,2}|\d{1,2})日/.test(trimmed)
    ) {
      dateMentions.push({ line: ln, snippet: trimmed.slice(0, 48) });
    }

    // Choice line
    if (/^(【选项】|\[选项\]|\[選擇\]|\[選択\])/.test(trimmed)) {
      openQuoteChar = null;
      activeSpeaker = null;
      choices.push({ line: ln, text: trimmed });
      entries.push({ line: ln, kind: 'choice', speaker: null, inOpenQuote: false, text: trimmed });
      continue;
    }

    // Multi-line quote continuation
    if (openQuoteChar) {
      const sp = activeSpeaker;
      updateQuoteBalance(trimmed);
      entries.push({ line: ln, kind: 'dialogue_cont', speaker: sp, inOpenQuote: true, text: trimmed });
      continue;
    }

    // Standalone ellipsis scene-cut marker (e.g. ……… / …… / …) outside quotes
    if (/^[…・─―－—]{1,12}$/.test(trimmed)) {
      entries.push({
        line: ln,
        kind: 'scene_break_ellipsis',
        speaker: null,
        inOpenQuote: false,
        text: trimmed,
      });
      continue;
    }

    // Format-specific speaker detection
    if (format === 'mangekyo_bracket') {
      const bm = trimmed.match(/^【([^】]{1,24})】(.*)$/);
      if (bm && bm[1] !== '选项') {
        const sp = bm[1].trim();
        speakerCounts.set(sp, (speakerCounts.get(sp) || 0) + 1);
        activeSpeaker = sp;
        updateQuoteBalance(bm[2]);
        entries.push({ line: ln, kind: 'dialogue_start', speaker: sp, text: trimmed });
        continue;
      }
    }

    if (format === 'zombies_dashed') {
      const zm = trimmed.match(/^\[(对白|對話)(?:\/([^\]]+))?\]\s*(.*)$/);
      if (zm) {
        const sp = zm[2] ? zm[2].trim() : '(未标注)';
        speakerCounts.set(sp, (speakerCounts.get(sp) || 0) + 1);
        entries.push({ line: ln, kind: 'dialogue_start', speaker: sp, text: trimmed });
        continue;
      }
      if (/^\[旁白\]/.test(trimmed)) {
        entries.push({ line: ln, kind: 'narration', speaker: null, text: trimmed });
        continue;
      }
    }

    // WA2 colon style: Speaker：「...」 or leaked engine tag: sepia.AMP：『...』
    const cm = trimmed.match(/^([^「『（(【\s：:]{1,24})[：:](.*)$/);
    if (cm) {
      const left = cm[1].trim();
      const right = cm[2].trim();
      if (isEngineTag(left)) {
        engineTagLeaks.push({ line: ln, tag: left, snippet: trimmed.slice(0, 60) });
        activeSpeaker = null;
        updateQuoteBalance(right);
        entries.push({ line: ln, kind: 'engine_tag_leak', speaker: null, tag: left, text: trimmed });
        continue;
      }
      // Guard against prose sentences containing a ratio/colon like "ワリカン率は７：３"
      const looksLikeDialogue = /^[「『（(]/.test(right);
      if (looksLikeDialogue) {
        speakerCounts.set(left, (speakerCounts.get(left) || 0) + 1);
        activeSpeaker = left;
        updateQuoteBalance(right);
        entries.push({ line: ln, kind: 'dialogue_start', speaker: left, text: trimmed });
        continue;
      }
    }

    // Standalone speaker line (e.g., ？？？ or 千晶 on its own line before 「...)
    const nextTrimmed = ln < endLine ? (lines[ln] ?? '').trim() : '';
    const isUnknownMask = /^[？?]{2,6}$/.test(trimmed);
    if (
      !trimmed.includes('：') &&
      !trimmed.includes(':') &&
      trimmed.length <= 14 &&
      /^[「『]/.test(nextTrimmed) &&
      (isUnknownMask ||
        (!/[。、！？…「」『』（）・]$/.test(trimmed) &&
          (speakerCounts.has(trimmed) ||
            (trimmed.length <= 5 &&
              /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}Ａ-ＺA-Z０-９0-9]{1,8}$/u.test(
                trimmed
              )))))
    ) {
      standaloneSpeakers++;
      speakerCounts.set(trimmed, (speakerCounts.get(trimmed) || 0) + 1);
      activeSpeaker = trimmed;
      entries.push({ line: ln, kind: 'standalone_speaker', speaker: trimmed, text: trimmed });
      continue;
    }

    // Unlabelled quote line (no speaker prefix and not preceded by standalone speaker)
    if (/^[「『]/.test(trimmed)) {
      const prevEntry = entries[entries.length - 1];
      if (prevEntry && prevEntry.kind === 'standalone_speaker') {
        activeSpeaker = prevEntry.speaker;
        updateQuoteBalance(trimmed);
        entries.push({ line: ln, kind: 'dialogue_start', speaker: prevEntry.speaker, text: trimmed });
        continue;
      }
      unlabelledQuotes++;
      activeSpeaker = null;
      updateQuoteBalance(trimmed);
      entries.push({ line: ln, kind: 'unlabelled_quote', speaker: null, text: trimmed });
      continue;
    }

    // Regular narration
    entries.push({ line: ln, kind: 'narration', speaker: null, text: trimmed });
  }

  const topSpeakers = [...speakerCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, linesCount]) => ({ name, lines: linesCount }));

  return {
    entries,
    stats: {
      totalLines: endLine - startLine + 1,
      nonEmptyLines,
      blankLines,
      blankLineRuns,
      chars,
      choiceCount: choices.length,
      unlabelledQuotes,
      standaloneSpeakers,
      engineTagLeakCount: engineTagLeaks.length,
      unclosedQuoteAtEnd: openQuoteChar !== null,
    },
    topSpeakers,
    choices,
    engineTagLeaks,
    dateMentions,
  };
}

/**
 * Parse an entire GAL text into ordered sections with full diagnostics.
 */
export function indexGalText(text, options = {}) {
  const { workId = 'UNKNOWN', filePath = '' } = options;
  const lines = text.split(/\r?\n/);
  const format = options.format || detectFormat(lines);

  const headerPositions = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (format === 'zombies_dashed') {
      const m = l.match(/^-{6,}\s*(.+?)\s*-{6,}$/);
      if (m) headerPositions.push({ line: i + 1, name: m[1].trim() });
    } else {
      const m = l.match(/^#{5,}\s*(.+?)\s*#{5,}$/);
      if (m) headerPositions.push({ line: i + 1, name: m[1].trim() });
    }
  }

  // Fallback if no headers found
  if (headerPositions.length === 0) {
    headerPositions.push({ line: 1, name: 'FULL_TEXT' });
  }

  const sections = [];
  for (let i = 0; i < headerPositions.length; i++) {
    const h = headerPositions[i];
    const bodyStart = h.line === 1 && h.name === 'FULL_TEXT' ? 1 : h.line + 1;
    const endLine =
      i + 1 < headerPositions.length ? headerPositions[i + 1].line - 1 : lines.length;

    const parsed =
      bodyStart <= endLine
        ? parseSectionLines(lines, bodyStart, endLine, format)
        : {
            entries: [],
            stats: {
              totalLines: 0,
              nonEmptyLines: 0,
              blankLines: 0,
              blankLineRuns: 0,
              chars: 0,
              choiceCount: 0,
              unlabelledQuotes: 0,
              standaloneSpeakers: 0,
              engineTagLeakCount: 0,
              unclosedQuoteAtEnd: false,
            },
            topSpeakers: [],
            choices: [],
            engineTagLeaks: [],
            dateMentions: [],
          };

    const nonStory = isNonStoryScript(h.name, parsed.stats.nonEmptyLines);
    const bucket =
      format === 'wa2_colon'
        ? inferWa2Bucket(h.name, parsed.stats.choiceCount, parsed.topSpeakers)
        : {
            arcGroup: nonStory ? 'NON_STORY_STUB' : 'UNCLASSIFIED',
            routeLabel: nonStory ? '非正篇/空脚本' : '待精读归类',
            confidence: nonStory ? 'high' : 'unknown',
            basis: '仅基于通用格式扫描',
          };

    const rawSlice = lines.slice(h.line - 1, endLine).join('\n');

    const riskFlags = [];
    if (nonStory) riskFlags.push('NON_STORY_STUB');
    if (parsed.stats.choiceCount > 0) riskFlags.push('CHOICE_BRANCH_SPLICED_NO_DELIMITER');
    if (parsed.stats.chars >= 5000 && parsed.stats.blankLineRuns <= 2 && !nonStory) {
      riskFlags.push('NO_INTERNAL_SCENE_BREAK_DELIMITERS');
    }
    if (parsed.stats.unlabelledQuotes >= 10) riskFlags.push('HIGH_UNLABELLED_QUOTES');
    if (parsed.stats.engineTagLeakCount > 0) riskFlags.push('ENGINE_TAG_LEAK');
    if (parsed.stats.unclosedQuoteAtEnd) riskFlags.push('UNCLOSED_QUOTE_AT_END');

    sections.push({
      sectionIndex: i + 1,
      name: h.name,
      headerLine: h.line,
      bodyStartLine: bodyStart,
      endLine,
      nonStory,
      bucket,
      stats: parsed.stats,
      topSpeakers: parsed.topSpeakers.slice(0, 12),
      choices: parsed.choices,
      engineTagLeaks: parsed.engineTagLeaks,
      dateMentions: parsed.dateMentions,
      riskFlags,
      sha256: shortHash(rawSlice),
      _entries: parsed.entries,
    });
  }

  const crossScriptDuplicates = detectCrossScriptDuplicates(lines, sections, 6);

  return {
    workId,
    filePath,
    format,
    totalLines: lines.length,
    sectionCount: sections.length,
    sections,
    crossScriptDuplicates,
  };
}

/**
 * Detect exact N-line duplicate windows across different scripts.
 */
export function detectCrossScriptDuplicates(lines, sections, windowSize = 6) {
  const seen = new Map();
  const pairs = new Map();

  for (const sec of sections) {
    if (sec.nonStory) continue;
    const body = [];
    for (let ln = sec.bodyStartLine; ln <= sec.endLine; ln++) {
      const t = (lines[ln - 1] ?? '').trim();
      if (t) body.push({ line: ln, text: t });
    }
    for (let i = 0; i <= body.length - windowSize; i++) {
      const chunk = body.slice(i, i + windowSize).map((x) => x.text).join('\n');
      if (chunk.length < 40) continue;
      const prev = seen.get(chunk);
      if (prev && prev.script !== sec.name) {
        const pairKey = [prev.script, sec.name].sort().join(' <-> ');
        const cur = pairs.get(pairKey) || {
          scripts: [prev.script, sec.name].sort(),
          duplicateWindows: 0,
          sampleA: { script: prev.script, line: prev.line },
          sampleB: { script: sec.name, line: body[i].line },
          sampleSnippet: body[i].text.slice(0, 50),
        };
        cur.duplicateWindows++;
        pairs.set(pairKey, cur);
      } else if (!prev) {
        seen.set(chunk, { script: sec.name, line: body[i].line });
      }
    }
  }

  return [...pairs.values()].sort((a, b) => b.duplicateWindows - a.duplicateWindows);
}

/**
 * Score candidate split points inside an over-long section using natural boundary signals:
 * - Never inside an open multi-line quote or immediately inside a choice block.
 * - Prefers blank lines, explicit date/time cues, and speaker-cast discontinuities.
 */
export function findBestSplitIndex(entries, targetIdx, minIdx, maxIdx) {
  const speakersInWindow = (start, end) => {
    const set = new Set();
    for (let i = Math.max(0, start); i < Math.min(entries.length, end); i++) {
      if (entries[i].speaker && entries[i].speaker !== '春希') {
        set.add(entries[i].speaker);
      }
    }
    return set;
  };

  let bestIdx = -1;
  let bestScore = -Infinity;

  for (let i = Math.max(1, minIdx); i <= Math.min(entries.length - 1, maxIdx); i++) {
    const prev = entries[i - 1];
    const curr = entries[i];

    // Hard forbids: never split mid-multiline-quote (including blank pause inside quote), between standalone speaker and its quote, or mid-choice list
    if (curr.kind === 'dialogue_cont' || curr.inOpenQuote || prev.inOpenQuote) continue;
    if (prev.kind === 'standalone_speaker') continue;
    if (prev.kind === 'choice' && curr.kind === 'choice') continue;
    // Do not split immediately after a choice header before its outcome starts
    if (prev.kind === 'choice') continue;
    // Do not split in the middle of consecutive ellipsis fade lines (……… / …… / …)
    if (prev.kind === 'scene_break_ellipsis' && curr.kind === 'scene_break_ellipsis') continue;

    let score = 0;

    // Standalone ellipsis scene-cut marker (e.g., ………) right before the new scene is the strongest WA2 scene break!
    if (prev.kind === 'scene_break_ellipsis') score += 60;

    // Blank line outside quotes is also a strong structural separator
    if (prev.kind === 'blank' || curr.kind === 'blank') score += 45;

    // Narration boundary (not mid back-and-forth dialogue)
    if (prev.kind === 'narration' && curr.kind === 'narration') score += 12;
    else if (prev.kind === 'narration' || curr.kind === 'narration') score += 6;

    // Explicit date/time/transition cue at start of new segment
    if (
      /^(?:[０-９]{1,2}|\d{1,2})月(?:[０-９]{1,2}|\d{1,2})日|^(翌日|数日後|放課後|その夜|それから|次の日|―――|……それから)/.test(
        curr.text
      )
    ) {
      score += 35;
    }

    // Speaker-cast discontinuity (non-protagonist speakers before vs after are disjoint!)
    const beforeSp = speakersInWindow(i - 16, i);
    const afterSp = speakersInWindow(i, i + 16);
    if (beforeSp.size > 0 && afterSp.size > 0) {
      let overlap = 0;
      for (const s of beforeSp) if (afterSp.has(s)) overlap++;
      if (overlap === 0) score += 28;
      else if (overlap / Math.max(beforeSp.size, afterSp.size) <= 0.25) score += 14;
    }

    // Mild preference for staying close to targetIdx
    const span = Math.max(1, maxIdx - minIdx);
    const distPenalty = (Math.abs(i - targetIdx) / span) * 10;
    score -= distPenalty;

    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  return bestIdx;
}

/**
 * Partition sections into natural Reading Units (default 5,000–12,000 chars)
 * with exact non-overlapping line ownership and context-overlap pointers.
 */
export function buildReadingUnits(indexResult, lines, options = {}) {
  const {
    minChars = 5000,
    targetChars = 8500,
    maxChars = 12000,
    overlapLines = 8,
    unitPrefix = 'RU',
  } = options;

  const units = [];
  let seq = 1;

  const makeUnitId = () => `${unitPrefix}-${String(seq++).padStart(4, '0')}`;

  // Helper: finalize a unit object
  const createUnit = ({
    sectionsInUnit,
    startLine,
    endLine,
    arcGroup,
    routeLabel,
    confidence,
    splitPart = null,
    splitTotal = null,
    riskFlags = [],
    topSpeakers = [],
    choiceCount = 0,
  }) => {
    let chars = 0;
    let nonEmptyLines = 0;
    for (let ln = startLine; ln <= endLine; ln++) {
      const l = lines[ln - 1] ?? '';
      if (l.trim()) {
        nonEmptyLines++;
        chars += l.length;
      }
    }
    const rawSlice = lines.slice(startLine - 1, endLine).join('\n');
    const contextBeforeStart =
      splitPart && splitPart > 1 ? Math.max(1, startLine - overlapLines) : null;
    const contextAfterEnd =
      splitPart && splitTotal && splitPart < splitTotal
        ? Math.min(lines.length, endLine + overlapLines)
        : null;

    return {
      unitId: makeUnitId(),
      workId: indexResult.workId,
      scripts: sectionsInUnit,
      splitPart,
      splitTotal,
      startLine,
      endLine,
      contextBeforeStart,
      contextAfterEnd,
      nonEmptyLines,
      chars,
      choiceCount,
      arcGroup,
      routeLabel,
      routeConfidence: confidence,
      topSpeakers: topSpeakers.slice(0, 6),
      riskFlags: [...new Set(riskFlags)],
      sourceSha256: shortHash(rawSlice),
      scanStatus: 'program_scanned',
      readStatus: 'unread',
      readingRecordPath: null,
      openQuestions: [],
      followUpDetails: [],
    };
  };

  let pending = null;

  const flushPending = () => {
    if (!pending) return;
    const combinedSpeakers = new Map();
    for (const sec of pending.secs) {
      for (const s of sec.topSpeakers) {
        combinedSpeakers.set(s.name, (combinedSpeakers.get(s.name) || 0) + s.lines);
      }
    }
    const topSpeakers = [...combinedSpeakers.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name, c]) => ({ name, lines: c }));
    units.push(
      createUnit({
        sectionsInUnit: pending.secs.map((s) => s.name),
        startLine: pending.startLine,
        endLine: pending.endLine,
        arcGroup: pending.arcGroup,
        routeLabel: pending.routeLabel,
        confidence: pending.confidence,
        riskFlags: pending.secs.flatMap((s) => s.riskFlags),
        topSpeakers,
        choiceCount: pending.secs.reduce((sum, s) => sum + s.stats.choiceCount, 0),
      })
    );
    pending = null;
  };

  for (const sec of indexResult.sections) {
    if (sec.nonStory) {
      flushPending();
      units.push({
        unitId: makeUnitId(),
        workId: indexResult.workId,
        scripts: [sec.name],
        splitPart: null,
        splitTotal: null,
        startLine: sec.headerLine,
        endLine: sec.endLine,
        contextBeforeStart: null,
        contextAfterEnd: null,
        nonEmptyLines: sec.stats.nonEmptyLines,
        chars: sec.stats.chars,
        choiceCount: sec.stats.choiceCount,
        arcGroup: sec.bucket.arcGroup,
        routeLabel: sec.bucket.routeLabel,
        routeConfidence: sec.bucket.confidence,
        topSpeakers: [],
        riskFlags: sec.riskFlags,
        sourceSha256: sec.sha256,
        scanStatus: 'program_scanned',
        readStatus: 'excluded_non_story',
        readingRecordPath: null,
        openQuestions: [],
        followUpDetails: [],
      });
      continue;
    }

    // If section itself exceeds maxChars, flush pending and split this section cleanly
    if (sec.stats.chars > maxChars) {
      flushPending();
      const entries = sec._entries || [];
      const cumChars = [];
      let acc = 0;
      for (const e of entries) {
        acc += e.text.length;
        cumChars.push(acc);
      }
      const totalChars = acc;
      const desiredParts = Math.max(2, Math.round(totalChars / targetChars));
      const idealPartChars = totalChars / desiredParts;

      const splitIndices = [0];
      let cursor = 0;
      for (let part = 1; part < desiredParts; part++) {
        const targetCharPos = idealPartChars * part;
        const minCharPos = Math.max(
          (cursor > 0 ? cumChars[cursor - 1] : 0) + minChars * 0.65,
          targetCharPos - 2500
        );
        const maxCharPos = Math.min(
          totalChars - minChars * 0.65,
          targetCharPos + 2500
        );

        let targetIdx = cursor;
        let minIdx = cursor;
        let maxIdx = entries.length - 1;
        for (let i = cursor; i < entries.length; i++) {
          if (cumChars[i] <= minCharPos) minIdx = i;
          if (cumChars[i] <= targetCharPos) targetIdx = i;
          if (cumChars[i] <= maxCharPos) maxIdx = i;
        }
        if (minIdx >= maxIdx) break;

        const chosen = findBestSplitIndex(entries, targetIdx, minIdx, maxIdx);
        if (chosen > cursor && chosen < entries.length) {
          splitIndices.push(chosen);
          cursor = chosen;
        }
      }
      splitIndices.push(entries.length);

      const splitTotal = splitIndices.length - 1;
      for (let p = 0; p < splitTotal; p++) {
        const sIdx = splitIndices[p];
        const eIdx = splitIndices[p + 1] - 1;
        const unitStartLine = p === 0 ? sec.headerLine : entries[sIdx].line;
        const unitEndLine = p === splitTotal - 1 ? sec.endLine : entries[eIdx].line;

        // Recalculate speakers & choices for this slice
        const sliceSpeakers = new Map();
        let sliceChoices = 0;
        for (let k = sIdx; k <= eIdx; k++) {
          const en = entries[k];
          if (en.kind === 'choice') sliceChoices++;
          if (en.speaker && (en.kind === 'dialogue_start' || en.kind === 'standalone_speaker')) {
            sliceSpeakers.set(en.speaker, (sliceSpeakers.get(en.speaker) || 0) + 1);
          }
        }
        const topSpeakers = [...sliceSpeakers.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([name, c]) => ({ name, lines: c }));

        const sliceFlags = [...sec.riskFlags];
        if (sliceChoices === 0) {
          const idxFlag = sliceFlags.indexOf('CHOICE_BRANCH_SPLICED_NO_DELIMITER');
          if (idxFlag !== -1) sliceFlags.splice(idxFlag, 1);
        }

        units.push(
          createUnit({
            sectionsInUnit: [sec.name],
            startLine: unitStartLine,
            endLine: unitEndLine,
            arcGroup: sec.bucket.arcGroup,
            routeLabel: sec.bucket.routeLabel,
            confidence: sec.bucket.confidence,
            splitPart: p + 1,
            splitTotal,
            riskFlags: sliceFlags,
            topSpeakers,
            choiceCount: sliceChoices,
          })
        );
      }
      continue;
    }

    // Small/medium section: merge only if same arcGroup and combined stays <= maxChars and current pending < minChars
    if (
      pending &&
      pending.arcGroup === sec.bucket.arcGroup &&
      pending.chars < minChars &&
      pending.chars + sec.stats.chars <= maxChars
    ) {
      pending.secs.push(sec);
      pending.endLine = sec.endLine;
      pending.chars += sec.stats.chars;
      continue;
    }

    flushPending();

    if (sec.stats.chars < minChars) {
      pending = {
        secs: [sec],
        startLine: sec.headerLine,
        endLine: sec.endLine,
        chars: sec.stats.chars,
        arcGroup: sec.bucket.arcGroup,
        routeLabel: sec.bucket.routeLabel,
        confidence: sec.bucket.confidence,
      };
    } else {
      units.push(
        createUnit({
          sectionsInUnit: [sec.name],
          startLine: sec.headerLine,
          endLine: sec.endLine,
          arcGroup: sec.bucket.arcGroup,
          routeLabel: sec.bucket.routeLabel,
          confidence: sec.bucket.confidence,
          riskFlags: sec.riskFlags,
          topSpeakers: sec.topSpeakers,
          choiceCount: sec.stats.choiceCount,
        })
      );
    }
  }

  flushPending();
  return units;
}

function normalizeRelPath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Infer stable unit ID prefix from an existing progress ledger so re-indexing
 * without specifying an explicit unitPrefix never renames existing unit IDs.
 */
export function inferUnitPrefix(prevProgress, fallbackPrefix) {
  if (prevProgress && typeof prevProgress.unitPrefix === 'string' && prevProgress.unitPrefix.trim()) {
    return prevProgress.unitPrefix.trim();
  }
  if (prevProgress && Array.isArray(prevProgress.units)) {
    for (const u of prevProgress.units) {
      if (typeof u?.unitId === 'string') {
        const m = u.unitId.match(/^(.+)-\d+$/);
        if (m && m[1]) return m[1];
      }
    }
  }
  return fallbackPrefix;
}

/**
 * Protect existing reading progress when re-indexing the same workId.
 * Auto-inherits close_read ONLY when source file, line range, content fingerprint,
 * and (when checked) readingRecordPath file existence all match reliably.
 * Any non-match preserves the complete old record in preservedUnmatchedRecords
 * and flags overlapping new units as needs_reverify so nothing is silently lost.
 */
export function mergeReadingProgress(prevProgress, newUnits, newMeta, options = {}) {
  const { existingFiles = null } = options;
  const mergedUnits = newUnits.map((u) => ({ ...u }));

  if (!prevProgress || !Array.isArray(prevProgress.units)) {
    return {
      units: mergedUnits,
      preservedUnmatchedRecords: [],
      report: {
        hadPreviousProgress: false,
        inheritedUnits: 0,
        needsReverifyUnits: 0,
        preservedCount: 0,
        inheritedUnitIds: [],
        reverifyItems: [],
      },
    };
  }

  const prevFileNorm = normalizeRelPath(prevProgress.filePath);
  const newFileNorm = normalizeRelPath(newMeta.filePath);
  const sameSourceFile = prevFileNorm === newFileNorm;
  const sameWholeFileHash =
    Boolean(prevProgress.fileSha256) && prevProgress.fileSha256 === newMeta.fileSha256;

  // Carry forward previously preserved unmatched records (avoid duplicates by old unitId+hash+range)
  const preservedUnmatchedRecords = [];
  const preservedKeySet = new Set();
  const pushPreserved = (entry) => {
    const key = `${entry.unitId}|${entry.startLine}-${entry.endLine}|${entry.sourceSha256}|${entry.reason}`;
    if (!preservedKeySet.has(key)) {
      preservedKeySet.add(key);
      preservedUnmatchedRecords.push(entry);
    }
  };

  if (Array.isArray(prevProgress.preservedUnmatchedRecords)) {
    for (const oldPreserved of prevProgress.preservedUnmatchedRecords) {
      pushPreserved(oldPreserved);
    }
  }

  const trackedPrevUnits = prevProgress.units.filter(
    (u) =>
      u.readStatus !== 'unread' &&
      u.readStatus !== 'excluded_non_story'
  );

  const inheritedUnitIds = [];
  const reverifyItems = [];

  for (const oldU of trackedPrevUnits) {
    if (!sameSourceFile) {
      const rec = {
        unitId: oldU.unitId,
        scripts: oldU.scripts,
        startLine: oldU.startLine,
        endLine: oldU.endLine,
        chars: oldU.chars,
        sourceSha256: oldU.sourceSha256,
        previousReadStatus: oldU.readStatus,
        readingRecordPath: oldU.readingRecordPath || null,
        routeConfidence: oldU.routeConfidence,
        openQuestions: oldU.openQuestions || [],
        followUpDetails: oldU.followUpDetails || [],
        previousFilePath: prevProgress.filePath,
        reason: 'SOURCE_FILE_CHANGED',
        overlappingNewUnitIds: [],
        preservedAt: new Date().toISOString(),
      };
      pushPreserved(rec);
      reverifyItems.push({
        oldUnitId: oldU.unitId,
        reason: rec.reason,
        readingRecordPath: rec.readingRecordPath,
        overlappingNewUnitIds: [],
      });
      continue;
    }

    const exactMatch = mergedUnits.find(
      (n) =>
        n.readStatus !== 'excluded_non_story' &&
        n.startLine === oldU.startLine &&
        n.endLine === oldU.endLine &&
        n.sourceSha256 === oldU.sourceSha256
    );

    if (exactMatch) {
      // If previously close_read, verify record path & file existence when existingFiles is provided
      const missingRecordPath =
        oldU.readStatus === 'close_read' &&
        (!oldU.readingRecordPath ||
          (existingFiles instanceof Set && !existingFiles.has(oldU.readingRecordPath)));

      if (missingRecordPath || oldU.readStatus === 'needs_reverify') {
        const reason = missingRecordPath
          ? 'RECORD_FILE_MISSING'
          : oldU.reverifyReason || 'PREVIOUSLY_NEEDS_REVERIFY';
        exactMatch.readStatus = 'needs_reverify';
        exactMatch.readingRecordPath = oldU.readingRecordPath || null;
        exactMatch.routeConfidence = oldU.routeConfidence || exactMatch.routeConfidence;
        exactMatch.openQuestions = [...(oldU.openQuestions || [])];
        exactMatch.followUpDetails = [...(oldU.followUpDetails || [])];
        exactMatch.reverifyReason = reason;

        const rec = {
          unitId: oldU.unitId,
          scripts: oldU.scripts,
          startLine: oldU.startLine,
          endLine: oldU.endLine,
          chars: oldU.chars,
          sourceSha256: oldU.sourceSha256,
          previousReadStatus: oldU.readStatus,
          readingRecordPath: oldU.readingRecordPath || null,
          routeConfidence: oldU.routeConfidence,
          openQuestions: oldU.openQuestions || [],
          followUpDetails: oldU.followUpDetails || [],
          reason,
          overlappingNewUnitIds: [exactMatch.unitId],
          preservedAt: new Date().toISOString(),
        };
        pushPreserved(rec);
        reverifyItems.push({
          oldUnitId: oldU.unitId,
          reason,
          readingRecordPath: rec.readingRecordPath,
          overlappingNewUnitIds: [exactMatch.unitId],
        });
      } else {
        // Reliable match: inherit full reading state
        exactMatch.readStatus = oldU.readStatus;
        exactMatch.readingRecordPath = oldU.readingRecordPath || null;
        exactMatch.routeConfidence = oldU.routeConfidence || exactMatch.routeConfidence;
        exactMatch.openQuestions = [...(oldU.openQuestions || [])];
        exactMatch.followUpDetails = [...(oldU.followUpDetails || [])];
        inheritedUnitIds.push(exactMatch.unitId);
      }
      continue;
    }

    // No exact match: find overlapping new units and preserve old record
    const sameRangeUnit = mergedUnits.find(
      (n) =>
        n.readStatus !== 'excluded_non_story' &&
        n.startLine === oldU.startLine &&
        n.endLine === oldU.endLine
    );
    const overlapping = mergedUnits.filter(
      (n) =>
        n.readStatus !== 'excluded_non_story' &&
        n.startLine <= oldU.endLine &&
        n.endLine >= oldU.startLine
    );

    let reason = 'RANGE_NO_LONGER_EXISTS';
    if (sameRangeUnit && sameRangeUnit.sourceSha256 !== oldU.sourceSha256) {
      reason = 'SOURCE_CHANGED';
    } else if (overlapping.length > 0) {
      reason = sameWholeFileHash ? 'SPLIT_BOUNDARY_CHANGED' : 'SOURCE_OR_SPLIT_CHANGED';
    }

    const overlappingIds = overlapping.map((n) => n.unitId);
    for (const ov of overlapping) {
      if (ov.readStatus === 'unread') {
        ov.readStatus = 'needs_reverify';
      }
      ov.reverifyReason = ov.reverifyReason || reason;
      ov.previousRecordIds = [...new Set([...(ov.previousRecordIds || []), oldU.unitId])];
      if (!ov.readingRecordPath && oldU.readingRecordPath) {
        ov.previousReadingRecordPath = oldU.readingRecordPath;
      }
    }

    const rec = {
      unitId: oldU.unitId,
      scripts: oldU.scripts,
      startLine: oldU.startLine,
      endLine: oldU.endLine,
      chars: oldU.chars,
      sourceSha256: oldU.sourceSha256,
      previousReadStatus: oldU.readStatus,
      readingRecordPath: oldU.readingRecordPath || null,
      routeConfidence: oldU.routeConfidence,
      openQuestions: oldU.openQuestions || [],
      followUpDetails: oldU.followUpDetails || [],
      reason,
      overlappingNewUnitIds: overlappingIds,
      preservedAt: new Date().toISOString(),
    };
    pushPreserved(rec);
    reverifyItems.push({
      oldUnitId: oldU.unitId,
      reason,
      readingRecordPath: rec.readingRecordPath,
      overlappingNewUnitIds: overlappingIds,
    });
  }

  const needsReverifyUnits = mergedUnits.filter((u) => u.readStatus === 'needs_reverify').length;

  return {
    units: mergedUnits,
    preservedUnmatchedRecords,
    report: {
      hadPreviousProgress: true,
      inheritedUnits: inheritedUnitIds.length,
      needsReverifyUnits,
      preservedCount: preservedUnmatchedRecords.length,
      inheritedUnitIds,
      reverifyItems,
    },
  };
}

/**
 * Deterministic coverage & integrity verifier.
 * Checks for gaps, overlaps, ordering errors, fingerprint drift,
 * missing reading records, needs_reverify items,
 * and strictly separates program_scanned vs close_read coverage.
 */
export function verifyUnitsCoverage(units, lines, options = {}) {
  const {
    existingFiles = null,
    firstHeaderLine = 1,
    preservedUnmatchedRecords = [],
  } = options;
  const errors = [];
  const warnings = [];

  let prevEnd = firstHeaderLine - 1;
  let totalStoryChars = 0;
  let closeReadChars = 0;
  let totalStoryUnits = 0;
  let closeReadUnits = 0;
  let needsReverifyUnits = 0;
  let excludedUnits = 0;

  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (u.startLine > u.endLine) {
      errors.push(`Unit ${u.unitId}: inverted line range ${u.startLine}-${u.endLine}`);
    }
    if (u.startLine > prevEnd + 1) {
      errors.push(`Gap before ${u.unitId}: lines ${prevEnd + 1}..${u.startLine - 1} uncovered`);
    } else if (u.startLine <= prevEnd) {
      errors.push(`Overlap at ${u.unitId}: starts at ${u.startLine}, previous ended at ${prevEnd}`);
    }
    prevEnd = Math.max(prevEnd, u.endLine);

    // Fingerprint verification
    const actualSlice = lines.slice(u.startLine - 1, u.endLine).join('\n');
    const actualHash = shortHash(actualSlice);
    if (u.sourceSha256 && u.sourceSha256 !== actualHash) {
      errors.push(
        `Fingerprint mismatch for ${u.unitId}: expected ${u.sourceSha256}, got ${actualHash}`
      );
    }

    if (u.readStatus === 'excluded_non_story') {
      excludedUnits++;
      continue;
    }

    totalStoryUnits++;
    totalStoryChars += u.chars;

    if (u.readStatus === 'close_read') {
      if (!u.readingRecordPath) {
        errors.push(`Unit ${u.unitId} marked close_read without readingRecordPath`);
      } else if (existingFiles instanceof Set && !existingFiles.has(u.readingRecordPath)) {
        errors.push(
          `Unit ${u.unitId} marked close_read but readingRecordPath missing: ${u.readingRecordPath}`
        );
      } else {
        closeReadUnits++;
        closeReadChars += u.chars;
      }
    } else if (u.readStatus === 'needs_reverify') {
      needsReverifyUnits++;
      warnings.push(
        `Unit ${u.unitId} (${u.scripts.join('+')}, L${u.startLine}-L${u.endLine}) requires manual re-verification: ${u.reverifyReason || 'UNSPECIFIED'}`
      );
    }

    if (u.chars > 14000) {
      warnings.push(`Unit ${u.unitId} (${u.scripts.join('+')}) exceeds 14k chars (${u.chars})`);
    }
  }

  for (const rec of preservedUnmatchedRecords) {
    warnings.push(
      `Preserved unmatched old record ${rec.unitId} (L${rec.startLine}-L${rec.endLine}, sha:${rec.sourceSha256}) needs re-check [${rec.reason}] -> overlapping: ${(rec.overlappingNewUnitIds || []).join(', ') || 'none'}`
    );
  }

  if (prevEnd < lines.length) {
    // Check if trailing lines are purely empty
    const trailingNonEmpty = lines.slice(prevEnd).some((l) => l.trim() !== '');
    if (trailingNonEmpty) {
      errors.push(`Trailing uncovered non-empty lines: ${prevEnd + 1}..${lines.length}`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summary: {
      totalUnits: units.length,
      excludedUnits,
      totalStoryUnits,
      programScannedUnits: totalStoryUnits,
      programScannedRatio: totalStoryUnits > 0 ? 1 : 0,
      closeReadUnits,
      closeReadUnitRatio: totalStoryUnits > 0 ? closeReadUnits / totalStoryUnits : 0,
      needsReverifyUnits,
      preservedUnmatchedCount: preservedUnmatchedRecords.length,
      totalStoryChars,
      closeReadChars,
      closeReadCharRatio: totalStoryChars > 0 ? closeReadChars / totalStoryChars : 0,
    },
  };
}

