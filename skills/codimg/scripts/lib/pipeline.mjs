// 描稿主流程：图片 {w,h,rgba} → 矢量分区（打包成 base64 字符串）
import zlib from 'node:zlib';
import * as T from './trace.mjs';
import * as V from './vec.mjs';
import { player } from './render.mjs';
import { flood } from './measure.mjs';
const clamp8 = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
/** 细节档位 = 合并阈值 λ：越小保留的块越多 */
export const DETAIL = { draft: 40, low: 18, normal: 9, high: 5, max: 2.5 };
/** 工作放大倍数：小图放大多一点，曲线才够顺；大图本身像素就够 */
export const workScale = (w, h) => {
  const mp = (w * h) / 1e6;
  return mp <= 0.12 ? 6 : mp <= 0.45 ? 4 : mp <= 1.8 ? 3 : mp <= 4.4 ? 2 : 1;
};

/** 看一眼图片：噪声、颜色数、是否像素画、是否有透明 */
export function inspect({ w: W, h: H, rgba }) {
  const N = W * H,
    Y = new Float32Array(N),
    px = new Uint32Array(rgba.buffer, rgba.byteOffset, N);
  let clear = 0,
    semi = 0;
  const veils = new Set();
  for (let i = 0; i < N; i++) {
    Y[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    const a = rgba[i * 4 + 3];
    if (a < 250) {
      clear++;
      if (a > 5) {
        semi++;
        if (veils.size < 64) veils.add(a);
      }
    }
  }
  const set = new Set();
  for (let i = 0; i < N && set.size < 70000; i++) set.add(px[i]);
  // 抗锯齿像素：颜色恰好夹在左右（或上下）两个邻居之间。真正的像素画几乎没有
  let aa = 0,
    ed = 0;
  const mid = (i, a, b) => {
    if (px[a] === px[b] || px[a] === px[i] || px[b] === px[i]) return 0;
    let ab = 0,
      ai = 0,
      d = 0;
    for (let c = 0; c < 3; c++) {
      const u = rgba[b * 4 + c] - rgba[a * 4 + c],
        v = rgba[i * 4 + c] - rgba[a * 4 + c];
      ab += u * u;
      ai += u * v;
    }
    const t = ai / (ab || 1);
    if (t < 0.08 || t > 0.92 || ab < 200) return 0;
    for (let c = 0; c < 3; c++) d += (rgba[i * 4 + c] - rgba[a * 4 + c] - t * (rgba[b * 4 + c] - rgba[a * 4 + c])) ** 2;
    return d < 150 ? 1 : 0;
  };
  if (set.size <= 4096)
    for (let y = 1; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        if (px[i] === px[i - 1] && px[i] === px[i - W]) continue;
        ed++;
        aa += mid(i, i - 1, i + 1) || mid(i, i - W, i + W);
      }
  // 像素画：相同颜色成块。找最大的整数格 s，使几乎所有颜色跳变都落在 s 的倍数上
  let grid = 1,
    comps = 0;
  const hx = new Int32Array(65),
    hy = new Int32Array(65);
  let nx = 0,
    ny = 0;
  for (let y = 0; y < H; y++)
    for (let x = 1; x < W; x++)
      if (px[y * W + x] !== px[y * W + x - 1]) {
        nx++;
        for (let s = 2; s <= 64; s++) if (x % s === 0) hx[s]++;
      }
  for (let y = 1; y < H; y++)
    for (let x = 0; x < W; x++)
      if (px[y * W + x] !== px[y * W - W + x]) {
        ny++;
        for (let s = 2; s <= 64; s++) if (y % s === 0) hy[s]++;
      }
  for (let s = 2; s <= 64; s++) if (nx > 20 && hx[s] > nx * 0.995 && hy[s] > ny * 0.995) grid = s;
  let flat = 0;
  for (let y = 1; y < H; y++)
    for (let x = 1; x < W; x++) {
      const i = y * W + x;
      if (px[i] === px[i - 1] && px[i] === px[i - W]) flat++;
    }
  // 线稿 / 平涂 vs 照片 / 厚涂：明显的边两侧 4 像素外是否都已经平静下来，以及边本身够不够锐
  const gx = new Float32Array(N),
    gy = new Float32Array(N),
    g = new Float32Array(N);
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      gx[i] = (Y[i + 1] - Y[i - 1]) / 2;
      gy[i] = (Y[i + W] - Y[i - W]) / 2;
      g[i] = Math.hypot(gx[i], gy[i]);
    }
  let ne = 0,
    calm = 0,
    sharp = 0;
  for (let y = 6; y < H - 6; y++)
    for (let x = 6; x < W - 6; x++) {
      const i = y * W + x,
        m = g[i];
      if (m < 8) continue;
      const ex = gx[i] / m,
        ey = gy[i] / m,
        at = (t) => Math.round(y + ey * t) * W + Math.round(x + ex * t);
      if (g[at(1)] > m || g[at(-1)] > m) continue;
      ne++;
      if (g[at(4)] < m * 0.2 && g[at(-4)] < m * 0.2) calm++;
      if (m > Math.abs(Y[at(3)] - Y[at(-3)]) * 0.38) sharp++;
    }
  const P = plateaus({ w: W, h: H, rgba });
  const keen = ne ? sharp / ne : 1;
  return {
    calm: ne ? calm / ne : 1,
    sharp: keen,
    ...P,
    icon: P.still > 0.4 && P.tones <= 6 && P.areas <= 40 && keen >= 0.9, // 图标、logo：几块平色加粗细均匀的描边，压过也认得出
    noise: T.noiseLevel(Y, W, H),
    colors: set.size,
    aa: aa / (ed || 1),
    grid,
    alpha: clear / N > 0.0005,
    semi: semi / N,
    veils: veils.size, // 有几种不同的半透明：像素画的影子只有一两种，抗锯齿的边有几十种
    flat: flat / N,
    edges: (nx + ny) / N,
  };
}

