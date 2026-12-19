import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  inspectFileEncoding,
  detectFormat,
  indexGalText,
  buildReadingUnits,
  inferUnitPrefix,
  mergeReadingProgress,
  verifyUnitsCoverage,
} from './gal-core.mjs';

test('inspectFileEncoding detects UTF-8 CRLF without replacement chars', () => {
  const buf = Buffer.from('########## 2001.txt ##########\r\n春希：「おはよう」\r\n', 'utf8');
  const res = inspectFileEncoding(buf);
  assert.equal(res.lineEnding, 'CRLF');
  assert.equal(res.replacementChars, 0);
  assert.equal(res.encoding, 'UTF-8 (valid)');
});

test('parse & index separates engine tag leaks from speakers and handles multiline quotes', () => {
  const sample = [
    '',
    '########## 2001.txt ##########',
    '？？？',
    '「ん………ん〜」',
    'sepia.AMP：『昔の記憶』',
    '春希：「おはようございます。',
    '今日も寒いですね」',
    '「返事だけの無記名台詞」',
    '【选项】１．残る',
    '【选项】２．帰る',
    '春希：「残ります」',
    '########## LF3.txt ##########',
    'テキスト進行',
  ].join('\n');

  const lines = sample.split('\n');
  assert.equal(detectFormat(lines), 'wa2_colon');

  const idx = indexGalText(sample, { workId: 'TEST' });
  assert.equal(idx.sectionCount, 2);

  const sec1 = idx.sections[0];
  assert.equal(sec1.nonStory, false);
  assert.equal(sec1.stats.choiceCount, 2);
  assert.equal(sec1.stats.engineTagLeakCount, 1);
  assert.equal(sec1.stats.unlabelledQuotes, 1);
  assert.equal(sec1.stats.standaloneSpeakers, 1);
  assert.ok(sec1.riskFlags.includes('CHOICE_BRANCH_SPLICED_NO_DELIMITER'));
  assert.ok(sec1.riskFlags.includes('ENGINE_TAG_LEAK'));
  assert.ok(!sec1.topSpeakers.some((s) => s.name === 'sepia.AMP'));
  assert.ok(sec1.topSpeakers.some((s) => s.name === '春希' && s.lines === 2));

  const sec2 = idx.sections[1];
  assert.equal(sec2.nonStory, true);
  assert.equal(sec2.bucket.arcGroup, 'NON_STORY_STUB');
});

test('buildReadingUnits splits over-long section at speaker-cast shift without breaking quotes or choices', () => {
  const body = [];
  body.push('########## 2003.txt ##########');
  for (let i = 0; i < 65; i++) {
    body.push(`小春：「これは長い会話のテスト行その${i}です。大学生活やバイト先の出来事をゆっくり話しています。」`);
    body.push(`春希：「そうだね、その件についてはもう少し考えてみようと思うよ、第${i}回。」`);
  }
  body.push('そして次の日の放課後になった。');
  for (let i = 0; i < 65; i++) {
    body.push(`千晶：「ねぇ北原くん、次のレポートの件なんだけど第${i}問が全然わからないんだよね。」`);
    body.push(`春希：「しょうがないな、ノートを見せるから一緒に整理しよう、第${i}回。」`);
  }
  const text = body.join('\n');
  const lines = text.split('\n');
  const idx = indexGalText(text, { workId: 'SPLIT_TEST' });
  const units = buildReadingUnits(idx, lines, {
    minChars: 3000,
    targetChars: 5500,
    maxChars: 8000,
    overlapLines: 4,
    unitPrefix: 'TST',
  });

  assert.ok(units.length >= 2, 'should split into multiple units');
  assert.equal(units[0].splitPart, 1);
  assert.equal(units[1].splitPart, 2);
  assert.ok(units[1].contextBeforeStart < units[1].startLine);

  const check = verifyUnitsCoverage(units, lines, { firstHeaderLine: 1 });
  assert.equal(check.ok, true, `coverage errors: ${check.errors.join('; ')}`);
  assert.equal(check.summary.programScannedUnits, units.length);
  assert.equal(check.summary.closeReadUnits, 0);
});

