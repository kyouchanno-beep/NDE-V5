#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  inspectFileEncoding,
  indexGalText,
  buildReadingUnits,
  verifyUnitsCoverage,
} from './gal-core.mjs';

const ROOT = process.cwd();
const RESEARCH_DIR = path.join(ROOT, 'REF', 'GAL_RESEARCH');
const INDEX_DIR = path.join(RESEARCH_DIR, 'INDEX');
const PROGRESS_DIR = path.join(RESEARCH_DIR, 'PROGRESS');

function ensureDirs() {
  for (const sub of ['INDEX', 'PROGRESS', 'READING', 'CHARACTERS', 'SYNTHESIS', 'scripts']) {
    fs.mkdirSync(path.join(RESEARCH_DIR, sub), { recursive: true });
  }
}

function cmdIndex(args) {
  const fileArg = args[0];
  const workId = args[1] || path.basename(fileArg, path.extname(fileArg));
  const unitPrefix = args[2] || workId;
  if (!fileArg) {
    console.error('Usage: node gal-tool.mjs index <relative-file-path> <workId> [unitPrefix]');
    process.exit(1);
  }
  ensureDirs();
  const absPath = path.resolve(ROOT, fileArg);
  const buf = fs.readFileSync(absPath);
  const enc = inspectFileEncoding(buf);
  const text = buf.toString('utf8');
  const lines = text.split(/\r?\n/);

  const idx = indexGalText(text, { workId, filePath: fileArg });
  const units = buildReadingUnits(idx, lines, {
    minChars: 5000,
    targetChars: 8500,
    maxChars: 12000,
    overlapLines: 8,
    unitPrefix,
  });

  const firstHeaderLine = idx.sections[0]?.headerLine || 1;
  const verify = verifyUnitsCoverage(units, lines, { firstHeaderLine });

  // Strip internal _entries before writing JSON
  const cleanSections = idx.sections.map(({ _entries, ...rest }) => rest);

  const indexPayload = {
    schemaVersion: '1.0',
    generatedAt: new Date().toISOString(),
    workId,
    filePath: fileArg,
    encoding: enc,
    format: idx.format,
    totalLines: idx.totalLines,
    sectionCount: idx.sectionCount,
    firstHeaderLine,
    arcSummary: summarizeArcs(cleanSections),
    sections: cleanSections,
    crossScriptDuplicates: idx.crossScriptDuplicates,
    verification: verify,
  };

  const progressPayload = {
    schemaVersion: '1.0',
    workId,
    filePath: fileArg,
    fileSha256: enc.fileSha256,
    firstHeaderLine,
    updatedAt: new Date().toISOString(),
    policy: {
      note: '严禁将程序扫描(program_scanned)等同于模型实质精读(close_read)。仅当阅读记录文件存在且原文指纹一致时才计入实质阅读覆盖率。',
    },
    coverage: verify.summary,
    units,
  };

  const indexOut = path.join(INDEX_DIR, `${workId}_index.json`);
  const progressOut = path.join(PROGRESS_DIR, `${workId}_progress.json`);
  fs.writeFileSync(indexOut, JSON.stringify(indexPayload, null, 2), 'utf8');
  fs.writeFileSync(progressOut, JSON.stringify(progressPayload, null, 2), 'utf8');

  console.log(
    JSON.stringify(
      {
        workId,
        indexOut: path.relative(ROOT, indexOut),
        progressOut: path.relative(ROOT, progressOut),
        sections: cleanSections.length,
        units: units.length,
        verificationOk: verify.ok,
        errors: verify.errors,
        warningsCount: verify.warnings.length,
        arcSummary: indexPayload.arcSummary,
      },
      null,
      2
    )
  );
}

function summarizeArcs(sections) {
  const map = new Map();
  for (const s of sections) {
    const key = s.bucket.arcGroup;
    const cur = map.get(key) || {
      arcGroup: key,
      routeLabel: s.bucket.routeLabel,
      confidence: s.bucket.confidence,
      scriptCount: 0,
      firstScript: s.name,
      lastScript: s.name,
      startLine: s.headerLine,
      endLine: s.endLine,
      chars: 0,
      choiceCount: 0,
    };
    cur.scriptCount++;
    cur.lastScript = s.name;
    cur.endLine = s.endLine;
    cur.chars += s.stats.chars;
    cur.choiceCount += s.stats.choiceCount;
    map.set(key, cur);
  }
  return [...map.values()];
}

