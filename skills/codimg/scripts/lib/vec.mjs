// 标签图 → 共享边界弧线 → 曲线拟合 → 每块一条闭合路径 → 紧凑编码
const DX = [0, 1, 0, -1],
  DY = [-1, 0, 1, 0];

/** Douglas–Peucker，返回保留点的下标（含两端） */
function dp(P, a, b, tol2, out) {
  const st = [a, b];
  out.length = 0;
  const keep = [a];
  while (st.length) {
    const j = st.pop(),
      i = st.pop();
    if (j - i < 2) {
      keep.push(j);
      continue;
    }
    const ax = P[i * 2],
      ay = P[i * 2 + 1],
      dx = P[j * 2] - ax,
      dy = P[j * 2 + 1] - ay,
      l2 = dx * dx + dy * dy;
    let m = tol2,
      k = -1;
    for (let q = i + 1; q < j; q++) {
      const px = P[q * 2] - ax,
        py = P[q * 2 + 1] - ay;
      let e;
      if (l2 < 1e-9) e = px * px + py * py;
      else {
        const t = (px * dx + py * dy) / l2;
        if (t <= 0) e = px * px + py * py;
        else if (t >= 1) {
          const u = px - dx,
            v = py - dy;
          e = u * u + v * v;
        } else {
          const c = px * dy - py * dx;
          e = (c * c) / l2;
        }
      }
      if (e > m) {
        m = e;
        k = q;
      }
    }
    if (k < 0) keep.push(j);
    else st.push(k, j, i, k);
  }
  return keep;
}
/** 折线上哪些点是真正的尖角（开口的两端也算），平滑时要钉住 */
function corners(P, n, closed, Q) {
  const pin = new Uint8Array(n);
  const s = Math.max(3, Math.round(Q * 2));
  if (!closed) pin[0] = pin[n - 1] = 1;
  if (n <= s * 2 + 2) return pin;
  const at = (i) => (closed ? ((i % n) + n) % n : i < 0 ? 0 : i >= n ? n - 1 : i);
  const T = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!closed && (i < 4 || i > n - 5)) {
      T[i] = 1;
      continue;
    }
    const a = at(i - s) * 2;
    const b = at(i + s) * 2;
    const ux = P[i * 2] - P[a];
    const uy = P[i * 2 + 1] - P[a + 1];
    const vx = P[b] - P[i * 2];
    const vy = P[b + 1] - P[i * 2 + 1];
    T[i] = (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) + 1e-6);
  }
  for (let i = 0; i < n; i++)
    if (T[i] < 0.3) {
      let m = 1;
      for (let j = -4; j <= 4 && m; j++) {
        const t = T[at(i + j)];
        if (t < T[i] || (t === T[i] && j < 0)) m = 0;
      }
      if (m) pin[i] = 1;
    }
  return pin;
}
/**
 * 理顺：在离原位置 r 以内，找弯折最少的一条线。像素图定不准边界，误差约十分之一像素，由此来的起伏原尺寸看不见，放大就是毛边。
 * 解的是 Σw·|P−P₀|² + λ·Σ|二阶差分|²（五对角方程，一遍就解完）；哪里挪得超过 r，就加大那里的 w 再解
 */