/**
 * 平坦处（3×3 内几乎不变色）占多少、一共几种颜色、分成几片。对压缩噪点不敏感：
 * 压过的 JPEG 图标是 0.5 以上、不超过 4 种、十来片；照片哪怕背景虚化，也有几百片
 */
function plateaus({ w: W, h: H, rgba }) {
  const still = new Uint8Array(W * H);
  const bins = new Map();
  let n = 0;
  for (let y = 1; y < H - 1; y++)
    next: for (let x = 1; x < W - 1; x++) {
      const i = (y * W + x) * 4;
      for (let c = 0; c < 4; c++) {
        let lo = 255;
        let hi = 0;
        for (let v = -1; v <= 1; v++)
          for (let u = -1; u <= 1; u++) {
            const q = rgba[i + (v * W + u) * 4 + c];
            if (q < lo) lo = q;
            if (q > hi) hi = q;
          }
        if (hi - lo > 6) continue next;
      }
      n++;
      still[i / 4] = 1;
      const key = ((rgba[i] >> 2) << 18) | ((rgba[i + 1] >> 2) << 12) | ((rgba[i + 2] >> 2) << 6) | (rgba[i + 3] >> 2);
      bins.set(key, (bins.get(key) || 0) + 1);
    }
  // 从最多的颜色开始，把相近的并进来，数到覆盖 94% 为止
  const list = [...bins].map(([k, m]) => [[(k >> 18) & 63, (k >> 12) & 63, (k >> 6) & 63, k & 63], m]).sort((a, b) => b[1] - a[1]);
  const used = new Uint8Array(list.length);
  let got = 0;
  let tones = 0;
  for (let a = 0; a < list.length && got < n * 0.94 && tones < 40; a++) {
    if (used[a]) continue;
    tones++;
    for (let b = a; b < list.length; b++)
      if (!used[b] && list[a][0].every((v, c) => Math.abs(v - list[b][0][c]) <= 4)) {
        used[b] = 1;
        got += list[b][1];
      }
  }
  let areas = 0;
  const todo = [];
  for (let s = 0; s < W * H; s++) {
    if (!still[s]) continue;
    let size = 0;
    still[s] = 0;
    todo.push(s);
    while (todo.length) {
      const i = todo.pop();
      size++;
      for (const j of [i - 1, i + 1, i - W, i + W])
        if (still[j] && [0, 1, 2].every((c) => Math.abs(rgba[i * 4 + c] - rgba[j * 4 + c]) <= 6)) {
          still[j] = 0;
          todo.push(j);
        }
    }
    if (size >= 6) areas++;
  }
  return { still: n / Math.max(1, (W - 2) * (H - 2)), tones, areas };
}

