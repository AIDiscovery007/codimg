/* 敲碎：把一张画的色块变成大小合适、数量可控的碎片，再给两堆碎片配对。
   这几个函数都不碰页面，整段在后台线程里跑（codimgShards），主线程不卡 */

/** 每个格子属于哪个色块。K：一个原图像素分成 K×K 格。相邻色块共用边界，所以正好铺满、不重叠；透明的地方是 -1 */
function codimgIds(art, K) {
  const W = Math.round(art.w * K);
  const H = Math.round(art.h * K);
  const id = new Int32Array(W * H).fill(-1);
  let E = [];
  let px = 0;
  let py = 0;
  const pen = {
    moveTo(x, y) {
      px = x;
      py = y;
    },
    lineTo(x, y) {
      E.push(px, py, x, y);
      px = x;
      py = y;
    },
    quadraticCurveTo(a, b, x, y) {
      const [sx, sy] = [px, py];
      const n = Math.min(12, Math.max(2, Math.ceil(Math.sqrt((Math.abs(sx - 2 * a + x) + Math.abs(sy - 2 * b + y)) * K * 1.5))));
      for (let i = 1; i <= n; i++) {
        const t = i / n;
        const u = 1 - t;
        pen.lineTo(u * u * sx + 2 * u * t * a + t * t * x, u * u * sy + 2 * u * t * b + t * t * y);
      }
    },
  };
  art.regions.forEach((r, n) => {
    if (r.a < 0.04) return;
    E = [];
    for (const L of r.loops) codimgPath(pen, L);
    const y0 = Math.max(0, Math.floor(r.box[1] * K));
    const y1 = Math.min(H, Math.ceil(r.box[3] * K));
    const rows = [];
    for (let y = y0; y < y1; y++) rows.push([]);
    for (let i = 0; i < E.length; i += 4) {
      let [ax, ay, bx, by] = [E[i] * K, E[i + 1] * K, E[i + 2] * K, E[i + 3] * K];
      if (ay === by) continue;
      if (ay > by) [ax, ay, bx, by] = [bx, by, ax, ay];
      const m = (bx - ax) / (by - ay);
      for (let y = Math.max(y0, Math.ceil(ay - 0.5)); y + 0.5 < by && y < y1; y++) rows[y - y0].push(ax + (y + 0.5 - ay) * m);
    }
    rows.forEach((c, j) => {
      if (c.length > 2) c.sort((a, b) => a - b);
      else if (c.length === 2 && c[0] > c[1]) c.reverse();
      for (let i = 0; i + 1 < c.length; i += 2) {
        const a = Math.max(0, Math.ceil(c[i] - 0.5));
        const b = Math.min(W, Math.ceil(c[i + 1] - 0.5));
        const o = (y0 + j) * W;
        if (b > a) id.fill(n, o + a, o + b);
      }
    });
  });
  if (!art.open) {
    // 描稿正好铺满；个别落在两条曲线缝里的格子跟着旁边的走
    for (let i = 1; i < id.length; i++) if (id[i] < 0) id[i] = id[i - 1];
    for (let i = id.length - 2; i >= 0; i--) if (id[i] < 0) id[i] = id[i + 1];
  }
  return { W, H, id };
}

/** 太碎的色块并进颜色最像的邻居，直到剩下 want 块左右；大块再按随机裂纹敲开，像碎玻璃。
    floor：至少要多少片。平涂的图块数少，要和别的画配对时就敲得更碎，不然一片得当几十片用
    返回 { W, H, K, id, n, box: [中心 x, y, 半宽, 半高]×n（原图像素）, color: [r,g,b]×n（0..1）, area: 原图像素² } */
