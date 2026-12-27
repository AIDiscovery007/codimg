// 把画里的东西剪下来：照着粗略的圈，沿画里真正的边分出里外。
// 画是一张平面分区，边界本来就是精确的，所以尽量剪在「块」的边上；一块颜色横跨里外时
// （连成一片的墨线、和墙同色的衣服），才在最省的地方切断。
// 做法是最小割：每个小块按颜色像里面还是像外面、离圈多深打分，切口越长、切断的颜色越一致越贵。
import { arcs, loops } from '../scripts/lib/vec.mjs';
import { ColourOdds, fillSpans, labelMap, polygons, signedDistance } from '../scripts/lib/layers.mjs';
import { toFeat } from '../scripts/lib/trace.mjs';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** 最大流（Dinic），边权是小数。返回每个点在不在源点那边 */
function split(n, src, snk, A, B, C) {
  // 点 n 是源，n + 1 是汇
  const N = n + 2;
  const deg = new Int32Array(N + 1);
  const edges = [];
  const link = (a, b, c, d) => {
    if (c <= 0 && d <= 0) return;
    edges.push(a, b, c, d);
    deg[a + 1]++;
    deg[b + 1]++;
  };
  for (let i = 0; i < n; i++) {
    if (src[i] > snk[i]) link(n, i, src[i] - snk[i], 0);
    else if (snk[i] > src[i]) link(i, n + 1, snk[i] - src[i], 0);
  }
  for (let i = 0; i < A.length; i++) link(A[i], B[i], C[i], C[i]);
  for (let i = 0; i < N; i++) deg[i + 1] += deg[i];
  const at = deg.slice();
  const m = edges.length / 2;
  const to = new Int32Array(m);
  const cap = new Float32Array(m);
  const twin = new Int32Array(m);
  for (let i = 0; i < edges.length; i += 4) {
    const [a, b, c, d] = [edges[i], edges[i + 1], edges[i + 2], edges[i + 3]];
    const p = at[a]++;
    const q = at[b]++;
    to[p] = b;
    cap[p] = c;
    twin[p] = q;
    to[q] = a;
    cap[q] = d;
    twin[q] = p;
  }
  const level = new Int32Array(N);
  const next = new Int32Array(N);
  const queue = new Int32Array(N);
  const path = new Int32Array(N);
  const EPS = 1e-4;
  for (;;) {
    level.fill(-1);
    level[n] = 0;
    queue[0] = n;
    let end = 1;
    for (let i = 0; i < end; i++) {
      const u = queue[i];
      for (let e = deg[u]; e < deg[u + 1]; e++)
        if (cap[e] > EPS && level[to[e]] < 0) {
          level[to[e]] = level[u] + 1;
          queue[end++] = to[e];
        }
    }
    if (level[n + 1] < 0) break;
    for (let i = 0; i < N; i++) next[i] = deg[i];
    // 沿层次图一条条找增广路，走不通就退回来
    let d = 0;
    let u = n;
    for (;;) {
      if (u === n + 1) {
        let f = Infinity;
        for (let i = 0; i < d; i++) f = Math.min(f, cap[path[i]]);
        let back = 0;
        for (let i = d - 1; i >= 0; i--) {
          cap[path[i]] -= f;
          cap[twin[path[i]]] += f;
          if (cap[path[i]] <= EPS) back = i;
        }
        d = back;
        u = to[twin[path[back]]];
      }
      let go = -1;
      for (; next[u] < deg[u + 1]; next[u]++) {
        const e = next[u];
        if (cap[e] > EPS && level[to[e]] === level[u] + 1) {
          go = e;
          break;
        }
      }
      if (go >= 0) {
        path[d++] = go;
        u = to[go];
      } else {
        if (!d) break;
        level[u] = -2;
        u = to[twin[path[--d]]];
        next[u]++;
      }
    }
  }
  return Uint8Array.from({ length: n }, (_, i) => (level[i] !== -1 ? 1 : 0));
}

