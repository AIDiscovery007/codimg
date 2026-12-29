// 颗粒：认出「均匀的胶片颗粒和扫描线」→ 去掉它再描 → 量出它的统计规律 → 画的时候由 player.mjs 的 codimgGrain 按公式重新生成。
// 页面里只多存强弱、粗细这十几个数；不存像素，也不存和原图的差
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { player } from './render.mjs';
import * as T from './trace.mjs';

const B = 16; // 按 16×16 的小格统计
const knot = (v) => Math.sqrt(Math.max(0, v) / 255) * 8; // 亮度 → 0..8 的刻度，暗处分得细
const mid = (a) => (a.length ? a.sort((p, q) => p - q)[a.length >> 1] : 0);
const clip = (v, a, b) => Math.max(a, Math.min(b, v));

/** RGBA → 亮度和两个颜色差（红−绿、蓝−绿） */
function planes(px, n) {
  const [Y, U, V] = [0, 1, 2].map(() => new Float32Array(n));
  for (let i = 0; i < n; i++) {
    const [r, g, b] = [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]];
    Y[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    U[i] = r - g;
    V[i] = b - g;
  }
  return [Y, U, V];
}
/** 只留细碎的起伏：减去模糊过的自己 */
const rough = (a, w, h) => {
  const b = T.blur(a, w, h, 2.5);
  for (let i = 0; i < b.length; i++) b[i] = a[i] - b[i];
  return b;
};

/** 把 9 个结点里没量到的补上：中间的按两边插，两头的取最近的 */
function fill(list) {
  const known = list.map((v, i) => (v === null ? -1 : i)).filter((i) => i >= 0);
  if (!known.length) return list.map(() => 0);
  return list.map((v, i) => {
    if (v !== null) return v;
    const a = known.filter((k) => k < i).pop();
    const b = known.find((k) => k > i);
    if (a === undefined) return list[b];
    if (b === undefined) return list[a];
    return list[a] + ((list[b] - list[a]) * (i - a)) / (b - a);
  });
}

/**
 * 看这张图的颗粒是不是均匀地盖在整张画上。
 * even：有多少小格的起伏正好等于「这个亮度该有的颗粒」——胶片颗粒接近全部，布纹、毛发、压缩噪点只有一小半
 * level：颗粒的强弱（0..255 尺度的标准差）
 */
export function survey({ w: W, h: H, rgba }) {
  const Y = planes(rgba, W * H)[0];
  const R = rough(Y, W, H);
  const cells = [];
  const v = new Float32Array(B * B);
  for (let y0 = 0; y0 + B <= H; y0 += B)
    for (let x0 = 0; x0 + B <= W; x0 += B) {
      let m = 0;
      let s = 0;
      let k = 0;
      let solid = true;
      for (let y = y0; y < y0 + B; y++)
        for (let x = x0; x < x0 + B; x++) {
          const i = y * W + x;
          m += Y[i];
          s += R[i] * R[i];
          v[k++] = Math.abs(R[i]);
          if (rgba[i * 4 + 3] < 250) solid = false;
        }
      if (!solid) continue;
      v.sort();
      cells.push({ x0, y0, m: m / k, all: Math.sqrt(s / k), s: v[k >> 1] * 1.4826 });
    }
  const near = Array.from({ length: 9 }, () => []);
  for (const q of cells) near[Math.round(knot(q.m))].push(q.s);
  const amount = fill(near.map((a) => (a.length >= Math.max(8, cells.length * 0.01) ? a.sort((p, q) => p - q)[Math.floor(a.length * 0.3)] : null)));
  const tone = player.codimgTone({ amount });
  const flat = cells.filter((q) => {
    const s = tone[Math.round(q.m)];
    return q.s > s * 0.7 && q.s < s * 1.4 && q.all < q.s * 1.35;
  });
  return { W, H, flat, tone, even: flat.length / Math.max(1, cells.length), level: mid(flat.map((q) => q.all)) };
}
/** 值得按颗粒处理：均匀，而且强到描成图形以后放大会看见碎块 */
export const film = (s) => s.even >= 0.65 && s.level >= 2.5;

