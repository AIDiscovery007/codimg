#!/usr/bin/env node
// codimg —— 把任意图片逆向成纯代码画面。只依赖 Node ≥ 18；非 PNG 图片解码和网页截图会用到本机的 Chrome / Edge / Chromium
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { loadImage, rasterSVG, savePNG, launch } from './lib/chrome.mjs';
import { compare, lum } from './lib/metrics.mjs';
import { iconSheet, measure, pick, reconcile, flood } from './lib/measure.mjs';
import { drift, shifted } from './lib/drift.mjs';
import { matchFonts } from './lib/font.mjs';
import { tune, parseRule } from './lib/tune.mjs';
import { traceImage, inspect, styleOf, DETAIL } from './lib/pipeline.mjs';
import { render, player, unpack } from './lib/render.mjs';
import { MADE, toHTML, toSVG, toModule, toScene, fromHTML, embed, sameFile, jot } from './lib/out.mjs';
import { clean, film, fit, survey } from './lib/grain.mjs';
import { iconPage, neatSVG, openPage, regrid, sameWidth, share } from './lib/icon.mjs';
import { fitSVG, rounded } from './lib/fit.mjs';
import { follow, onlyColor, runs, scaleOf, series } from './lib/scan.mjs';
import { assignLayers, cuts, outlines, polygons, tint } from './lib/layers.mjs';
import { Sheet, resize, heat } from './lib/sheet.mjs';
import { encodePNG, decodePNG } from './lib/png.mjs';
import { toFeat } from './lib/trace.mjs';

const HELP = `codimg —— 把任意图片逆向成纯代码画面（坐标一律是原图像素，原点在左上角）

看图
  probe <图>                       体检：尺寸、类型、噪声、主色、细节最密处、建议走哪条路线
        --grid g.png [--step 50]   另存坐标网格图；加 --crop x,y,w,h 只画那一块、放大了看，坐标还是整张图的
  pick <图> x,y | x,y,w,h …        取色：一个点，或一块区域的中位色 + 最暗 / 最亮端
  measure <图>                     量界面 / 图表 / 海报：图片区、矩形（圆角、渐变、阴影）、细线、文字行的坐标和颜色；柱状图直接读出每根柱子、刻度线、折线的位置和比例，饼图环图读出圆心、半径、每份的颜色和占比；--json
  scan <图> x=126,202 y=110..545   沿线量位置，准到零点几像素：柱顶、折线经过的点、刻度线。x=126..962/12 是等分成 12 条；--only 6366f1 只看这个颜色；--value 540=0,130=800（两条刻度线的像素=读数）直接折算成数值
  font <截图> x,y,w,h "那一行字" …  认字体：和本机字体 × 字重 × 字号逐个比，给出最像的 CSS 写法；可以一次写好几组「框 文字」；--family "A,B" 只比这几种

复刻
  trace <图> -o out.html           自动描稿：单文件网页（矢量数据 + 自带光栅器），打印还原度
        --detail draft|low|normal|high|max|数字   细节档位，默认 high；数字 = 合并阈值，越小越细
        --focus x,y,w,h[,倍数]      给关键区域（脸、手、文字、机械）加细，可重复写
        --style auto|ink|photo|pixel   默认自动。ink 线稿平涂（硬边，放大最干净）；photo 照片厚涂（软边、原尺寸数值最高）；pixel 逐像素无损
        --png f.png --width 3840   顺便出大图（或 --scale 倍率）
        --svg f.svg                顺便导出 SVG：图形不超过 400 块时写成干净的图元和少量曲线；logo、图标里的线条是真的 stroke，每个数字对着原图校准过（多花几秒到二十秒，--no-fit 不校准）
        --js f.js                  顺便导出可嵌入的 ES 模块
        --max-kb 600               网页不超过 600 KB，在这个前提下越像越好：自动试，约多花一分钟
        --crop x,y,w,h             只描这一块（海报里的插画、网页里的照片、图标合集里的一个）
        --cutout                   去掉四周的纯色底，变成透明（白底的 logo、图标、贴纸）；--cutout-all 连被线条围住的同色部分也镂空（锁环、杯把中间）
        --into 页面.html --at '#art'   把描好的画直接写进这个页面的 #art 容器，仍是单文件，再跑一次就是替换
        --grain [倍数]              原图盖着均匀的胶片颗粒或扫描线，而且要放大、出 4K 或做动态版时才加：只描干净的画，颗粒按原图的强弱、粗细用公式现算。--grain 0.6 淡一些，--grain 0 只去掉不加回去。平时别加，probe 和 trace 认出这种图会提醒
        --closeup                  厚涂、照片要放大看或做动态版时加：细线凑近了还是连着的（原尺寸约低 1 dB；线稿本来就这样，不用加）
        --title 标题  --bg '#14161a'  --max-regions 160000  --no-dechroma
        --no-credit                网页角落不放 made with codimg 那行小字；layers 也能用
  icons <合集图> -o 目录/            一张图里的整套图标 → 每个一个透明底的 SVG：画布一样大、线条是真的 stroke、全套共用一组颜色，外加一张对照总览
        --names home,search,…     文件名，按总览上的编号顺序；--size 96 画布边长；--hollow 8,12 这几个里被线条围住的底色镂空，--cutout-all 全部镂空；单色图标自动镂空，--current 把颜色写成 currentColor
        --grid 24                  换到 24×24 的网格上（前端图标库的惯例），线宽取常见的值；--preview 预览.html 深浅两种底色、各种大小的预览页
  fit <原图> <草稿.svg> -o 成品.svg   手写的 SVG 草稿 → 每个数字自动挪到最贴原图的位置（坐标、半径、线宽、颜色），画法不变，偏了几个像素也拉得回来；--crop x,y,w,h 草稿对应原图的哪一块
  layers <描稿.html> <分层.json> -o scene.html   分层动态版：视差、飘动、流水和车流、微尘；JSON 里写 "look" 再加光影、雾和投影
        --preview 层.png 原图叠轮廓 + 每层抠得对不对，加 --focus x,y,w,h 把那一块放大（可多个）；--check 视角.png 镜头推到四个尽头有没有露馅、哪里在动；--ref 原图 原图视角的还原度
        --png 静帧.png --width 3840 出大图（写了 look 就带光影）
        --into 页面.html --at '#bg' 放进自己的网页当会动的背景；--js 导出模块：mountScene 放动态版，toCanvas 按层取画面

让画活过来
  play                              列出现成的玩法；play <玩法> <图…> -o 成品.html 直接出能玩的网页，play <玩法> --help 看用法
  sounds [词…]                      声音库的目录，给玩法配声音时从里面挑名字

检查（「结果」可以是图片、SVG，也可以是任意 HTML 或网址：自动截图，--browser 强制走真实浏览器）
  diff <原图> <结果>               MAE / PSNR / SSIM / 线条召回 / 透明度，并列出最差的几处、页面整体偏了几像素；-o 存对照图，--tiles N 放大几处，--focus x,y,w,h 另外打分的必看区域（可多个）；--grain 两边都去掉颗粒再比（--grain 描的网页会自动这样比）
  measure <图> <我的.html>         逐项对账：哪个元素偏了几像素、颜色差多少、笔画粗细、缺了什么
  tune <图> <我的.html> 'h1{letter-spacing:0..4px}' …   自动试数：在给定范围里逐个试，挑和原图差得最少的值，打印可以照抄的 CSS（不改文件）
  crop <图> [<图> …] x,y,w,h       同一位置并排放大，-o crop.png，--zoom 倍数；--pixels 看真实像素（对照自己写的页面时默认如此），--smooth 平滑
  shot <html、svg 或网址> -o a.png  出图：--scale 倍率 或 --width 宽度；普通网页另有 --size WxH；--at '#bg' 只截这个容器
  diff、crop、measure 都可以加 --at '#bg'：只看网页里的这个容器（用 --into 放进去的画），自动按原图大小摆好、藏起别的内容、停在原图视角

凡是要给网页截图的命令都接受：--dpr 2（2 倍屏截图）、--mouse x,y（鼠标移到那里，看悬停和视差）、--eval '表达式'（画完后先执行，可以 await）、--wait 毫秒（再等这么久才截）
`;
const argv = process.argv.slice(2),
  cmd = argv[0],
  pos = [],
  opt = {};
// 不带值的开关；带值的参数。写错名字要当场报出来，而不是悄悄忽略
const FLAG = new Set('quiet json no-dechroma closeup browser pixels smooth cutout cutout-all no-fit current no-credit'.split(' '));
const VALUE = new Set(
  (
    'out grid step detail focus crop into at style svg js png scale width dpr title bg max-regions max-mp tiles zoom wait eval mouse preview check ref top tol min family ' +
    'names size hollow value only time max-kb denoise dering crisp flow mu beta sweeps dissolve unify importance q edges slim soft join'
  ).split(' '),
);
const MAYBE = new Set(['grain']); // 后面跟不跟数字都行
/** 用法错误、文件问题：只打印一句人话，不打印堆栈 */
const die = (m) => {
  throw new Error(m);
};
function parse() {
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (!/^--?[a-zA-Z]/.test(a)) {
      pos.push(a);
      continue;
    }
    let [k, v] = a.replace(/^--?/, '').split(/=(.*)/s);
    if (k === 'o') k = 'out';
    if (FLAG.has(k)) v = true;
    else if (MAYBE.has(k)) v ??= /^[\d.]+$/.test(argv[i + 1] ?? '') ? argv[++i] : 1;
    else if (!VALUE.has(k)) die(`不认识的参数 --${k}（codimg --help 看全部参数）`);
    else if (v === undefined) {
      v = argv[++i];
      if (v === undefined) die(`参数 --${k} 缺少值`);
    }
    if (k === 'focus') (opt.focus ||= []).push(v);
    else opt[k] = v;
  }
}
const num = (k, d) => {
  if (opt[k] === undefined) return d;
  const v = +opt[k];
  if (!Number.isFinite(v)) die(`--${k} 需要一个数字，收到「${opt[k]}」`);
  return v;
};
const need = (n, u) => {
    if (pos.length < n) die('用法：codimg ' + u);
  },
  KB = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + ' MB' : n >= 1e4 ? Math.round(n / 1e3) + ' KB' : n + ' 字节'),
  write = (f, d) => {
    fs.mkdirSync(path.dirname(path.resolve(f)), { recursive: true });
    fs.writeFileSync(f, d);
  };
const hex = (c) =>
  '#' +
  c
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');

const isPage = (f) => /^https?:/.test(f) || /\.html?(\?.*)?$/i.test(f);
const isSVG = (f) => /\.svg$/i.test(f);
/** 网址原样返回；本地网页（可带 ?查询串）→ file:// 地址。still：codimg 自己的页面去掉工具条、定格在原图视角，便于对比 */
function pageURL(f, still = false, bare = false) {
  if (/^https?:/.test(f)) return f;
  if (/^file:/.test(f)) f = fileURLToPath(f.replace(/\?.*$/, '')) + (f.match(/\?.*$/)?.[0] || '');
  const i = fs.existsSync(f) ? -1 : f.lastIndexOf('?');
  const [file, query] = i < 0 ? [f, ''] : [f.slice(0, i), f.slice(i)];
  if (!fs.existsSync(file)) die('文件不存在：' + file);
  const own = still && !query && fs.readFileSync(file, 'utf8').includes('id="codimg-art"');
  return pathToFileURL(path.resolve(file)).href + (own ? `?ui=0&freeze=0,0${bare ? '&grain=0' : ''}` : query);
}
/** 取出 trace 网页里的矢量数据；分层动态页要真的跑起来才算数，返回 null 走浏览器 */
function artOf(f) {
  if (opt.browser || !fs.existsSync(f)) return null;
  const html = fs.readFileSync(f, 'utf8');
  return html.includes('id="codimg-spec"') ? null : fromHTML(html);
}
/** 这个网页里的画带不带按公式生成的颗粒 */
const dusty = (f) => isPage(f) && fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes('function codimgGrain(');
/** bare：不要颗粒。任意「结果」→ {w,h,rgba}：图片直接读；SVG 按原图宽度栅格化；codimg 网页用自带光栅器；其他网页用 Chrome 截图 */
async function loadResult(f, { w, h, scale = 1, bare = false } = {}) {
  if (isSVG(f)) return rasterSVG(f, { width: w, scale });
  if (!isPage(f)) {
    if (!fs.existsSync(f)) die('文件不存在：' + f);
    return loadImage(f);
  }
  const data = artOf(f);
  if (data) return render(data, { scale, grain: !bare });
  if (fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes('codimgStage(')) die(`${f} 是玩法做的网页：画四周留着边、还会动，不能这样比。静止时和描稿差多少，做的时候加 --check 检查.png 就会量；和原图比，用描稿的那个网页`); // prettier-ignore
  const url = pageURL(f, true, bare);
  const dpr = num('dpr', 1); // 2 倍屏截图：网页按一半尺寸排版、两倍像素渲染
  const [W, H] = [w || 1280, h || 800].map((v) => Math.round(v / dpr));
  const pg = await launch({ width: W, height: H, dpr: dpr * scale });
  try {
    if (opt.at) {
      // 只看网页里的这一个容器：按原图的大小摆到左上角，其余内容藏起来，这样标题、边距、居中都不影响比对
      const pin =
        'position:fixed;left:0;top:0;right:auto;bottom:auto;margin:0;padding:0;border:0;transform:none;border-radius:0;min-width:0;min-height:0;max-width:none;max-height:none;display:block;z-index:2147483647';
      const css = `body *{visibility:hidden!important}${opt.at}{${pin.replace(/;/g, '!important;')}!important;width:${W}px!important;height:${H}px!important}${opt.at},${opt.at} *{visibility:visible!important}${opt.at}::before,${opt.at}::after{display:none!important}${opt.at}:has(>canvas)>:not(canvas),${opt.at}:has(>canvas)>:not(canvas) *{visibility:hidden!important}`;
      await pg.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `{const s=new CSSStyleSheet();s.replaceSync(${JSON.stringify(css)});document.adoptedStyleSheets=[s]}`,
      });
    }
    await pg.goto(url);
    if (opt.at && !(await pg.eval(`!!document.querySelector(${JSON.stringify(opt.at)})`))) die(`${f} 里没有 ${opt.at}`);
    // 动态背景：停在原图视角、不带光影，才能和原图比
    await settle(pg, opt.eval ?? (opt.at && `void globalThis.codimgShow?.({ look: 0, grain: ${!bare} })`));
    const im = decodePNG(await pg.shot(), true);
    if (pg.logs.length) console.error('网页日志：\n  ' + pg.logs.slice(0, 8).join('\n  '));
    return im;
  } finally {
    await pg.close();
  }
}
/** 等网页画完：字体就绪；若页面用 document.documentElement.dataset.ready 或 window.__ready 报到就等它。然后执行 --eval，再等 --wait 毫秒 */
async function settle(pg, after = opt.eval) {
  await pg.eval(
    `(async()=>{if(document.fonts)await document.fonts.ready;const t=performance.now();const R=()=>{const d=document.documentElement.dataset;return !(window.codimgBusy>0)&&((!('ready'in d)&&!('__ready'in window))||d.ready==='1'||window.__ready===true)};while(!R()&&performance.now()-t<60000)await new Promise(r=>setTimeout(r,50))})()`,
  );
  if (opt.mouse) {
    const [x, y] = opt.mouse.split(',').map(Number);
    if (![x, y].every(Number.isFinite)) die('--mouse 的格式是 x,y');
    await pg.mouse(x, y);
  }
  if (after) {
    const v = await pg.eval(after);
    if (v !== undefined && v !== null) console.log(v);
  }
  await new Promise((r) => setTimeout(r, num('wait', 400)));
}

