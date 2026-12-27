// 认出柱状图：柱子常被折线、圆点、数值标签切碎，按色块找方块会得到一堆碎片。
// 这里反过来做：先找一排等宽、同底、高矮不一的东西，再沿每根柱子扫几条竖线，把柱顶量到零点几个像素
import { onlyColor, runs } from './scan.mjs';

const gap = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const median = (l) => l.slice().sort((a, b) => a - b)[l.length >> 1];
const r2 = (v) => Math.round(v * 100) / 100;

const turn = ({ w, h, rgba }) => {
  const out = new Uint8Array(rgba.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) out[(x * h + y) * 4 + c] = rgba[(y * w + x) * 4 + c];
  return { w: h, h: w, rgba: out };
};
const flip = (r) => ({ ...r, x: r.y, y: r.x, w: r.h, h: r.w });

/** 竖着的柱子（柱底在下）。rects = 按色块找到的方块 */
function upright(im, rects) {
  const pool = rects.filter((r) => r.w >= 3 && r.h >= 5 && r.w < im.w * 0.5 && r.h < im.h * 0.95);
  let floor = null;
  for (const r of pool) {
    const n = pool.filter((q) => Math.abs(q.y + q.h - r.y - r.h) <= 2).length;
    if (n >= 3 && (!floor || n > floor.n)) floor = { n, y: r.y + r.h };
  }
  if (!floor) return null;
  const row = pool.filter((q) => Math.abs(q.y + q.h - floor.y) <= 2);
  const [x0, x1] = [Math.min(...row.map((r) => r.x)), Math.max(...row.map((r) => r.x + r.w))];
  const pad = Math.max(12, (x1 - x0) * 0.12);
  const flat = runs(im, 'x', floor.y - 5, x0 - pad, x1 + pad);
  const solid = flat.list.filter((r) => !r.thin && r.size >= 3);
  if (solid.length < 3) return null;
  const wide = median(solid.map((r) => r.size));
  const cols = solid.filter((r) => Math.abs(r.size - wide) <= 1.2);
  if (cols.length < 3 || cols.length < solid.length * 0.7) return null;
  const top0 = Math.max(0, Math.min(...row.map((r) => r.y)) - Math.max(12, im.h * 0.04));
  // 起点要在柱子上方的空白处
  const scan = (x) => runs(im, 'y', x, top0, floor.y + 6);
  const lift = (c) => {
    const tops = [0.25, 0.4, 0.6, 0.75].map((t) => {
      const got = scan(c.from + c.size * t);
      if (gap(got.base, flat.base) > 12) return null;
      const one = onlyColor(got, c.color);
      // 颜色沿高度在变（渐变柱）：从柱底往上，一段接一段、颜色慢慢变的都算
      const L = got.list;
      let i = L.length - 1;
      while (i >= 0 && (L[i].from > floor.y - 2.5 || (L[i].to < floor.y - 4 && L[i].size < 3))) i--;
      const foot = i >= 0 && L[i].to > floor.y - 4 && gap(L[i].color, c.color) < 60 ? L[i].to : null;
      while (i > 0 && L[i].from - L[i - 1].to < 1.5 && gap(L[i].color, L[i - 1].color) < 40) i--;
      const solid = one && one.to > floor.y - 4 ? one : null;
      if (!solid && foot === null) return null;
      return { top: Math.min(solid?.from ?? 1e9, foot === null ? 1e9 : L[i].from), foot: solid?.to ?? foot };
    });
    const ok = tops.filter(Boolean);
    if (ok.length < 2) return null;
    const [top, foot] = [median(ok.map((v) => v.top)), median(ok.map((v) => v.foot))];
    // 柱底也可能是圆角：左右边在柱子当中再量一次
    let [x, w] = [c.from, c.size];
    for (const t of [0.35, 0.5, 0.65]) {
      const r = runs(im, 'x', foot - (foot - top) * t, x - 10, x + w + 10).list.filter((q) => !q.thin && q.size > w && q.size < w + 6);
      if (r.length === 1) [x, w] = [r[0].from, r[0].size];
    }
    return { x: r2(x), w: r2(w), top: r2(top), foot: r2(foot), rgb: c.color, color: hex(c.color) };
  };
  const bars = cols.map(lift);
  const good = bars.filter(Boolean);
  if (good.length < 3 || good.length < cols.length * 0.7) return null;
  if (new Set(good.map((b) => Math.round(b.top / 3))).size < 3) return null; // 一样高的一排：是按钮、卡片，不是柱状图
  // 很矮的柱子（几个像素高）上面那条横线扫不到：按间距往两头找
  const pace = good.length > 2 ? median(good.slice(1).map((b, i) => b.x - good[i].x)) : 0;
  if (pace > 3 && new Set(good.map((b) => b.color)).size === 1)
    for (const way of [-1, 1])
      for (let k = 0; k < 200; k++) {
        const end = way < 0 ? good[0] : good[good.length - 1];
        const x = end.x + way * pace;
        if (x < 1 || x + end.w > im.w - 1) break;
        const L = scan(x + end.w / 2).list.filter((r) => r.to > floor.y - 3 && r.from < floor.y - 1.5 && gap(r.color, end.rgb) < 40);
        const side = runs(im, 'x', floor.y - 2, x - 3, x + end.w + 3).list.filter((r) => Math.abs(r.size - end.w) < 1.5);
        if (!L.length || !side.length) break;
        good[way < 0 ? 'unshift' : 'push']({ ...end, x: r2(side[0].from), w: r2(side[0].size), top: r2(L[0].from), foot: r2(L[0].to) });
      }
  // 圆角：左上、右上角缺掉的面积 = 0.2146 r²，各柱取中位数，折线压着的角不影响
  const corner = [];
  for (const b of good)
    for (const side of [0, 1]) {
      const n = Math.min(24, Math.floor(b.w / 2), Math.floor(b.foot - b.top));
      const px = side ? Math.round(b.x + b.w) - n : Math.round(b.x);
      let lost = 0;
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
          const i = ((Math.ceil(b.top) + y) * im.w + px + x) * 4;
          const c = [im.rgba[i], im.rgba[i + 1], im.rgba[i + 2]];
          const len = flat.base.reduce((s, v, k) => s + (b.rgb[k] - v) ** 2, 0) || 1;
          lost += 1 - Math.max(0, Math.min(1, c.reduce((s, v, k) => s + (v - flat.base[k]) * (b.rgb[k] - flat.base[k]), 0) / len));
        }
      corner.push(Math.sqrt(Math.max(0, lost) / 0.2146));
    }
  const radius = median(corner);
  // 柱子之间的空当里扫几条竖线：到处都在同一高度出现的细线是刻度线
  const free = [];
  const high = Math.max(0, top0 - (floor.y - top0) * 0.5); // 最高的刻度线多半在最高的柱子上面
  for (let i = 0; i + 1 < good.length; i++) {
    const [a, b] = [good[i].x + good[i].w, good[i + 1].x];
    if (b - a > 3)
      for (const t of [0.2, 0.35, 0.5, 0.65, 0.8]) free.push(runs(im, 'y', a + (b - a) * t, high, floor.y + 6).list.filter((r) => r.size <= 3.2));
  }
  const ticks = [];
  for (const r of free.flat()) {
    const near = ticks.find((t) => Math.abs(t.y - r.mid) < 0.8);
    if (near) near.n++;
    else ticks.push({ y: r.mid, n: 1, color: hex(r.color), size: r.size });
  }
  const grid = ticks.filter((t) => t.n >= Math.max(3, free.length * 0.3)).sort((a, b) => a.y - b.y);
  // 坐标轴压着柱底：柱底以轴线的中心为准
  let feet = median(good.map((b) => b.foot));
  const axis = grid.find((t) => Math.abs(t.y - feet) < 1.2);
  if (axis) feet = axis.y;
  // 压在柱子上的折线：每根柱子中线上，既不是底色也不是柱子的颜色，出现得最多的那个颜色
  const mids = good.map((b) => scan(b.x + b.w / 2));
  const seen = [];
  mids.forEach((m, i) => {
    const mine = new Map();
    for (const r of m.list) {
      if (r.size > 30 || gap(r.color, flat.base) < 40 || gap(r.color, good[i].rgb) < 40 || grid.some((t) => Math.abs(t.y - r.mid) < 1.5)) continue;
      let s = seen.find((v) => gap(v.rgb, r.color) < 14);
      if (!s) seen.push((s = { rgb: r.color, n: 0, w: 0 }));
      s.w += r.size;
      mine.set(s, (mine.get(s) || 0) + 1);
    }
    for (const [s, k] of mine) if (k <= 2) s.n++; // 线穿过去是一段，空心圆点是两段；更多段的是数值标签的笔画
  });
  const best = seen.sort((a, b) => b.n - a.n || b.w - a.w)[0];
  let line = null;
  if (best && best.n >= good.length * 0.7)
    line = { color: hex(best.rgb), y: mids.map((m) => onlyColor(m, best.rgb)).map((v) => (v && v.size < 40 ? r2(v.mid) : null)) };
  if (line && line.y.filter((v) => v !== null).length < good.length * 0.6) line = null;
  const step = good.length > 1 ? median(good.slice(1).map((b, i) => b.x - good[i].x)) : 0;
  return {
    bars: good.map(({ rgb: _, ...b }) => ({ ...b, foot: r2(feet) })),
    base: hex(flat.base),
    foot: r2(feet),
    width: r2(median(good.map((b) => b.w))),
    step: r2(step),
    radius: radius < 1 ? 0 : Math.round(radius * 2) / 2,
    grid: grid.map((t) => ({ y: r2(t.y), color: t.color })),
    line,
  };
}

