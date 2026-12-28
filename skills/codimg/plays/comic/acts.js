/* 破格怎么演：一拍三分之二秒，一拍八张画。给一个时刻，说出那一刻镜头在哪、灯照哪、身后是什么、分没分格。
   演哪几样照抽到的那副牌（spec.deck）。全是算出来的，不记前一刻的样子，跳到哪儿都一样。长度以画的长边为 1 */
const comicActs = (kit, spec, aw, ah) => {
  const { clamp, mix } = kit;
  const { deck } = spec;
  const BEAT = 2 / 3;
  const dice = (...k) => {
    let h = 2166136261 ^ (spec.seed * 7919);
    for (const v of k) h = Math.imul(h ^ (v * 1000 + 17), 16777619);
    h ^= h >>> 13;
    h = Math.imul(h, 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const side = (...k) => dice(...k) * 2 - 1;
  const ease = (t) => ((t = clamp(t)), t * t * (3 - 2 * t));
  const out = (t) => 1 - (1 - clamp(t)) ** 4;
  /** 冲过头一点再回来 */
  const over = (t) => ((t = clamp(t) - 1), 1 + 2.9 * t * t * t + 1.9 * t * t);
  /** 别的宇宙各用一套墨（ink.mjs 里的第几套），每副牌先后次序不一样 */
  const sets = [1, 2, 3, 4, 6, 7, 8].sort((a, b) => dice(a, 91) - dice(b, 91));
  /** 从 a 拍到 b 拍，快进快出 */
  const during = (b, from, to, fade = 0.35) => Math.min(over(clamp((b - from) / fade)), 1 - ease((b - to + fade) / fade));

  /* ── 一轮怎么排 ── 二十四拍：头三拍照灯，然后四段戏，一段四拍，正好是镜头换一个机位的工夫；最后收一下，歇几拍 */
  const FROM = 4; // 第一轮从第几拍起
  const LOOP = 24;
  const KIND = { sweep: 'light', blinds: 'light', pulse: 'light', spray: 'back', burst: 'back', echo: 'back', dash: 'back', cosmic: 'back', splinter: 'back', drops: 'back', strips: 'cells', insets: 'cells', grid: 'cells', shards: 'cells', flash: 'place', collage: 'place', wash: 'place', sketch: 'place', glitch: 'last', cards: 'last' };
  const JUMPY = ['pulse', 'flash', 'glitch', 'cards']; // 一下一下换颜色、忽明忽暗的，怕晕的人面前不演
  const PLAN = [[deck.light, 0, 3], ...deck.acts.map((k, i) => [k, 3 + i * 4, i < 3 ? 7 + i * 4 : 18.5]), [deck.last, 18.5, 19.7]].filter(([k]) => k && !(kit.calm && JUMPY.includes(k)));
  /** 每样东西在自己那段里什么时候有动静：[第几拍, 响哪一声, 左右, 第几回, 整页晃多少]。有动静，镜头就往前顿一下 */
  const CUES = {
    sweep: [[0.3, 'pass', 0, 0]],
    blinds: [[0.05, 'slat', 0.3, 0]],
    pulse: [0, 0.67, 1.33, 2, 2.67].map((t, i) => [t + 0.02, 'hum', i % 2 ? 0.5 : -0.5, i % 2]),
    spray: [[0.02, 'spray', -0.3, 0], [1.4, 'puff', -0.5, 0], [1.62, 'puff', 0, 1], [1.84, 'puff', 0.5, 2]],
    burst: [[0.05, 'boom', 0, 0, 0.008], [2, 'boom', 0, 1, 0.005]],
    echo: [...[0.02, 0.2, 0.42, 0.72].map((t, i) => [t, 'stamp', i * 0.25 - 0.4, i, i ? 0 : 0.005]), ...[2.02, 2.2, 2.42, 2.72].map((t, i) => [t, 'stamp', 0, i + 1, i ? 0 : 0.005])],
    cosmic: [[0.02, 'surge', 0, 0, 0.006], [2, 'surge', 0, 1, 0.004]],
    dash: [[0.02, 'rush', -0.6, 0, 0.004], [2, 'rush', 0.6, 1, 0.004]],
    splinter: [[0.02, 'smash', 0, 0, 0.012], [2, 'turn', 0, 0, 0.005], [3.2, 'fly', 0, 0]],
    drops: [[0.02, 'gush', -0.4, 0, 0.005], [0.75, 'drip', 0.3, 0], [1.1, 'drip', -0.4, 1], [1.5, 'drip', 0.1, 2], [2.02, 'gush', 0.4, 1, 0.005], [2.8, 'drip', -0.2, 1], [3.15, 'drip', 0.4, 2]],
    strips: [[0.2, 'slap', -0.4, 0, 0.008], [1.2, 'slap', 0, 1, 0.008], [2.2, 'slap', 0.4, 2, 0.008], [3.75, 'fly', 0, 0]],
    grid: [...[0.02, 0.24, 0.46, 0.68, 0.9, 1.1].map((t, i) => [t, 'stick', (i % 3) * 0.4 - 0.4, i, i ? 0 : 0.005]), ...[2, 2.5, 3].map((t, i) => [t, 'click', 0, i, 0.004])],
    insets: [0.2, 1, 1.75, 2.5].map((t, i) => [t, 'slap', (i % 2) * 0.8 - 0.4, i % 3, 0.006]),
    shards: [[0.02, 'smash', 0, 0, 0.008], [1, 'shift', -0.3, 1, 0.004], [2, 'shift', 0.3, 2, 0.004], [3, 'shift', 0, 0]],
    flash: [0.5, 1, 1.5, 2].map((t, i) => [t, 'click', (i % 2) * 0.6 - 0.3, i]),
    collage: [...[0.02, 0.25, 0.5, 0.75].map((t, i) => [t, 'rip', i * 0.3 - 0.45, i, 0.003]), ...[1.4, 1.85, 2.25, 2.7].map((t, i) => [t, 'stick', (i % 2) * 0.8 - 0.4, i])],
    wash: [[0.02, 'pour', 0, 0]],
    sketch: [[0.05, 'write', -0.3, 0], [1.2, 'write', 0.3, 1]],
    glitch: [[0, 'glitch', 0, 0]],
    cards: [0, 0.4, 0.8].map((t, i) => [t + 0.02, 'click', 0, i, 0.006]),
  };
  // 手画的跟着身后的走，响在它们里头
  const PEN = {
    words: [[0.12, 'slap', 0, 1]],
    doodle: [[0.25, 'write', -0.4, 0], [1.25, 'write', 0.4, 1]],
    stickers: Array.from({ length: 7 }, (_, i) => [0.34 + i * 0.375, 'stick', ((i * 3) % 5) * 0.3 - 0.6, i]),
  };
  const cuesOf = (k) => CUES[k] || [];
  /** 翻页开场：每一页从第几拍翻起。一共三页，别加：翻得再快，一秒闪过三下，怕闪的人受不了 */
  const PAGES = [0.12, 1.08, 2.04];
  const OPEN = {
    plates: [0.02, 1, 2].map((t, i) => [t, 'roll', [-0.4, 0.4, 0][i], i]),
    tear: [0.2, 0.85, 1.45].map((t, i) => [t, 'rend', [-0.3, 0.2, 0][i], i]),
    pencil: [[0.02, 'roll', 0, 0], [0.4, 'write', -0.3, 0], [1.3, 'write', 0.3, 1], [2, 'puff', -0.4, 0], [2.3, 'puff', 0.3, 1], [2.6, 'puff', 0, 2]],
    flip: PAGES.map((t, i) => [t, 'leaf', 0.3 - i * 0.2, i]),
  };

  /* ── 镜头 ── 四拍换一个机位，甩过去，再慢慢漂 */
  const pose = (i, b) => {
    const l = i % 2 ? 1 : -1;
    const drift = (b - i * 4) / 4;
    return [
      l * (0.03 + 0.02 * dice(i, 1)) * (1 - 0.7 * drift),
      side(i, 2) * 0.014 + 0.008 * drift,
      0.03 + 0.09 * dice(i, 3) + 0.05 * drift,
      1.05 + 0.05 * dice(i, 4) + 0.025 * drift,
      l * (0.008 + 0.018 * dice(i, 5)) * (1 - 0.5 * drift),
    ];
  };
  const camera = (b) => {
    const i = Math.floor(b / 4);
    const t = kit.calm ? ease((b / 4 - i) * 1.6) : over((b - i * 4) / 0.6); // 怕晕的人面前不甩，慢慢挪
    const [p, q] = [pose(i - 1, b), pose(i, b)];
    return q.map((v, k) => mix(p[k], v, t));
  };

  /* ── 人 ── 每换一个机位，他也换一个架势：一张张地挪过去，不糊，身后留下前两张的影子 */
  const stance = (i) => (i < 0 ? [0, 0, 0] : [side(i, 31) * 0.016, -0.004 - 0.01 * dice(i, 32), side(i, 33) * 0.018]);
  const body = (b) => {
    if (b <= 0 || kit.calm) return [0, 0, 0];
    const i = Math.floor(b / 4);
    const t = over((b - i * 4) / 0.55);
    const [p, q] = [stance(i - 1), stance(i)];
    return q.map((v, k) => mix(p[k], v, t));
  };
  /** 他自己跳：背景一动不动，只有他一张张地挪，一秒二十四张，五张换一个落点。先乱后稳：一段戏开头跳得最凶，一拍多就站住。
      charge 是先左右晃几下，定住，临了朝镜头猛冲过来，越冲越快。返回 [横, 竖, 放大多少] */
  const hop = (T, end) => {
    const still = [0, 0, 1];
    const n = Math.floor(T * 24 + 1e-6); // 第几张
    const b = n / 24 / BEAT;
    if (kit.calm || !deck.gait || deck.gait === 'steady' || b < FROM || b >= end) return still;
    const c = (b - FROM) % LOOP;
    const [k, from, to] = PLAN.find(([, from, to]) => c >= from && c < to) || [];
    if (!k || !['back', 'light'].includes(KIND[k]) || JUMPY.includes(k)) return still; // 别的段落自己就在换样子，他再跳就晃眼了（用量闪.mjs 量过）
    const [s, len] = [c - from, to - from];
    const much = k === 'dash' ? 0.3 : KIND[k] === 'back' ? 1 : 0.65; // 速度线本来就快，跟着少跳一点
    if (deck.gait === 'jump') {
      let A = 0.024 * Math.exp(-s * 1.15);
      if (KIND[k] === 'back' && s >= 2) A = Math.max(A, 0.015 * Math.exp(-(s - 2) * 1.6));
      if (A < 0.0035) return still;
      // 五张换一个落点，头一张就挪过去大半，后面几张收住。每张都反着弹会一秒来回闪十二次，边线扫过的地方刺眼（用量闪.mjs 量过）
      const i = Math.floor((s * BEAT * 24 + 1e-6) / 5);
      const spot = (k) => {
        if (k < 0) return [0, 0];
        const a = dice(from, 34) * Math.PI + side(k, 36) * 0.6;
        const r = (0.7 + 0.3 * dice(k, 35)) * (k % 2 ? 1 : -1);
        return [Math.cos(a) * r, Math.sin(a) * r * 0.7];
      };
      const t = [0.55, 0.8, 0.93, 1, 1][Math.floor(s * BEAT * 24 + 1e-6) % 5];
      const [p, q] = [spot(i - 1), spot(i)];
      return [mix(p[0], q[0], t) * A * much, mix(p[1], q[1], t) * A * much, 1];
    }
    const m = Math.floor(s * BEAT * 12); // 晃是一秒十二张
    const sway = m < 7 ? [1, -0.9, 0.95, -0.7, 0.45, -0.3, 0.12][m] * 0.021 * much : 0;
    const go = KIND[k] === 'back' && !spec.scene ? clamp((s - len + 1.15) / 1.15) : 0;
    return [sway * (dice(from, 38) > 0.5 ? 1 : -1), 0, 1 + 0.4 * go ** 3];
  };
  /** 有东西砸下来，整页跟着晃一下。since 是砸下来以后过了几拍 */
  const jolt = (since, much) => (since < 0 || since > 0.6 || kit.calm ? 0 : much * Math.exp(-since * 6) * Math.cos(since * 8 * Math.PI));

  /* ── 画框 ── 往里收一圈，四条边都不太平 */
  const quad = (x0, y0, x1, y1, i, tilt = 0.014, slant = 0) => {
    const j = (k) => side(i, k) * tilt;
    return [
      [x0 + j(11) + slant, y0 + j(12)],
      [x1 + j(13) + slant, y0 + j(14)],
      [x1 + j(15) - slant, y1 + j(16)],
      [x0 + j(17) - slant, y1 + j(18)],
    ];
  };

  return {
    BEAT,
    out,
    ease,
    over,
    during,
    sets,
    PAGES,
    hop,
    /** T 秒时的样子；end 是第几拍收场（没有就一直演） */
    at(T, end = 1e9) {
      const b = T / BEAT;
      const bye = clamp((b - end) / 1.2);
      const r = Math.floor(Math.max(0, b - FROM) / LOOP); // 第几轮
      const c = b - FROM - r * LOOP; // 这一轮的第几拍
      const live = clamp((b - 3) / 0.5) * (1 - ease(bye * 1.4));
      const [x, y, z, w, a] = camera(Math.max(0, b - 3));
      const hit = Math.max(0, 1 - Math.abs(b - 3.12) / 0.35); // 黑版砸下来那一下
      const S = {
        b,
        open: b < 3 ? b : null, // 开场演到第几拍
        cam: [x * live, y * live, z * live, mix(1, w, live), a * live],
        frame: over((b - 3) / 0.55) * (1 - ease(bye * 1.4)),
        off: mix(0.02, 0.0062, over((b - 3) / 0.3)) + 0.012 * hit,
        bye,
        set: b >= 3 && b < 3.2 ? 1 : 0, // 用哪一套墨。黑版砸下来的那一张，只剩黑白
        lampA: 0,
        lampB: 0,
        bar: null,
        light: null,
        back: null,
        cells: null,
        place: null,
        last: null,
        hand: null, // 手画的那一样，跟着身后的走
        // 这一张画里人在哪，前一张、再前一张在哪
        body: [0, 0.14, 0.3].map((ago) => body(b - 3 - ago).map((v) => v * live)),
        bend: live * (0.007 * Math.sin(b * 0.9 + 1) + 0.004 * Math.sin(b * 1.7)),
        jolt: jolt(b - 3.1, 0.007),
      };
      // 灯：两盏绕着人走，亮一阵暗一阵
      const swing = b * 0.42 + 0.6;
      const on = clamp((b - 3.2) / 0.6) * (1 - bye);
      const [p, q] = [-2.5 + 0.75 * Math.sin(swing), -0.35 + 0.7 * Math.sin(swing * 0.8 + 2)];
      S.lampA = [Math.cos(p) * 0.93, Math.sin(p) * 0.93, 0.36, on * (0.72 + 0.28 * Math.sin(b * 1.9))];
      S.lampB = [Math.cos(q) * 0.95, Math.sin(q) * 0.95, 0.3, on * (0.75 + 0.25 * Math.sin(b * 1.3 + 2))];
      if (c < 0 || bye) return S;
      // 正在演的那几样：k 是哪样，t 是演到自己的第几拍，len 一共几拍，seed 每回都不一样
      let kick = 0;
      for (const [k, from, to] of PLAN) {
        if (c < from) continue;
        if (c < to) S[KIND[k]] = { k, t: c - from, len: to - from, round: r, seed: r * 5 + from };
        for (const [t, , , , much] of cuesOf(k)) {
          const since = c - from - t;
          if (since < 0) continue;
          if (KIND[k] !== 'cells') kick = Math.max(kick, Math.exp(-since * 5));
          if (much) S.jolt += jolt(since, much);
        }
      }
      const thick = (k) => k === 'splinter' || k === 'drops'; // 半空里已经有东西在飞，就别再贴一层，除非另一段也是
      if (S.back && deck.hand && (deck.hand === 'words' || !thick(S.back.k) || deck.back.every(thick))) S.hand = { ...S.back, k: deck.hand, by: S.back.k };
      if (S.place?.k === 'sketch') S.hand = { ...S.place, k: 'notes' };
      if (!kit.calm) S.cam[3] += 0.03 * kick;
      if (S.place?.k === 'flash') S.set = S.place.t >= 0.5 && S.place.t < 2.5 ? sets[(Math.floor(S.place.t * 2 - 1) + r * 4) % sets.length] : 0;
      if (S.light?.k === 'blinds') S.bar = [S.light.t * 0.55, 7.5, 0.34, -Math.min(ease(S.light.t / 0.5), 1 - ease((S.light.t - 2.5) / 0.5))];
      if (S.light?.k === 'pulse') {
        const f = S.light.t * 1.5; // 一秒两下多一点，一冷一热轮着来
        const go = f % 1 < 0.55;
        S.lampA[3] *= Math.floor(f) % 2 || !go ? 0.05 : 1.35;
        S.lampB[3] *= Math.floor(f) % 2 && go ? 1.35 : 0.05;
      }
      if (S.light?.k === 'sweep') S.bar = [mix(-0.3, aw + 0.4, S.light.t / 3), 0.07, 0.3, 1];
      return S;
    },
    /** 从 a 拍到 b 拍之间该响哪几声：[名字, 左右, 第几回] */
    cues(a, b) {
      const list = [];
      const hit = (k, ...what) => k > a && k <= b && list.push(what);
      for (const [t, ...how] of OPEN[deck.open]) hit(t, ...how);
      hit(3.06, 'slam', 0, 0);
      for (let i = Math.max(1, Math.floor((a - 3) / 4)); 3 + i * 4 <= b; i++) hit(3 + i * 4, 'whip', side(i, 41) * 0.5, i);
      for (let r = Math.max(0, Math.floor((a - FROM) / LOOP)); FROM + r * LOOP <= b; r++) for (const [k, from] of PLAN) for (const [t, ...how] of [...cuesOf(k), ...((KIND[k] === 'back' && PEN[deck.hand]) || [])]) hit(FROM + r * LOOP + from + t + 1e-3, ...how);
      return list;
    },
    /** 四段戏各在第几秒最好看，做检查图用 */
    best: PLAN.filter(([k]) => !['light', 'last'].includes(KIND[k])).map(([k, from]) => (FROM + from + ({ strips: 2.7, insets: 3.1, wash: 2.3, sketch: 2.7, collage: 2.4 }[k] || 1.6)) * BEAT),
    /** 只放一遍的，演完一轮就收 */
    LAST: FROM + 20.2,
    quad,
    dice,
    side,
  };
};
