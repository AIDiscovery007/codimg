// 一根根草叶排成一叠：谁长在谁身上，谁在前面，让开以后露出什么。交给网页的只有编号、中线和「抄哪一个像素」，没有图
import { smear } from '../cutout.mjs';

const unit = (x, y) => {
  const l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
};

/**
 * blades：[{ S, L, hw }]，leaf 每个像素是第几根；lift(像素)：这里的草叶要盖在花杆（1）、花（2）前面，平常是 0。
 * 返回 { cards, front, behind, src, own }：cards 从后往前排，编号从 1 起，level 是盖在谁前面；
 * front 每个像素是谁，behind 它让开以后轮到谁，src 它和 behind 都让开以后抄哪个像素，own 是 behind 藏着的那截抄哪个像素
 */
export function pack(V, rgba, blades, leaf, lift) {
  const { w, h, U, N } = V;
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : (y | 0) * w + (x | 0));
  blades.forEach((o) => {
    if (o.stem) return; // 长在花杆上的，bunch.mjs 已经接好
    // 枝上的叶子：根扎在一根细长的杆上。梢头垂下去的那半截，挨着人家的是另一头
    for (const S of [o.S, [...o.S].reverse()]) {
      const [p, q] = S;
      const d = unit(p[0] - q[0], p[1] - q[1]);
      for (let s = 0; s < 14 * U; s++) {
        const a = blades[leaf[at(p[0] + d[0] * s, p[1] + d[1] * s)] - 1];
        if (!a || a === o) continue;
        let loop = false;
        for (let q = a; q; q = q.up?.a) loop ||= q === o;
        if (loop) break;
        const j = a.S.reduce((b, c, i) => (Math.hypot(c[0] - p[0], c[1] - p[1]) < Math.hypot(a.S[b][0] - p[0], a.S[b][1] - p[1]) ? i : b), 0);
        // 顶着人家的梢、又是同一个走向：本来是一根，被别的叶子横过去才断成两截，不管长短粗细都接着它
        const [m, n] = a.S.slice(-2);
        const to = unit(n[0] - m[0], n[1] - m[1]);
        const same = j >= a.S.length - 2 && -(d[0] * to[0] + d[1] * to[1]) > 0.86;
        if (!same && (S !== o.S || a.hw > 9 * U || a.L < o.L * 0.9)) break;
        if (j) (o.S = S), (o.up = { a, j });
        break;
      }
      if (o.up) return;
    }
  });

  /* ── 谁在前面 ── */
  const cross = blades.map(() => [0, 0, 0]);
  for (let i = 0; i < N; i++) if (leaf[i]) cross[leaf[i] - 1][lift(i)]++;
  for (const [i, o] of blades.entries()) (o.key = o.S[0][1]), (o.level = [2, 1].find((k) => cross[i][k] > 12 * U * U) || 0);
  for (const o of blades) for (let q = o.up; q; q = q.a.up) (o.key = Math.max(o.key, q.a.key + 0.01)), (o.level = Math.max(o.level, q.a.level));
  const cards = blades.map((o, i) => ({ S: o.S, L: o.L, hw: o.hw, level: o.level, key: o.key, o, leaf: i + 1 }));
  cards.sort((a, b) => a.level - b.level || a.key - b.key);
  cards.forEach((c, i) => (c.no = i + 1));
  const byLeaf = new Map(cards.map((c) => [c.leaf, c.no]));
  const front = Uint16Array.from(leaf, (k) => (k ? byLeaf.get(k) : 0));
  ink(V, rgba, front);

  /* ── 让开以后露出什么 ── */
  for (const c of cards)
    c.T = c.S.map((_, i) => {
      const [p, q] = [c.S[Math.max(0, i - 1)], c.S[Math.min(c.S.length - 1, i + 1)]];
      return unit(q[0] - p[0], q[1] - p[1]);
    });
  const node = (c, x, y) => {
    let [best, far] = [0, 1e9];
    for (let i = 0; i < c.S.length; i++) {
      const d = (c.S[i][0] - x) ** 2 + (c.S[i][1] - y) ** 2;
      if (d < far) [best, far] = [i, d];
    }
    return best;
  };
  /** 这一点该不该是 c 藏在别人后面的那一截：照它的中线和宽度往前接 */
  const hides = (c, x, y) => {
    const j = node(c, x, y);
    const [dx, dy] = [x - c.S[j][0], y - c.S[j][1]];
    const [a, b] = [dx * c.T[j][0] + dy * c.T[j][1], dy * c.T[j][0] - dx * c.T[j][1]];
    if (Math.abs(b) > c.S[j][2] * 1.1 + U) return false;
    return j && j < c.S.length - 1 ? true : j ? a < 40 * U : a > -40 * U;
  };
  const src = Int32Array.from({ length: N }, (_, i) => i);
  const own = new Int32Array(N).fill(-1);
  const behind = new Uint16Array(N);
  const mine = cards.map(() => []);
  for (let i = 0; i < N; i++) if (front[i]) mine[front[i] - 1].push(i);
  cards.forEach((c) => beside(V, rgba, front, src, c, mine[c.no - 1]));
  const reach = Math.round(46 * U);
  for (let i = 0; i < N; i++) {
    const c = cards[front[i] - 1];
    if (!c || behind[i]) continue;
    const [x, y] = [i % w, (i / w) | 0];
    let best = null;
    const [dx, dy] = c.T[node(c, x, y)];
    for (const s of [1, -1]) {
      let [j, d] = [-1, 1];
      for (; d < reach; d++) if ((j = at(x - dy * s * d + 0.5, y + dx * s * d + 0.5)) < 0 || front[j] !== c.no) break;
      if (j < 0 || d >= reach) continue;
      const o = cards[front[j] - 1];
      if (o && o.no < c.no && (!best || d < best.d) && hides(o, x, y)) best = { o, d, j };
    }
    if (!best) continue;
    // 接着的那截照着边翻过来画
    const { o, j } = best;
    const q = at(2 * (j % w) - x, 2 * ((j / w) | 0) - y);
    behind[i] = o.no;
    own[i] = q >= 0 && front[q] === o.no ? q : j;
  }

  /* ── 每一节左右各多宽，两头各多长 ── */
  for (const c of cards) (c.lo = c.S.map(() => 0)), (c.hi = c.S.map(() => 0)), (c.back = 0), (c.ahead = 0);
  const stretch = (c, x, y) => {
    const j = node(c, x, y);
    const [dx, dy] = [x - c.S[j][0], y - c.S[j][1]];
    const [tx, ty] = c.T[j];
    const [a, b] = [dx * tx + dy * ty, -dx * ty + dy * tx];
    for (const n of [j, a > 0 ? j + 1 : j - 1]) if (n >= 0 && n < c.S.length) (c.lo[n] = Math.min(c.lo[n], b)), (c.hi[n] = Math.max(c.hi[n], b));
    if (!j) c.back = Math.min(c.back, a);
    if (j === c.S.length - 1) c.ahead = Math.max(c.ahead, a);
  };
  for (let i = 0; i < N; i++) {
    const [x, y] = [i % w, (i / w) | 0];
    for (const k of [front[i], behind[i]]) {
      if (!k) continue;
      const c = cards[k - 1];
      stretch(c, x + 0.5, y + 0.5);
      // 被画边切断的，画外面照着边上的颜色接着长一截，往里歪的时候才不露出断口
      if (x && y && x < w - 1 && y < h - 1) continue;
      for (const e of [22 * U, 44 * U]) stretch(c, x ? (x < w - 1 ? x : x + e) : -e, y ? (y < h - 1 ? y : y + e) : -e);
    }
  }

  return { cards, front, behind, src, own };
}

