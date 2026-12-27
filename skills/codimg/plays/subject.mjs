// 找主角：不用人圈，就知道画里哪几样是主角、各自到哪儿为止。和 matte.mjs 搭着用：这边说是谁，那边抠边。
// 先用一个很小的模型看哪里抢眼（U²-Net-p，4.6 MB），再把抢眼的每一块拿去问认东西的模型：框住整块问一遍，
// 它有把握、圈出来又对得上，就是一样；对不上，多半是几样挨在一起，多点几处，把认得准的一样样挑出来。
import { signedDistance } from '../scripts/lib/layers.mjs';
import { islands } from './cutout.mjs';
import { model, need } from './onnx.mjs';

/** 改了找法就加一，存着的旧结果不再用 */
export const SUBJECT = 1;
const G = 256; // 都在 256 × 256 的小格子上算，和认东西的模型吐出来的一样大
const ALL = G * G;

/** 哪里抢眼：256 × 256 格，每格 0 到 1 */
export async function salient({ w, h, rgba }) {
  const N = 320;
  const [MU, SD] = [[0.485, 0.456, 0.406], [0.229, 0.224, 0.225]]; // prettier-ignore
  const px = new Float32Array(3 * N * N);
  const cut = (i, n) => [Math.floor((i * n) / N), Math.max(Math.floor((i * n) / N) + 1, Math.floor(((i + 1) * n) / N))];
  let top = 1;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const [[x0, x1], [y0, y1]] = [cut(i, w), cut(j, h)];
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += rgba[(y * w + x) * 4 + c];
        top = Math.max(top, (px[(c * N + j) * N + i] = sum / ((y1 - y0) * (x1 - x0))));
      }
    }
  for (let i = 0; i < px.length; i++) px[i] = (px[i] / top - MU[(i / (N * N)) | 0]) / SD[(i / (N * N)) | 0];
  const run = await model('seek.onnx');
  const out = Object.values(await run({ 'input.1': [[1, 3, N, N], px] }))[0].data;
  let [lo, hi] = [Infinity, -Infinity];
  for (let i = 0; i < N * N; i++) (lo = Math.min(lo, out[i])), (hi = Math.max(hi, out[i]));
  const s = new Float32Array(ALL);
  for (let i = 0; i < ALL; i++) {
    const [x, y] = [i % G, (i / G) | 0].map((v) => Math.min(N - 1.001, Math.max(0, ((v + 0.5) * N) / G - 0.5)));
    const [a, b] = [x | 0, y | 0];
    const row = (q) => out[q * N + a] * (1 - x + a) + out[q * N + a + 1] * (x - a);
    s[i] = (row(b) * (1 - y + b) + row(b + 1) * (y - b) - lo) / (hi - lo || 1);
  }
  return s;
}

/**
 * 画里的主角，大的在前，最多 most 样。im 是那张画，S 是 scissors(im) 打开的。
 * 每样 { mask, box, on, share }：mask 是 256 × 256 的小格子，大于 0 是它，直接交给 S.thing({ mask })；
 * box 是 [x, y, 宽, 高]，on 是它身上最厚实的一点，都照原图的像素；share 是占画面几成。一样都没有就返回空的
 */
