// 把挖空的地方补上：在画的其他地方找最像的小块，一层一层从粗到细拼过去（PatchMatch + 多尺度投票）。
// 平涂的地面补出来还是平涂，木纹、砖缝会顺着接过去；补出来的是像素，之后再描成矢量

const R = 3; // 小块半径，7×7

/** 缩小一半：只平均没挖掉的像素，全挖掉的格子才算洞。out 是不归这次管的像素：不抄它，也不补它 */
function half({ w, h, rgb, grit, most, hole, out }) {
  const [W, H] = [(w + 1) >> 1, (h + 1) >> 1];
  const o = { w: W, h: H, rgb: new Float32Array(W * H * 3), grit: new Float32Array(W * H * 2), most: new Float32Array(W * H), hole: new Uint8Array(W * H), out: out && new Uint8Array(W * H) };
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let n = 0;
      let need = 0;
      const s = [0, 0, 0];
      const g = [0, 0];
      for (let v = 0; v < 2; v++)
        for (let u = 0; u < 2; u++) {
          const i = Math.min(h - 1, y * 2 + v) * w + Math.min(w - 1, x * 2 + u);
          if (hole[i]) need = 1;
          if (hole[i] || out?.[i]) continue;
          n++;
          for (let c = 0; c < 3; c++) s[c] += rgb[i * 3 + c];
          for (let c = 0; c < 2; c++) g[c] += grit[i * 2 + c];
        }
      const i = y * W + x;
      o.most[i] = most[y * 2 * w + x * 2];
      if (n < 2) o.out && !need ? (o.out[i] = 1) : (o.hole[i] = 1);
      if (n) for (let c = 0; c < 3; c++) o.rgb[i * 3 + c] = s[c] / n;
      if (n) for (let c = 0; c < 2; c++) o.grit[i * 2 + c] = g[c] / n;
    }
  return o;
}

/** 每个像素周围有多粗糙（横竖两个方向亮度变化的平均）。缩小以后纹理会糊掉，靠它还认得出哪里是木纹哪里是平涂 */
function rough({ w, h, rgb, hole, out }) {
  const r = 4;
  const sum = [0, 1, 2].map(() => new Float64Array((w + 1) * (h + 1)));
  const lum = (i) => rgb[i * 3] * 0.3 + rgb[i * 3 + 1] * 0.59 + rgb[i * 3 + 2] * 0.11;
  const bad = (i) => hole[i] || out?.[i];
  for (let y = 0; y < h; y++) {
    const row = [0, 0, 0];
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (x < w - 1 && y < h - 1 && !bad(i) && !bad(i + 1) && !bad(i + w)) {
        row[0] += Math.min(40, Math.abs(lum(i + 1) - lum(i)));
        row[1] += Math.min(40, Math.abs(lum(i + w) - lum(i)));
        row[2]++;
      }
      for (let c = 0; c < 3; c++) sum[c][(y + 1) * (w + 1) + x + 1] = sum[c][y * (w + 1) + x + 1] + row[c];
    }
  }
  const o = new Float32Array(w * h * 2);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [a, b, c, d] = [Math.max(0, x - r), Math.max(0, y - r), Math.min(w, x + r + 1), Math.min(h, y + r + 1)];
      const at = (t) => t[d * (w + 1) + c] - t[b * (w + 1) + c] - t[d * (w + 1) + a] + t[b * (w + 1) + a];
      const n = at(sum[2]);
      if (n) for (let k = 0; k < 2; k++) o[(y * w + x) * 2 + k] = at(sum[k]) / n;
    }
  return o;
}

/** 离洞边多少像素（洞外是 0） */
function depth(hole, w, h) {
  const d = Float32Array.from(hole, (v) => (v ? 1e6 : 0));
  const pull = (i, j, c) => {
    if (d[j] + c < d[i]) d[i] = d[j] + c;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (x) pull(i, i - 1, 1);
      if (y) pull(i, i - w, 1);
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (x < w - 1) pull(i, i + 1, 1);
      if (y < h - 1) pull(i, i + w, 1);
    }
  return d;
}

/**
 * 每个洞准许抄多花的小块。四周平平的洞（空地上站着的人）只抄平的地方，不然远处的人会跑到空地上来；
 * 四周本来就花的（画框、家具）不限。返回每个像素的上限，洞外的跟着最近的洞走
 */
