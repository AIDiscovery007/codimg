// 把一朵朵花连着花杆抠出来（用 ../matte.mjs），排好谁压着谁，补上它们挡住的地方。交给网页的只有「哪里是它、有几成」「抄哪个像素」和杆的走向
import { signedDistance } from '../../scripts/lib/layers.mjs';
import { blur } from '../../scripts/lib/trace.mjs';
import { islands } from '../cutout.mjs';
import { gap, scissors } from '../matte.mjs';
import { blades, petals } from './blade.mjs';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const unit = (x, y) => {
  const l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
};
/** 比它小的花不分瓣，整朵动（画面边长的千分之几） */
const TINY = 24;

/**
 * im：{ w, h, rgba }，V：look(im)，plant：草木的蒙版；list：[{ x, y, r, stem: [[x, y], …] 或 null }]。
 * 返回 { flowers, empty, hole, over }：flowers 每朵有 head（一小块蒙版）、stem、parts…；empty 是花全搬走以后的画，hole 是补过的地方（0 到 1），
 * over 是从花和杆前面横过去的东西（草叶），留在原地盖在最上头；lift 说它横在谁前面：1 是杆，2 是花
 */
export async function gather(im, V, plant, list, { note, tell }) {
  const { w, h, U, N } = V;
  const S = await scissors(im, { note });
  const flowers = [];
  let straws; // 画里的一根根草叶，没写花杆的从里头找
  for (const [i, f] of list.entries()) {
    const { x, y, r } = f;
    // 花托多半和花瓣不是一个颜色：杆的头一个点就在那儿，往花心挪一点也点上
    const cup = f.stem && [f.stem[0][0] + (x - f.stem[0][0]) * 0.12, f.stem[0][1] + (y - f.stem[0][1]) * 0.12];
    const got = await S.thing({ box: [x - r, y - r, 2 * r, 2 * r], on: [[x, y], ...(cup ? [cup] : [])] });
    if (!got) {
      tell(i, 'none');
      continue;
    }
    const out = trimmed(got, f, U);
    if (out > 0.2) tell(i, 'wide');
    flowers.push({ ...f, no: i, head: got });
  }
  const solid = new Uint16Array(N); // 实心的地方是第几朵
  flowers.forEach(({ head }, k) => each(head, (i, a) => a > 128 && (solid[i] = k + 1)));
  for (const [k, f] of flowers.entries()) {
    if (!f.stem && f.stem !== null) {
      straws ||= blades(V, plant);
      f.stem = stalk(straws, f, k, solid, V);
      if (!f.stem) tell(f.no, 'bare');
    }
    if (!f.stem) continue;
    f.stem = tucked(f.stem, (x, y) => solid[Math.round(y) * w + Math.round(x)] && solid[Math.round(y) * w + Math.round(x)] !== k + 1, V);
    const got = await S.stem(f.stem, { under: flowers.filter((o) => o !== f).map((o) => o.head) });
    f.stalk = got && rows(got, U);
    if (!f.stalk) tell(f.no, 'thin');
  }
  /* ── 花和杆全搬走，后面是什么 ── */
  const pieces = flowers.flatMap((f) => [f.head, ...(f.stalk ? [f.stalk] : [])]);
  const mask = gap(pieces, w, h, 7 * U);
  const empty = pieces.length ? await S.empty(mask) : new Uint8Array(im.rgba);
  // 从前面横过去的草叶：四面都是花或杆，偏偏那几个像素不是，又和后面补出来的不一样
  const body = new Uint8Array(N);
  for (const p of pieces) each(p, (i, a) => a > 110 && (body[i] = 1));
  const reach = 7 * U;
  const shut = signedDistance(Uint8Array.from(signedDistance(body, w, h), (d) => (d > -reach ? 1 : 0)), w, h);
  const far = (i) => Math.hypot(...[0, 1, 2].map((c) => im.rgba[i * 4 + c] - empty[i * 4 + c]));
  const [lot, size] = islands(w, h, (i) => shut[i] > reach && !body[i] && far(i) > 34);
  const heads = new Uint8Array(N);
  for (const f of flowers) each(f.head, (i, a) => a > 128 && (heads[i] = 1));
  const close = signedDistance(heads, w, h);
  const span = size.map(() => [w, h, 0, 0, 0, 0]); // 占多大一块，几成是草，几成挨着花
  for (let i = 0; i < N; i++) {
    const t = lot[i] && span[lot[i]];
    if (t) (t[0] = Math.min(t[0], i % w)), (t[1] = Math.min(t[1], (i / w) | 0)), (t[2] = Math.max(t[2], i % w)), (t[3] = Math.max(t[3], (i / w) | 0)), (t[4] += plant[i]), (t[5] += close[i] > -9 * U ? 1 : 0);
  }
  // 横在花前面的一定细长；短短一块的是花瓣之间的豁口，后面补得不一样而已
  const real = size.map((n, k) => k && n > 45 * U * U && span[k][4] > 0.5 * n && (span[k][5] < 0.5 * n || (span[k][2] - span[k][0]) ** 2 + (span[k][3] - span[k][1]) ** 2 > 9 * n));
  const cross = Float32Array.from(lot, (k) => (real[k] ? 1 : 0));
  const over = blur(cross, w, h, 0.7).map((v, i) => (body[i] ? 0 : Math.min(1, v * 1.6)));
  const deep = signedDistance(mask, w, h);
  const hole = Float32Array.from(deep, (d, i) => clamp(d / (3 * U)) * (1 - over[i]));

  const lift = over.map((v, i) => (v < 0.3 ? 0 : close[i] > -9 * U ? 2 : 1));

  /* ── 谁在前面：低的在前 ── */
  flowers.sort((a, b) => a.y + a.r - b.y - b.r);
  solid.fill(0);
  flowers.forEach(({ head }, k) => each(head, (i, a) => a > 128 && !over[i] && (solid[i] = k + 1)));
  flowers.forEach((f, k) => {
    f.head = whole(f.head, k + 1, solid, over, V);
    f.parts = f.r > TINY * U ? petals(V, solid, k + 1, [f.x, f.y, f.r]) : null;
    f.tint = tint(im.rgba, f.head, w);
  });
  return { flowers, empty, hole, over, lift, near: touching(flowers, solid, V) };

  function each(p, fn) {
    for (let j = 0; j < p.h; j++) for (let i = 0; i < p.w; i++) p.a[j * p.w + i] && fn((p.y + j) * w + p.x + i, p.a[j * p.w + i], j * p.w + i);
  }
}

