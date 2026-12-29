/* codimg 播放器：把打包的矢量数据画到任意分辨率。不含任何位图，浏览器和 Node 共用同一份代码。
   画面是一张「平面分区」：每块 = 若干闭合曲线 + 一个平涂色或线性渐变，相邻块共用同一条边界。
   光栅化用「有符号面积累加」：每条边把它右侧的颜色差写进累加行，再沿行求前缀和，
   得到的是精确的面积覆盖率抗锯齿——没有接缝，也不依赖浏览器画布的绘制质量。 */
/* 直接喂给解压流，不绕道 Blob：Safari 打开本地文件时，后台线程里读 Blob 会失败 */
async function codimgInflate(b64) {
  // 浏览器自己会解 base64 就让它解；不会的逐个字符搬，不用回调：几 MB 的画，回调要慢十几倍，页面跟着卡住
  let raw;
  if (Uint8Array.fromBase64) raw = Uint8Array.fromBase64(b64);
  else {
    const s = atob(b64);
    raw = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) raw[i] = s.charCodeAt(i);
  }
  const z = new DecompressionStream('deflate-raw');
  const w = z.writable.getWriter();
  w.write(raw).catch(() => {});
  w.close().catch(() => {});
  return new Uint8Array(await new Response(z.readable).arrayBuffer());
}
/* 字节流 → 每块的路径与颜色。
   later（可选）：先只看多大，每块等到真有人要 regions 才解，解完交给它过一遍 */