function codimgBreak(art, K, want, seed = 1, floor = 0) {
  const { W, H, id } = codimgIds(art, K);
  const n = art.regions.length;
  const up = new Int32Array(n);
  const area = new Float64Array(n);
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    up[i] = i;
    const r = art.regions[i];
    const [x, y] = [(r.box[0] + r.box[2]) / 2, (r.box[1] + r.box[3]) / 2];
    for (let c = 0; c < 3; c++) col[i * 3 + c] = Math.min(255, Math.max(0, r.gx ? r.k[c] + r.gx[c] * x + r.gy[c] * y : r.c[c]));
  }
  for (const v of id) if (v >= 0) area[v]++;
  // 相邻的格子对，只扫一遍图；之后每一轮只看这张表
  let ea = new Int32Array(1 << 20);
  let eb = new Int32Array(1 << 20);
  let ne = 0;
  const meet = (a, b) => {
    if (ne === ea.length) {
      const grow = (o) => {
        const t = new Int32Array(o.length * 2);
        t.set(o);
        return t;
      };
      ea = grow(ea);
      eb = grow(eb);
    }
    ea[ne] = a;
    eb[ne++] = b;
  };
  for (let y = 0; y < H; y++)
    for (let x = 0, i = y * W; x < W; x++, i++) {
      const a = id[i];
      if (a < 0) continue;
      const b = x + 1 < W ? id[i + 1] : a;
      const c = y + 1 < H ? id[i + W] : a;
      if (b !== a && b >= 0) meet(a, b);
      if (c !== a && c >= 0) meet(a, c);
    }
  const root = (i) => {
    while (up[i] !== i) i = up[i] = up[up[i]];
    return i;
  };
  let alive = 0;
  for (let i = 0; i < n; i++) if (area[i] > 0) alive++;
  const best = new Int32Array(n);
  const cost = new Float32Array(n);
  const total = W * H;
  // 门槛从很小开始翻倍：最碎的先并，形状才不会乱
  let least = 5;
  const enough = total / want / 9; // 小于平均大小九分之一的都并掉，哪怕数量已经够了：太小的飞起来只是噪点
  for (let pass = 0; pass < 14 && (alive > want || least < enough); pass++) {
    best.fill(-1);
    cost.fill(1e9);
    let m = 0;
    for (let i = 0; i < ne; i++) {
      const a = root(ea[i]);
      const b = root(eb[i]);
      if (a === b) continue;
      ea[m] = a;
      eb[m++] = b;
      const sa = area[a] < least;
      const sb = area[b] < least;
      if (!sa && !sb) continue;
      const d =
        Math.abs(col[a * 3] - col[b * 3]) +
        Math.abs(col[a * 3 + 1] - col[b * 3 + 1]) +
        Math.abs(col[a * 3 + 2] - col[b * 3 + 2]) +
        ((area[a] + area[b]) / least) * 3;
      if (sa && d < cost[a]) {
        cost[a] = d;
        best[a] = b;
      }
      if (sb && d < cost[b]) {
        cost[b] = d;
        best[b] = a;
      }
    }
    ne = m;
    let moved = 0;
    for (let a = 0; a < n; a++) {
      if (best[a] < 0 || up[a] !== a || area[a] >= least) continue;
      const b = root(best[a]);
      if (a === b) continue;
      const t = area[a] + area[b];
      for (let c = 0; c < 3; c++) col[b * 3 + c] = (col[b * 3 + c] * area[b] + col[a * 3 + c] * area[a]) / t;
      area[b] = t;
      up[a] = b;
      moved++;
      alive--;
    }
    if (moved < 60) least *= 1.8;
    else least *= 1.25;
  }
  // 大块按随机裂纹敲开：越大的块，敲出来的片越大，飞起来才有大有小
  let s0 = (seed * 2654435761) >>> 0;
  const rnd = () => {
    s0 = (s0 + 0x6d2b79f5) | 0;
    let t = Math.imul(s0 ^ (s0 >>> 15), 1 | s0);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const unit = Math.sqrt(total / want);
  const steps = [1.5, 2.4, 3.8, 5.6];
  const kind = (size) => (size > unit * 26 ? 4 : size > unit * 13 ? 3 : size > unit * 6 ? 2 : size > unit * 2.4 ? 1 : 0);
  let [whole, bits] = [0, 0];
  for (let r = 0; r < n; r++) {
    if (up[r] !== r || !area[r]) continue;
    const c = kind(Math.sqrt(area[r]));
    if (c) bits += area[r] / (unit * steps[c - 1]) ** 2;
    else whole++;
  }
  const finer = Math.min(1, Math.sqrt(bits / Math.max(1, floor - whole)));
  const grids = steps.map((g) => {
    const G = Math.max(3, unit * g * finer);
    const gw = Math.ceil(W / G) + 2;
    const gh = Math.ceil(H / G) + 2;
    return { G, gw, jx: Float32Array.from({ length: gw * gh }, rnd), jy: Float32Array.from({ length: gw * gh }, rnd) };
  });
  const cell = (g, x, y) => {
    const { G, gw, jx, jy } = g;
    const [a, b] = [Math.floor(x / G), Math.floor(y / G)];
    let d = 1e12;
    let k = 0;
    for (let v = b > 0 ? b - 1 : 0; v <= b + 1; v++)
      for (let u = a > 0 ? a - 1 : 0; u <= a + 1; u++) {
        const q = v * gw + u;
        const e = ((u + jx[q]) * G - x) ** 2 + ((v + jy[q]) * G - y) ** 2;
        if (e < d) {
          d = e;
          k = q;
        }
      }
    return k + 1;
  };
  const x0 = new Int32Array(n).fill(1e9);
  const x1 = new Int32Array(n).fill(-1);
  const y0 = new Int32Array(n).fill(1e9);
  const y1 = new Int32Array(n).fill(-1);
  for (let y = 0, i = 0; y < H; y++)
    for (let x = 0; x < W; x++, i++) {
      if (id[i] < 0) continue;
      const r = (id[i] = root(id[i]));
      if (x < x0[r]) x0[r] = x;
      if (x > x1[r]) x1[r] = x;
      if (y < y0[r]) y0[r] = y;
      if (y > y1[r]) y1[r] = y;
    }
  /** 这一块要不要敲、敲多大：0 不敲 */
  const crack = new Int8Array(n);
  for (let r = 0; r < n; r++) {
    if (up[r] !== r || !area[r]) continue;
    const size = Math.sqrt(area[r]);
    const long = Math.max(x1[r] - x0[r], y1[r] - y0[r]);
    crack[r] = kind(size) || (long > unit * 7 ? 1 : 0);
  }
  const no = new Map();
  const [bx0, by0, bx1, by1, of, cells] = [[], [], [], [], [], []];
  const out = new Uint32Array(W * H);
  let lastKey = -1;
  let lastK = 0;
  for (let y = 0, i = 0; y < H; y++) {
    lastKey = -1;
    for (let x = 0; x < W; x++, i++) {
      const r = id[i];
      if (r < 0) {
        out[i] = 0xffffffff;
        continue;
      }
      const key = crack[r] ? r * 1e6 + cell(grids[crack[r] - 1], x, y) : r * 1e6;
      let k;
      if (key === lastKey) k = lastK;
      else {
        k = no.get(key);
        if (k === undefined) {
          no.set(key, (k = of.length));
          of.push(r);
          bx0.push(x);
          bx1.push(x);
          by0.push(y);
          by1.push(y);
          cells.push(0);
        }
        lastKey = key;
        lastK = k;
      }
      if (x < bx0[k]) bx0[k] = x;
      if (x > bx1[k]) bx1[k] = x;
      by1[k] = y;
      cells[k]++;
      out[i] = k;
    }
  }
  const N = of.length;
  const box = new Float32Array(N * 4);
  const color = new Float32Array(N * 3);
  const size = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    box.set([(bx0[k] + bx1[k] + 1) / 2 / K, (by0[k] + by1[k] + 1) / 2 / K, (bx1[k] - bx0[k] + 1) / 2 / K, (by1[k] - by0[k] + 1) / 2 / K], k * 4);
    for (let c = 0; c < 3; c++) color[k * 3 + c] = col[of[k] * 3 + c] / 255;
    size[k] = cells[k] / K / K;
  }
  return { W, H, K, id: out, n: N, box, color, area: size };
}

