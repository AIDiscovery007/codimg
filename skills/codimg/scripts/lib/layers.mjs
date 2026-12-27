// 分层动态版（2.5D）：把描稿的每一块分到「天空 / 远景 / 主体 / 前景」等层，层与层之间产生真实的视差。
// 多边形只要粗略圈住物体：每块归哪层由块自己的边界决定，所以剪影和描稿一样精确。
import { player, unpack } from './render.mjs';
import { toFeat } from './trace.mjs';

/** 把一组多边形 / 闭环在像素中心处填充（奇偶规则），对每段 [x0, x1) 回调 */
export function fillSpans(edges, W, H, put) {
  if (!edges.length) return;
  let y0 = 1e9;
  let y1 = -1e9;
  for (const e of edges) {
    y0 = Math.min(y0, e[1], e[3]);
    y1 = Math.max(y1, e[1], e[3]);
  }
  const a = Math.max(0, Math.ceil(y0 - 0.5));
  const b = Math.min(H - 1, Math.floor(y1 - 0.5));
  if (b < a) return;
  const rows = Array.from({ length: b - a + 1 }, () => []);
  for (const [ax, ay, bx, by] of edges) {
    if (ay === by) continue;
    const top = Math.max(a, Math.ceil(Math.min(ay, by) - 0.5));
    const bottom = Math.min(b, Math.ceil(Math.max(ay, by) - 0.5) - 1);
    for (let y = top; y <= bottom; y++) rows[y - a].push(ax + ((y + 0.5 - ay) / (by - ay)) * (bx - ax));
  }
  rows.forEach((xs, j) => {
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const x0 = Math.max(0, Math.ceil(xs[i] - 0.5));
      const x1 = Math.min(W, Math.ceil(xs[i + 1] - 0.5));
      if (x1 > x0) put(j + a, x0, x1);
    }
  });
}

/** 每个像素属于哪一块。box = 只要这一块画面 [x, y, w, h] */
export function labelMap(art, scale, box = [0, 0, art.w, art.h]) {
  const W = Math.round(box[2] * scale);
  const H = Math.round(box[3] * scale);
  const [X, Y] = [box[0] * scale, box[1] * scale];
  const L = new Int32Array(W * H).fill(-1);
  art.regions.forEach((s, id) => {
    const edges = [];
    let px = 0;
    let py = 0;
    const line = (x, y) => {
      edges.push([px, py, x, y]);
      px = x;
      py = y;
    };
    const g = {
      moveTo(x, y) {
        px = x * scale - X;
        py = y * scale - Y;
      },
      lineTo: (x, y) => line(x * scale - X, y * scale - Y),
      quadraticCurveTo(cx, cy, x, y) {
        const [ax, ay, bx, by, ex, ey] = [px, py, cx * scale - X, cy * scale - Y, x * scale - X, y * scale - Y];
        const n = Math.min(12, Math.ceil(Math.sqrt(Math.abs(ax - 2 * bx + ex) + Math.abs(ay - 2 * by + ey)))) || 1;
        for (let i = 1; i <= n; i++) {
          const t = i / n;
          const u = 1 - t;
          line(u * u * ax + 2 * u * t * bx + t * t * ex, u * u * ay + 2 * u * t * by + t * t * ey);
        }
      },
    };
    for (const l of s.loops) player.codimgPath(g, l);
    fillSpans(edges, W, H, (y, x0, x1) => L.fill(id, y * W + x0, y * W + x1));
  });
  return { L, W, H };
}

const points = (p) =>
  typeof p === 'string'
    ? p
        .trim()
        .split(/\s+/)
        .map((s) => s.split(',').map(Number))
    : p;
/** 接受 "x,y x,y …"、[[x,y],…]；一层圈多处就用 ; 隔开，或写成由它们组成的数组 */
export function polygons(v) {
  if (!v) return [];
  const many = Array.isArray(v) && v.length && (typeof v[0] === 'string' || Array.isArray(v[0]?.[0]));
  const parts = (many ? v : [v]).flatMap((p) => (typeof p === 'string' ? p.split(';').filter((q) => q.trim()) : [p]));
  return parts.map(points).map((p) => {
    if (!Array.isArray(p) || p.length < 3 || p.some((q) => q.length !== 2 || !q.every(Number.isFinite)))
      throw new Error('多边形至少 3 个点，格式 "x,y x,y x,y …"（原图像素）');
    return p;
  });
}

