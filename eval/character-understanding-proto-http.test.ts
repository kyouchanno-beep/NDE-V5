import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { createApp } from "../server";
import { BATCH0_USES_ARCHIVE } from "./batch0-datasets.ts";
import { R04_REAL_BRAIN_ARCHIVE_PATH } from "./character-understanding-proto.ts";

test("CU-PROTO-10: Express HTTP routes (/api/eval/cu-proto/*) serve sources, prompt diff, offline replay, auditable coexistence branch preview, and reject invalid payloads with 400", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "nde-cu-http-"));
  const app = await createApp({ disableVite: true, rootDir: tmp });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    const hasArchive = BATCH0_USES_ARCHIVE && existsSync(R04_REAL_BRAIN_ARCHIVE_PATH);
    if (hasArchive) {
      const archive = join(tmp, R04_REAL_BRAIN_ARCHIVE_PATH);
      mkdirSync(dirname(archive), { recursive: true });
      copyFileSync(R04_REAL_BRAIN_ARCHIVE_PATH, archive);
    }
    const srcRes = await fetch(`${base}/api/eval/cu-proto/sources`);
    assert.equal(srcRes.status, 200);
    const srcJson = (await srcRes.json()) as {
      ok: boolean;
      sources: Array<{ sourceId: string; originAuthenticity: string }>;
    };
    assert.equal(srcJson.ok, true);
    assert.ok(srcJson.sources.some(
      (s) => s.sourceId === "BRAIN-02" && s.originAuthenticity === "reconstructed_experiment"
    ));
    if (hasArchive) {
      assert.ok(
        srcJson.sources.some(
          (s) =>
            s.sourceId === "R04-EXP2-P1A" &&
            s.originAuthenticity === "exact_r04_f100_input_current_sys"
        )
      );
    } else {
      assert.ok(!srcJson.sources.some((s) => s.sourceId === "R04-EXP2-P1A"));
      const missing = await fetch(`${base}/api/eval/cu-proto/offline-replay`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sourceKind: "r04_real_archive", sourceId: "R04-EXP2-P1A" }),
      });
      assert.equal(missing.status, 400);
    }

    const badRes = await fetch(`${base}/api/eval/cu-proto/prompt-diff`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceKind: "invalid_kind", sourceId: "BRAIN-02" }),
    });
    assert.equal(badRes.status, 400);

    const replayRes = await fetch(`${base}/api/eval/cu-proto/offline-replay`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceKind: "builtin_daily", sourceId: "BRAIN-02" }),
    });
    assert.equal(replayRes.status, 200);
    const replayJson = (await replayRes.json()) as {
      ok: boolean;
      record: { runId: string; commitStatus: string };
    };
    assert.equal(replayJson.ok, true);
    assert.equal(replayJson.record.commitStatus, "committed");

    const branchRes = await fetch(
      `${base}/api/eval/cu-proto/runs/${encodeURIComponent(replayJson.record.runId)}/preview-branch`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          playerInput: "（OOC：换场去港口）",
          staleOnstageDirection: true,
          nonSpoilerGuardPolicy: "coexist_auditable",
        }),
      }
    );
    assert.equal(branchRes.status, 200);
    const branchJson = (await branchRes.json()) as {
      ok: boolean;
      comparison: {
        nonSpoilerGuardDisposition: string;
        inputConductionScope: { automaticConductionActive: boolean };
        decisions: Array<{ projected: boolean }>;
      };
    };
    assert.equal(branchJson.ok, true);
    assert.equal(branchJson.comparison.nonSpoilerGuardDisposition, "coexist_auditable_kept");
    assert.equal(branchJson.comparison.inputConductionScope.automaticConductionActive, true);
    assert.equal(
      branchJson.comparison.decisions.filter((d) => d.projected).length,
      0
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(tmp, { recursive: true, force: true });
  }
});