/** 掰碎：和 codimgBreak 一样把画分成碎片，但每片都是差不多大的一小块，不是细条，也没有特别大的。碎片变形用这个。
    做法：先认出一片片的料子（颜色相近的连成一片，颗粒、毛、噪点都算在里面），再按裂纹把料子敲开，最后把太小太细的并回去；
    并给谁看颜色像不像、贴着的边长不长、并完是不是还紧凑。
    paper：[r,g,b]，画四边要是都是这个颜色，从边上连进来的这片底就不算碎片（编号 0xfffffffe），plain 为 true
    返回的比 codimgBreak 多：plain，unit 一片平均多宽（格），frame 碎片占的范围 [左, 上, 右, 下]，focus 焦点（都是原图像素） */
function codimgChunk(art, K, want, seed = 1, { paper } = {}) {
  const { W, H, id } = codimgIds(art, K);
  const R = art.regions;
  const n0 = R.length;
  const near = (r) => {
    const { c, gx, gy, k, box } = R[r];
    const at = (i) => (gx ? k[i] + (gx[i] * (box[0] + box[2])) / 2 + (gy[i] * (box[1] + box[3])) / 2 : c[i]);
    return Math.abs(at(0) - paper[0]) < 11 && Math.abs(at(1) - paper[1]) < 11 && Math.abs(at(2) - paper[2]) < 11;
  };
  let plain = false;
  if (paper && !art.open) {
    const like = Uint8Array.from({ length: n0 }, (_, r) => (near(r) ? 1 : 0));
    const rim = [];
    for (let x = 0; x < W; x++) rim.push(x, (H - 1) * W + x);
    for (let y = 1; y < H - 1; y++) rim.push(y * W, y * W + W - 1);
    const st = rim.filter((i) => like[id[i]]);
    plain = st.length > rim.length * 0.92;
    if (plain) {
      for (const i of st) id[i] = -2;
      while (st.length) {
        const i = st.pop();
        const x = i % W;
        for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W])
          if (j >= 0 && j < id.length && id[j] >= 0 && like[id[j]]) {
            id[j] = -2;
            st.push(j);
          }
      }
    }
  }
  let total = 0;
  const raw = new Float64Array(n0);
  for (const r of id)
    if (r >= 0) {
      raw[r]++;
      total++;
    }
  if (!total) throw new Error('这张画整个是一种颜色，没有东西可以碎');
  // 焦点：明暗反差最集中的一小片，多半是眼睛、脸；往中间略偏
  const g = 48 / Math.max(W, H);
  const [gw, gh] = [Math.ceil(W * g), Math.ceil(H * g)];
  const [m1, m2, mc] = [new Float64Array(gw * gh), new Float64Array(gw * gh), new Float64Array(gw * gh)];
  const lum = Float32Array.from(R, ({ c, gx, gy, k, box }) =>
    [0.3, 0.6, 0.1].reduce((t, w, i) => t + w * (gx ? k[i] + (gx[i] * (box[0] + box[2]) + gy[i] * (box[1] + box[3])) / 2 : c[i]), 0),
  );
  for (let y = 0, i = 0; y < H; y++)
    for (let x = 0; x < W; x++, i++) {
      if (id[i] < 0) continue;
      const q = Math.floor(y * g) * gw + Math.floor(x * g);
      const l = lum[id[i]];
      m1[q] += l;
      m2[q] += l * l;
      mc[q]++;
    }
  const busy = m1.map((v, q) => (mc[q] ? Math.sqrt(Math.max(0, m2[q] / mc[q] - (v / mc[q]) ** 2)) * Math.min(1, mc[q] * g * g) : 0));
  let [top, focus] = [-1, [0, 0]];
  for (let y = 0; y < gh; y++)
    for (let x = 0; x < gw; x++) {
      let [a, t] = [0, 0];
      for (let v = Math.max(-4, -y); v <= 4 && y + v < gh; v++)
        for (let u = Math.max(-4, -x); u <= 4 && x + u < gw; u++) {
          const e = Math.exp(-(u * u + v * v) / 8);
          a += busy[(y + v) * gw + x + u] * e;
          t += e;
        }
      a *= Math.exp(-3.5 * ((x + 0.5) / gw - 0.5) ** 2 - 4.5 * ((y + 0.5) / gh - 0.4) ** 2) / Math.max(t, 18);
      if (a > top) [top, focus] = [a, [(x + 0.5) / g / K, (y + 0.5) / g / K]];
    }
  const unit = Math.sqrt((total / want) * 0.5); // 并的时候总会多并掉一些，照着小一点的尺寸来，最后的片数才差不多
  const full = unit * unit;
  const seek = (up, i) => {
    while (up[i] !== i) i = up[i] = up[up[i]];
    return i;
  };
  /** 编号图里挨着的格子对，每对边界一条 */
  const link = () => {
    let [ea, eb, n] = [new Int32Array(1 << 20), new Int32Array(1 << 20), 0];
    const meet = (a, b) => {
      if (n === ea.length)
        [ea, eb] = [ea, eb].map((o) => {
          const t = new Int32Array(n * 2);
          t.set(o);
          return t;
        });
      ea[n] = a;
      eb[n++] = b;
    };
    for (let y = 0, i = 0; y < H; y++)
      for (let x = 0; x < W; x++, i++) {
        const a = id[i];
        if (a < 0) continue;
        if (x + 1 < W && id[i + 1] !== a && id[i + 1] >= 0) meet(a, id[i + 1]);
        if (y + 1 < H && id[i + W] !== a && id[i + W] >= 0) meet(a, id[i + W]);
      }
    return { a: ea, b: eb, l: new Int32Array(ea.length).fill(1), n };
  };
  /** 同一对的边合成一条，记下贴着多长。开放寻址的散列表，比 Map 快十倍 */
  const pack = (E, up) => {
    let bits = 10;
    while (1 << bits < E.n * 1.6) bits++;
    const slot = new Int32Array(1 << bits);
    const mask = (1 << bits) - 1;
    let m = 0;
    for (let i = 0; i < E.n; i++) {
      let [a, b] = [seek(up, E.a[i]), seek(up, E.b[i])];
      if (a === b) continue;
      if (a > b) [a, b] = [b, a];
      let h = (Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca6b)) >>> (32 - bits);
      while (slot[h] && (E.a[slot[h] - 1] !== a || E.b[slot[h] - 1] !== b)) h = (h + 1) & mask;
      const l = E.l[i];
      if (slot[h]) E.l[slot[h] - 1] += l;
      else {
        E.a[m] = a;
        E.b[m] = b;
        E.l[m++] = l;
        slot[h] = m;
      }
    }
    E.n = m;
  };
  const off = (c, a, b) => Math.abs(c[a * 3] - c[b * 3]) + Math.abs(c[a * 3 + 1] - c[b * 3 + 1]) + Math.abs(c[a * 3 + 2] - c[b * 3 + 2]);
  // 料子：从颜色最像的一对开始连。大块之间要很像才连，小的颗粒放宽
  const own = new Float32Array(n0 * 3);
  R.forEach((r, i) => {
    for (let c = 0; c < 3; c++) own[i * 3 + c] = Math.min(255, Math.max(0, r.gx ? r.k[c] + (r.gx[c] * (r.box[0] + r.box[2]) + r.gy[c] * (r.box[1] + r.box[3])) / 2 : r.c[c]));
  });
  const sort = Int32Array.from({ length: n0 }, (_, i) => i);
  const parts = new Int32Array(n0).fill(1);
  const mass = raw.slice();
  {
    const tint = own.slice();
    const E = link();
    pack(E, sort);
    const key = new Float32Array(E.n);
    for (let i = 0; i < E.n; i++) key[i] = off(tint, E.a[i], E.b[i]);
    for (const i of new Uint32Array(E.n).map((_, i) => i).sort((a, b) => key[a] - key[b])) {
      if (key[i] > 130) break;
      const [a, b] = [seek(sort, E.a[i]), seek(sort, E.b[i])];
      if (a === b || off(tint, a, b) > (Math.min(mass[a], mass[b]) < full * 0.5 ? 110 : 34)) continue;
      const t = mass[a] + mass[b];
      for (let c = 0; c < 3; c++) tint[b * 3 + c] = (tint[b * 3 + c] * mass[b] + tint[a * 3 + c] * mass[a]) / t;
      mass[b] = t;
      parts[b] += parts[a];
      sort[a] = b;
    }
  }
  const src = id.slice(); // 每格原来是哪个色块，算颜色用
  const cells = new Float64Array(n0);
  const ext = [new Int32Array(n0).fill(1e9), new Int32Array(n0).fill(-1), new Int32Array(n0).fill(1e9), new Int32Array(n0).fill(-1)];
  const bound = ([x0, x1, y0, y1], r, x, y) => {
    if (x < x0[r]) x0[r] = x;
    if (x > x1[r]) x1[r] = x;
    if (y < y0[r]) y0[r] = y;
    if (y > y1[r]) y1[r] = y;
  };
  for (let y = 0, i = 0; y < H; y++)
    for (let x = 0; x < W; x++, i++) {
      if (id[i] < 0) continue;
      const r = (id[i] = seek(sort, id[i]));
      cells[r]++;
      bound(ext, r, x, y);
    }
  let s0 = (seed * 2654435761) >>> 0;
  const rnd = () => {
    s0 = (s0 + 0x6d2b79f5) | 0;
    let t = Math.imul(s0 ^ (s0 >>> 15), 1 | s0);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // 三种裂纹：越大的一整块，敲出来的片稍大些，但最多两倍宽，整张画才像一种东西碎的
  const steps = [1.05, 1.4, 1.9];
  let guess = 0;
  const crack = new Int8Array(n0);
  for (let r = 0; r < n0; r++) {
    if (!cells[r]) continue;
    const size = Math.sqrt(cells[r]) / unit;
    const long = Math.max(ext[1][r] - ext[0][r], ext[3][r] - ext[2][r]) / unit;
    crack[r] = size > 14 ? 3 : size > 6 ? 2 : long > 1.7 ? 1 : 0;
    guess += cells[r] / (unit * unit * (crack[r] ? steps[crack[r] - 1] ** 2 : 1.7));
  }
  const finer = Math.min(1, Math.sqrt(guess / want)); // 平涂的画全是大块，要敲得更密才够数
  const grids = steps.map((g) => {
    const G = Math.max(2, unit * g * finer);
    const gw = Math.ceil(W / G) + 2;
    const gh = Math.ceil(H / G) + 2;
    return { G, gw, gh, jx: Float32Array.from({ length: gw * gh }, rnd), jy: Float32Array.from({ length: gw * gh }, rnd) };
  });
  // 有颗粒的料子裂口毛糙，像掰开的饼干；平涂的裂口是直的，像玻璃
  const rough = Float32Array.from({ length: n0 }, (_, r) => (cells[r] ? unit * 0.4 * Math.min(1, (parts[r] / cells[r]) * full * 0.35) : 0));
  const fray = Float32Array.from({ length: 4096 }, () => rnd() - 0.5);
  const fine = 2.3 / unit;
  const wave = (x, y, z) => {
    const [a, b] = [Math.floor(x), Math.floor(y)];
    const [u, v] = [x - a, y - b];
    const f = (p, q) => fray[((p * 57 + q * 113 + z) & 4095) >>> 0];
    return (f(a, b) * (1 - u) + f(a + 1, b) * u) * (1 - v) + (f(a, b + 1) * (1 - u) + f(a + 1, b + 1) * u) * v;
  };
  const cell = ({ G, gw, gh, jx, jy }, x0, y0, by) => {
    const x = by ? Math.min(W, Math.max(0, x0 + wave(x0 * fine, y0 * fine, 0) * by)) : x0;
    const y = by ? Math.min(H, Math.max(0, y0 + wave(x0 * fine, y0 * fine, 999) * by)) : y0;
    const [a, b] = [Math.floor(x / G), Math.floor(y / G)];
    let [d, k] = [1e12, 0];
    for (let v = b > 0 ? b - 1 : 0; v <= b + 1; v++)
      for (let u = a > 0 ? a - 1 : 0; u <= a + 1; u++) {
        const q = v * gw + u;
        const e = ((u + jx[q]) * G - x) ** 2 + ((v + jy[q]) * G - y) ** 2;
        if (e < d) {
          d = e;
          k = q;
        }
      }
    return k + 1;
  };
  // 切开以后重新编号：这时每一块都不比一片大多少
  const no = new Map();
  const above = new Float64Array(W).fill(-1); // 上一行每格的键：多半和这一格一样，不用查表
  let n = 0;
  for (let y = 0, i = 0; y < H; y++) {
    let [key, k] = [-1, 0];
    for (let x = 0; x < W; x++, i++) {
      const r = id[i];
      if (r < 0) {
        above[x] = -1;
        continue;
      }
      const q = r * 4e6 + (crack[r] ? cell(grids[crack[r] - 1], x, y, rough[r]) : 0);
      if (q !== key) {
        key = q;
        if (above[x] === q) k = id[i - W];
        else if ((k = no.get(q)) === undefined) no.set(q, (k = n++));
      }
      above[x] = q;
      id[i] = k;
    }
  }
  const up = Int32Array.from({ length: n }, (_, i) => i);
  const area = new Float64Array(n);
  const rim = new Float64Array(n);
  const box = [new Int32Array(n).fill(1e9), new Int32Array(n).fill(-1), new Int32Array(n).fill(1e9), new Int32Array(n).fill(-1)];
  const col = new Float32Array(n * 3);
  const slope = Uint8Array.from(R, (r) => (r.gx ? 1 : 0));
  for (let y = 0, i = 0; y < H; y++)
    for (let x = 0; x < W; x++, i++) {
      const a = id[i];
      if (a < 0) continue;
      area[a]++;
      bound(box, a, x, y);
      const r = src[i];
      if (slope[r]) {
        const { gx, gy, k } = R[r];
        for (let c = 0; c < 3; c++) col[a * 3 + c] += Math.min(255, Math.max(0, k[c] + (gx[c] * x + gy[c] * y) / K));
      } else {
        col[a * 3] += own[r * 3];
        col[a * 3 + 1] += own[r * 3 + 1];
        col[a * 3 + 2] += own[r * 3 + 2];
      }
    }
  for (let i = 0; i < n * 3; i++) col[i] /= area[Math.floor(i / 3)];
  const root = (i) => seek(up, i);
  const E = link();
  const best = new Int32Array(n);
  const cost = new Float32Array(n);
  let alive = n;
  // 门槛从小往大涨：最碎的先并，形状才不会乱。太细的（平均不到三分之一片宽）不管多大都要并
  let least = Math.max(3, full / 40);
  for (let pass = 0; pass < 24; pass++) {
    pack(E, up);
    // 周长：和别的碎片贴着的边加起来
    rim.fill(0);
    for (let i = 0; i < E.n; i++) {
      rim[E.a[i]] += E.l[i];
      rim[E.b[i]] += E.l[i];
    }
    for (let i = 0; i < n; i++) if (up[i] === i) rim[i] = Math.max(rim[i], 2 * Math.sqrt(area[i]));
    best.fill(-1);
    cost.fill(1e9);
    const slim = unit * 0.3 * Math.min(1, least / (full * 0.4));
    const small = (a) => area[a] < least || (area[a] * 2) / rim[a] < slim;
    for (let i = 0; i < E.n; i++) {
      const [a, b, l] = [E.a[i], E.b[i], E.l[i]];
      const [sa, sb] = [small(a), small(b)];
      if (!sa && !sb) continue;
      const sum = area[a] + area[b];
      const wide = Math.max(Math.max(box[1][a], box[1][b]) - Math.min(box[0][a], box[0][b]), Math.max(box[3][a], box[3][b]) - Math.min(box[2][a], box[2][b])) + 1;
      const d =
        off(col, a, b) +
        Math.max(0, wide / Math.sqrt(sum) - 1.3) * 45 +
        Math.max(0, wide / unit - 1.6) * 60 +
        (sum / full) * 22;
      if (sum > full * 3.6 && Math.min(area[a], area[b]) > full * 0.12) continue; // 并出来太大
      const da = d - (l / rim[a]) * 90;
      const db = d - (l / rim[b]) * 90;
      if (sa && da < cost[a]) {
        cost[a] = da;
        best[a] = b;
      }
      if (sb && db < cost[b]) {
        cost[b] = db;
        best[b] = a;
      }
    }
    let moved = 0;
    for (let a = 0; a < n; a++) {
      if (best[a] < 0 || up[a] !== a) continue;
      const b = root(best[a]);
      const t = area[a] + area[b];
      if (a === b || (b !== best[a] && t > full * 2.4)) continue;
      for (let c = 0; c < 3; c++) col[b * 3 + c] = (col[b * 3 + c] * area[b] + col[a * 3 + c] * area[a]) / t;
      area[b] = t;
      up[a] = b;
      for (const [k, f] of [[0, Math.min], [1, Math.max], [2, Math.min], [3, Math.max]]) box[k][b] = f(box[k][a], box[k][b]); // prettier-ignore
      moved++;
      alive--;
    }
    if (least >= full * 0.4 && (alive <= want || least > full * 1.2) && moved < alive * 0.004) break;
    if (least < full * 0.4 || alive > want) least *= moved < alive * 0.01 ? 1.7 : 1.3;
  }
  const tell = new Int32Array(n).fill(-1);
  let N = 0;
  for (let i = 0; i < n; i++) if (up[i] === i) tell[i] = N++;
  const to = Uint32Array.from({ length: n }, (_, i) => tell[root(i)]);
  const out = new Uint32Array(W * H);
  for (let i = 0; i < out.length; i++) out[i] = id[i] >= 0 ? to[id[i]] : id[i] === -2 ? 0xfffffffe : 0xffffffff;
  const [b, color, size] = [new Float32Array(N * 4), new Float32Array(N * 3), new Float32Array(N)];
  const frame = [1e9, 1e9, -1, -1];
  for (let i = 0; i < n; i++) {
    const k = tell[i];
    if (k < 0) continue;
    const [x0, x1, y0, y1] = box.map((v) => v[i]);
    b.set([(x0 + x1 + 1) / 2 / K, (y0 + y1 + 1) / 2 / K, (x1 - x0 + 1) / 2 / K, (y1 - y0 + 1) / 2 / K], k * 4);
    for (let c = 0; c < 3; c++) color[k * 3 + c] = col[i * 3 + c] / 255;
    size[k] = area[i] / K / K;
    frame[0] = Math.min(frame[0], x0 / K);
    frame[1] = Math.min(frame[1], y0 / K);
    frame[2] = Math.max(frame[2], (x1 + 1) / K);
    frame[3] = Math.max(frame[3], (y1 + 1) / K);
  }
  return { W, H, K, id: out, n: N, box: b, color, area: size, plain, unit, frame, focus };
}