function cmdSlice(args) {
  const workId = args[0];
  const unitId = args[1];
  if (!workId || !unitId) {
    console.error('Usage: node gal-tool.mjs slice <workId> <unitId>');
    process.exit(1);
  }
  const progressPath = path.join(PROGRESS_DIR, `${workId}_progress.json`);
  const prog = JSON.parse(fs.readFileSync(progressPath, 'utf8'));
  const unit = prog.units.find((u) => u.unitId === unitId);
  if (!unit) {
    console.error(`Unit ${unitId} not found in ${progressPath}`);
    process.exit(1);
  }
  const absFile = path.resolve(ROOT, prog.filePath);
  const lines = fs.readFileSync(absFile, 'utf8').split(/\r?\n/);

  console.log(`=== UNIT ${unit.unitId} | ${unit.scripts.join('+')} ${unit.splitPart ? `(${unit.splitPart}/${unit.splitTotal})` : ''} | L${unit.startLine}-L${unit.endLine} | ${unit.chars} chars | sha:${unit.sourceSha256} ===`);
  console.log(`Route: ${unit.routeLabel} [confidence=${unit.routeConfidence}]`);
  console.log(`RiskFlags: ${unit.riskFlags.join(', ') || 'NONE'}`);

  if (unit.contextBeforeStart && unit.contextBeforeStart < unit.startLine) {
    console.log(`\n--- [CONTEXT BEFORE: L${unit.contextBeforeStart}-L${unit.startLine - 1} (reference only, owned by previous unit)] ---`);
    for (let ln = unit.contextBeforeStart; ln < unit.startLine; ln++) {
      console.log(`L${ln}: ${lines[ln - 1]}`);
    }
  }

  console.log(`\n--- [CANONICAL UNIT BODY: L${unit.startLine}-L${unit.endLine}] ---`);
  for (let ln = unit.startLine; ln <= unit.endLine; ln++) {
    console.log(`L${ln}: ${lines[ln - 1]}`);
  }

  if (unit.contextAfterEnd && unit.contextAfterEnd > unit.endLine) {
    console.log(`\n--- [CONTEXT AFTER: L${unit.endLine + 1}-L${unit.contextAfterEnd} (reference only, owned by next unit)] ---`);
    for (let ln = unit.endLine + 1; ln <= unit.contextAfterEnd; ln++) {
      console.log(`L${ln}: ${lines[ln - 1]}`);
    }
  }
}

function cmdVerify(args) {
  const workId = args[0];
  if (!workId) {
    console.error('Usage: node gal-tool.mjs verify <workId>');
    process.exit(1);
  }
  const progressPath = path.join(PROGRESS_DIR, `${workId}_progress.json`);
  const prog = JSON.parse(fs.readFileSync(progressPath, 'utf8'));
  const absFile = path.resolve(ROOT, prog.filePath);
  const text = fs.readFileSync(absFile, 'utf8');
  const lines = text.split(/\r?\n/);

  const existingFiles = new Set();
  for (const u of prog.units) {
    if (u.readingRecordPath) {
      const full = path.resolve(ROOT, u.readingRecordPath);
      if (fs.existsSync(full)) existingFiles.add(u.readingRecordPath);
    }
  }

  const verify = verifyUnitsCoverage(prog.units, lines, {
    existingFiles,
    firstHeaderLine: prog.firstHeaderLine || 1,
  });

  // Also compute CC-only (2xxx) coverage if WA2
  const ccUnits = prog.units.filter((u) => u.arcGroup.startsWith('2'));
  const ccCloseRead = ccUnits.filter((u) => u.readStatus === 'close_read');
  const ccChars = ccUnits.reduce((s, u) => s + u.chars, 0);
  const ccCloseReadChars = ccCloseRead.reduce((s, u) => s + u.chars, 0);

  // Persist refreshed coverage summary into progress JSON
  prog.coverage = verify.summary;
  prog.ccSubsetCoverage =
    ccUnits.length > 0
      ? {
          totalUnits: ccUnits.length,
          closeReadUnits: ccCloseRead.length,
          closeReadUnitRatio: ccCloseRead.length / ccUnits.length,
          totalChars: ccChars,
          closeReadChars: ccCloseReadChars,
          closeReadCharRatio: ccChars > 0 ? ccCloseReadChars / ccChars : 0,
        }
      : undefined;
  prog.updatedAt = new Date().toISOString();
  fs.writeFileSync(progressPath, JSON.stringify(prog, null, 2), 'utf8');

  console.log(
    JSON.stringify(
      {
        workId,
        ok: verify.ok,
        errors: verify.errors,
        warningsCount: verify.warnings.length,
        coverage: verify.summary,
        ccSubsetCoverage: prog.ccSubsetCoverage,
      },
      null,
      2
    )
  );
  if (!verify.ok) process.exit(2);
}

function cmdList(args) {
  const workId = args[0];
  const filterArc = args[1] || '';
  const progressPath = path.join(PROGRESS_DIR, `${workId}_progress.json`);
  const prog = JSON.parse(fs.readFileSync(progressPath, 'utf8'));
  for (const u of prog.units) {
    if (filterArc && !u.arcGroup.includes(filterArc)) continue;
    const part = u.splitPart ? ` (${u.splitPart}/${u.splitTotal})` : '';
    console.log(
      `${u.unitId} | ${u.readStatus.padEnd(18)} | ${(u.scripts.join('+') + part).padEnd(22)} | L${String(u.startLine).padStart(6)}-${String(u.endLine).padStart(6)} | ${String(u.chars).padStart(5)}ch | ch:${u.choiceCount} | ${u.arcGroup}`
    );
  }
}

const [, , cmd, ...rest] = process.argv;
if (cmd === 'index') cmdIndex(rest);
else if (cmd === 'slice') cmdSlice(rest);
else if (cmd === 'verify') cmdVerify(rest);
else if (cmd === 'list') cmdList(rest);
else {
  console.error('Commands: index | slice | verify | list');
  process.exit(1);
}
