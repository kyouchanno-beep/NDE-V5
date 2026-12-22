import React, { useMemo, useRef, useState } from "react";
import { BookMarked, Compass, FileText, Upload } from "lucide-react";
import { listBuiltinCuratorScenarios } from "../../../curator/demo-fixtures";
import {
  importEvalSnapshotForCurator,
  ingestChronicleBaseline,
} from "../../../curator/chronicle";
import { importTavernJsonlForCurator } from "../../../curator/tavern-jsonl";
import { createInitialOffscreenStore } from "../../../curator/offscreen";
import type {
  CuratorSourceBundle,
  OffscreenEcologyStore,
  WorldChronicleStore,
} from "../../../curator/types";
import { WorldChroniclePane } from "./WorldChroniclePane";
import { OffscreenEcologyPane } from "./OffscreenEcologyPane";
import type { CuratorThemeTokens } from "./types";

type TrackMode = "chronicle" | "offscreen";

interface CuratorStudioProps {
  theme: CuratorThemeTokens;
}

export function CuratorStudio({ theme: t }: CuratorStudioProps) {
  const builtinScenarios = useMemo(() => listBuiltinCuratorScenarios(), []);
  const [scenarios, setScenarios] = useState<CuratorSourceBundle[]>(builtinScenarios);
  const [activeScenarioId, setActiveScenarioId] = useState<string>(builtinScenarios[0].scenarioId);
  const [trackMode, setTrackMode] = useState<TrackMode>("chronicle");
  const [importError, setImportError] = useState<string>("");
  const [importRevision, setImportRevision] = useState<number>(0);

  const snapshotInputRef = useRef<HTMLInputElement | null>(null);
  const jsonlInputRef = useRef<HTMLInputElement | null>(null);

  const activeScenario = useMemo(
    () => scenarios.find((s) => s.scenarioId === activeScenarioId) || scenarios[0],
    [scenarios, activeScenarioId]
  );

  // Per-scenario isolated Track A & Track B stores
  const [chronicleById, setChronicleById] = useState<
    Record<string, ReturnType<typeof ingestChronicleBaseline>>
  >(() => {
    const init: Record<string, ReturnType<typeof ingestChronicleBaseline>> = {};
    for (const sc of builtinScenarios) {
      init[sc.scenarioId] = ingestChronicleBaseline(sc);
    }
    return init;
  });

  const [offscreenById, setOffscreenById] = useState<Record<string, OffscreenEcologyStore>>(() => {
    const init: Record<string, OffscreenEcologyStore> = {};
    for (const sc of builtinScenarios) {
      init[sc.scenarioId] = createInitialOffscreenStore(sc);
    }
    return init;
  });

  const activeChronicleBundle = useMemo(() => {
    return chronicleById[activeScenario.scenarioId] || ingestChronicleBaseline(activeScenario);
  }, [chronicleById, activeScenario]);

  const activeOffscreenStore = useMemo(() => {
    return offscreenById[activeScenario.scenarioId] || createInitialOffscreenStore(activeScenario);
  }, [offscreenById, activeScenario]);

  const handleUpdateChronicle = (nextStore: WorldChronicleStore) => {
    setChronicleById((prev) => ({
      ...prev,
      [activeScenario.scenarioId]: {
        store: nextStore,
        safeInput: activeChronicleBundle.safeInput,
      },
    }));
  };

  const handleUpdateOffscreen = (nextStore: OffscreenEcologyStore) => {
    setOffscreenById((prev) => ({
      ...prev,
      [activeScenario.scenarioId]: nextStore,
    }));
  };

  const mountImportedBundle = (bundle: CuratorSourceBundle) => {
    const baseline = ingestChronicleBaseline(bundle);
    const offStore = createInitialOffscreenStore(bundle);

    setScenarios((prev) => {
      const filtered = prev.filter((s) => s.scenarioId !== bundle.scenarioId);
      return [bundle, ...filtered];
    });
    setChronicleById((prev) => ({ ...prev, [bundle.scenarioId]: baseline }));
    setOffscreenById((prev) => ({ ...prev, [bundle.scenarioId]: offStore }));
    setActiveScenarioId(bundle.scenarioId);
    setImportRevision((v) => v + 1);
    setTrackMode("chronicle");
  };

  const handleImportTavernJsonlFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError("");
    try {
      const text = await file.text();
      const res = importTavernJsonlForCurator(text, { fileName: file.name });
      if (!res.ok) {
        setImportError(res.error);
        return;
      }
      mountImportedBundle(res.bundle);
    } catch {
      setImportError("读取本地文件失败，请确认选择的是可读的酒馆单聊 .jsonl 文件。");
    } finally {
      if (jsonlInputRef.current) jsonlInputRef.current.value = "";
    }
  };

  const handleImportSnapshotFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError("");
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = importEvalSnapshotForCurator(parsed);
      if (!res.ok) {
        setImportError(res.error);
        return;
      }
      mountImportedBundle(res.bundle);
    } catch {
      setImportError("无法解析 JSON 文件，请确认上传的是标准 NdeEvalSnapshotV1 快照（酒馆单聊请使用「导入酒馆 JSONL」）。");
    } finally {
      if (snapshotInputRef.current) snapshotInputRef.current.value = "";
    }
  };

  return (
    <div className="flex-1 w-full max-w-[1160px] mx-auto px-4 sm:px-8 py-6 sm:py-8 flex flex-col gap-6">
      {/* Top Operational Utility Ribbon: Track Switcher + Scenario Selector + Local Imports */}
      <div
        className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-4"
        style={{ borderColor: t.hairline }}
      >
        {/* Physical Two-Track Switcher */}
        <div className="flex items-center gap-5 sm:gap-6 min-w-0" role="tablist" aria-label="史官双轨模式">
          <button
            type="button"
            role="tab"
            aria-selected={trackMode === "chronicle"}
            onClick={() => setTrackMode("chronicle")}
            className="relative pb-2 inline-flex items-center gap-1.5 sm:gap-2 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            style={{ color: trackMode === "chronicle" ? t.inkPrimary : t.inkMuted }}
          >
            <BookMarked
              className="w-4 h-4"
              style={{ color: trackMode === "chronicle" ? t.accent : t.inkMuted }}
            />
            <span>
              世界绘卷
              <span className="hidden sm:inline">（玩家侧 · 零剧透）</span>
            </span>
            {trackMode === "chronicle" && (
              <span
                className="absolute left-0 right-0 -bottom-[17px] h-[2px]"
                style={{ backgroundColor: t.accent }}
              />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={trackMode === "offscreen"}
            onClick={() => setTrackMode("offscreen")}
            className="relative pb-2 inline-flex items-center gap-1.5 sm:gap-2 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            style={{ color: trackMode === "offscreen" ? t.inkPrimary : t.inkMuted }}
          >
            <Compass
              className="w-4 h-4"
              style={{ color: trackMode === "offscreen" ? t.accent : t.inkMuted }}
            />
            <span>
              场外生态推演
              <span className="hidden sm:inline">（幕后隔离草稿）</span>
            </span>
            {trackMode === "offscreen" && (
              <span
                className="absolute left-0 right-0 -bottom-[17px] h-[2px]"
                style={{ backgroundColor: t.accent }}
              />
            )}
          </button>
        </div>

        {/* Scenario Loader + Local Tavern JSONL & Real NDE Snapshot Import */}
        <div className="flex flex-wrap items-center gap-2 text-xs shrink-0">
          <label htmlFor="curator-scenario-select" className="sr-only">
            选择故事存档
          </label>
          <select
            id="curator-scenario-select"
            value={activeScenario.scenarioId}
            onChange={(e) => {
              setImportError("");
              setActiveScenarioId(e.target.value);
            }}
            className="px-3 py-1.5 rounded-md border text-xs cursor-pointer max-w-[260px]"
            style={{
              backgroundColor: t.inputBg,
              borderColor: t.hairline,
              color: t.inkPrimary,
            }}
          >
            {scenarios.map((sc) => (
              <option key={sc.scenarioId} value={sc.scenarioId}>
                《{sc.title}》 · {sc.genreLabel}
              </option>
            ))}
          </select>

          <input
            ref={jsonlInputRef}
            type="file"
            accept=".jsonl,.txt,application/x-ndjson,text/plain"
            onChange={handleImportTavernJsonlFile}
            className="hidden"
            aria-label="导入本地酒馆单聊 JSONL"
          />
          <button
            type="button"
            onClick={() => jsonlInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
            style={{
              backgroundColor: t.accent,
              color: t.accentTextOnSolid,
            }}
          >
            <FileText className="w-3.5 h-3.5" />
            导入酒馆 JSONL
          </button>

          <input
            ref={snapshotInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportSnapshotFile}
            className="hidden"
            aria-label="导入真实 NDE 快照 JSON"
          />
          <button
            type="button"
            onClick={() => snapshotInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs cursor-pointer whitespace-nowrap shrink-0"
            style={{
              borderColor: t.hairline,
              backgroundColor: t.surfaceSubtle,
              color: t.inkPrimary,
            }}
          >
            <Upload className="w-3.5 h-3.5" style={{ color: t.accent }} />
            导入 NDE 快照
          </button>
        </div>
      </div>

      {importError && (
        <div
          role="alert"
          className="rounded-md border px-3.5 py-2 text-xs"
          style={{ borderColor: t.danger, color: t.danger, backgroundColor: t.surfaceSubtle }}
        >
          {importError}
        </div>
      )}

      {/* Active Track Surface */}
      {trackMode === "chronicle" ? (
        <WorldChroniclePane
          key={`${activeScenario.scenarioId}_${importRevision}`}
          theme={t}
          scenario={activeScenario}
          store={activeChronicleBundle.store}
          safeInput={activeChronicleBundle.safeInput}
          onUpdateStore={handleUpdateChronicle}
        />
      ) : (
        <OffscreenEcologyPane
          key={`${activeScenario.scenarioId}_${importRevision}`}
          theme={t}
          scenario={activeScenario}
          store={activeOffscreenStore}
          onUpdateStore={handleUpdateOffscreen}
        />
      )}
    </div>
  );
}