/** 连通块：返回 [编号, 每块多大]。only(i) 决定哪些像素参与 */
export function islands(W, H, only) {
  const id = new Int32Array(W * H);
  const size = [0];
  const todo = [];
  for (let s = 0; s < W * H; s++) {
    if (id[s] || !only(s)) continue;
    const k = size.length;
    size.push(0);
    id[s] = k;
    todo.push(s);
    while (todo.length) {
      const i = todo.pop();
      size[k]++;
      const x = i % W;
      if (x && !id[i - 1] && only(i - 1)) (id[i - 1] = k), todo.push(i - 1);
      if (x < W - 1 && !id[i + 1] && only(i + 1)) (id[i + 1] = k), todo.push(i + 1);
      if (i >= W && !id[i - W] && only(i - W)) (id[i - W] = k), todo.push(i - W);
      if (i < W * H - W && !id[i + W] && only(i + W)) (id[i + W] = k), todo.push(i + W);
    }
  }
  return [id, size];
}

/** 方窗平均，连做两遍接近高斯 */
export function smear(src, W, H, r) {
  let a = Float32Array.from(src);
  for (let pass = 0; pass < 2; pass++) {
    for (const [n, m, step, line] of [
      [W, H, 1, W],
      [H, W, W, 1],
    ]) {
      const o = new Float32Array(W * H);
      for (let j = 0; j < m; j++) {
        const b = j * line;
        let s = 0;
        for (let i = -r; i <= r; i++) s += a[b + clamp(i, 0, n - 1) * step];
        for (let i = 0; i < n; i++) {
          o[b + i * step] = s / (2 * r + 1);
          s += a[b + Math.min(n - 1, i + r + 1) * step] - a[b + Math.max(0, i - r) * step];
        }
      }
      a = o;
    }
  }
  return a;
}

