#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  inspectFileEncoding,
  indexMsggText,
  buildMsggReadingUnits,
  inferUnitPrefix,
  mergeReadingProgress,
  verifyUnitsCoverage,
  shortHash,
} from './msgg-core.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORK_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const INDEX_DIR = path.join(WORK_DIR, 'INDEX');
const PROGRESS_DIR = path.join(WORK_DIR, 'PROGRESS');

function ensureDirs() {
  fs.mkdirSync(INDEX_DIR, { recursive: true });
  fs.mkdirSync(PROGRESS_DIR, { recursive: true });
}

function relFromRoot(absPath) {
  return path.relative(REPO_ROOT, absPath).split(path.sep).join('/');
}

function collectExistingFiles(progress) {
  const set = new Set();
  for (const u of progress.units || []) {
    if (u.readingRecordPath) {
      const abs = path.resolve(REPO_ROOT, u.readingRecordPath);
      if (fs.existsSync(abs)) set.add(u.readingRecordPath);
    }
  }
  return set;
}

function cmdIndex(args) {
  const [filePathArg, workId, explicitPrefix] = args;
  if (!filePathArg || !workId) {
    console.error('Usage: msgg-tool.mjs index <filePath> <workId> [unitPrefix]');
    process.exit(1);
  }
  ensureDirs();

  const absFile = path.resolve(REPO_ROOT, filePathArg);
  const rawBuffer = fs.readFileSync(absFile);
  const enc = inspectFileEncoding(rawBuffer);
  if (enc.encoding !== 'UTF-8 (valid)' || enc.replacementChars > 0 || enc.nullBytes) {
    console.error(`Encoding issue detected in ${filePathArg}:`, enc);
    process.exit(1);
  }

  const text = rawBuffer.toString('utf8');
  const relPath = relFromRoot(absFile);
  const progressPath = path.join(PROGRESS_DIR, `${workId}_progress.json`);
  const indexPath = path.join(INDEX_DIR, `${workId}_index.json`);

  let prevProgress = null;
  if (fs.existsSync(progressPath)) {
    prevProgress = JSON.parse(fs.readFileSync(progressPath, 'utf8'));
  }

  const unitPrefix = explicitPrefix || inferUnitPrefix(prevProgress, workId);
  const indexResult = indexMsggText(text, { workId, filePath: relPath });
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const newUnits = buildMsggReadingUnits(indexResult, lines, { unitPrefix });

  const existingFiles = prevProgress ? collectExistingFiles(prevProgress) : null;
  const merged = mergeReadingProgress(
    prevProgress,
    newUnits,
    { filePath: relPath, fileSha256: indexResult.fileSha256 },
    { existingFiles }
  );

  const now = new Date().toISOString();
  const progressDoc = {
    workId,
    unitPrefix,
    filePath: relPath,
    fileSha256: indexResult.fileSha256,
    firstHeaderLine: indexResult.firstHeaderLine,
    format: indexResult.format,
    generatedAt: now,
    preservedUnmatchedRecords: merged.preservedUnmatchedRecords,
    units: merged.units,
  };

  fs.writeFileSync(indexPath, JSON.stringify({ ...indexResult, generatedAt: now }, null, 2) + '\n');
  fs.writeFileSync(progressPath, JSON.stringify(progressDoc, null, 2) + '\n');

  const verify = verifyUnitsCoverage(progressDoc.units, lines, {
    existingFiles: collectExistingFiles(progressDoc),
    firstHeaderLine: progressDoc.firstHeaderLine,
    preservedUnmatchedRecords: progressDoc.preservedUnmatchedRecords,
  });

  console.log(
    JSON.stringify(
      {
        workId,
        unitPrefix,
        indexPath: relFromRoot(indexPath),
        progressPath: relFromRoot(progressPath),
        sections: indexResult.sectionCount,
        totalLines: indexResult.totalLines,
        totalStoryChars: indexResult.totalStoryChars,
        totalUnits: progressDoc.units.length,
        mergeReport: merged.report,
        verifyOk: verify.ok,
        verifySummary: verify.summary,
      },
      null,
      2
    )
  );
  if (!verify.ok) {
    console.error('Verification errors:', verify.errors);
    process.exit(1);
  }
}

