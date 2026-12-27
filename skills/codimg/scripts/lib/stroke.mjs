// 描边图形（图标、线条 logo）：把「描边」那一整块颜色还原成真正的 stroke（中心线 + 线宽），填色落在描边围出的面里。
// 步骤：分块结果放大成标签图 → 找出粗细均匀的块 → 细化出骨架 → 剪掉拐角带出的枝杈 → 接成一笔一笔的线 → 直线、圆弧、三次曲线。
// 这里只求大致画对（误差半像素以内），精确的数字交给 fit.mjs 照着像素去校。
import { cleanSVG, hex, idMap, num, polyline, primitives, unit } from './clean.mjs';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const median = (a) => [...a].sort((p, q) => p - q)[a.length >> 1] ?? 0;
/** 色差：深浅为主，颜色为辅（压缩会让细线的颜色跟着邻居跑） */
const gap = (a, b) => {
  const y = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  const d = y(a) - y(b);
  return Math.hypot(d, 0.35 * (a[0] - b[0] - d), 0.35 * (a[2] - b[2] - d));
};

/** 里面每个像素到最近的外面有多远（精确欧氏距离） */
function distance(mask, w, h) {
  const F = new Float64Array(w * h);
  const n = Math.max(w, h) + 2;
  const f = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const line = (len, get, set) => {
    // 两头补一格「外面」
    f[0] = f[len + 1] = 0;
    for (let i = 0; i < len; i++) f[i + 1] = get(i);
    let k = 0;
    v[0] = 0;
    z[0] = -Infinity;
    z[1] = Infinity;
    for (let q = 1; q < len + 2; q++) {
      let s;
      do s = (f[q] + q * q - f[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k]);
      while (s <= z[k] && k-- > 0);
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < len + 2; q++) {
      while (z[k + 1] < q) k++;
      if (q > 0 && q <= len) set(q - 1, (q - v[k]) ** 2 + f[v[k]]);
    }
  };
  for (let x = 0; x < w; x++)
    line(
      h,
      (y) => (mask[y * w + x] ? 1e12 : 0),
      (y, d) => (F[y * w + x] = d),
    );
  for (let y = 0; y < h; y++)
    line(
      w,
      (x) => F[y * w + x],
      (x, d) => (F[y * w + x] = d),
    );
  return F.map((d) => (d > 0 ? Math.sqrt(d) - 0.5 : 0));
}

const RING = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
];
/** 细化成一个像素宽的骨架（Zhang-Suen，再去掉多余的拐角像素） */
function thin(mask, w, h) {
  const m = new Uint8Array((w + 2) * (h + 2));
  const W = w + 2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[(y + 1) * W + x + 1] = mask[y * w + x] ? 1 : 0;
  const o = RING.map(([x, y]) => y * W + x);
  let on = [];
  for (let i = 0; i < m.length; i++) if (m[i]) on.push(i);
  for (let hit = true; hit;) {
    hit = false;
    for (const s of [0, 1]) {
      const cut = [];
      for (const i of on) {
        let b = 0;
        let a = 0;
        for (let k = 0; k < 8; k++) {
          const p = m[i + o[k]];
          b += p;
          if (!p && m[i + o[(k + 1) & 7]]) a++;
        }
        if (b < 2 || b > 6 || a !== 1) continue;
        const [N, , E, , S, , V] = o.map((d) => m[i + d]);
        if (s ? N * E * V || N * S * V : N * E * S || E * S * V) continue;
        cut.push(i);
      }
      if (cut.length) hit = true;
      for (const i of cut) m[i] = 0;
      on = on.filter((i) => m[i]);
    }
  }
  for (const i of on) {
    // 拿掉它，剩下的邻居仍然连着，就不需要它
    const near = [...Array(8).keys()].filter((k) => m[i + o[k]]);
    if (near.length < 2) continue;
    const seen = new Set([near[0]]);
    for (const k of seen)
      for (const q of near) {
        const [a, b] = [RING[k], RING[q]];
        if (Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) <= 1) seen.add(q);
      }
    if (seen.size === near.length) m[i] = 0;
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = m[(y + 1) * W + x + 1];
  return out;
}

/** 骨架 → 结点和边 */
function graph(sk, w, h) {
  const near = (i) => {
    const x = i % w;
    const y = (i / w) | 0;
    const out = [];
    for (const [dx, dy] of RING) if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h && sk[i + dy * w + dx]) out.push(i + dy * w + dx);
    return out;
  };
  const node = new Int32Array(w * h).fill(-1);
  const nodes = [];
  const all = [];
  for (let i = 0; i < sk.length; i++) if (sk[i]) all.push(i);
  const deg = new Map(all.map((i) => [i, near(i).length]));
  for (const i of all) {
    if (deg.get(i) === 2 || node[i] >= 0) continue;
    const px = [i];
    node[i] = nodes.length;
    for (const p of px)
      if (deg.get(p) > 2)
        for (const q of near(p))
          if (node[q] < 0 && deg.get(q) > 2) {
            node[q] = nodes.length;
            px.push(q);
          }
    nodes.push({ x: px.reduce((s, p) => s + (p % w), 0) / px.length + 0.5, y: px.reduce((s, p) => s + ((p / w) | 0), 0) / px.length + 0.5, px });
  }
  const edges = [];
  const used = new Uint8Array(w * h);
  const walk = (from, first, a) => {
    const path = [first];
    used[first] = 1;
    let prev = from;
    let cur = first;
    for (;;) {
      const next = near(cur).filter((q) => q !== prev);
      const end = next.find((q) => node[q] >= 0 && !(path.length === 1 && node[q] === a && a >= 0));
      if (end !== undefined) return { path, b: node[end] };
      const go = next.find((q) => node[q] < 0 && !used[q]);
      if (go === undefined) return { path, b: a };
      used[go] = 1;
      path.push(go);
      prev = cur;
      cur = go;
    }
  };
  nodes.forEach((v, a) => {
    for (const p of v.px)
      for (const q of near(p)) {
        if (node[q] >= 0 || used[q]) continue;
        const { path, b } = walk(p, q, a);
        edges.push({ a, b, path });
      }
  });
  for (const i of all) {
    if (used[i] || node[i] >= 0) continue;
    const { path } = walk(-1, i, -1);
    edges.push({ a: -1, b: -1, path });
  }
  return { nodes, edges };
}

/** 折线按弧长重新取点，间距约 step */
function resample(P, step = 0.5, closed = false) {
  const Q = closed ? [...P, P[0]] : P;
  const s = [0];
  for (let i = 1; i < Q.length; i++) s.push(s[i - 1] + far(Q[i], Q[i - 1]));
  const len = s[s.length - 1];
  const n = Math.max(2, Math.round(len / step));
  const out = [];
  for (let k = 0, j = 0; k <= n - (closed ? 1 : 0); k++) {
    const t = (len * k) / n;
    while (j < Q.length - 2 && s[j + 1] < t) j++;
    const u = s[j + 1] > s[j] ? (t - s[j]) / (s[j + 1] - s[j]) : 0;
    out.push(Q[j].map((v, i) => v + (Q[j + 1][i] - v) * u));
  }
  return out;
}
function smooth(P, passes, closed) {
  const n = P.length;
  for (let k = 0; k < passes; k++)
    P = P.map((p, i) => {
      if (!closed && (i === 0 || i === n - 1)) return p;
      const a = P[(i + n - 1) % n];
      const b = P[(i + 1) % n];
      return [p[0] / 2 + (a[0] + b[0]) / 4, p[1] / 2 + (a[1] + b[1]) / 4, ...p.slice(2)];
    });
  return P;
}
/** y = a + bt + ct² 的最小二乘系数 */
function parabola(T, Y) {
  const m = [0, 0, 0, 0, 0];
  const b = [0, 0, 0];
  T.forEach((t, i) => {
    for (let k = 0; k < 5; k++) m[k] += t ** k;
    for (let k = 0; k < 3; k++) b[k] += Y[i] * t ** k;
  });
  const A = [0, 1, 2].map((r) => [m[r], m[r + 1], m[r + 2], b[r]]);
  for (let i = 0; i < 3; i++)
    for (let r = 0; r < 3; r++) {
      if (r === i) continue;
      const f = A[r][i] / (A[i][i] || 1e-12);
      for (let k = i; k < 4; k++) A[r][k] -= f * A[i][k];
    }
  return A.map((r, i) => r[3] / (r[i] || 1e-12));
}
/** 两段点落在同一条直线或同一个圆上吗：返回最大偏差，以及把任意点搬到这条线上的办法 */
function common(A, B, ok = 0) {
  const Q = [...A, ...B];
  const n = Q.length;
  const mx = Q.reduce((s, p) => s + p[0], 0) / n;
  const my = Q.reduce((s, p) => s + p[1], 0) / n;
  const l = lineOf(Q);
  const off = (p) => (p[0] - l.x) * l.d[1] - (p[1] - l.y) * l.d[0];
  const straight = {
    miss: Math.max(...Q.map((p) => Math.abs(off(p)))),
    put: (p) => [p[0] - off(p) * l.d[1], p[1] + off(p) * l.d[0]],
    along: (p) => ({ x: p[0] - off(p) * l.d[1], y: p[1] + off(p) * l.d[0], d: l.d }),
  };
  // 代数法配圆
  let [xx, xy, yy, xz, yz, zz] = [0, 0, 0, 0, 0, 0];
  for (const [a, b] of Q) {
    const x = a - mx;
    const y = b - my;
    const z = x * x + y * y;
    xx += x * x;
    xy += x * y;
    yy += y * y;
    xz += x * z;
    yz += y * z;
    zz += z;
  }
  const D = xx * yy - xy * xy;
  if (D < 1e-6) return straight;
  const a = (xz * yy - yz * xy) / D / 2;
  const b = (yz * xx - xz * xy) / D / 2;
  const r = Math.sqrt(zz / n + a * a + b * b);
  const c = [a + mx, b + my];
  const round = {
    r,
    miss: Math.max(...Q.map((p) => Math.abs(far(p, c) - r))),
    put: (p) => {
      const u = unit(sub(p, c));
      return [c[0] + u[0] * r, c[1] + u[1] * r];
    },
    along: (p) => {
      const u = unit(sub(p, c));
      return { x: c[0] + u[0] * r, y: c[1] + u[1] * r, d: [-u[1], u[0]] };
    },
  };
  return straight.miss < Math.max(round.miss * 1.6, ok) || r > 1e4 ? straight : round;
}
/** 一串点的最佳直线：过 (x,y)，方向 d（从头指向尾） */
function lineOf(P) {
  const n = P.length;
  const x = P.reduce((s, p) => s + p[0], 0) / n;
  const y = P.reduce((s, p) => s + p[1], 0) / n;
  let xx = 0;
  let xy = 0;
  let yy = 0;
  for (const p of P) {
    xx += (p[0] - x) ** 2;
    xy += (p[0] - x) * (p[1] - y);
    yy += (p[1] - y) ** 2;
  }
  const t = 0.5 * Math.atan2(2 * xy, xx - yy);
  let d = [Math.cos(t), Math.sin(t)];
  const e = sub(P[n - 1], P[0]);
  if (d[0] * e[0] + d[1] * e[1] < 0) d = [-d[0], -d[1]];
  return { x, y, d };
}
/**
 * P 从岔口（或拐角）往外排，前 skip 个点不可信。往外找一段尽量长、又正好是直线或圆弧的，返回这条线；
 * 顺着它能把不可信的那截准确补回来
 */
