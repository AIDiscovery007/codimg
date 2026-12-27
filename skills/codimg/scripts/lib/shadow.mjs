// 量描边和阴影：读方块四条边外侧一圈一圈的颜色，反推出 CSS 的 border 和 box-shadow。
// box-shadow 的边缘是一条高斯积分曲线：模糊值 B 对应 σ = B / 2，偏移让上下（左右）两边不对称，按这个模型直接拟合。

const phi = (() => {
  // 标准正态分布的累积函数，查表
  const N = 4096;
  const T = new Float64Array(N + 1);
  let s = 0;
  for (let i = 0; i <= N; i++) {
    const x = (i / N) * 8 - 4;
    T[i] = s;
    s += (Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI)) * (8 / N);
  }
  return (x) => (x <= -4 ? 0 : x >= 4 ? 1 : T[Math.round(((x + 4) / 8) * N)]);
})();
const known = new Map(); // 一个页面里的卡片多半用同一种阴影，算一次就够
const PRESET = [
  // 常见的多层阴影，单层拟合不出来，直接对照
  ['0 1px 3px 0 rgba(0,0,0,.1), 0 1px 2px -1px rgba(0,0,0,.1)', [[1, 3, 0, 0.1], [1, 2, -1, 0.1]]],
  ['0 4px 6px -1px rgba(0,0,0,.1), 0 2px 4px -2px rgba(0,0,0,.1)', [[4, 6, -1, 0.1], [2, 4, -2, 0.1]]],
  ['0 10px 15px -3px rgba(0,0,0,.1), 0 4px 6px -4px rgba(0,0,0,.1)', [[10, 15, -3, 0.1], [4, 6, -4, 0.1]]],
  ['0 20px 25px -5px rgba(0,0,0,.1), 0 8px 10px -6px rgba(0,0,0,.1)', [[20, 25, -5, 0.1], [8, 10, -6, 0.1]]],
]; // prettier-ignore

/** 四条边外侧的颜色剖面：side[s][d] = 离边 d+0.5 像素处的平均颜色（只取边的中段，避开圆角） */
function profiles(im, r, far) {
  const at = (x, y) => {
    const o = (y * im.w + x) * 4;
    return [im.rgba[o], im.rgba[o + 1], im.rgba[o + 2]];
  };
  const walk = (horizontal, edge, dir) => {
    const len = horizontal ? r.w : r.h;
    const from = (horizontal ? r.x : r.y) + Math.round(len * 0.3);
    const n = Math.max(1, Math.round(len * 0.4));
    const out = [];
    for (let d = 0; d < far; d++) {
      const p = edge + dir * d;
      if (p < 0 || p >= (horizontal ? im.h : im.w)) break;
      const c = [0, 0, 0];
      let same = 0;
      const first = horizontal ? at(from, p) : at(p, from);
      for (let i = 0; i < n; i++) {
        const v = horizontal ? at(from + i, p) : at(p, from + i);
        for (let k = 0; k < 3; k++) c[k] += v[k] / n;
        if (Math.max(...v.map((u, k) => Math.abs(u - first[k]))) <= 3) same++;
      }
      if (same < n * 0.9) break; // 碰到别的东西了
      out.push(c);
    }
    return out;
  };
  return { 上: walk(true, r.y - 1, -1), 下: walk(true, r.y + r.h, 1), 左: walk(false, r.x - 1, -1), 右: walk(false, r.x + r.w, 1) };
}
const gap = (a, b) => Math.max(...a.map((v, k) => Math.abs(v - b[k])));
const hex = (c) =>
  '#' +
  c
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');

const bright = (c) => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
/** 某条边往外走，走到「回到底色」为止：阴影越远越淡，一旦又变深或突然跳变，就是碰到别的元素了。way = -1 是比底色亮的光晕 */
function outward(v, way) {
  const lum = v.map((c) => bright(c) * way);
  let n = 1;
  let flat = 0;
  for (; n < v.length; n++) {
    const step = lum[n] - lum[n - 1];
    if (n > 1 && step < -0.5) break;
    if (flat >= 3 && step > 1.5) break;
    flat = Math.abs(step) < 0.4 ? flat + 1 : 0;
  }
  return n;
}

