// 把草木分成一根根，把花分成一瓣瓣；每一根从根到梢怎么走，谁长在谁身上，谁在前面，让开以后露出什么
import { signedDistance } from '../../scripts/lib/layers.mjs';
import { islands } from '../cutout.mjs';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const unit = (x, y) => {
  const l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
};

/**
 * 一根根找草叶。从一点出发，先挪到叶子正中，再顺着走向往两头走，一路量左右各走多远碰到边；走到梢、走进别的颜色、拐得太急就停。
 * 长的先挑，短的后补。返回 [{ S: [[x, y, 半宽], …] }]，S 是中线，还没分根和梢
 */
export function blades(V, plant) {
  const { w, h, U, N, lab, sd, edge, ux, uy, sure } = V;
  const used = new Uint8Array(N);
  const [WIDE, STEP] = [34 * U, 3 * U];
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : (y | 0) * w + (x | 0));
  const free = (i) => i >= 0 && plant[i] && !used[i];
  const tone = (i) => [lab[0][i], lab[1][i], lab[2][i]];
  const gap = (i, r) => Math.hypot((lab[0][i] - r[0]) * 0.9, lab[1][i] - r[1], lab[2][i] - r[2]);
  const flow = (i) => {
    const t = Math.atan2(uy[i], ux[i]) / 2;
    return [Math.cos(t), Math.sin(t)];
  };
  /** 往旁边走多远还是这片叶子 */
  const side = (x, y, nx, ny, ref, lim) => {
    let miss = 0;
    let d = 1;
    for (; d <= WIDE; d++) {
      const i = at(x + nx * d, y + ny * d);
      if (!free(i)) break;
      if (gap(i, ref) <= lim) miss = 0;
      else if (++miss > 1) {
        d--;
        break;
      }
    }
    return Math.max(0, d - 0.5);
  };
  const trace = (x, y) => {
    let i = at(x, y);
    const lim = clamp(sd[i] * 0.8, 4.5, 15); // 花的地方颜色差得多才算两样，素的地方差一点就是
    let ref = tone(i);
    let hw = 0;
    for (let k = 0; k < 3; k++) {
      const [dx, dy] = flow(i);
      const [a, b] = [side(x, y, -dy, dx, ref, lim), side(x, y, dy, -dx, ref, lim)];
      hw = (a + b) / 2;
      x -= (dy * (a - b)) / 2;
      y += (dx * (a - b)) / 2;
      i = at(x, y);
      if (!free(i)) return null;
      ref = tone(i);
    }
    if (hw < 1.2 * U) return null;
    const go = (sign) => {
      let [px, py] = [x, y];
      let was = flow(i).map((v) => v * sign);
      const r = ref.slice();
      const out = [];
      let bad = 0;
      let mid = hw;
      for (let s = 0; s < 430 * U; s += STEP) {
        let d = flow(at(px, py));
        let turn = d[0] * was[0] + d[1] * was[1];
        if (turn < 0) (d = [-d[0], -d[1]]), (turn = -turn);
        if (turn < 0.75) break;
        d = unit(was[0] * 0.45 + d[0] * 0.55, was[1] * 0.45 + d[1] * 0.55);
        px += d[0] * STEP;
        py += d[1] * STEP;
        const j = at(px, py);
        if (!free(j)) break;
        if (gap(j, r) <= lim * 1.1) bad = 0;
        else if (++bad > 1) break;
        const [a, b] = [side(px, py, -d[1], d[0], r, lim), side(px, py, d[1], -d[0], r, lim)];
        const wide = (a + b) / 2;
        if (wide < 0.9 * U || wide > mid * 2.6 + 3 * U) break; // 到梢了；或者走进一大片别的里头去了
        mid = mid * 0.9 + Math.min(wide, mid * 1.5) * 0.1;
        const back = clamp((a - b) / 2, -1.6 * U, 1.6 * U) * 0.6;
        px -= d[1] * back;
        py += d[0] * back;
        const c = at(px, py);
        for (let n = 0; n < 3; n++) r[n] += (lab[n][c < 0 ? j : c] - r[n]) * 0.15;
        out.push([px, py, Math.min(wide, mid * 1.6)]);
        was = d;
      }
      return out;
    };
    return [...go(-1).reverse(), [x, y, hw], ...go(1)];
  };
  /** 两边都有画出来的边才是叶子。虚掉的背景、远处的草坡只有一边挨着别的东西 */
  const crisp = (S) => {
    const cut = (x, y, nx, ny, hw) => {
      for (let d = hw - 2 * U; d < hw + 5 * U; d++) if ((edge[at(x + nx * d, y + ny * d)] ?? 9) > 0.9) return 1;
      return 0;
    };
    let n = 0;
    S.forEach(([x, y, hw], q) => {
      const [a, b] = [S[Math.max(0, q - 1)], S[Math.min(S.length - 1, q + 1)]];
      const [dx, dy] = unit(b[0] - a[0], b[1] - a[1]);
      n += cut(x, y, -dy, dx, hw) * cut(x, y, dy, -dx, hw);
    });
    return n / S.length;
  };
  const seeds = [];
  const grid = Math.max(2, Math.round(4 * U));
  for (let y = grid; y < h - grid; y += grid) for (let x = grid; x < w - grid; x += grid) if (plant[y * w + x]) seeds.push([sure[y * w + x] * Math.min(1, sd[y * w + x] / 8), x, y]);
  seeds.sort((a, b) => b[0] - a[0]);
  const list = [];
  for (const least of [120 * U, 60 * U, 28 * U])
    for (const [, x, y] of seeds) {
      if (used[y * w + x]) continue;
      const S = trace(x, y);
      if (!S) continue;
      const L = (S.length - 1) * STEP;
      const wide = S.reduce((s, p) => s + p[2], 0) / S.length;
      if (L < least || L < wide * 3) continue;
      if (S.filter((p) => p[2] > WIDE * 0.9).length > S.length / 2) continue; // 两边都摸不到边：一片平地，不是叶子
      if (crisp(S) < 0.4) continue;
      each(S, 1, STEP * 0.7, (X, Y) => free(at(X, Y)) && (used[at(X, Y)] = 1));
      list.push({ S });
    }
  // 发蓝又横着的一条条是水面的波纹，不是草
  const wave = ({ S }) => {
    const [a, b] = [S[0], S.at(-1)];
    if (Math.abs(b[1] - a[1]) > 0.35 * Math.abs(b[0] - a[0])) return false;
    const [g, y] = [1, 2].map((c) => S.reduce((s, p) => s + lab[c][at(p[0], p[1])], 0));
    return g < 0 && y < 0.1 * g;
  };
  // 头上还接着没认出来的一截（枯草的穗子、褐色的梗）：只动它这一段，看着就像断了，整根都不动
  const torn = ({ S }) =>
    [S, [...S].reverse()].some((s) => {
      const [p, q] = [s[0], s[Math.min(s.length - 1, 3)]];
      const d = unit(p[0] - q[0], p[1] - q[1]);
      let n = 0;
      for (let r = 3 * U; r <= 9 * U; r += 1.5 * U) {
        const i = at(p[0] + d[0] * r, p[1] + d[1] * r);
        n += i >= 0 && V.drawn(i) && !plant[i] ? 1 : 0;
      }
      return n >= 4;
    });
  return join(V, list).filter((o) => !wave(o) && !torn(o));
}

