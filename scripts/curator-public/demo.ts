// Entirely local sample. Decorative marks are static; none of the projected
// text is interpreted as HTML. This module isn't imported by the host build.
import { cinema } from "./sample";
import { mountReading } from "./view";

document.documentElement.lang = "zh-CN";
document.title = "露台放映会 · 世界绘卷";
document.body.innerHTML = `
<style>
 html{color-scheme:dark;background:#09141e}
 body{margin:0;min-height:100dvh;color:#eeeede;font:15px/1.7 system-ui,sans-serif;
 background:radial-gradient(ellipse at 42% 15%,#15303c,#09141e 82%)}
 main{max-width:680px;margin:auto;padding:clamp(16px,3vw,36px) clamp(12px,3vw,24px) 34px}
 header,nav{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
 header{border-bottom:1px solid #aecedf29;padding:0 4px 13px;color:#b5c7ce;font-size:13px}
 header b{display:flex;align-items:center;gap:9px;letter-spacing:.13em;font:600 18px/1.45 "Noto Serif CJK SC",serif;color:#93d6cc}
 h1{margin:0;font:500 clamp(21px,5vw,28px)/1.5 "Noto Serif CJK SC",serif;color:#f6deaf;letter-spacing:.05em}
 nav{margin:20px 4px 17px}
 nav div{border:1px solid #a4cbd440;background:#0b1d2b;border-radius:24px;padding:3px}
 nav button{font:14px system-ui,sans-serif;cursor:pointer;border:0;border-radius:20px;padding:0 13px;
 min-height:37px;color:#bfd2d8;background:none;touch-action:manipulation}
 nav button[aria-pressed=true]{background:#31535a;color:#fff4dc}
 nav button:focus-visible{outline:2px solid #f7d7a9}
 svg#terrace{position:absolute;width:100%;bottom:-1px;left:0;z-index:-1;pointer-events:none}
 #book .cr-map{--art-space:calc(36cqi + 10px)}
 #book[data-time="early"] .late{display:none}
 #book[data-time="late"] .early{display:none}
 #book[data-time="early"] .cr-map{background:linear-gradient(#243955,#436273 59%,#976e5b)}
 @media(max-width:335px){nav button{padding:0 8px}nav{margin:15px 0}.cr-map .cr-story{font-size:13px}}
</style>
<main>
 <header><b><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.35" aria-hidden="true">
 <path d="M2 5Q7 3 12 6Q17 3 22 5V20Q17 18 12 21Q7 18 2 20Z M12 6V21 M17 4V12L19 10L21 12V5"/></svg>世界绘卷</b>
 <span>离线样稿 · 手写整理</span></header>
 <nav aria-label="同一段故事的两个时点">
   <h1>露台放映会</h1>
   <div><button type="button">开映前</button><button type="button">散场后</button></div>
 </nav>
 <div id="book"></div>
</main>
<svg aria-hidden="true" id="terrace" viewBox="0 0 700 266" xmlns="http://www.w3.org/2000/svg">
 <defs>
   <linearGradient id="haze" x2="0" y2="1"><stop stop-color="#ffbd77" stop-opacity="0"/><stop offset="1" stop-color="#ffbd77" stop-opacity=".45"/></linearGradient>
   <linearGradient id="film" x2=".3" y2="1"><stop stop-color="#fff1c9"/><stop offset="1" stop-color="#daa673"/></linearGradient>
   <radialGradient id="glow"><stop stop-color="#fce09a" stop-opacity=".46"/><stop offset="1" stop-color="#fce09a" stop-opacity="0"/></radialGradient>
   <pattern id="city" width="110" height="57" patternUnits="userSpaceOnUse">
    <path fill="#132938" d="M0 57V32H16V20H32V5H47V26H62V14H91V37H110V57Z"/>
    <path fill="#ffd08e" d="M19 25h4v4h-4zM38 12h5v4h-5zM66 23h3v3h-3zM75 23h3v3h-3zM84 32h4v6h-4zM102 43h4v3h-4z"/>
   </pattern>
   <g id="lamp"><circle r="16" fill="url(#glow)"/><path stroke="#1c2932" stroke-width="3" d="M0-6v5"/><circle r="3.4" fill="#ffe1a2"/></g>
   <g id="chair"><path stroke="#573e33" stroke-width="3" d="M3 10v27M32 11v26"/><path fill="#4e403c" d="M0 0Q18-4 35 0L32 22H3Z"/><path stroke="#a37a52" d="M0 0Q18-4 35 0"/></g>
   <g id="watcher"><circle cy="-11" r="10"/><path d="M-19 27Q-20-1 0-4Q20-2 19 27Z"/></g>
 </defs>
 <rect width="700" height="145" fill="url(#haze)"/>
 <path d="M0 95L40 82L58 85L106 67L179 87L216 68L285 94L403 75L492 93L563 63L595 74L631 58L700 78V182H0Z" fill="#2d4654"/>
 <path d="M0 104L69 99L92 90L127 114L180 92L219 110H454L556 99L583 104L638 84L700 81V158H0Z" fill="#213845"/>
 <rect y="93" width="700" height="52" fill="url(#city)"/>
 <path d="M0 141H700V266H0Z" fill="#122534"/>
 <path d="M0 141H700" stroke="#496666" stroke-width="4"/>
 <path stroke="#14202e" stroke-width="3" d="M44 145V31M654 145V19M209 174V39M491 174V39"/>
 <path stroke="#182331" stroke-width="2" fill="none" d="M-25 7Q9 30 44 31Q107 111 209 42M491 42Q580 120 654 24Q690 39 712 16"/>
 <use href="#lamp" x="12" y="29"/><use href="#lamp" x="64" y="56"/><use href="#lamp" x="92" y="71"/>
 <use href="#lamp" x="131" y="79"/><use href="#lamp" x="164" y="73"/><use href="#lamp" x="192" y="58"/>
 <use href="#lamp" x="509" y="60"/><use href="#lamp" x="542" y="74"/><use href="#lamp" x="576" y="82"/>
 <use href="#lamp" x="610" y="71"/><use href="#lamp" x="638" y="50"/><use href="#lamp" x="679" y="35"/>
 <ellipse cx="350" cy="113" rx="250" ry="121" fill="url(#glow)"/>
 <rect x="209" y="33" width="282" height="139" rx="2" fill="#1c2d32" stroke="#d6aa72"/>
 <rect x="215" y="39" width="270" height="127" fill="url(#film)"/>
 <g class="late">
  <circle cx="316" cy="87" r="24" fill="#fff5ce"/>
  <path d="M215 103L238 91L257 94L291 88L325 101L364 81L405 95L425 89L485 108V166H215Z" fill="#c79767"/>
  <path d="M215 91L267 108L321 105L368 116L403 107L485 98V166H215Z" fill="#8d7158"/>
  <path d="M215 124L287 113L337 124L383 120L465 105L485 95V166H215Z" fill="#514e48"/>
  <path d="M215 142L485 136L485 147L215 150Z" fill="#e7bf8b"/>
  <g stroke="#473d39" stroke-width="2.3" fill="none"><circle cx="333" cy="135" r="10"/><circle cx="365" cy="135" r="10"/><path d="M333 135L341 120H361L347 135H333M347 135L340 117H336H345M365 135L359 114H365"/></g>
  <path fill="#473d39" d="M366 113L460 84L450 117Z" opacity=".22"/>
 </g>
 <g class="early" fill="none" stroke="#93694d"><circle cx="350" cy="102" r="35"/><circle cx="350" cy="102" r="31"/><path d="M215 102H485M350 39V166"/></g>
 <path d="M0 199L700 180V266H0Z" fill="#0c1c28"/>
 <g fill="#091724"><use href="#watcher" x="241" y="197"/><use href="#watcher" x="413" y="195"/><use href="#watcher" x="459" y="195"/>
  <g class="late"><use href="#watcher" x="325" y="199"/><use href="#watcher" x="370" y="195"/><circle cx="381" cy="178" r="5"/></g>
 </g>
 <use href="#chair" x="225" y="204"/><use href="#chair" x="262" y="204"/><use href="#chair" x="307" y="204"/><use href="#chair" x="353" y="204"/><use href="#chair" x="399" y="204"/><use href="#chair" x="444" y="204"/>
 <path fill="#f1cc92" opacity=".12" d="M95 201L215 54V166Z"/>
 <g fill="#071722"><circle cx="62" cy="173" r="17"/><circle cx="99" cy="173" r="17"/><path d="M48 187H102V217H48ZM24 226H137V266H24ZM101 198L117 191V209L101 203Z"/>
 <path d="M572 266V197H632V266ZM551 193H645V198H551ZM586 193V180H594V193ZM601 193V177H609V193Z"/>
 <path d="M0 242L136 232L233 262L435 247L538 220L700 222V266H0Z"/>
 </g>
</svg>`;
const art = document.querySelector<SVGElement>("#terrace")!;
const root = document.getElementById("book")!;
const editions = cinema();
const tabs = document.querySelectorAll<HTMLButtonElement>("nav button");
function open(i: number) {
  tabs.forEach((tab, n) => tab.setAttribute("aria-pressed", String(i === n)));
  root.dataset.time = i ? "late" : "early";
  mountReading(root, editions[i], art);
}
tabs.forEach((tab, i) => tab.onclick = () => open(i));
open(1);