function calm(hole, out, grit, w, h) {
  const N = w * h;
  const zone = new Int32Array(N).fill(-1);
  const line = new Int32Array(N);
  let end = 0;
  let zones = 0;
  const flood = (i, only) => {
    const [x, y] = [i % w, (i / w) | 0];
    for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++)
      for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) {
        const j = v * w + u;
        if (zone[j] < 0 && (!only || hole[j])) (zone[j] = zone[i]), (line[end++] = j);
      }
  };
  for (let i = 0, at = 0; i < N; i++)
    if (hole[i] && zone[i] < 0) {
      zone[i] = zones++;
      for (line[end++] = i; at < end; at++) flood(line[at], true);
    }
  const rim = Array.from({ length: zones }, () => []);
  const ring = new Uint8Array(N);
  for (let at = 0; at < end; at++) {
    const i = line[at];
    if (ring[i] > 1 && ring[i] < 7 && !out?.[i]) rim[zone[i]].push(grit[i * 2] + grit[i * 2 + 1]);
    const was = end;
    flood(i);
    for (let k = was; k < end; k++) ring[line[k]] = Math.min(9, ring[i] + 1);
  }
  const most = rim.map((r) => {
    r.sort((a, b) => a - b);
    return (r[r.length >> 1] ?? 9) < 1 ? Math.max(1.5, r[Math.floor(r.length * 0.75)]) : 1e9;
  });
  return Float32Array.from(zone, (z) => most[z]);
}

/** 最粗的一层先抹平：从洞边往里一圈一圈取平均 */
function smooth(im, d) {
  const { w, h, rgb, grit } = im;
  const order = [];
  for (let i = 0; i < w * h; i++) if (im.hole[i]) order.push(i);
  order.sort((a, b) => d[a] - d[b]);
  const done = Uint8Array.from(im.hole, (v, i) => (v || im.out?.[i] ? 0 : 1));
  for (const i of order) {
    let n = 0;
    const s = [0, 0, 0];
    const g = [0, 0];
    const [x, y] = [i % w, (i / w) | 0];
    for (let v = -2; v <= 2; v++)
      for (let u = -2; u <= 2; u++) {
        const [X, Y] = [x + u, y + v];
        if (X < 0 || Y < 0 || X >= w || Y >= h || !done[Y * w + X]) continue;
        const k = 1 / (1 + u * u + v * v);
        n += k;
        for (let c = 0; c < 3; c++) s[c] += rgb[(Y * w + X) * 3 + c] * k;
        for (let c = 0; c < 2; c++) g[c] += grit[(Y * w + X) * 2 + c] * k;
      }
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = n ? s[c] / n : 128;
    for (let c = 0; c < 2; c++) grit[i * 2 + c] = n ? g[c] / n : 0;
    done[i] = 1;
  }
}