function palette(im, K = 12) {
  // OKLab k-means，按占比排序
  const n = im.w * im.h,
    st = Math.max(1, Math.floor(n / 40000)),
    R = [],
    G = [],
    B = [];
  for (let i = 0; i < n; i += st)
    if (im.rgba[i * 4 + 3] > 127) {
      R.push(im.rgba[i * 4]);
      G.push(im.rgba[i * 4 + 1]);
      B.push(im.rgba[i * 4 + 2]);
    }
  const F = toFeat(R, G, B),
    m = R.length;
  if (!m) return [];
  let C = [[F[0][0], F[1][0], F[2][0]]];
  const D = new Float32Array(m).fill(1e9);
  while (C.length < K) {
    let b = 0,
      bd = -1;
    const c = C[C.length - 1];
    for (let i = 0; i < m; i++) {
      const d = (F[0][i] - c[0]) ** 2 + (F[1][i] - c[1]) ** 2 + (F[2][i] - c[2]) ** 2;
      if (d < D[i]) D[i] = d;
      if (D[i] > bd) {
        bd = D[i];
        b = i;
      }
    }
    if (bd < 4) break;
    C.push([F[0][b], F[1][b], F[2][b]]);
  }
  let S;
  for (let it = 0; it < 12; it++) {
    S = C.map(() => [0, 0, 0, 0, 0, 0, 0]);
    for (let i = 0; i < m; i++) {
      let b = 0,
        bd = 1e9;
      for (let k = 0; k < C.length; k++) {
        const c = C[k],
          d = (F[0][i] - c[0]) ** 2 + (F[1][i] - c[1]) ** 2 + (F[2][i] - c[2]) ** 2;
        if (d < bd) {
          bd = d;
          b = k;
        }
      }
      const s = S[b];
      s[0]++;
      s[1] += F[0][i];
      s[2] += F[1][i];
      s[3] += F[2][i];
      s[4] += R[i];
      s[5] += G[i];
      s[6] += B[i];
    }
    C = S.map((s, k) => (s[0] ? [s[1] / s[0], s[2] / s[0], s[3] / s[0]] : C[k]));
  }
  return S.filter((s) => s[0])
    .sort((a, b) => b[0] - a[0])
    .map((s) => ({ hex: hex([s[4] / s[0], s[5] / s[0], s[6] / s[0]]), pct: (s[0] / m) * 100 }));
}
const lossy = (f) => /\.(jpe?g|webp|avif|heic)$/i.test(f);

/** 最值得盯着看的区域：把图切块，按边缘能量排序（用于 probe 提示 --focus 候选） */
function busy(im, n = 4) {
  const W = im.w,
    H = im.h,
    Y = lum(im.rgba, W * H, 4),
    s = Math.max(4, Math.round(Math.min(W, H) / 5)),
    out = [];
  for (let y = 0; y + s <= H; y += s >> 1)
    for (let x = 0; x + s <= W; x += s >> 1) {
      let e = 0;
      for (let j = y + 1; j < y + s - 1; j += 2)
        for (let i = x + 1; i < x + s - 1; i += 2) {
          const o = j * W + i;
          e += Math.min(40, Math.abs(Y[o + 1] - Y[o - 1]) + Math.abs(Y[o + W] - Y[o - W]));
        }
      out.push([x, y, e / ((s * s) / 4)]);
    }
  out.sort((a, b) => b[2] - a[2]);
  const r = [];
  for (const q of out) {
    if (r.every((p) => Math.abs(p[0] - q[0]) >= s || Math.abs(p[1] - q[1]) >= s)) r.push(q);
    if (r.length >= n) break;
  }
  return r.map((q) => `${q[0]},${q[1]},${s},${s}`);
}

