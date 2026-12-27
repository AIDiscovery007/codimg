/* 贴贴：画里的主体变成贴纸。画成什么样在 film.js，纸怎么弯、几张怎么摆在 paper.js，这里管一幕一幕怎么走、手怎么玩。
   位置用 S（空地方的短边）当单位，从正中算起，窗口变大变小都不用改；纸上的坐标是原图像素，从贴纸外形的中心算起。
   每张贴纸是一排排直尺，只有朝向沿着一个方向变，位置由朝向积出来，所以怎么卷，纸都不会被拉长 */
codimgStage(async (kit) => {
  const { gl, spec, clamp, mix, ease } = kit;
  const bg = [1, 3, 5].map((i) => parseInt(kit.pics[0].bg.slice(i, i + 2), 16) / 255);
  const pic = { w: kit.pics[0].w * spec.k, h: kit.pics[0].h * spec.k }; // 抠的时候用的大小：太大的画是缩小了抠的
  const scale = () => kit.view.k / spec.k; // 它的一个像素现在占画布几个
  const look = stickerFilm(kit);
  let bare = await kit.first({ filter: 'mip' }); // 原画，屏幕上多大就多大
  const [face, cast] = await Promise.all([look.face, look.cast]);

  /* ── 空地方：按钮和提示占掉的除外 ── */
  let S = 1; // 短边，画布像素
  let room = { w: 1, h: 1 }; // 单位 S
  const measure = () => {
    const { pad, dpr, W, H } = kit;
    const [w, h] = [W - 2 * pad.x * dpr, H - (pad.top + pad.bottom) * dpr];
    S = Math.min(w, h);
    room = { w: w / S, h: h / S };
  };
  measure();
  const mid = () => [kit.view.x + kit.view.w / 2, kit.view.y + kit.view.h / 2];
  const spin = (a, [x, y]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];

  /* ── 备料：每张贴纸的印面、离边多远 ── */
  const kinds = [];
  for (const [n, cut] of spec.cuts.entries()) {
    const [mask, inn] = await Promise.all([kit.blob('m' + n), kit.blob('i' + n)]);
    const F = stickerField(cut, mask, spec.cuts.length > 4 || kit.low ? 448 : 640);
    kinds.push(await look.print(cut, mask, inn, F, S));
    await kit.tick();
  }

  /* ── 一张贴纸现在什么姿势 ── */
  const curl = stickerCurl();
  const OVER = Math.PI * 0.985; // 揭起来往后翻，差一点点翻平
  const LAY = 0.42; // 贴下去时翘着的那头有多斜
  const ROWS = 168;
  const P3 = [0, 0, 0];
  /** 边被拉开了 D（以弯的松紧为单位）：弯到哪儿了 */
  const pulled = (D) => {
    const f = curl(OVER);
    let [a, b] = [0, D + 8];
    for (let i = 0; i < 30; i++) {
      const u = (a + b) / 2;
      f(u, P3);
      P3[0] + u < D ? (a = u) : (b = u);
    }
    return a;
  };
  /** 朝 n 揭：沿这个方向从哪到哪、另一个方向从哪到哪 */
  const aim = (st, n) => {
    const l = Math.hypot(...n) || 1;
    st.n = [n[0] / l, n[1] / l];
    let [s0, s1, t0, t1] = [1e9, -1e9, 1e9, -1e9];
    for (const [x, y] of kinds[st.kind].line) {
      const [s, t] = [x * st.n[0] + y * st.n[1], y * st.n[0] - x * st.n[1]];
      (s0 = Math.min(s0, s)), (s1 = Math.max(s1, s)), (t0 = Math.min(t0, t)), (t1 = Math.max(t1, t));
    }
    const m = kinds[st.kind].big * 0.006;
    return (st.ex = [s0 - m, s1 + m, t0 - m, t1 + m]);
  };
  const rowsOf = (st) => (st.rows ||= { s: new Float32Array(ROWS + 1), X: new Float32Array(ROWS + 1), Z: new Float32Array(ROWS + 1), th: new Float32Array(ROWS + 1), stuck: 0, cx: 0, cz: 0 });
  /** 一排排直尺在哪、多高、朝哪。整张贴平的返回 null */
  const form = (st) => {
    const { peel, free, from } = st;
    if (!peel && !free) return null;
    const R = rowsOf(st);
    const [s0, s1] = st.ex;
    const { big } = kinds[st.kind];
    const f = peel && curl(peel.A);
    R.stuck = ROWS + 1;
    let [cx, cz] = [0, free ? st.z / st.k : 0]; // 中心在哪
    if (peel && peel.f > 0) f(peel.f / peel.lam, P3), (cx = peel.f + P3[0] * peel.lam), (cz = P3[1] * peel.lam);
    for (let i = 0; i <= ROWS; i++) {
      const s = s1 + ((s0 - s1) * i) / ROWS; // 从没揭起的那头排起，后画的压在上面
      R.s[i] = s;
      if (peel) {
        if (s < peel.f) {
          f((peel.f - s) / peel.lam, P3);
          (R.X[i] = peel.f + P3[0] * peel.lam), (R.Z[i] = P3[1] * peel.lam), (R.th[i] = P3[2]);
          R.stuck = Math.min(R.stuck, i);
        } else (R.X[i] = s), (R.Z[i] = 0), (R.th[i] = 0);
      } else R.th[i] = free.roll + free.bend * (s / big);
    }
    if (free || from) {
      if (from) {
        for (let i = 0; i <= ROWS; i++) R.th[i] += (from.th[i] - R.th[i]) * from.w;
        (cx += (from.x - cx) * from.w), (cz += (from.z / st.k - cz) * Math.max(0, from.w));
      }
      const c = Math.round((ROWS * s1) / (s1 - s0));
      const ds = (s1 - s0) / ROWS;
      (R.X[c] = cx + R.s[c] * Math.cos(R.th[c])), (R.Z[c] = cz - R.s[c] * Math.sin(R.th[c]));
      for (const d of [1, -1])
        for (let i = c + d; i >= 0 && i <= ROWS; i += d) {
          const t = (R.th[i] + R.th[i - d]) / 2;
          (R.X[i] = R.X[i - d] - Math.cos(t) * ds * d), (R.Z[i] = R.Z[i - d] + Math.sin(t) * ds * d);
        }
      R.stuck = 0;
    }
    (R.cx = cx), (R.cz = cz);
    return R;
  };
  /** 记住现在的样子，接下来 T 秒里慢慢换成新的姿势；bounce：会荡一下 */
  const morph = (st, T, bounce = false) => {
    let R = form(st);
    if (!R) (R = rowsOf(st)), R.th.fill(0), (R.cx = R.cz = 0);
    st.from = { th: R.th.slice(), x: R.cx, z: R.cz * st.k, w: 1, t: 0, T, bounce };
  };

  /* ── 场上有什么 ── */
  const sheet = { at: [0, 0], rot: 0, c: 1, pad: 0, on: true };
  const world = { desk: 0, go: 0 };
  const lamp = { x: 0, y: 0, tx: 0, ty: 0, t: 0 };
  let stack = []; // 从底下往上叠
  let homes = []; // 每个主体原来的那一张
  let stage = 'rest';
  let brush = 0; // 现在用哪种膜
  let chosen = null; // 换膜换的是哪张
  let alone = false; // 这一遍是自己演的，没人碰过
  let sat = 0; // 在桌上待了几秒
  let script = 0; // 正在照演示走（录视频、检查图）
  let spots = null; // 桌上怎么摆，窗口变了才重算
  const spot = (i) => (spots ||= plan())[i];
  let dice = kit.rng(spec.seed);
  const make = (kind, more) => {
    const st = { kind, at: [0, 0], z: 0, k: 0, rot: 0, film: spec.film, next: spec.film, wipe: -1, edge: 1, go: 1, fade: 1, run: -1, peel: null, free: null, from: null, todo: [], v: [0, 0], tilt: [0, 0], seed: dice() * 40, ...more };
    aim(st, more.n || [0.8, 0.6]);
    return st;
  };
  /** 贴纸在画上原来的位置。at：画拉远、挪开了多少，不写就照现在的 */
  const seat = (kind, { at, rot, c } = sheet) => {
    const [x, y] = kinds[kind].c;
    const k = (scale() * c) / S;
    const p = spin(rot, [(x - pic.w / 2) * k, (y - pic.h / 2) * k]);
    return { at: [at[0] + p[0], at[1] + p[1]], k, rot };
  };
  /** 从哪儿揭起最顺手：左上那一带里挑头上最尖的角 */
  const corners = kinds.map(({ line, big }) => {
    let best = [9, [0.8, 0.6]];
    for (let a = 0.12; a < 1.45; a += 0.09) {
      const n = [Math.cos(a), Math.sin(a)];
      const s = line.map(([x, y]) => x * n[0] + y * n[1]);
      const low = Math.min(...s);
      const tip = line.filter((_, i) => s[i] < low + big * 0.1).map(([x, y]) => y * n[0] - x * n[1]);
      const score = (Math.max(...tip) - Math.min(...tip)) / big + Math.abs(a - 0.7) * 0.25;
      if (score < best[0]) best = [score, n];
    }
    return best[1];
  });

  /* ── 慢慢变、过一会儿再做 ── */
  let tweens = [];
  let later = [];
  const go = (o, k, to, T, { wait = 0, by = ease, done } = {}) => tweens.push({ o, k, to, T, t: -wait, by, done });
  const after = (t, f) => later.push({ t, f });
  const stepTweens = (dt) => {
    for (const w of tweens) {
      w.t += dt;
      if (w.t < 0) continue;
      w.from ??= w.o[w.k];
      w.o[w.k] = mix(w.from, w.to, w.by(clamp(w.t / w.T)));
      if (w.t >= w.T) (w.o[w.k] = w.to), (w.over = true), w.done?.();
    }
    tweens = tweens.filter((w) => !w.over);
    for (const l of later) l.t -= dt;
    const now = later.filter((l) => l.t <= 0);
    later = later.filter((l) => l.t > 0);
    for (const l of now) l.f();
  };
  const slowIn = (t) => t * t * (2 - t);
  const slowOut = (t) => 1 - (1 - t) ** 3;
  const smooth = (t) => t * t * (3 - 2 * t);
  const pop = (t) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2; // 冲过头一点再回来

  /* ── 声音：全是真录音，跟着动作走 ── */
  const A = spec.sounds;
  const { dice: chance } = kit.sound;
  const pan = (st) => clamp((st.at[0] / room.w) * 1.4, -0.7, 0.7);
  const body = (st) => clamp((st.k * kinds[st.kind].big) / 0.5, 0.45, 1.1); // 大张的响一点
  /** 放一段，正好 T 秒后放完：揭到头那「啪」的一下，要和松脱对上 */
  const until = ([id, vol], T, { gain = 1, ...o }) => {
    const { takes } = A.clips[id];
    const n = Math.floor(chance() * takes.length);
    const long = takes[n][2];
    kit.sound.play('clip', { id, n, gain: gain * vol, wait: Math.max(0, T - long), at: Math.max(0, long - T), ...o });
  };
  const noise = {
    cut: (st) => kit.sound.shot(A.sheet, { gain: 0.16, rate: 1.7, pan: pan(st) }),
    pop: (st) => kit.sound.shot(A.pat, { gain: 0.3 * body(st), rate: 1.5, pan: pan(st) }),
    /** 揭开了多少就响多少下：慢了是一小下一小下，快了连成一片 */
    pull(st, more, dt) {
      st.due = (st.due || 0) + Math.max(0, more);
      if (st.due < 0.022) return;
      const fast = clamp(more / Math.max(dt, 1e-3) / 1.6);
      st.due = 0;
      const [id, vol] = A.tack;
      kit.sound.play('clip', { id, n: 1, at: fast > 0.5 ? 0.78 + 0.3 * chance() : 0.55 * chance(), dur: 0.05, gain: vol * (0.35 + 0.45 * fast) * (st.home ? 1 : 0.5), rate: 0.92 + 0.2 * chance(), pan: pan(st) });
    },
    tear: (st, T) => until(A.off, T, { gain: st.gone ? 0.25 : 0.8, pan: pan(st) }),
    loose: (st) => until(A.off, 0.16, { gain: 0.8, pan: pan(st) }),
    stick(st, soft = 1) {
      kit.sound.shot(A.pat, { gain: 0.8 * body(st) * soft, pan: pan(st) });
      if (st.home) kit.sound.shot(A.rub, { gain: 0.5 * soft, wait: 0.06, pan: pan(st) });
    },
    slide: () => kit.sound.shot(A.sheet, { gain: 0.6 }),
    film: () => kit.sound.shot(A.rub, { gain: 0.7 }),
  };

  /* ── 一张贴纸会做的几件事。每件一共 T 秒，run(p) 说走到几成时什么样 ── */
  const raise = (st) => {
    stack = stack.filter((o) => o !== st);
    stack.push(st);
  };
  const lamOf = (st) => 0.085 * kinds[st.kind].big;
  /** 揭：捏着角往 n 方向拉。起头慢，先抠起一个角；中间匀着拉；最后一下松脱 */
  const tear = (st, T) => ({
    T,
    start() {
      raise(st);
      st.peel = { f: st.ex[0], lam: lamOf(st), A: OVER };
      noise.tear(st, T);
    },
    run(p, dt) {
      const q = p < 0.3 ? 0.09 * (p / 0.3) ** 1.6 : 0.09 + 0.91 * ((p - 0.3) / 0.7) ** 1.45;
      const was = st.peel.f;
      st.peel.f = mix(st.ex[0], st.ex[1], 1.02 * q);
      if (!st.gone && p < 0.85) noise.pull(st, (st.peel.f - was) * st.k, dt);
    },
    end: () => loosen(st),
  });
  /** 离了底纸：整张弹平，翻到正面。位置改从这时的中心算起 */
  const loosen = (st) => {
    const R = form(st);
    morph(st, 0.62, true);
    const p = spin(st.rot, [st.n[0] * R.cx * st.k, st.n[1] * R.cx * st.k]);
    st.at = [st.at[0] + p[0], st.at[1] + p[1]];
    st.z = Math.max(0.02, R.cz * st.k);
    st.from.x = 0;
    st.peel = null;
    st.free = { roll: 0, bend: 0 };
    st.v = [0, 0];
  };
  /** 在空中飞到 to()：{ at, k, rot, z } */
  const fly = (st, T, to, { high = 0.3, arc = 0 } = {}) => {
    let [A, B] = [];
    return {
      T,
      start: () => ((A = { at: st.at, k: st.k, rot: st.rot, z: st.z }), (B = to())),
      run(p) {
        const e = ease(p);
        const [dx, dy] = [B.at[0] - A.at[0], B.at[1] - A.at[1]];
        const side = Math.sin(Math.PI * p) * arc;
        st.at = [A.at[0] + dx * e - dy * side, A.at[1] + dy * e + dx * side];
        st.k = mix(A.k, B.k, e);
        st.rot = mix(A.rot, B.rot, e);
        st.z = mix(A.z, B.z, e) + high * Math.sin(Math.PI * e) * (1 - 0.35 * p);
      },
    };
  };
  const wait = (T) => ({ T: Math.max(T, 1e-3), run() {} });
  /** 贴下去：一条边先碰到，一路抹到另一头 */
  const press = (st, T = 0.36) => {
    let from;
    let hit = false;
    return {
      T,
      start() {
        raise(st);
        morph(st, 0.16);
        st.free = null;
        const lam = 0.2 * (st.ex[1] - st.ex[0]);
        const f = curl(LAY);
        let u = 0.5; // 从现在的高度接着往下落
        while (u < 12 && f(u, P3)[1] * lam * st.k < st.z) u += 0.05;
        from = Math.max(u * lam, st.ex[1] + 0.3 * lam);
        st.peel = { f: from, lam, A: LAY };
      },
      run(p) {
        const [s0, s1] = st.ex;
        st.peel.f = mix(from, s0 - 0.02 * (s1 - s0), p * p * (1.9 - 0.9 * p));
        st.peel.A = LAY * (1 - 0.35 * p);
        if (!hit && st.peel.f < s1 + 0.6 * st.peel.lam) (hit = true), noise.stick(st);
      },
      end: () => settle(st),
    };
  };
  const settle = (st) => {
    st.peel = st.free = st.from = null;
    st.z = 0;
    st.tilt = [0, 0];
    emboss();
  };
  const stepSticker = (st, dt) => {
    if (st.from) {
      const m = st.from;
      const p = (m.t += dt) / m.T;
      m.w = m.bounce ? Math.exp(-3.4 * p) * Math.cos(3.9 * p) * (1 - ease((p - 1.2) / 0.7)) : 1 - ease(p);
      if (p >= (m.bounce ? 1.9 : 1)) st.from = null;
    }
    if (st.wipe >= 0 && (st.wipe += dt / 0.6) >= 1) (st.film = st.next), (st.wipe = -1);
    const old = st.at;
    for (let left = dt; st.todo.length; left = 0) {
      const a = st.todo[0];
      if (a.t === undefined) (a.t = 0), a.start?.();
      a.t += left;
      const p = Math.min(1, a.t / a.T);
      a.run(p, dt);
      if (p < 1) break;
      st.todo.shift();
      a.end?.();
    }
    if (st.free && dt) {
      // 软的东西跟不上手：中间先走，两头落在后面
      const f = 1 - Math.exp(-dt * 9);
      st.v = st.v.map((v, i) => v + ((st.at[i] - old[i]) / dt - v) * f);
      const [lx, ly] = spin(-st.rot, st.v);
      const along = lx * st.n[0] + ly * st.n[1];
      st.free.bend = clamp(along * 0.34, -0.8, 0.8);
      st.free.roll = clamp(-along * 0.16, -0.5, 0.5);
      st.tilt = [clamp(st.v[1] * 0.1, -0.3, 0.3), clamp(st.v[0] * -0.1, -0.3, 0.3)];
    }
  };
  const still = (st) => !st.peel && !st.free && !st.todo.length;

  /* ── 压着别的贴纸边的地方，膜会鼓出一道棱：垫在底下的都画进一张高低图 ── */
  const emboss = () => {
    for (const [i, st] of stack.entries()) {
      const reach = (o) => 0.5 * Math.hypot(...kinds[o.kind].wide) * o.k;
      const under = stack.slice(0, i).filter((o) => still(o) && Math.hypot(o.at[0] - st.at[0], o.at[1] - st.at[1]) < reach(o) + reach(st));
      const key = under.map((o) => [o.kind, ...o.at, o.k, o.rot].map((v) => v.toFixed(3)).join()).join(';');
      if ((st.over || '') === key) continue;
      st.over = key;
      st.bump = look.emboss(st.bump, st, kinds, under, S);
    }
  };

  /* ── 桌上怎么摆 ── */
  const plan = () => {
    const most = Math.max(...kinds.map((K) => K.big));
    const n = kinds.length;
    const list = kinds.map((K, i) => ({
      bubbles: K.bubbles,
      big: K.big,
      part: (K.big / most) ** 0.35,
      at: n > 1 ? [((K.c[0] / pic.w - 0.5) * room.w) / 2, ((K.c[1] / pic.h - 0.5) * room.h) / 2] : [0, 0],
      rot: n > 1 ? [-0.09, 0.06, 0.1, -0.05, 0.04, -0.1][i % 6] : -0.06,
    }));
    // 底下留一条给换膜的小圆和提示
    const low = kit.ui ? (76 * kit.dpr) / S : 0;
    return stickerPack(list, room.w, room.h - low, n > 1 ? {} : { edge: 0.06 }).map((p) => ({ ...p, at: [p.at[0], p.at[1] - low / 2] }));
  };
  /** 再贴一张 */
  const slap = (at, kind, film, k, rot, T = 0.3) => {
    const st = make(kind, { at, z: 0.34, k: k / kinds[kind].big, rot, film, next: film, n: corners[kind], free: { roll: 0, bend: 0 } });
    stack.push(st);
    st.todo = [press(st, T)];
    chosen = st;
    const extra = stack.filter((o) => !o.home && !o.gone);
    if (extra.length > (kit.low ? 18 : 30)) toss(extra[0], 0);
    return st;
  };
  /** 揭掉、甩出画面 */
  const toss = (st, i) => {
    const a = Math.atan2(st.at[1], st.at[0] + 0.01);
    const far = { at: [Math.cos(a) * (room.w + 1), Math.sin(a) * (room.h + 1)], k: st.k, rot: st.rot + (i % 2 ? 1 : -1), z: 0.4 };
    st.todo = [wait(0.03 * i), tear(st, 0.32), fly(st, 0.7, () => far, { high: 0.2 })];
    st.gone = true;
  };
  /** 一口气贴满：哪儿空贴哪儿，别盖住主角的脸 */
  const fill = (count, T, films) => {
    const spots = homes.map((st) => [...st.at, 0.55]);
    for (let i = 0; i < count; i++) {
      let best = null;
      for (let t = 0; t < 24; t++) {
        const p = [(dice() - 0.5) * room.w * 1.04, (dice() - 0.5) * room.h * 1.04];
        const near = Math.min(...spots.map(([x, y, w]) => Math.hypot(p[0] - x, p[1] - y) / (w || 0.3)));
        if (!best || near > best[1]) best = [p, near];
      }
      spots.push([...best[0], 0.3]);
      const kind = i % kinds.length;
      const film = films[i % films.length];
      const [size, rot] = [0.3 + 0.12 * dice(), (dice() - 0.5) * 0.9];
      after((T * i) / count, () => slap(best[0], kind, film, size, rot, 0.24));
    }
  };

  /* ── 换膜的那排小圆 ── */
  const FILMS = ['gloss', 'matte', 'holo', 'glitter', 'dome'];
  const row = Object.assign(document.createElement('div'), { id: 'films' });
  row.setAttribute('role', 'group');
  const dots = FILMS.map((name, i) => {
    const b = document.createElement('button');
    b.className = name;
    b.title = b.ariaLabel = kit.t(name);
    b.addEventListener('click', () => (kit.wake(), dress(i)));
    row.append(b);
    return b;
  });
  document.body.append(row);
  let seen = 0; // 露出来几成
  const show = (dt) => {
    const to = clamp(seen + (stage === 'desk' ? dt : -dt) / 0.3);
    if (to !== seen) row.style.opacity = seen = to;
  };
  const mark = () => {
    row.classList.toggle('on', stage === 'desk');
    dots.forEach((b, i) => b.setAttribute('aria-pressed', i === brush));
  };
  /** 换一种膜：从左上往右下刮过去。换的是刚碰过的那张 */
  const dress = (film, list) => {
    if (stage !== 'desk') return;
    brush = film;
    for (const st of list || (chosen && !chosen.gone ? [chosen] : homes)) {
      if (st.next === film) continue;
      if (st.wipe >= 0) st.film = st.next;
      st.next = film;
      st.wipe = 0;
    }
    noise.film();
    mark();
  };

  /* ── 一幕一幕 ── */
  const HOLD = 0.9; // 画拉远到几成
  const reset = () => {
    tweens = [];
    later = [];
    Object.assign(sheet, { at: [0, 0], rot: 0, c: 1, pad: 0, on: true });
    Object.assign(world, { desk: 0, go: 0 });
    Object.assign(lamp, { x: 0, y: 0, tx: 0, ty: 0, t: 0 });
    dice = kit.rng(spec.seed);
    for (const st of stack) st.bump?.drop();
    homes = kinds.map((_, i) => make(i, { home: true, edge: 0, go: 0, fade: 0, n: corners[i], ...seat(i) }));
    stack = [...homes];
    stage = 'rest';
    brush = spec.film;
    chosen = homes.length === 1 ? homes[0] : null;
    grab = null;
    kit.main(kit.t('make'), begin);
    kit.tone();
    mark();
  };
  /** 裁：一点光沿着外形走一圈，白边从主体边上长出来，盖上膜 */
  const begin = () => {
    if (stage !== 'rest') return;
    stage = 'cut';
    kit.main('');
    go(sheet, 'c', HOLD, 1.5);
    go(world, 'desk', 1, 1.2);
    go(world, 'go', 1, 1.6, { wait: 0.2 });
    go(sheet, 'pad', 1, 1, { wait: 0.1, by: slowOut });
    const gap = Math.min(0.16, 0.6 / homes.length);
    for (const [i, st] of homes.entries()) {
      const w = 0.35 + gap * i;
      st.run = 0;
      go(st, 'run', 1, 1.05, { wait: w, by: smooth });
      go(st, 'fade', 1, 0.3, { wait: w + 0.8 });
      go(st, 'edge', 1, 0.55, { wait: w + 0.85, by: pop });
      go(st, 'go', 1, 0.8, { wait: w + 0.95 });
      after(w, () => noise.cut(st));
      after(w + 0.95, () => noise.pop(st));
    }
    after(0.35 + gap * homes.length + 1.7, () => {
      stage = 'sheet';
      const mine = kit.acted && !alone && !script; // 他自己点开的：留一会儿，等他亲手揭
      if (mine) kit.hint(kit.t('pull'));
      kit.main(kit.t('peel'), () => leave());
      after(mine ? 2.6 : 0.35, () => stage === 'sheet' && !grab && leave());
    });
  };
  /** 一张张揭下来，底纸抽走，贴到桌上。first：手里已经捏着的那张 */
  const leave = (first) => {
    if (stage !== 'sheet') return;
    stage = 'leave';
    kit.hint('');
    kit.main('');
    const rest = homes.filter((st) => st !== first);
    let end = 0.02;
    const off = new Map();
    rest.forEach((st, i) => {
      const hero = !first && i === 0;
      const at = hero ? 0 : first ? 0.12 * i : 1.0 + 0.3 * (i - 1);
      const T = hero ? (rest.length > 1 ? 1.8 : 2.1) : 0.95;
      off.set(st, at + T);
      end = Math.max(end, at + T);
      st.todo = [wait(at), tear(st, T)];
    });
    homes.forEach((st, i) => {
      const T = Math.max(1, end + 0.62 - (off.get(st) || 0) + i * 0.1);
      st.todo.push(fly(st, T, () => ({ ...spot(i), z: 0.16 }), { high: 0.2, arc: 0.06 }), press(st));
    });
    after(end, () => {
      noise.slide();
      go(sheet.at, 0, -room.w / 2 - (0.6 * pic.w * scale()) / S - 0.2, 0.85, { by: slowIn });
      go(sheet.at, 1, -0.25, 0.85);
      go(sheet, 'rot', -0.16, 0.85, { done: () => (sheet.on = false) });
    });
    after(end + 0.62 + homes.length * 0.1 + 0.75, () => {
      stage = 'desk';
      sat = 0;
      kit.main(kit.t('back'), home);
      if (kit.acted) kit.hint(kit.t('desk'), 5);
      kit.tone(false);
      mark();
      if (spec.once) kit.tell('done');
    });
  };
  /** 都贴回画里去 */
  const home = () => {
    if (stage !== 'desk') return;
    stage = 'back';
    grab = null;
    later = []; // 还没贴下去的不贴了
    kit.main('');
    kit.hint('');
    mark();
    const extra = stack.filter((st) => !st.home && !st.gone);
    extra.forEach(toss);
    const t0 = extra.length ? 0.35 : 0;
    const gap = Math.min(0.12, 0.5 / homes.length);
    homes.forEach((st, i) => {
      aim(st, corners[st.kind]);
      if (st.film !== spec.film || st.next !== spec.film) (st.next = spec.film), (st.wipe = 0);
      const there = () => ({ ...seat(st.kind, { at: [0, 0], rot: 0, c: HOLD }), z: 0.14 });
      st.todo = [wait(t0 + gap * i), tear(st, 0.55), fly(st, 1.05, there, { high: 0.22, arc: -0.05 }), press(st)];
    });
    after(t0 + 0.5, () => {
      noise.slide();
      Object.assign(sheet, { on: true, c: HOLD, rot: 0.14, at: [room.w / 2 + (0.6 * pic.w * scale()) / S + 0.2, -0.2] });
      go(sheet.at, 0, 0, 0.9, { by: slowOut });
      go(sheet.at, 1, 0, 0.9, { by: slowOut });
      go(sheet, 'rot', 0, 0.9, { by: slowOut });
    });
    after(t0 + gap * homes.length + 2.1, () => {
      stage = 'heal';
      stack = [...homes];
      for (const st of homes) {
        go(st, 'edge', 0, 0.6, { by: smooth });
        go(st, 'go', 0, 0.7);
        go(st, 'fade', 0, 0.35, { wait: 0.42 });
      }
      go(world, 'go', 0, 0.9, { wait: 0.1 });
      go(world, 'desk', 0, 0.9, { wait: 0.25 });
      go(sheet, 'pad', 0, 0.8, { wait: 0.15 });
      go(sheet, 'c', 1, 1.0, { wait: 0.15 });
      after(1.2, () => (reset(), kit.tell('done')));
    });
  };

  /* ── 手 ── */
  let grab = null;
  const hand = (p) => {
    const m = mid();
    return [(p.px - m[0]) / S, (p.py - m[1]) / S];
  };
  /** 点到了哪张：从最上面那张往下找 */
  const hit = (p) => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const st = stack[i];
      if (st.gone || st.fade <= 0) continue;
      const [x, y] = spin(-st.rot, [(p[0] - st.at[0]) / st.k, (p[1] - st.at[1]) / st.k]);
      const { line } = kinds[st.kind];
      let inside = false;
      for (let a = 0, b = line.length - 1; a < line.length; b = a++) {
        const [[ax, ay], [bx, by]] = [line[a], line[b]];
        if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
      }
      if (inside) return st;
    }
    return null;
  };
  const stepHand = (dt) => {
    if (!grab?.st) return;
    const { st, p0, p } = grab;
    const d = [p[0] - p0[0], p[1] - p0[1]];
    const D = Math.hypot(...d);
    if (grab.mode === 'touch' && D > 0.014 && (still(st) || st.free)) {
      st.todo = [];
      raise(st);
      kit.hint('');
      if (st.free) return void (grab.mode = 'hold');
      grab.mode = 'pull';
      aim(st, spin(-st.rot, d));
      st.peel = { f: st.ex[0], lam: lamOf(st), A: OVER };
      emboss();
    }
    if (grab.mode === 'pull') {
      // 往哪边拉就从对面的边揭起。刚开始方向不稳，拉长了再跟紧
      const n = spin(-st.rot, d);
      const l = Math.hypot(...n) || 1;
      const f = (1 - Math.exp(-dt * 10)) * clamp(D * 6);
      aim(st, [mix(st.n[0], n[0] / l, f), mix(st.n[1], n[1] / l, f)]);
      const to = st.ex[0] + pulled((D * 1.3) / st.k / st.peel.lam) * st.peel.lam; // 手拉一分，揭开的比一分多一点：手机上地方小
      const was = st.peel.f;
      st.peel.f += (to - st.peel.f) * (1 - Math.exp(-dt * 26));
      const done = (st.peel.f - st.ex[0]) / (st.ex[1] - st.ex[0]);
      noise.pull(st, (st.peel.f - was) * st.k, dt);
      if (done > 0.5) loosen(st), noise.loose(st), (grab.mode = 'hold');
    }
    if (grab.mode === 'hold') {
      // 提在手里：跟着手走，手指别挡住它
      const f = 1 - Math.exp(-dt * 13);
      const up = kit.touch ? 0.18 * kinds[st.kind].big * st.k : 0;
      st.at = [mix(st.at[0], p[0], f), mix(st.at[1], p[1] - up, f)];
      st.z = mix(st.z, 0.2, 1 - Math.exp(-dt * 6));
      st.rot = mix(st.rot, clamp(st.v[0] * 0.12, -0.35, 0.35), 1 - Math.exp(-dt * 5));
    }
  };
  const letGo = () => {
    const g = grab;
    grab = null;
    if (!g?.st) return;
    const { st, mode } = g;
    if (mode === 'pull') {
      // 没揭过一半：手一松又贴回去
      const { f, lam } = st.peel;
      const from = f;
      st.todo = [{ T: 0.26, run: (p) => (st.peel = { f: mix(from, st.ex[0] - lam * 0.2, slowIn(p)), lam, A: OVER }), end: () => (settle(st), noise.stick(st, 0.5)) }];
      if (stage === 'sheet') after(1.4, () => stage === 'sheet' && !grab && leave());
    } else if (mode === 'hold') {
      if (stage === 'sheet') return leave(st);
      const lim = [room.w / 2, room.h / 2];
      const to = st.at.map((v, i) => clamp(v + st.v[i] * 0.08, -lim[i], lim[i]));
      st.todo = [fly(st, 0.16, () => ({ at: to, k: st.k, rot: st.rot, z: 0.12 }), { high: 0 }), press(st, 0.3)];
      st.moved = true;
      chosen = st;
    } else {
      chosen = st; // 点一下：接下来换的就是这张的膜
      brush = st.next;
      mark();
    }
  };

  /* ── 画 ── */
  const verts = new Float32Array((ROWS + 1) * 8);
  const strip = kit.buffer(verts, gl.DYNAMIC_DRAW);
  const bent = kit.vao([[0, strip, 4, { stride: 16 }]]);
  const two = kit.buffer(new Float32Array(16), gl.DYNAMIC_DRAW);
  const flat = kit.vao([[0, two, 4, { stride: 16 }]]);
  const send = (buf, data) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  };
  const upload = (R) => {
    for (let i = 0; i <= ROWS; i++) {
      const j = i * 8;
      (verts[j] = verts[j + 4] = R.s[i]), (verts[j + 1] = verts[j + 5] = R.X[i]), (verts[j + 2] = verts[j + 6] = R.Z[i]), (verts[j + 3] = verts[j + 7] = R.th[i]);
    }
    send(strip, verts);
  };
  /** 平着转 rot，再照 tilt 歪一点。按列 */
  const turn = (rot, [tx, ty]) => {
    const [c, s, cx, sx, cy, sy] = [Math.cos(rot), Math.sin(rot), Math.cos(tx), Math.sin(tx), Math.cos(ty), Math.sin(ty)];
    return [cy * c + sy * sx * s, cx * s, -sy * c + cy * sx * s, -cy * s + sy * sx * c, cx * c, sy * s + cy * sx * c, sy * cx, -sx, cy * cx];
  };
  const vals = (st) => {
    const K = kinds[st.kind];
    const m = mid();
    const reach = K.wide[0] * 0.4 + K.wide[1] * 0.3 + K.big * 0.1;
    const p = st.wipe;
    return {
      ...K.set,
      uN: st.n,
      uT: [st.ex[2], st.ex[3]],
      uM: turn(st.rot, st.tilt),
      uAt: [m[0] + st.at[0] * S, m[1] + st.at[1] * S, 0],
      uK: st.k * S,
      uFall: [0, 0, 0],
      uEdge: st.edge,
      uFade: st.fade,
      uGo: st.go,
      uSeed: st.seed,
      uTall: 1 + 1.4 * mix(+(st.film === 4), +(st.next === 4), p >= 0 ? p : 0),
      uFilm: st.film,
      uNext: st.next,
      uBend: 0,
      uFront: st.peel ? st.peel.f : -1e6,
      uWipe: p >= 0 ? [0.8, 0.6, mix(-reach, reach, p), Math.sin(Math.PI * p) ** 0.5] : [0.8, 0.6, -1e6, 0],
      uBump: st.bump || look.none,
      uRidge: st.bump && still(st) ? 1 : 0,
    };
  };
  const quad = (P, v) => {
    P.set(v);
    gl.bindVertexArray(null);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
  const ruled = (P, v, a) => {
    if (ROWS - a < 1) return;
    P.set(v);
    gl.bindVertexArray(bent);
    gl.drawArrays(gl.TRIANGLE_STRIP, a * 2, (ROWS - a + 1) * 2);
    gl.bindVertexArray(null);
  };
  const shadow = kit.target(8, 8);
  const paint = () => {
    kit.screen();
    gl.disable(gl.BLEND);
    const { x, y, w, h } = kit.view;
    if (stage === 'rest') {
      gl.clearColor(...bg, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      look.plain.full({ uSrc: bare, uBox: [x, kit.H - y - h, w, h], uBg: bg });
      return;
    }
    const m = mid();
    const swing = lamp.t * 0.5;
    const L = { uMid: m, uS: S, uE: 2.7 * Math.max(room.w, room.h) * S, uWin: [-0.19 + lamp.x + 0.05 * Math.sin(swing), -0.23 + lamp.y + 0.04 * Math.sin(swing * 0.73 + 1), Math.cos(-0.34), Math.sin(-0.34)], uRes: [kit.W, kit.H] };
    const paper = { uSheet: [m[0] + sheet.at[0] * S, m[1] + sheet.at[1] * S, Math.cos(sheet.rot), Math.sin(sheet.rot)], uSize: [pic.w, pic.h], uKs: scale() * sheet.c, uPad: sheet.pad * spec.margin };
    look.desk.full({ ...L, ...paper, uDesk: spec.desk, uBg: bg, uOn: world.desk, uShow: sheet.on ? 1 : 0 });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (sheet.on) {
      quad(look.sheet, { ...L, ...paper, uArt: bare, uGo: world.go });
      for (const st of homes) if (!still(st)) quad(look.hole, { ...L, ...vals({ ...st, ...seat(st.kind), tilt: [0, 0] }), uGo: 1 });
    }
    // 贴着的，从底下往上
    const up = [];
    for (const st of stack) {
      if (st.fade <= 0) continue;
      const R = form(st);
      const v = vals(st);
      if (!R || R.stuck > 1) {
        quad(look.hug, { ...L, ...v, uGo: st.go * st.fade * (st.home && sheet.on ? 0.5 : 1) });
        const [s0, s1] = [R ? Math.max(st.ex[0], st.peel.f) : st.ex[0], st.ex[1]];
        send(two, Float32Array.of(s1, s1, 0, 0, s1, s1, 0, 0, s0, s0, 0, 0, s0, s0, 0, 0));
        face.set({ ...L, ...v });
        gl.bindVertexArray(flat);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
      }
      if (R) up.push([st, v, R]);
    }
    // 翘起来的：影子一起落下去，再画它们自己
    if (up.length) {
      shadow.size(kit.W / 4, kit.H / 4).bind();
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.blendEquation(gl.MAX);
      for (const [, v, R] of up) upload(R), ruled(cast, { ...L, ...v, uFall: [0.32, 0.46, 1] }, Math.max(0, R.stuck - 1));
      gl.blendEquation(gl.FUNC_ADD);
      const soft = kit.soften(shadow, shadow.w, shadow.h, 2, 'fall');
      kit.screen();
      gl.enable(gl.BLEND);
      look.shade.full({ uShade: soft, uGo: 1 });
      for (const [st, v, R] of up) upload(R), ruled(face, { ...L, ...v, uBend: (st.peel ? st.peel.lam : 0.4 * kinds[st.kind].big) * st.k * S }, Math.max(0, R.stuck - 1));
    }
    for (const st of homes)
      if (st.run > 0 && st.run < 1) {
        const { ring } = kinds[st.kind];
        look.glint.set({ ...L, ...vals(st), uRun: st.run, uWide: 0.02 * S });
        gl.bindVertexArray(ring.vao);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, ring.n);
        gl.bindVertexArray(null);
      }
    gl.disable(gl.BLEND);
  };

  spot(0); // 先算好，揭的时候才不会顿一下
  reset();
  /* ── 演示：每件事在第几秒 ── */
  const T0 = 0.6;
  const onDesk = T0 + 0.35 + Math.min(0.16, 0.6 / kinds.length) * kinds.length + 1.7 + 0.35 + (kinds.length > 1 ? Math.max(1.8, 1.95 + 0.3 * (kinds.length - 2)) : 2.1) + 1.4 + 0.1 * kinds.length;
  const others = [2, 3, 4, 0].filter((f) => f !== spec.film);
  const beats = [[T0, begin]];
  if (!spec.once) {
    [0.9, 2.7, 4.4].forEach((t, i) => beats.push([onDesk + t, () => dress(others[i], homes)]));
    beats.push([onDesk + 6.0, () => fill(16, 1.9, [2, 0, 3, 1, 4, 2, 3])], [onDesk + 9.4, home]);
  }
  return {
    step(dt) {
      script = Math.max(0, script - 1);
      stepTweens(dt);
      show(dt);
      if (stage !== 'rest') {
        stepHand(dt);
        for (const st of [...stack]) stepSticker(st, dt);
        if (sheet.on && stage !== 'desk') for (const st of homes) if (still(st)) Object.assign(st, seat(st.kind));
        for (const st of stack) if (st.gone && !st.todo.length) st.bump?.drop();
        stack = stack.filter((st) => !st.gone || st.todo.length);
        const f = 1 - Math.exp(-dt * 5);
        (lamp.x += (lamp.tx - lamp.x) * f), (lamp.y += (lamp.ty - lamp.y) * f);
        lamp.t += dt;
      }
      if (stage === 'rest' && kit.due(spec.auto)) (alone = true), begin();
      else if (stage === 'desk' && (sat += dt) > 7 && alone && !spec.once) home();
    },
    paint,
    rest: reset,
    move(at) {
      const p = hand(at);
      (lamp.tx = clamp(p[0] / room.w, -0.6, 0.6) * 0.6), (lamp.ty = clamp(p[1] / room.h, -0.6, 0.6) * 0.6);
      if (grab) grab.p = p;
      if (!kit.touch) kit.cv.style.cursor = grab ? 'grabbing' : stage === 'rest' ? 'pointer' : (stage === 'desk' || stage === 'sheet') && hit(p) ? 'grab' : '';
    },
    press(at) {
      const p = hand(at);
      alone = false;
      if (stage === 'rest') return begin();
      if (stage !== 'desk' && stage !== 'sheet') return;
      grab = { st: hit(p), p0: p, p, mode: 'touch' };
      if (!grab.st && stage === 'desk') grab.empty = true;
    },
    release() {
      if (grab?.empty && Math.hypot(grab.p[0] - grab.p0[0], grab.p[1] - grab.p0[1]) < 0.02) slap(grab.p, Math.floor(dice() * kinds.length), brush, 0.42, (dice() - 0.5) * 0.7);
      letGo();
    },
    async size(settled) {
      const old = room;
      measure();
      spots = null;
      for (const st of stage === 'rest' ? [] : stack) if (!st.home || !sheet.on) (st.at = [(st.at[0] * room.w) / old.w, (st.at[1] * room.h) / old.h]);
      if (stage === 'rest') for (const st of homes) Object.assign(st, seat(st.kind));
      if (stage === 'desk') homes.forEach((st, i) => st.moved || st === grab?.st || Object.assign(st, spot(i))); // 他没挪过的，照新的窗口重新摆
      if (!settled || (bare.w === kit.view.w && bare.h === kit.view.h)) return;
      const was = bare;
      bare = await kit.first({ filter: 'mip' });
      was.drop();
    },
    quiet: () => stage === 'rest',
    demo: {
      seconds: onDesk + (spec.once ? 2.5 : 13.6),
      look: spec.once ? [T0 + 1.25, onDesk - 2.6, onDesk + 1.5] : [T0 + 1.25, onDesk - 2.6, onDesk + 2.2, onDesk + 5.6, onDesk + 8.8],
      run(t, dt) {
        script = 2;
        for (const [at, f] of beats) if (t < at && t + dt >= at) f();
      },
    },
    state: () => ({ stage, n: stack.length }),
  };
});
