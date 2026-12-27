// 雪落在哪。远近图说「这条线底下比上面近」，画里的线说「它到底在哪」，两样对上了才是帽檐、伞顶、屋脊；
// 只有线没有远近差的是衣服花纹，上面比下面近的是下巴、衣摆，都不积雪。
import { toFeat } from '../../scripts/lib/trace.mjs';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const LONG = 720; // 找线用多大的图，长边多少像素。下面的像素数都是照它定的

/** 面积平均缩小，返回三个通道 */
export function shrink({ w, h, rgba }, W, H) {
  const pass = (src, n, m, N, get, put) => {
    const k = n / N;
    for (let X = 0; X < N; X++) {
      const [a, b] = [X * k, Math.min(n, (X + 1) * k)];
      for (let j = 0; j < m; j++) {
        let [s, t] = [0, 0];
        for (let x = Math.floor(a); x < b; x++) {
          const q = Math.min(b, x + 1) - Math.max(a, x);
          s += src[get(x, j)] * q;
          t += q;
        }
        put(X, j, s / t);
      }
    }
  };
  return [0, 1, 2].map((c) => {
    const mid = new Float32Array(W * h);
    const out = new Float32Array(W * H);
    pass(rgba, w, h, W, (x, y) => (y * w + x) * 4 + c, (X, y, v) => (mid[y * W + X] = v)); // prettier-ignore
    pass(mid, h, W, H, (y, x) => y * W + x, (Y, x, v) => (out[Y * W + x] = v)); // prettier-ignore
    return out;
  });
}

function gauss(a, w, h, s) {
  const r = Math.ceil(s * 2.6);
  const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * s * s)));
  const t = k.reduce((x, y) => x + y);
  const run = (src, step, n, line, m) => {
    const o = new Float32Array(w * h);
    for (let j = 0; j < m; j++)
      for (let i = 0; i < n; i++) {
        let v = 0;
        for (let q = -r; q <= r; q++) v += src[j * line + clamp(i + q, 0, n - 1) * step] * k[q + r];
        o[j * line + i * step] = v / t;
      }
    return o;
  };
  return run(run(a, 1, w, w, h), w, h, 1, w);
}

/** 画里所有大致横着的线：一列一个点，从左连到右。返回 [{ x0, ys, ms }]，ms 是每一点有多清楚 */
function lines(rgb, w, h) {
  const lab = toFeat(...rgb).map((c) => gauss(c, w, h, 1.2));
  const n = w * h;
  const [mag, nx, ny] = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      let [E, F, G] = [0, 0, 0];
      for (const c of lab) {
        const [a, b] = [(c[i + 1] - c[i - 1]) / 2, (c[i + w] - c[i - w]) / 2];
        E += a * a;
        F += a * b;
        G += b * b;
      }
      const l = (E + G) / 2 + Math.sqrt(((E - G) / 2) ** 2 + F * F);
      mag[i] = Math.sqrt(l);
      let [u, v] = Math.abs(F) < 1e-9 ? (E > G ? [1, 0] : [0, 1]) : [F, l - E];
      const m = Math.hypot(u, v) * (v > 0 ? -1 : 1) || 1; // 法线一律朝上
      nx[i] = u / m;
      ny[i] = v / m;
    }
  const at = (x, y) => {
    x = clamp(x, 0, w - 1.001);
    y = clamp(y, 0, h - 1.001);
    const [X, Y] = [x | 0, y | 0];
    const [u, v, i] = [x - X, y - Y, Y * w + X];
    return (mag[i] * (1 - u) + mag[i + 1] * u) * (1 - v) + (mag[i + w] * (1 - u) + mag[i + w + 1] * u) * v;
  };
  // 沿法线最陡的那一点才是线；off 是它离像素中心差多少
  const [peak, off] = [new Float32Array(n), new Float32Array(n)];
  const seeds = [];
  for (let y = 2; y < h - 2; y++)
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      const m = mag[i];
      if (m < 0.9 || ny[i] > -0.38) continue; // 陡过 68 度，雪站不住
      const [p, q] = [at(x + nx[i], y + ny[i]), at(x - nx[i], y - ny[i])];
      if (m < p || m <= q) continue;
      peak[i] = m;
      off[i] = clamp((p - q) / (2 * (2 * m - p - q) + 1e-6), -0.6, 0.6) * ny[i];
      if (m >= 2) seeds.push(i);
    }
  seeds.sort((a, b) => peak[b] - peak[a]);
  const slope = (i) => clamp(-nx[i] / ny[i], -2.6, 2.6);
  const used = new Uint8Array(n);
  const list = [];
  for (const s of seeds) {
    if (used[s]) continue;
    used[s] = 1;
    const pts = new Map([[s % w, s]]);
    for (const dir of [1, -1]) {
      let [i, x, y, k, miss] = [s, s % w, (s / w) | 0, slope(s), 0];
      while (miss < 4) {
        const X = x + dir * (miss + 1);
        if (X < 2 || X >= w - 2) break;
        const want = y + k * dir * (miss + 1);
        let best = -1;
        let cost = 2.2 + Math.abs(k) * 0.9 + miss * 0.4;
        for (let Y = Math.max(2, Math.floor(want - cost)); Y <= Math.min(h - 3, Math.ceil(want + cost)); Y++) {
          const j = Y * w + X;
          if (!peak[j] || used[j]) continue;
          const c = Math.abs(Y - want) + Math.abs(slope(j) - k) * 0.8 - Math.min(1, peak[j] / peak[i]) * 0.6 + miss * 0.3;
          if (c < cost) [cost, best] = [c, j];
        }
        if (best < 0) {
          miss++;
          continue;
        }
        pts.set(X, best);
        used[best] = 1;
        [i, x, y, k, miss] = [best, X, (best / w) | 0, k * 0.6 + slope(best) * 0.4, 0];
      }
    }
    const xs = [...pts.keys()].sort((a, b) => a - b);
    if (xs.length < 5) continue;
    const x0 = xs[0];
    const [ys, ms] = [new Float32Array(xs.at(-1) - x0 + 1), new Float32Array(xs.at(-1) - x0 + 1)];
    xs.forEach((x, j) => {
      const p = pts.get(x);
      ys[x - x0] = ((p / w) | 0) + off[p];
      ms[x - x0] = peak[p];
      for (let g = j ? xs[j - 1] + 1 : x; g < x; g++) {
        const t = (g - xs[j - 1]) / (x - xs[j - 1]);
        ys[g - x0] = ys[xs[j - 1] - x0] * (1 - t) + ys[x - x0] * t;
        ms[g - x0] = peak[p] * 0.5;
      }
    });
    list.push({ x0, ys, ms });
  }
  return list;
}

