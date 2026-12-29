/* 走向：看一张画处处往哪走，几个玩法共用。头发、皮毛、水纹这些有纹理的地方听画的，平的地方从四周接过来。都不碰页面，后台线程里也能跑。
   方向存成倍角的 (cos2θ, sin2θ)，因为线没有头尾之分，转半圈还是它自己。
   三步接着用：codimgEdges 看哪边明暗变得快，糊一糊；codimgSlant 说每一格往哪走、信几成；codimgSpread 把不信的地方抹顺 */

/** 每四格并成一格 */
function codimgHalf(a, w, h) {
  const [W, H] = [(w + 1) >> 1, (h + 1) >> 1];
  const b = new Float32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const [x1, y1] = [Math.min(w - 1, 2 * x + 1), Math.min(h - 1, 2 * y + 1)];
      b[y * W + x] = (a[2 * y * w + 2 * x] + a[2 * y * w + x1] + a[y1 * w + 2 * x] + a[y1 * w + x1]) / 4;
    }
  return b;
}

/** 红绿蓝三层（先各自糊一点）合起来，明暗往哪边变、变得多快：[xx, yy, xy] */
function codimgEdges(rgb, w, h) {
  const [xx, yy, xy] = [0, 1, 2].map(() => new Float32Array(w * h));
  rgb.forEach((C, c) => {
    const k = [0.35, 0.5, 0.15][c];
    for (let y = 0; y < h; y++) {
      const [u, m, d] = [Math.max(0, y - 1) * w, y * w, Math.min(h - 1, y + 1) * w];
      for (let x = 0; x < w; x++) {
        const [l, r] = [Math.max(0, x - 1), Math.min(w - 1, x + 1)];
        const gx = (C[u + r] + 2 * C[m + r] + C[d + r] - C[u + l] - 2 * C[m + l] - C[d + l]) / 8;
        const gy = (C[d + l] + 2 * C[d + x] + C[d + r] - C[u + l] - 2 * C[u + x] - C[u + r]) / 8;
        xx[m + x] += k * gx * gx;
        yy[m + x] += k * gy * gy;
        xy[m + x] += k * gx * gy;
      }
    }
  });
  return [xx, yy, xy];
}

/** 每一格的走向，乘上信它几成。trust(方向有多齐, 一共多强, 第几格) 返回 0 到 1。返回 [X, Y, 信几成] */
function codimgSlant([xx, yy, xy], trust) {
  const N = xx.length;
  const [X, Y, Q] = [new Float32Array(N), new Float32Array(N), new Float32Array(N)];
  for (let i = 0; i < N; i++) {
    const [a, b] = [yy[i] - xx[i], -2 * xy[i]];
    const m = Math.hypot(a, b);
    const t = m > 0 ? trust(m, xx[i] + yy[i], i) : 0;
    Q[i] = t + 0.0004; // 一点主意都没有的画（整片平涂）也要有个走向：斜着，像缎面
    X[i] = (m > 0 ? (a / m) * t : 0) + 0.0004 * 0.17;
    Y[i] = (m > 0 ? (b / m) * t : 0) - 0.0004 * 0.98;
  }
  return [X, Y, Q];
}

/** 从最粗的一级往细里解：贴着 codimgSlant 给的，又要处处和邻居差不多。stiff 越大越顺，太大眉眼就被带跑了。
    返回 [ux, uy]，长短是附近有多齐；只要方向就加 unit */
function codimgSpread([X, Y, Q], w, h, stiff, unit) {
  const lv = [{ w, h, X, Y, Q }];
  while (Math.min(lv.at(-1).w, lv.at(-1).h) > 4) {
    const a = lv.at(-1);
    lv.push({ w: (a.w + 1) >> 1, h: (a.h + 1) >> 1, X: codimgHalf(a.X, a.w, a.h), Y: codimgHalf(a.Y, a.w, a.h), Q: codimgHalf(a.Q, a.w, a.h) });
  }
  let ux, uy;
  for (let l = lv.length - 1; l >= 0; l--) {
    const { w: W, h: H, X, Y, Q } = lv[l];
    let [a, b] = [new Float32Array(W * H), new Float32Array(W * H)];
    if (ux) {
      const c = lv[l + 1];
      for (let y = 0; y < H; y++) {
        const fy = Math.min(c.h - 1, Math.max(0, (y - 0.5) / 2));
        const y0 = fy | 0;
        const y1 = Math.min(c.h - 1, y0 + 1);
        for (let x = 0; x < W; x++) {
          const fx = Math.min(c.w - 1, Math.max(0, (x - 0.5) / 2));
          const x0 = fx | 0;
          const x1 = Math.min(c.w - 1, x0 + 1);
          const [s, t] = [fx - x0, fy - y0];
          const [k0, k1, k2, k3] = [(1 - s) * (1 - t), s * (1 - t), (1 - s) * t, s * t];
          const [i0, i1, i2, i3] = [y0 * c.w + x0, y0 * c.w + x1, y1 * c.w + x0, y1 * c.w + x1];
          a[y * W + x] = ux[i0] * k0 + ux[i1] * k1 + ux[i2] * k2 + ux[i3] * k3;
          b[y * W + x] = uy[i0] * k0 + uy[i1] * k1 + uy[i2] * k2 + uy[i3] * k3;
        }
      }
    } else for (let i = 0; i < W * H; i++) (a[i] = X[i] / Q[i]), (b[i] = Y[i] / Q[i]);
    for (let k = 0; k < (l ? 12 : 8); k++) {
      const [c, d] = [new Float32Array(W * H), new Float32Array(W * H)];
      const z = stiff / 4;
      for (let y = 0; y < H; y++) {
        const [o, u, v] = [y * W, Math.max(0, y - 1) * W, Math.min(H - 1, y + 1) * W];
        for (let x = 0; x < W; x++) {
          const [p, q] = [x ? x - 1 : 0, x < W - 1 ? x + 1 : x];
          const i = o + x;
          const n = Q[i] + stiff;
          c[i] = (X[i] + z * (a[o + p] + a[o + q] + a[u + x] + a[v + x])) / n;
          d[i] = (Y[i] + z * (b[o + p] + b[o + q] + b[u + x] + b[v + x])) / n;
        }
      }
      [a, b] = [c, d];
    }
    [ux, uy] = [a, b];
  }
  if (unit)
    for (let i = 0; i < w * h; i++) {
      const m = Math.hypot(ux[i], uy[i]) || 1;
      ux[i] /= m;
      uy[i] /= m;
    }
  return [ux, uy];
}
export { codimgEdges, codimgSlant, codimgSpread };
