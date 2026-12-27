/* 积雪在哪、有多厚。只有雪落上去才会变，没有哪儿自己往上长：
   D 细图：落下来的每一片都真的压在一格上，后来的压着先来的。所以先是零星的点，再连成薄薄一层；
   G 粗图：盖住了的地方再落上一团，那儿就高一点。积到几成，乘上每一处能积的厚度 cap，雪面就抬那么高；
   K 细图：厚雪面上看得见的一团团，新落的盖掉旧的。照着画面上的位置存，雪面高了花纹也不跟着往上走，不然像从地里冒出来的；
   H：每条边上积了多高。
   长度以画的长边为 1。画的下面多留一截地：雪面抬起来以后，靠画外那截地上的雪把底边补上 */
const codimgBed = async (kit, spec, S, fade) => {
  const { gl, clamp, mix } = kit;
  const soft = (a, b, x) => {
    const t = clamp((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  const [aw, ah] = S.size;
  const rnd = kit.rng(spec.seed * 97 + 5);
  const close = clamp((spec.zoom - 1) / 0.5); // 特写：雪薄一点，一粒粒的
  /** 多近的地方能积多厚 */
  const tall = (d) => spec.amount * mix(1, 0.62, close) * spec.zoom ** 0.5 * (0.003 + 0.026 * d);
  const N = kit.low ? 704 : 1024;
  const PAD = 0.055;
  const w = Math.round((N * aw) / 2) * 2;
  const h0 = Math.round((N * ah) / 2) * 2;
  const h = h0 + Math.ceil((N * PAD) / 2) * 2;
  const pic = S.scan(w, h0); // 每格四个数：√近、站不站得住雪、朝上、画里多亮
  const row = (v) => Math.min(v, h0 - 1) * w; // 画外那截地跟着最底下一行

  /* ── 细图 ── */
  const D = new Uint8Array(w * h);
  const hold = new Uint8Array(w * h); // 雪落在这儿有几成留得住
  const wet = new Uint8Array(w * h); // 还要化掉多少才积得住
  const near = new Float32Array(w * h);
  const slant = new Uint8Array(w * h); // 不是地：东西上的面
  const beside = new Uint8Array(w * h); // 人和东西轮廓边上那一窄条地
  const behind = new Uint8Array(w * h); // 被人和东西挡着的那一截地：雪照样积，只是看不见。2 是正好在它的轮廓里面
  const G0 = spec.floor || [0, 0, 0];
  const blot = Float32Array.from({ length: 4096 }, rnd);
  for (let v = 0, i = 0; v < h; v++)
    for (let u = 0, j = row(v) * 4; u < w; u++, i++, j += 4) {
      near[i] = (pic[j] / 255) ** 2;
      const l = pic[j + 1] / 255;
      // 东西上越陡越挂不住：不是一刀切，先少下去，再剩零星几点。地没有陡不陡，边上半高不高的是没分清，不要
      const flat = G0[1] > 0 && Math.abs(((u / N) * G0[0] + (Math.min(v, h0 - 1) / N) * G0[1] + G0[2]) / near[i] - 1) < 0.25;
      hold[i] = 255 * (flat ? soft(0.1, 0.62, l) : clamp((l - 0.15) / 0.45));
      if (hold[i] < (flat ? 40 : 12)) hold[i] = 0;
      slant[i] = +!flat;
    }
  {
    // 雪有黏性，挂不住比自己的厚度还细的尖：从一大片下沿垂下来的细条（布篷的条纹、帽子的褶子描出来的）齐根去掉
    const mark = new Uint8Array(w * h); // 1 有雪的一大片，2 去掉的细条，3 半陡的
    for (let v = 1; v < h; v++)
      for (let u = 0, i = v * w; u < w; u++, i++) {
        if (!hold[i]) continue;
        let n = 1;
        while (u + n < w && hold[i + n]) n++;
        const most = tall(near[i + (n >> 1)]) * N;
        let hung = 0;
        if (n < most) for (let k = 0; k < n; k++) hung += +(mark[i + k - w] > 0);
        const what = n >= most ? 1 : hung > n * 0.6 ? 2 : 0;
        for (let k = 0; k < n; k++) {
          mark[i + k] = what;
          if (what > 1) hold[i + k] = 0;
        }
        u += n;
        i += n;
      }
    // 半陡不陡的地方留得住几成，就一小团一小团地留几成，不是整片都薄薄盖一层
    const part = [];
    for (let i = 0; i < w * h; i++) if (slant[i] && hold[i] && hold[i] < 250) part.push([i, hold[i] / 255]);
    const edge = part.map((p) => p[0]); // 半陡的格子，和雪团多盖住的格子，一格只记一次
    for (const i of edge) (hold[i] = 0), (mark[i] = 3);
    for (const [i, much] of part) {
      const r = clamp(2 * near[i] * spec.zoom, 0.8, 4) * (0.6 + 1.5 * rnd() ** 2);
      if (rnd() * 3.1 * r * r > -Math.log(1 - much)) continue;
      const [x, y, R] = [i % w, (i / w) | 0, Math.ceil(r)];
      for (let v = Math.max(0, y - R); v <= Math.min(h - 1, y + R); v++)
        for (let u = Math.max(0, x - R); u <= Math.min(w - 1, x + R); u++) {
          const j = v * w + u;
          if (slant[j] && !hold[j] && (u - x) ** 2 + ((v - y) / 0.85) ** 2 < r * r && Math.abs(near[j] / near[i] - 1) < 0.15) {
            hold[j] = 220;
            if (mark[j] < 3) (mark[j] = 3), edge.push(j);
          }
        }
    }
    // 雪是一团一团的，边上没有毛刺和细缝，不然一厚起来全成了竖条：八面多半有雪的填上，多半没有的去掉，来回几遍就圆了
    const round = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1];
    for (let t = 0; t < 8; t++) {
      const turn = [];
      for (const i of edge) {
        let n = 0;
        for (const k of round) n += +(hold[i + k] > 0);
        if (hold[i] ? n < 4 : n > 4) turn.push(i);
      }
      for (const i of turn) hold[i] = hold[i] ? 0 : 220;
    }
    // 剩下的零星几点，太小的也不要：一厚起来是一个个小方块
    const lone = edge.filter((i) => {
      let n = 0;
      if (hold[i]) for (let v = -3; v < 4; v++) for (let u = -3; u < 4; u++) n += +(hold[i + v * w + u] > 0);
      return n && n < 13;
    });
    for (const i of lone) hold[i] = 0;
  }
  {
    // 砖缝、石板缝、水洼比旁边暗：低、湿，雪最后才盖住
    const R = Math.round(N * 0.009);
    const lum = new Float32Array(w * h0);
    for (let i = 0; i < w * h0; i++) lum[i] = pic[i * 4 + 3];
    const run = (src, n, m, step, line) => {
      const out = new Float32Array(src.length);
      for (let j = 0; j < m; j++) {
        let [s, t] = [0, 0];
        for (let i = -R; i < n; i++) {
          if (i + R < n) (s += src[j * line + (i + R) * step]), t++;
          if (i - R - 1 >= 0) (s -= src[j * line + (i - R - 1) * step]), t--;
          if (i >= 0) out[j * line + i * step] = s / t;
        }
      }
      return out;
    };
    const mean = run(run(lum, w, h0, 1, w), h0, w, w, 1);
    const floor = spec.floor;
    for (let v = 0, i = 0; v < h; v++)
      for (let u = 0, j = row(v); u < w; u++, i++, j++) {
        const low = clamp((0.96 - (lum[j] + 6) / (mean[j] + 6)) * 2.4);
        const ground = floor && Math.abs(((u / N) * floor[0] + (Math.min(v, h0 - 1) / N) * floor[1] + floor[2]) / near[i] - 1) < 0.16;
        wet[i] = ground ? low * 80 + 8 : low * 34; // 东西上暗的多半只是画的明暗，不是缝
      }
  }
  {
    // 路沿、地砖缝、井盖的条缝不朝上，可是又窄又矮，雪一厚就盖过去了：两头都是雪地的窄缝也算站得住，只是晚一点。
    // 东西上的，两头都得是满满的雪：半陡的地方留的那一小团一小团，中间不能连，一连就成了横平竖直的方块
    const firm = (i) => hold[i] >= (slant[i] ? 250 : 140);
    const join = (n, m, step, line) => {
      for (let j = 0; j < m; j++)
        for (let i = 1, a = -1; i < n; i++) {
          const k = j * line + i * step;
          const p = k - step;
          if (hold[k] < 140 && hold[p] >= 140) a = firm(p) ? i - 1 : -1; // 缝从这儿开始
          if (hold[k] < 140 || hold[p] >= 140 || a < 0 || !firm(k)) continue;
          const q = j * line + a * step;
          if (i - a < 0.016 * N * near[k] + 2 && Math.abs(near[k] / near[q] - 1) < 0.14) for (let t = a + 1; t < i; t++) if (hold[j * line + t * step] < 200) (hold[j * line + t * step] = 200), (wet[j * line + t * step] = 90);
        }
    };
    join(h, w, w, 1);
    join(w, h, 1, w);
    // 地在人和东西后面接着铺过去，轮廓边上那一窄条远近是糊的：一头是雪地，另一头是站在前面的东西，中间也是雪地
    const f = spec.floor;
    const reach = Math.round(N * 0.014);
    if (f)
      for (let v = 0; v < h; v++)
        for (const s of [1, -1])
          for (let u = s > 0 ? 0 : w - 1, a = -1, far = 0; u >= 0 && u < w; u += s) {
            const i = v * w + u;
            const e = (u / N) * f[0] + (Math.min(v, h0 - 1) / N) * f[1] + f[2];
            if (hold[i] >= 140 && Math.abs(e / near[i] - 1) < 0.16) [a, far] = [u, e];
            else if (a >= 0 && Math.abs(u - a) > reach) a = -1;
            else if (a >= 0 && hold[i] < 140 && near[i] > far * 1.22) {
              for (let t = a + s; t !== u; t += s) (hold[v * w + t] = Math.max(hold[v * w + t], 200)), (beside[v * w + t] = 1);
              a = -1;
            }
          }
    // 鞋面上站得住雪，鞋帮、脚踝站不住，中间空出一个小洞：矮过积雪的，前面的雪一厚就埋住了
    if (f)
      for (let u = 0; u < w; u++)
        for (let v = 0, a = -1; v < h0; v++) {
          const i = v * w + u;
          if (hold[i] < 140) continue;
          const [e, n] = [(u / N) * f[0] + (v / N) * f[1] + f[2], v - a - 1];
          const lying = (v) => beside[v * w + u] || Math.abs(((u / N) * f[0] + (v / N) * f[1] + f[2]) / near[v * w + u] - 1) < 0.1;
          if (a >= 0 && n > 0 && n < 1.2 * tall(e) * N && lying(a) && lying(v) && near[(((a + v) >> 1) * w) + u] < e * 1.12) for (let t = a + 1; t < v; t++) (hold[t * w + u] = 200), (beside[t * w + u] = 1), (near[t * w + u] = (u / N) * f[0] + (t / N) * f[1] + f[2]);
          a = v;
        }
  }
  const dry = wet.slice();
  let spots; // 哪些格子站得住雪
  const K = new Uint8Array(w * h);

  /* 一片雪的样子：两三团粘在一起，中间厚边上薄。大小分 24 档，每档备四个样子 */
  const UNIT = 22; // D 里几个数是一格那么高
  const PILE = 0.06; // 平常大小的一团有多高，占能积的几成
  const cuts = Array.from({ length: 24 }, (_, k) => {
    const r = 0.5 * 1.12 ** k;
    return Array.from({ length: 4 }, () => {
      const parts = [[0, 0, r * 0.82]];
      for (let n = r > 1.2 ? 3 : 0; n--; ) {
        const a = rnd() * 6.3;
        const q = r * (0.45 + 0.35 * rnd());
        parts.push([Math.cos(a) * q, Math.sin(a) * q * 0.8, r * (0.3 + 0.3 * rnd())]);
      }
      const list = [];
      const R = Math.ceil(r * 1.5);
      for (let y = -R; y <= R; y++)
        for (let x = -R; x <= R; x++) {
          let most = 0;
          for (const [px, py, pr] of parts) {
            const q = ((x - px) ** 2 + ((y - py) / 0.82) ** 2) / (pr * pr);
            if (q < 1) most = Math.max(most, UNIT * pr * (1.05 * Math.sqrt(1 - q) - 0.12));
          }
          if (r < 0.8 && !x && !y) most = UNIT * r * 1.1;
          if (most > 1) list.push(x, y, x + y * w, most);
        }
      return Int32Array.from(list, Math.round);
    });
  });
  const size = (r) => clamp(Math.round(Math.log(r / 0.5) / 0.1133), 0, 23);
  /** 一片落在 (u, v) 这一格，r 是半径（格）：压在那一格现有的雪上 */
  const stick = (u, v, r) => {
    const i = v * w + u;
    if (wet[i]) return void (wet[i] = Math.max(0, wet[i] - r * 14));
    const c = cuts[size(r)][(rnd() * 4) | 0];
    const base = D[i];
    for (let k = 0; k < c.length; k += 4) {
      const x = u + c[k];
      const j = i + c[k + 2];
      if (x < 0 || x >= w || j < 0 || j >= D.length || !hold[j]) continue;
      const to = base + c[k + 3];
      if (to > D[j]) D[j] = to > 255 ? 255 : to;
    }
  };
  /** 雪是一阵一阵的：同一时候这儿下得密，那儿下得疏，过一会儿换过来，所以厚起来也不是齐刷刷的。平均是 1，最大 1.8。
      t 是下到第几秒；积得快就换得快，不然没轮到的地方来不及盖上 */
  const gust = (x, y, t) => 0.2 + 1.6 * soft(0.25, 0.75, grit(x * 5 + (4.4 * t) / spec.seconds, y * 9 + (7 * t) / spec.seconds));
  const puffs = { at: -1, a: new Float32Array(64 * 64) }; // 上面那个，隔一会儿算一张 64 格的表，细雪一粒粒去查
  const grain = Float32Array.from({ length: 256 }, () => 0.35 + 1.25 * rnd() ** 3); // 一粒粒有大有小
  let odds = 0; // 所有格子盖住一遍，平均要落几粒
  let pool; // 先抽到哪一格就落在哪一格：近处一粒盖得住一大片，抽中的机会就少
  let owed = 0;
  /** 又落下来一批细的，在天上看不清。k 是平均每格被盖住几次，big 是一粒有多大 */
  const strew = (k, big, t) => {
    if (Math.abs(t - puffs.at) > 0.12) {
      puffs.at = t;
      for (let i = 0; i < 4096; i++) puffs.a[i] = gust(((i & 63) / 64) * aw, ((i >> 6) / 64) * ah, t) / 1.8;
    }
    owed += k * odds * 1.8;
    const [across, down] = [64 / w, 64 / h0];
    for (; owed >= 1; owed--) {
      const i = pool[(rnd() * pool.length) | 0];
      const v = (i / w) | 0;
      const u = i - v * w;
      if (rnd() < puffs.a[(Math.min(63, (v * down) | 0) << 6) + ((u * across) | 0)]) land(u, v, Math.max(0.5, 0.0019 * spec.zoom * N * near[i] * big * grain[(rnd() * 256) | 0]));
    }
  };
  /** 挑一处让看得清的大雪片去落：返回第几格，没挑中是 -1 */
  const pick = (t) => {
    const i = spots[(rnd() * spots.length) | 0];
    return !behind[i] && rnd() * 459 < hold[i] * gust((i % w) / N, ((i / w) | 0) / N, t) ? i : -1;
  };
  /** 雪自己会塌实：尖的抹平一点，小坑从四周填上。每次只做一小条，轮着来 */
  let at = 1;
  const pack = (rows, deep) => {
    const cold = 3 + 40 * deep ** 3; // 雪厚了，再湿的坑也存得住
    for (; rows--; at = at >= h - 2 ? 1 : at + 1)
      for (let u = 0, i = at * w; u < w; u++, i++) {
        const k = K[i];
        if (k) K[i] = k + (((K[u ? i - 1 : i] || k) + (K[u < w - 1 ? i + 1 : i] || k) + (K[i - w] || k) + (K[i + w] || k)) / 4 - k) * 0.3;
        if (!hold[i]) continue;
        const mean = (D[u ? i - 1 : i] + D[u < w - 1 ? i + 1 : i] + D[i - w] + D[i + w]) >> 2;
        const d = D[i];
        if (d) D[i] = d + (mean - d) * 0.22 - (d > 150 ? (d - 150) * 0.12 : 0);
        else if (wet[i]) wet[i] = Math.max(0, wet[i] - (mean > 40 ? 20 : cold)); // 四周有雪就冷，存得住
        else if (mean > 40) D[i] = mean * 0.5;
      }
  };

  /* ── 粗图 ── */
  const [zw, zh] = [w / 2, h / 2];
  const cell = 2 / N;
  const cap = new Float32Array(zw * zh);
  const G = new Float32Array(zw * zh);
  const zn = new Float32Array(zw * zh);
  const lies = new Uint8Array(zw * zh); // 是不是平铺在地上的
  const brim = new Uint8Array(zw * zh); // 最后积得多满，抹匀了的：下沿照着它收边，薄的地方破成一团团
  const stand = new Float32Array(zw * zh); // 立在地上的东西站在多近，0 是没有
  /** 同一样东西的左右脚、轮廓，站得一样近：一行里挨着的抹匀 */
  const calm = (row) => {
    for (let n = 20; n--; ) for (let u = 1; u < zw - 1; u++) if (row[u]) row[u] = ((row[u - 1] || row[u]) + 2 * row[u] + (row[u + 1] || row[u])) / 4;
  };
  let bulk; // 那样东西自己多近，往轮廓外面多铺了几格
  /** 和周围匀一匀，n 遍。only 里是 0 的格子不参加，不给就都参加 */
  const even = (a, n, only) => {
    const was = new Float32Array(a.length);
    while (n--) {
      was.set(a);
      for (let v = 0, i = 0; v < zh; v++)
        for (let u = 0; u < zw; u++, i++) {
          if (only && !only[i]) continue;
          const l = u ? i - 1 : i;
          const r = u < zw - 1 ? i + 1 : i;
          const t = v ? i - zw : i;
          const b = v < zh - 1 ? i + zw : i;
          let sum = was[i] * 2;
          let k = 2;
          if (!only || only[l]) (sum += was[l]), k++;
          if (!only || only[r]) (sum += was[r]), k++;
          if (!only || only[t]) (sum += was[t]), k++;
          if (!only || only[b]) (sum += was[b]), k++;
          a[i] = sum / k;
        }
    }
  };
  {
    const on = new Float32Array(zw * zh);
    for (let v = 0, i = 0; v < zh; v++)
      for (let u = 0; u < zw; u++, i++) {
        const j = v * 2 * w + u * 2;
        zn[i] = Math.max(near[j], near[j + 1], near[j + w], near[j + w + 1]);
        on[i] = (hold[j] + hold[j + 1] + hold[j + w] + hold[j + w + 1]) / 1020;
      }
    even(on, 5); // 远近图粗，边是一格一格的锯齿
    /** 每一格离标成 0 的格子多远，横着走一格算 sx，竖着算 sy */
    const spread = (a, sx, sy) => {
      for (let v = 0, i = 0; v < zh; v++) for (let u = 0; u < zw; u++, i++) a[i] = Math.min(a[i], u ? a[i - 1] + sx : 9, v ? a[i - zw] + sy : 9);
      for (let v = zh - 1, i = zw * zh - 1; v >= 0; v--) for (let u = zw - 1; u >= 0; u--, i--) a[i] = Math.min(a[i], u < zw - 1 ? a[i + 1] + sx : 9, v < zh - 1 ? a[i + zw] + sy : 9);
      return a;
    };
    const f = spec.floor;
    const plane = (i) => (f ? ((i % zw) + 0.5) * cell * f[0] + (((i / zw) | 0) + 0.5) * cell * f[1] + f[2] : 0);
    const fine = (i) => ((i / zw) | 0) * 2 * w + (i % zw) * 2;
    const earth = Uint8Array.from(on, (v, i) => +(v > 0.5 && plane(i) > 0.02 && (Math.abs(plane(i) / zn[i] - 1) < 0.2 || beside[fine(i)] > 0)));
    const [sunk, top, isle, float] = [0, 0, 0, 0].map(() => new Uint8Array(zw * zh)); // 整个埋在雪里的；它自己也积着雪的顶；它身上错认成地的；没踩着地的
    // 立在地上的人和东西，后面的雪没有断，只是被挡住了。一竖条一竖条地看：它踩在哪一行，就是站在那么近；没踩着地的（衣摆、拎着的包），看它自己多近
    if (f) {
      // 车底、桌底淋不着的地：准备数据的时候在「站不站得住雪」里留了一点点数当记号
      const dry = (i) => {
        const l = pic[row(((i / zw) | 0) * 2) * 4 + (i % zw) * 8 + 1];
        return l > 4 && l < 28 && Math.abs(zn[i] / plane(i) - 1) < 0.25;
      };
      for (let u = 0; u < zw; u++)
        for (let v = zh - 1, foot = plane((zh - 1) * zw + u) * 1.05, held = 0; v >= 0; v--) {
          if (earth[v * zw + u]) {
            [foot, held] = [plane(v * zw + u), 1];
            continue;
          }
          let [a, end, most, low, any] = [v, v, 0, 9, 9];
          for (; a >= 0 && end - a < 0.25 * tall(foot) * N + 2; a--) {
            const i = a * zw + u;
            const n = v - a;
            const e = plane(i);
            if (earth[i] && (zn[i] - e) * 2 < foot - e) continue; // 鞋面、裤脚上认成地的一两格，不把它切成两截
            for (; end > a; end--) (isle[end * zw + u] = earth[end * zw + u]), (earth[end * zw + u] = 0);
            earth[i] = 0;
            if (on[i] > 0.5 && !beside[fine(i)]) top[i] = 1; // 站得住雪，可是比地高出一截：是它的顶
            if (e > 0.03) most = Math.max(most, zn[i] / e);
            if (n > 1 && n < 7) low = Math.min(low, zn[i] / foot);
            any = Math.min(any, zn[i] / foot);
          }
          // 车底淋不着的那一截地不算车的，车踩在这一截的上头
          let [z, base] = [v, foot];
          while (z > end && z > v - 5 && !dry(z * zw + u)) z--;
          if (dry(z * zw + u)) {
            while (z > end && dry(z * zw + u)) z--;
            base = plane(z * zw + u);
          } else z = v;
          const down = held && (low < 9 ? low : any) < 1.15; // 踩着地
          // 和地一样平的（水洼）不是立着的东西；比雪还矮的整个埋住了
          const tiny = down && end > 0 && plane(end * zw + u) > 0.02 && (v - end + 1) * cell < 0.9 * tall(foot);
          if (tiny) for (let t = end; t <= v; t++) stand[t * zw + u] = -1;
          else if (most > 1.07) {
            // 往上走忽然近出一截的，是伸到它前头来的另一样东西（狗的头挡着后面那个人的腿），踩在哪儿看不见，也看它自己多近
            const own = [3, 4, 5, 6, 7].map((k) => zn[Math.max(end, z - k) * zw + u]).sort((a, b) => a - b)[2];
            for (let t = z, front = 0; t >= end; t--) {
              const i = t * zw + u;
              if (zn[i] < 1.06 * own) front = 0;
              else if (t < z - 4 && zn[i] > 1.12 * own && zn[i] > 1.08 * zn[i + 4 * zw]) front = 1;
              float[i] = +(!down || front);
              stand[i] = float[i] ? Math.max(base, 0.93 * zn[i]) : base;
            }
          }
          v = end;
        }
      // 只有薄薄几格、窄窄几格的不是顶，是轮廓上没分清
      const slight = (n, m, step, line, least) => {
        for (let j = 0; j < m; j++)
          for (let i = 0, a = 0; i <= n; i++) {
            if (i < n && top[j * line + i * step]) continue;
            if (i > a && (i - a) * cell < least * tall(zn[j * line + a * step])) for (let t = a; t < i; t++) top[j * line + t * step] = 0;
            a = i + 1;
          }
      };
      slight(zh, zw, zw, 1, 0.7);
      slight(zw, zh, 1, zw, 1);
      // 两腿中间、裙摆底下那一窄条，和两旁的腿是同一样东西，站得一样近
      const R = Math.round(0.035 / cell);
      const [left, right] = [new Float32Array(zw), new Float32Array(zw)];
      for (let v = 0; v < zh; v++) {
        const row = stand.subarray(v * zw, v * zw + zw);
        for (let u = 0; u < zw; u++) {
          [left[u], right[u]] = [0, 0];
          for (let k = 0; k <= R; k++) (left[u] = Math.max(left[u], row[u - k] || 0)), (right[u] = Math.max(right[u], row[u + k] || 0));
        }
        for (let u = 0; u < zw; u++) {
          const by = Math.min(left[u], right[u]);
          // 又矮又窄、两旁也没有高的，就埋住了
          if (row[u] < 0) (row[u] = by), (sunk[v * zw + u] = +!by);
          else if (row[u] && by < row[u] * 1.5) row[u] = Math.max(row[u], by);
        }
        calm(row);
      }
    }
    // 每样立着的东西多近，在周围抹匀：轮廓上的一点归它还是归地，看离哪个数近
    bulk = zn.map((d, i) => (stand[i] && on[i] < 0.3 ? (float[i] ? d : stand[i]) : 0));
    const some = bulk.map((d) => +(d > 0));
    for (const a of [bulk, some]) even(a, 14);
    bulk = bulk.map((d, i) => (some[i] > 0.004 ? d / some[i] : 0));
    const lone = spread(Float32Array.from(top, (v) => (v ? 0 : 9)), cell, cell);
    const away = spread(Float32Array.from(earth, (v) => (v ? 0 : 9)), cell, cell);
    const by = spread(Float32Array.from(stand, (v) => (v ? 0 : 9)), cell, cell);
    for (let i = 0; i < on.length; i++) {
      brim[i] = Math.min(254, on[i] * 255);
      const e = plane(i);
      const hid = sunk[i] || (stand[i] > e && e > 0.02 && lone[i] > 2.5 * cell && away[i] < 1.3 * tall(e) + 3 * cell);
      if (!hid && !(earth[i] && by[i] < 5 * cell)) continue;
      [on[i], brim[i], zn[i], lies[i]] = [1, 255, e, 1];
      if (hid) for (const k of [0, 1, w, w + 1]) [hold[fine(i) + k], near[fine(i) + k], wet[fine(i) + k], dry[fine(i) + k], behind[fine(i) + k]] = [200, e, 0, 0, hold[fine(i) + k] < 140 || isle[i] ? 2 : 1];
    }
    // 雪地里剩下的小坑（鞋、草丛、暗的一块），窄过两个雪厚的都盖住了
    if (f)
      for (let v = 0; v < zh; v++)
        for (let u = 0, a = -1; u < zw; u++) {
          const i = v * zw + u;
          if (!earth[i] && !lies[i]) continue;
          if (a >= 0 && u - a > 1 && (u - a) * cell < 2 * tall(plane(i))) {
            let n = 0;
            for (let j = v * zw + a + 1; j < i; j++) n += +(!stand[j] && !top[j] && zn[j] > plane(j) * 0.85);
            if (n === u - a - 1) for (let j = v * zw + a + 1; j < i; j++) ([on[j], brim[j], zn[j], lies[j]] = [1, 255, plane(j), 1]), [0, 1, w, w + 1].forEach((k) => (hold[fine(j) + k] = Math.max(200, hold[fine(j) + k])));
          }
          a = u;
        }
    // 离边多远。边是「再过去就挂不住了」的地方：屋檐、桌沿、伞边、帽子鼓下去的那一圈。
    // 被近的东西挡住的不算，雪从它后面接着铺过去；贴着墙、贴着人站的地方也不算，雪一直堆到跟前。
    // 往下那条边正对着人看，几乎是竖直的一面；往上那条边在背后，只圆一点点
    const gap = new Float32Array(zw * zh).fill(9);
    const off = (i, j, k) => on[j] < 0.25 && zn[j] < zn[i] * k; // on 是抹匀过的，正好拿来算边在这一格里的哪儿
    for (let v = 0, i = 0; v < zh; v++)
      for (let u = 0; u < zw; u++, i++) {
        if (on[i] < 0.06) continue;
        if (v > 1 && off(i, i - 2 * zw, 0.88)) gap[i] = tall(zn[i]) * 0.5;
        else if ((u > 1 && off(i, i - 2, 0.88)) || (u < zw - 2 && off(i, i + 2, 0.88))) gap[i] = cell * clamp(on[i] * 2 - 0.5, 0.02, 1);
        if (v < zh - 2 && off(i, i + 2 * zw, 1.06)) gap[i] = Math.min(gap[i], cell * clamp(on[i] * 2 - 0.5, 0.02, 1));
      }
    spread(gap, cell, cell * 2.6);
    // 两腿中间、桌脚中间露出来的一窄条，积不成一整床那么厚：放不下一个雪那么宽的圆的地方，按它自己的宽窄来
    const room = spread(Float32Array.from(on, (v) => (v < 0.25 ? 0 : 9)), cell, cell);
    const open = spread(room.map((v, i) => (v > tall(zn[i]) * 0.6 ? 0 : 9)), cell, cell);
    // 东西上的一团雪，站不了比自己还高：离同一个面上没雪的地方多远，就最多那么厚
    const plump = new Float32Array(zw * zh).fill(9);
    for (let v = 1, i = zw; v < zh - 1; v++) for (let u = 0; u < zw; u++, i++) if (on[i] < 0.3) for (const j of [i - 1, i + 1, i - zw, i + zw]) if (on[j] >= 0.3 && Math.abs(zn[j] / zn[i] - 1) < 0.08) plump[i] = 0;
    spread(plump, cell, cell);
    const core = spread(Float32Array.from(on, (v) => (v < 0.06 ? 9 : 0)), cell, cell); // 离积得成片的地方多远
    // 底下的地总有点高低：半米到两米一起一伏
    const dots = Float32Array.from({ length: 4096 }, rnd);
    const hill = (x, y) => {
      const X = Math.floor(x);
      const Y = Math.floor(y);
      const p = soft(0, 1, x - X);
      const q = soft(0, 1, y - Y);
      const g = (a, b) => dots[((X + a) * 57 + (Y + b) * 389) & 4095];
      return mix(mix(g(0, 0), g(1, 0), p), mix(g(0, 1), g(1, 1), p), q) - 0.5;
    };
    for (let v = 0, i = 0; v < zh; v++)
      for (let u = 0; u < zw; u++, i++) {
        const x = (u + 0.5) * cell;
        const y = (v + 0.5) * cell;
        const e = plane(i);
        const flat = lies[i] || (e > 0.02 && !stand[i] && (earth[i] > 0 || Math.abs(e / zn[i] - 1) < 0.2));
        if (flat && on[i] > 0.06) [lies[i], zn[i]] = [1, e]; // 地是一个平面，远近按平面算，一排比一排近
        const d = zn[i];
        const T = tall(d);
        let held = on[i];
        if (!flat) {
          // 东西上的雪边是破的：取的时候拧几下。花纹的大小分档，不跟着远近一点点变，不然是斜纹
          const q = 2 ** Math.round(Math.log2(T));
          const twist = (k) => (T / cell) * (0.7 * hill(x / q + k, y / q) + 0.22 * hill((x / q) * 2.7, (y / q) * 2.7 + k)); // 拧过头会断成一个个小岛
          const [X, Y] = [clamp(u + twist(0), 0, zw - 1.001), clamp(v + twist(40), 0, zh - 1.001)];
          const j = (Y | 0) * zw + (X | 0);
          if (!lies[j] && Math.abs(zn[j] / d - 1) < 0.12) held = mix(mix(on[j], on[j + 1], X % 1), mix(on[j + zw], on[j + zw + 1], X % 1), Y % 1);
        }
        const lap = 255 * soft(0.03, 0.3, held); // 东西上的雪铺到哪儿为止。边从两格中间斜着过去，不是一级级台阶
        // 只沾着零星几点的地方也铺上网，不然那几点画不出来。紧挨着一片雪的不算，不然雪边外面又是一圈小碎片
        if (held < 0.04) {
          if (flat) continue;
          brim[i] = lap;
          if (on[i] > 0.004 && away[i] > 5 * cell && core[i] > T) (cap[i] = T * 0.03), (brim[i] = 255);
          continue;
        }
        const [X, Y] = flat ? [(x - aw / 2) / e, 1.1 / e] : [x / d, y / d];
        const wave = 1 + (flat ? 0.6 : 0.3) * hill(X * 3.1, Y * 3.1) + (flat ? 0.34 : 0.2) * hill(X * 7.3 + 9, Y * 7.3);
        const lip = 1 - (1 - clamp(gap[i] / (T * 0.75))) ** 3;
        const slim = flat ? mix(1, clamp((room[i] / T) * 0.7), soft(0.6, 1.3, open[i] / T)) : 1;
        const land = (pic[(row(v * 2) + u * 2) * 4 + 1] + pic[(row(v * 2 + 1) + u * 2 + 1) * 4 + 1]) / 510;
        const thin = flat ? 1 : mix(0.4, 1, soft(0.35, 1, land)); // 越往陡处越薄
        cap[i] = T * (flat ? 0.78 : 0.9) * soft(0.22 + 0.3 * hill(X * 19, Y * 19), 0.75, held) * wave * lip * slim * thin;
        if (!flat) (cap[i] = Math.max(Math.min(cap[i], 1.4 * plump[i]), T * 0.03)), (brim[i] = lap);
      }
    // 白纸上画的地、圈掉的水面：雪到那儿薄下去，圆圆地收边
    if (fade) {
      const [gw, gh] = spec.land;
      const left = (x, y) => {
        const [X, Y] = [clamp((x / aw) * gw - 0.5, 0, gw - 1.001), clamp((y / ah) * gh - 0.5, 0, gh - 1.001)];
        const [i, p, q] = [(Y | 0) * gw + (X | 0), X % 1, Y % 1];
        return mix(mix(fade[i], fade[i + 1], p), mix(fade[i + gw], fade[i + gw + 1], p), q) / 255;
      };
      for (let i = 0; i < cap.length; i++) {
        if (!lies[i]) continue;
        const k = left(((i % zw) + 0.5) * cell, (((i / zw) | 0) + 0.5) * cell);
        cap[i] *= 1 - (1 - k) ** 3;
        brim[i] = Math.min(brim[i], k * 255);
      }
      for (let i = 0; i < hold.length; i++) if (hold[i] && !slant[i]) hold[i] *= soft(0.05, 0.5, left(((i % w) + 0.5) / N, (((i / w) | 0) + 0.5) / N));
    }
  }
  spots = new Uint32Array(w * h);
  let some = 0;
  for (let i = 0; i < w * h; i++) if (hold[i] > 10) spots[some++] = i;
  spots = spots.slice(0, some);
  const broad = new Set(spots.map((i) => i % w)).size / w; // 画里横着有多宽一截接得住雪
  {
    const each = Float32Array.from(spots, (i) => ((hold[i] / 255) * Math.min(1, 0.39 / Math.max(0.5, 0.00125 * spec.zoom * N * near[i]) ** 2)) / 1.2);
    odds = each.reduce((a, b) => a + b, 0);
    pool = new Uint32Array(some && 1 << 18);
    for (let k = 0, j = 0, sum = 0; k < pool.length; k++) {
      for (const to = ((k + 0.5) / pool.length) * odds; j < some - 1 && sum + each[j] < to; ) sum += each[j++];
      pool[k] = spots[j];
    }
  }
  /** 一条边底下接着的面，雪要和边上的一样高才连得成一片：x 处从 y 往下，和 top 一样厚，隔一段再回到自己的厚度 */
  const raise = (x, y, top) => {
    const u = clamp(Math.round(x / cell - 0.5), 0, zw - 1);
    for (let v = Math.max(0, Math.floor(y / cell)); v < zh && (v + 0.5) * cell < y + top * 1.6; v++) {
      const i = v * zw + u;
      if (cap[i] && !lies[i]) cap[i] = Math.max(cap[i], top * (1 - soft(0.5, 1.6, ((v + 0.5) * cell - y) / top)));
    }
  };
  /** 画面上 (u, v) 这一格新盖上一团，半径 r 格 */
  const dab = (u, v, r) => {
    const i = v * w + u;
    const c = cuts[size(r)][(rnd() * 4) | 0];
    for (let k = 0; k < c.length; k += 4) {
      const j = i + c[k + 2];
      if (u + c[k] < 0 || u + c[k] >= w || j < 0 || j >= K.length) continue;
      const to = Math.min(255, 90 + c[k + 3]);
      K[j] = to > K[j] ? to : K[j] - (K[j] - to) * 0.3;
    }
  };
  /** 一团雪落在 (u, v) 这一格，r 是半径（格）。没盖住的先盖住；已经盖住了，才在那儿堆高一点 */
  const land = (u, v, r) => {
    const i = (v >> 1) * zw + (u >> 1);
    const d = zn[i];
    if (D[v * w + u] > 70 && cap[i]) {
      const high = (PILE * (lies[i] ? 0.75 : 1.15) * tall(d) * r) / Math.max(0.5, 0.0019 * spec.zoom * N * near[v * w + u]);
      const R = Math.max(1, r * 0.55);
      const n = Math.ceil(R) - 1;
      for (let y = -n; y <= n; y++)
        for (let x = -n; x <= n; x++) {
          const j = i + y * zw + x;
          const q = (x * x + y * y) / (R * R);
          if (q >= 1 || (u >> 1) + x < 0 || (u >> 1) + x >= zw || !cap[j] || G[j] >= 1 || Math.abs(zn[j] / d - 1) > 0.15) continue;
          G[j] = Math.min(1, G[j] + (high * (1 - q)) / cap[j]);
        }
      dab(u, Math.round(v - G[i] * cap[i] * N), r);
    }
    stick(u, v, r);
  };
  /** 厚的往薄的摊。东西上的留得住一团团的样子；地是斜着看的，一点点高低就像一根根尖刺，要摊得平 */
  const level = (k, flat) => {
    for (let v = 0, i = 0; v < zh; v++)
      for (let u = 0; u < zw; u++, i++) {
        if (!cap[i]) continue;
        let s = 0;
        let n = 0;
        if (u && cap[i - 1]) (s += G[i - 1]), n++;
        if (u < zw - 1 && cap[i + 1]) (s += G[i + 1]), n++;
        if (v && cap[i - zw]) (s += G[i - zw]), n++;
        if (v < zh - 1 && cap[i + zw]) (s += G[i + zw]), n++;
        if (n) G[i] += (s / n - G[i]) * (lies[i] ? flat : k);
      }
  };

  /* ── 送进显卡 ── */
  const dT = kit.tex(w, h, { format: 'r8' });
  const kT = kit.tex(w, h, { format: 'r8' });
  const zT = kit.tex(zw, zh, { format: 'r16f' });
  const eT = kit.tex(zw, zh, { format: 'r8' });
  const fT = kit.tex(w, h, { format: 'r8' });
  const sT = kit.tex(zw, zh, { format: 'rgba16f' });
  const half = new Uint16Array(zw * zh);
  const one = new Float32Array(1);
  const bits = new Uint32Array(one.buffer);
  const halve = (x) => ((one[0] = x), Math.max(0, (bits[0] >>> 13) - 114688));
  const nT = kit.tex(zw, zh, { format: 'rgba16f', filter: 'nearest' });
  const pour = () => {
    dT.put(D);
    kT.put(K);
    for (let i = 0; i < half.length; i++) half[i] = cap[i] ? halve(G[i] * cap[i]) : 0;
    zT.put(half);
  };
  /** 雪面的网：四个角有一个能积雪的格子才要。边上的雪也定下来以后再织 */
  const net = { b: gl.createBuffer(), n: 0 };
  const seal = () => {
    even(cap, 3, cap);
    for (let i = 0; i < brim.length; i++) if (lies[i] && brim[i] < 255) brim[i] = Math.min(brim[i], 255 * soft(0.08, 0.5, cap[i] / tall(zn[i])));
    // 东西上的雪，离下沿、两旁三格以内薄下去：一格之内从最厚落到没有，边上全是锯齿
    const rim = Float32Array.from(cap, (c) => (c > 0 ? 9 : 0));
    for (let v = zh - 2; v >= 0; v--) {
      for (let u = 1, i = v * zw + 1; u < zw; u++, i++) rim[i] = Math.min(rim[i], rim[i - 1] + 1, rim[i + zw] + 1);
      for (let u = zw - 2, i = v * zw + u; u >= 0; u--, i--) rim[i] = Math.min(rim[i], rim[i + 1] + 1);
    }
    for (let i = 0; i < cap.length; i++) if (cap[i] && !lies[i]) cap[i] *= mix(0.2, 1, soft(0, 3.5, rim[i]));
    eT.put(brim);
    // 挡在前面的东西：fT 是它的轮廓（细），sT 是它站在多近（粗，往外多铺两格，轮廓上才取得准）
    const veil = new Uint8Array(w * h);
    for (let v = 0, i = 0; v < h; v++) for (let u = 0; u < w; u++, i++) veil[i] = stand[(v >> 1) * zw + (u >> 1)] && (hold[i] < 140 || behind[i] > 1) ? 255 : 0;
    fT.put(veil.map((c, i) => (c * 4 + (veil[i - 1] || 0) + (veil[i + 1] || 0) + (veil[i - w] || 0) + (veil[i + w] || 0)) >> 3));
    for (let n = 2; n--; ) {
      const was = stand.slice();
      for (let v = 1; v < zh - 1; v++) for (let u = 1, i = v * zw + 1; u < zw - 1; u++, i++) if (!was[i]) stand[i] = Math.max(was[i - 1], was[i + 1]) || Math.max(was[i - zw], was[i + zw]);
    }
    for (let v = 0; v < zh; v++) calm(stand.subarray(v * zw, v * zw + zw));
    const far = new Uint16Array(zw * zh * 4);
    for (let i = 0; i < zw * zh; i++) [far[i * 4], far[i * 4 + 1]] = [halve(stand[i]), halve(bulk[i])];
    sT.put(far);
    // 贴着雪的空格子跟着雪算远近，不然边上会被当成远处挡掉
    const was = zn.slice();
    for (let v = 1; v < zh - 1; v++)
      for (let u = 1, i = v * zw + 1; u < zw - 1; u++, i++) if (!cap[i]) zn[i] = Math.max(...[i - 1, i + 1, i - zw, i + zw, i - zw - 1, i - zw + 1, i + zw - 1, i + zw + 1].map((j) => (cap[j] ? was[j] : 0))) || was[i];
    // 一堆雪顶上是朝天的，往下才跟着底下的帽子、伞弯过去：离上沿多远，按能积的厚度算
    const bend = new Float32Array(zw * zh);
    for (let v = 1, i = zw; v < zh; v++) for (let u = 0; u < zw; u++, i++) if (cap[i]) bend[i] = cap[i - zw] && Math.abs(zn[i - zw] / zn[i] - 1) < 0.1 ? Math.min(1, bend[i - zw] + cell / (2.6 * tall(zn[i]))) : 0;
    even(bend, 4, cap);
    const a = new Uint16Array(zw * zh * 4);
    const f = spec.floor;
    for (let i = 0; i < zw * zh; i++) {
      // 地是斜着看过去的，越远越平：画面上一点点高低差，真正的坡缓得多
      const e = f && f[1] > 0 ? ((i % zw) + 0.5) * cell * f[0] + (((i / zw) | 0) + 0.5) * cell * f[1] + f[2] : 0;
      const lay = e > 0.02 && Math.abs(e / zn[i] - 1) < 0.2 ? clamp(e / f[1] / 0.5, 0.12, 0.6) : 0.55;
      [a[i * 4], a[i * 4 + 1], a[i * 4 + 2], a[i * 4 + 3]] = [halve(zn[i]), halve(tall(zn[i])), halve(lay), halve(lies[i] ? 0 : 0.5 + 0.5 * bend[i])];
    }
    nT.put(a);
    const list = [];
    for (let v = 0; v < zh - 1; v++)
      for (let u = 0, i = v * zw; u < zw - 1; u++, i++) if (cap[i] || cap[i + 1] || cap[i + zw] || cap[i + zw + 1]) list.push(i, i + zw, i + 1, i + 1, i + zw, i + zw + 1);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, net.b);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(list), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    net.n = list.length;
  };

  /** 一小团一小团的起伏，0..1 */
  const grit = (x, y) => {
    const X = Math.floor(x);
    const Y = Math.floor(y);
    const p = soft(0, 1, x - X);
    const q = soft(0, 1, y - Y);
    const g = (a, b) => blot[((X + a) * 57 + (Y + b) * 389) & 4095];
    return mix(mix(g(0, 0), g(1, 0), p), mix(g(0, 1), g(1, 1), p), q);
  };
  /** 化：先从湿的、薄的地方开窟窿，剩下几小块再慢慢缩没。k 是化掉几成；一次做四分之一的格子，错开着挑 */
  let quarter = 0;
  const fast = new Float32Array(w * h); // 每一格化得多快：一小团一小团的，不能是方的
  for (let v = 0, i = 0; v < h; v++) for (let u = 0; u < w; u++, i++) if (hold[i]) fast[i] = 0.35 + dry[i] / 70 + 1.5 * grit(u / 5, v / 5) + 0.3 * blot[(i * 7) & 4095];
  const thaw = (k) => {
    quarter = (quarter + 1) & 3;
    for (let v = 0; v < h; v++)
      for (let i = v * w + ((quarter + v * 2 + (v >> 1)) & 3), end = v * w + w; i < end; i += 4) {
        if (!D[i]) continue;
        const left = D[i] - k * 4 * 255 * fast[i];
        D[i] = left > 0 ? left : 0;
      }
    for (let i = 0; i < G.length; i++) if (G[i]) G[i] = Math.max(0, G[i] - k * 1.4);
  };
  /** 在 (x, y) 堆一小堆：半径 r，中间比原来高 k 成 */
  const heap = (x, y, r, k) => {
    const [cx, cy, R] = [x / cell - 0.5, y / cell - 0.5, r / cell];
    const seed = (rnd() * 4096) | 0;
    for (let v = Math.max(0, Math.ceil(cy - R * 0.6)); v <= Math.min(zh - 1, cy + R * 0.6); v++)
      for (let u = Math.max(0, Math.ceil(cx - R)); u <= Math.min(zw - 1, cx + R); u++) {
        const i = v * zw + u;
        const q = ((u - cx) / R) ** 2 + ((v - cy) / R / 0.6) ** 2;
        if (q > 1 || !cap[i]) continue;
        G[i] = Math.min(1.7, G[i] + k * (1 - q) * (0.7 + 0.6 * blot[(i * 13) & 4095]));
        for (const [m, n] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const [X, Y] = [u * 2 + m, v * 2 + n];
          const e = Math.hypot((X / 2 - 0.25 - cx) / R, (Y / 2 - 0.25 - cy) / R / 0.6);
          if (hold[Y * w + X] && e + 0.7 * grit(X / 4 + seed, Y / 4) + 0.12 * blot[(X * 131 + Y * 29 + seed) & 4095] < 1.05) D[Y * w + X] = Math.max(D[Y * w + X], 235 - 90 * q); // 轮廓不圆
        }
      }
  };

  const wipe = () => {
    D.fill(0);
    K.fill(0);
    G.fill(0);
    wet.set(dry);
    owed = 0;
  };
  /** 第 i 格的雪面现在在画面上哪儿、多近 */
  const where = (i) => {
    const [u, v] = [i % w, (i / w) | 0];
    const c = (v >> 1) * zw + (u >> 1);
    return [(u + 0.5) / N, (v + 0.5) / N - G[c] * cap[c], near[i]];
  };
  /** 从 (x, y) 看过去，多近的地上的雪给立着的东西挡住了没有。i 是第几格 */
  const veiled = (i, d) => stand[i] > 0 && (stand[i] - d) / spec.floor[1] > 0.003;
  return { N, w, h, h0, D, hold, behind, near, wet, zw, zh, cell, cap, G, zn, rnd, broad, close, tall, soft, PILE, stick, land, dab, gust, strew, pick, pack, level, pour, wipe, raise, seal, thaw, heap, where, veiled, lies, blot, dT, kT, zT, nT, eT, fT, sT, net, dom: [w / N, h / N] };
};
