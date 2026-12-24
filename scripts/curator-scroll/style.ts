// The reader lives in a shadow tree. Borrow the panel palette without inheriting
// the host's global popup, button, Markdown or input rules.
export const scrollStyle = `
*{box-sizing:border-box}
[hidden]{display:none!important}
dialog{
  --paper:var(--nde5-menu-bg,#17181b);--ink:var(--nde5-ink,#f3f2ee);
  --accent:var(--nde5-accent,#ddd1bc);--quiet:var(--nde5-ink-2,#b6b6ba);
  --wash:var(--nde5-accent-soft,#ddd1bc18);--line:var(--nde5-border,#ffffff23);
  --pad:clamp(16px,4vw,32px);
  position:fixed;inset:0;width:min(660px,100%);height:min(880px,94vh);height:min(880px,94dvh);
  margin:auto;max-width:100%;max-height:100%;border:1px solid var(--line);padding:0;border-radius:18px;
  background:var(--paper);color:var(--ink);box-shadow:0 16px 72px #0006;color-scheme:dark;
  overflow:hidden;overscroll-behavior:contain;text-align:left;letter-spacing:normal;text-shadow:none;
  font:15px/1.6 var(--nde5-font-sans,system-ui,sans-serif);-webkit-text-stroke:0;
}
dialog[data-theme=parchment]{color-scheme:light}
dialog[open]{display:flex;flex-direction:column}
dialog::backdrop{background:rgba(9,11,14,.62)}
button,input{font:inherit;color:inherit;border:0;background:none;min-height:40px;padding:0}
button{cursor:pointer;border-radius:8px}
button:enabled:hover,button:focus-visible{background:var(--wash)}
button:disabled{cursor:default;opacity:.45}
:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
header,.bar,nav{display:flex;gap:8px;align-items:center;padding:0 var(--pad);flex:none}
header{justify-content:space-between;padding-top:14px;padding-bottom:12px}
h2{margin:0;display:flex;align-items:center;gap:10px;font:600 21px var(--nde5-font-serif,serif);letter-spacing:.08em}
svg{color:var(--accent);flex-shrink:0}
#close{font-size:24px;width:40px;color:var(--quiet)}
#query{flex:1;min-width:0;background:var(--nde5-input-bg,#0002);border-radius:8px;padding:0 12px;font-size:16px;border:1px solid var(--line)}
#query::placeholder{color:var(--quiet);opacity:.82}
label{display:flex;align-items:center;gap:4px;font-size:13px;color:var(--quiet)}
#limit{width:4.6em;text-align:center;font:16px var(--nde5-font-mono,monospace);border-bottom:1px solid var(--line);color:var(--accent)}
#status{color:var(--quiet);font-size:13px;margin:10px var(--pad);min-height:1.6em}
#list,#pages{padding:0 var(--pad) calc(24px + env(safe-area-inset-bottom));overflow:auto;overscroll-behavior:contain;
  min-height:0;border-top:1px solid var(--line);overflow-wrap:anywhere}
.row,article{display:block;text-align:left;padding:16px 0;border-bottom:1px solid var(--line);width:100%;border-radius:0}
small,nav{color:var(--quiet);font-size:13px}
small{display:block;letter-spacing:.04em;margin-bottom:6px;font-variant-numeric:tabular-nums}
.user small{color:var(--accent)}
button.row small::after{content:"›";float:right;font:19px/1 system-ui;color:var(--accent)}
.excerpt{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.gap{color:var(--quiet);font-size:14px}
#more{width:100%;margin-top:12px;color:var(--accent)}
nav{padding-bottom:8px}
nav button{padding:0 8px}
#back{margin-right:auto;color:var(--accent)}
article{font-size:16px;line-height:1.95;white-space:pre-wrap;user-select:text}
article.here small{color:var(--accent);font-weight:600}
article.here small::before{content:"";border-left:3px solid var(--accent);margin-right:8px}
mark{color:var(--nde5-accent-on,#111);background:var(--accent);border-radius:3px}
@media(max-width:560px),(max-height:480px){
 dialog{margin:0;width:100%;height:100vh;height:100dvh;border-radius:0;border:0;--pad:16px}
 header{padding-top:calc(8px + env(safe-area-inset-top));padding-bottom:6px}
}
`;