/** around = 外面那块底的颜色 [r,g,b]（知道的话）。返回 { css, border, width, shadow, off }；四周没有描边也没有阴影时返回 null。off = 拟合后剩下的最大误差（0–255） */
export function edgeCSS(im, r, around, lossy = false) {
  const side = profiles(im, r, 64);
  const have = ['上', '下', '左', '右'].filter((s) => side[s].length >= 3);
  if (have.length < 3) return null;
  // 描边：四边第一圈颜色一样，而且和再往外一圈断开
  const first = have.map((s) => side[s][0]);
  const run = (s) => {
    let n = 1;
    while (n < 5 && side[s][n] && gap(side[s][n], side[s][0]) <= 1) n++;
    return n;
  };
  const skin = Math.min(...have.map(run));
  let skip = 0;
  if (skin < 5 && first.every((c) => gap(c, first[0]) <= 2)) {
    const next = have.map((s) => side[s][skin]).filter(Boolean);
    const after = have.map((s) => side[s][skin + 1]).filter(Boolean);
    // 阴影是渐渐变淡的；描边和外面之间是断崖
    const cliff = Math.min(...next.map((c) => gap(c, first[0])));
    const slope = after.length === next.length ? Math.max(...after.map((c, i) => gap(c, next[i]))) : 0;
    if (cliff > 3 && cliff > slope * 1.6) skip = skin;
  }
  const border = skip ? `${skip}px solid ${hex(first[0])}` : null;
  const only = border ? { border, width: skip, shadow: null, css: `border: ${border}`, off: 0 } : null;
  // 底色：各边走到头的颜色里最常见的；票数一样取最亮的
  const rest = Object.fromEntries(have.map((s) => [s, side[s].slice(skip)]).filter((e) => e[1].length));
  const way = around && Object.values(rest).filter((v) => bright(v[0]) > bright(around) + 1.5).length >= 2 ? -1 : 1;
  const ends = Object.values(rest).map((v) => v[outward(v, way) - 1]);
  const vote = ends.map((c) => [ends.filter((d) => gap(c, d) <= 1).length + (way * bright(c)) / 1000, c]).sort((a, b) => b[0] - a[0])[0];
  if (!vote) return only;
  // 卡片挨得近时阴影叠在一起，中间露不出真正的底色，用外面那块底的颜色
  const bg = around && vote[0] < 3 && gap(around, vote[1]) < 40 ? around : vote[1];
  const P = {};
  for (const s in rest) {
    const v = rest[s];
    const back = v.findIndex((c) => gap(c, bg) <= 0.6);
    P[s] = v.slice(0, back >= 0 && back < 48 ? Math.min(v.length, back + 3) : outward(v, way));
    let low = Infinity;
    for (let n = 0; n < P[s].length; n++) {
      const g = gap(P[s][n], bg);
      if (g > low + 1) P[s].length = n; // 又离底色远了：碰到别的元素
      low = Math.min(low, g);
    }
  }
  const pts = [];
  let most = 0;
  const lead = [0, 0, 0];
  for (const s in P)
    P[s].forEach((c, d) => {
      const v = c.map((u, k) => bg[k] - u);
      const m = Math.max(...v.map(Math.abs));
      most = Math.max(most, m);
      if (m > 2) for (let k = 0; k < 3; k++) lead[k] += v[k];
      pts.push({ s, d: d + 0.5, v }); // 阴影从描边的外沿算起
    });
  if (most < (lossy ? 5 : 2.01)) return only; // 只差一两级：是取整，或别处阴影的尾巴
  const fine = lossy ? 3 : 0.9; // 压缩过的图本来就有几级误差，别为了凑它写出离奇的阴影
  const key = [fine, bg, skip, r.color, r.w > 200, r.h > 100, ...pts.map((p) => p.s + p.v.map((v) => v.toFixed(1)))].join();
  if (known.has(key)) return known.get(key);
  const keep = (v) => (known.set(key, v), v);
  // 阴影颜色：深浅和颜色只能看出乘积。和元素自己同色系就当是它的颜色，否则取最深的那种、最小的不透明度，画出来一样
  const len = (v) => Math.hypot(...v);
  const own = r.color ? [1, 3, 5].map((i) => parseInt(r.color.slice(i, i + 2), 16)) : null;
  const to = own?.map((v, k) => bg[k] - v);
  const alike = own && len(to) > 60 ? to.reduce((t, v, k) => t + v * lead[k], 0) / len(to) / (len(lead) || 1) : 0;
  const ratio = lead.map((v, k) => v / Math.max(1, bg[k]));
  const top = Math.max(...ratio);
  let ink;
  if (alike > 0.985 && Math.max(...own) - Math.min(...own) > 24) ink = own;
  else if (lead[0] + lead[1] + lead[2] > 0 && top > 0) {
    ink = ratio.map((v, k) => Math.max(0, Math.min(255, bg[k] * (1 - Math.max(0, v) / top))));
    if (ink.every((v) => v < 16)) ink = [0, 0, 0];
  } else {
    const k = Math.min(...lead.map((v, k) => (v < 0 ? (255 - bg[k]) / -v : 1e9))); // 比底色亮的光晕
    ink = lead.map((v, i) => Math.max(0, Math.min(255, bg[i] - v * k)));
  }
  ink = ink.map(Math.round);
  const span = bg.map((v, k) => v - ink[k]);
  const norm = span.reduce((s, v) => s + v * v, 0) || 1;
  const unit = Math.max(...span.map(Math.abs));
  for (const p of pts) p.a = p.v.reduce((s, v, k) => s + v * span[k], 0) / norm; // 这个像素处阴影的不透明度
  const [w, h] = [r.w + 2 * skip, r.h + 2 * skip];
  // 不透明度为 1 的阴影，在某条边外 d 处的浓度
  const shade = (s, d, [dx, dy, blur, spread]) => {
    const g = blur / 2;
    const off = spread + (s === '下' ? dy : s === '上' ? -dy : s === '右' ? dx : -dx);
    const flat = s === '上' || s === '下';
    const size = (flat ? h : w) + 2 * spread;
    const half = (flat ? w : h) / 2 + spread;
    if (size <= 0 || half <= 0) return 0;
    if (!blur) return Math.max(0, Math.min(1, off - d + 0.5));
    return (phi((off - d) / g) - phi((off - d - size) / g)) * (phi(half / g) - phi(-half / g));
  };
  const worst = (f) => Math.max(...pts.map((p) => Math.abs(p.a - f(p)))) * unit;
  const tryOne = (q) => {
    let ab = 0;
    let bb = 0;
    let aa = 0;
    for (const p of pts) {
      const m = shade(p.s, p.d, q);
      ab += m * p.a;
      bb += m * m;
      aa += p.a * p.a;
    }
    if (!(bb > 1e-9) || ab <= 0) return null;
    const alpha = Math.min(1, ab / bb);
    return { q, alpha, e: aa - 2 * alpha * ab + alpha * alpha * bb };
  };
  const search = (dxs, dys, blurs, spreads) => {
    let best = null;
    for (const dx of dxs) for (const dy of dys) for (const b of blurs) for (const sp of spreads) {
      const t = tryOne([dx, dy, b, sp]);
      if (t && (!best || t.e < best.e)) best = t;
    } // prettier-ignore
    if (best) best.off = worst((p) => best.alpha * shade(p.s, p.d, best.q));
    return best;
  };
  const seq = (a, b, k = 1) => Array.from({ length: Math.floor((b - a) / k) + 1 }, (_, i) => a + i * k);
  const blurs = [...seq(0, 16), ...seq(18, 40, 2), ...seq(44, 80, 4)];
  // 从简单到复杂试：简单的写法已经说得通，就不用复杂的
  const list = [search([0], seq(-4, 32), blurs, [0])];
  if (!(list[0]?.off <= fine)) {
    list.push(search(seq(-12, 12), seq(-4, 16), blurs.slice(0, 21), [0]));
    list.push(search([0], seq(0, 32), blurs, [-1, -2, -3, -4, -5, -6, -8, -12, 1, 2, 3, 4]));
  }
  const good = list.filter(Boolean);
  if (!good.length) return keep(only);
  const floor = Math.min(...good.map((t) => t.off));
  const best = good.find((t) => t.off <= Math.max(fine, floor + 0.3)) || good.find((t) => t.off === floor);
  const px = (v) => (v ? v + 'px' : '0');
  const alpha =
    [2, 3].map((n) => +best.alpha.toFixed(n)).find((a) => worst((p) => a * shade(p.s, p.d, best.q)) <= best.off + 0.3) ?? +best.alpha.toFixed(3);
  let shadow = `${best.q.slice(0, 3).map(px).join(' ')}${best.q[3] ? ' ' + px(best.q[3]) : ''} rgba(${ink.join(',')},${alpha})`;
  let off = best.off;
  if (best !== good[0] || off > 1)
    for (const [css, layers] of PRESET) {
      const e = ink.some(Boolean) ? 99 : worst((p) => 1 - layers.reduce((t, [dy, b, sp, a]) => t * (1 - a * shade(p.s, p.d, [0, dy, b, sp])), 1));
      if (e <= Math.max(1.2, off * 0.8)) {
        off = e;
        shadow = css;
        break;
      }
    }
  if (off > Math.max(3, most * 0.15)) return keep(only); // 不像阴影
  if (best.alpha > 0.9 && unit < 40) return keep(only); // 「阴影」和底色差不多还完全不透明：是旁边别的东西染上来的
  return keep({ border, width: skip, shadow, css: `${border ? `border: ${border}; ` : ''}box-shadow: ${shadow}`, off: +off.toFixed(1) });
}
