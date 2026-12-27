// 简单图形（logo、图标、扁平插画）的干净 SVG：
// 大块在下、小块在上，被压住的地方补全，能认出来的圆、椭圆、（圆角）矩形、多边形写成图元，其余写成少量三次曲线
import { player } from './render.mjs';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
/** 离整数（或半数）很近就取整，其余留两位小数 */
const tidy = (v, tol = 0.12) => {
  const r = Math.round(v * 2) / 2;
  return Math.abs(v - Math.round(v)) <= tol ? Math.round(v) : Math.abs(v - r) <= tol / 2 ? r : +v.toFixed(2);
};
export const num = (v) => String(+v.toFixed(2)).replace(/^(-?)0\./, '$1.');
const areaOf = (p) => p.reduce((a, [x, y], i) => a + x * p[(i + 1) % p.length][1] - y * p[(i + 1) % p.length][0], 0) / 2;

/** 闭环 → 间距约半像素的折线，每个点记下它来自第几段（用来查另一侧是谁） */
export function polyline(loop) {
  const pts = [];
  let x = 0;
  let y = 0;
  let seg = -1;
  const push = (u, v) => {
    const l = pts.length ? pts[pts.length - 1] : null;
    if (!l || Math.hypot(u - l[0], v - l[1]) > 1e-6) pts.push([u, v, seg]);
  };
  const to = (u, v) => {
    const n = Math.max(1, Math.ceil(Math.hypot(u - x, v - y) / 0.5));
    for (let i = 1; i <= n; i++) push(x + ((u - x) * i) / n, y + ((v - y) * i) / n);
    x = u;
    y = v;
  };
  player.codimgPath(
    {
      moveTo(u, v) {
        x = u;
        y = v;
      },
      lineTo(u, v) {
        seg++;
        to(u, v);
      },
      quadraticCurveTo(a, b, u, v) {
        seg++;
        const x0 = x;
        const y0 = y;
        const n = Math.max(2, Math.ceil((Math.hypot(a - x0, b - y0) + Math.hypot(u - a, v - b)) / 0.6));
        for (let i = 1; i <= n; i++) {
          const t = i / n;
          const s = 1 - t;
          push(s * s * x0 + 2 * s * t * a + t * t * u, s * s * y0 + 2 * s * t * b + t * t * v);
        }
        x = u;
        y = v;
      },
    },
    loop,
  );
  return pts;
}

/** 每个像素中心属于哪一块（-1 = 透明） */
export function idMap(polys, w, h) {
  const id = new Int32Array(w * h).fill(-1);
  polys.forEach((loops, r) => {
    const rows = new Map();
    for (const p of loops)
      for (let i = 0, n = p.length; i < n; i++) {
        const [x0, y0] = p[i];
        const [x1, y1] = p[(i + 1) % n];
        if (y0 === y1) continue;
        const a = Math.max(0, Math.ceil(Math.min(y0, y1) - 0.5));
        const b = Math.min(h - 1, Math.ceil(Math.max(y0, y1) - 0.5) - 1);
        for (let y = a; y <= b; y++) {
          if (!rows.has(y)) rows.set(y, []);
          rows.get(y).push(x0 + ((y + 0.5 - y0) / (y1 - y0)) * (x1 - x0));
        }
      }
    for (const [y, xs] of rows) {
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2)
        for (let x = Math.max(0, Math.ceil(xs[i] - 0.5)); x < Math.min(w, xs[i + 1] - 0.5); x++) id[y * w + x] = r;
    }
  });
  return id;
}

/** 解 n 元线性方程组（高斯消元） */
function solve(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let j = i + 1; j < n; j++) if (Math.abs(A[j][i]) > Math.abs(A[p][i])) p = j;
    if (Math.abs(A[p][i]) < 1e-12) return null;
    [A[i], A[p]] = [A[p], A[i]];
    [b[i], b[p]] = [b[p], b[i]];
    for (let j = i + 1; j < n; j++) {
      const f = A[j][i] / A[i][i];
      for (let k = i; k < n; k++) A[j][k] -= f * A[i][k];
      b[j] -= f * b[i];
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let k = i + 1; k < n; k++) b[i] -= A[i][k] * b[k];
    b[i] /= A[i][i];
  }
  return b;
}
const lsq = (rows, rhs) => {
  const n = rows[0].length;
  const A = Array.from({ length: n }, () => new Float64Array(n));
  const b = new Float64Array(n);
  rows.forEach((r, i) => {
    for (let j = 0; j < n; j++) {
      b[j] += r[j] * rhs[i];
      for (let k = 0; k < n; k++) A[j][k] += r[j] * r[k];
    }
  });
  return solve(A, b);
};

/**
 * 认图元。own：真正的轮廓点（被上面的块压住的那段不算）；whole：整圈是否都是真轮廓
 * 返回 {tag, sd, box}，sd(x,y) 是到图元边的有符号距离（里负外正）
 */
