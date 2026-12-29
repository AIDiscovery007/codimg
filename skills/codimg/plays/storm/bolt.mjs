/* 涂鸦闪电的形状：一道主干、几条枝杈、落点崩出来的尖刺，每条都是一串有宽窄的折线。
   再拼成带棱的网格：中间一道脊，左右两个斜面，像凿子刻出来的。哪一面亮、哪一面暗由着色器照朝向分。
   长度以画的长边为 1，y 往下 */

/** 一道闪电的骨架，从 from 劈到 to，wide 是主干半宽，拐弯时横坐标不出 lo..hi。返回 [{ pts:[点…], half:[每个点的半宽], u:[离出发点多远 0..1], kind }]，kind 0 主干 1 枝杈 2 尖刺 */
function stormBolt(from, to, wide, rnd, { flat = 0.5, forks = 1, lo = -9, hi = 9, open = false } = {}) {
  const add = (p, q, k) => [p[0] + q[0] * k, p[1] + q[1] * k];
  const unit = (a, b) => ((d) => [d[0] / d[2], d[1] / d[2], d[2]])([b[0] - a[0], b[1] - a[1], Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-6]);
  /** 从 a 折着走到 b：n 个大折左右轮着拐，bend 拐多狠；长的一截半路再错开一小步 */
  const walk = (a, b, n, bend, w) => {
    const [tx, ty, L] = unit(a, b);
    let side = rnd() < 0.5 ? 1 : -1;
    const big = [a];
    for (let i = 1; i < n; i++) {
      const t = ((i + (rnd() - 0.5) * 0.55) / n) * L;
      const o = side * (L / n) * bend * (0.45 + 0.9 * rnd());
      if (rnd() < 0.86) side = -side;
      big.push([Math.max(lo, Math.min(hi, a[0] + tx * t - ty * o)), a[1] + ty * t + tx * o]);
    }
    big.push(b);
    const pts = [big[0]];
    const jog = (pts.jog = new Set()); // 错开的那两个点
    for (let i = 1; i < big.length; i++) {
      const [dx, dy, l] = unit(big[i - 1], big[i]);
      if (l > w * 7 && rnd() < 0.72) {
        const s = rnd() < 0.5 ? 1 : -1;
        const f = 0.36 + 0.26 * rnd();
        const k = w * (2 + 1.2 * rnd());
        const c = add(big[i - 1], [dx, dy], l * f);
        const m = [-dy * s, dx * s];
        jog.add(pts.push(add(c, m, -k * 0.5)) - 1);
        jog.add(pts.push(add(add(c, m, k * 0.5), [dx, dy], -k * (0.1 + 0.35 * rnd()))) - 1);
      }
      pts.push(big[i]);
    }
    return pts;
  };
  /** 折线配上宽窄和里程。w0 w1 两头的半宽，末了收成一个尖 */
  const rib = (pts, w0, w1, u0, u1, kind) => {
    const run = [0];
    for (let i = 1; i < pts.length; i++) run.push(run[i - 1] + unit(pts[i - 1], pts[i])[2]);
    const L = run[run.length - 1] || 1;
    const u = run.map((r) => u0 + (u1 - u0) * (r / L));
    const half = run.map((r, i) => (i === pts.length - 1 ? 0.02 * w0 : (w0 + (w1 - w0) * (r / L) ** 1.3) * (pts.jog?.has(i) ? 0.62 : 0.78 + 0.48 * rnd())));
    return { pts, half, u, kind, long: L };
  };
  const [tx, ty, L] = unit(from, to);
  const main = rib(walk(from, to, Math.max(3, Math.min(6, Math.round(L / (wide * 11)))), 0.5, wide), wide, wide * 0.5, 0, 1, 0);
  if (open) main.half[main.half.length - 1] = wide * 0.5; // 落点藏在谁身后：不收尖，像是还在往下劈
  const ribs = [];
  // 枝杈：主干拐弯的地方，有一股照原来的方向接着冲出去，越来越细，收成针尖；没长成枝杈的角上冒一根短刺
  let was = -1;
  for (let i = 1; i < main.pts.length - 1; i++) {
    if (main.pts.jog?.has(i)) continue;
    const [p, a, b] = [main.pts[i], unit(main.pts[i - 1], main.pts[i]), unit(main.pts[i], main.pts[i + 1])];
    const turn = a[0] * b[1] - a[1] * b[0];
    if (Math.abs(turn) < 0.25) continue;
    const out = unit([0, 0], [a[0] - b[0], a[1] - b[1]]); // 尖角冲着的那边
    const go = unit([0, 0], [a[0] + out[0] * 0.45 + tx * 0.25, a[1] + out[1] * 0.45 + ty * 0.25]);
    const [w, u] = [main.half[i], main.u[i]];
    if (rnd() > 0.75 * forks || u < 0.1 || u - was < 0.12) {
      ribs.push(rib([p, add(p, go, w * (2.4 + 2 * rnd()))], w * 0.7, 0, u, u + 0.06, 1));
      continue;
    }
    was = u;
    const l = L * (0.16 + 0.17 * rnd()) * (1.2 - 0.65 * u);
    const arm = rib(walk(p, add(p, go, l), 2 + ((rnd() * 2) | 0), 0.5, w * 0.4), w * (0.62 + 0.14 * rnd()), w * 0.1, u, u + 0.3, 1);
    ribs.push(arm);
    // 枝杈半路再分一小股
    if (arm.pts.length > 2 && rnd() < 0.6) {
      const c = unit(arm.pts[0], arm.pts[1]);
      const t = (turn > 0 ? 1 : -1) * (0.45 + 0.35 * rnd());
      const g = [c[0] * Math.cos(t) - c[1] * Math.sin(t), c[0] * Math.sin(t) + c[1] * Math.cos(t)];
      ribs.push(rib(walk(arm.pts[1], add(arm.pts[1], g, l * (0.35 + 0.2 * rnd())), 2, 0.5, w * 0.3), arm.half[1] * 0.6, 0, arm.u[1], arm.u[1] + 0.14, 1));
    }
  }
  // 落点崩出来的尖刺：贴着地的扁一圈，往上的长些
  const n = 7 + ((rnd() * 4) | 0);
  const spikes = [];
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.7 * rnd()) / n) * Math.PI * 2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const r = wide * (1.6 + 2.6 * rnd() * rnd() + (s < 0 ? 0.9 : 0));
    const d = [c, s * (s < 0 ? 0.35 + 0.65 * flat + 0.3 : flat)];
    spikes.push(rib([add(to, d, -wide * 0.12), add(to, d, r)], wide * (0.26 + 0.2 * rnd()), 0, 1.01, 1.02, 2));
  }
  // 照亮画面用的：顺着主干取十个点
  const way = Array.from({ length: 10 }, (_, i) => {
    const t = i / 9;
    let k = 1;
    while (k < main.u.length - 1 && main.u[k] < t) k++;
    const f = (t - main.u[k - 1]) / Math.max(1e-6, main.u[k] - main.u[k - 1]);
    return add(main.pts[k - 1], [main.pts[k][0] - main.pts[k - 1][0], main.pts[k][1] - main.pts[k - 1][1]], f);
  });
  return { ribs: [...ribs, main], spikes, way, main };
}