function fair(P, n, closed, Q, r, wave) {
  if (n < 8) return P;
  const pin = corners(P, n, closed, Q);
  const pad = closed ? Math.min(n, 60) : 0; // 闭合的线首尾各多接一段
  const m = n + pad * 2;
  const id = (i) => (closed ? (((i - pad) % n) + n) % n : i);
  const lam = (wave / (2 * Math.PI)) ** 4;
  const w = new Float64Array(m);
  const d0 = new Float64Array(m);
  const d1 = new Float64Array(m);
  const d2 = new Float64Array(m);
  const X = new Float64Array(m);
  const Y = new Float64Array(m);
  for (let i = 0; i < m; i++) w[i] = pin[id(i)] ? 1e6 : 1;
  for (let it = 0; it < 4; it++) {
    d1.fill(0);
    d2.fill(0);
    for (let i = 0; i < m; i++) d0[i] = w[i];
    for (let j = 1; j < m - 1; j++) {
      if (pin[id(j)]) continue; // 尖角处允许折
      d0[j - 1] += lam;
      d0[j] += 4 * lam;
      d0[j + 1] += lam;
      d1[j - 1] -= 2 * lam;
      d1[j] -= 2 * lam;
      d2[j - 1] += lam;
    }
    for (let i = 0; i < m; i++) {
      const o = id(i) * 2;
      X[i] = P[o] * w[i];
      Y[i] = P[o + 1] * w[i];
      if (i > 0) {
        d0[i] -= d1[i - 1] * d1[i - 1] * d0[i - 1];
        X[i] -= d1[i - 1] * X[i - 1];
        Y[i] -= d1[i - 1] * Y[i - 1];
        d1[i] -= d1[i - 1] * d2[i - 1] * d0[i - 1];
      }
      if (i > 1) {
        d0[i] -= d2[i - 2] * d2[i - 2] * d0[i - 2];
        X[i] -= d2[i - 2] * X[i - 2];
        Y[i] -= d2[i - 2] * Y[i - 2];
      }
      d1[i] /= d0[i];
      d2[i] /= d0[i];
    }
    for (let i = m - 1; i >= 0; i--) {
      X[i] = X[i] / d0[i] - (i + 1 < m ? d1[i] * X[i + 1] : 0) - (i + 2 < m ? d2[i] * X[i + 2] : 0);
      Y[i] = Y[i] / d0[i] - (i + 1 < m ? d1[i] * Y[i + 1] : 0) - (i + 2 < m ? d2[i] * Y[i + 2] : 0);
    }
    if (it === 3) break;
    let over = 0;
    for (let i = 0; i < m; i++) {
      const o = id(i) * 2;
      const e = Math.hypot(X[i] - P[o], Y[i] - P[o + 1]) / r;
      if (e > 1) {
        w[i] *= e * e * 1.5;
        over++;
      }
    }
    if (!over) break;
  }
  const O = new Float64Array(n * 2);
  for (let i = 0; i < n; i++) {
    O[i * 2] = X[i + pad];
    O[i * 2 + 1] = Y[i + pad];
  }
  return O;
}
/** 去阶梯：抹掉周期约 1 像素的锯齿和串珠，保留 2.5 像素以上的起伏；真正的尖角先钉住再平滑 */
function destair(P, n, closed, Q) {
  if (n < 5) return P;
  const pin = corners(P, n, closed, Q);
  const at = (i) => (closed ? ((i % n) + n) % n : i < 0 ? 0 : i >= n ? n - 1 : i);
  let A = P;
  const np = Math.max(2, Math.min(Math.round(7 * (Q / 3) ** 2), n >> 2)),
    pass = (A, k) => {
      const B = new Float64Array(n * 2);
      for (let i = 0; i < n; i++) {
        const c = i * 2;
        if (pin[i]) {
          B[c] = A[c];
          B[c + 1] = A[c + 1];
          continue;
        }
        const p = at(i - 1) * 2,
          q = at(i + 1) * 2;
        B[c] = A[c] + k * ((A[p] + A[q]) / 2 - A[c]);
        B[c + 1] = A[c + 1] + k * ((A[p + 1] + A[q + 1]) / 2 - A[c + 1]);
      }
      return B;
    };
  for (let i = 0; i < np; i++) A = pass(A, 0.5);
  if (np > 3) {
    let B = A;
    for (let i = 0; i < np; i++) B = pass(B, 0.5);
    const O = new Float64Array(n * 2);
    for (let i = 0; i < n * 2; i++) O[i] = A[i] + 1.1 * (A[i] - B[i]);
    return O;
  }
  return pass(A, -0.42);
}
/** 一段弧 → 控制点 [x,y,角点标记]。两端是固定锚点；光滑控制点用「中点二次曲线」串起来 */
function fitOpen(P, n, tol, idx) {
  if (n < 3) return [];
  const ax = P[0],
    ay = P[1],
    bx = P[n * 2 - 2],
    by = P[n * 2 - 1];
  // 1) 直线够不够
  let l = Math.hypot(bx - ax, by - ay),
    mx = 0;
  const nx = l > 1e-6 ? -(by - ay) / l : 0,
    ny = l > 1e-6 ? (bx - ax) / l : 0;
  for (let i = 1; i < n - 1; i++) {
    const px = P[i * 2] - ax,
      py = P[i * 2 + 1] - ay,
      t = l > 1e-6 ? (px * (bx - ax) + py * (by - ay)) / l : 0,
      e = l < 1e-6 || t < -tol || t > l + tol ? Math.hypot(px, py) : Math.abs(px * nx + py * ny);
    if (e > mx) mx = e;
  }
  if (mx < tol) return [];
  // 2) 一条二次曲线够不够（按弧长参数的最小二乘）
  let T = new Float64Array(n),
    s = 0;
  for (let i = 1; i < n; i++) {
    s += Math.hypot(P[i * 2] - P[i * 2 - 2], P[i * 2 + 1] - P[i * 2 - 1]);
    T[i] = s;
  }
  let ww = 0,
    sx = 0,
    sy = 0;
  for (let i = 1; i < n - 1; i++) {
    const t = T[i] / s,
      u = 1 - t,
      w = 2 * t * u;
    ww += w * w;
    sx += w * (P[i * 2] - u * u * ax - t * t * bx);
    sy += w * (P[i * 2 + 1] - u * u * ay - t * t * by);
  }
  if (ww > 0) {
    sx /= ww;
    sy /= ww;
    let e = 0;
    for (let i = 1; i < n - 1; i++) {
      const t = T[i] / s,
        u = 1 - t,
        x = u * u * ax + 2 * t * u * sx + t * t * bx - P[i * 2],
        y = u * u * ay + 2 * t * u * sy + t * t * by - P[i * 2 + 1],
        gx = u * (sx - ax) + t * (bx - sx),
        gy = u * (sy - ay) + t * (by - sy),
        g = Math.hypot(gx, gy),
        d = g > 1e-6 ? Math.abs(x * gy - y * gx) / g : Math.hypot(x, y);
      if (d > e) e = d;
    }
    if (e < tol) {
      idx?.push((n - 1) / 2);
      return [sx, sy, 0];
    }
  }
  const K = dp(P, 0, n - 1, tol * tol, []);
  idx?.push(...K.slice(1, -1));
  return relax(P, K, false);
}
function relax(P, K, closed) {
  const m = K.length,
    V = K.map((i) => [P[i * 2], P[i * 2 + 1]]),
    S = V.map((v) => [v[0], v[1], 0]);
  const at = (i) => (closed ? (i + m) % m : i),
    a = closed ? 0 : 1,
    b = closed ? m : m - 1;
  for (let i = a; i < b; i++) {
    const p = V[at(i - 1)],
      v = V[i],
      q = V[at(i + 1)],
      ux = v[0] - p[0],
      uy = v[1] - p[1],
      wx = q[0] - v[0],
      wy = q[1] - v[1],
      lu = Math.hypot(ux, uy),
      lw = Math.hypot(wx, wy),
      c = (ux * wx + uy * wy) / (lu * lw + 1e-9);
    if (c < 0.42 && Math.min(lu, lw) > 3.2) S[i][2] = 1;
  } // 转角 >65° 且两边都够长才算尖角
  for (let it = 0; it < 3; it++)
    for (let i = a; i < b; i++) {
      if (S[i][2]) continue;
      const p = at(i - 1),
        q = at(i + 1),
        pe = (!closed && p === 0) || S[p][2],
        qe = (!closed && q === m - 1) || S[q][2];
      const ax = pe ? S[p][0] : (S[p][0] + S[i][0]) / 2,
        ay = pe ? S[p][1] : (S[p][1] + S[i][1]) / 2,
        bx = qe ? S[q][0] : (S[q][0] + S[i][0]) / 2,
        by = qe ? S[q][1] : (S[q][1] + S[i][1]) / 2;
      const L = Math.min(Math.hypot(V[i][0] - V[p][0], V[i][1] - V[p][1]), Math.hypot(V[q][0] - V[i][0], V[q][1] - V[i][1])) * 0.5;
      let dx = V[i][0] - (0.25 * ax + 0.5 * S[i][0] + 0.25 * bx),
        dy = V[i][1] - (0.25 * ay + 0.5 * S[i][1] + 0.25 * by);
      let nx = S[i][0] + dx * 0.9 - V[i][0],
        ny = S[i][1] + dy * 0.9 - V[i][1];
      const d = Math.hypot(nx, ny);
      if (d > L) {
        nx *= L / d;
        ny *= L / d;
      }
      S[i][0] = V[i][0] + nx;
      S[i][1] = V[i][1] + ny;
    }
  const o = [];
  for (let i = a; i < b; i++) o.push(S[i][0], S[i][1], S[i][2]);
  return o;
}
function fitClosed(P, n, tol, area, idx) {
  let f = 0,
    g = 0,
    md = -1;
  for (let i = 1; i < n; i++) {
    const d = (P[i * 2] - P[0]) ** 2 + (P[i * 2 + 1] - P[1]) ** 2;
    if (d > md) {
      md = d;
      f = i;
    }
  }
  md = -1;
  for (let i = 0; i < n; i++) {
    const d = (P[i * 2] - P[f * 2]) ** 2 + (P[i * 2 + 1] - P[f * 2 + 1]) ** 2;
    if (d > md) {
      md = d;
      g = i;
    }
  }
  if (f > g) {
    const t = f;
    f = g;
    g = t;
  }
  const R = new Float64Array(n * 2 + 2);
  for (let i = 0; i <= n; i++) {
    const j = (i + f) % n;
    R[i * 2] = P[j * 2];
    R[i * 2 + 1] = P[j * 2 + 1];
  }
  const h = g - f;
  let K;
  for (let t = tol; ; t *= 0.6) {
    const a = dp(R, 0, h, t * t, []),
      b = dp(R, h, n, t * t, []);
    K = a.concat(b.slice(1, -1));
    if (K.length >= 4 || t < tol * 0.1) break;
  }
  if (K.length < 3) K = [0, (n / 3) | 0, ((2 * n) / 3) | 0];
  idx?.push(...K.map((i) => i + f));
  const S = relax(R, K, true),
    m = S.length / 3; // 面积校正：小斑点按像素面积缩放，避免越描越小
  let A = 0,
    cx = 0,
    cy = 0,
    lx,
    ly;
  const ps = [];
  for (let i = 0; i < m; i++) {
    const p = (i + m - 1) % m,
      q = (i + 1) % m,
      x = S[i * 3],
      y = S[i * 3 + 1];
    cx += x / m;
    cy += y / m;
    if (S[i * 3 + 2]) {
      ps.push([x, y]);
      continue;
    }
    const ax = S[p * 3 + 2] ? S[p * 3] : (S[p * 3] + x) / 2,
      ay = S[p * 3 + 2] ? S[p * 3 + 1] : (S[p * 3 + 1] + y) / 2,
      bx = S[q * 3 + 2] ? S[q * 3] : (S[q * 3] + x) / 2,
      by = S[q * 3 + 2] ? S[q * 3 + 1] : (S[q * 3 + 1] + y) / 2;
    for (const t of [0, 0.33, 0.67, 1]) {
      const u = 1 - t;
      ps.push([u * u * ax + 2 * u * t * x + t * t * bx, u * u * ay + 2 * u * t * y + t * t * by]);
    }
  }
  for (let i = 0; i < ps.length; i++) {
    const q = ps[(i + 1) % ps.length];
    A += ps[i][0] * q[1] - ps[i][1] * q[0];
  }
  A = Math.abs(A / 2);
  if (A > 0.05) {
    const k = Math.min(1.6, Math.max(0.7, Math.sqrt(area / A)));
    for (let i = 0; i < m; i++) {
      S[i * 3] = cx + (S[i * 3] - cx) * k;
      S[i * 3 + 1] = cy + (S[i * 3 + 1] - cy) * k;
    }
  }
  return S;
}

