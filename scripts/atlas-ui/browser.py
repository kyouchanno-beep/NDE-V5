"""Offline, optional. Run from the repository root with the rebuilt v21 atlas JSON."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess

from playwright.sync_api import sync_playwright


def packages(path):
    script = """
      import { readFileSync } from 'node:fs';
      import { deriveAtlasUI } from './scripts/atlas-ui/build.mjs';
      const base = JSON.parse(readFileSync(process.argv[1], 'utf8'));
      console.log(JSON.stringify([base.content, deriveAtlasUI(base).content]));
    """
    result = subprocess.check_output(["node", "--input-type=module", "-e", script, str(path)])
    return json.loads(result)


# Use the real wand, current visible range, data projection, modal and CSS.
# Only inject the synthetic host with its public chat and matching Sync clues.
bootstrap = """
  window.fixture = (rows, theme, through) => {
    const style = document.createElement('style');
    style.textContent = NDE5_CSS;
    document.head.append(style);
    const panel = document.querySelector('#nde5-panel-root');
    panel.dataset.theme = theme;
    const key = 'atlas-demo';
    const chat = rows.map(([, mes]) => ({ mes }));
    const state = {
      chatBindingKey:key, chatSessionId:'test', macro:{ backstageVault:'后台独有' },
      micro: {lastSyncedFloor:rows.length - 1, recentFacts:rows.map(([involvedEntities, mes], floor) => ({
        id:'row-' + floor, floor, swipeId:0, involvedEntities, fact:'场记独有',
        epistemicType:'fact', certainty:'confirmed', source:'sync',
        branchSig:computeBranchSig({chatBindingKey:key, floor, swipeId:0, proseAnchor:normalizeProseForTimelineGuard(mes)}),
      }))},
    };
    const ui = {
      doc:document, getTheme:()=>theme,
      orch:{
        state, apiSettings:{}, resolveLiveChatIdentity:()=>({isReliable:true,bindingKey:key,groupId:''}),
        host:{getSTContext:()=>({ chat })}
      },
    };
    curatorLiveSix.recordAtlas(ui.orch);
    curatorLiveSix.ensureScroll(ui);
    document.querySelector('.mes').setAttribute('mesid',through ?? rows.length - 1);
    window.invalidate = () => state.chatSessionId = 'replaced';
    window.snapshot = () => JSON.stringify([chat, state]);
    window.initial = snapshot();
  };
})();
"""

rows = [
    [["林夏", "圆圆"], "圆圆去电台找林夏，想把海湾的船笛声寄给山里的外婆。"],
    [["林夏", "何叔"], "何叔递给林夏一副耳机。大风在里面呜呜响。"],
    [["林夏", "阿照"], "林夏跟阿照走进盐仓，风声在门外停了。"],
    [["于师傅", "阿照"], "于师傅把盐仓的钥匙交给了阿照。"],
    [["林夏", "白鲟号"], "林夏把话筒伸出窗外。白鲟号在夜里拉响了汽笛。"],
    [["林夏", "于师傅"], "于师傅听完林夏录的船笛，说明早先把漏雨的那块瓦换了。"],
    [["圆圆", "林夏"], "林夏再见到圆圆时，盒里多了一盘磁带。外婆寄回来的山雨，在播音室里下了好久。"],
    [["青禾", "林夏"], "林夏报完潮汐，青禾从窗外举起一张纸，写着「我也想寄一段」。"],
    [["林夏", "圆圆"], "林夏从门上揭下旧值班表，圆圆把新表贴上去。周日夜里那一格，第一次填上了圆圆的名字。"],
]


def inspect(browser, script, sample, theme="slate", size=(960, 840), through=None):
    page = browser.new_page(viewport={"width": size[0], "height": size[1]})
    page.route("**/*", lambda route: route.abort())
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("request", lambda request: errors.append("unexpected request"))
    page.set_default_timeout(3500)
    page.set_content("""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
        <body style="background:#20252b"><div id="nde5-panel-root" style="display:none!important"></div>
        <div id="chat"><div class="mes" style="height:24px"></div></div><div id="extensionsMenu"></div>
        </body></html>""")
    page.evaluate("window.__NDE_V5_DISABLE_AUTOBOOT__ = true")
    assert script.count("\n})();\n") == 1
    page.add_script_tag(content=script.replace("\n})();\n", "\n" + bootstrap))
    page.evaluate("args=>fixture(...args)", [sample, theme, through])
    page.locator("#nde5-scroll-wand").click()
    assert page.locator("dialog").is_visible(), errors
    return page


def capture(page, name):
    if args.out:
        args.out.mkdir(mode=0o700, exist_ok=True, parents=True)
        page.locator("dialog").screenshot(path=str(args.out / (name + ".png")))


def no_overflow(p):
    assert p.locator("dialog, .body, .chart, .bar").evaluate_all(
        "items=>items.every(el=>el.scrollWidth <= el.clientWidth+1)")
    assert p.evaluate("initial === snapshot()")
    assert not errors, errors


def run(browser):
    old, new = packages(args.bundle)
    for label, size, theme in [
        ("desktop", (1120, 850), "slate"),
        ("phone", (390, 844), "parchment"),
        ("narrow", (320, 630), "obsidian"),
        ("landscape", (704, 370), "velvet"),
    ]:
        if label in ("desktop", "phone"):
            p = inspect(browser, old, rows, theme, size)
            capture(p, label + "-old")
            p.close()
        p = inspect(browser, new, rows, theme, size)
        no_overflow(p)
        capture(p, label)
        # Touch the first track, not its label.
        box = p.locator(".paths").bounding_box()
        p.mouse.click(box["x"] + box["width"] * .5, box["y"] + box["height"] / (2*p.locator(".peer").count()))
        assert p.locator("details").count() == 3
        assert p.locator(".prose").count() == 2
        assert "第一次填上" in p.locator(".stack").inner_text()
        assert "后台独有" not in p.locator("dialog").inner_text()
        no_overflow(p)
        capture(p, label + "-pair")
        p.locator("summary").nth(1).click()
        p.locator(".prose").nth(2).wait_for()
        assert "山雨" in p.locator(".stack").inner_text()
        p.locator(".bar button").first.click()
        assert p.locator(".picker select").input_value() == "林夏"
        p.locator(".tabs button").last.click()
        no_overflow(p)
        assert p.locator("details").count() == len(rows)
        capture(p, label + "-story")
        p.locator(".picker select").select_option("圆圆")
        assert p.locator("details").count() == 3
        p.locator(".order").click()
        p.locator("summary").first.click()
        p.locator(".jumps button").first.click()
        assert p.locator(".chart").is_visible()
        p.keyboard.press("Escape")
        p.locator("#nde5-scroll").wait_for(state="detached")
        assert p.evaluate("initial === snapshot()")
        p.close()
    for sample in [ [([], "大门关上了。")], [(["守门人"], "守门人抬起头。")],
                    [(["林夏", "何叔"], "林夏关门。\n何叔离开。")] ]:
        p = inspect(browser, new, sample)
        assert p.locator(".empty").is_visible()
        assert p.locator(".peer").count() == 0
        p.locator("#close").click()
        p.locator("#nde5-scroll").wait_for(state="detached")
        p.close()
    p = inspect(browser, new, rows + [(["路人", "小店"], "路人关门。\n小店停业。")])
    assert p.locator(".picker select").input_value() == "林夏"
    p.locator("select").select_option("小店")
    assert p.locator(".empty").is_visible()
    p.locator(".bar button").click()
    assert "小店停业" in p.locator(".prose").inner_text()
    p.locator(".tabs button").last.click()
    assert p.locator("details").count() == len(rows) + 1
    first = p.locator("details").first
    assert first.locator("summary .clip").all_text_contents() == ["路人", "路人关门。"]
    first.locator("summary").click()
    first.locator(".prose").last.wait_for()
    assert first.locator(".jumps").all_text_contents() == ["路人", "小店"]
    no_overflow(p)
    p.close()
    # Eight synthetic replies, many short paragraphs. Reversing the order
    # of replies must never reverse text within a reply.
    parts = [["林夏将第" + str(i) + "卷磁带送给圆圆。", "青禾收好信。"] +
             ["林夏记下第" + str(k) + "段声音。" for k in range(30 + (i < 6))] for i in range(8)]
    p = inspect(browser, new, [(["林夏", "圆圆", "青禾"], "\n".join(group)) for group in parts],
                size=(390, 844), theme="parchment")
    p.locator(".tabs button").last.click()
    assert p.locator("details").count() == 8 and p.locator(".prose").count() == 0
    first = p.locator("details").first
    assert first.locator(".when").inner_text() == "32 段"
    first.locator("summary").click()
    first.locator(".prose").last.wait_for()
    assert first.locator(".prose p").all_text_contents() == parts[-1]
    assert first.locator(".jumps").all_text_contents()[:3] == ["林夏圆圆", "青禾", "林夏"]
    capture(p, "phone-group")
    p.locator(".body").evaluate("el=>el.scrollTop=1700")
    assert first.locator(".fold").bounding_box()["y"] >= p.locator(".bar").bounding_box()["y"] + 53
    first.locator(".fold").click()
    p.wait_for_function("() => document.querySelector('#nde5-scroll').shadowRoot.querySelector('.body').scrollTop < 20")
    p.locator("select").select_option("林夏")
    assert p.locator("details").count() == 8
    p.locator(".order").click()
    first.locator("summary").click()
    first.locator(".prose").last.wait_for()
    assert first.locator(".prose p").all_text_contents() == [s for s in parts[0] if "林夏" in s]
    no_overflow(p)
    p.close()
    others = ["长名" + "一" * 22 + str(i) + "人" for i in range(34)]
    sample = [(["站长", name], name + "去见站长。") for name in others]
    p = inspect(browser, new, sample, size=(320, 640))
    no_overflow(p)
    assert p.locator("option").count() == len(others) + 1
    p.locator(".next").click()
    no_overflow(p)
    p.locator("select").select_option(others[-1])
    no_overflow(p)
    p.locator(".peer").first.click()
    no_overflow(p)
    p.locator(".jump").click()
    p.evaluate("invalidate()")
    p.locator("#nde5-scroll").wait_for(state="detached")
    p.close()
    p = inspect(browser, new, rows, through=1)
    assert "白鲟号" not in p.locator("dialog").text_content()
    p.locator(".tabs button").last.click()
    assert p.locator("details").count() == 2
    no_overflow(p)
    p.close()
    print("PASS · four NDE themes, map, pairs, timeline, sparse / dense, prefix, teardown, no writes or network")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("bundle", type=Path)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which("chromium"), headless=True)
        run(browser)
        browser.close()
