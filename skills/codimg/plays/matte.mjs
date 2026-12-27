// 抠东西：圈一下、点几下，把画里的一朵花、一个人、一只猫，连绒毛和发丝带半透明的边抠出来；细杆沿着点几下就能整根抠；抠走以后身后露出什么也能补。
// 和 cutout.mjs 分工：那边照描稿的边剪，边是硬的，不用模型；这边认得出「这是一样东西」，边是软的，要用 onnx.mjs 里的两个小模型。
// 出来的只是「哪里是它、有几成」和补好的底。底是模型画的像素，照规矩不能写进网页，要再描一遍（traceImage）。
import { signedDistance } from '../scripts/lib/layers.mjs';
import { blur, toFeat } from '../scripts/lib/trace.mjs';
import { islands } from './cutout.mjs';
import { fringe } from './fringe.mjs';
import { model, need } from './onnx.mjs';

/** 改了抠法就加一，存着的旧结果不再用 */
export const MATTE = 6;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

/** 缩放一层数（缩小取平均，放大取双线性）。n 是每个像素几个数 */
function resize(src, w, h, W, H, n = 1) {
  const axis = (a, A) =>
    Array.from({ length: A }, (_, i) => {
      const k = a / A;
      const wide = Math.max(1, k);
      const c = (i + 0.5) * k - 0.5;
      const list = [];
      let sum = 0;
      for (let p = Math.ceil(c - wide); p <= c + wide; p++) {
        const t = 1 - Math.abs(p - c) / wide;
        if (t > 0) list.push([clamp(p, 0, a - 1), t]), (sum += t);
      }
      return list.map(([p, t]) => [p, t / sum]);
    });
  const [X, Y] = [axis(w, W), axis(h, H)];
  const mid = new Float32Array(W * h * n);
  for (let y = 0; y < h; y++) for (let x = 0; x < W; x++) for (const [p, t] of X[x]) for (let c = 0; c < n; c++) mid[(y * W + x) * n + c] += src[(y * w + p) * n + c] * t;
  const out = new Float32Array(W * H * n);
  for (let y = 0; y < H; y++) for (const [p, t] of Y[y]) for (let i = 0; i < W * n; i++) out[y * W * n + i] += mid[p * W * n + i] * t;
  return out;
}

/** 剪一块出来，每个像素三个数 */
const crop = ({ w, rgba }, [x, y, W, H]) => {
  const out = new Float32Array(W * H * 3);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) for (let c = 0; c < 3; c++) out[(j * W + i) * 3 + c] = rgba[((y + j) * w + x + i) * 4 + c];
  return out;
};
/** 一个像素挨着三个数 → 三层 */
const planes = (px, N, f) => {
  const out = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) out[c * N + i] = f(px[i * 3 + c], c);
  return out;
};

/**
 * 打开一张画，之后随便抠。im：{ w, h, rgba }，坐标都照它的像素。
 * look(点, was, 窗口)：点几下认一认，不抠边，很快。was 是上一回圈出来的，照着它再圈准一点；窗口 [x, y, 宽, 高] 凑近了只看这一块
 * thing(…)：一样东西，返回 { x, y, w, h, a }，a 每像素一字节，0 到 255 是它占几成；odd 是点空了、没用上的 also。没认出来返回 null
 * stem(…)：一根细杆，多一个 line：[[x, y, 半宽], …]，照给的点从头走到尾
 * empty(hole)：洞里补上身后的东西，返回一份新的 rgba，洞外不动
 */
