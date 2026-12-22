import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMsggLine,
  indexMsggText,
  buildMsggReadingUnits,
  inferUnitPrefix,
  mergeReadingProgress,
  verifyUnitsCoverage,
} from './msgg-core.mjs';

test('parseMsggLine distinguishes choices, named/anon dialogue, monologue, subheader, and narration', () => {
  assert.deepEqual(parseMsggLine('[选项] ▸ 回市政府去'), {
    kind: 'choice',
    speaker: null,
    text: '回市政府去',
  });
  assert.deepEqual(parseMsggLine('[对白] 牧浦：“是的，请进。”'), {
    kind: 'dialogue',
    speaker: '牧浦',
    text: '“是的，请进。”',
  });
  assert.deepEqual(parseMsggLine('[对白] “有人抗议说食物的发放量太少……”'), {
    kind: 'dialogue',
    speaker: null,
    text: '“有人抗议说食物的发放量太少……”',
  });
  assert.deepEqual(parseMsggLine('牧浦：（今天有得忙了……）'), {
    kind: 'monologue',
    speaker: '牧浦',
    text: '（今天有得忙了……）',
  });
  assert.deepEqual(parseMsggLine('～前情提要～'), {
    kind: 'subheader',
    speaker: null,
    text: '前情提要',
  });
  assert.deepEqual(parseMsggLine('市政府每天早上八点都会召开各队领导人会议。'), {
    kind: 'narration',
    speaker: null,
    text: '市政府每天早上八点都会召开各队领导人会议。',
  });
});

test('indexMsggText separates MAIN_STORY and BONUS_EXTRA and counts speakers/choices accurately', () => {
  const sample = [
    '末世孤雄 Vol.2',
    '==============================================================================',
    '',
    '-------- ゾンビのあふれた世界で2メイン.srcxml --------',
    '是否阅读前情提要？',
    '[选项] ▸ 阅读前情提要',
    '[选项] ▸ 略过',
    '～前情提要～',
    '[对白] 牧浦：“请进。”',
    '牧浦：（冷静下来。）',
    '[对白] 深月：“谢谢您。”',
    '-------- 深月のレシピ.srcxml --------',
    '[对白] 深月：“今天做点什么呢？”',
  ].join('\n');

  const idx = indexMsggText(sample, { workId: 'MSGG_TEST', filePath: 'sample.txt' });
  assert.equal(idx.firstHeaderLine, 4);
  assert.equal(idx.sectionCount, 2);
  assert.equal(idx.sections[0].bucket, 'MAIN_STORY');
  assert.equal(idx.sections[0].choiceCount, 2);
  assert.equal(idx.sections[0].dialogueLines, 2);
  assert.equal(idx.sections[0].monologueLines, 1);
  assert.equal(idx.sections[0].topSpeakers[0].name, '牧浦');
  assert.equal(idx.sections[0].topSpeakers[0].count, 2);
  assert.equal(idx.sections[1].bucket, 'BONUS_EXTRA');
});

test('buildMsggReadingUnits splits at temporal cues without breaking inside choice blocks and passes verifyUnitsCoverage', () => {
  const lines = [
    'Header line',
    '-------- ゾンビのあふれた世界で2メイン.srcxml --------',
  ];
  for (let i = 0; i < 12; i++) {
    lines.push(`[对白] 牧浦：“第一段会议记录条目编号${i}，目前库存仅够一周。”`);
  }
  lines.push('要不要继续留在这里？');
  lines.push('[选项] ▸ 回市政府去');
  lines.push('[选项] ▸ 一直待在这里');
  lines.push('翌日早晨。');
  for (let i = 0; i < 12; i++) {
    lines.push(`[对白] 深月：“第二段推进内容编号${i}，我想用粮食换一份工作。”`);
  }

  const text = lines.join('\n');
  const idx = indexMsggText(text, { workId: 'MSGG_SPLIT', filePath: 'split.txt' });
  const units = buildMsggReadingUnits(idx, lines, {
    unitPrefix: 'MSGG2',
    minChars: 200,
    targetChars: 350,
    maxChars: 520,
  });

  assert.ok(units.length >= 2, 'Expected long section to split into >= 2 units');
  // Choice lines must stay together in the same unit
  const choiceUnits = units.filter((u) => u.choiceCount > 0);
  assert.equal(choiceUnits.length, 1);
  assert.equal(choiceUnits[0].choiceCount, 2);

  const check = verifyUnitsCoverage(units, lines, { firstHeaderLine: idx.firstHeaderLine });
  assert.equal(check.ok, true, `Unexpected verification errors: ${check.errors.join('; ')}`);
  assert.equal(check.summary.programScannedUnits, units.length);
  assert.equal(check.summary.closeReadUnits, 0);
});

test('re-indexing preserves close_read progress and unitPrefix, and catches missing records or drift', () => {
  const lines = [
    'Header',
    '-------- ゾンビのあふれた世界で2メイン.srcxml --------',
    '[对白] 牧浦：“第一段。”',
    '[对白] 深月：“第二段。”',
  ];
  const text = lines.join('\n');
  const idx = indexMsggText(text, { workId: 'MSGG_REIDX', filePath: 'v2.txt' });
  const units = buildMsggReadingUnits(idx, lines, { unitPrefix: 'MSGG2' });

  const prevProgress = {
    workId: 'MSGG_REIDX',
    unitPrefix: 'MSGG2',
    filePath: 'v2.txt',
    fileSha256: idx.fileSha256,
    units: units.map((u) => ({
      ...u,
      readStatus: 'close_read',
      readingRecordPath: 'REF/GAL_RESEARCH/MOSHIGUXIONG/READING/MSGG2-0001.md',
    })),
  };

  assert.equal(inferUnitPrefix(prevProgress, 'FALLBACK'), 'MSGG2');

  // Re-index with existing record file -> lossless inheritance
  const mergedOk = mergeReadingProgress(
    prevProgress,
    units,
    { filePath: 'v2.txt', fileSha256: idx.fileSha256 },
    { existingFiles: new Set(['REF/GAL_RESEARCH/MOSHIGUXIONG/READING/MSGG2-0001.md']) }
  );
  assert.equal(mergedOk.report.inheritedUnits, 1);
  assert.equal(mergedOk.units[0].readStatus, 'close_read');

  // Re-index when readingRecordPath file is missing -> downgraded to needs_reverify
  const mergedMissing = mergeReadingProgress(
    prevProgress,
    units,
    { filePath: 'v2.txt', fileSha256: idx.fileSha256 },
    { existingFiles: new Set() }
  );
  assert.equal(mergedMissing.report.inheritedUnits, 0);
  assert.equal(mergedMissing.units[0].readStatus, 'needs_reverify');
  assert.equal(mergedMissing.preservedUnmatchedRecords.length, 1);

  // verifyUnitsCoverage rejects close_read without existing record file and rejects fingerprint drift
  const checkMissing = verifyUnitsCoverage(prevProgress.units, lines, {
    firstHeaderLine: idx.firstHeaderLine,
    existingFiles: new Set(),
  });
  assert.equal(checkMissing.ok, false);

  const mutatedLines = [...lines];
  mutatedLines[2] = '[对白] 牧浦：“被篡改的文本。”';
  const checkDrift = verifyUnitsCoverage(prevProgress.units, mutatedLines, {
    firstHeaderLine: idx.firstHeaderLine,
    existingFiles: new Set(['REF/GAL_RESEARCH/MOSHIGUXIONG/READING/MSGG2-0001.md']),
  });
  assert.equal(checkDrift.ok, false);
});