/** 大图只抽几条来量，够准了 */
function strips(W, H, whole) {
  const all = Math.ceil(H / 256);
  const n = whole ? all : Math.min(all, Math.max(1, Math.floor(2.5e6 / (W * 256))));
  return Array.from({ length: n }, (_, i) => Math.floor((i * all) / n) * 256).map((y) => [y, Math.min(H, y + 256)]);
}
/**
 * 量颗粒：只看平坦的小格。take(y0, y1) 给出那几行的 RGBA。原图和结果用同一把尺子
 * amount、lines：各亮度下颗粒（连同扫描线）和扫描线的强弱；rx、ry：和右边、下边的像素有多像（颗粒粗细）；
 * color：红绿蓝各自独立的部分；line：每一行的扫描线，gain：它在各亮度下乘多少；share：扫描线占多少
 */
function gauge(take, s) {
  const { W, H, flat, tone } = s;
  const near = Array.from({ length: 9 }, () => []);
  const every = [];
  const sum = new Float64Array(H * 2);
  const num = new Float64Array(H * 2);
  const rows = Array.from({ length: 9 }, () => new Float32Array(H)); // 每个亮度结点、每一行的合计，用来算扫描线在这个亮度下多强
  const cols = Array.from({ length: 9 }, () => new Uint32Array(H));
  let [vv, vx, vy, vc, total, count] = [0, 0, 0, 0, 0, 0];
  for (const [ya, yb] of strips(W, H, s.whole)) {
    const h = yb - ya;
    const [R, U, V] = planes(take(ya, yb), W * h).map((a) => rough(a, W, h));
    for (const q of flat) {
      if (q.y0 < ya || q.y0 + B > yb) continue;
      const g = (q.x0 >> 5) & 1; // 左右交错分成两组
      const a = 1 / Math.max(0.3, tone[Math.round(q.m)]);
      const k = Math.round(knot(q.m));
      let e = 0;
      for (let y = 0; y < B; y++) {
        let row = 0;
        for (let x = 0; x < B; x++) {
          const i = (q.y0 - ya + y) * W + q.x0 + x;
          const r = R[i];
          row += r;
          e += r * r;
          if (x < B - 1 && y < B - 1) {
            vv += r * r;
            vx += r * R[i + 1];
            vy += r * R[i + W];
          }
          vc += (U[i] * U[i] + V[i] * V[i]) / 2;
        }
        sum[(q.y0 + y) * 2 + g] += row * a;
        num[(q.y0 + y) * 2 + g] += B;
        rows[k][q.y0 + y] += row;
        cols[k][q.y0 + y] += B;
      }
      total += e * a * a;
      count += B * B;
      const d = Math.sqrt(e / (B * B));
      near[k].push(d);
      every.push(d);
    }
  }
  total /= Math.max(1, count);
  // 两组里都有的起伏才是横贯画面的扫描线；靠不住的行（平坦处太少）往 0 收
  let both = 0;
  let weight = 0;
  for (let y = 0; y < H; y++) {
    const [p, q] = [num[y * 2], num[y * 2 + 1]];
    const w = Math.min(p, q);
    if (w < 48) continue;
    both += (w * sum[y * 2] * sum[y * 2 + 1]) / (p * q);
    weight += w;
  }
  const power = weight ? Math.max(0, both / weight) : 0;
  const line = new Float32Array(H).map((_, y) => {
    const n = num[y * 2] + num[y * 2 + 1];
    return n ? (((sum[y * 2] + sum[y * 2 + 1]) / n) * power) / (power + (2 * total) / n) : 0;
  });
  const gain = near.map((a, k) => {
    if (a.length < 6) return null;
    let [p, q] = [0, 0];
    for (let y = 0; y < H; y++) {
      p += rows[k][y] * line[y];
      q += cols[k][y] * line[y] * line[y];
    }
    return Math.max(0, p / Math.max(1e-9, q));
  });
  const all = every.reduce((a, d) => a + d * d, 0) / Math.max(1, every.length);
  return {
    amount: near.map((a) => (a.length >= 6 ? mid(a) : null)),
    lines: gain.map((v) => (v === null ? null : v * Math.sqrt(power))),
    gain,
    line,
    share: power / Math.max(1e-6, total),
    level: mid(every),
    rx: vx / vv,
    ry: vy / vv,
    color: clip(vc / Math.max(1, count) / Math.max(0.1, all) / 2, 0, 1),
  };
}
/** 扫描线隔几行一条、有多整齐：看它和自己错开若干行后还像不像 */
function rhythm(line) {
  const far = Math.min(90, line.length >> 2);
  const like = Array.from({ length: far + 1 }, (_, l) => {
    let s = 0;
    for (let i = 0; i + l < line.length; i++) s += line[i] * line[i + l];
    return s / (line.length - l);
  });
  const norm = like[0] || 1;
  let best = [0, 0];
  const fit = (every, from, to) => {
    let s = 0;
    let n = 0;
    for (let l = Math.max(1, Math.round(from)); l <= Math.min(far, to); l++) {
      s += 2 * (like[l] / norm) * Math.cos((2 * Math.PI * l) / every);
      n++;
    }
    return n ? s / n : 0;
  };
  for (let f = 1 / 16; f <= 0.5; f += 0.0005) {
    const s = fit(1 / f, 2, Math.min(far, 8 / f));
    if (s > best[0]) best = [s, 1 / f];
  }
  const every = best[1];
  const near = every ? fit(every, every * 0.5, every * 2.5) : 0;
  if (near < 0.15) return { every: 4, even: 8, beat: 0 };
  // 整齐程度掉到一半的地方 → 每一段有多长
  let half = far;
  for (let l = every * 2; l + every <= far; l += every)
    if (fit(every, l - every / 2, l + every / 2) < near / 2) {
      half = l;
      break;
    }
  const last = fit(every, far - every * 2, far) / near;
  return {
    every: +every.toFixed(2),
    even: half < far ? Math.round(half / 0.93) : last > 0.8 ? 1e4 : Math.round(far / (1 - last) / 1.5),
    beat: +Math.min(1, near).toFixed(2),
  };
}

