// 半透明的边：说不准的那一圈里，每个像素是它占几成。不用模型，照两条老办法算：
// 一、四周准是它的、准不是它的像素里，挑一对颜色，混一混正好是这个像素（挑法照 He 等 2011 的全局取样）；
// 二、挨着的像素颜色连成一线，占几成也该连成一线（Levin 等 2008 的闭式解），把第一步的答案抹顺，拿不准的地方听旁边的。
// 三、两边颜色一样、怎么说都通的地方，听认东西的模型的（lean）：它看得懂是什么，只是看不见一根根的毛。
// 不用现成的抠边模型：ViTMatte 这类多半拿 Adobe 的数据训练，协议不许商用。

/** px：每像素三个数（0 到 255），three：1 准是、0 准不是、其余说不准，lean：认东西的模型觉得它占几成，solid：窄窄一条里抠细杆，身后没有的颜色就算杆的。返回每像素 0 到 1 */
export function fringe(px, three, w, h, lean, solid) {
  const N = w * h;
  const out = Float32Array.from(three);
  const open = [];
  const isOpen = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (three[i] > 0 && three[i] < 1) open.push(i), (isOpen[i] = 1);
  if (!open.length) return out;
  const [near1, near0] = [nearest(three, w, h, 1), nearest(three, w, h, 0)];
  const own = Float32Array.from(lean);
  const [first, sure, vague] = mixes(px, three, w, h, open, near1, near0, own, solid);
  const all = smooth(px, three, w, h, open, isOpen, first, sure, own);
  // 淡淡一层、颜色又说不清是谁的，是雾不是毛：黑耳朵尖贴着夜色
  const mean = (i) => {
    let [sum, n] = [0, 0];
    for (let q = -2; q <= 2; q++) for (let p = -2; p <= 2; p++) if (isOpen[i + q * w + p]) (sum += vague[i + q * w + p]), n++;
    return sum / n;
  };
  if (!solid) for (const i of open) if (own[i] < 0.5 && all[i] > 0 && all[i] < 0.6) all[i] *= 1 - mean(i) * Math.min(1, Math.max(0, (0.6 - all[i]) / 0.25));
  return all;
}

/** 每个像素离得最近的那个「准是」（或「准不是」）在哪，-1 是一个都没有 */
function nearest(three, w, h, want) {
  const at = new Int32Array(w * h).fill(-1);
  for (let i = 0; i < w * h; i++) if (three[i] === want) at[i] = i;
  const far = (i, j) => (j < 0 ? Infinity : ((i % w) - (j % w)) ** 2 + (((i / w) | 0) - ((j / w) | 0)) ** 2);
  const pass = (y0, y1, dy, x0, x1, dx) => {
    for (let y = y0; y !== y1; y += dy)
      for (let x = x0; x !== x1; x += dx) {
        const i = y * w + x;
        let best = far(i, at[i]);
        if (!best) continue;
        for (const [p, q] of [[-dx, 0], [0, -dy], [-dx, -dy], [dx, -dy]]) {
          if (x + p < 0 || x + p >= w || y + q < 0 || y + q >= h) continue;
          const j = at[i + q * w + p];
          const d = far(i, j);
          if (d < best) (best = d), (at[i] = j);
        }
      }
  };
  for (let k = 0; k < 2; k++) pass(0, h, 1, 0, w, 1), pass(h - 1, -1, -1, w - 1, -1, -1), pass(0, h, 1, w - 1, -1, -1), pass(h - 1, -1, -1, 0, w, 1);
  return at;
}

