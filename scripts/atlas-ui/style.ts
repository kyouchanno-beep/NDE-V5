// The existing reader isolates this CSS inside its own shadow root.
export const style = `
dialog {
  --pad:clamp(16px,4vw,30px);
  --fine:var(--nde5-hairline,var(--line));
  --dim:var(--nde5-muted,var(--quiet));
  --over:var(--nde5-hover,var(--wash));
  --serif:var(--nde5-font-serif,"Noto Serif CJK SC",serif);
  background:var(--nde5-bg,var(--paper));background-image:var(--nde5-sheen,none);
  box-shadow:var(--nde5-shadow,0 18px 68px #0006);
  border-radius:16px;height:auto;max-height:min(690px,calc(100dvh - 32px));
  width:min(660px,calc(100vw - 24px));font-size:13px;letter-spacing:.01em;
  backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);
}
header {
  gap:12px;min-height:52px;padding:0 16px 0 20px;
  border-bottom:1px solid var(--fine);align-items:center;
}
h2 {
  font:500 13px/1.6 var(--nde5-font-sans,system-ui,sans-serif);
  letter-spacing:.02em;gap:9px;white-space:nowrap;
}
#close{display:grid;place-items:center;width:36px;min-height:36px;color:var(--quiet)}
#close svg{color:inherit}
button {display:inline-flex;align-items:center;justify-content:center;gap:8px;touch-action:manipulation}
button:enabled:hover {background:var(--over)}
button:focus-visible,summary:focus-visible,.picker:focus-within {outline:2px solid var(--accent);outline-offset:-2px}
.tabs {display:flex;gap:24px;align-self:stretch}
.tabs button {
  color:var(--quiet);position:relative;padding:0 2px;letter-spacing:.02em;
  border-radius:0;white-space:nowrap;
}
.tabs button:hover {color:var(--ink);background:none}
.tabs button[aria-pressed=true] {color:var(--ink);font-weight:500}
.tabs button[aria-pressed=true]::after {content:"";position:absolute;bottom:-1px;inset-inline:0;border-bottom:2px solid var(--accent)}
.body {--bar-height:60px;min-height:0;overflow:auto;overscroll-behavior:contain;overflow-wrap:anywhere;scroll-padding-top:var(--bar-height)}
.bar {
  padding:0 var(--pad);height:var(--bar-height);justify-content:space-between;
  position:sticky;top:0;background:var(--nde5-menu-bg,var(--paper));
  border-bottom:1px solid var(--fine);gap:8px;z-index:2;
}
.picker {
  position:relative;display:flex;gap:14px;align-items:center;min-height:42px;min-width:0;
  border-radius:7px;color:var(--ink);font-size:15px;font-weight:500;max-width:65%;padding-right:10px;
}
.picker:hover {color:var(--accent)}
.picker select {opacity:0;position:absolute;inset:0;width:100%;height:100%;cursor:pointer;font-size:16px}
.clip{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.link {color:var(--accent);justify-content:flex-start;min-height:42px;padding-inline:8px}
.jump {min-width:0;max-width:61%}
.chevron{display:block;width:7px;height:7px;transform:rotate(-45deg);border:solid currentColor;border-width:0 1.4px 1.4px 0;flex:none}
.chevron.down{transform:rotate(45deg);margin-top:-3px}
.chevron.up{transform:rotate(225deg);margin-bottom:-3px}
.chevron.left{transform:rotate(135deg)}
.chart{
  display:grid;align-items:center;grid-template-columns:min(21%,98px) minmax(0,1fr) 26%;
  padding:40px var(--pad) 24px;
}
.paths{height:100%;position:relative}
.paths svg{width:100%;height:100%;overflow:visible;position:absolute;inset:0;pointer-events:none}
.paths path{
  fill:none;vector-effect:non-scaling-stroke;stroke:var(--quiet);stroke-opacity:.38;stroke-width:1px;
}
.paths .fresh{stroke:var(--accent);stroke-opacity:.78}
.paths .dots {stroke-width:6px;stroke-linecap:round;stroke:var(--quiet);stroke-opacity:1}
.paths .last {stroke:var(--accent);stroke-width:9px}
.axis {position:absolute;left:36%;right:8%;top:-25px;font-size:12px;color:var(--quiet);white-space:nowrap}
.axis span {position:absolute;transform:translateX(-50%)}
.axis span:last-child{left:100%}
.center {
  max-width:100%;width:100%;aspect-ratio:1;min-height:0;
  border:1px solid var(--accent);background:var(--wash);color:var(--accent);
  font:600 17px var(--serif);letter-spacing:.04em;border-radius:50%;
  box-shadow:0 0 0 5px var(--nde5-bg,var(--paper)),0 0 0 6px var(--wash);
  padding:0 5px;
}
.peers{
  display:grid;grid-template-columns:minmax(0,1fr);grid-auto-rows:1fr;
  min-width:0;min-height:170px;
}
.peer {
  position:relative;min-width:0;justify-content:space-between;color:var(--ink);
  font:500 15px var(--serif);padding-left:16px;padding-right:6px;height:100%;min-height:62px;
}
/* Each label also owns the adjacent straight section of its time axis. */
.peer::before{content:"";position:absolute;right:100%;width:145%;top:0;bottom:0}
.peer.fresh,.peer:enabled:hover{color:var(--accent)}
.peer .chevron{color:var(--dim)}
.key {border-top:1px solid var(--fine);display:flex;align-items:center;gap:4px;min-height:56px;
  color:var(--quiet);padding:4px var(--pad);font-size:12px}
.key span:first-child{display:flex;align-items:center;gap:9px;margin-right:auto}
.key span:first-child::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.key button{width:40px}
.stack{padding:8px var(--pad) 24px}
h3{font:600 20px/1.6 var(--serif);letter-spacing:.02em;margin:14px 0 5px}
.hint,.empty{font-size:13px;color:var(--quiet);line-height:1.7;margin:0 0 6px}
.empty{margin:52px var(--pad);text-align:center}
.trail{margin-left:5px}
details{padding-left:20px;position:relative}
details:not(:last-child)::before,details:not(:first-child)::after{
  content:"";position:absolute;left:0;top:28px;bottom:0;border-left:1px solid var(--line)
}
details:not(:first-child)::after{top:0;bottom:auto;height:28px}
summary {cursor:pointer;list-style:none;padding:15px 6px 15px 0;display:grid;grid-template-columns:minmax(0,1fr) auto auto;
  align-items:center;column-gap:12px;font-weight:500;line-height:26px}
summary::-webkit-details-marker{display:none}
summary::before {
  content:"";position:absolute;top:24px;left:-3.5px;width:8px;height:8px;background:var(--paper);z-index:1;
  border:1px solid var(--accent);border-radius:50%;box-sizing:border-box;
}
details[open]>summary::before{background:var(--accent)}
summary .when{font-size:12px;font-weight:400;color:var(--quiet)}
summary .chevron{color:var(--quiet)}
details[open]>summary .chevron {transform:rotate(225deg);margin-top:4px}
.excerpt {grid-column:1/-1;color:var(--quiet);margin-top:3px;font:15px/1.8 var(--serif)}
summary:hover{color:var(--accent)}
details[open] .excerpt {display:none}
.fold,.story-row[open] summary .clip{display:none}
.story-row[open] summary{
  position:sticky;top:var(--bar-height);z-index:1;background:var(--paper);
  box-shadow:0 1px var(--fine);margin-bottom:12px;
}
.story-row[open] summary::before{left:-23.5px}
.story-row[open] .fold{display:block;color:var(--accent)}
.story-row .prose + .prose{border-top:1px solid var(--fine);padding-top:14px}
.prose{padding-bottom:12px}
.prose p{font:16px/1.95 var(--serif);white-space:pre-wrap;user-select:text;margin:0 0 10px}
.jumps{display:flex;gap:6px;flex-wrap:wrap}
.jumps .link{max-width:100%;text-align:left}
@media(max-width:560px),(max-height:480px){
  dialog{width:100%;border:0;border-radius:0;height:100dvh;max-height:100dvh;margin:0}
  header{flex-wrap:wrap;gap:0;min-height:0;padding:env(safe-area-inset-top) 0 0 0}
  h2{padding-left:16px;height:49px}
  #close{margin-right:10px}
  .tabs{order:1;gap:0;width:100%;border-top:1px solid var(--fine)}
  .tabs button{flex:1;min-height:44px}
  .chart{padding-top:50px;padding-bottom:32px}
  .center{font-size:15px}
  .peer{padding-left:9px;font-size:14px;gap:6px;min-height:64px}
  .peers{min-height:210px}
  .body{--bar-height:54px;padding-bottom:env(safe-area-inset-bottom)}
}
`;