export function primitives(own, whole) {
  const out = [];
  const xs = own.map((p) => p[0]);
  const ys = own.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const w = x1 - x0;
  const h = y1 - y0;
  if (Math.min(w, h) < 3) return out;
  const slack = Math.min(0.7, Math.max(0.35, Math.min(w, h) * 0.004));
  const worst = (sd) => {
    // 98 分位，不被个别拐点（和别的图形交叉的地方）带偏
    const e = own.map(([x, y]) => Math.abs(sd(x, y))).sort((a, b) => a - b);
    const q = (t) => e[Math.floor((e.length - 1) * t)];
    return Math.max(q(0.98), q(0.99) / 2, q(1) / 5);
  };
  const spread = (cx, cy) => new Set(own.map(([x, y]) => Math.floor(((Math.atan2(y - cy, x - cx) / Math.PI + 1) / 2) * 36))).size;
  // 圆、椭圆
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const S = Math.max(w, h) / 2;
  const N = own.map(([x, y]) => [(x - mx) / S, (y - my) / S]);
  const c = lsq(
    N.map(([x, y]) => [x, y, 1]),
    N.map(([x, y]) => x * x + y * y),
  );
  if (c) {
    const cx = c[0] / 2;
    const cy = c[1] / 2;
    const r = Math.sqrt(Math.max(0, c[2] + cx * cx + cy * cy));
    const X = tidy(mx + cx * S);
    const Y = tidy(my + cy * S);
    const R = tidy(r * S);
    const sd = (x, y) => Math.hypot(x - X, y - Y) - R;
    if (R > 1.5 && worst(sd) <= slack && spread(X, Y) >= 16)
      out.push({ tag: `circle cx="${X}" cy="${Y}" r="${R}"`, sd, box: [X - R, Y - R, X + R, Y + R] });
  }
  if (!out.length) {
    const e = lsq(
      N.map(([x, y]) => [x * x, y * y, x, y]),
      N.map(() => 1),
    );
    if (e && e[0] > 1e-6 && e[1] > 1e-6) {
      const cx = -e[2] / (2 * e[0]);
      const cy = -e[3] / (2 * e[1]);
      const k = 1 + e[0] * cx * cx + e[1] * cy * cy;
      const X = tidy(mx + cx * S);
      const Y = tidy(my + cy * S);
      const A = tidy(Math.sqrt(k / e[0]) * S);
      const B = tidy(Math.sqrt(k / e[1]) * S);
      const sd = (x, y) => {
        const u = (x - X) / A;
        const v = (y - Y) / B;
        const q = Math.hypot(u, v) || 1e-9;
        return ((q - 1) * q) / (Math.hypot(u / A, v / B) || 1e-9);
      };
      if (Math.min(A, B) > 1.5 && Math.max(A, B) / Math.min(A, B) < 8 && worst(sd) <= slack && spread(X, Y) >= 18)
        out.push({ tag: `ellipse cx="${X}" cy="${Y}" rx="${A}" ry="${B}"`, sd, box: [X - A, Y - B, X + A, Y + B] });
    }
  }
  // （圆角）矩形：四条边都得露出一段
  const on = (f) => own.filter(f).length * 0.5;
  if (
    !out.length &&
    [on((p) => p[0] < x0 + 0.5), on((p) => p[0] > x1 - 0.5), on((p) => p[1] < y0 + 0.5), on((p) => p[1] > y1 - 0.5)].every((v) => v > 2.5)
  ) {
    const med = (a) => a.sort((p, q) => p - q)[a.length >> 1];
    const X0 = tidy(med(xs.filter((v) => v < x0 + 0.5)));
    const X1 = tidy(med(xs.filter((v) => v > x1 - 0.5)));
    const Y0 = tidy(med(ys.filter((v) => v < y0 + 0.5)));
    const Y1 = tidy(med(ys.filter((v) => v > y1 - 0.5)));
    const box = [X0, Y0, X1, Y1];
    const rr = (R) => (x, y) => {
      const u = Math.abs(x - (X0 + X1) / 2) - ((X1 - X0) / 2 - R);
      const v = Math.abs(y - (Y0 + Y1) / 2) - ((Y1 - Y0) / 2 - R);
      return (u > 0 && v > 0 ? Math.hypot(u, v) : Math.max(u, v)) - R;
    };
    let best = null;
    const top = Math.min(X1 - X0, Y1 - Y0) / 2;
    for (let R = 0; R <= top + 0.01; R += Math.max(0.25, top / 200)) {
      const e = own.reduce((s, [x, y]) => s + rr(R)(x, y) ** 2, 0);
      if (!best || e < best.e) best = { e, R };
    }
    const R = best.R < 0.8 ? 0 : best.R > top - 0.4 ? top : tidy(best.R, 0.3);
    // 直角会被抗锯齿磨掉一点，放宽到 0.8
    const sd = rr(R);
    if (worst(sd) <= (R ? slack : 0.8))
      out.push({
        tag: `rect x="${X0}" y="${Y0}" width="${+(X1 - X0).toFixed(2)}" height="${+(Y1 - Y0).toFixed(2)}"${R ? ` rx="${+R.toFixed(2)}"` : ''}`,
        sd,
        box,
      });
  }
  if (!out.length && whole) {
    const V = cornersOf(own).length >= 3 ? polygon(own) : null;
    if (V)
      out.push({
        tag: `polygon points="${V.map(([x, y]) => `${tidy(x)},${tidy(y)}`).join(' ')}"`,
        box: [x0, y0, x1, y1],
        sd: (x, y) => {
          let d = Infinity;
          let inside = false;
          for (let i = 0, j = V.length - 1; i < V.length; j = i++) {
            const [ax, ay] = V[j];
            const [bx, by] = V[i];
            const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
            d = Math.min(d, Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)));
            if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
          }
          return inside ? -d : d;
        },
      });
  }
  return out;
}