/** 第一步：每个说不准的像素挑一对颜色。返回占几成、有多大把握、颜色有多说不清 */
function mixes(px, three, w, h, open, near1, near0, lean, solid) {
  const N = w * h;
  const first = new Float32Array(N);
  const sure = new Float32Array(N);
  // 能挑的：挨着说不准那一圈的一层，颜色取 3 × 3 平均，免得挑中噪点
  const rim = (want, near) => {
    const own = new Set();
    for (const i of open) if (near[i] >= 0) own.add(near[i]);
    const more = new Set(own);
    for (const i of own) for (const d of [3, 7]) for (const [p, q] of [[d, 0], [-d, 0], [0, d], [0, -d]]) {
      const [x, y] = [(i % w) + p, ((i / w) | 0) + q];
      if (x >= 0 && y >= 0 && x < w && y < h && three[y * w + x] === want) more.add(y * w + x);
    }
    const list = [...more];
    const rgb = new Float32Array(list.length * 3);
    list.forEach((i, k) => {
      let n = 0;
      for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) {
        const [x, y] = [(i % w) + p, ((i / w) | 0) + q];
        if (x < 0 || y < 0 || x >= w || y >= h || three[y * w + x] !== want) continue;
        n++;
        for (let c = 0; c < 3; c++) rgb[k * 3 + c] += px[(y * w + x) * 3 + c];
      }
      for (let c = 0; c < 3; c++) rgb[k * 3 + c] /= n;
    });
    // 按明暗排好，随手往旁边找，颜色也是挨着的
    const lum = list.map((_, k) => rgb[k * 3] * 0.3 + rgb[k * 3 + 1] * 0.59 + rgb[k * 3 + 2] * 0.11);
    const order = list.map((_, k) => k).sort((a, b) => lum[a] - lum[b]);
    const where = new Map();
    const pos = Int32Array.from(order, (k, n) => (where.set(list[k], n), list[k]));
    return { n: list.length, pos, where, rgb: Float32Array.from({ length: rgb.length }, (_, i) => rgb[order[(i / 3) | 0] * 3 + (i % 3)]) };
  };
  const [F, B] = [rim(1, near1), rim(0, near0)];
  if (!F.n || !B.n) return open.forEach((i) => ((first[i] = F.n ? 1 : 0), (sure[i] = 1))), [first, sure, new Float32Array(N)];
  let seed = 7;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const [f, b, cost, a] = [new Int32Array(N).fill(-1), new Int32Array(N), new Float32Array(N).fill(1e9), new Float32Array(N)];
  const away = (i, j) => Math.hypot((i % w) - (j % w), ((i / w) | 0) - ((j / w) | 0));
  const D1 = new Float32Array(N);
  const D0 = new Float32Array(N);
  for (const i of open) (D1[i] = Math.max(1, away(i, near1[i]))), (D0[i] = Math.max(1, away(i, near0[i])));
  const attempt = (i, u, v) => {
    const [p, q, r] = [px[i * 3], px[i * 3 + 1], px[i * 3 + 2]];
    const [b0, b1, b2] = [B.rgb[v * 3], B.rgb[v * 3 + 1], B.rgb[v * 3 + 2]];
    const [d0, d1, d2] = [F.rgb[u * 3] - b0, F.rgb[u * 3 + 1] - b1, F.rgb[u * 3 + 2] - b2];
    const t = Math.min(1, Math.max(0, ((p - b0) * d0 + (q - b1) * d1 + (r - b2) * d2) / (d0 * d0 + d1 * d1 + d2 * d2 + 1e-3)));
    const e = Math.hypot(p - b0 - t * d0, q - b1 - t * d1, r - b2 - t * d2);
    const c = e + 6 * Math.abs(t - lean[i]) + 1.2 * (away(i, F.pos[u]) / D1[i] + away(i, B.pos[v]) / D0[i]);
    if (c < cost[i]) (cost[i] = c), (f[i] = u), (b[i] = v), (a[i] = t);
  };
  // 单看颜色，像它自己几成、像身后几成：两边都找得到一模一样的，颜色就说不清了
  const alike = [F, B].map((S, k) => ({ S, D: k ? D0 : D1, at: new Int32Array(N).fill(-1), e: new Float32Array(N).fill(1e9) }));
  const match = ({ S, D, at, e }, i, u) => {
    const d = Math.hypot(px[i * 3] - S.rgb[u * 3], px[i * 3 + 1] - S.rgb[u * 3 + 1], px[i * 3 + 2] - S.rgb[u * 3 + 2]) + 0.8 * (away(i, S.pos[u]) / D[i] - 1);
    if (d < e[i]) (e[i] = d), (at[i] = u);
  };
  for (const i of open) attempt(i, F.where.get(near1[i]), B.where.get(near0[i])), match(alike[0], i, F.where.get(near1[i])), match(alike[1], i, B.where.get(near0[i]));
  for (let k = 0; k < 8; k++) {
    const list = k % 2 ? open.slice().reverse() : open;
    const s = k % 2 ? 1 : -1;
    for (const i of list) {
      for (const j of [i + s, i + s * w, i + s * (w + 1), i + s * (w - 1)]) if (j >= 0 && j < N && f[j] >= 0 && cost[j] < 1e9) attempt(i, f[j], b[j]), match(alike[0], i, alike[0].at[j]), match(alike[1], i, alike[1].at[j]);
      for (let r = 1; r * Math.max(F.n, B.n) > 1; r *= 0.45) {
        const go = (at, n) => Math.min(n - 1, Math.max(0, Math.round(at + (rnd() * 2 - 1) * r * n)));
        attempt(i, go(f[i], F.n), go(b[i], B.n));
        for (const o of alike) match(o, i, go(o.at[i], o.S.n));
      }
    }
  }
  for (const i of open) {
    const [u, v] = [f[i] * 3, b[i] * 3];
    const apart = Math.hypot(F.rgb[u] - B.rgb[v], F.rgb[u + 1] - B.rgb[v + 1], F.rgb[u + 2] - B.rgb[v + 2]);
    first[i] = a[i];
    const off = Math.abs(a[i] - lean[i]);
    sure[i] = Math.exp(-(cost[i] - 6 * off) / 12) * Math.min(1, (apart / (50 + 90 * off)) ** 3) * (1 - Math.exp(-((Math.max(alike[0].e[i], alike[1].e[i]) / 24) ** 2))); // 两边颜色差不多的，几成都说得通，不算数
  }
  if (solid) for (const i of open) lean[i] = Math.max(lean[i], 1 - Math.exp(-((alike[1].e[i] / 16) ** 2)));
  const vague = new Float32Array(N);
  for (const i of open) vague[i] = Math.exp(-((Math.max(alike[0].e[i], alike[1].e[i]) / 24) ** 2));
  return [first, sure, vague];
}