/** 第 i 层在检查图上的颜色 */
export const tint = (i) => [[255, 92, 92], [90, 210, 255], [255, 214, 64], [170, 255, 120], [255, 130, 255], [255, 170, 80], [255, 255, 255]][(i + 6) % 7]; // prettier-ignore
/** 原图压暗打底，叠上每层的多边形（细线，minus 是虚线）和吸附后的真实剪影（粗线）：该改哪个点一眼看得见。box = 只看这一块 */
export function outlines(art, layer, spec, width, box = [0, 0, art.w, art.h]) {
  const scale = width / box[2];
  const { L, W, H } = labelMap(art, scale, box);
  const px = player.codimgRaster(art, scale, -box[0] * scale, -box[1] * scale, W, H);
  for (let i = 0; i < W * H * 4; i++) if (i % 4 < 3) px[i] = px[i] * 0.6;
  const dot = (x, y, c) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    for (let k = 0; k < 3; k++) px[(y * W + x) * 4 + k] = c[k];
  };
  const own = (i) => (L[i] < 0 ? 0 : layer[L[i]]);
  for (let y = 0; y < H - 1; y++)
    for (let x = 0; x < W - 1; x++) {
      const a = own(y * W + x);
      for (const [i, j] of [[1, 0], [0, 1]]) {
        const b = own((y + j) * W + x + i);
        if (a === b) continue;
        const c = tint(Math.max(a, b));
        for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) dot(x + u, y + v, c);
      } // prettier-ignore
    }
  const at = [];
  const at_ = (v, k) => Math.round((v - box[k]) * scale);
  spec.layers.forEach((l, i) => {
    if (!i) return;
    const c = tint(i).map((v) => (v + 255) / 2);
    const draw = (list, dash) =>
      list.forEach((p) =>
        p.forEach(([ax, ay], k) => {
          const [bx, by] = p[(k + 1) % p.length];
          const n = Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * scale) || 1;
          for (let t = 0; t <= n; t++) if (!dash || t % 10 < 5) dot(at_(ax + ((bx - ax) * t) / n, 0), at_(ay + ((by - ay) * t) / n, 1), c);
          if (!dash) for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) dot(at_(ax, 0) + u, at_(ay, 1) + v, c);
        }),
      );
    const plus = polygons(l.poly).concat(l.hard && l.hard !== true ? polygons(l.hard) : []);
    draw(plus);
    draw(polygons(l.minus), true);
    for (const s of [].concat(l.sway || [])) if (s.area) draw(polygons(s.area), true);
    for (const p of plus) at.push([i, at_(p[0][0], 0), at_(p[0][1], 1)]);
  });
  return { w: W, h: H, px, at };
}

/**
 * 切口落没落在轮廓线上。两层交界处，原画里两边颜色一样、中间也没有线，说明一个完整的东西被切成了两半。
 * 只多带走一点背景不要紧（颜色一样，看不出来），所以再看这个颜色是谁的：物体里面到处都是、背景深处却没有，
 * 就是物体的一块留在了后面那层，镜头一动就会错开。返回最长的几处
 */