async function probe() {
  need(1, 'probe <图>');
  const im = await loadImage(pos[0]),
    I = inspect(im),
    mp = (im.w * im.h) / 1e6,
    pal = palette(im);
  const st = styleOf(I, im.w, im.h),
    kind = {
      pixel: `像素画（格子 ${I.grid}px）→ --style pixel，逐像素无损`,
      ink: '线稿 / 平涂 / 赛璐璐 / 界面 → --style ink，收成锐利硬边',
      photo: '照片 / 厚涂 / 颗粒质感 → --style photo，保留软边和纹理',
    }[st];
  const look = I.alpha || st === 'pixel' ? null : survey(im);
  const gritty = look && film(look); // 盖着均匀的胶片颗粒
  // 界面 / 图表：方块彼此对齐，又有不少文字行 → 照着写元素比描稿有用。logo / 图标：整张只有几十个色块
  let page = false;
  let simple = false;
  const m = st === 'ink' ? measure(im) : null;
  // 柱子高矮不一、扇形有三份以上，或者旁边有几行字：是图表，不是图标
  const chart =
    m &&
    ((m.chart && (m.texts.length >= 3 || m.chart.bars.length >= 6) && new Set(m.chart.bars.map((b) => Math.round(b.top))).size > 1) ||
      (m.rings || []).some((r) => r.parts.length > 2 || m.texts.length > 3));
  const icons = !chart && st !== 'pixel' && I.still >= 0.6 && I.tones <= 16 ? iconSheet(im) : [];
  if (chart) page = true;
  else if (m && !icons.length) {
    const box = [
      ...m.rects.filter((r) => r.w * r.h > im.w * im.h * 0.002 && r.w * r.h < im.w * im.h * 0.9),
      ...m.lines.filter((r) => Math.max(r.w, r.h) > im.w * 0.08),
    ];
    const near = (p, q) => Math.abs(p - q) <= 2;
    const lined = box.filter((r) =>
      box.some((t) => t !== r && ((near(r.y, t.y) && near(r.h, t.h) && r.h > 3) || (near(r.x, t.x) && near(r.w, t.w) && r.w > 3))),
    ).length;
    page = lined >= 3 && m.texts.length >= 6 && I.flat > 0.55;
    const big = flood(im.rgba, im.w, im.h, 6).comps.filter((c) => c.n >= 20);
    simple = !page && (I.icon || (big.length <= 60 && big.reduce((s, c) => s + c.n, 0) > im.w * im.h * 0.93));
  }
  const rim = [];
  for (let i = 0; i < im.w * im.h; i++) if (i < im.w || i >= im.w * (im.h - 1) || i % im.w === 0 || i % im.w === im.w - 1) rim.push(i);
  const paper = [0, 1, 2].map((c) => rim.map((i) => im.rgba[i * 4 + c]).sort((a, b) => a - b)[rim.length >> 1]);
  const plain = !I.alpha && rim.filter((i) => paper.every((v, c) => Math.abs(v - im.rgba[i * 4 + c]) <= 14)).length > rim.length * 0.9;
  console.log(
    `${path.basename(pos[0])}\n  尺寸      ${im.w}×${im.h}（${mp.toFixed(2)} MP），${I.alpha ? '带透明' : '不透明（没有透明的地方）'}\n  类型      ${kind}（自动判定，可手动改）\n  颜色数    ${I.colors >= 70000 ? '7 万以上' : I.colors}，完全平坦像素 ${(I.flat * 100).toFixed(0)}%，噪声 σ=${I.noise.toFixed(2)}${gritty ? `\n  颗粒      ${GRAINY(look)}` : ''}\n  主色      ${pal
      .slice(0, 8)
      .map((p) => p.hex + ' ' + p.pct.toFixed(0) + '%')
      .join('  ')}\n  细节最密  ${busy(im).join('   ')}（--focus 候选；人脸、文字请自己看图确认坐标）\n  建议      ${
      icons.length
        ? `像一张图标合集，找到 ${icons.length} 个。别整张描：\n              node codimg.mjs icons "${pos[0]}" -o icons/   （每个图标一个透明底的 SVG，外加一张对照总览）`
        : page
          ? `像界面 / 图表 / 海报：node codimg.mjs measure "${pos[0]}" 拿到每个元素的坐标，再照着写页面（只要画面一样、不需要能改，就用 trace）`
          : simple
            ? `像 logo / 图标：node codimg.mjs trace "${pos[0]}" -o out.html --svg out.svg${plain ? ' --cutout' : ''}（SVG 里是干净的圆、矩形、少量曲线${plain ? '；--cutout 去掉四周的底色，要留着底色就别加' : ''}）`
            : gritty
              ? `node codimg.mjs trace "${pos[0]}" -o out.html   （只看原尺寸，最准）\n            node codimg.mjs trace "${pos[0]}" -o out.html --grain --png out-4k.png --width 3840   （要放大、出 4K 或做动态版）`
              : `node codimg.mjs trace "${pos[0]}" -o out.html${st === 'pixel' || im.w >= 3000 ? '' : ' --png out-4k.png --width 3840'}`
    }`,
  );
  if (mp > 16) console.log('  提示      大于 16 MP，trace 会先缩到 16 MP 以内');
  if (opt.grid) {
    // --crop：只画那一块并放大，坐标还是整张图的
    const part = opt.crop ? cutOut(im, opt.crop) : im;
    const [x0, y0] = opt.crop ? opt.crop.split(',').map(Math.round) : [0, 0];
    const k = Math.min(opt.crop ? 12 : 1.5, 1600 / part.w, opt.crop ? 1400 / part.h : 9),
      w = Math.round(part.w * k),
      h = Math.round(part.h * k),
      S = new Sheet(w, h),
      st = num('step', [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((s) => part.w / s <= 16 && s * k >= 34) || 2000);
    S.blit({ w: part.w, h: part.h, px: part.rgba }, 0, 0, w, h);
    for (let x = Math.ceil(x0 / st) * st; x < x0 + part.w; x += st) {
      S.rect((x - x0) * k, 0, 1, h, [255, 60, 60]);
      S.text(x, (x - x0) * k + 3, 4);
    }
    for (let y = Math.ceil((y0 + 1) / st) * st; y < y0 + part.h; y += st) {
      S.rect(0, (y - y0) * k, w, 1, [255, 60, 60]);
      S.text(y, 3, (y - y0) * k + 3);
    }
    write(opt.grid, encodePNG(S.px, w, h, 3));
    console.log(`  网格图    ${opt.grid}（每格 ${st} 原图像素${opt.crop ? `，只画了 ${opt.crop} 这一块，坐标是整张图的` : ''}${k === 1 ? '' : `；这张图${k > 1 ? '放大' : '缩小'}过，坐标照线旁边的数字读，别量它自己的像素`}）`);
  }
}

/**
 * --max-kb：体积不超过 N KB（1 KB 按 1000 字节算），在这个前提下越像越好。开几个子进程并行试描，逐步逼近上限。
 * 照片先放松曲线：边是软的，看不出来；线稿的硬边经不起放松，先并小块。实测这样同样的体积分数最高
 */
async function squeeze(im) {
  const limit = num('max-kb') * 1000;
  if (limit < 24e3) die('网页自带约 20 KB 的播放代码，--max-kb 至少写 24；简单图形想更小就用 --svg');
  const style = opt.style && opt.style !== 'auto' ? opt.style : styleOf(inspect(im), im.w, im.h);
  const base = DETAIL[opt.detail || 'high'] || num('detail');
  const step = (s) => {
    const photo = style === 'photo';
    const tol = opt.tol ?? (photo ? (s < 1 ? 0.07 * (0.3 / 0.07) ** s : Math.min(0.5, 0.26 + 0.04 * s)) : 0.07 + 0.025 * Math.max(0, s - 1));
    return ['--detail', (base * 2 ** (photo ? Math.max(0, s - 1) : s)).toFixed(3), '--tol', (+tol).toFixed(3)];
  };
  const own = new Set('out into at svg js png scale width title bg json quiet detail tol max-kb'.split(' '));
  const rest = Object.entries(opt).flatMap(([k, v]) =>
    own.has(k) ? [] : v === true ? ['--' + k] : [].concat(v).flatMap((x) => ['--' + k, String(x)]),
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codimg-'));
  const title = opt.title || path.basename(pos[0]).replace(/\.[^.]+$/, '');
  const weigh = (data) => {
    const page = opt.into ? embed(fs.readFileSync(opt.into, 'utf8'), data, opt.at || '#art', { title }) : '';
    return Math.max(Buffer.byteLength(page), opt.out || !opt.into ? Buffer.byteLength(toHTML(data, { title, bg: opt.bg, credit: !opt['no-credit'] })) : 0);
  };
  const tried = [];
  const one = (s) =>
    new Promise((ok, no) => {
      const f = path.join(dir, `${s}.html`);
      const args = [fileURLToPath(import.meta.url), 'trace', pos[0], '-o', f, ...step(s), ...rest, '--json', '--quiet'];
      execFile(process.execPath, args, { maxBuffer: 1e8 }, (e, text, err) => {
        const line = (text || '').split('\n').find((l) => l.startsWith('{'));
        if (!line) return no(e || new Error(err || '子进程没有结果'));
        const data = fromHTML(fs.readFileSync(f, 'utf8'));
        tried.push({ ...JSON.parse(line), s, data, size: weigh(data) });
        fs.rmSync(f);
        ok();
      });
    });
  const wide = im.w * im.h > 3e6 ? 2 : 4; // 大图一个进程要 2 GB 内存
  const run = async (list) => {
    for (let i = 0; i < list.length; i += wide) await Promise.all(list.slice(i, i + wide).map(one));
    tried.sort((p, q) => p.s - q.s);
  };
  const say = (t) => `${KB(t.size)}，${t.psnr.toFixed(1)} dB`;
  try {
    await run([0, 1, 2, 3.5]);
    if (tried[0].size <= limit) {
      console.log(`  默认设置就没有超过 ${num('max-kb')} KB（${say(tried[0])}）。想更像可以再加 --detail max 或 --focus`);
      return tried[0];
    }
    if (tried.at(-1).size > limit && style !== 'pixel') await run([5, 6.5, 8, 10]);
    if (tried.at(-1).size > limit)
      die(
        `压不到 ${num('max-kb')} KB：最粗也要 ${KB(tried.at(-1).size)}。用 --crop 只描主体，或先把图缩小（--max-mp ${((im.w * im.h) / 4e6).toFixed(2)} 是长宽各减半）`,
      );
    for (let i = 0; i < 3; i++) {
      const b = tried.find((t) => t.size <= limit);
      const a = tried[tried.indexOf(b) - 1];
      if (b.size > limit * 0.97 || b.s - a.s < 0.03) break;
      const k = Math.log(a.size / (limit * 0.99)) / Math.log(a.size / b.size); // 体积对档位近似指数，按对数插值
      const at = a.s + Math.max(0.04, Math.min(0.96, k)) * (b.s - a.s);
      const gap = (b.s - a.s) * (i ? 0.05 : 0.09);
      await run([at - gap, at, at + gap].filter((s) => s > a.s && s < b.s));
    }
    const best = tried.find((t) => t.size <= limit);
    console.log(
      `  体积上限 ${num('max-kb')} KB：试了 ${tried.length} 组，选中 ${step(best.s).join(' ')}（${say(best)}）；不限体积是 ${say(tried[0])}`,
    );
    return best;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
async function trace() {
  need(1, 'trace <图> -o out.html');
  const t0 = Date.now(),
    f = pos[0],
    out = opt.out || f.replace(/\.[^.]+$/, '') + '.codimg.html';
  for (const k of ['out', 'svg', 'js', 'png']) if (opt[k] && sameFile(opt[k], f)) die(`${k === 'out' ? '-o' : '--' + k} ${opt[k]} 就是原图，写下去原图就没了，换个名字`);
  let im = await loadImage(f);
  const box = [0, 0, im.w, im.h];
  if (opt.crop) {
    // 只描画面里的一块：海报里的插画、网页里的照片。--focus 仍按整张图的坐标写
    im = cutOut(im, opt.crop);
    box.splice(0, 4, ...opt.crop.split(',').map(Math.round));
  }
  if (opt.into) checkInto();
  const cap = num('max-mp', 16) * 1e6;
  const own = [im.w, im.h];
  let k = 1;
  if (im.w * im.h > cap) {
    k = Math.sqrt(cap / (im.w * im.h));
    im = resize(im, Math.round(im.w * k), Math.round(im.h * k));
    console.log(`原图过大，先缩到 ${im.w}×${im.h}`);
  }
  // 颗粒：先从画面里拿掉，只描干净的画；它的统计规律在描完以后量，画的时候按公式生成回来
  const src = im;
  const look = inspect(im).alpha || opt.style === 'pixel' ? null : survey(im);
  let bare = null;
  if (opt.grain !== undefined) {
    if (!look) console.log('  ⚠ 透明的图和像素画不能用 --grain，按平常的方法描');
    else if (look.level < 1 || !look.flat.length) console.log('  ⚠ 这张图没有颗粒，--grain 没起作用，按平常的方法描');
    else {
      if (look.even < 0.5)
        console.log(
          `  ⚠ 只有 ${Math.round(look.even * 100)}% 的地方像均匀的颗粒，其余更像布纹、头发、笔触这类材质。--grain 会把它们一起抹平，换成随机的颗粒：先用 crop 放大对比，不合适就去掉 --grain`,
        );
      bare = await clean(im, look);
      im = bare.im;
    }
  }
  const d = opt.detail === undefined ? undefined : DETAIL[opt.detail] ? opt.detail : num('detail'),
    focus = (opt.focus || []).map((s) => {
      const a = s.split(',').map(Number);
      if (a.length < 4 || a.some((v) => !Number.isFinite(v))) die('--focus 的格式是 x,y,w,h[,倍数]，单位是原图像素');
      return [(a[0] - box[0]) * k, (a[1] - box[1]) * k, a[2] * k, a[3] * k, ...a.slice(4)];
    });
  const o = {
    detail: d,
    focus,
    style: opt.style,
    dechroma: opt['no-dechroma'] ? false : lossy(f) || undefined,
    maxRegions: num('max-regions'),
    denoise: num('denoise'),
    closeup: opt.closeup || undefined,
    crisp: num('crisp'),
    tol: num('tol'),
    mu: num('mu'),
    beta: num('beta'),
    sweeps: num('sweeps'),
    dissolve: num('dissolve'),
    edges: num('edges'),
    unify: num('unify'),
    dering: num('dering'),
    slim: num('slim'),
    flow: num('flow'),
    soft: num('soft'),
    join: num('join'),
    importance: num('importance'),
    q: num('q'),
    cutout: opt['cutout-all'] ? 'all' : opt.cutout,
    tidy: opt.svg ? true : undefined, // 要 SVG 就是要拿去改：图形越少越干净越好
    log: opt.quiet ? null : (...s) => console.log(' ', ...s),
  };
  for (const k in o) if (o[k] === undefined) delete o[k];
  const r = opt['max-kb'] ? await squeeze(im) : traceImage(im, o),
    one = await render(r.data, { grain: false }),
    bgd = one.rgba,
    ref = im.rgba;
  let A = ref;
  if (r.ground) under(bgd, r.ground);
  else if (inspect(im).alpha) {
    A = new Uint8Array(ref);
    for (const p of [A, bgd])
      for (let i = 0; i < im.w * im.h; i++) {
        const a = p[i * 4 + 3] / 255;
        for (let c = 0; c < 3; c++) p[i * 4 + c] = p[i * 4 + c] * a + 128 * (1 - a);
      }
  }
  if (k < 1) r.data = jot(r.data, { from: own }); // 玩法的 focus 是照原来那么大的图写的
  const m = compare(A, bgd, im.w, im.h),
    title = opt.title || path.basename(f).replace(/\.[^.]+$/, '');
  const L = [];
  let bytes = 0;
  const dust = bare && fit(src, look, bare, bgd);
  const times = num('grain', 1); // 颗粒强弱的倍数；0 = 只去掉，不加回去
  if (dust && times) {
    for (const a of [dust.grain, dust.grain.lines]) if (a) a.amount = a.amount.map((v) => +(v * times).toFixed(1));
    r.data = jot(r.data, { grain: dust.grain });
  }
  if (opt.out || !(opt.into || opt.svg || opt.js || opt.png)) {
    const html = toHTML(r.data, { title, bg: opt.bg, credit: !opt['no-credit'] });
    bytes = Buffer.byteLength(html);
    write(out, html);
    L.push(`${out}（${KB(bytes)}）`);
  }
  if (opt.into) {
    const s = embed(fs.readFileSync(opt.into, 'utf8'), r.data, opt.at || '#art', { title });
    write(opt.into, s);
    bytes ||= Buffer.byteLength(s);
    L.push(`写进了 ${opt.into} 的 ${opt.at || '#art'}（整个文件 ${KB(Buffer.byteLength(s))}，再跑一次会替换）`);
  }
  if (opt.svg) {
    const n = opt['no-fit'] ? { svg: toSVG(r.data, { title }) } : await neatSVG(r, im, { title, alpha: inspect(im).alpha });
    n.shapes ??= (n.svg.match(/<(path|circle|ellipse|rect|polygon)\b/g) || []).length;
    write(opt.svg, n.svg);
    L.push(
      `${opt.svg}（${KB(n.svg.length)}，${n.shapes} 个图形${n.kind === 'stroke' ? `，其中线条 ${n.strokes} 笔，是真的 stroke` : ''}${n.fitted ? '，坐标已对着原图校准' : ''}）`,
    );
  }
  if (opt.js) {
    const s = toModule(r.data, { title });
    write(opt.js, s);
    L.push(`${opt.js}（${KB(s.length)}）`);
  }
  if (opt.png) {
    const s = opt.width ? num('width') / im.w : num('scale', 1),
      b = await render(r.data, { scale: s });
    savePNG(opt.png, b.rgba, b.w, b.h, 4);
    L.push(`${opt.png}（${b.w}×${b.h}）`);
  }
  console.log(
    `✓ ${L.join('  ')}\n  ${r.regions} 块（${r.grads} 块带渐变），${r.points} 个控制点，风格 ${r.style}，用时 ${((Date.now() - t0) / 1000).toFixed(1)}s\n  ${dust ? '画面（两边都不带颗粒）' : '还原度'}：PSNR ${m.psnr.toFixed(1)} dB · SSIM ${m.ssim.toFixed(4)} · 平均色差 ${m.mae.toFixed(2)}/255  ${r.smeared ? '→ 分数只供参考：原图是压过的简单图形，边上的脏东西已经擦掉，对不上的多半是那些。放大看形状对不对就行；想连痕迹一起保留就加 --no-dechroma' : verdict(m)}${r.ground ? `\n  四周的底色 #${r.ground.map((v) => v.toString(16).padStart(2, '0')).join('')} 已去掉，变成透明` : ''}${dust ? `\n  ${times ? tell(dust, times) : '颗粒：去掉了，没有加回去（--grain 0）'}${times && opt.svg ? '\n  ⚠ SVG 里没有颗粒：它放不下按公式现算的东西。要颗粒就用网页、--js 模块或 --png 大图' : ''}` : ''}`,
  );
  if (!opt.json && !opt['no-credit'] && (opt.out || !(opt.into || opt.svg || opt.js || opt.png))) console.log('  网页' + MADE);
  if (!dust && look && film(look) && !opt.json) console.log(`  提示：原图${GRAINY(look)}`);
  if (opt.json)
    console.log(
      JSON.stringify({
        out: opt.out || opt.into || opt.svg || opt.js || opt.png || out,
        regions: r.regions,
        grads: r.grads,
        smeared: r.smeared,
        points: r.points,
        psnr: +m.psnr.toFixed(2),
        ssim: +m.ssim.toFixed(4),
        mae: +m.mae.toFixed(3),
        bytes,
        style: r.style,
        ...(dust && times ? { grain: dust.grain } : {}),
        ...(!dust && look && film(look) ? { hint: '原图' + GRAINY(look) } : {}),
      }),
    );
}
const GRAINY = (s) =>
  `整张盖着均匀的胶片颗粒（强度 ${s.level.toFixed(1)}）。只看原尺寸就照常描；要放大、出 4K 或做动态版，trace 加 --grain，不然颗粒放大后是一地碎块`;
/** 颗粒像不像：原图和结果用同一把尺子量 */
const tell = ({ grain: g, seen, got }, times) =>
  `颗粒（原图 → 结果）：强度 ${seen.level.toFixed(1)} → ${(got.level * times).toFixed(1)}，粗细 ${g.size.map((v) => v.toFixed(1)).join('×')} 像素${g.color ? `，${Math.round(g.color * 100)}% 是彩色的` : ''}${g.lines ? `，有横向扫描线，约 ${g.lines.every.toFixed(1)} 像素一条` : ''}。位置是随机的，不会逐点对上`;
/** 把透明的地方垫上一种颜色 */
function under(px, [r, g, b]) {
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3] / 255;
    px[i] = px[i] * a + r * (1 - a);
    px[i + 1] = px[i + 1] * a + g * (1 - a);
    px[i + 2] = px[i + 2] * a + b * (1 - a);
    px[i + 3] = 255;
  }
}
const verdict = (m, traced = true) =>
  m.psnr >= 38 && m.ssim >= 0.975
    ? '→ 原尺寸下肉眼难辨'
    : m.psnr >= 33 && m.ssim >= 0.94
      ? '→ 很接近；' + (traced ? '想更细可用 --detail max 或给关键区域加 --focus' : '用 measure 原图 你的.html 逐项对账还差在哪')
      : m.psnr >= 27
        ? '→ 有可见差异，先看 diff 对照图里最差的几处'
        : '→ 差异明显，检查是否裁切 / 尺寸 / 颜色不一致';

/** 线条召回：原图里明显的边，在结果同位置 ±1 像素内是否也有边 */
function edgeRecall(A, B, w, h) {
  const g = (Y) => {
      const o = new Float32Array(w * h);
      for (let y = 1; y < h - 1; y++)
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          o[i] = Math.abs(Y[i + 1] - Y[i - 1]) + Math.abs(Y[i + w] - Y[i - w]);
        }
      return o;
    },
    a = g(lum(A, w * h, 4)),
    b = g(lum(B, w * h, 4));
  let hit = 0,
    all = 0;
  for (let y = 2; y < h - 2; y++)
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      if (a[i] < 14 || (a[i] < a[i - 1] * 0.99 && a[i] < a[i + 1] * 0.99)) continue;
      all++;
      let m = 0;
      for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) m = Math.max(m, b[i + v * w + u]);
      if (m >= a[i] * 0.5) hit++;
    }
  return all ? hit / all : 1;
}

/** 有差异的像素聚成的几团（界面类：差异少而集中，直接报出每一团在哪） */
function patches(bad, W, H, cell = 8) {
  const cw = Math.ceil(W / cell);
  const ch = Math.ceil(H / cell);
  const cells = new Array(cw * ch).fill(null);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const v = bad[y * W + x];
      if (!v) continue;
      const i = Math.floor(y / cell) * cw + Math.floor(x / cell);
      const c = (cells[i] ||= { n: 0, max: 0, sum: 0, x0: x, y0: y, x1: x, y1: y });
      c.n++;
      c.sum += v;
      c.max = Math.max(c.max, v);
      c.x0 = Math.min(c.x0, x);
      c.x1 = Math.max(c.x1, x);
      c.y1 = y;
    }
  const out = [];
  for (let i = 0; i < cells.length; i++) {
    if (!cells[i]) continue;
    const g = { n: 0, max: 0, sum: 0, x0: W, y0: H, x1: 0, y1: 0 };
    const todo = [[i, cells[i]]];
    cells[i] = null;
    while (todo.length) {
      const [j, c] = todo.pop();
      g.n += c.n;
      g.sum += c.sum;
      g.max = Math.max(g.max, c.max);
      g.x0 = Math.min(g.x0, c.x0);
      g.x1 = Math.max(g.x1, c.x1);
      g.y0 = Math.min(g.y0, c.y0);
      g.y1 = Math.max(g.y1, c.y1);
      for (const v of [-1, 0, 1])
        for (const u of [-1, 0, 1]) {
          const X = (j % cw) + u;
          const Y = Math.floor(j / cw) + v;
          if (X < 0 || Y < 0 || X >= cw || Y >= ch || !cells[Y * cw + X]) continue;
          todo.push([Y * cw + X, cells[Y * cw + X]]);
          cells[Y * cw + X] = null;
        }
    }
    out.push(g);
  }
  return out.sort((p, q) => q.sum - p.sum);
}