/** 细节最密的地方，多半是脸：碎片越小的地方权重越大，往中间略偏 */
function codimgFocus({ box, area, n }, w, h) {
  const G = 24;
  const gw = Math.ceil(G * Math.sqrt(w / h)) + 1;
  const gh = Math.ceil(G * Math.sqrt(h / w)) + 1;
  const g = new Float32Array(gw * gh);
  for (let i = 0; i < n; i++) g[Math.min(gh - 1, Math.floor((box[i * 4 + 1] / h) * gh)) * gw + Math.min(gw - 1, Math.floor((box[i * 4] / w) * gw))] += 1 / (1 + area[i] * 0.02);
  let top = 0;
  let at = [0.5, 0.42];
  for (let y = 0; y < gh; y++)
    for (let x = 0; x < gw; x++) {
      let s = 0;
      for (let v = -2; v <= 2; v++)
        for (let u = -2; u <= 2; u++) if (g[(y + v) * gw + x + u] && x + u >= 0 && x + u < gw) s += g[(y + v) * gw + x + u] / (1 + u * u + v * v);
      const [dx, dy] = [(x + 0.5) / gw - 0.5, (y + 0.5) / gh - 0.42];
      s *= Math.exp(-(dx * dx + dy * dy) * 3.2);
      if (s > top) {
        top = s;
        at = [(x + 0.5) / gw, (y + 0.5) / gh];
      }
    }
  return [at[0] * w, at[1] * h];
}