/** 挑好的一处 b 该怎么折：做网页时拿种子一个个试，网页里照挑中的种子再来一遍，得出同一道。cut 是剪掉的枝杈，第几根 */
function stormRoad(b, aw, rnd, cut = []) {
  const S = stormBolt([b.fx + ((b.fx - b.x) / b.y) * 0.05, -0.05], [b.x, b.y], b.wide, rnd, { flat: 0.8 - 0.38 * b.flat, lo: b.wide * 2, hi: aw - b.wide * 2.5, open: !!b.by });
  return { ...S, ribs: S.ribs.filter((_, k) => !cut.includes(k)) };
}

/** 贴着闪电窜的小电弧，几笔带过：每换一张画就换一批。way 是主干上的十个点 */
function stormArcs(way, wide, many, rnd) {
  return Array.from({ length: many }, () => {
    const k = (rnd() * 8.99) | 0;
    const [a, b, f] = [way[k], way[k + 1], rnd()];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-6;
    const [dx, dy] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const side = rnd() < 0.5 ? -1 : 1;
    const n = 3 + ((rnd() * 3) | 0);
    const step = wide * (0.7 + 1.1 * rnd());
    let [x, y] = [a[0] + (b[0] - a[0]) * f - dy * side * wide * 1.3, a[1] + (b[1] - a[1]) * f + dx * side * wide * 1.3];
    const pts = [[x, y]];
    for (let i = 0; i < n; i++) {
      const z = side * ((i % 2 ? -0.55 : 1) * (0.5 + 0.8 * rnd()) + 0.25); // 从闪电身上岔出来，一折一折往外
      pts.push([(x += (dx - dy * z) * step), (y += (dy + dx * z) * step)]);
    }
    const w = wide * (0.06 + 0.07 * rnd());
    return { pts, half: pts.map((_, i) => (i === 0 || i === n ? 0.02 * w : w * (1.3 - (0.8 * i) / n))), u: pts.map(() => 0), kind: 3 };
  });
}

