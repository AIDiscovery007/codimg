// 量尺寸：从界面 / 海报 / 扁平图里量出矩形、分隔线、文字行的精确坐标与颜色。
// 用在「语义重建」路线：写 HTML/CSS/SVG 之前先拿到数字，而不是靠肉眼估。

import { barChart, ringCharts } from './bars.mjs';
import { edgeCSS } from './shadow.mjs';
import { drift, shifted } from './drift.mjs';
import { dechroma, dering } from './trace.mjs';

const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

/** 颜色几乎相同的相邻像素并成一块（渐变会自然连成一块） */
export function flood(px, W, H, tol) {
  const label = new Int32Array(W * H).fill(-1);
  const stack = new Int32Array(W * H);
  const comps = [];
  for (let seed = 0; seed < W * H; seed++) {
    if (label[seed] >= 0) continue;
    const id = comps.length;
    const c = { n: 0, x0: W, y0: H, x1: 0, y1: 0, sum: [0, 0, 0], alpha: 0 };
    let top = 0;
    stack[top++] = seed;
    label[seed] = id;
    while (top) {
      const i = stack[--top];
      const x = i % W;
      const y = (i / W) | 0;
      c.n++;
      if (x < c.x0) c.x0 = x;
      if (x > c.x1) c.x1 = x;
      if (y < c.y0) c.y0 = y;
      if (y > c.y1) c.y1 = y;
      for (let k = 0; k < 3; k++) c.sum[k] += px[i * 4 + k];
      c.alpha += px[i * 4 + 3] / 255;
      const go = (j) => {
        if (label[j] >= 0) return;
        const a = i * 4;
        const b = j * 4;
        for (let k = 0; k < 4; k++) if (Math.abs(px[a + k] - px[b + k]) > tol) return;
        label[j] = id;
        stack[top++] = j;
      };
      if (x > 0) go(i - 1);
      if (x < W - 1) go(i + 1);
      if (y > 0) go(i - W);
      if (y < H - 1) go(i + W);
    }
    comps.push(c);
  }
  return { label, comps };
}

/**
 * 有损压缩过的图：边被抹宽了，浅色卡片和底色之间能一步一步「爬」过去，只看相邻像素会漏成一片。
 * 先把陡的地方挡住，只灌平坦处；挡住的像素再归给颜色最接近的那一侧；都不像的才是笔画
 */
export function floodSoft(px, W, H, { tol = 3, steep = 5, near = 10 } = {}) {
  const N = W * H;
  const wall = new Uint8Array(N);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const cross = [i, x ? i - 1 : i, x < W - 1 ? i + 1 : i, y ? i - W : i, y < H - 1 ? i + W : i];
      for (let k = 0; k < 4 && !wall[i]; k++) {
        const v = cross.map((j) => px[j * 4 + k]);
        if (Math.max(v[0], v[1], v[2]) - Math.min(v[0], v[1], v[2]) > steep || Math.max(v[0], v[3], v[4]) - Math.min(v[0], v[3], v[4]) > steep)
          wall[i] = 1;
      }
    }
  const label = new Int32Array(N).fill(-1);
  const from = new Int32Array(N); // 归过来的像素：它是照哪个平坦像素的颜色归的
  const stack = new Int32Array(N);
  const size = [];
  const pour = (free, limit) => {
    for (let seed = 0; seed < N; seed++) {
      if (label[seed] >= 0 || !free(seed)) continue;
      const id = size.length;
      let top = 0;
      let n = 0;
      stack[top++] = seed;
      label[seed] = id;
      while (top) {
        const i = stack[--top];
        const x = i % W;
        from[i] = i;
        n++;
        for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
          if (j < 0 || j >= N || label[j] >= 0 || !free(j)) continue;
          let far = 0;
          for (let k = 0; k < 4; k++) far = Math.max(far, Math.abs(px[i * 4 + k] - px[j * 4 + k]));
          if (far > limit) continue;
          label[j] = id;
          stack[top++] = j;
        }
      }
      size.push(n);
    }
  };
  pour((i) => !wall[i], tol);
  // 太小的平坦处多半是笔画中间，不拿它当底
  for (let i = 0; i < N; i++) if (label[i] >= 0 && size[label[i]] < 30) label[i] = -1;
  for (let pass = 0; pass < 6; pass++) {
    const todo = [];
    for (let i = 0; i < N; i++) {
      if (label[i] >= 0) continue;
      const x = i % W;
      let best = near + 1;
      let who = -1;
      for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
        if (j < 0 || j >= N || label[j] < 0) continue;
        let far = 0;
        for (let k = 0; k < 4; k++) far = Math.max(far, Math.abs(px[i * 4 + k] - px[from[j] * 4 + k]));
        if (far < best) {
          best = far;
          who = j;
        }
      }
      if (who >= 0) todo.push(i, who);
    }
    if (!todo.length) break;
    for (let t = 0; t < todo.length; t += 2) {
      label[todo[t]] = label[todo[t + 1]];
      from[todo[t]] = from[todo[t + 1]];
    }
  }
  pour(() => true, 6);
  // 压缩是按 8×8 的格子做的，格子之间会差出几级颜色，切出又窄又淡的假条：并回颜色差不多的大块
  for (let round = 0; round < 4; round++) {
    const sum = new Float64Array(size.length * 3);
    for (let i = 0; i < N; i++) for (let k = 0; k < 3; k++) sum[label[i] * 3 + k] += px[i * 4 + k];
    const count = new Int32Array(size.length);
    for (let i = 0; i < N; i++) count[label[i]]++;
    const rim = new Map();
    const meet = (a, b) => {
      if (count[a] > count[b] || count[a] < 30) return;
      if (!rim.has(a)) rim.set(a, new Map());
      rim.get(a).set(b, (rim.get(a).get(b) || 0) + 1);
    };
    for (let i = 0; i < N; i++)
      for (const j of [i % W < W - 1 ? i + 1 : i, i + W < N ? i + W : i])
        if (label[i] !== label[j]) {
          meet(label[i], label[j]);
          meet(label[j], label[i]);
        }
    const into = Int32Array.from(size, (_, r) => r);
    let merged = 0;
    for (const [r, m] of [...rim].sort((a, b) => count[a[0]] - count[b[0]])) {
      const [q, shared] = [...m].sort((a, b) => b[1] - a[1])[0];
      if (count[r] / shared > 8) continue;
      let far = 0;
      for (let k = 0; k < 3; k++) far = Math.max(far, Math.abs(sum[r * 3 + k] / count[r] - sum[q * 3 + k] / count[q]));
      if (far <= 5) {
        into[r] = q;
        merged++;
      }
    }
    for (let i = 0; i < N; i++) while (into[label[i]] !== label[i]) label[i] = into[label[i]];
    if (!merged) break;
  }
  // 重新编号，统计每块的范围和平均色
  const to = new Map();
  const comps = [];
  for (let i = 0; i < N; i++) {
    let id = to.get(label[i]);
    if (id === undefined) {
      to.set(label[i], (id = comps.length));
      comps.push({ n: 0, x0: W, y0: H, x1: 0, y1: 0, sum: [0, 0, 0], alpha: 0 });
    }
    label[i] = id;
    const c = comps[id];
    const x = i % W;
    const y = (i / W) | 0;
    c.n++;
    if (x < c.x0) c.x0 = x;
    if (x > c.x1) c.x1 = x;
    if (y < c.y0) c.y0 = y;
    if (y > c.y1) c.y1 = y;
    for (let k = 0; k < 3; k++) c.sum[k] += px[i * 4 + k];
    c.alpha += px[i * 4 + 3] / 255;
  }
  return { label, comps };
}