/**
 * 去颗粒，分四步：减去横贯画面的扫描线；一个像素换成周围「长得一样」的地方的平均；到频域里把多抹掉的细节找回来；最后沿线条方向找回发丝。
 * 颜色差里几乎没有颗粒，用来认边界最准
 */
export async function clean(im, s) {
  const { w: W, h: H, rgba } = im;
  const n = W * H;
  const take = (a, b) => rgba.subarray(a * W * 4, b * W * 4);
  const seen = gauge(take, s);
  const lines = seen.share > 0.012;
  // 大图只抽了几条来量，没量到的行没有扫描线的数，就整张再量一遍
  const { line, gain } = lines && strips(W, H).length * 256 < H ? gauge(take, { ...s, whole: true }) : seen;
  const [Y, U, V] = planes(rgba, n);
  const wide = T.blur(Y, W, H, 2.5);
  const tone = s.tone.map((v) => Math.max(0.6, v));
  const at = (i) => Math.min(255, wide[i]) | 0;
  const px = shared(n * 3); // 亮度、两个颜色差
  const beam = player.codimgTone({ amount: fill(gain) });
  for (let i = 0; i < n; i++) {
    px[i] = Y[i] - (lines ? line[(i / W) | 0] * beam[at(i)] : 0);
    px[n + i] = U[i];
    px[n * 2 + i] = V[i];
  }
  const guide = shared(n * 3);
  const soft = [0, 1, 2].map((c) => T.blur(px.slice(n * c, n * (c + 1)), W, H, 0.7));
  const tint = Math.sqrt(seen.color * 2); // 颜色颗粒相对亮度颗粒有多强
  for (let i = 0; i < n; i++) {
    const a = tone[at(i)];
    const c = Math.max(3, a * tint);
    guide[i * 3] = soft[0][i] / a;
    guide[i * 3 + 1] = soft[1][i] / c;
    guide[i * 3 + 2] = soft[2][i] / c;
  }
  // 同一片颜色里，两处之间本来就差多少：拿平坦处隔开 5 像素的差来定标
  let noise = 0;
  let m = 0;
  for (const q of s.flat)
    for (let y = q.y0; y < q.y0 + B; y += 3)
      for (let x = q.x0; x < q.x0 + B - 5; x += 3) {
        const i = (y * W + x) * 3;
        for (let c = 0; c < 3; c++) noise += (guide[i + c] - guide[i + 15 + c]) ** 2;
        m++;
      }
  noise = m ? noise / m : 1;
  const first = shared(n * 3);
  await crew(average, { px, guide, out: first, noise }, W, H);
  // 颗粒的频谱：平坦处被抹掉的东西，按 8×8 的频率分开记
  const some = s.flat.filter((_, i) => i % Math.ceil(s.flat.length / 4000) === 0);
  const power = [0, 1, 2].map(() => new Float64Array(64));
  const [a, f] = [new Float32Array(64), new Float32Array(64)];
  for (const q of some)
    for (const o of [0, 8, 8 * W, 8 * W + 8])
      for (let c = 0; c < 3; c++) {
        for (let i = 0; i < 64; i++) {
          const j = n * c + q.y0 * W + q.x0 + o + (i >> 3) * W + (i & 7);
          a[i] = (px[j] - first[j]) / tone[Math.round(q.m)];
        }
        dct(a, f);
        for (let i = 0; i < 64; i++) power[c][i] += f[i] * f[i];
      }
  for (const p of power) for (let i = 0; i < 64; i++) p[i] /= Math.max(1, some.length * 4);
  const second = shared(n * 3);
  await crew(recover, { px, first, out: second, power, tone }, W, H);
  // 每个方向上，光是颗粒连起来能有多强
  const spread = WAYS.map((way) => {
    let v = 0;
    let k = 0;
    for (const q of some)
      for (let y = q.y0 + 1; y < q.y0 + B; y += 5)
        for (let x = q.x0 + 1; x < q.x0 + B; x += 5) {
          if (x < REACH || y < REACH || x >= W - REACH || y >= H - REACH) continue;
          let e = 0;
          for (const [dx, dy, w] of way) {
            const j = (y + dy) * W + x + dx;
            e += (px[j] - second[j]) * w;
          }
          v += (e / tone[Math.round(q.m)]) ** 2;
          k++;
        }
    return Math.sqrt(v / Math.max(1, k)) || 1;
  });
  const out = shared(n);
  await crew(strands, { px, second, out, spread, tone }, W, H);
  // 有的亮度没有够大的平坦处（比如一小块高光），就看那里被抹掉了多少，和量得准的亮度比出来
  const off = Array.from({ length: 9 }, () => []);
  for (let i = 0; i < n; i += 2) off[Math.round(knot(Math.min(255, out[i])))].push(Math.abs(px[i] - out[i]));
  const lost = off.map((a) => (a.length > 50 ? mid(a) : 0));
  const ratio = mid(seen.amount.map((v, k) => (v && lost[k] ? v / lost[k] : 0)).filter(Boolean));
  seen.amount = seen.amount.map((v, k) => v ?? (lost[k] ? lost[k] * ratio : null));
  const done = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const [u, v] = [second[n + i], second[n * 2 + i]];
    const g = out[i] - 0.299 * u - 0.114 * v;
    done[i * 4] = g + u;
    done[i * 4 + 1] = g;
    done[i * 4 + 2] = g + v;
    done[i * 4 + 3] = rgba[i * 4 + 3];
  }
  return { im: { w: W, h: H, rgba: done }, seen, lines: lines ? rhythm(line) : null };
}