/** 是不是几大块色面撑起来的图：2 = logo 那么简单，1 = 平涂插画，0 = 都不是 */
function fewShapes({ w, h, rgba }, icon) {
  if (icon) return 2;
  const n = flood(rgba, w, h, 6).comps.map((c) => c.n / (w * h));
  const big = n.filter((v) => v > 0.004);
  const mid = n.filter((v) => v > 0.0002 && v <= 0.004).length;
  const cover = big.reduce((s, v) => s + v, 0);
  return big.length <= 24 && mid <= 8 && cover > 0.955 ? 2 : big.length <= 60 && cover > 0.88 ? 1 : 0;
}
/** 强边旁边 3–7 像素本该是平的，却有细碎起伏的比例。干净的图 < 0.08，存过 JPEG 的 > 0.2，哪怕后来又转成了 PNG */
function ringing({ w: W, h: H, rgba }) {
  const N = W * H;
  const Y = new Float32Array(N);
  for (let i = 0; i < N; i++) Y[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  const near = new Uint8Array(N);
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      if (Math.hypot(Y[i + 1] - Y[i - 1], Y[i + W] - Y[i - W]) < 60) continue;
      for (let v = Math.max(0, y - 7); v <= Math.min(H - 1, y + 7); v++)
        for (let u = Math.max(0, x - 7); u <= Math.min(W - 1, x + 7); u++) {
          const j = v * W + u;
          if (Math.max(Math.abs(u - x), Math.abs(v - y)) <= 2) near[j] = 2;
          else near[j] ||= 1;
        }
    }
  let n = 0;
  let a = 0;
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      if (near[i] !== 1) continue;
      const l = Math.abs(4 * Y[i] - Y[i - 1] - Y[i + 1] - Y[i - W] - Y[i + W]);
      n++;
      if (l > 2 && l < 40) a++;
    }
  return n > 200 ? a / n : 0;
}

/** pixel 像素画（逐像素无损）· ink 线稿、平涂、赛璐璐、界面（收成锐利硬边，放大最干净）· photo 照片、厚涂、颗粒（保留软边和纹理） */
export const styleOf = (i, W, H) =>
  Math.min(W, H) <= 4 ||
  ((i.semi < 0.002 || i.veils <= 4) &&
    ((i.grid > 1 && i.colors <= 4096) || (i.colors <= 256 && i.aa < (i.icon ? 0.02 : 0.06) && i.edges > 0.02 && W * H <= 262144)))
    ? 'pixel'
    : (i.calm >= 0.2 || i.flat > 0.55 || i.icon) && i.sharp >= 0.6 // 粗描边的图标两条边挨得近，calm 会很低，要另外认
      ? 'ink'
      : 'photo';

/** 逐像素精确分块（像素画、纯色图）：同色连通即一块，边界不做任何平滑，结果无损 */
function exactLabels(im) {
  const n = im.w * im.h,
    px = new Uint32Array(im.rgba.buffer, im.rgba.byteOffset, n),
    id = new Map(),
    L = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    let k = id.get(px[i]);
    if (k === undefined) id.set(px[i], (k = id.size));
    L[i] = k;
  }
  return T.components(L, im.w, im.h);
}

/** 透明图的边：抗锯齿留下的半透明细条不单独成块，按不透明度过半与否归给主体或透明区。大片的半透明（阴影、玻璃）不动 */
function hardenAlpha(L, rgba, W, H, Q) {
  const w = W * Q;
  const h = H * Q;
  const C = T.components(L, w, h);
  const count = new Int32Array(C.k);
  const edge = new Int32Array(C.k);
  const alpha = new Float64Array(C.k);
  const ends = new Int32Array(C.k); // 全透明或全不透明的点数：混着两头的是抗锯齿条，均匀的半透明才是真的半透明
  const full = new Int32Array(C.k); // 全不透明的点数
  const A = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) A[i] = rgba[i * 4 + 3];
  const up = T.upsample(A, W, H, Q);
  const near = Array.from({ length: C.k }, () => new Map());
  const touch = (a, b) => {
    edge[a]++;
    edge[b]++;
    near[a].set(b, (near[a].get(b) || 0) + 1);
    near[b].set(a, (near[b].get(a) || 0) + 1);
  };
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const r = C.L[i];
      count[r]++;
      alpha[r] += up[i] / 255;
      if (up[i] < 4 || up[i] > 251) ends[r]++;
      if (up[i] > 251) full[r]++;
      if (x < w - 1 && C.L[i + 1] !== r) touch(r, C.L[i + 1]);
      if (y < h - 1 && C.L[i + w] !== r) touch(r, C.L[i + w]);
    }
  const label = new Int32Array(C.k);
  const tone = new Float64Array(C.k * 3);
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const r = C.L[i];
      const j = (((y / Q) | 0) * W + ((x / Q) | 0)) * 4;
      label[r] = L[i];
      for (let c = 0; c < 3; c++) tone[r * 3 + c] += rgba[j + c] / count[r];
    }
  // 贴着透明边的描边也是细条，可不是抗锯齿：大半不透明，或者比里面挨着的颜色都深得多。只修它透明的那一侧
  const line = Uint8Array.from(count, (n, r) => (full[r] > n / 2 ? 1 : 0));
  const dark = (r) => tone[r * 3] * 0.3 + tone[r * 3 + 1] * 0.6 + tone[r * 3 + 2] * 0.1;
  const solid = new Array(C.k).fill(null); // 两侧的不透明块，可能不止一块
  const clear = new Int32Array(C.k).fill(-1);
  for (let r = 0; r < C.k; r++) {
    const a = alpha[r] / count[r];
    if (a < 0.03 || a > 0.985 || (2 * count[r]) / edge[r] > (ends[r] > count[r] * 0.3 ? 4 : 1.3) * Q) continue;
    let c = 0;
    for (const [q, len] of near[r]) {
      const b = alpha[q] / count[q];
      if (b > 0.985 || line[q]) (solid[r] ||= []).push(q);
      else if (b < 0.03 && len > c) {
        c = len;
        clear[r] = label[q];
      }
    }
    if (a > 0.45 && solid[r]?.every((q) => dark(r) < dark(q) - 60)) line[r] = 1;
  }
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const r = C.L[i];
      if (!solid[r] && clear[r] < 0) continue;
      const side = up[i] >= 127.5 || (clear[r] < 0 && alpha[r] / count[r] > 0.5);
      if (!side) {
        if (clear[r] >= 0) L[i] = clear[r];
      } else if (solid[r] && !line[r]) {
        // 挨着几块时归给颜色最像的
        const j = (((y / Q) | 0) * W + ((x / Q) | 0)) * 4;
        let best = Infinity;
        for (const q of solid[r]) {
          let d = 0;
          for (let c = 0; c < 3; c++) d += (rgba[j + c] - tone[q * 3 + c]) ** 2;
          if (d < best) {
            best = d;
            L[i] = label[q];
          }
        }
      }
    }
}

