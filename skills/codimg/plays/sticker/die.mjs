// 刀模：照着抠下来的蒙版，算出贴纸沿哪条线裁。
// 往外让一圈白边；手指缝、枝杈之间那种窄沟填平（真的刀走不进去）；里头的洞留白，不挖穿；最后抹顺，拐弯都是圆的。

/** 每个像素离最近的 on 有多远（精确的欧氏距离） */
export function reach(on, W, H) {
  const FAR = 1e10;
  const n = Math.max(W, H);
  const [f, v, z] = [new Float64Array(n), new Int32Array(n), new Float64Array(n + 1)];
  const d = Float64Array.from(on, (x) => (x ? 0 : FAR));
  const pass = (from, step, len) => {
    for (let i = 0; i < len; i++) f[i] = d[from + i * step];
    let k = 0;
    v[0] = 0;
    z[0] = -FAR;
    z[1] = FAR;
    for (let q = 1; q < len; q++) {
      let s;
      do {
        const r = v[k];
        s = (f[q] + q * q - f[r] - r * r) / (2 * (q - r));
      } while (s <= z[k] && --k > -1);
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = FAR;
    }
    for (let q = 0, i = 0; q < len; q++) {
      while (z[i + 1] < q) i++;
      d[from + q * step] = (q - v[i]) ** 2 + f[v[i]];
    }
  };
  for (let x = 0; x < W; x++) pass(x, W, H);
  for (let y = 0; y < H; y++) pass(y * W, 1, W);
  return Float32Array.from(d, Math.sqrt);
}

/** 连成一片的各算一块：[每个像素第几块, 每块多大] */
function parts(W, H, only) {
  const id = new Int32Array(W * H);
  const size = [0];
  const todo = [];
  for (let s = 0; s < W * H; s++) {
    if (id[s] || !only(s)) continue;
    const k = size.push(0) - 1;
    id[s] = k;
    todo.push(s);
    while (todo.length) {
      const i = todo.pop();
      size[k]++;
      const x = i % W;
      for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < W * H && !id[j] && only(j)) (id[j] = k), todo.push(j);
    }
  }
  return [id, size];
}
/** 里头的洞填上：从外面走不到的都算里面 */
function solid(on, W, H) {
  const [id] = parts(W, H, (i) => !on[i]);
  const out = new Set();
  for (let x = 0; x < W; x++) out.add(id[x]).add(id[(H - 1) * W + x]);
  for (let y = 0; y < H; y++) out.add(id[y * W]).add(id[y * W + W - 1]);
  return Uint8Array.from(on, (v, i) => (v || !out.has(id[i]) ? 1 : 0));
}

/** 一层数里值为 0 的那圈等高线（四周必须都是负的），返回一条条首尾相接的点 */
function ring(f, W, H) {
  const next = new Map();
  const at = new Map();
  const key = (i, up) => i * 2 + up; // 每条格边一个编号：横的 0，竖的 1
  const cross = (i, up) => {
    const k = key(i, up);
    if (!at.has(k)) {
      const j = up ? i + W : i + 1;
      const t = f[i] / (f[i] - f[j]);
      at.set(k, up ? [i % W, ((i / W) | 0) + t] : [(i % W) + t, (i / W) | 0]);
    }
    return k;
  };
  for (let y = 0; y < H - 1; y++)
    for (let x = 0; x < W - 1; x++) {
      const i = y * W + x;
      const c = (f[i] > 0) | ((f[i + 1] > 0) << 1) | ((f[i + W + 1] > 0) << 2) | ((f[i + W] > 0) << 3);
      if (!c || c === 15) continue;
      const [top, right, low, left] = [() => cross(i, 0), () => cross(i + 1, 1), () => cross(i + W, 0), () => cross(i, 1)];
      // 里面总在走的方向右手边
      const go = { 1: [[top, left]], 2: [[right, top]], 3: [[right, left]], 4: [[low, right]], 5: [[top, left], [low, right]], 6: [[low, top]], 7: [[low, left]], 8: [[left, low]], 9: [[top, low]], 10: [[left, low], [right, top]], 11: [[right, low]], 12: [[left, right]], 13: [[top, right]], 14: [[left, top]] }[c]; // prettier-ignore
      for (const [a, b] of go) next.set(a(), b());
    }
  const rings = [];
  while (next.size) {
    const first = next.keys().next().value;
    const line = [];
    for (let k = first; next.has(k); ) {
      line.push(at.get(k));
      const n = next.get(k);
      next.delete(k);
      k = n;
    }
    rings.push(line);
  }
  return rings;
}
const area = (P) => Math.abs(P.reduce((s, [x, y], i) => s + x * P[(i + 1) % P.length][1] - P[(i + 1) % P.length][0] * y, 0) / 2);