async function diff() {
  need(2, 'diff <原图> <结果> [-o diff.png]');
  let A = await loadResult(pos[0]);
  const dust = opt.grain !== undefined || dusty(pos[1]);
  let B = await loadResult(pos[1], { w: A.w, h: A.h, bare: dust });
  const note = B.w !== A.w || B.h !== A.h ? `（结果 ${B.w}×${B.h} 已缩放到原图尺寸再比）` : '';
  if (Math.abs(B.w / B.h - A.w / A.h) > 0.02) console.log('⚠ 两张图长宽比不同，对比前请先对齐构图');
  B = resize(B, A.w, A.h);
  if (dust) {
    // 颗粒的位置是随机的，逐点比没有意义：两边都去掉颗粒，只比画面；颗粒另外比强弱
    const seen = survey(A);
    const got = dusty(pos[1]) ? survey(resize(await loadResult(pos[1], { w: A.w, h: A.h }), A.w, A.h)) : survey(B);
    A = (await clean(A, seen)).im;
    const left = survey(B);
    if (left.level > Math.max(1, seen.level * 0.3)) B = (await clean(B, left)).im;
    console.log(`两边都去掉颗粒再比画面。颗粒的强度：原图 ${seen.level.toFixed(1)}，结果 ${got.level.toFixed(1)}`);
  }
  const flat = (p) => {
    const o = new Uint8Array(p.length);
    for (let i = 0; i < p.length; i += 4) {
      const a = p[i + 3] / 255;
      for (let c = 0; c < 3; c++) o[i + c] = p[i + c] * a + 128 * (1 - a);
      o[i + 3] = 255;
    }
    return o;
  };
  const N = A.w * A.h;
  const holes = (p) => p.reduce((n, v, i) => n + (i % 4 === 3 && v < 250), 0);
  if (!holes(A.rgba) && holes(B.rgba) > N * 0.01) {
    // 原图不透明、结果是透明底（--cutout）：垫上原图四周的颜色再比
    const rim = [];
    for (let i = 0; i < N; i++) if (i % A.w === 0 || i % A.w === A.w - 1 || i < A.w || i >= N - A.w) rim.push(i);
    const g = [0, 1, 2].map((c) => rim.map((i) => A.rgba[i * 4 + c]).sort((p, q) => p - q)[rim.length >> 1]);
    under(B.rgba, g);
    console.log(`结果是透明底，已垫上原图四周的颜色 #${g.map((v) => v.toString(16).padStart(2, '0')).join('')} 再比`);
  }
  const a = flat(A.rgba);
  const b = flat(B.rgba);
  const m = compare(a, b, A.w, A.h);
  const er = edgeRecall(a, b, A.w, A.h);
  // 逐像素差异；透明度单独算
  const bad = new Uint8Array(N);
  // 原图是有损压缩的、结果是自己写的页面：每个像素本来就差几级，差得明显的才算
  const slack = lossy(pos[0]) && isPage(pos[1]) && !artOf(pos[1]) ? 24 : 3;
  let off = 0; // 差得比 slack 多的像素
  let any = 0;
  let clear = 0;
  let alphaSum = 0;
  let alphaMax = 0;
  for (let i = 0; i < N; i++) {
    let v = 0;
    for (let c = 0; c < 3; c++) v = Math.max(v, Math.abs(a[i * 4 + c] - b[i * 4 + c]));
    const t = Math.abs(A.rgba[i * 4 + 3] - B.rgba[i * 4 + 3]);
    if (A.rgba[i * 4 + 3] < 250) clear++;
    alphaSum += t;
    alphaMax = Math.max(alphaMax, t);
    v = Math.max(v, t);
    if (v) any++;
    if (v > slack) {
      off++;
      bad[i] = v;
    }
  }
  const share = off / N;
  const alphaNote = clear || alphaMax ? `\n  透明度 平均差 ${(alphaSum / N).toFixed(2)}/255，最大差 ${alphaMax}` : '';
  const json = { psnr: +m.psnr.toFixed(2), ssim: +m.ssim.toFixed(4), mae: +m.mae.toFixed(3), edgeRecall: +er.toFixed(4), differing: any };
  if (!any) {
    console.log(`逐像素一致${note}：${A.w}×${A.h}，没有一个像素不同${clear ? '（含透明度）' : ''}`);
    if (opt.json) console.log(JSON.stringify({ ...json, worst: [] }));
    return;
  }
  // 最差的地方：差异集中时按团报；处处都有一点差时按格子找误差与结构损失最大的
  const top = num('tiles', 6);
  const spots = [];
  const local = share < 0.15 && patches(bad, A.w, A.h);
  if (local && off)
    for (const g of local.slice(0, Math.max(top, 20)))
      spots.push({ x: g.x0, y: g.y0, w: g.x1 - g.x0 + 1, h: g.y1 - g.y0 + 1, say: `${g.n} 个像素，最大差 ${g.max}` });
  if (local)
    for (const t of spots) {
      const by = t.w > 3 && t.h > 3 && shifted(drift(A, B, t), slack === 3);
      if (!by) continue;
      const [x, y] = by;
      t.say += `  → 你的${[x && `偏${x > 0 ? '右' : '左'} ${Math.abs(x)}px`, y && `偏${y > 0 ? '下' : '上'} ${Math.abs(y)}px`].filter(Boolean).join('、')}`;
    }
  else {
    const s = Math.max(24, Math.round(Math.min(A.w, A.h) / 8));
    const T = [];
    for (let y = 0; y + s <= A.h; y += s >> 1)
      for (let x = 0; x + s <= A.w; x += s >> 1) {
        let e = 0;
        let q = 0;
        for (let j = y; j < y + s; j++)
          for (let i = x; i < x + s; i++) {
            e += m.err[j * A.w + i];
            q += 1 - m.smap[j * A.w + i];
          }
        T.push([x, y, e / (s * s), q / (s * s)]);
      }
    T.sort((p, q) => q[2] * 0.05 + q[3] - p[2] * 0.05 - p[3]);
    for (const t of T) {
      if (spots.length >= top) break;
      if (spots.every((p) => Math.abs(p.x - t[0]) >= s || Math.abs(p.y - t[1]) >= s))
        spots.push({ x: t[0], y: t[1], w: s, h: s, say: `色差 ${t[2].toFixed(1)}  结构损失 ${t[3].toFixed(3)}` });
    }
  }
  // --focus：不管差得多不多都要看的地方，单独打分，放大图排在最前
  const must = (opt.focus || []).map((v) => {
    const [x, y, w, h] = v.split(',').map(Number);
    if (![x, y, w, h].every(Number.isFinite) || !(w > 0 && h > 0)) die(`--focus 的格式是 x,y,w,h，收到「${v}」`);
    let e = 0;
    let q = 0;
    let n = 0;
    for (let j = Math.max(0, Math.round(y)); j < Math.min(A.h, y + h); j++)
      for (let i = Math.max(0, Math.round(x)); i < Math.min(A.w, x + w); i++) {
        const o = j * A.w + i;
        for (let c = 0; c < 3; c++) e += (a[o * 4 + c] - b[o * 4 + c]) ** 2;
        q += m.smap[o];
        n++;
      }
    if (!n) die(`--focus ${v} 在画面外面`);
    return { x, y, w, h, say: `PSNR ${(10 * Math.log10((65025 * 3 * n) / Math.max(1e-9, e))).toFixed(1)} dB  SSIM ${(q / n).toFixed(4)}` };
  });
  const more = local && local.length > spots.length ? `（共 ${local.length} 处，列出最大的 ${spots.length} 处）` : '';
  console.log(
    `还原度${note}\n  PSNR ${m.psnr.toFixed(2)} dB   SSIM ${m.ssim.toFixed(4)}   平均色差 ${m.mae.toFixed(2)}/255   线条召回 ${(er * 100).toFixed(1)}%   ${local && share < 0.05 && !(m.psnr >= 38 && m.ssim >= 0.975) ? `→ 其他地方都一样，只有下面 ${local.length} 处不同` : verdict(m, !isPage(pos[1]) || !!artOf(pos[1]) || !!opt.browser)}${alphaNote}\n  差 ${slack} 级以上的像素 ${off} 个（${(share * 100).toFixed(share < 0.001 ? 3 : 1)}%）\n  ${local ? '不一致的地方' : '最差区域'}（原图坐标 x,y,w,h）${more}：\n${spots.map((t, i) => `   #${i + 1}  ${t.x},${t.y},${t.w},${t.h}   ${t.say}`).join('\n')}${must.length ? '\n  指定要看的地方：\n' + must.map((t, i) => `   ${String.fromCharCode(65 + i)}   ${t.x},${t.y},${t.w},${t.h}   ${t.say}`).join('\n') : ''}`,
  );
  if (opt.out) {
    // 上排：原图 | 结果 | 误差热图；下排：最差几处放大，每对左原图右结果
    const cw = 520;
    const ch = Math.round((cw * A.h) / A.w);
    const show = [
      ...must.map((t, i) => ({ ...t, tag: String.fromCharCode(65 + i) })),
      ...spots.slice(0, Math.max(0, top - must.length)).map((t, i) => ({ ...t, tag: '#' + (i + 1) })),
    ];
    const ts = Math.floor((cw * 3 + 16 - 2 * 14) / 6) - 2;
    const S = new Sheet(cw * 3 + 32, ch + 24 + Math.ceil(show.length / 3) * (ts + 12));
    const pa = { w: A.w, h: A.h, px: a };
    const pb = { w: A.w, h: A.h, px: b };
    const H = new Uint8Array(N * 4);
    for (let i = 0; i < N; i++) {
      const c = heat(Math.max(m.err[i], bad[i] ? 6 : 0) / 48);
      H.set([c[0], c[1], c[2], 255], i * 4);
    }
    S.blit(pa, 8, 8, cw, ch);
    S.blit(pb, 16 + cw, 8, cw, ch);
    S.blit({ w: A.w, h: A.h, px: H }, 24 + cw * 2, 8, cw, ch);
    show.forEach((t, i) => {
      const k = cw / A.w;
      S.frame(16 + cw + t.x * k, 8 + t.y * k, Math.max(6, t.w * k), Math.max(6, t.h * k), [255, 70, 70], 1);
      S.text(t.tag, 18 + cw + t.x * k, 11 + t.y * k, [255, 255, 255], 2);
      // 取一个正方形窗口：把这一处放在正中，四周留一点
      const s = Math.min(A.w, A.h, Math.max(24, Math.round(Math.max(t.w, t.h) * (local ? 1.25 : 1))));
      const x = Math.max(0, Math.min(A.w - s, Math.round(t.x + t.w / 2 - s / 2)));
      const y = Math.max(0, Math.min(A.h - s, Math.round(t.y + t.h / 2 - s / 2)));
      const X = 8 + (i % 3) * (ts * 2 + 14);
      const Y = ch + 20 + Math.floor(i / 3) * (ts + 12);
      S.blit(pa, X, Y, ts, ts, x, y, s, s, !local);
      S.blit(pb, X + ts + 3, Y, ts, ts, x, y, s, s, !local);
      S.text(t.tag, X + 5, Y + 5);
    });
    write(opt.out, encodePNG(S.px, S.w, S.h, 3));
    console.log(`  对照图 ${opt.out}：上排 原图 | 结果 | 误差热图；下排 ${show.length} 处放大，每对左原图右结果`);
  }
  if (opt.json) console.log(JSON.stringify({ ...json, worst: spots.map((t) => [t.x, t.y, t.w, t.h]) }));
}
async function crop() {
  need(2, 'crop <图> [<图> …] x,y,w,h -o crop.png（坐标是第一张图的像素）');
  const files = pos.slice(0, -1);
  const [x, y, w, h] = pos[pos.length - 1].split(',').map(Number);
  if (![x, y, w, h].every(Number.isFinite) || !(w > 0 && h > 0)) die('最后一个参数是坐标，格式 x,y,w,h');
  const fit = 1600 / files.length / w;
  const z = num('zoom', fit >= 1 ? Math.min(9, Math.floor(fit)) : fit);
  const W = Math.round(w * z);
  const H = Math.round(h * z);
  const cols = Math.max(1, Math.min(files.length, Math.floor(2400 / (W + 6))));
  const S = new Sheet(cols * (W + 6) - 6, Math.ceil(files.length / cols) * (H + 6) - 6);
  // 对照自己写的页面时，要看的是 1 像素的出入：两边都按真实像素放大；描稿看的是线条，两边都平滑
  const hard = opt.pixels || (!opt.smooth && files.some((f) => isPage(f) && !artOf(f)));
  let base = 0; // 第一张图的宽、高：后面各张按同样的比例取景
  let tall = 0;
  for (const [i, f] of files.entries()) {
    const X = (i % cols) * (W + 6);
    const Y = Math.floor(i / cols) * (H + 6);
    const data = isPage(f) ? artOf(f) : null;
    if (data) {
      const own = unpack(data);
      tall ||= own.h;
      base ||= own.w;
      const k = base / own.w;
      const r = await render(data, { scale: z * k, x: x / k, y: y / k, w: w / k, h: h / k });
      S.blit({ w: r.w, h: r.h, px: r.rgba }, X, Y, W, H);
      continue;
    }
    const B = i
      ? await loadResult(f, { w: base, h: tall, scale: !hard && (isSVG(f) || isPage(f)) ? Math.min(4, Math.max(1, z)) : 1 })
      : await loadResult(f);
    base ||= B.w;
    tall ||= B.h;
    const k = B.w / base;
    S.blit({ w: B.w, h: B.h, px: B.rgba }, X, Y, W, H, x * k, y * k, w * k, h * k, !hard);
  }
  const out = opt.out || 'crop.png';
  write(out, encodePNG(S.px, S.w, S.h, 3));
  const names = files.map((f) => path.basename(f));
  console.log(
    `${out}：放大 ${+z.toFixed(2)} 倍${files.length > 1 ? `，${cols > 1 ? '从左到右' : '从上到下'} ${names.join('、')}` : ''}${z < 2 ? '' : hard ? '（真实像素；要平滑加 --smooth）' : '（已平滑；要看真实像素加 --pixels）'}`,
  );
}
async function shot() {
  need(1, 'shot <html、svg 或网址> -o a.png');
  const f = pos[0];
  const out = opt.out || path.basename(f.replace(/\?.*$/, '')).replace(/\.(html?|svg)$/i, '') + '.png';
  const zoom = (own) => (opt.width ? num('width') / own : num('scale', num('dpr', 1)));
  const save = (b) => {
    savePNG(out, b.rgba, b.w, b.h, 4);
    console.log(`${out}（${b.w}×${b.h}）`);
  };
  if (isSVG(f)) return save(await rasterSVG(f, opt.width ? { width: num('width') } : { scale: zoom() }));
  const url = pageURL(f);
  const data = !opt.at && artOf(f);
  if (data) return save(await render(data, { scale: zoom(unpack(data).w) }));
  const [w, h] = (opt.size || '1280x800').split(/[x×]/).map(Number);
  if (!(w > 0 && h > 0)) die('--size 的格式是 宽x高，例如 1280x800');
  const pg = await launch({ width: w, height: h, dpr: opt.at ? num('scale', num('dpr', 1)) : zoom(w) });
  try {
    await pg.goto(url);
    let clip;
    if (opt.at) {
      // 只截这个容器：先滚到它，等它画完，再按它现在的位置裁
      const spot = `(() => { const e = document.querySelector(${JSON.stringify(opt.at)}); if (!e) return null; e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height }; })()`;
      if (!(await pg.eval(spot))) die(`网页里找不到 --at 指定的容器：${opt.at}`);
      await settle(pg);
      clip = await pg.eval(spot);
      if (!(clip.width > 0 && clip.height > 0)) die(`${opt.at} 没有大小（宽或高是 0），截不出来`);
      if (opt.width) clip.scale = num('width') / clip.width / num('dpr', 1);
    } else await settle(pg);
    save(decodePNG(await pg.shot(clip), true));
    if (pg.logs.length) console.log('网页日志：\n  ' + pg.logs.slice(0, 20).join('\n  '));
  } finally {
    await pg.close();
  }
}
/**
 * 分层页里最可能露馅的地方。map 标明每个像素属于哪一层、是不是补出来的底色。
 * 同一层里，补的颜色和旁边原有的颜色接不上，有两种原因：前景的残边混进了这一层，改多边形能好；
 * 或者这一层自己的细线伸到前景后面去了，补不出来，改多边形没用（line = true）。
 * 分辨办法：细线会一直伸到离前景很远的地方，残边只贴着前景
 */