/** 配对：两堆碎片同时沿差异最大的方向（位置、颜色、大小）对半分，一直分到一对一。数量不等时，一片会裂成几片。
    A、B：{ n, f: Float32Array(n×D) }，返回 Uint32Array [a0, b0, a1, b1, …] */
function codimgMatch(A, B, D) {
  const a = Uint32Array.from({ length: A.n }, (_, i) => i);
  const b = Uint32Array.from({ length: B.n }, (_, i) => i);
  const out = [];
  const st = [[0, a.length, 0, b.length]];
  /** 只要第 k 小的左边都不比它大，不必整个排好 */
  const split = (q, S, dim, lo, hi, k) => {
    const v = (i) => S.f[q[i] * D + dim];
    hi--;
    while (hi > lo) {
      const p = v((lo + hi) >> 1);
      let [i, j] = [lo, hi];
      while (i <= j) {
        while (v(i) < p) i++;
        while (v(j) > p) j--;
        if (i <= j) {
          const t = q[i];
          q[i++] = q[j];
          q[j--] = t;
        }
      }
      if (k <= j) hi = j;
      else if (k >= i) lo = i;
      else return;
    }
  };
  while (st.length) {
    const [a0, a1, b0, b1] = st.pop();
    const [na, nb] = [a1 - a0, b1 - b0];
    if (na === 1 || nb === 1) {
      for (let i = 0; i < Math.max(na, nb); i++) out.push(a[na === 1 ? a0 : a0 + i], b[nb === 1 ? b0 : b0 + i]);
      continue;
    }
    let dim = 0;
    let top = -1;
    for (let d = 0; d < D; d++) {
      let s = 0;
      for (const [S, q, lo, hi] of [
        [A, a, a0, a1],
        [B, b, b0, b1],
      ]) {
        let [m, v, c] = [0, 0, 0];
        const step = Math.max(1, (hi - lo) >> 6);
        for (let i = lo; i < hi; i += step) {
          const t = S.f[q[i] * D + d];
          m += t;
          v += t * t;
          c++;
        }
        s += v / c - (m / c) ** 2;
      }
      if (s > top) {
        top = s;
        dim = d;
      }
    }
    const ma = a0 + (na >> 1);
    const mb = b0 + (nb >> 1);
    split(a, A, dim, a0, a1, ma);
    split(b, B, dim, b0, b1, mb);
    st.push([a0, ma, b0, mb], [ma, a1, mb, b1]);
  }
  return Uint32Array.from(out);
}