export async function scissors(im, { note } = {}) {
  await need(['sam-see.onnx', 'sam-pick.onnx'], note); // 补身后的那个大，用到再下
  const { w, h } = im;
  const U = Math.sqrt(w * h) / 1000;
  const window = (x0, y0, x1, y1, pad) => {
    const [a, b] = [clamp(Math.floor(x0 - pad), 0, w - 2), clamp(Math.floor(y0 - pad), 0, h - 2)];
    return [a, b, clamp(Math.ceil(x1 + pad), a + 2, w) - a, clamp(Math.ceil(y1 + pad), b + 2, h) - b];
  };

  /* ── 认东西 ── */
  const seen = new Map();
  /** 看一眼这一块（整张画，或者小东西周围放大了看），之后在里面点几下都很快 */
  const see = async (box) => {
    const key = box.join();
    if (!seen.has(key)) {
      const [MU, SD] = [[0.485, 0.456, 0.406], [0.229, 0.224, 0.225]]; // prettier-ignore
      const px = resize(crop(im, box), box[2], box[3], 1024, 1024, 3);
      const run = await model('sam-see.onnx', { graphOptimizationLevel: 'disabled' }); // 它的形状记录和优化器合不来
      const got = await run({ image: [[1, 3, 1024, 1024], planes(px, 1 << 20, (v, c) => (v / 255 - MU[c]) / SD[c])] });
      seen.set(key, Object.fromEntries(Object.entries(got).map(([k, t]) => [k, [t.dims, t.data]])));
    }
    return seen.get(key);
  };
  /** 点几下，三个答案原样给出来：q 是各有多大把握，m 是 256 × 256 的小格子（大于 0 是它）。was：上一回圈出来的，照着它再圈准一点 */
  const look = async (view, pts, was) => {
    const eye = await see(view);
    const run = await model('sam-pick.onnx');
    const at = new Float32Array(pts.flatMap(([x, y]) => [((x - view[0]) * 1024) / view[2], ((y - view[1]) * 1024) / view[3]]));
    const got = await run({
      ...eye,
      point_coords: [[1, pts.length, 2], at],
      point_labels: [[1, pts.length], BigInt64Array.from(pts, (p) => BigInt(p[2]))],
      mask_input: [[1, 1, 256, 256], was || new Float32Array(65536)],
      has_mask_input: [[1, 1], Float32Array.of(was ? 1 : 0)],
    });
    const [q, m] = [[...got.iou_predictions.data], got.low_res_masks.data];
    return { q, m: q.map((_, k) => m.slice(k * 65536, k * 65536 + 65536)) };
  };
  /** 点几下 → 这一块里哪些是它（大于 0）。few：只点了一下时要小的那个 */
  const pick = async (view, pts, few) => {
    const { q, m } = await look(view, pts);
    return resize(m[few ? 0 : q.indexOf(Math.max(...q))], 256, 256, view[2], view[3]);
  };

  /** 半透明的边。sure：每个像素 1 准是、0 准不是、0.5 说不准；只改说不准的。lean：认东西的模型觉得它占几成，颜色说不清的地方听它的 */
  const soften = (box, sure, lean, { free, solid } = {}) => {
    const [, , W, H] = box;
    const k = Math.min(1, Math.sqrt(1.6e6 / (W * H))); // 太大的缩小了算，边再放大回来
    const [a, b] = [Math.round(W * k), Math.round(H * k)];
    const small = (v) => (k < 1 ? resize(v, W, H, a, b) : v);
    const px = resize(crop(im, box), W, H, a, b, 3);
    const [three, like] = [small(sure).map((v) => (v > 0.99 ? 1 : v < 0.01 ? 0 : 0.5)), small(lean)];
    let out = fringe(px, three, a, b, like, solid);
    // 和认东西的模型说得不一样，只许是一丝一丝的：绒毛、发丝它看不见。成片的不一样，是颜色碰巧像，照它的来，重算一遍
    const spare = free && small(free);
    const odd = Uint8Array.from(out, (v, i) => +(three[i] === 0.5 && Math.abs(v - like[i]) > 0.35 && !(spare && spare[i] > 0.05)));
    const r = Math.max(2, 2.6 * U * k);
    const core = signedDistance(odd, a, b).map((d) => +(d > r));
    if (!solid && core.some(Boolean)) {
      const near = signedDistance(Uint8Array.from(core), a, b);
      for (let i = 0; i < a * b; i++) if (near[i] > -r - 2 && three[i] === 0.5 && Math.abs(like[i] - 0.5) > 0.3) three[i] = Math.round(like[i]);
      out = fringe(px, three, a, b, like, solid);
    }
    if (k < 1) out = resize(out, a, b, W, H);
    return Uint8Array.from(sure, (s, i) => {
      const v = s === 1 ? 1 : s === 0 ? 0 : out[i];
      return v < 0.04 ? 0 : v > 0.96 ? 255 : Math.round(v * 255);
    });
  };
  /** 只留连着里头的那几块，四周飘着的碎点不要 */
  const tidy = (a, W, H, core) => {
    const [id, size] = islands(W, H, (i) => a[i] > 12);
    const keep = new Uint8Array(size.length);
    for (let i = 0; i < W * H; i++) if (core[i] > 0) keep[id[i]] = 1;
    for (let i = 0; i < W * H; i++) if (!keep[id[i]]) a[i] = 0;
    return a;
  };
  /** 四边空着的裁掉 */
  const trim = ([x, y, W, H], a, more) => {
    let [x0, y0, x1, y1] = [W, H, -1, -1];
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (a[j * W + i]) (x0 = Math.min(x0, i)), (x1 = Math.max(x1, i)), (y0 = Math.min(y0, j)), (y1 = Math.max(y1, j));
    if (x1 < 0) return null;
    const [P, Q] = [x1 - x0 + 1, y1 - y0 + 1];
    const out = new Uint8Array(P * Q);
    for (let j = 0; j < Q; j++) out.set(a.subarray((y0 + j) * W + x0, (y0 + j) * W + x0 + P), j * P);
    return { x: x + x0, y: y + y0, w: P, h: Q, a: out, ...more };
  };

  /**
   * 透过缝看见的底：围巾穗子之间、提灯的手和绳子之间，认东西的模型常常一起圈进来。颜色和旁边的底一个样的小块挑出来，交给软边去判。
   * 只认颜色鲜明又干净的底；它自己身上也常有这个颜色的，一块都不挑
   */
  const through = ([x, y, W, H], mask, deep, band, across) => {
    feat ||= toFeat(...[0, 1, 2].map((c) => Float32Array.from({ length: w * h }, (_, i) => im.rgba[i * 4 + c])));
    const near = feat.map((f) => {
      const part = new Float32Array(W * H);
      for (let j = 0; j < H; j++) part.set(f.subarray((y + j) * w + x, (y + j) * w + x + W), j * W);
      return blur(part, W, H, Math.max(0.8, 0.9 * U));
    });
    // 底的颜色：四周一圈按小格取平均，再往里匀开
    const size = Math.max(W, H) / 28;
    const [P, Q] = [Math.ceil(W / size), Math.ceil(H / size)];
    const cell = (i) => ((((i / W) | 0) / size) | 0) * P + (((i % W) / size) | 0);
    const sum = Array.from({ length: 5 }, () => new Float32Array(P * Q));
    for (let i = 0; i < W * H; i++) {
      if (deep[i] > -band || deep[i] < -band - 0.3 * across) continue;
      const k = cell(i);
      const v = near.map((f) => f[i]);
      sum[0][k]++;
      for (let c = 0; c < 3; c++) sum[c + 1][k] += v[c];
      sum[4][k] += v[0] ** 2 + v[1] ** 2 + v[2] ** 2;
    }
    const wide = [1.2, 3, 7].map((s) => sum.map((v) => blur(v, P, Q, s)));
    const back = Array.from({ length: P * Q }, (_, k) => {
      const g = wide.find((g) => g[0][k] > 0.02 * size * size) || wide[2];
      const m = [1, 2, 3].map((c) => g[c][k] / (g[0][k] || 1));
      const rough = Math.sqrt(Math.max(0, g[4][k] / (g[0][k] || 1) - m[0] ** 2 - m[1] ** 2 - m[2] ** 2));
      return g[0][k] && rough < 7 && Math.hypot(m[1], m[2]) > 8 ? [...m, rough] : null;
    });
    // 每个像素和底差多少；它这一带平均差多少。底越是和它不像，越可以放宽了认
    const off = new Float32Array(W * H).fill(-1);
    const [own, count] = [new Float32Array(P * Q), new Float32Array(P * Q)];
    for (let i = 0; i < W * H; i++) {
      const k = cell(i);
      const b = mask[i] && back[k];
      if (b) (off[i] = Math.hypot(near[0][i] - b[0], near[1][i] - b[1], near[2][i] - b[2])), (own[k] += off[i]), count[k]++;
    }
    const [sums, counts] = [blur(own, P, Q, 1.5), blur(count, P, Q, 1.5)];
    const like = Float32Array.from(off, (d, i) => {
      if (d < 0) return 0;
      const k = cell(i);
      return +(d < clamp((0.28 * sums[k]) / (counts[k] || 1), 1.7 * back[k][3] + 2.5, 13));
    });
    const calm = blur(like, W, H, Math.max(1, 1.2 * U));
    const [id, many] = islands(W, H, (i) => like[i]);
    const [edge, firm] = [new Float32Array(many.length).fill(1e6), new Float32Array(many.length)];
    for (let i = 0; i < W * H; i++) if (id[i]) (edge[id[i]] = Math.min(edge[id[i]], deep[i])), (firm[id[i]] += calm[i] > 0.5);
    const all = mask.reduce((a, v) => a + v, 0);
    const good = many.map((n, k) => k > 0 && firm[k] > (2 * U) ** 2 && edge[k] < 0.12 * across);
    const total = many.reduce((a, n, k) => a + (k ? n : 0), 0);
    return total < 0.1 * all && Uint8Array.from(id, (k) => +(good[k] === true));
  };

  /**
   * 漏掉的一截：伸出去的手指、耳朵尖，小格子里常常少圈一根。底干净、挨着它、和底明显不是一个颜色、又和它身上旁边的颜色一样的小块，就是它的。
   * 底花的、伸得太远的（身后的窗框、地上的影子）、颜色对不上的都不碰
   */
  const missed = (view, body, across) => {
    feat ||= toFeat(...[0, 1, 2].map((c) => Float32Array.from({ length: w * h }, (_, i) => im.rgba[i * 4 + c])));
    const [X, Y, W, H] = view;
    const lab = (i, c) => feat[c][(((i / W) | 0) + Y) * w + (i % W) + X];
    const apart = (i, m) => Math.hypot(lab(i, 0) - m[0], lab(i, 1) - m[1], lab(i, 2) - m[2]);
    const deep = signedDistance(body, W, H);
    const far = -0.22 * across;
    // 底：按小格取平均，匀开；把离平均太远的扔掉再来一遍，漏掉的那一截就不会混进底里
    const size = across / 28;
    const [P, Q] = [Math.ceil(W / size), Math.ceil(H / size)];
    const cell = (i) => ((((i / W) | 0) / size) | 0) * P + (((i % W) / size) | 0);
    let back = null;
    for (const go of [0, 1, 2]) {
      const sum = Array.from({ length: 5 }, () => new Float32Array(P * Q));
      for (let i = 0; i < W * H; i++) {
        const k = cell(i);
        if (deep[i] > -3 * U || deep[i] < 1.4 * far || (go && (!back[k] || apart(i, back[k]) > Math.max(8, 1.5 * back[k][3])))) continue;
        const v = [0, 1, 2].map((c) => lab(i, c));
        sum[0][k]++;
        for (let c = 0; c < 3; c++) sum[c + 1][k] += v[c];
        sum[4][k] += v[0] ** 2 + v[1] ** 2 + v[2] ** 2;
      }
      const g = sum.map((v) => blur(v, P, Q, 1.6));
      back = Array.from({ length: P * Q }, (_, k) => {
        const n = g[0][k];
        if (n < 0.02 * size * size) return null;
        const m = [1, 2, 3].map((c) => g[c][k] / n);
        return [...m, Math.sqrt(Math.max(0, g[4][k] / n - m[0] ** 2 - m[1] ** 2 - m[2] ** 2))];
      });
    }
    const other = Uint8Array.from(body, (b, i) => {
      if (b || deep[i] < far) return 0;
      const m = back[cell(i)];
      return +(!!m && m[3] < 6 && apart(i, m) > Math.max(14, 4 * m[3]));
    });
    const [id, many] = islands(W, H, (i) => other[i]);
    const thick = new Float32Array(many.length);
    signedDistance(other, W, H).forEach((d, i) => (thick[id[i]] = Math.max(thick[id[i]], d)));
    const [top, low] = [new Float32Array(many.length).fill(-1e6), new Float32Array(many.length)];
    for (let i = 0; i < W * H; i++) if (id[i]) (top[id[i]] = Math.max(top[id[i]], deep[i])), (low[id[i]] = Math.min(low[id[i]], deep[i]));
    const bulk = body.reduce((n, v) => n + v, 0);
    const out = body.slice();
    const each = many.map(() => []);
    id.forEach((k, i) => k && each[k].push(i));
    many.forEach((n, k) => {
      if (!k || n > 0.03 * bulk || thick[k] < 1.2 * U || top[k] < -3 * U || low[k] < -0.04 * across) return;
      const own = each[k];
      const [xs, ys] = [own.map((i) => i % W), own.map((i) => (i / W) | 0)].map((v) => v.reduce(([a, b], x) => [Math.min(a, x), Math.max(b, x)], [1e9, 0]));
      const r = 0.08 * across;
      const by = [];
      const step = Math.max(1, Math.round(2 * U));
      for (let y = Math.max(0, Math.round(ys[0] - r)); y < Math.min(H, ys[1] + r); y += step)
        for (let x = Math.max(0, Math.round(xs[0] - r)); x < Math.min(W, xs[1] + r); x += step) if (body[y * W + x]) by.push([0, 1, 2].map((c) => lab(y * W + x, c)));
      const some = own.filter((_, i) => i % Math.ceil(own.length / 400) === 0);
      const same = some.filter((i) => by.some((m) => apart(i, m) < 5)).length / some.length;
      const clear = some.map((i) => apart(i, back[cell(i)])).sort((a, b) => a - b)[some.length >> 1];
      if (same > 0.85 && clear > 22) for (const i of own) out[i] = 1;
    });
    return out;
  };

  /**
   * 已经圈出来的，凑近了照着再圈一遍：整张画缩到 1024 认出来的边，一格就是好几个像素。
   * 返回 view 这一块里每个像素有多像它（大于 0 是它），和现在一格是几个像素；认成了别的就用原来的
   */
  const closer = async (view, body, near, [x0, y0, x1, y1]) => {
    const [, , VW, VH] = view;
    const cell = Math.max(VW, VH) / 256;
    const at = window(view[0] + x0, view[1] + y0, view[0] + x1 + 1, view[1] + y1 + 1, 0.12 * Math.max(x1 - x0, y1 - y0));
    const [, , W, H] = at;
    if (W * H > 0.7 * VW * VH) return [near, cell];
    const [X, Y] = [at[0] - view[0], at[1] - view[1]];
    const was = new Float32Array(W * H).fill(-8);
    const on = new Uint8Array(W * H);
    const each = (f) => {
      for (let j = Math.max(0, -Y); j < Math.min(H, VH - Y); j++) for (let i = Math.max(0, -X); i < Math.min(W, VW - X); i++) f(j * W + i, (j + Y) * VW + i + X);
    };
    each((q, k) => ((on[q] = body[k]), (was[q] = clamp(body[k] ? Math.max(near[k], 1) : Math.min(near[k], -1), -10, 10))));
    const deep = signedDistance(on, W, H);
    const heart = deep.reduce((b, v, i) => (v > deep[b] ? i : b), 0);
    let small = resize(was, W, H, 256, 256);
    let got;
    for (let k = 0; k < 2; k++) {
      const { m } = await look(at, [[at[0] + (heart % W), at[1] + ((heart / W) | 0), 1]], small);
      const like = m.map((o) => {
        let [both, any] = [0, 0];
        for (let i = 0; i < 65536; i++) (both += o[i] > 0 && small[i] > 0), (any += o[i] > 0 || small[i] > 0);
        return both / any;
      });
      const n = like.indexOf(Math.max(...like));
      if (like[n] < 0.85) break;
      small = got = m[n];
    }
    if (!got) return [near, cell];
    const fine = resize(got, 256, 256, W, H);
    // 只许挪边：整块多出来、整块不见的（脚下的滑雪板）是它改了主意，照旧
    const other = Uint8Array.from(on, (v, i) => +(v !== +(fine[i] > 0)));
    const [id, many] = islands(W, H, (i) => other[i]);
    const thick = new Float32Array(many.length);
    signedDistance(other, W, H).forEach((d, i) => (thick[id[i]] = Math.max(thick[id[i]], d)));
    const out = near.slice();
    each((q, k) => {
      if (id[q] && thick[id[q]] > 1.3 * cell) return;
      out[k] = deep[q] > 3 * cell ? Math.max(4, fine[q]) : deep[q] < -3 * cell ? Math.min(-4, fine[q]) : fine[q];
    });
    return [out, Math.max(W, H) / 256];
  };

  /**
   * 抠一样东西。box：[x, y, 宽, 高] 框住整样东西；on：点在它身上的几个点；off：点在不要的地方；box 和 on 至少写一样。
   * mask：已经知道大致是哪儿了（256 × 256 的小格子铺满整张画，大于 0 是它），不用再认，直接抠边；
   * also：再单独点几下，把漏掉的那几块（黑头发、花心）并进来；soft：边上多宽算说不准，不写就自己看，绒毛会自己放宽；
   * gaps：缝里透过来的底也去掉（围巾的穗子、提着的绳子之间）
   */
  const thing = async ({ box, mask: given, on = [], off = [], also = [], soft, gaps }) => {
    const pts = [...(box ? [[box[0], box[1], 2], [box[0] + box[2], box[1] + box[3], 3]] : []), ...on.map((p) => [p[0], p[1], 1]), ...off.map((p) => [p[0], p[1], 0])]; // prettier-ignore
    if (!pts.length && !given) throw new Error('要抠的东西没有框也没有点');
    const long = box ? Math.max(box[2], box[3]) : 0;
    // 小东西凑近了看：整张画缩到 1024 以后，它只剩几十个像素
    const view = !given && long && long < 0.2 * Math.max(w, h) ? window(box[0], box[1], box[0] + box[2], box[1] + box[3], long * 0.8) : [0, 0, w, h];
    const near = given ? resize(given, 256, 256, w, h) : await pick(view, pts, !box && pts.length === 1);
    const all = (m) => m.reduce((n, v) => n + (v > 0), 0);
    const [bulk, odd] = [all(near), []];
    for (const p of also) {
      const m = await pick(view, [[p[0], p[1], 1]], true);
      // 点空了会认出一大片背景：比它自己的一半还大的不要
      if (all(m) > 0.5 * bulk) odd.push(p);
      else m.forEach((v, i) => v > near[i] && (near[i] = v));
    }
    const [VW, VH] = [view[2], view[3]];
    // 最大的一块，加上点到的几块；里头的小洞填上
    const [id, size] = islands(VW, VH, (i) => near[i] > 0);
    const main = size.reduce((b, n, k) => (k && n > (size[b] || 0) ? k : b), 0);
    if (!main || size[main] < 12) return null;
    const keep = new Set([main]);
    for (const [x, y] of [...on, ...also]) keep.add(id[Math.round(clamp(y - view[1], 0, VH - 1)) * VW + Math.round(clamp(x - view[0], 0, VW - 1))]);
    size.forEach((n, k) => k && n > 0.02 * size[main] && keep.add(k));
    keep.delete(0);
    const body = Uint8Array.from(id, (k) => (keep.has(k) ? 1 : 0));
    const plug = () => {
      const [gap, holes] = islands(VW, VH, (i) => !body[i]);
      for (let i = 0; i < VW * VH; i++) if (gap[i] && holes[gap[i]] < 0.004 * size[main]) body[i] = 1;
      const r = [VW, VH, 0, 0];
      for (let i = 0; i < VW * VH; i++) if (body[i]) (r[0] = Math.min(r[0], i % VW)), (r[2] = Math.max(r[2], i % VW)), (r[1] = Math.min(r[1], (i / VW) | 0)), (r[3] = Math.max(r[3], (i / VW) | 0));
      return r;
    };
    const [like, cell] = await closer(view, body, near, plug());
    if (like !== near) for (let i = 0; i < VW * VH; i++) body[i] = +(like[i] > 0 && (near[i] > 0 ? body[i] : 1));
    const r = plug();
    body.set(missed(view, body, Math.max(r[2] - r[0], r[3] - r[1])));
    const [x0, y0, x1, y1] = plug();
    const across = Math.max(x1 - x0, y1 - y0);
    let band = soft ?? Math.max(1.6 * cell, clamp(0.025 * across, 4 * U, 9 * U));
    for (let go = 0; ; go++) {
      const at = window(view[0] + x0, view[1] + y0, view[0] + x1 + 1, view[1] + y1 + 1, band + 0.08 * across + 8);
      const [, , W, H] = at;
      const mask = new Uint8Array(W * H);
      for (let j = 0; j < H; j++)
        for (let i = 0; i < W; i++) {
          const [p, q] = [at[0] + i - view[0], at[1] + j - view[1]];
          if (p >= 0 && q >= 0 && p < VW && q < VH) mask[j * W + i] = body[q * VW + p];
        }
      const deep = signedDistance(mask, W, H);
      const thick = deep.reduce((a, b) => Math.max(a, b), 0);
      const inner = Math.min(band * (go ? 0.7 : 0.6), 0.45 * thick); // 细长的东西中间也要留一条准的
      const sure = Float32Array.from(deep, (d) => (d > inner ? 1 : d < -band ? 0 : 0.5));
      const seen = gaps && through(at, mask, deep, band, across);
      if (seen) blur(Float32Array.from(seen), W, H, 2 * U).forEach((v, i) => v > 0.08 && sure[i] === 1 && (sure[i] = 0.5));
      const lean = deep.map((d) => 1 / (1 + Math.exp(-d / (1.1 * Math.max(1, U)))));
      const a = soften(at, sure, lean, { free: seen && Float32Array.from(seen) });
      // 说不准的那圈最外面还有它：是绒毛、发丝，圈放宽再来
      let [rim, full] = [0, 0];
      for (let i = 0; i < W * H; i++) if (deep[i] < -0.72 * band && deep[i] >= -band) rim++, (full += a[i] > 40);
      if (soft === undefined && go < 2 && full > 0.1 * rim && band < 0.3 * across) {
        band *= 2;
        continue;
      }
      return trim(at, tidy(a, W, H, mask), { band, odd });
    }
  };

  /* ── 细杆 ── */
  let feat;
  /** 每个像素像不像一条 s 粗细的线（Hessian 最大的那个特征值，乘 s² 后粗细之间能比） */
  const ridge = ([x, y, W, H], s) => {
    feat ||= toFeat(...[0, 1, 2].map((c) => Float32Array.from({ length: w * h }, (_, i) => im.rgba[i * 4 + c])));
    const out = new Float32Array(W * H);
    for (const f of feat) {
      const part = new Float32Array(W * H);
      for (let j = 0; j < H; j++) part.set(f.subarray((y + j) * w + x, (y + j) * w + x + W), j * W);
      const g = blur(part, W, H, s);
      for (let j = 1; j < H - 1; j++)
        for (let i = 1; i < W - 1; i++) {
          const q = j * W + i;
          const xx = g[q - 1] + g[q + 1] - 2 * g[q];
          const yy = g[q - W] + g[q + W] - 2 * g[q];
          const xy = (g[q - W - 1] + g[q + W + 1] - g[q - W + 1] - g[q + W - 1]) / 4;
          out[q] = Math.max(out[q], (Math.abs(xx + yy) / 2 + Math.hypot((xx - yy) / 2, xy)) * s * s);
        }
    }
    return out;
  };
  /** 沿着线一段段看截面（一段里取中间值，横过去的草就不算数）：离开两旁的底、连着中线的那一截就是杆。量不出来返回 null */
  const girth = (line, dark, [X, Y]) => {
    const n = line.length;
    const [R, step] = [Math.round(32 * Math.max(1, U)), 0.5]; // 往两边各看 R 格
    const side = line.map((_, i) => {
      const [p, q] = [line[Math.max(0, i - 4)], line[Math.min(n - 1, i + 4)]];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      return [-(q[1] - p[1]) / l, (q[0] - p[0]) / l];
    });
    const cut = line.map(([x, y], i) =>
      Float32Array.from({ length: (2 * R + 1) * 3 }, (_, k) => {
        const o = (((k / 3) | 0) - R) * step;
        const [u, v] = [clamp(x + X + side[i][0] * o, 0, w - 1.01), clamp(y + Y + side[i][1] * o, 0, h - 1.01)];
        const [a, b, q] = [u % 1, v % 1, (v | 0) * w + (u | 0)];
        const L = feat[k % 3];
        return (L[q] * (1 - a) + L[q + 1] * a) * (1 - b) + (L[q + w] * (1 - a) + L[q + w + 1] * a) * b;
      }),
    );
    const mid = (v) => v.sort((a, b) => a - b)[v.length >> 1];
    const got = [];
    for (let c = 0; c < n; c += 8) {
      const near = [];
      for (let i = Math.max(0, c - 16); i <= Math.min(n - 1, c + 16); i++) if (!dark[i]) near.push(i);
      if (near.length < 9) continue;
      const P = Float32Array.from({ length: (2 * R + 1) * 3 }, (_, k) => mid(near.map((i) => cut[i][k])));
      const rim = Math.round(R * 0.3);
      const ends = [0, 2 * R + 1 - rim].map((s) => [0, 1, 2].map((k) => mid(Array.from({ length: rim }, (_, j) => P[(s + j) * 3 + k]))));
      const D = Float32Array.from({ length: 2 * R + 1 }, (_, j) => Math.min(...ends.map((e) => Math.hypot(...e.map((v, k) => P[j * 3 + k] - v)))));
      const top = D.subarray(R - 8, R + 9).reduce((a, b) => Math.max(a, b), 0);
      if (top < 5) continue;
      const on = (j) => D[j] > 0.35 * top;
      let [a, b] = [R, R];
      for (let j = R - 8; j <= R + 8; j++) if (D[j] === top) a = b = j;
      const loose = Math.round(2 * U); // 杆上的反光可能正好和底一个颜色，缝窄就跨过去
      for (let j = a - 1, m = 0; j >= 0 && m <= loose; j--) on(j) ? ((a = j), (m = 0)) : m++;
      for (let j = b + 1, m = 0; j <= 2 * R && m <= loose; j++) on(j) ? ((b = j), (m = 0)) : m++;
      if (a < rim / 2 || b > 2 * R - rim / 2) continue; // 旁边贴着别的东西，分不开
      got.push([c, ((a + b) / 2 - R) * step, ((b - a + 1) / 2) * step]);
    }
    if (got.length < 3) return null;
    const calm = [1, 2].map((k) => got.map((_, i) => mid(got.slice(Math.max(0, i - 2), i + 3).map((g) => g[k]))));
    const shift = line.map((_, i) => {
      let j = got.findIndex((g) => g[0] >= i);
      if (j < 0) return calm[0].at(-1);
      if (!j) return calm[0][0];
      const t = (i - got[j - 1][0]) / (got[j][0] - got[j - 1][0]);
      return calm[0][j - 1] * (1 - t) + calm[0][j] * t;
    });
    return { mid: shift, half: mid([...calm[1]]), nx: side.map((s) => s[0]), ny: side.map((s) => s[1]) };
  };
  /** 一根细杆：points 沿着它从一头点到另一头，四到六个，点偏一点不要紧，会自己吸到杆上。half：半宽，不写就自己量。
      under：压在它前面的东西（thing 的结果），被挡住的一段照两头的走向接过去，line 里那几个点的第四个数是 1 */
  const stem = async (points, { half, under = [] } = {}) => {
    const [xs, ys] = [0, 1].map((n) => points.map((p) => p[n]));
    const at = window(Math.min(...xs), Math.min(...ys), Math.max(...xs) + 1, Math.max(...ys) + 1, 44 * U);
    const [X, Y, W, H] = at;
    const P = points.map(([x, y]) => [clamp(x - X, 1, W - 2), clamp(y - Y, 1, H - 2)]);
    const runs = P.slice(1).map((q, i) => [P[i], q]);
    const hid = new Uint8Array(W * H);
    if (under.length) {
      const all = gap(under, w, h, 3 * U);
      for (let j = 0; j < H; j++) hid.set(all.subarray((Y + j) * w + X, (Y + j) * w + X + W), j * W);
    }
    // 离点连成的折线多远
    const off = new Float32Array(W * H).fill(1e9);
    for (const [[ax, ay], [bx, by]] of runs) {
      const l = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
      for (let j = 0; j < H; j++)
        for (let i = 0; i < W; i++) {
          const t = clamp(((i - ax) * (bx - ax) + (j - ay) * (by - ay)) / l);
          off[j * W + i] = Math.min(off[j * W + i], Math.hypot(i - ax - t * (bx - ax), j - ay - t * (by - ay)));
        }
    }
    // 杆多粗：折线附近哪种粗细的线最明显。差不多明显就要粗的：细的多半是杆上那道反光
    const tries = [];
    for (const s of half ? [half * 0.8] : [1.6, 2.4, 3.6, 5.4, 8].map((v) => v * Math.max(1, U))) {
      const r = ridge(at, s);
      const near = [];
      const step = Math.max(1, Math.round(3 * U));
      for (const [a, b] of runs) {
        const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
        for (let k = 0; k < n; k++) {
          const [cx, cy] = [0, 1].map((c) => Math.round(a[c] + ((b[c] - a[c]) * k) / n));
          if (hid[cy * W + cx]) continue;
          let top = 0;
          for (let v = -8 * U; v <= 8 * U; v++) for (let u = -8 * U; u <= 8 * U; u++) top = Math.max(top, r[Math.round(cy + v) * W + Math.round(cx + u)] || 0);
          near.push(top);
        }
      }
      near.sort((a, b) => a - b);
      tries.push({ score: near[near.length >> 1] || 0, r, s });
    }
    const most = Math.max(...tries.map((t) => t.score));
    const best = tries.findLast((t) => t.score >= 0.8 * most);
    const cost = best.r.map((v, i) => (hid[i] ? 0.3 : 0.05 + Math.exp((-3 * v) / (1.4 * best.score || 1))) + (off[i] / (26 * U)) ** 4);
    const trail = () => {
      const path = [];
      for (const [a, b] of runs) path.push(...walk(cost, W, H, a.map(Math.round), b.map(Math.round)).slice(path.length ? 1 : 0));
      return path;
    };
    // 杆是顺的，不会突然拐一下再拐回来：第一遍的线抹顺了，第二遍离它越远越贵，才不会被横过去的草带跑
    let line = trail();
    for (let k = 0; k < 2; k++) line = even(line, 26 * U);
    const from = reach(line, W, H, 40 * U);
    for (let i = 0; i < W * H; i++) cost[i] += (from[i] / (7 * U)) ** 2 * 0.5;
    runs.forEach(([a, b], i) => i && (runs[i][0] = runs[i - 1][1] = nearest(line, a))); // 点偏了的挪到线上
    line = trail();
    for (let k = 0; k < 3; k++) line = even(line, 5 * U);
    line = resample(line, 2 * U);
    let dark = line.map(([x, y]) => hid[Math.round(y) * W + Math.round(x)]);
    // 线多半吸在杆的亮边、暗边上：照截面量出两边到哪儿，挪到正中间
    let body = half ? null : girth(line, dark, at);
    if (body?.half < 0.9 * best.s) body = null; // 比刚才估的细得多：只量到了一道边
    if (body) {
      line = resample(even(line.map(([x, y], i) => [x + body.nx[i] * body.mid[i], y + body.ny[i] * body.mid[i]]), 5 * U), 2 * U);
      dark = line.map(([x, y]) => hid[clamp(Math.round(y), 0, H - 1) * W + clamp(Math.round(x), 0, W - 1)]);
    }
    // 挡住的一段：两头各往外看一小截的走向，中间用一条顺着两头的弧线接上
    for (let i = 1; i < line.length; i++) {
      if (!dark[i] || dark[i - 1]) continue;
      const j = dark.indexOf(0, i);
      if (j < 0) continue;
      const [p, q] = [line[i - 1], line[j]];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const go = (a, b) => {
        const m = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        return [((b[0] - a[0]) * l) / m, ((b[1] - a[1]) * l) / m];
      };
      const [a, b] = [go(line[Math.max(0, i - 13)], p), go(q, line[Math.min(line.length - 1, j + 12)])];
      for (let k = i; k < j; k++) {
        const t = (k - i + 1) / (j - i + 1);
        const [t2, t3] = [t * t, t * t * t];
        line[k] = [0, 1].map((c) => (2 * t3 - 3 * t2 + 1) * p[c] + (t3 - 2 * t2 + t) * a[c] + (3 * t2 - 2 * t3) * q[c] + (t3 - t2) * b[c]);
      }
      i = j;
    }
    // 一头钻到别的东西后面就没再出来：照看得见的走向，顺着弯过去到那个点
    for (const back of [false, true]) {
      if (back) line.reverse(), dark.reverse();
      const n = dark.indexOf(0);
      if (n > 1) {
        const [p, c, q] = [line[n], line[Math.min(line.length - 1, n + 12)], line[0]];
        const m = Math.hypot(q[0] - p[0], q[1] - p[1]) / 2 / (Math.hypot(p[0] - c[0], p[1] - c[1]) || 1);
        const mid = [0, 1].map((k) => p[k] + (p[k] - c[k]) * m);
        for (let i = 0; i < n; i++) {
          const t = 1 - i / n;
          line[i] = [0, 1].map((k) => (1 - t) ** 2 * p[k] + 2 * t * (1 - t) * mid[k] + t * t * q[k]);
        }
      }
      if (back) line.reverse(), dark.reverse();
    }
    // 只在中线两边窄窄一条里抠
    const guess = half || body?.half || best.s * 1.25;
    const far = reach(line, W, H, guess * 3 + 5 * U);
    const sure = Float32Array.from(far, (d, i) => (hid[i] ? 0 : d <= Math.max(0.8, guess * 0.4) ? 1 : d <= guess * 2 + 3 * U ? 0.5 : 0));
    const soft = soften(at, sure, far.map((d, i) => (hid[i] ? 0 : 1 / (1 + Math.exp((d - guess) / (0.3 * guess + 0.5))))), { solid: true });
    // 杆是实的，边很窄：离得远还剩一点点的是雾，不要
    const firm = soft.map((v, i) => (sure[i] === 1 ? v : 255 * clamp((v / 255 - 0.16) / 0.68) * clamp((guess * 2 + 3 * U - far[i]) / (guess * 0.5 + 2 * U))));
    const a = tidy(firm, W, H, sure.map((v) => (v === 1 ? 1 : 0)));
    const wide = line.map(([x, y], i) => {
      const [p, q] = [line[Math.max(0, i - 3)], line[Math.min(line.length - 1, i + 3)]];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const [nx, ny] = [-(q[1] - p[1]) / l, (q[0] - p[0]) / l];
      let s = 0;
      for (const e of [1, -1]) for (let d = 0.25; d < guess * 2 + 3 * U; d += 0.5) {
          const v = a[Math.round(y + ny * d * e) * W + Math.round(x + nx * d * e)] || 0;
          if (v < 30) break;
          s += v / 510;
        }
      return s / 2;
    });
    const middle = (v) => v.sort((x, y) => x - y)[v.length >> 1];
    const typical = middle(wide.filter((_, i) => !dark[i]));
    const mid = wide.map((_, i) => middle(wide.slice(Math.max(0, i - 6), i + 7).filter((_, k) => !dark[Math.max(0, i - 6) + k])) ?? typical); // 被别的东西横过的地方会量宽，取中间的
    return trim(at, a, { line: line.map(([x, y], i) => [x + X, y + Y, mid[i], dark[i]]), half: typical });
  };

  /* ── 补身后的东西 ── */
  const paint = async (px, hole) => {
    const run = await model('lama.onnx');
    const got = await run({ image: [[1, 3, 512, 512], planes(px, 1 << 18, (v) => v / 255)], mask: [[1, 1, 512, 512], hole] });
    return Object.values(got)[0].data; // 三层，0 到 255
  };
  const empty = async (hole) => {
    await need(['lama.onnx'], note);
    // 一块要算十来秒，画太大就缩小了补，再放大回来：露出来的多半在动，差这一点看不出
    const s = Math.min(1, 1200 / Math.max(w, h));
    if (s === 1) return mend(im, hole);
    const [W, H] = [Math.round(w * s), Math.round(h * s)];
    const px = resize(crop(im, [0, 0, w, h]), w, h, W, H, 3);
    const got = await mend({ w: W, h: H, rgba: Uint8Array.from({ length: W * H * 4 }, (_, i) => (i % 4 < 3 ? Math.round(px[(i >> 2) * 3 + (i % 4)]) : 255)) }, resize(Float32Array.from(hole, (v) => (v ? 1 : 0)), w, h, W, H).map((v) => (v > 0.01 ? 1 : 0)));
    const big = resize(crop({ w: W, rgba: got }, [0, 0, W, H]), W, H, w, h, 3);
    const rgba = new Uint8Array(im.rgba);
    for (let i = 0; i < w * h; i++) if (hole[i]) for (let c = 0; c < 3; c++) rgba[i * 4 + c] = Math.round(big[i * 3 + c]);
    return rgba;
  };
  const mend = async ({ w, h, rgba: from }, hole) => {
    const U = Math.sqrt(w * h) / 1000;
    const out = Float32Array.from({ length: w * h * 3 }, (_, i) => from[((i / 3) | 0) * 4 + (i % 3)]);
    const done = () => {
      const rgba = new Uint8Array(from);
      for (let i = 0; i < w * h; i++) if (hole[i]) for (let c = 0; c < 3; c++) rgba[i * 4 + c] = clamp(Math.round(out[i * 3 + c]), 0, 255);
      return rgba;
    };
    if (!hole.some(Boolean)) return done();
    // 先把整张画缩进 512 补一遍：洞深处没有料，靠它定下大致的明暗
    const k = 512 / Math.max(w, h);
    const [W, H] = [w, h].map((v) => Math.min(512, Math.round(v * k)));
    const small = resize(out, w, h, W, H, 3);
    const gone = resize(Float32Array.from(hole, (v) => (v ? 1 : 0)), w, h, W, H);
    const [px, pm] = [new Float32Array(3 << 18), new Float32Array(1 << 18)];
    const flip = (i, n) => ((i %= 2 * n), i < n ? i : 2 * n - 1 - i);
    for (let y = 0; y < 512; y++)
      for (let x = 0; x < 512; x++) {
        const s = flip(y, H) * W + flip(x, W);
        for (let c = 0; c < 3; c++) px[(y * 512 + x) * 3 + c] = small[s * 3 + c];
        pm[y * 512 + x] = gone[s] > 0.01 ? 1 : 0;
      }
    const far = await paint(px, pm);
    const rough = new Float32Array(W * H * 3);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) rough[(y * W + x) * 3 + c] = far[(c << 18) + y * 512 + x];
    const big = resize(rough, W, H, w, h, 3);
    for (let i = 0; i < w * h; i++) if (hole[i]) for (let c = 0; c < 3; c++) out[i * 3 + c] = big[i * 3 + c];
    if (Math.min(w, h) < 512) return done();
    // 再照原来的大小一块块补洞边上那一圈，纹理才对得上
    const deep = signedDistance(Uint8Array.from(hole, (v) => (v ? 1 : 0)), w, h);
    const left = Uint8Array.from(hole, (v, i) => (v && deep[i] < 90 * U ? 1 : 0));
    const near = left.slice();
    const [sum, wt] = [new Float32Array(w * h * 3), new Float32Array(w * h)];
    const RIM = 56; // 一块的边上四周看不全，不算补过
    const spots = (n) => [...new Set(Array.from({ length: Math.ceil((n - 512) / 64) + 1 }, (_, i) => Math.min(n - 512, i * 64)))];
    for (;;) {
      let top = null;
      for (const y of spots(h))
        for (const x of spots(w)) {
          const [a, b, c, d] = [x ? x + RIM : 0, y ? y + RIM : 0, x + 512 < w ? x + 512 - RIM : w, y + 512 < h ? y + 512 - RIM : h];
          let n = 0;
          for (let j = b; j < d; j += 4) for (let i = a; i < c; i += 4) n += left[j * w + i];
          if (!top || n > top.n) top = { x, y, a, b, c, d, n };
        }
      if (!top || top.n < 3) break;
      const { x, y } = top;
      for (let j = 0; j < 512; j++)
        for (let i = 0; i < 512; i++) {
          const s = (y + j) * w + x + i;
          for (let c = 0; c < 3; c++) px[(j * 512 + i) * 3 + c] = out[s * 3 + c];
          pm[j * 512 + i] = near[s];
        }
      const got = await paint(px, pm);
      for (let j = 0; j < 512; j++)
        for (let i = 0; i < 512; i++) {
          const s = (y + j) * w + x + i;
          const t = Math.min(i + 1, 512 - i, j + 1, 512 - j) ** 2;
          wt[s] += t;
          for (let c = 0; c < 3; c++) sum[s * 3 + c] += got[(c << 18) + j * 512 + i] * t;
        }
      for (let j = top.b; j < top.d; j++) left.fill(0, j * w + top.a, j * w + top.c);
    }
    for (let i = 0; i < w * h; i++) {
      if (!near[i] || !wt[i]) continue;
      const t = clamp((90 * U - deep[i]) / (30 * U)); // 往深处慢慢换成垫底的那份
      for (let c = 0; c < 3; c++) out[i * 3 + c] += (sum[i * 3 + c] / wt[i] - out[i * 3 + c]) * t;
    }
    return done();
  };

  return { thing, stem, empty, look: (pts, was, view = [0, 0, w, h]) => look(view, pts, was), U };
}