/** 沿中线走一遍，两边各 k 倍半宽以内的每个点叫一声 f */
function each(S, k, half, f) {
  S.forEach(([x, y, hw], q) => {
    const [a, b] = [S[Math.max(0, q - 1)], S[Math.min(S.length - 1, q + 1)]];
    const [dx, dy] = unit(b[0] - a[0], b[1] - a[1]);
    for (let s = -hw * k; s <= hw * k + 0.01; s += 0.7) for (let t = -half; t <= half; t += 0.7) f(x - dy * s + dx * t, y + dx * s + dy * t);
  });
}

/** 一片叶子被花、被别的叶子挡断成了两截：头对头、一个方向、一个颜色的，接回去 */
function join({ w, U, lab }, list) {
  const tone = ([x, y]) => lab.map((L) => L[(y | 0) * w + (x | 0)]);
  const ends = (o) =>
    [o.S, [...o.S].reverse()].map((S) => {
      const q = S.at(-Math.min(S.length, 7));
      return { o, S, p: S.at(-1), d: unit(S.at(-1)[0] - q[0], S.at(-1)[1] - q[1]) };
    });
  for (let more = true; more; ) {
    more = false;
    const all = list.flatMap(ends);
    let best = null;
    for (const a of all)
      for (const b of all) {
        if (a.o === b.o) continue;
        const [dx, dy] = [b.p[0] - a.p[0], b.p[1] - a.p[1]];
        const far = Math.hypot(dx, dy);
        if (far > 26 * U || a.d[0] * b.d[0] + a.d[1] * b.d[1] > -0.86) continue;
        const ahead = dx * a.d[0] + dy * a.d[1];
        if (ahead < -4 * U || Math.abs(dx * a.d[1] - dy * a.d[0]) > 0.7 * Math.max(a.p[2], b.p[2]) + 2 * U) continue;
        if (Math.max(a.p[2], b.p[2]) > 3 * Math.min(a.p[2], b.p[2]) + 3 * U) continue;
        const [s, t] = [tone(a.S.at(-Math.min(a.S.length, 4))), tone(b.S.at(-Math.min(b.S.length, 4)))];
        const cost = far / U + 2 * Math.hypot(...s.map((v, n) => v - t[n]));
        if (cost < 34 && (!best || cost < best.cost)) best = { a, b, cost };
      }
    if (best) {
      const { a, b } = best;
      list = list.filter((o) => o !== a.o && o !== b.o);
      list.push({ S: [...a.S, ...[...b.S].reverse()] });
      more = true;
    }
  }
  return list;
}

