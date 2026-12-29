import type { AtlasHooks } from "./atlas";

// Before packaging there is no installed reader. Packaged editions link
// the selected reader and its matching hooks in the same build step.
export const hooks: AtlasHooks = {};