/** 有损压缩过的图先擦掉色度毛边和线条旁的毛刺，量出来的坐标和颜色才准 */
export function cleaned({ w, h, rgba }) {
  let ch = [0, 1, 2].map((k) => {
    const a = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) a[i] = rgba[i * 4 + k];
    return a;
  });
  ch = dering(dechroma(ch, w, h), w, h, 8);
  const out = new Uint8Array(rgba);
  for (let i = 0; i < w * h; i++) for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.max(0, Math.min(255, Math.round(ch[k][i])));
  return { w, h, rgba: out };
}

/** 每行的左右缩进 → 是否矩形、圆角多大。aa = 边上的抗锯齿像素算在外面（1）、对半分（0）还是算在里面（-1） */
function shapeOf(label, id, c, W, aa = 1) {
  const w = c.x1 - c.x0 + 1;
  const h = c.y1 - c.y0 + 1;
  const left = new Array(h).fill(w);
  const right = new Array(h).fill(w);
  for (let y = 0; y < h; y++) {
    const row = (c.y0 + y) * W + c.x0;
    let a = 0;
    while (a < w && label[row + a] !== id) a++;
    let b = 0;
    while (b < w && label[row + w - 1 - b] !== id) b++;
    left[y] = a;
    right[y] = b;
  }
  const half = Math.ceil(h / 2);
  const cut = (side, from, to) => {
    let s = 0;
    for (let y = from; y < to; y++) s += side[y];
    return s;
  };
  // 圆角切掉的面积 ≈ r²(1 - π/4) + 0.78r·aa（后一项是抗锯齿像素没算进来的部分），反解 r
  const corners = [cut(left, 0, half), cut(right, 0, half), cut(right, half, h), cut(left, half, h)];
  const q = 1 - Math.PI / 4;
  const b = 0.78 * aa;
  const cap = Math.min(w, h) / 2;
  // 再沿对角线量一次：从直角尖斜着走到圆弧，长 r(√2 - 1)。上下沿断断续续时面积会算多，以对角线为准
  const slant = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([right, low]) => {
    let t = 0;
    while (t < cap && label[(low ? c.y1 - t : c.y0 + t) * W + (right ? c.x1 - t : c.x0 + t)] !== id) t++;
    return (t * Math.SQRT2) / (Math.SQRT2 - 1);
  }); // prettier-ignore
  const radius = corners.map((s, i) => {
    const r = s < 2 ? 0 : (-b + Math.sqrt(b * b + 4 * q * s)) / (2 * q);
    return Math.min(r > slant[i] * 1.35 + 4 ? slant[i] : r, cap);
  });
  const lost = corners.reduce((a, b) => a + b, 0);
  return { w, h, fill: 1 - lost / (w * h), radius };
}

/**
 * 底色上的「洞」：颜色很杂的一整块是照片或插画，报成一张图片，不去拆里面的线条。
 * 洞的四周若主要是同一种颜色（卡片），就不是图片，里面的东西照常量
 */