function trend(P, skip, hw, px = 1) {
  const T = [0];
  for (let i = 1; i < P.length; i++) T.push(T[i - 1] + far(P[i], P[i - 1]));
  for (const reach of [20, 13, 8, 5])
    for (const more of [0, hw * 1.1, hw * 2.2]) {
      let i = skip;
      while (i < P.length - 1 && T[i] < T[skip] + more) i++;
      const Q = [];
      for (let k = i; k < P.length && T[k] <= T[i] + reach * px; k++) Q.push(P[k]);
      if (Q.length < 5 || T[i + Q.length - 1] - T[i] < Math.min(reach * 0.8, 5) * px) continue;
      const c = common(Q, [], 0.12 * px);
      if (c.r && (reach < 8 || c.r < reach * px)) continue; // 太短看不准是不是弯的；弯得太急多半是越过了下一个拐角
      if (c.miss < 0.16 * px + 0.3 * (px > 1) && !(c.r < hw * 1.2)) return { ...c, skip: i, from: P[i] };
    }
  return null;
}
/** 两条线（直的或弯的）在 X 附近的交点 */
function meet(a, b, X) {
  for (let k = 0; k < 6 && X; k++) X = cross(a.along(X), b.along(X));
  return X;
}
const cross = (p, q) => {
  const D = p.d[0] * q.d[1] - p.d[1] * q.d[0];
  if (Math.abs(D) < 0.05) return null;
  const t = ((q.x - p.x) * q.d[1] - (q.y - p.y) * q.d[0]) / D;
  return [p.x + t * p.d[0], p.y + t * p.d[1]];
};

/**
 * 找拐角。骨架在拐角处会抄近路，所以两边各取一段直的往里延长求交点，再从交点沿角平分线往外量到描边的边：
 * 正好半个线宽 = 折角，更近 = 圆角，差多少就能算出圆角半径 r
 */
function corners(P, closed, hw, out = null) {
  const n = P.length;
  const at = (i) => P[((i % n) + n) % n];
  const has = (i) => closed || (i >= 0 && i < n);
  const reach = Math.max(5, Math.round(Math.min(8, Math.max(2.6, hw * 1.7)) * 2));
  const probe = (i, skip) => {
    const L = [];
    const R = [];
    for (let k = skip; k <= skip + reach; k++) {
      if (has(i - k)) L.unshift(at(i - k));
      if (has(i + k)) R.push(at(i + k));
    }
    if (L.length < 4 || R.length < 4 || (closed && n < 2 * (skip + reach))) return null;
    const l = lineOf(L);
    const r = lineOf(R);
    const off = (l, Q) => Math.max(...Q.map((p) => Math.abs((p[0] - l.x) * l.d[1] - (p[1] - l.y) * l.d[0])));
    return { l, r, turn: Math.acos(Math.max(-1, Math.min(1, l.d[0] * r.d[0] + l.d[1] * r.d[1]))), bent: Math.max(off(l, L), off(r, R)) };
  };
  const first = Math.max(1, Math.round(hw * 0.9 * 2));
  const turn = P.map((_, i) => probe(i, first)?.turn ?? 0);
  const list = [];
  for (let i = 0; i < n; i++) {
    if (turn[i] < 0.5) continue;
    let top = true;
    for (let k = -reach; k <= reach && top; k++) {
      if (!k || !has(i + k)) continue;
      const t = turn[(((i + k) % n) + n) % n];
      if (t > turn[i] || (t === turn[i] && k < 0)) top = false;
    }
    if (!top) continue;
    let skip = first;
    let p = probe(i, skip);
    let r = 0;
    for (let k = 0; k < 3; k++) {
      const half = (Math.PI - p.turn) / 2;
      const zone = Math.max(hw / Math.tan(half), r / Math.tan(half));
      const q = probe(i, Math.max(1, Math.min(first * 6, Math.round((zone * 1.08 + 0.4) * 2))));
      if (!q) break;
      p = q;
      skip = Math.max(1, Math.min(first * 6, Math.round((zone * 1.08 + 0.4) * 2)));
      const X = cross(p.l, p.r);
      if (!X || !out) break;
      const s = Math.sin((Math.PI - p.turn) / 2);
      const b = unit([p.l.d[0] - p.r.d[0], p.l.d[1] - p.r.d[1]]); // 角尖朝外的方向
      let d = 0;
      if (out(X[0], X[1])) while (d > -12 && out(X[0] + b[0] * d, X[1] + b[1] * d)) d -= 0.1;
      else while (d < hw * 6 && !out(X[0] + b[0] * d, X[1] + b[1] * d)) d += 0.1;
      r = hw - d < 0.3 ? 0 : ((hw - d) * s) / (1 - s); // 差得太少量不准，也看不出来
    }
    const X = cross(p.l, p.r);
    if (!X || p.turn < 0.45) continue;
    const s = Math.sin((Math.PI - p.turn) / 2);
    if (r > Math.max(1.1, hw * 0.55)) {
      // 圆角：两边够直才单独写成一段圆弧，否则整段当曲线处理
      const cut = r / Math.tan((Math.PI - p.turn) / 2);
      if (p.bent > 0.3 || r > hw * 3.5 || r > 12) continue;
      const a = [X[0] - p.l.d[0] * cut, X[1] - p.l.d[1] * cut];
      const b = [X[0] + p.r.d[0] * cut, X[1] + p.r.d[1] * cut];
      const cw = p.l.d[0] * p.r.d[1] - p.l.d[1] * p.r.d[0] > 0 ? 1 : 0;
      list.push({ i, skip, at: X, a, b, r, cw });
      continue;
    }
    const cut = (hw * (1 - s)) / (s * (1 + s));
    // 两边是弧的，按弧延长再求交点
    const side = (way) => {
      const Q = [];
      for (let k = 0; k <= skip + 48 && has(i + way * k) && (!closed || k < n / 2); k++) Q.push(at(i + way * k));
      return Q.length > skip + 7 ? trend(Q, skip + 2, hw) : null;
    };
    const [tl, tr] = [side(-1), side(1)];
    const Y = (tl && tr && meet(tl, tr, X)) || null;
    const Z = Y && far(Y, X) < hw * 0.4 + 0.7 ? Y : X;
    let near = Infinity;
    for (let k = -skip; k <= skip; k++) if (has(i + k)) near = Math.min(near, far(Z, at(i + k)));
    if (near > cut * 1.25 + 0.9) continue;
    const fill = (t) => {
      if (Z !== Y || !t) return [];
      const m = Math.max(2, Math.round(far(t.from, Z) * 2));
      return Array.from({ length: m - 1 }, (_, k) => t.put([Z[0] + ((t.from[0] - Z[0]) * (k + 1)) / m, Z[1] + ((t.from[1] - Z[1]) * (k + 1)) / m]));
    };
    list.push({
      i,
      at: Z,
      a: Z,
      b: Z,
      r: 0,
      skipL: Z === Y ? tl.skip : skip,
      skip: Z === Y ? tr.skip : skip,
      before: fill(tl).reverse(),
      after: fill(tr),
    });
  }
  return list;
}