/**
 * 雪线。im 是画 { w, h, rgba }，M 是远近图 { w, h, near }（0..1：多近）。
 * hold(x, y) 说这一点在不在用户圈的范围里：里面的线不看远近，都算。
 * 返回 [{ x, step, y: […], d: […], near, sure }]：从左到右每隔 step 一个点，单位都是占画长边的几分之几；d 是每一点有多近，near 是整条的
 */
export function ledges(im, M, { most = 160, hold = () => false } = {}) {
  const K = Math.min(1, LONG / Math.max(im.w, im.h));
  const [w, h] = [Math.round(im.w * K), Math.round(im.h * K)];
  const L = Math.max(w, h);
  const u = L / LONG;
  const at = (x, y) => {
    x = clamp((x * M.w) / w - 0.5, 0, M.w - 1.001);
    y = clamp((y * M.h) / h - 0.5, 0, M.h - 1.001);
    const [X, Y] = [x | 0, y | 0];
    const [p, q, i, a] = [x - X, y - Y, Y * M.w + X, M.near];
    return (a[i] * (1 - p) + a[i + 1] * p) * (1 - q) + (a[i + M.w] * (1 - p) + a[i + M.w + 1] * p) * q;
  };
  const parts = [];
  for (const c of lines(shrink(im, w, h), w, h)) {
    const m = c.ys.length;
    const off = (j, k) => at(c.x0 + j, c.ys[j] + k * u); // 线下面 k 个像素那里多近
    const near = Float32Array.from(c.ys, (_, j) => Math.max(off(j, 5), off(j, 9)));
    // 底下比上面近多少，0..1。要就在线上近起来，差几个像素的是贴着真的边的另一条线；树枝、桌面的下沿是上面近，雪站不住
    const lip = Float32Array.from(c.ys, (_, j) => {
      const [low, high] = [Math.max(off(j, 4), off(j, 6)), Math.min(off(j, -3), off(j, -6))];
      return clamp((low - high) / (0.4 * low + 0.02) - 0.12, 0, 1);
    });
    const held = Array.from(c.ys, (y, j) => hold((c.x0 + j) / L, y / L));
    for (let j = 0; j < m; j++) if (held[j]) lip[j] = Math.max(lip[j], 0.7);
    // 只留远近对得上的几截；中间断开一点点的接着算
    const ok = Array.from(lip, (v) => v > 0.22);
    for (let j = 0, last = -99; j < m; j++) if (ok[j]) { if (j - last > 1 && j - last <= 6) ok.fill(true, last, j); last = j; } // prettier-ignore
    // 底下突然近了、远了，是从一样东西接到了另一样上（伞尖接到后面的树篱），在那儿断开
    for (let j = 0; j < m; j++) {
      const by = near.subarray(Math.max(0, j - 3), j + 4);
      if (!held[j] && Math.max(...by) > 1.5 * Math.min(...by)) ok[j] = false;
    }
    for (let j = 0; j < m; j++) {
      if (!ok[j]) continue;
      let e = j;
      while (e < m && ok[e]) e++;
      if (e - j >= 5) {
        const cut = (a) => a.slice(j, e);
        const [ys, ns, ms, ls] = [cut(c.ys), cut(near), cut(c.ms), cut(lip)];
        const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
        parts.push({ x0: c.x0 + j, ys, ns, sure: mean(ls), worth: mean(ls) * Math.min(1, mean(ms) / 5) * (e - j) ** 0.6 });
      }
      j = e;
    }
  }
  // 同一道边常有两三条并排的线（勾的墨线、受光的边）：先占的留下，后来的让开，只剩没人占的几截
  parts.sort((a, b) => b.worth - a.worth);
  const taken = new Float32Array(w * h).fill(0);
  const R = Math.max(2, Math.round(7 * u));
  const kept = [];
  for (const p of parts) {
    const m = p.ys.length;
    const free = Array.from(p.ys, (y, j) => !taken[clamp(Math.round(y), 0, h - 1) * w + p.x0 + j]);
    for (let j = 0; j < m; j++) {
      if (!free[j]) continue;
      let e = j;
      while (e < m && free[e]) e++;
      if (e - j >= Math.max(5, 0.4 * m)) kept.push({ ...p, x0: p.x0 + j, ys: p.ys.slice(j, e), ns: p.ns.slice(j, e), worth: (p.worth * (e - j)) / m });
      j = e;
    }
    for (let j = 0; j < m; j++) for (let k = -R; k <= R; k++) taken[clamp(Math.round(p.ys[j]) + k, 0, h - 1) * w + p.x0 + j] = 1;
  }
  // 断成几截的接起来，不然一把伞上的雪会裂成三段
  const mid = (a) => Float32Array.from(a).sort()[a.length >> 1];
  const tilt = (ys, end) => {
    const m = ys.length;
    const k = Math.min(12, m - 1);
    return end ? (ys[m - 1] - ys[m - 1 - k]) / k : (ys[k] - ys[0]) / k;
  };
  for (let again = true; again; ) {
    again = false;
    for (const a of kept) {
      let best = null;
      let cost = 1;
      const xa = a.x0 + a.ys.length - 1;
      for (const b of kept) {
        const g = b.x0 - xa;
        if (b === a || g < 1 || g > Math.min(22 * u, 6 * u + 0.35 * Math.min(a.ys.length, b.ys.length))) continue;
        if (Math.abs(Math.log(mid(a.ns.slice(-8)) / mid(b.ns.slice(0, 8)))) > 0.4) continue; // 不是一样东西
        const [ya, yb] = [a.ys.at(-1), b.ys[0]];
        const [p, q] = [tilt(a.ys, true), tilt(b.ys, false)];
        const c = (Math.abs(yb - ya - ((p + q) / 2) * g) / (3 * u + 0.3 * g) + Math.abs(p - q) / 1.6) / 2 + g / (60 * u);
        if (c < cost) [cost, best] = [c, b];
      }
      if (!best) continue;
      const g = best.x0 - xa;
      const [ys, ns] = ['ys', 'ns'].map((k) => Float32Array.from([...a[k], ...Array.from({ length: g - 1 }, (_, i) => a[k].at(-1) + ((best[k][0] - a[k].at(-1)) * (i + 1)) / g), ...best[k]]));
      const [m, n] = [a.ys.length, best.ys.length];
      Object.assign(a, { ys, ns, sure: (a.sure * m + best.sure * n) / (m + n), worth: a.worth + best.worth });
      kept.splice(kept.indexOf(best), 1);
      again = true;
      break;
    }
  }
  return kept
    .filter((p) => p.ys.length >= 6 * u)
    .sort((a, b) => b.worth - a.worth)
    .slice(0, most)
    .map((p) => {
      // 抹掉一两个像素的抖
      const m = p.ys.length;
      const even = (a, r, v) => Array.from(a, (_, j) => {
        let [s, t] = [0, 0];
        for (let k = -r; k <= r; k++) if (j + k >= 0 && j + k < m) { const g = Math.exp(-k * k / v); s += a[j + k] * g; t += g; } // prettier-ignore
        return s / t;
      });
      const [ys, ns] = [even(p.ys, 3, 3), even(p.ns, 12, 60)];
      const step = Math.max(1, Math.floor(1.5 * u));
      const [y, d] = [[], []];
      for (let j = 0; j < m; j += step) y.push((ys[j] + 0.5) / L), d.push(ns[j]);
      const under = mid(ys.map((v, j) => at(p.x0 + j, v + 15 * u)));
      return { x: (p.x0 + 0.5) / L, step: step / L, y, d, near: mid(p.ns), under, sure: p.sure };
    })
    .filter((r) => r.near > 0.04 || (r.under > 0.4 * r.near && r.under < 3 * r.near)); // 很远又很薄的、飘在山头上的是云的边
}