/** 抽取全部弧线。返回 arcs：{a,b 起止节点(闭环为 -1), l,r 左右区域, c 控制点 Int32 [x,y,f]…}，坐标单位 1/prec 原像素 */
export function arcs(L, w, h, Q, { tol = 0.12, prec = 8, exact = false } = {}) {
  const W1 = w + 1,
    H1 = h + 1,
    E = new Uint8Array(W1 * H1),
    V = new Uint8Array(W1 * H1),
    px = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : L[y * w + x]);
  for (let y = 0; y < H1; y++)
    for (let x = 0; x < W1; x++) {
      const a = px(x - 1, y - 1),
        b = px(x, y - 1),
        c = px(x - 1, y),
        d = px(x, y);
      E[y * W1 + x] = (a !== b ? 1 : 0) | (b !== d ? 2 : 0) | (c !== d ? 4 : 0) | (a !== c ? 8 : 0);
    }
  const isN = (c) => {
    const e = E[c];
    if ((e & 1) + ((e >> 1) & 1) + ((e >> 2) & 1) + (e >> 3) > 2) return true;
    const x = c % W1,
      y = (c / W1) | 0;
    return (x === 0 || x === w) && (y === 0 || y === h);
  };
  const nid = new Int32Array(W1 * H1).fill(-1),
    NX = [],
    NY = [],
    AX = [],
    AY = [],
    AC = [];
  const node = (c) => {
    if (nid[c] < 0) {
      nid[c] = NX.length;
      NX.push(c % W1);
      NY.push((c / W1) | 0);
      AX.push(0);
      AY.push(0);
      AC.push(0);
    }
    return nid[c];
  };
  const raw = [],
    buf = [];
  const walk = (c0, d0, closed) => {
    buf.length = 0;
    let c = c0,
      d = d0;
    const x0 = c % W1,
      y0 = (c / W1) | 0;
    let l, r;
    if (d === 1) {
      l = px(x0, y0 - 1);
      r = px(x0, y0);
    } else if (d === 2) {
      l = px(x0, y0);
      r = px(x0 - 1, y0);
    } else if (d === 3) {
      l = px(x0 - 1, y0);
      r = px(x0 - 1, y0 - 1);
    } else {
      l = px(x0 - 1, y0 - 1);
      r = px(x0, y0 - 1);
    }
    buf.push(x0, y0);
    while (true) {
      V[c] |= 1 << d;
      c += DX[d] + DY[d] * W1;
      const back = (d + 2) & 3;
      V[c] |= 1 << back;
      buf.push(c % W1, (c / W1) | 0);
      if (c === c0 || (!closed && isN(c))) break;
      const e = E[c] & ~(1 << back);
      d = e & 1 ? 0 : e & 2 ? 1 : e & 4 ? 2 : 3;
    }
    return { l, r, P: Int32Array.from(buf), a: closed ? -1 : node(c0), b: closed ? -1 : node(c), c: null };
  };
  for (let c = 0; c < E.length; c++)
    if (E[c] && isN(c)) for (let d = 0; d < 4; d++) if ((E[c] >> d) & 1 && !((V[c] >> d) & 1)) raw.push(walk(c, d, false));
  for (let c = 0; c < E.length; c++) if (E[c] && !V[c]) raw.push(walk(c, E[c] & 2 ? 1 : 2, true));
  // 节点微调：取各条弧第一步中点的平均，抹掉节点处的阶梯；贴边的节点不动
  for (const A of raw)
    if (A.a >= 0) {
      const P = A.P,
        n = P.length;
      AX[A.a] += (P[0] + P[2]) / 2;
      AY[A.a] += (P[1] + P[3]) / 2;
      AC[A.a]++;
      AX[A.b] += (P[n - 2] + P[n - 4]) / 2;
      AY[A.b] += (P[n - 1] + P[n - 3]) / 2;
      AC[A.b]++;
    }
  const k = prec / Q,
    IX = new Int32Array(NX.length),
    IY = new Int32Array(NX.length);
  for (let i = 0; i < NX.length; i++) {
    const ed = NX[i] === 0 || NY[i] === 0 || NX[i] === w || NY[i] === h;
    if (!ed && !exact) {
      NX[i] = AX[i] / AC[i];
      NY[i] = AY[i] / AC[i];
    }
    IX[i] = Math.round(NX[i] * k);
    IY[i] = Math.round(NY[i] * k);
  }
  const G = { arcs: raw, X: IX, Y: IY, NX, NY, k, pts: 0 };
  const fit = (A, T) => {
    const R = A.P,
      m = R.length / 2 - 1;
    let S;
    if (A.S) {
      // 已经去过锯齿：直接用（加上几何闭环给的位移）
      const P = moved(A);
      const n = P.length / 2;
      S = A.a < 0 ? fitClosed(P, n, T, Math.max(0.3, areaOf(P))) : fitOpen(P, n, T);
    } else if (exact) {
      S = [];
      const cl = A.a < 0;
      for (let i = cl ? 0 : 1; i < m; i++) {
        const p = i ? i - 1 : m - 1;
        if ((R[i * 2] - R[p * 2]) * (R[i * 2 + 3] - R[i * 2 + 1]) !== (R[i * 2 + 1] - R[p * 2 + 1]) * (R[i * 2 + 2] - R[i * 2]))
          S.push(R[i * 2], R[i * 2 + 1], 1);
      }
    } else if (A.a < 0) {
      const P = new Float64Array(m * 2);
      let ar = 0;
      for (let i = 0; i < m; i++) {
        P[i * 2] = (R[i * 2] + R[i * 2 + 2]) / 2;
        P[i * 2 + 1] = (R[i * 2 + 1] + R[i * 2 + 3]) / 2;
        ar += R[i * 2] * R[i * 2 + 3] - R[i * 2 + 1] * R[i * 2 + 2];
      }
      A.S = destair(P, m, true, Q);
      A.area = Math.abs(ar / 2);
      S = fitClosed(A.S, m, T, A.area);
    } else if (A.l < 0 || A.r < 0)
      S = []; // 图片外框永远是直线
    else {
      const P = new Float64Array(m * 2 + 4),
        n = m + 2;
      P[0] = NX[A.a];
      P[1] = NY[A.a];
      for (let i = 0; i < m; i++) {
        P[i * 2 + 2] = (R[i * 2] + R[i * 2 + 2]) / 2;
        P[i * 2 + 3] = (R[i * 2 + 1] + R[i * 2 + 3]) / 2;
      }
      P[n * 2 - 2] = NX[A.b];
      P[n * 2 - 1] = NY[A.b];
      A.S = destair(P, n, false, Q);
      S = fitOpen(A.S, n, T);
    }
    const c = (A.c = new Int32Array(S.length));
    for (let i = 0; i < S.length; i += 3) {
      c[i] = Math.round(S[i] * k);
      c[i + 1] = Math.round(S[i + 1] * k);
      c[i + 2] = S[i + 2];
    }
  };
  for (const A of raw) fit(A, tol * Q);
  G.refit = (A, s) => fit(A, tol * Q * s);
  return G;
}