test('verifyUnitsCoverage rejects close_read without existing reading record (even when existingFiles is empty) or on fingerprint drift', () => {
  const text = '########## 2001.txt ##########\n春希：「テスト」\n';
  const lines = text.split('\n');
  const idx = indexGalText(text, { workId: 'VER' });
  const units = buildReadingUnits(idx, lines, { minChars: 1, maxChars: 1000 });

  // Fake close_read without record path -> must fail
  units[0].readStatus = 'close_read';
  const bad1 = verifyUnitsCoverage(units, lines, { firstHeaderLine: 1 });
  assert.equal(bad1.ok, false);

  // Missing record file with EMPTY existingFiles Set -> MUST FAIL (regression fix)
  units[0].readingRecordPath = 'REF/GAL_RESEARCH/READING/missing.md';
  const badMissing = verifyUnitsCoverage(units, lines, {
    firstHeaderLine: 1,
    existingFiles: new Set(),
  });
  assert.equal(badMissing.ok, false);
  assert.equal(badMissing.summary.closeReadUnits, 0);

  // With valid existing file -> must pass
  units[0].readingRecordPath = 'REF/GAL_RESEARCH/READING/test.md';
  const good = verifyUnitsCoverage(units, lines, {
    firstHeaderLine: 1,
    existingFiles: new Set(['REF/GAL_RESEARCH/READING/test.md']),
  });
  assert.equal(good.ok, true);
  assert.equal(good.summary.closeReadUnits, 1);

  // Mutated source line -> fingerprint mismatch must fail
  const mutatedLines = [...lines];
  mutatedLines[1] = '春希：「改変されたテスト」';
  const bad2 = verifyUnitsCoverage(units, mutatedLines, {
    firstHeaderLine: 1,
    existingFiles: new Set(['REF/GAL_RESEARCH/READING/test.md']),
  });
  assert.equal(bad2.ok, false);
});

test('buildReadingUnits never splits on blank pause inside open quote and snaps to ellipsis scene break', () => {
  const body = ['########## 2001.txt ##########'];
  for (let i = 0; i < 40; i++) {
    body.push(`春希：「前半のシーンの会話行その${i}です。大学の研究室で普通に話しています。」`);
  }
  body.push('………');
  body.push('麻理：「後半のシーンのセリフ前半です。');
  body.push('');
  body.push('空白行のあとに続くセリフ後半です！」');
  for (let i = 0; i < 40; i++) {
    body.push(`麻理：「後半の編集部の会話行その${i}です。仕事の段取りを確認しています。」`);
  }
  const text = body.join('\n');
  const lines = text.split('\n');
  const idx = indexGalText(text, { workId: 'ELLIPSIS' });
  const units = buildReadingUnits(idx, lines, {
    minChars: 1000,
    targetChars: 1600,
    maxChars: 2400,
    overlapLines: 2,
    unitPrefix: 'EL',
  });

  assert.equal(units.length, 2);
  assert.equal(lines[units[0].endLine - 1], '………');
  assert.ok(lines[units[1].startLine - 1].startsWith('麻理：「後半'));
});

