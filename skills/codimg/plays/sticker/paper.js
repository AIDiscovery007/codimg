/* 贴纸这张纸：离边多远、外形的线、怎么卷、几张怎么摆得下。只算形状，不画也不管什么时候动 */
/** 外形的线变成一条带子，光在上面跑。带着每一点朝外的方向、走到了几成 */
const stickerRing = (kit, line) => {
  const n = line.length;
  const at = (i) => line[((i % n) + n) % n];
  const far = [0];
  for (let i = 0; i < n; i++) far.push(far[i] + Math.hypot(at(i + 1)[0] - at(i)[0], at(i + 1)[1] - at(i)[1]));
  const out = new Float32Array((n + 1) * 10);
  for (let i = 0; i <= n; i++) {
    const [p, a, b] = [at(i), at(i - 1), at(i + 1)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    for (const j of [0, 1]) out.set([p[0], p[1], (b[1] - a[1]) / l, (a[0] - b[0]) / l, far[i] / far[n]], (i * 2 + j) * 5);
  }
  const buf = kit.buffer(out);
  return { vao: kit.vao([[0, buf, 4, { stride: 20 }], [1, buf, 1, { stride: 20, off: 16 }]]), n: (n + 1) * 2 }; // prettier-ignore
};

/** 裁切线、蒙版 → 每一点离边多远（里面为正，单位是原图像素）。两层：离裁切线、离主体自己的边。
    格子只有几百个，线是顺的，放大也是顺的 */
const stickerField = (cut, mask, most = 640) => {
  const [mx, my, mw, mh] = cut.at;
  const P = cut.line;
  let [x0, y0, x1, y1] = [1e9, 1e9, -1e9, -1e9];
  for (let i = 0; i < P.length; i += 2) (x0 = Math.min(x0, P[i])), (x1 = Math.max(x1, P[i])), (y0 = Math.min(y0, P[i + 1])), (y1 = Math.max(y1, P[i + 1]));
  const pad = 0.12 * Math.max(x1 - x0, y1 - y0);
  const box = [x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad];
  const K = most / Math.max(box[2], box[3]);
  const [w, h] = [Math.round(box[2] * K), Math.round(box[3] * K)];
  const pen = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d', { willReadFrequently: true });
  const far = (some) => {
    // 半透明的格子按占几成估出离边多远，边就准到十分之一格
    const [inn, out] = [new Float64Array(w * h), new Float64Array(w * h)];
    for (let i = 0; i < w * h; i++) {
      const a = some(i);
      out[i] = a >= 1 ? 0 : a <= 0 ? 1e10 : Math.max(0, 0.5 - a) ** 2;
      inn[i] = a >= 1 ? 1e10 : a <= 0 ? 0 : Math.max(0, a - 0.5) ** 2;
    }
    stickerReach(out, w, h);
    stickerReach(inn, w, h);
    return out.map((v, i) => (Math.sqrt(inn[i]) - Math.sqrt(v)) / K);
  };
  pen.setTransform(w / box[2], 0, 0, h / box[3], (-box[0] * w) / box[2], (-box[1] * h) / box[3]);
  pen.beginPath();
  for (let i = 0; i < P.length; i += 2) pen.lineTo(P[i], P[i + 1]);
  pen.closePath();
  pen.fill();
  const { data } = pen.getImageData(0, 0, w, h);
  const edge = far((i) => data[i * 4 + 3] / 255);
  // 主体自己的边：蒙版缩到这一格
  const row = stickerShrink(mask, mw, mh, w, box[0] - mx, 1 / K);
  const small = stickerShrink(row, mh, w, h, box[1] - my, 1 / K);
  const own = far((i) => small[i] / 255);
  const swell = stickerSwell(edge, w, h, K, Math.sqrt((x1 - x0) * (y1 - y0)) * 0.055);
  const all = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i++) (all[i * 4] = edge[i]), (all[i * 4 + 1] = own[i]), (all[i * 4 + 2] = swell[i]);
  return { box, w, h, all };
};
/** 缩一个方向，顺手转个身：src 一行 a 个、共 b 行 → 一行 b 个、共 n 行。from 是头一格从哪儿起，step 是一格多宽。缝里取平均，外面当空的 */
const stickerShrink = (src, a, b, n, from, step) => {
  const out = new Float32Array(n * b);
  const wide = Math.max(1, step);
  for (let i = 0; i < n; i++) {
    const c = from + (i + 0.5) * step - 0.5;
    let sum = 0;
    for (let p = Math.ceil(c - wide); p <= c + wide; p++) {
      const t = 1 - Math.abs(p - c) / wide;
      sum += t;
      if (p >= 0 && p < a && t > 0) for (let j = 0; j < b; j++) out[i * b + j] += src[j * a + p] * t;
    }
    for (let j = 0; j < b; j++) out[i * b + j] /= sum;
  }
  return out;
};
/** 一层胶滴上去，表面张力把它撑成什么样：∇²h = (h - 1) / 宽²，边上是零。中间平，靠边 wide 那么宽的地方弯下去，窄的地方自然矮一点 */
const stickerSwell = (edge, w, h, K, wide) => {
  const q = Math.max(1, Math.round(Math.max(w, h) / 220)); // 粗一点的格子上解，出来是光滑的
  const [W, H] = [Math.ceil(w / q) + 1, Math.ceil(h / q) + 1];
  const on = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) on[y * W + x] = edge[Math.min(h - 1, y * q) * w + Math.min(w - 1, x * q)] * K / q; // prettier-ignore
  const u = new Float32Array(W * H);
  const lam = 1 / ((wide * K) / q) ** 2;
  for (let go = 0; go < 160; go++)
    for (let odd = 0; odd < 2; odd++)
      for (let y = 1; y < H - 1; y++)
        for (let x = 1 + ((y + odd) & 1); x < W - 1; x += 2) {
          const i = y * W + x;
          if (on[i] <= 0) continue;
          const v = (u[i - 1] + u[i + 1] + u[i - W] + u[i + W] + lam) / (4 + lam);
          u[i] += 1.6 * (v * Math.min(1, on[i] + 0.35) - u[i]);
        }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [X, Y] = [x / q, y / q];
      const [i, j] = [X | 0, Y | 0];
      const [a, b] = [X - i, Y - j];
      const k = j * W + i;
      out[y * w + x] = (u[k] * (1 - a) + u[k + 1] * a) * (1 - b) + (u[k + W] * (1 - a) + u[k + W + 1] * a) * b;
    }
  // 粗格子放大出来是一小片一小片平的，映出来的窗边会有锯齿：再抹匀两遍
  const row = new Float32Array(Math.max(w, h));
  const wipe = (from, step, n) => {
    let sum = 0;
    const at = (i) => out[from + Math.min(n - 1, Math.max(0, i)) * step];
    for (let i = -q; i <= q; i++) sum += at(i);
    for (let i = 0; i < n; i++) (row[i] = sum / (2 * q + 1)), (sum += at(i + q + 1) - at(i - q));
    for (let i = 0; i < n; i++) out[from + i * step] = row[i];
  };
  for (let go = 0; go < 2; go++) {
    for (let y = 0; y < h; y++) wipe(y * w, 1, w);
    for (let x = 0; x < w; x++) wipe(x, w, h);
  }
  return out;
};
/** 每一格离最近的零有多远（平方），原地改 */
const stickerReach = (d, W, H) => {
  const n = Math.max(W, H);
  const [f, v, z] = [new Float64Array(n), new Int32Array(n), new Float64Array(n + 1)];
  const pass = (from, step, len) => {
    for (let i = 0; i < len; i++) f[i] = d[from + i * step];
    let k = 0;
    v[0] = 0;
    z[0] = -1e20;
    z[1] = 1e20;
    for (let q = 1; q < len; q++) {
      let s;
      do {
        const r = v[k];
        s = (f[q] + q * q - f[r] - r * r) / (2 * (q - r));
      } while (s <= z[k] && --k > -1);
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = 1e20;
    }
    for (let q = 0, i = 0; q < len; q++) {
      while (z[i + 1] < q) i++;
      d[from + q * step] = (q - v[i]) ** 2 + f[v[i]];
    }
  };
  for (let x = 0; x < W; x++) pass(x, W, H);
  for (let y = 0; y < H; y++) pass(y * W, 1, W);
};