const areaOf = (P) => {
  let a = 0;
  for (let i = 0, n = P.length, j = n - 2; i < n; j = i, i += 2) a += P[j] * P[i + 1] - P[j + 1] * P[i];
  return Math.abs(a / 2);
};
/** 每个顶点指向右侧区域的单位法线 */
function normals(S, closed) {
  const n = S.length / 2;
  const N = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const p = i ? i - 1 : closed ? n - 1 : 0;
    const q = i < n - 1 ? i + 1 : closed ? 0 : n - 1;
    const x = S[q * 2] - S[p * 2];
    const y = S[q * 2 + 1] - S[p * 2 + 1];
    const l = Math.hypot(x, y) || 1;
    N[i * 2] = -y / l;
    N[i * 2 + 1] = x / l;
  }
  return N;
}
/** 折线加上位移 d */
export function moved(A) {
  if (!A.d) return A.S;
  const P = Float64Array.from(A.S);
  const N = normals(A.S, A.a < 0);
  for (let i = 0; i < A.d.length; i++) {
    P[i * 2] += N[i * 2] * A.d[i];
    P[i * 2 + 1] += N[i * 2 + 1] * A.d[i];
  }
  return P;
}
/** 沿弧平滑：三遍滑动平均 ≈ 高斯 */
function smooth(a, r, closed) {
  const n = a.length;
  if (r < 1 || n < 3) return a;
  r = Math.min(r, (n - 1) >> 1);
  let src = a;
  for (let pass = 0; pass < 3; pass++) {
    const out = new Float32Array(n);
    const at = (i) => src[closed ? (i + n) % n : i < 0 ? 0 : i >= n ? n - 1 : i];
    let s = 0;
    for (let i = -r; i <= r; i++) s += at(i);
    for (let i = 0; i < n; i++) {
      out[i] = s / (2 * r + 1);
      s += at(i + r + 1) - at(i - r);
    }
    src = out;
  }
  return src;
}

/**
 * 几何闭环：把「画出来的结果」与原图的差，换算成每段边界该往哪边挪多少。
 * 边界挪 δ 像素，就有 δ 的面积从右侧颜色变成左侧颜色；反过来解出 δ，沿边平滑后累加。
 * diff(l, r, x, y, out)：左减右的颜色差（out 有 nc 个通道）；res：原图 − 结果，nc 个通道交错存放
 */
export function nudge(G, diff, res, nc, W, H, Q, { rate = 0.8, soft = 0.8, lam = 200, limit = 0.6 } = {}) {
  const iq = 1 / Q;
  const den = new Float32Array(W * H);
  const D = new Float64Array(nc);
  const each = (A, f) => {
    const closed = A.a < 0;
    const P = moved(A);
    const n = P.length / 2;
    for (let i = 0; i < n; i++) {
      const p = i ? i - 1 : closed ? n - 1 : 0;
      const q = i < n - 1 ? i + 1 : closed ? 0 : n - 1;
      const ds = Math.hypot(P[q * 2] - P[p * 2], P[q * 2 + 1] - P[p * 2 + 1]) * 0.5 * iq;
      const x = Math.max(0, Math.min(W - 1, Math.floor(P[i * 2] * iq)));
      const y = Math.max(0, Math.min(H - 1, Math.floor(P[i * 2 + 1] * iq)));
      f(i, ds, y * W + x, P[i * 2], P[i * 2 + 1]);
    }
    return n;
  };
  const live = G.arcs.filter((A) => A.S && A.l >= 0 && A.r >= 0);
  for (const A of live)
    each(A, (i, ds, j, x, y) => {
      diff(A.l, A.r, x, y, D);
      for (let k = 0; k < nc; k++) den[j] += D[k] * D[k] * ds;
    });
  const nx = new Float64Array(G.NX.length * 5);
  let sum = 0;
  let cnt = 0;
  for (const A of live) {
    const closed = A.a < 0;
    let step = new Float32Array(A.S.length / 2);
    let ww = 0;
    const n = each(A, (i, ds, j, x, y) => {
      diff(A.l, A.r, x, y, D);
      let e = 0;
      for (let k = 0; k < nc; k++) {
        e += D[k] * res[j * nc + k];
        ww += D[k] * D[k];
      }
      step[i] = e / (den[j] + lam);
    });
    step = smooth(step, Math.round(soft * Q), closed);
    A.d ||= new Float32Array(n);
    A.gone = 0;
    const cap = limit * Q;
    for (let i = 0; i < n; i++) {
      const t = Math.max(-cap, Math.min(cap, A.d[i] + rate * step[i] * Q));
      A.gone = Math.max(A.gone, Math.abs(t - A.d[i]));
      sum += Math.abs(t - A.d[i]) * iq;
      cnt++;
      A.d[i] = t;
    }
    // 端点：汇总给节点
    if (!closed) {
      const N = normals(A.S, false);
      const w = ww / n;
      const m = Math.min(n - 1, Q);
      for (const [node, i] of [
        [A.a, m],
        [A.b, n - 1 - m],
      ]) {
        const o = node * 5;
        const a = N[i * 2];
        const b = N[i * 2 + 1];
        const t = rate * step[i] * Q;
        nx[o] += w * a * a;
        nx[o + 1] += w * a * b;
        nx[o + 2] += w * b * b;
        nx[o + 3] += w * a * t;
        nx[o + 4] += w * b * t;
      }
    }
  }
  return { mean: sum / Math.max(1, cnt), nx };
}
/**
 * 几块汇到一点时，多半是一条完整的轮廓，旁边又顶上来一条边。给每个弧端找它的延续：转角小、两侧反差大的一对优先。
 * 返回 link[端] = 接着走的端（-1 没有）；端的编号 = 弧 × 2 + (0 起点 | 1 终点)
 */
