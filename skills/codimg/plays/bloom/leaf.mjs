// 宽叶子：几片叠在一起、颜色又一样，照着颜色和勾线分会碎成一片片。让认东西的模型一片片点出来，认得出整片的才动
import { scissors } from '../matte.mjs';
import { islands } from '../cutout.mjs';

const G = 256; // 模型给的答案有多细
const WIDE = 6; // 半宽多少（画边长的千分之几）算宽叶子

/**
 * list 是 blades() 找到的一根根；宽的换成模型认出来的整片，没认出来的宽片丢掉（不动比碎掉好），细的照旧。
 * 换上去的多一个 body：{ x, y, w, h, a }，a 是 1 的是它
 */
export async function whole(im, V, plant, list, note) {
  const { w, h, U } = V;
  const wide = list.filter((o) => girth(o) > WIDE * U);
  if (!wide.length) return list;
  const sc = await scissors(im, { note });
  const side = Math.min(w, h, Math.round(800 * U)); // 一块一块凑近了看，叶子才不会糊成一团
  const along = (L) => {
    const n = Math.ceil((L - side) / (side / 2)) + 1;
    return Array.from({ length: n }, (_, i) => (n > 1 ? Math.round(((L - side) * i) / (n - 1)) : 0));
  };
  const views = along(h).flatMap((y) => along(w).map((x) => [x, y, side, side]));
  // 点哪儿：宽叶子的中线上，加上附近还没人认领的草木（两片中间那片常常整个漏掉）
  const near = new Uint8Array(w * h);
  const R = Math.round(60 * U);
  const rounds = [[], [], [], []]; // 先把全画的叶子各问一次，再补问，问得有数，不会全花在一个角上
  for (const { S } of wide)
    for (const [n, f] of [0.5, 0.25, 0.75].entries()) {
      const [x, y] = S[Math.floor((S.length - 1) * f)];
      rounds[n].push([x | 0, y | 0]);
      for (let j = Math.max(0, (y | 0) - R); j < Math.min(h, y + R); j++) near.fill(1, j * w + Math.max(0, (x | 0) - R), j * w + Math.min(w, (x | 0) + R));
    }
  const step = Math.max(4, Math.round(20 * U));
  for (let y = step >> 1; y < h; y += step) for (let x = step >> 1; x < w; x += step) if (near[y * w + x] && plant[y * w + x]) rounds[3].push([x, y]);

  const got = [];
  const done = new Uint8Array(w * h);
  let asked = 0;
  const smalls = views.map((v) => Uint8Array.from({ length: G * G }, (_, i) => plant[Math.floor(v[1] + ((((i / G) | 0) + 0.5) * side) / G) * w + Math.floor(v[0] + (((i % G) + 0.5) * side) / G)]));
  for (const seeds of rounds)
    for (const [n, v] of views.entries())
      for (const [x, y] of seeds) {
        if (asked > 260) break; // 一点约 0.1 到 0.3 秒，油画里密密一丛的，问够了就算
        if (done[y * w + x] || x < v[0] || y < v[1] || x >= v[0] + side || y >= v[1] + side) continue;
        asked++;
        const { q, m } = await sc.look([[x, y, 1]], undefined, v);
        const mine = m.map((k, c) => leaf(k, q[c], smalls[n], v, V)).filter(Boolean);
        for (const o of mine) got.push(o);
        const best = mine.sort((a, b) => b.score - a.score)[0];
        if (best) paint(best.body, (i) => (done[i] = 1), w);
      }
  // 同一片认出来好几遍，留把握最大的；两片叠得多的只留一片
  got.sort((a, b) => b.score - a.score);
  const own = new Uint16Array(w * h);
  const kept = [];
  for (const o of got) {
    const over = new Map();
    let n = 0;
    paint(o.body, (i) => (n++, own[i] && over.set(own[i], (over.get(own[i]) || 0) + 1)), w);
    if ([...over].some(([k, c]) => c > 0.3 * Math.min(n, kept[k - 1].n))) continue;
    kept.push(Object.assign(o, { n }));
    paint(o.body, (i) => own[i] || (own[i] = kept.length), w);
  }
  for (const [n, o] of kept.entries()) reach(o, n + 1, own, V, plant);
  const covered = ({ S }) => S.filter(([x, y]) => own[(y | 0) * w + (x | 0)]).length > 0.4 * S.length;
  return [...kept.map(({ S, body }) => ({ S, body })), ...list.filter((o) => girth(o) <= WIDE * U && !covered(o))];
}