/** 直边多边形：找转角 → 每条边单独拟合直线 → 相邻两线求交，得到没被抗锯齿磨圆的顶点 */
function polygon(pts) {
  const n = pts.length;
  const mark = new Uint8Array(n);
  let far = 0;
  let best = -1;
  pts.forEach(([x, y], i) => {
    const d = Math.hypot(x - pts[0][0], y - pts[0][1]);
    if (d > best) {
      best = d;
      far = i;
    }
  });
  mark[0] = mark[far] = 1;
  const cut = (a, b) => {
    const [ax, ay] = pts[a % n];
    const [bx, by] = pts[b % n];
    const l = Math.hypot(bx - ax, by - ay) || 1e-9;
    let m = 0.7;
    let k = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i % n][0] - ax) * (by - ay) - (pts[i % n][1] - ay) * (bx - ax)) / l;
      if (d > m) {
        m = d;
        k = i;
      }
    }
    if (k < 0) return;
    mark[k % n] = 1;
    cut(a, k);
    cut(k, b);
  };
  cut(0, far);
  cut(far, n);
  const V = [];
  for (let i = 0; i < n; i++) if (mark[i]) V.push(i);
  if (V.length < 3 || V.length > 48) return null;
  let edges = V.map((a, i) => {
    let b = V[(i + 1) % V.length];
    if (b <= a) b += n;
    return { a, b, len: Math.hypot(pts[b % n][0] - pts[a][0], pts[b % n][1] - pts[a][1]) };
  }).filter((e) => e.len > 3.2);
  if (edges.length < 3) return null;
  const line = (e) => {
    const pad = Math.min(4, Math.floor((e.b - e.a) * 0.2));
    let sx = 0;
    let sy = 0;
    let c = 0;
    for (let i = e.a + pad; i <= e.b - pad; i++) {
      sx += pts[i % n][0];
      sy += pts[i % n][1];
      c++;
    }
    sx /= c;
    sy /= c;
    let xx = 0;
    let xy = 0;
    let yy = 0;
    for (let i = e.a + pad; i <= e.b - pad; i++) {
      const u = pts[i % n][0] - sx;
      const v = pts[i % n][1] - sy;
      xx += u * u;
      xy += u * v;
      yy += v * v;
    }
    const t = 0.5 * Math.atan2(2 * xy, xx - yy);
    Object.assign(e, { x: sx, y: sy, dx: Math.cos(t), dy: Math.sin(t) });
    e.off = 0;
    for (let i = e.a + pad; i <= e.b - pad; i++) e.off = Math.max(e.off, Math.abs((pts[i % n][0] - sx) * e.dy - (pts[i % n][1] - sy) * e.dx));
  };
  edges.forEach(line);
  // 几乎同向的相邻边其实是一条：并起来重新拟合
  for (let i = 0; i < edges.length && edges.length > 3;) {
    const p = edges[(i + edges.length - 1) % edges.length];
    const e = edges[i];
    // 短边的方向本来就量不准，放宽一些
    if (Math.abs(e.dx * p.dy - e.dy * p.dx) < (Math.min(e.len, p.len) < 9 ? 0.16 : 0.06)) {
      const j = { a: p.a, b: e.b < p.a ? e.b + n : e.b, len: p.len + e.len };
      line(j);
      edges[edges.indexOf(p)] = j;
      edges.splice(i, 1);
    } else i++;
  }
  if (edges.length < 3 || edges.length > 16 || edges.some((e) => e.off > 0.4)) return null;
  const out = [];
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    const f = edges[(i + 1) % edges.length];
    const D = e.dx * f.dy - e.dy * f.dx;
    if (Math.abs(D) < 0.03) return null;
    const t = ((f.x - e.x) * f.dy - (f.y - e.y) * f.dx) / D;
    const q = [e.x + t * e.dx, e.y + t * e.dy];
    const c = pts[e.b % n];
    if (Math.hypot(q[0] - c[0], q[1] - c[1]) > 4) return null;
    out.push(q);
  }
  if (cornersOf(pts).length < out.length - 1) return null; // 顶点比拐角多：其实是曲线
  // 横平竖直的边扳正
  out.forEach((p, i) => {
    const q = out[(i + 1) % out.length];
    for (const c of [0, 1]) if (Math.abs(p[c] - q[c]) < 0.35 && Math.abs(p[1 - c] - q[1 - c]) > 6) p[c] = q[c] = tidy((p[c] + q[c]) / 2);
  });
  const A = Math.abs(areaOf(pts));
  return Math.abs(Math.abs(areaOf(out)) - A) > Math.max(6, A * 0.02) ? null : out;
}

