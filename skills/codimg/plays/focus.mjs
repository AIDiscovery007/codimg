/* 找一张画的焦点（多半是眼睛），几个玩法共用。都不碰页面，后台线程里也能跑 */

/** 平均模糊两遍，近似高斯。r 是半径 */
function codimgBlur(a, w, h, r, times = 2) {
  let s = a;
  const n = 2 * r + 1;
  for (let k = 0; k < times; k++) {
    const t = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const o = y * w;
      let v = s[o] * (r + 1);
      for (let i = 1; i <= r; i++) v += s[o + Math.min(w - 1, i)];
      for (let x = 0; x < w; x++) {
        t[o + x] = v / n;
        v += s[o + Math.min(w - 1, x + r + 1)] - s[o + Math.max(0, x - r)];
      }
    }
    const u = new Float32Array(w * h);
    const c = new Float32Array(w);
    for (let x = 0; x < w; x++) c[x] = t[x] * (r + 1);
    for (let i = 1; i <= r; i++) for (let x = 0, o = Math.min(h - 1, i) * w; x < w; x++) c[x] += t[o + x];
    for (let y = 0; y < h; y++) {
      const [o, p, q] = [y * w, Math.min(h - 1, y + r + 1) * w, Math.max(0, y - r) * w];
      for (let x = 0; x < w; x++) {
        u[o + x] = c[x] / n;
        c[x] += t[p + x] - t[q + x];
      }
    }
    s = u;
  }
  return s;
}

/** 焦点：最像眼睛的地方，一圈的明暗都朝着同一个圆心。每个点沿自己的明暗方向给圆心投票，票最集中的就是；
    旁边差不多高、差不多像的还有一个，就是一双。没有眼睛的画，这样找到的也是最抓人的圆东西。
    单给它一张固定大小的小图，窗口大小不同，找到的才是同一处。返回一两个 [x, y]，是画里的比例；p 是有多像，0.4 以下基本是瞎猜 */
function codimgEyes({ px, w: hw, h: hh }) {
  const a0 = new Float32Array(hw * hh);
  for (let i = 0; i < a0.length; i++) a0[i] = px[i * 4] * 0.3 + px[i * 4 + 1] * 0.6 + px[i * 4 + 2] * 0.1;
  const d_ = (v) => 90 / (v + 45); // 暗处的反差要放大了看
  const g = codimgBlur(a0, hw, hh, 1, 1);
  const [gx, gy, gm] = [new Float32Array(hw * hh), new Float32Array(hw * hh), new Float32Array(hw * hh)];
  for (let y = 1; y < hh - 1; y++)
    for (let x = 1; x < hw - 1; x++) {
      const i = y * hw + x;
      const [a, b] = [g[i + 1] - g[i - 1], g[i + hw] - g[i - hw]];
      const m = Math.hypot(a, b);
      if (m < 6) continue;
      gx[i] = a / m;
      gy[i] = b / m;
      gm[i] = Math.min(1, (m * d_(g[i])) / 40);
    }
  const total = new Float32Array(hw * hh);
  const U = Math.max(hw, hh);
  for (const f of [0.007, 0.011, 0.017, 0.026, 0.04]) {
    const r = Math.max(2, U * f);
    const v = new Float32Array(hw * hh);
    for (let i = 0; i < v.length; i++) {
      if (!gm[i]) continue;
      const [x, y] = [i % hw, (i / hw) | 0];
      // 眼珠比四周暗：明暗从圆心往外变亮，圆心在反方向
      const [X, Y] = [Math.round(x - gx[i] * r), Math.round(y - gy[i] * r)];
      if (X >= 0 && Y >= 0 && X < hw && Y < hh) v[Y * hw + X] += gm[i];
    }
    const b = codimgBlur(v, hw, hh, Math.max(1, Math.round(r * 0.22)), 2);
    const n = (2 * Math.max(1, Math.round(r * 0.22)) + 1) ** 2 / (6.283 * r);
    for (let i = 0; i < b.length; i++) total[i] += (b[i] * n) ** 2;
  }
  const s = codimgBlur(total, hw, hh, Math.max(1, Math.round(U * 0.006)), 2);
  const best = (near) => {
    let top = -1;
    let at = null;
    for (let y = 4; y < hh - 4; y++)
      for (let x = 4; x < hw - 4; x++) {
        const [u, v] = [x / hw - 0.5, y / hh - 0.36]; // 脸多半在中间偏上
        let q = s[y * hw + x] * Math.exp(-(u * u * 5 + v * v * 8));
        if (near) {
          const [a, b] = [Math.abs(x - near[0]) / U, Math.abs(y - near[1]) / U];
          if (a < 0.05 || a > 0.42 || b > a * 0.45) q = 0;
        }
        if (q > top) (top = q), (at = [x, y]);
      }
    return [at, top];
  };
  const [one, p] = best();
  const [two, q] = best(one);
  const at = (q > p * 0.5 ? [one, two] : [one]).map((v) => [v[0] / hw, v[1] / hh]);
  // 得是一双，两只都差不多是整圈的明暗才算有把握。灯、车轮、招牌凑成的一对多半只有半圈；宁可漏掉，漏了也只是照普通路程绣
  return { at, p, sure: at.length > 1 && p > 1.35 };
}
export { codimgBlur, codimgEyes };
