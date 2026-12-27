// 客观对比：MAE / PSNR / SSIM，以及哪些区域最差
export function lum(px, n, ch) {
  const Y = new Float32Array(n);
  for (let i = 0; i < n; i++) Y[i] = 0.299 * px[i * ch] + 0.587 * px[i * ch + 1] + 0.114 * px[i * ch + 2];
  return Y;
}
/** 分离高斯窗 SSIM（σ=1.5），返回整图均值和逐像素图 */
export function ssimMap(A, B, w, h) {
  const fold = (i, n) => {
    if (n === 1) return 0;
    const p = 2 * n - 2;
    i = ((i % p) + p) % p;
    return i < n ? i : p - i;
  };
  const k = [],
    r = 5;
  let s = 0;
  for (let i = -r; i <= r; i++) {
    const g = Math.exp((-i * i) / 4.5);
    k.push(g);
    s += g;
  }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const n = w * h,
    bl = (F) => {
      const t = new Float32Array(n),
        o = new Float32Array(n);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          let v = 0;
          for (let i = -r; i <= r; i++) {
            let X = x + i;
            if (X < 0 || X >= w) X = fold(X, w);
            v += F[y * w + X] * k[i + r];
          }
          t[y * w + x] = v;
        }
      for (let y = 0; y < h; y++)
        for (let i = -r; i <= r; i++) {
          let Y = y + i;
          if (Y < 0 || Y >= h) Y = fold(Y, h);
          const c = k[i + r],
            a = y * w,
            b = Y * w;
          for (let x = 0; x < w; x++) o[a + x] += t[b + x] * c;
        }
      return o;
    };
  const mul = (P, Q) => {
    const o = new Float32Array(n);
    for (let i = 0; i < n; i++) o[i] = P[i] * Q[i];
    return o;
  };
  const ma = bl(A),
    mb = bl(B),
    aa = bl(mul(A, A)),
    bb = bl(mul(B, B)),
    ab = bl(mul(A, B)),
    M = new Float32Array(n),
    C1 = 6.5025,
    C2 = 58.5225;
  let t = 0;
  for (let i = 0; i < n; i++) {
    const a = ma[i],
      b = mb[i],
      va = aa[i] - a * a,
      vb = bb[i] - b * b,
      c = ab[i] - a * b;
    t += M[i] = ((2 * a * b + C1) * (2 * c + C2)) / ((a * a + b * b + C1) * (va + vb + C2));
  }
  return { mean: t / n, map: M };
}
export function compare(A, B, w, h, chA = 4, chB = 4) {
  const n = w * h;
  let se = 0,
    ae = 0;
  const err = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let e = 0;
    for (let k = 0; k < 3; k++) {
      const d = A[i * chA + k] - B[i * chB + k];
      se += d * d;
      e += Math.abs(d);
    }
    err[i] = e / 3;
    ae += e;
  }
  const mse = se / (n * 3),
    s = ssimMap(lum(A, n, chA), lum(B, n, chB), w, h);
  return { mae: ae / (n * 3), psnr: mse < 1e-9 ? 99 : 10 * Math.log10(65025 / mse), ssim: s.mean, err, smap: s.map };
}