/** 从揭起的那条线往外，纸先慢慢翘、再急弯、再直。u 是沿纸走了多远（以弯的松紧为单位），朝向 = A × 一条曲线，位置由朝向积出来，
    所以怎么弯都不会被拉长。返回 curl(A)：给 u，写出 [横着走到哪, 多高, 朝向] */
const stickerCurl = () => {
  const FAR = 12;
  const STEP = 0.04;
  const swing = (u) => 1 - (1 + u) * Math.exp(-u);
  const kept = new Map();
  return (A) => {
    const key = Math.round(A * 200);
    if (kept.has(key)) return kept.get(key);
    const n = Math.round(FAR / STEP);
    const T = new Float32Array((n + 1) * 3);
    let [x, z] = [0, 0];
    for (let i = 0; i <= n; i++) {
      T.set([x, z, A * swing(i * STEP)], i * 3);
      const t = A * swing((i + 0.5) * STEP);
      (x -= Math.cos(t) * STEP), (z += Math.sin(t) * STEP);
    }
    const f = (u, out) => {
      const p = Math.min(n - 1e-3, Math.max(0, u) / STEP);
      const i = p | 0;
      for (let k = 0; k < 3; k++) out[k] = T[i * 3 + k] + (T[i * 3 + 3 + k] - T[i * 3 + k]) * (p - i);
      const more = u - FAR;
      if (more > 0) (out[0] -= Math.cos(A) * more), (out[1] += Math.sin(A) * more);
      return out;
    };
    if (kept.size > 60) kept.clear();
    kept.set(key, f);
    return f;
  };
};

