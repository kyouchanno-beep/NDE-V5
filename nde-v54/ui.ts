import { NdeV5PanelUI as SharedPanel } from "../nde-v5/ui";
import { historyAttribution } from "./ledger";
import { requestStatus } from "./report";
import { inscriptionOrigin } from "./history";
import type { Session } from "./atlas";
import type { NdeV5Orchestrator } from "./orchestrator";
import { embedded, ensureScroll, openScroll, removeScroll } from "./reader";

// The frozen panel's rendering hooks are TypeScript-private methods. Limit
// this compatibility boundary to the two mount points, the theme getter and
// the existing controller. No instance methods or prototypes are reassigned.
interface Panel extends Omit<SharedPanel, "destroy" | "render"> {
  readonly orch: NdeV5Orchestrator;
  readonly doc: Document;
  getTheme: SharedPanel["getTheme"];
  ensureWandEntry(...args: Parameters<SharedPanel["ensureWandEntry"]>): ReturnType<SharedPanel["ensureWandEntry"]>;
  bindActionButtons(...args: Parameters<SharedPanel["bindActionButtons"]>): ReturnType<SharedPanel["bindActionButtons"]>;
  destroy(): void;
  render(): void;
}
const PanelBase = SharedPanel as unknown as new (orch: NdeV5Orchestrator, doc: Document) => Panel;

type Reader = { doc: Document; orch: Session; getTheme(): string };
const readers = new WeakMap<Panel, Reader>();

// The shared constructor renders immediately. Keep identity stable during
// that render and for the lifetime of the wand, dialog and panel.
function readerFor(ui: Panel) {
  let reader = readers.get(ui);
  if (!reader) {
    reader = { doc: ui.doc, orch: ui.orch.session, getTheme: () => ui.getTheme() };
    readers.set(ui, reader);
  }
  return reader;
}

export class NdeV5PanelUI extends PanelBase {
  override get hasAtlasTab(): boolean { return embedded; }

  override render(): void {
    if (this.orch.isDisposed) return;
    // Store scroll position while the pane still has layout. Hidden scroll
    // containers report zero even if the user was halfway down a chapter.
    const reading = embedded && this.orch.uiConfig.panelOpen && this.orch.uiConfig.activeTab === "atlas";
    if (embedded && !reading) removeScroll(readerFor(this));
    super.render();
    if (reading) ensureScroll(readerFor(this));
  }

  override ensureWandEntry(): boolean {
    const mounted = super.ensureWandEntry();
    if (!embedded) ensureScroll(readerFor(this));
    return mounted;
  }

  override destroy(): void {
    removeScroll(readerFor(this));
    readers.delete(this);
    super.destroy();
  }

  override bindActionButtons(scope: HTMLElement, panel: HTMLElement): void {
    super.bindActionButtons(scope, panel);
    const anchor = scope.querySelector('.nde5-menu-pop [data-act="open-export"]');
    if (!embedded && anchor && !scope.querySelector('[data-act="open-scroll"]')) {
      const button = this.doc.createElement("button");
      button.type = "button";
      button.className = "nde5-menu-item";
      button.dataset.act = "open-scroll";
      button.setAttribute("aria-haspopup", "dialog");
      const label = this.doc.createElement("span");
      label.textContent = "世界绘卷";
      button.append(label);
      button.onclick = () => {
        panel.querySelector<HTMLButtonElement>('[data-act="toggle-menu"]')?.click();
        panel.querySelector<HTMLButtonElement>('[data-act="toggle-menu"]')?.focus({ preventScroll: true });
        openScroll(readerFor(this));
      };
      anchor.before(button);
    }
    if (scope !== panel) return;

    const telemetry = panel.querySelector(".nde5-telemetry-head");
    if (telemetry) {
      const status = this.doc.createElement("div");
      status.className = "nde5-diag-notice";
      status.style.whiteSpace = "pre-line";
      status.textContent = requestStatus(this.orch.state).join("\n");
      telemetry.before(status);
      const notice = this.doc.createElement("div");
      notice.className = "nde5-diag-notice";
      notice.dataset.curatorReference = "";
      notice.style.cssText = "white-space:pre-line;overflow-wrap:anywhere;max-height:8em;overflow:auto";
      notice.textContent = this.orch.historyReceipt();
      telemetry.before(notice);
    }

    // The last two-column grid before a ledger contains the eight most
    // recent facts and improvisations. Never parse or rewrite a story row.
    const milestones = panel.querySelector(".nde5-board-grid + section.nde5-board-section");
    const grid = milestones?.previousElementSibling;
    if (!milestones || !grid) return;
    const { macro, micro } = this.orch.state;
    const facts = micro.recentFacts.slice(-8).reverse();
    grid.querySelectorAll(".nde5-board-cell:first-child .nde5-ledger-row").forEach((row, i) => {
      const body = row.querySelector(".nde5-ledger-body");
      if (!body || !facts[i]) return;
      const badge = row.querySelector(".nde5-tag-inline") ?? this.doc.createElement("span");
      badge.className = "nde5-tag-inline";
      badge.setAttribute("style", "margin-right:4px;");
      badge.textContent = [historyAttribution(facts[i]), badge.textContent].filter(Boolean).join("·");
      body.before(badge);
    });

    const title = milestones.querySelector(".nde5-section-title");
    if (title) title.textContent = "历卷记载";
    if (!macro.coldMilestones.length) {
      const empty = milestones.querySelector(":scope > .nde5-muted");
      if (empty) empty.textContent = "这里会保留编剧记录的转折与换卷时的上卷主调。";
    }
    milestones.querySelectorAll('[data-del-board-col="coldMilestones"]').forEach((button, i) => {
      const m = macro.coldMilestones[i];
      const label = button.parentElement?.querySelector(".nde5-kicker");
      if (label && m && m.id === button.getAttribute("data-del-board-id")) {
        label.textContent = `第 ${m.volume} 卷 · F${m.floor} 录入 · ${inscriptionOrigin(m)}`;
      }
    });
    const trace = macro.sparks.find(s => s.status === "available" && s.sourceType === "trace");
    if (trace?.shownCount) {
      const label = panel.querySelector('.nde5-ledger-row [data-del-board-col="sparks"]')
        ?.parentElement?.querySelector(".nde5-tag-inline");
      if (label) label.textContent = `已登台 ${trace.shownCount} 次`;
    }
  }
}