export function cuts(art, layer, spec, span) {
  const scale = Math.min(1, 1600 / Math.max(art.w, art.h));
  const { L, W, H } = labelMap(art, scale);
  const px = player.codimgRaster(art, scale, 0, 0, W, H);
  const own = (i) => (L[i] < 0 ? 0 : layer[L[i]]);
  const count = spec.layers.length;
  const depth = (l, y) => {
    const d = [].concat(spec.layers[l].depth ?? 1 - l / (count - 1));
    const t = (y / H - span[l][0]) / Math.max(1e-3, span[l][1] - span[l][0]);
    return d[0] + ((d[1] ?? d[0]) - d[0]) * Math.max(0, Math.min(1, t));
  };
  // 7×7 的小窗里颜色几乎不变 = 这里没有轮廓
  const even = (x, y) => {
    for (let c = 0; c < 3; c++) {
      let lo = 255;
      let hi = 0;
      for (let v = Math.max(0, y - 3); v <= Math.min(H - 1, y + 3); v++)
        for (let u = Math.max(0, x - 3); u <= Math.min(W - 1, x + 3); u++) {
          const p = px[(v * W + u) * 4 + c];
          if (p < lo) lo = p;
          if (p > hi) hi = p;
        }
      if (hi - lo > 14) return false;
    }
    return true;
  };
  const hit = new Map();
  for (let y = 0; y < H - 1; y++)
    for (let x = 0; x < W - 1; x++) {
      const i = y * W + x;
      const a = own(i);
      for (const j of [i + 1, i + W]) {
        const b = own(j);
        if (a === b || hit.has(i)) continue;
        const gap = Math.abs(depth(a, y) - depth(b, y));
        if (gap > 0.1 && even(x, y)) hit.set(i, [Math.min(a, b), Math.max(a, b), gap]);
      }
    }
  // 挨着的连成一段
  const list = [];
  const seen = new Set();
  for (const s of hit.keys()) {
    if (seen.has(s)) continue;
    const group = [s];
    seen.add(s);
    for (let k = 0; k < group.length; k++)
      for (let v = -4; v <= 4; v++)
        for (let u = -4; u <= 4; u++) {
          const q = group[k] + v * W + u;
          if (hit.has(q) && !seen.has(q)) {
            seen.add(q);
            group.push(q);
          }
        }
    if (group.length < 8) continue;
    const mid = group.slice().sort((p, q) => hit.get(p)[2] - hit.get(q)[2])[group.length >> 1];
    const [far, near, gap] = hit.get(mid);
    const x = group.reduce((t, q) => t + (q % W), 0) / group.length;
    const y = group.reduce((t, q) => t + Math.floor(q / W), 0) / group.length;
    const at = group.reduce((p, q) => (Math.hypot((q % W) - x, Math.floor(q / W) - y) < Math.hypot((p % W) - x, Math.floor(p / W) - y) ? q : p));
    const tone = [0, 1, 2].map((c) => group.reduce((t, q) => t + px[q * 4 + c], 0) / group.length);
    const share = { [far]: [0, 0], [near]: [0, 0] };
    const wide = Math.round(70 * scale);
    for (let v = -wide; v <= wide; v += 3)
      for (let u = -wide; u <= wide; u += 3) {
        const [X, Y] = [(at % W) + u, Math.floor(at / W) + v];
        if (X < 9 || Y < 9 || X >= W - 9 || Y >= H - 9) continue;
        const q = Y * W + X;
        const l = own(q);
        if (!share[l] || [[9, 0], [-9, 0], [0, 9], [0, -9], [6, 6], [6, -6], [-6, 6], [-6, -6]].some(([a, b]) => own(q + b * W + a) !== l)) continue; // prettier-ignore
        share[l][0]++;
        if (Math.max(...tone.map((t, c) => Math.abs(t - px[q * 4 + c]))) < 22) share[l][1]++;
      }
    const part = (l) => share[l][1] / (share[l][0] || 1);
    // 反过来的情况：近处那层几乎没有这种颜色，偏偏带着一小块。那是后面那层的东西，被一起切进来了
    if (part(near) < 0.15 && part(far) > 0.3) {
      if (gap * (spec.move ?? 0.014) * art.w < 2.5) continue; // 错开不到两三个像素，看不出来
      const mine = group.flatMap((q) => [q, q + 1, q + W]).filter((q) => own(q) === near);
      const patch = new Set(mine);
      const todo = [...patch];
      const most = W * H * 0.03;
      while (todo.length && patch.size < most) {
        const q = todo.pop();
        for (const n of [q % W ? q - 1 : -1, q % W < W - 1 ? q + 1 : -1, q - W, q + W]) {
          if (n < 0 || n >= W * H || patch.has(n) || own(n) !== near || tone.some((t, c) => Math.abs(t - px[n * 4 + c]) > 16)) continue;
          patch.add(n);
          todo.push(n);
        }
      }
      // 四周都是同一片颜色的话，跟着动也看不出来（发丝间露出的一点天）；连着后面某样东西的轮廓才会重影
      let rough = 0;
      for (const q of patch)
        for (const n of [q + 2, q - 2, q + 2 * W, q - 2 * W])
          if (
            n >= 0 &&
            n < W * H &&
            Math.abs((n % W) - (q % W)) < 3 &&
            own(n) !== near &&
            [0, 1, 2].some((c) => Math.abs(px[n * 4 + c] - px[q * 4 + c]) > 30)
          ) {
            rough++;
            break;
          }
      if (rough < 14 * scale) continue;
      const xs = [...patch].map((q) => q % W);
      const ys = [...patch].map((q) => Math.floor(q / W));
      const [x0, x1, y0, y1] = [
        xs.reduce((a, b) => Math.min(a, b)),
        xs.reduce((a, b) => Math.max(a, b)),
        ys.reduce((a, b) => Math.min(a, b)),
        ys.reduce((a, b) => Math.max(a, b)),
      ];
      const area = patch.size / scale ** 2;
      if (patch.size < most && area >= 90 && patch.size / Math.max(x1 - x0 + 1, y1 - y0 + 1) >= 4)
        list.push({
          x: x0 / scale,
          y: y0 / scale,
          w: (x1 - x0 + 1) / scale,
          h: (y1 - y0 + 1) / scale,
          long: Math.sqrt(area),
          far,
          near,
          gap,
          area,
          rough: rough / scale,
          extra: true,
        });
      continue;
    }
    if (group.length < Math.max(16, 24 * scale) || part(near) < 0.15 || part(near) < 2 * part(far)) continue;
    list.push({ x: (at % W) / scale, y: Math.floor(at / W) / scale, long: group.length / scale, far, near, gap, part: [part(far), part(near)] });
  }
  return list.sort((p, q) => q.long * q.gap - p.long * p.gap);
}

