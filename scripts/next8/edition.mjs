// Apply an ordinary, reviewable git diff to disposable source copies.
// The compiler still resolves the original imports, with no JS or runtime
// prompt rewriting. The working tree and all other editions are untouched.
import {execFileSync} from 'node:child_process';
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

export function next8() {
  const files = new Map();
  const dir = mkdtempSync(join(tmpdir(), 'nde-next8-'));
  try {
    mkdirSync(join(dir, 'nde-v54'));
    for (const name of ['prompts', 'focus', 'llm']) {
      const path = 'nde-v54/' + name + '.ts';
      const orig = fileURLToPath(new URL('../../' + path, import.meta.url));
      copyFileSync(orig, join(dir, path));
      files.set(orig, path);
    }
    execFileSync('git', ['apply', '--no-index', '--whitespace=error', '-'], {
      cwd: dir, input: readFileSync(new URL('./brain.patch', import.meta.url)),
    });
    for (const [orig, file] of files) files.set(orig, readFileSync(join(dir, file), 'utf8'));
  } finally {
    rmSync(dir, {recursive:true, force:true});
  }
  return {
    name: 'nde-next8-brain',
    setup(es) {
      es.onLoad({filter:/[\\/]nde-v54[\\/](prompts|focus|llm)\.ts$/}, ({path}) => {
        if (files.has(path)) return {contents:files.get(path), loader:'ts'};
      });
    }
  };
}