/* ---- 折线 → 少量三次曲线（Schneider 拟合：拐角断开，段与段之间切线相连） ---- */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
export const unit = (a) => {
  const l = Math.hypot(a[0], a[1]) || 1;
  return [a[0] / l, a[1] / l];
};
const bez = (b, t) => {
  const s = 1 - t;
  return [0, 1].map((k) => s * s * s * b[0][k] + 3 * s * s * t * b[1][k] + 3 * s * t * t * b[2][k] + t * t * t * b[3][k]);
};
/** 一段点列在 i 处朝 dir 方向的切线：用几像素远的点来定，不受半像素抖动影响 */
export function tangent(P, i, dir, reach) {
  let j = i;
  let s = 0;
  while (j + dir >= 0 && j + dir < P.length && s < reach) {
    s += Math.hypot(P[j + dir][0] - P[j][0], P[j + dir][1] - P[j][1]);
    j += dir;
  }
  // 过 P[i] 的最小二乘方向
  let u = [0, 0];
  for (let k = i; k !== j + dir; k += dir) u = [u[0] + (P[k][0] - P[i][0]), u[1] + (P[k][1] - P[i][1])];
  return unit(u[0] || u[1] ? u : sub(P[j], P[i]));
}
export function fitCubic(P, t1, t2, tol, out, depth = 0) {
  const n = P.length;
  const first = P[0];
  const last = P[n - 1];
  const chord = Math.hypot(last[0] - first[0], last[1] - first[1]);
  if (n <= 3 || depth > 24) {
    const d = chord / 3;
    out.push([first, [first[0] + t1[0] * d, first[1] + t1[1] * d], [last[0] + t2[0] * d, last[1] + t2[1] * d], last]);
    return;
  }
  let u = [0];
  for (let i = 1; i < n; i++) u.push(u[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  const len = u[n - 1] || 1;
  u = u.map((v) => v / len);
  let bad = 0;
  let split = n >> 1;
  let b = null;
  for (let it = 0; it < 12; it++) {
    let c00 = 0;
    let c01 = 0;
    let c11 = 0;
    let x0 = 0;
    let x1 = 0;
    for (let i = 0; i < n; i++) {
      const t = u[i];
      const s = 1 - t;
      const a1 = [t1[0] * 3 * s * s * t, t1[1] * 3 * s * s * t];
      const a2 = [t2[0] * 3 * s * t * t, t2[1] * 3 * s * t * t];
      const q = s * s * s + 3 * s * s * t;
      const r = 3 * s * t * t + t * t * t;
      const d = [P[i][0] - first[0] * q - last[0] * r, P[i][1] - first[1] * q - last[1] * r];
      c00 += dot(a1, a1);
      c01 += dot(a1, a2);
      c11 += dot(a2, a2);
      x0 += dot(a1, d);
      x1 += dot(a2, d);
    }
    const D = c00 * c11 - c01 * c01;
    let al = D ? (x0 * c11 - x1 * c01) / D : 0;
    let ar = D ? (c00 * x1 - c01 * x0) / D : 0;
    if (!(al > 1e-4 * len) || !(ar > 1e-4 * len) || al > len * 3 || ar > len * 3) al = ar = chord / 3;
    b = [first, [first[0] + t1[0] * al, first[1] + t1[1] * al], [last[0] + t2[0] * ar, last[1] + t2[1] * ar], last];
    bad = 0;
    for (let i = 1; i < n - 1; i++) {
      const q = bez(b, u[i]);
      const e = (q[0] - P[i][0]) ** 2 + (q[1] - P[i][1]) ** 2;
      if (e > bad) {
        bad = e;
        split = i;
      }
    }
    if (bad <= tol * tol) {
      out.push(b);
      return;
    }
    if (bad > (tol * 6) ** 2) break;
    // 牛顿法把参数挪到最近点
    u = u.map((t, i) => {
      const q = sub(bez(b, t), P[i]);
      const s = 1 - t;
      const d1 = [0, 1].map((k) => 3 * (s * s * (b[1][k] - b[0][k]) + 2 * s * t * (b[2][k] - b[1][k]) + t * t * (b[3][k] - b[2][k])));
      const d2 = [0, 1].map((k) => 6 * (s * (b[2][k] - 2 * b[1][k] + b[0][k]) + t * (b[3][k] - 2 * b[2][k] + b[1][k])));
      const den = dot(d1, d1) + dot(q, d2);
      return den ? Math.max(0, Math.min(1, t - dot(q, d1) / den)) : t;
    });
  }
  split = Math.max(2, Math.min(n - 3, split));
  const reach = Math.max(3, Math.min(8, len / 6));
  const a = tangent(P, split, -1, reach);
  const c = tangent(P, split, 1, reach);
  const m = unit(sub(a, c));
  fitCubic(P.slice(0, split + 1), t1, m, tol, out, depth + 1);
  fitCubic(P.slice(split), [-m[0], -m[1]], t2, tol, out, depth + 1);
}
/** 去毛刺：伸出去又折回来、宽不到 1.2 像素、长不到 5 像素的小尖刺直接剪掉 */
function trimSpikes(P) {
  let Q = P;
  for (let i = 0; i < Q.length && Q.length > 24; i++) {
    const n = Q.length;
    let far = 0;
    let len = 0;
    for (let j = i + 1; j < i + n / 2 && len < 10; j++) {
      const a = Q[(j - 1) % n];
      const b = Q[j % n];
      len += Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len > 3.5 && Math.hypot(b[0] - Q[i][0], b[1] - Q[i][1]) < 1.2) far = j;
    }
    if (!far) continue;
    Q = far < n ? [...Q.slice(0, i + 1), ...Q.slice(far)] : Q.slice(far % n, i + 1);
  }
  return Q;
}
/** 抹平抗锯齿留下的细小波纹：能抹多少抹多少，但任何一点都不许离开原位超过 far 像素（小圆角、细节处自动少抹） */
function calm(P, closed, far = 0.28) {
  const n = P.length;
  if (n < 12) return P;
  const at = (i) => (closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i)));
  const blur = (A, passes) => {
    for (let k = 0; k < passes; k++)
      A = A.map((p, i) => {
        if (!closed && (i === 0 || i === n - 1)) return p;
        const a = A[at(i - 1)];
        const b = A[at(i + 1)];
        return [p[0] / 2 + (a[0] + b[0]) / 4, p[1] / 2 + (a[1] + b[1]) / 4];
      });
    return A;
  };
  let cur = P;
  for (const passes of [6, 24, 80, 260]) {
    const A = blur(P, passes);
    const B = blur(A, passes);
    const Z = A.map((p, i) => [2 * p[0] - B[i][0], 2 * p[1] - B[i][1]]);
    const reach = Math.ceil(Math.sqrt(passes) * 1.5);
    const bad = Z.map((p, i) => Math.hypot(p[0] - P[i][0], p[1] - P[i][1]) > far);
    const w = Z.map((_, i) => {
      let d = reach + 1;
      for (let j = 0; j <= reach; j++)
        if (bad[at(i - j)] || bad[at(i + j)]) {
          d = j;
          break;
        }
      return Math.max(0, (d - reach / 2) / (reach / 2 + 1));
    });
    cur = cur.map((p, i) => [p[0] + w[i] * (Z[i][0] - p[0]), p[1] + w[i] * (Z[i][1] - p[1])]);
  }
  return cur;
}
/** 拐角：前后各看约 2.5 像素，方向变化超过 ~32° */
function cornersOf(P) {
  const n = P.length;
  const near = (i) => ((i % n) + n) % n;
  const go = new Float32Array(n);
  for (let i = 0; i < n; i++) go[i] = dot(unit(sub(P[i], P[near(i - 5)])), unit(sub(P[near(i + 5)], P[i])));
  const out = [];
  for (let i = 0; i < n; i++) {
    if (go[i] > 0.85) continue;
    let top = true;
    for (let j = -5; j <= 5 && top; j++) if (go[near(i + j)] < go[i] || (go[near(i + j)] === go[i] && j < 0)) top = false;
    if (top) out.push(i);
  }
  return out;
}
/** 拐角的真实位置：两侧切线的交点（抗锯齿会把尖角磨掉一点）；近乎横平竖直的边再扳正 */
function squareUp(P, corner, tol) {
  const n = P.length;
  const at = new Map();
  const ring = [...P, ...P, ...P];
  const reach = Math.min(12, (n >> 2) - 2); // 小图形的边短，取样不能绕到别的边上去
  for (const i of corner) {
    if (reach < 3) {
      at.set(i, [P[i][0], P[i][1]]);
      continue;
    }
    const L = ring.slice(n + i - 2 - reach, n + i - 2).reverse();
    const R = ring.slice(n + i + 3, n + i + 3 + reach);
    const l = unit(sub(L[0], L[L.length - 1]));
    const r = unit(sub(R[0], R[R.length - 1]));
    const D = l[0] * r[1] - l[1] * r[0];
    let q = [P[i][0], P[i][1]];
    if (Math.abs(D) > 0.2) {
      const t = ((R[0][0] - L[0][0]) * r[1] - (R[0][1] - L[0][1]) * r[0]) / D;
      const c = [L[0][0] + t * l[0], L[0][1] + t * l[1]];
      if (Math.hypot(c[0] - P[i][0], c[1] - P[i][1]) < 1.2) q = c;
    }
    at.set(i, q);
  }
  if (corner.length > 1)
    corner.forEach((a, k) => {
      const b = corner[(k + 1) % corner.length];
      const p = at.get(a);
      const q = at.get(b);
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const c = Math.abs(q[0] - p[0]) < 0.6 && len > 6 ? 0 : Math.abs(q[1] - p[1]) < 0.6 && len > 6 ? 1 : -1;
      if (c < 0) return;
      // 这条边上（离两头 1.5 像素以外）的点取中位数，就是边的位置
      const v = [];
      for (let i = a + 3; i < (b > a ? b : b + n) - 2; i++) v.push(ring[n + i][c]);
      v.sort((x, y) => x - y);
      if (v.length < 6 || v[v.length - 1] - v[0] > tol * 4) return;
      p[c] = q[c] = tidy(v[v.length >> 1]);
    });
  return at;
}
/** 闭合折线 → 路径 */
function smoothPath(P, tol, clean) {
  if (clean) P = trimSpikes(P);
  const n = P.length;
  if (n < 8) return 'M' + P.map(([x, y]) => `${num(x)} ${num(y)}`).join('L') + 'Z';
  const near = (i) => ((i % n) + n) % n;
  const corner = cornersOf(P);
  const at = squareUp(P, corner, tol);
  const start = corner.length ? corner : [0];
  let d = '';
  start.forEach((a, k) => {
    let b = start[(k + 1) % start.length];
    if (b <= a) b += n;
    const S = [];
    for (let i = a; i <= b; i++) S.push(P[near(i)].slice(0, 2));
    if (corner.length) {
      // 拐角附近 1 像素的点被磨圆了，去掉，换成交点
      const trim = Math.min(2, (S.length - 2) >> 2);
      S.splice(1, trim);
      S.splice(S.length - 1 - trim, trim);
      S[0] = at.get(a);
      S[S.length - 1] = at.get(near(b));
    }
    if (!d) d = `M${num(S[0][0])} ${num(S[0][1])}`;
    const e = S[S.length - 1];
    const l = Math.hypot(e[0] - S[0][0], e[1] - S[0][1]) || 1;
    if (corner.length > 1 && S.every(([x, y]) => Math.abs((x - S[0][0]) * (e[1] - S[0][1]) - (y - S[0][1]) * (e[0] - S[0][0])) / l <= tol * 1.3)) {
      d += `L${num(e[0])} ${num(e[1])}`;
      return;
    }
    let Z = S;
    if (clean) Z = corner.length ? calm(S, false) : [...calm(S.slice(0, -1), true), null];
    if (!Z[Z.length - 1]) Z[Z.length - 1] = Z[0];
    let t1 = tangent(Z, 0, 1, 4);
    let t2 = tangent(Z, Z.length - 1, -1, 4);
    if (!corner.length) {
      // 没有拐角的闭环：接口处两边共用一条切线
      const m = unit(sub(t1, t2));
      t1 = m;
      t2 = [-m[0], -m[1]];
    }
    const out = [];
    if (!corner.length) d = `M${num(Z[0][0])} ${num(Z[0][1])}`;
    fitCubic(Z, t1, t2, tol, out);
    for (const c of out) d += 'C' + [c[1], c[2], c[3]].map(([x, y]) => `${num(x)} ${num(y)}`).join(' ');
  });
  return d + 'Z';
}

