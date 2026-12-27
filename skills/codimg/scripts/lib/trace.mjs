// 描稿核心：像素 → 平面分区（每块一个平涂色或线性渐变）→ 共享边界的矢量弧线
// 思路：放大 → 梯度分水岭得到极碎的初始分块 → 按「误差增量 / 公共边长」由小到大合并（Mumford-Shah）
//      → 以「渲染回 1 倍后要等于原图」为目标，反复微调边界与颜色 → 抽取弧线
export const now = () => performance.now();

/** Catmull-Rom 放大 Q 倍；结果夹在相邻 2×2 像素范围内，硬边不会出现振铃白边 */
export function upsample(src, W, H, Q) {
  const w = W * Q,
    h = H * Q,
    out = new Float32Array(w * h);
  if (Q === 1) {
    out.set(src);
    return out;
  }
  const wt = [],
    id = [];
  for (let q = 0; q < Q; q++) {
    const f = (q + 0.5) / Q - 0.5,
      i = Math.floor(f),
      t = f - i;
    id.push(i);
    wt.push([
      0.5 * (-t + 2 * t * t - t * t * t),
      0.5 * (2 - 5 * t * t + 3 * t * t * t),
      0.5 * (t + 4 * t * t - 3 * t * t * t),
      0.5 * (-t * t + t * t * t),
    ]);
  }
  const cx = (v) => (v < 0 ? 0 : v >= W ? W - 1 : v),
    cy = (v) => (v < 0 ? 0 : v >= H ? H - 1 : v),
    tmp = new Float32Array(w * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      for (let q = 0; q < Q; q++) {
        const i = x + id[q],
          o = y * W,
          c = wt[q];
        tmp[y * w + x * Q + q] = src[o + cx(i - 1)] * c[0] + src[o + cx(i)] * c[1] + src[o + cx(i + 1)] * c[2] + src[o + cx(i + 2)] * c[3];
      }
  for (let y = 0; y < H; y++)
    for (let q = 0; q < Q; q++) {
      const i = y + id[q],
        a = cy(i - 1) * w,
        b = cy(i) * w,
        c = cy(i + 1) * w,
        d = cy(i + 2) * w,
        k = wt[q],
        o = (y * Q + q) * w,
        r0 = cy(i) * W,
        r1 = cy(i + 1) * W;
      for (let x = 0; x < W; x++)
        for (let p = 0; p < Q; p++) {
          const X = x * Q + p,
            j = x + id[p],
            x0 = cx(j),
            x1 = cx(j + 1),
            v = tmp[a + X] * k[0] + tmp[b + X] * k[1] + tmp[c + X] * k[2] + tmp[d + X] * k[3];
          const A = src[r0 + x0],
            B = src[r0 + x1],
            C = src[r1 + x0],
            D = src[r1 + x1],
            lo = Math.min(A, B, C, D),
            hi = Math.max(A, B, C, D);
          out[o + X] = v < lo ? lo : v > hi ? hi : v;
        }
    }
  return out;
}
/** 分离卷积（边缘夹取） */
export function blur(src, w, h, s) {
  const r = Math.max(1, Math.ceil(s * 2.6)),
    k = [];
  let t = 0;
  for (let i = -r; i <= r; i++) {
    const g = Math.exp((-i * i) / (2 * s * s));
    k.push(g);
    t += g;
  }
  for (let i = 0; i < k.length; i++) k[i] /= t;
  const a = new Float32Array(w * h),
    o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const b = y * w;
    for (let x = 0; x < w; x++) {
      let v = 0;
      if (x >= r && x < w - r) for (let i = -r; i <= r; i++) v += src[b + x + i] * k[i + r];
      else
        for (let i = -r; i <= r; i++) {
          const X = x + i;
          v += src[b + (X < 0 ? 0 : X >= w ? w - 1 : X)] * k[i + r];
        }
      a[b + x] = v;
    }
  }
  for (let y = 0; y < h; y++)
    for (let i = -r; i <= r; i++) {
      const Y = y + i,
        b = (Y < 0 ? 0 : Y >= h ? h - 1 : Y) * w,
        c = k[i + r],
        d = y * w;
      for (let x = 0; x < w; x++) o[d + x] += a[b + x] * c;
    }
  return o;
}
const LIN = new Float32Array(4097).map((_, i) => {
  const v = i / 4096;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
});
/** sRGB(0..255) → OKLab×100，再把暗部拉开：深色里的细节人眼看得见，数值差却很小 */
export function toFeat(R, G, B) {
  const n = R.length,
    L = new Float32Array(n),
    A = new Float32Array(n),
    C = new Float32Array(n);
  const f = (v) => LIN[Math.max(0, Math.min(4096, (v * 16.0627 + 0.5) | 0))];
  for (let i = 0; i < n; i++) {
    const r = f(R[i]),
      g = f(G[i]),
      b = f(B[i]);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b),
      m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b),
      s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    L[i] = 100 * (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s);
    A[i] = 100 * (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s);
    C[i] = 100 * (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s);
  }
  return [L, A, C];
}
/** 噪声估计（亮度，0..255 尺度）：分块取拉普拉斯绝对值中位数，再取偏低的分位。毛发、草地之类的真实纹理不会被当成噪声 */
export function noiseLevel(Y, W, H) {
  const B = 24,
    out = [],
    v = [];
  for (let by = 1; by + 8 < H; by += B)
    for (let bx = 1; bx + 8 < W; bx += B) {
      v.length = 0;
      for (let y = by; y < Math.min(H - 1, by + B); y++)
        for (let x = bx + (y & 1); x < Math.min(W - 1, bx + B); x += 2) {
          const i = y * W + x;
          v.push(Math.abs(Y[i - W - 1] + Y[i - W + 1] + Y[i + W - 1] + Y[i + W + 1] - 2 * (Y[i - W] + Y[i + W] + Y[i - 1] + Y[i + 1]) + 4 * Y[i]));
        }
      v.sort((a, b) => a - b);
      const m = v[v.length >> 1] / 0.6745 / 6;
      if (m > 0.02) out.push(m);
    }
  if (!out.length) return 0;
  out.sort((a, b) => a - b);
  return out[Math.floor(out.length * 0.3)];
}
/** 3×3 双边：只抹掉压缩噪点，不动线条 */
export function denoise(ch, W, H, sig) {
  const [R, G, B] = ch,
    o = ch.map((c) => new Float32Array(c.length)),
    rs = 2 * (sig * 2.4) ** 2 + 1e-6;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x,
        r = R[i],
        g = G[i],
        b = B[i];
      let a = 0,
        c = 0,
        d = 0,
        w = 0;
      for (let v = -1; v <= 1; v++)
        for (let u = -1; u <= 1; u++) {
          const X = x + u,
            Y = y + v;
          if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
          const j = Y * W + X,
            p = R[j] - r,
            q = G[j] - g,
            s = B[j] - b,
            k = Math.exp(-(p * p + q * q + s * s) / rs) * (u && v ? 0.5 : u || v ? 0.75 : 1);
          w += k;
          a += R[j] * k;
          c += G[j] * k;
          d += B[j] * k;
        }
      o[0][i] = a / w;
      o[1][i] = c / w;
      o[2][i] = d / w;
    }
  return o;
}

/** 收边：把抗锯齿留下的 1~2 像素过渡带收成一条锐边，并沿线条方向理顺（相干增强冲击滤波）。
 *  只处理「窄」过渡；真正的虚焦、光晕（过渡宽）不动。亮度决定取哪边，颜色整体跟随，不会串色 */
