// 认字体：把截图里的一行字，用本机装着的字体 × 字重 × 字号重排一遍，逐像素比，排出最像的写法。
// 肉眼猜字体字号要来回试很多轮，这里一次比完。
import { launch } from './chrome.mjs';
import { decodePNG } from './png.mjs';

const LATIN = [
  'system-ui', 'BlinkMacSystemFont', 'Helvetica Neue', 'Helvetica', 'Arial', 'Inter', 'Roboto', 'Segoe UI', 'Open Sans', 'Noto Sans', 'Ubuntu', 'Cantarell',
  'Avenir Next', 'Avenir', 'Futura', 'Gill Sans', 'Optima', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Lucida Grande', 'Calibri', 'DIN Alternate', 'DIN Condensed', 'Impact', 'Arial Narrow',
  'ui-rounded', 'Arial Rounded MT Bold', 'Georgia', 'Times New Roman', 'Palatino', 'Baskerville', 'Didot', 'Charter', 'New York', 'Cambria', 'Noto Serif',
  'ui-monospace', 'SF Mono', 'Menlo', 'Monaco', 'Consolas', 'Courier New', 'JetBrains Mono', 'Fira Code', 'DejaVu Sans', 'DejaVu Sans Mono', 'Liberation Sans', 'Comic Sans MS',
]; // prettier-ignore
const CJK = [
  'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', 'Noto Sans CJK SC', 'Source Han Sans SC', 'STHeiti', 'Heiti SC', 'SimHei', 'WenQuanYi Micro Hei',
  'Songti SC', 'STSong', 'SimSun', 'Noto Serif SC', 'Noto Serif CJK SC', 'Source Han Serif SC', 'Kaiti SC', 'STKaiti', 'KaiTi', 'STFangsong', 'Yuanti SC',
  'PingFang TC', 'PingFang HK', 'Microsoft JhengHei', 'Hiragino Sans', 'Hiragino Mincho ProN', 'Yu Gothic', 'Meiryo', 'Noto Sans JP', 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR',
]; // prettier-ignore

/** 一块区域 → 每个像素被笔画盖住多少（0–1）：把颜色投影到「底色 → 字色」的连线上 */
function coverage(px, W, x, y, w, h, bg, fg) {
  const d = fg.map((v, k) => v - bg[k]);
  const len = d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1;
  const T = new Float32Array(w * h);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const o = ((y + j) * W + x + i) * 4;
      T[j * w + i] = Math.max(0, Math.min(1, ((px[o] - bg[0]) * d[0] + (px[o + 1] - bg[1]) * d[1] + (px[o + 2] - bg[2]) * d[2]) / len));
    }
  return T;
}
function inkBox(T, w, h) {
  let [x0, y0, x1, y1] = [w, h, -1, -1];
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++)
      if (T[j * w + i] > 0.25) {
        x0 = Math.min(x0, i);
        x1 = Math.max(x1, i);
        y0 = Math.min(y0, j);
        y1 = Math.max(y1, j);
      }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
const median = (a) => a.sort((p, q) => p - q)[a.length >> 1];

// 看着一样、其实不是同一个字符的标点。认错一个，整行的宽度就对不上
const TWIN = [
  '–—―－-−',
  ':：',
  ',，',
  '.．。',
  ';；',
  '!！',
  '?？',
  '(（',
  ')）',
  '~～〜',
  '·・•‧',
  '…⋯',
  '"“”＂',
  "'‘’＇",
  '/／',
  '%％',
  '+＋',
  'x×X',
  '¥￥',
  '|｜丨',
];
/** 把其中一种标点换成长得像的另一种，列出所有换法。整行没有汉字时不考虑全角标点 */
function twins(text) {
  const wide = /[\u2e80-\ud7af]/.test(text);
  const out = [];
  for (const g of TWIN)
    for (const a of g)
      if (text.includes(a)) for (const b of g) if (b !== a && (wide || !/[\uff00-\uffef]/.test(b))) out.push({ a, b, text: text.replaceAll(a, b) });
  return out;
}