/** 外形里塞进去的一串圆：[x, y, 半径]，几张贴纸摆在一起时拿它们互相顶开。line 是外形，细长伸出去的手、尾巴塞不进圆，在尖上各补一个点 */
const stickerBubbles = ({ box, w, h, all }, c, line, most = 14) => {
  const G = 5;
  const spots = [];
  for (let y = 0; y < h; y += G) for (let x = 0; x < w; x += G) if (all[(y * w + x) * 4] > 0) spots.push([box[0] + ((x + 0.5) * box[2]) / w - c[0], box[1] + ((y + 0.5) * box[3]) / h - c[1], all[(y * w + x) * 4]]);
  const out = [];
  let left = spots;
  const least = Math.sqrt(box[2] * box[3]) * 0.03;
  while (out.length < most && left.length) {
    const top = left.reduce((a, b) => (b[2] > a[2] ? b : a));
    if (top[2] < least) break;
    out.push(top);
    left = left.filter(([x, y]) => Math.hypot(x - top[0], y - top[1]) > top[2] * 0.9);
  }
  for (let i = 0; i < 12; i++) {
    let far = [0];
    for (const [x, y] of line) {
      const d = Math.min(...out.map((o) => Math.hypot(x - o[0], y - o[1]) - o[2]));
      if (d > far[0]) far = [d, x, y];
    }
    if (far[0] < least) break;
    out.push([far[1], far[2], 0]);
  }
  return out;
};

/**
 * 几张贴纸摆进 w × h 的空地方，越大越好，互不压着：先都很小，一边长大一边互相顶开，顶不开了就停。
 * list：[{ bubbles, big, at: [x, y] 从哪儿开始, rot, part 相对大小 }]，返回每张 { at, rot, k }
 */