/** 停在原图视角，隔一会儿截一张，比出哪里在动 → { w, h, mask 会动的地方标红, late 第 1.6 秒的画面, list: 每层动了多大面积 } */
async function motion(pg, layers) {
  const grab = async (more) => {
    await pg.eval(`codimgShow(${JSON.stringify({ x: 0, y: 0, look: 0, dust: false, grain: false, ...more })})`);
    return decodePNG(await pg.shot(), true);
  };
  const map = await grab({ t: 0.01, map: true });
  const shots = [];
  for (const t of [0.01, 0.8, 1.6, 2.5]) shots.push(await grab({ t }));
  const { w, h } = map;
  const list = layers.map((l) => ({ name: l.name, n: 0, hit: 0, want: ['sway', 'drift', 'ripple', 'flow'].filter((k) => l[k]).join('、') }));
  const mask = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    let d = 0;
    for (let c = 0; c < 3; c++) {
      const v = shots.map((s) => s.rgba[i * 4 + c]);
      d = Math.max(d, Math.max(...v) - Math.min(...v));
    }
    const l = list[(map.rgba[i * 4] >> 3) - 1];
    if (l) {
      l.n++;
      if (d > 12) l.hit++;
    }
    const k = Math.min(1, d / 24);
    const p = shots[0].rgba;
    const grey = (p[i * 4] * 0.3 + p[i * 4 + 1] * 0.59 + p[i * 4 + 2] * 0.11) * 0.75 + 30;
    mask[i * 4] = grey + (255 - grey) * k * 0.8;
    mask[i * 4 + 1] = grey * (1 - k * 0.7);
    mask[i * 4 + 2] = grey * (1 - k * 0.7);
    mask[i * 4 + 3] = 255;
  }
  return { w, h, mask, late: shots[2].rgba, list: list.map((l) => ({ ...l, part: l.n ? l.hit / l.n : 0 })) };
}