/**
 * 颗粒的参数：在描好的画上生成 → 用量原图的同一把尺子量 → 差多少改多少，来回几次。
 * base：描好的画，1 倍、不带颗粒的 RGBA
 */
export function fit({ w: W }, s, { seen, lines }, base) {
  const g = {
    amount: fill(seen.amount),
    size: [1, 1],
    color: seen.color,
    ...(lines ? { lines: { amount: fill(seen.lines), ...lines } } : {}),
  };
  const most = g.amount.map((v) => v * 2.5);
  const measured = () =>
    gauge((a, b) => {
      const px = new Uint8ClampedArray(base.subarray(a * W * 4, b * W * 4));
      player.codimgFilm(g, px, 1, 0, 0, W, a, b);
      return px;
    }, s);
  const nudge = (now, want, got) => {
    const by = fill(want.map((v, k) => (v === null || !got[k] ? null : clip(v / got[k], 0.5, 2))));
    return now.map((v, k) => Math.min(most[k], v * by[k]));
  };
  let got = measured();
  for (let i = 0; i < 6; i++) {
    g.amount = nudge(g.amount, seen.amount, got.amount);
    if (lines) g.lines.amount = nudge(g.lines.amount, seen.lines, got.lines);
    g.size = [seen.rx - got.rx, seen.ry - got.ry].map((d, k) => clip(g.size[k] * Math.exp(1.5 * d), 0.4, 8));
    g.color = clip(g.color * clip(seen.color / Math.max(1e-3, got.color), 0.5, 2), 0, 1);
    got = measured();
  }
  const r = (v, d) => +v.toFixed(d);
  g.amount = g.amount.map((v) => r(v, 1));
  g.size = g.size.map((v) => r(v, 2));
  g.color = g.color > 0.02 ? r(g.color, 2) : 0;
  if (lines) g.lines.amount = g.lines.amount.map((v) => r(v, 1));
  return { grain: g, seen, got };
}