/** 每根从自己的中线往外长，跨过画里的边很贵：两根在边上碰头，剪影就贴着画走。返回每个像素是第几根（从 1 起） */
export function share(V, list, plant, most = 15) {
  const { w, h, U, N, lab } = V;
  const id = new Uint16Array(N);
  const cost = new Float32Array(N).fill(1e9);
  const RES = 6;
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : (y | 0) * w + (x | 0));
  const queue = Array.from({ length: Math.ceil(most * RES) + 2 }, () => []);
  const put = (i, k, c) => {
    if (c >= cost[i] || c > most) return;
    cost[i] = c;
    id[i] = k;
    queue[Math.floor(c * RES)].push(i);
  };
  /** 认出来的整片（leaf.mjs）：离它的边超过 d 的（负的是外面多少以内），每个点叫一声 f */
  const inside = ({ x, y, w: a, h: b, a: on }, d, f) => {
    const pad = Math.ceil(Math.max(0, -d)) + 1;
    const [P, Q] = [a + 2 * pad, b + 2 * pad];
    const deep = signedDistance(Uint8Array.from({ length: P * Q }, (_, i) => ((i % P) - pad < 0 || (i % P) - pad >= a || ((i / P) | 0) < pad || ((i / P) | 0) >= b + pad ? 0 : on[(((i / P) | 0) - pad) * a + (i % P) - pad])), P, Q);
    for (let i = 0; i < P * Q; i++) {
      const [X, Y] = [x - pad + (i % P), y - pad + ((i / P) | 0)];
      if (deep[i] > d && X >= 0 && Y >= 0 && X < w && Y < h) f(Y * w + X);
    }
  };
  list.forEach(({ S, body }, n) => {
    if (body) inside(body, 2.5 * U, (i) => plant[i] && put(i, n + 1, 0)); // 尖上太细，里头没有离边这么远的，下面照中线补
    each(S, 0.5, 2 * U, (x, y) => x >= 0 && y >= 0 && x < w && y < h && plant[(y | 0) * w + (x | 0)] && put((y | 0) * w + (x | 0), n + 1, 0));
  });
  const near = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [-1, 1, 1.414], [1, -1, 1.414], [-1, -1, 1.414]]; // prettier-ignore
  for (let b = 0; b < queue.length; b++)
    for (const i of queue[b]) {
      if (Math.floor(cost[i] * RES) !== b) continue;
      const [x, y] = [i % w, (i / w) | 0];
      for (const [u, v, l] of near) {
        const [X, Y] = [x + u, y + v];
        if (X < 0 || Y < 0 || X >= w || Y >= h || !plant[Y * w + X]) continue;
        const j = Y * w + X;
        const e = Math.hypot(lab[0][i] - lab[0][j], lab[1][i] - lab[1][j], lab[2][i] - lab[2][j]) / l;
        put(j, id[i], cost[i] + (l / U) * (1 + e * e * 1.1 * U * U));
      }
    }
  // 只要叶子自己那么宽：两根草之间的底也常常是绿的，跟着走就像揭下来一块背景
  const slim = new Uint8Array(N);
  list.forEach(({ S, body }, n) => {
    if (body) return inside(body, -4 * U, (i) => id[i] === n + 1 && (slim[i] = 1)), each(S, 0.9, 2 * U, (x, y) => id[at(x, y)] === n + 1 && (slim[at(x, y)] = 1));
    const calm = S.map((_, i) => S.slice(Math.max(0, i - 3), i + 4).map((p) => p[2]).sort((a, b) => a - b)).map((v) => v[v.length >> 1]);
    S.forEach(([x, y, hw], i) => {
      const R = Math.min(hw, 1.4 * calm[i]) * 1.25 + 1.6 * U;
      for (let j = Math.max(0, Math.floor(y - R)); j <= Math.min(h - 1, y + R); j++) for (let k = Math.max(0, Math.floor(x - R)); k <= Math.min(w - 1, x + R); k++) if (id[j * w + k] === n + 1 && Math.hypot(k - x, j - y) <= R) slim[j * w + k] = 1;
    });
  });
  for (let i = 0; i < N; i++) if (!slim[i]) id[i] = 0;
  // 没分到的小块（尖上暗得不像草木的一截、旁出的小叶）跟挨得最多的那根走，不然那根弯开了，它还悬在原地
  const loose = (i) => !id[i] && (plant[i] || V.drawn(i));
  const [lot, size] = islands(w, h, loose);
  const area = new Uint32Array(list.length + 1);
  const touch = new Map();
  for (let i = 0; i < N; i++) {
    area[id[i]]++;
    if (!loose(i)) continue;
    for (const j of [i - 1, i + 1, i - w, i + w]) {
      if (!id[j] || Math.abs((j % w) - (i % w)) > 1) continue;
      const t = touch.get(lot[i]) || touch.set(lot[i], new Map()).get(lot[i]);
      t.set(id[j], (t.get(id[j]) || 0) + 1);
    }
  }
  const goes = new Map();
  for (const [k, t] of touch) {
    const [best] = [...t].sort((a, b) => b[1] - a[1])[0];
    if (size[k] < 160 * U * U && size[k] < area[best] * 0.25) goes.set(k, best);
  }
  for (let i = 0; i < N; i++) if (loose(i) && goes.has(lot[i])) id[i] = goes.get(lot[i]);
  return id;
}