export function crisp(U, Lc, W, H, Q, { iters = Q, lo = 0.2, hi = 0.42, flow = 1 } = {}) {
  const qs = Q / 3,
    PAD = Math.ceil(2.4 * qs) + 2,
    w = W * Q,
    h = H * Q,
    n = W * H,
    G = blur(Lc, W, H, 0.55),
    xx = new Float32Array(n),
    xy = new Float32Array(n),
    yy = new Float32Array(n),
    sharp = new Float32Array(n);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x,
        l = x ? i - 1 : i,
        r = x < W - 1 ? i + 1 : i,
        u = y ? i - W : i,
        d = y < H - 1 ? i + W : i,
        gx = (G[r] - G[l]) / 2,
        gy = (G[d] - G[u]) / 2;
      xx[i] = gx * gx;
      xy[i] = gx * gy;
      yy[i] = gy * gy;
      let a = 1e9,
        b = -1e9;
      for (let v = -2; v <= 2; v++) {
        const Y = y + v;
        if (Y < 0 || Y >= H) continue;
        for (let u = -2; u <= 2; u++) {
          const X = x + u;
          if (X < 0 || X >= W) continue;
          const t = Lc[Y * W + X];
          if (t < a) a = t;
          if (t > b) b = t;
        }
      }
      const m = Math.max(Math.abs(Lc[r] - Lc[i]), Math.abs(Lc[i] - Lc[l]), Math.abs(Lc[d] - Lc[i]), Math.abs(Lc[i] - Lc[u]));
      let k = b - a > 0.8 ? (m / (b - a) - lo) / (hi - lo) : 0;
      sharp[i] = k < 0 ? 0 : k > 1 ? 1 : k;
    }
  const a = blur(xx, W, H, 1),
    b = blur(xy, W, H, 1),
    c = blur(yy, W, H, 1),
    sw = blur(sharp, W, H, 0.8),
    D = new Float32Array(n),
    E = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    D[i] = a[i] - c[i];
    E[i] = 2 * b[i];
  }
  // 方向场放大（倍角表示，双线性）
  const nx = new Float32Array(w * h),
    ny = new Float32Array(w * h),
    wt = new Float32Array(w * h),
    coh = new Float32Array(w * h),
    S2 = new Float32Array(n);
  for (let i = 0; i < n; i++) S2[i] = a[i] + c[i] + 0.05;
  for (let y = 0, o = 0; y < h; y++) {
    const fy = Math.max(0, Math.min(H - 1.001, (y + 0.5) / Q - 0.5)),
      y0 = fy | 0,
      ty = fy - y0,
      r = y0 * W,
      s = H > 1 ? r + W : r;
    for (let x = 0; x < w; x++, o++) {
      const fx = Math.max(0, Math.min(W - 1.001, (x + 0.5) / Q - 0.5)),
        x0 = fx | 0,
        tx = fx - x0,
        k0 = (1 - tx) * (1 - ty),
        k1 = tx * (1 - ty),
        k2 = (1 - tx) * ty,
        k3 = tx * ty,
        p = r + x0,
        q = s + x0;
      const v = sw[p] * k0 + sw[p + 1] * k1 + sw[q] * k2 + sw[q + 1] * k3;
      if (v < 0.08) continue;
      const d = D[p] * k0 + D[p + 1] * k1 + D[q] * k2 + D[q + 1] * k3,
        e = E[p] * k0 + E[p + 1] * k1 + E[q] * k2 + E[q + 1] * k3,
        th = 0.5 * Math.atan2(e, d),
        co = Math.sqrt(d * d + e * e) / (S2[p] * k0 + S2[p + 1] * k1 + S2[q] * k2 + S2[q + 1] * k3);
      wt[o] = Math.min(1, v * 1.6);
      coh[o] = co < 0.45 ? 0 : co > 0.85 ? 1 : (co - 0.45) / 0.4;
      nx[o] = Math.cos(th);
      ny[o] = Math.sin(th);
    }
  }
  let C = U.map((c) => c.slice()),
    O = U.map((c) => c.slice());
  if (flow)
    for (let p = 0; p < 2; p++) {
      // 先沿线条方向做一次长一点的平滑：斜细线放大后会「串珠」，这里把它理成连续的线
      for (let y = PAD; y < h - PAD; y++)
        for (let x = PAD, i = y * w + PAD; x < w - PAD; x++, i++) {
          const k = wt[i] * coh[i] * flow;
          if (k < 0.05) continue;
          const ex = -ny[i],
            ey = nx[i];
          let s0 = 0,
            s1 = 0,
            s2 = 0;
          for (let q = 0; q < 4; q++) {
            const t = (q === 0 ? 1.1 : q === 1 ? -1.1 : q === 2 ? 2.4 : -2.4) * qs,
              g = q < 2 ? 0.3 : 0.2,
              X = x + ex * t,
              Y = y + ey * t,
              X0 = X | 0,
              Y0 = Y | 0,
              tx = X - X0,
              ty = Y - Y0,
              j = Y0 * w + X0,
              a0 = (1 - tx) * (1 - ty) * g,
              a1 = tx * (1 - ty) * g,
              a2 = (1 - tx) * ty * g,
              a3 = tx * ty * g;
            s0 += C[0][j] * a0 + C[0][j + 1] * a1 + C[0][j + w] * a2 + C[0][j + w + 1] * a3;
            s1 += C[1][j] * a0 + C[1][j + 1] * a1 + C[1][j + w] * a2 + C[1][j + w + 1] * a3;
            s2 += C[2][j] * a0 + C[2][j + 1] * a1 + C[2][j + w] * a2 + C[2][j + w + 1] * a3;
          }
          const z = k * 0.8;
          O[0][i] = C[0][i] * (1 - z) + s0 * z;
          O[1][i] = C[1][i] * (1 - z) + s1 * z;
          O[2][i] = C[2][i] * (1 - z) + s2 * z;
        }
      for (let c = 0; c < 3; c++) C[c].set(O[c]);
    }
  const V = new Float32Array(w * h);
  for (let it = 0; it < iters; it++) {
    const [r, g, b] = C;
    for (let i = 0; i < V.length; i++) V[i] = 0.3 * r[i] + 0.59 * g[i] + 0.11 * b[i];
    for (let y = 2; y < h - 2; y++)
      for (let x = 2, i = y * w + 2; x < w - 2; x++, i++) {
        const k = wt[i];
        if (!k) continue;
        const ex = nx[i],
          ey = ny[i];
        let X = x + ex,
          Y = y + ey,
          X0 = X | 0,
          Y0 = Y | 0,
          tx = X - X0,
          ty = Y - Y0,
          j = Y0 * w + X0;
        const jp = j,
          txp = tx,
          typ = ty,
          vp = (V[j] * (1 - tx) + V[j + 1] * tx) * (1 - ty) + (V[j + w] * (1 - tx) + V[j + w + 1] * tx) * ty;
        X = x - ex;
        Y = y - ey;
        X0 = X | 0;
        Y0 = Y | 0;
        tx = X - X0;
        ty = Y - Y0;
        j = Y0 * w + X0;
        const vm = (V[j] * (1 - tx) + V[j + 1] * tx) * (1 - ty) + (V[j + w] * (1 - tx) + V[j + w + 1] * tx) * ty,
          v = V[i],
          dd = vp + vm - 2 * v;
        if (Math.abs(vp - vm) < 0.6 && Math.abs(dd) < 0.4) continue;
        let mode = 0;
        if (dd > 0) mode = vp < vm ? 1 : -1;
        else if (dd < 0) mode = vp > vm ? 1 : -1;
        if (dd > 0 ? Math.min(vp, vm) >= v : Math.max(vp, vm) <= v) mode = 0;
        if (!mode) continue;
        if (mode > 0) {
          j = jp;
          tx = txp;
          ty = typ;
        }
        const k0 = (1 - tx) * (1 - ty) * k,
          k1 = tx * (1 - ty) * k,
          k2 = (1 - tx) * ty * k,
          k3 = tx * ty * k,
          z = 1 - k;
        for (let c = 0; c < 3; c++) {
          const A = C[c];
          O[c][i] = A[i] * z + A[j] * k0 + A[j + 1] * k1 + A[j + w] * k2 + A[j + w + 1] * k3;
        }
      }
    // 沿线条方向抹平像素台阶
    if (flow) {
      for (let y = 2; y < h - 2; y++)
        for (let x = 2, i = y * w + 2; x < w - 2; x++, i++) {
          const k = wt[i] * 0.5 * flow;
          if (!k) {
            C[0][i] = O[0][i];
            C[1][i] = O[1][i];
            C[2][i] = O[2][i];
            continue;
          }
          const ex = -ny[i],
            ey = nx[i];
          let X = x + ex,
            Y = y + ey,
            X0 = X | 0,
            Y0 = Y | 0,
            tx = X - X0,
            ty = Y - Y0;
          const j = Y0 * w + X0,
            a0 = (1 - tx) * (1 - ty),
            a1 = tx * (1 - ty),
            a2 = (1 - tx) * ty,
            a3 = tx * ty;
          X = x - ex;
          Y = y - ey;
          X0 = X | 0;
          Y0 = Y | 0;
          tx = X - X0;
          ty = Y - Y0;
          const q = Y0 * w + X0,
            b0 = (1 - tx) * (1 - ty),
            b1 = tx * (1 - ty),
            b2 = (1 - tx) * ty,
            b3 = tx * ty;
          for (let c = 0; c < 3; c++) {
            const A = O[c];
            C[c][i] =
              A[i] * (1 - k) +
              k *
                0.5 *
                (A[j] * a0 + A[j + 1] * a1 + A[j + w] * a2 + A[j + w + 1] * a3 + A[q] * b0 + A[q + 1] * b1 + A[q + w] * b2 + A[q + w + 1] * b3);
          }
        }
    } else {
      const t = C;
      C = O;
      O = t;
    }
    for (let c = 0; c < 3; c++) O[c].set(C[c]);
  }
  return C;
}
/** 重要度：平静处的淡线比热闹处的同等误差显眼得多（亮度掩蔽）。返回逐子像素的合并代价倍率 */
export function importance(Lc, W, H, Q, noise, power = 1) {
  const n = W * H,
    m = blur(Lc, W, H, 2.2),
    sq = new Float32Array(n),
    xx = new Float32Array(n),
    xy = new Float32Array(n),
    yy = new Float32Array(n);
  for (let i = 0; i < n; i++) sq[i] = Lc[i] * Lc[i];
  const v = blur(sq, W, H, 2.2);
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x,
        gx = (Lc[i + 1] - Lc[i - 1]) / 2,
        gy = (Lc[i + W] - Lc[i - W]) / 2;
      xx[i] = gx * gx;
      xy[i] = gx * gy;
      yy[i] = gy * gy;
    }
  const a = blur(xx, W, H, 1.3),
    b = blur(xy, W, H, 1.3),
    c = blur(yy, W, H, 1.3),
    g = new Float32Array(n),
    n2 = noise * noise;
  for (let i = 0; i < n; i++) {
    const va = Math.max(0, v[i] - m[i] * m[i]),
      e = a[i] + c[i],
      co = Math.sqrt((a[i] - c[i]) ** 2 + 4 * b[i] * b[i]) / (e + 0.5 * n2 + 0.02);
    let k = 18 / (va + 2.2);
    k = k > 4.5 ? 4.5 : k < 0.45 ? 0.45 : k;
    if (k > 1) k = 1 + (k - 1) * Math.min(1, 0.25 + co) * Math.min(1, va / (2.5 * n2 + 0.05));
    g[i] = Math.pow(k, power);
  }
  const w = W * Q,
    o = new Float32Array(w * H * Q);
  for (let y = 0, i = 0; y < H * Q; y++) {
    const r = ((y / Q) | 0) * W;
    for (let x = 0; x < w; x++, i++) o[i] = g[r + ((x / Q) | 0)];
  }
  return o;
}