export function joints(G, diff, nc, w, h, Q) {
  const { arcs, NX, NY } = G;
  const link = new Int32Array(arcs.length * 2).fill(-1);
  const at = Array.from({ length: NX.length }, () => []);
  const D = new Float64Array(nc);
  const reach = Math.round(Q * 2.5);
  arcs.forEach((A, i) => {
    if (!A.S || A.a < 0 || A.l < 0 || A.r < 0) return;
    const P = moved(A);
    const n = P.length / 2;
    const m = Math.min(n - 1, reach);
    for (const e of [0, 1]) {
      const v = e ? A.b : A.a;
      if (NX[v] <= 0 || NY[v] <= 0 || NX[v] >= w || NY[v] >= h) continue;
      const o = (q) => (e ? n - 1 - q : q) * 2;
      let x = 0;
      let y = 0;
      for (let q = 1; q <= m; q++) {
        x += P[o(q)];
        y += P[o(q) + 1];
      }
      x = x / m - NX[v];
      y = y / m - NY[v];
      const s = Math.hypot(x, y) || 1;
      diff(A.l, A.r, P[o(m >> 1)], P[o(m >> 1) + 1], D);
      let c = 0;
      for (let q = 0; q < nc; q++) c += D[q] * D[q];
      at[v].push([i * 2 + e, x / s, y / s, Math.sqrt(c)]);
    }
  });
  for (const T of at) {
    if (T.length < 2) continue;
    const top = Math.max(...T.map((t) => t[3])) + 1;
    const C = [];
    for (let i = 0; i < T.length; i++)
      for (let j = i + 1; j < T.length; j++) {
        const c = -(T[i][1] * T[j][1] + T[i][2] * T[j][2]);
        if (c > 0.5) C.push([c + (0.8 * Math.min(T[i][3], T[j][3])) / top, T[i][0], T[j][0]]);
      }
    C.sort((a, b) => b[0] - a[0]);
    for (const [, a, b] of C)
      if (link[a] < 0 && link[b] < 0) {
        link[a] = b;
        link[b] = a;
      }
  }
  return link;
}
/** 按 link 把弧串成轮廓：chains = [{seq: 依次经过的弧（用进入的那一端编号）, closed}]，落单的弧不在里面 */
export function string(G, link) {
  const { arcs } = G;
  const done = new Uint8Array(arcs.length);
  G.chains = [];
  G.lone = [];
  arcs.forEach((A, i) => {
    if (done[i] || !A.S) return;
    if (A.a < 0 || (link[i * 2] < 0 && link[i * 2 + 1] < 0)) {
      G.lone.push(A);
      return;
    }
    // 先退到开头（绕回来就是闭合的），再顺着走一遍
    let e = i * 2;
    let closed = false;
    while (link[e] >= 0 && !closed) {
      e = link[e] ^ 1;
      closed = e === i * 2;
    }
    const seq = [];
    for (let c = e; ;) {
      seq.push(c);
      done[c >> 1] = 1;
      c = link[c ^ 1];
      if (c < 0 || c === e) break;
    }
    G.chains.push({ seq, closed });
  });
}
/** 把累计的位移并进折线，并重新去一次锯齿：边界里原图不支持的细碎起伏被磨掉，支持的部分下一轮会补回来。连成一条的弧一起磨，节点处才不会有折角 */
export function settle(G, Q, r = 0, wave = 0) {
  const tidy = r ? (P, n, closed) => fair(P, n, closed, Q, r * Q, wave * Q) : (P, n, closed) => destair(P, n, closed, Q);
  const { arcs, NX, NY, X, Y, k } = G;
  for (const A of G.lone || arcs)
    if (A.S && (A.d || G.lone)) {
      const P = moved(A);
      A.S = tidy(P, P.length / 2, A.a < 0);
      if (A.d) A.d.fill(0);
    }
  if (!G.chains) return;
  const sum = new Float64Array(NX.length * 3);
  for (const { seq, closed } of G.chains) {
    const { P, from } = joined(G, seq, closed);
    const n = P.length / 2;
    const R = tidy(P, n, closed);
    seq.forEach((c, j) => {
      const B = arcs[c >> 1];
      const m = B.S.length / 2;
      const S = new Float64Array(m * 2);
      for (let q = 0; q < m; q++) {
        const o = (c & 1 ? m - 1 - q : q) * 2;
        const u = ((from[j] + q) % n) * 2;
        S[o] = R[u];
        S[o + 1] = R[u + 1];
      }
      B.S = S;
      if (B.d) B.d.fill(0);
      if (j || closed) {
        const v = (c & 1 ? B.b : B.a) * 3;
        sum[v] += R[from[j] * 2];
        sum[v + 1] += R[from[j] * 2 + 1];
        sum[v + 2]++;
      }
    });
  }
  for (let v = 0; v < NX.length; v++)
    if (sum[v * 3 + 2]) {
      NX[v] = sum[v * 3] / sum[v * 3 + 2];
      NY[v] = sum[v * 3 + 1] / sum[v * 3 + 2];
      X[v] = Math.round(NX[v] * k);
      Y[v] = Math.round(NY[v] * k);
    }
  pinEnds(G);
}
/**
 * 整条轮廓一起拟合，再按节点切开分给各条弧：经过节点时切线自然连续，放大才看不到折角。
 * 节点落在拟合出来的曲线上（挪动不超过拟合容差）
 */
export function fitChains(G, tol) {
  const { arcs, X, Y, k } = G;
  for (const { seq, closed } of G.chains) {
    const { P, from } = joined(G, seq, closed);
    const n = P.length / 2;
    const idx = [];
    const S = closed ? fitClosed(P, n, tol, Math.max(0.3, areaOf(P)), idx) : fitOpen(P, n, tol, idx);
    // 控制点 [x, y, 尖角, 折线下标]；开口的两端当尖角
    const C = idx.map((i, j) => [S[j * 3], S[j * 3 + 1], S[j * 3 + 2], i]);
    if (!closed) {
      C.unshift([P[0], P[1], 1, 0]);
      C.push([P[n * 2 - 2], P[n * 2 - 1], 1, n - 1]);
    }
    const m = C.length;
    const joint = (a, b) => (a[2] ? a : b[2] ? b : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0, (a[3] + b[3]) / 2]);
    const next = (j) => (j + 1 < m ? C[j + 1] : closed ? [C[0][0], C[0][1], C[0][2], C[0][3] + n] : null);
    const prev = (j) => (j ? C[j - 1] : closed ? [C[m - 1][0], C[m - 1][1], C[m - 1][2], C[m - 1][3] - n] : null);
    const segs = []; // [起点, 控制点 | null, 终点]
    for (let j = 0; j < m; j++) {
      const q = next(j);
      if (!C[j][2]) segs.push([joint(prev(j), C[j]), C[j], joint(C[j], q)]);
      else if (q && q[2]) segs.push([C[j], null, q]);
    }
    const z = segs.length;
    const on = ([a, c, b], t) => {
      const u = 1 - t;
      return c
        ? [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]
        : [a[0] * u + b[0] * t, a[1] * u + b[1] * t];
    };
    const seg = (s) => segs[((s % z) + z) % z];
    const first = segs[0][0][3];
    // 节点在曲线上的位置：第几段 + 段内参数
    const place = (i) => {
      if (!closed && i <= 0) return 0;
      if (!closed && i >= n - 1) return z;
      const x = P[(i % n) * 2];
      const y = P[(i % n) * 2 + 1];
      let v = i + (first > 0 ? n : 0); // 闭合轮廓的拟合起点不是第 0 个点：换算到拟合的编号，绕过一圈的记在 turn 里
      const turn = closed && v >= first + n ? 1 : 0;
      v -= turn * n;
      let lo = 0;
      let hi = z - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (segs[mid][0][3] <= v) lo = mid;
        else hi = mid - 1;
      }
      let best = 1e9;
      let at = lo;
      for (let s = lo - 1; s <= lo + 1; s++) {
        if (!closed && (s < 0 || s >= z)) continue;
        const g = seg(s);
        const far = (t) => {
          const [a, b] = on(g, t);
          return (a - x) ** 2 + (b - y) ** 2;
        };
        let t = 0;
        let d = 1e9;
        for (let q = 0; q <= 1; q += 0.25) {
          const e = far(q);
          if (e < d) [d, t] = [e, q];
        }
        for (let w = 0.125; w > 0.01; w /= 2)
          for (const q of [t - w, t + w]) {
            const e = q >= 0 && q <= 1 ? far(q) : 1e9;
            if (e < d) [d, t] = [e, q];
          }
        if (d < best) [best, at] = [d, s + t];
      }
      return at + turn * z;
    };
    const cuts = seq.map((_, j) => place(from[j]));
    cuts.push(closed ? cuts[0] + z : z);
    for (let j = 1; j < cuts.length; j++) cuts[j] = Math.max(cuts[j], cuts[j - 1]);
    seq.forEach((e, j) => {
      const A = arcs[e >> 1];
      const p = cuts[j];
      const q = j + 1 === seq.length && closed ? Math.max(p, cuts[0] + z) : cuts[j + 1];
      if (j || closed) {
        const s = Math.floor(p);
        const [x, y] = !closed && s >= z ? on(segs[z - 1], 1) : on(seg(s), p - s);
        const v = e & 1 ? A.b : A.a;
        X[v] = Math.round(x * k);
        Y[v] = Math.round(y * k);
      }
      // 从 p 走到 q：先列出经过的每一段（含首尾的半段），再去掉省略了也看不出来的
      const part = [];
      for (let s = Math.floor(p); s < q; s++) part.push([seg(s), Math.max(0, p - s), Math.min(1, q - s)]);
      const slack = tol * 0.6;
      const trim = (g, h, start) => {
        // 首尾只剩一小截、又和相邻那段接得很顺：并给相邻那段
        const [[a, c, b], t0, t1] = g;
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if ((t1 - t0) * l < tol) return true;
        const J = start ? b : a;
        if (J[2] || !c || !h[0][1] || h[2] - h[1] < 1) return false;
        const w = h[0][1];
        const x = w[0] - J[0];
        const y = w[1] - J[1];
        const d = Math.hypot(x, y) || 1;
        const off = (v) => Math.abs((v[0] - J[0]) * y - (v[1] - J[1]) * x) / d;
        const t = t1 - t0;
        return 0.3 * t * off(start ? h[0][2] : h[0][0]) < slack && t * t * off(start ? a : b) < slack;
      };
      if (part.length > 1 && trim(part[0], part[1], true)) part.shift();
      if (part.length > 1 && trim(part[part.length - 1], part[part.length - 2], false)) part.pop();
      const O = [];
      let last = null; // 上一段的控制点
      part.forEach(([[a, c, b], t0, t1], i) => {
        const u = (1 - t0) * (1 - t1);
        const w = (1 - t0) * t1 + t0 * (1 - t1);
        const v = c && [u * a[0] + w * c[0] + t0 * t1 * b[0], u * a[1] + w * c[1] + t0 * t1 * b[1], 0];
        // 两段之间：尖角照实写出来；光滑的接头由前后两个控制点的中点代表，偏得多了才补一个锚点
        if (i && (a[2] || (last && v && Math.hypot((last[0] + v[0]) / 2 - a[0], (last[1] + v[1]) / 2 - a[1]) > tol * 6))) O.push([a[0], a[1], 1]);
        if (part.length === 1 && v) {
          const [x0, y0] = on([a, c, b], t0);
          const [x1, y1] = on([a, c, b], t1);
          const f = Math.abs((v[0] - x0) * (y1 - y0) - (v[1] - y0) * (x1 - x0));
          const l = Math.hypot(x1 - x0, y1 - y0) + 1e-6;
          if (f / l < slack * 2 && f / l / Math.hypot(v[0] - x0, v[1] - y0) < 0.06) return;
        }
        if (v) O.push(v);
        last = v;
      });
      if (e & 1) O.reverse();
      const o = (A.c = new Int32Array(O.length * 3));
      O.forEach((v, i) => {
        o[i * 3] = Math.round(v[0] * k);
        o[i * 3 + 1] = Math.round(v[1] * k);
        o[i * 3 + 2] = v[2];
      });
    });
  }
}
/** 一条轮廓上各弧首尾相接的折线；from[j] = 第 j 条弧从第几个点开始 */
function joined({ arcs }, seq, closed) {
  const pts = [];
  const from = [];
  for (const c of seq) {
    const P = moved(arcs[c >> 1]);
    const n = P.length / 2;
    from.push(Math.max(0, pts.length / 2 - 1));
    for (let q = pts.length ? 1 : 0; q < n; q++) {
      const o = (c & 1 ? n - 1 - q : q) * 2;
      pts.push(P[o], P[o + 1]);
    }
  }
  if (closed) pts.length -= 2;
  return { P: Float64Array.from(pts), from };
}
/** 弧的两端钉回节点上 */
function pinEnds({ arcs, NX, NY }) {
  for (const A of arcs)
    if (A.S && A.a >= 0) {
      const n = A.S.length;
      A.S[0] = NX[A.a];
      A.S[1] = NY[A.a];
      A.S[n - 2] = NX[A.b];
      A.S[n - 1] = NY[A.b];
      if (A.d) A.d[0] = A.d[n / 2 - 1] = 0;
    }
}
/** 节点跟着各条弧的端点走 */
export function moveNodes(G, nx, w, h, { cap = 0.5, lam = 200 } = {}) {
  const { NX, NY, X, Y, k } = G;
  for (let i = 0; i < NX.length; i++) {
    if (NX[i] <= 0 || NY[i] <= 0 || NX[i] >= w || NY[i] >= h) continue;
    const o = i * 5;
    const a = nx[o] + lam;
    const b = nx[o + 1];
    const c = nx[o + 2] + lam;
    const D = a * c - b * b;
    if (!(D > 1e-9)) continue;
    let x = (c * nx[o + 3] - b * nx[o + 4]) / D;
    let y = (a * nx[o + 4] - b * nx[o + 3]) / D;
    const l = Math.hypot(x, y);
    if (l > cap) {
      x *= cap / l;
      y *= cap / l;
    }
    NX[i] += x;
    NY[i] += y;
    X[i] = Math.round(NX[i] * k);
    Y[i] = Math.round(NY[i] * k);
  }
  pinEnds(G);
}

