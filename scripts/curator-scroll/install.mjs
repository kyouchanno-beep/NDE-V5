import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { installCuratorSix } from "../curator-live/install-six.mjs";

// Share one copy of the public-text parser with the private Tick. Rendering
// and the late wand mount both pass through ensureDock. Neither opens a book.
export function installSix(js) {
  let out = installCuratorSix(js, { scroll: true });
  const dock = "const wandMounted = this.ensureWandEntry();";
  out = replaceExactOnce(out, dock, dock + "\n      curatorLiveSix.ensureScroll(this);", "scroll:mount");
  const disposed = "this.uiDisposed = true;";
  out = replaceExactOnce(out, disposed, disposed + "\n      curatorLiveSix.removeScroll(this);", "scroll:cleanup");

  // The user may hide the wand menu. Reuse the panel menu without changing
  // tabs or rerendering an editor that has unsaved text.
  const entry = '<button type="button" class="nde5-menu-item" data-act="open-export">';
  out = replaceExactOnce(out, entry, `<button type="button" class="nde5-menu-item" data-act="open-scroll" aria-haspopup="dialog">
            <span>世界绘卷</span>
          </button>
          ${entry}`, "scroll:menu");
  const action = '} else if (act === "open-export" || act === "copy-export") {';
  return replaceExactOnce(out, action, `} else if (act === "open-scroll") {
            panel.querySelector('[data-act="toggle-menu"]')?.click();
            panel.querySelector('[data-act="toggle-menu"]')?.focus({ preventScroll: true });
            curatorLiveSix.openScroll(this);
          ${action}`, "scroll:open");
}
