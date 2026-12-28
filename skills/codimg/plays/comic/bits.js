/* 破格里从他身前身后飞过去的东西：碎玻璃、水滴。两张透明的画布，一张在他身后，一张在他身前，一秒十二张。
   玻璃是尖的：墨线勾边，露着一道冰白的厚度，面上只有一种颜色。水滴是圆的：不勾边，一深一浅两种颜色，拖着一条直尾巴。长度以画的长边为 1 */
const comicBits = (kit, spec, acts, aw, ah, under) => {
  const { clamp, mix } = kit;
  const { dice, side, out, over, ease } = acts;
  const M = 0.24; // 画布四边比画多出一圈：画竖着、屏幕也竖着的时候，它们会飞到画外头好远
  /** 离画布的边还有多远。快到边了就缩小，不让边把它切成一条直线 */
  const room = (x, y, need) => clamp(Math.min(x + M, aw + M - x, y + M, ah + M - y) / need, 0, 1);
  const pages = [0, 1].map(() => document.createElement('canvas'));
  const pens = pages.map((c) => c.getContext('2d'));
  const css = (c, k = 0) => `rgb(${c.map((v) => Math.round(255 * (k < 0 ? v * (1 + k) : mix(v, 1, k)))).join()})`;
  const [HOT, COLD] = spec.neon;
  const [INK, ICE, PAPER, YELLOW] = ['#0b0616', '#eaf4ff', [0.97, 0.96, 0.93], [1, 0.87, 0.16]];
  const [hx, hy] = spec.heart;
  const faces = spec.spots.filter((s, i) => !i || s[3]); // 看得见眼睛的都算
  const TAU = Math.PI * 2;
  const clear = (x, y, r) => faces.every(([a, b, R]) => Math.hypot(x - a, y - b) > R * 1.3 + r); // 别挡着脸

  /* ── 碎玻璃 ── */
  const shape = (seed, i, long) => {
    const j = (k) => dice(seed, i, k);
    const w = long * (0.1 + 0.15 * j(1));
    const s = j(2) > 0.5 ? 1 : -1;
    // 尖在前头，又细又长；尾巴是斜着断开的，有的断成一个尖，有的断成一条边
    const tail = j(8) > 0.45 ? [[-long * (0.36 + 0.1 * j(4)), w * 0.1 * s]] : [[-long * (0.3 + 0.1 * j(4)), w * 0.4 * s], [-long * 0.4, -w * 0.1 * s]];
    return [[long * 0.66, w * 0.08 * s], [-long * (0.02 + 0.16 * j(3)), w * 0.62 * s], ...tail, [long * (0.02 - 0.22 * j(6)), -w * (0.3 + 0.25 * j(7)) * s]];
  };
  const crowds = new Map();
  const crowd = (seed) => {
    if (crowds.has(seed)) return crowds.get(seed);
    const list = [];
    for (let i = 0; i < 40; i++) {
      const front = i % 5 < 2;
      const a = (i / 40) * TAU * 5 + side(seed, i, 11) * 0.5;
      let far = mix(0.16, 0.62, dice(seed, i, 12) ** 0.8);
      const long = front ? mix(0.1, 0.34, dice(seed, i, 13) ** 2) : mix(0.08, 0.26, dice(seed, i, 13) ** 1.3);
      let [x, y] = [0, 0];
      for (let k = 0; k < 12; k++) {
        [x, y] = [hx + Math.cos(a) * far * 1.15, hy + Math.sin(a) * far * 0.9];
        if (!front || (clear(x, y, long * 0.75) && (long < 0.16 || under(clamp(x / aw, 0, 0.999), clamp(y / ah, 0, 0.999))[3] < 0.5))) break; // 身前的别挡脸，大块的别压在他身上
        far += 0.05;
      }
      list.push({ front, x, y, a, long, q: shape(seed, i, long), spin: side(seed, i, 14) * 2.6, tilt: side(seed, i, 15) * 0.5, hue: Math.floor(dice(seed, i, 16) * 5), late: dice(seed, i, 17) * 0.1, i });
    }
    const chips = Array.from({ length: 70 }, (_, i) => ({ front: i % 3 === 0, a: dice(seed, i, 21) * TAU, far: mix(0.08, 0.75, dice(seed, i, 22)), r: 0.0025 + 0.009 * dice(seed, i, 23) ** 2, w: dice(seed, i, 24) * TAU, hue: i % 4 }));
    const all = { list: list.sort((p, q) => p.long - q.long), chips };
    crowds.set(seed, all);
    return all;
  };
  /** 一块玻璃：先是厚度那一面（底下垫着、往光的反面错开），再是正面，最后勾墨线 */
  const glass = (g, o, { x, y, turn, size, seed }) => {
    const [c, s] = [Math.cos(turn) * size, Math.sin(turn) * size];
    const q = o.q.map(([u, v]) => [x + u * c - v * s, y + u * s + v * c]);
    const thick = clamp(o.long * 0.045, 0.0032, 0.0105) * size;
    const d = [thick * 0.75, thick]; // 厚度朝右下方露出来
    const n = q.length;
    const area = q.reduce((t, p, k) => t + p[0] * q[(k + 1) % n][1] - q[(k + 1) % n][0] * p[1], 0);
    const go = (path) => (g.beginPath(), path.forEach(([u, v], k) => (k ? g.lineTo(u, v) : g.moveTo(u, v))), g.closePath());
    const line = clamp(o.long * 0.016, 0.0016, 0.0032);
    g.lineJoin = 'miter';
    g.miterLimit = 6;
    // 厚度：每条朝着右下的边，拉出一条冰白的窄面
    for (let k = 0; k < n; k++) {
      const [a, b] = [q[k], q[(k + 1) % n]];
      const e = [b[0] - a[0], b[1] - a[1]];
      if ((e[1] * d[0] - e[0] * d[1]) * Math.sign(area) <= 0) continue;
      go([a, b, [b[0] + d[0], b[1] + d[1]], [a[0] + d[0], a[1] + d[1]]]);
      g.fillStyle = k % 3 === 1 ? css(COLD, 0.55) : ICE;
      g.fill();
      g.strokeStyle = INK;
      g.lineWidth = line;
      g.stroke();
      // 断口上的划痕：几道短墨线，两头密、中间疏
      const len = Math.hypot(...e);
      const many = Math.floor(len / 0.008);
      g.beginPath();
      for (let m = 1; m < many; m++) {
        const f = m / many;
        if (dice(seed, o.i, k, m) > 0.3 + 0.5 * Math.abs(f - 0.5) * 2) continue;
        const h = 0.35 + 0.65 * dice(seed, o.i, k, m, 1);
        const p = [a[0] + e[0] * f, a[1] + e[1] * f];
        g.moveTo(p[0], p[1]);
        g.lineTo(p[0] + d[0] * h + e[0] * 0.02, p[1] + d[1] * h + e[1] * 0.02);
      }
      g.lineWidth = line * 0.7;
      g.stroke();
    }
    // 正面：一种颜色。转到不同的角度，亮一档、暗一档
    const pal = [[0.13, 0.1, 0.36], [0.34, 0.42, 0.86], HOT, [0.42, 0.12, 0.92], COLD][o.hue];
    const bright = Math.sin(turn * 2 + o.i);
    g.save();
    go(q);
    g.fillStyle = css(pal, bright > 0.45 ? 0.3 : bright < -0.35 ? -0.42 : 0);
    g.fill();
    g.clip();
    // 映着的光：斜着两道，一宽一窄，边是直的
    const w = o.long * size;
    const slide = side(seed, o.i, 31) * 0.25 + Math.sin(turn * 1.5) * 0.3;
    g.translate(x, y);
    g.rotate(-0.95 + side(seed, o.i, 32) * 0.25);
    g.fillStyle = css(pal, bright > 0.45 ? 0.8 : 0.42);
    g.fillRect((slide - 0.02) * w, -w, w * 0.085, w * 2);
    g.fillRect((slide + 0.1) * w, -w, w * 0.024, w * 2);
    g.restore();
    go(q);
    g.strokeStyle = INK;
    g.lineWidth = line * 1.25;
    g.stroke();
  };
  const splinter = ({ t, len, seed }, tick) => {
    const { list, chips } = crowd(seed);
    // 炸开，挂在半空慢慢漂；到第二拍一齐掉头指着他；最后从身边冲出去
    const burst = out(t / 0.85);
    const aim = over((t - 2) / 0.4);
    const rush = clamp((t - len + 0.85) / 0.75) ** 2.4;
    for (const o of list) {
      const g = pens[+o.front];
      const go = out((t - o.late) / 0.85);
      if (go <= 0 || rush >= 1) continue;
      const slow = 0.05 * clamp(t - 0.3, 0, 9);
      const back = 1 - (o.front ? 0 : 0.13) * aim; // 掉头的时候，身后的往他那边收一点
      const reach = go * (0.94 + slow) * back * (1 + 2.2 * rush);
      const [x, y] = [hx + (o.x - hx) * reach, hy + (o.y - hy) * reach];
      const loose = o.a + o.tilt + o.spin * (1.15 - go) + 0.12 * o.spin * (t - 0.4);
      const to = Math.atan2(hy - y, hx - x); // 指着他
      const near = loose + (((to - loose) % TAU) + TAU * 1.5) % TAU - Math.PI; // 从近的那边转过去
      const shiver = t > 2 && t < 2.8 ? side(tick, o.i) * 0.05 * (2.8 - t) : 0;
      const size = mix(0.35, 1, go) * (1 + (o.front ? 1.6 : 0.5) * rush) * room(x, y, o.long * 0.75 * (1 + rush));
      if (size > 0.05) glass(g, o, { x, y, turn: mix(loose, near, aim) + shiver, size, seed });
    }
    for (const [front, g] of pens.entries())
      for (const c of chips) {
        if (+c.front !== front) continue;
        const r = burst * c.far * (1 + 0.1 * t) * (1 + 2.5 * rush);
        const [x, y] = [hx + Math.cos(c.a) * r * 1.2, hy + Math.sin(c.a) * r * 0.9];
        if (rush >= 1 || (front && !clear(x, y, 0))) continue;
        const w = c.w + t * 3 * (c.hue - 1.5);
        g.beginPath();
        for (let k = 0; k < 3; k++) g.lineTo(x + Math.cos(w + k * 2.3) * c.r * (k ? 1 : 1.9), y + Math.sin(w + k * 2.3) * c.r * (k ? 1 : 1.9));
        g.closePath();
        g.fillStyle = [ICE, css(COLD), css(HOT), css(PAPER)][c.hue];
        g.fill();
      }
  };

  /* ── 水滴 ── */
  /** 落在哪儿就挑一种和底下反着的颜色：红的上头是青的，青的上头是红的 */
  const against = (x, y, luck) => {
    const c = under(clamp(x / aw, 0, 0.999), clamp(y / ah, 0, 0.999));
    const far = (p) => Math.hypot((p[0] - c[0]) * 0.8, (p[1] - c[1]) * 1.2, (p[2] - c[2]) * 0.7);
    return [COLD, HOT, YELLOW, PAPER].map((p, i) => [p, far(p) - i * 0.14]).sort((a, b) => b[1] - a[1])[luck < 0.68 ? 0 : 1][0]; // 多半挑最反的，也掺几颗别的
  };
  const rains = new Map();
  const rain = (seed) => {
    if (rains.has(seed)) return rains.get(seed);
    // 都朝着一个方向飞。这一回往右上，下一拍换个方向
    const waves = [0, 1].map((n) => {
      const a = (n ? Math.PI : 0) + (dice(seed, n, 41) > 0.5 ? 1 : -1) * mix(0.35, 0.75, dice(seed, n, 42));
      const drops = Array.from({ length: 90 }, (_, i) => {
        const big = dice(seed, n, i, 45) ** 3.2;
        const o = { front: i % 3 === 0, r: mix(0.0028, 0.026, big) * (i % 3 ? 0.8 : 1.15), v: mix(0.75, 1.25, dice(seed, n, i, 46)), late: dice(seed, n, i, 47) * 0.22, i };
        for (let k = 0; k < 14; k++) {
          [o.x, o.y] = [mix(-0.02, aw + 0.02, dice(seed, n, i, k, 43)), mix(-0.02, ah + 0.02, dice(seed, n, i, k, 44))]; // 慢下来的时候挂在哪
          if (!o.front || clear(o.x, o.y, o.r * 5)) break;
        }
        o.c = against(o.x, o.y, dice(seed, n, i, 48));
        return o;
      });
      return { a, drops: drops.sort((p, q) => p.r - q.r) };
    });
    rains.set(seed, waves);
    return waves;
  };
  /** 离挂住的地方还差多远：猛冲进来，几乎停住，再猛冲出去 */
  const flight = (t, v) => -1.5 * v * Math.exp(-t * 5.2) + 0.035 * (t - 0.9) + 1.6 * Math.max(0, t - 1.42) ** 2.6 * v * 3;
  const bead = (g, { x, y, r, a, long, c }) => {
    const [dx, dy] = [Math.cos(a), Math.sin(a)];
    const deep = c === HOT ? css(c, -0.5) : c === COLD ? css([c[0] * 0.2, c[1] * 0.35, c[2] * 0.75]) : css(HOT);
    // 尾巴：一条直线，头上和水珠一样粗，尾上收成尖；底下半边是深的
    const tail = (w, off, colour, k) => {
      const [nx, ny] = [-dy, dx];
      g.fillStyle = colour;
      g.beginPath();
      g.moveTo(x + nx * (w + off), y + ny * (w + off));
      g.lineTo(x - dx * long * k, y - dy * long * k);
      g.lineTo(x - nx * (w - off), y - ny * (w - off));
      g.closePath();
      g.fill();
    };
    if (long > r * 1.5) {
      tail(r * 0.62, 0, css(c), 1);
      tail(r * 0.26, r * 0.36 * (dx > 0 ? 1 : -1), deep, 0.72);
    }
    const fat = clamp(long / r / 40, 0, 0.22); // 飞得越快压得越扁长
    const oval = (k, ox, oy) => (g.beginPath(), g.ellipse(x + ox * r, y + oy * r, r * k * (1 + fat), r * k * (1 - fat), a, 0, 7), g.fill());
    g.fillStyle = css(c);
    oval(1, 0, 0);
    if (r < 0.004) return;
    // 下半边深一块，月牙形；左上角一点高光。都是平的，边是硬的
    g.save();
    g.beginPath();
    g.ellipse(x, y, r * (1 + fat), r * (1 - fat), a, 0, 7);
    g.clip();
    g.fillStyle = deep;
    g.fillRect(x - r * 2, y - r * 2, r * 4, r * 4);
    g.fillStyle = css(c);
    oval(0.98, -0.3, -0.36);
    g.restore();
    g.fillStyle = '#fff';
    g.beginPath();
    g.ellipse(x - r * 0.36, y - r * 0.42, r * 0.24, r * 0.13, -0.7, 0, 7);
    g.fill();
  };
  const drops = ({ t, seed }) => {
    const n = t >= 2 ? 1 : 0;
    const { a, drops: list } = rain(seed)[n];
    const u = t - n * 2;
    for (const o of list) {
      const s = u - o.late;
      if (s <= 0) continue;
      const f = flight(s, o.v);
      const speed = Math.abs(flight(s + 0.02, o.v) - f) / 0.02;
      const [x, y] = [o.x + Math.cos(a) * f, o.y + Math.sin(a) * f];
      const long = Math.min(0.5, speed * 0.075 + o.r * 2.2);
      if (x < -0.6 || x > aw + 0.6 || y < -0.6 || y > ah + 0.6) continue;
      if (o.front && speed < 0.6 && !clear(x, y, o.r)) continue;
      const r = o.r * room(x, y, 0.06);
      if (r > 0) bead(pens[+o.front], { x, y, r, a, long, c: o.c });
    }
  };

  const HOW = { splinter, drops };
  return {
    pages,
    M,
    has: (k) => !!HOW[k],
    draw(now, tick, scale) {
      const [w, h] = [Math.round((aw + 2 * M) * scale), Math.round((ah + 2 * M) * scale)];
      for (const [i, cv] of pages.entries()) {
        if (cv.width !== w || cv.height !== h) [cv.width, cv.height] = [w, h];
        pens[i].setTransform(1, 0, 0, 1, 0, 0);
        pens[i].clearRect(0, 0, w, h);
        pens[i].setTransform(scale, 0, 0, scale, M * scale, M * scale);
      }
      HOW[now.k](now, tick);
    },
  };
};