/** 劈中的地方裂成一圈圈碎片：[{ c 中心, pts 四角, up 飞多久, spin 转多少, far 离落点多远 0..1 }]。拼在一起正好没有缝 */
function stormShards([x, y], r, flat, rnd) {
  const rings = [0.12, 0.42, 0.72, 1];
  const N = 8;
  const turn = rnd() * 7;
  const P = rings.map((q, j) =>
    Array.from({ length: N }, (_, i) => {
      const a = turn + ((i + (j % 2) * 0.5 + (rnd() - 0.5) * 0.55) / N) * Math.PI * 2;
      const k = r * q * (j === 3 ? (i % 2 ? 0.62 : 0.98) + 0.34 * rnd() : 0.85 + 0.3 * rnd()); // 外圈有长有短，像炸裂的边
      return [x + Math.cos(a) * k, y + Math.sin(a) * k * flat];
    }),
  );
  const out = [];
  for (let j = 0; j < 3; j++)
    for (let i = 0; i < N; i++) {
      const n = (i + 1) % N;
      const pts = [P[j][i], P[j][n], P[j + 1][n], P[j + 1][i]];
      const c = [0, 1].map((k) => (pts[0][k] + pts[1][k] + pts[2][k] + pts[3][k]) / 4);
      out.push({ c, pts, far: rings[j], up: (0.6 - 0.26 * rings[j]) * (0.75 + 0.5 * rnd()), spin: (rnd() - 0.5) * 2.6, tip: rnd() * 3 });
    }
  return out.sort((a, b) => a.c[1] - b.c[1]);
}

