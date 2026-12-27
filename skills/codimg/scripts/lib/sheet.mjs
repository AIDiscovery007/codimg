// 拼图工具：缩放、贴图、画框、写小字。只服务于给人和 agent 看的对照图
const G = {
  0: [7, 5, 5, 5, 7],
  1: [2, 6, 2, 2, 7],
  2: [7, 1, 7, 4, 7],
  3: [7, 1, 7, 1, 7],
  4: [5, 5, 7, 1, 1],
  5: [7, 4, 7, 1, 7],
  6: [7, 4, 7, 5, 7],
  7: [7, 1, 2, 2, 2],
  8: [7, 5, 7, 5, 7],
  9: [7, 5, 7, 1, 7],
  '-': [0, 0, 7, 0, 0],
  '.': [0, 0, 0, 0, 2],
  ',': [0, 0, 0, 2, 4],
  ':': [0, 2, 0, 2, 0],
  ' ': [0, 0, 0, 0, 0],
  '#': [5, 7, 5, 7, 5],
  '+': [0, 2, 7, 2, 0],
  '/': [1, 1, 2, 4, 4],
  '%': [5, 1, 2, 4, 5],
  x: [0, 5, 2, 5, 0],
  A: [2, 5, 7, 5, 5],
  B: [6, 5, 6, 5, 6],
  C: [3, 4, 4, 4, 3],
  R: [6, 5, 6, 5, 5],
  E: [7, 4, 6, 4, 7],
  F: [7, 4, 6, 4, 4],
  O: [7, 5, 5, 5, 7],
  U: [5, 5, 5, 5, 7],
  T: [7, 2, 2, 2, 2],
  D: [6, 5, 5, 5, 6],
  I: [7, 2, 2, 2, 7],
};
export class Sheet {
  constructor(w, h, bg = [28, 30, 34]) {
    this.w = w;
    this.h = h;
    this.px = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      this.px[i * 3] = bg[0];
      this.px[i * 3 + 1] = bg[1];
      this.px[i * 3 + 2] = bg[2];
    }
  }
  rect(x, y, w, h, c) {
    for (let j = Math.max(0, y | 0); j < Math.min(this.h, y + h); j++)
      for (let i = Math.max(0, x | 0); i < Math.min(this.w, x + w); i++) {
        const o = (j * this.w + i) * 3;
        this.px[o] = c[0];
        this.px[o + 1] = c[1];
        this.px[o + 2] = c[2];
      }
  }
  frame(x, y, w, h, c, t = 2) {
    this.rect(x, y, w, t, c);
    this.rect(x, y + h - t, w, t, c);
    this.rect(x, y, t, h, c);
    this.rect(x + w - t, y, t, h, c);
  }
  text(s, x, y, c = [255, 255, 255], k = 2, bg = [0, 0, 0]) {
    s = String(s);
    if (bg) this.rect(x - k, y - k, s.length * 4 * k + k, 7 * k, bg);
    for (const ch of s) {
      const g = G[ch] || G[ch.toUpperCase()] || G[' '];
      for (let r = 0; r < 5; r++) for (let b = 0; b < 3; b++) if ((g[r] >> (2 - b)) & 1) this.rect(x + b * k, y + r * k, k, k, c);
      x += 4 * k;
    }
  }
  /** 贴 im 的 [sx,sy,sw,sh] 到 (x,y)。缩小用面积平均；放大默认最近邻（看得到真实像素），smooth 时用双三次插值（看得清形状） */
  blit(im, x, y, w, h, sx = 0, sy = 0, sw = im.w, sh = im.h, smooth = false) {
    const ch = im.ch || 4,
      kx = sw / w,
      ky = sh / h;
    if (smooth && kx < 1 && ky < 1) return this.cubic(im, x, y, w, h, sx, sy, kx, ky, ch);
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const X = x + i,
          Y = y + j;
        if (X < 0 || Y < 0 || X >= this.w || Y >= this.h) continue;
        const a = sx + i * kx,
          b = sy + j * ky,
          x0 = Math.floor(a + 1e-6),
          y0 = Math.floor(b + 1e-6),
          x1 = Math.max(x0 + 1, Math.ceil(a + kx - 1e-6)),
          y1 = Math.max(y0 + 1, Math.ceil(b + ky - 1e-6));
        let r = 0,
          g = 0,
          c = 0,
          n = 0;
        const mx = kx > 1 ? x1 : x0 + 1,
          my = ky > 1 ? y1 : y0 + 1;
        for (let v = y0; v < my; v++)
          for (let u = x0; u < mx; u++) {
            if (u < 0 || v < 0 || u >= im.w || v >= im.h) continue;
            const o = (v * im.w + u) * ch,
              al = ch === 4 ? im.px[o + 3] / 255 : 1,
              k = ((u >> 3) + (v >> 3)) & 1 ? 150 : 110;
            r += im.px[o] * al + k * (1 - al);
            g += im.px[o + 1] * al + k * (1 - al);
            c += im.px[o + 2] * al + k * (1 - al);
            n++;
          }
        if (n) {
          const o = (Y * this.w + X) * 3;
          this.px[o] = r / n;
          this.px[o + 1] = g / n;
          this.px[o + 2] = c / n;
        }
      }
  }
  cubic(im, x, y, w, h, sx, sy, kx, ky, ch) {
    const taps = (n, start, k, max) =>
      Array.from({ length: n }, (_, i) => {
        const p = start + (i + 0.5) * k - 0.5;
        const b = Math.floor(p);
        const t = p - b;
        const f = [((2 - t) * t - 1) * t * 0.5, ((3 * t - 5) * t * t + 2) * 0.5, ((4 - 3 * t) * t + 1) * t * 0.5, (t - 1) * t * t * 0.5];
        return f.map((v, j) => [Math.max(0, Math.min(max - 1, b - 1 + j)), v]);
      });
    const X = taps(w, sx, kx, im.w);
    const Y = taps(h, sy, ky, im.h);
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const [px, py] = [x + i, y + j];
        if (px < 0 || py < 0 || px >= this.w || py >= this.h) continue;
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        for (const [v, fy] of Y[j])
          for (const [u, fx] of X[i]) {
            const o = (v * im.w + u) * ch;
            const al = ch === 4 ? im.px[o + 3] / 255 : 1;
            const f = fx * fy;
            r += im.px[o] * al * f;
            g += im.px[o + 1] * al * f;
            b += im.px[o + 2] * al * f;
            a += al * f;
          }
        const back = (((i >> 4) + (j >> 4)) & 1 ? 150 : 110) * (1 - Math.max(0, Math.min(1, a)));
        const o = (py * this.w + px) * 3;
        [r, g, b].forEach((v, c) => (this.px[o + c] = Math.max(0, Math.min(255, Math.round(v + back)))));
      }
  }
}
/** 面积平均缩到指定尺寸 */
export function resize(im, w, h) {
  if (im.w === w && im.h === h) return im;
  const kx = im.w / w,
    ky = im.h / h,
    o = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let a = 0,
        r = 0,
        g = 0,
        b = 0,
        al = 0;
      const x0 = x * kx,
        x1 = (x + 1) * kx,
        y0 = y * ky,
        y1 = (y + 1) * ky;
      for (let v = Math.floor(y0); v < y1 - 1e-6; v++) {
        const wy = Math.min(v + 1, y1) - Math.max(v, y0);
        for (let u = Math.floor(x0); u < x1 - 1e-6; u++) {
          const wx = (Math.min(u + 1, x1) - Math.max(u, x0)) * wy,
            q = (Math.min(im.h - 1, v) * im.w + Math.min(im.w - 1, u)) * 4;
          r += im.rgba[q] * wx;
          g += im.rgba[q + 1] * wx;
          b += im.rgba[q + 2] * wx;
          al += im.rgba[q + 3] * wx;
          a += wx;
        }
      }
      const q = (y * w + x) * 4;
      o[q] = r / a + 0.5; // Uint8Array 只会舍去小数，先加半格就是四舍五入
      o[q + 1] = g / a + 0.5;
      o[q + 2] = b / a + 0.5;
      o[q + 3] = al / a + 0.5;
    }
  return { w, h, rgba: o };
}
export const heat = (t) => {
  t = Math.max(0, Math.min(1, t));
  return [255 * Math.min(1, t * 2.4), 255 * Math.max(0, Math.min(1, t * 2.4 - 0.8)), 255 * Math.max(0, t * 3 - 2)];
};