/** 认一行或几行字。对不上时顺手查两种最常见的原因：框碰到了别的东西，标点认错了 */
export async function matchFonts(im, rows, { dpr = 1, families } = {}) {
  const pg = await launch({ width: 2400, height: 1200, dpr });
  try {
    await pg.goto('about:blank');
    const out = [];
    for (const [box, text] of rows) {
      let r;
      try {
        r = await matchFont(pg, im, box, text, dpr, families);
      } catch (e) {
        if (rows.length === 1) throw e;
        out.push({ text, error: e.message });
        continue;
      }
      r.text = text;
      if (!(r.list[0]?.off < 0.12) && !r.touch.length) {
        const tries = [];
        for (const t of twins(text).slice(0, 12)) tries.push([await matchFont(pg, im, box, t.text, dpr, families, true), t]);
        const [, t] = tries.sort((a, b) => a[0] - b[0])[0] || [];
        const v = t && (await matchFont(pg, im, box, t.text, dpr, families));
        if (v?.list[0]?.off < Math.min(0.2, (r.list[0]?.off ?? 1) * 0.6)) r = { ...v, text: t.text, swap: [t.a, t.b] };
      }
      out.push(r);
    }
    return out;
  } finally {
    await pg.close();
  }
}

async function matchFont(pg, im, [x, y, w, h], text, dpr, families, quick) {
  // 底色取四周一圈的中位数；字色取离底色最远的那批像素
  const at = (i, j) => {
    const o = (Math.max(0, Math.min(im.h - 1, j)) * im.w + Math.max(0, Math.min(im.w - 1, i))) * 4;
    return [im.rgba[o], im.rgba[o + 1], im.rgba[o + 2]];
  };
  const ring = [];
  for (let i = x; i < x + w; i++) ring.push(at(i, y), at(i, y + h - 1));
  for (let j = y; j < y + h; j++) ring.push(at(x, j), at(x + w - 1, j));
  const bg = [0, 1, 2].map((k) => median(ring.map((c) => c[k])));
  const all = [];
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) all.push(at(i, j));
  const far = (c) => Math.abs(c[0] - bg[0]) + Math.abs(c[1] - bg[1]) + Math.abs(c[2] - bg[2]);
  all.sort((p, q) => far(q) - far(p));
  const top = all.slice(0, Math.max(3, Math.ceil(all.length * 0.03)));
  const fg = [0, 1, 2].map((k) => Math.round(top.reduce((s, c) => s + c[k], 0) / top.length));
  if (far(fg) < 40) throw new Error('这块区域里看不出文字（字色和底色太接近），检查坐标');
  const T0 = coverage(im.rgba, im.w, x, y, w, h, bg, fg);
  const box = inkBox(T0, w, h);
  if (!box) throw new Error('这块区域里没有文字，检查坐标');
  const touch = [
    [box.x === 0, '左'],
    [box.x + box.w === w, '右'],
    [box.y === 0, '上'],
    [box.y + box.h === h, '下'],
  ].flatMap(([on, name]) => (on ? [name] : []));
  const T = coverage(im.rgba, im.w, x + box.x, y + box.y, box.w, box.h, bg, fg);
  const total = T.reduce((s, v) => s + v, 0);

  const cjk = /[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(text);
  const latin = /[\u0021-\u024f]/.test(text);
  // 哪些字体真的装了；每种字体 × 字重在 100px 时的墨迹宽高 → 反推字号
  const found = await pg.eval(`(()=>{
    const g=document.createElement('canvas').getContext('2d');
    const text=${JSON.stringify(text)};
    const wide=(f)=>{g.font='72px '+f;return g.measureText('mmMwWli10@字体检测永').width};
    const generic=/^(system-ui|ui-rounded|ui-monospace|BlinkMacSystemFont)$/;
    const q=(n)=>generic.test(n)?n:JSON.stringify(n);
    const has=(n)=>generic.test(n)||['monospace','serif'].some((b)=>wide(q(n)+','+b)!==wide(b));
    const L=${JSON.stringify(families || LATIN)}.filter(has),C=${JSON.stringify(families ? [] : CJK)}.filter(has);
    const stacks=${cjk && latin} && C.length ? [...C.map((c)=>[c]),...L.flatMap((l)=>C.slice(0,3).map((c)=>[l,c]))] : ${cjk} && C.length ? C.map((c)=>[c]) : [...L,...C.slice(0,4)].map((l)=>[l]);
    // 画出来一模一样的写法先并成一组，只比一次
    const cv=document.createElement('canvas');cv.width=1400;cv.height=80;
    const h=cv.getContext('2d',{willReadFrequently:true});
    const print=(font)=>{h.clearRect(0,0,1400,80);h.font=font;h.fillText(text,8,56);
      const d=new Uint32Array(h.getImageData(0,0,1400,80).data.buffer);let v=2166136261;for(let i=0;i<d.length;i++)if(d[i])v=Math.imul(v^d[i]^i,16777619);return v};
    const out=[],by=new Map();
    for(const s of stacks)for(const wt of [100,200,300,400,500,600,700,800,900]){
      const fam=s.map(q).join(', ');
      const id=print(wt+' 48px '+fam),same=by.get(id);
      if(same){if(same.fam===fam)same.wts.push(wt);else if(!same.also.includes(fam))same.also.push(fam);continue}
      g.font=wt+' 100px '+fam;
      const m=g.measureText(text);
      const f={fam,wt,wts:[wt],also:[],iw:m.actualBoundingBoxRight+m.actualBoundingBoxLeft,ih:m.actualBoundingBoxAscent+m.actualBoundingBoxDescent};
      by.set(id,f);out.push(f);
    }
    // 数字等宽（tabular-nums）的写法：只有真会改变宽度的字体才另算一种
    if((text.match(/\\d/g)||[]).length>1){
      const mk=(f,tab)=>{const e=document.createElement('span');e.style.cssText='position:absolute;white-space:pre;font-size:100px'+(tab?';font-variant-numeric:tabular-nums':'');e.style.fontFamily=f.fam;e.style.fontWeight=f.wt;e.textContent=text;return e};
      const E=out.map((f)=>[mk(f),mk(f,true)]);document.body.replaceChildren(...E.flat());
      const D=E.map(([a,b])=>b.getBoundingClientRect().width-a.getBoundingClientRect().width);
      out.push(...out.flatMap((f,i)=>Math.abs(D[i])>0.5?[{...f,tab:true,iw:f.iw+D[i]}]:[]));
    }
    return out})()`);
  const [tw, th] = [box.w / dpr, box.h / dpr];
  const chars = [...text].length;
  const jobs = [];
  const seen = new Set();
  const add = (f, size, gap) => {
    const k = [f.fam, f.wt, size, gap, f.tab].join('|');
    if (size < 6 || size > 400 || seen.has(k)) return;
    seen.add(k);
    jobs.push({ ...f, size, gap });
  };
  for (const f of found) {
    if (!(f.iw > 0) || !(f.ih > 0)) continue;
    const s = (tw / f.iw) * 100;
    const v = (th / f.ih) * 100;
    if (Math.abs(s / v - 1) < 0.16)
      for (const c of [Math.round(s), Math.floor(s), Math.ceil(s), Math.round(s * 2) / 2]) if (Math.abs(c / s - 1) < 0.06) add(f, c, 0);
    // 宽高对不上：可能加了字距
    if (chars > 2)
      for (const c of [Math.round(v), Math.floor(v), Math.ceil(v)]) {
        const gap = (tw - (f.iw * c) / 100) / (chars - 1);
        if (Math.abs(gap) > 0.12 && Math.abs(gap) < c * 0.3) add(f, c, Math.round(gap * 20) / 20);
      }
  }
  const cw = Math.ceil(tw * 1.12) + 16;
  const ch = Math.ceil(th * 2.2) + 10;
  const cols = Math.max(1, Math.floor(2400 / cw));
  const rows = Math.max(1, Math.floor(Math.min(4000, 16000 / dpr) / ch));
  const rgb = (c) => `rgb(${c.join(',')})`;
  const soft = (A, W1, H1) => {
    // 横向轻微模糊：字落在半个像素上时，边缘深浅会变，先不计较
    const o = new Float32Array(A.length);
    for (let v = 0; v < H1; v++)
      for (let u = 0; u < W1; u++) {
        const i = v * W1 + u;
        o[i] = A[i] / 2 + ((u ? A[i - 1] : 0) + (u < W1 - 1 ? A[i + 1] : 0)) / 4;
      }
    return o;
  };
  /** 一批写法画在一页上，逐个和截图里的字比。返回 [写法, 差异] */
  const score = async (list, blur) => {
    const done = [];
    const want = blur ? soft(T, box.w, box.h) : T;
    for (let p = 0; p < list.length; p += cols * rows) {
      const part = list.slice(p, p + cols * rows);
      await pg.size(2400, Math.ceil(part.length / cols) * ch, dpr);
      await pg.eval(`(async()=>{
        const J=${JSON.stringify(part.map(({ fam, wt, size, gap, sub, tab }) => ({ fam, wt, size, gap, sub, tab })))},text=${JSON.stringify(text)};
        document.body.style.cssText='margin:0;background:${rgb(bg)};color:${rgb(fg)}';
        document.body.replaceChildren(...J.map((j,i)=>{const d=document.createElement('div');
          d.style.cssText='position:absolute;white-space:pre;overflow:hidden;box-sizing:border-box;width:${cw}px;height:${ch}px;line-height:${ch}px;left:'+(i%${cols})*${cw}+'px;top:'+Math.floor(i/${cols})*${ch}+'px;padding-left:'+(6+(j.sub||0))+'px';
          d.style.fontFamily=j.fam;d.style.fontWeight=j.wt;d.style.fontSize=j.size+'px';if(j.gap)d.style.letterSpacing=j.gap+'px';if(j.tab)d.style.fontVariantNumeric='tabular-nums';d.textContent=text;return d}));
        await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))})()`);
      const shot = decodePNG(await pg.shot(), true);
      part.forEach((j, i) => {
        const [W1, H1] = [Math.round(cw * dpr), Math.round(ch * dpr)];
        let C = coverage(shot.rgba, shot.w, Math.round((i % cols) * cw * dpr), Math.round(Math.floor(i / cols) * ch * dpr), W1, H1, bg, fg);
        const b = inkBox(C, W1, H1);
        if (!b || Math.abs(b.w - box.w) > Math.max(3, box.w * 0.05) || Math.abs(b.h - box.h) > Math.max(2, box.h * 0.15)) return;
        if (blur) C = soft(C, W1, H1);
        let best = Infinity;
        for (const dy of [-1, 0, 1])
          for (const dx of [-1, 0, 1]) {
            let e = 0;
            for (let v = 0; v < box.h && e < best; v++)
              for (let u = 0; u < box.w; u++) {
                const a = b.x + dx + u;
                const c = b.y + dy + v;
                e += Math.abs(want[v * box.w + u] - (a >= 0 && c >= 0 && a < W1 && c < H1 ? C[c * W1 + a] : 0));
              }
            best = Math.min(best, e);
          }
        done.push({ ...j, off: best / total });
      });
    }
    return done.sort((a, b) => a.off - b.off || a.wt - b.wt);
  };
  // 先粗筛，再把靠前的放到 0、¼、½、¾ 像素的位置上细比
  const first = (await score(jobs, true)).slice(0, 48);
  if (quick) return first[0]?.off ?? 1;
  const fine = await score(
    first.flatMap((j) => [0, 0.25, 0.5, 0.75].map((sub) => ({ ...j, sub }))),
    false,
  );
  const taken = new Set();
  const done = fine.filter((j) => {
    const k = [j.fam, j.wt, j.size, j.gap, j.tab].join('|');
    return !taken.has(k) && taken.add(k);
  });
  const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
  return { color: hex(fg), bg: hex(bg), box: { x: x + box.x, y: y + box.y, w: box.w, h: box.h }, tried: jobs.length, touch, list: done.slice(0, 40) };
}