/**
 * → { way: 'y' 竖柱 | 'x' 横条, bars: [{ x, w, top, foot, color }], foot, width, step, radius, grid, line, rects, eats }，不是柱状图就是 null。
 * 横条图的 x、top 等是转置以后的：x 是条的上沿，top 是条的右端
 */
export function barChart(im, rects) {
  const up = upright(im, rects);
  if (up) {
    const list = up.bars.map((b) => ({
      x: b.x,
      y: b.top,
      w: b.w,
      h: r2(b.foot - b.top),
      color: b.color,
      ...(up.radius ? { radius: [up.radius, up.radius, 0, 0] } : {}),
      ...shade(b, up, rects),
      bar: true,
    }));
    return { way: 'y', ...up, rects: list, eats: eater(up, (r) => r) };
  }
  // 横条：转 90° 再左右镜像（条的起点在左边 → 在下面），量完再转回来
  const M = turn(im);
  const mirror = { w: M.w, h: M.h, rgba: new Uint8Array(M.rgba.length) };
  for (let y = 0; y < M.h; y++) mirror.rgba.set(M.rgba.subarray((M.h - 1 - y) * M.w * 4, (M.h - y) * M.w * 4), y * M.w * 4);
  const go = (r) => {
    const f = flip(r);
    return { ...f, y: M.h - f.y - f.h };
  };
  const side = upright(mirror, rects.map(go));
  if (!side) return null;
  const list = side.bars.map((b) => ({
    x: r2(M.h - b.foot),
    y: b.x,
    w: r2(b.foot - b.top),
    h: b.w,
    color: b.color,
    ...(side.radius ? { radius: [0, side.radius, side.radius, 0] } : {}),
    bar: true,
  }));
  const back = (v) => r2(M.h - v);
  return {
    way: 'x',
    ...side,
    bars: side.bars.map((b) => ({ ...b, top: back(b.top), foot: back(b.foot) })),
    foot: back(side.foot),
    grid: side.grid.map((t) => ({ ...t, y: back(t.y) })).reverse(),
    line: side.line && { ...side.line, y: side.line.y.map((v) => (v === null ? null : back(v))) },
    rects: list,
    eats: eater(side, go),
  };
}
/** 渐变柱：颜色和圆角用按色块找到的那一份 */
function shade(b, c, rects) {
  const r = rects.find(
    (q) => q.gradient && Math.abs(q.x - b.x) < 1.6 && Math.abs(q.w - b.w) < 1.6 && Math.abs(q.y - b.top) < 1.6 && Math.abs(q.y + q.h - c.foot) < 3,
  );
  return r ? { gradient: r.gradient, radius: r.radius } : {};
}
/** 原来那些碎片（柱子的残段、柱子之间的空当、柱顶的半透明边）该不该扔掉 */
function eater(c, go) {
  const [x0, x1] = [c.bars[0].x, c.bars[c.bars.length - 1].x + c.width];
  const top = Math.min(...c.bars.map((b) => b.top));
  return (r) => {
    const q = go(r);
    if (q.x < x0 - 2 || q.x + q.w > x1 + 2 || q.y < top - 4 || q.y + q.h > c.foot + 3) return false;
    if (c.bars.some((b) => Math.abs(q.x - b.x - b.w) <= 1.5 || Math.abs(q.x + q.w - b.x) <= 1.5)) return true;
    return Math.abs(q.y + q.h - c.foot) <= 3 || c.bars.some((b) => q.x >= b.x - 1.5 && q.x + q.w <= b.x + b.w + 1.5 && q.y >= b.top - 2);
  };
}