/** 第二步：共轭梯度解 (L + 准的钉死 + 把握 × 第一步) */
function smooth(px, three, w, h, open, isOpen, first, sure, lean) {
  // 只要窗口里有说不准的像素
  const has = new Uint8Array(w * h);
  for (const i of open) {
    const [x, y] = [i % w, (i / w) | 0];
    for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) if (x + p > 0 && y + q > 0 && x + p < w - 1 && y + q < h - 1) has[i + q * w + p] = 1;
  }
  const win = [];
  for (let i = 0; i < w * h; i++) if (has[i]) win.push(i);
  const nine = [-w - 1, -w, -w + 1, -1, 0, 1, w - 1, w, w + 1];
  const M = new Float64Array(win.length * 9); // 三个平均，六个逆矩阵的数
  const I = Float64Array.from(px, (v) => v / 255);
  const EPS = 1e-5;
  const diag = new Float64Array(w * h);
  win.forEach((c, n) => {
    let [m0, m1, m2, xx, xy, xz, yy, yz, zz] = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const o of nine) {
      const k = (c + o) * 3;
      const [r, g, b] = [I[k], I[k + 1], I[k + 2]];
      (m0 += r), (m1 += g), (m2 += b), (xx += r * r), (xy += r * g), (xz += r * b), (yy += g * g), (yz += g * b), (zz += b * b);
    }
    (m0 /= 9), (m1 /= 9), (m2 /= 9);
    (xx = xx / 9 - m0 * m0 + EPS), (xy = xy / 9 - m0 * m1), (xz = xz / 9 - m0 * m2), (yy = yy / 9 - m1 * m1 + EPS), (yz = yz / 9 - m1 * m2), (zz = zz / 9 - m2 * m2 + EPS);
    const [A, B, C] = [yy * zz - yz * yz, xz * yz - xy * zz, xy * yz - xz * yy];
    const det = xx * A + xy * B + xz * C;
    const v = [m0, m1, m2, A / det, B / det, C / det, (xx * zz - xz * xz) / det, (xy * xz - xx * yz) / det, (xx * yy - xy * xy) / det];
    M.set(v, n * 9);
    for (const o of nine) {
      const k = (c + o) * 3;
      const [r, g, b] = [I[k] - m0, I[k + 1] - m1, I[k + 2] - m2];
      diag[c + o] += 1 - (1 + r * (v[3] * r + v[4] * g + v[5] * b) + g * (v[4] * r + v[6] * g + v[7] * b) + b * (v[5] * r + v[7] * g + v[8] * b)) / 9;
    }
  });
  const pull = new Float64Array(w * h);
  const goal = new Float64Array(w * h);
  for (const i of open) {
    const [p, q] = [0.12 * sure[i], 0.05 * (1 - sure[i]) ** 2 + 1e-5];
    (pull[i] = p + q), (goal[i] = (p * first[i] + q * lean[i]) / (p + q));
  }
  const apply = (p, q) => {
    q.fill(0);
    for (let n = 0; n < win.length; n++) {
      const [c, m] = [win[n], n * 9];
      const [m0, m1, m2] = [M[m], M[m + 1], M[m + 2]];
      let [s, r, g, b] = [0, 0, 0, 0];
      for (let j = 0; j < 9; j++) {
        const i = c + nine[j];
        const v = p[i];
        (s += v), (r += v * I[i * 3]), (g += v * I[i * 3 + 1]), (b += v * I[i * 3 + 2]);
      }
      (s /= 9), (r = r / 9 - s * m0), (g = g / 9 - s * m1), (b = b / 9 - s * m2);
      const x = M[m + 3] * r + M[m + 4] * g + M[m + 5] * b;
      const y = M[m + 4] * r + M[m + 6] * g + M[m + 7] * b;
      const z = M[m + 5] * r + M[m + 7] * g + M[m + 8] * b;
      const t = s - x * m0 - y * m1 - z * m2;
      for (let j = 0; j < 9; j++) {
        const i = c + nine[j];
        q[i] += p[i] - x * I[i * 3] - y * I[i * 3 + 1] - z * I[i * 3 + 2] - t;
      }
    }
  };
  // 准的那些钉死，只解说不准的
  const x = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) x[i] = isOpen[i] ? goal[i] : three[i];
  const [r, z, p, q] = [0, 0, 0, 0].map(() => new Float64Array(w * h));
  apply(x, q);
  let rz = 0;
  for (const i of open) (r[i] = pull[i] * (goal[i] - x[i]) - q[i]), (z[i] = r[i] / (diag[i] + pull[i])), (p[i] = z[i]), (rz += r[i] * z[i]);
  const start = rz;
  for (let k = 0; k < 300 && rz > start * 1e-6; k++) {
    apply(p, q);
    let pq = 0;
    for (const i of open) (q[i] += pull[i] * p[i]), (pq += p[i] * q[i]);
    const t = rz / pq;
    let next = 0;
    for (const i of open) (x[i] += t * p[i]), (r[i] -= t * q[i]), (z[i] = r[i] / (diag[i] + pull[i])), (next += r[i] * z[i]);
    const s = next / rz;
    rz = next;
    for (const i of open) p[i] = z[i] + s * p[i];
  }
  const out = Float32Array.from(three);
  for (const i of open) out[i] = Math.min(1, Math.max(0, x[i]));
  return out;
}