/** 梯度分水岭：每个像素滑向邻居中梯度最低的一个（tobogganing），O(n) */
export function watershed(F, w, h) {
  const n = w * h,
    g = new Float32Array(n);
  for (const c of F)
    for (let y = 0; y < h; y++) {
      const o = y * w,
        u = y ? o - w : o,
        d = y < h - 1 ? o + w : o;
      for (let x = 0; x < w; x++) {
        const l = x ? x - 1 : x,
          r = x < w - 1 ? x + 1 : x,
          gx = c[o + r] - c[o + l],
          gy = c[d + x] - c[u + x];
        g[o + x] += gx * gx + gy * gy;
      }
    }
  const par = new Int32Array(n),
    find = (i) => {
      while (par[i] !== i) {
        par[i] = par[par[i]];
        i = par[i];
      }
      return i;
    };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let b = i,
        m = g[i];
      if (x && g[i - 1] < m) {
        m = g[i - 1];
        b = i - 1;
      }
      if (x < w - 1 && g[i + 1] < m) {
        m = g[i + 1];
        b = i + 1;
      }
      if (y && g[i - w] < m) {
        m = g[i - w];
        b = i - w;
      }
      if (y < h - 1 && g[i + w] < m) {
        m = g[i + w];
        b = i + w;
      }
      par[i] = b;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (par[i] !== i) continue;
      if (x && g[i - 1] === g[i]) {
        const a = find(i),
          b = find(i - 1);
        if (a !== b) par[a] = b;
      }
      if (y && g[i - w] === g[i]) {
        const a = find(i),
          b = find(i - w);
        if (a !== b) par[a] = b;
      }
    }
  const L = new Int32Array(n),
    id = new Int32Array(n).fill(-1);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (id[r] < 0) id[r] = k++;
    L[i] = id[r];
  }
  return { L, k };
}

/* 每个区域的统计量：n, x̄, ȳ, 均色3, Sxx,Sxy,Syy, Cx3, Cy3, Scc —— 合并时可直接相加，任意线性模型的误差 O(1) 可得 */
const NS = 16;
export function regionStats(L, k, F, w, h, wt = null) {
  const S = new Float64Array(k * NS),
    [a, b, c] = F;
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const o = L[i] * NS;
      if (o < 0) continue;
      S[o]++;
      S[o + 1] += x;
      S[o + 2] += y;
      S[o + 3] += a[i];
      S[o + 4] += b[i];
      S[o + 5] += c[i];
    }
  for (let r = 0; r < k; r++) {
    const o = r * NS,
      n = S[o] || 1;
    for (let j = 1; j < 6; j++) S[o + j] /= n;
  }
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const o = L[i] * NS;
      if (o < 0) continue;
      const X = x - S[o + 1],
        Y = y - S[o + 2],
        p = a[i] - S[o + 3],
        q = b[i] - S[o + 4],
        r = c[i] - S[o + 5];
      S[o + 6] += X * X;
      S[o + 7] += X * Y;
      S[o + 8] += Y * Y;
      S[o + 9] += X * p;
      S[o + 10] += X * q;
      S[o + 11] += X * r;
      S[o + 12] += Y * p;
      S[o + 13] += Y * q;
      S[o + 14] += Y * r;
      S[o + 15] += p * p + q * q + r * r;
    }
  return S;
}
/** 线性模型残差；岭 K·n 让小块退化成平涂 */
const sseOf = (n, xx, xy, yy, x0, x1, x2, y0, y1, y2, cc, K) => {
  const p = xx + K * n,
    q = yy + K * n,
    D = p * q - xy * xy;
  if (D <= 0) return cc;
  const e = (q * (x0 * x0 + x1 * x1 + x2 * x2) - 2 * xy * (x0 * y0 + x1 * y1 + x2 * y2) + p * (y0 * y0 + y1 * y1 + y2 * y2)) / D;
  return cc > e ? cc - e : 0;
};

