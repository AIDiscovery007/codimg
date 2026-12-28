/* 破格里手画的几样：拟声大字、涂鸦、贴纸。都在一张透明的画布上现画，一秒十二张，每一张都重描一遍。长度以画的长边为 1 */
const comicHand = (kit, spec, acts, aw, ah, open) => {
  const { clamp, mix } = kit;
  const { dice, side, out, over, ease } = acts;
  const cv = document.createElement('canvas');
  const g = cv.getContext('2d');
  const M = 0.08; // 画布四边比画多出一圈
  const css = (c) => (typeof c === 'string' ? c : `rgb(${c.map((v) => Math.round(v * 255)).join()})`);
  const [HOT, COLD] = spec.neon.map(css);
  const [YELLOW, PAPER, INK, VIOLET] = ['#ffde29', '#f7f4ec', '#0d051a', '#6b1feb'];
  const [face, ...others] = spec.spots;

  /* ── 字 ── 刀切出来的大写字母：一个字母一两个多边形，挖空的写在 | 后面。高 10 */
  const ABC = {
    A: '2.6,0 5.8,0 8.6,10 5.6,10 5.2,8 3.3,8 2.9,10 0,10|3.6,5.9 4.9,5.9 4.25,2.9',
    B: '0,0 5.2,0 7.4,1.2 7.4,3.6 6.2,4.8 8,6 8,8.6 5.8,10 0,10|2.7,2.2 4.4,2.2 4.4,3.8 2.7,3.8|2.7,6 4.8,6 4.8,7.8 2.7,7.8',
    C: '2.2,0 7.6,0 7.6,2.8 3.4,2.8 2.8,3.4 2.8,6.6 3.4,7.2 7.6,7.2 7.6,10 2.2,10 0,8 0,2',
    D: '0,0 5,0 7.8,2.4 7.8,7.6 5,10 0,10|2.8,2.7 4.2,2.7 5,3.5 5,6.5 4.2,7.3 2.8,7.3',
    E: '0,0 7,0 7,2.7 2.9,2.7 2.9,3.8 6.2,3.8 6.2,6.2 2.9,6.2 2.9,7.3 7.2,7.3 7.2,10 0,10',
    F: '0,0 7,0 7,2.7 2.9,2.7 2.9,4 6.1,4 6.1,6.5 2.9,6.5 2.9,10 0,10',
    G: '2.2,0 7.6,0 7.6,2.7 3.4,2.7 2.8,3.4 2.8,6.6 3.4,7.3 5.1,7.3 5.1,6.5 4.1,6.5 4.1,4.3 7.9,4.3 7.9,10 2.2,10 0,8 0,2',
    H: '0,0 2.9,0 2.9,3.6 5.1,3.6 5.1,0 8,0 8,10 5.1,10 5.1,6.3 2.9,6.3 2.9,10 0,10',
    I: '0,0 3,0 3,10 0,10',
    J: '3.6,0 6.6,0 6.6,8 4.6,10 0,10 0,7.3 3.1,7.3 3.6,6.8',
    K: '0,0 2.9,0 2.9,3.4 5.1,0 8.3,0 5.4,4.6 8.6,10 5.3,10 2.9,6.2 2.9,10 0,10',
    L: '0,0 2.9,0 2.9,7.2 6.8,7.2 6.8,10 0,10',
    M: '0,10 0,0 3.2,0 4.9,4.2 6.6,0 9.8,0 9.8,10 7,10 7,4.8 5.6,8.2 4.2,8.2 2.8,4.8 2.8,10',
    N: '0,10 0,0 2.9,0 5.2,5.2 5.2,0 8,0 8,10 5.2,10 2.8,4.9 2.8,10',
    O: '2.2,0 6,0 8.2,2.2 8.2,7.8 6,10 2.2,10 0,7.8 0,2.2|3.4,2.8 2.9,3.4 2.9,6.6 3.4,7.2 4.8,7.2 5.3,6.6 5.3,3.4 4.8,2.8',
    P: '0,0 5.6,0 7.8,1.9 7.8,4.7 5.8,6.6 2.9,6.6 2.9,10 0,10|2.9,2.5 4.6,2.5 4.6,4.2 2.9,4.2',
    Q: '2.2,0 6,0 8.2,2.2 8.2,7 7.4,8 8.6,9.4 6.9,10.8 5.6,10 2.2,10 0,7.8 0,2.2|3.4,2.8 2.9,3.4 2.9,6.6 3.4,7.2 4.8,7.2 5.3,6.6 5.3,3.4 4.8,2.8',
    R: '0,0 5.6,0 7.8,1.9 7.8,4.4 6.2,5.8 8.4,10 5.2,10 3.4,6.4 2.9,6.4 2.9,10 0,10|2.9,2.4 4.7,2.4 4.7,4.1 2.9,4.1',
    S: '2,0 7.4,0 7.4,2.7 3.2,2.7 2.9,3 2.9,3.5 3.2,3.8 5.8,3.8 7.8,5.6 7.8,8.2 5.9,10 .2,10 .2,7.3 4.6,7.3 4.9,7 4.9,6.6 4.6,6.3 2,6.3 0,4.5 0,1.9',
    T: '0,0 8,0 8,2.8 5.4,2.8 5.4,10 2.5,10 2.5,2.8 0,2.8',
    U: '0,0 2.9,0 2.9,6.8 3.4,7.3 4.6,7.3 5.1,6.8 5.1,0 8,0 8,7.8 6,10 2,10 0,7.8',
    V: '0,0 3.1,0 4.3,6 5.5,0 8.6,0 5.9,10 2.7,10',
    W: '0,0 2.9,0 3.6,5.4 4.9,1.6 6.3,1.6 7.6,5.4 8.3,0 11.2,0 9.4,10 6.8,10 5.6,6.2 4.4,10 1.8,10',
    X: '0,0 3.2,0 4.4,2.9 5.6,0 8.8,0 6.1,4.9 9,10 5.7,10 4.4,6.9 3.1,10 -.2,10 2.7,4.9',
    Y: '0,0 3.1,0 4.3,3.3 5.5,0 8.6,0 5.8,6 5.8,10 2.9,10 2.9,6',
    Z: '.2,0 7.8,0 7.8,2.9 3.9,7.2 7.9,7.2 7.9,10 0,10 0,7.1 3.9,2.8 .2,2.8',
    '!': '.2,0 3.3,0 2.7,6.4 .9,6.4|.3,7.6 3.2,7.6 3.2,10 .3,10',
  };
  const glyph = {};
  for (const [k, s] of Object.entries(ABC)) {
    const path = new Path2D();
    let w = 0;
    for (const ring of s.split('|')) {
      ring.split(' ').forEach((p, i) => {
        const [x, y] = p.split(',').map(Number);
        w = Math.max(w, x);
        i ? path.lineTo(x, y) : path.moveTo(x, y);
      });
      path.closePath();
    }
    glyph[k] = { path, w };
  }
  /** 网点从上往下越来越密，画在已经裁好的形状里 */
  const shade = (w, h, colour, pitch, from = 0.25, much = 1) => {
    g.fillStyle = colour;
    g.beginPath();
    for (let j = 0, y = 0; y < h + pitch; y += pitch * 0.5, j++) {
      const r = pitch * 0.5 * clamp((y / h - from) / (1 - from)) * much;
      if (r > 0.02 * pitch) for (let x = (j % 2) * pitch * 0.5; x < w + pitch; x += pitch) g.moveTo(x + r, y), g.arc(x, y, r, 0, 7);
    }
    g.fill();
  };
  /** 一个字母：身后一大块厚边，墨边，纸白的亮边，本色，下半截网点 */
  const letter = (k, a, b, deep = [1.5, 1.7]) => {
    const { path, w } = glyph[k];
    g.lineJoin = 'miter';
    g.miterLimit = 3;
    g.strokeStyle = g.fillStyle = INK;
    g.lineWidth = 1.5;
    for (let s = 1; s >= 0; s -= 0.125) {
      g.save();
      g.translate(deep[0] * s, deep[1] * s);
      g.stroke(path);
      if (s) g.fill(path);
      g.restore();
    }
    g.save();
    g.clip(path, 'evenodd');
    g.fillStyle = PAPER;
    g.fillRect(-1, -1, w + 2, 13);
    g.translate(0.5, 0.55);
    g.fillStyle = a;
    g.fill(path, 'evenodd');
    g.clip(path, 'evenodd');
    shade(w, 10.5, b, 1.25);
    g.restore();
  };

  // 喊什么，跟着身后那一样走
  const SAY = { spray: ['SPLAT', 'PSSH'], burst: ['BOOM', 'KABOOM', 'KRAK'], echo: ['BAM', 'WHAM', 'POW'], dash: ['ZOOM', 'WHOOSH', 'VROOM'], cosmic: ['ZAP', 'KRAKOOM', 'BZZT'], splinter: ['KRASH', 'SHING', 'KRAK'], drops: ['SPLASH', 'SPLOSH', 'DRIP'] };
  const line = (s) => {
    let x = 0;
    const list = [...s].map((k) => ((x += x ? 0.9 : 0), [k, x, ((x += glyph[k].w), 0)]));
    return { list, w: x };
  };
  /** 字放在哪：身后认得出的字母多的地方，越大越好，像杂志封面上被人挡住一截的刊名。人把画撑满了，就盖在人前面、离脸远的地方 */
  const seats = new Map();
  const seat = (s, seed) => {
    const key = s + seed;
    if (seats.has(key)) return seats.get(key);
    const { list, w } = line(s);
    let best = null;
    for (let i = 0; i < 260; i++) {
      const k = Math.min((aw - 0.17) / (w + 2), (ah * 0.4) / 10) * mix(1, 0.5, dice(seed, i, 1) ** 1.4);
      const H = k * 10;
      const a = side(seed, i, 4) * 0.13;
      // 画框往里收了一圈，镜头又推近一点：字离画边远些，不然头尾被框切掉
      const [p, q] = [0.075 + ((w + 1.5) * k) / 2, 0.075 + H * 0.62 + (Math.abs(a) * w * k) / 2];
      const [x, y] = [mix(p, aw - p, dice(seed, i, 2)), mix(q, ah - q - 0.05, dice(seed, i, 3))];
      const seen = list.map(([c, x0]) => {
        let [n, m] = [0, 0];
        for (let v = 1; v < 10; v += 2)
          for (let u = 0.8; u < glyph[c].w; u += 1.6) {
            const [p, q] = [(x0 + u - w / 2) * k, (v - 5) * k];
            m++;
            if (open(x + p * Math.cos(a) - q * Math.sin(a), y + p * Math.sin(a) + q * Math.cos(a))) n++;
          }
        return n / m;
      });
      const read = seen.filter((v) => v > 0.35).length / seen.length; // 认得出的字母占几成
      const score = ((w * k * H) / (aw * ah)) * read ** 2 * (1 - (0.3 * y) / ah);
      if (!best || score > best.score) best = { score, read, x, y, a, k };
    }
    if (best.read < 0.6) {
      const k = Math.min((aw * 0.7) / w, ah * 0.022);
      best = { top: 1, k, a: side(seed, 5) * 0.12, x: aw / 2 + side(seed, 6) * 0.04, y: face[1] < ah / 2 ? ah - k * 7 - 0.03 : k * 7 + 0.06 };
    }
    seats.set(key, best);
    return best;
  };
  const words = ({ t, len, round, seed, by }, tick) => {
    const all = SAY[by] || SAY.burst;
    const s = all[Math.floor(dice(seed, 11) * all.length)];
    const { x, y, a, k, top } = seat(s, seed);
    const { list, w } = line(s);
    const warm = by !== 'drops' && (round + (t >= 2 && (by === 'burst' || by === 'echo') ? 1 : 0)) % 2 === 0; // 身后是热的，字就用冷的；水滴多半是冷的，字用热的
    const [p, q] = warm ? [COLD, PAPER] : [YELLOW, HOT];
    const boil = Math.floor(tick / 2) % 97;
    const leave = ease((t - len + 0.3) / 0.3);
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.scale(k, k);
    list.forEach(([c, x0], i) => {
      const go = over((t - 0.1 - i * 0.125) / 0.35);
      if (t < 0.1 + i * 0.125 || leave >= 1) return;
      const mid = glyph[c].w / 2;
      const arch = ((x0 + mid) / w - 0.5) * 2;
      g.save();
      g.translate(x0 + mid - w / 2, arch * arch * 1.1 - 0.6);
      const big = mix(2.1, 1, go) * (1 + 0.1 * Math.abs(arch)) * (1 - leave);
      g.rotate(arch * 0.07 + side(seed, i, 12) * 0.06 + side(boil, i, 13) * 0.02);
      g.scale(big, big);
      g.translate(-mid + side(boil, i, 14) * 0.1, -5 + side(boil, i, 15) * 0.1);
      letter(c, p, q);
      g.restore();
    });
    g.restore();
    return !!top;
  };

  /* ── 涂鸦 ── 一笔一笔的马克笔线，每一张都抖一抖。形状写在 0..1 的方框里，几笔用 | 隔开 */
  const MARKS = {
    crown: '0,1 -.05,.25 .25,.62 .5,-.05 .75,.62 1.05,.25 1,1 0,1.02|.04,1.22 .97,1.2',
    star: '.2,1 .5,0 .82,.98 .02,.38 1,.36 .2,1',
    bolt: '.62,-.05 .18,.56 .52,.5 .3,1.08 .86,.38 .5,.44 .62,-.05',
    spiral: '.5,.5 .58,.46 .6,.56 .48,.64 .36,.54 .4,.36 .6,.3 .76,.44 .74,.68 .5,.82 .24,.72 .16,.44 .32,.16 .66,.08 .94,.3 1,.62',
    cross: '0,0 1,1|1,.02 .02,1',
    wave: '0,.5 .12,.2 .26,.76 .4,.22 .54,.78 .68,.24 .82,.76 1,.4',
    arrow: '0,.1 .3,-.02 .6,.16 .62,.44 .42,.5 .4,.3 .66,.28 .96,.86|.66,.86 .99,.9 1.02,.54',
    scrub: '0,.3 .5,0 .08,.55 .8,.05 .16,.82 .98,.25 .36,1 1,.55 .66,1',
    bang: '.2,0 .28,.66|.32,.94 .33,.96|.7,-.02 .72,.64|.74,.92 .75,.95',
    loop: '.9,.3 .5,.02 .06,.3 .1,.8 .6,1 1,.66 .86,.18 .4,.06 .02,.42 .2,.9 .7,.98',
    heart: '.5,.98 .06,.46 .1,.12 .36,.06 .5,.32 .66,.05 .92,.12 .95,.46 .5,.98',
    eye: '-.05,.5 .3,.14 .7,.14 1.05,.5 .7,.84 .3,.86 -.05,.5|.42,.36 .6,.38 .64,.58 .46,.66 .36,.5 .42,.36|.2,.04 .1,-.14|.5,-.04 .5,-.24|.8,.04 .92,-.14',
  };
  const strokes = Object.fromEntries(Object.entries(MARKS).map(([k, s]) => [k, s.split('|').map((q) => q.split(' ').map((p) => p.split(',').map(Number)))]));
  /** 把几个点连成一条顺滑的线，走到 go（0..1）为止 */
  const trail = (pts, go) => {
    const n = (pts.length - 1) * 6;
    const at = (i) => pts[clamp(i, 0, pts.length - 1)];
    g.beginPath();
    for (let j = 0; j <= Math.ceil(n * go); j++) {
      const u = Math.min(j, n * go) / 6;
      const i = Math.min(Math.floor(u), pts.length - 2);
      const f = u - i;
      const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      const s = [0, 1].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * f + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * f * f + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * f * f * f) * 0.6 + mix(b[k], c[k], f) * 0.4); // 半圆半折，像真的马克笔
      j ? g.lineTo(...s) : g.moveTo(...s);
    }
  };
  const mark = (k, { x, y, w, a = 0, fat = 0.008, colour, go }, jig) => {
    const all = strokes[k];
    const len = all.map((p) => p.length);
    const sum = len.reduce((s, v) => s + v, 0);
    let from = 0;
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.lineCap = g.lineJoin = 'round';
    all.forEach((pts, i) => {
      const f = clamp((go * sum - from) / len[i]);
      from += len[i];
      if (f <= 0) return;
      const p = pts.map(([u, v], j) => [(u - 0.5) * w + side(jig, i, j, 1) * 0.0022, (v - 0.5) * w + side(jig, i, j, 2) * 0.0022]);
      // 底下一道墨，上头一道颜色：在什么底上都看得清
      for (const [c, d, o] of [[INK, fat * 1.9, 0.0022], [colour, fat, 0]]) {
        g.save();
        g.translate(o, o * 1.3);
        trail(p, f);
        g.strokeStyle = c;
        g.lineWidth = d;
        g.stroke();
        g.restore();
      }
    });
    g.restore();
  };
  /** 他的头顶在哪、多宽：脸附近从上往下找头一个碰到他的地方，最高的那一处往两边走，走到肩膀为止 */
  const crest = (() => {
    const N = 41;
    const r = face[2] * 1.3;
    const top = Array.from({ length: N }, (_, i) => {
      const x = face[0] + ((i / (N - 1)) * 2 - 1) * r;
      let y = 0;
      while (y < face[1] + r && open(x, y)) y += 0.004;
      return y;
    });
    const i = top.indexOf(Math.min(...top));
    let [a, b] = [i, i];
    while (a > 0 && top[a - 1] < top[i] + face[2] * 0.4) a--;
    while (b < N - 1 && top[b + 1] < top[i] + face[2] * 0.4) b++;
    return { x: face[0] + ((a + b) / (N - 1) - 1) * r, y: top[i], w: clamp(((b - a) / (N - 1)) * 2 * r, 0.07, face[2] * 1.7) };
  })();
  const places = new Map();
  /** 挑几处地方画：身后空着的、挨着他身边一圈的最好，互相不挤 */
  const spotsOf = (seed, many, room, free = open) => {
    const key = [seed, many, room, free === open].join();
    if (places.has(key)) return places.get(key);
    const got = [];
    for (let i = 0; i < many; i++) {
      let best = null;
      for (let j = 0; j < 40; j++) {
        const [x, y] = [mix(0.05, aw - 0.05, dice(seed, i, j, 21)), mix(0.06, ah - 0.06, dice(seed, i, j, 22))];
        const clear = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].filter(([p, q]) => free(x + p * room, y + q * room)).length / 5;
        const near = [...got.map((o) => Math.hypot(o[0] - x, o[1] - y)), Math.hypot(face[0] - x, face[1] - y) - face[2] * 0.6];
        const score = clear * 0.3 + Math.min(0.3, ...near) - 0.12 * Math.hypot(x - face[0], y - face[1]);
        if (!best || score > best[2]) best = [x, y, score];
      }
      got.push(best);
    }
    places.set(key, got);
    return got;
  };
  const doodle = ({ t, len, round, seed }, tick) => {
    const jig = Math.floor(tick / 2) % 5;
    const gone = ease((t - len + 0.25) / 0.25);
    if (gone >= 1) return true;
    const paint = [HOT, YELLOW, COLD, PAPER];
    const turn = Math.floor(dice(seed, 31) * 4);
    const pen = (i) => paint[(i + turn) % 4];
    const go = (i, long = 0.5) => clamp((t - 0.25 - i * 0.16) / long) * (1 - gone);
    // 头上：放得下就画一顶王冠，放不下画几道惊叹的线
    const w = Math.min(crest.w, (crest.y + M) / 1.12);
    if (w > crest.w * 0.55) mark('crown', { x: crest.x, y: crest.y - w * 0.6, w, a: side(seed, 32) * 0.16, fat: 0.0105, colour: YELLOW, go: go(0, 0.7) }, jig);
    g.lineCap = 'round';
    const kinds = Object.keys(MARKS).slice(1).sort((a, b) => dice(seed, a.charCodeAt(0), a.charCodeAt(1), 33) - dice(seed, b.charCodeAt(0), b.charCodeAt(1), 33));
    spotsOf(seed, 9, 0.05).forEach(([x, y], i) => mark(kinds[i % kinds.length], { x, y, w: 0.085 + 0.05 * dice(seed, i, 34), a: side(seed, i, 35) * 0.45, fat: 0.0075 + 0.003 * dice(seed, i, 36), colour: pen(i), go: go(i + 1) }, jig));
    return true;
  };

  /* ── 贴纸 ── 一张张甩上来啪地贴住：白边是模切的，边上一道硬影子。每样在 -1..1 的方框里画 */
  const poly = (...p) => {
    const o = new Path2D();
    p.forEach(([x, y], i) => (i ? o.lineTo(x, y) : o.moveTo(x, y)));
    o.closePath();
    return o;
  };
  const ring = (n, a, b, turn = 0) => poly(...Array.from({ length: n * 2 }, (_, i) => ((r) => [Math.sin((i * Math.PI) / n + turn) * r, -Math.cos((i * Math.PI) / n + turn) * r])(i % 2 ? b : a)));
  const disc = (x, y, r, s = 1) => {
    const o = new Path2D();
    o.ellipse(x, y, r, r * s, 0, 0, 7);
    return o;
  };
  const fill = (path, c, w = 0.09) => {
    g.fillStyle = c;
    g.fill(path);
    if (!w) return;
    g.strokeStyle = INK;
    g.lineWidth = w;
    g.stroke(path);
  };
  const inside = (path, f) => {
    g.save();
    g.clip(path);
    f();
    g.restore();
  };
  const rows = (c, from, much) => {
    g.translate(-1.1, -1.1);
    shade(2.2, 2.2, c, 0.2, from, much);
  };
  const say = (s, size, a, b) => {
    const { list, w } = line(s);
    g.save();
    g.scale(size, size);
    g.translate(-w / 2, -5);
    for (const [c, x] of list) g.save(), g.translate(x, 0), letter(c, a, b, [0.7, 0.8]), g.restore();
    g.restore();
  };
  const bolt = poly([0.25, -0.95], [-0.55, 0.12], [-0.08, 0.1], [-0.3, 0.95], [0.6, -0.22], [0.1, -0.2], [0.42, -0.95]);
  const flame = new Path2D('M0,-1C.15,-.5 .75,-.3 .7,.3C.66,.8 .3,1 0,1C-.4,1 -.72,.7 -.68,.25C-.65,-.1 -.4,-.2 -.42,-.55C-.2,-.45 -.12,-.3 -.12,-.1C.05,-.3 .1,-.7 0,-1Z');
  const heart = new Path2D('M0,.92C-.3,.55 -1,.2 -.95,-.35C-.9,-.85 -.3,-.95 0,-.45C.3,-.95 .9,-.85 .95,-.35C1,.2 .3,.55 0,.92Z');
  const bubble = new Path2D('M-.95,-.2C-.95,-.7 -.5,-.85 0,-.85C.55,-.85 .98,-.65 .98,-.15C.98,.3 .6,.48 .1,.48L-.35,.95L-.3,.42C-.75,.35 -.95,.15 -.95,-.2Z');
  const lid = new Path2D('M-1,0C-.6,-.68 .6,-.68 1,0C.6,.62 -.6,.62 -1,0Z');
  const tape = poly([-1, -0.54], [-0.9, -0.64], [0.9, -0.64], [1, -0.54], [1, 0.54], [0.9, 0.64], [-0.9, 0.64], [-1, 0.54]);
  const can = poly([-0.42, -0.45], [0.42, -0.45], [0.42, 0.95], [-0.42, 0.95]);
  const STICK = [
    [disc(0, 0, 0.95), (o) => (fill(o, HOT), inside(o, () => rows(VIOLET, 0.35, 0.95)), fill(bolt, YELLOW))],
    [ring(5, 1, 0.45), (o) => (fill(o, YELLOW), inside(o, () => rows(HOT, 0.5, 0.8)), g.scale(0.46, 0.46), fill(o, PAPER, 0.17))],
    [ring(11, 1.05, 0.72), (o) => (fill(o, COLD), inside(o, () => rows(VIOLET, 0.4, 0.8)), g.rotate(-0.12), say('POW', 0.056, YELLOW, HOT))],
    [lid, (o) => (fill(o, PAPER), inside(o, () => (fill(disc(0, -0.04, 0.42), COLD), fill(disc(0, -0.04, 0.19), INK, 0), fill(disc(0.13, -0.18, 0.09), PAPER, 0))))],
    [tape, (o) => {
      fill(o, VIOLET);
      inside(o, () => rows(HOT, 0.25, 0.95));
      fill(poly([-0.8, -0.44], [0.8, -0.44], [0.8, 0.24], [-0.8, 0.24]), PAPER, 0.07);
      fill(poly([-0.8, -0.44], [0.8, -0.44], [0.8, -0.27], [-0.8, -0.27]), YELLOW, 0.05);
      for (const x of [-0.42, 0.42]) fill(disc(x, -0.01, 0.18), INK, 0), fill(disc(x, -0.01, 0.08), PAPER, 0);
      fill(poly([-0.56, 0.64], [-0.44, 0.38], [0.44, 0.38], [0.56, 0.64]), COLD, 0.07);
    }],
    [poly([-0.95, 0.62], [-1, -0.45], [-0.45, 0.02], [0, -0.75], [0.45, 0.02], [1, -0.45], [0.95, 0.62]), (o) => (fill(o, YELLOW), inside(o, () => rows('#ff8a1c', 0.3, 0.9)), [-0.6, 0, 0.6].forEach((x, i) => fill(disc(x, 0.34, 0.12), i === 1 ? HOT : COLD, 0.07)))],
    [flame, (o) => (fill(o, HOT), inside(o, () => rows(YELLOW, 0.3, 1)), g.translate(0, 0.42), g.scale(0.46, 0.5), fill(flame, PAPER, 0.16))],
    [heart, (o) => (fill(o, HOT), inside(o, () => rows(VIOLET, 0.35, 0.95)), g.scale(0.62, 0.62), g.translate(0.05, -0.05), fill(bolt, PAPER, 0.12))],
    [bubble, (o) => (fill(o, PAPER), inside(o, () => rows(COLD, 0.55, 0.7)), g.translate(-0.02, -0.18), say('!!', 0.082, HOT, HOT))],
    [can, (o) => (fill(o, COLD), inside(o, () => (rows(VIOLET, 0.4, 0.9), g.translate(1.1, 1.1), fill(poly([-1, 0.05], [1, -0.25], [1, 0.4], [-1, 0.7]), PAPER, 0.07))), fill(poly([-0.42, -0.45], [-0.3, -0.62], [0.3, -0.62], [0.42, -0.45]), PAPER), fill(poly([-0.16, -0.62], [-0.16, -0.92], [0.16, -0.92], [0.16, -0.62]), HOT))],
  ];
  const stickers = ({ t, len, round, seed }, tick) => {
    const order = STICK.map((_, i) => i).sort((a, b) => dice(seed, a, 41) - dice(seed, b, 41));
    // 脸上不贴，别处都行：一半挨着画边，一半贴在他身上
    const free = (x, y) => Math.hypot(x - face[0], y - face[1]) > face[2] * 1.35 && x > 0.02 && y > 0.02 && x < aw - 0.02 && y < ah - 0.02;
    spotsOf(seed + 50, 7, 0.07, free).forEach(([x, y], i) => {
      const since = t - 0.3 - i * 0.375;
      const off = t - len + 0.42 - i * 0.03; // 最后一张张掉下去
      if (since < 0) return;
      const go = over(since / 0.3);
      const fall = off > 0 ? off * off * 7 : 0;
      const [path, art] = STICK[order[i]];
      const size = (0.062 + 0.026 * dice(seed, i, 42)) * mix(2.3, 1, go);
      g.save();
      g.translate(x, y + fall);
      g.rotate(side(seed, i, 43) * 0.42 + (1 - go) * 0.7 * (i % 2 ? 1 : -1) + fall * 1.5 * (i % 2 ? 1 : -1));
      g.scale(size, size);
      g.lineJoin = 'round';
      const lift = mix(0.7, 0.09, go);
      g.save();
      g.translate(lift, lift * 1.2);
      g.globalAlpha = 0.55;
      g.fillStyle = g.strokeStyle = INK;
      g.lineWidth = 0.34;
      g.fill(path);
      g.stroke(path);
      g.restore();
      g.strokeStyle = g.fillStyle = '#fff';
      g.lineWidth = 0.34;
      g.stroke(path);
      g.fill(path);
      g.save();
      art(path);
      g.restore();
      g.restore();
    });
    return true;
  };

  /** 手稿边上的批注：绕着脸画圆、画十字，量一量高矮，引几条线出去写两行字（看不清写的什么，就是个样子） */
  const notes = ({ t, len, seed }, tick) => {
    const jig = Math.floor(tick / 3) % 4;
    const fade = 1 - ease((t - len + 0.55) / 0.3);
    const go = (from, long = 0.5) => clamp((t - from) / long);
    const w = (k) => side(jig, k) * 0.0012;
    g.strokeStyle = g.fillStyle = '#7a3a1c';
    g.lineCap = 'round';
    g.globalAlpha = fade * 0.85;
    const stroke = (fat, f) => ((g.lineWidth = fat), g.beginPath(), f(), g.stroke());
    const line = (a, b, f, fat = 0.0022) => f > 0 && stroke(fat, () => (g.moveTo(a[0] + w(1), a[1] + w(2)), g.lineTo(mix(a[0], b[0], f) + w(3), mix(a[1], b[1], f) + w(4))));
    const [x, y, r] = [face[0], face[1], Math.min(face[2] * 1.25, 0.2)];
    // 圆没画圆，收笔还多出一截；外头再套一圈方框
    for (const [k, R] of [[0, r], [1, r * 1.04]]) if (go(0.5 + k * 0.2, 0.7) > 0) stroke(0.002, () => g.ellipse(x + w(k), y + w(k + 7), R, R * (1 - 0.03 * k), 0.3 + k, -1.2, -1.2 + 6.6 * go(0.5 + k * 0.2, 0.7)));
    line([x, y - r * 1.45], [x, y + r * 1.45], go(0.9));
    line([x - r * 1.45, y], [x + r * 1.45, y], go(1));
    line([x - r, y - r], [x + r, y + r], go(1.15), 0.0012);
    line([x + r, y - r], [x - r, y + r], go(1.25), 0.0012);
    // 量高矮：他旁边立一把尺
    const foot = Math.min(ah - 0.07, spec.foot[1] + 0.01);
    const at = x > aw / 2 ? 0.12 : aw - 0.12;
    line([at, crest.y], [at, foot], go(1.1, 0.8));
    for (let i = 0; i <= 8; i++) line([at - (i % 4 ? 0.008 : 0.016), mix(crest.y, foot, i / 8)], [at + (i % 4 ? 0.008 : 0.016), mix(crest.y, foot, i / 8)], go(1.1 + i * 0.09, 0.1));
    // 引线和字
    others.slice(0, 3).forEach(([a, b], i) => {
      const to = a > aw / 2 ? 1 : -1;
      const [u, v] = [clamp(a + to * 0.2, 0.17, aw - 0.17), clamp(b + side(seed, i, 52) * 0.1 - 0.05, 0.1, ah - 0.12)];
      const from = 1.2 + i * 0.35;
      if (go(from) <= 0) return;
      stroke(0.0025, () => g.arc(a, b, 0.012, 0, 6.3 * go(from, 0.2)));
      line([a, b], [u, v], go(from + 0.15, 0.3), 0.0018);
      for (let j = 0; j < 3; j++) {
        const f = go(from + 0.4 + j * 0.2, 0.25);
        const long = 0.11 * (0.6 + 0.4 * dice(seed, i, j, 53));
        if (f > 0)
          stroke(0.0017, () => {
            for (let p = 0; p <= 40 * f; p++) {
              const h = dice(seed, i, j, p >> 1); // 有的字母高出一头，有的拖着尾巴，隔几个字母空一格
              const q = [u - 0.055 + (long * p) / 40, v + 0.02 + j * 0.018 + (p % 2 ? 0.0028 : -0.0028) * (h > 0.78 ? (p % 2 ? 1 : 2.6) : h < 0.15 ? (p % 2 ? 2.4 : 1) : 0.5 + h * 0.7)];
              const word = Math.floor((p + 3 * dice(seed, i, j, 5)) / 8);
              p && Math.floor((p - 1 + 3 * dice(seed, i, j, 5)) / 8) === word ? g.lineTo(...q) : g.moveTo(...q);
            }
          });
      }
    });
    g.globalAlpha = 1;
    return true;
  };

  const HOW = { words, doodle, stickers, notes };
  return {
    cv,
    M,
    /** 画这一刻的样子，scale 是一个单位多少像素。返回它该盖在他前头吗 */
    draw(now, tick, scale) {
      const [w, h] = [Math.round((aw + 2 * M) * scale), Math.round((ah + 2 * M) * scale)];
      if (cv.width !== w || cv.height !== h) [cv.width, cv.height] = [w, h];
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, w, h);
      g.setTransform(scale, 0, 0, scale, M * scale, M * scale);
      return HOW[now.k](now, tick);
    },
  };
};
