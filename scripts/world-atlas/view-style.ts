// Only the night sky uses a fixed palette. Controls and paper follow the host.
export const atlasStyle = `
.wa {
  --serif:var(--nde5-font-serif,"Noto Serif CJK SC","Songti SC",serif);
  --aqua:#acdcd6;--gold:#ffd28c;
  max-width:590px;margin:auto;container-type:inline-size;
  font:15px/1.65 var(--nde5-font-sans,system-ui,sans-serif);color:var(--ink);
  overflow-wrap:anywhere;text-align:left;
}
.wa *{box-sizing:border-box}
.wa button,.wa select {
  color:inherit;background:none;font:inherit;cursor:pointer;border:0;margin:0;
  padding:0;min-height:40px;touch-action:manipulation;text-shadow:none
}
.wa :focus-visible{outline:2px solid currentColor;outline-offset:-2px}
.wa button:hover{background:transparent}
.wa-sticky{position:sticky;top:0;z-index:2;background:var(--paper);gap:5px;justify-content:flex-start}
.wa-sticky button{min-width:0;max-width:31%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wa-sticky button:first-child{margin-right:auto;flex-shrink:0;max-width:none}
.wa-bar,.wa-key,.wa-links{display:flex;align-items:center;gap:10px}
.wa-bar{min-height:46px;color:var(--quiet);font-size:14px;margin-bottom:8px;justify-content:space-between}
.wa-bar select{
  flex:1;min-width:0;font:600 17px var(--serif);color:var(--ink);background:var(--paper);
  border-bottom:1px solid var(--line);border-radius:0;padding:0 6px;text-overflow:ellipsis
}
.wa-bar option{background:var(--paper);color:var(--ink)}
.wa button.wa-turn{font:22px/1 system-ui;width:36px;color:var(--accent)}
.wa-sky{
  position:relative;isolation:isolate;overflow:hidden;border-radius:16px;
  background:radial-gradient(ellipse at 58% 46%,#1e4956,transparent 56%),
             radial-gradient(ellipse at 15% 90%,#244450,transparent 65%),
             linear-gradient(152deg,#0b1b32,#123237 82%,#15333d);
  height:clamp(342px,116cqi,520px);
  box-shadow:inset 0 0 0 1px #b1ddd524,inset 0 0 15cqi #020b1866;
}
.wa-sky::before,.wa-sky::after {
  position:absolute;content:"";inset:0;pointer-events:none;
  background:radial-gradient(2px 2px at 16% 69%,#ffd894,transparent),
             radial-gradient(1.6px 1.6px at 94% 28%,#ffe0a4,transparent),
             radial-gradient(1.2px 1.2px at 13% 11%,#ffedbf,transparent) 0 0/131px 107px,
             radial-gradient(1px 1px at 88% 65%,#c8e2e8b0,transparent) 0 0/57px 69px,
             radial-gradient(.9px .9px at 56% 72%,#dfebea88,transparent) 0 0/29px 43px;
}
.wa-sky::after {
  inset:12% 9% 20% 7%;border:1px dashed #95bfb41f;border-radius:50%;
  background:none;box-shadow:0 0 0 3cqi #0000,0 0 0 calc(3cqi + 1px) #8ca8be09;
}
.wa-sky svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.wa-sky path{fill:none;stroke:var(--aqua);stroke-opacity:.65;stroke-width:1;vector-effect:non-scaling-stroke}
.wa-sky path.wa-new{stroke:var(--gold);stroke-opacity:.95;stroke-width:1.5}
.wa-sky path.wa-far{fill:#0d1f2e66;stroke:#78a5ab22}
.wa-sky path.wa-near{fill:#081d28bb;stroke:none}
.wa-sky button{
  position:absolute;transform:translate(-50%,-50%);z-index:1;display:grid;place-items:center;
  color:var(--aqua);border-radius:50%;font-family:var(--serif);width:44px;height:44px
}
.wa .wa-pin {width:clamp(40px,12.5cqi,62px);height:auto;aspect-ratio:1}
.wa .wa-center{width:clamp(48px,15cqi,76px);color:#f0ddb1}
.wa-seal{
  display:grid;place-items:center;width:100%;height:100%;border-radius:50%;
  font-size:clamp(18px,5.8cqi,28px);border:1px solid currentColor;
  background:radial-gradient(ellipse at 45% 28%,#2b5963,#132d3c 88%);
  box-shadow:0 0 0 3px #0a1e32a1,0 0 0 4px #b0d3ce88,0 3px 20px #0005;
}
.wa-pin:not(.wa-center) .wa-seal {
  color:hsl(var(--tint) 56% 83%);
  background:radial-gradient(ellipse at 45% 28%,hsl(var(--tint) 36% 32%),#132434 92%)
}
.wa-center .wa-seal {
  background:radial-gradient(ellipse at 45% 28%,#96693d,#4a372c);
  box-shadow:0 0 0 4px #382d28,0 0 0 5px #f9d4929e,0 0 40px #dba95578;
}
.wa-seal::after{
  position:absolute;inset:8%;content:"";border:1px dotted currentColor;opacity:.5;border-radius:inherit
}
.wa-name{
  font-size:clamp(13.5px,4.3cqi,17px);position:absolute;top:calc(100% + 7px);
  color:#f0f1ec;max-width:25cqi;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  text-shadow:0 0 4px #091b2a,0 1px 5px #07192b
}
.wa-north .wa-name{bottom:calc(100% + 7px);top:auto}
.wa-center .wa-name{color:var(--gold);font-weight:600}
.wa-sky button.wa-gem{width:38px;height:38px;min-height:38px}
.wa-gem::after{
  content:"";width:10px;height:10px;transform:rotate(45deg);background:#214251;
  border:1px solid currentColor;box-shadow:0 0 0 3px #123143
}
.wa .wa-gem.wa-new{color:var(--gold)}
.wa-gem.wa-new::after{background:currentColor;box-shadow:0 0 0 3px #4e4438,0 0 0 4px currentColor,0 0 16px #ffc462}
.wa-sky button:is(:hover,:focus-visible){background:transparent;color:#fff;filter:brightness(1.22)}
.wa-key{color:var(--quiet);font-size:13px;justify-content:center;flex-wrap:wrap;gap:4px 16px;margin:14px 0}
.wa-key .wa-new{color:var(--accent)}
.wa h3{font:600 22px var(--serif);margin:10px 0}
.wa .wa-note{font-size:13px;color:var(--quiet);margin:8px 0 20px}
.wa-stream{margin:0 6px 20px;border-left:1px solid var(--line);font:17px/1.9 var(--serif)}
.wa-stream section{position:relative;padding:0 0 20px 20px;user-select:text}
.wa-stream section::before{
  position:absolute;content:"";left:-5px;top:8px;width:7px;height:7px;border:1px solid var(--accent);
  background:var(--paper);transform:rotate(45deg)
}
.wa-stream section.wa-recent::before{background:var(--accent)}
.wa-stream small{display:block;color:var(--accent);font:14px/1.8 system-ui}
.wa-stream p{font:inherit;color:inherit;white-space:pre-wrap;margin:8px 0}
.wa .wa-links{flex-wrap:wrap;font:14px system-ui}
.wa .wa-more{font:14px system-ui;margin:0 0 18px 20px}
.wa button.wa-link{color:var(--accent);padding:0 10px;border-radius:8px;background:var(--wash)}
.wa button.wa-link:hover,.wa button.wa-turn:hover{box-shadow:inset 0 0 0 1px currentColor}
`;