/** 两头接着往外走：模型常常漏掉细细的叶尖。还是那么宽、没人认领就接上，走到头、走进一大片里就停 */
function reach(o, no, own, { w, h, U, drawn }, plant) {
  const step = 1.5 * U;
  const free = (x, y) => x >= 0 && y >= 0 && x < w && y < h && (plant[(y | 0) * w + (x | 0)] || drawn((y | 0) * w + (x | 0))) && [0, no].includes(own[(y | 0) * w + (x | 0)]);
  const more = [];
  const go = (S) => {
    const [p, q] = [S.at(-1), S.at(-Math.min(S.length, 5))];
    let l = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1;
    let [dx, dy] = [(p[0] - q[0]) / l, (p[1] - q[1]) / l];
    let [x, y] = p;
    let wide = Math.max(...S.slice(-4).map((s) => s[2]), 2 * U);
    const out = [];
    for (let s = 0; s < 90 * U; s += step) {
      const [X, Y] = [x + dx * step, y + dy * step];
      const run = (k) => {
        let d = 0;
        while (d <= wide * 1.6 + 2 && free(X - dy * k * d, Y + dx * k * d)) d += 0.5;
        return d;
      };
      const [a, b] = [run(1), run(-1)];
      const hw = (a + b) / 2;
      if (hw < 0.4 * U || hw > wide * 1.35 + U) break;
      const [nx, ny] = [X - (dy * (a - b)) / 2, Y + (dx * (a - b)) / 2];
      for (let k = -b; k <= a; k += 0.5) for (let t = -step; t <= 0; t += 0.5) more.push([X - dy * k + dx * t, Y + dx * k + dy * t]);
      l = Math.hypot(nx - x, ny - y) || 1;
      const [ex, ey] = [dx * 0.7 + ((nx - x) / l) * 0.3, dy * 0.7 + ((ny - y) / l) * 0.3];
      l = Math.hypot(ex, ey);
      [dx, dy] = [ex / l, ey / l];
      [x, y] = [nx, ny];
      wide = Math.min(wide, Math.max(hw, 2 * U));
      out.push([x, y, hw]);
    }
    return out;
  };
  const [tail, head] = [go(o.S), go([...o.S].reverse())];
  o.S = [...head.reverse(), ...o.S, ...tail];
  grow(
    o,
    more.filter(([x, y]) => free(x, y)).map(([x, y]) => (y | 0) * w + (x | 0)),
    w,
  );
  // 叶尖常常细得、暗得不像草木了，没算进去的补上
  paint(o.body, (i) => own[i] || (own[i] = no), w);
  for (const [x, y] of more) if (own[(y | 0) * w + (x | 0)] === no) plant[(y | 0) * w + (x | 0)] = 1;
}

/** 把这些像素也算进这一片 */
function grow(o, more, w) {
  if (!more.length) return;
  const { body: b } = o;
  let [x0, y0, x1, y1] = [b.x, b.y, b.x + b.w, b.y + b.h];
  for (const i of more) (x0 = Math.min(x0, i % w)), (x1 = Math.max(x1, (i % w) + 1)), (y0 = Math.min(y0, (i / w) | 0)), (y1 = Math.max(y1, ((i / w) | 0) + 1));
  const a = new Uint8Array((x1 - x0) * (y1 - y0));
  const put = (i) => (a[(((i / w) | 0) - y0) * (x1 - x0) + (i % w) - x0] = 1);
  paint(b, put, w);
  more.forEach(put);
  o.body = { x: x0, y: y0, w: x1 - x0, h: y1 - y0, a };
}