/** 圈外老远的不要（认出来连着叶子、连着旁边一朵）。返回圈外原来有几成 */
function trimmed(p, { x, y, r }, U) {
  let [all, out] = [0, 0];
  for (let j = 0; j < p.h; j++)
    for (let i = 0; i < p.w; i++) {
      const q = j * p.w + i;
      if (!p.a[q]) continue;
      const d = Math.hypot(p.x + i - x, p.y + j - y);
      all += p.a[q];
      if (d > 1.12 * r) out += p.a[q];
      p.a[q] *= clamp((1.35 * r - d) / (2 * U));
    }
  return out / (all || 1);
}

/** 没写花杆时自己找：一头顶着这朵花、朝着花心去的那根细长的 */
function stalk(straws, f, k, solid, { w, h, U }) {
  let best = null;
  for (const { S } of straws) {
    const L = S.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - S[i - 1][0], p[1] - S[i - 1][1]) : 0), 0);
    if (L < 0.6 * f.r || L < (best?.L || 0)) continue;
    const wide = S.reduce((s, p) => s + p[2], 0) / S.length;
    if (wide > 0.12 * f.r + 2 * U || wide > 11 * U) continue;
    for (const T of [S, [...S].reverse()]) {
      const [p, q] = [T[0], T[Math.min(T.length - 1, 5)]];
      const d = unit(p[0] - q[0], p[1] - q[1]);
      const to = unit(f.x - p[0], f.y - p[1]);
      if (d[0] * to[0] + d[1] * to[1] < 0.6 || T.at(-1)[1] < p[1] - 0.2 * L) continue; // 杆往下长，横着伸也行，不会往上
      let hit = 0;
      for (let s = 0; s < 14 * U && !hit; s++) {
        const [x, y] = [Math.round(p[0] + d[0] * s), Math.round(p[1] + d[1] * s)];
        if (x >= 0 && y >= 0 && x < w && y < h && solid[y * w + x] === k + 1) hit = 1;
      }
      if (hit) best = { L, S: T };
    }
  }
  const n = best && Math.max(2, Math.min(6, Math.round(best.L / (60 * U)) + 1));
  return best && Array.from({ length: n }, (_, i) => best.S[Math.round((i * (best.S.length - 1)) / (n - 1))].slice(0, 2));
}