/** 弧 → 折线（子像素坐标），与播放器画的曲线一致 */
function flatten(A, X, Y, k) {
  const c = A.c,
    m = c.length / 3,
    o = [],
    open = A.a >= 0,
    P = [];
  if (open) P.push([X[A.a], Y[A.a], 1]);
  for (let i = 0; i < m; i++) P.push([c[i * 3], c[i * 3 + 1], c[i * 3 + 2]]);
  if (open) P.push([X[A.b], Y[A.b], 1]);
  const n = P.length,
    q = (ax, ay, bx, by, cx, cy) => {
      const d = Math.abs(ax - 2 * bx + cx) + Math.abs(ay - 2 * by + cy),
        s = d < 1.5 ? 2 : d < 6 ? 3 : d < 24 ? 5 : 8;
      for (let i = 1; i <= s; i++) {
        const t = i / s,
          u = 1 - t;
        o.push((u * u * ax + 2 * u * t * bx + t * t * cx) * k, (u * u * ay + 2 * u * t * by + t * t * cy) * k);
      }
    };
  let s = 0;
  if (!open) {
    while (s < n && !P[s][2]) s++;
    if (s === n) {
      let a = P[n - 1],
        b = P[0],
        mx = (a[0] + b[0]) / 2,
        my = (a[1] + b[1]) / 2;
      o.push(mx * k, my * k);
      for (let i = 0; i < n; i++) {
        const p = P[i],
          r = P[(i + 1) % n],
          ex = (p[0] + r[0]) / 2,
          ey = (p[1] + r[1]) / 2;
        q(mx, my, p[0], p[1], ex, ey);
        mx = ex;
        my = ey;
      }
      return o;
    }
  }
  let [cx, cy] = P[s];
  o.push(cx * k, cy * k);
  const e = open ? n - 1 : n;
  for (let j = 1; j <= e; j++) {
    const p = P[(s + j) % n],
      b = P[(s + j - 1 + n) % n];
    if (p[2]) {
      if (b[2]) o.push(p[0] * k, p[1] * k);
      cx = p[0];
      cy = p[1];
    } else {
      const r = P[(s + j + 1) % n],
        ex = r[2] ? r[0] : (p[0] + r[0]) / 2,
        ey = r[2] ? r[1] : (p[1] + r[1]) / 2;
      q(cx, cy, p[0], p[1], ex, ey);
      cx = ex;
      cy = ey;
    }
  }
  return o;
}
/** 用扫描线把弧重新栅格化成标签图；左右标签对不上的地方就是相邻曲线互相穿插，把涉事的弧标记出来 */
export function raster(G, w, h, Q, prec) {
  const k = Q / prec,
    A = G.arcs,
    n = A.length,
    rows = new Int32Array(h + 1),
    F = new Array(n),
    eps = 0.5 + 1 / 1024;
  for (let i = 0; i < n; i++) {
    const f = (F[i] = Float64Array.from(flatten(A[i], G.X, G.Y, k)));
    for (let j = 2; j < f.length; j += 2) {
      const a = f[j - 1],
        b = f[j + 1];
      let p = Math.ceil(Math.min(a, b) - eps),
        q = Math.ceil(Math.max(a, b) - eps);
      if (p < 0) p = 0;
      if (q > h) q = h;
      for (let y = p; y < q; y++) rows[y + 1]++;
    }
  }
  for (let y = 0; y < h; y++) rows[y + 1] += rows[y];
  const N = rows[h],
    XS = new Float32Array(N),
    ID = new Int32Array(N),
    pos = rows.slice(0, h);
  for (let i = 0; i < n; i++) {
    const f = F[i];
    for (let j = 2; j < f.length; j += 2) {
      const x0 = f[j - 2],
        a = f[j - 1],
        x1 = f[j],
        b = f[j + 1],
        down = b > a ? 1 : 0;
      let p = Math.ceil(Math.min(a, b) - eps),
        q = Math.ceil(Math.max(a, b) - eps);
      if (p < 0) p = 0;
      if (q > h) q = h;
      const s = (x1 - x0) / (b - a);
      for (let y = p; y < q; y++) {
        const z = pos[y]++;
        XS[z] = x0 + (y + eps - a) * s;
        ID[z] = i * 2 + down;
      }
    }
  }
  const L = new Int32Array(w * h),
    bad = new Set();
  let miss = 0,
    key = new Float64Array(1024);
  for (let y = 0; y < h; y++) {
    const s = rows[y],
      m = rows[y + 1] - s;
    if (key.length < m) key = new Float64Array(m * 2);
    const K = key.subarray(0, m);
    for (let i = 0; i < m; i++) K[i] = Math.round((XS[s + i] + 4) * 65536) * 4096 + i;
    K.sort();
    const id = new Array(m),
      xs = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      const q = K[i] % 4096;
      id[i] = ID[s + q];
      xs[i] = XS[s + q];
    }
    let cur = -1,
      px = 0;
    const from = (i) => {
        const a = A[id[i] >> 1];
        return id[i] & 1 ? a.r : a.l;
      },
      to = (i) => {
        const a = A[id[i] >> 1];
        return id[i] & 1 ? a.l : a.r;
      };
    for (let i = 0; i < m; i++) {
      if (from(i) !== cur) {
        if (i + 1 < m && xs[i + 1] - xs[i] < 0.02 && from(i + 1) === cur) {
          const t = id[i];
          id[i] = id[i + 1];
          id[i + 1] = t;
        } else {
          miss++;
          bad.add(id[i] >> 1);
          if (i) bad.add(id[i - 1] >> 1);
          if (i + 1 < m) bad.add(id[i + 1] >> 1);
        }
      }
      let e = Math.ceil(xs[i] - 0.5);
      if (e < 0) e = 0;
      if (e > w) e = w;
      if (cur >= 0) for (let x = px; x < e; x++) L[y * w + x] = cur;
      else for (let x = px; x < e; x++) L[y * w + x] = Math.max(0, to(i));
      if (e > px) px = e;
      cur = to(i);
    }
    for (let x = px; x < w; x++) L[y * w + x] = x ? L[y * w + x - 1] : 0;
  }
  return { L, bad, miss };
}

