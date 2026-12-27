// 沿一条线看颜色在哪里变：柱子顶、折线经过的高度、刻度线、间距，精确到零点几个像素（从边缘的半透明像素算出来）
/** "126,202,278" 或 "126..962/12"（两头都算，等分成 12 个）或 "300" → 一串数 */
export function series(s) {
  const m = s.match(/^(-?[\d.]+)\.\.(-?[\d.]+)\/(\d+)$/);
  if (m) return Array.from({ length: +m[3] }, (_, i) => +m[1] + ((+m[2] - +m[1]) * i) / Math.max(1, +m[3] - 1));
  const v = s.split(',').map(Number);
  if (!v.length || v.some((x) => !Number.isFinite(x))) throw new Error(`看不懂「${s}」：写成 126,202,278 或 126..962/12（等分成 12 个）`);
  return v;
}
/** 一条线上的颜色：横着扫 axis='x'（y 固定在 at），竖着扫 axis='y'（x 固定在 at）。相邻三行取中位数，避开噪点 */
function sample({ w, h, rgba }, axis, at, from, to) {
  const out = [];
  const [max, side] = axis === 'x' ? [w, h] : [h, w];
  const c0 = Math.max(0, Math.min(side - 1, Math.floor(at)));
  for (let i = Math.max(0, from); i < Math.min(max, to); i++) {
    const i4 = (axis === 'x' ? c0 * w + i : i * w + c0) * 4;
    out.push([rgba[i4], rgba[i4 + 1], rgba[i4 + 2]]);
  }
  return out;
}
/** p 是 a、b 两色混出来的，b 占几成 */
const mix = (p, a, b) => {
  const len = a.reduce((s, v, i) => s + (b[i] - v) ** 2, 0) || 1;
  return Math.max(0, Math.min(1, p.reduce((s, v, i) => s + (v - a[i]) * (b[i] - a[i]), 0) / len));
};
const gap = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
/**
 * → [{ from, to, size, mid, color, thin }]：和底色不同的每一段，位置是小数像素。
 * 平的一段是同一种颜色；两段平的之间那一两个过渡像素，按颜色混了多少算出边在哪
 */
export function runs(im, axis, at, from = 0, to = 1e9, tol = 10) {
  from = Math.max(0, Math.floor(from));
  const P = sample(im, axis, at, from, to);
  const n = P.length;
  if (n < 3) return { base: P[0] || [0, 0, 0], list: [] };
  // 平台：连续至少 2 个像素颜色几乎一样
  const flat = [];
  for (let i = 0; i < n;) {
    let j = i + 1;
    while (j < n && gap(P[j], P[i]) <= tol && gap(P[j], P[j - 1]) <= tol * 0.6) j++;
    if (j - i >= 2 || (j - i >= 1 && (i === 0 || j === n)))
      flat.push({
        a: i,
        b: j,
        c: [0, 1, 2].map(
          (k) =>
            P.slice(i, j)
              .map((p) => p[k])
              .sort((x, y) => x - y)[(j - i) >> 1],
        ),
      });
    i = j;
  }
  const base = flat[0]?.c || P[0]; // 底色 = 起点的颜色：从空白处开始扫，读出来的就都是画上去的东西
  const list = [];
  const push = (a, b, c, thin) => list.push({ from: from + a, to: from + b, size: b - a, mid: from + (a + b) / 2, color: c, thin });
  for (let k = 0; k < flat.length; k++) {
    const f = flat[k];
    const next = flat[k + 1];
    if (!next) break;
    // f 和 next 之间的过渡像素
    const part = P.slice(f.b, next.a);
    if (gap(f.c, next.c) <= tol) {
      // 两边一样：中间夹着一条细线
      const peak = part.reduce((m, p) => (gap(p, f.c) > gap(m, f.c) ? p : m), part[0] || f.c);
      const d = gap(peak, f.c);
      if (d > tol) {
        let [s, m] = [0, 0];
        part.forEach((p, i) => {
          const v = gap(p, f.c) / d;
          s += v;
          m += v * (f.b + i + 0.5);
        });
        push(m / s - s / 2, m / s + s / 2, peak, true);
        f.edge = next.start = null;
      }
      continue;
    }
    // 两种颜色当中夹着第三种颜色的细线（不在两边颜色的连线上）
    const stray = part.map((p) => {
      const t = mix(p, f.c, next.c);
      return gap(
        p,
        f.c.map((v, i) => v + (next.c[i] - v) * t),
      );
    });
    const top = stray.indexOf(Math.max(...stray, 0));
    if (top >= 0 && stray[top] > 36) {
      const c = part[top];
      const a = part.slice(0, top).reduce((s, p) => s + 1 - mix(p, f.c, c), f.b);
      const b = part.slice(top + 1).reduce((s, p) => s + mix(p, next.c, c), f.b + top + 1);
      push(a, b, c, true);
      f.edge = a;
      next.start = b;
      continue;
    }
    // 不一样：按每个像素里 f 占多少，把边的位置加出来
    const e = part.reduce((s, p) => s + 1 - mix(p, f.c, next.c), f.b);
    f.edge = e;
    next.start = e;
  }
  for (const f of flat) if (gap(f.c, base) > tol) push(f.start ?? f.a, f.edge ?? f.b, f.c, false);
  return { base, list: list.sort((a, b) => a.from - b.from) };
}
/** 只留某个颜色的段（半透明的边和细线是它和底色混出来的，也算），合成一段：柱子被折线穿过、圆点中间是白的，都不受影响 */
export function onlyColor({ base, list }, want) {
  const v = want.map((c, i) => c - base[i]);
  const len = v.reduce((s, c) => s + c * c, 0) || 1;
  const hit = list.filter((r) => {
    const d = r.color.map((c, i) => c - base[i]);
    const t = d.reduce((s, c, i) => s + c * v[i], 0) / len;
    return t > 0.35 && Math.max(...d.map((c, i) => Math.abs(c - t * v[i]))) < 26 && t < 1.3;
  });
  if (!hit.length) return null;
  const [a, b] = [hit[0].from, hit[hit.length - 1].to];
  return { from: a, to: b, mid: (a + b) / 2, size: b - a, color: hit.reduce((m, r) => (r.size > m.size ? r : m)).color };
}
/**
 * 虚线的空隙正好落在要量的位置上：在两侧各找一小段线，延长到 at。折线在数据点拐弯，两侧各自延长，交点就是那个点。
 * → { mid, size, spread }；spread = 两侧延长线在 at 处差多少像素（只有一侧时为 null）
 */