/** 杆点到别的花跟前就停了的，再往那朵花后面伸一截：前面那朵让开了，杆才不会断在那儿 */
function tucked(stem, front, { w, h, U }) {
  const [p, q] = stem.slice(-2);
  const [dx, dy] = unit(q[0] - p[0], q[1] - p[1]);
  const at = (d) => [clamp(q[0] + dx * d, 0, w - 1), clamp(q[1] + dy * d, 0, h - 1)];
  for (let d = 0; d < 60 * U; d += U) if (front(...at(d))) return [...stem, at(d + 34 * U)];
  return stem;
}

/** 沿着杆一截截看：被花挡住的、有草横过去的那几截不能用，照镜子抄旁边好的一截。返回的 from 是每个点抄线上的第几个点 */
function rows(p, U) {
  const { line, half } = p;
  const at = (x, y) => {
    const [i, j] = [Math.round(x - p.x), Math.round(y - p.y)];
    return i < 0 || j < 0 || i >= p.w || j >= p.h ? 0 : p.a[j * p.w + i] / 255;
  };
  const n = line.length;
  const good = line.map(([x, y, , hid], i) => {
    const [a, b] = [line[Math.max(0, i - 2)], line[Math.min(n - 1, i + 2)]];
    const [tx, ty] = unit(b[0] - a[0], b[1] - a[1]);
    let [core, out] = [0, 0];
    for (const s of [-0.6, -0.3, 0, 0.3, 0.6]) core += at(x - ty * s * half, y + tx * s * half) / 5;
    for (const s of [1.9, 2.5, -1.9, -2.5]) out += at(x - ty * s * half, y + tx * s * half) / 4;
    return !hid && core > 0.62 && out < 0.45 ? 1 : 0;
  });
  // 坏的两旁也多让一点；好的太短，不够抄
  const wide = good.map((v, i) => (v && good[i - 1] !== 0 && good[i + 1] !== 0 ? 1 : 0));
  const runs = [];
  for (let i = 0; i < n; i++) if (wide[i]) i && wide[i - 1] ? (runs.at(-1)[1] = i) : runs.push([i, i]);
  const fine = runs.filter(([a, b]) => b - a >= 6);
  if (!fine.length) return n > 8 ? { ...p, from: line.map((_, i) => i) } : null;
  const from = line.map((_, i) => {
    const [a, b] = fine.reduce((m, r) => {
      const d = ([a, b]) => (i < a ? a - i : i > b ? i - b : 0) - 0.15 * (b - a); // 近的，差不多近就要长的
      return i >= r[0] && i <= r[1] ? r : i >= m[0] && i <= m[1] ? m : d(r) < d(m) ? r : m;
    });
    if (i >= a && i <= b) return i;
    const l = b - a;
    const t = (i < a ? a - i : i - b) % (2 * l);
    const go = t < l ? t : 2 * l - t;
    return i < a ? a + go : b - go;
  });
  return { ...p, from };
}

