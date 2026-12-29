/* 霹雳。雨是从画上裁下来的细丝，一根根落到画里的人和东西上；闪电是有棱有面的涂鸦，一秒换十二张，从人和东西背后劈下来，
   只照亮迎着它的那一面。闪电什么形状在 bolt.mjs，着色器在 look.js，这里管雨怎么下、闪电什么时候劈在哪。
   长度一律以画的长边为 1，y 往下 */
codimgStage(async (kit) => {
  const { gl, spec, clamp, mix } = kit;
  const pic = kit.pics[0];
  const long = Math.max(pic.w, pic.h);
  const [aw, ah] = [pic.w / long, pic.h / long];
  const soft = (a, b, x) => {
    const t = clamp((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  let roll;
  const rnd = () => roll();
  const again = () => (roll = kit.rng(spec.seed * 131 + 7)); // 每次从头来，雨和闪电都一样，检查图才对得上
  again();

  /* ── 看懂这张画：哪儿近、哪儿朝上、哪儿是地面。做网页时已经看好了，一格四个数 ── */
  const soon = kit.first({ filter: 'mip' }); // 小的几级用来看一处的四周有多亮
  const [land, L] = await Promise.all([kit.blob('land'), stormLook(kit, aw, ah)]);
  const [gw, gh] = spec.land;
  const G = gw * gh;
  let base = await soon;
  const sheet = (k, o) => kit.target(aw * k, ah * k, o);
  const guide = kit.target(gw, gh, { filter: 'nearest' });
  const relief = sheet(kit.low ? 768 : 1024);
  gl.disable(gl.BLEND);
  guide.bind();
  L.guide.full({ uPic: base, uCell: [1 / gw, 1 / gh] });
  relief.bind();
  L.relief.full({ uPic: base, uGuide: guide, uLand: kit.tex(gw, gh, { filter: 'nearest', data: land }), uGrid: [gw, gh] });
  const even = kit.soften(relief, relief.w, relief.h, 5, 'even'); // 最后一格：是不是平整的地面、水面
  const cellOf = (x, y) => clamp(((y / ah) * gh) | 0, 0, gh - 1) * gw + clamp(((x / aw) * gw) | 0, 0, gw - 1);
  const nearAt = (x, y) => land[cellOf(x, y) * 4] / 255;
  const upAt = (x, y) => land[cellOf(x, y) * 4 + 1] / 127.5 - 1;

  const { paint, dark, spots } = spec; // 闪电用哪套漆、天暗几成、劈在哪些地方
  const water = [0.3, 0.35, 0.42].map((v) => mix(0.36, v, spec.cool)); // 黑白的画，雨也不带蓝
  const rgb = (s) => s.split(' ').map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255));
  const tones = rgb(paint.tone).flat();
  const [ink, block, halo, plateA, plateB] = [...rgb(paint.ink), ...rgb(paint.block), ...rgb(paint.halo), ...rgb(paint.plates)];

  /* 雨落在哪儿：朝上的面、东西的上沿。按多少抽，抽到哪格雨就落到哪格 */
  const reach = new Float64Array(G);
  const brim = new Uint8Array(G); // 这一格在东西的上沿
  for (let i = 0, t = 0; i < G; i++) {
    const [x, y] = [(((i % gw) + 0.5) / gw) * aw, ((((i / gw) | 0) + 0.5) / gh) * ah];
    const z = nearAt(x, y);
    const rim = soft(0.05, 0.14, z - Math.min(nearAt(x, y - 0.008), nearAt(x, y - 0.016)));
    const flat = soft(0.3, 0.75, upAt(x, y));
    brim[i] = rim > flat ? 1 : 0;
    reach[i] = t += flat * (0.35 + z) + rim * 3 + 0.012;
  }
  const pick = () => {
    const v = rnd() * reach[G - 1];
    let [a, b] = [0, G - 1];
    while (a < b) {
      const m = (a + b) >> 1;
      if (reach[m] < v) a = m + 1;
      else b = m;
    }
    return a;
  };

  /* ── 画布 ── */
  const lamp0 = sheet(512);
  const lightF = sheet(kit.low ? 512 : 768, { format: 'rgba16f' });
  let [lamp, haze] = [null, null];
  const survey = () => {
    gl.disable(gl.BLEND);
    lamp0.bind();
    L.lamp.full({ uPic: base });
    lamp = kit.soften(lamp0, lamp0.w, lamp0.h, 5, 'lamp');
    haze = kit.soften(base, base.w, base.h, 5, 'haze');
  };
  survey();
  let boltF = null;
  const canvas = () => {
    const k = Math.min(1, (kit.low ? 1280 : 2400) / Math.max(kit.view.w, kit.view.h));
    boltF ||= kit.target(4, 4, { samples: 4 });
    boltF.size(kit.view.w * k, kit.view.h * k);
  };
  canvas();
  let glow = boltF;
  /** 一批一批画的东西：每件 n 个数 */
  const batch = (most, list) => {
    const n = list.reduce((a, b) => a + b, 0);
    const data = new Float32Array(most * n);
    const buf = kit.buffer(data.byteLength, gl.DYNAMIC_DRAW);
    let off = 0;
    const vao = kit.vao(list.map((k, i) => [i, buf, k, { stride: n * 4, off: (off += k * 4) - k * 4, div: 1 }]));
    const B = {
      n: 0,
      put(...v) {
        if (B.n < most) data.set(v, n * B.n++);
      },
      draw() {
        if (!B.n) return;
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, B.n * n);
        gl.bindVertexArray(vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, B.n);
      },
    };
    return B;
  };
  const drops = batch(6000, [4, 4]);
  const rings = batch(400, [4, 2]);
  const marks = batch(700, [4, 4]);
  const MESH = 9000;
  const meshBuf = kit.buffer(MESH * 52, gl.DYNAMIC_DRAW);
  const meshVao = kit.vao([4, 4, 4, 1].map((k, i) => [i, meshBuf, k, { stride: 52, off: i * 16 }]));

  const CHIP = 1200;
  const chipBuf = kit.buffer(CHIP * 32, gl.DYNAMIC_DRAW);
  const chipVao = kit.vao([0, 1].map((i) => [i, chipBuf, 4, { stride: 32, off: i * 16 }]));

  /* ── 雨 ── */
  const lean = Math.atan(spec.wind); // 雨丝和竖直方向的夹角
  const [wx, wy] = [Math.sin(lean), Math.cos(lean)];
  const rain = Array.from({ length: Math.round((kit.low ? 1300 : 2500) * spec.rain * Math.sqrt(aw * ah) * 1.35) }, () => ({ on: false }));
  const bits = []; // 溅起来的水星
  const pools = []; // 地上化开的水纹
  const cast = (d) => {
    const past = rnd() < 0.15; // 从镜头和画之间落下去的，不碰着什么：正对着我们的墙前面也有雨
    if (past) [d.x, d.y, d.near, d.i] = [rnd() * (aw + ah * 0.3) - 0.1, ah + 0.06, 0.6 + rnd() * 0.65, -1];
    else {
      d.i = pick();
      [d.x, d.y] = [(((d.i % gw) + rnd()) / gw) * aw, ((((d.i / gw) | 0) + rnd()) / gh) * ah];
      d.near = nearAt(d.x, d.y);
    }
    const z = clamp(d.near, 0.04, 1.2);
    d.v = mix(0.9, 2.3, z) * (0.88 + 0.24 * rnd());
    d.r = mix(0.00022, 0.00048, z) * (0.75 + 0.5 * rnd());
    d.a = mix(0.2, 0.62, Math.min(1, z * 1.1)) * (0.45 + 0.75 * rnd());
    d.l = mix(0.014, 0.04, z) * (0.7 + 0.7 * rnd());
    d.far = (d.y + 0.06) / wy;
    d.go = -rnd() * 0.15 * d.v;
    d.on = true;
  };
  const splash = (d) => {
    const k = mix(0.25, 1, Math.min(1, d.near * 1.2));
    const top = brim[d.i];
    const flat = upAt(d.x, d.y);
    if (land[d.i * 4 + 3] > 127 && !top && flat > 0.5 && rnd() < 0.7 && pools.length < 400) pools.push({ x: d.x, y: d.y, t: 0, life: 0.22 + 0.2 * rnd(), r: mix(0.0016, 0.0058, k) * (0.7 + 0.6 * rnd()), flat: mix(0.5, 0.26, soft(0.5, 1, flat)), near: d.near + 0.02, a: 0.5 * (0.5 + 0.5 * rnd()) });
    const n = rnd() < 0.35 ? 0 : 1 + ((rnd() * (top ? 3.4 : 2.6) * k) | 0);
    for (let j = 0; j < n && bits.length < 1500; j++) bits.push({ x: d.x, y: d.y, u: (rnd() - 0.5) * 0.2 * k + wx * 0.03, v: -(0.07 + 0.15 * rnd()) * k, t: 0, life: 0.1 + 0.13 * rnd(), r: mix(0.0002, 0.00045, k) * (0.8 + 0.5 * rnd()), near: d.near + 0.03 });
  };
  const pour = (dt) => {
    drops.n = 0;
    const many = Math.round(rain.length * wet);
    rain.forEach((d, i) => {
      if (!d.on) {
        if (i >= many) return;
        cast(d);
      }
      d.go += d.v * dt;
      if (d.go >= d.far + d.l) {
        if (d.i >= 0) splash(d);
        d.on = false;
      }
      const tip = Math.min(d.go, d.far);
      const tail = Math.max(0, d.go - d.l);
      if (tip <= 0 || tail >= tip) return;
      drops.put(d.x - wx * (d.far - tail), d.y - wy * (d.far - tail), d.x - wx * (d.far - tip), d.y - wy * (d.far - tip), d.r, d.near, d.a, 0.3);
    });
    rings.n = 0;
    for (let i = pools.length - 1; i >= 0; i--) {
      const p = pools[i];
      p.t += dt;
      const k = p.t / p.life;
      if (k >= 1) pools.splice(i, 1);
      else rings.put(p.x, p.y, p.r * (0.15 + 0.85 * (1 - (1 - k) ** 2)), p.flat, p.near, p.a * (1 - k) ** 1.3);
    }
    for (let i = bits.length - 1; i >= 0; i--) {
      const b = bits[i];
      b.t += dt;
      b.v += 1.7 * dt;
      b.x += b.u * dt;
      b.y += b.v * dt;
      if (b.t > b.life) bits.splice(i, 1);
      else drops.put(b.x - b.u * 0.012, b.y - b.v * 0.012, b.x, b.y, b.r, b.near, 0.95 * (1 - (b.t / b.life) ** 2), 0.8);
    }
  };

  /* ── 闪电 ── */
  const BEAT = 12; // 一秒换几张画
  // 一道闪电从头到尾的十张：[走哪条路, 多粗, 露出几成, 照得多亮, 白芯多粗, 碎开几成]
  const POSES = [
    [0, 0.3, 0.8, 0.2, 2.2, 0],
    [0, 1.28, 2, 1.1, 1.5, 0],
    [0, 1, 2, 0.92, 1, 0],
    [0, 0.4, 2, 0.3, 2, 0],
    [1, 1.16, 2, 1, 1.4, 0],
    [1, 1, 2, 0.84, 1, 0],
    [1, 0.88, 2, 0.62, 0.9, 0],
    [1, 0.78, 2, 0.38, 0.8, 0.14],
    [1, 0.7, 2, 0.2, 0.7, 0.4],
    [1, 0.62, 2, 0.09, 0.6, 0.72],
  ];
  const LAST = POSES.length / BEAT;
  const bolts = [];
  let lead = null; // 照亮画面的那一道
  /** 劈第 i 处。落点、多大、从哪儿下来、怎么折、照得多亮，做网页时都挑好了（aim.mjs） */
  const strike = (i) => {
    const b = { ...spots[i % spots.length], seed: spec.seed * 977 + 53 * i, t: 0, pose: -1, road: [], hit: false };
    bolts.push(b);
    if (bolts.length > 2) bolts.shift();
    lead = b;
    awake = 3;
    return b;
  };
  /** 一道闪电劈两下，走两条路 */
  const road = (b, i) => (b.road[i] ||= stormRoad(b, aw, kit.rng(b.ways[i].seed), b.ways[i].cut));
  const wayOf = (b) => POSES[clamp(b.pose, 0, POSES.length - 1)][0];

  /** 换一张画：闪电、小电弧、崩起来的碎片都在一张底稿上，一秒十二张 */
  const sketch = () => {
    marks.n = 0;
    boltF.bind();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const b of bolts) {
      if (b.hit && !b.by) crater(b);
      if (b.pose < 0 || b.pose >= POSES.length) continue;
      const [way, fat, head, bright, core, broke] = POSES[b.pose];
      const S = road(b, way);
      const r = kit.rng(b.seed + b.pose * 7 + 3);
      const w = b.wide;
      const line = 0.0021 * Math.sqrt(b.power);
      /** 一组骨架铺一层一层的颜色 */
      const paintOn = (ribs, fat) => {
        const data = stormMesh(ribs, w, { fat, shake: w * 0.5, rnd: r });
        const n = Math.min(MESH, data.length / 13);
        gl.bindBuffer(gl.ARRAY_BUFFER, meshBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, n * 13);
        const all = { uHead: head, uBreak: broke, uSeed: (b.seed % 97) + b.pose, uCore: core, uDot: DOT * 1.3 };
        return (color, off, grow, many = 1) => {
          L.bolt.set({ ...all, uFlat: color ? 1 : 0, uTone: color ? [...color, ...tones.slice(3)] : tones, uOff: off, uGrow: grow, uMany: many });
          gl.bindVertexArray(meshVao);
          gl.drawArraysInstanced(gl.TRIANGLES, 0, n, many);
        };
      };
      const lay = paintOn(b.pose && !broke && !b.by ? [...S.ribs, ...S.spikes] : S.ribs, fat); // 劈到谁身后去的（by），落点看不见
      if (fat > 0.5 && !broke) {
        const e = w * (b.pose === 1 || b.pose === 4 ? 0.42 : 0.26);
        const d = [w * 0.42, w * 0.66];
        lay(plateA, [-e * 1.1, -e * 0.25], line * 0.6);
        lay(plateB, [e, -e * 0.45], line * 0.6);
        lay(ink, d, line * 1.1, 14);
        lay(block, d, 0, 14);
      }
      lay(ink, [0, 0], line * (fat > 0.5 ? 1 : 0.7));
      lay(null, [0, 0], 0);
      if (bright < 0.3 || !b.pose || broke) continue;
      const arc = paintOn(stormArcs(S.way, w, Math.round(3 + 4 * bright), r), 1);
      arc(ink, [0, 0], line * 0.7);
      arc(tones.slice(0, 3), [0, 0], 0);
      // 喷漆甩出来的点子
      for (let i = 0; i < 22 * bright; i++) {
        const [x, y] = S.way[Math.min(9, (r() * 11) | 0)];
        const [a, q] = [r() * 6.283, w * (2.2 + 5 * r() * r())];
        const c = [tones.slice(3, 6), tones.slice(6, 9), tones.slice(0, 3), plateA][(r() * 4) | 0];
        const [X, Y, R] = [x + Math.cos(a) * q, y + Math.sin(a) * q * 0.8, w * (0.05 + 0.16 * r() * r())];
        marks.put(X, Y, X, Y, ...ink, R + line * 0.45);
        marks.put(X, Y, X, Y, ...c, R);
      }
    }
    L.mark.set({ uPx: 1 / Math.max(boltF.w / aw, boltF.h / ah) });
    marks.draw();
    gl.disable(gl.BLEND);
    boltF.done();
    glow = kit.soften(boltF, boltF.w, boltF.h, 6, 'glow');
  };
  /** 劈中的地方：地面裂成一圈碎片跳起来，露出底下烧红的坑，再一片片落回原处，严丝合缝 */
  const crater = (b) => {
    const t = (b.pose - 1) / BEAT;
    const S = (b.shards ||= stormShards([b.x, b.y], b.wide * 3.9, mix(0.85, 0.4, b.flat), kit.rng(b.seed + 5)));
    if (t > 0.9) return;
    const out = [];
    const quad = (P, Q, ...rest) => [0, 1, 2, 0, 2, 3].forEach((i) => out.push(...P[i], ...Q[i], ...(typeof rest[0] === 'function' ? rest[0](i) : rest)));
    const heat = 1.15 * Math.exp(-t * 2.4);
    const near = (x, y) => Math.min(1, Math.hypot(x - b.x, (y - b.y) * 2) / (b.wide * 3.9));
    const fly = S.filter((s) => t < s.up);
    for (const s of fly) quad(s.pts, s.pts, (i) => [0, 2, near(...s.pts[i]), heat]);
    for (const s of fly) {
      const k = Math.sin((Math.PI * Math.min(1, t + 0.04)) / s.up);
      const h = 0.62 * (t + 0.03) * (s.up - t) * Math.sqrt(b.power);
      const [c, n] = [Math.cos(s.spin * k), Math.sin(s.spin * k)];
      const flat = 1 - 0.45 * k * Math.abs(Math.sin(s.tip + t * 7));
      const P = s.pts.map(([x, y]) => {
        const [u, v] = [(x - s.c[0]) * 0.94, (y - s.c[1]) * 0.94 * flat];
        return [s.c[0] + u * c - v * n, s.c[1] + u * n + v * c - Math.max(0, h) * (1.3 - s.far)];
      });
      const deep = b.wide * 0.22 * k;
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) quad(P.map(([x, y]) => [x + u * 0.0011, y + v * 0.0011 + (v > 0 ? deep : 0)]), s.pts, 0, 1, 0, 0); // prettier-ignore
      quad(P, s.pts, (0.5 + 0.5 * Math.abs(Math.cos(s.tip + t * 5))) * (POSES[b.pose]?.[3] || 0), 0, 0, 0);
    }
    const data = new Float32Array(out);
    const n = Math.min(CHIP, data.length / 8);
    gl.bindBuffer(gl.ARRAY_BUFFER, chipBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, n * 8);
    L.chip.set({ uPic: base, uTone: tones, uInk: ink, uHot: paint.hot, uNight: night, uDark: dark });
    gl.bindVertexArray(chipVao);
    gl.drawArrays(gl.TRIANGLES, 0, n);
  };
  const DOT = 210; // 长边排几个网点

  /* ── 一场雨从头到尾 ── */
  let night; // 天暗了多少
  let wet; // 雨多大
  let rainy; // 要不要下
  let storm; // 天要不要暗：只要闪电、不要雨的时候，天照样暗
  let flash;
  let clock;
  let awake; // 还要接着画几秒
  let tale; // 自己演到第几秒
  let solo = false; // 人按了「下雨」，一直下到他按「雨停」
  let next = 0; // 那时下一道还有几秒
  let turn; // 该劈 spots 里的第几处了
  let seen = false; // 演过一遍了
  const says = spec.sounds || {};
  const pan = (x) => clamp((x / aw) * 2 - 1, -1, 1) * 0.6;
  let mutter = false; // 预演的时候不出声
  const boom = (b) => {
    b.hit = true;
    if (mutter) return;
    const far = b.power < 0.75;
    if (says.crack && !far) kit.sound.shot(says.crack, { gain: Math.min(1.1, 0.75 * b.power), pan: pan(b.x) });
    if (says.roll) kit.sound.shot(says.roll, { gain: far ? 0.8 : 0.55, pan: pan(b.x) * 0.5, wait: far ? 0.5 : 0.35, low: far });
  };
  /** 下起来、停下来；按钮上的字跟着换 */
  const weather = (on) => {
    rainy = on && rain.length > 0;
    storm = on;
    solo = false;
    kit.main(kit.t(on ? 'dry' : 'rain'), () => {
      tale = null;
      weather(!storm);
      [solo, next] = [storm, 2.2];
    });
  };
  /** 演一遍：天暗、下雨、远处劈一道、近处劈一道大的、换一边再劈一道，雨停，回到原画 */
  const story = (t, dt) => {
    const on = (at) => t <= at && t + dt > at;
    if (on(0.7)) weather(true);
    for (const [at, i] of SHOTS) if (on(at) && spots.length) strike(i);
    if (on(11.6)) weather(false);
  };
  // 第几秒，劈 spots 里的第几处：0 最大的，1 换到另一边，2 远处小的
  const SHOTS = [[3.6, 2], [6, 0], [9.2, 1]]; // prettier-ignore
  const SECONDS = 15;

  const play = {
    step(dt) {
      if (tale !== null) {
        story(tale, dt);
        tale += dt;
        if (tale >= SECONDS) {
          tale = null;
          kit.tell('done');
        }
      } else if (solo) {
        // 雨一直下，隔几秒劈一道，有远有近
        next -= dt;
        if (next <= 0) {
          if (spots.length) strike(turn++);
          next = 3.4 + 4.2 * rnd();
        }
      } else if (!awake && kit.due(seen ? spec.auto : Math.min(spec.auto, 2.4))) [tale, seen] = [0, true];
      clock += dt;
      night = clamp(night + (storm ? dt / 1.7 : -dt / 2.2));
      wet = clamp(wet + (rainy ? dt / 2.6 : -dt / 1.5), 0, Math.max(0, night * 1.6 - 0.35));
      pour(dt);
      let turned = false;
      for (const b of bolts) {
        b.t += dt;
        const p = Math.floor(b.t * BEAT + 1e-6);
        if (p === b.pose || p > POSES.length + 3) continue;
        const way = POSES[p]?.[0];
        if (b === lead && way !== undefined && way !== POSES[b.pose]?.[0]) shine(b, way);
        b.pose = p;
        turned = true;
        if (p >= 1 && !b.hit) boom(b);
      }
      const want = lead ? (POSES[lead.pose]?.[3] || 0) * Math.min(1.15, 0.4 + 0.65 * lead.power) * (kit.calm ? 0.4 : 1) : 0;
      flash += (want - flash) * (1 - Math.exp(-dt * (want > flash ? 90 : 20)));
      if (flash < 0.002) flash = 0;
      if (turned) sketch();
      while (bolts.length && bolts[0].t > LAST + 0.35) bolts.shift();
      if (lead && lead.t > LAST + 0.6) lead = null;
      const busy = drops.n || bolts.length || lead || flash || night > 0;
      awake = busy ? 1 : Math.max(0, awake - dt);
      if (says.rain) kit.sound.bed('@' + says.rain[0], says.rain[1] * wet * (0.75 + 0.25 * wet) * Math.min(1.1, spec.rain ** 0.3) * (spots.length ? 1 : 1.8)); // 没有雷，就只剩雨声，响一点
    },
    paint() {
      const { view: V, W, H } = kit;
      const bg = [1, 3, 5].map((i) => parseInt(pic.bg.slice(i, i + 2), 16) / 255);
      gl.disable(gl.BLEND);
      kit.screen();
      const see = { uRes: [W, H], uBox: [V.x, V.y, V.w, V.h], uRelief: relief, uLight: lightF, uSoft: haze, uFlash: flash, uNight: night, uHot: paint.hot };
      const near = lead ? [lead.plane, lead.y, ...lead.rise] : [0, 1, 0, 0];
      L.show.full({ ...see, uPic: base, uEven: even, uBolt: boltF, uGlow: glow, uNear: near, uFoot: lead ? lead.foot : 0, uLit: lead ? lead.ways[wayOf(lead)].lit : [1, 2], uBack: bg, uHalo: halo, uShade: [0.62, 0.55, 0.86], uOn: awake ? 1 : 0, uDark: dark, uGlare: bolts.length ? 1 : 0, uGlory: Math.min(1, flash * 1.6), uDot: DOT, uWet: wet, uTime: clock, uFine: Math.log2(Math.max(1, Math.max(V.w, V.h) * 0.0045)) });
      if (!awake) return;
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
      gl.enable(gl.SCISSOR_TEST); // 飞不出画框
      gl.scissor(V.x, H - V.y - V.h, V.w, V.h);
      L.drop.set({ ...see, uLamp: lamp, uPx: 1 / Math.max(V.w / aw, V.h / ah), uWater: water });
      drops.draw();
      L.ring.set({ ...see, uLamp: lamp, uPx: 1 / Math.max(V.w / aw, V.h / ah), uWater: water });
      rings.draw();
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.BLEND);
    },
    rest() {
      again();
      night = wet = flash = clock = awake = 0;
      tale = lead = null;
      turn = 3; // 头三处是演的时候用的
      weather(false);
      bolts.length = bits.length = pools.length = 0;
      for (const d of rain) d.on = false;
      drops.n = rings.n = 0;
    },
    quiet: () => !awake,
    demo: {
      seconds: SECONDS,
      run: story,
      look: spots.length ? [3.8, 6.12, 6.45, 9.3] : [], // 远处一道、近处最大的那道（刚劈到底、第二下）、换一边再一道
    },
    async size(settled) {
      canvas();
      if (bolts.length) sketch();
      if (!settled) return;
      base = await kit.first({ filter: 'mip' });
      survey();
    },
    state: () => ({ dark, drops: drops.n, bits: bits.length, bolts: bolts.length }),
  };
  /** 这一道照到哪儿有多亮：换了一条路才重算 */
  function shine(b, way) {
    const lamps = road(b, way).way.map(([x, y]) => [x, y, (b.by || b.plane) + Math.min(b.rise[0], b.rise[1] * (1 - clamp(y / b.y)))]);
    gl.disable(gl.BLEND);
    lightF.bind();
    L.light.full({ uRelief: relief, uPic: base, uPx: [1 / lightF.w, 1 / lightF.h], uWay: lamps.flat() });
  }
  // 着色器先悄悄都画一遍：头一次用要停一下，别停在闪电劈下来的那一刻
  play.rest();
  mutter = true;
  if (spots.length) strike(0).t = 0.2;
  drops.put(0.1, 0.1, 0.1, 0.11, 0.001, 1, 1, 1);
  rings.put(0.1, 0.1, 0.01, 0.5, 1, 1);
  play.step(1 / 60);
  play.paint();
  mutter = false;
  play.rest();
  return play;
});