test('mergeReadingProgress preserves close_read on identical re-index and handles source, split, path, and missing-record changes', () => {
  const makeSample = (tweakLine = null) => {
    const body = ['########## 2001.txt ##########'];
    for (let i = 0; i < 30; i++) {
      body.push(`春希：「前半パートのセリフ番号${i}です。大学生活の日常描写が続きます。」`);
    }
    body.push('………');
    for (let i = 0; i < 30; i++) {
      const line =
        tweakLine === i
          ? `麻理：「書き換えられたセリフ番号${i}です。原文変更のテストです。」`
          : `麻理：「後半パートのセリフ番号${i}です。編集部の日常描写が続きます。」`;
      body.push(line);
    }
    return body.join('\n');
  };

  const textV1 = makeSample();
  const linesV1 = textV1.split('\n');
  const idxV1 = indexGalText(textV1, { workId: 'DEMO', filePath: 'demo.txt' });
  const unitsV1 = buildReadingUnits(idxV1, linesV1, {
    minChars: 800,
    targetChars: 1200,
    maxChars: 1800,
    unitPrefix: 'DM',
  });
  assert.equal(unitsV1.length, 2);

  // Mark both units as close_read
  unitsV1[0].readStatus = 'close_read';
  unitsV1[0].readingRecordPath = 'READING/u1.md';
  unitsV1[0].openQuestions = ['Q1'];
  unitsV1[1].readStatus = 'close_read';
  unitsV1[1].readingRecordPath = 'READING/u2.md';
  unitsV1[1].followUpDetails = ['D2'];

  const prevProgress = {
    workId: 'DEMO',
    filePath: 'demo.txt',
    fileSha256: inspectFileEncoding(Buffer.from(textV1, 'utf8')).fileSha256,
    units: unitsV1,
    preservedUnmatchedRecords: [],
  };
  const validFiles = new Set(['READING/u1.md', 'READING/u2.md']);

  // 1. Identical re-index inherits both close_read units cleanly
  const freshSame = buildReadingUnits(idxV1, linesV1, {
    minChars: 800,
    targetChars: 1200,
    maxChars: 1800,
    unitPrefix: 'DM',
  });
  const mSame = mergeReadingProgress(
    prevProgress,
    freshSame,
    { workId: 'DEMO', filePath: 'demo.txt', fileSha256: prevProgress.fileSha256 },
    { existingFiles: validFiles }
  );
  assert.equal(mSame.report.inheritedUnits, 2);
  assert.equal(mSame.report.needsReverifyUnits, 0);
  assert.equal(mSame.preservedUnmatchedRecords.length, 0);
  assert.equal(mSame.units[0].readStatus, 'close_read');
  assert.deepEqual(mSame.units[0].openQuestions, ['Q1']);
  assert.equal(mSame.units[1].readStatus, 'close_read');
  assert.deepEqual(mSame.units[1].followUpDetails, ['D2']);

  // 2. Source text change in unit 2 -> unit 1 inherited, unit 2 marked needs_reverify + old preserved
  const textV2 = makeSample(5);
  const linesV2 = textV2.split('\n');
  const idxV2 = indexGalText(textV2, { workId: 'DEMO', filePath: 'demo.txt' });
  const freshV2 = buildReadingUnits(idxV2, linesV2, {
    minChars: 800,
    targetChars: 1200,
    maxChars: 1800,
    unitPrefix: 'DM',
  });
  const mChanged = mergeReadingProgress(
    prevProgress,
    freshV2,
    {
      workId: 'DEMO',
      filePath: 'demo.txt',
      fileSha256: inspectFileEncoding(Buffer.from(textV2, 'utf8')).fileSha256,
    },
    { existingFiles: validFiles }
  );
  assert.equal(mChanged.report.inheritedUnits, 1);
  assert.equal(mChanged.report.needsReverifyUnits, 1);
  assert.equal(mChanged.units[0].readStatus, 'close_read');
  assert.equal(mChanged.units[1].readStatus, 'needs_reverify');
  assert.equal(mChanged.units[1].reverifyReason, 'SOURCE_CHANGED');
  assert.equal(mChanged.preservedUnmatchedRecords.length, 1);
  assert.equal(mChanged.preservedUnmatchedRecords[0].reason, 'SOURCE_CHANGED');

  // Verify coverage counts only unit 1 as close_read and warns about unit 2
  const verChanged = verifyUnitsCoverage(mChanged.units, linesV2, {
    existingFiles: validFiles,
    firstHeaderLine: 1,
    preservedUnmatchedRecords: mChanged.preservedUnmatchedRecords,
  });
  assert.equal(verChanged.ok, true);
  assert.equal(verChanged.summary.closeReadUnits, 1);
  assert.equal(verChanged.summary.needsReverifyUnits, 1);
  assert.ok(verChanged.warnings.length >= 2);

  // 3. Split-boundary change (merged into 1 big unit instead of 2) -> both old records preserved as SPLIT_BOUNDARY_CHANGED
  const freshMerged = buildReadingUnits(idxV1, linesV1, {
    minChars: 5000,
    targetChars: 8000,
    maxChars: 12000,
    unitPrefix: 'DM',
  });
  assert.equal(freshMerged.length, 1);
  const mSplit = mergeReadingProgress(
    prevProgress,
    freshMerged,
    { workId: 'DEMO', filePath: 'demo.txt', fileSha256: prevProgress.fileSha256 },
    { existingFiles: validFiles }
  );
  assert.equal(mSplit.report.inheritedUnits, 0);
  assert.equal(mSplit.report.needsReverifyUnits, 1);
  assert.equal(mSplit.units[0].readStatus, 'needs_reverify');
  assert.equal(mSplit.preservedUnmatchedRecords.length, 2);
  assert.ok(mSplit.preservedUnmatchedRecords.every((r) => r.reason === 'SPLIT_BOUNDARY_CHANGED'));

  // 4. Missing reading record file -> unit 2 downgraded to needs_reverify with RECORD_FILE_MISSING
  const missingOneFile = new Set(['READING/u1.md']);
  const mMissing = mergeReadingProgress(
    prevProgress,
    freshSame,
    { workId: 'DEMO', filePath: 'demo.txt', fileSha256: prevProgress.fileSha256 },
    { existingFiles: missingOneFile }
  );
  assert.equal(mMissing.report.inheritedUnits, 1);
  assert.equal(mMissing.report.needsReverifyUnits, 1);
  assert.equal(mMissing.units[1].readStatus, 'needs_reverify');
  assert.equal(mMissing.units[1].reverifyReason, 'RECORD_FILE_MISSING');
  assert.equal(mMissing.preservedUnmatchedRecords[0].reason, 'RECORD_FILE_MISSING');

  // 5. Different source filePath -> preserves both old records as SOURCE_FILE_CHANGED
  const mDiffFile = mergeReadingProgress(
    prevProgress,
    freshSame,
    { workId: 'DEMO', filePath: 'other.txt', fileSha256: prevProgress.fileSha256 },
    { existingFiles: validFiles }
  );
  assert.equal(mDiffFile.report.inheritedUnits, 0);
  assert.equal(mDiffFile.preservedUnmatchedRecords.length, 2);
  assert.ok(mDiffFile.preservedUnmatchedRecords.every((r) => r.reason === 'SOURCE_FILE_CHANGED'));
});