/** 剪刀台：一张画铺一次，剪多少样都行 */
export function table(art, most = 11e6) {
  const K = clamp(Math.floor(Math.sqrt(most / (art.w * art.h))), 1, 4);
  // 下面写成像素的尺寸都是照 1000×1000 的图定的，图大图小按边长折算，同一张图放大缩小剪出来才一样
  const U = clamp(Math.sqrt(art.w * art.h) / 1000, 0.3, 5);
  const { L, W, H } = labelMap(art, K);
  const n = art.regions.length;
  const rgb = new Float32Array(n * 3);
  art.regions.forEach((s, i) => {
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = s.c1 ? (s.c[c] + s.c1[c]) / 2 : s.c[c];
  });
  const col = (c) => Float32Array.from({ length: n }, (_, i) => rgb[i * 3 + c]);
  const lab = toFeat(col(0), col(1), col(2));
  const tone = (r) => [lab[0][r], lab[1][r], lab[2][r]];
  /** 原图坐标的多边形 → 窗口里的蒙版 */
  const stamp = (list, x, y, w, h) => {
    const m = new Uint8Array(w * h);
    for (const p of list)
      fillSpans(
        p.map((a, i) => {
          const b = p[(i + 1) % p.length];
          return [a[0] * K - x, a[1] * K - y, b[0] * K - x, b[1] * K - y];
        }),
        w,
        h,
        (j, a, b) => m.fill(1, j * w + a, j * w + b),
      );
    return m;
  };

  /** 拆图层认出来的色块（色图里的第 k 种颜色）→ 窗口里的蒙版。of 传 map.maybe，要的就是断开的几截中间、说不准是不是他的地方 */
  const print = ({ map, k, at: [tx, ty, sx, sy] }, x, y, w, h, of = map.id) => {
    const m = new Uint8Array(w * h);
    const put = (v, t, s, size, n) => Math.floor(((((v + 0.5) / K - size / 2 - t) / (1 + s) + size / 2) * n) / size);
    const cols = Int32Array.from({ length: w }, (_, i) => put(x + i, tx, sx, art.w, map.w));
    for (let j = 0; j < h; j++) {
      const v = put(y + j, ty, sy, art.h, map.h);
      if (v >= 0 && v < map.h) for (let i = 0; i < w; i++) if (cols[i] >= 0 && cols[i] < map.w && of[v * map.w + cols[i]] === k) m[j * w + i] = 1;
    }
    return m;
  };
  /** 色块占了原图哪一块 */
  const extent = ({ map, k, at: [tx, ty, sx, sy] }) => {
    let [a, b, c, d] = [map.w, map.h, 0, 0];
    for (let i = 0; i < map.id.length; i++) if (map.id[i] === k) (a = Math.min(a, i % map.w)), (c = Math.max(c, (i % map.w) + 1)), (b = Math.min(b, (i / map.w) | 0)), (d = Math.max(d, ((i / map.w) | 0) + 1));
    const go = (v, t, s, size, n) => ((v * size) / n - size / 2) * (1 + s) + t + size / 2;
    return [go(a, tx, sx, art.w, map.w), go(b, ty, sy, art.h, map.h), go(c, tx, sx, art.w, map.w), go(d, ty, sy, art.h, map.h)];
  };

  /**
   * 剪一样东西。poly 粗略圈住它（沿着边画，偏里偏外几个像素都行），或者 shape 拆图层认出来的色块（差一两个像素）；
   * minus 圈里不要的；keep 圈里一定要的；loose 圈画得有多松（原图像素），不写按大小估。返回 { x, y, w, h, mask }，单位是 1/K 像素
   */
  function cut({ poly, shape, minus, keep, loose }) {
    const plus = shape ? [] : polygons(poly);
    const xs = plus.flat().map((p) => p[0]);
    const ys = plus.flat().map((p) => p[1]);
    const box = shape ? extent(shape) : [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const area = shape ? shape.size : plus.reduce((s, p) => s + Math.abs(p.reduce((t, a, i) => t + a[0] * p[(i + 1) % p.length][1] - a[1] * p[(i + 1) % p.length][0], 0)) / 2, 0);
    const m = loose ?? (shape ? 2 * U : clamp(0.07 * Math.sqrt(area), 2.4 * U, 13 * U));
    const ring = Math.max(3 * m, 0.16 * Math.max(box[2] - box[0], box[3] - box[1]));
    const x = clamp(Math.floor((box[0] - ring) * K), 0, W);
    const y = clamp(Math.floor((box[1] - ring) * K), 0, H);
    const w = clamp(Math.ceil((box[2] + ring) * K), 0, W) - x;
    const h = clamp(Math.ceil((box[3] + ring) * K), 0, H) - y;
    if (w < 2 || h < 2) return null;
    const inside = shape ? print(shape, x, y, w, h) : stamp(plus, x, y, w, h);
    const unsure = shape?.map.maybe ? print(shape, x, y, w, h, shape.map.maybe) : null; // 算在圈里，是不是他只看颜色
    unsure?.forEach((v, i) => v && (inside[i] = 1));
    const no = minus ? stamp(polygons(minus), x, y, w, h) : null;
    const yes = keep ? stamp(polygons(keep), x, y, w, h) : null;
    const d = signedDistance(inside, w, h);

    // 小块：小的整块算一个，大的按格子切开，横跨里外时才切得断
    const T = Math.max(3, Math.round(3.7 * U * K));
    const cols = Math.ceil(w / T);
    const key = new Map();
    const atom = new Int32Array(w * h);
    const owner = [];
    const wide = (r) => {
      const b = art.regions[r].box;
      return Math.max(b[2] - b[0], b[3] - b[1]) > 9 * U;
    };
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const r = L[(y + j) * W + x + i];
        const t = r >= 0 && wide(r) ? ((j / T) | 0) * cols + ((i / T) | 0) + 1 : 0;
        const k = (r + 1) * (cols * Math.ceil(h / T) + 2) + t;
        let a = key.get(k);
        if (a === undefined) {
          key.set(k, (a = owner.length));
          owner.push(r);
        }
        atom[j * w + i] = a;
      }
    const n = owner.length;
    const size = new Float32Array(n);
    const deep = new Float32Array(n);
    const hard = new Float32Array(n);
    const vague = new Float32Array(n);
    const pair = new Map();
    const touch = (a, b) => {
      if (a === b) return;
      const k = a < b ? a * n + b : b * n + a;
      pair.set(k, (pair.get(k) || 0) + 1 / K);
    };
    const prior = (v) => (v < 0 ? -0.25 - (1.4 * -v) / m : Math.min(0.55, 0.1 + (0.45 * v) / (2 * m)));
    for (let j = 0, i = 0; j < h; j++)
      for (let u = 0; u < w; u++, i++) {
        const a = atom[i];
        const v = d[i] / K;
        size[a]++;
        deep[a] += unsure?.[i] ? -0.1 : prior(v); // 说不准的地方，颜色得真像他才算
        if (unsure?.[i]) vague[a]++;
        if (no?.[i] || (v < -1.3 * m && !(shape && yes?.[i]))) hard[a]--;
        else if (yes?.[i] || (shape && v > 1.3 * m && !unsure?.[i])) hard[a]++;
        if (u < w - 1) touch(a, atom[i + 1]);
        if (j < h - 1) touch(a, atom[i + w]);
      }
    const A = new Int32Array(pair.size);
    const B = new Int32Array(pair.size);
    const C = new Float32Array(pair.size);
    let e = 0;
    for (const [k, len] of pair) {
      A[e] = Math.floor(k / n);
      B[e] = k % n;
      const [r, s] = [owner[A[e]], owner[B[e]]];
      const gap = r < 0 || s < 0 ? (r === s ? 0 : 99) : Math.hypot(lab[0][r] - lab[0][s], lab[1][r] - lab[1][s], lab[2][r] - lab[2][s]);
      C[e++] = len * U * 0.92 * (0.05 + Math.exp(-((gap / 6) ** 2))); // 面积按平方长，切口按边长，乘上 U 才一样
    }
    // 从圈外一路走进来，不跨过任何明显的边能走到哪：地面会漫到脚边，漫不进勾了线的衣服。
    // wall = 最好走的那条路上最高的一道坎；far = 不换颜色能一直走进来的话，走了多远（穿过圈的墨线靠它认出来）
    const near = Array.from({ length: n }, () => []);
    for (let i = 0; i < e; i++) {
      const [r, s] = [owner[A[i]], owner[B[i]]];
      const gap = r === s ? 0 : r < 0 || s < 0 ? 99 : Math.hypot(lab[0][r] - lab[0][s], lab[1][r] - lab[1][s], lab[2][r] - lab[2][s]);
      near[A[i]].push(B[i], gap);
      near[B[i]].push(A[i], gap);
    }
    const [wall, far] = [new Float32Array(n).fill(1e9), new Float32Array(n).fill(1e9)];
    const outer = [];
    for (let a = 0; a < n; a++) if (deep[a] / size[a] < prior(-0.6 * m)) outer.push(a);
    const step = Math.sqrt(size.reduce((s, v) => s + v, 0) / n) / K;
    for (const [dist, cost] of [
      [wall, (v, gap) => Math.max(v, gap)],
      [far, (v, gap) => (gap < 2.5 ? v + step : 1e9)],
    ]) {
      const buckets = [];
      const push = (a, v) => {
        dist[a] = v;
        (buckets[Math.min(4000, Math.floor(v * 8))] ||= []).push(a);
      };
      for (const a of outer) push(a, 0);
      for (let b = 0; b < buckets.length; b++)
        for (let i = 0; i < (buckets[b]?.length || 0); i++) {
          const a = buckets[b][i];
          if (Math.floor(dist[a] * 8) < b) continue;
          for (let q = 0; q < near[a].length; q += 2) {
            const v = cost(dist[a], near[a][q + 1]);
            if (v < dist[near[a][q]] - 1e-3 && v < 500) push(near[a][q], v);
          }
        }
    }

    // 颜色：先拿圈外一圈和圈里深处当样本，分完一遍再用分出来的里外重新统计
    let side = null;
    const backs = new Map(); // 圈外的主要颜色
    for (const a of outer) if (owner[a] >= 0) backs.set(owner[a], (backs.get(owner[a]) || 0) + size[a]);
    const floor = [...backs].sort((p, q) => q[1] - p[1]).slice(0, 40);
    const same = new Float32Array(n);
    for (let a = 0; a < n; a++) {
      let best = 99;
      if (owner[a] >= 0) for (const [r] of floor) best = Math.min(best, Math.hypot(lab[0][r] - lab[0][owner[a]], lab[1][r] - lab[1][owner[a]], lab[2][r] - lab[2][owner[a]]));
      same[a] = best;
    }
    // 被线整个围住、和背景一个颜色的地方：占了圈里一大片的是他自己（白纸上勾线的白猫），小块的多半是胳膊和身体之间的空当
    const roomy = new Uint8Array(n);
    const [closed, room] = islands(w, h, (i) => d[i] > 0 && wall[atom[i]] > 7 && same[atom[i]] < 1.1);
    for (let i = 0; i < w * h; i++) if (closed[i] && room[closed[i]] > 0.4 * area * K * K) roomy[atom[i]] = 1;
    for (let pass = 0; pass < 3; pass++) {
      const model = new ColourOdds();
      const [inn, out] = [new Float32Array(n), new Float32Array(n)];
      for (let i = 0; i < w * h; i++) {
        const a = atom[i];
        const v = d[i] / K;
        if (side) (side[a] ? inn : out)[a] += 1;
        else if (v > 0) inn[a] += unsure?.[i] ? 0 : Math.min(1, v / (2 * m));
        else if (v < -0.6 * m) out[a] += 1;
      }
      for (let a = 0; a < n; a++)
        if (owner[a] >= 0) {
          model.add(1, tone(owner[a]), inn[a]);
          model.add(0, tone(owner[a]), out[a]);
        }
      model.seal();
      // 圈外多半是透明的（贴纸、抠好的图）：漏在圈外的那点墨线不能当成背景的颜色，不透明的就是他
      const known = out.reduce((t, v, a) => (owner[a] < 0 ? t : t + v), 0) / Math.max(1, out.reduce((t, v) => t + v, 0));
      if (!side) model.share();
      const src = new Float32Array(n);
      const snk = new Float32Array(n);
      for (let a = 0; a < n; a++) {
        const px = size[a] / (K * K);
        let odds = owner[a] < 0 ? -5 : model.odds(tone(owner[a]));
        if (owner[a] >= 0 && odds < 0) odds *= known;
        // 漫不进去的地方，颜色像背景也多半是衣服；除非和背景一模一样，那是胳膊和身体之间的空当
        if (odds < 0 && wall[a] > 7 && vague[a] < 0.5 * size[a]) odds *= roomy[a] ? 0 : same[a] < 1.1 ? 0.8 : 0.2;
        let u = deep[a] / size[a] + odds * 0.3 - (shape ? 0 : 1.3 * Math.exp(-far[a] / (1.5 * m)));
        if (Math.abs(hard[a]) > size[a] * 0.5) u = Math.sign(hard[a]) * 40;
        if (u > 0) src[a] = u * px;
        else snk[a] = -u * px;
      }
      side = split(n, src, snk, A, B, C);
    }
    let mask = Uint8Array.from(atom, (a) => side[a]);

    // 从一块颜色中间切开的地方是格子状的锯齿，抹圆它；沿着真正的边走的地方不动
    const seen = new Map();
    for (let a = 0; a < n; a++) if (owner[a] >= 0) seen.set(owner[a], (seen.get(owner[a]) || 0) | (side[a] ? 1 : 2));
    const soft = smear(mask, w, h, Math.round(0.6 * T));
    mask = mask.map((v, i) => (seen.get(owner[atom[i]]) === 3 && !(no?.[i] || yes?.[i]) ? (soft[i] > 0.5 ? 1 : 0) : v));

    // 零星的小岛去掉，针眼大的小洞补上
    const [id, big] = islands(w, h, (i) => mask[i]);
    const least = Math.max(0, ...big) * (shape ? 0.004 : 0.03); // 色块本来就可能有好几处（一排吊环）
    const scrap = mask.map((v, i) => (v && big[id[i]] < least && !yes?.[i] ? 1 : 0));
    mask = mask.map((v, i) => (v && (big[id[i]] >= least || yes?.[i]) ? 1 : 0));
    const [hole, gap] = islands(w, h, (i) => !mask[i]);
    const open = new Set();
    for (let i = 0; i < w; i++) open.add(hole[i]).add(hole[(h - 1) * w + i]);
    for (let j = 0; j < h; j++) open.add(hole[j * w]).add(hole[j * w + w - 1]);
    const pin = Math.min(8.4 * U * U, 0.6 * m * m) * K * K;
    mask = mask.map((v, i) => (!v && !open.has(hole[i]) && gap[hole[i]] < pin && !no?.[i] ? 1 : v));
    const p = trim({ x, y, w, h, mask });
    return p && { ...p, scrap: trim({ x, y, w, h, mask: scrap }), ...(shape ? { leak: 0, lost: [], blank: [] } : doubt()) };

    /** 剪得可疑的地方。leak：剪进来的有多少是从大片背景上切下来的（同一块颜色，大半在剪影外面）；lost：圈里不像背景、又没剪进来的几块；
     blank：和背景一个颜色、被他围在中间、当成空当没剪进来的（白衣服、白肚皮也长这样） */
    function doubt() {
      const [inn, out] = [new Map(), new Map()];
      for (let i = 0; i < w * h; i++) {
        const r = owner[atom[i]];
        const t = mask[i] ? inn : out;
        t.set(r, (t.get(r) || 0) + 1);
      }
      let [all, bad] = [0, 0];
      for (const [r, v] of inn) {
        all += v;
        if (r < 0 || v < (out.get(r) || 0)) bad += v;
      }
      const away = signedDistance(mask, w, h);
      const odd = (i) => !mask[i] && d[i] > 0 && !no?.[i] && away[i] < -1.5 * U * K && owner[atom[i]] >= 0 && same[atom[i]] > 10;
      const [id, size] = islands(w, h, odd);
      const least = Math.max(14 * U * U, area * 0.0025) * K * K;
      const parts = (id, size, least, only = () => true) =>
        size
          .map((n, k) => ({ n, k }))
          .filter((e) => e.k && e.n > least)
          .sort((p, q) => q.n - p.n)
          .slice(0, 4)
          .map(({ k }) => {
            const px = [];
            for (let i = 0; i < w * h; i++) if (id[i] === k && only(i)) px.push((y + ((i / w) | 0)) * W + x + (i % w));
            return px;
          });
      const lost = parts(id, size, least);
      const blank = parts(closed, room, 0.06 * area * K * K, (i) => !mask[i] && !no?.[i]).filter((px) => px.length > 0.05 * area * K * K);
      return { leak: all ? bad / all : 0, lost, blank };
    }
  }

  /** 裁掉四周的空白 */
  function trim(p) {
    let [x0, y0, x1, y1] = [p.w, p.h, -1, -1];
    for (let j = 0, i = 0; j < p.h; j++)
      for (let u = 0; u < p.w; u++, i++)
        if (p.mask[i]) {
          if (u < x0) x0 = u;
          if (u > x1) x1 = u;
          if (j < y0) y0 = j;
          if (j > y1) y1 = j;
        }
    if (x1 < 0) return null;
    const [w, h] = [x1 - x0 + 1, y1 - y0 + 1];
    const mask = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) mask.set(p.mask.subarray((j + y0) * p.w + x0, (j + y0) * p.w + x0 + w), j * w);
    return { x: p.x + x0, y: p.y + y0, w, h, mask };
  }
  return { K, U, W, H, L, rgb, lab, tone, cut, stamp, print, extent, trim, art };
}

/** 蒙版 → 光滑的闭合曲线（原图坐标，1/prec 像素为单位，可以直接交给 encode） */
export function curves(p, K, { prec = 8, tol = 0.14, dx = 0, dy = 0 } = {}) {
  // 四周留一圈空，贴着边的地方才闭得上
  const [w, h] = [p.w + 2, p.h + 2];
  const L = new Int32Array(w * h);
  for (let j = 0; j < p.h; j++) for (let i = 0; i < p.w; i++) if (p.mask[j * p.w + i]) L[(j + 1) * w + i + 1] = 1;
  const G = arcs(L, w, h, K, { tol, prec });
  const [X, Y] = [Math.round(((p.x - 1) / K + dx) * prec), Math.round(((p.y - 1) / K + dy) * prec)];
  return (loops(G, 2)[1] || []).map((o) => o.map((v, i) => (i % 3 === 0 ? v + X : i % 3 === 1 ? v + Y : v)));
}