function seams(B, map) {
  const { w, h } = B;
  const id = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) id[i] = map.rgba[i * 4 + 2] > 2 || map.rgba[i * 4] % 8 > 1 ? 0 : map.rgba[i * 4] >> 3;
  const fill = (i) => map.rgba[i * 4 + 1] > 250;
  // 紧挨着别的层的像素带着抗锯齿混色，不算
  const core = (i) => {
    for (let j = -2; j <= 2; j++) for (let k = -2; k <= 2; k++) if (id[i + j * w + k] !== id[i]) return 0;
    return id[i];
  };
  const cell = 24;
  const cw = Math.ceil(w / cell);
  const cost = new Float64Array(cw * Math.ceil(h / cell));
  const sx = new Float64Array(cost.length);
  const sy = new Float64Array(cost.length);
  const who = new Uint8Array(cost.length);
  const thin = new Float64Array(cost.length);
  const far = (i, m) => Math.max(...[0, 1, 2].map((c) => Math.abs(B.rgba[i * 4 + c] - m[c])));
  // 附近一圈、同一层里原有像素的平均色
  const around = (x, y, l) => {
    const m = [0, 0, 0, 0];
    for (let v = -12; v <= 12; v += 3)
      for (let u = -12; u <= 12; u += 3) {
        const i = (y + v) * w + x + u;
        if (x + u < 0 || y + v < 0 || x + u >= w || y + v >= h || id[i] !== l || fill(i)) continue;
        for (let c = 0; c < 3; c++) m[c] += B.rgba[i * 4 + c];
        m[3]++;
      }
    return m[3] ? m.map((v) => v / m[3]) : null;
  };
  const known = new Uint8Array(w * h); // 1 = 残边，2 = 伸得出去的细线
  const reaches = (i) => {
    if (known[i]) return known[i] === 2;
    const l = id[i];
    const open = (p) => {
      const x = p % w;
      const y = (p / w) | 0;
      if (x < 9 || y < 9 || x >= w - 9 || y >= h - 9) return false;
      for (const [u, v] of [[9, 0], [-9, 0], [0, 9], [0, -9], [6, 6], [6, -6], [-6, 6], [-6, -6]]) if (id[p + v * w + u] > l || fill(p + v * w + u)) return false;
      return true;
    }; // prettier-ignore
    const group = [i];
    const got = new Set(group);
    let yes = false;
    const seed = [0, 1, 2].map((c) => B.rgba[i * 4 + c]);
    for (let k = 0; k < group.length && group.length < 900 && !yes; k++) {
      const p = group[k];
      yes = open(p);
      for (const q of [p - 1, p + 1, p - w, p + w, p - w - 1, p - w + 1, p + w - 1, p + w + 1])
        if (q >= 0 && q < w * h && !got.has(q) && id[q] === l && !fill(q) && far(q, seed) < 28) {
          got.add(q);
          group.push(q);
        }
    }
    for (const p of group) known[p] = yes ? 2 : 1;
    return yes;
  };
  for (let y = 2; y < h - 3; y++)
    for (let x = 2; x < w - 3; x++) {
      const i = y * w + x;
      if (!id[i]) continue;
      for (const j of [i + 1, i + w]) {
        if (id[j] !== id[i] || fill(i) === fill(j)) continue;
        const d = Math.max(...[0, 1, 2].map((c) => Math.abs(B.rgba[i * 4 + c] - B.rgba[j * 4 + c])));
        if (d < 20 || !core(i) || !core(j)) continue;
        const k = Math.floor(y / cell) * cw + Math.floor(x / cell);
        cost[k] += d;
        const m = around(x, y, id[i]);
        const [real, made] = fill(i) ? [j, i] : [i, j];
        if (m && far(real, m) > far(made, m) && reaches(real)) thin[k] += d;
        sx[k] += d * x;
        sy[k] += d * y;
        who[k] = id[i];
      }
    }
  const out = [];
  cost.forEach((c, k) => c > 150 && out.push({ cost: c, x: sx[k] / c, y: sy[k] / c, layer: who[k], line: thin[k] > c * 0.6 }));
  return out.sort((p, q) => p.line - q.line || q.cost - p.cost).slice(0, 12);
}
/** --into 的页面和容器都在才动手，免得算完才发现写不进去 */
function checkInto() {
  if (!fs.existsSync(opt.into)) die('文件不存在：' + opt.into);
  const id = /^#([\w-]+)$/.exec(opt.at || '#art')?.[1];
  if (id && !new RegExp(`id=["']?${id}["'\\s>]`).test(fs.readFileSync(opt.into, 'utf8')))
    die(`${opt.into} 里没有 id 是 ${id} 的容器：先放一个 <div id="${id}"></div>，宽高按图片写好`);
}
async function layersCmd() {
  need(
    2,
    `layers <描稿.html> <分层.json> -o scene.html [--preview 层.png] [--check 视角.png] [--ref 原图] [--png 静帧.png --width 3840] [--into 页面.html --at '#bg'] [--js art.js]`,
  );
  const page = fs.existsSync(pos[0]) ? fs.readFileSync(pos[0], 'utf8') : die('文件不存在：' + pos[0]);
  const data = fromHTML(page);
  if (!data) die(`${pos[0]} 不是 codimg trace 生成的网页`);
  let spec;
  try {
    spec = JSON.parse(fs.readFileSync(pos[1], 'utf8'));
  } catch (e) {
    die(`${pos[1]} 读不出来：${e.message}`);
  }
  if (!Array.isArray(spec.layers) || spec.layers.length < 2) die('分层 JSON 需要 layers 数组，从远到近至少两层');
  if (opt.into) checkInto();
  for (const [i, l] of spec.layers.entries())
    if (l.flow && ![l.flow.from, l.flow.dir].some((v) => Array.isArray(v) && v.length === 2))
      die(`第 ${i + 1} 层的 flow 要写方向 "dir": [x, y]，或者消失点 "from": [x, y]`);
  const { layer, art } = assignLayers(data, spec);
  const count = spec.layers.length;
  const rgb = (c) => (typeof c === 'string' ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : c);
  // 每层的块数和上下范围：depth 写成 [上, 下] 时按这个范围渐变
  const blocks = new Array(count).fill(0);
  const span = Array.from({ length: count }, () => [1, 0]);
  art.regions.forEach((r, i) => {
    const l = layer[i];
    r.layer = l;
    blocks[l]++;
    span[l][0] = Math.min(span[l][0], r.box[1] / art.h);
    span[l][1] = Math.max(span[l][1], r.box[3] / art.h);
  });
  const lite = {
    layers: spec.layers.map((l, i) => ({
      name: l.name,
      depth: l.depth ?? 1 - i / (count - 1),
      span: span[i].map((v) => +v.toFixed(4)),
      sway: l.sway && [].concat(l.sway).map((s) => ({ ...s, area: s.area ? polygons(s.area) : undefined })),
      drift: l.drift,
      flow: l.flow && { ...l.flow, dir: l.flow.dir || (l.flow.from ? undefined : [1, 0]) },
      ripple: l.ripple,
      look: l.look,
    })),
    move: spec.move,
    fit: spec.fit,
    focus: spec.focus,
    back: rgb(spec.back) || [0, 0, 0],
    dust: spec.dust && { ...spec.dust, rgb: rgb(spec.dust.color) },
    grain: spec.grain,
    look: spec.look && {
      ...spec.look,
      hazeRGB: rgb(spec.look.hazeColor),
      lightRGB: rgb(spec.look.color),
      ...(spec.look.mist?.color ? { mist: { ...spec.look.mist, rgb: rgb(spec.look.mist.color) } } : {}),
    },
  };
  const title = opt.title || (page.match(/<title>([^<]*)/) || [])[1] || 'codimg';
  const bytes = zlib.deflateRawSync(layer, { level: 9 }).toString('base64');
  const out = opt.out || pos[0].replace(/\.html?$/i, '') + '.scene.html';
  const html = toScene(data, bytes, lite, { title, bg: opt.bg, credit: !opt['no-credit'] });
  write(out, html);
  const files = [`${out}（${KB(html.length)}）`];
  const names = spec.layers.map((l, i) => l.name || `层 ${i + 1}`);
  if (opt.into) {
    // 放进别人的页面：默认铺满容器
    const s = embed(fs.readFileSync(opt.into, 'utf8'), data, opt.at || '#art', {
      title,
      layerBytes: bytes,
      names,
      spec: { ...lite, fit: spec.fit || 'cover' },
    });
    write(opt.into, s);
    files.push(`写进了 ${opt.into} 的 ${opt.at || '#art'}（整个文件 ${KB(s.length)}，再跑一次会替换）`);
  }
  if (opt.js) {
    const js = toModule(data, { title, layerBytes: bytes, names, spec: lite });
    write(opt.js, js);
    files.push(`${opt.js}（${KB(js.length)}）`);
  }
  console.log(`✓ ${files.join('  ')}`);
  if (!opt['no-credit']) console.log('  网页' + MADE);
  lite.layers.forEach((l, i) => console.log(`  第 ${i + 1} 层 ${l.name || ''}：${blocks[i]} 块，深度 ${[].concat(l.depth).join('→')}`));
  const empty = lite.layers.filter((l, i) => !blocks[i]).map((l) => l.name);
  if (empty.length) console.log(`  ⚠ 这些层是空的，检查多边形坐标：${empty.join('、')}`);
  if (spec.look && spec.layers.some((l) => l.look?.shadow) && !spec.layers.some((l) => Array.isArray(l.depth)))
    console.log('  ⚠ 写了 shadow 却没有地面层：把接影子的那一层的 depth 写成 [上, 下]');
  if (!spec.look && spec.layers.some((l) => l.look)) console.log('  ⚠ 某一层写了 look，但最外面没有写 look，光影不会打开');
  if (opt.preview) {
    const full = art.h > art.w * 1.2 ? 900 : 1500;
    // 整张一幅；给了 --focus 就只画那几块的放大
    const boxes = opt.focus?.length ? [] : [[0, 0, art.w, art.h]];
    for (const s of opt.focus || []) {
      const [x, y, w, h] = s.split(',').map(Number);
      if (![x, y, w, h].every(Number.isFinite) || w < 4 || h < 4) die('--focus 的格式是 x,y,w,h，单位是原图像素');
      boxes.push([Math.max(0, x), Math.max(0, y), Math.min(w, art.w - x), Math.min(h, art.h - y)]);
    }
    const views = boxes.map((b) => ({ b, v: outlines(art, layer, spec, full, b) }));
    const per = count > 4 ? 3 : 2;
    const cw = Math.floor((full - (per - 1) * 8) / per);
    const ch = Math.round((cw * art.h) / art.w);
    const tall = views.reduce((s, { v }) => s + v.h + 8, 8);
    const cells = opt.focus?.length ? 0 : count;
    const S = new Sheet(full + 16, tall + Math.ceil(cells / per) * (ch + 8));
    let head = 8;
    for (const { b, v } of views) {
      const k = full / b[2];
      S.blit({ w: v.w, h: v.h, px: v.px }, 8, head, v.w, v.h);
      const step = [5, 10, 20, 50, 100, 200, 500, 1000].find((s) => s * k >= 70) || 2000;
      for (let x = Math.ceil((b[0] + 1) / step) * step; x < b[0] + b[2]; x += step) S.text(x, 8 + (x - b[0]) * k - 8, head + 2, [255, 255, 255], 2);
      for (let y = Math.ceil((b[1] + 1) / step) * step; y < b[1] + b[3]; y += step) S.text(y, 10, head + (y - b[1]) * k - 6, [255, 255, 255], 2);
      for (const [i, x, y] of v.at)
        if (b[2] === art.w || (x > 0 && y > 0 && x < v.w && y < v.h))
          S.text(i + 1, 8 + Math.max(0, Math.min(full - 24, x + 4)), head + Math.max(20, Math.min(v.h - 24, y + 4)), tint(i), 4);
      head += v.h + 8;
    }
    for (let i = 0; i < cells; i++) {
      const X = 8 + (i % per) * (cw + 8);
      const Y = tall + Math.floor(i / per) * (ch + 8);
      S.blit({ w: cw, h: ch, px: player.codimgRaster(player.codimgLayer(art, i), cw / art.w, 0, 0, cw, ch) }, X, Y, cw, ch);
      S.text(i + 1, X + 6, Y + 6, i ? tint(i) : [255, 255, 255], 4);
    }
    write(opt.preview, encodePNG(S.px, S.w, S.h, 3));
    console.log(
      cells
        ? `  分层预览 ${opt.preview}：最上面是原图加轮廓，细线是你的多边形，粗线是吸附出来的剪影，边上是坐标；下面每格一层，棋盘格 = 透明。看有没有缺块、带进背景`
        : `  局部放大 ${opt.preview}：细线是你的多边形，粗线是吸附出来的剪影，虚线是 minus 和 sway 的 area，边上是坐标（去掉 --focus 就是整张和每一层）`,
    );
    const all = cuts(art, layer, spec, span);
    for (const c of all.filter((c) => c.extra).slice(0, 4)) {
      const [x, y, w, h] = [c.x, c.y, c.w, c.h].map(Math.round);
      console.log(
        `    第 ${c.near + 1} 层「${names[c.near]}」带进了一小块第 ${c.far + 1} 层「${names[c.far]}」：${x},${y},${w},${h}（约 ${Math.round(c.area)} 个像素），镜头一动会跟着跑。给第 ${c.near + 1} 层加上 "minus": "${x},${y} ${x + w},${y} ${x + w},${y + h} ${x},${y + h}"`,
      );
    }
    for (const c of all.filter((c) => !c.extra).slice(0, 4))
      console.log(
        `    切口没落在轮廓上：${Math.round(c.x)},${Math.round(c.y)} 附近约 ${Math.round(c.long)} 像素，第 ${c.far + 1} 层「${names[c.far]}」和第 ${c.near + 1} 层「${names[c.near]}」在这里是同一种颜色。把多边形挪到看得见的边上，不然镜头一动会错开`,
      );
  }
  if (opt.check) {
    // 视差走到头的样子：露馅（重影、脏斑、断线）只在这时候看得见。再截一张「哪层、是不是补出来的」，自动找出最可疑的几处放大
    const cw = 900;
    const ch = Math.round((cw * art.h) / art.w);
    const zw = 600;
    const zh = 400;
    const seen = [];
    const doubt = [];
    let stir = null; // 哪里在动
    const pg = await launch({ width: art.w, height: art.h });
    try {
      await pg.goto(pathToFileURL(path.resolve(out)).href + '?ui=0&freeze=0,0');
      await settle(pg);
      const alive = lite.layers.some((l) => l.sway || l.drift);
      for (const [i, at] of ['-1,0', '1,0', '0,-1', '0,1'].entries()) {
        const [x, y] = at.split(',').map(Number);
        const t = alive ? 0.7 + i * 1.43 : 0; // 有东西在摆：四张各取一个时刻，合起来正好是一个来回
        const grab = async (more) => {
          await pg.eval(`codimgShow(${JSON.stringify({ x, y, t, plain: true, ...more })})`);
          return decodePNG(await pg.shot(), true);
        };
        // 找接缝用没加光影的画面，给人看的用最终的样子
        const B = await grab({ look: 0 });
        doubt.push(...seams(B, await grab({ map: true })).map((v) => ({ ...v, at, B })));
        seen.push([at, lite.look ? await grab({ look: 1 }) : B]);
      }
      if (alive || lite.layers.some((l) => l.ripple || l.flow)) stir = await motion(pg, lite.layers);
    } finally {
      await pg.close();
    }
    doubt.sort((p, q) => p.line - q.line || q.cost - p.cost);
    const top = [];
    for (const d of doubt) if (top.length < 6 && !top.some((t) => t.at === d.at && Math.abs(t.x - d.x) < 90 && Math.abs(t.y - d.y) < 60)) top.push(d);
    const rows = stir ? 3 : 2;
    const S = new Sheet(2 * (cw + 8) + 8, rows * (ch + 8) + 8 + Math.ceil(top.length / 3) * (zh + 8));
    seen.forEach(([at, B], i) => {
      S.blit({ w: B.w, h: B.h, px: B.rgba }, 8 + (i % 2) * (cw + 8), 8 + (i >> 1) * (ch + 8), cw, ch);
      S.text(at, 14 + (i % 2) * (cw + 8), 14 + (i >> 1) * (ch + 8), [255, 255, 255], 4);
    });
    top.forEach((d, i) => {
      const X = 8 + (i % 3) * (zw + 8);
      const Y = rows * (ch + 8) + 8 + Math.floor(i / 3) * (zh + 8);
      const w = Math.min(120, art.w);
      const h = Math.min(80, art.h);
      const x = Math.max(0, Math.min(art.w - w, d.x - w / 2));
      const y = Math.max(0, Math.min(art.h - h, d.y - h / 2));
      S.blit({ w: d.B.w, h: d.B.h, px: d.B.rgba }, X, Y, zw, zh, x, y, w, h, true);
      S.text('#' + (i + 1), X + 6, Y + 6, [255, 255, 255], 3);
    });
    if (stir) {
      const { w, h } = stir;
      S.blit({ w, h, px: stir.mask }, 8, 8 + 2 * (ch + 8), cw, ch);
      S.blit({ w, h, px: stir.late }, 16 + cw, 8 + 2 * (ch + 8), cw, ch);
    }
    write(opt.check, encodePNG(S.px, S.w, S.h, 3));
    console.log(
      `  视角检查 ${opt.check}：上面四张是镜头推到最左、最右、最上、最下，看有没有重影、脏斑、断线；${top.length ? `下面是程序觉得最可疑的 ${top.length} 处，放大 5 倍` : '程序没找到可疑的地方'}`,
    );
    if (stir) {
      console.log(
        `    第三排是动态：左边红色 = 会动的地方，右边是第 1.6 秒的样子。各层动起来的面积：${
          stir.list
            .filter((l) => l.part >= 0.005)
            .map((l) => `「${l.name}」${Math.round(l.part * 100)}%`)
            .join('、') || '没有'
        }`,
      );
      for (const l of stir.list)
        if (l.want && l.part < 0.005) console.log(`    ⚠ 「${l.name}」写了 ${l.want}，画面上却几乎没动：amount 太小，或 area 没圈到要动的地方`);
    }
    top.forEach((d, i) =>
      console.log(
        `    #${i + 1}  镜头 ${d.at} 时画面上的 ${Math.round(d.x)},${Math.round(d.y)}，第 ${d.layer} 层「${lite.layers[d.layer - 1]?.name || ''}」：${d.line ? '细线伸到前景后面，补不出来，改多边形没用' : `轮廓切错了一小段${d.cost < 800 ? '，很轻，原尺寸看不出' : '，要改'}`}`,
      ),
    );
    if (top.length)
      console.log(
        top.some((d) => !d.line && d.cost >= 800)
          ? '  标了「要改」的：前景的残边留在了这一层，或这一层的一小段被前景带走了。把前景的多边形往那边扩，或用 minus 还回去'
          : '  没有必须改的了。再看一眼上面四张大图，没毛病就可以停',
      );
  }
  if (opt.png) {
    // 静帧大图：原图视角，写了 look 就带光影
    const w = opt.width ? num('width') : Math.round(art.w * num('scale', 1));
    const pg = await launch({ width: art.w, height: art.h, dpr: w / art.w });
    try {
      await pg.goto(pathToFileURL(path.resolve(out)).href + `?ui=0&freeze=0,0&look=${lite.look ? 1 : 0}`);
      await settle(pg);
      const b = decodePNG(await pg.shot(), true);
      savePNG(opt.png, b.rgba, b.w, b.h, 4);
      console.log(`  静帧 ${opt.png}（${b.w}×${b.h}${lite.look ? '，带光影' : ''}）`);
      if (pg.logs.length) console.log('  网页日志：' + pg.logs.slice(0, 5).join(' | '));
    } finally {
      await pg.close();
    }
  }
  if (opt.ref) {
    let A = await loadImage(opt.ref);
    const dust = !!art.grain;
    if (dust) A = (await clean(A, survey(A))).im; // 颗粒的位置是随机的：两边都不带颗粒，只比画面
    const pg = await launch({ width: A.w, height: A.h });
    try {
      await pg.goto(pageURL(out, true, dust));
      await settle(pg);
      const B = decodePNG(await pg.shot(), true);
      const m = compare(A.rgba, B.rgba, A.w, A.h);
      console.log(
        `  原图视角自检${dust ? '（两边都不带颗粒）' : ''}：PSNR ${m.psnr.toFixed(1)} dB · SSIM ${m.ssim.toFixed(4)}  ${verdict(m)}（这个视角只能验出画面对不对，分层好不好看 --check）`,
      );
      if (pg.logs.length) console.log('  网页日志：' + pg.logs.slice(0, 5).join(' | '));
    } finally {
      await pg.close();
    }
  }
}
async function pickCmd() {
  need(2, 'pick <图> x,y 或 x,y,w,h …');
  const im = await loadResult(pos[0]);
  for (const p of pos.slice(1)) {
    const a = p.split(',').map(Number);
    if (a.length < 2 || !a.every(Number.isFinite)) die(`坐标「${p}」格式不对，应为 x,y 或 x,y,w,h`);
    const c = pick(im, a);
    console.log(
      c
        ? `${p.padEnd(18)} ${c.mid}${c.n > 1 ? `   最暗 ${c.dark}  最亮 ${c.light}` : ''}${c.alpha > 0 && c.alpha < 0.995 ? `   不透明度 ${Math.round(c.alpha * 100)}%` : ''}`
        : `${p} 超出画面`,
    );
  }
}
async function measureCmd() {
  need(1, 'measure <图> [我的.html]');
  const im = await loadResult(pos[0]);
  const how = { tol: num('tol'), min: num('min', 60) };
  const m = measure(im, { ...how, lossy: lossy(pos[0]) });
  const dpr = num('dpr', 1);
  const place = (v) => `${v.x},${v.y}  ${v.w}×${v.h}`.padEnd(24);
  if (pos[1]) {
    let mine = await loadResult(pos[1], { w: im.w, h: im.h });
    if (mine.w !== im.w || mine.h !== im.h) mine = { ...resize(mine, im.w, im.h) };
    const r = reconcile(m, measure(mine, { ...how, lossy: lossy(pos[1]) }), im, mine, lossy(pos[0]) || lossy(pos[1]));
    if (opt.json) return console.log(JSON.stringify(r));
    const name = { pics: '图片', rects: '矩形', lines: '细线', texts: '文字', rings: '饼图或环图' };
    const top = num('top', 60);
    console.log(
      `对上 ${r.same} 项，有出入 ${r.off.length} 项，缺 ${r.missing.length} 项，多出 ${r.extra.length} 项（坐标是原图的；+ 表示你的偏右 / 偏下 / 偏大）`,
    );
    for (const v of r.off.slice(0, top)) console.log(`  ${name[v.kind]} ${place(v.a)} ${v.notes.join('  ')}`);
    for (const v of r.missing.slice(0, top)) console.log(`  缺 ${name[v.kind]} ${place(v.a)} ${v.a.gradient || v.a.color || ''}`);
    for (const v of r.extra.slice(0, top)) console.log(`  多 ${name[v.kind]} ${place(v.a)} ${v.a.gradient || v.a.color || ''}`);
    let off = 0;
    const slack = lossy(pos[0]) || lossy(pos[1]) ? 24 : 3; // 有损压缩的原图，每个像素本来就差几级
    for (let i = 0; i < im.w * im.h * 4; i += 4) if ([0, 1, 2, 3].some((k) => Math.abs(im.rgba[i + k] - mine.rgba[i + k]) > slack)) off++;
    const how2 = slack > 3 ? `差 ${slack} 级以上（原图是有损压缩的，更小的差别不算）` : '不同';
    console.log(
      off
        ? `逐像素：还有 ${off} 个像素${how2}（${((off / im.w / im.h) * 100).toFixed(2)}%）→ 用 diff 看在哪`
        : `逐像素：没有${slack > 3 ? '明显的' : ''}差别`,
    );
    return;
  }
  if (opt.json) return console.log(JSON.stringify(m));
  console.log(`画面 ${im.w}×${im.h}（坐标都是原图像素：x,y  宽×高${dpr === 1 ? '' : `；CSS 里的数已除以 ${dpr}`}）`);
  if (lossy(pos[0])) console.log('原图是有损压缩的：坐标可能差 1 像素，圆角差 1–2，颜色差 2–4 级，写代码时取相近的整齐数值');
  const css = (v) =>
    v.css ? `  ${v.rough ? '约 ' : ''}${dpr === 1 ? v.css : v.css.replace(/(-?[\d.]+)px/g, (_, n) => +(n / dpr).toFixed(2) + 'px')}` : '';
  if (m.pics.length) {
    console.log(
      `图片 / 插画 ${m.pics.length}（里面的线条和文字不单列。要纯代码复刻就单独描：codimg trace 图 --crop x,y,w,h --into 页面.html --at '#容器'）`,
    );
    for (const v of m.pics) console.log(`  ${place(v)} ${v.free ? '不规则形状' : '矩形' + (v.radius ? '  圆角 ' + v.radius : '')}${css(v)}`);
  }
  const C = m.chart;
  if (C) {
    const up = C.way === 'y';
    const row = (l) => l.map((v) => (v === null ? '—' : v)).join(' ');
    const tones = [...new Set(C.bars.map((b) => b.color))];
    const gaps = C.bars.slice(1).map((b, i) => b.x - C.bars[i].x);
    const even = Math.max(...gaps) - Math.min(...gaps) < 1.2;
    console.log(
      `${up ? '柱状图' : '横条图'}：${C.bars.length} 根，${up ? '底边 y' : '起点 x'}=${C.foot}，${up ? '宽' : '高'} ${C.width}${even ? `，间距 ${C.step}` : '，分组排列'}${C.radius ? `，圆角约 ${C.radius}` : ''}（位置都量到小数，直接照抄）\n  ${up ? '左边 x' : '上边 y'}  ${row(C.bars.map((b) => b.x))}\n  ${up ? '柱顶 y' : '右端 x'}  ${row(C.bars.map((b) => b.top))}\n  颜色    ${tones.length > 1 ? row(C.bars.map((b) => b.color)) : tones[0]}`,
    );
    if (C.grid.length) console.log(`  刻度线  ${up ? 'y' : 'x'}=${C.grid.map((t) => `${t.y} ${t.color}`).join('   ')}`);
    if (C.line) console.log(`  压在上面的线或点 ${C.line.color}，在每根中线上的 ${up ? 'y' : 'x'}  ${row(C.line.y)}`);
    const far = up ? C.grid[0] : C.grid[C.grid.length - 1];
    if (far && Math.abs(far.y - C.foot) > 20) {
      const part = (v) => (v === null ? null : +((v - C.foot) / (far.y - C.foot)).toFixed(4));
      console.log(
        `  折算数值：下面的数 × ${up ? 'y' : 'x'}=${far.y} 那条刻度线的读数（从零开始的轴）\n    柱子  ${row(C.bars.map((b) => part(b.top)))}${C.line ? `\n    线    ${row(C.line.y.map(part))}` : ''}`,
      );
    } else console.log('  折算数值：图上没有刻度线，用一根标了数值的柱子做标尺，按长度比例算');
  }
  for (const r of m.rings || []) {
    const whole = r.parts.reduce((s, p) => s + ((p.to - p.from + 360) % 360 || 360), 0) > 350;
    console.log(
      `${r.r0 ? '环图' : '饼图'}：圆心 ${r.x},${r.y}，外半径 ${r.r}${r.r0 ? `，内半径 ${r.r0}` : ''}${r.gap ? `，每份之间有 ${r.gap} 宽的分隔线（是描边画的话，真正的外半径 +${+(r.gap / 2).toFixed(1)}${r.r0 ? '、内半径 -' + +(r.gap / 2).toFixed(1) : ''}）` : ''}；角度从 12 点方向顺时针${whole ? '' : '，不满一圈，占比按有颜色的部分算'}`,
    );
    for (const p of r.parts) console.log(`  ${p.color}  ${String(p.share + '%').padEnd(6)}  ${p.from}° – ${p.to}°`);
  }
  console.log(`矩形 ${m.rects.length}（有描边的，坐标是描边以内的范围）`);
  for (const v of m.rects.slice(0, num('top', 80)))
    console.log(
      `  ${place(v)} ${v.gradient ? '渐变 ' + v.gradient : v.color}${[v.radius].flat().some(Boolean) ? '  圆角 ' + v.radius : ''}${v.opacity ? `  不透明度 ${Math.round(v.opacity * 100)}%` : ''}${
        v.css
          ? css(v)
          : v.edge
            ? '  描边或阴影 ' +
              Object.entries(v.edge)
                .map((e) => e.join(' '))
                .join('、')
            : ''
      }`,
    );
  console.log(`细线 ${m.lines.length}`);
  for (const v of m.lines.slice(0, 60)) console.log(`  ${place(v)} ${v.color}`);
  console.log(`文字 / 图标 ${m.texts.length}（字高 ÷ 0.92 ≈ 汉字字号，÷ 0.72 ≈ 大写字母和数字的字号；要准就用 font 命令）`);
  for (const v of m.texts.slice(0, num('top', 80))) console.log(`  ${place(v)} ${v.color} 底 ${v.bg}  字高 ${v.solid}`);
}