function pictures(im, label, comps, isBox, lossy) {
  const { w: W, h: H, rgba: px } = im;
  const N = W * H;
  const found = [];
  const hole = new Int32Array(N).fill(-1);
  const stack = new Int32Array(N);
  const ground = comps
    .map((c, id) => ({ c, id }))
    .filter(({ c, id }) => c.n >= 1500 && (isBox[id] || c.n > N * 0.1))
    .sort((a, b) => b.c.n - a.c.n);
  for (const { c: g, id } of ground) {
    if (found.some((p) => g.x0 >= p.x && g.y0 >= p.y && g.x1 < p.x + p.w && g.y1 < p.y + p.h)) continue;
    const seen = new Uint8Array(N);
    for (let y = g.y0; y <= g.y1; y++)
      for (let x = g.x0; x <= g.x1; x++) {
        const s = y * W + x;
        if (seen[s] || label[s] === id) continue;
        const c = { n: 0, x0: W, y0: H, x1: 0, y1: 0 };
        const edge = new Map();
        const bins = new Map();
        const all = [];
        const back = [0, 0, 0, 0]; // 洞口外一圈的底色
        let top = 0;
        let per = 0;
        stack[top++] = s;
        seen[s] = 1;
        while (top) {
          const i = stack[--top];
          const u = i % W;
          const v = (i / W) | 0;
          all.push(i);
          c.x0 = Math.min(c.x0, u);
          c.x1 = Math.max(c.x1, u);
          c.y0 = Math.min(c.y0, v);
          c.y1 = Math.max(c.y1, v);
          const q = ((px[i * 4] >> 4) << 8) | ((px[i * 4 + 1] >> 4) << 4) | (px[i * 4 + 2] >> 4);
          bins.set(q, (bins.get(q) || 0) + 1);
          let out = 0;
          for (let b = Math.max(g.y0, v - 1); b <= Math.min(g.y1, v + 1); b++)
            for (let a = Math.max(g.x0, u - 1); a <= Math.min(g.x1, u + 1); a++) {
              const j = b * W + a;
              if (label[j] === id) {
                out = 1;
                for (let k = 0; k < 3; k++) back[k] += px[j * 4 + k];
                back[3]++;
              } else if (!seen[j]) {
                seen[j] = 1;
                stack[top++] = j;
              }
            }
          if (out) {
            per++;
            edge.set(label[i], (edge.get(label[i]) || 0) + 1);
          }
        }
        c.n = all.length;
        const w = c.x1 - c.x0 + 1;
        const h = c.y1 - c.y0 + 1;
        if (Math.min(w, h) < 28 || c.n < 700 || c.n > N * 0.85) continue;
        const rich = [...bins.values()].filter((n) => n > c.n * 0.003).length;
        const [skin, share] = [...edge].sort((a, b) => b[1] - a[1])[0] || [-1, 0];
        if (isBox[skin] && share > per * 0.6) continue;
        // 隔着一圈描边的卡片：里面有一块底色几乎和洞一样大
        const mine = new Set();
        for (let i = 0; i < all.length; i += 1 + (all.length >> 14)) mine.add(label[all[i]]);
        const card = [...mine].some((b) => {
          const v = comps[b];
          return isBox[b] && v.x0 - c.x0 <= 8 && v.y0 - c.y0 <= 8 && c.x1 - v.x1 <= 8 && c.y1 - v.y1 <= 8;
        });
        if (card) continue;
        // 头像一类：实心的圆或圆角方块，颜色再少也是图片
        const id2 = -2 - found.length;
        for (const i of all) hole[i] = id2;
        const f0 = shapeOf(hole, id2, c, W, lossy ? 0 : -1);
        for (const i of all) hole[i] = -1;
        const solid =
          f0.fill > 0.75 && c.n > w * h * f0.fill * 0.97 && Math.max(...f0.radius) - Math.min(...f0.radius) <= Math.max(3, Math.min(w, h) * 0.12);
        if (rich < 16 && !(solid && mine.size > 12)) continue;
        // 文字只有「底色 → 墨色」一条线上的颜色，图片不是
        const bg = back.map((v) => v / back[3]);
        const off = (i) => [0, 1, 2].map((k) => px[i * 4 + k] - bg[k]);
        let ink = [0, 0, 0];
        for (const i of all) {
          const v = off(i);
          if (Math.hypot(...v) > Math.hypot(...ink)) ink = v;
        }
        const long = Math.hypot(...ink) || 1;
        let odd = 0;
        let two = 0; // 不是底色就是墨色的像素
        for (const i of all) {
          const v = off(i);
          const t = v.reduce((a, u, k) => a + u * ink[k], 0) / long;
          if (Math.sqrt(Math.max(0, Math.hypot(...v) ** 2 - t * t)) > 30) odd++;
          if (Math.hypot(...v) < 20 || Math.hypot(...v.map((u, k) => u - ink[k])) < 20) two++;
        }
        if (odd < c.n * 0.15 && !(solid && two < c.n * 0.75)) continue;
        if (lossy) {
          // 压缩把底色旁边一两列染脏了：颜色更像外面的那一列不算图片
          const like = (col, at) => {
            const n = col ? c.y1 - c.y0 + 1 : c.x1 - c.x0 + 1;
            let yes = 0;
            for (let t = Math.round(n * 0.2); t < n * 0.8; t++) {
              const i = col ? (c.y0 + t) * W + at[0] : at[0] * W + c.x0 + t;
              const j = col ? (c.y0 + t) * W + at[1] : at[1] * W + c.x0 + t;
              const far = Math.hypot(...[0, 1, 2].map((k) => px[i * 4 + k] - px[j * 4 + k]));
              if (Math.hypot(...off(i)) < far) yes++;
            }
            return yes > n * 0.6 * 0.7;
          };
          for (let t = 0; t < 4; t++) {
            if (like(true, [c.x0, c.x0 + 2])) c.x0++;
            if (like(true, [c.x1, c.x1 - 2])) c.x1--;
            if (like(false, [c.y0, c.y0 + 2])) c.y0++;
            if (like(false, [c.y1, c.y1 - 2])) c.y1--;
          }
        }
        for (const i of all) hole[i] = found.length;
        const f = shapeOf(hole, found.length, c, W, lossy ? 0 : -1);
        const r = f.radius.reduce((a, b) => a + b) / 4;
        const even = f.fill > 0.75 && Math.max(...f.radius) - Math.min(...f.radius) <= Math.max(3, Math.min(w, h) * 0.12);
        found.push({
          x: c.x0,
          y: c.y0,
          w: c.x1 - c.x0 + 1,
          h: c.y1 - c.y0 + 1,
          radius: even ? Math.round(r) : 0,
          ...(even ? {} : { free: true }),
          color: null,
        });
      }
  }
  return { found, hole };
}