function solve(im, from, rand, rounds, near, care) {
  const { w, h, rgb, grit, hole, out } = im;
  const N = w * h;
  const d = depth(hole, w, h);
  // 能抄的小块：整块都在洞外、画内
  const ok = new Uint8Array(N);
  const sum = new Int32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) for (let x = 0, s = 0; x < w; x++) sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + (s += hole[y * w + x] || out?.[y * w + x] || 0);
  const src = [];
  for (let y = R; y < h - R; y++)
    for (let x = R; x < w - R; x++) {
      const [a, b, c, e] = [(y - R) * (w + 1) + x - R, (y - R) * (w + 1) + x + R + 1, (y + R + 1) * (w + 1) + x - R, (y + R + 1) * (w + 1) + x + R + 1];
      if (sum[e] - sum[b] - sum[c] + sum[a] === 0) (ok[y * w + x] = 1), src.push(y * w + x);
    }
  if (src.length < 20) return null;
  const busy = Float32Array.from({ length: N }, (_, i) => grit[i * 2] + grit[i * 2 + 1]);
  const sorted = Float32Array.from(src, (i) => busy[i]).sort();
  const least = sorted[Math.min(200, sorted.length - 1)]; // 平的地方太少，就放宽到有得挑为止
  const fits = (i, j) => ok[j] && busy[j] <= Math.max(least, im.most[i]);
  // 要补的小块：碰到洞的
  const goal = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let touch = 0;
      for (let v = -R; v <= R && !touch; v += R) for (let u = -R; u <= R; u += R) if (x + u >= 0 && y + v >= 0 && x + u < w && y + v < h && d[(y + v) * w + x + u] > 0) touch = 1;
      if ((touch || d[y * w + x] > 0) && !out?.[y * w + x]) goal.push(y * w + x);
    }
  const map = new Int32Array(N).fill(-1);
  const cost = new Float32Array(N).fill(1e12);
  const trust = Float32Array.from(d, (v, i) => (out?.[i] ? 0 : v ? Math.max(0.12, 0.72 ** v) : 1));
  // 只从附近抄：离洞越深，准许走得越远。不然地上会冒出别处的花纹
  const reach = (i) => near + d[i] * 2.5;
  const dist = (a, b, most) => {
    const [ax, ay] = [a % w, (a / w) | 0];
    let s = 0;
    let k = 0;
    for (let v = -R; v <= R; v++) {
      const y = ay + v;
      if (y < 0 || y >= h) continue;
      for (let u = -R; u <= R; u++) {
        const x = ax + u;
        if (x < 0 || x >= w) continue;
        const i = y * w + x;
        const j = b + v * w + u;
        const t = trust[i];
        const p = rgb[i * 3] - rgb[j * 3];
        const q = rgb[i * 3 + 1] - rgb[j * 3 + 1];
        const r = rgb[i * 3 + 2] - rgb[j * 3 + 2];
        const e = grit[i * 2] - grit[j * 2];
        const f = grit[i * 2 + 1] - grit[j * 2 + 1];
        s += t * (p * p + q * q + r * r + care * (e * e + f * f));
        k += t;
      }
      if (s > most * 49) return 1e12;
    }
    return k ? s / k : 1e12;
  };
  const pick = (i) => {
    const [x, y, r] = [i % w, (i / w) | 0, reach(i)];
    for (let t = 0; t < 12; t++) {
      const [X, Y] = [x + Math.round((rand() * 2 - 1) * r), y + Math.round((rand() * 2 - 1) * r)];
      if (X >= 0 && Y >= 0 && X < w && Y < h && fits(i, Y * w + X)) return Y * w + X;
    }
    let j = src[0];
    for (let t = 0; t < 40; t++) if (fits(i, (j = src[(rand() * src.length) | 0]))) break;
    return j;
  };
  for (const i of goal) {
    let j = -1;
    if (from) {
      const f = from.map[Math.min(from.h - 1, ((i / w) | 0) >> 1) * from.w + Math.min(from.w - 1, (i % w) >> 1)];
      if (f >= 0) {
        const [x, y] = [(f % from.w) * 2 + ((i % w) & 1), ((f / from.w) | 0) * 2 + (((i / w) | 0) & 1)];
        if (x < w && y < h && fits(i, y * w + x)) j = y * w + x;
      }
    }
    map[i] = j < 0 ? pick(i) : j;
  }
  const back = goal.slice().reverse();
  const want = new Uint8Array(N);
  for (const i of goal) want[i] = 1;
  for (let round = 0; round < rounds; round++) {
    for (const i of goal) cost[i] = dist(i, map[i], 1e9);
    for (let pass = 0; pass < 2; pass++) {
      const s = pass ? -1 : 1;
      for (const i of pass ? back : goal) {
        const x = i % w;
        const y = (i / w) | 0;
        const far = reach(i);
        const test = (j) => {
          if (j < 0 || j >= N || !fits(i, j) || j === map[i] || Math.abs((j % w) - x) > far || Math.abs(((j / w) | 0) - y) > far) return;
          const c = dist(i, j, cost[i]);
          if (c < cost[i]) (cost[i] = c), (map[i] = j);
        };
        const l = i - s;
        if (l >= 0 && l < N && Math.abs((l % w) - x) === 1 && want[l]) test(map[l] + s);
        const t = i - s * w;
        if (t >= 0 && t < N && want[t]) test(map[t] + s * w);
        // 在现在的位置附近找，再去远处碰碰运气
        for (let r = Math.min(Math.max(w, h), far); r >= 1; r /= 2) {
          const X = (map[i] % w) + Math.round((rand() * 2 - 1) * r);
          const Y = ((map[i] / w) | 0) + Math.round((rand() * 2 - 1) * r);
          if (X >= 0 && Y >= 0 && X < w && Y < h) test(Y * w + X);
        }
      }
    }
    // 投票：盖着同一个像素的小块一起决定它的颜色。最后一轮只听最像的那块，才不糊
    const last = round === rounds - 1;
    const costs = goal.map((i) => cost[i]).sort((a, b) => a - b);
    const sigma = Math.max(4, costs[(costs.length * 0.75) | 0]) * 2;
    const next = new Float32Array(N * 3);
    const feel = new Float32Array(N * 2);
    const mass = new Float32Array(N);
    for (const i of goal) {
      const [x, y] = [i % w, (i / w) | 0];
      const j = map[i];
      const e = Math.exp(-cost[i] / sigma) * (0.3 + trust[i]) + 1e-6;
      for (let v = -R; v <= R; v++)
        for (let u = -R; u <= R; u++) {
          const [X, Y] = [x + u, y + v];
          if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
          const q = Y * w + X;
          if (!hole[q]) continue;
          const p = (j + v * w + u) * 3;
          const k = e * (last ? Math.exp(-(u * u + v * v) * 1.2) : 1 / (1 + 0.15 * (u * u + v * v)));
          mass[q] += k;
          for (let c = 0; c < 3; c++) next[q * 3 + c] += rgb[p + c] * k;
          for (let c = 0; c < 2; c++) feel[q * 2 + c] += grit[(j + v * w + u) * 2 + c] * k;
        }
    }
    let move = 0;
    let count = 0;
    for (let q = 0; q < N; q++)
      if (hole[q] && mass[q]) {
        count++;
        for (let c = 0; c < 3; c++) {
          const v = next[q * 3 + c] / mass[q];
          move += Math.abs(v - rgb[q * 3 + c]);
          rgb[q * 3 + c] = v;
        }
        for (let c = 0; c < 2; c++) grit[q * 2 + c] = feel[q * 2 + c] / mass[q];
      }
    if (!last && move / (count * 3 + 1) < 0.15) round = rounds - 2;
  }
  return { w, h, map };
}

