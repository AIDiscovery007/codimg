/* 落雪。雪分三样：积在边上的一条条雪檐（有高度，会长、会塌、会滑），铺在朝上的面上的雪（一张小厚度图），
   飘着的和掉下来的（粒子）。它们长什么样在 look.js，这里管雪在哪、多厚、怎么动、出什么声。
   长度一律以画的长边为 1 */
codimgStage(async (kit) => {
  const { gl, spec, clamp, mix } = kit;
  const soft = (a, b, x) => {
    const t = clamp((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  const rnd = kit.rng(spec.seed * 97 + 5);
  const land = await kit.blob('land');
  const S = codimgSnow(kit, spec, land);
  const { LONG, ROW } = S;
  const [aw, ah] = S.size;
  let base = await kit.first();
  S.survey(base);

  /* ── 画里每一处多近、站不站得住雪 ── */
  const [gw, gh] = spec.land;
  const spot = (x, y) => (clamp(((y / ah) * gh) | 0, 0, gh - 1) * gw + clamp(((x / aw) * gw) | 0, 0, gw - 1)) * 4;
  const nearAt = (x, y) => (land[spot(x, y)] / 255) ** 2;
  const holds = (x, y) => land[spot(x, y) + 1] / 255;
  /** 雪在这块面上往哪边滑、多有劲：越陡越有劲，平的是 0 */
  const slope = (x, y) => {
    const i = spot(x, y);
    const up = land[i + 2] / 255;
    return [(land[i + 3] / 127.5 - 1) * up, 1 - up * up];
  };
  const floor = spec.floor || [0, 0, 0];
  const ground = (x, y) => floor[1] > 0 && Math.abs((x * floor[0] + y * floor[1] + floor[2]) / nearAt(x, y) - 1) < 0.16;
  const fade = await kit.blob('fade'); // 地上哪儿积不住雪：白纸、圈掉的水面，往外慢慢淡出去
  const bed = await codimgBed(kit, spec, S, fade);
  if (fade) for (let y = 0, i = 0; y < gh; y++) for (let x = 0; x < gw; x++, i++) if (ground(((x + 0.5) / gw) * aw, ((y + 0.5) / gh) * ah)) land[i * 4 + 1] *= fade[i] / 255;
  const { close } = bed;

  /* ── 边上的雪：一条线上一串点，H 是现在多厚，TOP 是积满多厚 ── */
  const rims = [];
  const fine = 1 / bed.N; // 点的间隔
  const many = (r) => Math.max(3, Math.floor(((r[2] - 1) * r[1]) / fine) + 1);
  const count = spec.rims.reduce((n, r) => n + many(r), 0);
  const rows = Math.ceil((count + 5) / ROW);
  const [H, TOP] = [new Float32Array(ROW * rows), new Float32Array(ROW * rows)];
  const rimH = kit.tex(ROW, rows, { format: 'r32f', filter: 'nearest', data: H });
  const [rimA, rimB] = await (async () => {
    const raw = await kit.blob('rims');
    const all = spec.rims.reduce((n, r) => n + r[2], 0);
    const ys = new Uint16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + all * 2));
    const [open, rel] = [raw.subarray(all * 2), raw.subarray(all * 3)];
    const [A, B] = [new Float32Array(ROW * rows * 4), new Float32Array(ROW * rows * 4)];
    let [at, from] = [0, 0];
    for (const rim of spec.rims) {
      const [x, wide, m, near, sure] = rim;
      const n = many(rim);
      /** 原来几个像素一个点，插成一格一个点 */
      const line = (get) => {
        const a = Float32Array.from({ length: m }, (_, i) => get(from + i));
        return Float32Array.from({ length: n }, (_, i) => {
          const t = Math.min(m - 1.001, (i * fine) / wide);
          const k = Math.floor(t);
          const [p, q, r, s] = [a[Math.max(0, k - 1)], a[k], a[k + 1], a[Math.min(m - 1, k + 2)]];
          const u = t - k;
          return q + 0.5 * u * (r - p + u * (2 * p - 5 * q + 4 * r - s + u * (3 * (q - r) + s - p)));
        });
      };
      const r = { at, n, x, step: fine, near, y: line((i) => ys[i] / 65535), d: line((i) => (near * rel[i]) / 127.5) };
      const free = line((i) => open[i] / 255);
      const q = kit.rng(rims.length * 31 + spec.seed * 7);
      r.slope = r.y.map((_, i) => {
        const [a, b] = [Math.max(0, i - 11), Math.min(n - 1, i + 11)];
        return (r.y[b] - r.y[a]) / ((b - a) * fine);
      });
      const s = new Float32Array(n);
      for (let i = 1; i < n; i++) s[i] = s[i - 1] + Math.hypot(fine, r.y[i] - r.y[i - 1]);
      r.len = s[n - 1];
      r.T = spec.amount * mix(1, 0.62, close) * spec.zoom ** 0.5 * Math.min(0.17 * r.len + 0.0012, 0.0027 + 0.022 * near) * (0.55 + 0.45 * soft(0.2, 0.6, sure));
      const [f1, f2, p1, p2] = [0.55 + q() * 0.3, 1.3 + q() * 0.6, q() * 6, q() * 6];
      const dots = Array.from({ length: 64 }, q);
      const hill = (x) => mix(dots[Math.floor(x) & 63], dots[(Math.floor(x) + 1) & 63], soft(0, 1, x - Math.floor(x)));
      // 底下连着一片斜面（伞、屋顶、车盖）的，雪会整片滑下来：run 是每一点往下能滑多远，中间断开一点点的（窗框）照样滑过去
      r.run = r.y.map((y, i) => {
        const X = x + i * fine;
        let k = 0.004;
        for (let t = k; t < 0.4 && t - k < 0.013 && y + t < ah; t += 0.004) if (holds(X, y + t) > 0.35 && Math.abs(nearAt(X, y + t) / r.d[i] - 1) < 0.25 && !ground(X, y + t)) k = t;
        return k;
      });
      r.run = r.run.map((_, i) => Array.from(r.run.subarray(Math.max(0, i - 22), i + 23)).sort((a, b) => a - b).at(-12)); // 个别一两点跳动的不算
      const [top, on] = [new Float32Array(n), new Float32Array(n)];
      for (let i = 0; i < n; i++) {
        // 两头收圆，陡的地方挂不住，远的一头薄，还有一点高低起伏
        const e = Math.min(1, Math.min(s[i], r.len - s[i]) / (r.T * 1.2));
        const u = s[i] / r.T;
        const wave = 1 + 0.08 * Math.sin(u * f1 + p1) + 0.06 * Math.sin(u * f2 + p2);
        const size = (0.003 + 0.026 * r.d[i]) / (0.003 + 0.026 * near);
        top[i] = r.T * size * Math.sqrt(1 - (1 - e) ** 2) * (1 - soft(0.55, 1.6, Math.abs(r.slope[i]))) * wave * (0.06 + 0.94 * clamp(free[i]));
        // 底下接着的面上也积着雪，这条边就只露出顶上，没有侧面
        on[i] = [0.5, 0.9, 1.3].reduce((t, k) => {
          const c = Math.min(bed.h - 1, Math.round((r.y[i] + k * r.T) / fine)) * bed.w + clamp(Math.round((x + i * fine) / fine), 0, bed.w - 1);
          return t + (bed.behind[c] ? 0 : bed.hold[c] / 765);
        }, 0);
      }
      // 雪有黏性，顶上是一条圆顺的线：底下的边坑坑洼洼，比雪厚还小的都填平了
      const R = Math.min(n >> 2, Math.round((r.T * 0.5) / fine));
      const even = (a) => {
        for (let k = 3; k-- && R; ) {
          const was = a.slice();
          for (let i = 0, t = 0, m = 0, p = -R; i < n; i++) {
            for (; p <= Math.min(n - 1, i + R); p++) if (p >= 0) (t += was[p]), m++;
            if (i - R - 1 >= 0) (t -= was[i - R - 1]), m--;
            a[i] = t / m;
          }
        }
        return a;
      };
      const crest = even(top.map((t, i) => r.y[i] - t));
      even(on);
      for (let i = 0; i < n; i++) {
        TOP[at + i] = top[i] > 0 ? clamp(r.y[i] - crest[i], top[i] * 0.4, top[i] * 1.3 + 0.15 * r.T * Math.min(1, top[i] / (0.2 * r.T))) : 0;
        A.set([x + i * fine, r.y[i], s[i], r.T], (at + i) * 4);
        const hang = 0.06 + 0.3 * hill((1.3 * s[i]) / r.T) + 0.16 * hill((4.1 * s[i]) / r.T + 9); // 雪的下沿往下盖住多少，高高低低的
        B.set([r.d[i], r.slope[i], hang, soft(0.3, 0.7, on[i])], (at + i) * 4);
        if (on[i] > 0.3) bed.raise(x + i * fine, r.y[i], TOP[at + i]);
      }
      rims.push(r);
      at += n;
      from += m;
    }
    return [A, B].map((data) => kit.tex(ROW, rows, { format: 'rgba32f', filter: 'nearest', data }));
  })();
  bed.seal();
  const each = (r, a, b, f) => {
    for (let i = Math.max(0, a); i <= Math.min(r.n - 1, b); i++) f(r.at + i, i);
  };
  /** 每个点横着六个顶点，连成一条带子 */
  const strip = [];
  for (const r of rims) for (let i = r.at; i < r.at + r.n - 1; i++) for (let k = 0; k < 5; k++) strip.push(i * 6 + k, i * 6 + k + 1, i * 6 + 6 + k, i * 6 + 6 + k, i * 6 + k + 1, i * 6 + 7 + k);
  const stripB = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, stripB);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(strip), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
  const whose = new Uint16Array(count);
  rims.forEach((r, k) => whose.fill(k, r.at, r.at + r.n));
  /** 边上第 at 个点落上一团，半径 q：在那儿鼓一个小包，压着先来的。薄薄一层的时候贴着边，不鼓 */
  const perch = (at, q) => {
    const r = rims[whose[at]];
    const i = at - r.at;
    const base = H[at];
    const R = Math.ceil(q / fine);
    const high = (bed.PILE * r.T * mix(0.3, 1, soft(0.45, 0.65, deep)) * q) / (0.0019 * spec.zoom * r.d[i]);
    each(r, i - R, i + R, (j, m) => {
      const u = ((m - i) * fine) / q;
      if (u * u < 1) H[j] = Math.max(H[j], Math.min(TOP[j], base + high * (1.2 * Math.sqrt(1 - u * u) - 0.2)));
    });
    bed.dab(Math.round((r.x + i * fine) * bed.N), Math.round((r.y[i] - H[at]) * bed.N), q * bed.N);
  };
  /** 边上第几个点再落一片：太薄、挂不住的地方少落，返回 -1 是没挑中 */
  const seat = (t) => {
    const at = (rnd() * count) | 0;
    const r = rims[whose[at]];
    const i = at - r.at;
    return rnd() * r.T < TOP[at] * 1.5 && rnd() * 1.8 < bed.gust(r.x + i * fine, r.y[i], t) ? at : -1;
  };
  /** 边上又落下一批细的。k 是平均每个点落几回，big 是一粒有多大 */
  let owe = 0;
  const line = (k, big, t) => {
    owe += k * count * 1.8;
    for (; owe >= 1; owe--) {
      const at = seat(t);
      if (at < 0) continue;
      const r = rims[whose[at]];
      perch(at, 0.0019 * spec.zoom * r.d[at - r.at] * big * (0.4 + 1.2 * rnd() ** 2));
    }
  };

  /* ── 挂在睫毛、眉毛、发丝上的零星雪片：n 是积了几成，超过各自的 at 就挂上 ── */
  const hung = await (async () => {
    const raw = await kit.blob('hung');
    const v = new Uint16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
    return Array.from({ length: v.length / 4 }, (_, i) => {
      const [x, y, d, at] = [0, 1, 2, 3].map((k) => v[i * 4 + k] / 65535);
      return { x, y, d: d * 1.03, at: 0.12 + 0.8 * at, r: 0.0019 * spec.zoom * d * (0.55 + 0.9 * rnd() ** 2), seed: rnd() * 6, n: 0 };
    });
  })();
  /** 圈里的吹掉、拂掉，vx、vy 是推它们的速度 */
  const drop = (hit, vx, vy) => {
    for (const p of hung) {
      if (p.n <= p.at || !hit(p.x, p.y)) continue;
      p.n = -0.25 * rnd(); // 过一会儿才再挂上
      toss(0, p.x, p.y, vx * (0.5 + 0.6 * rnd()), vy * (0.5 + 0.6 * rnd()), p.r, p.d * 1.05, 0.95, 1 + rnd());
    }
  };

  /* ── 粒子 ── */
  const FALLING = kit.low ? 5200 : 11000;
  const LOOSE = kit.low ? 1500 : 3200;
  /** 飘着的雪花，从远到近排好。近的少、大、快、虚，远的多、小、慢 */
  const F = Object.fromEntries(['x', 'y', 'u', 'w', 'd', 'r', 'v', 'seed', 'rank', 'age', 'side'].map((k) => [k, new Float32Array(FALLING)]));
  const up = new Uint8Array(FALLING); // 在不在天上
  {
    const [lo, hi, p] = [0.12, 3.4, -1.3];
    F.d.set(Float32Array.from({ length: FALLING }, () => (lo ** p + rnd() * (hi ** p - lo ** p)) ** (1 / p)).sort());
    for (let i = 0; i < FALLING; i++) {
      const big = rnd() ** 1.6;
      F.r[i] = 0.0019 * spec.zoom * F.d[i] * (0.55 + 0.95 * big);
      F.v[i] = 0.17 * spec.zoom ** 0.6 * F.d[i] * (0.8 + 0.35 * big + 0.25 * rnd());
      F.seed[i] = rnd() * 6.28;
      F.rank[i] = rnd();
    }
  }
  const MID = F.d.findIndex((d) => d > 0.8); // 从这片起画在掉落的雪前面
  /** 掉下来的：kind 0 雪末，1 雪块，2 雪雾 */
  const loose = [];
  const toss = (kind, x, y, vx, vy, r, d, a, life) => {
    if (loose.length < LOOSE) loose.push({ kind, x, y, vx, vy, r, d, a, life, age: 0, seed: rnd() * 6, turn: rnd() * 6, spin: (rnd() - 0.5) * 7 });
  };
  const few = kit.low ? 0.6 : 1;
  const jit = (k) => (rnd() - 0.5) * k;
  /** 看得清的大雪片：老远就看着它飘下来，正好停在要积的那一处，到了才算数。spot 是雪面上第几格，负的是边上第几个点。
      一处同时飘着的不能多，多了像从雪堆上往外喷 */
  const DUE = kit.low ? 200 : 420;
  const due = [];
  let send = 0;
  const lure = (dt) => {
    send = Math.min(8, send + dt * (kit.low ? 110 : 230) * fall * bed.broad ** 1.5);
    for (; send >= 1; send--) {
      const rim = count && rnd() < 0.5;
      const at = rim ? seat(since) : bed.pick(since);
      if (at < 0 || due.length >= DUE) continue;
      const r = rim && rims[whose[at]];
      const [x, y, d] = rim ? [r.x + (at - r.at) * fine, r.y[at - r.at] - H[at], r.d[at - r.at]] : bed.where(at);
      const q = 0.0019 * spec.zoom * d * (1 + rnd() ** 2);
      if (q * Math.max(kit.view.w, kit.view.h) < 1.2 * kit.dpr || y < 0.01) continue;
      const v = 0.17 * spec.zoom ** 0.6 * d * (1 + 0.4 * rnd());
      const all = Math.min((y + 0.02) / v, 1.6 + 1.4 * rnd()); // 从看得见到落上去几秒
      due.push({ x, y, d: d * 1.02, r: q, spot: rim ? -1 - at : at, left: all, all, v, sway: jit(0.05) * d, seed: rnd() * 6 });
    }
  };
  const arrive = (dt) => {
    let n = 0;
    for (const p of due) {
      if ((p.left -= dt) > 0) due[n++] = p;
      else if (mode !== 'snow') continue;
      else if (p.spot < 0) perch(-1 - p.spot, p.r);
      else bed.land(p.spot % bed.w, (p.spot / bed.w) | 0, p.r * bed.N);
    }
    due.length = n;
  };

  /* ── 声音：只有雪自己的。落地的声音等雪块真的落到地上才响 ── */
  const says = spec.sounds || {};
  const pan = (x) => clamp((x / aw) * 2 - 1, -1, 1) * 0.7;
  const hum = (k, v) => says[k] && kit.sound.bed('@' + says[k][0], v * says[k][1]);
  let swish = 0; // 手正拂着多少雪
  const thud = { mass: 0, x: 0, wait: 0 };
  const { dice } = kit.sound; // 和画面的随机数分开，开不开声音雪都一样落
  const jitS = (k) => (dice() - 0.5) * k;
  const landed = (p) => {
    thud.mass += p.r * p.r * 1e4;
    thud.x = p.x;
  };
  const hear = (dt) => {
    hum('fall', haze * (0.35 + 0.65 * fall));
    swish *= Math.exp(-dt * 7);
    hum('brush', Math.min(1, swish));
    hum('gust', soft(0.15, 0.5, Math.abs(wind))); // 平常的风听不见，设成暴风雪才呼呼响
    thud.wait -= dt;
    if (thud.mass > 0.35 && thud.wait <= 0) {
      const k = 1 - Math.exp(-thud.mass / 9); // 越大块越响、越沉
      kit.sound.shot(says.flump, { gain: 0.2 + 1.1 * k, rate: 1.4 - 0.5 * k + jitS(0.2), pan: pan(thud.x) });
      thud.wait = 0.12 + 0.5 * dice() ** 1.5; // 疏密不匀，匀了像敲鼓
      thud.mass = 0;
    }
    thud.mass *= Math.exp(-dt * 4);
  };

  /* ── 状态 ── */
  let mode = 'clear'; // clear 原来的画，snow 正在下，gone 抖落以后等它散干净
  let clock = 0;
  let since = 0; // 这个状态多久了
  let fall = 0; // 下得多密，0..1
  let haze = 0; // 雪花看得见多少
  let mood = 0; // 天色变了多少
  let deep = 0; // 积了几成
  let wind = 0; // 现在的风：近处 = 1 的地方每秒走多远
  let last = null; // 手上一帧在哪
  let calm = 0; // 按着不动多久了
  let side = -1; // 上回往哪边抖的
  let jolt = null; // 画正在抖：{ t, dir }
  let next = 3; // 过几秒再自己塌一处
  let dirty = true; // 雪面变得快，这一帧要重画
  let turn = 0;
  const to = (m) => {
    mode = m;
    since = 0;
    kit.main(kit.t(m === 'snow' ? 'shed' : 'fall'), m === 'snow' ? shake : begin);
  };
  const begin = () => {
    slabs.still();
    kit.idle = 0;
    if (kit.acted || kit.manual) kit.hint('');
    to('snow');
  };
  const shake = () => {
    kit.idle = 0;
    kit.hint('');
    side = -side;
    jolt = { t: 0, dir: side };
    const mass = slabs.shake(coat(), side);
    if (mass) kit.sound.shot(says.slide, { gain: 0.9, pan: side * 0.2 });
    to('gone');
  };

  /* ── 掉、塌、滑：大块的归 fall.js，这里管碎末和落地的声音 ── */
  const slabs = codimgFall(kit, spec, S, bed, { rims, whose, H }, { nearAt, holds, slope }, {
    crumb: (x, y, vx, vy, r, d) => r > 0.0004 && toss(1, x, y, vx, vy, r, d, 1, 6),
    dust: (x, y, vx, vy, d) => rnd() < few && toss(0, x, y, vx, vy, (0.0006 + 0.0011 * rnd() ** 2) * d, d, 0.7, 0.5 + 0.9 * rnd()),
    puff: (x, y, vx, r, d) => toss(2, x, y, vx, 0.01 * d, r, d * 1.03, 0.26, 0.5 + 0.3 * rnd()),
    thud(size, x) {
      thud.mass += size * size * 1e4;
      thud.x = x;
    },
  });
  /** 边上断剩的一小截，立不住，散成几粒掉下来 */
  const shed = (r, a, b) =>
    each(r, a, b, (j, i) => {
      const h = H[j];
      H[j] = 0;
      if (rnd() * r.T < h * 0.5) toss(1, r.x + i * r.step, r.y[i] - h * 0.4, jit(0.06 * r.near), 0, h * (0.2 + 0.25 * rnd()), r.d[i], 1, 6);
    });
  const settle = () => {
    for (const r of rims) {
      const most = r.step * 3; // 断口很陡，太陡的才塌下来一点
      for (let j = r.at; j < r.at + r.n - 1; j++) {
        const g = H[j + 1] - H[j];
        const over = (g > most ? g - most : g < -most ? g + most : 0) * 0.2;
        H[j] += over;
        H[j + 1] -= over;
      }
      const broke = (i) => i >= 0 && i < r.n && TOP[r.at + i] > r.T * 0.3; // 本来该有雪，现在空着
      for (let i = 0, a = 0, high = 0; i <= r.n; i++) {
        const h = i < r.n ? H[r.at + i] : 0;
        if (h > r.T * 0.1) {
          high = Math.max(high, h);
          continue;
        }
        if (high > r.T * 0.4 && (i - a) * r.step < high * 1.6 && (broke(a - 1) || broke(i))) shed(r, a, i - 1);
        [a, high] = [i + 1, 0];
      }
    }
  };
  /** 伞上、屋顶上的雪自己滑下来一片。i 是边上第几个点 */
  const slump = (r, i) => {
    const wide = Math.max(0.15, r.len * 0.28) / r.step;
    const mass = slabs.slip(coat(), r, i - wide, i + wide);
    if (mass) kit.sound.shot(says.slide, { gain: Math.min(1, 0.4 + mass / 4000), pan: pan(r.x + i * r.step) });
  };
  const tire = (dt) => {
    next -= deep > 0.9 && !slabs.busy ? dt : 0;
    if (next > 0) return;
    next = 5 + 5 * rnd();
    const ripe = rims.filter((r) => r.run[r.n >> 1] > 0.02 && H[r.at + (r.n >> 1)] > r.T * 0.5);
    const r = ripe[(rnd() * ripe.length) | 0];
    if (r) slump(r, (r.n * (0.3 + 0.4 * rnd())) | 0);
  };

  /* ── 手：拂过去，雪被推着走，过了边就掉；按着不动，底下那样东西抖一抖 ── */
  const sweep = () => {
    const { at } = kit;
    const [x, y] = [at.x / LONG, at.y / LONG];
    const [vx, vy] = [clamp(at.vx / LONG, -1.6, 1.6), clamp(at.vy / LONG, -1.6, 1.6)];
    const from = last || [x, y];
    const R = Math.max((22 * kit.dpr) / Math.max(kit.view.w, kit.view.h), 0.02);
    const n = Math.max(1, Math.ceil(Math.hypot(x - from[0], y - from[1]) / (R * 0.5)));
    let got = 0;
    for (let k = 1; k <= n; k++) {
      const [px, py] = [mix(from[0], x, k / n), mix(from[1], y, k / n)];
      drop((X, Y) => Math.hypot(X - px, Y - py) < R, vx * 0.3, vy * 0.3);
      got += slabs.push(px, py, R, vx, vy);
    }
    swish = Math.min(1.2, swish + got / 260);
    last = [x, y];
  };
  const hand = (dt) => {
    const { at } = kit;
    if (!at.down) {
      if (last) slabs.end();
      last = null;
      return;
    }
    if (!last) {
      if (mode === 'snow') slabs.begin(coat());
      calm = 0;
    } else if (Math.hypot(at.x / LONG - last[0], at.y / LONG - last[1]) > 0.003) calm = 0;
    const was = calm;
    calm += dt;
    sweep();
    if (was < 0.32 && calm >= 0.32 && slabs.knock(...last)) kit.sound.shot(says.slide, { gain: 0.6, pan: pan(last[0]) });
  };

  /* ── 走一步 ── */
  const drift = (dt) => {
    const { x, y, u, w, d, r, v, seed, rank, age, side } = F;
    const { at } = kit;
    const [mx, my, mvx, mvy] = [at.x / LONG, at.y / LONG, at.vx / LONG, at.vy / LONG];
    const stir = at.seen && Math.abs(mvx) + Math.abs(mvy) > 0.05;
    const k = Math.exp(-dt * 1.6);
    const lean = Math.min(0.5, Math.abs(wind) * 1.6);
    const most = fall * (0.4 + 0.6 * kit.q) * mix(1, 0.72, close); // 特写里雪花大，少几片，别糊住脸
    for (let i = 0; i < FALLING; i++) {
      const q = d[i];
      if (!up[i]) {
        if (rank[i] >= most) continue;
        up[i] = 1;
        age[i] = u[i] = w[i] = 0;
        x[i] = -0.04 + rnd() * (aw + 0.08);
        y[i] = q < 0.55 ? rnd() * ah : -0.02 - rnd() * 0.5 * q;
      }
      age[i] += dt;
      const s = seed[i];
      const e = 1 / (0.4 + q);
      const gx = Math.sin(y[i] * 5 * e + clock * 0.9 + s * 0.3) * 0.045 + Math.sin(clock * (1.1 + s * 0.22) + s * 5) * 0.03;
      const gy = Math.sin(x[i] * 6 * e - clock * 0.7 + s) * 0.022;
      u[i] *= k;
      w[i] *= k;
      if (stir) {
        const [dx, dy] = [x[i] - mx, y[i] - my];
        const l = dx * dx + dy * dy;
        const f = Math.exp(-l / 0.006) * dt * 5 * Math.min(1.2, q);
        u[i] += mvx * f;
        w[i] += mvy * f;
      }
      side[i] = (gx + wind) * q + u[i];
      x[i] += side[i] * dt;
      y[i] += (v[i] + gy * q + w[i]) * dt;
      const c = spot(x[i], y[i]);
      const near = land[c] * land[c] * 1.5379e-5;
      const down = near > q * 0.94 && near < q * 1.12 && land[c + 1] > 110 && y[i] > 0; // 落到同样远近、站得住雪的地方了
      if (!down && y[i] <= ah + 0.02 && x[i] >= -0.05 - lean && x[i] <= aw + 0.05 + lean) continue;
      if (rank[i] >= most) {
        up[i] = 0;
        continue;
      }
      if (down && mode === 'snow') bed.land(clamp((x[i] * bed.N) | 0, 0, bed.w - 1), (y[i] * bed.N) | 0, r[i] * bed.N); // 看着它落下来，它就留在那儿
      // 从天上重来；风大的时候从上风那一侧也飘进来
      age[i] = 1;
      u[i] = w[i] = 0;
      const slip = Math.abs(wind * q) > 0.03 && rnd() < lean;
      x[i] = slip ? (wind > 0 ? -0.03 : aw + 0.03) : -0.04 + rnd() * (aw + 0.08);
      y[i] = slip ? rnd() * ah * 0.8 : -0.02 - rnd() * 0.05 * q;
    }
  };
  const tumble = (dt) => {
    let n = 0;
    for (const p of loose) {
      p.age += dt;
      const { d } = p;
      if (p.kind === 1) {
        p.vy += 1.75 * d * dt;
        p.turn += p.spin * dt;
      } else if (p.kind === 0) {
        const f = Math.exp(-dt * (2.4 + (0.0016 * d) / p.r));
        const vt = 0.42 * d + p.r * 26; // 雪末也往下掉，只是慢一点
        p.vx = wind * d + (p.vx - wind * d) * f + Math.sin(p.seed * 9 + clock * 5) * 0.12 * d * dt;
        p.vy = vt + (p.vy - vt) * f;
      } else {
        const f = Math.exp(-dt * 2.2);
        p.vx = wind * d * 0.8 + (p.vx - wind * d * 0.8) * f;
        p.vy = 0.05 * d + (p.vy - 0.05 * d) * f;
        p.r *= 1 + dt * 0.9;
        p.turn += dt * 0.2;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const out = p.y > ah + p.r;
      let dead = p.age > p.life || out || p.x < -0.2 || p.x > aw + 0.2;
      if (p.kind === 1 && !dead && p.y > 0 && p.age > 0.12) {
        const c = spot(p.x, p.y);
        if (land[c] * land[c] * 1.5379e-5 > d * 0.96 && land[c + 1] > 130) {
          dead = true;
          if (mode === 'snow') bed.heap(p.x, p.y, p.r * 1.3, 0.2);
        }
      }
      if (!dead) loose[n++] = p;
      else if (p.kind === 1) landed(p);
    }
    loose.length = n;
  };
  const empty = () => mode === 'gone' && !loose.length && haze <= 0 && mood <= 0 && !slabs.busy;
  const step = (dt) => {
    clock += dt;
    since += dt;
    const snowing = mode === 'snow';
    direct();
    if (jolt && (jolt.t += dt) > 1) jolt = null;
    if (mode === 'clear') return void hand(dt);
    // 平常的风：慢慢变，偶尔大一点
    const air = spec.wind * 0.3 * (0.75 + 0.5 * Math.sin(clock * 0.31) + 0.35 * Math.sin(clock * 0.83 + 1));
    hand(dt);
    wind += (air * (snowing ? 1 : 0.3) - wind) * (1 - Math.exp(-dt * 2.2));
    fall = clamp(fall + (snowing ? ((fall < mix(0.4, 1, soft(0.3, 0.6, deep)) ? 1 : 0) * dt) / 4 : -dt / 0.8));
    haze = clamp(haze + (snowing ? dt / 0.8 : since < 0.7 ? 0 : -dt / 1.3));
    mood = clamp(mood + (snowing ? dt / 5 : -dt / 2.2));
    if (snowing) {
      const k = dt / spec.seconds;
      deep = Math.min(1, deep + k);
      // 起先零零星星，下密了先盖薄薄一层，盖住了的地方再落才往上堆。后半程一团团的更大。每一格平均被盖住几次，都从这儿来
      const thick = soft(0.45, 0.65, deep);
      const much = k * (3 + 21 * soft(0, 0.3, deep));
      const big = mix(0.75, 1.2, thick);
      bed.strew(much, big, since);
      line(much * 0.85, big, since);
      lure(dt);
      bed.pack(Math.ceil((bed.h * dt * 36) / spec.seconds), deep);
      if ((turn = (turn + 1) % 3) === 0) {
        bed.level(0.12, 0.4);
        for (const r of rims) each(r, 1, r.n - 2, (j) => (H[j] += ((H[j - 1] + H[j + 1]) / 2 - H[j]) * 0.12));
      }
      for (const p of hung) p.n += k;
      tire(dt);
    }
    if (mode === 'gone') {
      // 抖不掉的（太远的、沾着的一点点）自己化掉
      if (since > 0.4) bed.thaw(dt * 0.8 * soft(0.4, 1.6, since));
      for (let j = 0; j < count; j++) if (H[j]) H[j] = Math.max(0, H[j] - TOP[j] * dt * 0.8);
      if (since > 0.12) drop(() => rnd() < dt * 7, 0.05 * side, 0);
    } else settle();
    if (slabs.step(dt) || mode === 'gone') dirty = true;
    swish = Math.max(swish, Math.min(1, slabs.flow / 500));
    drift(dt);
    arrive(dt);
    tumble(dt);
    hear(dt);
    if (empty()) {
      deep = 0;
      for (const p of hung) p.n = 0;
      up.fill(0);
      H.fill(0);
      bed.wipe();
      slabs.wipe();
      wind = 0;
      for (const k of ['fall', 'brush', 'gust']) hum(k, 0);
      mode = 'clear';
      since = 0;
    }
  };
  /** 没人碰的时候自己下、自己抖落 */
  const direct = () => {
    if (mode === 'clear') {
      // 刚打开、刚抖干净，停一小会儿就下；有人碰过，多等等他。只放一遍的是积满了一直下着：放完以后有人抖掉，也再下起来
      const soon = kit.due(spec.auto && 1.2) || (spec.once && !kit.calm && since > 1.2);
      if (!soon || (kit.acted && kit.idle < spec.auto)) return;
      begin();
      if (!kit.acted) kit.hint(kit.t('hint'));
    } else if (mode === 'snow' && deep >= 1) {
      if (spec.once) kit.tell('done');
      else if (kit.due(spec.auto)) shake();
    }
  };

  /* ── 画 ── */
  const room = (FALLING + LOOSE + DUE + hung.length) * 8;
  const cloud = new Float32Array(room);
  const cloudB = kit.buffer(cloud, gl.DYNAMIC_DRAW);
  const cloudV = kit.vao([
    [0, cloudB, 4, { stride: 32, div: 1 }],
    [1, cloudB, 4, { stride: 32, off: 16, div: 1 }],
  ]);
  /** 把粒子从远到近写进缓冲，返回几个 */
  const load = () => {
    let o = 0;
    const put = (...v) => {
      for (const x of v) cloud[o++] = x;
    };
    const flakes = (from, to) => {
      const { x, y, w, d, r, v, seed, age, side } = F;
      for (let i = from; i < to; i++) {
        const a = up[i] && (d[i] < 0.55 ? Math.min(1, age[i] / 1.2) : 1) * haze * (d[i] > 1.6 ? 0.8 : 0.96);
        if (!(a > 0.004)) continue;
        cloud[o] = x[i];
        cloud[o + 1] = y[i];
        cloud[o + 2] = side[i] * 0.0055;
        cloud[o + 3] = (v[i] + w[i]) * 0.0055;
        cloud[o + 4] = r[i];
        cloud[o + 5] = d[i];
        cloud[o + 6] = seed[i];
        cloud[o + 7] = a;
        o += 8;
      }
    };
    for (const p of hung) if (p.n > p.at) put(p.x, p.y, 0, 0, p.r * soft(0, 0.04, p.n - p.at), p.d, p.seed, 0.98);
    flakes(0, MID);
    for (const kind of [2, 1, 0])
      for (const p of loose) {
        if (p.kind !== kind) continue;
        const t = p.age / p.life;
        const a = kind === 1 ? 1 : p.a * (kind === 2 ? soft(0, 0.12, t) * (1 - t) ** 1.5 : 1 - soft(0.6, 1, t));
        put(p.x, p.y, kind ? p.turn : p.vx * 0.0055, kind ? 0 : p.vy * 0.0055, p.r, p.d, p.seed, kind * 2 + Math.min(0.999, a));
      }
    for (const p of due) {
      const t = p.left;
      cloud[o] = p.x - wind * p.d * t + p.sway * Math.sin(3 * t);
      cloud[o + 1] = p.y - p.v * t;
      cloud[o + 2] = (wind * p.d - 3 * p.sway * Math.cos(3 * t)) * 0.0055;
      cloud[o + 3] = p.v * 0.0055;
      cloud[o + 4] = p.r;
      cloud[o + 5] = p.d;
      cloud[o + 6] = p.seed;
      cloud[o + 7] = Math.min(1, (p.all - t) / 0.4) * 0.96;
      o += 8;
    }
    flakes(MID, FALLING);
    return o / 8;
  };
  const still = () => mode === 'clear' && !kit.at.down;
  const blank = gl.createVertexArray();
  const skin = kit.target(4, 4, { samples: 4, depth: true }); // 只有雪，底下透明
  const sheet = kit.target(4, 4); // 画和积雪。积得慢的时候一秒只重画十来次，省下来给雪花
  let drawn = -1; // 上回重画是什么时候
  /** 把现在的雪画到 skin 上。带不带正在掉的那几块 */
  const coat = (all = S.all(base), flying = false, trial = false) => {
    const f = kit.view;
    const k = trial ? 0.02 : kit.manual ? 1 : Math.min(1, Math.sqrt(4.5e6 / (f.w * f.h))); // 雪是软的，大屏幕上画小一点看不出来，省下一大块显存
    const [W, h] = [Math.ceil(f.w * k), Math.ceil(f.h * k)];
    const face = { ...all, uBox: [0, 0, W, h], uRes: [W, h], uPx: all.uPx / k, uD: bed.dT, uK: bed.kT, uBrim: bed.eT, uFront: bed.fT, uStand: bed.sT, uFloor: floor, uDom: bed.dom, uTexel: [1 / bed.N, 1 / bed.N], uTile: 7 / spec.zoom, uGrit: [mix(0.8, 6, close), mix(3, 6, close)], uMood: mood, uAir: 0.022 };
    bed.pour();
    rimH.put(H);
    skin.size(W, h).bind();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(blank);
    S.field.set({ ...face, uZ: bed.zT, uNear: bed.nT, uCell: bed.cell });
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bed.net.b);
    gl.enable(gl.CULL_FACE); // 雪堆背面那一截不画：远近差一点点就会从正面透出来
    gl.drawElements(gl.TRIANGLES, bed.net.n, gl.UNSIGNED_INT, 0);
    gl.disable(gl.CULL_FACE);
    if (strip.length) {
      S.ledge.set({ ...face, uRimA: rimA, uRimB: rimB, uRimH: rimH });
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, stripB);
      gl.drawElements(gl.TRIANGLES, strip.length, gl.UNSIGNED_INT, 0);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    if (flying) slabs.draw(face);
    if (trial) slabs.rehearse(face, skin);
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    return skin.done();
  };
  /** 画、雪、雪的影子合成一张 */
  const merge = (all, w, h) => {
    sheet.size(w, h).bind();
    S.air.set({ ...all, uBox: [0, 0, w, h], uRes: [w, h], uSkin: skin, uMood: mood, uAir: 0.022 });
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
  /** cloud 里头 n 粒画到屏幕上，出了画的不画 */
  const sow = (box, n) => {
    if (!n) return;
    const [x, y, w, h] = box.uBox;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x, kit.H - y - h, w, h);
    gl.bindBuffer(gl.ARRAY_BUFFER, cloudB);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, cloud.subarray(0, n * 8));
    S.bits.set(box);
    gl.bindVertexArray(cloudV);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    gl.bindVertexArray(null);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
  };
  const paint = () => {
    const f = kit.view;
    const all = S.all(base);
    // 抖的时候整张画跟着晃几下
    const far = jolt ? 0.0075 * Math.exp(-6.5 * jolt.t) * Math.max(f.w, f.h) : 0;
    const [jx, jy] = jolt ? [Math.sin(jolt.t * 27) * jolt.dir * far, -Math.abs(Math.sin(jolt.t * 27)) * far * 0.5].map(Math.round) : [0, 0];
    const box = { ...all, uBox: [f.x + jx, f.y + jy, f.w, f.h] };
    const blankPage = () => {
      kit.screen();
      gl.disable(gl.BLEND);
      gl.clearColor(...S.bg, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindVertexArray(null);
    };
    if (mode === 'clear') {
      blankPage();
      S.flat.set({ ...box, uTurn: 0 });
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return;
    }
    if (dirty || kit.manual || clock - drawn > 0.066 || clock < drawn || sheet.w !== f.w || sheet.h !== f.h) {
      dirty = false;
      drawn = clock;
      coat(all, true);
      merge(all, f.w, f.h);
    }
    blankPage();
    S.flat.set({ ...box, uPic: sheet, uTurn: 1 });
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    sow(box, load());
  };
  /** 一段着色器头一回真的画，显卡要停一下，正好停在头一片雪落下、头一回抖的时候。趁还没开始，用指甲盖大的画布把要用的都画一遍 */
  const rehearse = () => {
    const all = S.all(base);
    coat(all, false, true);
    merge(all, skin.w, skin.h);
    kit.screen();
    cloud.set([-9, 0, 0, 0, 0.001, 1, 0, 0.5]); // 一粒，在画外
    sow(all, 1);
  };

  const rest = () => {
    for (const a of [H, up]) a.fill(0);
    bed.wipe();
    for (const p of hung) p.n = 0;
    loose.length = due.length = 0;
    slabs.wipe();
    last = jolt = null;
    side = -1;
    clock = fall = haze = mood = deep = wind = calm = swish = cue = 0;
    next = 3;
    drawn = -1;
    dirty = true;
    to('clear');
  };

  /* ── 演示：下起来，积满，手拂过最显眼的一条，屋顶或伞上滑下来一片，最后一抖全掉下来 ── */
  let cue = 0;
  const stars = rims
    .map((r) => {
      let sum = 0;
      each(r, 0, r.n, (j) => (sum += TOP[j]));
      const [x, y] = [r.x + r.n * r.step * 0.5, r.y[r.n >> 1]];
      return { r, score: sum * r.step * (1 - 0.7 * Math.abs(x / aw - 0.5)) * (y > 0.04 ? 1 - 0.6 * soft(0.45, 0.85, y / ah) : 0.2) };
    })
    .sort((a, b) => b.score - a.score)
    .map((s) => s.r);
  const roof = [...stars].sort((a, b) => b.run[b.n >> 1] * b.len - a.run[a.n >> 1] * a.len).find((r) => r !== stars[0]);
  const A = 0.8 + spec.seconds; // 积满的时刻
  const run = (t) => {
    kit.idle = 0;
    if (cue === 0 && t >= 0.8) (cue = 1), begin();
    if (spec.once) return;
    const r = stars[0];
    const u = (t - A - 0.2) / 1.15;
    if (r && u >= 0 && u <= 1) {
      const k = kit.ease(u) * 1.16 - 0.08;
      const i = clamp(Math.round(k * (r.n - 1)), 0, r.n - 1);
      kit.fake((r.x + k * (r.n - 1) * r.step) * LONG, (r.y[i] - r.T * 0.5 + Math.sin(u * 7) * r.T * 0.25) * LONG, true);
    } else if (kit.at.down && u > 1) {
      kit.fake(kit.at.x, kit.at.y, false);
      kit.at.seen = false;
    }
    if (cue === 1 && t >= A + 2.4) {
      cue = 2;
      const q = roof || r;
      if (q) slump(q, q.n >> 1);
    }
    if (cue === 2 && t >= A + 4.8) (cue = 3), shake();
  };
  await S.ready;
  rehearse();
  kit.tone();
  return {
    step,
    paint,
    rest,
    async size(settled) {
      dirty = true;
      if (!settled || (base.w === kit.view.w && base.h === kit.view.h)) return;
      const old = base;
      base = await kit.first();
      if (old !== base) old.drop();
      S.survey(base);
      dirty = true;
    },
    press() {
      if (last) slabs.end();
      last = null;
    },
    quiet: still,
    state: () => ({ mode, deep: +deep.toFixed(2), rims: rims.length, points: count, loose: loose.length, flakes: up.reduce((a, b) => a + b, 0), slabs: slabs.busy }),
    demo: { seconds: spec.once ? A + 2.5 : A + 8.2, look: [A + 0.1], run },
  };
});
