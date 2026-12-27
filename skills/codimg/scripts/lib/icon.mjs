// 简单图形（图标、线条 logo）→ 干净的 SVG：线条写成真的描边（中心线 + 线宽），再对着原图把每个数字校准到最贴
import { launch } from './chrome.mjs';
import { fitSVG, refine, simplify, split } from './fit.mjs';
import { strokeDraft } from './stroke.mjs';
import { toSVG } from './out.mjs';
import { unpack } from './render.mjs';
import { resize } from './sheet.mjs';

export const openPage = async () => {
  const pg = await launch({ width: 400, height: 300 });
  await pg.goto('about:blank');
  return pg;
};
/** 离纯白、纯黑只差一点的颜色，就是纯白、纯黑 */
const clean = (svg) =>
  svg.replace(/#([0-9a-f]{6})\b/g, (h, s) => {
    const c = [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
    return c.every((v) => v >= 252) ? '#ffffff' : c.every((v) => v <= 3) ? '#000000' : h;
  });

/**
 * traceImage 的结果 r + 原图 im → { svg, kind: 'stroke' | 'fill', strokes, shapes, err, fitted }
 * 描边版和填色版都对着原图量一遍误差，描边版差不多贴才用它；图形多的（插画、照片）原样返回
 */
export async function neatSVG(r, im, { title = '', alpha = false, page } = {}) {
  const plain = toSVG(r.data, { title });
  const art = unpack(r.data);
  const count = (s) => (s.match(/<(path|circle|ellipse|rect|polygon)\b/g) || []).length;
  const asis = { svg: plain, kind: 'fill', shapes: count(plain) };
  if (r.style !== 'ink' || art.regions.length > 160) return asis;
  const draft = strokeDraft(art, title);
  const size = split(plain).vars.length;
  if (!size) return asis;
  const few = size <= 150;
  if (!draft && !few) return asis;
  // 大图缩小了校：几百像素已经能把位置定到 0.1 像素以内
  const k = Math.sqrt(90000 / (im.w * im.h));
  if (k < 1) im = resize(im, Math.round(im.w * k), Math.round(im.h * k));
  const paper = r.ground || (alpha ? null : [255, 255, 255]);
  const pg = page || (await openPage());
  try {
    let best = null;
    let base = await fitSVG(pg, plain, im, { paper, soft: [], neatly: false });
    if (draft && split(draft.drafts[0]).vars.length <= 400) {
      best = { ...(await refine(pg, draft, im, { paper, goal: k < 1 ? base.last : 0 })), kind: 'stroke', strokes: draft.strokes };
      base = await fitSVG(pg, plain, im, { paper, soft: [], neatly: false, mute: best.mute }); // 两边忽略同样的杂点再比
    }
    if (few && (!best || best.last > base.last)) {
      const one = await fitSVG(pg, plain, im, { paper, soft: [0.8, 0.5], rounds: 4, neatly: false, again: true, budget: 4000 });
      const two = await simplify(pg, one.raw, im, { paper, mute: one.mute, hw: 2, time: 4000 });
      const three = await fitSVG(pg, two.text, im, { paper, soft: [0.5], rounds: 3, again: true, budget: 3000 });
      if (three.last < base.last && (!best || three.last < best.last * 0.8)) best = { ...three, kind: 'fill' };
    }
    if (!best || best.last > base.last * 1.15 + 0.3) return { ...asis, err: base.last };
    return { svg: clean(best.text), kind: best.kind, strokes: best.strokes, shapes: count(best.text), err: best.last, fitted: true };
  } finally {
    if (!page) await pg.close();
  }
}