/** 有符号距离（像素，多边形内为正） */
export function signedDistance(mask, W, H) {
  const run = (inside) => {
    const d = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) d[i] = (mask[i] === 1) === inside ? 1e6 : 0;
    const relax = (i, j, c) => {
      if (d[j] + c < d[i]) d[i] = d[j] + c;
    };
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (x) relax(i, i - 1, 1);
        if (y) relax(i, i - W, 1);
        if (x && y) relax(i, i - W - 1, 1.414);
        if (x < W - 1 && y) relax(i, i - W + 1, 1.414);
      }
    for (let y = H - 1; y >= 0; y--)
      for (let x = W - 1; x >= 0; x--) {
        const i = y * W + x;
        if (x < W - 1) relax(i, i + 1, 1);
        if (y < H - 1) relax(i, i + W, 1);
        if (x < W - 1 && y < H - 1) relax(i, i + W + 1, 1.414);
        if (x && y < H - 1) relax(i, i + W - 1, 1.414);
      }
    return d;
  };
  const inside = run(true);
  const outside = run(false);
  return inside.map((v, i) => (mask[i] === 1 ? v : -outside[i]));
}

/** 颜色模型：OKLab 三维直方图，轻微模糊，查询 log(层内概率 / 层外概率) */
export class ColourOdds {
  constructor() {
    this.n = [24, 34, 34];
    this.h = [0, 1].map(() => new Float32Array(24 * 34 * 34));
  }
  bin([L, a, b]) {
    const c = (v, m) => Math.max(1, Math.min(m - 2, Math.round(v)));
    return (c(L / 4.6 + 1, 24) * 34 + c(a / 2.4 + 17, 34)) * 34 + c(b / 2.4 + 17, 34);
  }
  add(side, lab, weight) {
    if (weight > 0) this.h[side][this.bin(lab)] += weight;
  }
  seal() {
    this.h = this.h.map((h) => {
      let s = h;
      for (const step of [1, 34, 34 * 34]) {
        const o = new Float32Array(s.length);
        for (let i = 0; i < s.length; i++) o[i] = s[i] * 0.5 + (s[i - step] || 0) * 0.25 + (s[i + step] || 0) * 0.25;
        s = o;
      }
      const sum = s.reduce((p, q) => p + q, 0) || 1;
      return s.map((v) => v / sum);
    });
    return this;
  }
  /** 圈里也混着背景：按背景的主色估出混了多少，从「里面」的统计里减掉 */
  share() {
    const [out, inn] = this.h;
    const top = [...out.keys()].filter((i) => out[i] > 1e-4).sort((p, q) => out[q] - out[p]);
    let sum = 0;
    const rate = [];
    for (const i of top) {
      rate.push([inn[i] / out[i], out[i]]);
      if ((sum += out[i]) > 0.5) break;
    }
    rate.sort((p, q) => p[0] - q[0]);
    let s = 0;
    let half = 0;
    for (const [r, w] of rate) {
      s = r;
      if ((half += w) > sum / 2) break;
    }
    s = Math.min(0.9, s);
    const left = inn.map((v, i) => Math.max(0, v - s * out[i]));
    const all = left.reduce((p, q) => p + q, 0) || 1;
    this.h[1] = left.map((v) => v / all);
    return this;
  }
  odds(lab) {
    const i = this.bin(lab);
    return Math.max(-5, Math.min(5, Math.log((this.h[1][i] + 1e-5) / (this.h[0][i] + 1e-5))));
  }
}