/** 沿着线每隔 d 取一个点，首尾相接 */
function evenly(P, d) {
  const long = P.reduce((s, p, i) => s + Math.hypot(P[(i + 1) % P.length][0] - p[0], P[(i + 1) % P.length][1] - p[1]), 0);
  const n = Math.max(16, Math.round(long / d));
  const step = long / n;
  const out = [];
  let left = 0;
  for (let i = 0; i < P.length; i++) {
    const [[ax, ay], [bx, by]] = [P[i], P[(i + 1) % P.length]];
    const l = Math.hypot(bx - ax, by - ay);
    for (; left < l && out.length < n; left += step) out.push([ax + ((bx - ax) * left) / l, ay + ((by - ay) * left) / l]);
    left -= l;
  }
  return out;
}
/** 首尾相接的线抹顺 */
function smooth(P, s) {
  const r = Math.ceil(s * 2.5);
  const g = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * s * s)));
  const sum = g.reduce((a, b) => a + b, 0);
  return P.map((_, i) => [0, 1].map((c) => g.reduce((t, k, j) => t + k * P[(((i + j - r) % P.length) + P.length) % P.length][c], 0) / sum));
}

/**
 * 蒙版 { w, h, a } → { line: [[x, y], …], keep }：裁切线（和蒙版同一套坐标，会伸到蒙版外面去），
 * keep 是蒙版里要留下的像素（离得远的碎块不进贴纸）。edge：白边多宽（像素）
 */
export function dieLine({ w, h, a }, edge) {
  const K = Math.min(1, 760 / Math.max(w, h)); // 线是抹顺的，格子粗一点看不出来
  const b = edge * K;
  for (let c = b * 1.6; ; c *= 1.5) {
    const m = Math.ceil(b + c) + 4;
    const [W, H] = [Math.ceil(w * K) + 2 * m, Math.ceil(h * K) + 2 * m];
    const on = new Uint8Array(W * H);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (a[y * w + x] > 100) on[(Math.floor(y * K) + m) * W + Math.floor(x * K) + m] = 1;
    const far = reach(on, W, H);
    const wide = solid(Uint8Array.from(far, (d) => (d <= b + c ? 1 : 0)), W, H);
    const deep = reach(Uint8Array.from(wide, (v) => 1 - v), W, H);
    const [id, size] = parts(W, H, (i) => deep[i] > c);
    const big = size.indexOf(Math.max(...size));
    // 贴纸只能是一整张：还断成几大块，就把沟再填宽一点；实在离得远的小块不要
    if (size.some((n, k) => k && k !== big && n > 0.05 * size[big]) && c < b * 7) continue;
    const field = deep.map((d, i) => (!id[i] || id[i] === big ? d - c : -1));
    const P = ring(field, W, H).sort((p, q) => area(q) - area(p))[0];
    const step = 2;
    const line = smooth(evenly(P, step), (0.55 * b) / step + 1).map(([x, y]) => [(x + 0.5 - m) / K, (y + 0.5 - m) / K]);
    const keep = (x, y) => {
      const k = id[(Math.floor(y * K) + m) * W + Math.floor(x * K) + m];
      return !k || k === big;
    };
    return { line, keep };
  }
}

/** 直的地方少放点：离原来的线不超过 tol */
export function thin(P, tol) {
  const n = P.length;
  const keep = new Uint8Array(n);
  const far = P.reduce((m, p, i) => (Math.hypot(p[0] - P[0][0], p[1] - P[0][1]) > Math.hypot(P[m][0] - P[0][0], P[m][1] - P[0][1]) ? i : m), 0);
  keep[0] = keep[far] = 1;
  const todo = [[0, far], [far, n]]; // prettier-ignore
  while (todo.length) {
    const [i, j] = todo.pop();
    const [[ax, ay], [bx, by]] = [P[i], P[j % n]];
    const l = Math.hypot(bx - ax, by - ay) || 1;
    let [top, at] = [tol, -1];
    for (let k = i + 1; k < j; k++) {
      const d = Math.abs((P[k][0] - ax) * (by - ay) - (P[k][1] - ay) * (bx - ax)) / l;
      if (d > top) [top, at] = [d, k];
    }
    if (at > 0) (keep[at] = 1), todo.push([i, at], [at, j]);
  }
  return P.filter((_, i) => keep[i]);
}