/** 区域邻接合并。lam：最终阈值；maxR：区域数上限；gain：可选逐区域重要度 */
export function merge(L, k, F, w, h, { lam, maxR = Infinity, K, rho = 0.5, gain = null, log = () => {} }) {
  const n = w * h,
    [fa, fb, fc] = F;
  let S = regionStats(L, k, F, w, h);
  let G = null;
  if (gain) {
    const t = new Float64Array(k);
    for (let i = 0; i < n; i++) t[L[i]] += gain[i];
    G = new Float32Array(k);
    for (let r = 0; r < k; r++) G[r] = t[r] / S[r * NS];
  }
  // 邻接边：长度 + 跨边对比度（两侧各退一格取样，跨过模糊过渡带）
  let cap = 1;
  while (cap < k * 8) cap <<= 1;
  const build = (cap) => ({
    cap,
    A: new Int32Array(cap).fill(-1),
    B: new Int32Array(cap),
    len: new Float32Array(cap),
    con: new Float32Array(cap),
    cnt: 0,
  });
  const put = (T, a, b, l, c) => {
    if (a > b) {
      const t = a;
      a = b;
      b = t;
    }
    let q = (Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca6b)) >>> 0;
    q = (q ^ (q >>> 15)) & (T.cap - 1);
    while (T.A[q] >= 0 && (T.A[q] !== a || T.B[q] !== b)) q = (q + 1) & (T.cap - 1);
    if (T.A[q] < 0) {
      T.A[q] = a;
      T.B[q] = b;
      T.cnt++;
    }
    T.len[q] += l;
    T.con[q] += c;
  };
  let T = build(cap);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        a = L[i];
      if (x < w - 1 && L[i + 1] !== a) {
        const p = x ? i - 1 : i,
          q = x < w - 2 ? i + 2 : i + 1,
          d = fa[p] - fa[q],
          e = fb[p] - fb[q],
          f = fc[p] - fc[q];
        put(T, a, L[i + 1], 1, d * d + e * e + f * f);
      }
      if (y < h - 1 && L[i + w] !== a) {
        const p = y ? i - w : i,
          q = y < h - 2 ? i + 2 * w : i + w,
          d = fa[p] - fa[q],
          e = fb[p] - fb[q],
          f = fc[p] - fc[q];
        put(T, a, L[i + w], 1, d * d + e * e + f * f);
      }
    }
  let m = T.cnt,
    EA = new Int32Array(m),
    EB = new Int32Array(m),
    EL = new Float32Array(m),
    EC = new Float32Array(m);
  const pack = (T) => {
    let j = 0;
    EA = new Int32Array(T.cnt);
    EB = new Int32Array(T.cnt);
    EL = new Float32Array(T.cnt);
    EC = new Float32Array(T.cnt);
    for (let q = 0; q < T.cap; q++)
      if (T.A[q] >= 0) {
        EA[j] = T.A[q];
        EB[j] = T.B[q];
        EL[j] = T.len[q];
        EC[j] = T.con[q];
        j++;
      }
    m = j;
  };
  pack(T);
  T = null;
  let R = k,
    map = new Int32Array(k);
  for (let i = 0; i < k; i++) map[i] = i;
  let th = lam / 256,
    rounds = 0;
  const sse = new Float64Array(k);
  const own = (o) => sseOf(S[o], S[o + 6], S[o + 7], S[o + 8], S[o + 9], S[o + 10], S[o + 11], S[o + 12], S[o + 13], S[o + 14], S[o + 15], K);
  for (let r = 0; r < k; r++) sse[r] = own(r * NS);
  while (true) {
    rounds++;
    const best = new Int32Array(R).fill(-1),
      bp = new Float32Array(R).fill(Infinity);
    for (let e = 0; e < m; e++) {
      const A = EA[e],
        B = EB[e],
        a = A * NS,
        b = B * NS,
        na = S[a],
        nb = S[b],
        N = na + nb,
        f = (na * nb) / N,
        dx = S[b + 1] - S[a + 1],
        dy = S[b + 2] - S[a + 2],
        d0 = S[b + 3] - S[a + 3],
        d1 = S[b + 4] - S[a + 4],
        d2 = S[b + 5] - S[a + 5],
        fx = f * dx,
        fy = f * dy,
        dd = d0 * d0 + d1 * d1 + d2 * d2;
      const s = sseOf(
        N,
        S[a + 6] + S[b + 6] + fx * dx,
        S[a + 7] + S[b + 7] + fx * dy,
        S[a + 8] + S[b + 8] + fy * dy,
        S[a + 9] + S[b + 9] + fx * d0,
        S[a + 10] + S[b + 10] + fx * d1,
        S[a + 11] + S[b + 11] + fx * d2,
        S[a + 12] + S[b + 12] + fy * d0,
        S[a + 13] + S[b + 13] + fy * d1,
        S[a + 14] + S[b + 14] + fy * d2,
        S[a + 15] + S[b + 15] + f * dd,
        K,
      );
      const l = EL[e],
        cc = EC[e] / l;
      let p = (s - sse[A] - sse[B]) / l + rho * cc * Math.min(1, Math.min(na, nb) / 60);
      if (p < 0) p = 0;
      if (G) p *= Math.max(G[A], G[B]);
      if (p < bp[A]) {
        bp[A] = p;
        best[A] = e;
      }
      if (p < bp[B]) {
        bp[B] = p;
        best[B] = e;
      }
    }
    const nid = new Int32Array(R).fill(-1);
    let q = 0,
      mg = 0;
    const lim = R > maxR ? Infinity : lam,
      t = Math.min(th, lim);
    const pair = new Int32Array(R).fill(-1);
    for (let r = 0; r < R; r++) {
      const e = best[r];
      if (e < 0 || bp[r] > t) continue;
      const o = EA[e] === r ? EB[e] : EA[e];
      if (best[o] === e && r < o) {
        pair[r] = o;
        pair[o] = r;
        mg++;
      }
    }
    for (let r = 0; r < R; r++)
      if (nid[r] < 0) {
        nid[r] = q;
        if (pair[r] >= 0) nid[pair[r]] = q;
        q++;
      }
    if (mg) {
      const S2 = new Float64Array(q * NS),
        G2 = G ? new Float32Array(q) : null;
      for (let r = 0; r < R; r++) {
        const o = pair[r];
        if (o >= 0 && o < r) continue;
        const d = nid[r] * NS,
          a = r * NS;
        if (o < 0) {
          for (let j = 0; j < NS; j++) S2[d + j] = S[a + j];
          sse[nid[r]] = sse[r];
          if (G) G2[nid[r]] = G[r];
          continue;
        }
        const b = o * NS,
          na = S[a],
          nb = S[b],
          N = na + nb,
          f = (na * nb) / N;
        if (G) G2[nid[r]] = (G[r] * na + G[o] * nb) / N;
        const dx = S[b + 1] - S[a + 1],
          dy = S[b + 2] - S[a + 2],
          dc = [S[b + 3] - S[a + 3], S[b + 4] - S[a + 4], S[b + 5] - S[a + 5]];
        S2[d] = N;
        for (let j = 1; j < 6; j++) S2[d + j] = (S[a + j] * na + S[b + j] * nb) / N;
        S2[d + 6] = S[a + 6] + S[b + 6] + f * dx * dx;
        S2[d + 7] = S[a + 7] + S[b + 7] + f * dx * dy;
        S2[d + 8] = S[a + 8] + S[b + 8] + f * dy * dy;
        let cc = S[a + 15] + S[b + 15];
        for (let c = 0; c < 3; c++) {
          S2[d + 9 + c] = S[a + 9 + c] + S[b + 9 + c] + f * dx * dc[c];
          S2[d + 12 + c] = S[a + 12 + c] + S[b + 12 + c] + f * dy * dc[c];
          cc += f * dc[c] * dc[c];
        }
        S2[d + 15] = cc;
      }
      S = S2;
      G = G2;
      for (let r = 0; r < q; r++) sse[r] = own(r * NS);
      for (let i = 0; i < k; i++) map[i] = nid[map[i]];
      cap = 1024;
      while (cap < m * 1.6) cap <<= 1;
      T = build(cap);
      for (let e = 0; e < m; e++) {
        const a = nid[EA[e]],
          b = nid[EB[e]];
        if (a !== b) put(T, a, b, EL[e], EC[e]);
      }
      pack(T);
      T = null;
      R = q;
    }
    if (mg > R * 0.012) continue;
    if (th < lam) th = Math.min(lam, th * 1.7);
    else if (R > maxR) th *= 1.35;
    else if (mg < Math.max(1, R * 0.001)) break;
    if (rounds > 400) break;
  }
  for (let i = 0; i < n; i++) L[i] = map[L[i]];
  log('合并', k, '→', R, '块', rounds, '轮');
  return R;
}

