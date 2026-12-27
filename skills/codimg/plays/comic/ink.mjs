// 破格：给一张画挑一套油墨。颜色先归成几族（按色相和饱和，不管明暗），每一族配五档：墨、暗、本色、亮、最亮。
// 印出来每一处只用这几十种墨，中间的过渡靠网点和排线
import { clamp, mix, soft } from '../scene.mjs';

const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

/** sRGB 0..1 → OKLab */
export function lab(r, g, b) {
  [r, g, b] = [toLin(r), toLin(g), toLin(b)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
const unlab = (L, a, b) => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
};
/** 明暗、浓淡、色相（度）→ sRGB 0..1。屏幕显示不出的，收着浓淡直到显示得出 */
export function lch(L, C, h) {
  const [c, s] = [Math.cos((h * Math.PI) / 180), Math.sin((h * Math.PI) / 180)];
  let [lo, hi] = [0, C];
  const ok = (k) => unlab(L, k * c, k * s).every((v) => v >= -1e-4 && v <= 1.0001);
  if (ok(C)) lo = C;
  else for (let i = 0; i < 18; i++) ok((lo + hi) / 2) ? (lo = (lo + hi) / 2) : (hi = (lo + hi) / 2);
  return unlab(L, lo * c, lo * s).map((v) => toSrgb(clamp(v)));
}
/** 色相往 to 转 k 成，走近的那边 */
const spin = (h, to, k) => h + ((((to - h) % 360) + 540) % 360 - 180) * k;

/** 比颜色像不像的时候，把很艳的那头压紧、没什么颜色的那头拉开：几种蓝天归成一族，白衣服和脸却要分得开。着色器里归族用的是同一个式子 */
const squash = (x, y) => {
  const r = Math.hypot(x, y);
  const k = r > 1e-6 ? (0.1 * Math.log(1 + r / 0.05)) / r : 2;
  return [x * k, y * k];
};
const stretch = (r) => 0.05 * (Math.exp(r / 0.1) - 1);

/** 把画的颜色归成几族。list 是 [{ x, y 族心（a、b 除以明暗，再压一压）, C 浓淡, h 色相, n 占几成, lift 印得多亮一点 }]，tone 是整张画的明暗怎么拉开：[最暗, 从暗到亮多宽, 中间调往哪边偏]，grey 是中间的灰 */
export function families({ w, h, rgba }, many = 8) {
  const P = [];
  for (let i = 0; i < w * h; i++) {
    if (rgba[i * 4 + 3] < 128) continue;
    const [L, a, b] = lab(rgba[i * 4] / 255, rgba[i * 4 + 1] / 255, rgba[i * 4 + 2] / 255);
    const k = 1 / Math.max(L, 0.18);
    P.push([...squash(a * k, b * k), L, a, b]);
  }
  const Ls = P.map((p) => p[2]).sort((a, b) => a - b);
  const at = (q) => Ls[Math.min(Ls.length - 1, Math.floor(q * Ls.length))] ?? 0.5;
  // 白纸、白墙占了一小半的，中间调从别处数：不然白底上的标志会被当成亮过了头，压成黑乎乎一块
  const rest = P.filter((p) => p[2] < at(0.985) - 0.05 || Math.hypot(p[3], p[4]) > 0.05).map((p) => p[2]).sort((a, b) => a - b);
  const mid = rest.length > 50 && rest.length < P.length * 0.7 ? rest[rest.length >> 1] : at(0.5);
  // 少见但很艳的颜色（一条红围巾）也要占一族：越艳越重
  const W = P.map((p) => (0.25 + 6 * Math.hypot(p[3], p[4])) * clamp(p[2] * 3 - 0.2, 0.05, 1));
  const far = (p, c) => (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2;
  const C = [[0, 0]];
  while (C.length < many) {
    // 下一个族心取离现有的都远、又占得多的：先按格子数一数
    const box = new Map();
    P.forEach((p, i) => {
      const d = Math.min(...C.map((c) => far(p, c)));
      const key = Math.round(p[0] * 14) * 1000 + Math.round(p[1] * 14);
      const e = box.get(key) || [0, 0, 0, 0];
      e[0] += W[i] * d;
      e[1] += W[i] * p[0];
      e[2] += W[i] * p[1];
      e[3] += W[i];
      box.set(key, e);
    });
    const c = [...box.values()].sort((p, q) => q[0] - p[0]).map(([, a, b, n]) => [a / n, b / n]).find((c) => Math.min(...C.map((o) => far(c, o))) > 0.0016);
    if (!c) break; // 都差不多了，不用再分
    C.push(c);
  }
  for (let k = 0; k < 12; k++) {
    const S = C.map(() => [0, 0, 0]);
    P.forEach((p, i) => {
      let [j, best] = [0, 1e9];
      C.forEach((c, q) => far(p, c) < best && ([j, best] = [q, far(p, c)]));
      S[j][0] += W[i] * p[0];
      S[j][1] += W[i] * p[1];
      S[j][2] += W[i];
    });
    S.forEach(([a, b, n], j) => n && (C[j] = [a / n, b / n]));
  }
  // 平涂闪卡把画分成黑白两块，从中间的灰分
  const G = [];
  for (let i = 0; i < w * h; i++) if (rgba[i * 4 + 3] > 127) G.push((rgba[i * 4] * 0.3 + rgba[i * 4 + 1] * 0.59 + rgba[i * 4 + 2] * 0.11) / 255);
  const mine = C.map(() => []); // 每一族分到的那些点
  P.forEach((p) => {
    let [j, best] = [0, 1e9];
    C.forEach((o, q) => far(p, o) < best && ([j, best] = [q, far(p, o)]));
    mine[j].push(p);
  });
  // 明暗按这张画自己的范围拉开。中间调原来亮，印出来也得亮
  const [lo, span] = [at(0.02), Math.max(0.05, at(0.985) - at(0.02))];
  const gam = clamp(Math.log(0.44 + 0.5 * Math.max(0, mid - 0.52)) / Math.log(clamp((mid - lo) / span, 0.05, 0.95)), 0.6, 1.25);
  const bright = soft(0.6, 0.75, at(0.5));
  return {
    list: C.map(([x, y], j) => {
      const own = mine[j];
      const c = own.reduce((t, p) => t + Math.hypot(p[3], p[4]), 0) / Math.max(1, own.length);
      // 亮堂的画里，一块鲜艳的颜色（红披风、红伞）不能印得比原来还暗：最暗的两档墨都是紫的，掉进去就认不出它是红的了
      const L = own.map((p) => p[2]).sort((a, b) => a - b)[own.length >> 1] ?? 0.5;
      const [is, want] = [clamp((L - lo) / span, 0.02, 0.98) ** gam, clamp((L - 0.12) / 0.84, 0.02, 0.98)];
      const lift = is < want ? mix(1, Math.log(want) / Math.log(is), bright * soft(0.06, 0.14, c)) : 1;
      return { x, y, C: c, s: stretch(Math.hypot(x, y)), h: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360, n: own.length / P.length, lift };
    }),
    tone: [lo, span, gam],
    grey: G.sort((a, b) => a - b)[G.length >> 1] ** 0.8,
  };
}

/** 一族五档墨。暗处往靛紫里偏，亮处往暖里偏，都比原来艳：片子里就是这样，影子从来不是灰的 */
export function ramp({ s, h }) {
  // 本来就没什么颜色的，暗处照样是紫的，亮处像纸。浅浅的暖色（脸、米色的衣服）不算没颜色
  const grey = clamp(1 - s / mix(0.09, 0.05, Math.max(0, Math.cos(((h - 60) * Math.PI) / 180))));
  const C = clamp(s * 0.62 + 0.035 * (1 - Math.exp(-s / 0.06)), 0, 0.24);
  const tint = grey > 0.5 ? 285 : h;
  return [
    lch(0.16, 0.055, spin(tint, 290, 0.75)),
    lch(0.33, mix(Math.max(C * 0.95, 0.085), 0.07, grey), spin(tint, 290, grey > 0.5 ? 0.9 : 0.5)),
    lch(0.54, mix(C * 1.05 + 0.02, 0.035, grey), spin(tint, 300, 0.1)),
    lch(0.76, mix(C * 1.0 + 0.012, 0.018, grey), grey > 0.5 ? 250 : spin(h, 50, 0.08)),
    lch(0.95, mix(Math.min(C * 0.5, 0.07), 0.012, grey), grey > 0.5 ? 95 : spin(h, 95, 0.35)),
  ];
}

const hex = (s) => s.split(' ').map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255));
// 别的宇宙各用一套现成的墨：黑白片、双色印、荧光、粉彩、羊皮纸、粉红纸上复印、报纸、橙和青。画里的颜色只分冷、暖、没颜色三样，各归一列
const WORLDS = [
  { warm: '#08070d #1b1a26 #76747f #dcd8cf #fffdf6', cool: '#08070d #1b1a26 #76747f #dcd8cf #fffdf6', grey: '#08070d #1b1a26 #76747f #dcd8cf #fffdf6', pick: '#08070d #55071a #e3142f #ff6a5a #fffdf6' },
  { warm: '#1d1a6e #d42a3c #ff5a36 #ffc23d #fff1d6', cool: '#1d1a6e #2a3fd0 #2f7df0 #8fd0f0 #fff1d6', grey: '#1d1a6e #3a3aa8 #8f86c8 #f3c9b8 #fff1d6' },
  { warm: '#12002e #5b00c9 #ff1f8f #ffe600 #f6ffe0', cool: '#12002e #0038d6 #00b4ff #9dff3c #f6ffe0', grey: '#12002e #3a12a8 #b03cff #ffa3e0 #f6ffe0' },
  { warm: '#2b1d5c #8a55cf #f48fc0 #ffd3dd #fffaf2', cool: '#2b1d5c #4d7ee0 #74d6e6 #cdf6ee #fffaf2', grey: '#2b1d5c #6a62c0 #b7a8e6 #ecdcf5 #fffaf2' },
  { warm: '#33190f #8a3d22 #c98f5e #e9cfa2 #f4e6c6', cool: '#33241a #5f5640 #a9976c #e2cda0 #f4e6c6', grey: '#33211a #6e5338 #b39a6c #e5d0a4 #f4e6c6' },
  { warm: '#0d0a12 #0d0a12 #c4256f #ff5fa6 #ffa9cb', cool: '#0d0a12 #0d0a12 #8d1f63 #ff5fa6 #ffa9cb', grey: '#0d0a12 #0d0a12 #a82469 #ff5fa6 #ffa9cb' },
  { warm: '#14120f #5a1d14 #d8452e #eadfc6 #f6efdc', cool: '#14120f #3b372f #8f8875 #ddd3ba #f6efdc', grey: '#14120f #3b372f #a39b86 #e2d8bf #f6efdc' },
  { warm: '#062a33 #0c5f66 #ff6b35 #ffb27a #fff1dc', cool: '#062a33 #0c5f66 #22a7a0 #a9ded0 #fff1dc', grey: '#062a33 #0c5f66 #7fb5a5 #f3cfa8 #fff1dc' },
];
/** 每一族在每个宇宙里用哪五档墨。第 0 个是它自己的颜色 */
export function worlds(list) {
  const kind = ({ s, h }) => (s < 0.05 ? 'grey' : h < 118 || h > 325 ? 'warm' : 'cool');
  // 黑白片里留一处颜色：画里最艳、又占得不多的那族
  const vivid = list.map((f, i) => [f.n < 0.35 && f.s > 0.12 ? f.s : 0, i]).sort((a, b) => b[0] - a[0])[0];
  return [list.map(ramp), ...WORLDS.map((w) => list.map((f, i) => hex(w.pick && vivid[0] && i === vivid[1] ? w.pick : w[kind(f)])))];
}
// 霓虹灯的颜色：一盏热的一盏冷的，成对配好。画里已经有很多的那一对不用，剩下的由 turn 说轮到哪一对
const LAMPS = ['#ff2a8c #12dcff', '#ff4a26 #2b6bff', '#b03cff #3dffa8', '#ff4a26 #12dcff', '#ff2a8c #3dffa8'];
export function neon(list, turn) {
  const like = ([r, g, b]) => {
    const [, x, y] = lab(r, g, b);
    const h = (Math.atan2(y, x) * 180) / Math.PI;
    return list.reduce((t, f) => t + f.n * Math.min(f.C, 0.16) * Math.max(0, Math.cos(((h - f.h) * Math.PI) / 180)) ** 3, 0);
  };
  const all = LAMPS.map(hex).map((two) => [Math.max(...two.map(like)), two]).sort((a, b) => a[0] - b[0]);
  return all[turn(3)][1];
}