/**
 * 挑掉从一整片上撕下来的，返回留下的。边上挨着的还是草木、颜色又一样，那里没有画出来的边；梢头前面还接着一长截，也是断在半路。
 * 贴着一整片长的细条是那片的边，并回去。有宽叶子的画才查，细草挤在一起本来就一个颜色。list 要先分过根和梢
 */
export function sound({ w, h, U, lab }, list, leaf, plant) {
  if (!list.some((o) => o.body)) return list;
  const d = Math.max(2, Math.round(2.5 * U));
  const gap = (p, q) => Math.hypot(...lab.map((L) => L[p] - L[q]));
  const [all, weak] = [new Uint32Array(list.length + 1), new Uint32Array(list.length + 1)];
  const beside = list.map(() => new Map());
  for (let y = d; y < h - d; y++)
    for (let x = d; x < w - d; x++) {
      const i = y * w + x;
      const k = leaf[i];
      if (!k) continue;
      for (const s of [1, -1, w, -w]) {
        const n = leaf[i + s];
        if (n === k) continue;
        all[k]++;
        if (n && list[n - 1].body) beside[k - 1].set(n, (beside[k - 1].get(n) || 0) + 1);
        const q = i + s * d;
        if (plant[i + s] && plant[q] && leaf[q] !== k && gap(i - s * d, q) < 7 && gap(i, q) < 7) weak[k]++;
      }
    }
  const cut = ({ S }) => {
    const [p, q] = [S.at(-1), S.at(-2)];
    const l = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1;
    const from = (p[1] | 0) * w + (p[0] | 0);
    // 往前半圈里看，哪个方向一路都是一样颜色的草木，就是那边还接着
    for (let t = -0.9; t < 1; t += 0.15) {
      const [dx, dy] = [((p[0] - q[0]) * Math.cos(t) - (p[1] - q[1]) * Math.sin(t)) / l, ((p[0] - q[0]) * Math.sin(t) + (p[1] - q[1]) * Math.cos(t)) / l];
      let n = 0;
      for (let r = 5 * U; r <= 16 * U; r += 2 * U) {
        const [x, y] = [p[0] + dx * r, p[1] + dy * r];
        const i = x < 0 || y < 0 || x >= w || y >= h ? -1 : (y | 0) * w + (x | 0);
        n += i >= 0 && plant[i] && !leaf[i] && gap(from, i) < 16 ? 1 : 0;
      }
      if (n >= 6) return true;
    }
    return false;
  };
  const strips = new Map();
  const left = list.filter((o, n) => {
    if (!o.body) {
      const [k, c] = [...beside[n]].sort((a, b) => b[1] - a[1])[0] || [0, 0];
      if (c > 0.33 * all[n + 1]) return strips.set(n + 1, k), false;
    }
    return weak[n + 1] <= (o.body ? 0.4 : 0.25) * all[n + 1] && !cut(o);
  });
  const more = new Map();
  for (let i = 0; i < w * h; i++) if (strips.has(leaf[i])) (more.get(strips.get(leaf[i])) || more.set(strips.get(leaf[i]), []).get(strips.get(leaf[i]))).push(i);
  for (const [k, px] of more) grow(list[k - 1], px, w);
  return left;
}

const girth = ({ S }) => S.reduce((s, p) => s + p[2], 0) / S.length;

function paint({ x, y, w: a, h: b, a: on }, f, w) {
  for (let j = 0; j < b; j++) for (let i = 0; i < a; i++) if (on[j * a + i]) f((y + j) * w + x + i);
}

