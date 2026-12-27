/* 奇妙夜：关灯以后画里的人和东西活过来，照到谁谁装作没动，开灯全都跑回原位。
   没动过的像素永远取自原画；动了的才画成一张会动的剪影，原地露出来的地方换成补画。
   所以人一站回去，画面当场就是原画，不用淡入淡出 */
codimgStage(async (kit) => {
  const { gl, spec, clamp, mix } = kit;
  const pic = kit.pics[0];
  const TAU = Math.PI * 2;
  const near = (v, to, dt, k) => v + (to - v) * (1 - Math.exp(-dt * k));
  const soft = (a, b, v) => ((v = clamp((v - a) / (b - a))), v * v * (3 - 2 * v));
  let rand = kit.rng(spec.seed);
  const rnd = (a, b) => a + (b - a) * rand();
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

  /* ── 演员 ── */
  const WALK = new Set(['walk', 'hop', 'ride', 'crowd']);
  const AIR = new Set(['fly', 'swim']);
  const RISE = { fly: 0.3, swim: 0.12 }; // 上下游荡的幅度是左右的几成：鱼多半横着游
  const HEM = 24; // inside 最多几个点，index.mjs 里也按这个查
  const bare = new Float32Array(HEM * 2);
  const cast = spec.cast.map((c, i) => {
    const [x, y, w, h] = c.home;
    const kid = c.act === 'crowd';
    const U = clamp(Math.sqrt(pic.w * pic.h) / 1000, 0.3, 5);
    const pair = c.eyes?.length > 1 ? Math.hypot(c.eyes[0][0] - c.eyes[1][0], c.eyes[0][1] - c.eyes[1][1]) : 0;
    const eyes = (c.eyes || []).map(([a, b, r]) => [a, b, clamp(r ? r * 0.5 : (kid ? c.head[1] * 2.4 : Math.min(Math.sqrt(w * h), Math.min(w, h) * 1.1, c.bulk * 1.15 || 1e9)) * 0.021, 0.9 * U, 5 * U), r || (pair > 60 * U ? pair * 0.3 : 0)]);
    const look = eyes.length ? [eyes.reduce((t, e) => t + e[0], 0) / eyes.length, eyes.reduce((t, e) => t + e[1], 0) / eyes.length] : [x + w / 2, y + h * 0.4];
    return {
      ...c, i, id: i + 1, x, y, w, h, kid, eyes, look, fx: c.foot[0], fy: c.foot[1], high: kid ? c.tall + c.head[1] : c.foot[1] - y,
      free: WALK.has(c.act), air: AIR.has(c.act), roams: WALK.has(c.act) || AIR.has(c.act), face: c.face || 1, luck: 0,
    }; // prettier-ignore
  });
  const kids = cast.filter((a) => a.kid);
  const rank = new Map(kids.slice().sort((a, b) => a.fy - b.fy).map((a, i) => [a.id, i + 1])); // prettier-ignore
  const herd = kids.length ? [kids.reduce((t, a) => t + a.fx, 0) / kids.length, kids.reduce((t, a) => t + a.fy, 0) / kids.length] : [0, 0];
  // 身上带着部件的，一个动，整个人都离开画面一起画：先画身子再画部件，接缝才不露底
  const riders = (a) => cast.filter((c) => c.on === a.i).flatMap((c) => [c, ...riders(c)]);
  for (const a of cast) {
    a.riders = a.on === undefined ? riders(a) : [];
    a.root = a;
    while (a.root.on !== undefined) a.root = cast[a.root.on];
  }
  const gather = () => {
    for (const a of cast) {
      if (a.on !== undefined) continue;
      a.off = a.away || [a, ...a.riders].some((c) => c.amt > 0 || (taken && c.i === gift.who));
      for (const c of a.riders) c.off = a.off;
    }
  };
  for (const a of cast) {
    if (a.from) {
      // 脊柱：起点以里不动，终点以外整个跟着转，中间慢慢弯过去
      let p = a.from;
      if (p.length < 2) {
        const [cx, cy] = [a.x + a.w / 2 - p[0][0], a.y + a.h / 2 - p[0][1]];
        const d = Math.hypot(cx, cy) || 1;
        const l = (a.act === 'sway' ? 0.9 : 0.12) * Math.max(a.w, a.h);
        p = [p[0], [p[0][0] + (cx / d) * l, p[0][1] + (cy / d) * l]];
      }
      const len = [0];
      for (let i = 1; i < p.length; i++) len.push(len[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
      a.spine = { p, len, all: len.at(-1) };
      // 往哪边转才是抬起来：横着伸出去的看它在支点哪一侧，竖着的往后仰
      const [cx, cy] = [a.x + a.w / 2 - p[0][0], a.y + a.h / 2 - p[0][1]];
      a.up = Math.abs(cx) > 0.35 * Math.hypot(cx, cy) ? -Math.sign(cx) : a.act === 'chew' ? 0 : -a.face;
    }
    if (a.inside) {
      a.hem = Float32Array.from({ length: HEM * 2 }, (_, i) => a.inside[i >> 1]?.[i & 1] ?? 0);
      // 在画框里走：脚下那条线就是画框的下沿
      const P = a.inside;
      const floor = (x) => {
        let y = -1e9;
        P.forEach(([ax, ay], i) => {
          const [bx, by] = P[(i + 1) % P.length];
          if (ax !== bx && x >= Math.min(ax, bx) && x <= Math.max(ax, bx)) y = Math.max(y, ay + ((x - ax) / (bx - ax)) * (by - ay));
        });
        return y;
      };
      const xs = P.map((p) => p[0]);
      a.track = { x0: Math.min(...xs) + a.w * 0.42, x1: Math.max(...xs) - a.w * 0.42, y: (x) => a.fy + (floor(x) - floor(a.fx) || 0) };
      if (a.track.x1 < a.track.x0) a.track.x0 = a.track.x1 = a.fx;
    }
  }

  // 主角：最大的、会动的那个（连身上的部件一起算）。镜头要装得下他，手电筒也先去照他
  const join = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]; // 框写成 [左, 上, 右, 下]
  const LIVES = new Set(['breathe', 'turn', 'lift', 'chew', 'sleep']);
  for (const a of cast) {
    const all = [a, ...a.riders];
    a.box = all.map((b) => [b.x, b.y, b.x + b.w, b.y + b.h]).reduce(join);
    a.span = [a.box[2] - a.box[0], a.box[3] - a.box[1]];
    a.lives = a.roams || LIVES.has(a.act) || all.some((b) => b.eyes.length); // 是角色，不是随风摆的树、吊着的锅
    a.weight = Math.sqrt(a.span[0] * a.span[1]) * (all.some((b) => b.eyes.length) ? 1 : 0.6) * (a.kid || all.every((b) => b.act === 'still') ? 0.1 : 1);
  }
  const roots = cast.filter((a) => a.on === undefined);
  const slant = roots.filter((a) => a.base);
  // 趴在沙发上、坐在书堆上的：mat 是身子底下那几件东西，hug 是一定画在它们前面
  for (const a of roots) {
    if (!a.roams || a.air || !a.deep) continue;
    a.mat = roots.filter((b) => b !== a && !b.roams && b.fy + (b.deep || 0) >= a.fy && b.fy + (b.deep || 0) < a.fy + a.deep && b.x < a.x + a.w && b.x + b.w > a.x && b.y < a.y + a.h && b.y + b.h > a.y);
    if (a.mat.length) a.hug = true;
    else a.mat = null; // 主人抱着的猫，底下没有不动的东西
  }
  // 天上飞的、水里游的没有脚，不按脚的高低排先后：从大家前面过。画里本来就压在它前面的除外
  for (const a of cast) {
    if (!a.air) continue;
    const over = roots.filter((b) => b !== a && !b.air && b.deep && b.fy + b.deep > a.fy && b.x < a.x + a.w && b.x + b.w > a.x && b.y < a.y + a.h && b.y + b.h > a.y);
    a.above = over.length ? Math.min(...over.map((b) => b.fy + b.deep)) - 0.5 : 1e6 + a.i;
  }
  const star = roots.length ? roots.reduce((p, a) => (a.weight > p.weight ? a : p)) : null;
  if (star) for (const a of cast) a.fame = Math.min(1, (a.on === undefined ? a.weight : a.eyes.length ? star.weight * 0.9 : 0) / star.weight);
  const leads = roots.filter((a) => a === star || (a.lives && a.fame > 0.35)); // 几个主要角色：镜头照顾他们，不去迁就小鸟、云

  const within = (P, x, y) => {
    let c = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) if (P[i][1] > y !== P[j][1] > y && x < ((P[j][0] - P[i][0]) * (y - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) c = !c;
    return c;
  };
  let bases = []; // 立在地上不动的东西，底座占着哪一块 [左, 右, 多深, 是谁]。剪影读进来才量得出
  /** b 的底边在 x 那儿有多低：斜着放的房子、推车一头高一头低 */
  const sill = (b, x) => {
    const L = b.base;
    if (!L) return b.fy;
    const k = L.findIndex((p) => p[0] >= x);
    return k < 1 ? L[k ? L.length - 1 : 0][1] : mix(L[k - 1][1], L[k][1], (x - L[k - 1][0]) / (L[k][0] - L[k - 1][0]));
  };
  const upon = ([l, r, v, b], a, X, Y) => X > l - a.w * 0.35 && X < r + a.w * 0.35 && Y > sill(b, X) - v && Y < sill(b, X) + a.high * 0.02;
  /** 这里踩得住吗：在地面上，不在 block 里，也没踩着别的东西的底座（他本来就站在那上面的除外） */
  const ground = (a, x, y) =>
    (spec.floor ? spec.floor.some((P) => within(P, x, y)) : x > 0 && x < pic.w) &&
    !spec.block.some(([u, v, r, s]) => ((x - u) / r) ** 2 + ((y - v) / s) ** 2 < 1) &&
    !bases.some((b) => upon(b, a, x, y) && !upon(b, a, a.fx, a.fy));
  /** 这个人能不能站在这：写了 floor 就在地面上，没写就在原地附近 */
  const free = (a, x, y) => {
    if (a.track) return x >= a.track.x0 && x <= a.track.x1;
    if (!ground(a, x, y)) return false;
    if (spec.floor) return !a.range || Math.hypot(x - a.fx, y - a.fy) < a.range;
    return Math.abs(x - a.fx) < (a.range || Math.max(a.w * 1.1, a.high * 0.6)) && Math.abs(y - a.fy) < Math.max(4, a.high * 0.07);
  };
  const clear = (a, x0, y0, x1, y1) => {
    const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 8);
    for (let i = 3; i <= n; i++) if (!free(a, mix(x0, x1, i / n), mix(y0, y1, i / n))) return false;
    return true;
  };
  /** 近大远小：离地平线越近越小。没写 horizon 就一样大。站在梯子、桌子上的，落地以前不变 */
  const size = (a, y) => {
    if (spec.horizon === null || a.track || a.air) return 1;
    const s = clamp((y - spec.horizon) / Math.max(1, a.ground - spec.horizon), 0.4, 2);
    return a.ground === a.fy ? s : mix(1, clamp(s, 0.7, 1.3), soft(0, Math.abs(a.ground - a.fy), Math.abs(y - a.fy))); // 台子离得多远是猜的，别差太多
  };

  for (const a of cast) {
    a.ground = a.fy;
    if (!spec.floor || !a.free || a.track || free({ ...a, range: null }, a.fx, a.fy)) continue;
    // 不在地面上：找离脚最近的地面
    let best = 1e18;
    for (const P of spec.floor)
      P.forEach(([x, y], i) => {
        const [u, v] = P[(i + 1) % P.length];
        const t = clamp(((a.fx - x) * (u - x) + (a.fy - y) * (v - y)) / ((u - x) ** 2 + (v - y) ** 2 || 1));
        const d = (x + (u - x) * t - a.fx) ** 2 + (y + (v - y) * t - a.fy) ** 2;
        if (d < best) [best, a.porch] = [d, [mix(x, u, t), mix(y, v, t)]];
      });
    a.ground = a.porch[1];
  }
  // 池子里的鱼别游到岸上去：从他够得着的最远一点点收，直到哪一头都不压着地面
  for (const a of roots) {
    if (a.act !== 'swim' || a.range || a.inside || !spec.floor) continue;
    const land = (x, y) => spec.floor.some((P) => within(P, x, y)) && !spec.block.some(([u, v, r, s]) => ((x - u) / r) ** 2 + ((y - v) / s) ** 2 < 1);
    const dry = (R) => [-1, -0.5, 0, 0.5, 1].some((u) => [-1, 0, 1].some((v) => [0.1, 0.5, 0.9].some((e) => land(clamp(a.x + a.w * e + u * R, 1, pic.w - 1), a.y + a.h * e + v * R * RISE.swim))));
    if (dry(0)) continue;
    a.range = Math.max(a.w, a.h) * 1.7;
    while (a.range > a.w * 0.1 && dry(a.range * 1.25)) a.range *= 0.85;
  }
  // 谁挡在他前面，挡住的那块身子又是补过的。两边都连着头、手里拿的一起看
  const mended = new Set(spec.plate.map((p) => p[6]));
  const whole = (a) => [a, ...a.riders];
  for (const a of roots) {
    const over = (b) => whole(b).some((c) => whole(a).some((d) => c.i > d.i && c.x < d.x + d.w && c.x + c.w > d.x && c.y < d.y + d.h && c.y + c.h > d.y));
    a.veils = !a.kid && whole(a).some((c) => mended.has(c.i)) ? roots.filter((b) => b !== a && over(b)) : [];
  }
  // 会到哪：站着的就是他自己，会走的把走得到的地方都算上。取景用
  for (const a of roots) {
    a.zone = a.kid && a !== kids[0] ? kids[0].zone : a.box;
    const side = Math.max(a.fx - a.box[0], a.box[2] - a.fx); // 转过身来，长的那头就在另一边
    const reach = (x, y) => (a.zone = join(a.zone, [Math.max(0, x - side), Math.max(0, y - a.high * size(a, y)), Math.min(pic.w, x + side), y]));
    if (a.track) for (const x of [a.track.x0, a.track.x1]) reach(x, a.track.y(x));
    else if (a.free && a.zone === a.box) {
      for (let i = 0; i <= 40; i++) for (let j = 0; j <= 30; j++) if (free(a, (pic.w * i) / 40, (pic.h * j) / 30)) reach((pic.w * i) / 40, (pic.h * j) / 30); // prettier-ignore
    }
  }

  /* ── 状态 ── */
  let mode = 'day'; // day 开着灯；night 关着灯；hush 刚开灯，都在往回跑
  let since = 0;
  let nights = 0;
  const gift = spec.prank;
  let taken = false; // 恶作剧：东西有没有被拿走
  let zoom = 0;
  let up = 1; // 灯有多亮：开灯以后只升不降
  let bank = 9; // 关灯时一排排灭到哪了，开灯就从那里亮回来
  let again = false; // 还在往回跑就又按了开关：先记着，都到家了再关
  let back = 0; // 最后一个人几秒后到家
  let beam = 0; // 手电筒亮不亮
  let caught = 0;
  const torch = { u: 0.5, v: 0.45, tu: 0.5, tv: 0.45, x: 0, y: 0, r: 100 };
  const cam = { s: 1, x: 0, y: 0, p: 0.5, q: 0.5, vp: 0, vq: 0, mid: [0.5, 0.5], from: [0.5, 0.5], to: [0.5, 0.5], t: 1, T: 1 }; // p、q：左右、上下挪到了百分之几；mid：手电在窗口正中时挪到哪。自己巡视时从 from 摇到 to，要 T 秒，t 是过了几成
  let rest = kit.fit();
  let focus = [pic.w / 2, pic.h * 0.45]; // 没写演员表的画，主体在哪：敲成碎片才知道
  let shot = compose();
  // 自己巡视的手电：who 去照谁；at 是停在他旁边的暗处不照他，歇够了去照 next；lane 镜头在摇的时候贴着哪条道走；stay 镜头在这一站停了几秒
  const pilot = { on: false, auto: false, tour: null, who: null, at: null, next: null, lane: null, wait: 0, hold: 0, stay: 0, n: 0, x: 0, y: 0, vx: 0, vy: 0 };
  const hand = { x: NaN, y: NaN, quiet: 0 }; // 人的手：上次真的动过时在哪，停了几秒

  const reset = () => {
    rand = kit.rng(spec.seed);
    for (const a of cast) seat(a);
    [mode, since, nights, taken, zoom, up, bank, again, back, beam, caught] = ['day', 0, 0, false, 0, 1, 9, false, 0, 0, 0];
    Object.assign(torch, { u: 0.5, v: 0.45, tu: 0.5, tv: 0.45 });
    pilot.on = pilot.auto = false;
    frame();
  };
  /** 坐回原位 */
  const seat = (a) =>
    Object.assign(a, {
      px: a.fx, py: a.fy, away: false, off: false, out: false, amt: 0, dir: a.face, way: 1, spun: 9, sx: 1, run: 0, ph: rnd(0, TAU), v: 0, go: false, wait: 0, ox: a.fx, oy: a.fy, bored: 0, leap: 0, hold: 0, still: 0, yaw: 0, tilt: 0, wob: 0, jump: 0,
      blink: rnd(0.5, 5), pace: rnd(0.85, 1.2), arms: rnd(0, 1) < 0.4, land: 9, glow: 0, T: 0, lag: rnd(0, 1), t: rnd(0, 20), tx: undefined, shone: -9, times: 0, bask: 0,
    }); // prettier-ignore

  /**
   * 关灯以后怎么取景。s 放大几倍：先顾主角，太小就凑近，又别把他切掉；再看别人走来走去装不装得下。home 是平时对着哪。
   * tall 是底下那排按钮以上的高度，foot 是最低的一双脚：脚不能让按钮挡住，画可以往上推，露出一点底边
   */
  function compose() {
    const [W, H, edge, far] = [kit.W, kit.H, 10 * kit.dpr, rest.k];
    const tall = H - (kit.pad.bottom ? 74 * kit.dpr : 0);
    const some = roots.filter((a) => a.act !== 'still');
    const folk = some.filter((a) => a.lives);
    const foot = Math.max(1, ...folk.map((a) => a.zone[3]).filter((y) => y < pic.h - 2)); // 被画边切掉的没有脚
    let s = Math.max(W / pic.w, Math.min(H / pic.h, (tall - edge) / foot, far * 2.5), far * (kit.calm || star ? 1.05 : 1.55)); // 竖着拿手机看横画：铺满就只剩三分之一了，最多裁掉一半
    if (star) {
      const [w, h] = star.span;
      const all = (some.length ? some : [star]).map((a) => a.zone).reduce(join);
      if (!kit.calm) s = Math.max(s, Math.min((W - edge * 2) / (all[2] - all[0]), (tall - edge * 2) / (all[3] - all[1])), Math.min(0.2 * Math.sqrt((W * tall) / (w * h)), far * 2.2));
      s = Math.min(s, Math.max(far * 1.05, Math.min(W / (w * 0.95), tall / (h * 1.08))));
      // 几个主要角色头到脚差一点装不下（矮窗口），就缩小一点，两边露点黑边也别切掉谁的头
      const main = leads.map((a) => a.box).reduce(join, star.box);
      const fit = (tall - edge * 2) / (main[3] - main[1]);
      if (fit > s * 0.9) s = Math.min(s, fit);
    }
    // 对着谁：从主角开始，装得下就把别的角色和他们要走的地方也框进来
    const o = { W, H, tall, edge, foot, s };
    let box = star?.box || [...focus, ...focus];
    for (const k of ['box', 'zone']) box = widen(o, box, folk.map((a) => a[k])); // prettier-ignore
    return { ...o, home: centre(o, box) };
  }
  /** 从 box 开始，还装得进一个窗口的就一起框进来，近的先来 */
  function widen(o, box, more) {
    const off = (b) => Math.hypot(b[0] + b[2] - box[0] - box[2], b[1] + b[3] - box[1] - box[3]);
    return more
      .map((b) => [off(b), b])
      .sort((a, b) => a[0] - b[0])
      .reduce((all, [, b]) => {
        const u = join(all, b);
        return (u[2] - u[0]) * o.s <= o.W - o.edge * 2 && (u[3] - u[1]) * o.s <= o.tall - o.edge * 2 ? u : all;
      }, box);
  }
  /** 放大到 s 倍时，画的左上角最多推到多左、多上 */
  function slack({ W, H, tall, edge, foot }, s) {
    return [Math.min(0, W - pic.w * s), Math.min(0, H - pic.h * s, tall - edge - foot * s)];
  }
  /** 画的左上角本来在 at，挪到 box 整个在窗口里：挪得越少越好，装不下就对着它正中。返回左右、上下挪到百分之几 */
  function hold(o, at, box) {
    return slack(o, o.s).map((most, i) => {
      const [lo, hi] = [o.edge - box[i] * o.s, (i ? o.tall : o.W) - o.edge - box[i + 2] * o.s];
      return most ? clamp((lo > hi ? (lo + hi) / 2 : clamp(at[i], lo, hi)) / most) : 0.5;
    });
  }
  /** 把 box 放在窗口正中 */
  function centre(o, box) {
    return hold(o, [o.W / 2 - ((box[0] + box[2]) / 2) * o.s, o.tall / 2 - ((box[1] + box[3]) / 2) * o.s], box);
  }
  /** 开灯看全景，关灯凑近 */
  function frame() {
    const [W, H] = [kit.W, kit.H];
    const far = rest.k;
    const z = zoom * zoom * (3 - 2 * zoom);
    cam.s = far * (shot.s / far) ** z;
    const [w, h] = [pic.w * cam.s, pic.h * cam.s];
    const [sx, sy] = slack(shot, cam.s);
    // 缩回去的时候按原图的落点收拢，最后一格正好和静止时重合
    const shrink = (n, o) => (z <= 0 ? o : n / 2 - ((n / 2 - o) / far) * cam.s);
    cam.x = mix(shrink(W, rest.x), w <= W ? (W - w) / 2 : sx * cam.p, z);
    cam.y = mix(shrink(H, rest.y), h <= shot.tall ? (shot.tall - h) / 2 : sy * cam.q, z);
    if (pilot.on && mode !== 'day') [torch.u, torch.v] = [(pilot.x * cam.s + cam.x) / W, (pilot.y * cam.s + cam.y) / H]; // 自己巡视的光照着画里的地方，画怎么挪都跟着
    torch.x = (torch.u * W - cam.x) / cam.s;
    torch.y = (torch.v * H - cam.y) / cam.s;
    torch.r = (Math.min(W, H) * 0.235 * spec.light) / cam.s;
    if (mode !== 'day' || zoom > 0) kit.view = { x: cam.x, y: cam.y, w, h, k: cam.s };
    else kit.view = rest;
  }
  /** 手电在窗口的 at（0 到 1）时镜头挪到哪：在正中是 mid，推到边上就看到画的边 */
  const edgeward = (at, mid) => (at < 0.5 ? mid * clamp((at - 0.1) / 0.4) : mix(mid, 1, clamp((at - 0.5) / 0.4)));
  /** 人拿着手电，镜头跟着手电走；自己巡视，镜头一站一站地看，停下来就不动，换站时慢慢摇过去 */
  function follow(dt) {
    if (pilot.on) {
      cam.t = Math.min(1, cam.t + dt / cam.T);
      const [p, q] = cam.from.map((v, i) => mix(v, cam.to[i], soft(0, 1, cam.t)));
      return void Object.assign(cam, { p, q, vp: (p - cam.p) / (dt || 1), vq: (q - cam.q) / (dt || 1) }); // 人这时接过手电，镜头从这个速度慢下来
    }
    const to = [edgeward(torch.tu, cam.mid[0]), edgeward(torch.tv, cam.mid[1])];
    const w = 8;
    cam.vp += ((to[0] - cam.p) * w * w - 2 * w * cam.vp) * dt;
    cam.vq += ((to[1] - cam.q) * w * w - 2 * w * cam.vq) * dt;
    cam.p = clamp(cam.p + cam.vp * dt);
    cam.q = clamp(cam.q + cam.vq * dt);
  }
  /** 这一站，按钮条以上看得到画里的哪一块 */
  function sight() {
    const { W, tall, s } = shot;
    const [x, y] = slack(shot, s).map((most, i) => {
      const spare = (i ? tall : W) - (i ? pic.h : pic.w) * s;
      return spare >= 0 ? spare / 2 : most * cam.to[i];
    });
    return [-x / s, -y / s, (W - x) / s, (tall - y) / s];
  }
  /** 从这一站挪到 to 有几个窗口远 */
  const apart = (to) => Math.max(...slack(shot, shot.s).map((most, i) => Math.abs((to[i] - cam.to[i]) * most) / (i ? shot.tall : shot.W)));
  /** 镜头得挪一挪才整个装得下他。差一点点的不算 */
  const aside = (a) => apart(hold(shot, slack(shot, shot.s).map((most, i) => most * cam.to[i]), bulk(a))) > 0.02; // prettier-ignore
  /** 慢慢摇到下一站。系统里开了「减少动态效果」，镜头就不自己动 */
  function panTo(to) {
    if (kit.calm) return;
    Object.assign(cam, { from: [cam.p, cam.q], T: 1 + apart(to) * 2, to, t: 0 });
    pilot.stay = 0;
    for (const a of cast) if (a.go && !inView(a, a.tx, a.ty)) a.go = false; // 正要走出新窗口的，另挑去处
  }
  /** 摇到 a 那儿，装得下就把近处别的主要角色也框进来 */
  const turnTo = (a) => panTo(centre(shot, widen(shot, bulk(a), leads.map((b) => bulk(b))))); // prettier-ignore

  /** 谁画在前面：脚站得越靠下越前。deep 是他本来就挡着别人的（蛋糕上的蜡烛挡着身后的人），脚再高也在前面；走开了就不算 */
  const front = (a, x = a.px, y = a.py) => {
    if (a.air) return a.above;
    if (!a.roams) return a.fy + (a.deep || 0);
    const at = a.hug && x === a.px && y === a.py ? Math.max(y, a.fy + a.deep) : y + (a.deep || 0) * soft(1, 0.4, Math.hypot(x - a.fx, y - a.fy) / a.w);
    // 底边斜着的东西：脚过了那一处的底边就在它前面，哪怕没过它最低的那个角
    let [up, top] = [at, 1e9];
    if (slant.length) {
      const [l, t, r, b] = bulk(a, x, y);
      for (const s of slant) {
        if (s.x > r || s.x + s.w < l || s.y > b || s.y + s.h < t || s.fy < at) continue;
        if (y > sill(s, x)) up = Math.max(up, s.fy + 0.01 + at * 1e-4); // 都在它前面的几个人，还是谁的脚低谁在前
        else top = Math.min(top, s.fy);
      }
    }
    return up < top ? up : at;
  };
  /** 脸现在在哪。部件长在走动的人身上，就跟着走 */
  const spot = (a) => {
    const r = a.root;
    if (!r.roams) return a.look;
    const z = size(r, r.py);
    return [r.px + (a.look[0] - r.fx) * r.sx * z, r.py + (a.look[1] - r.fy) * z];
  };
  /** 整个人（连身上的部件）脚在 (x, y) 的时候占着哪一块 */
  const bulk = (a, x = a.px, y = a.py) => {
    if (!a.roams) return a.box;
    const z = size(a, y);
    const [l, r] = [(a.box[0] - a.fx) * z * a.way, (a.box[2] - a.fx) * z * a.way];
    return [x + Math.min(l, r), y + (a.box[1] - a.fy) * z, x + Math.max(l, r), y + (a.box[3] - a.fy) * z];
  };
  /** 光落在 (X, Y) 照不照得到他：看脸，也看脚边 */
  const reached = (a, m, X, Y) => {
    const [x, y] = spot(a);
    const own = Math.min(a.roams ? a.high * 0.25 : Math.max(a.w, a.h) * 0.22, torch.r * 0.5);
    const foot = a.roams ? a.px : x; // 脸和脚离得远的（毛驴），中间这一截都算
    const d = Math.hypot(X - clamp(X, Math.min(x, foot), Math.max(x, foot)), Y - clamp(Y, y - own * 0.5, a.roams ? a.py : y + own));
    return d < torch.r * 0.93 * m + own * 0.4;
  };
  const lit = (a, m = 1) => mode === 'night' && beam >= 0.5 && reached(a, m, torch.x, torch.y);

  /* ── 夜里各做各的 ── */
  /** 照到了怎么办：站着的就地僵住；挂着、摆着的赶紧恢复原样；flee 的逃走 */
  const shy = (a) => a.lit || (a.on !== undefined ? shy(cast[a.on]) : a.roams ? 'freeze' : 'home');
  /** 照到主人，身上的部件也算照到 */
  const spotted = (a, m) => lit(a, m) || (a.on !== undefined && spotted(cast[a.on], m));
  /** 没人碰的时候，从窗口里走到 (x, y) 还整个在窗口里吗。已经在外面的随便走 */
  const inView = (a, x, y) => {
    if (!pilot.on) return true;
    const [l, t, r, b] = sight();
    if (a.px < l || a.px > r || a.py < t || a.py > b) return true;
    const z = size(a, y);
    const way = (Math.sign(x - a.px) || 1) * a.face;
    const [u, v] = [(a.box[0] - a.fx) * z * way, (a.box[2] - a.fx) * z * way];
    return x + Math.min(u, v) >= l && x + Math.max(u, v) <= r && y - a.high * z * 0.8 >= t && y <= b - shot.edge / 2 / shot.s;
  };
  /** 一秒走多远 */
  const gait = (a) => a.high * (a.kid ? 0.95 : { hop: 0.75, ride: 1.1 }[a.act] || 0.55) * a.pace * (a.speed || 1) * (kit.calm ? 0.35 : 1) * size(a, a.py);
  const folks = cast.filter((a) => a.free && !a.kid && !a.track);
  /** 两块叠了多少，占小的那块几成 */
  const lap = (p, q) => {
    const [w, h] = [Math.min(p[2], q[2]) - Math.max(p[0], q[0]), Math.min(p[3], q[3]) - Math.max(p[1], q[1])];
    return w > 0 && h > 0 ? (w * h) / Math.min((p[2] - p[0]) * (p[3] - p[1]), (q[2] - q[0]) * (q[3] - q[1])) : 0;
  };
  /** 正和别的会走的叠着吗。全班一起跑的不算，本来就挤 */
  const close = (a) => folks.includes(a) && folks.some((b) => b !== a && lap(bulk(a), bulk(b)) > 0.15);
  /** a 要是去 (x, y)，路上和到了以后的一秒里，和别的会走的叠着几秒 */
  function bump(a, x, y) {
    const after = (b, x, y, t) => {
      const k = Math.min(1, (gait(b) * t) / (Math.hypot(x - b.px, y - b.py) || 1));
      return bulk(b, mix(b.px, x, k), mix(b.py, y, k));
    };
    const there = Math.hypot(x - a.px, y - a.py) / gait(a);
    let n = 0;
    for (const b of folks) {
      if (b === a) continue;
      const goes = b.go && !b.still && b.hold <= 0;
      for (let t = 0.2; t < there + 1; t += 0.2) n += 0.2 * soft(0.15, 0.4, lap(after(a, x, y, t), goes ? after(b, b.tx, b.ty, t) : bulk(b)));
    }
    return n;
  }
  /** 站在 (x, y) 会被前面立着的东西挡掉几成 */
  function buried(a, x, y) {
    const [l, t, r, b] = bulk(a, x, y);
    const at = front(a, x, y);
    let n = 0;
    for (let i = 0; i < 20; i++) if (hidden(a, mix(l, r, 0.2 + 0.2 * (i % 4)), mix(t, b, 0.1 + 0.17 * (i >> 2)), at, true)) n++;
    return n / 20;
  }
  /** 挑个地方走过去，没人碰的时候别走出窗口。几个人同场，挑走得远、少和别人叠上的；在原地待久了，就从人家身边挤过去 */
  function pick(a) {
    const whole = inView(a, a.px, a.py); // 现在整个在窗口里，就不许走出去
    const perch = a.porch && !a.track && !free(a, a.px, a.py); // 还站在梯子、台子上：先下到地面
    const [cx, cy] = perch ? a.porch : [a.px, a.py];
    let [best, to] = [-1e9, null];
    for (let t = 0; t < 40 && !(t === 32 && to); t++) { // 最后几个是没办法了才用的：出窗口、穿过东西
      let [x, y] = a.track ? [rnd(a.track.x0, a.track.x1), 0] : spec.floor ? [rnd(0, pic.w), rnd(0, pic.h)] : [a.fx + rnd(-1, 1) * (a.range || Math.max(a.w * 1.1, a.high * 0.6)), a.fy + rnd(-1, 1) * a.high * 0.07];
      if (spec.floor && !a.track && t < 32) [x, y] = [cx + rnd(-1, 1) * a.high * (t % 3 ? 2.6 : 0.9), cy + rnd(-1, 1) * a.high * (t % 2 ? 0.4 : 2.6)]; // 远的近的都看看；地面多半是横着一长条，上下多找近处
      if (a.track) y = a.track.y(x);
      // 第一次先从人堆里冲出来
      if (a.kid && !a.out && t < 30 && Math.hypot(x - herd[0], y - herd[1]) < a.high * 1.6) continue;
      if ((whole || t < 32) && !inView(a, x, y)) continue;
      if (!free(a, x, y) || !(t > 34 || a.track || perch || clear(a, a.px, a.py, x, y))) continue;
      if (!folks.includes(a)) return ((a.tx = x), (a.ty = y), true);
      const lost = buried(a, x, y); // 从后面走过去可以，别停在后面
      if (lost > 0.4 && t < 36) continue;
      const v = Math.min(1.8, Math.hypot(x - a.px, y - a.py) / a.high) - (bump(a, x, y) * 6) / (1 + a.bored) - lost * 1.5;
      if (v > best) [best, to] = [v, [x, y]];
    }
    if (to) [a.tx, a.ty] = to;
    return !!to;
  }
  /** 关灯以后几秒动起来，各人不一样 */
  const wakes = (a) => (a.free ? 1.7 + a.lag * 1.1 : 1.6 + a.lag * 1.5);
  function roam(a, dt, seen) {
    a.still = seen ? a.still + dt : 0;
    // 正从台子上往地上蹦：半空中停不住，落了地再说。leap 是跳到了几成
    const air = a.act === 'hop' && a.porch && !a.track && a.away && !free(a, a.px, a.py);
    const [from, left] = air ? [Math.hypot(a.px - a.fx, a.py - a.fy), Math.hypot(a.px - a.porch[0], a.py - a.porch[1])] : [0, 1];
    a.leap = from > a.high * 0.03 ? from / (from + left) : 0;
    if (seen && shy(a) !== 'flee' && !a.leap) {
      if (a.still === dt && a.run > 0.3) (a.wob = 1), (a.luck = 1);
      a.hold = rnd(0.35, 1.1) * (pilot.on ? 0.4 : 1); // 光自己巡视的时候来来回回地照，僵太久就没人动了
      a.v = 0;
      a.run = near(a.run, 0, dt, 30);
      return;
    }
    if (seen && !a.leap) {
      // 逃开光
      const d = Math.hypot(a.px - torch.x, a.py - torch.y) || 1;
      for (let i = 0; i < 6 && a.still === dt; i++) {
        const r = rnd(1.2, 2) * torch.r;
        const t = Math.atan2(a.py - torch.y, a.px - torch.x) + rnd(-0.8, 0.8);
        const [x, y] = [torch.x + Math.cos(t) * r, torch.y + Math.sin(t) * r];
        if (free(a, x, y)) [a.tx, a.ty, a.go] = [x, a.track ? a.track.y(x) : y, true];
      }
      a.wait = a.hold = 0;
      if (d < 1) a.go = false;
    }
    a.bored += dt;
    if (a.hold > 0) return (a.hold -= dt), (a.run = near(a.run, 0, dt, 20));
    if (since < wakes(a)) return (a.run = 0);
    if (a.wait > 0) return (a.wait -= dt), (a.run = near(a.run, 0, dt, 12));
    if (Math.hypot(a.px - a.ox, a.py - a.oy) > a.high * 0.3) [a.ox, a.oy, a.bored] = [a.px, a.py, 0];
    if (!a.go) {
      a.go = pick(a);
      if (!a.go) return (a.wait = 0.5);
      a.out = a.away = true;
      if ((a.tx - a.px) * a.dir < 0 && a.spun < 1) return (a.wait = 1 - a.spun); // 刚转过身：站一站再转回去，不左右来回翻
    }
    const [dx, dy] = [a.tx - a.px, a.ty - a.py];
    const d = Math.hypot(dx, dy);
    const past = close(a); // 正从别人身边过：快走几步，到了也别停在那
    if (d < Math.max(2, a.high * 0.04)) return (a.go = false), (a.wait = past || rnd(0, 1) < 0.55 ? 0 : rnd(0.2, a.act === 'hop' ? 2.4 : 1.6)), 0;
    a.v = near(a.v, gait(a) * (since < 4 && a.kid ? 1.6 : 1) * (a.leap ? 3 : seen || past ? 2 : 1), dt, a.leap ? 12 : 5);
    // 蹦着走的在空中才往前挪
    const m = Math.min(d, a.v * dt * (a.act === 'hop' && !a.leap ? Math.max(0.05, Math.sin(a.ph % Math.PI)) * 1.5 : 1));
    a.px += (dx / d) * m;
    a.py += (dy / d) * m;
    if (Math.abs(dx) > Math.max(1, d * 0.25) && d > a.w * 0.3) a.dir = Math.sign(dx); // 挪一两步、直上直下，不用转身
    a.run = near(a.run, 1, dt, 10);
    const was = a.ph;
    a.ph += dt * (a.act === 'hop' ? 6.2 : a.legs ? (Math.PI * a.v) / (a.step * size(a, a.py)) : 4.5 + (a.v / a.high) * 9 * (a.kid ? 0.9 : 1)); // 有腿的走多快迈多快，脚下才不打滑
    if (Math.floor(was / Math.PI) !== Math.floor(a.ph / Math.PI)) stepped(a);
  }
  /** 挂着、摆着的：没人看就慢慢动起来，一照就恢复原样 */
  function stir(a, dt, seen, awake) {
    const on = awake && !seen && since > wakes(a);
    a.still = seen ? a.still + dt : 0;
    if (seen && a.amt > 0.3) a.luck = 1;
    a.amt = near(a.amt, on ? 1 : 0, dt, mode === 'hush' ? 7 : seen ? (shy(a) === 'freeze' ? 0 : 16) : 1.5);
    if (a.amt < 0.004 && !on) a.amt = 0;
    if (!seen) a.t += dt * (a.speed || 1);
    a.away = a.amt > 0;
    const t = a.t;
    const side = clamp((torch.x - a.look[0]) / (torch.r * 2.2), -1, 1); // 光在哪边
    if (a.act === 'turn') a.yaw = near(a.yaw, on ? (((a.by ?? 30) * Math.PI) / 180) * (Math.abs(a.by) >= 90 ? (side * a.face < -0.1 ? 1 : 0) : clamp(side * 1.6 + Math.sin(t * 0.9) * 0.25, -1, 1)) : 0, dt, seen || mode === 'hush' ? 15 : 3.2);
    else if (a.act === 'lift') a.tilt = near(a.tilt, on ? 0.72 + 0.28 * Math.sin(t * 0.75) + clamp((a.look[1] - torch.y) / (torch.r * 6), -0.2, 0.2) : 0, dt, seen || mode === 'hush' ? 15 : 1.7);
    else if (a.act === 'chew') a.tilt = near(a.tilt, on ? clamp(Math.sin(t * 1.1) * 1.7 - 0.5) : 0, dt, seen || mode === 'hush' ? 18 : 6);
    else if (a.act === 'spin') {
      const v = ((a.by ?? 40) * Math.PI) / 180;
      if (on) a.yaw += v * a.amt * (a.speed || 1) * dt;
      else if (mode === 'hush' || shy(a) !== 'freeze') a.yaw = near(Math.atan2(Math.sin(a.yaw), Math.cos(a.yaw)), 0, dt, seen ? 16 : 9);
    }
  }

  function step(dt) {
    since += dt;
    const awake = mode === 'night';
    // 人停手一会儿，手电接着自己巡视。鼠标停着多半是在看，等久一点
    if (awake && !pilot.on && !kit.at.down && (hand.quiet += dt) > (kit.touch ? 6 : 14)) letGo();
    if (awake && pilot.on) steer(dt);
    torch.u = near(torch.u, torch.tu, dt, 11);
    torch.v = near(torch.v, torch.tv, dt, 11);
    if (mode === 'hush' && since > Math.max(back + 0.12, 0.5)) {
      mode = 'day';
      since = 0;
      for (const a of cast) seat(a);
      if (again) toggle();
    }
    if (mode === 'hush') up = Math.max(up, soft(0, 0.5, since));
    if (awake) {
      bank = since * 5.9;
      if (bank > 2.6) taken = false; // 全黑了，才把上次拿走的东西放回去
    }
    if (swarm) swarm.wake = awake ? near(swarm.wake, since > 1.7 ? 1 : 0, dt, 0.9) : swarm.wake < 0.003 ? 0 : near(swarm.wake, 0, dt, 6);
    if (awake) follow(dt);
    zoom = awake ? near(zoom, since > 0.7 ? 1 : 0, dt, 1.7) : near(zoom, 0, dt, 3.4);
    if (!awake && zoom < 0.0015) zoom = 0;
    if (awake) {
      const t = since - 1.25; // 手电筒按亮：闪一下才稳住
      beam = t < 0 ? 0 : t < 0.05 ? 0.8 : t < 0.11 ? 0.12 : near(beam, 1, dt, 22);
    }
    for (const a of cast) {
      a.blink -= dt;
      if (a.blink < -0.12) a.blink = rnd(1.4, 5);
      a.wob = near(a.wob, 0, dt, 6);
      const hid = awake && since > 0.75 + a.lag * 0.9 && !spotted(a, 0.95) ? 1 : 0;
      a.glow = near(a.glow, hid, dt, hid ? 9 : 40);
      if (mode === 'hush') homeward(a, dt);
      else if (awake) {
        const hit = spotted(a);
        const seen = hit && shy(a) !== 'keep'; // 写了 keep 的，照到也照样动
        a.bask = hit ? a.bask + dt : 0;
        if (hit) {
          if (since - a.root.shone > 0.5) a.root.times++;
          a.root.shone = since;
        }
        if (a.luck === 1) (a.luck = 2), caught++;
        if (a.air) wing(a, dt, seen);
        else if (a.free) roam(a, dt, seen);
        else if (a.act !== 'still') stir(a, dt, seen, true);
      }
      flip(a, dt);
    }
    if (awake) shove(dt);
    for (const a of cast) if (a.mat) part(a);
    gather();
    frame();
    murmur(dt);
  }
  /** 转身像剪纸木偶：收窄一点，啪地翻到背面，再弹开。最窄也有六成宽，哪一帧截下来都不像一根杆 */
  const FLIP = 0.2;
  function flip(a, dt) {
    a.spun += dt;
    if (a.spun > FLIP && a.dir * a.face !== a.way) [a.way, a.spun] = [-a.way, 0];
    const u = clamp(a.spun / FLIP);
    a.sx = u < 0.3 ? -a.way * mix(1, 0.6, u / 0.3) : a.way * (mix(0.6, 1, soft(0.3, 0.75, u)) + 0.08 * Math.sin(soft(0.5, 1, u) * Math.PI));
  }
  /** 从沙发、书堆上往前跳下来，从前面跑回去：路上脚比它的底边高，也一直在它前面，不然跳到一半会被它吞掉 */
  function part(a) {
    const ahead = (x, y) => a.mat.every((m) => y > sill(m, x));
    if (mode === 'hush') a.hug ||= ahead(a.px, a.py);
    else a.hug = !a.away || (a.leap > 0 && ahead(...a.porch));
  }
  /** 别挤成一团 */
  function shove(dt) {
    for (let i = 0; i < cast.length; i++) {
      const a = cast[i];
      if (!a.free || !a.out || a.still || a.track) continue;
      for (let j = i + 1; j < cast.length; j++) {
        const b = cast[j];
        if (!b.free || !b.out || b.still || b.track) continue;
        const [dx, dy] = [b.px - a.px, (b.py - a.py) * 1.6];
        const d = Math.hypot(dx, dy);
        const gap = (a.high + b.high) * 0.115;
        if (d > gap || d < 0.01) continue;
        const f = (gap - d) * dt * 1.6;
        const [X, Y] = [(dx / d) * f, (dy / d) * f];
        if (free(a, a.px - X, a.py - Y)) (a.px -= X), (a.py -= Y);
        if (free(b, b.px + X, b.py + Y)) (b.px += X), (b.py += Y);
      }
    }
  }
  /** 从 at 出发来回荡，最远 R，不出画（half 是他的半宽，len 是画有多宽）：往宽敞的那头走满，另一头能走多少走多少 */
  const swing = (t, lag, at, half, len, R) => {
    const [near, far] = [Math.min(at, len - at), Math.max(at, len - at)].map((d) => Math.max(half * 0.3, d - half));
    const r = Math.min(R, far);
    const s = Math.max(Math.sin(lag * Math.PI), (r - near) / (r + near));
    return ((at < len / 2 ? r : -r) * (Math.sin(t - Math.asin(s)) + s)) / (1 + s);
  };
  /** 飞的、游的：绕着原地兜圈，照到就停在半空 */
  function wing(a, dt, seen) {
    a.still = seen ? a.still + dt : 0;
    const on = since > wakes(a);
    if (seen && a.amt > 0.3) a.luck = 1;
    if (seen) return;
    a.amt = near(a.amt, on ? 1 : 0, dt, 0.9);
    if (!on) return;
    a.away = a.out = true;
    a.t += dt * (a.speed || 1) * (kit.calm ? 0.3 : 1);
    const R = a.range || Math.max(a.w, a.h) * 1.7;
    const t = a.t * 0.7;
    const x = a.fx + swing(t, a.lag, a.x + a.w / 2, a.w / 2, pic.w, R) * a.amt;
    const y = a.fy + swing(t * 1.7, (a.lag * 7) % 1, a.y + a.h / 2, a.h / 2, pic.h, R * RISE[a.act]) * a.amt;
    const [vx, vy] = [(x - a.px) / Math.max(dt, 1e-3), (y - a.py) / Math.max(dt, 1e-3)];
    if (Math.abs(vx) > R * 0.05) a.dir = Math.sign(vx);
    a.tilt = near(a.tilt, clamp(vy / (Math.abs(vx) + R * 0.4), -0.5, 0.5) * a.dir, dt, 4);
    [a.px, a.py] = [x, y];
    a.run = near(a.run, 1, dt, 3);
    a.ph += dt * (a.act === 'fly' ? 9 : 6);
  }
  /** 跑回原位走哪：能直接跑就稍微弯一点，路上有东西挡着就绕过去。返回一串点 */
  function road(a) {
    const [x0, y0, x1, y1] = [a.px, a.py, a.fx, a.fy];
    const curve = (k) => Array.from({ length: 17 }, (_, i) => {
      const w = Math.sin((i / 16) * Math.PI) * k;
      return [mix(x0, x1, i / 16) - (y1 - y0) * w, mix(y0, y1, i / 16) + (x1 - x0) * w];
    }); // prettier-ignore
    const k = rnd(-0.16, 0.16);
    if (a.air || a.track) return curve(a.air ? k : 0);
    // 本来就站在台阶、台子上的，出门和到家那一小步不算
    const step = [[x0, y0], [x1, y1]].filter((p) => !ground(a, ...p));
    const ok = (x, y) => ground(a, x, y) || step.some(([u, v]) => Math.hypot(x - u, y - v) < a.high * 0.15);
    const open = (line) => line.every(([u, v], i) => {
      if (!i) return true;
      const [x, y] = line[i - 1];
      const n = Math.ceil(Math.hypot(u - x, v - y) / 6) || 1;
      for (let j = n; j >= 0; j--) if (!ok(mix(x, u, j / n), mix(y, v, j / n))) return false; // 多半卡在到家那头，从那头查起
      return true;
    }); // prettier-ignore
    const free = [k, -k, 0].map(curve).find(open);
    if (free) return free;
    // 看得见就直着走，拐角磨圆。家在台子上的，先跑到台子跟前，再一步跨上去
    const way = [[x0, y0], ...detour([x0, y0], a.porch || [x1, y1], ok).filter((p) => ok(...p)), [x1, y1]];
    const line = [way[0]];
    for (let i = 0, j; i < way.length - 1; i = j) {
      for (j = way.length - 1; j > i + 1 && !open([way[i], way[j]]); ) j--;
      line.push(way[j]);
    }
    return line.flatMap((c, i) => {
      if (!i || i === line.length - 1) return [c];
      const [p, q] = [line[i - 1], line[i + 1]].map((o) => o.map((v, n) => mix(c[n], v, Math.min(0.5, (a.high * 0.25) / Math.hypot(o[0] - c[0], o[1] - c[1])))));
      const arc = [0, 0.25, 0.5, 0.75, 1].map((t) => c.map((v, n) => mix(mix(p[n], v, t), mix(v, q[n], t), t)));
      return open(arc) ? arc : [c];
    });
  }
  /** 在格子上找最近的路，返回中间经过的格子。踩不住的地方也能走，但一格顶十几格 */
  function detour(start, goal, ok) {
    const G = Math.max(pic.w, pic.h) / 96;
    const [nx, ny] = [Math.ceil(pic.w / G), Math.ceil(pic.h / G)];
    const cell = ([x, y]) => clamp(Math.floor(y / G), 0, ny - 1) * nx + clamp(Math.floor(x / G), 0, nx - 1);
    const [first, last] = [cell(start), cell(goal)];
    const left = (i) => {
      const [x, y] = [Math.abs((i % nx) - (last % nx)), Math.abs(Math.floor(i / nx) - Math.floor(last / nx))];
      return 5 * Math.max(x, y) + 2 * Math.min(x, y); // 直着一格算 5，斜着一格算 7
    };
    const [cost, from, queue] = [new Map([[first, 0]]), new Map(), []];
    queue[left(first)] = [first]; // 按「走过的 + 还差的」排队
    for (let f = left(first); f < queue.length && !queue[f - 1]?.includes(last); f++)
      for (const i of queue[f] || []) {
        const [x, y, c] = [i % nx, Math.floor(i / nx), cost.get(i)];
        if (c + left(i) < f) continue;
        for (let n = 0; n < 9; n++) {
          const [u, v] = [x + (n % 3) - 1, y + Math.floor(n / 3) - 1];
          if (n === 4 || u < 0 || v < 0 || u >= nx || v >= ny) continue;
          const [j, d] = [v * nx + u, c + (n % 2 ? 5 : 7) * (ok((u + 0.5) * G, (v + 0.5) * G) ? 1 : 12)];
          if (d >= (cost.get(j) ?? 1e9)) continue;
          cost.set(j, d);
          from.set(j, i);
          (queue[d + left(j)] ||= []).push(j);
        }
      }
    const way = [];
    for (let i = from.get(last); i !== undefined && i !== first; i = from.get(i)) way.unshift([((i % nx) + 0.5) * G, (Math.floor(i / nx) + 0.5) * G]);
    return way;
  }
  /** 沿着路走到 e（0 到 1）在哪 */
  function along({ line, len }, e) {
    const s = e * len[len.length - 1];
    let i = 1;
    while (i < len.length - 1 && len[i] < s) i++;
    const t = clamp((s - len[i - 1]) / (len[i] - len[i - 1] || 1));
    return [mix(line[i - 1][0], line[i][0], t), mix(line[i - 1][1], line[i][1], t)];
  }
  /** 开灯：各跑各的，慌慌张张冲回去，到位就刹住站好 */
  function homeward(a, dt) {
    if (!a.roams) return stir(a, dt, false, false);
    if (!a.away) return;
    const u = a.T ? clamp(since / a.T) : 1;
    if (u >= 1) {
      if (a.land > 1) thud(a);
      return Object.assign(a, { px: a.fx, py: a.fy, away: false, run: 0, dir: a.face, way: 1, spun: 9, sx: 1, land: 0, tilt: 0 });
    }
    const e = u < 0.2 ? (u * u) / 0.36 : (u - 0.1) / 0.9;
    [a.px, a.py] = along(a.road, e);
    // 临到家转回原来的方向，最后四分之一路收住脚，落地那一刻和原画一模一样。来不及转两次身的就不转
    const left = a.T - since;
    const dx = along(a.road, Math.min(1, e + 0.2))[0] - a.px;
    if (left < FLIP * 1.25) a.dir = a.face;
    else if (left > FLIP * 2.5 && Math.abs(dx) > a.w * 0.3) a.dir = Math.sign(dx);
    if (u < 0.75) a.run = near(a.run, 1, dt, 14);
    else a.run = mix((a.last ??= a.run), 0, soft(0.75, 0.98, u));
    a.tilt = near(a.tilt, 0, dt, 9);
    const was = a.ph;
    a.ph += dt * a.rush;
    if (Math.floor(was / Math.PI) !== Math.floor(a.ph / Math.PI)) stepped(a);
  }

  function toggle() {
    if (mode === 'hush') return void (again = !again);
    again = false;
    if (mode === 'day') {
      mode = 'night';
      nights++;
      [caught, up, beam, bank] = [0, 0, 0, 0];
      for (const a of cast) (a.luck = 0), seat(a);
      if (star) for (const a of [star, ...star.riders]) a.lag *= 0.15; // 主角先动起来
      Object.assign(cam, { p: shot.home[0], q: shot.home[1], vp: 0, vq: 0, mid: shot.home });
      const big = sheet.off?.[0] === 'switch/industrial'; // 一排大灯，一盏接一盏断电
      for (let i = 0; i < (big ? 3 : 1); i++) kit.sound.shot(sheet.off, { wait: i * 0.17, rate: 1 - i * 0.07, gain: (big ? 0.62 : 0.8) - i * 0.07, pan: big ? (i - 1) * 0.3 : 0 });
      kit.sound.shot(sheet.torch, { wait: 1.25, gain: 0.4 });
      kit.sound.bed('hush', 0.4);
      kit.sound.scene(1);
    } else {
      mode = 'hush';
      taken = !!spec.prank;
      back = 0;
      for (const a of cast) {
        a.yaw = a.act === 'spin' ? Math.atan2(Math.sin(a.yaw), Math.cos(a.yaw)) : a.yaw; // 转了好多圈的，就近转回来
        const d = Math.hypot(a.fx - a.px, a.fy - a.py);
        a.T = a.roams && a.away ? (kit.calm ? 0.4 : Math.min(1.9, 0.5 + (d / a.high) * 0.14 + rnd(0, 0.3))) : 0;
        Object.assign(a, { rush: rnd(20, 27), land: 9, last: null });
        if (a.T) {
          const line = road(a);
          a.road = { line, len: line.reduce((l, p, i) => [...l, i ? l[i - 1] + Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) : 0], []) };
        }
        back = Math.max(back, a.T, a.amt > 0 ? 0.75 : 0);
      }
      if (swarm) back = 1.1;
      kit.sound.shot(sheet.on, { gain: 0.8 });
      kit.sound.bed('hush', 0);
      kit.sound.scene(0);
    }
    since = 0;
    if (mode === 'night') letGo(true);
    label();
  }
  const label = () => {
    const dark = mode === 'night';
    kit.tone(dark ? false : undefined);
    kit.main(kit.t(dark ? 'on' : 'off'), toggle);
    kit.hint(kit.t(dark ? 'night' : nights ? 'after' : 'start'), dark ? 5 : 0);
  };

  /* ── 没人拿手电筒的时候，它自己巡视 ── */
  const [PACE, REST, STAY] = [kit.calm ? 2.2 : 3.2, 2.4, 5.5]; // 一秒扫过几个光的半径；照过的人，让他在黑里动几秒再照；窗口外还有人的，镜头一站停几秒
  const huge = (a) => Math.max(...a.span) > torch.r * 2; // 一个光圈照不全的
  /** 照一个人照哪：脸长在部件上的，照那张脸 */
  const mark = (a) => spot(a.eyes.length ? a : a.riders.find((c) => c.eyes.length) || a);
  /** 他被照了几秒，身上的部件也算 */
  const shown = (a) => Math.max(a.bask, ...a.riders.map((c) => c.bask));
  /** 光落在 (x, y) 会照到谁 */
  const touched = (a, x, y, m = 1) => [a, ...a.riders].some((c) => reached(c, m, x, y));
  const under = (x, y, m = 1) => roots.filter((a) => a.act !== 'still' && touched(a, x, y, m));
  /** 光过去要几秒 */
  const trip = (x, y) => Math.hypot(x - pilot.x, y - pilot.y) / torch.r / PACE;
  /** 从这儿过去停一停，正照着的人还要接着被照多久：超过一秒的部分加起来 */
  const drags = (x, y) => {
    let n = 0;
    for (const a of roots) {
      let t = shown(a);
      if (!t) continue;
      for (let i = 1; i <= 6; i++) if (touched(a, mix(pilot.x, x, i / 6), mix(pilot.y, y, i / 6))) t += trip(x, y) / 6 + (i === 6 ? 0.6 : 0);
      n += Math.max(0, t - 1);
    }
    return n;
  };
  /** 光从这儿过去照到他的时候，他还没歇够，或者还没让人看见他在黑里动 */
  const tired = (a) => since + trip(...mark(a)) < Math.max(a.shone + REST, wakes(a) + 1);
  /** 光心别离窗口边、画边太近，光圈才大半露在外面：把 (x, y) 挪到离边至少 m 个光圈半径。[l, t, r, b] 是窗口里看得到的那块画 */
  const indoors = (x, y, m, [l, t, r, b]) => {
    const R = torch.r * m;
    return [clamp(x, Math.max(0, l) + R, Math.min(pic.w, r) - R), clamp(y, Math.max(0, t) + R, Math.min(pic.h, b) - R)];
  };
  /** 这一刻窗口里看得到画里的哪一块。sight 是镜头停稳以后的 */
  const seen = () => [-cam.x, -cam.y, kit.W - cam.x, shot.tall - cam.y].map((v) => v / cam.s);
  /** 镜头正往 (x, y) 摇，光只能贴着窗口边跟过去，走得和镜头一样慢。左右摇就上下让一让，上下摇就左右让一让，挑一条道：路上的人扫过一眼就好，谁都别照太久 */
  function lane(x, y, m) {
    const [from, to, now] = [seen(), sight(), soft(0, 1, cam.t)];
    const flat = Math.abs(to[0] - from[0]) > Math.abs(to[1] - from[1]);
    let [best, at] = [-1e9, null];
    for (let i = -6; i <= 6; i++) {
      const [u, v] = flat ? [x, y + i * 0.6 * torch.r] : [x + i * 0.6 * torch.r, y];
      const lits = new Map(roots.map((a) => [a, shown(a)]));
      for (let k = 0; k <= 12; k++) {
        const f = (soft(0, 1, mix(cam.t, 1, k / 12)) - now) / (1 - now); // 镜头起步、收住都慢
        for (const a of under(...indoors(u, v, m, from.map((c, j) => mix(c, to[j], f))))) lits.set(a, lits.get(a) + (cam.T * (1 - cam.t)) / 12);
      }
      let score = -Math.abs(i) * 0.1;
      for (const [a, t] of lits) if (a.lives && a !== pilot.next) score += Math.min(t, 1) * 0.5 - Math.max(0, t - 1) * 2;
      if (score > best) [best, at] = [score, [u, v]];
    }
    return at;
  }
  /** 他旁边的暗处：光的边差一点挨着他，又谁都没照到，光圈尽量整个露着、别照着天、顺路去 next。没有暗处就不返回；有人正照着的话，躲开他就行 */
  function beside(a, next) {
    const [[x, y], [g, h], R, box, room] = [mark(a), mark(next), torch.r, bulk(a.root), sight()];
    const held = roots.filter(shown);
    const [edge, pull] = pilot.n ? [0.4, 0.5] : [0.55, 1]; // 刚关灯那一站，离主角近些；离窗口边远些，手抖过去光圈也不会被切掉一大块
    let [best, at, dark] = [-1e9, null, false];
    for (let i = 0; i < 96; i++) {
      const [turn, far] = [((i % 16) / 16) * TAU, [1.3, 1.65, 2, 2.4, 3.2, 4.2][i >> 4] * R];
      const [u, v] = indoors(x + Math.cos(turn) * far, y + Math.sin(turn) * far, edge, room);
      const [p, q] = indoors(u, v, 0.8, room);
      const hit = under(u, v, 1.2);
      const on = u > box[0] && u < box[2] && v > box[1] && v < box[3]; // 大块头：光离脸远了，还是照在他身上
      const lits = hit.reduce((n, b) => n + (b.lives ? 20 : 1), on ? 2 : 0) + drags(u, v) * 4;
      const score = -lits - (Math.hypot(u - p, v - q) * 3 + Math.abs(v - (box[1] + box[3]) / 2) * 0.6 + Math.hypot(u - x, v - y) * pull + (Math.hypot(u - pilot.x, v - pilot.y) + Math.hypot(u - g, v - h)) * 0.2) / R - (v < (spec.horizon ?? 0) ? 1.5 : 0);
      if (score > best) [best, at, dark] = [score, [u, v], !hit.some((b) => b.lives && (!held.length || held.includes(b)))];
    }
    return dark || !pilot.n ? at : null;
  }
  /** 下一个照谁：在黑里动了一会儿的、还没怎么照过的、离得近的先来。只在窗口里挑；away 是到窗口外找个主要角色 */
  function other(away) {
    const P = pilot;
    let [best, who] = [-1e9, null];
    for (const a of !away ? roots : kit.calm ? [] : leads) {
      if (a.act === 'still' || a === P.who || !!away !== aside(a)) continue;
      const [x, y] = mark(a);
      const d = Math.hypot(x - P.x, y - P.y) / torch.r;
      const crowd = a.kid ? kids.filter((b) => Math.hypot(b.px - a.px, b.py - a.py) < torch.r * 0.7).length : 0;
      const first = a !== star ? 0 : P.n === 1 ? -3 : P.n === 2 && !a.times ? 12 : 0; // 第二个就去照主角：第一个留着让他先动起来
      const fresh = first + (a.lives ? 2.5 : 0) + (a.fame < 0.04 ? -3 : a.fame * 1.5) + Math.min(1.5, crowd * 0.35) + (a.off ? 1 : 0) - a.times * 1.1 - (shown(a) ? 12 : tired(a) ? 9 : 0);
      const v = fresh - under(x, y).filter((b) => b !== a && tired(b)).length * 1.5 - drags(x, y) * 4 - Math.abs(d - 2.4) * 0.4 + rnd(0, 0.6);
      if (v > best) [best, who] = [v, a];
    }
    return who;
  }
  /** 去照 a；dark 就先停在他旁边的暗处等一等，再去照 next。人不在窗口里，镜头就摇过去 */
  const visit = (a, dark, next = a) => {
    if (dark && aside(a)) turnTo(a);
    const at = dark ? beside(a, next) : null;
    if (!at && aside(next)) turnTo(next);
    Object.assign(pilot, { who: at ? a : next, at, next, lane: null, wait: 0, hold: 0, n: pilot.n + 1 });
  };
  /** 这一处待够了没有 */
  function done() {
    const P = pilot;
    if (since < 2.4 || P.hold < 0.4) return false; // 镜头还在凑近，光圈比停稳以后大，照着谁不算
    const lit = Math.max(0, ...roots.filter((a) => a.lives).map(shown));
    if (P.stay > 1 && P.hold * PACE > (lit > 1 ? 3.2 : 13)) return true; // 走了这么远还照不到，不等了。要是一直照着别人，就更早走开
    if (!P.at) return huge(P.who) ? P.wait > 0 || shown(P.who) > 0.8 : shown(P.who) > 0.35; // 照不全的，光只从脸上掠过
    if (P.wait > 0.5 && lit > 0.3) return true; // 停稳了还照着人：他走进光里了
    if (P.n === 1) return P.wait > (huge(P.who) ? 2.7 : 1.4); // 刚关灯：先看主角在黑里动一会儿
    return P.wait > 1 || (P.wait > 0 && !lit && !tired(P.next));
  }
  /** 画里就他一个，还是个大块头：光在他身上几处（脸、肩上的鹦鹉、抬着的手）之间来回走，照着这一处，别处接着动。躲到角落里等，就只照着袖子和墙了 */
  function places() {
    const [a, ...more] = roots.filter((b) => b.lives);
    if (!a || more.length || a.roams || !huge(a)) return null;
    const o = [];
    const all = [...a.riders.filter((b) => b.act !== 'still' && !b.lamp), a].map((b) => [(b.eyes.length ? 1e9 : b === a ? 0 : 1) * b.w * b.h, b]).sort((p, q) => q[0] - p[0]); // prettier-ignore
    for (const [, b] of all) if (o.every((c) => Math.hypot(spot(b)[0] - spot(c)[0], spot(b)[1] - spot(c)[1]) > torch.r * 1.3)) o.push(b);
    return o.length > 1 ? o.slice(0, 5) : null;
  }
  function steer(dt) {
    const P = pilot;
    P.hold += dt;
    if (cam.t >= 1) P.stay += dt;
    const room = seen();
    if (swarm) {
      const main = swarm.spots[0];
      if (!P.who || P.wait > (P.who !== main ? 1.2 : P.n > 1 ? 3 : STAY)) {
        // 多半时间照着画的主体，隔几秒到旁边看一眼就回来：离得不太远、还没照过的，光圈得整个装得进窗口
        const v = (a) => {
          const [x, y] = indoors(a.x, a.y, 0.75, room);
          const far = Math.hypot(x - main.x, y - main.y) / torch.r;
          return far < 1.3 || Math.hypot(x - a.x, y - a.y) > torch.r ? -99 : -Math.abs(far - 2.4) - a.shone * 9 + rnd(0, 1);
        };
        const [best, spot] = swarm.spots.map((a) => [v(a), a]).reduce((a, b) => (b[0] > a[0] ? b : a));
        Object.assign(P, { who: P.who === main && best > -99 ? spot : main, wait: 0, n: P.n + 1 });
        P.who.shone++;
      }
    } else if (P.tour) {
      if (!P.who || P.wait > 1.7) {
        Object.assign(P, { who: P.tour[(P.tour.indexOf(P.who) + 1 + !P.n) % P.tour.length], at: null, lane: null, wait: 0, hold: 0, n: P.n + 1 }); // 第一站先不照脸，让人看见他在黑里动
        if (aside(P.who)) turnTo(P.who);
      }
    } else if (!P.who || done()) {
      const rested = P.at && P.n > 1 && !shown(P.next); // 歇够了，照原先想好的去
      let next = rested ? P.next : other();
      if (!rested && (!(next?.lives || P.who?.lives) || P.stay > STAY || (P.stay > 2 && next && shown(next)))) next = other(true) || next; // 这一站没人、看够了，或者都正照着：摇到下一站
      next ||= P.who;
      if (!next) return;
      if (P.at || !P.who) visit(next);
      else if (aside(next) || drags(...mark(next)) > 0.25) visit(P.who, true, next); // 这就过去，正照着的人要被照太久：先挪到这边的暗处歇一歇
      else visit(next, tired(next));
    }
    if (!P.who) return;
    const goal = swarm ? [P.who.x, P.who.y] : P.tour ? spot(P.who) : P.at || mark(P.who);
    const m = swarm || P.tour ? 0.8 : 0.4 + 0.7 * Math.min(1, cam.T - 1) * (1 - soft(0.6, 1, cam.t)); // 镜头在摇，光就更靠里：人先整个进了窗口，再照到他。只挪一点点的，人本来就在窗口里
    let [x, y] = indoors(...goal, m, room);
    const here = cam.t >= 1 || Math.hypot(goal[0] - x, goal[1] - y) < torch.r * 0.6; // 不是停在窗口边上等镜头摇过去
    if (!here && !swarm) [x, y] = indoors(...(P.lane ||= lane(...goal, m)), m, room);
    // 手会抖；慢慢扫过去，快到了收住。有人被照得久了就快点挪开
    const [gx, gy] = [x + Math.sin(kit.time * 1.3) * torch.r * 0.16 - P.x, y + Math.cos(kit.time * 1.1) * torch.r * 0.14 - P.y];
    const d = Math.hypot(gx, gy) || 1;
    if (since > 1.25 && here && d < torch.r * (P.at ? 0.25 : 0.5)) P.wait += dt;
    const pace = !P.tour && roots.some((a) => shown(a) > (huge(a) ? 0.2 : 0.6)) ? 1.6 : 1;
    const v = Math.min(torch.r * PACE * pace, !P.at && !swarm && !P.tour && huge(P.who) ? 1e9 : d * (P.at && pace > 1 ? 4 : 2.4)) / d;
    P.vx = near(P.vx, gx * v, dt, 7);
    P.vy = near(P.vy, gy * v, dt, 7);
    P.x += P.vx * dt;
    P.y += P.vy * dt;
  }
  /** 手电自己巡视。刚关灯就从主角旁边开始，不然从手停下的地方接着走 */
  function letGo(fresh) {
    Object.assign(pilot, { on: true, who: null, at: null, wait: 0, hold: 0, stay: 0, n: 0, x: torch.x, y: torch.y, vx: 0, vy: 0 });
    Object.assign(cam, { from: [cam.p, cam.q], to: [cam.p, cam.q], t: 1 });
    Object.assign(hand, { quiet: 0 }, fresh && { x: NaN, y: NaN }); // 刚点完按钮，浏览器会补发一次鼠标在哪，不算动
    if (swarm) {
      for (const p of swarm.spots) p.shone = 0;
      if (fresh) [pilot.x, pilot.y] = focus;
      else if (apart(shot.home) > 0.02) panTo(shot.home); // 人把画挪开了：回到主体
    }
    if (star && fresh) torch.r *= cam.s / shot.s; // 停在哪边，按凑近以后的大小挑
    pilot.tour = swarm ? null : places();
    if (!star || !fresh) return;
    if (pilot.tour) return void ([pilot.x, pilot.y] = indoors(...spot(pilot.tour[1]), 0.55, sight()));
    visit(star, true);
    [pilot.x, pilot.y] = pilot.at;
  }
  /** 人接过手电：镜头从现在的地方接着走，不跳回去 */
  const takeOver = () => {
    if (!pilot.on) return;
    pilot.on = pilot.auto = false;
    [torch.tu, torch.tv] = [torch.u, torch.v];
    cam.mid = [torch.u, torch.v].map((at, i) => {
      const [now, k] = [i ? cam.q : cam.p, at < 0.5 ? clamp((at - 0.1) / 0.4) : clamp((at - 0.5) / 0.4)];
      return at < 0.5 ? clamp(now / Math.max(k, 0.01)) : clamp((now - k) / Math.max(1 - k, 0.01));
    });
  };

  const grip = (at) => {
    takeOver();
    Object.assign(hand, { x: at.px, y: at.py, quiet: 0 });
  };
  const point = (at) => ([torch.tu, torch.tv] = [at.px / kit.W, (at.py - (kit.touch && at.down ? 64 * kit.dpr : 0)) / kit.H]);

  /* ── 声音 ── */
  const V = kit.sound.voices;
  const { tone, hiss } = kit.sound;
  Object.assign(V, {
    /** 憋着的笑 */
    giggle(c, o, t, { f = 900, gain = 0.02, pan = 0, n = 4 }) {
      for (let i = 0; i < n; i++) {
        const at = t + i * 0.105;
        tone(c, o, at, { f: f * (1 + 0.12 * Math.sin(i * 2.1)), to: f * 0.78, dur: 0.055, gain: gain * (1 - i / (n + 1.5)), pan, bend: 0.06, type: 'triangle', attack: 0.012 });
        hiss(c, o, at, { from: f * 3.1, dur: 0.05, gain: gain * 0.55, q: 2.4, attack: 0.01, pan });
      }
    },
  });
  /** 夜里的屋子：很低的嗡嗡声，一点空气流动的声音（手机喇叭放不出嗡嗡声，全靠它才不是一片死寂）。虫鸣、流水这些在声音表里 */
  kit.sound.beds.hush = (c, out) => {
    const [air, band, faint] = [c.createBufferSource(), c.createBiquadFilter(), c.createGain()];
    air.buffer = kit.sound.noise(c);
    air.loop = true;
    band.type = 'bandpass';
    band.frequency.value = 480;
    band.Q.value = 0.5;
    faint.gain.value = 0.28;
    air.connect(band).connect(faint).connect(out);
    air.start();
    const hum = c.createGain();
    hum.gain.value = 0.045;
    hum.connect(out);
    for (const [f, g] of [[55, 1], [110.4, 0.35], [164.6, 0.14]]) {
      const [s, a] = [c.createOscillator(), c.createGain()];
      s.frequency.value = f;
      a.gain.value = g;
      s.connect(a).connect(hum);
      s.start();
    } // prettier-ignore
  };
  const sheet = kit.spec.sounds;
  kit.sound.room(spec.moon === 'sky' ? 0.1 : 0.3); // 屋外没什么回声
  const pan = (x) => clamp(((x * cam.s + cam.x) / kit.W) * 2 - 1, -1, 1) * 0.8;
  const tallness = (a) => a.high / Math.sqrt(pic.w * pic.h); // 高的人脚步声低
  const far = (x, y) => clamp(1.25 - Math.hypot(x - torch.x, y - torch.y) / (torch.r * 6), 0.25, 1); // 离得远的声音小
  let last = -9; // 上一声近处的脚步
  let quietTill = 0;
  /** 真脚步一秒几十声会糊成一片：近处的隔开放，挤在中间的放得又轻又闷，听着是远处一群人 */
  const tread = (f, gain, x) => {
    if (kit.time < quietTill) return;
    quietTill = kit.time + 0.03;
    const near = kit.time - last > (mode === 'hush' ? 0.075 : 0.15);
    if (near) last = kit.time;
    kit.sound.shot(sheet.step, { rate: clamp((f / 280) ** 0.35, 0.8, 1.25), gain: gain * (near ? 0.75 : 0.26), pan: pan(x), low: near ? 7000 : 2000 });
  };
  function stepped(a) {
    if (a.act === 'ride') return;
    const hop = a.act === 'hop';
    tread(hop ? clamp(8 / tallness(a), 90, 420) : clamp(24 / tallness(a), 140, 460), (hop ? 0.28 : mode === 'hush' ? 0.42 : 0.32) * far(a.px, a.py), a.px);
  }
  let landed = 0; // 上一个人几秒时到的家
  function thud(a) {
    // 全班几乎同时到家：挨得越紧，每一声越轻，加起来才不会炸
    tread(170 + a.lag * 60, 0.45 * clamp(Math.abs(kit.time - landed) / 0.06, 0.35, 1), a.px);
    landed = kit.time;
  }
  /* 声音用自己的随机数：声音表怎么写，画里的人走的路都一样 */
  const ear = (a, b) => a + (b - a) * kit.sound.dice();
  const due = { giggle: 3.2, voice: 2.6, said: 0 };
  function murmur() {
    if (mode !== 'night') return void Object.assign(due, { giggle: 3.2, voice: 2.6, said: 0 });
    if (swarm && since > due.voice) {
      due.voice = since + ear(0.25, 1.1);
      kit.sound.play('bell', { f: [523, 587, 659, 784, 880, 1047, 1175, 1319][Math.floor(ear(0, 8))] * 2, gain: 0.085 * swarm.wake, dur: 1.6, pan: ear(-0.7, 0.7) });
    }
    const out = kids.filter((k) => k.out && !k.still && k.voice !== false);
    if (out.length && since > due.giggle) {
      const k = out[Math.floor(ear(0, out.length))];
      due.giggle = since + ear(1.6, 3.6);
      if (k.voice) due.giggle += kit.sound.shot(k.voice, { gain: 0.6 * far(k.px, k.py), pan: pan(k.px) });
      else kit.sound.play('giggle', { f: ear(760, 1150), n: 3 + Math.floor(ear(0, 3)), gain: 0.26 * far(k.px, k.py), pan: pan(k.px) });
    }
    if (since > due.voice) {
      // 有声音的轮流来，被照住的不出声；都叫过一遍，歇久一点再从头来
      const able = cast.filter((a) => a.voice && !a.kid && !a.still && (a.act === 'sleep' || a.away || a.amt > 0));
      const list = able.filter((a) => !a.hum);
      due.voice = since + (list.length > 1 ? ear(1.1, 2.2) : ear(3, 5.5));
      if (!list.length) return void cast.forEach((a) => (a.hum = false));
      const a = list[Math.floor(ear(0, list.length))];
      a.hum = true;
      const [x, y] = spot(a);
      const long = kit.sound.shot(a.voice, { gain: Math.max(0.55, far(x, y)), pan: pan(x) });
      due.voice += 0.7 * long;
      due.said = since + long;
    }
    kit.sound.scene(since < due.said ? 0.45 : 1); // 有谁出声，雨声浪声让一让，不然小狗叫会被盖住
  }

  /* ── 姿势：原图上的一点，现在在哪 ── */
  /** 沿着脊柱弯：angle(0..1) 是脊柱上各处转了多少 */
  function bend(a, x, y, angle) {
    const { p, len, all } = a.spine;
    // 离脊柱最近的点
    let [best, s, ox, oy] = [1e18, 0, 0, 0];
    for (let i = 1; i < p.length; i++) {
      const [ax, ay] = p[i - 1];
      const [ux, uy] = [p[i][0] - ax, p[i][1] - ay];
      const l = len[i] - len[i - 1];
      const t = clamp(((x - ax) * ux + (y - ay) * uy) / (l * l));
      const [qx, qy] = [x - ax - ux * t, y - ay - uy * t];
      const d = qx * qx + qy * qy;
      if (d < best) [best, s, ox, oy] = [d, len[i - 1] + l * t, qx, qy];
    }
    // 从起点一小段一小段转着走到那里
    let [X, Y] = p[0];
    const n = 10;
    for (let i = 1; i < p.length && len[i - 1] < s; i++) {
      const l = len[i] - len[i - 1];
      const end = Math.min(1, (s - len[i - 1]) / l);
      const [ux, uy] = [((p[i][0] - p[i - 1][0]) * end) / n, ((p[i][1] - p[i - 1][1]) * end) / n];
      for (let j = 0; j < n; j++) {
        const t = angle((len[i - 1] + ((j + 0.5) / n) * l * end) / all);
        const [c, d] = [Math.cos(t), Math.sin(t)];
        X += ux * c - uy * d;
        Y += ux * d + uy * c;
      }
    }
    const t = angle(s / all);
    const [c, d] = [Math.cos(t), Math.sin(t)];
    return [X + ox * c - oy * d, Y + ox * d + oy * c];
  }
  const MOVES = {
    lift(a, x, y) {
      const top = (((a.by ?? 22) * Math.PI) / 180) * a.up;
      const drift = Math.sin(a.t * 0.62) * 0.12 * a.amt;
      return bend(a, x, y, (s) => top * (a.tilt + drift) * s);
    },
    chew(a, x, y) {
      const top = ((a.by ?? 14) * Math.PI) / 180;
      return a.up ? bend(a, x, y, (s) => -top * a.up * a.tilt * s) : [x, y + top * a.tilt * a.h * 0.7]; // 正脸的下巴往下掉
    },
    breathe(a, x, y) {
      const h = Math.max(1, a.y + a.h - y); // 底边不动，被画边切掉的人也不露断口
      const deep = Math.sin(a.t * 1.25) * a.amt * (a.by ?? 1);
      return [x + deep * h * 0.004, y - h * (0.5 + 0.5 * Math.sin(a.t * 1.25)) * 0.022 * a.amt * (a.by ?? 1)];
    },
    sway(a, x, y) {
      const top = (((a.by ?? 9) * Math.PI) / 180) * a.amt;
      return bend(a, x, y, (s) => top * s * Math.sin(a.t * 1.7 - s * 1.3));
    },
    turn(a, x, y) {
      // 假装头是个圆球：转起来中间挪得多，边上不动
      const flip = Math.abs(a.by ?? 30) >= 90;
      const neck = a.h > a.w * 1.35 && !flip ? a.y + a.h * 0.5 : 1e9;
      const high = neck < 1e9 ? a.h * 0.5 : a.h;
      const [cx, cy] = [a.x + a.w / 2, a.y + high / 2];
      const [u, v] = [((x - cx) / a.w) * 2, ((y - cy) / high) * 2];
      const z = Math.sqrt(Math.max(0, 1 - u * u - v * v * 0.7)) * soft(neck + a.h * 0.12, neck - a.h * 0.12, y);
      if (flip) return [cx + (x - cx) * Math.cos(a.yaw) + z * Math.sin(a.yaw) * a.w * 0.2, y];
      return [x + z * Math.sin(a.yaw) * a.w * 0.3, y + z * Math.sin(a.t * 0.8) * a.h * 0.02 * a.amt];
    },
    spin(a, x, y) {
      const [cx, cy] = a.from?.[0] || [a.x + a.w / 2, a.y + a.h / 2];
      return turn(x, y, cx, cy, a.yaw);
    },
    float(a, x, y) {
      const top = Math.min(a.by ?? a.h * 0.3, Math.max(a.y / 1.22, a.h * 0.08)); // 最高也不出画
      const [cx, cy] = [a.x + a.w / 2, a.y + a.h / 2];
      const p = turn(x, y, cx, cy, Math.sin(a.t * 0.7) * 0.07 * a.amt);
      return [p[0] + Math.sin(a.t * 0.5) * a.w * 0.05 * a.amt, p[1] - (top + Math.sin(a.t * 1.1) * top * 0.22) * a.amt];
    },
    shake(a, x, y) {
      const burst = Math.max(0, Math.sin(a.t * 0.9 + a.lag * 6)) ** 6 * a.amt;
      return turn(x, y, a.fx, a.fy, Math.sin(a.t * 34) * 0.05 * burst);
    },
    sleep(a, x, y) {
      const f = 1 + Math.sin(a.t * 1.5) * 0.014 * a.amt;
      return [x, a.fy + (y - a.fy) * f];
    },
    fly(a, x, y) {
      const u = (x - a.x - a.w / 2) / a.w;
      const flap = a.by ?? clamp((a.w / a.h - 0.9) / 0.5); // 横着宽的才有翅膀；圆的、竖的（萤火虫、蜡烛）平着飞
      return [x, y - Math.sin(a.ph) * Math.abs(u) ** 1.3 * a.h * 0.7 * a.run * flap];
    },
    swim(a, x, y) {
      const u = ((x - a.x) / a.w) * a.face;
      return [x, y + Math.sin(a.ph + u * 5) * (1 - clamp(u)) * a.h * 0.12 * a.run];
    },
  };
  const turn = (x, y, cx, cy, t) => {
    const [c, s, u, v] = [Math.cos(t), Math.sin(t), x - cx, y - cy];
    return [cx + u * c - v * s, cy + u * s + v * c];
  };
  // 分得清的腿：画里斜着多少、多长、摆多大（长腿少摆一点），一步多远
  for (const a of cast) {
    if (a.act !== 'walk') a.legs = undefined;
    for (const l of a.legs || []) {
      const [dx, dy] = [l.foot[0] - l.hip[0], l.foot[1] - l.hip[1]];
      Object.assign(l, { tilt: Math.atan2(dx, dy), long: Math.hypot(dx, dy), tall: dy });
      l.swing = 0.42 * Math.min(1, (a.h * 0.32) / l.long);
    }
    if (!a.legs) continue;
    a.step = 2 * Math.max(...a.legs.map((l) => l.long * Math.sin(l.swing)));
    // 正面站着的，两条腿各在一边：原地一抬一落地走，不左右摆，不然两条腿会交叉
    const apart = a.legs.length === 2 ? Math.abs(a.legs[0].hip[0] - a.legs[1].hip[0]) : 0;
    a.plain = a.legs.length === 2 && spec.cast[a.i].face === undefined && apart > 0.38 * Math.abs(a.legs[0].foot[0] - a.legs[1].foot[0]);
    if (a.plain) for (const l of a.legs) l.swing = Math.min(l.swing, Math.asin(clamp((apart * 0.2) / l.long)));
  }
  /** 迈步：每条腿绕着胯摆，往前迈的那条抬一点，踩着地的那条撑着身子。返回身子该抬多高 */
  function stride(a) {
    let top = -1e9;
    a.legs.forEach((l, k) => {
      const ph = a.ph + (k % 2) * Math.PI;
      const to = mix(l.tilt, l.tilt * (a.plain ? 1 : 0.25) + Math.sin(ph) * l.swing * a.face, a.run); // 画里迈得再开，走起来也收到身子底下摆
      l.turn = l.tilt - to;
      l.up = Math.max(0, Math.cos(ph)) * l.long * (a.plain ? 0.22 : 0.16) * a.run;
      top = Math.max(top, l.long * Math.cos(to) - l.tall - l.up);
    });
    return top;
  }
  /** 腿上的一点现在在哪 */
  const kick = (l, x, y) => {
    const t = clamp((y - l.hip[1]) / l.tall);
    const p = turn(x, y, ...l.hip, l.turn * soft(0, 0.4, t));
    return [p[0], p[1] - l.up * t];
  };
  /** 整个人：站在哪、朝哪、起伏 */
  function stand(a) {
    const r = a.run;
    const hop = a.act === 'hop';
    const ride = a.act === 'ride'; // 开着走的贴着地滑，只有一点点颠
    const s = Math.sin(a.ph);
    // 没有分开的腿就一颠一颠、左右晃着走，像纸片人
    const lift = (a.leap ? Math.sin(a.leap * Math.PI) * a.high * 0.25 : a.legs ? stride(a) : Math.abs(s) * a.high * (hop ? 0.2 : ride ? 0.006 : a.kid ? 0.022 : 0.045) * r) + (a.air ? 0 : Math.sin(clamp(a.spun / FLIP) * Math.PI) * a.high * 0.03); // 转身时轻轻一跳
    const squash = hop && !a.leap ? 1 + (Math.abs(s) - 0.45) * 0.16 * r : 1;
    const wob = a.wob > 0.02 ? Math.sin(kit.time * 46) * 0.04 * a.wob : 0;
    const lean = a.air ? a.tilt : hop ? s * 0.05 * r : a.plain ? s * 0.045 * r : a.legs ? 0.05 * r * (mode === 'hush' ? 2 : 1) : s * (ride ? 0.006 : 0.1) * r;
    return { x: a.px, y: a.py - lift, z: size(a, a.py), flip: a.sx, tall: squash, turn: (lean + wob) * Math.sign(a.sx) * a.face };
  }
  /** 原图上的 (x, y) 现在在哪。leg 是第几条腿上的点 */
  function pose(a, x, y, leg) {
    if (a.roams) {
      if (a.air) [x, y] = MOVES[a.act](a, x, y);
      else if (leg !== undefined) [x, y] = kick(a.legs[leg], x, y);
      const b = a.b;
      const [u, v] = [(x - a.fx) * b.flip * b.z, (y - a.fy) * b.tall * b.z];
      const [c, s] = [Math.cos(b.turn), Math.sin(b.turn)];
      return [b.x + u * c - v * s, b.y + u * s + v * c];
    }
    if (a.amt || a.tilt || a.yaw) [x, y] = MOVES[a.act]?.(a, x, y) || [x, y];
    if (a.on === undefined) return [x, y];
    if (a.mirror === undefined) return pose(cast[a.on], x, y);
    // 倒影：照着主人翻过去，水面上晃一晃
    const [X, Y] = pose(cast[a.on], x, 2 * a.mirror - y);
    return [X + Math.sin(Y * 0.09 + kit.time * 2.6) * a.w * 0.012, 2 * a.mirror - Y];
  }

  /* ── 贴图 ── */
  const first = await kit.first();
  let wide = first; // 凑近看用的大图
  let own; // 每个像素归谁：r 编号，g 是不是影子
  let cover, atlas, plate;
  let solid = () => false;
  const closer = Math.max(1, ...roots.map((a) => (a.free ? size(a, a.zone[3]) : 1))); // 有人会走到跟前，长到几倍大
  const need = () => Math.min(shot.s * closer, Math.sqrt((kit.low ? 4e6 : 12e6) / (pic.w * pic.h)), kit.maxTex / Math.max(pic.w, pic.h));
  const flags = kit.tex(256, 1, { format: 'rg8', filter: 'nearest' }); // 每个演员：在不在原位、前后排第几
  const VIEW = `uniform vec3 uCam; uniform vec2 uRes; vec4 onto(vec2 p){ vec2 q=(p*uCam.x+uCam.yz)/uRes; return vec4(q.x*2.-1.,1.-q.y*2.,0.,1.); }\n`;
  const CORNER = `vec2 corner(){ return vec2(gl_VertexID&1,gl_VertexID>>1); }\n`;
  if (need() > first.w / pic.w + 0.02) wide = await kit.sheet(0, need(), { filter: 'mip' });
  if (cast.length) {
    kit.say(kit.t('busy'));
    const ids = codimgIds((await kit.open('mine')).art, 2);
    const map = new Uint8Array(ids.W * ids.H * 2);
    const table = (await kit.open('mine')).art.regions.map((r) => r.c);
    for (let i = 0; i < ids.id.length; i++) if (ids.id[i] >= 0) [map[i * 2], map[i * 2 + 1]] = table[ids.id[i]];
    own = kit.tex(ids.W, ids.H, { format: 'rg8', filter: 'nearest', data: map });
    kit.shut('mine');
    const k = Math.min(wide.w / pic.w, Math.sqrt((kit.low ? 3e6 : 9e6) / (spec.sheet[0] * spec.sheet[1])), kit.maxTex / Math.max(...spec.sheet));
    [cover, plate] = await Promise.all([kit.sheet('cover', k), kit.sheet('plate', Math.min(wide.w / pic.w, kit.maxTex / 2048))]);
    const shape = codimgIds((await kit.open('cover')).art, 1); // 剪影在内存里也留一份小的，判断谁挡着谁
    solid = (x, y) => x >= 0 && y >= 0 && x < shape.W && y < shape.H && shape.id[(y | 0) * shape.W + (x | 0)] >= 0;
    kit.shut('cover');
    kit.shut('plate');
    // 底座：剪影最下面三成有多宽就多宽，前后按宽的三成算
    bases = roots.filter((a) => a.act === 'still').map((a) => {
      let [l, r] = [a.w, 0];
      for (let y = Math.floor(a.h * 0.7); y < a.h; y++) for (let x = 0; x < a.w; x++) if (solid(a.cell[0] + x, a.cell[1] + y)) (l = Math.min(l, x)), (r = Math.max(r, x));
      return [a.x + l, a.x + r, Math.min(Math.max(0, r - l) * 0.3, a.h * 0.4), a];
    }); // prettier-ignore
    // 剪影图集：颜色从原画取。边上那一圈像素掺着背景，改用里面一点的颜色
    atlas = kit.target(cover.w, cover.h, { filter: 'mip' });
    atlas.bind();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.BLEND);
    const cutter = kit.prog(
      CORNER + `uniform vec4 uCell; uniform vec2 uHome,uSheet; out vec2 u,p; void main(){ vec2 c=corner(); vec2 q=uCell.xy+c*uCell.zw; p=uHome+c*uCell.zw; u=q/uSheet; gl_Position=vec4(u*2.-1.,0.,1.); }`,
      `in vec2 u,p; out vec4 o; uniform sampler2D uCover,uPic; uniform vec4 uCell; uniform vec2 uSize,uSheet; uniform float uSoft; void main(){
        // 影子：边往里化开，跟着人走的时候不像一块剪下来的布
        if(uSoft>0.){ float n=0.; for(int i=0;i<48;i++){ float t=float(i)*2.39996; vec2 q=u*uSheet+vec2(cos(t),sin(t))*sqrt((float(i)+.5)/48.)*uSoft, k=step(uCell.xy,q)*step(q,uCell.xy+uCell.zw); n+=texture(uCover,q/uSheet).a*k.x*k.y; } o=vec4(0.,0.,0.,smoothstep(.3,.95,n/48.)); return; }
        vec2 t=1./vec2(textureSize(uCover,0)); float a=texture(uCover,u).a; vec2 at=vec2(0.); float best=a;
        for(int i=0;i<16;i++){ float r=i<8?1.:2.; vec2 d=vec2(cos(float(i)*.7854),sin(float(i)*.7854))*r; float b=texture(uCover,u+d*t).a-r*.01; if(b>best+.02){best=b;at=d;} }
        vec2 k=uSize/vec2(textureSize(uPic,0)); vec2 s=vec2(textureSize(uCover,0)); o=vec4(texture(uPic,(p+at*t*s*0.+at*k)/uSize).rgb*a,a); }`,
    );
    const stamp = (cell, [x, y, w, h], soft = 0) => {
      cutter.set({ uSoft: soft, uCover: cover, uPic: wide, uSize: [pic.w, pic.h], uSheet: spec.sheet, uCell: [cell[0] - 1, cell[1] - 1, w + 2, h + 2], uHome: [x - 1, y - 1] });
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    gl.bindVertexArray(null);
    for (const a of cast) {
      stamp(a.cell, a.home);
      if (a.shade) stamp(a.shade.cell, a.shade.home, a.shade.soft);
    }
    // 被部件压住的身子：补好的那几块贴在剪影里面
    const inlay = kit.prog(
      CORNER + `uniform vec4 uCell,uTo; uniform vec2 uSheet,uFrom; out vec2 u; void main(){ vec2 c=corner(); u=(uCell.xy+c*uCell.zw)/uFrom; gl_Position=vec4((uTo.xy+c*uTo.zw)/uSheet*2.-1.,0.,1.); }`,
      // 补的时候多描了三个像素的边（见 index.mjs 的 brim），贴的时候收掉两个，边上描出来的亮丝就不会露出来
      `in vec2 u; out vec4 o; uniform sampler2D uPlate; uniform vec2 uFrom; void main(){ vec4 c=texture(uPlate,u); float a=c.a; for(int i=0;i<8;i++){ float t=float(i)*.7854; a=min(a,texture(uPlate,u+vec2(cos(t),sin(t))*2./uFrom).a); } o=vec4(c.rgb*a,a); }`,
    );
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.DST_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    gl.enable(gl.SCISSOR_TEST);
    for (const [u, v, w, h, x, y, on] of spec.plate) {
      if (on === undefined) continue;
      const a = cast[on];
      const k = [atlas.w / spec.sheet[0], atlas.h / spec.sheet[1]];
      gl.scissor(Math.floor((a.cell[0] - 1) * k[0]), Math.floor((a.cell[1] - 1) * k[1]), Math.ceil((a.w + 2) * k[0]), Math.ceil((a.h + 2) * k[1])); // 别画到旁边的格子里
      inlay.set({ uPlate: plate, uCell: [u, v, w, h], uFrom: [plate.w / plate.k, plate.h / plate.k], uTo: [a.cell[0] + x - a.x, a.cell[1] + y - a.y, w, h], uSheet: spec.sheet });
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.disable(gl.SCISSOR_TEST);
    // 倒影是半透明的：和身后的水越像的地方越淡，挪开时才不会带走一块水面
    const thin = kit.prog(
      CORNER + `uniform vec4 uCell,uTo; uniform vec2 uSheet,uFrom,uAt; out vec2 u,p; void main(){ vec2 c=corner(); u=(uCell.xy+c*uCell.zw)/uFrom; p=uAt+c*uCell.zw; gl_Position=vec4((uTo.xy+c*uTo.zw)/uSheet*2.-1.,0.,1.); }`,
      `in vec2 u,p; out vec4 o; uniform sampler2D uPlate,uPic; uniform vec2 uSize; void main(){ vec4 c=texture(uPlate,u); o=vec4(mix(1.,smoothstep(.02,.1,distance(c.rgb,texture(uPic,p/uSize).rgb)),c.a)); }`,
    );
    gl.blendFunc(gl.ZERO, gl.SRC_ALPHA);
    for (const a of cast) {
      if (a.mirror === undefined) continue;
      for (const [u, v, w, h, x, y, on] of spec.plate) {
        // 只取两块重叠的那一截，别画到旁边的格子里
        const [x0, y0] = [Math.max(x, a.x), Math.max(y, a.y)];
        const [w1, h1] = [Math.min(x + w, a.x + a.w) - x0, Math.min(y + h, a.y + a.h) - y0];
        if (on !== undefined || w1 <= 0 || h1 <= 0) continue;
        thin.set({ uPlate: plate, uPic: wide, uSize: [pic.w, pic.h], uAt: [x0, y0], uCell: [u + x0 - x, v + y0 - y, w1, h1], uFrom: [plate.w / plate.k, plate.h / plate.k], uTo: [a.cell[0] + x0 - a.x, a.cell[1] + y0 - a.y, w1, h1], uSheet: spec.sheet });
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }
    gl.disable(gl.BLEND);
    atlas.t.mips();
  }

  const swarm = cast.length ? null : await loose();
  /** 没写演员表：画自己敲成碎片，黑里飘着，照到哪哪就拼回去 */
  async function loose() {
    kit.say(kit.t('busy'));
    const s = await codimgShards.crack(document.getElementById('codimg-art').textContent.trim(), Math.min(3, Math.sqrt((kit.low ? 1.6e6 : 3.4e6) / (pic.w * pic.h))), kit.low ? 5000 : 15000, spec.seed, 4000);
    codimgShards.close();
    kit.shut(0);
    focus = s.focus;
    shot = compose();
    const r = kit.rng(spec.seed + 11);
    const mean = (pic.w * pic.h) / s.n;
    // 小的飘得远，大的只是晃一晃。飘得远的后画，才在上面
    const amp = Float32Array.from(s.area, (a) => (r() < 0.45 ? 0.07 + 0.1 * r() : 0.35 + 0.65 * r()) / (1 + (a / mean) * 0.45)); // 将近一半留在原处附近，画还认得出来
    const order = Uint32Array.from(amp.keys()).sort((a, b) => amp[a] - amp[b]);
    const [box, seed, id] = [new Float32Array(s.n * 4), new Float32Array(s.n * 4), new Uint32Array(s.n)];
    order.forEach((n, i) => {
      box.set(s.box.subarray(n * 4, n * 4 + 4), i * 4);
      seed.set([r(), r(), r(), amp[n]], i * 4);
      id[i] = n;
    });
    const vivid = (n) => Math.max(...s.color.subarray(n * 3, n * 3 + 3)) * (0.55 + 0.45 * (Math.max(...s.color.subarray(n * 3, n * 3 + 3)) - Math.min(...s.color.subarray(n * 3, n * 3 + 3))));
    // 最亮最鲜的小片当萤火虫，一片地方最多一只
    const far = Math.sqrt(pic.w * pic.h) / 14;
    const flies = [];
    for (const [i] of [...order.entries()].filter(([, n]) => amp[n] > 0.4).sort((a, b) => vivid(b[1]) - vivid(a[1]))) {
      const [x, y] = [box[i * 4], box[i * 4 + 1]];
      if (flies.length < 70 && flies.every((f) => Math.hypot(f.x - x, f.y - y) > far)) flies.push({ x, y, s: [...seed.subarray(i * 4, i * 4 + 4)], c: [0, 1, 2].map((c) => s.color[order[i] * 3 + c]) });
    }
    // 手电筒自己逛的时候去的地方：碎片越密的地方越常去。大片空白不去
    const hue = (n) => [0, 1, 2].reduce((t, c) => t * 13 + Math.round(s.color[n * 3 + c] * 12), 0);
    const tally = new Map();
    for (let n = 0; n < s.n; n++) tally.set(hue(n), (tally.get(hue(n)) || 0) + 1);
    const [plain, much] = [...tally].sort((a, b) => b[1] - a[1])[0];
    const every = [...Array(s.n).keys()];
    const drawn = much < s.n * 0.4 ? every : every.filter((n) => hue(n) !== plain);
    const worth = drawn.length < 30 ? every : drawn;
    const spots = [{ x: s.focus[0], y: s.focus[1] }];
    for (let i = 0; i < 400 && spots.length < 14; i++) {
      const n = worth[Math.floor(r() * worth.length)];
      const [x, y] = [s.box[n * 4], s.box[n * 4 + 1]];
      if (spots.every((p) => Math.hypot(p.x - x, p.y - y) > far * 2)) spots.push({ x, y });
    }
    const ids = kit.tex(s.W, s.H, { format: 'r32ui', filter: 'nearest', data: s.id });
    const vao = kit.vao([
      [0, kit.buffer(box), 4, { div: 1 }],
      [1, kit.buffer(seed), 4, { div: 1 }],
      [2, kit.buffer(id), 1, { int: gl.UNSIGNED_INT, div: 1 }],
    ]);
    const ghost = kit.target(8, 8);
    return { n: s.n, ids, vao, flies, spots, ghost, wake: 0 };
  }
  /** 着色器里也是这个算式：一片飘到哪了 */
  const adrift = (x, y, [a, b, , amp]) => {
    const d = Math.hypot(x - torch.x, y - torch.y) / torch.r;
    const go = swarm.wake * mix(1, soft(0.92, 1.9 + a * 0.7, d), beam) * amp;
    const t = kit.time;
    const R = Math.max(pic.w, pic.h) * 0.046;
    return [x + go * R * (Math.sin(t * 0.42 + a * 6.28 + y * 0.004) + 0.5 * Math.sin(t * 0.9 + b * 6.28)), y + go * R * (Math.cos(t * 0.36 + b * 6.28 + x * 0.004) * 0.8 - 0.75), go];
  };

  /* ── 着色器 ── */
  const OWN = `uniform sampler2D uOwn,uFlag; uniform vec2 uSize; ivec2 whose(vec2 p){ vec2 v=texture(uOwn,p/uSize).rg*255.+.5; return ivec2(v); } vec2 flag(int i){ return texelFetch(uFlag,ivec2(i,0),0).rg; }\n`;
  const base = kit.prog(
    null,
    `in vec2 v; out vec4 o; uniform sampler2D uPic,uFine; uniform vec3 uCam; uniform vec2 uSize,uRes; uniform float uMix,uFlip,uDim; uniform vec3 uBg;
void main(){ vec2 u=(v*uRes-uCam.yz)/(uCam.x*uSize); vec4 c=texture(uPic,uFlip>0.?vec2(u.x,1.-u.y):u); c.rgb*=1.-uDim; if(uMix>0.) c=mix(c,texture(uFine,u),uMix);
  vec2 e=min(u,1.-u); o=vec4(mix(uBg,c.rgb,min(e.x,e.y)<0.?0.:c.a),1.); }`,
  );
  const patch = kit.prog(
    VIEW + CORNER + `uniform vec4 uCell; uniform vec2 uAt,uSheet; out vec2 u,p; void main(){ vec2 c=corner()*uCell.zw; p=uAt+c; u=(uCell.xy+c)/uSheet; gl_Position=onto(p); }`,
    OWN + `in vec2 u,p; out vec4 o; uniform sampler2D uPlate; void main(){ int id=whose(p).x; if(id==0||flag(id).x<.5) discard; vec4 c=texture(uPlate,u); o=vec4(c.rgb*c.a,c.a); }`,
  );
  // 还在原位的：直接取原画的像素
  const seatP = kit.prog(
    VIEW + CORNER + `uniform vec4 uBox; out vec2 p; void main(){ p=uBox.xy+corner()*uBox.zw; gl_Position=onto(p); }`,
    OWN + `in vec2 p; out vec4 o; uniform sampler2D uPic; uniform int uMe; void main(){ ivec2 w=whose(p); if(w.x!=uMe||w.y>0) discard; o=vec4(texture(uPic,p/uSize).rgb,1.); }`,
  );
  const MESH = VIEW + `layout(location=0) in vec4 a; uniform vec4 uFlat,uSkew; uniform vec2 uShift; out vec2 u,at; out float h; void main(){ vec2 p=a.xy; h=max(0.,uFlat.y-p.y); if(uFlat.z>0.) p=uFlat.xy+uSkew.xy*h+uSkew.zw*(p.x-uFlat.x); u=a.zw; at=p+uShift; gl_Position=onto(at); }`;
  const sprite = kit.prog(
    MESH,
    `in vec2 u,at; in float h; out vec4 o; uniform sampler2D uAtlas; uniform int uHow,uHems; uniform vec4 uTint; uniform vec2 uHem[${HEM}]; uniform vec3 uCam;
float within(vec2 p){ float d=1e9,s=-1.; for(int i=0,j=uHems-1;i<uHems;j=i++){ vec2 a=uHem[i],e=uHem[j]-a,w=p-a,b=w-e*clamp(dot(w,e)/max(dot(e,e),1e-6),0.,1.); d=min(d,dot(b,b)); bvec3 c=bvec3(p.y>=a.y,p.y<uHem[j].y,e.x*w.y>e.y*w.x); if(all(c)||all(not(c))) s=-s; } return clamp(.5+s*sqrt(d)*uCam.x,0.,1.); }
void main(){ vec4 c=texture(uAtlas,u,uHow==1?uTint.w:0.);
  if(uHow==0) o=uHems>0?c*within(at):c; else if(uHow==1) o=vec4(0.,0.,0.,c.a*uTint.x/(1.+h*uTint.y)); else o=vec4(mix(vec3(1.),uTint.rgb,c.a*uTint.w),1.); }`,
  );
  // 现画的身子：腿、胳膊、衣服都是带墨线的几何形
  const doll = kit.prog(
    VIEW +
      CORNER +
      `uniform vec4 uAt; uniform vec2 uUnit; uniform vec4 uFlat,uSkew; out vec2 b,p; out float h; void main(){ b=mix(vec2(-38.,-116.),vec2(38.,7.),corner());
  p=uAt.xy+vec2(b.x*uUnit.x*uAt.w,b.y*uUnit.y)*uAt.z; vec2 q=p; h=max(0.,uAt.y-q.y); if(uFlat.z>0.) q=uFlat.xy+uSkew.xy*h+uSkew.zw*(q.x-uFlat.x); gl_Position=onto(q); }`,
    OWN +
      `in vec2 b,p; in float h; out vec4 o; uniform vec4 uLeg[4],uArm[4],uShoe[2]; uniform vec3 uSkin,uTop,uLow,uInk; uniform vec4 uPose; uniform float uLine,uPx; uniform int uWear,uHide,uCast; uniform vec4 uTint;
float seg(vec2 q,vec4 s,float r){ vec2 a=q-s.xy,d=s.zw-s.xy; return length(a-d*clamp(dot(a,d)/dot(d,d),0.,1.))-r; }
float quad(vec2 q,vec2 A,vec2 B,vec2 C,vec2 D){ vec2 e=B-A,f=C-B,g=D-C,k=A-D; vec2 n=normalize(vec2(e.y,-e.x)); float d=dot(q-A,n); d=max(d,dot(q-B,normalize(vec2(f.y,-f.x)))); d=max(d,dot(q-C,normalize(vec2(g.y,-g.x)))); return max(d,dot(q-D,normalize(vec2(k.y,-k.x)))); }
void put(float d,vec3 c){ float f=clamp(.5-d/uPx,0.,1.); o=mix(o,vec4(c,1.),f); if(uLine>0.) o=mix(o,vec4(uInk,1.),clamp(.5-(abs(d)-uLine)/uPx,0.,1.)); }
void main(){
  if(uHide>0){ int w=whose(p).x; if(w==0||w==uHide||flag(w).y<=flag(uHide).y) discard; }
  o=vec4(0.); vec2 t=b+vec2(0.,uPose.x); float cs=cos(uPose.y),sn=sin(uPose.y); t=vec2(t.x*cs+t.y*sn,-t.x*sn+t.y*cs);
  vec3 sock=uWear==2?uLow:vec3(.965,.94,.895); float lw=uWear==2?3.1:2.3;
  put(length(t-uArm[1].zw)-2.6,uSkin); put(min(seg(t,uArm[0],2.5),seg(t,uArm[1],2.4)),uTop);
  for(int i=0;i<2&&uWear!=3;i++){ put(seg(b,uLeg[i*2],lw),uWear==2?uLow:uSkin); put(seg(b,uLeg[i*2+1],uWear==2?2.8:2.),sock);
    vec2 q=b-uShoe[i].xy; float c=cos(uShoe[i].z),s=sin(uShoe[i].z); q=vec2(q.x*c+q.y*s,-q.x*s+q.y*c)-vec2(1.8,.6); put((length(q/vec2(4.8,2.4))-1.)*2.4,vec3(.29,.23,.24)); }
  float f=uPose.z;
  if(uWear==0) put(quad(t,vec2(-9.,-54.),vec2(9.,-54.),vec2(14.+f,-31.),vec2(-14.+f,-31.)),uLow);
  else if(uWear==3) put(quad(t,vec2(-9.,-54.),vec2(9.,-54.),vec2(13.+f,-7.),vec2(-13.+f,-7.)),uLow);
  else { float d=min(quad(t,vec2(-9.,-54.),vec2(1.,-54.),vec2(0.,-31.),vec2(-10.5,-31.)),quad(t,vec2(-1.,-54.),vec2(9.,-54.),vec2(10.5,-31.),vec2(0.,-31.))); if(uWear==2) d=quad(t,vec2(-9.,-54.),vec2(9.,-54.),vec2(8.,-38.),vec2(-8.,-38.)); put(d,uLow); }
  if(uWear==0&&t.y>-51.&&t.y<-32.){ float k=mix(2.6,3.9,(t.y+51.)/19.); float x=abs(fract((t.x-f*(t.y+51.)/19.)/k+.5)-.5)*k; if(abs(t.x)<k*3.4) o=mix(o,vec4(uInk,1.),clamp(.5-(x-.18)/uPx,0.,1.)*.55*step(.001,uLine)); }
  put(quad(t,vec2(-8.,-79.),vec2(8.,-79.),vec2(10.8,-49.),vec2(-10.8,-49.))-1.6,uTop);
  put(max(abs(t.x)-3.2,abs(t.y+82.)-4.6),uSkin);
  if(uWear!=3){ put(quad(t,vec2(-5.,-83.),vec2(0.,-77.5),vec2(-3.,-74.),vec2(-7.6,-78.)),vec3(.985,.965,.925)); put(quad(t,vec2(5.,-83.),vec2(7.6,-78.),vec2(3.,-74.),vec2(0.,-77.5)),vec3(.985,.965,.925)); }
  put(length(t-uArm[3].zw)-2.6,uSkin); put(min(seg(t,uArm[2],2.5),seg(t,uArm[3],2.4)),uTop);
  if(uCast>0) o=vec4(0.,0.,0.,o.a*uTint.x/(1.+h*uTint.y));
}`,
  );
  const bits =
    swarm &&
    kit.prog(
      VIEW +
        `layout(location=0) in vec4 aB; layout(location=1) in vec4 aS; layout(location=2) in uint aI; uniform vec4 uTorch; uniform vec2 uSize; uniform float uTime,uWake,uBeam,uDrop; out vec2 u; flat out uint who; flat out float go;
void main(){ vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.; vec2 h=aB.xy; float d=distance(h,uTorch.xy)/uTorch.z; go=uWake*mix(1.,smoothstep(.92,1.9+aS.x*.7,d),uBeam)*aS.w; float R=max(uSize.x,uSize.y)*.046;
  vec2 p=h+go*R*vec2(sin(uTime*.42+aS.x*6.28+h.y*.004)+.5*sin(uTime*.9+aS.y*6.28),cos(uTime*.36+aS.y*6.28+h.x*.004)*.8-.75);
  vec2 pad=aB.zw+1.; float t=go*(aS.y-.5)*5.*sin(uTime*.31+aS.z*6.28); vec2 q=c*pad*(1.+go*.25); q.x*=mix(1.,cos(uTime*(.5+aS.x)+aS.z*6.28),min(1.,go*1.4));
  p+=vec2(q.x*cos(t)-q.y*sin(t),q.x*sin(t)+q.y*cos(t))+uDrop*go*R*vec2(.10,.30); u=(h+c*pad)/uSize; who=aI; gl_Position=onto(p); if(uDrop>0.&&go<.02) gl_Position=vec4(2.); }`,
      `in vec2 u; flat in uint who; flat in float go; out vec4 o; uniform sampler2D uPic; uniform highp usampler2D uIds; uniform float uDrop;
int own(vec2 p){ return textureLod(uIds,p,0.).r==who?1:0; }
void main(){ vec2 a=dFdx(u)*.25+dFdy(u)*.25,b=dFdx(u)*.25-dFdy(u)*.25; int n=own(u+a)+own(u-a)+own(u+b)+own(u-b); if(n==0) discard; float f=go<.004?1.:float(n)*.25; if(uDrop>0.){ o=vec4(0.,0.,0.,f*.5*min(1.,go*3.)); return; } vec4 c=texture(uPic,u); o=vec4(c.rgb,1.)*c.a*f; }`,
    );
  const blob = kit.prog(
    VIEW + CORNER + `uniform vec4 uAt; out vec2 q; void main(){ q=corner()*2.-1.; gl_Position=onto(uAt.xy+q*uAt.zw); }`,
    `in vec2 q; out vec4 o; uniform vec4 uTint; void main(){ float a=smoothstep(1.,.45,length(q))*uTint.w; o=vec4(mix(vec3(1.),uTint.rgb,a),1.); }`,
  );
  const final = kit.prog(
    null,
    `in vec2 v; out vec4 o; uniform sampler2D uScene,uShade; uniform vec2 uRes,uSize; uniform vec3 uCam,uTorch; uniform float uBeam,uUp,uTime,uBank,uNight; uniform vec4 uLamp[16]; uniform vec3 uLampC[16]; uniform int uLamps,uSky,uEyes; uniform vec4 uEye[12]; uniform vec3 uSlit[12],uWhite[12],uGleam[12]; uniform float uLid[12]; uniform vec2 uDim; uniform vec4 uRim;
vec3 lin(vec3 c){ return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c)); }
vec3 srgb(vec3 c){ return mix(c*12.92,1.055*pow(max(c,1e-5),vec3(1./2.4))-.055,step(.0031308,c)); }
float hash(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
float mist(vec2 p){ vec2 i=floor(p),f=fract(p); f*=f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y); }
// 看得清眼珠的大眼睛在暗处反光：只有眼白和高光泛一点冷光，眼珠还是黑的（眼白的颜色和范围见 whites）
vec3 glint(vec3 c,vec2 e,int i){
  vec2 q=vec2(e.x,e.y-uSlit[i].y)/uSlit[i].xz; float r=dot(q,q); if(r>1.1) return vec3(0.);
  vec3 w=uWhite[i]; float t=max(c.r,max(c.g,c.b)), m=max(w.r,max(w.g,w.b));
  float pale=max(smoothstep(.15,.07,distance(c/max(t,.02),w/m))*smoothstep(.5,.85,t/m),smoothstep(.8,.95,min(c.r,min(c.g,c.b))/m));
  float lid=smoothstep(-.12,.12,q.y-mix(1.2,-1.3,uLid[i])); // 眨眼：上眼皮落下来
  return uGleam[i]*pow(t/m,2.2)*pale*smoothstep(1.1,.9,r)*lid*uEye[i].w;
}
void main(){
  vec2 px=v*uRes; vec4 s=texture(uScene,vec2(v.x,1.-v.y)); if(uUp>=1.){ o=vec4(s.rgb,1.); return; }
  vec2 p=(px-uCam.yz)/uCam.x, n=p/uSize;
  vec2 rim=min(p,uSize-p)*uCam.x; if(uRim.w>0.) s.rgb=mix(uRim.rgb,s.rgb,smoothstep(0.,uRim.w,min(rim.x,rim.y))); // 凑近以后露出画的边：渐渐隐进底色里，不留一刀切的黑条
  vec3 L=lin(s.rgb); float y=dot(L,vec3(.2126,.7152,.0722));
  // 屋里：月光从高窗斜照进来，地上是一格一格的窗影。屋外：云影慢慢飘过去
  vec2 w=vec2(p.x*.86+p.y*.5,p.y*.86-p.x*.5)/max(uSize.x,uSize.y)*2.3+vec2(uTime*.0012,0.); vec2 g=abs(fract(w*vec2(1.15,.8))-.5); vec2 m=smoothstep(vec2(.30,.33),vec2(.24,.27),g);
  vec2 bar=abs(fract(w*vec2(1.15,.8)*vec2(4.,3.)+vec2(.5,.5))-.5); float pane=m.x*m.y*smoothstep(.03,.09,bar.x)*smoothstep(.02,.07,bar.y);
  float pale=smoothstep(.1,.9,y)*smoothstep(4.,40.,uDim.y);
  float moon=.082+.17*pane*(.55+.45*sin(w.x*2.1+w.y*1.3+1.));
  if(uSky>0){ vec2 c=p/max(uSize.x,uSize.y)*vec2(3.,4.6)+vec2(uTime*.05,0.); moon=mix(.098+.13*smoothstep(.32,.8,mist(c)*.65+mist(c*2.3+7.)*.35),.165,pale*.6); } // 白纸、浅色的天上，云影淡一点，不然一块块像弄脏了
  // 本来就暗的画，眼睛会适应：暗处提得多，亮处几乎不动。亮的画 uDim 很大，等于不提
  vec3 seen=L*(1.+uDim.y)/(y+uDim.y); float dark=(1.+uDim.x)/(y+uDim.x);
  vec3 night=mix(vec3(y),L,.42)*dark*vec3(.38,.55,1.22)*moon*uNight;
  vec3 warm=vec3(0.);
  for(int i=0;i<uLamps;i++){ float d=length((p-uLamp[i].xy))/uLamp[i].z; float f=.93+.07*sin(uTime*(2.+float(i))+float(i)*4.); warm+=uLampC[i]*(exp(-d*d*2.2)*.55+.10/(1.+d*d*4.)+exp(-d*d*40.)*.7)*f; }
  night=night*(1.-.62*smoothstep(0.,.3,warm.r))+seen*warm; // 灯照得到的地方，眼睛就看不出月光了；两样加在一起，皮肤会发紫
  for(int i=0;i<uEyes;i++) night+=glint(s.rgb,(px-uEye[i].xy)/uEye[i].z,i);
  // 手电筒：中间最亮，边上一圈虚边，再往外一点余光
  vec2 d2=(px-uTorch.xy)/uTorch.z; vec2 lean=normalize(vec2(uTorch.x/uRes.x-.5,-1.15)); d2-=lean*dot(d2,lean)*.10; float d=length(d2);
  // 浅色的天空、白墙照到原画的九成就够，再亮比月亮还刺眼，边也放软。本来就暗的画不动
  float core=smoothstep(mix(1.03,1.06,pale),mix(.66,.42,pale),d), hot=exp(-d*d*3.4)*.36, ring=exp(-pow(abs((d-.80)/.065),2.))*.07*(1.-pale), halo=.055*exp(-d*1.15);
  float sh=mix(1.,texture(uShade,vec2(v.x,1.-v.y)).r,s.a); float I=((core*(.68+hot)+ring)*sh+halo)*mix(1.,.79,pale);
  vec3 tint=mix(vec3(1.,.80,.52),vec3(1.,.93,.80),smoothstep(1.,.2,d));
  vec3 c=night*(1.-.85*pale*core*sh*uBeam)+seen*tint*I*1.06*uBeam;
  float vig=1.-.42*smoothstep(.45,1.15,length((v-.5)*vec2(1.,.9))*1.35); c*=mix(vig,1.,clamp(core,0.,1.));
  // 关灯：一排一排灭，从上到下；开灯：整个亮起来
  float row=floor(clamp(n.y,0.,.999)*3.); float off=smoothstep(row,row+.42,uBank);
  c=mix(L,c,off); c=mix(c,L,uUp);
  o=vec4(srgb(c)+(hash(px+uTime)-.5)/255.,1.); }`,
  );
  // 黑暗里的眼睛、灰尘、呼噜，都是叠上去的光点
  const dots = kit.prog(
    `layout(location=0) in vec4 a; layout(location=1) in vec4 c; uniform vec2 uRes; out vec2 q; flat out vec4 k; flat out float kind; void main(){ q=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.; k=vec4(c.rgb,1.); kind=c.a; vec2 p=(a.xy+q*a.z)/uRes; k*=a.w; gl_Position=vec4(p.x*2.-1.,1.-p.y*2.,0.,1.); }`,
    `in vec2 q; flat in vec4 k; flat in float kind; out vec4 o; float seg(vec2 p,vec2 a,vec2 b){ p-=a; b-=a; return length(p-b*clamp(dot(p,b)/dot(b,b),0.,1.)); }
void main(){ float d=length(q); if(kind<.5){ float core=smoothstep(.27,.17,d), glow=pow(max(0.,1.-d),2.6)*.75; o=vec4(k.rgb*glow+mix(k.rgb,vec3(1.),.45)*core*k.a,1.); }
  else if(kind<1.5){ float g=pow(max(0.,1.-d),1.6); o=vec4(k.rgb*g,1.); }
  else { float s=min(seg(q,vec2(-.5,-.55),vec2(.5,-.55)),min(seg(q,vec2(.5,-.55),vec2(-.5,.55)),seg(q,vec2(-.5,.55),vec2(.5,.55)))); o=vec4(k.rgb*smoothstep(.2,.1,s),1.); } }`,
  );
  const room = 1200;
  const sparks = new Float32Array(room * 8);
  const sparkB = kit.buffer(sparks.byteLength, gl.DYNAMIC_DRAW);
  const sparkV = kit.vao([
    [0, sparkB, 4, { stride: 32, div: 1 }],
    [1, sparkB, 4, { stride: 32, off: 16, div: 1 }],
  ]);

  /* ── 网格 ── */
  const indices = (ix) => {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix), gl.STATIC_DRAW);
    return { b, count: ix.length };
  };
  const grids = new Map();
  /** 横着分 n 格、竖着分 m 格 */
  const grid = ([x, y, w, h], [n, m]) => {
    const key = n * 100 + m;
    if (!grids.has(key)) {
      const ix = [];
      for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
        const q = j * (n + 1) + i;
        ix.push(q, q + 1, q + n + 1, q + 1, q + n + 2, q + n + 1);
      } // prettier-ignore
      grids.set(key, indices(ix));
    }
    const at = [];
    for (let j = 0; j <= m; j++) for (let i = 0; i <= n; i++) at.push([x + (i / n) * w, y + (j / m) * h]);
    return { at, ...grids.get(key) };
  };
  /** 会迈步的：身子一块，每条腿自己一块，腿和腿、腿和拐杖都不连着，怎么摆也不会把谁拉长 */
  const joint = ([x, y, w, h], legs) => {
    /** 界线在 v 这个高度走到哪 */
    const on = (line, v) => {
      let i = 1;
      while (i < line.length - 1 && line[i][0] < v) i++;
      return mix(line[i - 1][1], line[i][1], clamp((v - line[i - 1][0]) / (line[i][0] - line[i - 1][0])));
    };
    const rows = new Set([y, y + h]);
    for (const l of legs) {
      for (const [v] of [...l.l, ...l.r]) rows.add(v);
      for (let i = 0; i <= 14; i++) rows.add(mix(l.hip[1], l.foot[1] + 1, i / 14));
    }
    const [at, ix] = [[], []];
    const quad = (v0, v1, a, b, c, d, leg) => {
      if (b - a < 0.01 && d - c < 0.01) return;
      const n = at.push([a, v0, leg], [b, v0, leg], [c, v1, leg], [d, v1, leg]) - 4;
      ix.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
    };
    let was = 0;
    [...rows].sort((a, b) => a - b).forEach((v1, i, all) => {
      if (!i) return;
      const mid = (all[i - 1] + v1) / 2;
      const live = legs.filter((l) => l.hip[1] < mid && l.foot[1] + 1 > mid);
      const v0 = all[i - 1] - (live.length > was ? 0.6 : 0); // 腿从身子上分出来的那一排叠一点，不露缝
      was = live.length;
      let [a, c] = [x, x];
      for (const l of live) {
        const [p, q, r, s] = [on(l.l, v0), on(l.r, v0), on(l.l, v1), on(l.r, v1)];
        quad(v0, v1, a, p, c, r);
        quad(v0, v1, p, q, r, s, legs.indexOf(l));
        [a, c] = [q, s];
      }
      quad(v0, v1, a, x + w, c, x + w);
    }); // prettier-ignore
    return { at, ...indices(ix) };
  };
  const SHAPE = { lift: [22, 22], chew: [8, 8], sway: [10, 26], turn: [16, 16], fly: [16, 4], swim: [16, 4] };
  gl.bindVertexArray(null);
  /** 一张剪影：cell 在图集里的位置，home 在原图的位置 */
  const leaf = (cell, home, how, legs) => {
    const box = [home[0] - 1, home[1] - 1, home[2] + 2, home[3] + 2];
    const { at, b, count } = legs ? joint(box, legs) : grid(box, how || [1, 1]);
    const data = Float32Array.from(at.flatMap(([x, y]) => [x, y, (cell[0] + x - home[0]) / spec.sheet[0], (cell[1] + y - home[1]) / spec.sheet[1]]));
    const buf = kit.buffer(data, gl.DYNAMIC_DRAW);
    const vao = kit.vao([[0, buf, 4]]);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b);
    gl.bindVertexArray(null);
    return {
      vao, count,
      fill(place) {
        at.forEach((p, i) => {
          const q = place(...p);
          data[i * 4] = q[0];
          data[i * 4 + 1] = q[1];
        });
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
      },
    }; // prettier-ignore
  };
  for (const a of cast) {
    a.leaf = leaf(a.cell, a.home, SHAPE[a.act], a.legs);
    if (a.shade) a.shade.leaf = leaf(a.shade.cell, a.shade.home);
  }

  /* ── 画 ── */
  const scene = kit.target(8, 8);
  const dusk = kit.target(4, 4, { format: 'rgba8' });
  let view; // 离屏画布的取景
  const draw = (l) => {
    gl.bindVertexArray(l.vao);
    gl.drawElements(gl.TRIANGLES, l.count, gl.UNSIGNED_SHORT, 0);
  };
  const strip = () => gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  /** 身子的关节，单位是「下巴到脚底 = 81」 */
  function limbs(a) {
    const [r, p] = [a.run, a.ph];
    const bob = Math.abs(Math.sin(p)) * 4 * r;
    const [leg, arm, shoe] = [[], [], []];
    for (const s of [-1, 1]) {
      const q = p + (s > 0 ? Math.PI : 0);
      const t = Math.sin(q) * 0.85 * r;
      const lift = Math.max(0, Math.cos(q)) * r;
      const [hx, hy] = [s * 4.2, -33 - bob];
      const [kx, ky] = [hx + Math.sin(t) * 15, hy + Math.cos(t) * 15];
      const b = t - lift * 1.3;
      const [ax, ay] = [kx + Math.sin(b) * 15, ky + Math.cos(b) * 15];
      leg.push(hx, hy, kx, ky, mix(kx, ax, 0.2), mix(ky, ay, 0.2), ax, ay);
      shoe.push(ax, ay, -b * 0.7, 0);
      const sw = Math.sin(p + (s > 0 ? 0 : Math.PI)) * r;
      const u = a.arms ? r : 0;
      const [sx, sy] = [s * 9.5, -73];
      const [ex, ey] = [s * (12 + u * 4) + sw * 5 * (1 - u), mix(-59, -82, u)];
      const [mx, my] = [s * (12 + u * 3) + sw * 10 * (1 - u) + 3 * r * (1 - u), mix(-46, -97, u) - Math.abs(sw) * 5 * (1 - u) + sw * 3 * u];
      arm.push(sx, sy, ex, ey, ex, ey, mx, my);
    }
    return { leg, arm, shoe, bob, lean: 0.13 * r, flap: Math.sin(p * 2) * 2 * r };
  }
  const girth = kids.length ? kids.reduce((t, a) => t + a.head[0], 0) / kids.length / 24 : 1;
  /** 画一个现画的身子。hide：只画被前排挡住、前排现在走开了的那些像素 */
  function body(a, how) {
    const l = a.limb;
    const b = a.b;
    doll.set({
      ...view, uAt: [a.px, a.py, b.z, b.flip], uUnit: [mix(girth, a.head[0] / 24, 0.35), a.tall / 81], uFlat: [0, 0, 0, 0], uSkew: [0, 0, 0, 0], uOwn: own, uFlag: flags, uSize: [pic.w, pic.h],
      uLeg: l.leg, uArm: l.arm, uShoe: l.shoe, uSkin: a.c.skin, uTop: a.c.top, uLow: a.c.low, uInk: ink, uPose: [l.bob, l.lean + a.wob * Math.sin(kit.time * 46) * 0.05, l.flap, 0],
      uLine: spec.line ? Math.max(0.42, (spec.line / 2) * (81 / a.tall)) : 0, uPx: 81 / (a.tall * view.uCam[0] * b.z), uWear: a.wear, uHide: 0, uCast: 0, uTint: [0, 0, 0, 0], ...how,
    }); // prettier-ignore
    gl.bindVertexArray(null);
    strip();
  }
  for (const a of kids) a.c = { skin: rgb(a.skin), top: rgb(a.top), low: rgb(a.low) };
  const ink = rgb(spec.ink);
  /** 头跟着身子的动作走 */
  const headOn = (a) => (x, y) => {
    const { bob, lean } = a.limb;
    const u = a.tall / 81;
    let [X, Y] = [(x - a.fx) * 1, y - a.fy];
    [X, Y] = turn(X, Y, 0, 0, lean + Math.sin(a.ph * 2) * 0.03 * a.run + a.wob * Math.sin(kit.time * 46) * 0.05);
    return [a.px + X * a.b.flip * a.b.z, a.py + (Y - bob * u) * a.b.z];
  };
  /** (X, Y) 是不是被站在 a 前面的人和东西挡住了。at 是 a 的脚在多低的地方；put 只看立着不走的 */
  function hidden(a, X, Y, at = front(a), put = false) {
    for (const b of roots) {
      if (b === a || (put ? b.roams : b.roams && !b.b) || front(b) <= at) continue;
      const [x, y, sx, sy] = b.roams ? [b.px, b.py, b.b.flip * b.b.z, b.b.z] : [b.fx, b.fy, 1, 1];
      const [u, v] = [(X - x) / sx + b.fx, (Y - y) / sy + b.fy]; // 在原图里是哪一点
      if ([b, ...b.riders].some((c) => u > c.x && v > c.y && u < c.x + c.w && v < c.y + c.h && solid(c.cell[0] + u - c.x, c.cell[1] + v - c.y))) return true;
      if (b.kid && Math.abs(u - b.fx) < (b.tall / 81) * 10.5 && v > b.fy - b.tall && v < b.fy) return true;
    }
    return false;
  }
  const eyeAt = (a, x, y) => (!a.off ? [x, y] : a.kid ? headOn(a)(x, y) : pose(a, x, y));

  /** 这么大的眼睛在屏幕上看得清眼珠吗：0 看不清，1 看得清 */
  const bared = (r) => clamp((r * cam.s) / kit.dpr / 4 - 1);
  /** 大眼睛从原画里量一次：眼白什么颜色、在多大一块里。整只都黑、没有眼白也没有高光的，返回空，还是亮成光点 */
  const dish = kit.target(48, 48);
  function whites(x, y, big) {
    const [N, R] = [dish.w, 1.9]; // 看四周一点九个半宽
    const s = N / (2 * R * big);
    const px = new Uint8Array(N * N * 4);
    dish.bind();
    base.full({ uPic: wide, uFine: first, uMix: 0, uFlip: 0, uDim: 0, uCam: [s, N / 2 - x * s, N / 2 - y * s], uRes: [N, N], uSize: [pic.w, pic.h], uBg: rgb(pic.bg) });
    gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const dots = Array.from({ length: N * N }, (_, i) => {
      const [r, g, b] = [0, 1, 2].map((k) => px[i * 4 + k] / 255);
      const top = Math.max(r, g, b, 0.02);
      return { i, u: (((i % N) + 0.5) / N) * 2 * R - R, v: R - ((Math.floor(i / N) + 0.5) / N) * 2 * R, top, hue: [r / top, g / top, b / top] };
    });
    const like = (a, b) => Math.hypot(a.hue[0] - b.hue[0], a.hue[1] - b.hue[1], a.hue[2] - b.hue[2]) < 0.1;
    const inside = dots.filter((d) => Math.hypot(d.u / 0.9, d.v / 0.55) < 1).sort((a, b) => a.top - b.top);
    const skin = dots.filter((d) => Math.hypot(d.u, d.v) > 1.6).sort((a, b) => a.top - b.top);
    // 眼睛里亮的那些，哪种颜色最多，哪种就是眼白
    const light = inside.filter((d) => d.top > 0.5 * inside.at(-1).top);
    const kin = light.map((a) => light.filter((b) => like(a, b))).reduce((a, b) => (b.length > a.length ? b : a));
    const white = kin[Math.floor(kin.length * 0.9)];
    const [face, dark] = [skin[skin.length >> 1].top, inside[Math.floor(inside.length * 0.1)].top];
    if (white.top < 0.5 * face || (white.top < 1.5 * dark && white.top < 1.15 * face)) return null;
    // 从眼睛里头往外连成一片的才算；一直连到脸上的，就按标的宽度画个眼眶
    const pale = (d) => d.top > 0.6 * white.top && like(d, white);
    const todo = inside.filter(pale);
    const got = new Set(todo);
    let [half, up, low] = [0, R, -R];
    for (const { i, u, v } of todo) {
      [half, up, low] = [Math.max(half, Math.abs(u)), Math.min(up, v), Math.max(low, v)];
      if (Math.max(Math.abs(u), Math.abs(v)) > R - 0.1) { [half, up, low] = [0.95, -0.55, 0.55]; break; } // prettier-ignore
      for (const d of [dots[i - 1], dots[i + 1], dots[i - N], dots[i + N]]) if (!got.has(d) && pale(d)) got.add(d), todo.push(d);
    }
    const rim = skin.filter(pale).length > skin.length * 0.3 ? 0.03 : 0.15; // 线稿的脸和眼白一个颜色，多一点就亮到脸上
    const own = soft(0.25, 0.5, 1 - Math.min(...white.hue)); // 猫头鹰的黄眼睛，亮起来还是黄的
    return { white: white.hue.map((v) => v * white.top), slit: [half + rim, (up + low) / 2, (low - up) / 2 + rim], gleam: [0.36, 0.45, 0.56].map((v, k) => v * mix(1, white.hue[k] ** 2.2, own)) };
  }
  for (const a of cast) for (const e of a.eyes) if (e[3]) (e[4] = whites(e[0], e[1], e[3])), e[4] || (e[3] = 0);

  /** 要亮出原画的眼睛：屏幕上的位置、半宽、多亮，睁多开，眼白什么样 */
  const stares = () => {
    const o = [];
    const on = clamp((since - 0.75) / 0.3) * (1 - up);
    if (mode === 'night')
      for (const a of cast)
        for (const [x, y, , big, look] of a.act === 'sleep' ? [] : a.eyes) {
          const v = bared(big) * a.glow * on;
          if (v < 0.01 || o.length >= 12) continue;
          const p = eyeAt(a, x, y);
          const lid = a.blink < 0.09 ? clamp(Math.abs(a.blink + 0.03) / 0.09) : 1; // 眨眼
          if (!hidden(a.root, ...p)) o.push({ at: [p[0] * cam.s + cam.x, p[1] * cam.s + cam.y, big * cam.s, v], lid, ...look });
        }
    return o;
  };

  function light(W, H) {
    // 影子：站在光圈附近的人，影子从脚下朝背光的方向倒下去
    dusk.size(W / 2, H / 2).bind();
    gl.clearColor(1, 1, 1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!cast.length || beam < 0.05 || mode !== 'night') return;
    const half = { uCam: view.uCam.map((v) => v / 2), uRes: [dusk.w, dusk.h] };
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
    for (const a of cast) {
      if (a.track || a.act === 'still' || a.on !== undefined) continue;
      const high = a.high * (a.b?.z || 1);
      const [fx, fy] = a.roams ? [a.px, a.py] : [a.fx, a.fy];
      const [dx, dy] = [fx - torch.x, fy - torch.y];
      const d = Math.hypot(dx, dy);
      if (d > torch.r * 1.7 + high * 0.4) continue;
      const far = clamp(d / (torch.r * 0.85), 0.12, 1.7);
      const [ux, uy] = [d > 1 ? dx / d : 0, d > 1 ? dy / d : 1];
      const dark = [0.62, 1.1 / high, 0, 2.2];
      if (a.free) {
        // 剪影转到正对着光的方向再放倒，光从哪边来影子都有厚度
        const [gx, gy] = [ux, uy / 0.62];
        const g = Math.hypot(gx, gy);
        const lay = { ...half, uFlat: [fx, fy, 1, 0], uSkew: [(gx / g) * far * 0.9, (gy / g) * far * 0.56, gy / g, (-gx / g) * 0.62] };
        if (a.kid) {
          body(a, { ...lay, uCast: 1, uTint: dark, uPx: (81 / (a.tall * view.uCam[0])) * 2.4 });
          sprite.set({ ...lay, uShift: [0, 0], uAtlas: atlas, uHow: 1, uTint: dark });
          a.leaf.fill(a.off ? headOn(a) : (x, y) => [x, y]);
          draw(a.leaf);
        } else {
          a.leaf.fill(a.off ? (x, y, leg) => pose(a, x, y, leg) : (x, y) => [x, y]);
          sprite.set({ ...lay, uShift: [0, 0], uAtlas: atlas, uHow: 1, uTint: dark });
          draw(a.leaf);
        }
      } else if (a.off) {
        // 挂着的：影子平移一点落在身后
        const gap = Math.min(a.w, a.h) * 0.12 * a.amt;
        a.leaf.fill((x, y) => pose(a, x, y));
        sprite.set({ ...half, uFlat: [0, 0, 0, 0], uSkew: [0, 0, 0, 0], uShift: [ux * gap, uy * gap + gap * 0.3], uAtlas: atlas, uHow: 1, uTint: [0.5, 0, 0, 2.5] });
        draw(a.leaf);
      }
    }
    gl.disable(gl.BLEND);
  }

  function stage(W, H) {
    const lined = cast.slice().sort((a, b) => front(a) - front(b) || a.i - b.i);
    const table = new Uint8Array(512);
    for (const a of cast) {
      table[a.id * 2] = a.off ? 255 : 0;
      table[a.id * 2 + 1] = rank.get(a.id) || 0;
      a.b = a.roams ? stand(a) : null;
      if (a.kid) a.limb = limbs(a);
    }
    flags.put(table);
    scene.size(W, H).bind();
    gl.disable(gl.BLEND);
    base.full({ uPic: wide, uFine: first, uMix: soft(1.1, 1, cam.s / rest.k), uFlip: 0, uDim: 0, uCam: view.uCam, uRes: view.uRes, uSize: [pic.w, pic.h], uBg: rgb(pic.bg) });
    if (swarm && swarm.wake > 0) {
      // 碎片飘走以后露出来的，是这张画模糊的一层底子
      const G = swarm.ghost;
      G.size(Math.max(8, pic.w / 14), Math.max(8, pic.h / 14)).bind();
      base.full({ uPic: first, uFine: first, uMix: 0, uFlip: 0, uDim: 0, uCam: [G.w / pic.w, 0, 0], uRes: [G.w, G.h], uSize: [pic.w, pic.h], uBg: rgb(pic.bg) });
      const mist = kit.soften(G, G.w, G.h, 2, 'ghost');
      scene.bind();
      base.full({ uPic: mist, uFine: mist, uMix: 0, uFlip: 1, uDim: 0.42, uCam: view.uCam, uRes: view.uRes, uSize: [pic.w, pic.h], uBg: rgb(pic.bg) });
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.bindVertexArray(swarm.vao);
      for (const drop of [1, 0]) {
        bits.set({ ...view, uPic: wide, uIds: swarm.ids, uSize: [pic.w, pic.h], uTorch: [torch.x, torch.y, torch.r, 0], uTime: kit.time, uWake: swarm.wake, uBeam: beam, uDrop: drop });
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, swarm.n);
      }
      gl.disable(gl.BLEND);
    }
    if (!cast.length) return;
    // 人和倒影不画到画的外面去；透明底的画没有边，随便走
    const [s, X, Y] = view.uCam;
    if (!pic.open) gl.enable(gl.SCISSOR_TEST), gl.scissor(Math.round(X), H - Math.round(Y + pic.h * s), Math.round(pic.w * s), Math.round(pic.h * s));
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    const id = { uOwn: own, uFlag: flags, uSize: [pic.w, pic.h] };
    for (const [u, v, w, h, x, y, on] of spec.plate) {
      if (on !== undefined) continue; // 身子上补的那几块，已经贴进图集了
      patch.set({ ...view, ...id, uPlate: plate, uCell: [u, v, w, h], uAt: [x, y], uSheet: [plate.w / plate.k, plate.h / plate.k] });
      strip();
    }
    // 画在地上的影子跟着人走
    gl.blendFuncSeparate(gl.DST_COLOR, gl.ZERO, gl.ZERO, gl.ONE);
    for (const a of lined) {
      if (!a.away || !a.roams || a.track) continue;
      const [dx, dy] = [a.px - a.fx, a.py - a.fy];
      if (a.shade) {
        const z = a.b.z;
        const turn = a.shade.cast ? 1 : a.sx; // 他转身，垫在身下的影子也跟着转，不然趴着的狗掉个头，影子就落在身后老远
        a.shade.leaf.fill((x, y) => [a.px + (x - a.fx) * z * turn, a.fy + (y - a.fy) * z + dy]);
        sprite.set({ ...view, uFlat: [0, 0, 0, 0], uSkew: [0, 0, 0, 0], uShift: [0, 0], uAtlas: atlas, uHow: 2, uTint: [...a.shade.mul, 1] });
        draw(a.shade.leaf);
      } else if (a.free) {
        blob.set({ ...view, uAt: [a.px + a.high * 0.03, a.py, (a.kid ? a.high * 0.17 : a.w * 0.42) * a.b.z, a.high * 0.05 * a.b.z], uTint: [0.62, 0.56, 0.56, 0.5] });
        gl.bindVertexArray(null);
        strip();
      }
    }
    // 从远到近
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
    const roamers = cast.some((a) => a.roams && a.away);
    let over = false; // 有人补过的身子整个重画了一遍，站在他前面没动的也要跟着重画，不然就被盖住了
    for (const a of lined) {
      if (a.on !== undefined) continue;
      if (!a.off) {
        // 挡在他前面的走开了，他自己没动：底下补好的那块身子也要露出来，不然就是一个洞
        const bare = a.veils?.some((b) => b.off);
        // 一动不动的也照样盖住身后的人：桌上的蛋糕盖住起伏的身子；有人走动时，坐着的人也盖住从背后经过的，连着头和手一起
        if (!bare && !over && !a.free && !roamers && a.act !== 'still' && a.act !== 'sleep') continue;
        over ||= bare;
        gl.bindVertexArray(null);
        if (a.kid) body(a, { uHide: a.id });
        for (const c of [a, ...a.riders]) {
          seatP.set({ ...view, ...id, uPic: wide, uMe: c.id, uBox: a.kid ? [a.fx - a.high * 0.4, a.fy - a.high - 4, a.high * 0.8, a.high + 12] : [c.x - 2, c.y - 2, c.w + 4, c.h + 4] });
          gl.bindVertexArray(null);
          strip();
        }
        if (bare) for (const c of [a, ...a.riders]) put(c, (x, y) => [x, y]);
        continue;
      }
      if (a.kid) body(a);
      for (const c of [a, ...a.riders]) if (!taken || c.i !== gift.who) put(c); // 拿走的那样不在原处画
    }
    if (taken) {
      const [a, who] = [cast[gift.who], cast[gift.on]];
      const [cx, cy] = [a.x + a.w / 2, a.y + a.h / 2];
      const [c, s] = [Math.cos((gift.turn * Math.PI) / 180) * gift.size, Math.sin((gift.turn * Math.PI) / 180) * gift.size];
      put(a, (x, y) => {
        const p = [gift.to[0] + (x - cx) * c - (y - cy) * s, gift.to[1] + (x - cx) * s + (y - cy) * c];
        return who?.off ? pose(who, ...p) : p;
      });
    }
    gl.disable(gl.SCISSOR_TEST);
  }
  function put(a, place) {
    a.leaf.fill(place || (a.kid ? headOn(a) : (x, y, leg) => pose(a, x, y, leg)));
    sprite.set({ ...view, uFlat: [0, 0, 0, 0], uSkew: [0, 0, 0, 0], uShift: [0, 0], uAtlas: atlas, uHow: 0, uTint: [0, 0, 0, 0], uHems: a.hem ? a.inside.length : 0, uHem: a.hem || bare }); // 走不出画框
    draw(a.leaf);
  }

  /** 眼睛、灰尘、呼噜 */
  function lights() {
    let n = 0;
    const add = (x, y, r, v, c, kind = 0) => {
      if (n >= room || v <= 0.004) return;
      sparks.set([x, y, r, v, c[0], c[1], c[2], kind], n++ * 8);
    };
    const [s, X, Y] = [cam.s, cam.x, cam.y];
    const on = clamp((since - 0.75) / 0.3) * (1 - up);
    // 再小也有两像素多，看得见；人在屏幕上只有一点点大时让一让，两只眼别糊成一团灯泡
    const eye = (x, y, r, v, c, room = 9) => add(x * s + X, y * s + Y, Math.max(clamp(room * s, 1.2 * kit.dpr, 2.2 * kit.dpr), r * s) * 4.6, v, c);
    const GOLD = [1, 0.8, 0.42];
    if (mode === 'night') {
      for (const a of cast) {
        if (!a.eyes.length || a.act === 'sleep' || (a.blink < 0 && !a.eyes[0][3])) continue;
        const c = a.spine && a.act === 'lift' ? [1, 0.5, 0.16] : GOLD;
        const room = a.eyes.length > 1 ? Math.hypot(a.eyes[1][0] - a.eyes[0][0], a.eyes[1][1] - a.eyes[0][1]) * 0.36 : Math.max(a.w, a.h) * 0.05;
        for (const [x, y, r, big, look] of a.eyes) {
          const p = eyeAt(a, x, y);
          if (a.glow > 0.01 && !hidden(a.root, ...p)) {
            const own = bared(big); // 眼睛在屏幕上够大，就由画面自己亮起来（见 final），光点让位
            if (own < 1) eye(...p, r, a.glow * on * (1 - own), c, room);
            if (own > 0) add(p[0] * s + X, p[1] * s + Y, big * s * 2.6, a.glow * on * own * 0.08, look.gleam, 1);
          }
        }
      }
      spec.eyes.forEach((list, i) => {
        if (Math.sin(kit.time * 0.6 + i * 2.4) > 0.965 || since < 0.9 + (i % 7) * 0.13) return;
        for (const [x, y, r] of list) if (Math.hypot(x - torch.x, y - torch.y) > torch.r * 0.95) eye(x, y, r || 1.4, on, GOLD);
      });
      if (swarm)
        for (const f of swarm.flies) {
          const [x, y, go] = adrift(f.x, f.y, f.s);
          const v = Math.max(0, go * 1.6 - 0.25) * (0.55 + 0.45 * Math.sin(kit.time * (0.9 + f.s[0]) + f.s[1] * 9));
          add(x * s + X, y * s + Y, (7 + f.s[2] * 9) * kit.dpr, Math.min(1, v), f.c.map((c) => c * 0.6 + 0.4 * c * c), 0);
        }
      for (const a of cast)
        if (a.act === 'sleep')
          for (let i = 0; i < 3; i++) {
            const t = (kit.time * 0.33 + i / 3) % 1;
            const m = Math.min(a.w, a.h);
            const q = m * 0.1 * (0.6 + t);
            add(((a.eyes.length ? a.look[0] : a.x + a.w / 2) + m * (0.18 + t * 0.3) + Math.sin(t * 7) * q * 0.4) * s + X, (a.y + m * 0.08 - t * m * 0.55) * s + Y, q * s, Math.sin(t * Math.PI) * 0.62 * on, [0.75, 0.82, 1], 2);
          }
      // 光柱里的灰尘
      const R = torch.r * s;
      const [cx, cy] = [torch.u * kit.W, torch.v * kit.H];
      const r = kit.rng(5);
      for (let i = 0; i < (kit.low ? 60 : 130); i++) {
        const [a, b, c, d] = [r(), r(), r(), r()];
        const w = kit.W * 1.2;
        const [x, y] = [(((a + kit.time * 0.006 * (c - 0.3)) % 1) + 1) % 1 * w - kit.W * 0.1 + Math.sin(kit.time * 0.4 + d * 9) * 14 * kit.dpr, ((((b - kit.time * 0.008 * (d + 0.2)) % 1) + 1) % 1) * kit.H]; // prettier-ignore
        const f = Math.hypot(x - cx, y - cy) / R;
        if (f < 1.05) add(x, y, (1.4 + c * 2.4) * kit.dpr, (1 - f) * (0.2 + 0.5 * d) * beam * (0.6 + 0.4 * Math.sin(kit.time * (1 + c * 2) + a * 9)), [1, 0.88, 0.62], 1);
      }
    }
    if (!n) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, sparkB);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, sparks, 0, n * 8);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
    dots.set({ uRes: [kit.W, kit.H] });
    gl.bindVertexArray(sparkV);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    gl.disable(gl.BLEND);
  }

  function paint() {
    const plain = mode === 'day' && zoom === 0 && !taken;
    gl.disable(gl.BLEND);
    if (plain) {
      kit.screen();
      base.full({ uPic: first, uFine: first, uMix: 0, uFlip: 0, uDim: 0, uCam: [rest.w / pic.w, rest.x, rest.y], uRes: [kit.W, kit.H], uSize: [pic.w, pic.h], uBg: rgb(pic.bg) });
      return;
    }
    const q = mode === 'night' ? kit.q : 1; // 只在黑里省，亮了就看得出糊
    const [W, H] = [Math.round(kit.W * q), Math.round(kit.H * q)];
    view = { uCam: [cam.s * q, cam.x * q, cam.y * q], uRes: [W, H] };
    stage(W, H);
    light(W, H);
    const shade = mode === 'night' && beam > 0.05 ? kit.soften(dusk, dusk.w, dusk.h, 2, 'dusk') : dusk;
    kit.screen();
    gl.disable(gl.BLEND);
    // 提着的灯跟着人走
    const lamps = spec.lamps.map((l) => (l.on === undefined || !cast[l.on].off ? l : { ...l, ...Object.fromEntries(pose(cast[l.on], l.x, l.y).map((v, i) => ['xy'[i], v])) }));
    const eyes = stares();
    final.full({
      uScene: scene, uShade: shade, uRes: [kit.W, kit.H], uSize: [pic.w, pic.h], uCam: [cam.s, cam.x, cam.y], uTorch: [torch.u * kit.W, torch.v * kit.H, torch.r * cam.s], uBeam: beam, uUp: mode === 'day' ? 1 : up, uTime: kit.time, uNight: spec.night, uDim: spec.dim, uRim: [...rgb(pic.bg), pic.open ? 0 : Math.min(kit.W, kit.H) * 0.05 * soft(0, 0.6, zoom) * (1 - up)], uSky: spec.moon === 'sky' ? 1 : 0,
      uBank: bank, uLamps: lamps.length, uLamp: lamps.length ? lamps.flatMap((l) => [l.x, l.y, l.r, 0]) : [0, 0, 1, 0], uLampC: lamps.length ? lamps.flatMap((l) => rgb(l.color)) : [0, 0, 0],
      uEyes: eyes.length, ...(eyes.length && { uEye: eyes.flatMap((e) => e.at), uSlit: eyes.flatMap((e) => e.slit), uWhite: eyes.flatMap((e) => e.white), uGleam: eyes.flatMap((e) => e.gleam), uLid: eyes.map((e) => e.lid) }),
    }); // prettier-ignore
    if (mode === 'night') lights();
  }

  /* ── 对外 ── */
  // 先在幕后画一帧夜里的，着色器和贴图都就位，关灯那一下才不卡
  reset();
  [mode, since, beam, zoom] = ['night', 3, 1, 1];
  if (swarm) swarm.wake = 1;
  for (const a of cast) (a.away = true), (a.amt = a.act === 'still' ? 0 : 1);
  gather();
  frame();
  paint();
  gl.finish();
  if (swarm) swarm.wake = 0;
  reset();
  return {
    step(dt) {
      // 没人碰：自己关灯演一段，再自己开灯
      if (mode === 'day' && !kit.manual && kit.due(spec.auto)) {
        toggle();
        pilot.auto = true;
      } else if (mode === 'night' && pilot.auto && since > 26) toggle();
      step(dt);
    },
    paint,
    rest() {
      reset();
      label();
      if (kit.still) kit.hint('');
    },
    async size(settled) {
      rest = kit.fit();
      shot = compose();
      if (pilot.on) {
        // 窗口换了形状：镜头重新对好，光也回到窗口里。正照着的人不在里面了，就另挑一个
        Object.assign(cam, { p: shot.home[0], q: shot.home[1], from: shot.home, to: shot.home, t: 1 });
        [pilot.x, pilot.y] = indoors(pilot.x, pilot.y, 0.4, sight());
        if (star && pilot.who && aside(pilot.who)) pilot.who = null;
      }
      frame();
      if (!settled) return;
      if (first.w !== rest.w || first.h !== rest.h) Object.assign(first, await redo(first, () => kit.sheet(0, rest.k)));
      if (wide !== first && need() > wide.k * 1.25) Object.assign(wide, await redo(wide, () => kit.sheet(0, need(), { filter: 'mip' })));
    },
    quiet: () => mode === 'day' && zoom === 0 && !!kit.settledOnce,
    move(at) {
      if (mode !== 'night') return;
      // 鼠标碰歪几个像素不算动过，手电还归它自己
      if (Number.isNaN(hand.x)) [hand.x, hand.y] = [at.px, at.py];
      if (Math.hypot(at.px - hand.x, at.py - hand.y) > 6 * kit.dpr) grip(at);
      if (!pilot.on) point(at);
    },
    press(at) {
      if (mode !== 'night') return;
      grip(at);
      point(at);
    },
    release() {},
    state: () => ({ mode, since: +since.toFixed(2), zoom: +zoom.toFixed(3), away: cast.filter((a) => a.off).length, lit: cast.filter((a) => lit(a)).length, caught, torch: [Math.round(torch.x), Math.round(torch.y), Math.round(torch.r)] }),
    /** 给检查图：开着灯、镜头不动，每个演员往一头动到最大。返回每个演员在屏幕上的框 */
    poses: {
      count: 2,
      show(n) {
        reset();
        const s = n ? -1 : 1;
        for (const a of cast) {
          Object.assign(a, { amt: a.act === 'still' ? 0 : 1, away: a.act !== 'still', lag: 0.5 });
          if (a.roams) {
            // 走到那一边最远又站得住的地方，不用走太远，看得见身后就行
            const far = Math.max(a.w, a.high * 0.4) * 1.15;
            let best = 0;
            for (let i = 1; i <= 24; i++)
              for (const [ux, uy] of a.air ? [[1, 0]] : [[1, 0], [0.8, 0.4], [0.8, -0.4], [0.3, 0.7], [0.3, -0.7]]) {
                const [x, y] = [a.fx + (s * ux * far * i) / 24, a.track ? a.track.y(a.fx + (s * ux * far * i) / 24) : a.fy + (uy * far * i) / 24];
                const d = Math.hypot(x - a.fx, y - a.fy);
                if (d > best && (a.air || free({ ...a, range: a.range || far }, x, y))) [best, a.px, a.py] = [d, x, y];
              } // prettier-ignore
            Object.assign(a, { out: true, run: 1, ph: n ? 4.4 : 1.2, dir: s, sx: s * a.face });
          } else {
            const top = ((a.by ?? 30) * Math.PI) / 180;
            Object.assign(a, { tilt: n ? 0.35 : 1, yaw: a.act === 'spin' ? (n ? 0.44 : 1.05) * Math.sign(a.by ?? 1) : Math.abs(a.by) >= 90 ? 1 : s * clamp(top, -1, 1) });
            a.t = { sway: (1.3 + s * 1.57) / 1.7, float: (s * 1.57) / 1.1 + 6, shake: 1.745 + (s * 1.57) / 34, breathe: (s * 1.57) / 1.25 + 5.03 }[a.act] ?? 0;
            if (a.act === 'shake') a.lag = 0;
          }
        }
        mode = 'pose';
        gather();
        frame();
        paint();
        mode = 'day';
        const box = (a) => {
          const at = a.kid ? headOn(a) : (x, y) => pose(a, x, y);
          const all = [[a.x, a.y], [a.x + a.w, a.y + a.h]];
          for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) all.push(at(a.x + (a.w * i) / 6, a.y + (a.h * j) / 6));
          const [xs, ys] = [0, 1].map((c) => all.map((p) => (p[c] * cam.s + (c ? cam.y : cam.x)) / kit.dpr));
          return [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
        }; // prettier-ignore
        const list = cast.filter((a) => a.act !== 'still' && !a.kid).map((a) => ({ no: a.id, name: a.name, box: box(a) }));
        if (kids.length) {
          const all = kids.map(box);
          const [x, y] = [Math.min(...all.map((b) => b[0])), Math.min(...all.map((b) => b[1]))];
          list.push({ no: kids[0].id, name: '一群人', box: [x, y, Math.max(...all.map((b) => b[0] + b[2])) - x, Math.max(...all.map((b) => b[1] + b[3])) - y] });
        }
        return list;
      },
      /** 开灯以后没放回去的那样东西 */
      after: gift
        ? () => {
            reset();
            taken = true;
            gather();
            frame();
            paint();
            const a = cast[gift.who];
            const r = Math.max(a.w, a.h) * gift.size;
            const [x, y] = [0, 1].map((c) => ((gift.to[c] - r * 0.8) * cam.s + (c ? cam.y : cam.x)) / kit.dpr);
            return { no: a.id, name: `开灯后没放回去的「${a.name}」`, box: [x, y, ...[1.6, 1.6].map((v) => (v * r * cam.s) / kit.dpr)] };
          }
        : null,
    },
    demo: {
      seconds: 22,
      run(t, dt) {
        if (t < 1 && t + dt >= 1) toggle();
        if (mode === 'night' && t + dt >= 18.6 && t < 18.6) toggle();
      },
    },
  };
  /** 换一张贴图，旧的丢掉 */
  async function redo(old, make) {
    const next = await make();
    old.drop();
    return next;
  }
});