/** 弧 → 每块的闭环。loops[r] = [[x,y,t]…]，t：1=曲线经过的锚点/尖角，0=光滑控制点 */
export function loops(G, k) {
  const cnt = new Int32Array(k + 1),
    { arcs: A, X, Y } = G;
  for (const a of A) {
    if (a.l >= 0) cnt[a.l + 1]++;
    if (a.r >= 0) cnt[a.r + 1]++;
  }
  for (let i = 0; i < k; i++) cnt[i + 1] += cnt[i];
  const pos = cnt.slice(),
    it = new Int32Array(cnt[k]);
  A.forEach((a, i) => {
    if (a.l >= 0) it[pos[a.l]++] = i * 2;
    if (a.r >= 0) it[pos[a.r]++] = i * 2 + 1;
  });
  const out = new Array(k),
    add = (o, a, rev) => {
      const c = a.c;
      if (rev) for (let i = c.length - 3; i >= 0; i -= 3) o.push(c[i], c[i + 1], c[i + 2]);
      else for (let i = 0; i < c.length; i++) o.push(c[i]);
    };
  for (let r = 0; r < k; r++) {
    const s = cnt[r],
      e = cnt[r + 1],
      ls = [],
      from = new Map(),
      used = new Uint8Array(e - s);
    for (let i = s; i < e; i++) {
      const a = A[it[i] >> 1],
        rev = it[i] & 1;
      if (a.a < 0) {
        const o = [];
        add(o, a, rev);
        used[i - s] = 1;
        ls.push(o);
        continue;
      }
      const n = rev ? a.b : a.a;
      const q = from.get(n);
      if (q) q.push(i);
      else from.set(n, [i]);
    }
    for (let i = s; i < e; i++) {
      if (used[i - s]) continue;
      const o = [],
        a0 = A[it[i] >> 1],
        st = it[i] & 1 ? a0.b : a0.a;
      let j = i;
      while (true) {
        used[j - s] = 1;
        const a = A[it[j] >> 1],
          rev = it[j] & 1,
          n0 = rev ? a.b : a.a,
          n1 = rev ? a.a : a.b;
        o.push(X[n0], Y[n0], 1);
        add(o, a, rev);
        if (n1 === st) break;
        const q = from.get(n1);
        j = -1;
        if (q)
          for (const z of q)
            if (!used[z - s]) {
              j = z;
              break;
            }
        if (j < 0) break;
      }
      ls.push(o);
    }
    out[r] = ls;
  }
  return out;
}

export class Bytes {
  constructor(n = 1 << 16) {
    this.b = new Uint8Array(n);
    this.n = 0;
  }
  u8(v) {
    if (this.n === this.b.length) {
      const t = new Uint8Array(this.n * 2);
      t.set(this.b);
      this.b = t;
    }
    this.b[this.n++] = v;
  }
  vu(v) {
    while (v > 127) {
      this.u8((v & 127) | 128);
      v >>>= 7;
    }
    this.u8(v);
  }
  vi(v) {
    this.vu(v < 0 ? -v * 2 - 1 : v * 2);
  }
  done() {
    return this.b.subarray(0, this.n);
  }
}

/** 编码。色彩：flat [r,g,b] 或 grad {ang(0..255 → 0..π), c0, c1}（两端色在该块沿轴投影的最小/最大处） */
export function encode(LP, colour, meta) {
  const S = { n: new Bytes(), t: new Bytes(), x: new Bytes(), y: new Bytes(), f: new Bytes(), c: new Bytes(), g: new Bytes(), a: new Bytes() };
  let bx = 0,
    by = 0,
    tb = 0,
    tn = 0,
    pc = [0, 0, 0],
    K = 0,
    NP = 0,
    NG = 0;
  LP.forEach((ls, r) => {
    const C = colour(r);
    if (!C || !ls.length) return;
    K++;
    S.n.vu(ls.length);
    let first = 1;
    for (const o of ls) {
      const m = o.length / 3;
      S.n.vu(m);
      NP += m;
      let X = bx,
        Y = by;
      for (let i = 0; i < o.length; i += 3) {
        S.x.vi(o[i] - X);
        S.y.vi(o[i + 1] - Y);
        X = o[i];
        Y = o[i + 1];
        if (i === 0 && first) {
          bx = X;
          by = Y;
          first = 0;
        }
        tb |= o[i + 2] << tn;
        if (++tn === 8) {
          S.t.u8(tb);
          tb = tn = 0;
        }
      }
    }
    if (meta.a) S.a.u8(C.a ?? 255);
    const a = C.c0;
    S.f.u8(C.c1 ? 1 : 0);
    for (let c = 0; c < 3; c++) {
      S.c.u8((a[c] - pc[c]) & 255);
      pc[c] = a[c];
    }
    if (C.c1) {
      NG++;
      S.g.u8(C.ang);
      for (let c = 0; c < 3; c++) S.g.u8((C.c1[c] - a[c]) & 255);
    }
  });
  if (tn) S.t.u8(tb);
  const ks = ['n', 't', 'x', 'y', 'f', 'c', 'g', 'a'],
    hd = Buffer.from(JSON.stringify({ ...meta, k: K, s: ks.map((q) => S[q].n) })),
    len = Buffer.alloc(4);
  len.writeUInt32LE(hd.length);
  return { buf: Buffer.concat([len, hd, ...ks.map((q) => Buffer.from(S[q].done()))]), regions: K, points: NP, grads: NG };
}