/**
 * 补洞。im：{ w, h, rgba }，hole：每像素一字节，非零的地方要补。直接改 im.rgba，洞外不动。
 * out：每像素一字节，非零的是别人的地方，不抄也不补。near：先在多少像素以内找料，洞越深走得越远。
 * seed 固定，同样的输入总补出同样的结果
 */
export function fill(im, hole, { seed = 7, rounds = 6, out = null, near = 0.14 * Math.max(im.w, im.h) } = {}) {
  const { w, h, rgba } = im;
  if (!hole.some(Boolean)) return im;
  let s = seed;
  const rand = () => ((s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff), s / 0x7fffffff);
  const rgb = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = rgba[i * 4 + c];
  const levels = [{ w, h, rgb, hole: Uint8Array.from(hole, (v) => (v ? 1 : 0)), out: out && Uint8Array.from(out, (v, i) => (v && !hole[i] ? 1 : 0)) }];
  const grit = (levels[0].grit = rough(levels[0]));
  // 洞边多半有纹理（木纹、颗粒）的画，粗糙程度和颜色一样要紧；平涂的画只看颜色，不然会把别处的人和花纹抄过来
  const edge = depth(hole.map((v) => (v ? 0 : 1)), w, h);
  const rim = [];
  for (let i = 0; i < w * h; i++) if (!hole[i] && !out?.[i] && edge[i] > 1 && edge[i] < 7) rim.push(grit[i * 2] + grit[i * 2 + 1]);
  rim.sort((a, b) => a - b);
  const care = 12 * Math.max(0, Math.min(1, ((rim[rim.length >> 1] || 0) - 1) / 3));
  levels[0].most = calm(levels[0].hole, out, grit, w, h);
  for (;;) {
    const t = levels.at(-1);
    let deep = 0;
    for (const v of depth(t.hole, t.w, t.h)) if (v < 1e5 && v > deep) deep = v;
    if (deep < 3 || Math.min(t.w, t.h) < 40) break;
    levels.push(half(t));
  }
  let found = null;
  for (let i = levels.length - 1; i >= 0; i--) {
    const t = levels[i];
    const up = levels[i + 1];
    if (!up) smooth(t, depth(t.hole, t.w, t.h));
    else
      for (let q = 0; q < t.w * t.h; q++)
        if (t.hole[q]) {
          // 从上一层双线性放大当起点
          const [x, y] = [(q % t.w) / 2 - 0.25, ((q / t.w) | 0) / 2 - 0.25];
          const [x0, y0] = [Math.max(0, Math.floor(x)), Math.max(0, Math.floor(y))];
          const [fx, fy] = [Math.max(0, x - x0), Math.max(0, y - y0)];
          const [x1, y1] = [Math.min(up.w - 1, x0 + 1), Math.min(up.h - 1, y0 + 1)];
          for (const [k, n] of [['rgb', 3], ['grit', 2]])
            for (let c = 0; c < n; c++) {
              const g = (a, b) => up[k][(b * up.w + a) * n + c];
              t[k][q * n + c] = (g(x0, y0) * (1 - fx) + g(x1, y0) * fx) * (1 - fy) + (g(x0, y1) * (1 - fx) + g(x1, y1) * fx) * fy;
            }
        }
    const turns = Math.max(2, Math.ceil((i ? rounds + 2 : rounds) * Math.min(1, 1.3e6 / (t.w * t.h)))); // 大图到了细的几层，起点已经很准，少转几轮
    const r = solve(t, found, rand, turns, Math.max(R * 3, near / 2 ** i), care);
    if (!r && !up) continue; // 太粗，没有完整的小块可抄：用抹平的结果
    found = r || found;
  }
  for (let i = 0; i < w * h; i++) if (hole[i]) for (let c = 0; c < 3; c++) rgba[i * 4 + c] = Math.max(0, Math.min(255, Math.round(rgb[i * 3 + c])));
  im.from = found?.w === w && found.h === h ? found.map : null; // 洞里每个像素抄的是哪一个像素。补的东西不想另存一份的，记住它就行
  return im;
}