/** 同一套图标的线应该一样粗：差不多粗细的统一成一个数，离整数、半数很近就取整 */
export function sameWidth(list) {
  const all = [];
  for (const s of list) for (const m of s.matchAll(/stroke-width="([\d.]+)"/g)) all.push(+m[1]);
  const groups = [];
  for (const v of all.sort((a, b) => a - b)) {
    const g = groups[groups.length - 1];
    if (g && v <= g[0] * 1.05) g.push(v);
    else groups.push([v]);
  }
  const want = new Map();
  for (const g of groups) {
    const mid = g[g.length >> 1];
    const round = Math.round(mid * 2) / 2;
    const to = round && Math.abs(round - mid) < mid * 0.02 ? round : mid;
    for (const v of g) want.set(v, to);
  }
  return list.map((s) => s.replace(/stroke-width="([\d.]+)"/g, (_, v) => `stroke-width="${want.get(+v)}"`));
}

/** 一批 SVG 里差不多的颜色统一成一个：同一套图标的线条应该是同一个色号，各自描出来会差一两级 */
export function share(list, near = 12) {
  const all = new Map();
  for (const s of list)
    for (const h of new Set(s.match(/#[0-9a-f]{6}\b/g) || [])) {
      if (!all.has(h)) all.set(h, { c: [0, 2, 4].map((i) => parseInt(h.slice(1 + i, 3 + i), 16)), n: 0 });
      all.get(h).n++;
    }
  const groups = [];
  for (const [h, v] of [...all].sort((a, b) => b[1].n - a[1].n)) {
    const g = groups.find((g) => Math.max(...g.c.map((x, i) => Math.abs(x - v.c[i]))) <= near);
    if (g) g.list.push([h, v]);
    else groups.push({ c: v.c, list: [[h, v]] });
  }
  const to = new Map();
  for (const g of groups) {
    // 各通道的加权中位数；纯白、纯黑优先
    const pure = g.list.find(([h]) => h === '#ffffff' || h === '#000000');
    const mid = [0, 1, 2].map((i) => {
      const v = g.list.flatMap(([, v]) => Array(v.n).fill(v.c[i])).sort((a, b) => a - b);
      return v[v.length >> 1];
    });
    const hex = pure ? pure[0] : '#' + mid.map((v) => v.toString(16).padStart(2, '0')).join('');
    for (const [h] of g.list) to.set(h, hex);
  }
  return { list: list.map((s) => s.replace(/#[0-9a-f]{6}\b/g, (h) => to.get(h) || h)), colours: [...new Set(to.values())] };
}

/** 逐个改写 SVG 里的长度和坐标：f(数, 'x' | 'y' | 'len') → 新的数 */
function walk(text, f) {
  const NUM = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
  const kinds = { M: 'xy', L: 'xy', T: 'xy', H: 'x', V: 'y', C: 'xyxyxy', S: 'xyxy', Q: 'xyxy', A: 'rr---xy' };
  const path = (d) =>
    d.replace(/([a-z])([^a-z]*)/gi, (_, c, rest) => {
      const plan = kinds[c.toUpperCase()];
      if (!plan) return c;
      let k = 0;
      const nums = [];
      // 圆弧的两个开关可以连写成 11，得按位拆
      const src = c.toUpperCase() === 'A' ? rest.replace(/(\S+[\s,]+\S+[\s,]+\S+[\s,]+)([01])[\s,]*([01])[\s,]*/g, '$1 $2 $3 ') : rest;
      for (const m of src.match(NUM) || []) {
        const p = plan[k++ % plan.length];
        nums.push(p === '-' ? m : f(+m, p === 'r' || c !== c.toUpperCase() ? 'len' : p));
      }
      return c + nums.join(' ').replace(/ -/g, '-');
    });
  const AXIS = {
    x: 'x',
    cx: 'x',
    x1: 'x',
    x2: 'x',
    fx: 'x',
    y: 'y',
    cy: 'y',
    y1: 'y',
    y2: 'y',
    fy: 'y',
    r: 'len',
    rx: 'len',
    ry: 'len',
    width: 'len',
    height: 'len',
  };
  return text.replace(/<([a-zA-Z]+)((?:\s+[\w:-]+="[^"]*")*)/g, (tag, name, attrs) => {
    if (name === 'title') return tag;
    const share = /Gradient/.test(name) && !/userSpaceOnUse/.test(attrs);
    return `<${name}${attrs.replace(/([\w:-]+)="([^"]*)"/g, (a, key, v) => {
      if (key === 'stroke-width') return `${key}="${f(+v, 'len')}"`;
      if (key === 'd') return `d="${path(v)}"`;
      if (key === 'points') {
        let k = 0;
        return `points="${v.replace(NUM, (n) => f(+n, k++ % 2 ? 'y' : 'x'))}"`;
      }
      return name !== 'svg' && AXIS[key] && !share && /^[-+.\d]+$/.test(v) ? `${key}="${f(+v, AXIS[key])}"` : a;
    })}`;
  });
}

/**
 * 整套图标换到 G×G 的网格上（前端多用 24）：线宽换成常见的值，每个图标居中，坐标尽量落在整数、半数上。
 * ink = 每个图标有内容的范围 [x0, y0, x1, y1]，单位是现在的画布
 */
export function regrid(list, ink, G) {
  const count = new Map();
  for (const s of list) for (const m of s.matchAll(/stroke-width="([\d.]+)"/g)) count.set(+m[1], (count.get(+m[1]) || 0) + 1);
  const pen = [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
  const reach = Math.max(...ink.map(([a, b, c, d]) => Math.max(c - a, d - b)));
  const nice = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3, 3.5, 4, 5, 6, 8].map((w) => w * (G / 24));
  let s = (G * 22) / 24 / reach;
  if (pen) s = Math.max(...nice.map((w) => w / pen).filter((k) => reach * k <= G * 1.01), 0) || s;
  const SHAPE = /<(?:path|rect|circle|ellipse|line|poly\w+|\w+Gradient)\b[^>]*>/g;
  const near = (v) => Math.abs(v * 2 - Math.round(v * 2)) < 0.13; // 贴着整数或半数
  // 每个图标挪到格子正中，再微调到落在格子上的坐标最多
  const moves = list.map((text, i) => {
    const seen = { x: [], y: [] };
    walk(text, (v, kind) => (seen[kind]?.push(v), v));
    const [x0, y0, x1, y1] = ink[i];
    const put = {};
    for (const [axis, mid] of [
      ['x', (x0 + x1) / 2],
      ['y', (y0 + y1) / 2],
    ]) {
      const base = G / 2 - mid * s;
      let best = [-1, 0];
      for (let d = -0.75; d <= 0.751; d += 0.01) {
        let n = 0;
        for (const v of seen[axis]) {
          const u = v * s + base + d;
          const [one, half] = [Math.abs(u - Math.round(u)), Math.abs(u * 2 - Math.round(u * 2)) / 2];
          n += one < 0.035 ? 1 - one * 4 : half < 0.035 ? 0.55 - half * 4 : 0;
        }
        n -= Math.abs(d) * seen[axis].length * 0.15;
        if (n > best[0]) best = [n, d];
      }
      put[axis] = base + best[1];
    }
    return (v, kind) => v * s + (put[kind] ?? 0);
  });
  const nums = (tag, move) => {
    const all = [];
    walk(tag, (v, kind) => (all.push(move(v, kind)), v));
    return all;
  };
  const most = (all) => all.filter(near).length > all.length * 0.62;
  const line = (tag) => !/ fill="#/.test(tag);
  // 线条大多落在格子上，说明原稿就是照这个网格画的，整套线条都归位；填色的曲线逐个看，不在格子上的照实写，免得抖
  const drawn = most(list.flatMap((t, i) => (t.match(SHAPE) || []).filter(line).flatMap((tag) => nums(tag, moves[i]))));
  const out = list.map((text, i) =>
    text
      .replace(SHAPE, (tag) => {
        const on = (drawn && line(tag)) || most(nums(tag, moves[i]));
        const say = (v) => {
          const to = on && [1, 2, 4].map((k) => Math.round(v * k) / k).find((r, k) => Math.abs(r - v) <= [0.06, 0.05, 0.03][k]);
          return String(typeof to === 'number' ? to : +v.toFixed(2)).replace(/^(-?)0\./, '$1.');
        };
        const done = walk(tag, (v, kind) => say(moves[i](v, kind)));
        // 浏览器画单独一条圆头线，和画好几段的路径，走的是两套算法，圆头大小差零点一两像素；量出来的端点会偏这么多，也归到格子上
        const end = (v) => (Math.abs(v - Math.round(v)) <= 0.16 ? Math.round(v) : +v);
        return on
          ? done.replace(/ d="(M[^"Zz]*)"/, (_, d) => {
              const u = d
                .replace(/^M(\S+) (\S+?)L(\S+) (\S+?)(?=[A-Z]|$)/, (a, x, y, x2, y2) =>
                  x === x2 ? `M${x} ${y}V${y2}` : y === y2 ? `M${x} ${y}H${x2}` : a,
                )
                .replace(/^M(\S+) (\S+?)(?=([HV]))/, (_, x, y, c) => (c === 'V' ? `M${x} ${end(y)}` : `M${end(x)} ${y}`));
              return ` d="${u.replace(/([HV])([-\d.]+)$/, (_, c, v) => c + end(v))}"`;
            })
          : done;
      })
      .replace(/<svg[^>]*>/, (tag) =>
        tag
          .replace(/ (width|height)="[^"]*"/g, ` $1="${G}"`)
          .replace(/viewBox="[^"]*"/, `viewBox="0 0 ${G} ${G}"`)
          .replace(/stroke-width="([\d.]+)"/, (_, v) => `stroke-width="${+(v * s).toFixed(2)}"`),
      ),
  );
  return { list: out, scale: s, pen: pen ? +(pen * s).toFixed(2) : 0 };
}

/** 预览页：深浅两种底色，各种大小 */
export function iconPage(list, names, current) {
  const data = list.map((t, i) => [
    names[i],
    t
      .replace(/\s*<title>.*?<\/title>/s, '')
      .replace(/\b(id="|url\(#)/g, `$1i${i}-`)
      .replace(/\n\s*/g, ''),
  ]);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>图标预览</title>
<style>
  body { margin: 0; display: grid; grid-template-columns: 1fr 1fr; font: 14px/1.5 system-ui, sans-serif; }
  section { padding: 28px clamp(16px, 4vw, 48px); background: #fff; color: #1f2937; }
  section + section { background: #111827; color: #e5e7eb; }
  .row { display: flex; align-items: center; gap: 20px; padding: 10px 0; border-top: 1px solid rgb(128 128 128 / .2); }
  .row b { flex: 0 0 96px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; }
  .row svg { width: var(--s); height: var(--s); flex: none; }
  .hue { color: #2563eb; }
  section + section .hue { color: #38bdf8; }
  @media (max-width: 820px) { body { grid-template-columns: 1fr; } .row { gap: 12px; } .row b { flex-basis: 72px; } }
</style>
</head>
<body>
<section></section>
<section></section>
<script>
const icons = ${JSON.stringify(data, null, 1).replace(/<\//g, '<\\/')};
const sizes = [16, 20, 24, 32, 48, 72];
for (const box of document.querySelectorAll('section'))
  for (const [name, svg] of icons) {
    const row = box.appendChild(document.createElement('div'));
    row.className = 'row';
    row.innerHTML = '<b></b>' + sizes.map((s) => \`<span style="--s:\${s}px" class="\${s === 32 ? 'hue' : ''}">\${svg}</span>\`).join('');
    row.firstChild.textContent = name;
  }
</script>
</body>
</html>
`.replace(current ? /$^/ : /\n  \.hue \{[^}]*\}\n  section \+ section \.hue \{[^}]*\}/, '');
}
