export const readingStyle = `
.cr{--ink:#f3f0e2;--muted:#afc6ce;--jade:#b1e3da;--gold:#f9d59b;--line:#aadad32e;
 --serif:"Noto Serif CJK SC","Songti SC",serif;container-type:inline-size;overflow-wrap:anywhere;
 color:var(--ink);font:15px/1.72 system-ui,sans-serif}
.cr *{box-sizing:border-box}
.cr button,.cr summary{color:inherit;background:none;font:inherit;cursor:pointer;touch-action:manipulation}
.cr summary{list-style:none}.cr summary::-webkit-details-marker{display:none}
.cr :focus-visible{outline:2px solid var(--gold);outline-offset:3px}
.cr button{min-height:42px;max-width:100%;margin:0;padding:0 8px;border:0}
.cr button:hover,.cr summary:hover{filter:brightness(1.22)}
.cr-map{padding:30px 6% var(--art-space,35px);border-radius:22px;border:1px solid var(--line);
 position:relative;overflow:hidden;text-align:center;isolation:isolate;
 background:radial-gradient(ellipse at 50% 45%,#2a555d66,transparent 70%),linear-gradient(#0b1c32,#224454 60%,#70514a)}
.cr-map::before{content:"";position:absolute;inset:0;z-index:-1;
 background:radial-gradient(1px 1px at 52% 11%,#fff3c9,transparent) 0 0/45px 71px,
 radial-gradient(1.4px 1.4px at 15% 76%,#ffdc87,transparent) 0 0/129px 107px,
 radial-gradient(1px 1px at 4% 38%,#c0ebef,transparent) 0 0/71px 135px}
.cr button.cr-person{position:relative;color:var(--jade);font:600 clamp(16px,4.6cqi,20px)/1.45 var(--serif);
 min-width:70px;min-height:48px;padding:5px 16px;border-radius:50px;
 background:linear-gradient(135deg,#2d5a63,#193747);border:1px solid #83c3beac;
 box-shadow:0 0 0 4px #0e263bbe,0 0 0 5px #88c0bc66,0 0 26px #75b9b621}
.cr-map>button.cr-person{font-size:clamp(20px,5cqi,24px);min-height:56px;min-width:94px;color:#ffdfa7;
 padding-inline:22px;border-color:#ecc680;background:linear-gradient(135deg,#77543b,#412e2b);
 box-shadow:0 0 0 4px #162536,0 0 0 5px #d9b974b3,0 0 52px #ffa55652}
.cr-branches{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:26px 10px;position:relative;margin-top:29px}
.cr-branch{position:relative;display:flex;flex-direction:column;align-items:center}
.cr-branch:only-child{grid-column:1/-1}
.cr-map>.cr-person+.cr-branches::before{content:"";position:absolute;left:50%;height:24px;top:-24px;border-left:1px solid #ecd69cbb}
.cr-map>.cr-person+.cr-branches .cr-branch:nth-child(-n+2)::before{position:absolute;top:0;left:50%;width:calc(50% + 5px);
 height:25px;border-left:1px solid #cbdcc284;border-top:1px solid #ecd69cbb;content:"";border-radius:20px 0 0}
.cr-map>.cr-person+.cr-branches .cr-branch:nth-child(2)::before{transform:scaleX(-1);left:-5px}
.cr-map>.cr-person+.cr-branches .cr-branch:only-child::before{border-radius:0;border-top:none;width:0}
.cr button.cr-story{position:relative;display:block;color:var(--gold);font:600 clamp(14px,4cqi,18px)/1.55 var(--serif);
 background:#102539ed;border-radius:10px;padding:8px clamp(6px,2cqi,16px);border:1px solid #f5d39938}
.cr-branch>.cr-story{margin-top:22px}
.cr-story::before{content:"";display:inline-block;width:7px;height:7px;border:1px solid currentColor;
 transform:rotate(45deg);margin:0 9px 2px 0}
.cr-cast{display:flex;gap:16px;flex-wrap:wrap;justify-content:center}
.cr-branch .cr-cast{margin-top:28px}
.cr-branch .cr-cast::before{content:"";position:absolute;left:50%;height:23px;transform:translateY(-28px);border-left:1px solid #b4d6c69a}
.cr-note{text-align:center;color:var(--muted);font-size:13px;margin:16px 0 6px}
.cr-echo{max-width:520px;margin:12px auto 0;border-top:1px solid var(--line);text-align:left}
.cr-echo>summary{padding:13px 5px;color:var(--gold);font:600 16px/1.7 var(--serif);letter-spacing:.13em}
.cr-echo>summary::before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;margin:0 13px 3px 2px;
 background:var(--gold);box-shadow:0 0 0 4px #fcd78c14,0 0 15px #ffc769a6}
.cr-echo>summary::after{content:"展开";float:right;font:13px/2 system-ui;letter-spacing:0}
.cr-echo[open]>summary::after{content:"收起"}
.cr-page{max-width:540px;margin:0 auto;padding:0 clamp(12px,3cqi,20px) 10px}
.cr-page h2{font:600 25px/1.5 var(--serif);margin:12px 0 18px}
.cr button.cr-back{font-size:15px;color:var(--jade);padding-left:0}
.cr button.cr-back:hover{text-decoration:underline}
.cr-page>.cr-cast{justify-content:flex-start;gap:8px 12px;margin-bottom:26px}
.cr-page button.cr-person{min-height:40px;box-shadow:none;min-width:0;font-size:16px;font-weight:400}
.cr-row{border-top:1px solid var(--line);padding:20px 0}
.cr-row p,.cr-entry summary{color:var(--ink);font:17px/1.9 var(--serif);white-space:pre-wrap}
.cr-row p{margin:11px 0 0}
.cr-line{border-left:1px solid #92c2bf56;padding-left:22px;margin-left:5px}
.cr-entry{position:relative;padding-bottom:18px}
.cr-entry small{display:inline-block;color:var(--muted);font:13px/1.9 system-ui;margin-left:5px}
.cr-entry small::after{content:"﹢"}.cr-entry[open] small::after{content:"﹣"}
.cr-entry blockquote{margin:10px 0 0;border-left:2px solid var(--line);padding:5px 0 5px 14px;font-size:15px;
 line-height:1.8;white-space:pre-wrap;color:#b6d1d4}
.cr-line .cr-entry::before{content:"";position:absolute;top:12px;left:-27px;transform:rotate(45deg);border:1px solid var(--jade);
 background:#122735;width:7px;height:7px}
.cr-line .cr-entry:last-child::before{background:var(--gold);border-color:var(--gold)}
`;
