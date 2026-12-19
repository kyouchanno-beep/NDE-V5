import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inspectFileEncoding,
  detectFormat,
  indexGalText,
  buildReadingUnits,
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

test('verifyUnitsCoverage rejects close_read without existing reading record or on fingerprint drift', () => {
  const text = '########## 2001.txt ##########\n春希：「テスト」\n';
  const lines = text.split('\n');
  const idx = indexGalText(text, { workId: 'VER' });
  const units = buildReadingUnits(idx, lines, { minChars: 1, maxChars: 1000 });

  // Fake close_read without record path -> must fail
  units[0].readStatus = 'close_read';
  const bad1 = verifyUnitsCoverage(units, lines, { firstHeaderLine: 1 });
  assert.equal(bad1.ok, false);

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
  // First unit should end right at '………' (line 42), and second unit start at '麻理：「後半...' (line 43)
  assert.equal(lines[units[0].endLine - 1], '………');
  assert.ok(lines[units[1].startLine - 1].startsWith('麻理：「後半'));
});