/** 一串点的最佳三次贝塞尔（两端固定）：返回两个控制点和残差平方和 */
function bezier(Q) {
  const n = Q.length;
  const [p0, p3] = [Q[0], Q[n - 1]];
  const u = [0];
  for (let i = 1; i < n; i++) u.push(u[i - 1] + far(Q[i], Q[i - 1]));
  const len = u[n - 1] || 1;
  for (let i = 0; i < n; i++) u[i] /= len;
  let p1;
  let p2;
  let e = Infinity;
  for (let k = 0; k < 5; k++) {
    let [aa, ab, bb] = [0, 0, 0];
    const [x, y] = [
      [0, 0],
      [0, 0],
    ];
    for (let i = 0; i < n; i++) {
      const [t, s] = [u[i], 1 - u[i]];
      const [a, b] = [3 * s * s * t, 3 * s * t * t];
      aa += a * a;
      ab += a * b;
      bb += b * b;
      for (const c of [0, 1]) {
        const d = Q[i][c] - s * s * s * p0[c] - t * t * t * p3[c];
        x[c] += a * d;
        y[c] += b * d;
      }
    }
    const D = aa * bb - ab * ab;
    if (Math.abs(D) < 1e-9) return null;
    p1 = [0, 1].map((c) => (x[c] * bb - y[c] * ab) / D);
    p2 = [0, 1].map((c) => (y[c] * aa - x[c] * ab) / D);
    e = 0;
    for (let i = 0; i < n; i++) {
      const [t, s] = [u[i], 1 - u[i]];
      const at = [0, 1].map((c) => s * s * s * p0[c] + 3 * s * s * t * p1[c] + 3 * s * t * t * p2[c] + t * t * t * p3[c]);
      const d1 = [0, 1].map((c) => 3 * (s * s * (p1[c] - p0[c]) + 2 * s * t * (p2[c] - p1[c]) + t * t * (p3[c] - p2[c])));
      const d = [at[0] - Q[i][0], at[1] - Q[i][1]];
      e += d[0] * d[0] + d[1] * d[1];
      const m = d1[0] * d1[0] + d1[1] * d1[1];
      if (i && i < n - 1 && m > 1e-9) u[i] = Math.max(0, Math.min(1, t - (d[0] * d1[0] + d[1] * d1[1]) / m));
    }
  }
  // 控制点跑得太远的不要
  if (far(p1, p0) > len * 1.2 || far(p2, p3) > len * 1.2) return null;
  return { p1, p2, e };
}

/** 没有尖角的一段 → 最省的直线、圆弧、曲线组合（动态规划） */
function pieces(P, loose = 1) {
  const step = Math.max(1, Math.ceil(P.length / 220));
  const idx = [];
  for (let i = 0; i < P.length - 1; i += step) idx.push(i);
  idx.push(P.length - 1);
  const Q = idx.map((i) => P[i]);
  const n = Q.length;
  const mx = Q.reduce((s, p) => s + p[0], 0) / n;
  const my = Q.reduce((s, p) => s + p[1], 0) / n;
  // 各阶矩的前缀和，任取一段都能立刻算出最佳直线、圆的残差
  const M = [new Float64Array(10)];
  for (const [a, b] of Q) {
    const x = a - mx;
    const y = b - my;
    const z = x * x + y * y;
    M.push(M[M.length - 1].map((v, k) => v + [1, x, y, x * x, x * y, y * y, z, x * z, y * z, z * z][k]));
  }
  // 点距 0.5 像素。线越长点越多，但骨架的抖动是成片的，不能按点数累加着算
  const bend = ((0.17 * loose) / step) * Math.max(1, P.length / 160) ** 0.6;
  const cost = (i, j) => {
    const m = M[j + 1].map((v, k) => v - M[i][k]);
    const N = m[0];
    const xx = m[3] - (m[1] * m[1]) / N;
    const xy = m[4] - (m[1] * m[2]) / N;
    const yy = m[5] - (m[2] * m[2]) / N;
    const low = (xx + yy) / 2 - Math.hypot((xx - yy) / 2, xy);
    let best = { v: Math.max(0, low) / bend + 2.4 };
    const D = xx * yy - xy * xy;
    if (N >= 7 && D > 1e-6) {
      const xz = m[7] - (m[1] * m[6]) / N;
      const yz = m[8] - (m[2] * m[6]) / N;
      const a = (xz * yy - yz * xy) / D;
      const b = (yz * xx - xz * xy) / D;
      const c = (m[6] - a * m[1] - b * m[2]) / N;
      const r2 = c + (a * a + b * b) / 4;
      const e = m[9] - (m[6] * m[6]) / N - a * xz - b * yz;
      if (r2 > 1) {
        const v = Math.max(0, e) / (4 * r2) / bend + 3.6;
        if (v < best.v && r2 < 4e6) best = { v, r: Math.sqrt(r2), c: [a / 2 + mx, b / 2 + my] };
      }
    }
    return best;
  };
  const least = 4;
  /** 一段在两头的走向 */
  const heads = (i, j, c) => {
    const [p, q] = [Q[i], Q[j]];
    if (c.cubic) return [unit(sub(c.cubic.p1, p)), unit(sub(q, c.cubic.p2))];
    const d = unit(sub(q, p));
    if (!c.r) return [d, d];
    // 走过大半圈时，两头的走向和弦的方向不在同一侧，按中点定转向
    const m = Q[(i + j) >> 1];
    const turn = Math.sign((m[0] - p[0]) * (q[1] - p[1]) - (m[1] - p[1]) * (q[0] - p[0])) || 1;
    const side = (p) => {
      const u = unit(sub(p, c.c));
      return turn > 0 ? [-u[1], u[0]] : [u[1], -u[0]];
    };
    return [side(p), side(q)];
  };
  const kink = (a, b) => {
    const t = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1])));
    return Math.min(7, (t / 0.13) ** 2 * 0.5);
  };
  const T = Array.from({ length: n }, () => ({ v: Infinity }));
  T[0] = { v: 0 };
  for (let j = 1; j < n; j++)
    for (let i = 0; i < j; i++) {
      if (T[i].v === Infinity || (j - i < least && !(i === 0 && j === n - 1))) continue;
      const c = cost(i, j);
      if (T[i].v + c.v >= T[j].v) continue;
      const h = heads(i, j, c);
      const v = T[i].v + c.v + (i ? kink(T[i].h[1], h[0]) : 0);
      if (v < T[j].v) T[j] = { v, i, c, h };
    }
  const out = [];
  for (let j = n - 1; j > 0; j = T[j].i) out.unshift({ a: T[j].i, b: j, ...T[j].c });
  if (out.length > 1) {
    // 再放进三次曲线比一遍：只在少数候选断点之间试
    const stops = new Set([0, n - 1, ...out.flatMap((s) => [s.a, s.b])]);
    for (let i = 0; i <= 14; i++) stops.add(Math.round(((n - 1) * i) / 14));
    const at = [...stops].sort((a, b) => a - b);
    const U = at.map(() => ({ v: Infinity }));
    U[0] = { v: 0 };
    for (let j = 1; j < at.length; j++)
      for (let i = 0; i < j; i++) {
        if (at[j] - at[i] < least || U[i].v === Infinity) continue;
        let c = cost(at[i], at[j]);
        if (at[j] - at[i] >= 9 && c.v > 6.2) {
          const b = bezier(Q.slice(at[i], at[j] + 1));
          if (b && b.e / bend + 6.2 < c.v) c = { v: b.e / bend + 6.2, cubic: b };
        }
        const h = heads(at[i], at[j], c);
        const v = U[i].v + c.v + (i ? kink(U[i].h[1], h[0]) : 0);
        if (v < U[j].v) U[j] = { v, i, c, h };
      }
    if (U[at.length - 1].v < T[n - 1].v - 0.5) {
      out.length = 0;
      for (let j = at.length - 1; j > 0; j = U[j].i) out.unshift({ a: at[U[j].i], b: at[j], ...U[j].c });
    }
  }
  return out.map((s) => ({ ...s, a: idx[s.a], b: idx[s.b] }));
}

/** 中心线 → 路径的一段（起点已经写好） */
function draw(P, loose) {
  const a = P[0];
  const b = P[P.length - 1];
  const say = (p) => `${num(p[0])} ${num(p[1])}`;
  if (P.length < 5) return `L${say(b)}`;
  return pieces(P, loose)
    .map((s) => {
      const p = P[s.a];
      const q = s.b === P.length - 1 ? b : P[s.b];
      if (s.cubic) return `C${say(s.cubic.p1)} ${say(s.cubic.p2)} ${say(q)}`;
      const bow = s.r ? s.r - Math.sqrt(Math.max(0, s.r ** 2 - (far(p, q) / 2) ** 2)) : 0;
      if (!s.r || (bow < 0.3 && far(p, q) < s.r)) return `L${say(q)}`;
      const m = P[(s.a + s.b) >> 1];
      const turn = (m[0] - p[0]) * (q[1] - p[1]) - (m[1] - p[1]) * (q[0] - p[0]);
      let sweep = 0;
      for (let i = s.a + 1; i <= s.b; i++) {
        const u = sub(P[i - 1], s.c);
        const v = sub(P[i], s.c);
        sweep += Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]);
      }
      const r = num(Math.max(s.r, far(p, q) / 2));
      return `A${r} ${r} 0 ${Math.abs(sweep) > Math.PI ? 1 : 0} ${(sweep || -turn) > 0 ? 1 : 0} ${say(q)}`;
    })
    .join('');
}