/** 后台线程：敲碎、配对。被页面安全策略拦下时，在主线程里照样做完 */
const codimgShards = (() => {
  let crew = []; // 后台线程，null 是开不了
  let no = 0;
  const wait = new Map();
  const fns = [codimgInflate, codimgParse, codimgPath, codimgIds, codimgBreak, codimgChunk, codimgFocus, codimgMatch];
  const main = async (m) => {
    if (m.data) {
      const art = codimgParse(await codimgInflate(m.data));
      const s = m.opt ? codimgChunk(art, m.K, m.want, m.seed, m.opt) : codimgBreak(art, m.K, m.want, m.seed, m.floor);
      s.focus ||= codimgFocus(s, art.w, art.h);
      s.blocks = art.regions.length;
      return s;
    }
    return codimgMatch(m.A, m.B, m.D);
  };
  /** 开一个线程；开不了返回 null，以后都在主线程里做 */
  const hire = () => {
    try {
      const w = new Worker(
        URL.createObjectURL(
          new Blob(
            [
              fns.map(String).join('\n') +
                `;const main=${main};onmessage=async(e)=>{try{const r=await main(e.data);postMessage({no:e.data.no,r},r.id?[r.id.buffer,r.box.buffer,r.color.buffer,r.area.buffer]:[r.buffer])}catch(x){postMessage({no:e.data.no,x:x.message||String(x)})}}`,
            ],
            { type: 'text/javascript' },
          ),
        ),
      );
      w.jobs = 0;
      w.onmessage = ({ data }) => {
        const job = wait.get(data.no);
        if (!job) return; // 另一个线程出过错，这件活已经在主线程重做了
        const [ok, bad] = job;
        wait.delete(data.no);
        w.jobs--;
        data.x ? bad(new Error(data.x)) : ok(data.r);
      };
      w.onerror = () => {
        crew = null;
        for (const [, , again] of wait.values()) again();
        wait.clear();
      };
      return w;
    } catch {
      return null;
    }
  };
  const run = (msg) => {
    const here = () => main(msg);
    let w = crew?.find((v) => !v.jobs);
    // 两张画一起敲：都在忙就再开一个，最多两个
    if (!w && crew && crew.length < ((navigator.hardwareConcurrency || 2) > 3 ? 2 : 1)) {
      w = hire();
      if (w) crew.push(w);
      else if (!crew.length) crew = null;
    }
    if (!crew) return here();
    w ||= crew.reduce((a, b) => (b.jobs < a.jobs ? b : a));
    return new Promise((ok, bad) => {
      msg.no = ++no;
      w.jobs++;
      wait.set(msg.no, [ok, bad, () => here().then(ok, bad)]);
      w.postMessage(msg);
    });
  };
  return {
    /** 敲碎一张画。data：描稿数据；K：格子精度；want：想要多少片；floor：至少多少片。给了 opt 就改用 codimgChunk 掰 */
    crack: (data, K, want, seed, floor = 0, opt) => run({ data, K, want, seed, floor, opt }),
    match: (A, B, D) => run({ A, B, D }),
    close() {
      for (const w of crew || []) w.terminate();
      crew = [];
    },
  };
})();