/** 把标签图重新编号成 4 连通块 */
export function components(L, w, h) {
  const n = w * h,
    O = new Int32Array(n).fill(-1),
    q = new Int32Array(n);
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (O[i] >= 0) continue;
    const c = L[i];
    let e = 1;
    q[0] = i;
    O[i] = k;
    for (let a = 0; a < e; a++) {
      const p = q[a],
        x = p % w;
      if (x && O[p - 1] < 0 && L[p - 1] === c) {
        O[p - 1] = k;
        q[e++] = p - 1;
      }
      if (x < w - 1 && O[p + 1] < 0 && L[p + 1] === c) {
        O[p + 1] = k;
        q[e++] = p + 1;
      }
      if (p >= w && O[p - w] < 0 && L[p - w] === c) {
        O[p - w] = k;
        q[e++] = p - w;
      }
      if (p < n - w && O[p + w] < 0 && L[p + w] === c) {
        O[p + w] = k;
        q[e++] = p + w;
      }
    }
    k++;
  }
  return { L: O, k };
}
/** 每块在 RGB 里的颜色模型：c + gx·(x−x̄) + gy·(y−ȳ)。M 每块 11 个数：x̄,ȳ, r,g,b, gx×3, gy×3；小块或渐变不明显的块 g=0（平涂） */
export function fitModels(L, k, T, w, h, Q) {
  const S = regionStats(L, k, T, w, h),
    M = new Float64Array(k * 11),
    cnt = new Int32Array(k);
  for (let r = 0; r < k; r++) {
    const o = r * NS,
      m = r * 11,
      n = (cnt[r] = S[o]);
    M[m] = S[o + 1];
    M[m + 1] = S[o + 2];
    M[m + 2] = S[o + 3];
    M[m + 3] = S[o + 4];
    M[m + 4] = S[o + 5];
    if (n < 5 * Q * Q) continue;
    const K = n * Q * Q * 0.3,
      xx = S[o + 6] + K,
      xy = S[o + 7],
      yy = S[o + 8] + K,
      D = xx * yy - xy * xy;
    if (D <= 1e-6) continue;
    const g = [];
    let ex = 0;
    for (let c = 0; c < 3; c++) {
      const X = S[o + 9 + c],
        Y = S[o + 12 + c];
      g[c] = (yy * X - xy * Y) / D;
      g[3 + c] = (xx * Y - xy * X) / D;
      ex += g[c] * X + g[3 + c] * Y;
    }
    if (!(ex / n > 0.5 && ex > S[o + 15] * 0.1)) continue; // 渐变要确实解释了可见的变化才值得存
    // 画布的线性渐变只有一根轴：在「按像素分布加权」的意义下取最优的单轴近似
    const vx = xx / n,
      vxy = xy / n,
      vy = yy / n,
      sd = Math.sqrt(Math.max(1e-9, vx * vy - vxy * vxy)),
      tt = Math.sqrt(vx + vy + 2 * sd),
      ra = (vx + sd) / tt,
      rb = vxy / tt,
      rd = (vy + sd) / tt; // Σ^½
    let p = 0,
      q = 0,
      z = 0;
    const G = [];
    for (let c = 0; c < 3; c++) {
      const u = ra * g[c] + rb * g[3 + c],
        v = rb * g[c] + rd * g[3 + c];
      G.push([u, v]);
      p += u * u;
      q += u * v;
      z += v * v;
    }
    const th = 0.5 * Math.atan2(2 * q, p - z),
      ux = Math.cos(th),
      uy = Math.sin(th),
      id = ra * rd - rb * rb,
      ex_ = (rd * ux - rb * uy) / id,
      ey_ = (ra * uy - rb * ux) / id; // Σ^-½·u
    for (let c = 0; c < 3; c++) {
      const sl = G[c][0] * ux + G[c][1] * uy;
      M[m + 5 + c] = sl * ex_;
      M[m + 8 + c] = sl * ey_;
    }
  }
  return { M, cnt, S };
}
/** 分析 - 合成：让「矢量画面按像素覆盖率缩回 1 倍」逼近原图。交替更新颜色（最小二乘）与边界（ICM + 边界长度惩罚） */
export function refine(L, k, M, ref, T, W, H, Q, { sweeps = 4, mu = 10, beta = 0.08, warm = 3, log = () => {} } = {}) {
  const w = W * Q,
    h = H * Q,
    N = W * H,
    q2 = Q * Q,
    iq = 1 / q2,
    res = new Float32Array(N * 3),
    [ta, tb, tc] = T;
  const val = (r, x, y, c) => {
    const m = r * 11;
    return M[m + 2 + c] + M[m + 5 + c] * (x - M[m]) + M[m + 8 + c] * (y - M[m + 1]);
  };
  const recon = () => {
    let e = 0;
    for (let Y = 0, p = 0; Y < H; Y++)
      for (let X = 0; X < W; X++, p++) {
        let a = 0,
          b = 0,
          c = 0;
        for (let v = 0; v < Q; v++)
          for (let u = 0; u < Q; u++) {
            const x = X * Q + u,
              y = Y * Q + v,
              m = L[y * w + x] * 11,
              dx = x - M[m],
              dy = y - M[m + 1];
            a += M[m + 2] + M[m + 5] * dx + M[m + 8] * dy;
            b += M[m + 3] + M[m + 6] * dx + M[m + 9] * dy;
            c += M[m + 4] + M[m + 7] * dx + M[m + 10] * dy;
          }
        const o = p * 3;
        a = res[o] = ref[0][p] - a * iq;
        b = res[o + 1] = ref[1][p] - b * iq;
        c = res[o + 2] = ref[2][p] - c * iq;
        e += a * a + b * b + c * c;
      }
    return 10 * Math.log10(65025 / (e / N / 3));
  };
  const lo = new Float32Array(k * 3).fill(1e9),
    hi = new Float32Array(k * 3).fill(-1e9);
  for (let i = 0; i < L.length; i++) {
    const r = L[i] * 3;
    for (let c = 0; c < 3; c++) {
      const v = T[c][i];
      if (v < lo[r + c]) lo[r + c] = v;
      if (v > hi[r + c]) hi[r + c] = v;
    }
  }
  const colours = (om) => {
    const num = new Float64Array(k * 3),
      den = new Float64Array(k),
      cn = new Int32Array(k),
      lab = new Int32Array(q2),
      c_ = new Int32Array(q2);
    for (let Y = 0, p = 0; Y < H; Y++)
      for (let X = 0; X < W; X++, p++) {
        let z = 0;
        for (let v = 0; v < Q; v++)
          for (let u = 0; u < Q; u++) {
            const l = L[(Y * Q + v) * w + X * Q + u];
            let j = 0;
            while (j < z && lab[j] !== l) j++;
            if (j === z) {
              lab[z] = l;
              c_[z++] = 0;
            }
            c_[j]++;
          }
        for (let j = 0; j < z; j++) {
          const l = lab[j],
            f = c_[j];
          num[l * 3] += f * res[p * 3];
          num[l * 3 + 1] += f * res[p * 3 + 1];
          num[l * 3 + 2] += f * res[p * 3 + 2];
          den[l] += f * f * iq;
          cn[l] += f;
        }
      }
    for (let r = 0; r < k; r++) {
      const d = den[r] + 0.12 * cn[r];
      if (d > 0)
        for (let c = 0; c < 3; c++) {
          const i = r * 11 + 2 + c,
            q = r * 3 + c;
          M[i] = Math.max(lo[q] - 5, Math.min(hi[q] + 5, M[i] + (om * num[q]) / d));
        }
    }
  };
  let ps = recon();
  const p0 = ps;
  for (let i = 0; i < warm; i++) {
    colours(0.8);
    ps = recon();
  }
  log('调色 PSNR', p0.toFixed(2), '→', ps.toFixed(2));
  if (!sweeps) return ps;
  const S8 = 0.7071,
    cand = new Int32Array(4);
  for (let it = 0; it < sweeps; it++) {
    let flips = 0;
    const rev = it & 1;
    for (let pp = 0; pp < N; pp++) {
      const p = rev ? N - 1 - pp : pp,
        X = p % W,
        Y = (p / W) | 0,
        o = p * 3;
      for (let ss = 0; ss < q2; ss++) {
        const s = rev ? q2 - 1 - ss : ss,
          x = X * Q + (s % Q),
          y = Y * Q + ((s / Q) | 0),
          i = y * w + x,
          a = L[i];
        const l = x ? L[i - 1] : a,
          r = x < w - 1 ? L[i + 1] : a,
          t = y ? L[i - w] : a,
          b = y < h - 1 ? L[i + w] : a;
        if (l === a && r === a && t === a && b === a) continue;
        let nc = 0;
        if (l !== a) cand[nc++] = l;
        if (r !== a && r !== l) cand[nc++] = r;
        if (t !== a && t !== l && t !== r) cand[nc++] = t;
        if (b !== a && b !== l && b !== r && b !== t) cand[nc++] = b;
        const d1 = x && y ? L[i - w - 1] : a,
          d2 = x < w - 1 && y ? L[i - w + 1] : a,
          d3 = x && y < h - 1 ? L[i + w - 1] : a,
          d4 = x < w - 1 && y < h - 1 ? L[i + w + 1] : a;
        const sm = (z) => (l !== z) + (r !== z) + (t !== z) + (b !== z) + S8 * ((d1 !== z) + (d2 !== z) + (d3 !== z) + (d4 !== z)),
          sa = sm(a);
        const a0 = val(a, x, y, 0),
          a1 = val(a, x, y, 1),
          a2 = val(a, x, y, 2),
          t0 = ta[i],
          t1 = tb[i],
          t2 = tc[i],
          ea = (a0 - t0) ** 2 + (a1 - t1) ** 2 + (a2 - t2) ** 2;
        let best = -1e-3,
          bz = -1,
          B0,
          B1,
          B2;
        for (let c = 0; c < nc; c++) {
          const z = cand[c],
            b0 = val(z, x, y, 0),
            b1 = val(z, x, y, 1),
            b2 = val(z, x, y, 2),
            D0 = (b0 - a0) * iq,
            D1 = (b1 - a1) * iq,
            D2 = (b2 - a2) * iq;
          const e =
            -2 * (res[o] * D0 + res[o + 1] * D1 + res[o + 2] * D2) +
            D0 * D0 +
            D1 * D1 +
            D2 * D2 +
            mu * (sm(z) - sa) +
            beta * ((b0 - t0) ** 2 + (b1 - t1) ** 2 + (b2 - t2) ** 2 - ea);
          if (e < best) {
            best = e;
            bz = z;
            B0 = D0;
            B1 = D1;
            B2 = D2;
          }
        }
        if (bz >= 0) {
          L[i] = bz;
          res[o] -= B0;
          res[o + 1] -= B1;
          res[o + 2] -= B2;
          flips++;
        }
      }
    }
    colours(0.8);
    ps = recon();
    colours(0.6);
    ps = recon();
    log('边界', it + 1, '翻转', flips, 'PSNR', ps.toFixed(2));
    if (flips < N * 0.002) break;
  }
  return ps;
}

/** 溶掉抗锯齿过渡带：比 1 像素还窄、颜色又恰好夹在两侧之间的细条，按颜色一分为二归还两侧，得到干净的硬边。
 *  矢量硬边缩回 1 倍时会自动产生同样的抗锯齿，所以这些细条是多余的 */