/** 一笔 → 图元或路径。cap：两头各往外多伸多少（平头线要伸出半个线宽） */
function shape(line, cap = 0, loose = 1) {
  const { closed, hw, out } = line;
  let P = line.pts;
  const say = (p) => `${num(p[0])} ${num(p[1])}`;
  if (closed) {
    const sure = P.filter((p) => p[3] > 0.99 / line.scale);
    const [p] = primitives(sure.length > P.length * 0.6 ? sure : P, sure.length === P.length);
    if (p && !/polygon/.test(p.tag)) return p.tag;
  }
  const C = corners(P, closed, hw, out);
  const n = P.length;
  if (closed && !C.length) {
    // 从最直的地方起笔，接头不落在弯上
    let best = 0;
    let low = Infinity;
    for (let i = 0; i < n; i++) {
      const t = Math.acos(Math.max(-1, Math.min(1, dir(P, i, -8))));
      if (t < low) [low, best] = [t, i];
    }
    P = [...P.slice(best), ...P.slice(0, best), P[best]];
    return `path d="M${say(P[0])}${draw(P, loose)}Z"`;
  }
  const spans = [];
  const take = (from, to) => {
    const S = [];
    for (let i = from; i <= to; i++) S.push(P[((i % n) + n) % n]);
    return S;
  };
  const turn = (c) => (c.r ? `A${num(c.r)} ${num(c.r)} 0 0 ${c.cw} ${say(c.b)}` : '');
  if (closed)
    C.forEach((c, k) => {
      const e = C[(k + 1) % C.length];
      const stop = k + 1 < C.length ? e.i : e.i + n;
      spans.push({ S: [c.b, ...(c.after || []), ...take(c.i + c.skip, stop - (e.skipL ?? e.skip)), ...(e.before || []), e.a], then: e });
    });
  else {
    const ends = [{ i: 0, skip: 0, b: P[0] }, ...C, { i: n - 1, skip: 0, a: P[n - 1] }];
    for (let k = 0; k + 1 < ends.length; k++) {
      const [c, e] = [ends[k], ends[k + 1]];
      spans.push({
        S: [
          c.b,
          ...(c.after || []),
          ...take(c.i + c.skip + (k ? 0 : 1), e.i - (e.skipL ?? e.skip) - (k + 2 < ends.length ? 0 : 1)),
          ...(e.before || []),
          e.a,
        ],
        then: e,
      });
    }
    if (cap) {
      const push = (S, tip) => {
        if (!tip) return;
        const l = lineOf(S.slice(0, Math.min(S.length, 8)));
        S[0] = [S[0][0] - l.d[0] * cap, S[0][1] - l.d[1] * cap];
      };
      push(spans[0].S, line.tips[0]);
      const last = spans[spans.length - 1].S.reverse();
      push(last, line.tips[1]);
      last.reverse();
    }
  }
  return `path d="M${say(spans[0].S[0])}${spans.map(({ S, then }) => draw(S, loose) + turn(then)).join('')}${closed ? 'Z' : ''}"`;
}
/** i 点前后 k 个点处走向夹角的余弦 */
function dir(P, i, k) {
  const n = P.length;
  const a = P[(i + k + n) % n];
  const b = P[(i - k + n) % n];
  const u = unit(sub(P[i], a));
  const v = unit(sub(b, P[i]));
  return u[0] * v[0] + u[1] * v[1];
}

