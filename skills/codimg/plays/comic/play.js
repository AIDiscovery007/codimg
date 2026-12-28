/* 破格：画变成一格会动的漫画。
   先把画看懂一次（survey）：走向、墨线、远近、谁是主角、主角走开以后的背景；
   再一秒印十二张（draw）：背景一张、主角一张，每张只用几十种墨，中间靠网点和排线过渡；
   屏幕每秒六十帧（paint）：镜头在两层之间滑过去。人一格格地动、镜头是顺的，就是电影里那个味道 */
codimgStage(async (kit) => {
  const { gl, spec, clamp, mix } = kit;
  const pic = kit.pics[0];
  const long = Math.max(pic.w, pic.h);
  const [aw, ah] = [pic.w / long, pic.h / long];
  const soon = kit.first({ filter: 'mip' });
  const { deck } = spec;
  if (kit.calm && deck.open === 'flip') deck.open = 'plates'; // 怕晕的人面前不哗啦啦地翻
  const [land, deep, L] = await Promise.all([kit.blob('land'), kit.blob('deep'), comicLook(kit, deck, aw, ah)]);
  const acts = comicActs(kit, spec, aw, ah);
  const [gw, gh] = spec.land;
  /** 这一处没被前头的人挡住 */
  const open = (x, y) => {
    const [i, j] = [Math.floor((x / aw) * gw), Math.floor((y / ah) * gh)];
    return i >= 0 && j >= 0 && i < gw && j < gh && land[(j * gw + i) * 4 + 3] < 128;
  };
  const frames = comicCells(kit, spec, acts, aw, ah, open);
  const hand = comicHand(kit, spec, acts, aw, ah, open);
  let ink = null; // 手画的那一层
  // 画缩成一小张，记着哪儿大概是什么颜色、是不是他：碎玻璃和水滴要看
  const small = [24, 24];
  let tint = null;
  const below = (u, v) => ((i) => [tint[i] / 255, tint[i + 1] / 255, tint[i + 2] / 255, open(u * aw, v * ah) ? 0 : 1])((Math.floor(v * small[1]) * small[0] + Math.floor(u * small[0])) * 4);
  const bits = comicBits(kit, spec, acts, aw, ah, below);
  let flying = null; // 飞过去的东西，身后一张、身前一张
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const page = rgb(pic.bg);
  let under = null;
  /** 有透明的画，先垫上网页的底色：往后哪一步都当它是一张不透明的纸 */
  const solid = (T) => {
    if (!pic.open) return T;
    under ||= kit.target(T.w, T.h, { filter: 'mip' });
    under.size(T.w, T.h).bind();
    gl.disable(gl.BLEND);
    L.solid({ uPic: T, uPage: page });
    under.t.mips();
    T.drop();
    return under;
  };
  let base = solid(await soon);
  const F16 = { format: 'rgba16f' };
  const landT = kit.tex(gw, gh, { filter: 'nearest', data: land });
  const deepT = kit.tex(gw, gh, { data: deep });
  const WORLDS = spec.inks.length;
  const inks = kit.tex(5, WORLDS * 8, { filter: 'nearest' });
  {
    const d = new Uint8Array(5 * WORLDS * 8 * 4).fill(255);
    spec.inks.forEach((set, n) => set.forEach((r, j) => r.forEach((c, i) => c.forEach((v, k) => (d[((n * 8 + j) * 5 + i) * 4 + k] = v)))));
    inks.put(d);
  }
  const fam = Array.from({ length: 8 }, (_, i) => spec.fam[i] || [9, 9]).flat();
  const lift = Array.from({ length: 8 }, (_, i) => spec.lift[i] || 1);
  const PAPER = [0.97, 0.955, 0.925];
  const LINE = page[0] * 0.3 + page[1] * 0.59 + page[2] * 0.11 > 0.55 ? [0.06, 0.035, 0.1] : PAPER; // 画框那条边：白底的网页上用墨线
  const [heartX, heartY] = spec.heart;

  /* ── 看懂这张画，只做一次 ── */
  let S = null;
  const survey = () => {
    gl.disable(gl.BLEND);
    const k = clamp(Math.max(kit.view.w, kit.view.h), 900, kit.low ? 1400 : 2000);
    const sheet = (n, o) => kit.target(aw * n, ah * n, o);
    S ||= { t: sheet(4, F16), f: sheet(4, F16), a: sheet(4), b: sheet(4), c: sheet(4), d: sheet(4, F16), i: sheet(4, F16), g: kit.target(gw, gh, { filter: 'nearest' }), r: sheet(1400), q: sheet(1400), h: sheet(4, F16), p: sheet(4), o: sheet(700), m: kit.target(...small), w: sheet(350, F16), v: sheet(350, F16), e: sheet(700) };
    const px = [1 / (aw * k), 1 / (ah * k)];
    const unit = k / 1000; // 半径都按长边一千像素说
    const run = (T, f, v) => (T.bind(), f(v), T);
    for (const T of [S.t, S.f]) T.size((aw * k) / 2, (ah * k) / 2);
    for (const T of [S.a, S.b, S.d, S.i, S.h, S.p]) T.size(aw * k, ah * k);
    run(S.t, L.tensor, { uPic: base, uPx: px });
    run(S.f, L.flow, { uT: kit.soften(S.t, S.t.w, S.t.h, 2, 'tensor', 'rgba16f') });
    let from = base;
    for (let i = 0; i < 3; i++) {
      run(S.b, L.calm, { uPic: from, uFlow: S.f, uPx: px, uAlong: 0, uR: 5 * unit, uTol: 0.17 });
      run(S.a, L.calm, { uPic: S.b, uFlow: S.f, uPx: px, uAlong: 1, uR: 6 * unit, uTol: 0.17 });
      from = S.a;
    }
    run(S.d, L.across, { uPic: S.a, uFlow: S.f, uPx: px, uFat: 1.15 * unit, uRho: 0.985 });
    run(S.i, L.along, { uPic: S.d, uFlow: S.f, uPx: px, uR: 5 * unit });
    // 墨线已经从细处描下来了，色块再大胆些：边顺成弧、切成一刀，像拿笔一块块铺的
    const cut = (T, f, w, h, n, r) => {
      const near = [1 / w, 1 / h];
      S.c.size(w, h);
      for (let i = 0; i < n; i++) {
        run(S.c, L.glide, { uPic: T, uFlow: f, uPx: near, uR: 8 * r });
        run(T, L.carve, { uPic: S.c, uFlow: f, uPx: near, uR: 2.4 * r });
      }
    };
    cut(S.a, S.f, aw * k, ah * k, 2, unit);
    run(S.g, L.guide, { uPic: base, uCell: [1 / gw, 1 / gh] });
    run(S.q, L.relief, { uPic: base, uGuide: S.g, uLand: landT, uGrid: [gw, gh] });
    run(S.r, L.trim, { uRaw: S.q, uSoft: kit.soften(S.q, S.q.w, S.q.h, 1, 'trim') });
    run(S.h, L.hole, { uPic: base, uRelief: S.r, uGap: [0.011 / aw, 0.011 / ah] });
    const veil = [3, 5, 7, 9].map((n) => kit.soften(S.h, S.h.w, S.h.h, n, 'veil' + n, 'rgba16f'));
    run(S.p, L.plate, { uPic: S.h, uA: veil[0], uB: veil[1], uC: veil[2], uD: veil[3] });
    S.form = kit.soften(S.r, S.r.w, S.r.h, 3, 'form'); // 起伏抹顺了再照灯，光的边才是一条弧
    S.soft = kit.soften(S.a, S.a.w, S.a.h, 6, 'soft');
    cut(S.p, S.f, aw * k, ah * k, 2, unit);
    // 远处只留大块：缩小了糊开再切，切出来的块又大又利落
    run(S.o, L.copy, { uPic: kit.soften(S.p, S.p.w, S.p.h, 3, 'blob') });
    run(S.w, L.tensor, { uPic: S.o, uPx: [1 / S.o.w, 1 / S.o.h] });
    run(S.v, L.flow, { uT: kit.soften(S.w, S.w.w, S.w.h, 2, 'broad', 'rgba16f') });
    cut(S.o, S.v, S.o.w, S.o.h, 4, 1);
    S.blob = S.o;
    run(S.m.size(...small), L.copy, { uPic: S.o });
    tint = new Uint8Array(small[0] * small[1] * 4);
    gl.readPixels(0, 0, ...small, gl.RGBA, gl.UNSIGNED_BYTE, tint);
    run(S.e, L.edge, { uSoft: kit.soften(S.r, S.r.w, S.r.h, 4, 'edge'), uWide: kit.soften(S.r, S.r.w, S.r.h, 6, 'wide'), uPx: [0.004 / aw, 0.004 / ah] });
  };
  survey();

  /* ── 印：一格用两张，背景和主角 ── */
  // 每套墨怎么印：[网点多密, 全用排线, 反差, 黑白颠倒]。头一个是它自己的颜色
  const WAY = [
    [deck.screen === 'bold' ? 120 : 190, 0, deck.screen === 'bold' ? 0.25 : 0, 0],
    [150, 1, 1, 0],
    [105, 0, 0.6, 0],
    [190, 0, 0.7, 1],
    [300, 0, 0, 0],
    [170, 1, 0.3, 0],
    [120, 0, 1, 0],
    [105, 0, 0.5, 0],
    [150, 0, 0.5, 0],
  ];
  const pool = [];
  const slot = (i) => (pool[i] ||= { back: kit.target(4, 4), fore: kit.target(4, 4), win: [0, 0, 1, 1] });
  const over = (T, f, v) => {
    T.bind();
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA); // 透明度那一格记着「这儿是后来盖上去的」，套色时少错开一点
    f(v);
    gl.disable(gl.BLEND);
  };
  /** 灯照到哪儿为止：按这一格里人身上的朝向数一数，总共只照亮 part 这么大一片。什么姿势、什么画，亮的都差不多多 */
  const reach = (lamp, [x0, y0, w, h], part) => {
    const a = [];
    for (let y = Math.max(0, Math.floor(y0 * gh)); y < Math.min(gh, (y0 + h) * gh); y += 3)
      for (let x = Math.max(0, Math.floor(x0 * gw)); x < Math.min(gw, (x0 + w) * gw); x += 3) {
        const i = (y * gw + x) * 4;
        if (!spec.scene && land[i + 3] < 128) continue;
        const k = clamp(land[i] / 46) ** 2 * (3 - 2 * clamp(land[i] / 46));
        let [u, v] = [(land[i + 2] / 127.5 - 1) * k, (1 - land[i + 1] / 127.5) * k];
        const l = Math.max(1, Math.hypot(u, v) * 1.03);
        u /= l;
        v /= l;
        a.push(u * lamp[0] + v * lamp[1] + Math.sqrt(Math.max(0, 1 - u * u - v * v)) * lamp[2]);
      }
    return a.length ? a.sort((p, q) => q - p)[Math.floor(a.length * part)] : 2;
  };
  /** 速度线：过两拍掉个头，往回冲 */
  const gust = (b) => {
    if (b?.k !== 'dash') return [1, 0, 0, 0];
    const to = (spec.lean[0] > 0 ? 1 : -1) * (b.t >= 2 ? -1 : 1) * (b.round % 2 ? -1 : 1);
    const a = 0.12 * acts.side(b.seed, b.t >= 2 ? 1 : 0);
    return [Math.cos(a) * to, Math.sin(a) * to, b.t * 1.4 + b.round * 9, Math.min(clamp(b.t / 0.25), clamp((b.len - b.t) / 0.25))];
  };
  /* ── 换世界 ── */
  const NONE = { uRip: [0, 0, 0, 0], uWet: [0, 0, 0, 0], uDraft: [-9, 0, 0, 0] };
  const scraps = new Map();
  /** 撕纸拼贴：十四张纸片，头八张铺满，后头几张零零碎碎往上贴 */
  const scrapsOf = (round) => {
    if (scraps.has(round)) return scraps.get(round);
    const { dice, side, sets } = acts;
    const [n, m] = aw > ah * 1.2 ? [4, 2] : ah > aw * 1.2 ? [2, 4] : [3, 3];
    const cells = Array.from({ length: 8 }, (_, i) => [(i % n) + 0.5, Math.floor(i / n) + 0.5]).sort((a, b) => dice(round, a[0], a[1], 101) - dice(round, b[0], b[1], 101));
    const where = Array.from({ length: 14 }, (_, i) => {
      const [u, v] = cells[i] || [dice(round, i, 102) * n, dice(round, i, 103) * m];
      const s = i < 8 ? 0.68 + 0.14 * dice(round, i, 104) : 0.3 + 0.25 * dice(round, i, 104);
      return [((u + side(round, i, 105) * 0.12) * aw) / n, ((v + side(round, i, 106) * 0.12) * ah) / m, (s * aw) / n, (s * ah * (i < 8 ? 1 : 0.8)) / m];
    });
    const use = [6, 7, 1, ...sets.slice(0, 2), 0];
    const how = where.map((_, i) => [side(round, i, 107) * (i < 8 ? 0.16 : 0.5), use[(i * 5 + round + Math.floor(dice(round, i, 108) * 2)) % use.length], 1 + 0.9 * dice(round, i, 109), dice(round, i, 110) < 0.24 ? 1 : 0]);
    const S = { uScrap: where.flat(), uTorn: how.flat(), uWays: WAY.flat() };
    scraps.set(round, S);
    return S;
  };
  const place = ({ place: p, open }) => {
    if (open !== null && deck.open === 'pencil') return { ...NONE, uDraft: [9, clamp((open - 0.35) / 1.05) * 1.3 - 0.1, clamp((open - 1.3) / 0.8) * 1.3 - 0.1, (open - 2) * 1.15], uSheet: [0.975, 0.965, 0.935, 0.3, 0.5, 0.92] };
    if (!p) return NONE;
    const { k, t, len, round } = p;
    if (k === 'collage') {
      const many = t < 1 ? Math.floor(t * 8) + 1 : 8 + Math.floor((t - 1) * 2.4);
      const mine = [1, 6, 7, 2][(Math.floor(t) + round) % 4];
      return { ...NONE, ...scrapsOf(round), uRip: [Math.min(14, many), mine, 0.3, 1] };
    }
    if (k === 'wash') return { ...NONE, uWet: [acts.ease(t / 1.1) * 1.5, acts.ease((t - len + 0.8) / 0.8) * 1.5 - 0.2, clamp((t - 0.3) / 2.6), round + 1] };
    if (k === 'sketch') return { ...NONE, uDraft: [clamp(t / 0.55) * 1.3 - 0.1, 9, 10, clamp((t - len + 0.5) / 0.5) * 1.2 - 0.1], uSheet: [0.945, 0.885, 0.755, 0.42, 0.22, 0.12] };
    return NONE;
  };
  let alt = null;
  const print = (P, { win, w, h, zoom = 1, set = 0, now, tick, back, last }) => {
    gl.disable(gl.BLEND);
    P.win = win;
    P.back.size(w, h);
    P.fore.size(w, h);
    if (last?.k === 'cards') {
      const n = Math.min(2, Math.floor(last.t / 0.4));
      const four = [[hot, YELLOW, PAPER, BLACK], [cold, PAPER, hot, BLACK], [BLACK, VIOLET, YELLOW, hot]][(n + last.round) % 3];
      for (const [i, T] of [P.back, P.fore].entries()) T.bind(), L.card({ uCalm: i ? S.a : S.p, uSoft: S.soft, uInk: S.i, uRelief: S.r, uWin: win, uLayer: i, uKind: (n + last.round * 2) % 3, uTick: tick, uScene: spec.scene, uMid: spec.grey, uHome: [heartX, heartY], uHue: four.flat() });
      return;
    }
    const way = WAY[set].slice();
    way[0] = Math.min(way[0] * zoom ** 0.45, w / (win[2] * aw) / 5.5); // 屏幕小的时候点子别小过五六个像素，不然糊成一片灰
    const look = { uWin: win, uSoft: S.soft, uBlob: S.blob, uInk: S.i, uRelief: S.r, uForm: S.form, uEdge: S.e, uInks: inks, uDeep: deepT, uFam: fam, uMany: spec.fam.length, uTone: spec.tone, uLift: lift, uTick: tick, uSet: set, uStar: spec.star, uHaze: spec.haze, uWay: way, uLampA: now.lampA, uLampB: now.lampB, uReach: [reach(now.lampA, win, 0.15), reach(now.lampB, win, 0.17)], uNeonA: spec.neon[0], uNeonB: spec.neon[1], uBar: now.bar || [0, 0, 0, 0], uDash: gust(now.back), ...place(now) };
    P.back.bind();
    L.cel({ ...look, uCalm: S.p, uLayer: 0 });
    if (back) BACK[back.k]?.(P, back, { uWin: win, uDeep: deepT, uWall: spec.wall, uGround: 0.09, uTick: tick, uDot: way[0] });
    P.fore.bind();
    L.cel({ ...look, uCalm: S.a, uLayer: 1 });
    if (last?.k === 'glitch') {
      alt ||= kit.target(4, 4);
      alt.size(w, h).bind();
      const other = acts.sets[last.round % acts.sets.length];
      L.cel({ ...look, uCalm: S.a, uLayer: 1, uSet: other, uWay: WAY[other] });
    }
  };
  /* ── 他身后 ── 直接盖在背景那一层上 */
  const YELLOW = [1, 0.87, 0.16];
  const VIOLET = [0.42, 0.12, 0.92];
  const BLACK = [0.05, 0.02, 0.1];
  const [hot, cold] = spec.neon;
  const BACK = {
    spray(P, { t, round }, look) {
      for (const p of tag(round + 1)) {
        const go = clamp((t / 2 - p.from) / (p.to - p.from));
        if (go > 0) over(P.back, L.spray, { ...look, uPath: p.path, uNum: p.path.length / 3, uGo: go * 1.001, uFat: p.fat, uDust: p.dust, uSeed: round + 1 + p.fat, uPaint: p.paint[0], uPaint2: p.paint[1], uDrip: p.drip(go, t / 2) });
      }
    },
    // 先往空着的那边一张张错开，过两拍收回来，再一圈圈往大里长
    echo(P, { t, len, round }, look) {
      const again = t >= 2;
      const u = again ? t - 2 : t;
      const many = Math.min(6 * acts.out(u / 1.1), again ? 9 : 9 * (1 - acts.ease((u - 1.7) / 0.3)), 7 * (1 - acts.ease((t - len + 0.35) / 0.35)));
      const to = heartX < aw / 2 ? 1 : -1;
      const step = clamp((to > 0 ? aw - heartX : heartX) / 7, 0.05, 0.11);
      const turn = (0.02 + 0.03 * acts.dice(round, 81)) * to;
      over(P.back, L.echo, { ...look, uWall: spec.star * 1.15, uGround: 0, uRelief: S.r, // 影子是站在地上的，脚边的地也盖得住
        uFoot: spec.foot, uFan: again ? [0, 0.004, 0, 0.085] : [step * to, -0.004, turn, 0.012], uMany: many, uHue: (round + again) % 2 ? [...cold, ...PAPER, ...VIOLET, ...hot] : [...hot, ...YELLOW, ...PAPER, ...cold], uInk: BLACK });
    },
    cosmic(P, { t, len, seed, round }, look) {
      const grow = acts.during(t, 0, len + 0.1, 0.5) * (0.92 + 0.3 * Math.exp(-2.5 * Math.abs(t - 2.1)));
      over(P.back, L.cosmic, { ...look, uSeed: seed % 17, uHeart: [heartX, heartY, spec.big * 0.62], uGrow: grow, uTilt: (acts.dice(round, 82) > 0.5 ? 1 : -1) * (0.45 + 0.35 * acts.dice(round, 83)), uTime: t * 0.45 + round * 5, uHue: [...VIOLET, ...(round % 2 ? cold : hot), ...(round % 2 ? cold : hot), ...YELLOW, ...PAPER] });
    },
    burst(P, { t, len, seed, round }, look) {
      const [a, z] = (round + (t >= 2 ? 1 : 0)) % 2 ? [VIOLET, cold] : [hot, YELLOW];
      over(P.back, L.burst, { ...look, uHeart: [heartX, heartY, spec.big], uGrow: acts.during(t, 0, len + 0.1, 0.45) * mix(0.72, 1.02, clamp((t - 0.9) / 0.3)), uLines: acts.during(t, 0, len, 0.3), uSeed: seed + Math.floor(t * 1.5), uHue: [...a, ...z, ...PAPER, ...BLACK] });
    },
  };
  /** 喷漆：先在主角身后来回扫出一大片，再换一种颜色甩几笔。淌下来的，挑几处没被人挡住的 */
  const tags = new Map();
  const stroke = (pts) => {
    const far = [0];
    for (let i = 1; i < pts.length; i++) far.push(far[i - 1] + (pts[i][2] ? 0 : Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])));
    return pts.flatMap(([x, y], i) => [x, y, far[i] / far.at(-1) - (pts[i][2] ? 2e-3 : 0)]); // 第三个数是 1 的点另起一笔：时刻往回拨一点点，着色器看见就不连
  };
  const tag = (seed) => {
    if (tags.has(seed)) return tags.get(seed);
    const { dice, side } = acts;
    const flip = seed % 2 ? 1 : -1;
    const R = spec.paint;
    const N = 12;
    const lean = -flip * 0.22;
    const cloud = Array.from({ length: N }, (_, i) => {
      const [x, y] = [(i % 2 ? 1 : -1) * flip * R * (0.95 + 0.6 * dice(seed, i, 1)), -R * 1.05 + (R * 2.1 * i) / (N - 1) + side(seed, i, 2) * R * 0.1];
      return [heartX + x * Math.cos(lean) - y * Math.sin(lean), heartY + x * Math.sin(lean) + y * Math.cos(lean)];
    });
    const path = stroke(cloud);
    const fat = R * 0.24;
    // 淌：从这片漆最靠下的边上往下挂
    const near = (x, y) => {
      let [best, when] = [9, 0];
      for (let i = 1; i < N; i++) {
        const [[a, b], [c, d]] = [cloud[i - 1], cloud[i]];
        const t = clamp(((x - a) * (c - a) + (y - b) * (d - b)) / ((c - a) ** 2 + (d - b) ** 2));
        const r = Math.hypot(x - mix(a, c, t), y - mix(b, d, t));
        if (r < best) [best, when] = [r, mix(path[i * 3 - 1], path[i * 3 + 2], t)];
      }
      return [best, when];
    };
    const drips = [];
    for (let i = 0; i < 80 && drips.length < 8; i++) {
      const x = heartX + side(seed, i, 6) * R * 1.6;
      let y = heartY + R * 1.5;
      while (y > heartY - R && near(x, y)[0] > fat * 0.8) y -= fat * 0.1;
      if (y <= heartY - R || !open(x, y + fat * 0.4) || !open(x, y + fat * 1.2) || drips.some((d) => Math.abs(d.x - x) < R * 0.11)) continue;
      drips.push({ x, y, at: near(x, y)[1], w: 0.0028 + 0.0045 * dice(seed, i, 8), len: R * (0.3 + 0.75 * dice(seed, i, 7)) });
    }
    // 甩的几笔：绕着他的轮廓往外蹦的短线。从心往外走，走出身子再远一点才下笔
    const dash = [];
    for (let i = 0; i < 12; i++) {
      const a = -Math.PI / 2 + ((i - 5.5) / 5.5) * 1.4 + side(seed, i, 9) * 0.06;
      const [c, d] = [Math.cos(a), Math.sin(a)];
      let r = 0;
      for (let k = 0.02; k < 1.4; k += 0.01) if (!open(heartX + c * k, heartY + d * k) && heartX + c * k > 0 && heartX + c * k < aw && heartY + d * k > 0 && heartY + d * k < ah) r = k;
      const from = Math.max(r + R * 0.13, spec.scene ? R * 0.85 : 0);
      const to = from + R * (0.2 + 0.16 * dice(seed, i, 10)) * (i % 2 ? 0.7 : 1);
      dash.push([heartX + c * from, heartY + d * from, 1], [heartX + c * to, heartY + d * to, 0]);
    }
    const paint = seed % 2 ? [hot, YELLOW] : [VIOLET, cold];
    const T = [
      { path, fat, dust: 1, from: 0, to: 0.75, paint, drip: (go, all) => Array.from({ length: 8 }, (_, i) => drips[i]).flatMap((d) => (d && go > d.at ? [d.x, d.y, d.w, d.len * acts.out((all - d.at * 0.75) / 1.6)] : [0, 0, 0, 0])) },
      { path: stroke(dash), fat: R * 0.042, dust: 0.3, from: 0.7, to: 1, paint: seed % 2 ? [PAPER, PAPER] : [YELLOW, YELLOW], drip: () => new Array(32).fill(0) },
    ];
    tags.set(seed, T);
    return T;
  };

  /* ── 摆到屏幕上 ── */
  /** 多边形的几条边，最多八条，往里收 gap */
  const edges = (q, gap) => Array.from({ length: 8 }, (_, i) => {
    if (i >= q.length) return [0, 0, 9];
    const [[x, y], [X, Y]] = [q[i], q[(i + 1) % q.length]];
    const [dx, dy] = [X - x, Y - y];
    const l = Math.hypot(dx, dy) || 1;
    const n = [dy / l, -dx / l]; // 顺时针走，外面在左手边
    return [n[0], n[1], n[0] * x + n[1] * y - gap];
  }).flat();
  const put = (P, { quad, gap = 0, mid, at, cam, off, line, drop = 0, pop = [0, 0, 0, 0], step = [0, 0], swing = 0, bend = 0, ghost = [0, 0, 0, 0], glitch, plate = [9, 9, 9], wipe = 0, shade = 1, drawn = 0, flat = 0, fold = 0, rent = [0, 0, 0, 0], hop = [0, 0, 1], bit = 0, bevel = 0, tick }) => {
    const V = kit.view;
    L.show({ uBackT: P.back, uForeT: P.fore, uAltT: alt || P.fore, uPic: base, uDeep: deepT, uBox: [V.x, V.y, V.w, V.h], uRes: [kit.W, kit.H], uCam: cam.slice(0, 4), uTurn: cam[4], uMid: [...mid, ...at], uWin: P.win, uEdges: edges(quad, gap), uDrop: drop, uPop: [pop[1], pop[2], pop[3], pop[0]], uLine: line, uPaper: deck.frame === 'torn' ? PAPER : LINE, uNeonA: spec.neon[0], uNeonB: spec.neon[1], uOff: off, uStar: spec.star, uStep: step, uSwing: swing, uBend: bend, uGhost: ghost, uGlitch: glitch || [0, 0, 1, 0], uPlate: plate, uWipe: wipe, uTick: tick, uShade: shade, uFlat: flat, uFold: fold, uRent: rent, uRag: deck.frame === 'torn' && line ? 1 : 0, uHop: [spec.spots[0][0] - aw / 2, spec.spots[0][1] - ah / 2, hop[2], 0], uBitA: flying ? flying[0] : P.fore, uBitB: flying ? flying[1] : P.fore, uBit: [bit, bits.M], uBevel: bevel, uThin: clamp(spec.spots[0][2] / 0.12, 0.65, 1), uHandT: ink || P.fore, uHand: [drawn, hand.M, spec.star * (drawn > 1 ? 1 : 0.55)] });
  };

  let on = 0; // 0 停在原画，1 在演
  let T = 0; // 演了几秒
  let end = 1e9; // 第几拍收场
  let tick = -1; // 第几张画
  let drawn = -1; // 印好的是第几张
  let now = acts.at(0); // 镜头这一刻在哪，一秒六十回
  let held = now; // 印着的这一张画是哪一刻的，一秒十二张
  let shown = null; // 上一帧镜头实际摆在哪，给检查用
  const tug = [0, 0]; // 指针把镜头带偏多少
  const FPS = 12;

  // 翻页开场：一页一种印法，从最亮的翻到最暗的，或者反过来，不一明一暗地闪
  const light = (n) => spec.inks[n].flat(2).reduce((t, v) => t + v, 0) * (WAY[n][3] ? 0.3 : 1);
  const leaves = [...acts.sets].sort((a, b) => (light(a) - light(b)) * (acts.dice(61) < 0.5 ? 1 : -1));
  /** 第 k 页怎么印、看哪儿：中间那页凑近了看脸，最后一页就是它自己 */
  const leaf = (k) => {
    const [x, y, r] = spec.spots[0];
    const own = k >= acts.PAGES.length - 1;
    const zoom = k % 2 ? clamp(0.3 / r, 1.4, 2.4) : 1;
    return { zoom, at: [clamp(x, aw / 2 / zoom, aw - aw / 2 / zoom), clamp(y, ah / 2 / zoom, ah - ah / 2 / zoom)], set: own ? 0 : leaves[k % leaves.length] };
  };

  const draw = () => {
    drawn = tick;
    const t = tick / FPS;
    const n = (held = acts.at(t, end));
    const V = kit.view;
    const cap = Math.min(1, (kit.low ? 1400 : 2400) / Math.max(V.w, V.h)) * (kit.q < 1 ? 0.75 : 1);
    if (n.cells)
      frames.at(n.cells).forEach((c, i) => {
        if (!c.on) return;
        // 四边多印一点，镜头漂、歪着放的时候不露底
        const [s, o] = [Math.abs(Math.sin(c.turn)), Math.cos(c.turn)];
        const [hw, hh] = [c.half[0] * o + c.half[1] * s + 0.045, c.half[1] * o + c.half[0] * s + 0.045];
        const win = [(c.at[0] - hw / c.zoom) / aw, (c.at[1] - hh / c.zoom) / ah, (hw * 2) / c.zoom / aw, (hh * 2) / c.zoom / ah];
        print(slot(1 + i), { win, w: hw * 2 * (V.w / aw) * cap, h: hh * 2 * (V.h / ah) * cap, zoom: c.zoom, set: c.set, now: n, tick });
      });
    if (n.open !== null && deck.open === 'flip') {
      // 正翻着的那一页和底下露出来的那一页
      const i = acts.PAGES.findLastIndex((v) => n.open >= v);
      for (let k = 0; k < 2 && k <= i; k++) {
        const { at, zoom, set } = leaf(i - k);
        print(slot(k), { win: [at[0] / aw - 0.5 / zoom, at[1] / ah - 0.5 / zoom, 1 / zoom, 1 / zoom], w: V.w * cap, h: V.h * cap, zoom, set, now: n, tick });
      }
      if (i >= 0) return;
    }
    if (!n.cells || !frames.covered(n.cells)) print(slot(0), { win: [0, 0, 1, 1], w: V.w * cap, h: V.h * cap, set: n.cells?.k === 'insets' ? 1 : n.set, now: n, tick, back: n.back, last: n.last });
    if (n.back && bits.has(n.back.k)) {
      bits.draw(n.back, tick, Math.min(V.w / aw, kit.low ? 850 : 1300) * cap);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      const { width: w, height: h } = bits.pages[0];
      if (flying?.[0].w !== w || flying[0].h !== h) (flying?.forEach((t) => t.drop()), (flying = bits.pages.map(() => kit.tex(w, h))));
      flying.forEach((t, i) => t.put(bits.pages[i]));
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    }
    if (n.hand) {
      const top = hand.draw(n.hand, tick, Math.min(V.w / aw, 1500) * cap);
      if (ink?.w !== hand.cv.width || ink.h !== hand.cv.height) (ink?.drop(), (ink = kit.tex(hand.cv.width, hand.cv.height)));
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      ink.put(hand.cv);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      ink.top = top;
    }
  };

  /* ── 声音 ── 都是这套把戏自己的动静：刮板、铁闸、喷罐、纸拍下来 */
  const says = spec.sounds || {};
  const { shot } = kit.sound;
  const SAY = {
    roll: (pan, i) => shot(says.sweep, { gain: 0.7, at: 0.46, dur: 0.42, pan, rate: 0.86 + i * 0.07 }),
    slam: () => (shot(says.gate, { gain: 0.8 }), shot(says.drum, { gain: 0.9, rate: 0.9 })),
    whip: (pan) => shot(says.whoosh, { gain: 0.32, pan }),
    // 开场：撕、写、翻
    rend: (pan, i) => shot(says.tear, { gain: 1.1, pan, at: [0.2, 0.5, 0.95][i], dur: [0.4, 0.5, 0.9][i], rate: 0.92 - i * 0.04 }),
    write: (pan, i) => shot(says.pencil, { gain: 1.1, pan, at: i ? 1.25 : 0.03, dur: i ? 1.4 : 0.62, rate: 1.04 }),
    leaf: (pan, i) => shot(says.page, { gain: 1.2, pan, at: 0.18, dur: 0.7, rate: 1.1 - i * 0.07 }),
    // 灯
    pass: () => shot(says.heavy, { gain: 0.42, rate: 0.62, rise: 0.4 }),
    slat: (pan) => shot(says.blind, { gain: 1.4, pan, at: 1.68, dur: 1.1, rate: 1.15 }),
    hum: (pan, i) => shot(says.lamp, { gain: 0.6, pan, at: 0.08, rate: i ? 1.12 : 0.94 }),
    // 他身后
    spray: (pan) => shot(says.spray, { gain: 0.8, pan, rate: 0.98 }),
    puff: (pan, i) => shot(says.spray, { gain: 0.6, pan, at: 0.02, dur: 0.07, rate: 1.1 + i * 0.08 }),
    boom: (_, i) => (shot(says.blast, { gain: i ? 0.45 : 0.95, rate: i ? 1.25 : 1 }), shot(says.drum, { gain: i ? 0.5 : 0.9, rate: i ? 1.1 : 0.8 })),
    stamp: (pan, i) => (shot(says.flap, { gain: 0.5, pan, rate: 0.85 + i * 0.13 }), i || shot(says.drum, { gain: 0.45, rate: 1.05 })),
    surge: (_, i) => (shot(says.fire, { gain: i ? 0.6 : 0.95, rate: i ? 0.72 : 0.58 }), shot(says.drum, { gain: i ? 0.45 : 0.85, rate: i ? 0.85 : 0.66 })),
    rush: (pan, i) => (shot(says.heavy, { gain: 0.75, pan, at: 0.32, rate: i ? 1.2 : 1.05 }), shot(says.whoosh, { gain: 0.35, pan: -pan, rate: 0.8, wait: 0.12 })),
    turn: () => (shot(says.glass, { gain: 0.45, dur: 0.22, rate: 1.4 }), shot(says.whoosh, { gain: 0.45, rate: 1.15 })),
    gush: (pan, i) => (shot(says.pour, { gain: 0.5, pan, at: 0.4, dur: 1.1, rate: 1.15 - i * 0.1 }), shot(says.whoosh, { gain: 0.4, pan, rate: 1.1 }), shot(says.drum, { gain: 0.35, rate: 1.1 })),
    drip: (pan, i) => shot(says.drop, { gain: 0.55, pan, rate: 1 + i * 0.13 }),
    // 纸、格子
    slap: (pan, i) => (shot(says.slap, { gain: 0.9, pan, at: 0.16, rate: 1 - i * 0.05 }), shot(says.drum, { gain: 0.4, pan, rate: 1.15 - i * 0.08, wait: 0.12 })),
    stick: (pan, i) => shot(says.slap, { gain: 0.55, pan, at: 0.2, rate: 1.12 + (i % 3) * 0.07 }),
    fly: () => shot(says.whoosh, { gain: 0.4, rate: 0.8 }),
    smash: () => (shot(says.glass, { gain: 1, rate: 0.92 }), shot(says.drum, { gain: 0.6, rate: 0.95 })),
    shift: (pan, i) => (shot(says.glass, { gain: 0.3, pan, dur: 0.14, rate: 1.25 + i * 0.1 }), shot(says.whoosh, { gain: 0.25, pan, rate: 0.9 })),
    click: (pan, i) => shot(says.click, { gain: 0.75, pan, rate: 0.92 + i * 0.07 }),
    // 换世界
    rip: (pan, i) => (shot(says.tear, { gain: 0.8, pan, at: 0.5 + i * 0.21, dur: 0.2, rate: 1.08 }), shot(says.slap, { gain: 0.4, pan, at: 0.2, wait: 0.1, rate: 0.95 })),
    pour: () => (shot(says.drop, { gain: 0.7, rate: 0.85 }), shot(says.pour, { gain: 0.3, at: 0.4, dur: 1.9, rate: 0.85, wait: 0.12 })),
    // 卡住了：一小截来回放
    glitch: () => [0, 0.09, 0.17, 0.3, 0.38, 0.46, 0.6].forEach((wait, i) => shot(i % 3 ? says.gate : says.click, { gain: 0.55 - i * 0.05, wait, at: 0.004 * i, dur: 0.05, pan: i % 2 ? 0.5 : -0.5, rate: 1.2 + 0.5 * acts.dice(i, 51) })),
  };

  let told = false; // 他自己按过「原画」：想好好看看，别急着又演起来
  const begin = () => {
    on = 1;
    T = 0;
    end = spec.once ? acts.LAST : 1e9;
    tick = drawn = -1;
    tug[0] = tug[1] = 0;
    label();
  };
  const leaving = () => T / acts.BEAT >= end;
  const finish = () => {
    if (!on || leaving()) return;
    end = Math.max(T / acts.BEAT, 3.2);
    label();
  };
  const label = () => {
    const go = on && !leaving();
    kit.main(kit.t(go ? 'off' : 'on'), () => ((told = go), go ? finish() : begin()));
  };
  label();
  if (kit.ui) kit.hint(kit.t('hint'), 6);

  const rest = () => {
    on = T = 0;
    end = 1e9;
    tick = drawn = -1;
    held = now = acts.at(0);
    label();
  };
  return {
    step(dt) {
      if (!on) {
        if (!kit.due(spec.auto && (told ? 25 : spec.auto))) return;
        begin();
      }
      const was = [T / acts.BEAT, leaving()];
      T += dt;
      now = acts.at(T, end);
      if (leaving()) was[1] || (label(), SAY.roll(0, 2));
      else for (const [what, ...how] of acts.cues(was[0], now.b)) SAY[what]?.(...how);
      // 指针挪到哪边，镜头就跟着偏过去一点；手机上按着才算
      const go = kit.at.down || (kit.at.seen && !kit.touch) ? [kit.at.x / pic.w - 0.5, kit.at.y / pic.h - 0.5] : [0, 0];
      for (let i = 0; i < 2; i++) tug[i] += (clamp(go[i], -0.6, 0.6) - tug[i]) * (1 - Math.exp(-dt * 5));
      if (now.bye >= 1) {
        rest();
        if (spec.once) kit.tell('done');
        return;
      }
      tick = Math.floor(T * FPS + 1e-6);
    },
    paint() {
      if (on && drawn !== tick) draw();
      gl.disable(gl.BLEND);
      kit.screen();
      gl.clearColor(...page, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const c = [aw / 2, ah / 2];
      const m = mix(-0.03, 0.034, now.frame);
      const slant = deck.frame === 'slant' ? 0.026 * now.frame * (spec.seed % 2 ? 1 : -1) : 0;
      const box = acts.quad(m + Math.abs(slant) * 0.6, m, aw - m - Math.abs(slant) * 0.6, ah - m, 3, 0.012 * clamp(now.frame), slant);
      if (!on) {
        put(slot(0), { quad: box, mid: c, at: c, cam: [0, 0, 0, 1, 0], off: 0, line: 0, plate: [-9, -9, -9], tick: 0 });
        gl.disable(gl.BLEND);
        return;
      }
      const cam = now.cam.slice();
      const live = clamp(now.frame); // 开场那几拍画框还没收进来，镜头不动，和原画对得上
      cam[0] -= tug[0] * 0.07 * live;
      cam[1] -= tug[1] * 0.05 * live;
      const [me, was, then] = held.body;
      const j = held.jolt;
      // 镜头偏得多了就推近一点，不露出画外头
      for (const [x, y] of box)
        for (const z of [-spec.star, 1 - spec.star]) {
          const [X, Y] = [Math.abs(clamp(x, 0, aw) - c[0]) + Math.abs(cam[0] * z + spec.lean[0] * live) + Math.abs(cam[4]) * c[1], Math.abs(clamp(y, 0, ah) - c[1]) + Math.abs(cam[1] * z + spec.lean[1] * live) + Math.abs(cam[4]) * c[0]];
          cam[3] = Math.max(cam[3], (Math.max(X / c[0], Y / c[1]) - 0.004) / (1 + cam[2] * z));
        }
      // 头从上沿探出去：窗口顶上不够高，就整格往下让一点
      shown = [...cam];
      const drop = spec.pop[1] ? clamp((cam[3] - 1) * c[1] + 0.012 - (kit.view.y / kit.view.w) * aw, 0, 0.045) * live : 0;
      const wiped = now.bye > 0.5 ? 1.17 - (now.bye - 0.5) * 2.6 : null; // 收场：一道墨扫回原画
      // 开场前三拍：三版滚印是一拍滚一块版；铅笔稿先一把扫成白纸；别的两种，底下早就印好了
      const b = now.open;
      const rolled = b === null ? null : deck.open === 'plates' ? [0, 1, 2].map((i) => (b > i ? (Math.min(1, b - i) / 0.85) * 1.25 - 0.08 : -9)) : deck.open === 'pencil' ? Array(3).fill((b / 0.4) * 1.2 - 0.08) : [1.4, 1.4, 1.4];
      const rent = b !== null && deck.open === 'tear' ? [[0.2, 0.34], [0.85, 0.72], [1.45, 1.3]].reduce((y, [t, to], i, a) => mix(y, to * ah, acts.out((b - t) / 0.45)), 0) : 0;
      if (b !== null && deck.open === 'flip' && held.open !== null) {
        const i = acts.PAGES.findLastIndex((t) => held.open >= t); // 正在翻的是第几页
        const page_ = (k, fold) => {
          const P = k < 0 ? { at: c, zoom: 1 } : leaf(k);
          put(slot(k < 0 ? 0 : i - k), { quad: box, mid: c, at: P.at, cam: [0, 0, 0, P.zoom, 0], off: 0.008, line: 0, plate: Array(3).fill(k < 0 ? -9 : 1.4), fold, tick: 0 });
        };
        const f = i < 0 ? 0 : (b - acts.PAGES[i]) / 0.5;
        page_(i, 0);
        if (i >= 0 && f < 1) page_(i - 1, Math.max(1e-4, clamp(f) ** 1.4));
      } else if (!now.cells || !held.cells || !frames.covered(now.cells)) {
        const g = now.last?.k === 'glitch' ? now.last : null;
        const leap = acts.hop(T, end);
        put(slot(0), {
          quad: box.map(([x, y]) => [x + j * 0.6, y + j + drop]), mid: [c[0] + j * 0.6, c[1] + j + drop], at: [c[0] + spec.lean[0] * live, c[1] + spec.lean[1] * live], cam, off: now.off * (now.place?.k === 'collage' || (b !== null && deck.open === 'pencil') ? 0.3 : 1), line: (deck.frame === 'torn' ? 0.011 : 0.0045) * live, pop: spec.pop, tick,
          step: [me[0] + leap[0], me[1] + leap[1]], hop: leap, bit: held.back && bits.has(held.back.k) && flying ? 1 : 0, swing: me[2], bend: held.bend, ghost: [was, then].flatMap((g) => [0, 1].map((i) => (me[i] - g[i] - (i ? 0 : (g[2] - me[2]) * 0.2)) * 2.4)), shade: live * (now.place?.k === 'wash' || now.place?.k === 'sketch' ? 1 - clamp(Math.min(now.place.t, now.place.len - now.place.t) / 0.4) : 1),
          glitch: g && [Math.min(1, (g.len - g.t) * 1.6), (Math.floor(T * 6) % 97) + 1, 1, spec.scene], plate: rolled || (wiped === null ? [9, 9, 9] : [wiped, wiped, wiped]), wipe: wiped === null && deck.open !== 'pencil' ? 0 : 1, rent: b !== null && deck.open === 'tear' ? [rent, 0.1 + 0.1 * clamp(b / 1.5), acts.ease((b - 1.55) / 1.15) ** 1.5 * aw * 0.75, 1] : undefined, drawn: held.hand && ink ? (ink.top ? 2 : 1) : 0, flat: held.back?.k === 'dash' ? gust(held.back)[3] : 0,
        });
      }
      if (now.cells && held.cells)
        // 碎镜每块换着看别处，挪得快：照印好的那一张摆，不然两张之间会看到印的范围外头去，拖出一道道条
        frames.at(now.cells.k === 'shards' ? held.cells : now.cells).forEach((p, i) => {
          if (!p.on || !pool[1 + i]) return;
          const [dx, dy] = [j * 0.6, j];
          put(slot(1 + i), {
            quad: p.quad.map(([x, y]) => [x + dx, y + dy]), gap: p.gap, bevel: p.bevel, mid: [p.mid[0] + dx, p.mid[1] + dy], at: p.at, tick, off: 0.008, line: 0.0045, drop: p.drop, shade: 1,
            cam: [p.cam[0] - tug[0] * 0.03, p.cam[1] - tug[1] * 0.03, p.cam[2], p.zoom * p.push * p.size, p.turn],
          });
        });
      gl.disable(gl.BLEND);
    },
    rest,
    quiet: () => !on,
    demo: {
      seconds: 17.5,
      look: acts.best.map((t) => t + 0.4),
      run(t) {
        if (!on && t >= 0.4 && t < 1) begin(); // 先让人看清楚原画
        if (t > 16.1) finish();
      },
    },
    async size(settled) {
      if (!settled) return;
      base = solid(await kit.first({ filter: 'mip' }));
      survey();
      drawn = -1;
    },
    state: () => ({ on, beat: now.b, cam: shown }),
  };
});