test('gal-tool.mjs CLI protects close_read across repeated index runs in isolated temp dir', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gal-tool-test-'));
  try {
    const srcRel = path.relative(process.cwd(), path.join(tmpDir, 'sample.txt'));
    const recRel = path.relative(process.cwd(), path.join(tmpDir, 'u1_record.md'));
    const researchRel = path.relative(process.cwd(), path.join(tmpDir, 'GAL_RES'));

    const sampleText = [
      '########## 2001.txt ##########',
      '春希：「おはようございます。今日も研究室に来ました。」',
      '千晶：「おはよう春希。課題まだ終わってないよ。」',
    ].join('\n');
    fs.writeFileSync(path.join(tmpDir, 'sample.txt'), sampleText, 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'u1_record.md'), '# record\n', 'utf8');

    const env = { ...process.env, GAL_RESEARCH_DIR: researchRel };
    const toolPath = path.resolve(process.cwd(), 'REF/GAL_RESEARCH/scripts/gal-tool.mjs');

    // Initial index
    execFileSync(process.execPath, [toolPath, 'index', srcRel, 'TMPW', 'TW'], { env });

    // Mark unit 1 close_read
    const progPath = path.join(tmpDir, 'GAL_RES/PROGRESS/TMPW_progress.json');
    const prog = JSON.parse(fs.readFileSync(progPath, 'utf8'));
    prog.units[0].readStatus = 'close_read';
    prog.units[0].readingRecordPath = recRel;
    prog.units[0].openQuestions = ['CLI test question'];
    fs.writeFileSync(progPath, JSON.stringify(prog, null, 2), 'utf8');

    // Re-run index WITHOUT passing unitPrefix -> MUST inherit 'TW' and keep TW-0001 stable for slice!
    const outOmitPrefix = JSON.parse(
      execFileSync(process.execPath, [toolPath, 'index', srcRel, 'TMPW'], {
        env,
        encoding: 'utf8',
      })
    );
    assert.equal(outOmitPrefix.verificationOk, true);
    assert.equal(outOmitPrefix.unitPrefix, 'TW');
    assert.equal(outOmitPrefix.progressMerge.inheritedUnits, 1);
    assert.equal(outOmitPrefix.coverage.closeReadUnits, 1);
    assert.deepEqual(outOmitPrefix.progressMerge.inheritedUnitIds, ['TW-0001']);

    // Verify slice with legacy unit ID TW-0001 still succeeds!
    const sliceOut = execFileSync(process.execPath, [toolPath, 'slice', 'TMPW', 'TW-0001'], {
      env,
      encoding: 'utf8',
    });
    assert.ok(sliceOut.includes('=== UNIT TW-0001'));

    // Also test legacy ledger lacking top-level unitPrefix field infers from units[0].unitId
    const progNoTopPrefix = JSON.parse(fs.readFileSync(progPath, 'utf8'));
    delete progNoTopPrefix.unitPrefix;
    fs.writeFileSync(progPath, JSON.stringify(progNoTopPrefix, null, 2), 'utf8');
    const outLegacy = JSON.parse(
      execFileSync(process.execPath, [toolPath, 'index', srcRel, 'TMPW'], {
        env,
        encoding: 'utf8',
      })
    );
    assert.equal(outLegacy.unitPrefix, 'TW');
    assert.deepEqual(outLegacy.progressMerge.inheritedUnitIds, ['TW-0001']);

    // Delete reading record file & re-index -> MUST preserve record and flag needs_reverify!
    fs.unlinkSync(path.join(tmpDir, 'u1_record.md'));
    const out3 = JSON.parse(
      execFileSync(process.execPath, [toolPath, 'index', srcRel, 'TMPW'], {
        env,
        encoding: 'utf8',
      })
    );
    assert.equal(out3.unitPrefix, 'TW');
    assert.equal(out3.coverage.closeReadUnits, 0);
    assert.equal(out3.coverage.needsReverifyUnits, 1);
    assert.equal(out3.progressMerge.reverifyItems[0].reason, 'RECORD_FILE_MISSING');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('inferUnitPrefix prefers explicit ledger unitPrefix, falls back to units[0].unitId, then fallbackPrefix', () => {
  assert.equal(inferUnitPrefix({ unitPrefix: 'WA2', units: [{ unitId: 'OLD-0001' }] }, 'WA2_CC'), 'WA2');
  assert.equal(inferUnitPrefix({ units: [{ unitId: 'WA2-0001' }] }, 'WA2_CC'), 'WA2');
  assert.equal(inferUnitPrefix({ units: [{ unitId: 'MY_WORK-0042' }] }, 'FALLBACK'), 'MY_WORK');
  assert.equal(inferUnitPrefix(null, 'WA2_CC'), 'WA2_CC');
});