const rgbOf = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export function measure(im, { tol, min = 60, lossy = false } = {}) {
  if (lossy) im = cleaned(im);
  const { w: W, h: H, rgba: px } = im;
  const { label, comps } = lossy && !tol ? floodSoft(px, W, H) : flood(px, W, H, tol ?? 2);
  const at = (x, y) => [0, 1, 2].map((k) => px[(Math.max(0, Math.min(H - 1, y)) * W + Math.max(0, Math.min(W - 1, x))) * 4 + k]);
  // 一块的代表色：各通道的中位数，不会被压在上面的东西带偏
  const tone = (c, id) => {
    const ch = [[], [], []];
    const step = Math.max(1, Math.floor(c.n / 4000));
    let n = 0;
    for (let y = c.y0; y <= c.y1; y++)
      for (let x = c.x0; x <= c.x1; x++)
        if (label[y * W + x] === id && n++ % step === 0) for (let k = 0; k < 3; k++) ch[k].push(px[(y * W + x) * 4 + k]);
    return ch.map((v) => v.sort((a, b) => a - b)[v.length >> 1]);
  };
  const rects = [];
  const lines = [];
  const isBox = new Uint8Array(comps.length);

  comps.forEach((c, id) => {
    const w = c.x1 - c.x0 + 1;
    const h = c.y1 - c.y0 + 1;
    const thin = Math.min(w, h);
    const long = Math.max(w, h);
    if (c.alpha < c.n * 0.03) {
      isBox[id] = 1; // 透明的地方：不是图形，也不是文字
      return;
    }
    if (thin <= 3 && long >= 24 && long >= thin * 12 && c.n > w * h * 0.8) {
      isBox[id] = 1;
      lines.push({ x: c.x0, y: c.y0, w, h, color: hex(c.sum.map((v) => v / c.n)) });
      return;
    }
    if (c.n < min || thin < 6) return;
    const s = shapeOf(label, id, c, W, lossy ? 0 : 1);
    if (thin <= 24) s.radius = s.radius.map((v) => (thin / 2 - v <= 1.2 ? thin / 2 : v)); // 小胶囊的圆头量出来总会小一点
    const r = s.radius.map((v) => Math.round(v));
    // 四角缩进要能用圆角解释；否则是不规则形状
    if (s.fill < 0.75 || c.n < w * h * 0.12) return;
    const even = Math.max(...s.radius) - Math.min(...s.radius) <= Math.max(3, thin * 0.12);
    if (s.fill < 0.97 && !even) return;
    if (thin < 14 && long < 30 && c.n < 200) return; // 多半是笔画的一段
    if (long < 64 && c.n < w * h * s.fill * 0.86) return; // 肚子里有洞的小圆块：数字 0、8，不是矩形
    isBox[id] = 1;
    const cx = (c.x0 + c.x1) >> 1;
    const cy = (c.y0 + c.y1) >> 1;
    const ends = { 左: at(c.x0 + 1, cy), 右: at(c.x1 - 1, cy), 上: at(cx, c.y0 + 1), 下: at(cx, c.y1 - 1) };
    const far = (a, b) => Math.max(...a.map((v, k) => Math.abs(v - b[k])));
    let gradient = null;
    if (far(ends.左, ends.右) > 10) gradient = `90deg ${hex(ends.左)} → ${hex(ends.右)}`;
    else if (far(ends.上, ends.下) > 10) gradient = `180deg ${hex(ends.上)} → ${hex(ends.下)}`;
    rects.push({
      x: c.x0,
      y: c.y0,
      w,
      h,
      radius: even ? Math.round(s.radius.reduce((a, b) => a + b) / 4) : r,
      color: gradient ? null : hex(tone(c, id)),
      gradient,
      ...(c.alpha < c.n * 0.985 ? { opacity: +(c.alpha / c.n).toFixed(2) } : {}),
      area: c.n,
    });
  });

  if (lossy)
    // 压缩把色块最外一圈染成了另一种颜色，被当成了贴边的细线：更像里面的就还给色块
    for (const r of rects)
      for (let t = lines.length - 1; t >= 0; t--) {
        const l = lines[t];
        const flat = l.w > l.h;
        const [a, n, b, m] = flat ? [l.x, l.w, r.x, r.w] : [l.y, l.h, r.y, r.h];
        if (a < b - 2 || a + n > b + m + 2 || n < m * 0.7) continue;
        const side = flat ? (l.y + l.h === r.y ? -1 : l.y === r.y + r.h ? 1 : 0) : l.x + l.w === r.x ? -1 : l.x === r.x + r.w ? 1 : 0;
        if (!side) continue;
        const c = Math.round(a + n / 2);
        const see = (d) => (flat ? at(c, d) : at(d, c));
        const [near, far] =
          side < 0 ? [(flat ? r.y : r.x) + 2, (flat ? l.y : l.x) - 2] : [(flat ? r.y + r.h : r.x + r.w) - 3, (flat ? l.y + l.h : l.x + l.w) + 1];
        const me = see(flat ? l.y : l.x);
        const gap = (v) => Math.hypot(...v.map((u, k) => u - me[k]));
        if (gap(see(near)) > gap(see(far)) * 0.6) continue;
        if (flat) {
          r.h += l.h;
          if (side < 0) r.y = l.y;
        } else {
          r.w += l.w;
          if (side < 0) r.x = l.x;
        }
        lines.splice(t, 1);
      }
  const rings = ringCharts(im, label, comps, isBox);
  for (const r of rings) {
    for (const id of r.ids) isBox[id] = 1; // 扇形上的字，底色就是那一份的颜色
    delete r.ids;
  }
  const { found: pics, hole } = pictures(im, label, comps, isBox, lossy);
  // 饼图、环图自成一类，不当插画，也不当文字
  const round = (v, m = 5) =>
    rings.some((r) => v.x >= r.x - r.r - m && v.y >= r.y - r.r - m && v.x + v.w <= r.x + r.r + m && v.y + v.h <= r.y + r.r + m);
  for (let k = lines.length - 1; k >= 0; k--) if (round(lines[k], 2)) lines.splice(k, 1); // 份与份之间的分隔线
  if (pics.some((p) => round(p))) {
    const keep = pics.filter((p) => !round(p));
    const to = pics.map((p) => keep.indexOf(p));
    for (let i = 0; i < hole.length; i++) if (hole[i] >= 0) hole[i] = to[hole[i]];
    pics.splice(0, pics.length, ...keep);
  }
  if (pics.length) {
    // 图片里面的矩形和线条不单独列
    const inside = (v) => {
      const k = hole[Math.min(H - 1, Math.round(v.y + v.h / 2)) * W + Math.min(W - 1, Math.round(v.x + v.w / 2))];
      const p = pics[k];
      return p && v.w * v.h < p.w * p.h && v.x >= p.x - 1 && v.y >= p.y - 1 && v.x + v.w <= p.x + p.w + 1 && v.y + v.h <= p.y + p.h + 1;
    };
    for (const list of [rects, lines]) list.splice(0, list.length, ...list.filter((v) => !inside(v)));
  }

  // 卡片四周很淡的长条是阴影或描边：不当文字，紧贴矩形的记到那个矩形名下
  comps.forEach((c, id) => {
    if (isBox[id]) return;
    const w = c.x1 - c.x0 + 1;
    const h = c.y1 - c.y0 + 1;
    const long = Math.max(w, h);
    if (long < 24 || c.n / long > 3) return;
    const cx = (c.x0 + c.x1) >> 1;
    const cy = (c.y0 + c.y1) >> 1;
    const mean = c.sum.map((v) => v / c.n);
    const near = [at(c.x0 - 2, cy), at(c.x1 + 2, cy), at(cx, c.y0 - 2), at(cx, c.y1 + 2)];
    if (Math.min(...near.map((v) => Math.max(...v.map((u, k) => Math.abs(u - mean[k]))))) < 40) isBox[id] = 1;
  });
  // 紧紧套着某个矩形的空心框是描边，不是文字
  comps.forEach((c, id) => {
    if (isBox[id]) return;
    const w = c.x1 - c.x0 + 1;
    const h = c.y1 - c.y0 + 1;
    const t = c.n / (2 * (w + h));
    if (w < 24 || h < 16 || t > 8) return;
    if (rects.some((r) => [r.x - c.x0, r.y - c.y0, c.x1 + 1 - r.x - r.w, c.y1 + 1 - r.y - r.h].every((d) => d > 0 && Math.abs(d - t) < 1.5)))
      isBox[id] = 1;
  });
  let own = lines.filter((l) => {
    const flat = l.w > l.h;
    for (const r of rects) {
      const along = flat ? Math.abs(l.x - r.x) + Math.abs(l.w - r.w) : Math.abs(l.y - r.y) + Math.abs(l.h - r.h);
      if (along > 6 + 4 * Math.max(0, ...[r.radius].flat())) continue;
      const before = flat ? r.y - (l.y + l.h) : r.x - (l.x + l.w);
      const after = flat ? l.y - (r.y + r.h) : l.x - (r.x + r.w);
      const side = before >= 0 && before <= 3 ? (flat ? '上' : '左') : after >= 0 && after <= 3 ? (flat ? '下' : '右') : null;
      if (!side || (flat ? r.h : r.w) < 8) continue;
      r.edge ||= {};
      if (!r.edge[side] || Math.min(before, after) === 0) r.edge[side] ||= l.color;
      return false;
    }
    return true;
  });

  // 剩下的小块 = 笔画 / 图标。先并成字，再并成行
  const mask = new Uint8Array(W * H);
  const big = W * H * 0.02;
  for (let i = 0; i < W * H; i++) if (!isBox[label[i]] && comps[label[i]].n < big && hole[i] < 0) mask[i] = 1;
  // 圆角边上的抗锯齿像素连起来像一道弧，不是文字：颜色夹在里外两侧之间的才擦，免得擦掉数字 0 的笔画
  for (const r of [...rects, ...pics]) {
    const c = [r.radius].flat();
    [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([a, b], k) => {
      const R = c[k] ?? c[0];
      if (R < 3) return;
      const cx = a ? r.x + r.w - R : r.x + R;
      const cy = b ? r.y + r.h - R : r.y + R;
      for (let y = Math.max(0, Math.floor(b ? cy : cy - R - 2)); y < Math.min(H, b ? cy + R + 2 : cy); y++)
        for (let x = Math.max(0, Math.floor(a ? cx : cx - R - 2)); x < Math.min(W, a ? cx + R + 2 : cx); x++) {
          const [u, v] = [x + 0.5 - cx, y + 0.5 - cy];
          const d = Math.hypot(u, v);
          if (Math.abs(d - R) > 2 || !mask[y * W + x]) continue;
          const [p, q] = [R - 4, R + 4].map((l) => at(Math.floor(cx + (u / d) * l), Math.floor(cy + (v / d) * l)));
          if (at(x, y).every((z, i) => z >= Math.min(p[i], q[i]) - 16 && z <= Math.max(p[i], q[i]) + 16)) mask[y * W + x] = 0;
        }
    }); // prettier-ignore
  }
  // 扇形的边缘、份与份之间的分隔线，同样不是文字
  for (const r of rings)
    for (let y = Math.max(0, Math.floor(r.y - r.r - 3)); y < Math.min(H, r.y + r.r + 3); y++)
      for (let x = Math.max(0, Math.floor(r.x - r.r - 3)); x < Math.min(W, r.x + r.r + 3); x++) {
        const [u, v] = [x + 0.5 - r.x, y + 0.5 - r.y];
        const d = Math.hypot(u, v);
        const turn = ((Math.atan2(u, -v) * 180) / Math.PI + 360) % 360;
        const edge = (a) => ((Math.abs(((turn - a + 540) % 360) - 180) * Math.PI) / 180) * d < 2 + r.gap;
        const cut = d > r.r0 - 2 && d < r.r + 2 && r.parts.some((p) => edge(p.from) || edge(p.to));
        if (Math.abs(d - r.r) < 2.2 || (r.r0 && Math.abs(d - r.r0) < 2.2) || cut) mask[y * W + x] = 0;
      }
  const seen = new Uint8Array(W * H);
  const stack = [];
  let glyphs = [];
  for (let s = 0; s < W * H; s++) {
    if (!mask[s] || seen[s]) continue;
    const g = { x0: W, y0: H, x1: 0, y1: 0, n: 0 };
    stack.push(s);
    seen[s] = 1;
    while (stack.length) {
      const i = stack.pop();
      const x = i % W;
      const y = (i / W) | 0;
      g.n++;
      g.x0 = Math.min(g.x0, x);
      g.x1 = Math.max(g.x1, x);
      g.y0 = Math.min(g.y0, y);
      g.y1 = Math.max(g.y1, y);
      for (let v = Math.max(0, y - 1); v <= Math.min(H - 1, y + 1); v++)
        for (let u = Math.max(0, x - 1); u <= Math.min(W - 1, x + 1); u++) {
          const j = v * W + u;
          if (mask[j] && !seen[j]) {
            seen[j] = 1;
            stack.push(j);
          }
        }
    }
    if (g.n >= 3 && g.y1 - g.y0 < H * 0.3) glyphs.push(g);
  }
  const tall = (g) => g.y1 - g.y0 + 1;
  glyphs.sort((a, b) => a.x0 - b.x0);
  const rows = [];
  for (const g of glyphs) {
    let best = null;
    for (const r of rows) {
      const H0 = Math.max(tall(r), tall(g));
      const over = Math.min(r.y1, g.y1) - Math.max(r.y0, g.y0) + 1;
      const gap = g.x0 - r.x1;
      if (over >= Math.min(tall(r), tall(g)) * 0.5 && gap < Math.max(6, H0 * 0.75) && H0 < 3.2 * Math.max(8, tall(r)) && (!best || gap < best.gap))
        best = { r, gap };
    }
    if (best) {
      const r = best.r;
      r.x1 = Math.max(r.x1, g.x1);
      r.y0 = Math.min(r.y0, g.y0);
      r.y1 = Math.max(r.y1, g.y1);
      r.n += g.n;
      r.k++;
    } else rows.push({ ...g, k: 1 });
  }
  // 从左到右并一遍会受先后影响：逗号有时单独成行，有时把后半截带走。再把行与行并到不变为止，
  // 贴着基线的逗号、句号归到它那一行；字高只看原来那一行（m0–m1）
  for (let again = true; again;) {
    again = false;
    rows.sort((a, b) => tall(b) - tall(a));
    for (let i = 0; i < rows.length; i++)
      for (let j = rows.length - 1; j > i; j--) {
        const [r, g] = [rows[i], rows[j]];
        const [T, t] = [tall(r), tall(g)];
        const over = Math.min(r.y1, g.y1) - Math.max(r.y0, g.y0) + 1;
        const gap = Math.max(r.x0, g.x0) - Math.min(r.x1, g.x1);
        const peer = over >= t * 0.5 && gap < Math.max(6, T * 0.75) && T < 3.2 * Math.max(8, t);
        const mark = t <= T * 0.55 && g.x1 - g.x0 < T * 0.55 && over >= -T * 0.12 && g.x0 >= r.x0 && gap < Math.max(2, T * 0.3) && T >= 8;
        if (!peer && !mark) continue;
        const body = [r.m0 ?? r.y0, r.m1 ?? r.y1];
        [r.m0, r.m1] = t <= T * 0.55 ? body : [Math.min(body[0], g.m0 ?? g.y0), Math.max(body[1], g.m1 ?? g.y1)];
        r.x0 = Math.min(r.x0, g.x0);
        r.x1 = Math.max(r.x1, g.x1);
        r.y0 = Math.min(r.y0, g.y0);
        r.y1 = Math.max(r.y1, g.y1);
        r.n += g.n;
        r.k += g.k;
        rows.splice(j, 1);
        again = true;
      }
  }
  const texts = rows
    .filter((r) => tall(r) >= 5 && r.x1 - r.x0 >= 2 && r.n >= 8)
    .map((r) => {
      // 文字颜色：与四周底色差得最远的那批像素的平均
      const bg = at(r.x0 - 2, (r.y0 + r.y1) >> 1);
      const list = [];
      for (let y = r.y0; y <= r.y1; y++)
        for (let x = r.x0; x <= r.x1; x++) {
          const c = at(x, y);
          list.push([Math.abs(c[0] - bg[0]) + Math.abs(c[1] - bg[1]) + Math.abs(c[2] - bg[2]), c]);
        }
      const w = r.x1 - r.x0 + 1;
      const sorted = [...list].sort((a, b) => b[0] - a[0]);
      const top = sorted.slice(0, Math.max(1, Math.ceil(list.length * 0.06)));
      const full = top.reduce((s, t) => s + t[0], 0) / top.length || 1;
      let ink = 0;
      let solid = 0;
      for (let y = 0; y < tall(r); y++) {
        let most = 0;
        for (let x = 0; x < w; x++) {
          const v = Math.min(1, list[y * w + x][0] / full);
          ink += v;
          most = Math.max(most, v);
        }
        if (y + r.y0 >= (r.m0 ?? 0) && y + r.y0 <= (r.m1 ?? H)) solid += Math.min(1, most / 0.8);
      }
      return {
        x: r.x0,
        y: r.y0,
        w,
        h: tall(r),
        solid: +solid.toFixed(1), // 去掉上下抗锯齿虚边后的字高
        ink: Math.round(ink), // 笔画总面积：字重不同，它就不同
        color: hex([0, 1, 2].map((k) => top.reduce((s, t) => s + t[1][k], 0) / top.length)),
        bg: hex(bg),
      };
    });
  // 圆角旁的抗锯齿碎屑不是文字；数字「0」「8」肚子里的白块不是矩形
  const crumb = (t) =>
    t.w <= 20 &&
    t.h <= 20 &&
    rects.some((r) => {
      const m = Math.max(6, ...[r.radius].flat()) + 5;
      return (
        [r.x, r.x + r.w].some((x) => Math.min(Math.abs(t.x - x), Math.abs(t.x + t.w - x)) <= m) &&
        [r.y, r.y + r.h].some((y) => Math.min(Math.abs(t.y - y), Math.abs(t.y + t.h - y)) <= m)
      );
    });
  const within = (t, o) => t.x >= o.x - 1 && t.y >= o.y - 1 && t.x + t.w <= o.x + o.w + 1 && t.y + t.h <= o.y + o.h + 1;
  const words = texts.filter((t) => !crumb(t) && !texts.some((o) => o !== t && o.w * o.h > t.w * t.h && within(t, o)));
  let boxes = rects.filter((r) => !words.some((t) => r.y >= t.y && r.y + r.h <= t.y + t.h && r.x >= t.x && r.x + r.w <= t.x + t.w));
  // 柱状图：被折线、标签切碎的柱子重新量成完整的
  const chart = barChart(im, boxes);
  if (chart) {
    boxes = boxes.filter((r) => !chart.eats(r)).concat(chart.rects);
    own = own.filter((l) => !chart.eats(l));
  }
  // 描边和阴影：直接反推成 CSS
  for (const r of [...pics.filter((p) => !p.free), ...boxes]) {
    if (r.bar || r.w < 20 || r.h < 14 || (r.x <= 0 && r.w >= W)) continue;
    const out = boxes
      .filter((o) => o !== r && o.x <= r.x && o.y <= r.y && o.x + o.w >= r.x + r.w && o.y + o.h >= r.y + r.h)
      .sort((a, b) => a.w * a.h - b.w * b.h)[0];
    const rgb = out?.color && [1, 3, 5].map((i) => parseInt(out.color.slice(i, i + 2), 16));
    const e = edgeCSS(im, r, rgb, lossy);
    if (!e) continue;
    const rim = lossy && !e.border && /^(-?\d+)(?:px)? (-?\d+)(?:px)? 0(?: (\d)px)? /.exec(e.shadow || '');
    if (rim && Math.abs(rim[1]) < 3 && Math.abs(rim[2]) < 3) {
      // 不带模糊的窄边不是阴影，是色块被压缩抹掉的最外一圈
      const [dx, dy, n] = [+rim[1], +rim[2], +(rim[3] || 0)];
      Object.assign(r, { x: r.x - n + Math.min(0, dx), y: r.y - n + Math.min(0, dy), w: r.w + 2 * n + Math.abs(dx), h: r.h + 2 * n + Math.abs(dy) });
      continue;
    }
    r.css = e.css;
    if (e.off > 1.6) r.rough = e.off; // 拟合得不够准，只当参考
    delete r.edge;
  }
  const byPlace = (a, b) => a.y - b.y || a.x - b.x;
  return {
    pics: pics.sort(byPlace),
    rects: boxes.sort(byPlace),
    lines: own.filter((l) => !words.some((t) => within(l, t))).sort(byPlace), // 大字的横竖笔画不是分隔线
    texts: words.sort(byPlace),
    ...(chart ? { chart: { ...chart, rects: undefined, eats: undefined } } : {}),
    ...(rings.length ? { rings } : {}),
  };
}