/** 一块粗细均匀的颜色 → 若干笔 {pts, hw, closed, tips}；不是描边就返回 null */
function linesOf(mask, w, h, S) {
  const D = distance(mask, w, h);
  let area = 0;
  let fat = 0;
  for (let i = 0; i < mask.length; i++)
    if (mask[i]) {
      area++;
      if (D[i] > fat) fat = D[i];
    }
  if (fat > Math.min(w, h) * 0.17 || area < 12 * S * S) return null;
  const { nodes, edges } = graph(thin(mask, w, h), w, h);
  if (edges.length > 400) return null;
  const pt = (i) => [(i % w) + 0.5, ((i / w) | 0) + 0.5];
  let E = edges.map((e) => ({ ...e, pts: e.path.map(pt), d: e.path.map((i) => D[i]) }));
  const deg = () => {
    const c = new Int32Array(nodes.length);
    for (const e of E) {
      if (e.a >= 0) c[e.a]++;
      if (e.b >= 0) c[e.b]++;
    }
    return c;
  };
  const length = (P) => P.reduce((s, p, i) => (i ? s + far(p, P[i - 1]) : 0), 0);
  // 两头的岔口合并：十字路口细化后常常是两个离得很近的三岔口
  const fuse = () => {
    for (const e of E) {
      if (e.a < 0 || e.a === e.b) continue;
      const c = deg();
      if (c[e.a] < 3 || c[e.b] < 3 || length(e.pts) > median(e.d) * 0.9) continue;
      const [a, b] = [nodes[e.a], nodes[e.b]];
      a.x = (a.x + b.x) / 2;
      a.y = (a.y + b.y) / 2;
      const gone = e.b;
      E = E.filter((q) => q !== e);
      for (const q of E) {
        if (q.a === gone) q.a = e.a;
        if (q.b === gone) q.b = e.a;
      }
      return true;
    }
    return false;
  };
  /** 一条边离开岔口的样子：岔口里（离边更远的那段）骨架是歪的，跳过它，用外面一段往里延长 */
  const arm = (e, head) => {
    const P = head ? e.pts : [...e.pts].reverse();
    const d = head ? e.d : [...e.d].reverse();
    const hw = median(d);
    const len = length(P);
    let i = 0;
    let s = 0;
    while (i < P.length - 4 && s < len * 0.42 && s < hw * 4.5 && (s < hw * 0.9 || d[i] > hw * 1.06 + 0.25)) s += far(P[++i], P[i - 1]);
    // 贴着岔口的一小截可能还是斜的（两笔没有完全对上时会这样）：外面有一段明显更直、延长又经过岔口的，就用外面那段
    const at = (from) => {
      let j = i;
      let t = s;
      while (j < P.length - 4 && t < s + from) t += far(P[++j], P[j - 1]);
      const Q = [];
      const T = [];
      for (let u = t, k = j; k < P.length && u - t <= Math.max(hw * 2.4, 3.6 * S); k++) {
        if (k > j) u += far(P[k], P[k - 1]);
        Q.push(P[k]);
        T.push(u);
      }
      if (Q.length < 3) return null;
      const l = lineOf(Q);
      const off = Math.max(...Q.map((p) => Math.abs((p[0] - l.x) * l.d[1] - (p[1] - l.y) * l.d[0])));
      return { j, Q, T, l, off, by: Math.abs((P[0][0] - l.x) * l.d[1] - (P[0][1] - l.y) * l.d[0]) };
    };
    let best = at(0);
    for (const from of [hw * 1.2, hw * 2.4]) {
      const o = len > s + from + hw * 4 && at(from);
      if (o && best && o.off < best.off * 0.4 && o.off < 0.1 * S && o.by < hw * 1.3) best = o;
    }
    i = best ? best.j : i;
    const { Q = [], T = [] } = best || {};
    if (Q.length < 3) return { skip: i, Q, l: lineOf([...P.slice(0, Math.max(2, i + 1))]) };
    let { l } = best;
    if (best.off > 0.12 * S && Q.length > 8) {
      // 弯的：配二次曲线，取延长到岔口处的位置和走向
      const f = [0, 1].map((k) =>
        parabola(
          T,
          Q.map((p) => p[k]),
        ),
      );
      l = { x: f[0][0], y: f[1][0], d: unit([f[0][1], f[1][1]]) };
    } else {
      const t = (P[0][0] - l.x) * l.d[0] + (P[0][1] - l.y) * l.d[1];
      l = { x: l.x + t * l.d[0], y: l.y + t * l.d[1], d: l.d };
    }
    return { skip: i, l, Q };
  };
  /** 很尖的拐角：两条边在这里合成一条短枝杈，通到角尖。返回角尖的位置（枝杈上离边恰好半个线宽的地方） */
  const peak = (e, c) => {
    if (e.a < 0 || e.a === e.b) return null;
    const v = c[e.a] === 1 ? e.b : e.a;
    if (c[v] !== 3 || c[e.a] + c[e.b] !== 4) return null;
    // 另外两条边在这里的两头（也可能是同一个圈的两头）
    const arms = E.filter((o) => o !== e).flatMap((o) =>
      [true, false].filter((head) => (head ? o.a : o.b) === v).map((head) => ({ o, head, ...arm(o, head) })),
    );
    if (arms.length !== 2) return null;
    const [p, q] = arms.map((a) => a.l.d);
    const hw = Math.min(...arms.map((a) => median(a.o.d)));
    const cos = p[0] * q[0] + p[1] * q[1];
    // 真的一小段线，粗细一直等于线宽；角尖的枝杈是从宽往窄收的，等宽的地方很短
    const P = e.b === v ? e.pts : [...e.pts].reverse();
    const d = e.b === v ? e.d : [...e.d].reverse();
    let flat = 0;
    for (let i = 1; i < P.length; i++) if (Math.abs(d[i] - hw) <= hw * 0.07 + 0.2) flat += far(P[i], P[i - 1]);
    if (cos < -0.45 || flat > hw * 1.15 || length(P) > hw * 9) return null;
    return {
      v,
      arms,
      at: P[
        Math.max(
          0,
          d.findIndex((v) => v >= hw * 0.96),
        )
      ],
    };
  };
  // 拐角会带出一根伸向角尖的枝杈，越往外离边越近；真的线头则一直保持半个线宽
  const spur = (e, c) => {
    const free = e.a >= 0 && e.b >= 0 && (c[e.a] === 1) !== (c[e.b] === 1);
    if (!free) return false;
    const len = length(e.pts) + 1;
    const med = median(e.d);
    let flat = 0;
    for (let i = 1; i < e.pts.length; i++) if (Math.abs(e.d[i] - med) <= med * 0.13) flat += far(e.pts[i], e.pts[i - 1]);
    return flat < Math.max(med * 0.9, len * 0.35);
  };
  const link = () => {
    // 只剩两条边的结点不是岔口：接成一条
    const c = deg();
    for (let v = 0; v < nodes.length; v++) {
      if (c[v] !== 2) continue;
      const two = E.filter((e) => e.a === v || e.b === v);
      if (two.length === 1) {
        const [e] = two; // 自己绕回来的圈
        e.pts.push([nodes[v].x, nodes[v].y]);
        e.d.push(median(e.d));
        e.a = e.b = -1;
        return true;
      }
      const [p, q] = two;
      const turn = (e) => ({ a: e.b, b: e.a, pts: [...e.pts].reverse(), d: [...e.d].reverse() });
      const P = p.b === v ? p : turn(p);
      const Q = q.a === v ? q : turn(q);
      E = E.filter((e) => e !== p && e !== q);
      E.push({
        a: P.a,
        b: Q.b,
        pts: [...P.pts, [nodes[v].x, nodes[v].y], ...Q.pts],
        d: [...P.d, median([...P.d.slice(-3), ...Q.d.slice(0, 3)]), ...Q.d],
      });
      return true;
    }
    return false;
  };
  for (let guard = 0; guard < 500; guard++) {
    if (fuse()) continue;
    const c = deg();
    const tip = E.map((e) => ({ e, p: peak(e, c) })).find((t) => t.p);
    if (tip) {
      const { v, arms, at } = tip.p;
      for (const { o, head, skip } of arms) {
        o.pts.splice(head ? 0 : o.pts.length - skip, skip);
        o.d.splice(head ? 0 : o.d.length - skip, skip);
      }
      [nodes[v].x, nodes[v].y] = at;
      E = E.filter((q) => q !== tip.e);
      link();
      continue;
    }
    const cut = E.filter((e) => spur(e, c));
    if (cut.length) {
      // 先剪最短的：剪掉一根，另一根可能就接成了直的线
      const e = cut.sort((p, q) => p.pts.length - q.pts.length)[0];
      E = E.filter((q) => q !== e);
      continue;
    }
    if (!link()) break;
  }
  if (!E.length) return null;
  // 粗细均匀吗
  let total = 0;
  let good = 0;
  let cover = 0;
  const c = deg();
  for (const e of E) {
    const med = median(e.d);
    e.hw = med;
    const s = [0];
    for (let i = 1; i < e.pts.length; i++) s.push(s[i - 1] + far(e.pts[i], e.pts[i - 1]));
    const len = s[s.length - 1];
    e.len = len;
    const [free0, free1] = [e.a >= 0 && c[e.a] === 1, e.b >= 0 && c[e.b] === 1];
    e.pts.forEach((_, i) => {
      if (!i) return;
      const [p, q] = [s[i], len - s[i]];
      if ((e.a >= 0 && p < med * 1.3) || (e.b >= 0 && q < med * 1.3)) return; // 岔口和线头附近不算
      total += s[i] - s[i - 1];
      if (Math.abs(e.d[i] - med) <= med * 0.2 + 0.6) good += s[i] - s[i - 1];
    });
    cover += len * 2 * med + (free0 || free1 ? med * med : 0);
    // 线头：骨架一直伸到圆头顶上，退回到圆心
    if (free1) while (e.pts.length > 3 && e.d[e.d.length - 1] < med * 0.93) [e.pts.pop(), e.d.pop()];
    if (free0) while (e.pts.length > 3 && e.d[0] < med * 0.93) [e.pts.shift(), e.d.shift()];
  }
  const long = E.reduce((s, e) => s + e.len, 0);
  const wide = median(E.flatMap((e) => e.d)) * 2;
  if (good < total * 0.86 || Math.abs(cover - area) > area * 0.3 || long < wide * 2.6) return null;
  /** 岔口两边是不是同一条直线 / 同一个圆：先拿整条边比，再拿近处一段比；岔口附近歪掉的一截可以多跳过一点 */
  const same = (p, q) => {
    const side = (a) => {
      const P = a.head ? a.e.pts : [...a.e.pts].reverse();
      const T = [0];
      for (let i = 1; i < P.length; i++) T.push(T[i - 1] + far(P[i], P[i - 1]));
      return { P, T, len: T[T.length - 1] };
    };
    const [A, B] = [side(p), side(q)];
    const hw = Math.max(...at0(p, q).map((e) => e.hw));
    const loop = p.e === q.e;
    for (const reach of [Infinity, hw * 9, hw * 4])
      for (const more of [0, hw * 1.2, hw * 2.5, hw * 4]) {
        const cut = (s, a) => {
          let i = a.skip;
          while (i < s.P.length - 1 && s.T[i] < s.T[a.skip] + more) i++;
          // 另一头也可能是岔口，留出一样的余地；自己绕回来的圈两边各取一半
          const stop = Math.min(s.T[i] + reach, loop ? s.len / 2 : s.len - (s.T[a.skip] + more) * (reach === Infinity ? 1 : 0.6));
          const Q = [];
          for (let k = i; k < s.P.length && s.T[k] <= stop; k++) Q.push(s.P[k]);
          return { i, Q, len: stop - s.T[i] };
        };
        const [a, b] = [cut(A, p), cut(B, q)];
        const need = Math.max(hw * 1.8, 2.4 * S);
        if (a.len < need || b.len < need) continue;
        const one = common(a.Q, b.Q);
        if (one.miss < 0.24 * S + 0.5 && !(one.r < p.e.hw * 1.5)) return { ...one, skip: [a.i, b.i], from: [a.Q[0], b.Q[0]] };
      }
    // 有一边很短：只要它落在另一边的延长线上就算
    for (const [P, a, O, b, flip] of [
      [A.P, p, B, q, false],
      [B.P, q, A, p, true],
    ]) {
      const way = !loop && trend(P, a.skip, hw, S);
      if (!way) continue;
      let i = b.skip;
      while (i < O.P.length - 1 && O.T[i] < hw * 1.6) i++;
      const Q = O.P.slice(i).filter((_, k) => O.T[i + k] < O.T[i] + hw * 1.5);
      if (Q.length < 3 || Q.some((x) => far(way.put(x), x) > 0.42 * S)) continue;
      const [skip, from] = [
        [way.skip, i],
        [way.from, O.P[i]],
      ];
      return { ...way, skip: flip ? skip.reverse() : skip, from: flip ? from.reverse() : from };
    }
    return null;
  };
  const at0 = (p, q) => E.filter((e) => [p.e.a, p.e.b, q.e.a, q.e.b].some((v) => v >= 0 && (e.a === v || e.b === v)));
  // 岔口的真实位置：各条线往里延长。方向最顺、粗细一样的两条是同一笔穿过去，别的线接到这一笔上
  const c2 = deg();
  nodes.forEach((v, k) => {
    if (c2[k] < 3) return;
    const at = [];
    for (const e of E) for (const head of [true, false]) if ((head ? e.a : e.b) === k) at.push({ e, head, ...arm(e, head) });
    const cand = [];
    at.forEach((p, i) =>
      at.forEach((q, j) => {
        if (j <= i || Math.abs(p.e.hw - q.e.hw) > Math.max(p.e.hw, q.e.hw) * 0.16) return;
        const bend = 1 + p.l.d[0] * q.l.d[0] + p.l.d[1] * q.l.d[1];
        const one = bend < 1.3 && same(p, q);
        cand.push({ p, q, one, bend: one ? bend * 0.1 : bend });
      }),
    );
    const thru = [];
    for (const { p, q, one, bend } of cand.sort((a, b) => a.bend - b.bend)) {
      if (bend > 0.3 || p.to || q.to) continue;
      p.to = q;
      q.to = p;
      let mid = [(p.l.x + q.l.x) / 2, (p.l.y + q.l.y) / 2];
      if (one) {
        // 缺口沿着这条线补满，和两边一样可信
        mid = one.put([v.x, v.y]);
        for (const [o, skip, from] of [
          [p, one.skip[0], one.from[0]],
          [q, one.skip[1], one.from[1]],
        ]) {
          o.skip = skip;
          const n = Math.max(1, Math.round(far(from, mid) / 2));
          o.fill = Array.from({ length: n }, (_, k) => one.put([mid[0] + ((from[0] - mid[0]) * k) / n, mid[1] + ((from[1] - mid[1]) * k) / n]));
        }
      }
      p.end = q.end = mid;
      thru.push({ x: mid[0], y: mid[1], d: unit([p.l.d[0] - q.l.d[0], p.l.d[1] - q.l.d[1]]) });
    }
    const rest = at.filter((p) => !p.to);
    if (!thru.length) {
      let [xx, xy, yy, bx, by] = [0.05, 0, 0.05, 0.05 * v.x, 0.05 * v.y];
      for (const { l } of at) {
        const [nx, ny] = [-l.d[1], l.d[0]];
        const q = nx * l.x + ny * l.y;
        xx += nx * nx;
        xy += nx * ny;
        yy += ny * ny;
        bx += nx * q;
        by += ny * q;
      }
      const det = xx * yy - xy * xy;
      const p = [(bx * yy - by * xy) / det, (by * xx - bx * xy) / det];
      for (const q of rest) q.end = far(p, [v.x, v.y]) < q.e.hw * 2.2 ? p : [v.x, v.y];
    } else
      for (const q of rest) {
        const P = q.head ? q.e.pts : [...q.e.pts].reverse();
        const way = trend(P, q.skip, q.e.hw, S);
        const on = way && thru.map((t) => meet(way, { along: () => t }, [v.x, v.y])).filter((p) => p && far(p, [v.x, v.y]) < q.e.hw * 3);
        if (on?.length) {
          const [end] = on.sort((a, b) => far(a, [v.x, v.y]) - far(b, [v.x, v.y]));
          const n = Math.max(1, Math.round(far(way.from, end) / 2));
          q.end = end;
          q.skip = way.skip;
          q.fill = Array.from({ length: n }, (_, k) =>
            way.put([end[0] + ((way.from[0] - end[0]) * k) / n, end[1] + ((way.from[1] - end[1]) * k) / n]),
          );
          continue;
        }
        const hit = thru.map((t) => cross(q.l, t)).filter((p) => p && far(p, [v.x, v.y]) < q.e.hw * 3);
        q.end = hit.sort((a, b) => far(a, [v.x, v.y]) - far(b, [v.x, v.y]))[0] || [v.x, v.y];
      }
    for (const q of at) (q.e.ends ??= {})[q.head ? 'a' : 'b'] = q;
  });
  for (const e of E) {
    // 岔口里的骨架是歪的，换成上面算出来的位置
    const [a, b] = [e.ends?.a, e.ends?.b];
    e.pts = e.pts.map((p, i) => [...p, e.d[i], 1]);
    const gap = (o) => (o.fill ? o.fill.map((p) => [...p, e.hw, 1]) : [[...o.end, e.hw, 0]]);
    if (b) e.pts.splice(e.pts.length - b.skip, b.skip, ...gap(b).reverse());
    if (a) e.pts.splice(0, a.skip, ...gap(a));
  }
  const outside = (x, y) => {
    const [u, v] = [Math.floor(x * S), Math.floor(y * S)];
    return u < 0 || v < 0 || u >= w || v >= h || !mask[v * w + u];
  };
  const done = new Set();
  const out = [];
  const run = (e, rev) => {
    const pts = [];
    const first = e;
    for (let head = !rev; ;) {
      done.add(e);
      pts.push(...(head ? e.pts : [...e.pts].reverse()));
      if (e.a < 0) return { pts, closed: true, tips: [false, false] };
      const end = head ? e.ends?.b : e.ends?.a;
      const next = end?.to;
      if (!next) {
        const start = rev ? first.b : first.a;
        return { pts, closed: false, tips: [c2[start] === 1, c2[head ? e.b : e.a] === 1] };
      }
      if (next.e === first) return { pts, closed: true, tips: [false, false] };
      if (done.has(next.e)) return { pts, closed: false, tips: [false, false] };
      e = next.e;
      head = next.head;
    }
  };
  const push = (r, hw) => {
    if (r.pts.length < 2) return;
    let P = r.pts.map((p) => p.map((v) => v / S));
    // 重复的点（两段共用的岔口）去掉
    P = P.filter((p, i) => !i || far(p, P[i - 1]) > 1e-6);
    if (P.length < 2) return;
    // 放大倍数小时骨架一格一格地跳，多抹几遍
    P = smooth(resample(P, 0.5, r.closed), Math.round(4 * Math.max(1, 4 / S) ** 1.7), r.closed);
    out.push({ pts: P, hw: hw / S, closed: r.closed, tips: r.tips, len: length(P), scale: S, out: outside });
  };
  // 先从两头开始走，最后剩下的是圈
  for (const e of E) {
    if (done.has(e) || e.a < 0) continue;
    if (!e.ends?.a?.to) push(run(e, false), e.hw);
    else if (!e.ends?.b?.to) push(run(e, true), e.hw);
  }
  for (const e of E) if (!done.has(e)) push(run(e, false), e.hw);
  return { lines: out, wide: wide / S };
}
/**
 * 分块结果 → 描边版 SVG 草稿。返回 null = 不是描边图形。
 * 返回一组写法（圆头 / 平头、圆角 / 尖角），哪种更像由校准时的误差说了算
 */