export function follow(im, axis, at, from, to, want, tol = 10, reach = 18) {
  const side = axis === 'y' ? im.w : im.h;
  const got = new Map();
  for (let c = Math.max(0, Math.floor(at) - reach); c <= Math.min(side - 1, Math.floor(at) + reach); c++) {
    const r = onlyColor(runs(im, axis, c, from, to, tol), want);
    if (r) got.set(c, r);
  }
  if (got.size < 3) return null;
  const sizes = [...got.values()].map((r) => r.size).sort((a, b) => a - b);
  const mid = sizes[sizes.length >> 1];
  const whole = (c) => got.has(c) && got.get(c).size > mid * 0.75 && got.get(c).size < mid * 1.35;
  // 每一小段的两头是斜着切断的，量出来偏，左右邻居都完整才算数
  const good = [...got.keys()].filter((c) => whole(c) && whole(c - 1) && whole(c + 1)).map((c) => [c + 0.5, got.get(c).mid]);
  const reachTo = (near) => {
    near.sort((a, b) => Math.abs(a[0] - at) - Math.abs(b[0] - at));
    let best = null;
    for (let n = 3; n <= near.length; n++) {
      const L = near.slice(0, n);
      const [mx, my] = [0, 1].map((k) => L.reduce((t, p) => t + p[k], 0) / n);
      const k = L.reduce((t, p) => t + (p[0] - mx) * (p[1] - my), 0) / L.reduce((t, p) => t + (p[0] - mx) ** 2, 0);
      const off = Math.max(...L.map((p) => Math.abs(p[1] - my - k * (p[0] - mx))));
      if (off > 0.3) break; // 又拐弯了
      best = my + k * (at - mx);
    }
    return best;
  };
  const [l, r] = [reachTo(good.filter((p) => p[0] < at - 0.6)), reachTo(good.filter((p) => p[0] > at + 0.6))];
  if (l === null && r === null) return null;
  return { mid: l === null ? r : r === null ? l : (l + r) / 2, size: mid, spread: l === null || r === null ? null : Math.abs(l - r) };
}
/** "540=0,130=800" → 像素 → 数值 */
export function scaleOf(s) {
  const p = s.split(',').map((t) => t.split('=').map(Number));
  if (p.length !== 2 || p.flat().some((v) => !Number.isFinite(v)) || p[0][0] === p[1][0])
    throw new Error('--value 的格式是 像素=数值,像素=数值，例如 540=0,130=800（坐标轴上两条刻度线）');
  const k = (p[1][1] - p[0][1]) / (p[1][0] - p[0][0]);
  return (v) => p[0][1] + (v - p[0][0]) * k;
}