const shared = (n) => new Float32Array(new SharedArrayBuffer(n * 4));
/** 分条带给几个线程一起算 */
function crew(step, task, W, H) {
  const jobs = Math.min(8, Math.max(1, os.cpus().length - 1), Math.ceil((W * H) / 1.5e5));
  const cut = (i) => Math.round((H * i) / jobs);
  const one = (i) =>
    new Promise((ok, no) => {
      const t = new Worker(fileURLToPath(import.meta.url), { workerData: { codimgClean: step.name, ...task, W, H, y0: cut(i), y1: cut(i + 1) } });
      t.on('message', ok);
      t.on('error', no);
    });
  return Promise.all(Array.from({ length: jobs }, (_, i) => one(i)));
}

/** 第一步：一个像素换成附近长得一样的小块的平均 */
function average({ px, guide, out, noise, W, H, y0, y1 }) {
  const reach = 9;
  const n = W * H;
  const P = 2; // 比较 5×5 的小块
  const top = Math.max(0, y0 - reach - P);
  const bot = Math.min(H, y1 + reach + P);
  const rowsN = bot - top;
  const sum = new Float32Array(W * rowsN * 3);
  const wsum = new Float32Array(W * rowsN);
  const D = new Float32Array(W * rowsN);
  const E = new Float32Array(W * rowsN);
  const drop = new Float32Array(1024).map((_, i) => Math.exp(-Math.max(0, i / 128 - 0.85) / 0.12)); // 差得和颗粒一样多 → 1；多出来的越多越不算
  wsum.fill(1);
  for (let i = 0; i < W * rowsN; i++) for (let c = 0; c < 3; c++) sum[i * 3 + c] = px[n * c + top * W + i];
  const area = 1 / (2 * P + 1) ** 2 / noise;
  for (let dy = 0; dy <= reach; dy++)
    for (let dx = dy ? -reach : 1; dx <= reach; dx++) {
      const x0 = Math.max(0, -dx);
      const x1 = Math.min(W, W - dx);
      const end = rowsN - dy;
      const jump = dy * W + dx;
      for (let y = 0; y < end; y++) {
        let i = (top + y) * W + x0;
        let o = y * W + x0;
        for (let x = x0; x < x1; x++, i++, o++) {
          const a = i * 3;
          const b = (i + jump) * 3;
          const u = guide[a] - guide[b];
          const v = guide[a + 1] - guide[b + 1];
          const w = guide[a + 2] - guide[b + 2];
          D[o] = u * u + v * v + w * w;
        }
        // 横向滑动求和
        let s = 0;
        const r0 = y * W;
        for (let j = -P; j <= P; j++) s += D[r0 + Math.min(x1 - 1, Math.max(x0, x0 + j))];
        for (let x = x0; x < x1; x++) {
          E[r0 + x] = s;
          s += D[r0 + Math.min(x1 - 1, x + P + 1)] - D[r0 + Math.max(x0, x - P)];
        }
      }
      for (let x = x0; x < x1; x++) {
        let s = 0;
        for (let j = -P; j <= P; j++) s += E[Math.min(end - 1, Math.max(0, j)) * W + x];
        for (let y = 0; y < end; y++) {
          D[y * W + x] = s;
          s += E[Math.min(end - 1, y + P + 1) * W + x] - E[Math.max(0, y - P) * W + x];
        }
      }
      for (let y = 0; y < end; y++)
        for (let x = x0; x < x1; x++) {
          const o = y * W + x;
          const e = D[o] * area * 128;
          if (e > 1023) continue;
          const w = drop[e | 0];
          if (w < 1e-3) continue;
          const q = o + jump;
          const a = top * W + o;
          const b = top * W + q;
          wsum[o] += w;
          wsum[q] += w;
          for (let c = 0; c < 3; c++) {
            sum[o * 3 + c] += px[n * c + b] * w;
            sum[q * 3 + c] += px[n * c + a] * w;
          }
        }
    }
  for (let i = (y0 - top) * W; i < (y1 - top) * W; i++) for (let c = 0; c < 3; c++) out[n * c + top * W + i] = sum[i * 3 + c] / wsum[i];
}