function loadProgress(workId) {
  const progressPath = path.join(PROGRESS_DIR, `${workId}_progress.json`);
  if (!fs.existsSync(progressPath)) {
    console.error(`Progress file not found: ${progressPath}`);
    process.exit(1);
  }
  return JSON.parse(fs.readFileSync(progressPath, 'utf8'));
}

function cmdList(args) {
  const workId = args[0];
  if (!workId) {
    console.error('Usage: msgg-tool.mjs list <workId> [--bucket MAIN_STORY] [--status unread]');
    process.exit(1);
  }
  let bucketFilter = null;
  let statusFilter = null;
  for (let i = 1; i < args.length; i++) {
    if (args[i] === '--bucket' && args[i + 1]) bucketFilter = args[++i];
    if (args[i] === '--status' && args[i + 1]) statusFilter = args[++i];
  }
  const progress = loadProgress(workId);
  for (const u of progress.units) {
    if (bucketFilter && u.bucket !== bucketFilter) continue;
    if (statusFilter && u.readStatus !== statusFilter) continue;
    const speakers = (u.topSpeakers || []).map((s) => `${s.name}(${s.count})`).join(',');
    console.log(
      `${u.unitId} | ${u.bucket} | ${u.readStatus} | L${u.startLine}-L${u.endLine} | ${u.chars}ch | ch:${u.choiceCount} | sha:${u.sourceSha256} | ${speakers || '-'} | ${u.scripts.join('+')}`
    );
  }
}

function cmdSlice(args) {
  const [workId, unitId] = args;
  if (!workId || !unitId) {
    console.error('Usage: msgg-tool.mjs slice <workId> <unitId>');
    process.exit(1);
  }
  const progress = loadProgress(workId);
  const unit = progress.units.find((u) => u.unitId === unitId);
  if (!unit) {
    console.error(`Unit not found: ${unitId}`);
    process.exit(1);
  }
  const absFile = path.resolve(REPO_ROOT, progress.filePath);
  const lines = fs.readFileSync(absFile, 'utf8').replace(/\r\n/g, '\n').split('\n');
  const sliceLines = lines.slice(unit.startLine - 1, unit.endLine);
  const actualHash = shortHash(sliceLines.join('\n'));
  console.log(
    `=== ${unit.unitId} | ${unit.bucket} | L${unit.startLine}-L${unit.endLine} | ${unit.chars} chars | sha:${actualHash} (expected:${unit.sourceSha256}) ===`
  );
  for (let i = 0; i < sliceLines.length; i++) {
    console.log(`${unit.startLine + i}: ${sliceLines[i]}`);
  }
}

function cmdVerify(args) {
  const [workId] = args;
  if (!workId) {
    console.error('Usage: msgg-tool.mjs verify <workId>');
    process.exit(1);
  }
  const progress = loadProgress(workId);
  const absFile = path.resolve(REPO_ROOT, progress.filePath);
  const lines = fs.readFileSync(absFile, 'utf8').replace(/\r\n/g, '\n').split('\n');
  const existingFiles = collectExistingFiles(progress);

  const res = verifyUnitsCoverage(progress.units, lines, {
    existingFiles,
    firstHeaderLine: progress.firstHeaderLine || 1,
    preservedUnmatchedRecords: progress.preservedUnmatchedRecords || [],
  });

  console.log(JSON.stringify(res, null, 2));
  if (!res.ok) {
    process.exit(1);
  }
}

const [cmd, ...rest] = process.argv.slice(2);
switch (cmd) {
  case 'index':
    cmdIndex(rest);
    break;
  case 'list':
    cmdList(rest);
    break;
  case 'slice':
    cmdSlice(rest);
    break;
  case 'verify':
    cmdVerify(rest);
    break;
  default:
    console.error('Commands: index | list | slice | verify');
    process.exit(1);
}