/** 花被挡住的地方补全：草叶横过去的，抄旁边最近的花瓣；压在别的花底下的，往里照着边翻过来接一截，前面那朵让开了也不露馅。shift 是抄哪儿 */
function whole(head, k, solid, over, { w, h, U }) {
  const M = Math.round(44 * U);
  const [x, y] = [Math.max(0, head.x - M), Math.max(0, head.y - M)];
  const [W, H] = [Math.min(w, head.x + head.w + M) - x, Math.min(h, head.y + head.h + M) - y];
  const a = new Uint8Array(W * H);
  for (let j = 0; j < head.h; j++) a.set(head.a.subarray(j * head.w, j * head.w + head.w), (head.y - y + j) * W + head.x - x);
  const real = new Int32Array(W * H).fill(-1); // 最近的实心处
  for (let q = 0; q < W * H; q++) if (a[q] > 235 && solid[(y + ((q / W) | 0)) * w + x + (q % W)] === k) real[q] = q;
  const far = (q, s) => ((q % W) - (s % W)) ** 2 + (((q / W) | 0) - ((s / W) | 0)) ** 2;
  const look = (q, n) => n >= 0 && n < W * H && Math.abs((n % W) - (q % W)) < 2 && real[n] >= 0 && (real[q] < 0 || far(q, real[n]) < far(q, real[q])) && (real[q] = real[n]);
  for (let q = 0; q < W * H; q++) for (const n of [q - 1, q - W, q - W - 1, q - W + 1]) look(q, n);
  for (let q = W * H - 1; q >= 0; q--) for (const n of [q + 1, q + W, q + W + 1, q + W - 1]) look(q, n);
  const shift = new Int8Array(W * H * 2);
  const was = a.slice();
  for (let q = 0; q < W * H; q++) {
    const i = (y + ((q / W) | 0)) * w + x + (q % W);
    const front = solid[i] > k;
    if (real[q] < 0 || !(front || over[i] > 0.05)) continue;
    const d = Math.sqrt(far(q, real[q]));
    if (d > (front ? M : 14 * U)) continue;
    const [dx, dy] = [(real[q] % W) - (q % W), ((real[q] / W) | 0) - ((q / W) | 0)];
    const m = q + 2 * dy * W + 2 * dx;
    const same = m >= 0 && m < W * H && Math.abs((m % W) - (q % W) - 2 * dx) < 1 && real[m] === m;
    const s = same ? 2 : 1;
    if (Math.abs(dx * s) > 127 || Math.abs(dy * s) > 127) continue;
    a[q] = 255;
    shift[q] = dx * s;
    shift[W * H + q] = dy * s;
  }
  // 接出来的要和它自己连着：隔着空地、落到前面那朵另一头的不算
  const joined = new Uint8Array(W * H);
  const todo = [];
  for (let q = 0; q < W * H; q++) if (was[q] > 128) (joined[q] = 1), todo.push(q);
  while (todo.length) {
    const q = todo.pop();
    for (const n of [q - 1, q + 1, q - W, q + W]) if (n >= 0 && n < W * H && Math.abs((n % W) - (q % W)) < 2 && a[n] > 128 && !joined[n]) (joined[n] = 1), todo.push(n);
  }
  for (let q = 0; q < W * H; q++) if (a[q] !== was[q] && !joined[q]) (a[q] = was[q]), (shift[q] = shift[W * H + q] = 0);
  // 接出来的那截，边上收软
  const soft = blur(Float32Array.from(a), W, H, 0.8);
  for (let q = 0; q < W * H; q++) if (a[q] !== was[q]) a[q] = Math.round(soft[q]);
  // 四边空着的裁掉：没挨着画边的花，别让网页当成被画边切断的
  let [x0, y0, x1, y1] = [W, H, -1, -1];
  for (let q = 0; q < W * H; q++) if (a[q]) (x0 = Math.min(x0, q % W)), (x1 = Math.max(x1, q % W)), (y0 = Math.min(y0, (q / W) | 0)), (y1 = Math.max(y1, (q / W) | 0));
  const [P, Q] = [x1 - x0 + 1, y1 - y0 + 1];
  const full = (k) => (y0 + ((k / P) | 0)) * W + x0 + (k % P);
  const small = Uint8Array.from({ length: P * Q }, (_, k) => a[full(k)]);
  const moved = Int8Array.from({ length: P * Q * 2 }, (_, k) => (k < P * Q ? shift[full(k)] : shift[W * H + full(k - P * Q)]));
  return { x: x + x0, y: y + y0, w: P, h: Q, a: small, shift: moved };
}

