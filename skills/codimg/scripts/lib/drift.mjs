// 同一块内容在两张图里错开了多少：先整像素地试着挪，再用梯度解出小数部分。
// 用来把「这里有 336 个像素不同」变成「你的偏右 1px」。

const lum = (im, x, y) => {
  const X = x < 0 ? 0 : x >= im.w ? im.w - 1 : x;
  const Y = y < 0 ? 0 : y >= im.h ? im.h - 1 : y;
  const o = (Y * im.w + X) * 4;
  const a = im.rgba[o + 3] / 255;
  return (im.rgba[o] * 0.299 + im.rgba[o + 1] * 0.587 + im.rgba[o + 2] * 0.114) * a + 238 * (1 - a);
};

/**
 * A 原图、B 我的，box 是 A 里的范围。
 * 返回 {dx, dy, max, was, now}：正数表示 B 偏右 / 偏下；was / now 是挪之前、挪之后的平均平方误差，max 是现在的最大差。
 */
export function drift(A, B, { x, y, w, h }, reach = 4) {
  const x0 = Math.max(0, x - 1);
  const y0 = Math.max(0, y - 1);
  const x1 = Math.min(A.w, x + w + 1);
  const y1 = Math.min(A.h, y + h + 1);
  const n = (x1 - x0) * (y1 - y0);
  if (n <= 0) return null;
  let max = 0;
  const err = (dx, dy, cap = Infinity) => {
    let s = 0;
    for (let j = y0; j < y1 && s < cap; j++)
      for (let i = x0; i < x1; i++) {
        const d = lum(A, i, j) - lum(B, i + dx, j + dy);
        s += d * d;
        if (!dx && !dy && Math.abs(d) > max) max = Math.abs(d);
      }
    return s;
  };
  const was = err(0, 0);
  if (max <= 3) return { dx: 0, dy: 0, max, was: was / n, now: was / n };
  let best = [0, 0, was];
  for (let r = 1; r <= reach; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const e = err(dx, dy, best[2]);
        if (e < best[2] * 0.98) best = [dx, dy, e];
      }
  let [dx, dy, now] = best;
  if (now > n * 0.5) {
    // 小数部分：B 在这一点附近当作平面，解最小二乘
    let a = 0;
    let b = 0;
    let c = 0;
    let p = 0;
    let q = 0;
    for (let j = y0; j < y1; j++)
      for (let i = x0; i < x1; i++) {
        const X = i + dx;
        const Y = j + dy;
        const gx = (lum(B, X + 1, Y) - lum(B, X - 1, Y)) / 2;
        const gy = (lum(B, X, Y + 1) - lum(B, X, Y - 1)) / 2;
        const d = lum(A, i, j) - lum(B, X, Y);
        a += gx * gx;
        b += gx * gy;
        c += gy * gy;
        p += gx * d;
        q += gy * d;
      }
    const det = a * c - b * b;
    if (det > 1e-6 * (a * c + 1)) {
      const u = (c * p - b * q) / det;
      const v = (a * q - b * p) / det;
      if (Math.hypot(u, v) < 1.2) {
        const F = (px, py) => {
          const X = Math.floor(px);
          const Y = Math.floor(py);
          const s = px - X;
          const t = py - Y;
          return (lum(B, X, Y) * (1 - s) + lum(B, X + 1, Y) * s) * (1 - t) + (lum(B, X, Y + 1) * (1 - s) + lum(B, X + 1, Y + 1) * s) * t;
        };
        let e = 0;
        for (let j = y0; j < y1; j++)
          for (let i = x0; i < x1; i++) {
            const d = lum(A, i, j) - F(i + dx + u, j + dy + v);
            e += d * d;
          }
        if (e < now) [dx, dy, now] = [dx + u, dy + v, e];
      }
    }
  }
  return { dx, dy, max, was: was / n, now: now / n };
}

/** 错位说得准才报：返回 [右移, 下移]（像素，一位小数）或 null。fine = 两张图是同一种渲染，半像素的错位也算数 */
export function shifted(d, fine) {
  if (!d || d.max <= 3) return null;
  const whole = Math.max(Math.abs(d.dx), Math.abs(d.dy)) >= 0.6;
  if (d.now >= d.was * (whole ? 0.5 : 0.85)) return null;
  if (!whole && (!fine || Math.hypot(d.dx, d.dy) < 0.12)) return null;
  return [d.dx, d.dy].map((v) => (Math.abs(v) < 0.1 ? 0 : +v.toFixed(1)));
}