/** 紧贴着的勾线跟着走，不然让开以后原地留下一圈轮廓。*/
function ink({ w, h, N, U }, rgba, front) {
  const lum = new Float32Array(N);
  for (let i = 0; i < N; i++) lum[i] = rgba[i * 4] * 0.3 + rgba[i * 4 + 1] * 0.59 + rgba[i * 4 + 2] * 0.11;
  const around = smear(lum, w, h, Math.round(16 * U));
  let edge = [];
  for (let i = 0; i < N; i++) if (front[i]) edge.push(i);
  for (let r = 0; r < Math.round(8 * U) && edge.length; r++) {
    const next = [];
    for (const i of edge)
      for (const n of [i - 1, i + 1, i - w, i + w]) {
        if (n < 0 || n >= N || front[n] || Math.abs((n % w) - (i % w)) > 1) continue;
        if (r > 1 && lum[n] > around[n] * 0.8 && lum[i] > around[i] * 0.8) continue; // 头两个像素、勾线外头那一个是过渡，不管深浅都带上
        front[n] = front[i];
        next.push(n);
      }
    edge = next;
  }
}

/** 一根草叶让开以后露出什么：旁边那一片整个挪过来垫着。挪多少，看挪过来以后和四周接得上接不上 */
function beside({ w, h, U }, rgba, front, src, c, mine) {
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : y * w + x);
  const [p, q] = [c.S[0], c.S.at(-1)];
  const [tx, ty] = unit(q[0] - p[0], q[1] - p[1]);
  const parts = Math.max(1, Math.round(c.L / (150 * U)));
  const piece = (i) => Math.min(parts - 1, Math.max(0, Math.floor(((((i % w) - p[0]) * tx + (((i / w) | 0) - p[1]) * ty) / (c.L || 1)) * parts)));
  const can = (i, dx, dy) => {
    const j = at((i % w) + dx, ((i / w) | 0) + dy);
    return j >= 0 && front[j] !== c.no ? j : -1;
  };
  for (let k = 0; k < parts; k++) {
    let left = parts > 1 ? mine.filter((i) => piece(i) === k) : mine;
    for (let round = 0; round < 5 && left.length; round++) {
      const some = left.filter((_, i) => i % Math.ceil(left.length / 90) === 0);
      const rim = [];
      for (const i of left) {
        if (rim.length > 400) break;
        for (const d of [3, -3, 3 * w, -3 * w]) if (front[i + d] !== c.no && front[i + d] <= c.no && Math.abs(((i + d) % w) - (i % w)) < 4) rim.push(i + d);
      }
      const ring = rim.filter((_, i) => i % Math.ceil(rim.length / 70) === 0);
      let best = null;
      for (const s of [1, -1])
        for (let t = c.hw * 1.2 + 2; t < c.hw * 3 + 90 * U; t += Math.max(2, 4 * U))
          for (let a = -30 * U; a <= 30 * U; a += 15 * U) {
            const [dx, dy] = [Math.round(-ty * s * t + tx * a), Math.round(tx * s * t + ty * a)];
            let miss = 0;
            for (const i of some) if (can(i, dx, dy) < 0) miss++;
            if (miss > some.length * 0.7) continue;
            let e = 0;
            for (const i of ring) {
              const j = at((i % w) + dx, ((i / w) | 0) + dy);
              for (let n = 0; n < 3; n++) e += j < 0 ? 60 : Math.abs(rgba[i * 4 + n] - rgba[j * 4 + n]);
            }
            const cost = e / (ring.length || 1) + (90 * miss) / some.length + t * 0.1;
            if (!best || cost < best.cost) best = { cost, dx, dy };
          }
      if (!best) break;
      left = left.filter((i) => {
        const j = can(i, best.dx, best.dy);
        if (j >= 0) src[i] = j;
        return j < 0;
      });
    }
  }
}

