/* 刺绣。针脚在后台线程里排好（thread.js），按顺序画进一组离屏画布：颜色、走向、高低；每帧只对它们打一次光（shade.js）。
   进度只有几个数：绣到第几针 head、拆了多少 gone、翻到几度 turn、看哪一块 cam。画面全由它们算出来 */
codimgStage(async (kit) => {
  const { gl, spec, clamp, ease } = kit;
  const Z = codimgSilk;
  const prog = {
    sew: kit.prog(Z.SEW, Z.SEWN),
    hole: kit.prog(Z.HOLE, Z.HOLED),
    light: kit.prog(Z.SHEET, Z.LIGHT),
    page: kit.prog(null, Z.PAGE),
    copy: kit.prog(null, Z.COPY),
    line: kit.prog(Z.LINE, Z.LINED),
    pin: kit.prog(Z.PIN, Z.PINNED),
  };
  const two = kit.pics.length > 1;
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const lum = ([r, g, b]) => r * 0.3 + g * 0.6 + b * 0.1;
  const seconds = kit.calm ? 2 : spec.seconds;

  /* ── 声音 ── */
  const { voices, beds, hiss, tone, dice } = kit.sound;
  /** 针扎过绷紧的布：一声闷闷的「噗」 */
  voices.prick = (c, out, t, { gain = 0.1, pan = 0, f = 1 }) => {
    tone(c, out, t, { f: 420 * f, to: 210 * f, dur: 0.045, gain: gain * 0.8, pan, attack: 0.002 });
    hiss(c, out, t, { from: 1500 * f, to: 700, dur: 0.035, gain, q: 0.9, pan, attack: 0.002 });
  };
  /** 线从布里抽过去：丝丝的一声 */
  voices.draw = (c, out, t, { gain = 0.05, dur = 0.22, pan = 0 }) => hiss(c, out, t, { from: 3400, to: 6200, dur: dur * 0.6, gain, q: 1.6, pan, attack: dur * 0.4 });
  /** 布翻过来 */
  voices.flap = (c, out, t, { gain = 0.3, pan = 0 }) => {
    hiss(c, out, t, { from: 260, to: 1500, dur: 0.34, gain, q: 0.6, attack: 0.2, pan: -pan });
    hiss(c, out, t + 0.36, { from: 1300, to: 240, dur: 0.4, gain: gain * 0.8, q: 0.6, attack: 0.05, pan });
    tone(c, out, t + 0.4, { f: 150, to: 80, dur: 0.16, gain: gain * 0.35 });
  };
  const silkBed = (freq, q, rate) => (c, out) => {
    const s = c.createBufferSource();
    s.buffer = kit.sound.noise(c);
    s.loop = true;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q;
    const g = c.createGain();
    g.gain.value = 0.6;
    const o = c.createOscillator();
    const by = c.createGain();
    o.frequency.value = rate;
    by.gain.value = 0.4;
    o.connect(by).connect(g.gain);
    s.connect(f).connect(g).connect(out);
    s.start();
    o.start();
  };
  beds.sew = silkBed(2600, 0.7, 9);
  beds.pull = silkBed(4800, 1.8, 23);
  kit.sound.room(0.12);

  /* ── 两面 ── */
  const rough = 1 / 580; // 线宽占画长边的几分之几
  /** 这张画现在该用多粗的线（原图像素）：屏幕上太细就成了灰 */
  const gauge = (pic, k) => {
    let w = Math.max(Math.max(pic.w, pic.h) * rough, 2.4 / k);
    if (kit.low) w *= 1.3;
    if (spec.stitches) w *= clamp(Math.sqrt((1.05 * pic.w * pic.h) / (w * w) / spec.stitches), 0.35, 4);
    return w;
  };
  const load = (d) => {
    const f = kit.buffer(d.f);
    const c = kit.buffer(d.c);
    return { f, c, vao: gl.createVertexArray() };
  };
  const drop = (g) => g && (gl.deleteBuffer(g.f), gl.deleteBuffer(g.c), gl.deleteVertexArray(g.vao));
  /** 从第 from 针开始画：WebGL2 没有起始实例，只能挪缓冲的起点 */
  const aim = (g, from) => {
    gl.bindVertexArray(g.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, g.f);
    for (const l of [0, 1]) {
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, 4, gl.FLOAT, false, 32, from * 32 + l * 16);
      gl.vertexAttribDivisor(l, 1);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, g.c);
    for (const l of [2, 3]) {
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, 4, gl.UNSIGNED_BYTE, true, 8, from * 8 + (l - 2) * 4);
      gl.vertexAttribDivisor(l, 1);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  };
  const blank = kit.tex(1, 1, { format: 'r8', data: new Uint8Array([0]) });
  const sides = [];
  /** 布的颜色：纯底的画就是它的底色；别的是亚麻，沾一点画的颜色，暗的画布也沉一些 */
  const clothOf = (d, ground) => {
    if (spec.cloth) return rgb(spec.cloth);
    if (ground) return ground.map((v) => v / 255);
    const m = d.mean.map((v) => v / 255);
    const l = Math.max(0.05, lum(m));
    const k = 0.62 + 0.3 * ease(l / 0.5);
    return [0.985, 0.945, 0.87].map((v, i) => clamp(v * k * (1 + 0.1 * (m[i] / l - 1))));
  };
  /** 四边是不是同一种颜色，也就是页面底色；是就留着布不绣 */
  const plain = (px, w, h, bg) => {
    if (spec.ground === true) return null;
    let [same, all] = [0, 0];
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x += y && y < h - 1 ? w - 1 : 1) {
        const i = (y * w + x) * 4;
        all++;
        if (Math.max(Math.abs(px[i] - bg[0]), Math.abs(px[i + 1] - bg[1]), Math.abs(px[i + 2] - bg[2])) < 9) same++;
      }
    const hard = Math.min(...bg) > 238 || Math.max(...bg) < 18;
    return spec.ground === false || same > all * (hard ? 0.5 : 0.93) ? bg : null;
  };
  /** 排一张画的针 */
  const stitch = async (i) => {
    const s = sides[i];
    const { pic } = s;
    const k = kit.fit(pic).k;
    const sw = gauge(pic, k);
    const K = Math.min(2.5 / sw, Math.sqrt(2.2e6 / (pic.w * pic.h)));
    const pool = await kit.open(i);
    const bg = rgb(pic.bg).map((v) => Math.round(v * 255));
    const grab = async (k) => {
      const w = Math.max(16, Math.round(pic.w * k));
      const h = Math.max(16, Math.round(pic.h * k));
      const px = new Uint8ClampedArray(w * h * 4);
      await pool.raster(w / pic.w, 0, 0, w, h, (im, y) => px.set(im.data, y * w * 4));
      for (let n = 0; n < px.length; n += 4) {
        const a = px[n + 3] / 255;
        if (a < 1) for (let c = 0; c < 3; c++) px[n + c] = px[n + c] * a + bg[c] * (1 - a);
      }
      return { px, w, h };
    };
    const { px, w, h } = await grab(K);
    const fine = await grab(Math.min(K * (kit.low ? 1.5 : 2), Math.sqrt(4.4e6 / (pic.w * pic.h))));
    const ground = plain(px, w, h, bg);
    const f = spec.focus[i];
    const old = s.crew;
    s.crew = codimgNeedle();
    const at = s.from || [pic.w * 0.25, pic.h * 0.78];
    const d = await s.crew.sew({ px, w, h, fine, K, sw: sw * K, seed: spec.seed + i, ground, focus: f && f.map((v) => v * K), back: !two, seek: f ? null : await grab(620 / Math.max(pic.w, pic.h)), from: at.map((v) => v * K), many: spec.stitches || (kit.low ? 60000 : 150000) });
    old?.close();
    s.ink?.drop();
    s.ink = kit.tex(d.w, d.h, { format: 'r8', data: d.line });
    s.cloth = clothOf(d, ground);
    s.bare = !!ground;
    s.sw = d.sw;
    s.k = k;
    s.tail = d.tail;
    s.focus = d.focus;
    s.eyes = d.eyes;
    s.sure = d.sure;
    adopt(s, d);
  };
  /** 新排好的次序装进显存；一张画的，背面也一起 */
  const adopt = (s, d) => {
    drop(s.geo);
    Object.assign(s, { n: d.n, late: d.late, f: d.f, c: d.c, geo: load(d) });
    s.undo = d.undo;
    if (!two) {
      const b = sides[1];
      drop(b.geo);
      Object.assign(b, { n: d.back.n, geo: load(d.back), cloth: s.cloth, sw: s.sw, k: s.k, tail: [s.pic.w - s.tail[0], s.tail[1]], ink: null });
    }
    dirty = true;
  };
  /* ── 离屏画布：一组三张 ── */
  const board = () => {
    const fb = gl.createFramebuffer();
    const B = { w: 0, h: 0, t: [], fb };
    B.size = (w, h) => {
      [w, h] = [Math.max(2, Math.round(w)), Math.max(2, Math.round(h))];
      if (w === B.w && h === B.h) return false;
      for (const t of B.t) t.drop();
      [B.w, B.h] = [w, h];
      B.t = [0, 1, 2].map(() => kit.tex(w, h));
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      B.t.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t.tex, 0));
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
      return true;
    };
    B.clear = () => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.viewport(0, 0, B.w, B.h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    };
    return B;
  };
  let G = board(); // 眼前这一面
  let H = board(); // 绣的时候存着已经落定的针；翻面时是另一面
  const copy = (A, B) => {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, A.fb);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, B.fb);
    for (let i = 0; i < 3; i++) {
      gl.readBuffer(gl.COLOR_ATTACHMENT0 + i);
      gl.drawBuffers([0, 1, 2].map((j) => (i === j ? gl.COLOR_ATTACHMENT0 + j : gl.NONE)));
      gl.blitFramebuffer(0, 0, A.w, A.h, 0, 0, B.w, B.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    }
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
  };

  /* ── 状态 ── */
  let mode = 'pic'; // pic 原画；sew 褪色、绣；done 绣好了；back 正在变回画
  let side = 0;
  let clock = 0; // 这一段走了几秒
  let head = 0; // 绣到第几针（按正面的数）
  let drain = 0;
  let undo = 0; // 变回画走了几成
  let origin = [0, 0];
  let gone = 0;
  let goneTo = 0;
  let sweep = 0;
  let flip = null; // { t, dir }
  let turned = false; // 翻过面了：下一步是变回画
  let hurry = 1;
  let want = null; // 针还没排好就点了：排好了马上开始
  let dirty = true;
  let set = 0; // H 里已经落定到第几针
  let holes = false;
  let moved = 0;
  let pulled = null; // 正拽着线头
  let letGo = 0;
  let told = false;
  let busy = null; // 正在后台算的
  let staged = false; // 正在放演示，别自己抢着演
  const cam = { z: 1, x: 0.5, y: 0.5 }; // 放大几倍，画的哪一点在窗口的哪儿：x y 是画里的比例
  const goal = { z: 1, x: 0.5, y: 0.5 };
  const lamp = { x: 0.3, y: 0.2 };
  let hand = 0; // 手管着灯的程度
  const me = () => sides[side];
  const rectOf = (s, z = cam) => {
    const v = kit.fit(s.pic);
    if (z.z === 1) return v;
    const k = v.k * z.z;
    const [w, h] = [v.w * z.z, v.h * z.z];
    // 放大以后画里 (x,y) 那一点正好落在它原来的位置
    return { x: v.x + v.w * z.x - w * z.x, y: v.y + v.h * z.y - h * z.y, w, h, k };
  };
  const FADE = 0.75; // 褪色几秒
  const LEAD = 0.45; // 褪到一半，第一针就下去了
  /** 绣了 t 秒该到第几针：起手慢，中间稳，脸上又慢下来 */
  const pace = (t) => {
    const s = me();
    const u = clamp(t / seconds);
    const cut = 0.8;
    if (u >= cut) return s.late + (s.n - s.late) * (1 - (1 - (u - cut) / (1 - cut)) ** 1.6);
    const v = u / cut;
    // 起手是平方，过了头一成就稳稳地走
    const a = 0.3;
    const top = 1 / (1 - a / 2);
    return s.late * (v < a ? (top * v * v) / (2 * a) : top * (v - a / 2));
  };

  /* ── 针 ── */
  const PINS = kit.low ? 3 : 4;
  const pins = Array.from({ length: PINS }, () => ({}));
  let luck = kit.rng(spec.seed + 5);
  const resetPins = () => {
    luck = kit.rng(spec.seed + 5);
    pins.forEach((p, i) => Object.assign(p, { on: 0, u: i / PINS, dur: 0.8, a: null, tip: null, old: null, col: [1, 1, 1] }));
  };
  resetPins();
  /** 下一针落在哪：在马上要绣的那些里，挑离自己近、离别的针远的 */
  const next = (p, at, win) => {
    const s = me();
    const [x0, y0] = [p.x ?? origin[0], p.y ?? origin[1]];
    const L = Math.max(s.pic.w, s.pic.h);
    let best = -1;
    let top = 1e9;
    for (let t = 0; t < 70; t++) {
      const j = Math.min(s.n - 1, Math.floor(at + luck() * win));
      const [x, y] = [s.f[j * 8], s.f[j * 8 + 1]];
      let v = Math.abs(Math.hypot(x - x0, y - y0) / L - 0.018) - s.f[j * 8 + 3] / L + (s.f[j * 8 + 7] > 1 ? 1 : 0); // 只跟着打底和面上的长针走：细针是回头补的，落在后面
      for (const o of pins) if (o !== p && o.from) v += 0.07 * Math.exp(-(((o.x - x) ** 2 + (o.y - y) ** 2) / (L * 0.12) ** 2));
      if (v < top) (top = v), (best = j);
    }
    return best;
  };
  const ends = (s, j) => {
    const o = j * 8;
    const [c, d] = [Math.cos(s.f[o + 2]) * s.f[o + 3], Math.sin(s.f[o + 2]) * s.f[o + 3]];
    return [
      [s.f[o] - c, s.f[o + 1] - d],
      [s.f[o] + c, s.f[o + 1] + d],
    ];
  };
  /** 这一针的线色；单独一根悬着的线提亮一点，不然深色的看不见 */
  const pick = (s, j) => [0, 1, 2].map((v) => 0.12 + (s.c[j * 8 + v] / 255) * 0.88);

  /* ── 线：一串点，彼此隔着固定的距离，有分量，会打弯 ── */
  const rope = (n) => ({ n, x: new Float32Array(n), y: new Float32Array(n), px: new Float32Array(n), py: new Float32Array(n), col: Array.from({ length: n }, () => [1, 1, 1]), len: 0, live: false });
  const lay = (r, a, b, sag = 0) => {
    for (let i = 0; i < r.n; i++) {
      const t = i / (r.n - 1);
      r.x[i] = r.px[i] = a[0] + (b[0] - a[0]) * t;
      r.y[i] = r.py[i] = a[1] + (b[1] - a[1]) * t + sag * 4 * t * (1 - t); // 一上来就是弯的，不然多出来的线会挤成锯齿
    }
    r.live = true;
  };
  /** ends：两头钉在哪，没有就自由垂着 */
  const swing = (r, dt, a, b, { pull = 1, drag = 3, wind = 0 } = {}) => {
    const f = Math.exp(-drag * dt);
    const g = kit.H * 1.5 * pull * dt * dt;
    for (let i = 0; i < r.n; i++) {
      const [x, y] = [r.x[i], r.y[i]];
      r.x[i] += (x - r.px[i]) * f + wind * Math.sin(kit.time * 1.7 + i * 0.35) * dt * dt * kit.H;
      r.y[i] += (y - r.py[i]) * f + g;
      r.px[i] = x;
      r.py[i] = y;
    }
    const L = r.len / (r.n - 1);
    for (let k = 0; k < 14; k++) {
      [r.x[0], r.y[0]] = a;
      if (b) [r.x[r.n - 1], r.y[r.n - 1]] = b;
      for (let i = 0; i + 1 < r.n; i++) {
        const [dx, dy] = [r.x[i + 1] - r.x[i], r.y[i + 1] - r.y[i]];
        const d = Math.hypot(dx, dy) || 1e-3;
        const e = d - L;
        if (e < 0 && !r.stiff) continue;
        const m = (e / d) * 0.5;
        r.x[i] += dx * m;
        r.y[i] += dy * m;
        r.x[i + 1] -= dx * m;
        r.y[i + 1] -= dy * m;
      }
      // 不许折死弯：隔一个的两点别挨太近
      for (let i = 0; i + 2 < r.n; i++) {
        const [dx, dy] = [r.x[i + 2] - r.x[i], r.y[i + 2] - r.y[i]];
        const d = Math.hypot(dx, dy) || 1e-3;
        const e = d - L * 1.55;
        if (e > 0) continue;
        const m = (e / d) * 0.12;
        r.x[i] += dx * m;
        r.y[i] += dy * m;
        r.x[i + 2] -= dx * m;
        r.y[i + 2] -= dy * m;
      }
    }
    [r.x[0], r.y[0]] = a;
    if (b) [r.x[r.n - 1], r.y[r.n - 1]] = b;
  };
  const tail = rope(46);
  tail.stiff = true;
  let hook = [0, 0]; // 线从布的哪一点出来（原图像素）
  let hue = [1, 1, 1];

  /* ── 画线、画针 ── */
  const wire = { buf: gl.createBuffer(), data: new Float32Array(0), n: 0 };
  wire.vao = kit.vao([0, 1, 2].map((l) => [l, wire.buf, 4, { stride: 48, off: l * 16 }]));
  let verts = [];
  /** 折线变成一条带子。w：半宽（像素），rise(t)：离布多高（只管影子偏多远） */
  const ribbon = (r, w, alpha, rise) => {
    // 先用样条补密，看不出折角
    const pts = [];
    for (let i = 0; i + 1 < r.n; i++) {
      const [a, b, c, d] = [Math.max(0, i - 1), i, i + 1, Math.min(r.n - 1, i + 2)];
      for (let k = 0; k < 4; k++) {
        const t = k / 4;
        const f = (p) => 0.5 * (2 * p[b] + (p[c] - p[a]) * t + (2 * p[a] - 5 * p[b] + 4 * p[c] - p[d]) * t * t + (3 * p[b] - p[a] - 3 * p[c] + p[d]) * t * t * t);
        pts.push([f(r.x), f(r.y), i]);
      }
    }
    pts.push([r.x[r.n - 1], r.y[r.n - 1], r.n - 1]);
    let [ox, oy] = [1, 0];
    pts.forEach(([x, y, i], j) => {
      const [p, q] = [pts[Math.max(0, j - 1)], pts[Math.min(pts.length - 1, j + 1)]];
      const m = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (m > 1e-3) [ox, oy] = [(q[0] - p[0]) / m, (q[1] - p[1]) / m];
      const h = rise(j / (pts.length - 1));
      const c = r.col[i];
      const put = (s) => verts.push(x, y, s, w, c[0], c[1], c[2], alpha, ox, oy, h, 0);
      if (!j) put(-1);
      put(-1);
      put(1);
      if (j === pts.length - 1) put(1);
    });
  };
  const flush = (dark, fat) => {
    if (!verts.length) return;
    const d = new Float32Array(verts);
    gl.bindBuffer(gl.ARRAY_BUFFER, wire.buf);
    gl.bufferData(gl.ARRAY_BUFFER, d, gl.DYNAMIC_DRAW);
    const v = Math.hypot(...light2()) || 1;
    for (const k of dark ? [1, 0] : [0]) {
      prog.line.set({ uRes: [kit.W, kit.H], uOff: k ? [0.35 * kit.dpr, 1 * kit.dpr] : [0, 0], uFat: k ? fat : 0.6, uDark: k, uLight: light2().map((x) => x / v) });
      gl.bindVertexArray(wire.vao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, d.length / 12);
    }
    verts = [];
  };
  const pinBuf = gl.createBuffer();
  const pinVao = kit.vao([0, 1].map((l) => [l, pinBuf, 4, { stride: 32, off: l * 16, div: 1 }]));

  /* ── 灯 ── */
  const lampAt = () => {
    const v = kit.view;
    return [v.x + v.w * lamp.x, v.y + v.h * lamp.y, Math.max(v.w, v.h) * 0.62];
  };
  const light2 = () => {
    const v = kit.view;
    return [lamp.x - 0.5 + 0.01, (lamp.y - 0.5) * (v.h / v.w)];
  };

  /* ── 翻面：一条有回弹的转角曲线；离轴远的地方慢半拍，布就软了 ── */
  const TURN = 1.25;
  const LAG = 0.1;
  const COLS = 40;
  const bend = (t) => {
    const u = clamp(t / TURN);
    return Math.PI * (ease(u) + Math.sin(Math.PI * clamp((u - 0.55) / 0.45)) * 0.035 * (1 - u));
  };
  /** 整块布这一刻弯成什么样：从轴往两边一小段一小段接着量出去，每段按自己的角度走，接出来就是一条连着的弧。
      （每列各自绕轴转的话，侧立时中间会断开，错一个台阶。）t 是空就是平的 */
  const curve = (w, t) => {
    const out = new Float32Array(82 * 3);
    const half = w / 2;
    if (t === null) {
      for (const i of [0, 41]) out[i * 3] = -half, (out[i * 3 + 3] = half); // prettier-ignore
      return out;
    }
    const m = 6;
    for (const row of [0, 1]) {
      let [x, z] = [0, 0];
      const at = (f) => bend(t - LAG * f * f * (0.85 + 0.15 * row));
      for (let i = 0; i <= COLS / 2; i++) {
        const f = i / (COLS / 2);
        for (let k = 0; i && k < m; k++) {
          const a = at(f - (k + 0.5) / m / (COLS / 2));
          x += (Math.cos(a) * half) / (COLS / 2) / m;
          z += (Math.sin(a) * half) / (COLS / 2) / m;
        }
        const o = (row * 41 + COLS / 2) * 3;
        out.set([x, z, at(f)], o + i * 3);
        out.set([-x, -z, at(f)], o - i * 3);
      }
    }
    return out;
  };

  const main = () => {
    if (mode === 'pic') return kit.main(kit.t('sew'), () => begin());
    if (mode === 'back') return kit.main(kit.t('sew'), () => begin());
    if (mode === 'sew' || (mode === 'done' && turned && (two || side === 0))) return kit.main(kit.t('back'), revert);
    kit.main(kit.t(side && !two ? 'front' : two ? 'other' : 'flip'), turnOver);
  };
  const ready = () => sides[0].geo && sides[1].geo;
  /** 从原图的 (x, y) 开始绣 */
  function begin(x, y) {
    if (mode === 'sew' || mode === 'done') return;
    const s = me();
    if (x === undefined) {
      // 点的是按钮：从离脸远的那个下角起针
      const f = s.focus || [s.pic.w / 2, s.pic.h / 2];
      [x, y] = [s.pic.w * (f[0] > s.pic.w / 2 ? 0.16 : 0.84), s.pic.h * 0.86];
    }
    if (!ready() || busy) {
      want = [x, y];
      kit.hint(kit.t('busy'));
      return;
    }
    want = null;
    if (mode === 'back') {
      // 半路又要绣：针都还在，接着亮出来
      mode = 'done';
      clock = 9;
      return main();
    }
    origin = [x, y];
    s.from = origin;
    mode = 'sew';
    clock = 0;
    head = 0;
    set = 0;
    drain = 0;
    undo = 0;
    gone = goneTo = 0;
    holes = false;
    turned = false;
    hurry = 1;
    tail.live = false;
    dirty = true;
    resetPins();
    kit.hint();
    kit.sound.play('draw', { gain: 0.15, dur: 0.7 });
    // 换个地方起针，先后要重排；褪色的这会儿工夫够了
    if (s.crew) {
      busy = s.crew.from(x, y).then((d) => {
        busy = null;
        if (mode === 'sew' && clock < LEAD + 0.05) adopt(s, d);
      }, fail);
    }
    main();
  }
  const fail = (e) => {
    busy = null;
    console.error(e);
    kit.say(e.message);
  };
  function revert() {
    if (flip || mode === 'pic' || mode === 'back') return;
    goal.z = 1;
    mode = 'back';
    clock = 0;
    undo = 0;
    pulled = null;
    const at = kit.at;
    origin = at.seen && kit.idle < 3 ? [clamp(at.x, 0, me().pic.w), clamp(at.y, 0, me().pic.h)] : me().focus || [me().pic.w / 2, me().pic.h / 2];
    kit.sound.play('draw', { gain: 0.13, dur: 1.1 });
    main();
  }
  function turnOver() {
    if (flip || mode !== 'done') return;
    goal.z = 1;
    if (gone > 0) goneTo = 0;
    pulled = null;
    flip = { t: 0, set: false };
    main();
  }
  const finish = () => {
    mode = 'done';
    clock = 0;
    sweep = 0.001;
    kit.idle = 0;
    dirty = true;
    kit.sound.play('bell', { f: 659, gain: 0.08, dur: 1.6 });
    kit.sound.play('bell', { f: 988, gain: 0.05, dur: 2, wait: 0.09 });
    kit.sound.whole(two ? side : 0);
    const s = me();
    hook = [...s.tail];
    hue = pick(s, s.undo?.[0] ?? 0);
    if (!told && kit.ui) {
      told = true;
      kit.hint(kit.t('done'), 7);
    }
    main();
  };

  /* ── 推进 ── */
  const scr = ([x, y], r = rectOf(me())) => [r.x + x * r.k, r.y + y * r.k];
  const tailLen = () => kit.H * 0.085;
  let since = 0; // 离上一声「噗」多久
  /** 针走的路，m 从 0 到 1：从布里出来，绕半个圆，隔一段再扎下去 */
  const loop = (p, m, k) => {
    const [h, c] = [Math.sin(Math.PI * m) * k * p.tall, 0.5 - 0.5 * Math.cos(Math.PI * m)];
    return [p.a[0] + (p.b[0] - p.a[0]) * c + p.up[0] * h, p.a[1] + (p.b[1] - p.a[1]) * c + p.up[1] * h];
  };
  const LINE = 26;
  /** 拖在后面的线：从针眼顺着提起的方向出来，顺着针尾接上去，中间是一道圆弧。m：走了半圆的几成；flat：收紧到几成，1 就是一条直线 */
  const trail = (p, end, m, flat = 0) => {
    const o = { n: LINE, x: [], y: [], col: Array(LINE).fill(p.col) };
    const go = [end[0] - p.a[0], end[1] - p.a[1]];
    const L = (Math.hypot(...go) * 2 * Math.tan((Math.PI * m) / 4)) / Math.max(1e-3, Math.sin((Math.PI * m) / 2));
    const c = loop(p, 0.04, 100).map((v, i) => v - p.a[i]);
    const [l, n] = [Math.hypot(...c) || 1, Math.hypot(...p.dir) || 1];
    const [t0, t1] = [c.map((v, i) => (v / l) * L + (go[i] - (v / l) * L) * flat), p.dir.map((v, i) => (-v / n) * L + (go[i] + (v / n) * L) * flat)];
    for (let i = 0; i < LINE; i++) {
      const s = i / (LINE - 1);
      const [h0, h1, h2, h3] = [2 * s ** 3 - 3 * s * s + 1, s ** 3 - 2 * s * s + s, 3 * s * s - 2 * s ** 3, s ** 3 - s * s];
      const f = (v) => h0 * p.a[v] + h1 * t0[v] + h2 * end[v] + h3 * t1[v];
      o.x.push(f(0));
      o.y.push(f(1));
    }
    return o;
  };
  const stepPins = (dt, on) => {
    const s = me();
    const t = clock - LEAD;
    const r = rectOf(s);
    const late = clamp((seconds - t) / 0.35);
    const size = Math.min(kit.view.w, kit.view.h) * Math.max(1, cam.z ** 0.5);
    const long = size * 0.062;
    if (on && t > 0.05 && since > 0.075 + 0.05 * dice()) {
      since = 0;
      kit.sound.play('prick', { gain: 0.115 + 0.095 * dice(), pan: dice() * 1.2 - 0.6, f: 0.8 + 0.5 * dice() });
      if (dice() < 0.3) kit.sound.play('draw', { gain: 0.05, dur: 0.16 + 0.1 * dice(), pan: dice() - 0.5 });
    }
    for (const [i, p] of pins.entries()) {
      p.on = on ? Math.min(late, clamp((t - i * 0.09 + 0.3) / 0.3)) : p.on * Math.exp(-dt * 9);
      if (!on && p.on < 0.02) p.from = null;
      if (!on || p.on <= 0) continue;
      p.u += dt / p.dur;
      if (!p.from || p.u >= 1) {
        // 上一针留下的线圈接着收紧，针从马上要绣到的地方再出来
        if (p.from) p.old = { ...p, t: 0 };
        p.u = p.from ? p.u - 1 : p.u % 1;
        p.dur = 0.72 + 0.24 * luck();
        const ahead = pace(t + p.dur * 0.55);
        const j = next(p, ahead, Math.max(30, pace(t + p.dur) - ahead));
        p.from = ends(s, j)[luck() < 0.5 ? 0 : 1];
        p.col = pick(s, j);
        const w = -Math.PI / 2 + (luck() - 0.5) * 2.4; // 往上提着走，左右各偏一些
        p.up = [Math.cos(w), Math.sin(w)];
        p.tall = 0.085 + 0.03 * luck();
        // 挨着边的往里提，别把线甩到布外面去
        for (const c of [0, 1]) {
          const v = scr(p.from, r)[c] + p.up[c] * p.tall * size * 1.15;
          const lo = c ? kit.view.y : kit.view.x;
          if (v < lo || v > lo + (c ? kit.view.h : kit.view.w)) p.up[c] *= -1;
        }
        // 落针的地方隔开一段，线才是一道舒展的拱；贴着扎回去就成了一枚回形针
        const step = ((luck() < 0.5 ? -1 : 1) * (0.15 + 0.05 * luck()) * size) / r.k;
        const land = (d) => [clamp(p.from[0] - p.up[1] * d, 0, s.pic.w), clamp(p.from[1] + p.up[0] * d, 0, s.pic.h)];
        const [u, v] = [land(step), land(-step)];
        p.to = Math.hypot(u[0] - p.from[0], u[1] - p.from[1]) > Math.abs(step) * 0.7 ? u : v;
        [p.x, p.y] = p.to;
      }
      [p.a, p.b] = [scr(p.from, r), scr(p.to, r)];
      // 前八成在布上面飞，后两成往下扎
      const m = clamp(p.u / 0.8) ** 1.15;
      const e = ease(m) * 0.7 + m * 0.3;
      const sink = ease(clamp((p.u - 0.78) / 0.22));
      const tip = loop(p, e, size);
      // 针尾落在走过的路上，离针尖正好一根针长；刚出来时后半截还在布底下
      let q = p.a;
      let back = 0;
      for (let k = 1; k <= 30; k++) {
        const z = loop(p, e * (1 - k / 30), size);
        if (Math.hypot(z[0] - tip[0], z[1] - tip[1]) < long) continue;
        q = z;
        back = e * (1 - k / 30);
        break;
      }
      let d = [q[0] - tip[0], q[1] - tip[1]];
      const l = Math.hypot(...d) || 1;
      const seen = Math.min(long, l);
      d = d.map((v) => (v / l) * seen);
      p.high = Math.sin(Math.PI * e);
      p.sink = sink;
      p.dir = d;
      p.tip = [tip[0] - d[0] * sink, tip[1] - d[1] * sink];
      const eye = [p.tip[0] + d[0] * 0.93, p.tip[1] + d[1] * 0.93];
      p.rope = back > 0 ? trail(p, eye, back + (1 - back) * sink) : null;
      if (p.old) {
        const o = p.old;
        o.t += dt / 0.36;
        if (o.t >= 1) p.old = null;
        else {
          [o.a, o.b] = [scr(o.from, r), scr(o.to, r)];
          o.rope = trail(o, o.b, 1, ease(o.t));
        }
      }
    }
  };
  /** 画面推近、拖动、改窗口时，线整条跟着线脚搬，不然会被一把抻直 */
  const moor = (rope, p, r) => {
    const a = scr(p, r);
    if (rope.live && rope.on) {
      const b = scr(p, rope.on);
      const [dx, dy] = [a[0] - b[0], a[1] - b[1]];
      if (dx || dy) for (let i = 0; i < rope.n; i++) (rope.x[i] += dx), (rope.px[i] += dx), (rope.y[i] += dy), (rope.py[i] += dy);
    }
    rope.on = { ...r };
    return a;
  };
  const stepTail = (dt) => {
    const s = me();
    if (!s.undo || side) return void (tail.live = false);
    const r = rectOf(s);
    const at = kit.at;
    // 线从正要拆的那一针出来，挑离现在最近的，不来回跳
    if (gone > 0) {
      const k = Math.min(s.n - 1, Math.floor(clamp(gone) * s.n));
      let best = -1;
      let top = 1e18;
      const [lo, hi] = [Math.max(0, k - 160), Math.min(s.n, k + 160)];
      for (let i = lo; i < hi; i += 5) {
        const j = s.undo[i];
        const d = (s.f[j * 8] - hook[0]) ** 2 + (s.f[j * 8 + 1] - hook[1]) ** 2;
        if (d < top) (top = d), (best = j);
      }
      const f = 1 - Math.exp(-dt * 16);
      hook = [hook[0] + (s.f[best * 8] - hook[0]) * f, hook[1] + (s.f[best * 8 + 1] - hook[1]) * f];
      hue = hue.map((v, i) => v + (pick(s, best)[i] - v) * f);
    } else {
      const f = 1 - Math.exp(-dt * 6);
      hook = hook.map((v, i) => v + (s.tail[i] - v) * f);
      hue = hue.map((v, i) => v + (pick(s, s.undo[0])[i] - v) * f);
    }
    const a = pulled ? scr(hook, r) : moor(tail, hook, r);
    const most = kit.H * 2.1;
    const len = tailLen() + Math.min(most, gone * kit.H * 4.5);
    tail.len = tail.live ? tail.len + (len - tail.len) * (1 - Math.exp(-dt * 10)) : len;
    if (!tail.live) {
      lay(tail, a, [a[0] + len * 0.35, a[1] + len * 0.8]);
      tail.col = tail.col.map(() => [...hue]);
      tail.len = 0;
    }
    // 颜色顺着线往外走：拆到哪种颜色，后面抽出来的就是哪种
    const flow = clamp((pulled ? pulled.rate : 0) * dt * 14);
    for (let i = tail.n - 1; i > 0; i--) for (let v = 0; v < 3; v++) tail.col[i][v] += (tail.col[i - 1][v] - tail.col[i][v]) * (gone > 0 ? flow : 0.05);
    tail.col[0] = [...hue];
    swing(tail, dt, a, pulled ? [at.px, at.py] : null, { pull: pulled ? 0.8 : 1, drag: gone > 0 ? 2.6 : 2, wind: kit.calm ? 0 : 0.5 });
  };
  const onTail = (at) => {
    if (mode !== 'done' || side || flip || !tail.live) return false;
    const r = (kit.touch ? 40 : 26) * kit.dpr;
    for (let i = 4; i < tail.n; i += 2) if (Math.hypot(tail.x[i] - at.px, tail.y[i] - at.py) < r) return true;
    return false;
  };

  const step = (dt) => {
    const at = kit.at;
    since += dt;
    if (want && ready() && !busy) begin(...want);
    kit.sound.scene(mode === 'pic' || mode === 'done' ? 1 : 0.4, two ? side : 0);
    const v = kit.view;
    // 灯：有手就跟手，没有就自己缓缓地转
    const orbit = [0.5 + 0.5 * Math.cos(kit.time * 0.62 + 2.4), 0.42 + 0.46 * Math.sin(kit.time * 0.47 + 0.6)];
    const live = at.seen && kit.idle < 2.5 && !pulled ? 1 : 0;
    hand += (live - hand) * (1 - Math.exp(-dt * 2.4));
    const to = [(at.px - v.x) / v.w, (at.py - v.y) / v.h].map((q, i) => orbit[i] + (clamp(q, -0.4, 1.4) - orbit[i]) * hand);
    const f = 1 - Math.exp(-dt * 7);
    lamp.x += (to[0] - lamp.x) * f;
    lamp.y += (to[1] - lamp.y) * f;
    // 远近
    if (cam.z !== goal.z || cam.x !== goal.x || cam.y !== goal.y) {
      const g = 1 - Math.exp(-dt * 11);
      cam.z *= (goal.z / cam.z) ** g;
      cam.x += (goal.x - cam.x) * g;
      cam.y += (goal.y - cam.y) * g;
      if (Math.abs(cam.z / goal.z - 1) < 0.0015 && Math.abs(cam.x - goal.x) + Math.abs(cam.y - goal.y) < 0.0004) Object.assign(cam, goal);
      dirty = true;
    }
    if (mode === 'sew') {
      clock += dt * hurry;
      drain = clamp(clock / FADE);
      if (!busy) {
        const t = clock - LEAD;
        const was = head;
        head = t > 0 ? pace(t) : 0;
        stepPins(dt * Math.min(hurry, 1.6), t > -0.3 && t < seconds);
        const rate = (head - was) / Math.max(1e-3, dt) / me().n;
        kit.sound.bed('sew', clamp(rate * 0.9, 0, 0.17));
        if (t >= seconds) {
          head = me().n + 1e4;
          finish();
        }
      } else clock = Math.min(clock, LEAD);
    } else kit.sound.bed('sew', 0);
    if (mode === 'done') {
      clock += dt;
      if (sweep > 0) {
        sweep += dt / 1.5;
        if (sweep >= 1) sweep = 0;
      }
      stepPins(dt, false);
      // 拆
      if (pulled) {
        const d = Math.hypot(at.px - pulled.x, at.py - pulled.y);
        [pulled.x, pulled.y] = [at.px, at.py];
        pulled.go += d;
        const eat = Math.min(pulled.go, dt * kit.H * 5);
        pulled.go -= eat;
        // 攥着不动也慢慢往外抽
        goneTo = clamp(goneTo + (eat / kit.H) * 0.2 + dt * 0.035);
        pulled.rate = eat / kit.H / Math.max(dt, 1e-3) + 0.2;
        letGo = 0;
      } else if (goneTo > 0) {
        letGo += dt;
        if (letGo > 0.9) goneTo = Math.max(0, goneTo - dt * (0.22 + 0.55 * goneTo));
      }
      const g = gone;
      gone += (goneTo - gone) * (1 - Math.exp(-dt * 12));
      if (Math.abs(gone - goneTo) < 0.0004) gone = goneTo;
      if (gone !== g) {
        dirty = true;
        holes = true;
      }
      kit.sound.bed('pull', clamp(Math.abs(gone - g) / Math.max(dt, 1e-3) * 0.75, 0, 0.24));
      if (!flip) stepTail(dt);
      if (flip) {
        if (!flip.set) {
          // 先退回原来的远近，再翻
          if (cam.z === 1 && gone === 0) {
            flip.set = true;
            kit.sound.play('flap', { gain: 0.54, pan: 0.4 });
          }
        } else {
          flip.t += dt;
          if (flip.t >= TURN + LAG) {
            side = 1 - side;
            [G, H] = [H, G];
            dirty = !flip.drawn; // 出检查图时中间的帧不画，这一面可能还没画过
            if (two) kit.look(side);
            flip = null;
            turned = two || side === 0;
            head = me().n + 1e4;
            sweep = 0;
            kit.idle = 0;
            main();
          }
        }
        tail.live = false;
      }
      if (spec.once && clock > 1.6) kit.tell('done');
    } else kit.sound.bed('pull', 0);
    if (mode === 'back') {
      clock += dt;
      undo = clamp(clock / 1.35);
      if (undo >= 1) {
        mode = 'pic';
        head = 0;
        gone = goneTo = 0;
        turned = false;
        cam.z = goal.z = 1;
        cam.x = goal.x = cam.y = goal.y = 0.5;
        tail.live = false;
        kit.idle = 0;
        main();
      }
    }
    // 没人碰就自己演
    const acting = staged;
    staged = false;
    if (acting || flip || pulled) return;
    if (mode === 'pic') kit.due(kit.acted ? spec.auto : spec.auto * 0.45) && ready() && begin();
    else if (mode === 'done' && !spec.once) kit.due(spec.auto) && cam.z === 1 && !gone && (turned ? revert() : turnOver());
  };

  /* ── 画 ── */
  /** 把一面从第 a 针画到第 b 针，画进 B；r 是画在画布上的位置 */
  const draw = (B, s, r, a, b, span, bare = true) => {
    const q = B.w / kit.W;
    if (bare) B.clear();
    else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, B.fb);
      gl.viewport(0, 0, B.w, B.h);
    }
    const uCam = [r.x * q, r.y * q, r.k * q];
    const uRes = [B.w, B.h];
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (bare && holes && s === sides[0]) {
      aim(s.geo, 0);
      prog.hole.set({ uCam, uRes, uR: s.sw * 0.42 * r.k * q });
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, s.n);
    }
    const n = Math.min(s.n, Math.ceil(b)) - a;
    if (n > 0) {
      aim(s.geo, a);
      prog.sew.set({ uCam, uRes, uFrom: a, uHead: b, uSpan: span, uGone: s === sides[0] ? gone : 0, uLoose: 0.012 });
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  };
  /** 备好眼前这一面的离屏画布 */
  const lay3 = () => {
    const s = me();
    if (G.size(kit.W * kit.q, kit.H * kit.q)) dirty = true;
    const r = rectOf(s);
    if (mode === 'sew' && s.geo) {
      if (H.size(G.w, G.h)) dirty = true;
      const span = Math.max(3, (pace(clock - LEAD + 0.18) - pace(clock - LEAD)) * 1);
      const firm = Math.max(0, Math.floor(head - span - 1));
      if (dirty || firm < set) {
        draw(H, s, r, 0, firm + 1e-3, 1e-3);
      } else if (firm > set) draw(H, s, r, set, firm + 1e-3, 1e-3, false);
      set = firm;
      copy(H, G);
      if (head > firm) draw(G, s, r, firm, head, span, false);
      dirty = false;
      return r;
    }
    if (dirty && s.geo) {
      draw(G, s, r, 0, s.n + 1e4, 1);
      dirty = false;
      if (flip) flip.drawn = false;
    }
    if (flip?.set && (H.size(G.w, G.h) || !flip.drawn)) {
      const o = sides[1 - side];
      draw(H, o, kit.fit(o.pic), 0, o.n + 1e4, 1);
      flip.drawn = true;
    }
    return r;
  };
  const paint = () => {
    const s = me();
    const bg = rgb(s.pic.bg);
    const v = kit.view;
    gl.disable(gl.BLEND);
    if (mode === 'pic') {
      // 停着：直接放整张画，一个像素都不差
      kit.screen();
      gl.clearColor(...bg, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.viewport(v.x, kit.H - v.y - v.h, v.w, v.h);
      prog.copy.full({ uPic: s.sheet, uBg: bg });
      return;
    }
    const r = lay3();
    kit.screen();
    const o = sides[1 - side];
    let [rect, bends, ground] = [r, null, bg];
    if (flip?.set) {
      const u = ease((flip.t / TURN - 0.3) / 0.4);
      const b = kit.fit(o.pic);
      const m = (a, c) => a + (c - a) * u;
      rect = { x: m(r.x, b.x), y: m(r.y, b.y), w: m(r.w, b.w), h: m(r.h, b.h) };
      ground = bg.map((c, i) => m(c, rgb(o.pic.bg)[i]));
    }
    bends = curve(rect.w, flip?.set ? flip.t : null);
    let wide = 0; // 眼下看去有多宽：影子跟着它，不跟着原来的框
    for (let i = 0; i < 82; i++) wide = Math.max(wide, Math.abs(bends[i * 3]));
    const cloth = drain * (1 - ease(undo));
    prog.page.full({ uBg: ground, uRect: [rect.x + rect.w / 2 - wide, rect.y, wide * 2, rect.h], uRes: [kit.W, kit.H], uOn: flip?.set ? 0.35 : cloth });
    const box = (q) => [q.x, q.y, q.w, q.h];
    const info = (x, q) => [x.pic.w, x.pic.h, q.k, x.sw || 1];
    const ro = kit.fit(o.pic);
    const [lx, ly, lz] = lampAt();
    const u = {
      uRect: box(rect),
      uRes: [kit.W, kit.H],
      uGrid: flip?.set ? [COLS, 6] : [1, 1],
      uBend: bends,
      // 近大远小：侧到最薄时收掉，不然远近两半挤在一条线上，上沿看着像错了个台阶
      uDeep: (kit.H * 3.6) / Math.max(0.02, Math.abs(Math.cos(flip?.set ? bend(flip.t) : 0))),
      uLift: 0,
      uHem: 0,
      uA0: G.t[0],
      uA1: G.t[1],
      uA2: G.t[2],
      uB0: flip?.set ? H.t[0] : G.t[0],
      uB1: flip?.set ? H.t[1] : G.t[1],
      uB2: flip?.set ? H.t[2] : G.t[2],
      uPic: s.sheet || sides[0].sheet,
      uPicB: o.sheet || sides[0].sheet,
      uLineA: s.ink || blank,
      uLineB: o.ink || blank,
      uInkA: s.ink ? 1 : 0,
      uInkB: o.ink ? 1 : 0,
      uRectA: box(r),
      uRectB: box(ro),
      uSizeA: info(s, r),
      uSizeB: info(o, ro),
      uStill: flip?.set ? 0 : 1,
      uLamp: [lx, ly, lz],
      uClothA: s.cloth || [0.9, 0.87, 0.8],
      uClothB: o.cloth || s.cloth || [0.9, 0.87, 0.8],
      uBg: bg,
      uGain: [s.gain || 1, o.gain || s.gain || 1],
      uDrain: drain,
      uBack: undo,
      uFrom: origin,
      uSweep: sweep,
    };
    gl.bindVertexArray(null);
    if (flip?.set) {
      prog.light.set({ ...u, uHem: 1, uLift: -kit.H * 0.0045 });
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, u.uGrid[0] * u.uGrid[1]);
    }
    prog.light.set(u);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, u.uGrid[0] * u.uGrid[1]);
    over2(r);
  };
  /** 布上面的东西：线头、针和它们拖着的线 */
  const over2 = (r) => {
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const w = Math.max(0.8 * kit.dpr, me().sw * r.k * 0.55);
    if (tail.live && !flip && mode === 'done') {
      const a = ease(clock / 0.5);
      ribbon(tail, Math.max(1.25 * kit.dpr, w * 1.2), a, (t) => 1 + 5 * Math.min(1, t * 3));
      flush(true, 1.6 * kit.dpr);
    }
    const list = pins.filter((p) => p.from && p.on > 0.01 && p.tip);
    if (list.length && (mode === 'sew' || mode === 'done')) {
      const d = new Float32Array(list.length * 8);
      list.forEach((p, i) => d.set([...p.tip, p.high, p.sink, ...p.dir, Math.max(1.15 * kit.dpr, kit.view.h * 0.0013), p.on], i * 8));
      gl.bindBuffer(gl.ARRAY_BUFFER, pinBuf);
      gl.bufferData(gl.ARRAY_BUFFER, d, gl.DYNAMIC_DRAW);
      const show = (k) => {
        prog.pin.set({ uRes: [kit.W, kit.H], uKind: k });
        gl.bindVertexArray(pinVao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, list.length);
      };
      show(0);
      show(1);
      for (const p of list)
        for (const q of [p.old, p]) {
          if (!q?.rope) continue;
          ribbon(q.rope, w, p.on * (q === p ? 1 : clamp((1 - q.t) / 0.35)), (t) => 0.6 + 7 * Math.sin(Math.PI * Math.min(1, t * (q === p ? 0.6 : 1))) * (q === p ? 1 : 1 - q.t));
          flush(true, 1.2 * kit.dpr);
        }
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      show(2);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  };

  /** 灯该多亮：丝光随针脚的走向、颜色变，同一盏灯照不同的画，有的发灰有的发白。
      趁停着悄悄绣满了量一量，灯在它自己转的那一圈上摆四处取平均，调到整张和原画一样亮，再盖回原画。每隔几行读一行就够准 */
  const meter = (s) => {
    if (mode !== 'pic' || !s.geo || !s.sheet) return;
    const was = [side, { ...lamp }];
    side = sides.indexOf(s);
    if (two) kit.look(side);
    const r = kit.fit(s.pic);
    const [x, w] = [Math.max(0, Math.round(r.x)), Math.round(Math.min(r.w, kit.W))];
    const read = () => {
      const a = new Uint8Array(w * 4 * 48);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      for (let i = 0; i < 48; i++) gl.readPixels(x, Math.round(kit.H - r.y - r.h * ((i + 0.5) / 48)), w, 1, gl.RGBA, gl.UNSIGNED_BYTE, a.subarray(i * w * 4));
      return a;
    };
    paint();
    const pic = read();
    const bg = s.bare ? rgb(s.pic.bg).map((v) => v * 255) : null;
    [mode, drain, s.gain] = ['done', 1, 1];
    dirty = true;
    for (let k = 0; k < 2; k++) {
      let [want, got] = [0, 0];
      for ([lamp.x, lamp.y] of [[0, 0.42], [0.5, -0.04], [1, 0.42], [0.5, 0.88]]) {
        paint();
        const now = read();
        for (let i = 0; i < pic.length; i += 4) {
          if (bg && Math.max(...bg.map((v, c) => Math.abs(v - pic[i + c]))) < 9) continue; // 留白的布不算
          want += pic[i] * 0.3 + pic[i + 1] * 0.6 + pic[i + 2] * 0.1;
          got += now[i] * 0.3 + now[i + 1] * 0.6 + now[i + 2] * 0.1;
        }
      }
      if (got) s.gain = clamp((s.gain * want) / got, 0.75, 1.5);
    }
    [mode, drain, side, lamp.x, lamp.y] = ['pic', 0, was[0], was[1].x, was[1].y];
    if (two) kit.look(side);
    dirty = true;
    paint();
  };
  /** 趁停着先把每样东西画一遍，马上又盖回原画：显卡头一次用一套着色器要愣一下，别愣在刚点下去的时候 */
  const warm = () => {
    if (mode !== 'pic' || kit.manual) return void (dirty = true);
    // 问一声有几个喇叭，浏览器就先把声音那套东西备好了；不然头一次点下去要等它，顿十分之一秒
    navigator.mediaDevices?.enumerateDevices?.().catch(() => {});
    [mode, clock, drain, head] = ['sew', LEAD + 0.5, 0.5, 400];
    stepPins(1 / 60, true);
    paint();
    [mode, clock, drain, head, set] = ['pic', 0, 0, 0, 0];
    dirty = true;
    resetPins();
    paint();
  };

  /* ── 摆放 ── */
  const size = async (settled) => {
    dirty = true;
    for (const p of pins) (p.rope = p.old = null), (p.from = null);
    tail.live = false;
    if (two) kit.look(side);
    if (!settled) return;
    for (const s of sides) {
      if (!s.sheet) continue;
      const k = kit.fit(s.pic).k;
      if (Math.abs(k * s.pic.w - s.sheet.w) < 1) continue;
      const old = s.sheet;
      s.sheet = await (s.i ? kit.sheet(s.i, k) : kit.first());
      old.drop();
    }
  };
  /** 窗口变了很多，原来的线显得太细或太粗：停着的时候重排一遍 */
  const refit = () => {
    if (mode !== 'pic' || busy || !ready()) return;
    const bad = sides.filter((s) => s.crew && ((q) => q > 1.6 || q < 0.62)(gauge(s.pic, kit.fit(s.pic).k) / s.sw));
    if (bad.length) busy = Promise.all(bad.map((s) => stitch(s.i))).then(() => {
      busy = null;
      bad.forEach(meter);
    }, fail);
  };

  kit.pics.forEach((pic, i) => sides.push({ pic, i, sheet: null }));
  if (!two) sides.push({ pic: kit.pics[0], i: 0, back: true });
  sides[0].sheet = await kit.first();
  if (two) sides[1].sheet = await kit.sheet(1, kit.fit(kit.pics[1]).k);
  let born = null;
  if (!kit.still) {
    born = Promise.all(kit.pics.map((_, i) => stitch(i))).then(
      () => {
        born = null;
        sides.forEach((s) => s.crew && meter(s));
        warm();
      },
      (e) => {
        born = null;
        fail(e);
      },
    );
  }
  if (kit.ui) kit.hint(kit.t('hint'), 9);

  const rest = () => {
    mode = 'pic';
    side = 0;
    if (two) kit.look(0);
    clock = head = drain = undo = gone = goneTo = sweep = set = 0;
    flip = want = pulled = null;
    turned = holes = false;
    hurry = 1;
    hand = 0;
    lamp.x = 0.3;
    lamp.y = 0.2;
    Object.assign(cam, { z: 1, x: 0.5, y: 0.5 });
    Object.assign(goal, cam);
    tail.live = false;
    dirty = true;
    resetPins();
    main();
  };

  // 演示的时间表：点、绣、扫光、手划一圈、凑近、翻面、翻回来、变回画
  const P = 0.8;
  const E = P + LEAD + seconds; // 绣满
  const Tm = { ring: E + 1, near: E + 2.1, far: E + 3.9, flip: E + 4.9, back: E + 7.7, pic: E + 9.3 };
  const END = Tm.pic + 1.7;
  let cue = -1;
  return {
    step,
    paint,
    rest,
    size: async (settled) => {
      await size(settled);
      if (settled) refit();
    },
    quiet: () => mode === 'pic' && !want,
    waiting: () => born || busy,
    move(at) {
      moved += Math.hypot(at.px - (move.x ?? at.px), at.py - (move.y ?? at.py));
      if (at.down && !pulled && cam.z > 1.001 && mode === 'done') {
        // 放大以后拖着看别处
        const v = kit.view;
        const s = 1 - goal.z;
        goal.x = clamp(goal.x + (at.px - move.x) / v.w / s);
        goal.y = clamp(goal.y + (at.py - move.y) / v.h / s);
      }
      [move.x, move.y] = [at.px, at.py];
      if (!at.down) kit.cv.style.cursor = onTail(at) ? 'grab' : '';
    },
    press(at) {
      moved = 0;
      [move.x, move.y] = [at.px, at.py];
      if (onTail(at)) {
        pulled = { x: at.px, y: at.py, go: 0, rate: 0 };
        goneTo = gone;
        kit.hint();
        kit.cv.style.cursor = 'grabbing';
      }
    },
    release(at) {
      if (pulled) {
        pulled = null;
        letGo = 0;
        kit.cv.style.cursor = '';
        return;
      }
      if (moved > 12 * kit.dpr) return;
      const { pic } = me();
      const inside = at.x >= 0 && at.y >= 0 && at.x <= pic.w && at.y <= pic.h;
      if (mode === 'pic' || mode === 'back') begin(clamp(at.x, 0, pic.w), clamp(at.y, 0, pic.h));
      else if (mode === 'sew') hurry = 2.2; // 等不及：绣快点
      else if (inside && cam.z === 1 && gone === 0) turnOver();
    },
    leave() {
      if (pulled) (pulled = null), (letGo = 0);
    },
    wheel(d, at) {
      if ((mode !== 'done' && mode !== 'sew') || flip) return;
      const v = kit.view;
      const z = clamp(goal.z * Math.exp(-clamp(d, -240, 240) * 0.0024), 1, 8);
      // 指着的那一点别动
      const [px, py] = [(at.px - v.x) / v.w, (at.py - v.y) / v.h];
      const x = goal.x + (px - goal.x) / goal.z;
      const y = goal.y + (py - goal.y) / goal.z;
      if (z > 1.004) {
        goal.x = clamp((px - x * z) / (1 - z));
        goal.y = clamp((py - y * z) / (1 - z));
        if (cam.z === 1) [cam.x, cam.y] = [goal.x, goal.y];
        goal.z = z;
      } else goal.z = 1;
    },
    shown: () => me().pic,
    /** 线头梢上的位置（画布像素），测试用 */
    tail: () => [tail.x[tail.n - 3], tail.y[tail.n - 3]],
    state: () => ({ mode, side, stitches: sides[0].n, late: sides[0].late, head: Math.min(head, sides[0].n || 0) | 0, gone, z: cam.z, eyes: sides[0].eyes, sure: sides[0].sure, sw: sides[0].sw }),
    demo: {
      seconds: spec.once ? E + 3.5 : END,
      look: [P + LEAD + seconds * 0.62, E + 0.75],
      run(t, dt) {
        const s = me();
        const { w, h } = s.pic;
        staged = true;
        kit.idle = 0;
        if (t < dt) cue = -1;
        const at = (k, when) => t >= when && cue < k && ((cue = k), true);
        if (at(0, P)) {
          kit.fake(w * 0.22, h * 0.84, true);
          kit.fake(w * 0.22, h * 0.84, false);
        }
        if (t < E || spec.once) return void (kit.idle = 9);
        if (t < Tm.near && t > Tm.ring - 0.4) {
          const a = ((t - Tm.ring + 0.4) / (Tm.near - Tm.ring + 0.4)) * 5.4 + 2.6;
          kit.fake(w * (0.5 + 0.55 * Math.cos(a)), h * (0.45 + 0.45 * Math.sin(a)));
        } else if (t > Tm.near + 0.2 && t < Tm.far + 0.4) kit.fake(w * (0.3 + 0.4 * (t - Tm.near) / 1.6), h * 0.25);
        else kit.idle = 9;
        const f = sides[0].eyes?.[0] || [w / 2, h / 2]; // 凑近看的是眼睛
        if (t >= Tm.near && t < Tm.flip) {
          // 推近、停一眼、拉远：慢起慢收，不像滚轮那样一下就到
          const u = ease((t - Tm.near) / 1.25) * (1 - ease((t - Tm.far + 0.3) / 1.15));
          goal.z = u < 1e-4 ? 1 : 4.6 ** u;
          [goal.x, goal.y] = [clamp(f[0] / sides[0].pic.w), clamp(f[1] / sides[0].pic.h)];
          Object.assign(cam, goal);
          dirty = true;
        }
        if (at(3, Tm.flip)) turnOver();
        if (at(4, Tm.back)) turnOver();
        if (at(5, Tm.pic)) revert();
      },
    },
  };
});
/** 上一次指针在哪（画布像素） */
const move = {};