function codimgParse(raw, later) {
  const hl = new DataView(raw.buffer, raw.byteOffset).getUint32(0, true),
    M = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + hl)));
  if (later) {
    let all;
    return {
      w: M.w,
      h: M.h,
      meta: M,
      get regions() {
        return (all ||= later(codimgParse(raw)).regions);
      },
      open: !!M.a,
      grain: M.grain,
    };
  }
  let o = 4 + hl;
  const [N, T, X, Y, F, C, G, L] = M.s.map((n) => {
    const a = raw.subarray(o, o + n);
    a.p = 0;
    o += n;
    return a;
  });
  const vu = (a) => {
      let v = 0,
        s = 0,
        b;
      do {
        b = a[a.p++];
        v |= (b & 127) << s;
        s += 7;
      } while (b > 127);
      return v;
    },
    vi = (a) => {
      const v = vu(a);
      return v & 1 ? -(v + 1) / 2 : v / 2;
    };
  const R = new Array(M.k),
    q = 1 / M.prec;
  let bx = 0,
    by = 0,
    tn = 0,
    pc = [0, 0, 0];
  for (let r = 0; r < M.k; r++) {
    const loops = [];
    let first = 1,
      x0 = 1e9,
      y0 = 1e9,
      x1 = -1e9,
      y1 = -1e9;
    for (let l = vu(N); l--;) {
      const m = vu(N),
        P = new Float32Array(m * 3);
      let x = bx,
        y = by;
      for (let i = 0; i < m; i++) {
        x += vi(X);
        y += vi(Y);
        if (first) {
          bx = x;
          by = y;
          first = 0;
        }
        const u = (P[i * 3] = x * q),
          v = (P[i * 3 + 1] = y * q);
        P[i * 3 + 2] = (T[tn >> 3] >> (tn & 7)) & 1;
        tn++;
        if (u < x0) x0 = u;
        if (u > x1) x1 = u;
        if (v < y0) y0 = v;
        if (v > y1) y1 = v;
      }
      loops.push(P);
    }
    const c = pc.map((v) => (v + C[C.p++]) & 255),
      s = { loops, box: [x0, y0, x1, y1], c, c1: null, gx: null, gy: null, k: c, a: M.a ? L[r] / 255 : 1 };
    pc = c;
    if (F[r]) {
      // 渐变：两端颜色落在该块沿轴投影的最小 / 最大处 → 换算成 c = k + gx·x + gy·y
      const t = (G[G.p++] / 256) * Math.PI,
        dx = Math.cos(t),
        dy = Math.sin(t);
      let a = 1e9,
        b = -1e9;
      for (const P of loops)
        for (let i = 0; i < P.length; i += 3) {
          const d = P[i] * dx + P[i + 1] * dy;
          if (d < a) a = d;
          if (d > b) b = d;
        }
      s.c1 = c.map((v) => (v + G[G.p++]) & 255);
      s.axis = [dx * a, dy * a, dx * b, dy * b];
      const w = 1 / Math.max(1e-6, b - a);
      s.gx = c.map((v, i) => (s.c1[i] - v) * w * dx);
      s.gy = c.map((v, i) => (s.c1[i] - v) * w * dy);
      s.k = c.map((v, i) => v - (s.c1[i] - v) * w * a);
    }
    R[r] = s;
  }
  return { w: M.w, h: M.h, meta: M, regions: R, open: !!M.a, grain: M.grain };
}
/* 遍历一条闭环。t=1 是曲线经过的锚点，t=0 是光滑控制点（相邻控制点的中点在曲线上）。g 只需提供 moveTo / lineTo / quadraticCurveTo */
function codimgPath(g, P) {
  const m = P.length / 3;
  let s = 0;
  while (s < m && !P[s * 3 + 2]) s++;
  if (s === m) {
    let a = (m - 1) * 3;
    g.moveTo((P[a] + P[0]) / 2, (P[a + 1] + P[1]) / 2);
    for (let i = 0; i < m; i++) {
      a = i * 3;
      const b = ((i + 1) % m) * 3;
      g.quadraticCurveTo(P[a], P[a + 1], (P[a] + P[b]) / 2, (P[a + 1] + P[b + 1]) / 2);
    }
  } else {
    g.moveTo(P[s * 3], P[s * 3 + 1]);
    for (let j = 1; j <= m; j++) {
      const a = ((s + j) % m) * 3,
        p = ((s + j - 1) % m) * 3;
      if (P[a + 2]) {
        if (P[p + 2]) g.lineTo(P[a], P[a + 1]);
      } else {
        const b = ((s + j + 1) % m) * 3;
        if (P[b + 2]) g.quadraticCurveTo(P[a], P[a + 1], P[b], P[b + 1]);
        else g.quadraticCurveTo(P[a], P[a + 1], (P[a] + P[b]) / 2, (P[a + 1] + P[b + 1]) / 2);
      }
    }
  }
}
/* 光栅化到 RGBA。k：每个原图像素对应多少输出像素；ox, oy：原图原点落在输出的哪里；y0..y1 只算这几行（可分条带并行） */
function codimgRaster(art, k, ox, oy, W, H, y0 = 0, y1 = H) {
  const out = new Uint8ClampedArray(W * (y1 - y0) * 4),
    BAND = 64,
    S = W + 2,
    A = new Float32Array(S * BAND * 7),
    REG = art.regions;
  let top = 0,
    bot = 0,
    hasG = 0,
    al = 1,
    c0 = 0,
    c1 = 0,
    c2 = 0,
    g0 = 0,
    g1 = 0,
    g2 = 0,
    h0 = 0,
    h1 = 0,
    h2 = 0,
    px = 0,
    py = 0;
  // 一行之内边从 x=a 匀速走到 x=b。F(u) = 这段里「边在 u 左侧」的平均距离，相邻两格之差就是该格的精确覆盖率
  const line = (xa, ya, xb, yb) => {
    if (ya === yb) return;
    let dir = 1;
    if (ya > yb) {
      let t = xa;
      xa = xb;
      xb = t;
      t = ya;
      ya = yb;
      yb = t;
      dir = -1;
    }
    if (yb <= top || ya >= bot) return;
    const m = (xb - xa) / (yb - ya);
    if (ya < top) {
      xa += m * (top - ya);
      ya = top;
    }
    if (yb > bot) yb = bot;
    let x = xa;
    for (let y = Math.floor(ya); y < yb; y++) {
      const dy = Math.min(y + 1, yb) - Math.max(y, ya),
        xn = x + m * dy,
        d = dy * dir * al,
        a = x < xn ? x : xn,
        b = x < xn ? xn : x;
      x = xn;
      if (a >= W) continue;
      const r = y + 0.5,
        q0 = (c0 + h0 * r) * d,
        q1 = (c1 + h1 * r) * d,
        q2 = (c2 + h2 * r) * d,
        e0 = g0 * d,
        e1 = g1 * d,
        e2 = g2 * d,
        mid = (a + b) / 2,
        s = b - a > 1e-6 ? 0.5 / (b - a) : 0;
      let i = a > 0 ? Math.floor(a) : 0,
        o = ((y - top) * S + i) * 7,
        F = i <= a ? 0 : i >= b ? i - mid : (i - a) * (i - a) * s,
        p = 0;
      for (; ; i++, o += 7) {
        const u = i + 1,
          f = u >= b ? u - mid : (u - a) * (u - a) * s,
          c = f - F,
          v = c - p;
        F = f;
        p = c;
        A[o] += q0 * v;
        A[o + 1] += q1 * v;
        A[o + 2] += q2 * v;
        A[o + 6] += d * v;
        if (hasG) {
          A[o + 3] += e0 * v;
          A[o + 4] += e1 * v;
          A[o + 5] += e2 * v;
        }
        if (i >= b || i >= W) break;
      }
    }
  };
  const g = {
    moveTo(x, y) {
      px = x * k + ox;
      py = y * k + oy;
    },
    lineTo(x, y) {
      x = x * k + ox;
      y = y * k + oy;
      line(px, py, x, y);
      px = x;
      py = y;
    },
    quadraticCurveTo(bx, by, x, y) {
      bx = bx * k + ox;
      by = by * k + oy;
      x = x * k + ox;
      y = y * k + oy;
      const d = Math.abs(px - 2 * bx + x) + Math.abs(py - 2 * by + y),
        n = Math.min(40, Math.ceil(Math.sqrt(d * 2.2))) || 1;
      let ax = px,
        ay = py;
      for (let i = 1; i <= n; i++) {
        const t = i / n,
          u = 1 - t,
          X = i === n ? x : u * u * px + 2 * u * t * bx + t * t * x,
          Y = i === n ? y : u * u * py + 2 * u * t * by + t * t * y;
        line(ax, ay, X, Y);
        ax = X;
        ay = Y;
      }
      px = x;
      py = y;
    },
  };
  for (top = y0; top < y1; top += BAND) {
    bot = Math.min(y1, top + BAND);
    A.fill(0);
    for (const s of REG) {
      const b = s.box;
      if (b[3] * k + oy <= top || b[1] * k + oy >= bot || b[0] * k + ox >= W) continue;
      hasG = s.gx ? 1 : 0;
      al = s.a;
      if (hasG) {
        [g0, g1, g2] = s.gx;
        g0 /= k;
        g1 /= k;
        g2 /= k;
        [h0, h1, h2] = s.gy;
        h0 /= k;
        h1 /= k;
        h2 /= k;
        const fx = 0.5 - ox;
        c0 = s.k[0] + g0 * fx - h0 * oy;
        c1 = s.k[1] + g1 * fx - h1 * oy;
        c2 = s.k[2] + g2 * fx - h2 * oy;
      } else {
        [c0, c1, c2] = s.c;
        g0 = g1 = g2 = h0 = h1 = h2 = 0;
      }
      for (const P of s.loops) codimgPath(g, P);
    }
    for (let y = top; y < bot; y++) {
      let a = 0,
        b = 0,
        c = 0,
        d = 0,
        e = 0,
        f = 0,
        v = 0,
        o = (y - top) * S * 7,
        q = (y - y0) * W * 4;
      for (let x = 0; x < W; x++) {
        a += A[o];
        b += A[o + 1];
        c += A[o + 2];
        d += A[o + 3];
        e += A[o + 4];
        f += A[o + 5];
        v += A[o + 6];
        o += 7;
        const z = v < 0 ? -1 : 1,
          w = v * z,
          n = w > 1e-3 ? z / w : 0;
        out[q] = (a + d * x) * n;
        out[q + 1] = (b + e * x) * n;
        out[q + 2] = (c + f * x) * n;
        out[q + 3] = art.open ? w * 255 : 255;
        q += 4;
      }
    }
  }
  if (art.grain) codimgFilm(art.grain, out, k, ox, oy, W, y0, y1);
  return out;
}