/** 写成网页要的几段数据 */
export function encode({ w, h }, { cards, front, behind, src, own }) {
  const N = w * h;
  const who = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) (who[i] = front[i] & 255), (who[N + i] = front[i] >> 8), (who[2 * N + i] = behind[i] & 255), (who[3 * N + i] = behind[i] >> 8);
  // 抄哪个像素：记横着差几格、竖着差几格，左右相邻的多半一样，再记和左边那个差多少，压得很小
  const from = new Uint8Array(N * 8);
  const lay = (map, off) => {
    for (const [n, get] of [[0, (i, s) => (s % w) - (i % w)], [1, (i, s) => ((s / w) | 0) - ((i / w) | 0)]]) {
      let was = 0;
      for (let i = 0; i < N; i++) {
        const v = map[i] < 0 ? was : get(i, map[i]);
        const d = (v - was) & 65535;
        was = v;
        from[(off + n * 2) * N + i] = d & 255;
        from[(off + n * 2 + 1) * N + i] = d >> 8;
      }
    }
  };
  lay(src.map((s, i) => (front[i] ? s : -1)), 0); // prettier-ignore
  lay(own.map((s, i) => (behind[i] ? s : -1)), 4); // prettier-ignore
  const out = [];
  const q = (v) => out.push(Math.round(v * 8));
  const no = new Map(cards.map((c) => [c.o, c.no]));
  for (const c of cards) {
    out.push(c.level, c.S.length, c.o.stem ? -c.o.stem : c.o.up ? no.get(c.o.up.a) : 0, c.o.up?.j || 0);
    q(c.back);
    q(c.ahead);
    q(c.hw);
    c.S.forEach(([x, y], i) => (q(x), q(y), q(c.lo[i]), q(c.hi[i])));
  }
  return {
    blobs: { who: Buffer.from(who), from: Buffer.from(from), cards: Buffer.from(Int16Array.from(out).buffer) },
  };
}