/** 定下哪头是根：低的、粗的、连着别的草木的那头。再把中线理顺，走匀了分成几节 */
export function root(V, list, plant) {
  const { w, h, U } = V;
  /** 往外看出去的半圈里有多少是草木：梢在空处，根扎在草木里 */
  const held = (p, q) => {
    const [dx, dy] = unit(p[0] - q[0], p[1] - q[1]);
    let [n, on] = [0, 0];
    for (let a = -1.2; a <= 1.21; a += 0.4)
      for (let r = 4 * U; r < 15 * U; r += 3 * U) {
        const [x, y] = [p[0] + (dx * Math.cos(a) - dy * Math.sin(a)) * r, p[1] + (dx * Math.sin(a) + dy * Math.cos(a)) * r];
        n++;
        if (x < 0 || y < 0 || x >= w || y >= h) on += y >= h ? 1 : 0.6;
        else on += plant[(y | 0) * w + (x | 0)] ? 1 : 0;
      }
    return on / n;
  };
  for (const o of list) {
    let S = o.S;
    for (let k = 0; k < 4; k++) S = S.map((p, i) => (i && i < S.length - 1 ? p.map((v, n) => (S[i - 1][n] + 2 * v + S[i + 1][n]) / 4) : p));
    const run = [0];
    for (let i = 1; i < S.length; i++) run.push(run[i - 1] + Math.hypot(S[i][0] - S[i - 1][0], S[i][1] - S[i - 1][1]));
    const L = run.at(-1);
    const [a, b] = [S[0], S.at(-1)];
    const far = Math.min(S.length - 1, 6);
    const thick = (from) => S.slice(from, from + 5).reduce((s, p) => s + p[2], 0) / 5;
    const [p, q] = [thick(0), thick(Math.max(0, S.length - 5))];
    const score = (a[1] - b[1]) / L + 0.65 * (held(a, S[far]) - held(b, S.at(-1 - far))) + (0.75 * (p - q)) / (p + q + 1e-6); // 根在下面，扎在草木里，比梢粗
    const M = clamp(Math.round(L / (15 * U)) + 1, 4, 14);
    let i = 0;
    o.S = Array.from({ length: M }, (_, k) => {
      const t = (L * k) / (M - 1);
      while (i < S.length - 2 && run[i + 1] < t) i++;
      const f = clamp((t - run[i]) / (run[i + 1] - run[i] || 1));
      return S[i].map((v, n) => v + (S[i + 1][n] - v) * f);
    });
    if (score < 0) o.S.reverse();
    o.L = L;
    o.hw = S.reduce((s, c) => s + c[2], 0) / S.length;
  }
  return list;
}