export function dissolve(L, k, T, w, h, Q, { thick = 0.8, slack = 0.05, faint = 9 } = {}) {
  const n = w * h,
    cnt = new Int32Array(k),
    per = new Int32Array(k),
    sum = new Float64Array(k * 3);
  for (let i = 0; i < n; i++) {
    const r = L[i];
    cnt[r]++;
    sum[r * 3] += T[0][i];
    sum[r * 3 + 1] += T[1][i];
    sum[r * 3 + 2] += T[2][i];
  }
  for (let r = 0; r < k; r++) if (cnt[r]) for (let c = 0; c < 3; c++) sum[r * 3 + c] /= cnt[r];
  const visit = (f) => {
    for (let y = 0, i = 0; y < h; y++)
      for (let x = 0; x < w; x++, i++) {
        const a = L[i];
        if (x < w - 1 && L[i + 1] !== a) f(a, L[i + 1]);
        if (y < h - 1 && L[i + w] !== a) f(a, L[i + w]);
      }
  };
  visit((a, b) => {
    per[a]++;
    per[b]++;
  });
  const lim = thick * Q,
    nb = new Map(),
    thin = [];
  const isT = new Uint8Array(k);
  for (let r = 0; r < k; r++)
    if (cnt[r] && (2 * cnt[r]) / (per[r] + 1e-9) < lim) {
      isT[r] = 1;
      thin.push(r);
      nb.set(r, new Map());
    }
  visit((a, b) => {
    if (isT[a]) {
      const m = nb.get(a);
      m.set(b, (m.get(b) || 0) + 1);
    }
    if (isT[b]) {
      const m = nb.get(b);
      m.set(a, (m.get(a) || 0) + 1);
    }
  });
  const pa = new Int32Array(k).fill(-1),
    pb = new Int32Array(k),
    lock = new Uint8Array(k);
  let z = 0;
  thin.sort((a, b) => cnt[a] - cnt[b]);
  for (const r of thin) {
    if (lock[r]) continue;
    const e = [...nb.get(r)]
      .filter((q) => pa[q[0]] < 0 && cnt[q[0]] > cnt[r])
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
    let best = 1e9,
      A = -1,
      B = -1;
    for (let i = 0; i < e.length; i++)
      for (let j = i + 1; j < e.length; j++) {
        const a = e[i][0],
          b = e[j][0];
        if (e[i][1] + e[j][1] < per[r] * 0.5 || Math.min(e[i][1], e[j][1]) < per[r] * 0.12) continue;
        let ab = 0,
          ar = 0,
          d2 = 0;
        for (let c = 0; c < 3; c++) {
          const u = sum[b * 3 + c] - sum[a * 3 + c],
            v = sum[r * 3 + c] - sum[a * 3 + c];
          ab += u * u;
          ar += u * v;
        }
        if (ab < 120) continue;
        const t = ar / ab;
        if (t < -0.12 || t > 1.12) continue;
        // 几乎就是某一侧的颜色（含轻微过冲）：只有差别很淡时才并掉，免得误伤高光细线
        if ((t < 0.06 || t > 0.94) && Math.min(t * t, (1 - t) * (1 - t)) * ab > faint * faint) continue;
        for (let c = 0; c < 3; c++) d2 += (sum[r * 3 + c] - sum[a * 3 + c] - t * (sum[b * 3 + c] - sum[a * 3 + c])) ** 2;
        const s = d2 / (slack * ab + 40);
        if (s < 1 && s < best) {
          best = s;
          A = a;
          B = b;
        }
      }
    if (A >= 0) {
      pa[r] = A;
      pb[r] = B;
      lock[A] = lock[B] = 1;
      z++;
    }
  }
  if (z)
    for (let i = 0; i < n; i++) {
      const r = L[i];
      if (pa[r] < 0) continue;
      const a = pa[r],
        b = pb[r];
      let ab = 0,
        ar = 0;
      for (let c = 0; c < 3; c++) {
        const u = sum[b * 3 + c] - sum[a * 3 + c];
        ab += u * u;
        ar += u * (T[c][i] - sum[a * 3 + c]);
      }
      L[i] = ar / ab < 0.5 ? a : b;
    }
  return z;
}
/** 把极小的碎块并进颜色最接近的邻居；对比强的小点（星星、鸟、高光）保留 */
export function absorb(L, w, h, M, Q, { min = 0.45, keep = 26 } = {}) {
  const C = components(L, w, h),
    n = w * h,
    k = C.k,
    cnt = new Int32Array(k),
    of = new Int32Array(k),
    nb = new Map();
  for (let i = 0; i < n; i++) {
    cnt[C.L[i]]++;
    of[C.L[i]] = L[i];
  }
  const lim = min * Q * Q,
    small = new Uint8Array(k);
  let any = 0;
  for (let r = 0; r < k; r++)
    if (cnt[r] < lim) {
      small[r] = 1;
      any++;
    }
  if (!any) return 0;
  const add = (a, b) => {
    let m = nb.get(a);
    if (!m) nb.set(a, (m = new Map()));
    m.set(b, (m.get(b) || 0) + 1);
  };
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const a = C.L[i];
      if (x < w - 1) {
        const b = C.L[i + 1];
        if (a !== b) {
          if (small[a]) add(a, b);
          if (small[b]) add(b, a);
        }
      }
      if (y < h - 1) {
        const b = C.L[i + w];
        if (a !== b) {
          if (small[a]) add(a, b);
          if (small[b]) add(b, a);
        }
      }
    }
  const to = new Int32Array(k).fill(-1);
  let z = 0;
  for (const [a, m] of nb) {
    const p = of[a] * 11;
    let best = 1e9,
      bi = -1;
    for (const [b, l] of m) {
      if (small[b]) continue;
      const q = of[b] * 11,
        d = Math.hypot(M[p + 2] - M[q + 2], M[p + 3] - M[q + 3], M[p + 4] - M[q + 4]) - l * 0.5;
      if (d < best) {
        best = d;
        bi = of[b];
      }
    }
    if (bi >= 0 && (best * cnt[a]) / (Q * Q) < keep) {
      to[a] = bi;
      z++;
    }
  }
  for (let i = 0; i < n; i++) {
    const t = to[C.L[i]];
    if (t >= 0) L[i] = t;
  }
  return z;
}
/** 色度去块：JPEG/WebP 的颜色分辨率只有一半且带方块，用亮度做向导把颜色抹顺，不跨亮度边 */
export function dechroma(ch, W, H, { r = 4, sl = 5, sc = 16 } = {}) {
  const [R, G, B] = ch,
    n = W * H,
    Y = new Float32Array(n),
    U = new Float32Array(n),
    V = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    Y[i] = 0.299 * R[i] + 0.587 * G[i] + 0.114 * B[i];
    U[i] = B[i] - Y[i];
    V[i] = R[i] - Y[i];
  }
  const el = new Float32Array(1024),
    ec = new Float32Array(2048);
  for (let i = 0; i < 1024; i++) el[i] = Math.exp(-((i / 4) ** 2) / (2 * sl * sl));
  for (let i = 0; i < 2048; i++) ec[i] = Math.exp(-((i / 4) ** 2) / (2 * sc * sc));
  const o = ch.map(() => new Float32Array(n));
  const off = [];
  for (let v = -r; v <= r; v++)
    for (let u = -r; u <= r; u++)
      if (u * u + v * v <= r * r + 1 && ((u + v) & 1) === 0) off.push([u, v, Math.exp(-(u * u + v * v) / (2 * (r * 0.55) ** 2))]);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x,
        a = Y[i],
        p = U[i],
        q = V[i];
      let su = 0,
        sv = 0,
        sw = 0;
      for (const [u, v, k] of off) {
        const X = x + u,
          Z = y + v;
        if (X < 0 || Z < 0 || X >= W || Z >= H) continue;
        const j = Z * W + X,
          d = (Math.abs(Y[j] - a) * 4) | 0,
          e = ((Math.abs(U[j] - p) + Math.abs(V[j] - q)) * 4) | 0,
          t = k * (d < 1024 ? el[d] : 0) * (e < 2048 ? ec[e] : 0);
        sw += t;
        su += t * U[j];
        sv += t * V[j];
      }
      const uu = su / sw,
        vv = sv / sw;
      o[2][i] = a + uu;
      o[0][i] = a + vv;
      o[1][i] = (a - 0.299 * o[0][i] - 0.114 * o[2][i]) / 0.587;
    }
  return o;
}

/**
 * 收尾合并：相邻两块改用同一个线性渐变来画，颜色几乎不变，就并成一块。
 * 前面的合并在 OKLab 里算，普通的 sRGB 渐变在那里是弯的，会碎成几片；这里直接在 sRGB 里判断。
 * tau：小的那块平均每像素允许多出的平方误差（三通道之和），4 ≈ 每通道 1.2 级
 */