/** 两种描边阴影写法画出来是不是差不多：数字逐个比，差 1 像素、不透明度差 0.015 以内算一样 */
function sameEdge(a, b) {
  if (!a || !b) return a === b;
  if (a === b) return true;
  const read = (s) => s.match(/#[0-9a-f]{6}|-?[\d.]+|[a-z-]+/g);
  const [p, q] = [read(a), read(b)];
  return (
    p.length === q.length &&
    p.every(
      (v, i) =>
        v === q[i] || (/^-?[\d.]+$/.test(v) && /^-?[\d.]+$/.test(q[i]) && Math.abs(v - q[i]) <= (Math.abs(v) < 1 && Math.abs(q[i]) < 1 ? 0.015 : 0)),
    )
  );
}

/** 两份测量逐项对账：同一样东西的位置、大小、圆角、颜色差多少，缺了什么、多了什么。soft = 有一方是有损压缩的图，把压缩本身的误差让出来 */
export function reconcile(A, B, imA, imB, soft = false) {
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const far = (a, b) => (a && b ? Math.max(...rgb(a).map((v, k) => Math.abs(v - rgb(b)[k]))) : 0);
  const out = { same: 0, off: [], missing: [], extra: [] };
  const fine = []; // 文字对：逐像素看错开了多少
  for (const kind of ['pics', 'rects', 'lines', 'texts']) {
    const pairs = [];
    A[kind].forEach((a, i) =>
      B[kind].forEach((b, j) => {
        const gap = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
        const size = Math.abs(a.w - b.w) + Math.abs(a.h - b.h);
        if (gap < 24 + 0.15 * (a.w + a.h) && size < 24 + 0.5 * (a.w + a.h)) pairs.push([gap + size * 0.5 + far(a.color, b.color) * 0.05, i, j]);
      }),
    );
    pairs.sort((p, q) => p[0] - q[0]);
    const usedA = new Set();
    const usedB = new Set();
    for (const [, i, j] of pairs) {
      if (usedA.has(i) || usedB.has(j)) continue;
      usedA.add(i);
      usedB.add(j);
      const a = A[kind][i];
      const b = B[kind][j];
      const notes = [];
      const say = (name, v, tol) => {
        if (Math.abs(v) > tol) notes.push(`${name}${v > 0 ? '+' : ''}${+v.toFixed(2)}`);
      };
      const tol = (kind === 'texts' ? 1 : a.bar && b.bar ? 0.2 : 0) + (soft ? 1 : 0); // 柱子量到了小数
      say('左', b.x - a.x, tol);
      say('上', b.y - a.y, tol);
      say('宽', b.w - a.w, kind === 'texts' ? Math.max(soft ? 3 : 2, a.w * 0.03) : soft ? 2 : tol);
      say('高', b.h - a.h, soft ? 2 + tol / 2 : tol);
      if (
        (kind === 'rects' || kind === 'pics') &&
        Math.abs([a.radius].flat()[0] - [b.radius].flat()[0]) > (soft ? 1 + Math.max(2, a.radius * 0.1 || 0) : 1)
      )
        notes.push(`圆角 ${a.radius}→${b.radius}`);
      if (a.color && b.color && far(a.color, b.color) > (kind === 'texts' ? 24 : soft ? 8 : 3)) notes.push(`颜色 ${a.color}→${b.color}`);
      const steep = (r) => !!r.gradient && (!soft || far(...r.gradient.match(/#\w{6}/g)) > 24);
      if (kind === 'rects' && steep(a) !== steep(b)) notes.push(a.gradient ? `应为渐变 ${a.gradient}` : `不该有渐变，应为 ${a.color}`);
      const side = (r) =>
        Object.keys(r.edge || {})
          .sort()
          .join('');
      const edges = (r) =>
        r.css
          ? r.css
          : r.edge
            ? Object.entries(r.edge)
                .map((e) => e.join(' '))
                .join('、')
            : '无';
      if (
        (kind === 'rects' || kind === 'pics') &&
        (soft ? !(a.css || a.edge) !== !(b.css || b.edge) : a.css || b.css ? !sameEdge(a.css, b.css) : side(a) !== side(b))
      )
        notes.push(`描边或阴影 应为 ${edges(a)}，你的是 ${edges(b)}`);
      const bold = kind === 'texts' && a.ink > 60 && Math.abs(b.w - a.w) <= Math.max(2, a.w * 0.03) ? b.ink / a.ink - 1 : 0;
      if (Math.abs(bold) > (soft ? 0.2 : 0.05)) notes.push(`笔画偏${bold > 0 ? '粗' : '细'} ${Math.round(Math.abs(bold) * 100)}%`);
      if (kind === 'texts' && imA) fine.push({ a, notes, d: drift(imA, imB, a) });
      else if (notes.length) out.off.push({ kind, a, notes });
      else out.same++;
    }
    A[kind].forEach((a, i) => usedA.has(i) || out.missing.push({ kind, a }));
    B[kind].forEach((b, j) => usedB.has(j) || out.extra.push({ kind, a: b }));
  }
  // 饼图、环图：圆心、半径、每一份的大小和颜色
  const as = (r) => ({ x: +(r.x - r.r).toFixed(1), y: +(r.y - r.r).toFixed(1), w: +(r.r * 2).toFixed(1), h: +(r.r * 2).toFixed(1) });
  const left = [...(B.rings || [])];
  for (const a of A.rings || []) {
    const k = left.findIndex((b) => Math.hypot(a.x - b.x, a.y - b.y) < Math.max(12, a.r * 0.4));
    if (k < 0) {
      out.missing.push({ kind: 'rings', a: as(a) });
      continue;
    }
    const [b] = left.splice(k, 1);
    const notes = [];
    const say = (name, v, tol, unit = '') => Math.abs(v) > tol && notes.push(`${name}${v > 0 ? '+' : ''}${+v.toFixed(1)}${unit}`);
    const t = soft ? 1 : 0.3;
    say('圆心左右', b.x - a.x, t);
    say('圆心上下', b.y - a.y, t);
    say('外半径', b.r - a.r, t);
    say('内半径', b.r0 - a.r0, t);
    if (a.parts.length !== b.parts.length) notes.push(`应该分 ${a.parts.length} 份，你的是 ${b.parts.length} 份`);
    else
      a.parts.forEach((p, i) => {
        const q = b.parts[i];
        const turn = ((q.from - p.from + 540) % 360) - 180;
        if (Math.abs(q.share - p.share) > (soft ? 0.8 : 0.4) || Math.abs(turn) > (soft ? 3 : 1.5))
          notes.push(`第 ${i + 1} 份 ${p.from}°起 ${p.share}% → ${q.from}°起 ${q.share}%`);
        if (far(p.color, q.color) > (soft ? 8 : 3)) notes.push(`第 ${i + 1} 份颜色 ${p.color}→${q.color}`);
      });
    if (notes.length) out.off.push({ kind: 'rings', a: as(a), notes });
    else out.same++;
  }
  for (const b of left) out.extra.push({ kind: 'rings', a: as(b) });
  // 有几行文字挪一下就完全重合，说明两张图是同一种字体渲染：那么半像素的错位、边缘的细差也都是真的
  const exact = fine.filter(({ d }) => d && (d.max <= 3 || d.now < 1)).length;
  const twin = exact >= Math.max(2, fine.length * 0.25);
  for (const { a, notes, d } of fine) {
    if (d && d.max > 3) {
      const by = shifted(d, twin);
      if (by) {
        const rest = notes.filter((v) => !/^[左上]/.test(v));
        notes.length = 0;
        ['左', '上'].forEach((name, k) => by[k] && notes.push(`${name}${by[k] > 0 ? '+' : ''}${by[k]}`));
        notes.push(...rest);
      } else if (twin && !notes.length && d.max > 24) notes.push(`位置对，笔画边缘有细差（最大 ${Math.round(d.max)}）：多半是小数像素、字重或字距`);
    } else if (d) notes.length = 0;
    if (notes.length) out.off.push({ kind: 'texts', a, notes });
    else out.same++;
  }
  return out;
}

/** 一个点或一块区域的颜色：中位数最抗噪，另给最暗 / 最亮端 */
export function pick(im, [x, y, w = 1, h = 1]) {
  const ch = [[], [], []];
  let alpha = 0;
  let all = 0;
  for (let j = Math.max(0, y); j < Math.min(im.h, y + h); j++)
    for (let i = Math.max(0, x); i < Math.min(im.w, x + w); i++) {
      const o = (j * im.w + i) * 4;
      all++;
      alpha += im.rgba[o + 3] / 255;
      if (im.rgba[o + 3] > 7) for (let k = 0; k < 3; k++) ch[k].push(im.rgba[o + k]);
    }
  if (!all) return null;
  if (!ch[0].length) return { mid: '透明', n: 1, alpha: 0 };
  const lum = ch[0].map((r, i) => [r * 0.299 + ch[1][i] * 0.587 + ch[2][i] * 0.114, i]).sort((a, b) => a[0] - b[0]);
  const rgb = (i) => ch.map((c) => c[i]);
  const mid = ch.map((c) => c.slice().sort((a, b) => a - b)[c.length >> 1]);
  return { mid: hex(mid), dark: hex(rgb(lum[0][1])), light: hex(rgb(lum[lum.length - 1][1])), n: ch[0].length, alpha: alpha / all };
}

/** 图标合集：同样大小的小图形整齐排开。返回每个图标的框（四边各留一点空），不是合集就返回空 */
export function iconSheet({ w, h, rgba }) {
  const N = w * h;
  const ink = new Uint8Array(N);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      for (const j of [x + 1 < w ? i + 1 : i, y + 1 < h ? i + w : i])
        for (let c = 0; c < 4; c++) if (Math.abs(rgba[i * 4 + c] - rgba[j * 4 + c]) > 24) ink[i] = 1;
    }
  // 往外扩 6 像素，把一个图标的几笔连起来
  const R = Math.max(3, Math.round(Math.min(w, h) / 110));
  const sum = new Int32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++)
    for (let x = 0, s = 0; x < w; x++) {
      s += ink[y * w + x];
      sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + s;
    }
  const wide = (x, y) => {
    const [a, b, c, d] = [Math.max(0, x - R), Math.max(0, y - R), Math.min(w, x + R + 1), Math.min(h, y + R + 1)];
    return sum[d * (w + 1) + c] - sum[b * (w + 1) + c] - sum[d * (w + 1) + a] + sum[b * (w + 1) + a] > 0;
  };
  const seen = new Uint8Array(N);
  const list = [];
  const todo = [];
  for (let s = 0; s < N; s++) {
    if (!ink[s] || seen[s]) continue;
    const b = [w, h, 0, 0];
    let own = 0;
    seen[s] = 1;
    todo.push(s);
    while (todo.length) {
      const i = todo.pop();
      const [x, y] = [i % w, (i / w) | 0];
      if (ink[i]) {
        own++;
        b[0] = Math.min(b[0], x);
        b[1] = Math.min(b[1], y);
        b[2] = Math.max(b[2], x + 1);
        b[3] = Math.max(b[3], y + 1);
      }
      for (const [u, v] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ]) {
        // prettier-ignore
        if (u < 0 || v < 0 || u >= w || v >= h || seen[v * w + u] || !wide(u, v)) continue;
        seen[v * w + u] = 1;
        todo.push(v * w + u);
      }
    }
    list.push({ x: b[0], y: b[1], w: b[2] - b[0] + 1, h: b[3] - b[1] + 1, own });
  }
  const holds = (p, q) => p !== q && q.x >= p.x && q.y >= p.y && q.x + q.w <= p.x + p.w && q.y + q.h <= p.y + p.h;
  const long = (p) => Math.max(p.w, p.h);
  // 里面是「一个图标 + 下面一行字」的框是卡片，拆开；别的框（圆角底、圆环）是图标自己的一部分，取最外面那个
  const card = (p) => {
    const kids = list.filter((q) => holds(p, q));
    const pic = kids.reduce((a, q) => (Math.min(q.w, q.h) >= 14 && (!a || q.w * q.h > a.w * a.h) ? q : a), null);
    return pic && kids.some((q) => q.y >= pic.y + pic.h - 2 && q.h < pic.h * 0.5);
  };
  const cards = new Set(list.filter(card));
  const all = list.filter((p) => !cards.has(p) && !list.some((q) => holds(q, p) && !cards.has(q)));
  const some = all.filter((p) => Math.min(p.w, p.h) >= 14 && long(p) <= 3 * Math.min(p.w, p.h));
  if (some.length < 3) return [];
  // 找一个尺寸，使差不多大的图形占掉的面积最多；字比图标小，自然落选
  const near = (m) => some.filter((p) => long(p) > m * 0.55 && long(p) < m * 1.7);
  const room = (l) => l.reduce((s, p) => s + p.w * p.h, 0);
  const best = some.map((p) => near(long(p))).reduce((a, b) => (room(b) > room(a) ? b : a));
  const rest = room(all) - room(best);
  if (best.length < 3 || rest > room(best) * 0.6 || long(best[0]) > Math.max(w, h) * 0.5) return [];
  const mid = (p) => [p.x + p.w / 2, p.y + p.h / 2];
  const size = best.map(long).sort((a, b) => a - b)[best.length >> 1];
  // 至少一半的图标要和别的图标同一行或同一列
  const lined = best.filter((p) => best.some((q) => q !== p && [0, 1].some((k) => Math.abs(mid(p)[k] - mid(q)[k]) < size * 0.25)));
  if (lined.length < best.length * 0.6) return [];
  // 图标下面整排都有的短东西是名字，不是图标的一部分
  const below = (p, q) => q.y >= p.y + p.h - 2 && q.y - p.y - p.h < size * 0.6 && q.x < p.x + p.w && q.x + q.w > p.x;
  const loose = all.filter((q) => !best.includes(q));
  const named = best.filter((p) => loose.some((q) => below(p, q))).length >= best.length * 0.6;
  const names = new Set(named ? loose.filter((q) => best.some((p) => below(p, q))) : []);
  // 一个图标的几笔离得远（人像的头和肩、箭头和托盘），会被当成几个：挨得近、合起来也不比别的图标大，就并成一个
  const units = [...best, ...loose.filter((q) => !names.has(q))].map((p) => ({ x: p.x, y: p.y, w: p.w, h: p.h, main: best.includes(p) }));
  const most = Math.max(...best.map(long));
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < units.length && !again; i++)
      for (let j = i + 1; j < units.length && !again; j++) {
        const [a, b] = [units[i], units[j]];
        if (!a.main && !b.main) continue;
        const gap = Math.max(Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w), Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h));
        const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
        const one = { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y, main: true };
        if (gap > size * 0.14 || long(one) > most * 1.08) continue;
        units[i] = one;
        units.splice(j, 1);
        again = true;
      }
  }
  const whole = units.filter((p) => p.main);
  if (whole.length < 3) return [];
  const pad = Math.max(2, Math.min(R, Math.round(size * 0.07)));
  return whole
    .sort((p, q) => (Math.abs(mid(p)[1] - mid(q)[1]) > size * 0.5 ? mid(p)[1] - mid(q)[1] : mid(p)[0] - mid(q)[0]))
    .map((p) => {
      const [x, y] = [Math.max(0, p.x - pad), Math.max(0, p.y - pad)];
      return { x, y, w: Math.min(w, p.x + p.w + pad) - x, h: Math.min(h, p.y + p.h + pad) - y };
    });
}