/* >>> 颗粒：没有颗粒的画，生成网页时会去掉这一段
   均匀的胶片颗粒和扫描线不描成图形，只记十几个统计数，画的时候按坐标现算。同一个坐标算出来永远是同一个数，
   所以分条带、分线程画没有接缝，网页和导出的图也一致；颗粒跟着画面一起放大，缩小时自动变淡。
   g.size：颗粒粗细 [横, 竖]，单位是原图像素；g.color：红绿蓝各自独立的部分占多少（0 = 黑白颗粒）；
   g.lines：横向扫描线 { every: 隔几像素一条, even: 多长一段保持整齐, beat: 整齐的部分占多少 }
   loop：每隔这么多像素重复一次，做成能无缝平铺的贴图时用
   返回 dot（每像素 n 个数）和 row（每行 1 个数），均值 0、方差约 1，乘上各自的强弱才是要加的亮度；dim：缩小后淡了多少 */
function codimgGrain(g, k, ox, oy, W, y0, y1, loop) {
  const n = g.color > 0.02 ? 3 : 1,
    L = g.lines,
    dot = new Float32Array(W * (y1 - y0) * n),
    row = new Float32Array(y1 - y0);
  // 坐标 → 一个近似正态的随机数：打散成 32 位，拆成三份相加
  const rnd = (x, y, s) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    h = Math.imul(h ^ (h >>> 16), 2246822519);
    h ^= h >>> 15;
    return ((h & 1023) + ((h >>> 10) & 1023) + ((h >>> 20) & 1023)) / 511.5 - 3;
  };
  // 随机数排在间距 size 的网格上，格子之间用三次样条连起来：放大以后是圆润的颗粒，不是方块
  const tap = (p, size) => {
    const v = p / size - 0.5,
      i = Math.floor(v),
      t = v - i,
      u = 1 - t;
    return [i - 1, (u * u * u) / 6, (3 * t * t * t - 6 * t * t + 4) / 6, (3 * u * u * u - 6 * u * u + 4) / 6, (t * t * t) / 6];
  };
  const field = (seed, c, gain) => {
    let [sx, sy] = g.size.map((s) => Math.max(s, 0.65 / k)); // 缩小显示：一个像素盖住好几颗，按平均后的强弱画
    const [nx, ny] = [sx, sy].map((s) => (loop ? Math.max(1, Math.round(loop / k / s)) : 0)); // 平铺：一圈正好放下整数颗
    if (loop) [sx, sy] = [loop / k / nx, loop / k / ny];
    const lap = (i, n) => (n ? ((i % n) + n) % n : i);
    gain *= 2.086 * Math.sqrt((g.size[0] * g.size[1]) / (sx * sy));
    const i0 = tap((0.5 - ox) / k, sx)[0],
      m = tap((W - 0.5 - ox) / k, sx)[0] - i0 + 4,
      at = new Int32Array(W),
      w = new Float32Array(W * 4),
      r = new Float32Array(m),
      kept = new Map();
    for (let x = 0; x < W; x++) {
      const t = tap((x + 0.5 - ox) / k, sx);
      at[x] = t[0] - i0;
      for (let i = 0; i < 4; i++) w[x * 4 + i] = t[i + 1] * gain;
    }
    const grid = (j) => {
      let a = kept.get(j);
      if (!a) {
        a = new Float32Array(m);
        for (let i = 0; i < m; i++) a[i] = rnd(lap(i0 + i, nx), lap(j, ny), seed);
        kept.set(j, a);
        if (kept.size > 4) kept.delete(kept.keys().next().value);
      }
      return a;
    };
    for (let y = y0, o = c; y < y1; y++) {
      const [j, p, q, s, t] = tap((y + 0.5 - oy) / k, sy),
        A = grid(j),
        B = grid(j + 1),
        C = grid(j + 2),
        D = grid(j + 3);
      for (let i = 0; i < m; i++) r[i] = A[i] * p + B[i] * q + C[i] * s + D[i] * t;
      for (let x = 0, e = 0; x < W; x++, e += 4, o += n) {
        const i = at[x];
        dot[o] += r[i] * w[e] + r[i + 1] * w[e + 1] + r[i + 2] * w[e + 2] + r[i + 3] * w[e + 3];
      }
    }
  };
  if (n === 1) field(1, 0, 1);
  else {
    // 三个通道共有的一份 + 各自的一份
    field(1, 0, Math.sqrt(1 - g.color));
    for (let i = 0; i < dot.length; i += 3) dot[i + 1] = dot[i + 2] = dot[i];
    for (let c = 0; c < 3; c++) field(2 + c, c, Math.sqrt(g.color));
  }
  if (L) {
    const wave = (v, size, seed) => {
      const [i, ...w] = tap(v, size);
      return 1.444 * w.reduce((s, a, j) => s + a * rnd(i + j, 0, seed), 0);
    };
    const thin = Math.max(1, 0.65 / k),
      f = (2 * Math.PI) / L.every,
      dim = k < 1 ? Math.max(0, Math.sin(f / k / 2) / (f / k / 2)) : 1;
    for (let y = y0; y < y1; y++) {
      const v = (y + 0.5 - oy) / k;
      row[y - y0] =
        Math.sqrt((1 - L.beat) / thin) * wave(v, thin, 5) +
        Math.sqrt(L.beat) * dim * (wave(v, L.even, 6) * Math.cos(f * v) + wave(v, L.even, 7) * Math.sin(f * v));
    }
  }
  const dim = g.size.reduce((a, s) => a * Math.sqrt(Math.min(1, (s * k) / 0.65)), 1);
  return { n, dot, row, dim };
}
/* 每一级亮度上有多强：amount 是 9 个结点，按亮度的平方根均匀分布（暗处分得细） */
function codimgTone({ amount }) {
  return Float32Array.from({ length: 256 }, (_, v) => {
    const t = Math.sqrt(v / 255) * 8,
      i = Math.min(7, t | 0);
    return amount[i] + (amount[i + 1] - amount[i]) * (t - i);
  });
}
/* 加了颗粒以后平均会亮多少：暗处减到 0 就减不下去，往亮处走又越走越强，不扣掉的话暗部会发灰 */
function codimgLift(tone, beam, dim) {
  const at = (v) => tone[Math.max(0, Math.min(255, v | 0))] * dim,
    all = (v) => (beam ? Math.hypot(at(v), beam[Math.max(0, Math.min(255, v | 0))]) : at(v));
  return Float32Array.from({ length: 256 }, (_, l) => {
    let s = 0,
      w = 0;
    for (let d = -3; d <= 3; d += 0.25) {
      const p = Math.exp((-d * d) / 2);
      s += p * (Math.max(0, Math.min(255, l + all(l + (all(l) * d) / 2) * d)) - l);
      w += p;
    }
    return s / w;
  });
}
/* 把颗粒加到画好的像素上。强弱按「走到一半时的亮度」查：往亮处的一颗越走越强，往暗处的越走越弱，
   所以暗部是零星的亮点，不是对称的麻点，和真的胶片一样 */