const stickerPack = (list, w, h, how) => {
  // 照画里的位置摆最好，飞过去不会交叉；可是三个并排站着的，在竖着的屏幕上只能摆得很小，所以再试几种错开的摆法，大得多才换
  const n = list.length;
  const across = [...list.keys()].sort((a, b) => list[a].at[0] - list[b].at[0]);
  const rank = across.map((_, i) => across.indexOf(i));
  const tries = [list.map((o) => o.at)];
  if (n > 1)
    for (const d of [0.24, -0.24]) {
      tries.push(rank.map((r, i) => [(((r + 0.5) / n - 0.5) * w) / 2 + list[i].at[0] * 0.5, (r % 2 ? d : -d) * h])); // 一高一低
      tries.push(rank.map((r) => [Math.sign(d) * (((r + 0.5) / n - 0.5) * w * 0.5), ((r + 0.5) / n - 0.5) * h * 0.8])); // 斜着排下来
    }
  let best = null;
  for (const [i, at] of tries.entries()) {
    const got = stickerSpread(list.map((o, j) => ({ ...o, at: at[j] })), w, h, how); // prettier-ignore
    const size = got[0].k * (i ? 0.88 : 1);
    if (!best || size > best.size) best = { got, size };
  }
  return best.got;
};
const stickerSpread = (list, w, h, { gap = 0.018, edge = 0.03, most = 1.5 } = {}) => {
  const P = list.map((o) => ({ x: o.at[0], y: o.at[1], r: o.rot }));
  let kept = null;
  const spread = (q, times) => {
    // 每张的圆在哪
    let worst = 0;
    for (let go = 0; go < times; go++) {
      worst = 0;
      const C = P.map((p, i) => {
        const o = list[i];
        const k = (q * o.part) / o.big;
        const [a, b] = [Math.cos(p.r) * k, Math.sin(p.r) * k];
        return o.bubbles.map(([x, y, r]) => [x * a - y * b, x * b + y * a, r * k]);
      });
      const move = P.map(() => [0, 0, 0, 1e-9]);
      const push = (i, c, nx, ny, d) => {
        const m = move[i];
        (m[0] += nx * d), (m[1] += ny * d), (m[2] += (c[0] * ny - c[1] * nx) * d), m[3]++;
        worst = Math.max(worst, d);
      };
      for (let i = 0; i < P.length; i++) {
        for (const c of C[i]) {
          const [x, y, r] = [P[i].x + c[0], P[i].y + c[1], c[2] + edge];
          if (x - r < -w / 2) push(i, c, 1, 0, -w / 2 - x + r);
          if (x + r > w / 2) push(i, c, -1, 0, x + r - w / 2);
          if (y - r < -h / 2) push(i, c, 0, 1, -h / 2 - y + r);
          if (y + r > h / 2) push(i, c, 0, -1, y + r - h / 2);
        }
        for (let j = 0; j < i; j++)
          for (const a of C[i])
            for (const b of C[j]) {
              const [dx, dy] = [P[i].x + a[0] - P[j].x - b[0], P[i].y + a[1] - P[j].y - b[1]];
              const l = Math.hypot(dx, dy) || 1e-6;
              const d = a[2] + b[2] + gap - l;
              if (d > 0) push(i, a, dx / l, dy / l, d / 2), push(j, b, -dx / l, -dy / l, d / 2);
            }
      }
      P.forEach((p, i) => {
        const [x, y, r, n] = move[i];
        (p.x += (x / n) * 1.1), (p.y += (y / n) * 1.1);
        p.r += Math.max(-0.02, Math.min(0.02, (r / n) * 3)) + (list[i].rot - p.r) * 0.02; // 歪一点点让位，别歪太多
      });
      if (worst < 0.003) break;
    }
    return worst < 0.004;
  };
  let bad = 0;
  for (let q = 0.08; q < most && bad < 5; q *= 1.03) {
    if (spread(q, bad ? 160 : 40)) (kept = P.map((p, i) => ({ at: [p.x, p.y], rot: p.r, k: (q * list[i].part) / list[i].big }))), (bad = 0);
    else bad++;
  }
  kept ||= list.map((o) => ({ at: o.at, rot: o.rot, k: 0.1 / o.big }));
  // 整个挪到正中
  for (const i of [0, 1]) {
    let [a, b] = [1e9, -1e9];
    kept.forEach(({ at, rot, k }, j) => {
      for (const [x, y, r] of list[j].bubbles) {
        const v = at[i] + k * (i ? x * Math.sin(rot) + y * Math.cos(rot) : x * Math.cos(rot) - y * Math.sin(rot));
        (a = Math.min(a, v - r * k)), (b = Math.max(b, v + r * k));
      }
    });
    for (const o of kept) o.at[i] -= (a + b) / 2;
  }
  return kept;
};