/** 一朵花分成几瓣：从花心往外找勾线、找颜色断开的地方、找轮廓凹进去的地方，一刀刀切。返回每瓣一张中线，和每个像素是第几瓣（从 1 起） */
export function petals(V, mask, k, [cx, cy, r]) {
  const { w, h, U, lab } = V;
  const [A, B] = [180, 36];
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : (y | 0) * w + (x | 0));
  const inside = (x, y) => at(x, y) >= 0 && mask[at(x, y)] === k;
  // 每个方向上花长到多远
  const far = Float32Array.from({ length: A }, (_, a) => {
    const [ux, uy] = [Math.cos((a / A) * 2 * Math.PI), Math.sin((a / A) * 2 * Math.PI)];
    let last = 0;
    for (let d = 2; d < r * 2.2; d += 1.5) if (inside(cx + ux * d, cy + uy * d)) last = d;
    return last;
  });
  const R = Math.max(...far);
  const mark = new Float32Array(A * B); // 这里像不像两瓣的分界
  let sum = 0;
  let n = 0;
  for (let b = 0; b < B; b++)
    for (let a = 0; a < A; a++) {
      const [t, d] = [(a / A) * 2 * Math.PI, (0.12 + (0.88 * b) / (B - 1)) * R];
      const [ux, uy] = [Math.cos(t), Math.sin(t)];
      if (d > far[a]) {
        mark[b * A + a] = -1;
        continue;
      }
      const L = (s) => {
        const i = at(cx + ux * d - uy * s * U, cy + uy * d + ux * s * U);
        return i < 0 ? [0, 0, 0] : lab.map((C) => C[i]);
      };
      const [p, q, m, s, e] = [L(-2), L(2), L(0), L(-5), L(5)];
      const v = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) + 1.5 * Math.max(0, Math.min(s[0], e[0]) - m[0]);
      mark[b * A + a] = v;
      sum += v;
      n++;
    }
  const mean = sum / Math.max(1, n) || 1;
  const price = mark.map((v) => (v < 0 ? 0.25 : 1 / (0.25 + v / mean)));
  const least = Math.round((clamp(64 - r / U / 3.2, 26, 64) / 360) * A); // 花越大，瓣可以分得越细
  const cuts = [];
  const shut = new Float32Array(A * B);
  const wrap = (a) => (a + A) % A;
  while (cuts.length < 12) {
    const cost = new Float32Array(A * B);
    const from = new Int8Array(A * B);
    for (let a = 0; a < A; a++) cost[a] = price[a] + shut[a];
    for (let b = 1; b < B; b++)
      for (let a = 0; a < A; a++) {
        let best = 1e9;
        for (const s of [0, -1, 1]) {
          const c = cost[(b - 1) * A + wrap(a + s)] + (s ? 0.12 : 0);
          if (c < best) (best = c), (from[b * A + a] = s);
        }
        cost[b * A + a] = best + price[b * A + a] + shut[b * A + a];
      }
    let end = 0;
    for (let a = 1; a < A; a++) if (cost[(B - 1) * A + a] < cost[(B - 1) * A + end]) end = a;
    const top = cost[(B - 1) * A + end] / B;
    // 够不够清楚；已有的几刀之间还有没有太宽的
    const mids = cuts.map((c) => c[B >> 1]).sort((p, q) => p - q);
    const widest = mids.length ? Math.max(...mids.map((v, i) => (i ? v - mids[i - 1] : v - mids.at(-1) + A))) : A;
    if (top > 500 || (top > 0.78 && widest < (105 / 360) * A)) break;
    const cut = new Int16Array(B);
    for (let b = B - 1, a = end; b >= 0; b--) (cut[b] = a), (a = wrap(a + from[b * A + a]));
    cuts.push(cut);
    for (let b = 0; b < B; b++) for (let s = -least; s <= least; s++) shut[b * A + wrap(cut[b] + s)] = 1e4;
  }
  if (cuts.length < 2) return null;
  cuts.sort((p, q) => p[B >> 1] - q[B >> 1]);
  const part = new Map();
  const sums = cuts.map(() => [0, 0, 0, 0]);
  const box = [Math.max(0, Math.floor(cx - R - 1)), Math.max(0, Math.floor(cy - R - 1)), Math.min(w, Math.ceil(cx + R + 2)), Math.min(h, Math.ceil(cy + R + 2))];
  for (let y = box[1]; y < box[3]; y++)
    for (let x = box[0]; x < box[2]; x++) {
      if (mask[y * w + x] !== k) continue;
      const d = Math.hypot(x - cx, y - cy);
      const b = clamp(Math.round(((d / R - 0.12) / 0.88) * (B - 1)), 0, B - 1);
      const a = ((Math.atan2(y - cy, x - cx) / (2 * Math.PI) + 1) % 1) * A;
      let [best, near] = [0, 1e9];
      cuts.forEach((c, i) => {
        const g = (a - c[b] + 2 * A) % A; // 从哪一刀往后数最近
        if (g < near) [near, best] = [g, i];
      });
      part.set(y * w + x, best + 1);
      const s = sums[best];
      const f = (d / R) ** 2;
      (s[0] += (x - cx) * f), (s[1] += (y - cy) * f), (s[2] += f), s[3]++;
    }
  const list = sums.map(([x, y, f, n]) => {
    if (n < 60 * U * U) return null;
    const [dx, dy] = unit(x / f, y / f);
    return { dx, dy, n, y: y / f };
  });
  for (const [i, p] of part) {
    const o = list[p - 1];
    if (o) o.L = Math.max(o.L || 0, ((i % w) - cx) * o.dx + (((i / w) | 0) - cy) * o.dy);
  }
  return { part, list: list.map((o) => o && { S: Array.from({ length: 6 }, (_, i) => [cx + (o.dx * o.L * i) / 5, cy + (o.dy * o.L * i) / 5, 0]), L: o.L, hw: o.n / o.L / 2, y: o.y }) };
}