export function strokeDraft(art, title = '') {
  const [W, H, R] = [art.w, art.h, art.regions];
  if (R.length > 160) return null;
  const S = Math.max(1, Math.min(8, Math.round(Math.sqrt(2.4e6 / (W * H))))); // 放大了再找中心线，位置才细
  const [w, h] = [W * S, H * S];
  const id = idMap(
    R.map((s) => s.loops.map((l) => polyline(l).map(([x, y]) => [x * S, y * S]))),
    w,
    h,
  );
  R.forEach((s, r) => {
    if (s.a < 0.5) for (let i = 0; i < id.length; i++) if (id[i] === r) id[i] = -1;
  });
  const size = new Float64Array(R.length);
  for (const r of id) if (r >= 0) size[r]++;
  // 颜色归类
  const tones = [];
  const tone = new Int32Array(R.length).fill(-1);
  const mid = (s) => (s.c1 ? s.c.map((v, i) => (v + s.c1[i]) / 2) : s.c);
  for (const r of R.map((_, r) => r).sort((a, b) => size[b] - size[a])) {
    if (!size[r]) continue;
    const c = mid(R[r]);
    let k = -1;
    tones.forEach((t, i) => {
      if (gap(t.c, c) <= 20 && (k < 0 || gap(t.c, c) < gap(tones[k].c, c))) k = i;
    });
    if (k < 0) k = tones.push({ c, n: 0, sum: [0, 0, 0] }) - 1;
    tone[r] = k;
    tones[k].n += size[r];
    tones[k].sum = tones[k].sum.map((v, i) => v + c[i] * size[r]);
  }
  for (const t of tones) t.c = t.sum.map((v) => Math.round(v / t.n));
  // 同色相连的块
  const part = new Int32Array(w * h).fill(-1);
  const parts = [];
  const toneAt = (i) => (id[i] < 0 ? -1 : tone[id[i]]);
  const flood = (seed, into, k, same) => {
    const list = [seed];
    into[seed] = k;
    let edge = 0;
    for (const i of list) {
      const x = i % w;
      const y = (i / w) | 0;
      if (!x || !y || x === w - 1 || y === h - 1) edge++;
      for (const [q, ok] of [
        [i - 1, x > 0],
        [i + 1, x < w - 1],
        [i - w, y > 0],
        [i + w, y < h - 1],
      ])
        if (ok && into[q] < 0 && same(q)) {
          into[q] = k;
          list.push(q);
        }
    }
    return { list, edge };
  };
  for (let i = 0; i < part.length; i++)
    if (part[i] < 0) {
      const t = toneAt(i);
      parts.push({ tone: t, ...flood(i, part, parts.length, (q) => toneAt(q) === t) });
    }
  // 哪些是描边
  const inked = new Uint8Array(w * h);
  const strokes = [];
  const cand = [];
  for (const p of parts) {
    if (p.tone < 0 || p.edge >= (w + h) * 0.2 || p.list.length >= w * h * 0.6) continue;
    const mask = new Uint8Array(w * h);
    for (const i of p.list) mask[i] = 1;
    const got = linesOf(mask, w, h, S);
    if (got) cand.push({ ...p, got });
  }
  // 从细到粗：细的先定下来，粗的如果被它围住，就是填色
  for (const p of cand.sort((a, b) => a.got.wide - b.got.wide)) {
    const { got } = p;
    // 被描边整个围住的是填色，再细长也不是线
    let rim = 0;
    let held = 0;
    const k = part[p.list[0]];
    const past = new Uint8Array(w * h); // 从画面边上不穿过它能走到的地方
    const walk = [];
    const step = (q) => {
      if (past[q] || part[q] === k) return;
      past[q] = 1;
      walk.push(q);
    };
    for (let x = 0; x < w; x++) [x, (h - 1) * w + x].forEach(step);
    for (let y = 0; y < h; y++) [y * w, y * w + w - 1].forEach(step);
    for (const i of walk) {
      const x = i % w;
      if (x) step(i - 1);
      if (x < w - 1) step(i + 1);
      if (i >= w) step(i - w);
      if (i < w * h - w) step(i + w);
    }
    for (const i of p.list)
      for (const q of [i - 1, i + 1, i - w, i + w])
        if (q >= 0 && q < part.length && past[q]) {
          rim++;
          if (inked[q]) held++;
        }
    if (held > rim * 0.9) continue;
    // 单独一根直的、两头是平的粗条，是矩形不是线
    if (got.lines.length === 1 && !got.lines[0].closed) {
      const [l] = got.lines;
      const e = lineOf(l.pts);
      const bent = Math.max(...l.pts.map(([x, y]) => Math.abs((x - e.x) * e.d[1] - (y - e.y) * e.d[0])));
      if (bent < 0.6 && l.len < l.hw * 12 && !strokes.some((s) => Math.abs(s.hw / l.hw - 1) < 0.2)) continue;
    }
    for (const i of p.list) inked[i] = 1;
    for (const l of got.lines) strokes.push({ ...l, tone: p.tone });
  }
  if (!strokes.length) return null;
  const ink = inked.reduce((a, b) => a + b, 0);
  if (ink < w * h * 0.02) return null;
  // 描边围出来的面
  const face = new Int32Array(w * h).fill(-1);
  const faces = [];
  for (let i = 0; i < face.length; i++)
    if (face[i] < 0 && !inked[i]) {
      const f = flood(i, face, faces.length, (q) => !inked[q]);
      const n = new Map();
      for (const q of f.list) n.set(toneAt(q), (n.get(toneAt(q)) || 0) + 1);
      f.tone = [...n].sort((a, b) => b[1] - a[1])[0][0];
      f.open = f.edge > 0;
      faces.push(f);
    }
  const flat = (t) => R.every((s, r) => tone[r] !== t || !s.c1 || gap(s.c, s.c1) < 14 || size[r] < 40 * S * S);
  const main = [...strokes].sort((a, b) => b.len * b.hw - a.len * a.hw)[0];
  // 不归面的颜色管的块：照平面图形的办法单独画
  const extra = R.map((_, r) => r).filter((r) => {
    if (size[r] < 1.5 * S * S || tone[r] < 0) return false;
    const n = new Map();
    for (let i = 0; i < id.length; i++) if (id[i] === r) n.set(inked[i] ? -9 : face[i], (n.get(inked[i] ? -9 : face[i]) || 0) + 1);
    const [f] = [...n].sort((a, b) => b[1] - a[1])[0];
    return f !== -9 && (faces[f].tone !== tone[r] || !flat(tone[r]));
  });
  // 贴着描边的小碎片，颜色又和旁边的块（或它跟描边的混合）差不多：是边缘抗锯齿剩下的，不是图形
  for (let k = extra.length - 1; k >= 0; k--) {
    const r = extra[k];
    if (size[r] > 60 * S * S) continue;
    const near = new Map();
    let rim = 0;
    for (let i = w + 1; i < id.length - w - 1; i++)
      if (id[i] === r)
        for (const q of [i - 1, i + 1, i - w, i + w])
          if (id[q] !== r) {
            rim++;
            const who = inked[q] ? -9 : id[q];
            near.set(who, (near.get(who) || 0) + 1);
          }
    if (!((near.get(-9) || 0) > rim * 0.2)) continue;
    const thin = size[r] / S / (rim / 2) < 0.75;
    const line = tones[main.tone].c;
    const akin = [...near.keys()].some(
      (q) => q >= 0 && size[q] > size[r] * 4 && (onto(R[r].c, R[q].c, R[q].c1 || R[q].c) < 40 || onto(R[r].c, R[q].c, line) < 24),
    );
    if (thin || akin) extra.splice(k, 1);
  }
  // 单独画的块是连洞一起涂满的，洞里那些和底色一样的块会被它盖掉，也得单独画
  const box = R.map(() => [w, h, -1, -1]);
  for (let i = 0; i < id.length; i++)
    if (id[i] >= 0) {
      const b = box[id[i]];
      const x = i % w;
      const y = (i / w) | 0;
      if (x < b[0]) b[0] = x;
      if (y < b[1]) b[1] = y;
      if (x > b[2]) b[2] = x;
      if (y > b[3]) b[3] = y;
    }
  const hulls = new Map();
  for (const e of extra) {
    const [x0, y0, x1, y1] = box[e];
    const [bw, bh] = [x1 - x0 + 3, y1 - y0 + 3];
    const out = new Uint8Array(bw * bh);
    const todo = [0];
    out[0] = 1;
    while (todo.length) {
      const i = todo.pop();
      const x = i % bw;
      const y = (i / bw) | 0;
      for (const [u, v] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ]) {
        if (u < 0 || v < 0 || u >= bw || v >= bh || out[v * bw + u]) continue;
        const [X, Y] = [u + x0 - 1, v + y0 - 1];
        if (X >= 0 && Y >= 0 && X < w && Y < h && id[Y * w + X] === e) continue;
        out[v * bw + u] = 1;
        todo.push(v * bw + u);
      }
    }
    hulls.set(e, (i) => {
      const x = (i % w) - x0 + 1;
      const y = ((i / w) | 0) - y0 + 1;
      return x > 0 && y > 0 && x < bw && y < bh && !out[y * bw + x];
    });
  }
  /** 这些像素大半落在哪几块的轮廓里 */
  const within = (list) => [...hulls].filter(([, has]) => list.reduce((n, i) => n + has(i), 0) > list.length / 2).map(([e]) => e);
  /** 一块主要在哪个面里，-9 是被描边占了 */
  const home = (r) => {
    const n = new Map();
    const list = [];
    for (let y = box[r][1]; y <= box[r][3]; y++)
      for (let x = box[r][0]; x <= box[r][2]; x++)
        if (id[y * w + x] === r) {
          const f = inked[y * w + x] ? -9 : face[y * w + x];
          n.set(f, (n.get(f) || 0) + 1);
          list.push(y * w + x);
        }
    return { list, f: list.length ? [...n].sort((a, b) => b[1] - a[1])[0][0] : -9 };
  };
  const homes = new Map(extra.map((e) => [e, home(e).f]));
  if (extra.length)
    for (let r = 0; r < R.length; r++) {
      if (size[r] < 1.5 * S * S || tone[r] < 0 || homes.has(r)) continue;
      const { list, f } = home(r);
      // 描边围出来的面另有去处，这里只管和盖住它的块在同一个面里的
      if (f !== -9 && within(list).some((e) => homes.get(e) === f)) extra.push(r);
    }
  if (extra.length > 60) return null;
  // 线宽归类：差不到 12% 的算同一种
  const widths = [];
  for (const s of [...strokes].sort((a, b) => b.len - a.len)) {
    let g = widths.find((v) => Math.abs(v.hw / s.hw - 1) < 0.12);
    if (!g) widths.push((g = { hw: s.hw, n: 0, sum: 0 }));
    g.n += s.len;
    g.sum += s.len * s.hw;
    s.wide = g;
  }
  const wide = (s) => num(Math.round((s.wide.sum / s.wide.n) * 2 * 10) / 10);
  const ring = (P) => {
    const m = new Uint8Array(w * h);
    idMap([[P.map(([x, y]) => [x * S, y * S])]], w, h).forEach((v, i) => (m[i] = v >= 0 ? 1 : 0));
    return m;
  };
  // 面 → 轮廓：往描边底下伸到中心线，被描边盖住，所以粗略就行
  const contour = (list) => {
    const m = new Uint8Array(w * h);
    for (const i of list) m[i] = 1;
    const reach = Math.max(1, Math.round(main.hw * S * 0.95));
    let on = list;
    for (let k = 0; k < reach; k++) {
      const next = [];
      for (const i of on) {
        const x = i % w;
        const y = (i / w) | 0;
        for (const [q, ok] of [
          [i - 1, x > 0],
          [i + 1, x < w - 1],
          [i - w, y > 0],
          [i + w, y < h - 1],
          ...(k & 1
            ? [
                [i - w - 1, x > 0 && y > 0],
                [i - w + 1, x < w - 1 && y > 0],
                [i + w - 1, x > 0 && y < h - 1],
                [i + w + 1, x < w - 1 && y < h - 1],
              ]
            : []),
        ])
          if (ok && !m[q] && inked[q]) {
            m[q] = 1;
            next.push(q);
          }
      }
      on = next;
    }
    return outlines(m, w, h).map((P) => P.map(([x, y]) => [x / S, y / S]));
  };
  const items = []; // {n: 面积, fill, line, tag}
  const took = new Set();
  for (const s of strokes.filter((s) => s.closed).sort((a, b) => b.len - a.len)) {
    const m = ring(s.pts);
    const n = new Map();
    let clear = false;
    let area = 0;
    for (let i = 0; i < m.length; i++)
      if (m[i]) {
        area++;
        if (face[i] >= 0) {
          n.set(face[i], (n.get(face[i]) || 0) + 1);
          if (faces[face[i]].tone < 0) clear = true;
        }
      }
    s.area = area;
    // 紧挨着这一圈里侧的面
    const next = new Set();
    for (const [x, y] of s.pts)
      for (let a = 0; a < 8; a++) {
        const u = Math.round((x + RING[a][0] * (s.hw + 0.8)) * S);
        const v = Math.round((y + RING[a][1] * (s.hw + 0.8)) * S);
        if (u >= 0 && v >= 0 && u < w && v < h && m[v * w + u] && face[v * w + u] >= 0) next.add(face[v * w + u]);
      }
    const inside = [...next].filter((f) => !faces[f].open);
    const kinds = new Set(inside.map((f) => faces[f].tone));
    // 里面有碰到这一圈的别的色块（没有描边隔开），填色和描边就得分开画
    const mixed = extra.some((r) => inside.some((f) => touches(r, f, s, m)));
    if (inside.length && kinds.size === 1 && !mixed && !(clear && [...kinds][0] >= 0) && !inside.some((f) => took.has(f)) && flat([...kinds][0])) {
      s.fill = [...kinds][0];
      for (const f of inside) took.add(f);
    }
  }
  function touches(r, f, s, m) {
    let n = 0;
    for (const [x, y] of s.pts)
      for (let a = 0; a < 8; a++) {
        const u = Math.round((x + RING[a][0] * (s.hw + 0.7)) * S);
        const v = Math.round((y + RING[a][1] * (s.hw + 0.7)) * S);
        if (u >= 0 && v >= 0 && u < w && v < h && m[v * w + u] && id[v * w + u] === r) n++;
      }
    return n > 6;
  }
  const under = [];
  const outer = faces.filter((f) => f.open);
  const back = [...outer].sort((a, b) => b.list.length - a.list.length)[0];
  if (back && back.tone >= 0) under.push(`rect width="${W}" height="${H}" fill="${hex(tones[back.tone].c)}" stroke="none"`);
  if (outer.some((f) => f.tone !== back.tone)) return null;
  faces.forEach((f, k) => {
    if (f.open || took.has(k) || f.tone < 0 || f.list.length < 2 * S * S || !flat(f.tone)) return;
    const holes = contour(f.list).filter((P, i, all) => P === biggest(all) || holds(P));
    items.push({
      n: f.list.length,
      on: within(f.list),
      tag: `path d="${holes.map(coarse).join('')}" fill="${hex(tones[f.tone].c)}" stroke="none"${holes.length > 1 ? ' fill-rule="evenodd"' : ''}`,
    });
  });
  function biggest(all) {
    return all.reduce((a, P) => (P.length > a.length ? P : a), []);
  }
  /** 洞里有透明的地方才真的挖 */
  function holds(P) {
    const m = ring(P);
    return m.some((v, i) => v && face[i] >= 0 && faces[face[i]].tone < 0);
  }
  function coarse(P) {
    const Q = resample(P, 0.5, true);
    const tol = Math.max(0.4, main.hw * 0.45);
    const far1 = Q.reduce((b, p, i) => (far(p, Q[0]) > far(Q[b], Q[0]) ? i : b), 0);
    const keep = new Set([0, far1]);
    const cut = (a, b) => {
      const [p, q] = [Q[a % Q.length], Q[b % Q.length]];
      const l = far(p, q) || 1;
      let [m, k] = [tol, -1];
      for (let i = a + 1; i < b; i++) {
        const d = Math.abs((Q[i][0] - p[0]) * (q[1] - p[1]) - (Q[i][1] - p[1]) * (q[0] - p[0])) / l;
        if (d > m) [m, k] = [d, i];
      }
      if (k < 0) return;
      keep.add(k);
      cut(a, k);
      cut(k, b);
    };
    cut(0, far1);
    cut(far1, Q.length);
    return `M${[...keep]
      .sort((a, b) => a - b)
      .map((i) => `${Math.round(Q[i][0] * 2) / 2} ${Math.round(Q[i][1] * 2) / 2}`)
      .join('L')}Z`;
  }
  const own = extra.length ? cleanSVG(art, title, new Set(extra)) : { defs: [], body: new Map() };
  // 色块碰着描边的先画（让描边压住），其余的后画
  const low = [];
  const high = [];
  for (const [r, tag] of own.body) {
    let rim = 0;
    let ink = 0;
    for (let i = w + 1; i < id.length - w - 1; i++)
      if (id[i] === r)
        for (const q of [i - 1, i + 1, i - w, i + w])
          if (id[q] !== r) {
            rim++;
            if (inked[q]) ink++;
          }
    // 和别处同一种颜色的小块：颜色统一，JPEG 弄出来的假渐变也去掉
    const [c0, c1] = [R[r].c, R[r].c1];
    const one = !c1 || gap(c0, c1) < 45 ? tag.replace(/fill="[^"]*"/, `fill="${hex(tones[tone[r]].c)}"`) : tag;
    // 里面套着描边的也得先画
    const holds = hulls.has(r) && inked.some((v, i) => v && hulls.get(r)(i));
    (ink > rim * 0.04 || holds ? low : high).push({ r, tag: `${one} stroke="none"` });
  }
  const defs = (list) => {
    const on = own.defs.filter((d) => list.some((t) => t.includes(`url(#${(d.match(/id="([^"]+)"/) || [])[1]})`)));
    return on.length ? `  <defs>\n${on.join('\n')}\n  </defs>\n` : '';
  };
  const write = (cap, join, loose) => {
    const root = `fill="none" stroke="${hex(tones[main.tone].c)}" stroke-width="${wide(main)}" stroke-linecap="${cap}" stroke-linejoin="${join}"`;
    const pen = strokes
      .map((s) => ({
        n: s.area ?? 0,
        tag:
          shape(s, cap === 'butt' ? s.hw : 0, loose) +
          (s.fill >= 0 ? ` fill="${hex(tones[s.fill].c)}"` : '') +
          (s.tone !== main.tone ? ` stroke="${hex(tones[s.tone].c)}"` : '') +
          (wide(s) !== wide(main) ? ` stroke-width="${wide(s)}"` : ''),
      }))
      .sort((a, b) => b.n - a.n);
    // 围在别的块里面的面要画在那一块上面
    const flats = [...low];
    for (const it of items.filter((i) => i.on.length).sort((a, b) => a.n - b.n))
      flats.splice(flats.findLastIndex((l) => it.on.includes(l.r)) + 1, 0, it);
    const base = items.filter((i) => !i.on.length).sort((a, b) => b.n - a.n);
    const list = [...under, ...[...base, ...flats].map((i) => i.tag), ...pen.map((p) => p.tag), ...high.map((i) => i.tag)];
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" ${root}>\n${title ? `  <title>${title.replace(/[&<>]/g, '')}</title>\n` : ''}${defs(list)}${list.map((t) => `  <${t}/>`).join('\n')}\n</svg>\n`;
  };
  const tips = strokes.some((s) => s.tips[0] || s.tips[1]);
  const kinds = [
    ['round', 'round'],
    ['round', 'miter'],
    ...(tips
      ? [
          ['butt', 'round'],
          ['butt', 'miter'],
        ]
      : []),
  ];
  return {
    drafts: kinds.map(([c, j]) => write(c, j)),
    loose: (k) => write(...kinds[k], 2.6),
    strokes: strokes.length,
    shapes: items.length + own.body.size,
    hw: main.hw,
  };
}