function codimgFilm(g, px, k, ox, oy, W, y0, y1) {
  const { n, dot, row, dim } = codimgGrain(g, k, ox, oy, W, y0, y1),
    tone = codimgTone(g),
    beam = g.lines && codimgTone(g.lines),
    lift = codimgLift(tone, beam, dim);
  for (let y = y0, q = 0, o = 0; y < y1; y++)
    for (let x = 0; x < W; x++, q += 4, o += n) {
      const l = 0.299 * px[q] + 0.587 * px[q + 1] + 0.114 * px[q + 2],
        r = beam ? row[y - y0] : 0,
        d = n > 1 ? 0.299 * dot[o] + 0.587 * dot[o + 1] + 0.114 * dot[o + 2] : dot[o],
        m = Math.max(0, Math.min(255, (l + (tone[l | 0] * d + (beam ? beam[l | 0] * r : 0)) / 2) | 0)),
        a = tone[m],
        b = (beam ? beam[m] * r : 0) - lift[l | 0];
      px[q] += a * dot[o] + b;
      px[q + 1] += a * dot[o + (n > 1 ? 1 : 0)] + b;
      px[q + 2] += a * dot[o + (n > 1 ? 2 : 0)] + b;
    }
}
/* <<< */

/* 取出某一层（分层动态版用）。层号写在 region.layer 上 */
function codimgLayer(art, l) {
  if (l === undefined || l === null) return art;
  const cache = art.cache || (art.cache = {});
  return cache[l] || (cache[l] = { w: art.w, h: art.h, meta: art.meta, open: true, regions: art.regions.filter((s) => s.layer === l) });
}
/* 浏览器端：Worker 池分条带并行光栅化。Worker 被页面安全策略拦下时，剩下的活由主线程接着做完。
   layers（可选）：每块属于第几层的字节表。返回 { art, raster(k, x, y, w, h, put, layer), close() }，每画好一条就回调 put(ImageData, 起始行) */