export function unify(L, k, U, w, h, { tau = 4, K = 1, small = 0 } = {}) {
  const S = regionStats(L, k, U, w, h);
  const near = Array.from({ length: k }, () => new Set());
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const a = L[i];
      if (x < w - 1 && L[i + 1] !== a) {
        near[a].add(L[i + 1]);
        near[L[i + 1]].add(a);
      }
      if (y < h - 1 && L[i + w] !== a) {
        near[a].add(L[i + w]);
        near[L[i + w]].add(a);
      }
    }
  const own = new Float64Array(k);
  const err = (s, o) => sseOf(s[o], s[o + 6], s[o + 7], s[o + 8], s[o + 9], s[o + 10], s[o + 11], s[o + 12], s[o + 13], s[o + 14], s[o + 15], K);
  for (let r = 0; r < k; r++) own[r] = err(S, r * NS);
  const J = new Float64Array(NS);
  const join = (a, b) => {
    a *= NS;
    b *= NS;
    const n = S[a] + S[b];
    const f = (S[a] * S[b]) / n;
    const dx = S[b + 1] - S[a + 1];
    const dy = S[b + 2] - S[a + 2];
    J[0] = n;
    for (let j = 1; j < 6; j++) J[j] = (S[a + j] * S[a] + S[b + j] * S[b]) / n;
    J[6] = S[a + 6] + S[b + 6] + f * dx * dx;
    J[7] = S[a + 7] + S[b + 7] + f * dx * dy;
    J[8] = S[a + 8] + S[b + 8] + f * dy * dy;
    let cc = S[a + 15] + S[b + 15];
    for (let c = 0; c < 3; c++) {
      const dc = S[b + 3 + c] - S[a + 3 + c];
      J[9 + c] = S[a + 9 + c] + S[b + 9 + c] + f * dx * dc;
      J[12 + c] = S[a + 12 + c] + S[b + 12 + c] + f * dy * dc;
      cc += f * dc * dc;
    }
    J[15] = cc;
  };
  const price = (a, b) => {
    join(a, b);
    const n = Math.min(S[a * NS], S[b * NS]);
    return (err(J, 0) - own[a] - own[b]) / (n + small); // small：小斑点放宽一些，几个像素大的地方差 2–3 级看不出来
  };
  const to = Int32Array.from({ length: k }, (_, i) => i);
  let alive = Array.from(to);
  let todo = alive;
  let done = 0;
  const pick = new Int32Array(k).fill(-1);
  const cost = new Float64Array(k).fill(Infinity);
  while (todo.length) {
    for (const a of todo) {
      pick[a] = -1;
      cost[a] = Infinity;
      for (const b of near[a]) {
        const c = price(a, b);
        if (c < cost[a] || (c === cost[a] && b < pick[a])) {
          cost[a] = c;
          pick[a] = b;
        }
      }
    }
    const dirty = new Set();
    for (const a of alive) {
      const b = pick[a];
      if (b < 0 || a > b || cost[a] > tau || pick[b] !== a || to[a] !== a || to[b] !== b) continue;
      join(a, b);
      for (let j = 0; j < NS; j++) S[a * NS + j] = J[j];
      own[a] = err(S, a * NS);
      to[b] = a;
      done++;
      for (const q of near[b]) {
        near[q].delete(b);
        if (q !== a) {
          near[q].add(a);
          near[a].add(q);
        }
      }
      near[b].clear();
      dirty.add(a);
    }
    if (!dirty.size) break;
    for (const a of [...dirty]) for (const q of near[a]) dirty.add(q);
    alive = alive.filter((r) => to[r] === r);
    todo = [...dirty].filter((r) => to[r] === r);
  }
  const root = (r) => {
    while (to[r] !== r) r = to[r] = to[to[r]];
    return r;
  };
  for (let i = 0; i < w * h; i++) L[i] = root(L[i]);
  return done;
}

/** 按「原图 − 结果」给每块微调底色：err 有 nc 个通道，标签图 L 是 Q 倍分辨率 */
export function tint(L, k, M, err, nc, W, H, Q, rate = 1) {
  const S = new Float64Array(k * 3);
  const n = new Int32Array(k);
  const w = W * Q;
  for (let y = 0, i = 0; y < H * Q; y++) {
    const row = ((y / Q) | 0) * W;
    for (let x = 0; x < w; x++, i++) {
      const r = L[i];
      const j = (row + ((x / Q) | 0)) * nc;
      S[r * 3] += err[j];
      S[r * 3 + 1] += err[j + 1];
      S[r * 3 + 2] += err[j + 2];
      n[r]++;
    }
  }
  for (let r = 0; r < k; r++)
    if (n[r])
      for (let c = 0; c < 3; c++) {
        const m = r * 11;
        const flat = !M[m + 5 + c] && !M[m + 8 + c];
        const v = M[m + 2 + c] + (rate * S[r * 3 + c]) / n[r];
        M[m + 2 + c] = flat ? Math.max(0, Math.min(255, v)) : v;
      }
}

/**
 * 边上的碎条：颜色夹在两侧之间的小块，其实是抗锯齿留下的。并进更像的那一侧，
 * 差的那一点交给几何闭环挪边界来补；要挪超过 move 像素的不动。
 * M：fitModels 的结果；area：只看多小的块（原图像素）；tau：允许偏离「两侧连线」的平方误差
 */
export function sandwich(L, k, M, w, h, Q, { area = 60, move = 0.6, tau = 60, bleed = 0 } = {}) {
  const cnt = new Int32Array(k);
  for (let i = 0; i < w * h; i++) cnt[L[i]]++;
  const lim = area * Q * Q;
  const near = new Map();
  const add = (a, b) => {
    if (cnt[a] > lim) return;
    let m = near.get(a);
    if (!m) near.set(a, (m = new Map()));
    m.set(b, (m.get(b) || 0) + 1);
  };
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const a = L[i];
      if (x < w - 1 && L[i + 1] !== a) {
        add(a, L[i + 1]);
        add(L[i + 1], a);
      }
      if (y < h - 1 && L[i + w] !== a) {
        add(a, L[i + w]);
        add(L[i + w], a);
      }
    }
  const at = (r, x, y, c) => M[r * 11 + 2 + c] + M[r * 11 + 5 + c] * (x - M[r * 11]) + M[r * 11 + 8 + c] * (y - M[r * 11 + 1]);
  const to = new Int32Array(k).fill(-1);
  const lock = new Uint8Array(k);
  let done = 0;
  for (const [r, m] of [...near].sort((p, q) => cnt[p[0]] - cnt[q[0]] || p[0] - q[0])) {
    if (lock[r]) continue;
    const x = M[r * 11];
    const y = M[r * 11 + 1];
    const n = cnt[r];
    let per = 0;
    for (const v of m.values()) per += v;
    const side = [...m]
      .filter(([q, len]) => to[q] < 0 && cnt[q] > n * (bleed && n / len / Q <= bleed ? 0.3 : 1) && len > per * 0.08)
      .sort((p, q) => q[1] - p[1] || p[0] - q[0])
      .slice(0, 5);
    let best = 1;
    let pick = -1;
    let other = -1;
    for (const [a] of side)
      for (const [b, len] of side) {
        if (a === b) continue;
        let ab = 0;
        let ar = 0;
        let rr = 0;
        for (let c = 0; c < 3; c++) {
          const p = at(a, x, y, c);
          const u = at(b, x, y, c) - p;
          const v = M[r * 11 + 2 + c] - p;
          ab += u * u;
          ar += u * v;
          rr += v * v;
        }
        if (ab < 400) continue;
        let t = ar / ab;
        let off = Math.max(0, rr - t * ar);
        if (n / len / Q <= bleed) {
          // JPEG 的颜色只存一半分辨率，深浅对、颜色淡的窄条是颜色洇开了：主要看深浅对不对得上
          const luma = (f) => 0.299 * f(0) + 0.587 * f(1) + 0.114 * f(2);
          const yu = luma((c) => at(b, x, y, c) - at(a, x, y, c));
          const yv = luma((c) => M[r * 11 + 2 + c] - at(a, x, y, c));
          if (Math.abs(yu) > 30 && yv / yu > -0.15 && yv / yu < 0.6) {
            t = yv / yu;
            off *= 0.2;
          }
        }
        if (t < -0.15 || t > 0.6) continue;
        const shift = (Math.abs(t) * n) / len / Q;
        if (shift > move) continue;
        const s = off / tau + 0.3 * (shift / move);
        if (s < best) {
          best = s;
          pick = a;
          other = b;
        }
      }
    if (pick < 0) continue;
    to[r] = pick;
    lock[pick] = lock[other] = 1;
    done++;
  }
  if (done) for (let i = 0; i < w * h; i++) if (to[L[i]] >= 0) L[i] = to[L[i]];
  return done;
}

/** 原图分辨率上的走向场：三通道结构张量，再沿自身走向平滑两遍，得到连贯的线条方向 */
function flowField(ch, W, H) {
  const N = W * H;
  let A = new Float32Array(N);
  let B = new Float32Array(N);
  let C = new Float32Array(N);
  for (const f of toFeat(...ch).map((c) => blur(c, W, H, 0.6)))
    for (let y = 1; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        const gx = (3 * (f[i - W + 1] - f[i - W - 1]) + 10 * (f[i + 1] - f[i - 1]) + 3 * (f[i + W + 1] - f[i + W - 1])) / 32;
        const gy = (3 * (f[i + W - 1] - f[i - W - 1]) + 10 * (f[i + W] - f[i - W]) + 3 * (f[i + W + 1] - f[i - W + 1])) / 32;
        A[i] += gx * gx;
        B[i] += gx * gy;
        C[i] += gy * gy;
      }
  [A, B, C] = [A, B, C].map((c) => blur(c, W, H, 0.9));
  const tx = new Float32Array(N);
  const ty = new Float32Array(N);
  const aim = () => {
    for (let i = 0; i < N; i++) {
      const th = 0.5 * Math.atan2(2 * B[i], A[i] - C[i]); // 梯度方向，线条走向与它垂直
      tx[i] = -Math.sin(th);
      ty[i] = Math.cos(th);
    }
  };
  aim();
  const G = [0, 1, 2, 3, 4, 5].map((q) => Math.exp((-q * q) / 12));
  for (let p = 0; p < 2; p++) {
    const a = new Float32Array(N);
    const b = new Float32Array(N);
    const c = new Float32Array(N);
    for (let y = 0, i = 0; y < H; y++)
      for (let x = 0; x < W; x++, i++) {
        let s = 1;
        let sa = A[i];
        let sb = B[i];
        let sc = C[i];
        for (let sg = 1; sg >= -1; sg -= 2) {
          let X = x;
          let Y = y;
          let dx = tx[i] * sg;
          let dy = ty[i] * sg;
          for (let q = 1; q <= 5; q++) {
            X += dx;
            Y += dy;
            const xi = Math.round(X);
            const yi = Math.round(Y);
            if (xi < 0 || yi < 0 || xi >= W || yi >= H) break;
            const j = yi * W + xi;
            const turn = tx[j] * dx + ty[j] * dy;
            if (turn < 0.85 && turn > -0.85) break;
            dx = turn < 0 ? -tx[j] : tx[j];
            dy = turn < 0 ? -ty[j] : ty[j];
            s += G[q];
            sa += A[j] * G[q];
            sb += B[j] * G[q];
            sc += C[j] * G[q];
          }
        }
        a[i] = sa / s;
        b[i] = sb / s;
        c[i] = sc / s;
      }
    A = a;
    B = b;
    C = c;
    aim();
  }
  return { A, B, C };
}