/** 颜色 c 离 a–b 这条连线多远 */
function onto(c, a, b) {
  const d = b.map((v, i) => v - a[i]);
  const l = d.reduce((n, v) => n + v * v, 0);
  const t = l ? Math.max(0, Math.min(1, c.reduce((n, v, i) => n + (v - a[i]) * d[i], 0) / l)) : 0;
  return Math.hypot(...c.map((v, i) => v - a[i] - d[i] * t));
}

/** 二值图 → 外轮廓和洞的折线（像素边界） */
function outlines(m, w, h) {
  const next = new Map();
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && m[y * w + x];
  const add = (a, b, c, d) => {
    const k = b * (w + 1) + a;
    if (!next.has(k)) next.set(k, []);
    next.get(k).push([c, d]);
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!at(x, y)) continue;
      if (!at(x, y - 1)) add(x, y, x + 1, y);
      if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!at(x - 1, y)) add(x, y + 1, x, y);
    }
  const out = [];
  for (const [k, list] of next)
    while (list.length) {
      const P = [];
      let [x, y] = [k % (w + 1), Math.floor(k / (w + 1))];
      for (;;) {
        const go = next.get(y * (w + 1) + x);
        if (!go || !go.length) break;
        P.push([x, y]);
        [x, y] = go.pop();
      }
      if (P.length > 8) out.push(P);
    }
  return out;
}