/** 这行字的左右两边近处是不是还有墨迹 → ['右', 隔多远, '该框成 x,y,w,h'] */
function beside(im, { x, y, w, h }) {
  const at = (i, j) => (j * im.w + i) * 4;
  const inked = (i) => {
    if (i < 0 || i >= im.w) return false;
    const o = at(i, Math.max(0, y - 1));
    for (let j = y; j < y + h; j++) for (let c = 0; c < 3; c++) if (Math.abs(im.rgba[at(i, j) + c] - im.rgba[o + c]) > 60) return true;
    return false;
  };
  const far = Math.round(h * 1.2);
  const reach = (from, step) => {
    let last = null;
    for (let i = from, miss = 0; i >= 0 && i < im.w && miss <= far; i += step)
      if (inked(i)) [last, miss] = [i, 0];
      else miss++;
    return last;
  };
  const [r, l] = [reach(x + w + 1, 1), reach(x - 2, -1)];
  if (r === null && l === null) return null;
  const [a, b] = [Math.max(0, (l ?? x) - 2), Math.min(im.w, (r ?? x + w) + 3)];
  let near = 1;
  while (near < far && !(r !== null ? inked(x + w + near) : inked(x - 1 - near))) near++;
  return [r !== null ? '右' : '左', near, `${a},${Math.max(0, y - 2)},${b - a},${h + 4}`];
}

async function fontCmd() {
  need(3, 'font <截图> x,y,w,h "那一行字" [x,y,w,h "另一行字" …]');
  if (pos.length % 2 === 0) die('坐标和文字要成对出现：x,y,w,h "那一行字"');
  const im = await loadResult(pos[0]);
  const rows = [];
  for (let i = 1; i < pos.length; i += 2) {
    const a = pos[i].split(',').map(Number);
    if (a.length !== 4 || !a.every(Number.isInteger)) die(`坐标格式是 x,y,w,h（整数），框住一行字，四周留一两像素底色；收到「${pos[i]}」`);
    rows.push([a, pos[i + 1]]);
  }
  const all = await matchFonts(im, rows, { dpr: num('dpr', 1), families: opt.family?.split(/[,;，]\s*/) });
  if (opt.json) return console.log(JSON.stringify(all.length > 1 ? all : all[0]));
  const css = (v) =>
    `${(v.off * 100).toFixed(1).padStart(5)}%  font: ${v.wts[0]} ${v.size}px ${v.fam}${v.gap ? `; letter-spacing: ${v.gap}px` : ''}${v.tab ? '; font-variant-numeric: tabular-nums' : ''}`;
  for (const r of all) {
    if (r.error) {
      console.log(`「${r.text}」 ✗ ${r.error}`);
      continue;
    }
    const few = all.length > 1;
    console.log(
      few
        ? `「${r.text}」 字色 ${r.color}，墨迹 ${r.box.x},${r.box.y}  ${r.box.w}×${r.box.h}`
        : `字色 ${r.color}，底色 ${r.bg}，墨迹 ${r.box.x},${r.box.y}  ${r.box.w}×${r.box.h}；试了 ${r.tried} 种写法，最像的（第一名低于 12% 且明显领先第二名，基本就是它）：`,
    );
    if (r.swap) console.log(`  ⚠ 原来的文字对不上，把「${r.swap[0]}」换成「${r.swap[1]}」就对上了：「${r.text}」`);
    if (r.touch.length) console.log(`  ⚠ 墨迹碰到了框的${r.touch.join('、')}边：字被切掉了，或框进了旁边的东西，挪一下框再认`);
    if (!r.list.length) console.log('  没有对得上的：检查文字（尤其是标点）是否一字不差、框里是否只有这一行；字体可能没装在这台机器上');
    if (r.list.length && r.list[0].off > 0.6) {
      const more = beside(im, r.box);
      console.log(
        `  ✗ 都对不上，最像的也差 ${(r.list[0].off * 100).toFixed(0)}%：${more ? `框的${more[0]}边 ${more[1]} 像素外还有墨迹，这行字多半没框全，把框放宽到 ${more[2]} 再认` : '先核对文字是否一字不差、框里是否正好是这一行；都没错就是这台机器没装这种字体'}`,
      );
      continue;
    }
    if (r.list.length && [...r.text.replace(/\s/g, '')].length <= 3)
      console.log('  ⚠ 只有两三个字，几种字体画出来差不多，这个结果不可靠：换同一种样式里更长的一行再认');
    for (const v of r.list.slice(0, num('top', few ? 2 : 8)))
      console.log(
        `  ${css(v)}${v.wts.length > 1 ? `   字重 ${v.wts.join('/')} 画出来一样` : ''}${v.also.length ? `   同样效果：${v.also.slice(0, few ? 2 : 4).join(' | ')}` : ''}`,
      );
  }
}

async function tuneCmd() {
  need(3, `tune <原图> <我的.html> '选择器{属性:从..到px}' …`);
  const [f, page, ...rest] = pos;
  if (!isPage(page) || artOf(page)) die('tune 只用在自己写的页面上');
  const rules = rest.map(parseRule);
  const im = await loadImage(f);
  const dpr = num('dpr', 1);
  const pg = await launch({ width: Math.round(im.w / dpr), height: Math.round(im.h / dpr), dpr });
  let r;
  try {
    await pg.goto(pageURL(page, true));
    await settle(pg);
    r = await tune(im, pg, rules, dpr);
  } finally {
    await pg.close();
  }
  if (opt.json) return console.log(JSON.stringify(r));
  const n = (v) => +v.toFixed(2);
  const out = new Map();
  for (const t of r.rules) {
    const name = `${t.sel} { ${t.prop} }`;
    if (t.dead) {
      console.log(`${name}  在这个范围里怎么改画面都不变：选择器或属性不对`);
      continue;
    }
    if (t.now === null) {
      console.log(`${name}  现在的 ${t.was} 就是最好的（差异 ${n(t.to)}）`);
      continue;
    }
    const [a, b] = t.span;
    console.log(
      `${name}  ${t.was || '（没写）'} → ${t.now}${t.unit}   差异 ${n(t.from)} → ${n(t.to)}${b - a > 1e-9 ? `   ${n(a)}–${n(b)} 画出来一样` : ''}${t.edge ? '   ⚠ 最好的值在范围边上，把范围往外放再试' : ''}`,
    );
    out.set(t.sel, [...(out.get(t.sel) || []), `${t.prop}: ${t.now}${t.unit}`]);
  }
  console.log(`整张图的差异（均方根，0–255）${n(r.first)} → ${n(r.last)}`);
  if (out.size) console.log('照抄：\n' + [...out].map(([k, v]) => `  ${k} { ${v.join('; ')} }`).join('\n'));
}

/** 沿线量位置：图表的柱高、折线经过的点、刻度线，精确到零点几个像素 */
async function scan() {
  need(2, 'scan <图> x=126,202,278 y=110..545   （竖着扫；横着扫就写 y=300 x=0..800）');
  const im = await loadImage(pos[0]);
  const arg = Object.fromEntries(
    pos.slice(1).map((s) => {
      const m = s.match(/^([xy])=(.+)$/);
      if (!m) die(`看不懂「${s}」：写成 x=126,202 y=110..545`);
      return [m[1], m[2]];
    }),
  );
  const range = (s) => /^-?[\d.]+\.\.-?[\d.]+$/.test(s || '');
  // 写了范围（a..b）的那个方向是扫的方向，另一个方向是一串固定的位置
  const axis = range(arg.y) || (!arg.y && arg.x) ? 'y' : 'x';
  const across = axis === 'y' ? 'x' : 'y';
  if (!arg[across] || range(arg[across])) die('一个方向写范围，另一个方向写位置，例如 x=126,202,278 y=110..545');
  const [a, b] = arg[axis] ? arg[axis].split('..').map(Number) : [0, 1e9];
  const value = opt.value ? scaleOf(opt.value) : null;
  const n = (v) => (Math.round(v * 100) / 100).toFixed(2).replace(/\.?0+$/, '');
  const hx = opt.only && String(opt.only).match(/^#?([0-9a-f]{6})$/i);
  if (opt.only && !hx) die('--only 后面写颜色，例如 --only 6366f1');
  const only = hx && [0, 2, 4].map((i) => parseInt(hx[1].slice(i, i + 2), 16));
  const rows = [];
  for (const at of series(arg[across])) {
    const end = axis === 'y' ? im.w : im.h;
    if (!(at >= 0 && at <= end)) die(`${across}=${at} 在画面外：这张图${axis === 'y' ? '宽' : '高'} ${end}`);
    let got = runs(im, axis, at, a, b, num('min', 10));
    const { base } = got;
    let list = only ? [onlyColor(got, only)].filter(Boolean) : got.list;
    let note = '';
    if (only) {
      // 没扫到，或者只扫到一点边：虚线的空隙
      const f = follow(im, axis, at, a, b, only, num('min', 10));
      if (f && (!list.length || list[0].size < f.size * 0.75)) {
        list = [{ from: f.mid - f.size / 2, to: f.mid + f.size / 2, mid: f.mid, size: f.size, color: only }];
        note = `落在空隙里，按${f.spread === null ? '一侧' : '两侧'}的线延长过来${f.spread > 1 ? `（两侧差 ${n(f.spread)}px，不太准，看图确认）` : ''}`;
      }
    } else if (!list.length && !opt.min) {
      // 很浅的刻度线、分隔线
      got = runs(im, axis, at, a, b, 3);
      list = got.list;
      if (list.length) note = '很浅，和底色只差几级';
    }
    rows.push({
      [across]: +n(at),
      base: hex(base),
      ...(note ? { note } : {}),
      runs: list.map((r) => ({
        from: +n(r.from),
        to: +n(r.to),
        mid: +n(r.mid),
        size: +n(r.size),
        color: hex(r.color),
        ...(value ? { value: [value(r.from), value(r.mid), value(r.to)].map((v) => +v.toFixed(3)) } : {}),
      })),
    });
  }
  if (opt.json) return console.log(JSON.stringify(rows));
  console.log(
    `沿 ${axis} 方向扫，每段写 起点–终点（中心，长度）颜色${value ? '，再折算成数值：起点 / 中心 / 终点' : ''}；坐标是像素边界，第一个像素占 0–1`,
  );
  for (const r of rows)
    console.log(
      `${across}=${r[across]}  底 ${r.base}  ${r.runs.map((s) => `${s.from}–${s.to}（中心 ${s.mid}，长 ${s.size}）${s.color}${s.value ? ` = ${s.value.map((v) => n(v)).join(' / ')}` : ''}`).join('   ') || '没有变化'}${r.note ? `   ← ${r.note}` : ''}`,
    );
}

/** 校准自己写的 SVG */
async function fitCmd() {
  need(2, 'fit <原图> <草稿.svg> [--crop x,y,w,h] -o 输出.svg');
  let im = await loadImage(pos[0]);
  if (opt.crop) im = cutOut(im, opt.crop);
  const src = fs.readFileSync(pos[1], 'utf8');
  const alpha = inspect(im).alpha;
  // 草稿里透明的地方按原图四周的底色算
  const rim = [];
  for (let i = 0; i < im.w * im.h; i++) if (i < im.w || i >= im.w * (im.h - 1) || i % im.w === 0 || i % im.w === im.w - 1) rim.push(i);
  const paper = alpha ? null : [0, 1, 2].map((c) => rim.map((i) => im.rgba[i * 4 + c]).sort((a, b) => a - b)[rim.length >> 1]);
  const k = Math.sqrt(250000 / (im.w * im.h));
  const real = im;
  if (k < 1) im = resize(im, Math.round(im.w * k), Math.round(im.h * k));
  const t0 = Date.now();
  const pg = await openPage();
  let r;
  try {
    r = await fitSVG(pg, rounded(src), im, { paper, soft: [4, 1.8, 0.8, 0.5], rounds: 7, budget: num('time', 20) * 1000 });
  } finally {
    await pg.close();
  }
  const out = opt.out || pos[1].replace(/\.svg$/i, '') + '.fit.svg';
  write(out, r.text);
  const px = (v) => +(v / Math.min(1, k)).toFixed(2);
  console.log(
    `✓ ${out}（${KB(r.text.length)}）\n  和原图的差（均方根，0–255）${r.first.toFixed(2)} → ${r.last.toFixed(2)}，调了 ${r.count} 个数，挪得最远的 ${px(r.moved)} 像素，用时 ${((Date.now() - t0) / 1000).toFixed(1)}s${paper ? `；草稿里透明的地方按底色 ${hex(paper)} 算` : ''}`,
  );
  const bad = Float32Array.from(r.heat, (v) => (v > 26 ? v : 0));
  const list = patches(bad, im.w, im.h, 6)
    .filter((p) => p.n >= 4 && p.sum > 260)
    .slice(0, 5);
  if (list.length)
    console.log(
      `  还对不上的地方（${opt.crop ? '框内' : '原图'}坐标 x,y,w,h）：\n${list.map((p) => `   ${[p.x0, p.y0, p.x1 - p.x0 + 1, p.y1 - p.y0 + 1].map((v) => Math.round((v * real.w) / im.w)).join(',')}   ${p.n} 个像素`).join('\n')}\n  校准只会挪数字，不会添图形、换画法：对不上的多半是少画了东西，或该用曲线的地方用了直线。改草稿再跑一次`,
    );
  else console.log('  每一处都对上了');
}
/** 按 x,y,w,h 裁一块 */
function cutOut(im, s) {
  const [x, y, w, h] = s.split(',').map(Math.round);
  if (![x, y, w, h].every(Number.isFinite) || w < 1 || h < 1) die('--crop 的格式是 x,y,w,h，单位是原图像素');
  if (x < 0 || y < 0 || x + w > im.w || y + h > im.h) die(`--crop ${s} 超出了画面（${im.w}×${im.h}）`);
  const cut = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++) cut.set(im.rgba.subarray(((y + j) * im.w + x) * 4, ((y + j) * im.w + x + w) * 4), j * w * 4);
  return { w, h, rgba: cut };
}