/** 骨架拼成三角形。一个顶点十三个数：位置 | 往外撑的方向（描边用） | 这一截的朝向 | 这一片的中心 | 横着走到哪 −1 左沿 0 脊 1 右沿 | 顺着走了几个半宽 | 离出发点多远 | 这一片的编号 | 这儿有多粗 */
function stormMesh(ribs, wide, { fat = 1, shake = 0, rnd = Math.random } = {}) {
  const out = [];
  let id = 0;
  for (const { pts: P0, half: H0, u, kind } of ribs) {
    const n = P0.length - 1;
    const pts = P0.map((p, i) => (i && (i < n || kind === 1) ? [p[0] + (rnd() - 0.5) * shake, p[1] + (rnd() - 0.5) * shake] : p));
    const half = H0.map((h) => h * fat * (1 + (rnd() - 0.5) * 0.24));
    const dir = [];
    const len = [];
    for (let i = 0; i < n; i++) {
      const [x, y] = [pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]];
      const l = Math.hypot(x, y) || 1e-6;
      dir.push([x / l, y / l]);
      len.push(l);
    }
    // 每个点左右两只手臂：拐角外侧伸成尖角，里侧不许伸过头
    const arm = pts.map((_, i) => {
      const [a, b] = [dir[Math.max(0, i - 1)], dir[Math.min(n - 1, i)]];
      const m = [a[1] + b[1], -(a[0] + b[0])];
      const q = m[0] * m[0] + m[1] * m[1];
      const k = 2 / Math.max(q, 0.42);
      const turn = a[0] * b[1] - a[1] * b[0];
      const tan = Math.sqrt(Math.max(0, 4 - q) / Math.max(q, 1e-3));
      const inner = i && i < n ? Math.min(1, (0.8 * Math.min(len[i - 1], len[i])) / Math.max(1e-6, half[i] * tan)) : 1;
      return { v: [m[0] * k, m[1] * k], l: turn < 0 ? inner : 1, r: turn > 0 ? inner : 1 };
    });
    let gone = 0;
    for (let i = 0; i < n; i++) {
      const at = (j) => {
        const [p, h, { v, l, r }] = [pts[j], half[j], arm[j]];
        const tip = j === n ? 1.8 : j === 0 ? -0.6 : 0;
        const e = dir[Math.min(j, n - 1)];
        const t = [e[0] * tip, e[1] * tip];
        return [
          [p[0] + v[0] * h * l, p[1] + v[1] * h * l, v[0] * Math.min(1, l + 0.3) + t[0], v[1] * Math.min(1, l + 0.3) + t[1]],
          [p[0], p[1], t[0], t[1]],
          [p[0] - v[0] * h * r, p[1] - v[1] * h * r, -v[0] * Math.min(1, r + 0.3) + t[0], -v[1] * Math.min(1, r + 0.3) + t[1]],
        ];
      };
      const [A, B] = [at(i), at(i + 1)];
      // 长的一截斜着切成几片，散开的时候一片片地飞
      const cuts = Math.max(1, Math.min(4, Math.round(len[i] / (wide * 3.4))));
      const line = Array.from({ length: cuts + 1 }, (_, c) => (c === 0 || c === cuts ? [c / cuts, c / cuts, c / cuts] : [0, 1, 2].map((k) => (c + (rnd() - 0.5) * 0.5 + (k - 1) * 0.16) / cuts)));
      const on = (k, f) => A[k].map((v, j) => v + (B[k][j] - v) * f);
      for (let c = 0; c < cuts; c++)
        for (const [k0, k1] of [
          [0, 1],
          [1, 2],
        ]) {
          const q = [
            [on(k0, line[c][k0]), k0, line[c][k0]],
            [on(k1, line[c][k1]), k1, line[c][k1]],
            [on(k0, line[c + 1][k0]), k0, line[c + 1][k0]],
            [on(k1, line[c + 1][k1]), k1, line[c + 1][k1]],
          ];
          const mid = [0, 1].map((j) => (q[0][0][j] + q[1][0][j] + q[2][0][j] + q[3][0][j]) / 4);
          id++;
          for (const w of [0, 1, 2, 2, 1, 3]) {
            const [p, k, f] = q[w];
            out.push(...p, ...dir[i], ...mid, k - 1, (gone + len[i] * f) / wide, u[i] + (u[i + 1] - u[i]) * f, id, (H0[i] + (H0[i + 1] - H0[i]) * f) / wide);
          }
        }
      gone += len[i];
    }
  }
  return new Float32Array(out);
}
export { stormBolt, stormRoad, stormArcs, stormShards, stormMesh };