/** 长在花杆上的叶子跟着杆走：一头挨着杆的，那头就是根。stem 是第几朵花的杆，从 1 数起 */
export function cling(leaves, flowers, { U, h }) {
  const touch = ([x, y], { line, half }) => line.some((p) => !p[3] && Math.hypot(p[0] - x, p[1] - y) < half + 12 * U);
  for (const o of leaves) {
    const thick = (s) => s.reduce((n, p) => n + p[2], 0) / s.length;
    const k = flowers.findIndex((f) => f.stalk && touch(o.S[0], f.stalk));
    if (k >= 0) {
      o.stem = k + 1;
      continue;
    }
    // 垂下来的叶子，根在上头：挨着杆的那头不比另一头细，另一头也没扎到画底下
    const e = flowers.findIndex((f) => f.stalk && touch(o.S.at(-1), f.stalk));
    if (e < 0 || o.S[0][1] > h - 6 * U || thick(o.S.slice(-3)) < thick(o.S.slice(0, 3))) continue;
    o.S.reverse();
    o.stem = e + 1;
  }
}

/** 花是什么颜色 */
function tint(rgba, p, w) {
  const s = [0, 0, 0, 0];
  for (let q = 0; q < p.w * p.h; q++) {
    if (p.a[q] < 250 || p.shift[q] || p.shift[p.w * p.h + q]) continue;
    const i = ((p.y + ((q / p.w) | 0)) * w + p.x + (q % p.w)) * 4;
    const e = Math.max(rgba[i], rgba[i + 1], rgba[i + 2]) ** 2 + 1; // 亮的地方多算一点，不然都被勾线拉暗
    for (let n = 0; n < 3; n++) s[n] += rgba[i + n] * e;
    s[3] += e;
  }
  return s.slice(0, 3).map((v) => Math.round(v / (s[3] || 1)));
}

/** 花挨着花：挨得越多，推一朵另一朵跟得越紧。返回每朵 [[另一朵, 多紧], …] */
function touching(flowers, solid, { w, h, U }) {
  const near = flowers.map(() => []);
  const all = new Map();
  const step = Math.max(1, Math.round(3 * U));
  for (let y = 0; y < h - step; y++)
    for (let x = 0; x < w - step; x++) {
      const i = y * w + x;
      for (const j of [i + step, i + step * w]) if (solid[i] && solid[j] && solid[i] !== solid[j]) {
          const key = Math.min(solid[i], solid[j]) * 4096 + Math.max(solid[i], solid[j]);
          all.set(key, (all.get(key) || 0) + 1 / step);
        }
    }
  for (const [key, n] of all) {
    const [a, b] = [(key >> 12) - 1, (key & 4095) - 1];
    const share = Math.min(1, n / (1.5 * Math.min(flowers[a].r, flowers[b].r)));
    if (share > 0.1) near[a].push([b, +share.toFixed(2)]), near[b].push([a, +share.toFixed(2)]);
  }
  return near;
}