/**
 * 饼图、环图、进度环：label / comps 来自 flood()。
 * 找出共用一个圆心的几块扇形 → {x, y, r, r0, gap, parts: [{color, from, to, share}]}，角度从 12 点方向顺时针
 */
export function ringCharts(im, label, comps, skip) {
  const { w: W, h: H, rgba: px } = im;
  const at = (x, y) => {
    const [u, v] = [Math.max(0, Math.min(W - 1.001, x - 0.5)), Math.max(0, Math.min(H - 1.001, y - 0.5))];
    const [i, j] = [u | 0, v | 0];
    const [a, b] = [u - i, v - j];
    const p = (j * W + i) * 4;
    const [r, d] = [i + 1 < W ? 4 : 0, j + 1 < H ? W * 4 : 0];
    return [0, 1, 2].map((k) => (px[p + k] * (1 - a) + px[p + r + k] * a) * (1 - b) + (px[p + d + k] * (1 - a) + px[p + d + r + k] * a) * b);
  };
  const far = (a, b) => Math.max(...a.map((v, k) => Math.abs(v - b[k])));
  let seed = 7;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const arcs = [];
  const big = comps
    .map((c, id) => ({ c, id }))
    .filter(({ c, id }) => !skip[id] && c.n >= 120 && Math.max(c.x1 - c.x0, c.y1 - c.y0) >= 14)
    .sort((a, b) => b.c.n - a.c.n)
    .slice(0, 80);
  for (const { c, id } of big) {
    const rim = [];
    for (let y = c.y0; y <= c.y1; y++)
      for (let x = c.x0; x <= c.x1; x++) {
        const i = y * W + x;
        if (label[i] !== id) continue;
        if (x === 0 || y === 0 || x === W - 1 || y === H - 1) continue;
        if (label[i - 1] !== id || label[i + 1] !== id || label[i - W] !== id || label[i + W] !== id) rim.push([x + 0.5, y + 0.5]);
      }
    if (rim.length < 24) continue;
    const few = rim.length > 500 ? rim.filter((_, i) => i % Math.ceil(rim.length / 500) === 0) : rim;
    let best = null;
    for (let t = 0; t < 260; t++) {
      const o = circle(few[rnd(few.length)], few[rnd(few.length)], few[rnd(few.length)]);
      if (!o || o.r < 18 || o.r > Math.max(W, H)) continue;
      let n = 0;
      for (const [x, y] of few) if (Math.abs(Math.hypot(x - o.x, y - o.y) - o.r) < 0.8) n++;
      if (!best || n > best.n) best = { ...o, n };
    }
    if (best && best.n > few.length * 0.28) arcs.push({ ...best, id, c });
  }
  const out = [];
  for (const a of arcs.sort((p, q) => q.n - p.n)) {
    if (out.some((o) => Math.hypot(o.x - a.x, o.y - a.y) < o.r)) continue;
    let mates = arcs.filter((b) => Math.hypot(a.x - b.x, a.y - b.y) < Math.max(2.5, a.r * 0.04));
    const top = Math.max(...mates.map((b) => b.r));
    const bar = at(a.x, a.y - top - 5); // 圆外的底色；环中间的空洞也是这个颜色
    mates = mates.filter(
      (b) =>
        far(
          b.c.sum.map((v) => v / b.c.n),
          bar,
        ) > 10,
    );
    if (mates.length < 2) continue;
    const sum = mates.reduce((n, b) => n + b.n, 0);
    let [cx, cy] = ['x', 'y'].map((k) => mates.reduce((n, b) => n + b[k] * b.n, 0) / sum);
    // 每个方向上，从圆心往外看颜色落在哪一段半径里
    const ids = new Set(mates.map((b) => b.id));
    const inner = [];
    const outer = [];
    for (let g = 0; g < 360; g += 2) {
      const [ux, uy] = [Math.sin((g * Math.PI) / 180), -Math.cos((g * Math.PI) / 180)];
      let [r0, r1] = [0, 0];
      for (let r = 0.5; r < Math.min(W, H); r += 0.5) {
        const [x, y] = [Math.floor(cx + ux * r), Math.floor(cy + uy * r)];
        if (x < 0 || y < 0 || x >= W || y >= H) break;
        if (!ids.has(label[y * W + x])) continue;
        r0 ||= r;
        r1 = r;
      }
      if (r1) {
        inner.push(r0);
        outer.push(r1);
      }
    }
    if (outer.length < 30) continue;
    const mid = (l) => l.sort((p, q) => p - q)[l.length >> 1];
    let [r0, r1] = [mid(inner), mid(outer)];
    if (r0 < r1 * 0.12) r0 = 0;
    if (r1 - r0 < 4) continue;
    // 每块单独定的圆心都往自己那边偏一点：沿各个方向量外沿，整圈一起重新定
    const spoke = (g, r) => at(cx + r * Math.sin((g * Math.PI) / 180), cy - r * Math.cos((g * Math.PI) / 180));
    const rimAt = (g, r, way) => {
      const [a, b] = [spoke(g, r - way * 2.5), spoke(g, r + way * 2.5)];
      if (far(a, b) < 20) return 0;
      let best = [1e9, 0];
      for (let q = r - 2.5; q <= r + 2.5; q += 0.05) {
        const c = spoke(g, q);
        const miss = Math.abs(dist(c, a) - dist(c, b));
        if (miss < best[0]) best = [miss, q];
      }
      return best[1];
    };
    for (let turn = 0; turn < 2; turn++) {
      const P = [];
      for (let g = 0; g < 360; g += 2) {
        const r = rimAt(g, r1, 1);
        if (r) P.push([Math.sin((g * Math.PI) / 180) * r, -Math.cos((g * Math.PI) / 180) * r]);
      }
      if (P.length < 30) break;
      // x² + y² = 2ax + 2by + c 的最小二乘
      const m = [0, 0, 0, 0, 0, 0, 0, 0];
      for (const [x, y] of P) {
        const z = x * x + y * y;
        [x * x, x * y, y * y, x, y, x * z, y * z, z].forEach((v, k) => (m[k] += v / P.length));
      }
      const [sxx, sxy, syy, sx, sy, sxz, syz, sz] = m;
      const [A, B, C, D, E] = [sxx - sx * sx, sxy - sx * sy, syy - sy * sy, (sxz - sx * sz) / 2, (syz - sy * sz) / 2];
      const det = A * C - B * B;
      if (Math.abs(det) < 1e-9) break;
      const [dx, dy] = [(D * C - E * B) / det, (A * E - B * D) / det];
      if (Math.hypot(dx, dy) > 3) break;
      r1 = Math.sqrt(sz - 2 * dx * sx - 2 * dy * sy + dx * dx + dy * dy);
      cx += dx;
      cy += dy;
      if (r0) {
        const Q = [];
        for (let g = 0; g < 360; g += 2) Q.push(rimAt(g, r0, -1));
        const on = Q.filter(Boolean);
        if (on.length > 20) r0 = mid(on);
      }
    }
    const ring = (r) => (g) => at(cx + r * Math.sin((g * Math.PI) / 180), cy - r * Math.cos((g * Math.PI) / 180));
    // 沿圆周切成一段一段。扇形上可能压着数字，换几个半径，取切得最少的那次
    const step = Math.min(0.5, 20 / r1);
    const n = Math.round(360 / step);
    let wide = [];
    let see = null;
    let way = 0;
    for (const share of r0 ? [0.5, 0.25, 0.75] : [0.86, 0.72, 0.55, 0.4]) {
      const look = ring(r0 + (r1 - r0) * share);
      const col = Array.from({ length: n }, (_, i) => look((i * 360) / n));
      const same = (i, j) => far(col[((i % n) + n) % n], col[((j % n) + n) % n]) < 9;
      let from = 0;
      while (from < n && same(from, from - 1)) from++;
      if (from === n) continue;
      const cuts = [];
      for (let i = from; i < from + n;) {
        let j = i + 1;
        while (j < from + n && same(j, j - 1) && far(col[j % n], col[((i + j) >> 1) % n]) < 24) j++;
        cuts.push({ a: i, b: j, c: col[((i + j) >> 1) % n] });
        i = j;
      }
      const list = cuts.filter((s) => (s.b - s.a) * (360 / n) * (Math.PI / 180) * r1 > 3);
      for (let k = list.length - 1; k > 0; k--)
        if (far(list[k].c, list[k - 1].c) < 8) {
          list[k - 1].b = list[k].b;
          list.splice(k, 1);
        }
      if (list.length > 1 && far(list[0].c, list[list.length - 1].c) < 8) {
        list[0].a = list.pop().a - n;
      }
      if (list.length > 1 && (!see || list.length < wide.length)) [wide, see, way] = [list, look, share];
    }
    if (wide.length < 2 || wide.length > 40) continue;
    // 相邻两段之间：夹着一条细线（分隔线）取它的中间，否则取两种颜色各半的地方
    const marks = wide.map((s, k) => {
      const t = wide[(k + 1) % wide.length];
      const lo = s.b - 1;
      const hi = t.a + (k + 1 === wide.length ? n : 0);
      if (hi - lo > n / 8) return { g: lo, w: 0 };
      const fine = [];
      for (let g = lo - 1; g <= hi + 1; g += 0.1) fine.push([g, see((g * 360) / n)]);
      const cut = fine.filter(([, c]) => far(c, s.c) > 0 && far(c, bar) < Math.min(far(s.c, bar), far(t.c, bar)) * 0.5);
      if (cut.length > 2) return { g: (cut[0][0] + cut[cut.length - 1][0]) / 2, w: ((cut[cut.length - 1][0] - cut[0][0] + 0.1) * 360) / n };
      const half = fine.reduce(
        (b, v) => (Math.abs(dist(v[1], s.c) - dist(v[1], t.c)) < Math.abs(dist(b[1], s.c) - dist(b[1], t.c)) ? v : b),
        fine[0],
      );
      return { g: half[0], w: 0 };
    });
    let parts = wide.map((s, k) => {
      const a = marks[(k + wide.length - 1) % wide.length];
      const b = marks[k];
      const fix = (g) => ((((g * 360) / n) % 360) + 360) % 360;
      const [p, q] = [fix(a.g - (k ? 0 : n)), fix(b.g)];
      const span = (((q - p) % 360) + 360) % 360;
      return { color: hexOf(s.c), rgb: s.c, from: p, span };
    });
    if (new Set(parts.map((p) => p.color)).size < 2) continue;
    // 拿这套扇形去预测整个圆环的颜色，对不上就不是图表
    let [ok, all] = [0, 0];
    for (let r = Math.max(4, r0 + 2); r < r1 - 1.5; r += Math.max(1, (r1 - r0) / 12)) {
      const look = ring(r);
      for (const p of parts)
        for (let k = 1; k < 12; k++) {
          const g = p.from + (p.span * k) / 12;
          if (Math.min(k, 12 - k) * (p.span / 12) * (Math.PI / 180) * r < 2.5) continue;
          all++;
          if (far(look(g), p.rgb) < 14) ok++;
        }
    }
    if (all < 20 || ok < all * 0.82) continue;
    const seps = marks.filter((m) => m.w).map((m) => m.w * (Math.PI / 180) * (r0 + (r1 - r0) * way));
    // 底色那一段是空着的（半圆仪表盘），不算一份
    parts = parts.filter((p) => far(p.rgb, bar) > 6);
    if (parts.length < 2) continue;
    const total = parts.reduce((s, p) => s + p.span, 0);
    // 从 12 点方向起；不满一圈的（仪表盘）从空档后面那一份起
    const near = (a, b) => Math.min(Math.abs(a - b) % 360, 360 - (Math.abs(a - b) % 360));
    const open = total < 350 ? parts.findIndex((p) => !parts.some((q) => q !== p && near(q.from + q.span, p.from) < 2)) : -1;
    const first = open >= 0 ? open : parts.reduce((b, p, i) => (near(p.from, 0) < near(parts[b].from, 0) ? i : b), 0);
    const turnOf = (v) => (near(v, 0) < 0.35 ? 0 : v % 360);
    // 太小、没单独认出来的那几份也算进来
    comps.forEach((c, id) => {
      if (c.n < 20 || c.x0 < cx - r1 - 3 || c.y0 < cy - r1 - 3 || c.x1 > cx + r1 + 3 || c.y1 > cy + r1 + 3) return;
      const own = c.sum.map((v) => v / c.n);
      if (parts.some((p) => far(p.rgb, own) < 12)) ids.add(id);
    });
    out.push({
      x: +cx.toFixed(1),
      y: +cy.toFixed(1),
      r: +r1.toFixed(1),
      r0: +r0.toFixed(1),
      gap: seps.length > parts.length * 0.5 ? +mid(seps).toFixed(1) : 0,
      ids: [...ids],
      parts: [...parts.slice(first), ...parts.slice(0, first)].map((p) => ({
        color: p.color,
        from: +turnOf(p.from).toFixed(1),
        to: +(turnOf(p.from + p.span) || 360).toFixed(1),
        share: +((p.span / total) * 100).toFixed(1),
      })),
    });
  }
  return out;
}
const dist = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));
const hexOf = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
function circle([ax, ay], [bx, by], [cx, cy]) {
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-6) return null;
  const [a, b, c] = [ax * ax + ay * ay, bx * bx + by * by, cx * cx + cy * cy];
  const x = (a * (by - cy) + b * (cy - ay) + c * (ay - by)) / d;
  const y = (a * (cx - bx) + b * (ax - cx) + c * (bx - ax)) / d;
  return { x, y, r: Math.hypot(ax - x, ay - y) };
}