/** only：只要这几块，返回 {defs, body: 块号 → 标签}，给描边版拼装用 */
export function cleanSVG(art, title, only = null) {
  const R = art.regions;
  const W = art.w;
  const H = art.h;
  const info = R.map((s) => {
    const poly = s.loops.map(polyline);
    const size = poly.map((p) => Math.abs(areaOf(p)));
    const outer = size.indexOf(Math.max(...size));
    return { poly, size, outer, full: size[outer] };
  });
  const id = idMap(
    info.map((v) => v.poly),
    W,
    H,
  );
  // 每条线段的两侧各是谁
  const mates = new Map();
  const key = (P, i) => {
    const j = (i + 3) % P.length;
    const a = P[i] + ',' + P[i + 1];
    const b = P[j] + ',' + P[j + 1];
    return a < b ? a + ' ' + b : b + ' ' + a;
  };
  R.forEach((s, r) =>
    s.loops.forEach((P) => {
      for (let i = 0; i < P.length; i += 3) {
        const k = key(P, i);
        if (!mates.has(k)) mates.set(k, []);
        mates.get(k).push(r);
      }
    }),
  );
  // 画的次序：大的在下。例外：自己就是一个完整图元的块，压在缺了一角的邻居上面
  const tiny = Math.min(W, H) >= 128 ? 2 : 0; // 碎点（不到 2 平方像素）在大图里不值得单独成形
  const live = R.map((_, r) => r).filter((r) => info[r].full >= tiny);
  const solo = new Uint8Array(R.length);
  for (const r of live) if (R[r].a === 1 && info[r].full > 40) solo[r] = primitives(info[r].poly[info[r].outer], true).length;
  const after = Array.from(R, () => new Set());
  const wait = new Int32Array(R.length);
  const before = (a, b) => {
    if (after[a].has(b)) return;
    after[a].add(b);
    wait[b]++;
  };
  const outerOf = new Map(); // 每条线段是哪些块的外轮廓
  live.forEach((r) => {
    const P = R[r].loops[info[r].outer];
    for (let i = 0; i < P.length; i += 3) {
      const k = key(P, i);
      if (!outerOf.has(k)) outerOf.set(k, []);
      outerOf.get(k).push(r);
    }
  });
  const alive = new Set(live);
  for (const [k, both] of mates) {
    const out = (outerOf.get(k) || []).filter((r) => alive.has(r));
    const all = both.filter((r) => alive.has(r));
    if (all.length !== 2) continue;
    if (out.length === 1)
      before(all[0] === out[0] ? all[1] : all[0], out[0]); // 套在别人洞里的后画
    else if (out.length === 2 && solo[all[0]] !== solo[all[1]]) before(solo[all[0]] ? all[1] : all[0], solo[all[0]] ? all[0] : all[1]);
  }
  const order = [];
  const left = new Set([...live].sort((a, b) => info[b].full - info[a].full || a - b));
  while (left.size) {
    let next = -1;
    for (const r of left)
      if (!wait[r]) {
        next = r;
        break;
      }
    if (next < 0) next = left.values().next().value;
    left.delete(next);
    order.push(next);
    for (const q of after[next]) wait[q]--;
  }
  const rank = new Int32Array(R.length).fill(-1);
  order.forEach((r, i) => (rank[r] = i));
  const gone = new Uint8Array(R.length); // 被下面补全的图形顺带画出来的块
  const over = (q, r) => q >= 0 && q !== r && rank[q] > rank[r] && R[q].a === 1 && !gone[q];
  const dust = (q) => q >= 0 && rank[q] < 0;
  const shapeOf = (r) => {
    const s = R[r];
    const v = info[r];
    const P = v.poly[v.outer];
    // 轮廓的每一段另一侧是谁：-1 透明或画布外
    const loop = s.loops[v.outer];
    const side = [];
    for (let i = 0; i < loop.length; i += 3) side.push((mates.get(key(loop, i)) || []).find((q) => q !== r) ?? -1);
    // codimgPath 的分段从哪个控制点起不好对应，直接按位置查：沿法线外侧 0.8 像素处是哪一块
    const n = P.length;
    const sign = areaOf(P) > 0 ? 1 : -1;
    const out = P.map((p, i) => {
      const a = P[(i + n - 2) % n];
      const b = P[(i + 2) % n];
      const t = unit(sub(b, a));
      const m = [t[1] * sign, -t[0] * sign];
      const x = Math.floor(p[0] + m[0] * 0.9);
      const y = Math.floor(p[1] + m[1] * 0.9);
      return { m, q: x < 0 || y < 0 || x >= W || y >= H ? -2 : id[y * W + x] };
    });
    const hid = out.map((o) => over(o.q, r));
    // 被压住的边上偶尔有几个点看错了另一侧是谁：夹在当中不到 5 像素的缺口补上
    for (let i = 0, last = -1; i < n * 2; i++) {
      if (!hid[i % n]) continue;
      if (last >= 0 && i - last > 1 && i - last <= 10) for (let j = last + 1; j < i; j++) hid[j % n] = true;
      last = i;
    }
    const own = P.filter((_, i) => !hid[i]);
    const holes = s.loops
      .map((l, i) => i)
      .filter((i) => i !== v.outer && v.size[i] >= 0.5)
      .filter((i) => {
        // 洞里露出透明或半透明的东西才真的挖
        const loop = s.loops[i];
        for (let j = 0; j < loop.length; j += 3) {
          const q = (mates.get(key(loop, j)) || []).filter((q) => q !== r);
          if (!q.length || q.some((k) => R[k].a < 1)) return true;
        }
        return false;
      });
    if (!holes.length && own.length > 12)
      for (const p of primitives(own, own.length === n)) {
        // 图元里不属于这一块的像素，必须都被上面的块盖住；这一块的像素必须都在图元里
        let ok = true;
        const eaten = new Map();
        const [x0, y0, x1, y1] = p.box.map(Math.round);
        for (let y = Math.max(0, y0 - 2); y < Math.min(H, y1 + 2) && ok; y++)
          for (let x = Math.max(0, x0 - 2); x < Math.min(W, x1 + 2); x++) {
            const d = p.sd(x + 0.5, y + 0.5);
            const q = id[y * W + x];
            if (d < -1.2) {
              if (q === r) continue;
              if (dust(q)) continue;
              if (!over(q, r)) {
                ok = false;
                break;
              }
              eaten.set(q, (eaten.get(q) || 0) + 1);
            } else if (d > 1.2 && q === r) {
              ok = false;
              break;
            }
          }
        if (!ok) continue;
        // 补全的部分如果正好是同一个颜色，那块就不用再画
        for (const [q] of eaten) {
          if ((only && !only.has(q)) || R[q].a < 1 || !sameColour(s, R[q], id, q, W, H, p.sd)) continue;
          const [x, y] = info[q].poly[info[q].outer][0];
          const i = id.indexOf(q);
          const at = i < 0 ? [x, y] : [(i % W) + 0.5, Math.floor(i / W) + 0.5];
          // 中间还隔着别的块（比如圆环里面的底色）就不能省
          if (!live.some((k) => k !== q && rank[k] > rank[r] && inside(info[k].poly[info[k].outer], at))) gone[q] = 1;
        }
        return p.tag;
      }
    // 被压住的那段往外伸 1 像素，藏到上面那块底下，接缝就不会露底
    let any = false;
    const Z = P.map((p, i) => {
      if (!hid[i]) return p;
      const { m } = out[i];
      const x = p[0] + m[0];
      const y = p[1] + m[1];
      const u = Math.floor(x + m[0] * 0.6);
      const w = Math.floor(y + m[1] * 0.6);
      if (u < 0 || w < 0 || u >= W || w >= H || !over(id[w * W + u], r)) return p;
      any = true;
      return [x, y];
    });
    const tol = Math.min(0.25, Math.max(0.12, Math.sqrt(v.full) * 0.01));
    return `path d="${smoothPath(any ? Z : P, tol, tiny > 0)}${holes.map((i) => smoothPath(v.poly[i], tol, tiny > 0)).join('')}"`;
  };
  const defs = [];
  const seen = new Map();
  const drawn = order.map((r) => {
    if (gone[r] || (only && !only.has(r))) return null;
    const s = R[r];
    let fill = hex(s.c);
    const shape = shapeOf(r);
    if (s.c1) {
      const stops = `<stop stop-color="${fill}"/><stop offset="1" stop-color="${hex(s.c1)}"/>`;
      const at = s.axis.map((v) => tidy(v, 0.1));
      const k = at + stops;
      if (!seen.has(k)) {
        seen.set(k, `g${seen.size + 1}`);
        defs.push(
          `    <linearGradient id="${seen.get(k)}" gradientUnits="userSpaceOnUse" x1="${at[0]}" y1="${at[1]}" x2="${at[2]}" y2="${at[3]}">${stops}</linearGradient>`,
        );
      }
      fill = `url(#${seen.get(k)})`;
    }
    if (only) return `${shape} fill="${fill}"${s.a < 1 ? ` opacity="${+s.a.toFixed(3)}"` : ''}`;
    return `  <${shape} fill="${fill}"${s.a < 1 ? ` opacity="${+s.a.toFixed(3)}"` : ''}/>`;
  });
  if (only) return { defs, body: new Map(order.map((r, i) => [r, drawn[i]]).filter(([, d]) => d)) };
  const body = drawn.filter((d, i) => d && !gone[order[i]]);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" fill-rule="evenodd">\n  <title>${esc(title)}</title>\n${defs.length ? `  <defs>\n${defs.join('\n')}\n  </defs>\n` : ''}${body.join('\n')}\n</svg>\n`;
}

const inside = (P, [x, y]) => {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [ax, ay] = P[j];
    const [bx, by] = P[i];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) c = !c;
  }
  return c;
};
/** 把 a 的颜色（渐变就按延长线）铺到 q 那块上，看得出差别吗 */
function sameColour(a, b, id, q, W, H, sd) {
  let n = 0;
  let e = 0;
  const at = (s, x, y) => {
    if (!s.c1) return s.c;
    const [x0, y0, x1, y1] = s.axis;
    const t = Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / ((x1 - x0) ** 2 + (y1 - y0) ** 2 || 1)));
    return s.c.map((v, i) => v + (s.c1[i] - v) * t);
  };
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (id[y * W + x] === q) {
        if (sd(x + 0.5, y + 0.5) > 1.2) return false; // 伸到图元外面去了，不是同一块
        const p = at(a, x + 0.5, y + 0.5);
        const o = at(b, x + 0.5, y + 0.5);
        for (let c = 0; c < 3; c++) e += (p[c] - o[c]) ** 2;
        n++;
      }
  return n > 0 && e / n < 40;
}