const COS = Float32Array.from({ length: 64 }, (_, i) => Math.sqrt((i >> 3 ? 2 : 1) / 8) * Math.cos(((2 * (i & 7) + 1) * (i >> 3) * Math.PI) / 16));
const TMP = new Float32Array(64);
/** 8×8 余弦变换；back 是反过来 */
function dct(a, o, back = false) {
  for (let y = 0; y < 8; y++)
    for (let u = 0; u < 8; u++) {
      let s = 0;
      for (let x = 0; x < 8; x++) s += a[y * 8 + x] * (back ? COS[x * 8 + u] : COS[u * 8 + x]);
      TMP[y * 8 + u] = s;
    }
  for (let u = 0; u < 8; u++)
    for (let v = 0; v < 8; v++) {
      let s = 0;
      for (let y = 0; y < 8; y++) s += TMP[y * 8 + u] * (back ? COS[y * 8 + v] : COS[v * 8 + y]);
      o[v * 8 + u] = s;
    }
}
/** 第二步：第一步抹掉的东西里，明显强过颗粒的频率是细节，加回去。整块都像颗粒的地方门槛高，有细节的地方门槛低 */
function recover({ px, first, out, power, tone, W, H, y0, y1 }) {
  const n = W * H;
  const top = Math.max(0, y0 - 7);
  const bot = Math.min(H, y1 + 7);
  const acc = new Float32Array(W * (bot - top) * 3);
  const sum = new Float32Array(W * (bot - top));
  const [a, f, o] = [0, 1, 2].map(() => new Float32Array(64));
  const win = Float32Array.from({ length: 64 }, (_, i) => Math.sin((((i & 7) + 0.5) * Math.PI) / 8) * Math.sin((((i >> 3) + 0.5) * Math.PI) / 8));
  // 每隔 2 像素取一块，最后一块贴边
  const spots = (from, to, size) => {
    const v = [];
    for (let i = 0; i < size - 8; i += 2) if (i + 8 > from && i < to) v.push(i);
    if (size > from && size - 8 < to) v.push(size - 8);
    return v;
  };
  const xs = spots(0, W, W);
  for (const y of spots(y0, y1, H))
    for (const x of xs) {
      let m = 0;
      for (let i = 0; i < 64; i++) m += first[(y + (i >> 3)) * W + x + (i & 7)];
      const s = tone[clip(m / 64, 0, 255) | 0] ** 2;
      for (let c = 0; c < 3; c++) {
        for (let i = 0; i < 64; i++) {
          const j = n * c + (y + (i >> 3)) * W + x + (i & 7);
          a[i] = px[j] - first[j];
        }
        dct(a, f);
        let r = 0;
        for (let i = 1; i < 64; i++) r += (f[i] * f[i]) / (power[c][i] * s + 1e-3);
        const gate = clip(14 - (r / 63 - 1.1) * 20, 2, 14) * s;
        for (let i = 0; i < 64; i++) {
          const e = f[i] * f[i];
          const g = gate * power[c][i] + 1e-3;
          f[i] *= e > g ? 1 - g / e : 0;
        }
        dct(f, o, true);
        for (let i = 0; i < 64; i++) {
          const j = (y + (i >> 3)) * W + x + (i & 7);
          const yy = y + (i >> 3) - top;
          if (yy < 0 || yy >= bot - top) continue;
          acc[(yy * W + x + (i & 7)) * 3 + c] += (o[i] + first[n * c + j]) * win[i];
          if (!c) sum[yy * W + x + (i & 7)] += win[i];
        }
      }
    }
  for (let i = (y0 - top) * W; i < (y1 - top) * W; i++) for (let c = 0; c < 3; c++) out[n * c + top * W + i] = acc[i * 3 + c] / sum[i];
}
// 16 个方向，每个方向前后各 11 像素，越远越轻
const REACH = 11;
const WAYS = Array.from({ length: 16 }, (_, t) =>
  Array.from({ length: 2 * REACH + 1 }, (_, i) => i - REACH).map((k) => [
    Math.round(k * Math.cos((t * Math.PI) / 16)),
    Math.round(k * Math.sin((t * Math.PI) / 16)),
    1 - Math.abs(k) / (REACH + 1),
  ]),
);
/** 第三步：发丝。单看一个像素，它和颗粒差不多强；可颗粒连不成线，沿某个方向连起来明显强过颗粒的（3.6 倍起，4.6 倍全加）就是线，加回去 */
function strands({ px, second, out, spread, tone, W, H, y0, y1 }) {
  const best = new Float32Array(W);
  const add = new Float32Array(W);
  const S = new Float32Array(W);
  const mass = REACH + 1;
  for (let y = y0; y < y1; y++) {
    best.fill(0);
    WAYS.forEach((way, t) => {
      S.fill(0);
      for (const [dx, dy, w] of way) {
        if (y + dy < 0 || y + dy >= H) continue;
        const r = (y + dy) * W + dx;
        for (let x = Math.max(0, -dx), end = Math.min(W, W - dx); x < end; x++) S[x] += (px[r + x] - second[r + x]) * w;
      }
      for (let x = 0; x < W; x++) {
        const z = Math.abs(S[x]) / (spread[t] * tone[clip(second[y * W + x], 0, 255) | 0]);
        if (z > best[x]) {
          best[x] = z;
          add[x] = S[x] / mass;
        }
      }
    });
    for (let x = 0; x < W; x++) out[y * W + x] = second[y * W + x] + add[x] * clip(best[x] - 3.6, 0, 1);
  }
}
if (!isMainThread && workerData?.codimgClean) {
  ({ average, recover, strands })[workerData.codimgClean](workerData);
  parentPort.postMessage(1);
}