/** 几块抠下来的东西 → 整张画上要补的洞，往外多挖 grow 个像素，软边上残留的颜色才不会留在原地 */
export function gap(pieces, w, h, grow) {
  const on = new Uint8Array(w * h);
  for (const p of pieces) for (let j = 0; j < p.h; j++) for (let i = 0; i < p.w; i++) if (p.a[j * p.w + i] > 5) on[(p.y + j) * w + p.x + i] = 1;
  if (!on.some(Boolean)) return on;
  return Uint8Array.from(signedDistance(on, w, h), (d) => (d > -grow ? 1 : 0));
}

/**
 * 软边上的颜色混着原来的底色，单独拿出来会带一圈脏边。这里给每个像素指一个「抄哪儿」：它自己是实的就是自己，边上的指向最近的实心处。
 * 返回两层有符号字节（先横后竖），网页里取 pic(p + 偏移)。知道身后是什么颜色时用不着它：颜色 × 占几成 = 画 -（1 - 占几成）× 身后，更准
 */
export function inward({ w, h, a }, solid = 250) {
  const at = new Int32Array(w * h).fill(-1);
  for (let i = 0; i < w * h; i++) if (a[i] >= solid) at[i] = i;
  const far = (i, s) => ((i % w) - (s % w)) ** 2 + (((i / w) | 0) - ((s / w) | 0)) ** 2;
  const look = (i, n) => n >= 0 && n < w * h && Math.abs((n % w) - (i % w)) < 2 && at[n] >= 0 && (at[i] < 0 || far(i, at[n]) < far(i, at[i])) && (at[i] = at[n]);
  for (let i = 0; i < w * h; i++) for (const n of [i - 1, i - w, i - w - 1, i - w + 1]) look(i, n);
  for (let i = w * h - 1; i >= 0; i--) for (const n of [i + 1, i + w, i + w + 1, i + w - 1]) look(i, n);
  const out = new Int8Array(w * h * 2);
  for (let i = 0; i < w * h; i++) {
    if (!a[i] || at[i] < 0) continue;
    out[i] = clamp((at[i] % w) - (i % w), -127, 127);
    out[w * h + i] = clamp(((at[i] / w) | 0) - ((i / w) | 0), -127, 127);
  }
  return out;
}