export async function leads(im, S, { most = 6 } = {}) {
  const s = await salient(im);
  const at = (i) => [(((i % G) + 0.5) * im.w) / G, (((i / G) | 0) + 0.5) * (im.h / G)];
  /** 问一遍，三个答案都要：q 是它自己多有把握，fit 和这块 here 对得多准，in_、hi 是有几成落在抢眼、很抢眼的地方 */
  const ask = async (pts, here, all) => {
    const { q, m } = await S.look(pts);
    return m.map((a, k) => ({ q: q[k], ...tally(a, here, all) }));
  };
  /** all：here 里每一格都一样要紧；不写的话，淡淡一片影子漏掉了不要紧 */
  const tally = (m, here, all) => {
    let [area, both, in_, hi, miss] = [0, 0, 0, 0, 0];
    for (let i = 0; i < ALL; i++) {
      if (m[i] > 0) area++, (both += here[i]), (in_ += s[i] > 0.3), (hi += s[i] > 0.8);
      else if (here[i]) miss += all ? 1 : Math.min(1, Math.max(0.1, (s[i] - 0.45) / 0.4));
    }
    return { m, area, fit: both / (area + miss), in_: in_ / (area || 1), hi: hi / (area || 1) };
  };
  const frame = (on) => {
    let [x0, y0, x1, y1] = [G, G, 0, 0];
    for (let i = 0; i < ALL; i++) if (on(i)) (x0 = Math.min(x0, i % G)), (x1 = Math.max(x1, i % G)), (y0 = Math.min(y0, (i / G) | 0)), (y1 = Math.max(y1, (i / G) | 0));
    return [(x0 * im.w) / G, (y0 * im.h) / G, ((x1 + 1 - x0) * im.w) / G, ((y1 + 1 - y0) * im.h) / G];
  };
  /** 里头厚实的几处，隔开着挑 */
  const spots = (deep, count, thin) => {
    const left = Float32Array.from(deep);
    const out = [];
    while (out.length < count) {
      let p = 0;
      for (let i = 1; i < ALL; i++) if (left[i] > left[p]) p = i;
      if (left[p] < Math.max(thin * (deep[out[0]] || 0), 1.5)) break;
      out.push(p);
      const r = Math.max(deep[p] * 1.5, 5);
      for (let i = 0; i < ALL; i++) if (Math.hypot((i % G) - (p % G), ((i / G) | 0) - ((p / G) | 0)) < r) left[i] = 0;
    }
    return out;
  };
  const lap = (a, b) => {
    let t = 0;
    for (let i = 0; i < ALL; i++) t += a.m[i] > 0 && b.m[i] > 0;
    return t;
  };

  const surest = (list) => list.reduce((a, b) => (b.q * b.fit > a.q * a.fit ? b : a));
  /** 框住 here 这块再点上几处问一遍：sure 是有多大把握它就是一样东西 */
  const look = async (here, all) => {
    const n = here.reduce((a, v) => a + v, 0);
    const deep = signedDistance(here, G, G);
    const [x, y, w, h] = frame((i) => here[i]);
    const box = [[x, y, 2], [x + w, y + h, 3]]; // prettier-ignore
    const pts = [...box, ...spots(deep, 5, 0.3).map((p) => [...at(p), 1])];
    const one = surest([...(await ask(box, here, all)), ...(await ask(pts, here, all))]);
    return { here, n, deep, pts, sure: one.q * one.fit, ...one };
  };
  /** 拿圈好的自己当提示再问一遍：缺了半截的耳朵补回来，身后带上的架子放掉。改得太多就不听它的 */
  const again = async (m) => {
    const on = Uint8Array.from(m, (v) => +(v > 0));
    const [x, y, w, h] = frame((i) => on[i]);
    const pts = [[x, y, 2], [x + w, y + h, 3], ...spots(signedDistance(on, G, G), 4, 0.2).map((p) => [...at(p), 1])]; // prettier-ignore
    const got = await S.look(pts, m.map((v) => Math.min(32, Math.max(-32, v))));
    const same = got.m.map((o) => {
      let [a, b] = [0, 0];
      for (let i = 0; i < ALL; i++) (a += on[i] && o[i] > 0), (b += on[i] || o[i] > 0);
      return a / (b || 1);
    });
    const k = [0, 1, 2].reduce((a, b) => (got.q[b] * same[b] > got.q[a] * same[a] ? b : a));
    return same[k] > 0.75 && got.q[k] > 0.85 ? got.m[k] : m;
  };
  /** 很抢眼、却没圈进来的几块，也许是黑头发，也许是缝里透过来的背景：点在那儿再问一遍，这回圈进来了才算它的。零星几点拿不准的，算它的 */
  const mend = async (one) => {
    const { here, n, pts } = one;
    let { m } = one;
    const least = Math.max(12, 0.005 * n);
    const not = new Uint8Array(ALL); // 点着问了也说不是的
    const lost = () => islands(G, G, (i) => here[i] && s[i] > 0.8 && !(m[i] > 0));
    const [id, size] = lost();
    for (const [v, k] of size.map((v, k) => [v, k]).filter(([v, k]) => k && v > least).sort((a, b) => b[0] - a[0]).slice(0, 4)) {
      const it = Uint8Array.from(id, (q) => +(q === k));
      const p = spots(signedDistance(it, G, G), 1, 0)[0];
      if (p === undefined) continue;
      const both = it.map((q, i) => +(q || m[i] > 0));
      const o = surest(await ask([...pts, [...at(p), 1]], both));
      if (it.reduce((a, q, i) => a + (q && o.m[i] > 0), 0) > 0.6 * v) (m = o.m), pts.push([...at(p), 1]);
      else it.forEach((q, i) => q && !(m[i] > 0) && (not[i] = 1));
    }
    m = (await again(m)).map((v, i) => (not[i] ? Math.min(v, -4) : v));
    const [bit, bits] = lost();
    const low = one.sure > 0.65 ? 0.12 : 0.3; // 一点也不抢眼的不是它
    return { ...one, ...tally(m.map((v, i) => (s[i] < low ? Math.min(v, -4) : bit[i] && bits[bit[i]] <= least && v > -2 ? 0.5 : v)), here) };
  };
  /** 从细脖子的地方断开：先削掉 t 那么厚，剩下的几块再各自长回来 */
  const snap = ({ here, n, deep }, t) => {
    const [id, size] = islands(G, G, (i) => deep[i] > t);
    const own = new Int32Array(ALL);
    let line = [];
    for (let i = 0; i < ALL; i++) if (id[i] && size[id[i]] > Math.max(12, 0.004 * n)) (own[i] = id[i]), line.push(i);
    while (line.length) {
      const next = [];
      for (const i of line) for (const j of [i - 1, i + 1, i - G, i + G]) if (here[j] && !own[j]) (own[j] = own[i]), next.push(j);
      line = next;
    }
    return [...new Set(own)].filter(Boolean).map((k) => Uint8Array.from(own, (v) => +(v === k)));
  };
  /** 里头点得出一样单独的，就分成它和剩下的 */
  const pick = async ({ here, n, deep }) => {
    const out = [];
    for (const p of spots(deep, 10, 0.15))
      for (const o of await ask([[...at(p), 1]], here)) {
        if (!(o.q > 0.75 && o.m[p] > 0 && o.in_ > 0.6 && o.area > 0.06 * n && o.area < 0.85 * n)) continue;
        if (out.some((q) => lap(q, o) > 0.8 * Math.max(q.area, o.area))) continue;
        out.push(o);
      }
    return out.map((o) => {
      const mine = Uint8Array.from(here, (v, i) => v & (o.m[i] > 0));
      const rest = Uint8Array.from(here, (v, i) => v & !mine[i]);
      const [id, size] = islands(G, G, (i) => rest[i] && ![i - 1, i + 1, i - G, i + G].some((j) => mine[j]));
      const k = size.reduce((b, v, k) => (k && v > (size[b] || 0) ? k : b), 0);
      return [mine, rest.map((v, i) => +(k && id[i] === k))];
    });
  };
  /** 在这里点一下，认出来的是不是外面那一大片底 */
  const outside = async (p) => {
    const { q, m } = await S.look([[...at(p), 1]]);
    const k = q.indexOf(Math.max(...q));
    let [area, out] = [0, 0];
    for (let i = 0; i < ALL; i++) if (m[k][i] > 0) area++, (out += s[i] < 0.3);
    return q[k] > 0.9 && m[k][p] > 0 && area > 0.15 * ALL && out > 0.6 * area && m[k];
  };
  /** 被花梗、手臂围在中间的底，看着也抢眼：是外面那片底的，拿掉再看一遍 */
  const clear = async (one) => {
    let { here } = one;
    for (const p of spots(one.deep, 6, 0.15)) {
      const bg = here[p] && (await outside(p));
      if (bg) here = here.map((v, i) => +(v && !(bg[i] > 0)));
    }
    if (here === one.here || !here.some(Boolean)) return one;
    const two = await look(here);
    return two.sure > one.sure + 0.05 ? two : one;
  };
  /**
   * 是一样就是一样；没把握的，也许是几样挨在一起。分开以后每一块都认得更准，才真分开，
   * 不然宁可连着，也别把一个人拆成裤子和外套
   */
  const solve = async (one, deep = 0) => {
    if (one.sure < 0.74 && !deep) one = await clear(one);
    if (one.sure > 0.74 || deep > 2) return [one];
    let best = { score: 0 };
    const ways = [];
    for (const t of [1, 1.5, 2.2, 3.2, 4.5, 6.5, 9, 12.5, 17]) {
      const parts = snap(one, t).map((h) => [h, h.reduce((a, v) => a + v, 0)]);
      const big = parts.filter(([, n]) => n > 0.06 * one.n);
      if (big.length > 1 && big.length < 7 && !ways.some((w) => w.length === big.length && w.every(([, n], i) => Math.abs(n - big[i][1]) < 0.03 * one.n))) ways.push(big);
    }
    for (const [way, less] of [...ways.map((w) => [w.map(([h]) => h), 0.04 * (w.length - 2)]), ...(await pick(one)).map((w) => [w, 0.05])]) {
      const parts = [];
      for (const h of way) if (h.some(Boolean)) parts.push(await look(h));
      const score = parts.reduce((a, p) => a + p.sure * p.n, 0) / one.n - less; // 本来就细细连着的更像是两样，拆得越碎越可疑
      const plain = parts.some((p) => p.sure > 0.95); // 有一块准得没话说
      if (score > best.score && score > one.sure + 0.05 + (plain ? 0 : 0.05 * deep)) best = { score, parts };
    }
    if (!best.parts) return [one];
    const out = [];
    for (const p of best.parts) out.push(...(await solve(p, deep + 1)));
    return out.some((p) => p.sure > 0.74) ? out.filter((p) => p.sure > 0.55) : out; // 旁边一堆说不清的不要
  };

  const [id, size] = islands(G, G, (i) => s[i] > 0.5);
  const big = Math.max(...size.slice(1), 1);
  const found = [];
  const blocks = size.map((n, k) => [n, k]).filter(([n, k]) => k && n > Math.max(0.08 * big, 60) && n < 0.85 * ALL); // 满画面都抢眼，就是没有主角
  for (const [n, k] of blocks.sort((a, b) => b[0] - a[0]).slice(0, 8)) {
    const parts = await solve(await look(Uint8Array.from(id, (v) => +(v === k))));
    for (const o of parts) if (o.sure > 0.75 || (o.sure > 0.3 && o.sure + o.hi > 1.15)) found.push(await mend(o)); // 两边都拿不准的，多半是风景，没有主角
  }
  // 旁边差不多大、只是没那么抢眼的，也是主角：把找到的拿走再看一遍，这回要求认得很准
  const main = Math.max(...found.map((o) => o.area), 0) || ALL;
  const taken = Uint8Array.from(s, (v, i) => +found.some((o) => o.m[i] > 0));
  const [dim, dims] = islands(G, G, (i) => s[i] > 0.2 && !taken[i]);
  for (const [n, k] of dims.map((n, k) => [n, k]).filter(([n, k]) => k && n > 0.3 * main && n < 0.85 * ALL).sort((a, b) => b[0] - a[0]).slice(0, 3)) {
    const one = await look(Uint8Array.from(dim, (v) => +(v === k)), true);
    if (one.sure > (found.length ? 0.75 : 0.6) && !(await outside(spots(one.deep, 1, 0)[0] ?? 0))) found.push(await mend(one));
  }
  const kept = [];
  for (const o of found.sort((a, b) => b.area * b.in_ - a.area * a.in_)) if (o.area > 0.1 * (kept[0]?.area || 0) && kept.every((p) => lap(o, p) < 0.3 * o.area)) kept.push(o); // prettier-ignore
  return kept.slice(0, most).map((o) => {
    const on = Uint8Array.from(o.m, (v) => +(v > 0));
    return { mask: o.m, box: frame((i) => on[i]), on: at(spots(signedDistance(on, G, G), 1, 0)[0] ?? 0), share: o.area / ALL, sure: o.sure };
  });
}

export const ready = (note) => need(['seek.onnx'], note);