/**
 * 沿线条走向平滑（在放大图上做）：细斜线每跨一列像素就明暗起伏一次，直接描会成串珠；
 * 顺着它的走向（跟着弯）求平均就连贯了。走到转折、线头、颜色差太多的地方停。
 * sigma：平滑多长（原图像素）；range：颜色差多少算「另一样东西」，相对当地反差；range2 用于反差大的墨线
 */
export function flow(U, ch, W, H, Q, { sigma = 3, range = 0.25, range2 = 0.5, fine = null } = {}) {
  const N = W * H;
  const w = W * Q;
  const h = H * Q;
  const f = flowField(ch, W, H);
  const R = 2; // 走向表的分辨率：每个原图像素 2 格
  const rw = W * R;
  const rh = H * R;
  const tx = new Float32Array(rw * rh);
  const ty = new Float32Array(rw * rh);
  const wt = new Float32Array(rw * rh);
  for (let y = 0, i = 0; y < rh; y++) {
    const fy = Math.max(0, Math.min(H - 1.001, (y + 0.5) / R - 0.5));
    const y0 = fy | 0;
    const v = fy - y0;
    for (let x = 0; x < rw; x++, i++) {
      const fx = Math.max(0, Math.min(W - 1.001, (x + 0.5) / R - 0.5));
      const x0 = fx | 0;
      const u = fx - x0;
      const p = y0 * W + x0;
      const q0 = (1 - u) * (1 - v);
      const q1 = u * (1 - v);
      const q2 = (1 - u) * v;
      const q3 = u * v;
      const a = f.A[p] * q0 + f.A[p + 1] * q1 + f.A[p + W] * q2 + f.A[p + W + 1] * q3;
      const b = f.B[p] * q0 + f.B[p + 1] * q1 + f.B[p + W] * q2 + f.B[p + W + 1] * q3;
      const c = f.C[p] * q0 + f.C[p + 1] * q1 + f.C[p + W] * q2 + f.C[p + W + 1] * q3;
      const th = 0.5 * Math.atan2(2 * b, a - c);
      const sure = Math.hypot(a - c, 2 * b) / (a + c + 0.15);
      tx[i] = -Math.sin(th);
      ty[i] = Math.cos(th);
      wt[i] = Math.max(0, Math.min(1, (sure - 0.55) / 0.3)) * Math.max(0, Math.min(1, (a + c - 0.25) / 0.75));
    }
  }
  // 当地反差 → 颜色容差
  const tolr = new Float32Array(N);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let m = 0;
      for (const c of ch) {
        let lo = 1e9;
        let hi = -1e9;
        for (let v = Math.max(0, y - 2); v <= Math.min(H - 1, y + 2); v++)
          for (let u = Math.max(0, x - 2); u <= Math.min(W - 1, x + 2); u++) {
            const t = c[v * W + u];
            if (t < lo) lo = t;
            if (t > hi) hi = t;
          }
        m = Math.max(m, hi - lo);
      }
      const k = range + (range2 - range) * Math.max(0, Math.min(1, (m - 55) / 65));
      tolr[y * W + x] = 1 / (2 * (k * Math.max(10, m)) ** 2);
    }
  const O = U.map((c) => c.slice());
  const st = 0.5; // 步长（原图像素）
  const n = Math.ceil((2.4 * sigma) / st);
  const g = Float64Array.from({ length: n + 1 }, (_, i) => Math.exp(-((i * st) ** 2) / (2 * sigma ** 2)));
  const [u0, u1, u2] = U;
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const j0 = (((y * R) / Q) | 0) * rw + (((x * R) / Q) | 0);
      const k = wt[j0];
      if (k < 0.05) continue;
      const ir = tolr[((y / Q) | 0) * W + ((x / Q) | 0)];
      const c0 = u0[i];
      const c1 = u1[i];
      const c2 = u2[i];
      let s = 1;
      let s0 = c0;
      let s1 = c1;
      let s2 = c2;
      for (let sg = 1; sg >= -1; sg -= 2) {
        let X = (x + 0.5) / Q;
        let Y = (y + 0.5) / Q;
        let dx = tx[j0] * sg;
        let dy = ty[j0] * sg;
        for (let q = 1; q <= n; q++) {
          // 中点法走一步，弯线不会越走越偏
          const mx = X + dx * st * 0.5;
          const my = Y + dy * st * 0.5;
          if (mx < 0 || my < 0 || mx >= W || my >= H) break;
          const j = ((my * R) | 0) * rw + ((mx * R) | 0);
          const turn = tx[j] * dx + ty[j] * dy;
          if (turn < 0.9 && turn > -0.9) break;
          dx = turn < 0 ? -tx[j] : tx[j];
          dy = turn < 0 ? -ty[j] : ty[j];
          X += dx * st;
          Y += dy * st;
          if (X < 0 || Y < 0 || X >= W || Y >= H) break;
          const c = wt[((Y * R) | 0) * rw + ((X * R) | 0)];
          if (c < 0.05) break;
          const z = ((Y * Q) | 0) * w + ((X * Q) | 0);
          const a = u0[z];
          const b = u1[z];
          const d = u2[z];
          const m = g[q] * Math.min(1, c * 2) * Math.exp(-((a - c0) ** 2 + (b - c1) ** 2 + (d - c2) ** 2) * ir);
          s += m;
          s0 += a * m;
          s1 += b * m;
          s2 += d * m;
        }
      }
      O[0][i] = c0 + (s0 / s - c0) * k;
      O[1][i] = c1 + (s1 / s - c1) * k;
      O[2][i] = c2 + (s2 / s - c2) * k;
    }
  return O;
}

/**
 * 去 JPEG 蚊噪：强边旁边的平地上有 ±4–8 级的毛刺，直接描会变成皮肤、天空上的碎斑。
 * 它只出现在含强边的 8×8 压缩块里，所以只动这些块里「周围多数像素颜色相近」的平坦像素；有结构的地方不碰
 */
export function dering(ch, W, H, sig = 7) {
  const out = ch.map((c) => c.slice());
  const [r, g, b] = ch;
  const k2 = 1 / (2 * sig * sig);
  const near = (1.8 * sig) ** 2;
  for (let by = 0; by < H; by += 8)
    for (let bx = 0; bx < W; bx += 8) {
      const x1 = Math.min(W, bx + 8);
      const y1 = Math.min(H, by + 8);
      let span = 0;
      for (const c of ch) {
        let lo = 1e9;
        let hi = -1e9;
        for (let y = by; y < y1; y++)
          for (let x = bx; x < x1; x++) {
            const v = c[y * W + x];
            if (v < lo) lo = v;
            if (v > hi) hi = v;
          }
        span = Math.max(span, hi - lo);
      }
      if (span < 32) continue;
      for (let y = by; y < y1; y++)
        for (let x = bx; x < x1; x++) {
          const i = y * W + x;
          let s = 0;
          let all = 0;
          let same = 0;
          let sr = 0;
          let sg = 0;
          let sb = 0;
          for (let v = Math.max(0, y - 2); v <= Math.min(H - 1, y + 2); v++)
            for (let u = Math.max(0, x - 2); u <= Math.min(W - 1, x + 2); u++) {
              const j = v * W + u;
              const d = (r[j] - r[i]) ** 2 + (g[j] - g[i]) ** 2 + (b[j] - b[i]) ** 2;
              const m = Math.exp(-d * k2);
              all++;
              if (d < near) same++;
              s += m;
              sr += r[j] * m;
              sg += g[j] * m;
              sb += b[j] * m;
            }
          if (same < all * 0.55) continue;
          out[0][i] = sr / s;
          out[1][i] = sg / s;
          out[2][i] = sb / s;
        }
    }
  return out;
}
