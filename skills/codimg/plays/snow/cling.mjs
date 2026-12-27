// 特写里挂在睫毛、眉毛、发丝上的零星雪片：找又细又暗、大致横着的线，沿着线撒几片
import { shrink } from './ledge.mjs';

const LONG = 900; // 用多大的图找，长边多少像素

/** 返回 [[x, y, 有多近, 积到几成才挂上]…]，都是 0 到 1，x、y 以画的长边为 1；画离得远就一片也不挂 */
export function cling(im, M, zoom, seed) {
  if (zoom < 1.2) return [];
  let s = seed * 7919 + 11;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const k = Math.min(1, LONG / Math.max(im.w, im.h));
  const [w, h] = [Math.round(im.w * k), Math.round(im.h * k)];
  const [r, g, b] = shrink(im, w, h);
  const L = r.map((v, i) => v * 0.3 + g[i] * 0.6 + b[i] * 0.1);
  const near = (x, y) => M.near[Math.floor(((y + 0.5) * M.h) / h) * M.w + Math.floor(((x + 0.5) * M.w) / w)];
  const spots = [];
  const m = 15;
  for (let y = m; y < h - m; y++)
    for (let x = m; x < w - m; x++) {
      const v = L[y * w + x];
      const d = near(x, y);
      if (v > 120 || d < 0.45) continue;
      // 线的上下两侧都比它亮。线有粗有细，横的、斜一点的都试，越斜越挂不住
      let best = 0;
      for (const lean of [-0.7, -0.35, 0, 0.35, 0.7]) {
        const q = Math.round(7 * lean);
        if (Math.min(L[(y - q) * w + x + 7], L[(y + q) * w + x - 7]) > v + 25) continue; // 左右都不黑的是个点（瞳孔），不是线
        for (const t of [2, 4, 7]) {
          const u = Math.round(t * lean);
          best = Math.max(best, (Math.min(L[(y - t) * w + x - u], L[(y + t) * w + x + u]) - v) * (1 - Math.abs(lean) * 0.5));
        }
      }
      const c = (best * 90) / (v + 45); // 暗处的反差要放大了看
      if (c <= 45) continue;
      // 上面不远还有一条一样黑的，就是被它遮着的（眼珠在睫毛底下）
      let [gap, under] = [false, false];
      for (let q = 3; q < 15 && !under; q++) {
        const e = L[(y - q) * w + x] - v;
        if (e > 30) gap = true;
        else if (gap && e < 12) under = true;
      }
      if (!under) spots.push([x, y, d, c]);
    }
  // 反差越大越容易挂住；隔开一点，别挤成一条白线
  const out = [];
  for (let t = 0; t < 9000 && out.length < 90 && spots.length; t++) {
    const [x, y, d, c] = spots[Math.floor(rnd() * spots.length)];
    if (rnd() > (c / 130) ** 2) continue;
    const gap = (0.005 + 0.03 * rnd() ** 2) * Math.max(w, h);
    if (out.some(([X, Y]) => Math.hypot(X - x, Y - y) < gap)) continue;
    out.push([x, y - 1, d, rnd()]);
  }
  return out.map(([x, y, d, q]) => [(x + 0.5) / Math.max(w, h), (y + 0.5) / Math.max(w, h), d, q]);
}