const gapOf = (a, b) => {
  const v = (h) => (Array.isArray(h) ? h : [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
  return Math.max(...v(a).map((x, i) => Math.abs(x - v(b)[i])));
};
/** 这些小图是不是只有「底色 + 一种颜色」（抗锯齿的过渡色在两者连线上）→ { ink } 或 null */
function oneInk(tiles) {
  const far = [];
  const at = (t, i) => [t.rgba[i * 4], t.rgba[i * 4 + 1], t.rgba[i * 4 + 2]];
  const paper = at(tiles[0], 0);
  for (const t of tiles) {
    if (t.rgba[3] < 250 || gapOf(at(t, 0), paper) > 12) return null; // 透明底，或各有各的底色
    for (let i = 0; i < t.w * t.h; i++) if (gapOf(at(t, i), paper) > 60) far.push(at(t, i));
  }
  if (!far.length) return null;
  const most = far.map((c) => gapOf(c, paper)).sort((a, b) => b - a)[Math.floor(far.length * 0.1)];
  const deep = far.filter((c) => gapOf(c, paper) >= most * 0.92);
  const ink = [0, 1, 2].map((k) => deep.map((c) => c[k]).sort((a, b) => a - b)[deep.length >> 1]);
  const d = ink.map((v, k) => v - paper[k]);
  const len = d.reduce((s, v) => s + v * v, 0) || 1;
  const odd = far.filter((c) => {
    const t = c.reduce((s, v, k) => s + (v - paper[k]) * d[k], 0) / len;
    return Math.max(...c.map((v, k) => Math.abs(v - paper[k] - t * d[k]))) > 30;
  }).length;
  // 平的灰面（不是线条边上的过渡色）也算另一种颜色
  const solid = far.filter((c) => gapOf(c, ink) < 24).length;
  return odd < far.length * 0.01 && solid > far.length * 0.35 ? { ink } : null;
}

/** 图标合集 → 每个图标一个 SVG：同样大的画布、同一套颜色，外加一张对照总览 */
async function icons() {
  need(1, 'icons <图> -o 目录/ [--names home,search,…]');
  const t0 = Date.now();
  const im = await loadImage(pos[0]);
  const box = iconSheet(im);
  if (!box.length) die('没找到成排的、差不多大的图标。一个一个来：trace 图 --crop x,y,w,h --cutout --svg 名字.svg');
  // 图标以外应该是干净的底；到处都是内容的是插画，不是合集
  let [calm, seen] = [0, 0];
  for (let y = 1; y < im.h; y += 2)
    for (let x = 1; x < im.w; x += 2) {
      if (box.some((b) => x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h)) continue;
      const i = (y * im.w + x) * 4;
      seen++;
      if ([4, im.w * 4].every((d) => [0, 1, 2].every((k) => Math.abs(im.rgba[i + k] - im.rgba[i - d + k]) <= 3))) calm++;
    }
  if (calm < seen * 0.75)
    die('这张图不像图标合集：图标以外的地方也满是内容。整张复刻用 trace；只要其中一个图形就 trace 图 --crop x,y,w,h --cutout --svg 名字.svg');
  const dir = opt.out || path.basename(pos[0]).replace(/\.[^.]+$/, '') + '-svg';
  const names = (opt.names || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (names.length && names.length !== box.length)
    die(`找到 ${box.length} 个图标，--names 给了 ${names.length} 个名字：个数要一样，顺序是从左到右、从上到下`);
  if (new Set(names).size !== names.length) die('--names 里有重名');
  const name = (i) => names[i] || String(i + 1).padStart(2, '0');
  const hollow = new Set((opt.hollow || '').split(',').filter(Boolean).map(Number));
  for (const k of hollow) if (!(k >= 1 && k <= box.length)) die(`--hollow ${k} 不对：编号是 1 到 ${box.length}，看总览`);
  // 每个图标放在一样大的方框正中。框外的东西（邻居、文字）不会带进来：框里除了图标自己那块，其余填底色
  const side = num('size', Math.ceil(Math.max(...box.map((b) => Math.max(b.w, b.h))) / 2) * 2);
  const alpha = inspect(im).alpha;
  const tile = (b) => {
    const [ox, oy] = [Math.round((side - b.w) / 2), Math.round((side - b.h) / 2)];
    const at = (x, y) => (y * im.w + x) * 4;
    const rim = [];
    for (let x = 0; x < b.w; x++) rim.push(at(b.x + x, b.y), at(b.x + x, b.y + b.h - 1));
    for (let y = 0; y < b.h; y++) rim.push(at(b.x, b.y + y), at(b.x + b.w - 1, b.y + y));
    const paper = [0, 1, 2, 3].map((c) => rim.map((i) => im.rgba[i + c]).sort((p, q) => p - q)[rim.length >> 1]);
    const px = new Uint8Array(side * side * 4);
    for (let i = 0; i < side * side; i++) px.set(paper, i * 4);
    for (let y = 0; y < b.h; y++)
      for (let x = 0; x < b.w; x++) {
        const [u, v] = [x + ox, y + oy];
        if (u >= 0 && v >= 0 && u < side && v < side) px.set(im.rgba.subarray(at(b.x + x, b.y + y), at(b.x + x, b.y + y) + 4), (v * side + u) * 4);
      }
    return { w: side, h: side, rgba: px };
  };
  const tiles = box.map(tile);
  const mono = oneInk(tiles); // 整套只有一种颜色的线条图标：线条中间本来就是空的
  const done = new Array(box.length);
  const todo = box.map((_, i) => i);
  const work = async () => {
    const page = await openPage();
    try {
      for (let i = todo.shift(); i !== undefined; i = todo.shift()) {
        const t = tiles[i];
        const o = { tidy: true, dechroma: lossy(pos[0]) || undefined, cutout: mono || opt['cutout-all'] || hollow.has(i + 1) ? 'all' : true };
        let r;
        try {
          r = traceImage(t, alpha ? { ...o, cutout: undefined } : o);
        } catch {
          r = traceImage(t, { ...o, cutout: undefined }); // 图标自己铺满了整个框，没有底可去
        }
        done[i] = { ...(await neatSVG(r, t, { title: name(i), alpha, page })), tile: t, smeared: r.smeared };
        await new Promise((r) => setTimeout(r)); // 让别的页面的回应有机会进来
      }
    } finally {
      await page.close();
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, box.length) }, work));
  const same = share(sameWidth(done.map((d) => d.svg)), done.some((d) => d.smeared) ? 12 : 3);
  if (opt.current) {
    // 前端用的单色图标：颜色跟着文字走
    const [ink] = same.colours.filter((c) => !mono || gapOf(c, mono.ink) < 24);
    if (!mono) die('--current 只用在单色图标上，这套图标不止一种颜色');
    same.final = same.list.map((t) => t.replaceAll(ink, 'currentColor'));
  }
  const grid = num('grid');
  let pen = 0;
  if (grid) {
    // 每个图标有内容的范围
    const ink = tiles.map((t) => {
      const b = [t.w, t.h, 0, 0];
      for (let i = 0; i < t.w * t.h; i++) {
        if ([0, 1, 2, 3].every((c) => Math.abs(t.rgba[i * 4 + c] - t.rgba[c]) < 40)) continue;
        const [x, y] = [i % t.w, (i / t.w) | 0];
        [b[0], b[1], b[2], b[3]] = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x + 1), Math.max(b[3], y + 1)];
      }
      return b;
    });
    const g = regrid(same.final || same.list, ink, grid);
    same.final = g.list;
    pen = g.pen;
  }
  const final = same.final || same.list;
  fs.mkdirSync(dir, { recursive: true });
  const big = Math.max(1, Math.round(220 / side));
  const cols = Math.min(4, box.length);
  const cell = side * big + 8;
  const S = new Sheet(cols * (cell * 2 + 10), Math.ceil(box.length / cols) * (cell + 22));
  for (const [i, d] of done.entries()) {
    fs.writeFileSync(path.join(dir, name(i) + '.svg'), final[i]);
    // 总览按原图的颜色和位置画，方便和左边比
    const f = path.join(os.tmpdir(), `codimg-${process.pid}-${i}.svg`);
    fs.writeFileSync(f, same.list[i]);
    const b = await rasterSVG(f, { scale: big });
    fs.unlinkSync(f);
    // 棋盘格底：看得出哪里是透明的。原图底色深，格子也深，浅色线条才看得见
    const lum = [0, 1, 2].reduce((v, c) => v + d.tile.rgba[c], 0) / 3;
    for (let p = 0; p < b.w * b.h; p++) {
      const a = b.rgba[p * 4 + 3] / 255;
      const c = (((p % b.w) >> 3) + ((p / b.w) >> 3)) & 1 ? (lum < 110 ? 44 : 214) : lum < 110 ? 62 : 236;
      for (let k = 0; k < 3; k++) b.rgba[p * 4 + k] = b.rgba[p * 4 + k] * a + c * (1 - a);
      b.rgba[p * 4 + 3] = 255;
    }
    const [x, y] = [(i % cols) * (cell * 2 + 10), Math.floor(i / cols) * (cell + 22)];
    S.text(String(i + 1), x + 4, y + 3);
    S.blit({ w: side, h: side, px: d.tile.rgba }, x + 4, y + 20, side * big, side * big);
    S.blit({ w: b.w, h: b.h, px: b.rgba }, x + cell, y + 20, side * big, side * big);
  }
  const all = path.join(dir, '总览.png');
  write(all, encodePNG(S.px, S.w, S.h, 3));
  if (opt.preview)
    write(
      opt.preview,
      iconPage(
        final,
        box.map((_, i) => name(i)),
        !!opt.current,
      ),
    );
  const off = done.map((d) => d.err ?? 0).sort((a, b) => a - b)[done.length >> 1];
  console.log(
    `✓ ${box.length} 个图标 → ${dir}/，画布都是 ${grid ? `${grid}×${grid}` : `${side}×${side}`}${pen ? `、线宽 ${pen}` : ''}、四周透明，共用 ${same.colours.length} 种颜色 ${same.colours.join(' ')}，用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`,
  );
  for (const [i, d] of done.entries())
    console.log(
      `  ${String(i + 1).padStart(2)}  ${name(i)}.svg  ${KB(final[i].length)}  ${d.shapes} 个图形${d.kind === 'stroke' ? `（线条 ${d.strokes} 笔，真的 stroke）` : '（填色图形）'}${d.err > Math.max(5, off * 2) ? '  ← 和原图差得比别的多，放大看看' : ''}   原图位置 ${[box[i].x, box[i].y, box[i].w, box[i].h].join(',')}`,
    );
  console.log(
    `  对照总览  ${all}（每对左原图右成品）${names.length ? '' : '。看图起名，再跑一次加 --names 名字,名字,…（按编号顺序）'}${opt.preview ? `\n  预览页    ${opt.preview}（深浅两种底色、各种大小）` : ''}${mono ? `\n  整套只有一种颜色，线条中间都是空的。${opt.current ? '颜色写成了 currentColor，跟着文字颜色走（要内联在页面里；用 <img> 引入不会变色）' : '想让颜色跟着文字走，加 --current，写成 currentColor'}` : '\n  被线条围住的底色（杯把中间、锁环里）留着是实色；想镂空就加 --hollow 编号,编号，或 --cutout-all 全部镂空'}`,
  );
}

async function main() {
  if (cmd === 'sounds') return console.log((await import('./lib/sounds.mjs')).catalogue(argv.slice(1).filter((a) => a[0] !== '-')));
  if (cmd === 'play') return (await import('./play.mjs')).run(argv.slice(1)); // 玩法自成一块：参数、说明都在它那边
  const run = {
    probe,
    trace,
    icons,
    fit: fitCmd,
    scan,
    diff,
    crop,
    shot,
    pick: pickCmd,
    measure: measureCmd,
    font: fontCmd,
    tune: tuneCmd,
    layers: layersCmd,
  }[cmd];
  if (!run) {
    console.log(HELP);
    if (cmd && !/help|^-h$/.test(cmd)) process.exitCode = 1;
    return;
  }
  if (argv.some((a) => a === '--help' || a === '-h')) {
    // 只看这一条命令：它自己的那几行，加上共用的截图参数
    let on = false;
    const mine = HELP.split('\n').filter((l) => (/^ {2}\S/.test(l) ? (on = l.startsWith(`  ${cmd} `)) : (on = on && /^ {8}/.test(l))));
    console.log([...mine, HELP.split('\n').find((l) => l.startsWith('凡是要给网页截图'))].join('\n'));
    return;
  }
  parse();
  await run();
}
// 输出接到 head 之类提前关掉的管道：不报错，把活干完，该写的文件照写
for (const s of [process.stdout, process.stderr]) s.on('error', () => {});
main()
  .catch((e) => {
    console.error('✗ ' + (process.env.DEBUG ? e.stack : e.message));
    process.exitCode = 1;
  })
  // 让进程自然退出：Node 24 上直接 process.exit() 会偶发死锁（主线程等 V8 后台编译线程）。万一有句柄没关干净，3 秒后兜底
  .finally(() => setTimeout(() => process.exit(), 3000).unref());