/** 模型的一个答案像不像一整片叶子：有把握、边清楚、都落在草木上、细长、没被这一块的边切断。是就量出中线 */
function leaf(m, q, small, [X, Y, side], { w, h, U }) {
  if (q < 0.8) return null;
  let [n, on, core, all] = [0, 0, 0, 0];
  for (let i = 0; i < G * G; i++) {
    if (m[i] > 1) core++;
    if (m[i] > -1) all++;
    if (m[i] > 0) n++, (on += small[i]);
  }
  if (n < 60 || n > 0.14 * G * G || on < 0.8 * n || core < 0.8 * all) return null;
  const [id, size] = islands(G, G, (i) => m[i] > 0);
  const k = size.reduce((b, s, i) => (i && s > (size[b] || 0) ? i : b), 0);
  if (size[k] < 0.9 * n) return null;
  for (let i = 0; i < G; i++)
    if ((Y > 0 && id[i] === k) || (Y + side < h && id[(G - 1) * G + i] === k) || (X > 0 && id[i * G] === k) || (X + side < w && id[i * G + G - 1] === k)) return null;
  const S = spine(id, k, size[k]);
  if (!S) return null;
  const z = side / G;
  // 答案放大回原来的大小
  let [x0, y0, x1, y1] = [G, G, 0, 0];
  for (let i = 0; i < G * G; i++) if (id[i] === k) (x0 = Math.min(x0, i % G)), (x1 = Math.max(x1, i % G)), (y0 = Math.min(y0, (i / G) | 0)), (y1 = Math.max(y1, (i / G) | 0));
  const x = Math.max(0, Math.floor(X + (x0 - 1) * z));
  const y = Math.max(0, Math.floor(Y + (y0 - 1) * z));
  const [a, b] = [Math.min(w, Math.ceil(X + (x1 + 2) * z)) - x, Math.min(h, Math.ceil(Y + (y1 + 2) * z)) - y];
  const val = (i, j) => m[Math.min(G - 1, Math.max(0, j)) * G + Math.min(G - 1, Math.max(0, i))];
  const body = Uint8Array.from({ length: a * b }, (_, i) => {
    const [p, r] = [(x + (i % a) + 0.5 - X) / z - 0.5, (y + ((i / a) | 0) + 0.5 - Y) / z - 0.5];
    const [c, d] = [Math.floor(p), Math.floor(r)];
    const [s, t] = [p - c, r - d];
    return (val(c, d) * (1 - s) + val(c + 1, d) * s) * (1 - t) + (val(c, d + 1) * (1 - s) + val(c + 1, d + 1) * s) * t > 0 ? 1 : 0;
  });
  return { score: (q * core) / all, S: S.map(([p, r, hw]) => [X + (p + 0.5) * z, Y + (r + 0.5) * z, hw * z]), body: { x, y, w: a, h: b, a: body } };
}

/** 从一头到另一头，照着走了多远切成一节节，每节的中心连起来就是中线。不够细长的不是叶子，返回 null */
function spine(id, k, size) {
  const from = (start) => {
    const far = new Float32Array(G * G).fill(-1);
    const rows = [[start]];
    let last = start;
    for (let d = 0; d < rows.length; d++)
      for (const i of rows[d] || []) {
        if (far[i] >= 0) continue;
        far[i] = d / 5;
        last = i;
        const [x, y] = [i % G, (i / G) | 0];
        for (let v = -1; v <= 1; v++)
          for (let u = -1; u <= 1; u++) {
            const [p, r] = [x + u, y + v];
            const j = r * G + p;
            if ((!u && !v) || p < 0 || r < 0 || p >= G || r >= G || id[j] !== k || far[j] >= 0) continue;
            (rows[d + (u && v ? 7 : 5)] ||= []).push(j);
          }
      }
    return [far, last];
  };
  const [, a] = from(id.indexOf(k));
  const [far, b] = from(a);
  const long = far[b];
  if (long * long < 4.5 * size) return null;
  const cut = 2;
  const sums = Array.from({ length: Math.ceil((long + 0.01) / cut) }, () => [0, 0, 0]);
  for (let i = 0; i < G * G; i++) {
    if (id[i] !== k) continue;
    const s = sums[Math.min(sums.length - 1, Math.floor(far[i] / cut))];
    (s[0] += i % G), (s[1] += (i / G) | 0), s[2]++;
  }
  const S = sums.filter((s) => s[2]).map(([x, y, n]) => [x / n, y / n, n / cut / 2]);
  return S.length > 4 ? S : null;
}