async function codimgPool(b64, layers) {
  const raw = await codimgInflate(b64);
  const tag = (a) => {
    if (layers)
      a.regions.forEach((s, i) => {
        s.layer = layers[i];
      });
    return a;
  };
  const art = codimgParse(raw, tag); // 画都在后台线程里画，主线程多半用不着解开每一块
  const jobs = new Map();
  let pool = [],
    jid = 0,
    broken = false;
  const src =
    [codimgParse, codimgPath, codimgRaster, codimgLayer, ...(art.grain ? [codimgGrain, codimgTone, codimgLift, codimgFilm] : [])]
      .map(String)
      .join('\n') +
    `;let A;onmessage=e=>{const m=e.data;if(m.raw){A=codimgParse(new Uint8Array(m.raw));if(m.layers)A.regions.forEach((s,i)=>{s.layer=m.layers[i]});return}A.grain=m.grain;const o=codimgRaster(codimgLayer(A,m.layer),m.k,m.x,m.y,m.W,m.H,m.a,m.b);postMessage({id:m.id,o:o.buffer},[o.buffer])}`;
  try {
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    // 每个 Worker 各存一份数据：数据大就少开几个，免得手机内存吃不消
    const n = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1, Math.ceil(24e6 / raw.length)));
    for (let i = 0; i < n; i++) {
      const w = new Worker(url);
      w.onmessage = (e) => {
        const done = jobs.get(e.data.id);
        if (done) done(e.data);
      };
      w.onerror = () => {
        broken = true;
        for (const done of jobs.values()) done(null);
      };
      const own = raw.slice().buffer;
      w.postMessage({ raw: own, layers }, [own]);
      pool.push(w);
    }
  } catch {
    pool = [];
  }
  async function raster(k, x, y, w, h, put, layer) {
    const here = (a, b) => put(new ImageData(codimgRaster(codimgLayer(art, layer), k, x, y, w, h, a, b), w, b - a), a);
    if (!pool.length || broken) {
      for (let a = 0; a < h; a += 256) {
        here(a, Math.min(h, a + 256));
        if (h > 256) await new Promise((r) => setTimeout(r));
      }
      return;
    }
    const n = Math.min(h, pool.length * 3),
      cut = (i) => Math.round((h * i) / n);
    let next = 0;
    await Promise.all(
      pool.map(async (p) => {
        while (next < n) {
          const i = next++,
            a = cut(i),
            b = cut(i + 1);
          if (b <= a) continue;
          const id = ++jid;
          const m = broken
            ? null
            : await new Promise((r) => {
                jobs.set(id, r);
                p.postMessage({ id, k, x, y, W: w, H: h, a, b, layer, grain: art.grain });
              });
          jobs.delete(id);
          if (m) put(new ImageData(new Uint8ClampedArray(m.o), w, b - a), a);
          else here(a, b);
        }
      }),
    );
  }
  // 用完关掉线程省内存；之后再画，由主线程画
  const close = () => {
    for (const w of pool) w.terminate();
    pool = [];
  };
  return { art, raster, close };
}
export { codimgInflate, codimgParse, codimgPath, codimgRaster, codimgGrain, codimgTone, codimgLift, codimgFilm, codimgLayer, codimgPool };