/** 写成网页要的几段数据：蒙版拼成一大张，花瓣编号、抄哪儿，杆的走向 */
export function wrap({ flowers, hole, over, near }, { w, h, U }) {
  const cells = flowers.flatMap((f) => [f.head, ...(f.stalk ? [f.stalk] : [])]);
  // 高的先放，一排排码
  const wide = Math.max(1024, ...cells.map((c) => c.w + 4));
  let [x, y, tall] = [2, 2, 0];
  for (const c of [...cells].sort((a, b) => b.h - a.h)) {
    if (x + c.w + 2 > wide) (x = 2), (y += tall + 2), (tall = 0);
    [c.u, c.v] = [x, y];
    x += c.w + 2;
    tall = Math.max(tall, c.h);
  }
  const [W, H] = [wide, y + tall + 2];
  const skin = new Uint8Array(W * H * 4); // 占几成；第几瓣，加 128 是垫在底下的花托也有；抄哪儿：横、竖
  for (const f of flowers) {
    const { head: p, parts } = f;
    const n = p.w * p.h;
    const deep = signedDistance(Uint8Array.from(p.a, (v) => (v > 128 ? 1 : 0)), p.w, p.h);
    const rim = Math.min(10 * U, Math.max(3 * U, 0.06 * f.r)); // 瓣尖弯过去了，原地不能还留着一片
    for (let q = 0; q < n; q++) {
      const o = (p.v + ((q / p.w) | 0)) * W + p.u + (q % p.w);
      const [sx, sy] = [p.shift[q], p.shift[n + q]];
      const at = (p.y + ((q / p.w) | 0) + sy) * w + p.x + (q % p.w) + sx;
      skin[o] = p.a[q];
      skin[W * H + o] = (parts?.part.get(at) || 0) + (!parts || deep[q] > rim ? 128 : 0);
      skin[2 * W * H + o] = sx + 128;
      skin[3 * W * H + o] = sy + 128;
    }
    if (parts) spread(skin.subarray(W * H, 2 * W * H), W, p);
  }
  for (const { stalk: p } of flowers) if (p) for (let j = 0; j < p.h; j++) skin.set(p.a.subarray(j * p.w, j * p.w + p.w), (p.v + j) * W + p.u);
  const veil = new Uint8Array(w * h * 2);
  for (let i = 0; i < w * h; i++) (veil[i] = Math.round(hole[i] * 255)), (veil[w * h + i] = Math.round(over[i] * 255));
  const lines = [];
  const q = (v) => Math.round(v * 8) / 8;
  const spec = flowers.map((f, k) => {
    const { head: p, stalk: s, parts } = f;
    if (s) lines.push(s.line.length, ...s.line.flatMap(([X, Y], i) => [Math.round(X * 8), Math.round(Y * 8), s.from[i]]));
    return {
      at: [f.x, f.y, f.r].map(q),
      tint: f.tint,
      near: near[k],
      box: [p.x, p.y, p.w, p.h, p.u, p.v],
      ...(s ? { stem: [s.x, s.y, s.w, s.h, s.u, s.v, q(s.half)] } : {}),
      ...(parts ? { petals: parts.list.map((o) => o && [...o.S.at(-1).slice(0, 2), o.hw].map(q)) } : {}),
    };
  });
  return { spec: { sheet: [W, H], flowers: spec }, blobs: { skin: Buffer.from(skin), veil: Buffer.from(veil), lines: Buffer.from(Int16Array.from(lines).buffer) } };
}

/** 软边上没分到瓣的像素，跟最近的那瓣走 */
function spread(part, W, p) {
  let rim = [];
  const at = (i, j) => (p.v + j) * W + p.u + i;
  for (let j = 0; j < p.h; j++) for (let i = 0; i < p.w; i++) if (part[at(i, j)] & 127) rim.push([i, j]);
  while (rim.length) {
    const next = [];
    for (const [i, j] of rim)
      for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [X, Y] = [i + u, j + v];
        if (X < 0 || Y < 0 || X >= p.w || Y >= p.h || part[at(X, Y)] & 127) continue;
        part[at(X, Y)] += part[at(i, j)] & 127;
        next.push([X, Y]);
      }
    rim = next;
  }
}