/** 从 a 到 b 最省的一条路（八个方向） */
function walk(cost, W, H, [ax, ay], [bx, by]) {
  const [from, to] = [ay * W + ax, by * W + bx];
  const dist = new Float64Array(W * H).fill(Infinity);
  const prev = new Int32Array(W * H).fill(-1);
  const heap = [[0, from]];
  dist[from] = 0;
  while (heap.length) {
    const [d, i] = heap[0];
    const last = heap.pop();
    if (heap.length) {
      let k = 0;
      for (;;) {
        let c = 2 * k + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
        if (heap[c][0] >= last[0]) break;
        heap[k] = heap[c];
        k = c;
      }
      heap[k] = last;
    }
    if (i === to) break;
    if (d > dist[i]) continue;
    const [x, y] = [i % W, (i / W) | 0];
    for (let v = -1; v <= 1; v++)
      for (let u = -1; u <= 1; u++) {
        if ((!u && !v) || x + u < 0 || y + v < 0 || x + u >= W || y + v >= H) continue;
        const j = i + v * W + u;
        const e = d + ((cost[i] + cost[j]) / 2) * (u && v ? Math.SQRT2 : 1);
        if (e >= dist[j]) continue;
        dist[j] = e;
        prev[j] = i;
        let k = heap.push([e, j]) - 1;
        for (let p; k && heap[(p = (k - 1) >> 1)][0] > e; k = p) heap[k] = heap[p];
        heap[k] = [e, j];
      }
  }
  const out = [];
  for (let i = to; i >= 0; i = prev[i]) out.push([i % W, (i / W) | 0]);
  return out.reverse();
}
/** 每个像素离一条线多远，只算 R 以内的 */
function reach(line, W, H, R) {
  const far = new Float32Array(W * H).fill(R + 1);
  for (const [x, y] of line)
    for (let j = Math.max(0, Math.floor(y - R)); j <= Math.min(H - 1, y + R); j++)
      for (let i = Math.max(0, Math.floor(x - R)); i <= Math.min(W - 1, x + R); i++) far[j * W + i] = Math.min(far[j * W + i], Math.hypot(i - x, j - y));
  return far;
}
const nearest = (line, p) => line.reduce((b, q) => (Math.hypot(q[0] - p[0], q[1] - p[1]) < Math.hypot(b[0] - p[0], b[1] - p[1]) ? q : b));
/** 抹平一条线，两头不动 */
const even = (S, r) => {
  const n = Math.max(1, Math.round(r));
  return S.map((p, i) => {
    const m = Math.min(n, i, S.length - 1 - i);
    let [x, y] = [0, 0];
    for (let k = -m; k <= m; k++) (x += S[i + k][0]), (y += S[i + k][1]);
    return [x / (2 * m + 1), y / (2 * m + 1)];
  });
};
/** 隔 d 取一个点 */
const resample = (S, d) => {
  const out = [S[0]];
  let left = d;
  for (let i = 1; i < S.length; i++) {
    const [[ax, ay], [bx, by]] = [S[i - 1], S[i]];
    const l = Math.hypot(bx - ax, by - ay);
    for (; left <= l; left += d) out.push([ax + ((bx - ax) * left) / l, ay + ((by - ay) * left) / l]);
    left -= l;
  }
  out.push(S.at(-1));
  return out;
};