/** 小顶堆：按代价取出 */
class Heap {
  constructor() {
    this.a = [];
  }
  push(v) {
    const a = this.a;
    let i = a.push(v) - 1;
    while (i) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= v[0]) break;
      a[i] = a[p];
      i = p;
    }
    a[i] = v;
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const v = a.pop();
    if (a.length) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= a.length) break;
        if (c + 1 < a.length && a[c + 1][0] < a[c][0]) c++;
        if (a[c][0] >= v[0]) break;
        a[i] = a[c];
        i = c;
      }
      a[i] = v;
    }
    return top;
  }
}

/**
 * 每块 → 层号。spec.layers 从远到近排列，第 0 层是兜底的背景。
 * 多边形只需粗略圈住物体：先用「离多边形边缘多远 + 颜色更像层内还是层外」给每块打分，
 * 分数含糊的块再从两侧已定的块沿颜色最接近的方向长过去，边界就吸附到真实轮廓上。
 */
export function assignLayers(data, spec) {
  const art = unpack(data);
  const n = art.regions.length;
  const long = Math.max(art.w, art.h);
  const scale = Math.min(1, 2048 / long);
  const { L, W, H } = labelMap(art, scale);
  const colour = art.regions.map((s) => (s.c1 ? s.c.map((v, i) => (v + s.c1[i]) / 2) : s.c));
  const lab = colour.map((c) => toFeat([c[0]], [c[1]], [c[2]]).map((v) => v[0]));

  // 块与块的邻接关系；共同边越长、颜色越近，越容易归到一起
  const pair = new Map();
  const touch = (a, b) => {
    if (a === b || a < 0 || b < 0) return;
    const k = a < b ? a * n + b : b * n + a;
    pair.set(k, (pair.get(k) || 0) + 1);
  };
  const area = new Int32Array(n);
  const rim = new Uint8Array(n);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (L[i] < 0) continue;
      area[L[i]]++;
      if (!x || !y || x === W - 1 || y === H - 1) rim[L[i]] = 1;
      if (x < W - 1) touch(L[i], L[i + 1]);
      if (y < H - 1) touch(L[i], L[i + W]);
    }
  const near = Array.from({ length: n }, () => []);
  for (const [k, len] of pair) {
    const a = Math.floor(k / n);
    const b = k % n;
    const [p, q] = [lab[a], lab[b]];
    const gap = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) / (1 + Math.min(1, len / 12));
    near[a].push([b, gap, len]);
    near[b].push([a, gap, len]);
  }
  const rimLength = near.map((v) => v.reduce((s, e) => s + e[2], 0));

  const brush = (mask, list, v) => {
    for (const p of list) {
      const e = p.map((a, i) => {
        const b = p[(i + 1) % p.length];
        return [a[0] * scale, a[1] * scale, b[0] * scale, b[1] * scale];
      });
      fillSpans(e, W, H, (y, x0, x1) => mask.fill(v, y * W + x0, y * W + x1));
    }
  };
  const masks = spec.layers.map((l, li) => {
    if (!li) return null;
    const plus = polygons(l.poly).concat(l.hard && l.hard !== true ? polygons(l.hard) : []);
    if (!plus.length) throw new Error(`第 ${li + 1} 层「${l.name || ''}」缺少 poly`);
    const mask = new Uint8Array(W * H);
    const paint = (list, v) => brush(mask, list, v);
    paint(plus, 1);
    paint(polygons(l.minus), 2); // 2 = 用户明说要挖掉的地方
    return mask;
  });

  const layer = new Uint8Array(n);
  spec.layers.forEach((l, li) => {
    if (!li) return;
    if (l.hard === true) {
      // 照多边形硬切：一块有一半以上在圈里就归这层，不看颜色
      const hit = new Int32Array(n);
      for (let i = 0; i < W * H; i++) if (masks[li][i] === 1 && L[i] >= 0) hit[L[i]]++;
      for (let r = 0; r < n; r++) if (hit[r] > area[r] * 0.5) layer[r] = li;
      return;
    }
    const snap = Math.max(1, (l.snap ?? spec.snap ?? Math.max(4, long * 0.01)) * scale); // 边界吸附到真实轮廓的范围
    const deep = snap * 4; // 比这更靠里的块直接算层内
    const ring = Math.max(snap * 3, 0.1 * Math.max(W, H)); // 取多大一圈当「层外」的颜色样本
    const cut = new Int32Array(n);
    for (let i = 0; i < W * H; i++) if (masks[li][i] === 2 && L[i] >= 0) cut[L[i]]++;
    const forced = Uint8Array.from(cut, (v, r) => (v > area[r] * 0.5 ? 1 : 0));
    const d = signedDistance(masks[li], W, H);
    const covered = new Uint8Array(W * H); // 被更近的层盖住的地方，颜色不属于这一层，不参与统计
    for (let k = li + 1; k < masks.length; k++) for (let i = 0; i < W * H; i++) if (masks[k][i] === 1) covered[i] = 1;
    const sum = new Float64Array(n);
    const inside = new Float64Array(n);
    const outside = new Float64Array(n);
    for (let i = 0; i < W * H; i++) {
      const r = L[i];
      if (r < 0) continue;
      sum[r] += Math.max(-deep, Math.min(deep, d[i]));
      if (covered[i]) continue;
      if (d[i] > 0) inside[r] += Math.min(1, d[i] / (2 * snap));
      else if (d[i] > -ring) outside[r]++;
    }
    const model = new ColourOdds();
    for (let r = 0; r < n; r++) {
      model.add(1, lab[r], inside[r]);
      model.add(0, lab[r], outside[r]);
    }
    model.seal();
    const score = new Float32Array(n);
    const side = new Int8Array(n); // 1 在层内，-1 在层外，0 待定
    for (let r = 0; r < n; r++) {
      let dist = sum[r] / (area[r] || 1);
      if (!area[r]) {
        const b = art.regions[r].box;
        const x = Math.min(W - 1, Math.max(0, Math.floor(((b[0] + b[2]) / 2) * scale)));
        const y = Math.min(H - 1, Math.max(0, Math.floor(((b[1] + b[3]) / 2) * scale)));
        dist = d[y * W + x];
      }
      if (forced[r]) score[r] = -3;
      else if (dist >= deep * 0.98) score[r] = 3;
      else if (dist <= -snap) score[r] = -3;
      else score[r] = model.odds(lab[r]) / 2 + (dist > 0 ? 0.6 + (2.2 * dist) / deep : (2.5 * dist) / snap);
      if (Math.abs(score[r]) > 1.2) side[r] = Math.sign(score[r]);
    }
    const heap = new Heap();
    const spread = (r) => {
      for (const [q, gap] of near[r]) if (!side[q]) heap.push([gap + 4 * (1.2 - score[q] * side[r]), q, side[r]]);
    };
    for (let r = 0; r < n; r++) if (side[r]) spread(r);
    while (heap.a.length) {
      const [, r, v] = heap.pop();
      if (side[r]) continue;
      side[r] = v;
      spread(r);
    }
    // 清掉孤零零的小岛和小洞（不碰画面边缘的）
    const seen = new Uint8Array(n);
    for (let s = 0; s < n; s++) {
      if (seen[s]) continue;
      const group = [s];
      seen[s] = 1;
      let size = 0;
      let edge = 0; // 碰到画面边缘，或含有用户点名挖掉的块
      for (let i = 0; i < group.length; i++) {
        const r = group[i];
        size += area[r];
        edge |= rim[r] | forced[r];
        for (const [q] of near[r])
          if (!seen[q] && side[q] === side[r]) {
            seen[q] = 1;
            group.push(q);
          }
      }
      const limit = side[s] > 0 ? (0.8 * snap) ** 2 : (1.5 * snap) ** 2;
      if (!edge && size < limit) for (const r of group) side[r] = -side[r];
    }
    // 紧贴剪影的描边（很小的碎块，或者细长的一条），又和它外侧的背景明显不同色 → 是前面这个物体的轮廓线，归给物体。
    // minus 挖掉的块听用户的，只有整条贴着物体的轮廓线才还回去（多边形画得松，常常压到）
    for (let pass = 0; pass < 3; pass++) {
      const flip = [];
      for (let r = 0; r < n; r++) {
        if (side[r] > 0) continue;
        const against = near[r].reduce((s, [q, , len]) => s + (side[q] > 0 ? len : 0), 0);
        if (!against) continue;
        const b = art.regions[r].box;
        const long = Math.max(b[2] - b[0], b[3] - b[1]) * scale;
        const crumb = area[r] <= (0.7 * snap) ** 2 && long <= 2.2 * snap;
        const line = (2 * area[r]) / rimLength[r] <= Math.max(1.5, 0.2 * snap) && against > rimLength[r] * 0.25 && long <= 12 * snap;
        if (forced[r] ? pass || !line || against < rimLength[r] * 0.3 : !crumb && !line) continue;
        let w = 0;
        const mean = [0, 0, 0];
        for (const [q] of near[r])
          if (side[q] < 0) {
            const k = Math.sqrt(area[q]);
            w += k;
            for (let c = 0; c < 3; c++) mean[c] += lab[q][c] * k;
          }
        if (!w || Math.hypot(...mean.map((v, c) => v / w - lab[r][c])) > 7) flip.push(r);
      }
      for (const r of flip) side[r] = 1;
    }
    // 被物体围住的一块（白衣服靠边的一条、一缕头发）：和附近的物体同色、和附近的背景不同色，就是物体的一部分。全局的颜色统计在这里会认错，要看近处
    const lit = new Uint8Array(n);
    const reach = Math.round(3 * snap);
    for (let s = 0; s < n; s++) {
      if (lit[s] || side[s] > 0) continue;
      const group = [s];
      lit[s] = 1;
      let size = 0;
      let open = 0; // 碰到画面边缘，或含有用户点名挖掉的块
      let hug = 0;
      const box = [1e9, 1e9, 0, 0];
      const mean = [0, 0, 0];
      for (let i = 0; i < group.length; i++) {
        const r = group[i];
        size += area[r];
        open |= rim[r] | forced[r];
        const b = art.regions[r].box;
        for (let k = 0; k < 2; k++) {
          box[k] = Math.min(box[k], b[k] * scale);
          box[k + 2] = Math.max(box[k + 2], b[k + 2] * scale);
        }
        for (let c = 0; c < 3; c++) mean[c] += lab[r][c] * area[r];
        for (const [q, , len] of near[r])
          if (side[q] > 0) hug += len;
          else if (!lit[q]) {
            lit[q] = 1;
            group.push(q);
          }
      }
      if (open || !hug || !size || size > (6 * snap) ** 2) continue;
      const mine = new Set(group);
      const like = [0, 0, 0, 0]; // 背景：同色数、总数；物体：同色数、总数
      for (let y = Math.max(0, Math.floor(box[1] - reach)); y < Math.min(H, box[3] + reach); y += 2)
        for (let x = Math.max(0, Math.floor(box[0] - reach)); x < Math.min(W, box[2] + reach); x += 2) {
          const r = L[y * W + x];
          if (r < 0 || mine.has(r)) continue;
          const k = side[r] > 0 ? 2 : 0;
          like[k + 1]++;
          if (Math.hypot(...mean.map((v, c) => v / size - lab[r][c])) < 4) like[k]++;
        }
      const [bg, me] = [like[0] / (like[1] || 1), like[2] / (like[3] || 1)];
      if (me > 0.08 && me > 3 * bg) for (const r of group) side[r] = 1;
    }
    for (let r = 0; r < n; r++) if (side[r] > 0) layer[r] = li;
    if (l.hard) {
      // 单独点名硬切的几处：不管颜色，一半以上在圈里就归这层
      const only = new Uint8Array(W * H);
      const hit = new Int32Array(n);
      brush(only, polygons(l.hard), 1);
      for (let i = 0; i < W * H; i++) if (only[i] && L[i] >= 0) hit[L[i]]++;
      for (let r = 0; r < n; r++) if (hit[r] > area[r] * 0.5) layer[r] = li;
    }
  });
  return { layer, art };
}