/**
 * 细线收紧：一像素上下的线在原图里被抗锯齿冲淡了，分块时得到的是「又宽又浅」的一条。
 * 对每条细长的块试着「加深 t、同时收窄到总量不变」，看残差支持多大的 t，就改多少。
 * 线的颜色对了，几何闭环才不用靠粗细起伏去凑明暗（放大后的串珠就是这么来的）
 */
export function slim(G, k, M, diff, err, nc, W, H, Q, { wide = 3, max = 0.8, rate = 0.8 } = {}) {
  const iq = 1 / Q;
  const D = new Float64Array(nc);
  // 每条弧的当前折线（原图像素）；图片外框上的弧没有曲线，用原始折线
  const line = G.arcs.map((A) => {
    const P = A.S ? moved(A) : A.P;
    const o = new Float32Array(P.length);
    for (let i = 0; i < P.length; i++) o[i] = P[i] * iq;
    return o;
  });
  const area = new Float64Array(k);
  const per = new Float64Array(k);
  const K = new Float64Array(k * nc);
  const edge = Array.from({ length: k }, () => []);
  const each = (i, f) => {
    const P = line[i];
    const n = P.length / 2;
    const closed = G.arcs[i].a < 0 && G.arcs[i].S;
    for (let j = 0; j < (closed ? n : n - 1); j++) {
      const q = j + 1 === n ? 0 : j + 1;
      f(P[j * 2], P[j * 2 + 1], P[q * 2], P[q * 2 + 1]);
    }
  };
  G.arcs.forEach((A, i) => {
    let a = 0;
    const inner = A.l >= 0 && A.r >= 0;
    each(i, (x0, y0, x1, y1) => {
      a += ((x0 + x1) / 2) * (y1 - y0);
      if (!inner) return;
      const ds = Math.hypot(x1 - x0, y1 - y0);
      diff(A.l, A.r, ((x0 + x1) / 2) * Q, ((y0 + y1) / 2) * Q, D);
      per[A.l] += ds;
      per[A.r] += ds;
      for (let c = 0; c < nc; c++) {
        K[A.l * nc + c] += D[c] * ds;
        K[A.r * nc + c] -= D[c] * ds;
      }
    });
    if (A.l >= 0) {
      area[A.l] -= a; // 往下走时左块在东边
      edge[A.l].push(i);
    }
    if (A.r >= 0) {
      area[A.r] += a;
      edge[A.r].push(i);
    }
  });
  const half = new Float64Array(k); // 半宽（原图像素），0 = 不是细线
  const t = new Float64Array(k);
  let buf = new Float32Array(4096);
  let F = new Float32Array(4096 * nc);
  let done = 0;
  for (let r = 0; r < k; r++) {
    if (!per[r] || area[r] < 2) continue;
    const wd = (2 * area[r]) / per[r];
    if (wd > wide) continue;
    let c2 = 0;
    for (let c = 0; c < nc; c++) {
      K[r * nc + c] /= per[r];
      c2 += K[r * nc + c] ** 2;
    }
    if (c2 < 150) continue;
    half[r] = wd / 2;
    const Kr = K.subarray(r * nc, r * nc + nc);
    // 精确覆盖率：有符号面积累加，再沿行求前缀和
    let bx0 = 1e9;
    let by0 = 1e9;
    let bx1 = -1;
    let by1 = -1;
    for (const i of edge[r]) {
      const P = line[i];
      for (let j = 0; j < P.length; j += 2) {
        if (P[j] < bx0) bx0 = P[j];
        if (P[j] > bx1) bx1 = P[j];
        if (P[j + 1] < by0) by0 = P[j + 1];
        if (P[j + 1] > by1) by1 = P[j + 1];
      }
    }
    bx0 = Math.max(0, Math.floor(bx0));
    by0 = Math.max(0, Math.floor(by0));
    const bw = Math.min(W, Math.floor(bx1) + 1) - bx0;
    const bh = Math.min(H, Math.floor(by1) + 1) - by0;
    const n = (bw + 2) * bh;
    if (n > buf.length) {
      buf = new Float32Array(n * 2);
      F = new Float32Array(n * 2 * nc);
    }
    buf.fill(0, 0, n);
    F.fill(0, 0, n * nc);
    const bs = bw + 2;
    for (const i of edge[r]) {
      const A = G.arcs[i];
      const inner = A.l >= 0 && A.r >= 0;
      const s = A.l === r ? 1 : -1;
      each(i, (x0, y0, x1, y1) => {
        const ds = Math.hypot(x1 - x0, y1 - y0);
        const m = Math.max(1, Math.ceil(ds * 3)); // 切成不到半像素的小段，逐段落格
        const ax = (x1 - x0) / m;
        const ay = (y1 - y0) / m;
        if (inner) diff(A.l, A.r, ((x0 + x1) / 2) * Q, ((y0 + y1) / 2) * Q, D);
        for (let q = 0; q < m; q++) {
          const x = x0 + ax * (q + 0.5) - bx0;
          const y = Math.max(0, Math.min(bh - 1, Math.floor(y0 + ay * (q + 0.5) - by0)));
          const xi = Math.max(0, Math.min(bw - 1, Math.floor(x)));
          const o = y * bs + xi;
          const u = Math.max(0, Math.min(1, x - xi));
          buf[o] += s * ay * (1 - u);
          buf[o + 1] += s * ay * u;
          if (inner) for (let c = 0; c < nc; c++) F[o * nc + c] -= s * (ds / m) * half[r] * D[c];
        }
      });
    }
    let num = 0;
    let den = 0;
    for (let y = 0; y < bh; y++) {
      let run = 0;
      for (let x = 0; x < bw; x++) {
        const o = y * bs + x;
        run += buf[o];
        const j = ((y + by0) * W + x + bx0) * nc;
        for (let c = 0; c < nc; c++) {
          const f = run * Kr[c] + F[o * nc + c];
          num += f * err[j + c];
          den += f * f;
        }
      }
    }
    let v = Math.max(-0.25, Math.min(max, (rate * num) / (den + 1e-6)));
    // 颜色不许冲出 0–255
    for (let c = 0; c < 3; c++) {
      const now = M[r * 11 + 2 + c];
      const d = Kr[c] * v;
      if (now + d < -2) v *= Math.max(0, (now + 2) / -d);
      else if (now + d > 257) v *= Math.max(0, (257 - now) / d);
    }
    if (Math.abs(v) < 0.02) continue;
    t[r] = v;
    done++;
  }
  for (const A of G.arcs) {
    if (!A.S || A.l < 0 || A.r < 0) continue;
    const a = t[A.l] ? (half[A.l] * t[A.l]) / (1 + t[A.l]) : 0;
    const b = t[A.r] ? (half[A.r] * t[A.r]) / (1 + t[A.r]) : 0;
    if (!a && !b) continue;
    A.d ||= new Float32Array(A.S.length / 2);
    for (let i = 0; i < A.d.length; i++) A.d[i] += (b - a) * Q; // 法线指向右侧：左块收窄往左退，右块收窄往右退
  }
  for (let r = 0; r < k; r++) if (t[r]) for (let c = 0; c < 3; c++) M[r * 11 + 2 + c] += t[r] * K[r * nc + c];
  return done;
}
