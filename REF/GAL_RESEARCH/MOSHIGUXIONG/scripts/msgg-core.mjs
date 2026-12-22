import {
  sha256,
  shortHash,
  inspectFileEncoding,
  inferUnitPrefix,
  mergeReadingProgress,
  verifyUnitsCoverage,
} from '../../scripts/gal-core.mjs';

export {
  sha256,
  shortHash,
  inspectFileEncoding,
  inferUnitPrefix,
  mergeReadingProgress,
  verifyUnitsCoverage,
};

const SECTION_HEADER_RE = /^-{4,}\s+(.+?)\s+-{4,}$/;
const CHOICE_RE = /^\[选项\]\s*(?:▸\s*)?(.+)$/;
const DIALOGUE_SPEAKER_RE = /^\[对白\]\s*([^\s“「『（(:：]{1,16})[：:]\s*(.*)$/;
const DIALOGUE_ANON_RE = /^\[对白\]\s*(.*)$/;
const MONOLOGUE_SPEAKER_RE = /^([^\s\[“「『（(:：]{1,12})[：:]\s*([（(].*)$/;
const SUBHEADER_RE = /^～(.+?)～$/;

const SCENE_CUE_RE =
  /^(?:翌日|第二天|当天夜里|当天晚上|几天后|过了几天|两[天日]后|三[天日]后|跟.+对话.+后|直升机飞走后|太阳下山后|太阳落山后|下葬是这天|傍晚|夜晚|凌晨|清晨|早晨|早上|午后|中午|来到地面|天亮了|回到.+时|离开.+后)/;

export function classifyMsggScript(scriptName) {
  const name = String(scriptName || '');
  if (/メイン|main/i.test(name)) return 'MAIN_STORY';
  if (/回想|パイズリ|ハーレム|情事|レシピ|女の子|bonus|extra|omake|epilogue/i.test(name)) {
    return 'BONUS_EXTRA';
  }
  return 'SIDE_OR_OTHER';
}

export function parseMsggLine(rawLine) {
  const trimmed = String(rawLine ?? '').trim();
  if (!trimmed) {
    return { kind: 'blank', speaker: null, text: '' };
  }
  if (SECTION_HEADER_RE.test(trimmed)) {
    return { kind: 'section_header', speaker: null, text: trimmed };
  }
  const sub = trimmed.match(SUBHEADER_RE);
  if (sub) {
    return { kind: 'subheader', speaker: null, text: sub[1].trim() };
  }
  const ch = trimmed.match(CHOICE_RE);
  if (ch) {
    return { kind: 'choice', speaker: null, text: ch[1].trim() };
  }
  const ds = trimmed.match(DIALOGUE_SPEAKER_RE);
  if (ds) {
    return { kind: 'dialogue', speaker: ds[1].trim(), text: ds[2].trim() };
  }
  const da = trimmed.match(DIALOGUE_ANON_RE);
  if (da) {
    return { kind: 'dialogue', speaker: null, text: da[1].trim() };
  }
  const ms = trimmed.match(MONOLOGUE_SPEAKER_RE);
  if (ms) {
    return { kind: 'monologue', speaker: ms[1].trim(), text: ms[2].trim() };
  }
  return { kind: 'narration', speaker: null, text: trimmed };
}

export function parseMsggSectionLines(lines, startLine, endLine) {
  const entries = [];
  const speakerCounts = {};
  const choices = [];
  const subheaders = [];
  let charCount = 0;
  let dialogueLines = 0;
  let monologueLines = 0;
  let narrationLines = 0;

  for (let lineNo = startLine; lineNo <= endLine; lineNo++) {
    const raw = lines[lineNo - 1] ?? '';
    const parsed = parseMsggLine(raw);
    if (parsed.kind === 'blank' || parsed.kind === 'section_header') {
      continue;
    }
    const len = raw.trim().length;
    charCount += len;

    if (parsed.speaker) {
      speakerCounts[parsed.speaker] = (speakerCounts[parsed.speaker] || 0) + 1;
    }
    if (parsed.kind === 'choice') {
      choices.push({ lineNo, text: parsed.text });
    } else if (parsed.kind === 'subheader') {
      subheaders.push({ lineNo, text: parsed.text });
    } else if (parsed.kind === 'dialogue') {
      dialogueLines++;
    } else if (parsed.kind === 'monologue') {
      monologueLines++;
    } else if (parsed.kind === 'narration') {
      narrationLines++;
    }

    entries.push({
      lineNo,
      kind: parsed.kind,
      speaker: parsed.speaker,
      text: parsed.text,
      chars: len,
    });
  }

  return {
    entries,
    speakerCounts,
    choices,
    subheaders,
    charCount,
    dialogueLines,
    monologueLines,
    narrationLines,
  };
}

function topSpeakersFromCounts(counts, limit = 6) {
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
}

export function indexMsggText(text, options = {}) {
  const { workId = 'MSGG', filePath = '' } = options;
  const normalized = String(text || '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');

  const headerHits = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].trim().match(SECTION_HEADER_RE);
    if (m) {
      headerHits.push({ lineNo: i + 1, name: m[1].trim() });
    }
  }

  const firstHeaderLine = headerHits.length > 0 ? headerHits[0].lineNo : 1;
  const fileHeaderLines = lines.slice(0, Math.max(0, firstHeaderLine - 1));

  const sections = [];
  if (headerHits.length === 0) {
    const parsed = parseMsggSectionLines(lines, 1, lines.length);
    const sliceText = lines.join('\n');
    sections.push({
      name: 'FULL_TEXT',
      bucket: 'MAIN_STORY',
      startLine: 1,
      endLine: lines.length,
      charCount: parsed.charCount,
      dialogueLines: parsed.dialogueLines,
      monologueLines: parsed.monologueLines,
      narrationLines: parsed.narrationLines,
      choiceCount: parsed.choices.length,
      choices: parsed.choices,
      subheaders: parsed.subheaders,
      topSpeakers: topSpeakersFromCounts(parsed.speakerCounts),
      sourceSha256: shortHash(sliceText),
    });
  } else {
    for (let idx = 0; idx < headerHits.length; idx++) {
      const startLine = headerHits[idx].lineNo;
      const endLine =
        idx + 1 < headerHits.length ? headerHits[idx + 1].lineNo - 1 : lines.length;
      const parsed = parseMsggSectionLines(lines, startLine, endLine);
      const sliceText = lines.slice(startLine - 1, endLine).join('\n');
      sections.push({
        name: headerHits[idx].name,
        bucket: classifyMsggScript(headerHits[idx].name),
        startLine,
        endLine,
        charCount: parsed.charCount,
        dialogueLines: parsed.dialogueLines,
        monologueLines: parsed.monologueLines,
        narrationLines: parsed.narrationLines,
        choiceCount: parsed.choices.length,
        choices: parsed.choices,
        subheaders: parsed.subheaders,
        topSpeakers: topSpeakersFromCounts(parsed.speakerCounts),
        sourceSha256: shortHash(sliceText),
      });
    }
  }

  const totalStoryChars = sections.reduce((sum, s) => sum + s.charCount, 0);
  const totalChoices = sections.reduce((sum, s) => sum + s.choiceCount, 0);

  return {
    workId,
    filePath,
    format: 'moshiguxiong_chs_v2',
    totalLines: lines.length,
    firstHeaderLine,
    fileHeaderLines,
    fileSha256: sha256(normalized),
    sectionCount: sections.length,
    totalStoryChars,
    totalChoices,
    sections,
  };
}

export function findMsggSplitIndex(entries, targetIdx, minIdx, maxIdx) {
  const lo = Math.max(1, minIdx);
  const hi = Math.min(entries.length - 1, maxIdx);
  if (lo >= hi) return Math.max(1, Math.min(entries.length - 1, targetIdx));

  let bestIdx = Math.max(lo, Math.min(hi, targetIdx));
  let bestScore = -Infinity;

  const speakerWindow = (start, end) => {
    const set = new Set();
    for (let k = Math.max(0, start); k < Math.min(entries.length, end); k++) {
      if (entries[k].speaker) set.add(entries[k].speaker);
    }
    return set;
  };

  for (let i = lo; i <= hi; i++) {
    const prev = entries[i - 1];
    const curr = entries[i];
    let score = 0;

    // Never split between consecutive choice options
    if (prev.kind === 'choice' && curr.kind === 'choice') {
      score -= 200;
    }
    // Never split between a choice prompt and its first choice option
    if (curr.kind === 'choice' && prev.kind !== 'choice') {
      score -= 60;
    }
    // Good boundary right after a choice block ends
    if (prev.kind === 'choice' && curr.kind !== 'choice') {
      score += 35;
    }
    // Subheader boundary (e.g. ～前情提要～, ～预告～)
    if (curr.kind === 'subheader') {
      score += 100;
    }
    // Explicit temporal / scene transition cue
    if (curr.kind === 'narration' && SCENE_CUE_RE.test(curr.text)) {
      score += 55;
    }
    // Transition from dialogue to narration
    if (prev.kind === 'dialogue' && curr.kind === 'narration') {
      score += 10;
    }
    // Speaker cast shift across window
    const beforeSet = speakerWindow(i - 10, i);
    const afterSet = speakerWindow(i, i + 10);
    if (beforeSet.size > 0 && afterSet.size > 0) {
      let overlap = 0;
      for (const s of beforeSet) {
        if (afterSet.has(s)) overlap++;
      }
      if (overlap === 0) score += 28;
    }

    // Mild preference for staying close to targetIdx
    const distRatio = Math.abs(i - targetIdx) / Math.max(1, hi - lo);
    score -= distRatio * 12;

    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  return bestIdx;
}

export function buildMsggReadingUnits(indexResult, lines, options = {}) {
  const {
    unitPrefix = 'MSGG2',
    targetChars = 6000,
    maxChars = 8800,
    minChars = 3200,
  } = options;

  const units = [];
  let seq = 1;

  const pushUnit = ({ scripts, bucket, startLine, endLine }) => {
    const parsed = parseMsggSectionLines(lines, startLine, endLine);
    const sliceText = lines.slice(startLine - 1, endLine).join('\n');
    const unitId = `${unitPrefix}-${String(seq).padStart(4, '0')}`;
    seq++;
    units.push({
      unitId,
      scripts: [...scripts],
      bucket,
      routeConfidence: bucket === 'MAIN_STORY' ? 'main_script' : 'bonus_extra_script',
      startLine,
      endLine,
      chars: parsed.charCount,
      choiceCount: parsed.choices.length,
      choices: parsed.choices,
      subheaders: parsed.subheaders,
      topSpeakers: topSpeakersFromCounts(parsed.speakerCounts, 5),
      sourceSha256: shortHash(sliceText),
      readStatus: 'unread',
      readingRecordPath: null,
      openQuestions: [],
      followUpDetails: [],
    });
  };

  for (const sec of indexResult.sections) {
    if (sec.charCount <= maxChars) {
      pushUnit({
        scripts: [sec.name],
        bucket: sec.bucket,
        startLine: sec.startLine,
        endLine: sec.endLine,
      });
      continue;
    }

    const parsed = parseMsggSectionLines(lines, sec.startLine, sec.endLine);
    const entries = parsed.entries;
    if (entries.length === 0) {
      pushUnit({
        scripts: [sec.name],
        bucket: sec.bucket,
        startLine: sec.startLine,
        endLine: sec.endLine,
      });
      continue;
    }

    // Cumulative char counts over entries
    const cumChars = new Array(entries.length + 1).fill(0);
    for (let i = 0; i < entries.length; i++) {
      cumChars[i + 1] = cumChars[i] + entries[i].chars;
    }

    let cursorIdx = 0;
    let unitStartLine = sec.startLine;

    while (cursorIdx < entries.length) {
      const remainingChars = cumChars[entries.length] - cumChars[cursorIdx];
      if (remainingChars <= maxChars) {
        pushUnit({
          scripts: [sec.name],
          bucket: sec.bucket,
          startLine: unitStartLine,
          endLine: sec.endLine,
        });
        break;
      }

      const baseChars = cumChars[cursorIdx];
      const findIdxAtChars = (delta) => {
        const goal = baseChars + delta;
        let lo = cursorIdx + 1;
        let hi = entries.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (cumChars[mid] < goal) lo = mid + 1;
          else hi = mid;
        }
        return lo;
      };

      const minIdx = findIdxAtChars(minChars);
      const targetIdx = findIdxAtChars(targetChars);
      const maxIdx = Math.min(entries.length - 1, findIdxAtChars(maxChars));
      const splitIdx = findMsggSplitIndex(entries, targetIdx, minIdx, maxIdx);

      const unitEndLine = entries[splitIdx].lineNo - 1;
      if (unitEndLine < unitStartLine) {
        // Fallback safety if somehow split landed on the same line
        const fallbackEnd = entries[Math.min(entries.length - 1, splitIdx)].lineNo;
        pushUnit({
          scripts: [sec.name],
          bucket: sec.bucket,
          startLine: unitStartLine,
          endLine: fallbackEnd,
        });
        unitStartLine = fallbackEnd + 1;
        cursorIdx = splitIdx + 1;
      } else {
        pushUnit({
          scripts: [sec.name],
          bucket: sec.bucket,
          startLine: unitStartLine,
          endLine: unitEndLine,
        });
        unitStartLine = entries[splitIdx].lineNo;
        cursorIdx = splitIdx;
      }
    }
  }

  return units;
}