export function traceImage(im, o = {}) {
  const { w: W, h: H } = im;
  let { rgba } = im;
  const log = o.log || (() => {}),
    t0 = T.now();
  let t = t0;
  const lap = (...s) => {
    const n = T.now();
    log(((n - t) / 1000).toFixed(1).padStart(5) + 's', ...s);
    t = n;
  };
  const info = o.info || inspect(im),
    style = o.style && o.style !== 'auto' ? o.style : styleOf(info, W, H);
  const N = W * H,
    alpha = info.alpha && o.alpha !== false;
  if (o.cutout && !alpha) {
    // 先看四边是不是一种颜色，别等描完才说抠不了
    const rim = [];
    for (let i = 0; i < N; i++) if (i < W || i >= N - W || i % W === 0 || i % W === W - 1) rim.push(i);
    const mid = [0, 1, 2].map((c) => rim.map((i) => rgba[i * 4 + c]).sort((a, b) => a - b)[rim.length >> 1]);
    const same = rim.filter((i) => mid.every((v, c) => Math.abs(v - rgba[i * 4 + c]) <= 14)).length;
    if (same < rim.length * 0.6) throw new Error('--cutout 只能去掉四周的纯色底，这张图的四边不是同一种颜色');
  }
  let src0 = rgba;
  if (alpha) {
    // 透明图：垫一个图里没有的键控色，透明区会自成一块，最后丢掉；边缘块再用原色去污染
    let best = null,
      bd = -1;
    for (const k of [
      [255, 0, 255],
      [0, 255, 0],
      [0, 255, 255],
      [255, 255, 0],
      [0, 0, 255],
      [255, 0, 0],
    ]) {
      let d = 1e9;
      for (let i = 0; i < N; i += 7)
        if (rgba[i * 4 + 3] > 200)
          d = Math.min(d, Math.abs(rgba[i * 4] - k[0]) + Math.abs(rgba[i * 4 + 1] - k[1]) + Math.abs(rgba[i * 4 + 2] - k[2]));
      if (d > bd) {
        bd = d;
        best = k;
      }
    }
    rgba = new Uint8Array(rgba);
    for (let i = 0; i < N; i++) {
      const a = rgba[i * 4 + 3] / 255;
      for (let c = 0; c < 3; c++) rgba[i * 4 + c] = Math.round(rgba[i * 4 + c] * a + best[c] * (1 - a));
      rgba[i * 4 + 3] = 255;
    }
  }
  const prec = N <= 7e4 ? 32 : N <= 5e5 ? 16 : 8; // 坐标精度：1/prec 像素。小图放大看得多，给得更细
  let Q = 1,
    C,
    G,
    M,
    est = 99,
    noise = info.noise,
    smeared = 0, // 简单图形，但边上有压缩留下的脏东西
    clean = false, // 描之前先去掉压缩噪点
    res0 = null;
  if (style === 'pixel') {
    C = exactLabels({ w: W, h: H, rgba: src0 });
    G = V.arcs(C.L, W, H, 1, { tol: 0, prec: 1, exact: true });
    M = new Float64Array(C.k * 11);
    const seen = new Uint8Array(C.k);
    for (let i = 0; i < N; i++) {
      const r = C.L[i];
      if (!seen[r]) {
        seen[r] = 1;
        M[r * 11 + 2] = src0[i * 4];
        M[r * 11 + 3] = src0[i * 4 + 1];
        M[r * 11 + 4] = src0[i * 4 + 2];
      }
    }
    lap('逐像素精确分块', C.k);
  } else {
    // 要凑近看的（closeup）：照片、厚涂里的细线也顺着走向理一理、收收边，放大才不会一节一节像串珠子；纹理照旧保留
    if (style === 'photo') o = { ...(o.closeup ? { crisp: 2, flow: 3, join: 1 } : { crisp: 0, flow: 0, join: 0 }), dissolve: 0, unify: 0, mu: 4, beta: 0.04, ...o };
    Q = o.q || workScale(W, H);
    const w = W * Q,
      h = H * Q,
      lam = typeof o.detail === 'number' ? o.detail : DETAIL[o.detail || 'high'];
    const src = [0, 1, 2].map((k) => {
      const a = new Float32Array(N);
      for (let i = 0; i < N; i++) a[i] = rgba[i * 4 + k];
      return a;
    });
    let ch = src;
    // 简单图形、边上又有压缩痕迹：logo 一律擦干净；平涂插画只在要导出 SVG（拿去改）时才擦
    if (style === 'ink' && !o.unify && o.dechroma !== false) {
      const few = fewShapes({ w: W, h: H, rgba }, info.icon);
      if (few >= (o.tidy ? 1 : 2) && ringing({ w: W, h: H, rgba }) >= (info.icon ? 0.09 : 0.15)) smeared = few;
    }
    clean = (o.dechroma && style !== 'photo') || smeared > 0; // 照片里的细碎颗粒多半是真纹理，照原样描
    if (clean) {
      ch = T.dechroma(ch, W, H);
      if ((o.dering ?? 8) > 0) ch = T.dering(ch, W, H, o.dering ?? 8);
      lap('去掉压缩留下的色块和毛刺');
    }
    const dn = o.denoise ?? Math.min(noise, 2);
    if (dn > 0.3) ch = T.denoise(ch, W, H, dn);
    const L1 = T.toFeat(...ch)[0];
    let U = ch.map((c) => T.upsample(c, W, H, Q));
    lap(`放大 ${Q}×，噪声 σ=${noise.toFixed(2)}`);
    if ((o.flow ?? 3) > 0 && Q > 1) {
      U = T.flow(U, ch, W, H, Q, { sigma: o.flow ?? 3 });
      lap('沿线条走向理顺');
    }
    if ((o.crisp ?? Q) > 0 && Q > 1) {
      U = T.crisp(U, L1, W, H, Q, { iters: o.crisp ?? Q });
      lap('收边');
    }
    let F = T.toFeat(...U),
      ws = T.watershed(
        F.map((c) => T.blur(c, w, h, Math.max(0.6, Q * 0.33))),
        w,
        h,
      );
    const L = ws.L;
    lap('初分', ws.k, '块');
    let gain = (o.importance ?? 1) > 0 ? T.importance(L1, W, H, Q, noise * 0.4, o.importance ?? 1) : null;
    if (o.focus?.length) {
      if (!gain) gain = new Float32Array(w * h).fill(1);
      const boost = new Float32Array(w * h).fill(1); // 几个框叠在一起时取最大的，不连乘
      for (const [fx, fy, fw, fh, b = 4] of o.focus)
        for (let y = Math.max(0, (fy * Q) | 0); y < Math.min(h, (fy + fh) * Q); y++)
          for (let x = Math.max(0, (fx * Q) | 0); x < Math.min(w, (fx + fw) * Q); x++) {
            const e = Math.min(x / Q - fx, y / Q - fy, fx + fw - x / Q, fy + fh - y / Q) / (Math.min(fw, fh) * 0.15 + 1);
            boost[y * w + x] = Math.max(boost[y * w + x], 1 + (b - 1) * Math.min(1, Math.max(0, e)));
          }
      for (let i = 0; i < w * h; i++) gain[i] *= boost[i];
    }
    const k0 = T.merge(L, ws.k, F, w, h, {
      lam: lam * (1 + Math.min(1, (Math.max(0, noise - 1) / 2.5) ** 2)),
      maxR: o.maxRegions || 160000,
      K: (Q * 4) ** 2,
      rho: 0.5,
      gain,
      log: lap,
    });
    F = ws = gain = null;
    const rf = { sweeps: o.sweeps ?? 2, mu: o.mu ?? 10, beta: o.beta ?? 0.08 },
      zs = [];
    let M0,
      z = 0;
    if (o.dissolve !== 0 && Q > 1)
      for (let i = 0; i < 5; i++) {
        const d = T.dissolve(L, k0, U, w, h, Q);
        zs.push(d);
        if (d < 40) break;
      }
    ({ M: M0 } = T.fitModels(L, k0, U, w, h, Q));
    T.refine(L, k0, M0, src, U, W, H, Q, rf);
    z += T.absorb(L, w, h, M0, Q);
    if (o.dissolve !== 0 && Q > 1) {
      const C = T.components(L, w, h);
      L.set(C.L);
      for (let i = 0; i < 3; i++) {
        const d = T.dissolve(L, C.k, U, w, h, Q);
        zs.push(d);
        if (d < 40) break;
      }
      ({ M: M0 } = T.fitModels(L, C.k, U, w, h, Q));
      T.refine(L, C.k, M0, src, U, W, H, Q, { ...rf, sweeps: Math.min(2, rf.sweeps) });
      z += T.absorb(L, w, h, M0, Q);
    }
    lap('边界微调；溶掉过渡带', zs.join('+') || 0, '，吸收碎块', z);
    if (alpha) hardenAlpha(L, src0, W, H, Q);
    // 从这里起每个连通块就是一块。曲线拟合后重新栅格化自检，互相穿插的弧用更紧的容差重拟合
    C = T.components(L, w, h);
    if (C.k <= 600) {
      // 只有几百块的图（logo、图标）才做：更看重干净。插画里这些碎条是真细节
      let n = 0;
      for (let i = 0; i < 4; i++) {
        ({ M: M0 } = T.fitModels(C.L, C.k, U, w, h, Q));
        const d = T.sandwich(C.L, C.k, M0, w, h, Q);
        if (!d) break;
        n += d;
        C = T.components(C.L, w, h);
      }
      lap('边上的碎条并回两侧', n);
    }
    // 存过 JPEG 的 logo：边上那圈淡淡的光晕和碎条是压缩留下的，不是图形
    const mopUp = () => {
      // logo 下手重；平涂插画要留住眼白、嘴唇这些小色块，下手轻
      const [cut, join] = smeared > 1 ? [{ area: 600, move: 2, tau: 1200, bleed: 2.2 }, { tau: 80, small: 80 }] : [{ area: 60, move: 0.6, tau: 400 }, { tau: 30, small: 10 }]; // prettier-ignore
      const from = C.k;
      for (let i = 0; i < 6; i++) {
        const k = C.k;
        ({ M: M0 } = T.fitModels(C.L, C.k, U, w, h, Q));
        T.sandwich(C.L, C.k, M0, w, h, Q, cut);
        C = T.components(C.L, w, h);
        T.unify(C.L, C.k, U, w, h, { tau: join.tau, K: (Q * 4) ** 2, small: join.small * Q * Q });
        C = T.components(C.L, w, h);
        if (C.k === k) break;
      }
      lap('擦掉压缩留下的光晕和碎条', from, '→', C.k);
    };
    if (o.unify !== 0) {
      // 块很少的图（logo、图标、简单平涂）更看重干净，放宽一档
      let n = 0;
      for (const [tau, small] of [
        [o.unify ?? 1, 60],
        [4, 80],
      ]) {
        n += T.unify(C.L, C.k, U, w, h, { tau, K: (Q * 4) ** 2, small: small * Q * Q });
        C = T.components(C.L, w, h);
        if (C.k > 600 || o.unify) break;
      }
      lap('同一渐变并成一块', n);
      if (smeared) mopUp();
    }
    G = V.arcs(C.L, w, h, Q, { tol: o.tol ?? 0.07, prec });
    let R;
    for (const s of [0.45, 0.15, 0.03, 0]) {
      R = V.raster(G, w, h, Q, prec);
      if (!R.bad.size || !s) break;
      for (const i of R.bad) G.refit(G.arcs[i], s);
    }
    lap('曲线', G.arcs.length, '条，残余穿插', R.miss);
    ({ M } = T.fitModels(C.L, C.k, U, w, h, Q));
    est = T.refine(R.L, C.k, M, src, U, W, H, Q, { sweeps: 0, warm: 5 });
    lap('闭环调色，预计 PSNR', est.toFixed(2));
    res0 = { L: R.L, aim: clean && !alpha ? ch : null }; // 有损压缩的图：对着去掉压缩噪点的版本改，别把噪点学回来
  }
  const k = C.k,
    P = style === 'pixel' ? 1 : prec;
  let LP = V.loops(G, k);
  let hide = null,
    al = null;
  if (alpha) {
    const w = W * Q,
      h = H * Q,
      s = new Float64Array(k),
      c = new Int32Array(k),
      m = new Float64Array(k * 3);
    for (let y = 0, i = 0; y < h; y++)
      for (let x = 0; x < w; x++, i++) {
        const r = C.L[i],
          j = (((y / Q) | 0) * W + ((x / Q) | 0)) * 4,
          a = src0[j + 3] / 255;
        s[r] += a;
        c[r]++;
        for (let q = 0; q < 3; q++) m[r * 3 + q] += a * src0[j + q];
      }
    hide = new Uint8Array(k);
    al = new Uint8Array(k).fill(255);
    for (let r = 0; r < k; r++) {
      const a = s[r] / c[r];
      if (a < 0.03) hide[r] = 1;
      else if (a < 0.97) {
        al[r] = Math.round(a * 255);
        const p = r * 11;
        for (let q = 0; q < 3; q++) {
          M[p + 2 + q] = m[r * 3 + q] / s[r];
          M[p + 5 + q] = M[p + 8 + q] = 0;
        }
      }
    }
  }
  const colour = (r) => {
    const m = r * 11,
      c = [M[m + 2], M[m + 3], M[m + 4]];
    let j = 0;
    for (let i = 1; i < 3; i++) if (Math.abs(M[m + 5 + i]) + Math.abs(M[m + 8 + i]) > Math.abs(M[m + 5 + j]) + Math.abs(M[m + 8 + j])) j = i;
    const gx = M[m + 5 + j],
      gy = M[m + 8 + j];
    if (Math.hypot(gx, gy) < 1e-9) return { c0: c.map(clamp8) };
    let th = Math.atan2(gy, gx);
    if (th < 0) th += Math.PI;
    const ang = Math.round((th / Math.PI) * 256) & 255,
      dx = Math.cos((ang / 256) * Math.PI),
      dy = Math.sin((ang / 256) * Math.PI);
    let lo = 1e9,
      hi = -1e9;
    for (const q of LP[r])
      for (let i = 0; i < q.length; i += 3) {
        const d = ((q[i] * dx + q[i + 1] * dy) * Q) / P;
        if (d < lo) lo = d;
        if (d > hi) hi = d;
      }
    const pc = (M[m] + 0.5) * dx + (M[m + 1] + 0.5) * dy,
      sl = [0, 1, 2].map((i) => M[m + 5 + i] * dx + M[m + 8 + i] * dy);
    return { ang, c0: c.map((v, i) => clamp8(v + sl[i] * (lo - pc))), c1: c.map((v, i) => clamp8(v + sl[i] * (hi - pc))) };
  };
  const pack = () => {
    LP = V.loops(G, k);
    return V.encode(LP, (r) => (hide && hide[r] ? null : al ? { ...colour(r), a: al[r] } : colour(r)), {
      w: W,
      h: H,
      prec: P,
      ...(hide ? { a: 1 } : {}),
    });
  };
  if (style !== 'pixel' && (o.edges ?? 1) > 0) {
    const w = W * Q;
    const h = H * Q;
    const nc = alpha ? 4 : 3;
    const err = new Float32Array(N * nc);
    const cl = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
    const diff = (l, r, x, y, D) => {
      const m = l * 11;
      const n = r * 11;
      const a = alpha ? (hide[l] ? 0 : al[l] / 255) : 1;
      const b = alpha ? (hide[r] ? 0 : al[r] / 255) : 1;
      for (let c = 0; c < 3; c++)
        D[c] =
          a * cl(M[m + 2 + c] + M[m + 5 + c] * (x - 0.5 - M[m]) + M[m + 8 + c] * (y - 0.5 - M[m + 1])) -
          b * cl(M[n + 2 + c] + M[n + 5 + c] * (x - 0.5 - M[n]) + M[n + 8 + c] * (y - 0.5 - M[n + 1]));
      if (alpha) D[3] = 255 * (a - b);
    };
    const { aim } = res0;
    const said = [];
    let miss = 0;
    let best = null;
    const keep = (db, slack = 0) => {
      if (best && best.db > db + slack) return;
      best = { db, c: G.arcs.map((A) => A.c), X: G.X.slice(), Y: G.Y.slice(), M: M.slice() };
    };
    const look = (slack) => {
      const px = player.codimgRaster(player.codimgParse(new Uint8Array(pack().buf)), 1, 0, 0, W, H);
      let e = 0;
      for (let i = 0; i < N; i++) {
        const a = alpha ? src0[i * 4 + 3] / 255 : 1;
        const b = alpha ? px[i * 4 + 3] / 255 : 1;
        for (let c = 0; c < 3; c++) {
          const v = src0[i * 4 + c] * a - px[i * 4 + c] * b;
          err[i * nc + c] = aim ? aim[c][i] - px[i * 4 + c] : v;
          e += v * v;
        }
        if (alpha) err[i * nc + 3] = src0[i * 4 + 3] - px[i * 4 + 3];
      }
      const db = 10 * Math.log10((65025 * 3 * N) / Math.max(1e-9, e));
      said.push(db.toFixed(2));
      keep(db, slack);
      return db;
    };
    const rounds = o.edges ?? (N <= 1e6 ? 6 : 4);
    const reshape = (tol) => {
      for (const A of G.lone || G.arcs) if (A.S) G.refit(A, tol);
      if (G.chains) V.fitChains(G, tol * (o.tol ?? 0.07) * Q);
    };
    let grid = res0.L;
    for (let it = 0; it < rounds; it++) {
      look();
      if (o.join !== 0) V.string(G, V.joints(G, diff, nc, w, h, Q));
      if (it || G.chains) V.settle(G, Q);
      if (it < 4 && o.slim !== 0) V.slim(G, k, M, diff, err, nc, W, H, Q);
      const { nx } = V.nudge(G, diff, err, nc, W, H, Q, { soft: o.soft ?? 0.8 });
      V.moveNodes(G, nx, w, h);
      reshape(1);
      T.tint(grid, k, M, err, nc, W, H, Q, 1);
    }
    // 收尾：再理顺两遍，然后只校颜色
    for (let i = 0; i < 2; i++) V.settle(G, Q);
    if (clean && G.chains) V.settle(G, Q, 0.12, 6); // 压缩过的图边界更不准，再理顺一点：原尺寸分数略低，放大后更像
    reshape(1);
    // 互相穿插的弧退回一半位移，用更紧的容差重拟合
    for (const s of [0.45, 0.15, 0.03, 0]) {
      const R = V.raster(G, w, h, Q, prec);
      grid = R.L;
      miss = R.miss;
      if (!R.bad.size || !s) break;
      for (const i of R.bad) {
        const A = G.arcs[i];
        if (A.d) for (let j = 0; j < A.d.length; j++) A.d[j] *= 0.5;
        if (A.S) G.refit(A, s);
      }
    }
    look();
    for (let i = 0; i < 2; i++) {
      T.tint(grid, k, M, err, nc, W, H, Q, 1);
      look(clean ? 0.6 : 0.4); // 收尾这版线条更顺，只要分数没掉多少就用它
    }
    G.arcs.forEach((A, i) => (A.c = best.c[i]));
    G.X.set(best.X);
    G.Y.set(best.Y);
    M.set(best.M);
    lap('画出来对照原图改形状和颜色', said.join(' → '), '，穿插', miss);
  }
  // 抠掉四周的纯色底：占住大部分画面边缘的那种颜色，连同挨着它的同色碎块，都变成透明。'all' = 被图形围住的同色部分也抠掉
  let ground = null;
  if (o.cutout && !alpha) {
    const w = W * Q;
    const h = H * Q;
    const touch = new Int32Array(k);
    for (let x = 0; x < w; x++) for (const y of [0, h - 1]) touch[C.L[y * w + x]]++;
    for (let y = 0; y < h; y++) for (const x of [0, w - 1]) touch[C.L[y * w + x]]++;
    const tone = (r) => [2, 3, 4].map((c) => M[r * 11 + c]);
    const apart = (a, b) => Math.max(...a.map((v, c) => Math.abs(v - b[c])));
    const main = touch.reduce((b, v, r) => (v > touch[b] ? r : b), 0);
    ground = tone(main).map(clamp8);
    const drop = new Uint8Array(k);
    for (let r = 0; r < k; r++) if ((touch[r] || o.cutout === 'all') && apart(tone(r), ground) <= 14) drop[r] = 1;
    for (let grow = 1; grow;) {
      grow = 0;
      for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i++)
          for (const j of [x + 1 < w ? i + 1 : i, y + 1 < h ? i + w : i]) {
            const [a, b] = [C.L[i], C.L[j]];
            if (drop[a] === drop[b]) continue;
            const r = drop[a] ? b : a;
            if (apart(tone(r), ground) <= 6) drop[r] = grow = 1;
          }
    }
    hide = drop;
    al = new Uint8Array(k).fill(255);
  }
  const E = pack(),
    data = zlib.deflateRawSync(E.buf, { level: 9 }).toString('base64');
  lap('编码', E.regions, '块（', E.grads, '个渐变），', E.points, '个控制点，', (data.length / 1e6).toFixed(2) + ' MB');
  return {
    data,
    style,
    regions: E.regions,
    grads: E.grads,
    points: E.points,
    curves: G.arcs.length,
    estPSNR: est,
    noise,
    smeared,
    ground,
    Q,
    seconds: (T.now() - t0) / 1000,
  };
}
