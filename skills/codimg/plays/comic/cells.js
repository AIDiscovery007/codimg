/* 破格怎么分格：四种切法。给第几回、演到第几拍，说出每一格的框在哪、凑近看哪儿、用哪套墨。也是全靠算，不记前一刻 */
const comicCells = (kit, spec, acts, aw, ah, open) => {
  const { clamp, mix } = kit;
  const { dice, side, over, ease, sets } = acts;
  const { spots } = spec;
  const spot = (i) => spots[i % Math.min(spots.length, 5)];
  const pick = (i) => sets[((i % sets.length) + sets.length) % sets.length];
  const mean = (q, k) => q.reduce((t, p) => t + p[k], 0) / q.length;
  /** 一格框里凑近看一处：放大到那一处差不多撑满，又不能露出画外头 */
  const aim = (quad, [x, y, r], tight = 1.5) => {
    const mid = [mean(quad, 0), mean(quad, 1)];
    const half = [0, 1].map((k) => (Math.max(...quad.map((p) => p[k])) - Math.min(...quad.map((p) => p[k]))) / 2 + 0.03);
    const zoom = Math.max(clamp(Math.min(...half) / (r * tight), 1.25, 3), (half[0] * 2) / aw / 0.98, (half[1] * 2) / ah / 0.98);
    return { quad, mid, half, zoom, at: [clamp(x, half[0] / zoom, aw - half[0] / zoom), clamp(y, half[1] / zoom, ah - half[1] / zoom)], turn: 0 };
  };
  /** 整格挪一挪、绕着自己的中间放大缩小、转一转 */
  const move = (c, [dx, dy], s = 1, a = 0) => {
    const mid = [c.mid[0] + dx, c.mid[1] + dy];
    const [p, q] = [Math.cos(a) * s, Math.sin(a) * s];
    return { ...c, mid, quad: c.quad.map(([x, y]) => ((x -= c.mid[0]), (y -= c.mid[1]), [mid[0] + x * p - y * q, mid[1] + x * q + y * p])), size: s, turn: a };
  };

  /** 画竖着就横切，画横着就竖切；一拍甩进来一格 */
  const strips = (round, t) => {
    const tall = ah >= aw;
    const [A, B] = tall ? [ah, aw] : [aw, ah];
    const cuts = [-0.02, 0.3 + 0.06 * dice(round, 21), 0.63 + 0.06 * dice(round, 22), 1.02];
    const lean = [0, 0.05, -0.05, 0].map((v) => v * (round % 2 ? -1 : 1));
    return [0, 1, 2].map((i) => {
      const g = 0.006;
      const e = (k, s) => [cuts[k] * A - lean[k] * A * 0.5 + s * g, cuts[k] * A + lean[k] * A * 0.5 + s * g];
      const [[a0, a1], [b0, b1]] = [e(i, 1), e(i + 1, -1)];
      const q = [[-0.02, a0], [B + 0.02, a1], [B + 0.02, b1], [-0.02, b0]].map((p) => (tall ? p : [p[1], p[0]]));
      const c = aim(tall ? q : [q[0], q[3], q[2], q[1]], spot(i + round * 2));
      const from = (i + round) % 2 ? 1 : -1;
      const go = t < i ? 0 : over((t - i) / 0.4) * (1 - ease((t - 3.75 - i * 0.06) / 0.3));
      const slide = (1 - go) * from * (tall ? aw : ah) * 1.3;
      const drift = (t - i) / 4;
      return { ...move(c, tall ? [slide, 0] : [0, slide]), on: go > 0.001, set: i === 1 ? pick(round) : 0, cam: [(0.03 - 0.05 * drift) * from, 0.006, 0.12], push: 1 + 0.05 * drift, turn: 0.01 * from };
    });
  };

  /** 同一格印好几遍，一格一套墨：先挨个蹦出来，再一起换颜色 */
  const grid = (round, t) => {
    const [n, m] = aw > ah * 1.3 ? [3, 2] : ah > aw * 1.3 ? [2, 3] : [2, 2];
    const [w, h] = [aw / n, ah / m];
    const g = 0.005;
    const swap = t < 2 ? 0 : Math.min(3, 1 + Math.floor((t - 2) * 2));
    return Array.from({ length: n * m }, (_, i) => {
      const [x, y] = [i % n, Math.floor(i / n)];
      const j = (k) => side(round, i, k) * 0.0035;
      const [l, r] = [x ? x * w + g : -0.02, x < n - 1 ? (x + 1) * w - g : aw + 0.02];
      const [a, b] = [y ? y * h + g : -0.02, y < m - 1 ? (y + 1) * h - g : ah + 0.02];
      const c = aim([[l + j(1), a + j(2)], [r + j(3), a + j(4)], [r + j(5), b + j(6)], [l + j(7), b + j(8)]], spot(round), spot(round)[3] ? 1.25 : 1.45);
      const at = (y % 2 ? n - 1 - x : x) + y * n; // 蛇形走
      const born = at * (1.3 / (n * m));
      const go = t < born ? 0 : over((t - born) / 0.35) * (1 - ease((t - 3.7 - (n * m - at) * 0.03) / 0.16));
      return { ...move(c, [0, 0], mix(0.55, 1, go), (1 - go) * 0.25 * (at % 2 ? 1 : -1)), on: go > 0.02, set: [0, ...sets][(at + swap + round) % (sets.length + 1)], cam: [0.012 * Math.sin(t * 1.3 + i), 0.008 * Math.cos(t * 1.1 + i), 0.12], push: 1 + 0.03 * t };
    });
  };

  /** 整张画留在底下，印成黑白；几个小格啪啪弹在上头，各凑近看一处。挑不挡脸的地方放 */
  const boxes = new Map();
  const boxesOf = (round) => {
    if (boxes.has(round)) return boxes.get(round);
    const [fx, fy, fr] = spots[0];
    const unit = Math.sqrt(aw * ah);
    const sizes = [[0.62, 0.21], [0.3, 0.36], [0.34, 0.27], [0.26, 0.3]].map(([w, h]) => [Math.min(w * unit, aw * 0.72), h * unit]);
    const done = [];
    sizes.forEach(([w, h], i) => {
      let best = null;
      for (let k = 0; k < 90; k++) {
        const [x, y] = [mix(w * 0.42, aw - w * 0.42, dice(round, i, k, 1)), mix(h * 0.42, ah - h * 0.42, dice(round, i, k, 2))];
        const lap = (X, Y, W, H) => Math.max(0, Math.min(x + w / 2, X + W / 2) - Math.max(x - w / 2, X - W / 2)) * Math.max(0, Math.min(y + h / 2, Y + H / 2) - Math.max(y - h / 2, Y - H / 2));
        const cost = lap(fx, fy, fr * 2, fr * 2) * 5 + done.reduce((s, b) => s + lap(...b) * 3, 0) + 0.05 * Math.hypot(x / aw - 0.5, y / ah - 0.5) * -1;
        if (!best || cost < best[0]) best = [cost, x, y, w, h];
      }
      done.push(best.slice(1));
    });
    boxes.set(round, done);
    return done;
  };
  const insets = (round, t) =>
    boxesOf(round).map(([x, y, w, h], i) => {
      const a = side(round, i, 61) * 0.07;
      const j = (k) => side(round, i, k) * 0.012;
      const box = [[-w / 2 + j(1), -h / 2 + j(2)], [w / 2 + j(3), -h / 2 + j(4)], [w / 2 + j(5), h / 2 + j(6)], [-w / 2 + j(7), h / 2 + j(8)]].map(([p, q]) => [x + p * Math.cos(a) - q * Math.sin(a), y + p * Math.sin(a) + q * Math.cos(a)]);
      const [fx, fy, fr, eyes] = spots[0];
      const c = aim(box, i ? spot(i + round) : [fx, fy + (eyes ? 0 : fr * 0.3), fr], i ? 1.15 : 0.8);
      const born = [0.2, 1, 1.75, 2.5][i];
      const go = t < born ? 0 : over((t - born) / 0.3) * (1 - ease((t - 3.68 - i * 0.05) / 0.2));
      return { ...move(c, [0, 0], go, (1 - go) * 0.5 * (i % 2 ? 1 : -1)), on: go > 0.02, set: [0, pick(round + 1), 0, pick(round + 2)][i], cam: [0.02 * Math.sin(t + i), 0.012 * Math.cos(t * 0.8 + i), 0.16], push: 1 + 0.02 * (t - born), turn: a + (1 - go) * 0.5 * (i % 2 ? 1 : -1), drop: 0.012 * go };
    });

  /** 一面碎镜：绕着脸切三刀，脸整个留在中间那块。每块换个角度、换个画法，一拍重新摆一回，最后合起来。
      只照得到背景的那几块，改去凑近看别处 */
  const cuts = new Map();
  const shardsOf = (round) => {
    if (cuts.has(round)) return cuts.get(round);
    const [fx, fy, fr] = spots[0];
    const turn = dice(round, 71) * Math.PI;
    let list = [[[-0.02, -0.02], [aw + 0.02, -0.02], [aw + 0.02, ah + 0.02], [-0.02, ah + 0.02]]];
    for (let i = 0; i < 3; i++) {
      const a = turn + (i * 2 * Math.PI) / 3 + side(round, i, 72) * 0.2;
      const [nx, ny] = [Math.cos(a), Math.sin(a)];
      const d = nx * fx + ny * fy + Math.min(fr, 0.16) * (0.95 + 0.35 * dice(round, i, 73));
      const half = (q, s) => q.flatMap((p, k) => {
        const e = q[(k + 1) % q.length];
        const [u, v] = [p, e].map((o) => (nx * o[0] + ny * o[1] - d) * s);
        return [...(u >= 0 ? [p] : []), ...(u >= 0 !== v >= 0 ? [[0, 1].map((j) => mix(p[j], e[j], u / (u - v)))] : [])];
      });
      list = list.flatMap((q) => [half(q, 1), half(q, -1)]).filter((q) => q.length > 2);
    }
    let bare = 0;
    const done = list.map((q, i) => {
      const [x0, y0, x1, y1] = [Math.min(...q.map((p) => p[0])), Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[0])), Math.max(...q.map((p) => p[1]))];
      let [n, me] = [0, 0];
      for (let y = y0; y < y1; y += 0.015)
        for (let x = x0; x < x1; x += 0.015)
          if (q.every((p, k) => ((e) => (e[0] - p[0]) * (y - p[1]) - (e[1] - p[1]) * (x - p[0]) >= 0)(q[(k + 1) % q.length]))) n++, open(x, y) || me++;
      return { q, area: n * 0.015 ** 2, mid: [(x0 + x1) / 2, (y0 + y1) / 2], half: [(x1 - x0) / 2, (y1 - y0) / 2], face: q.every((p, k) => ((e) => (e[0] - p[0]) * (fy - p[1]) - (e[1] - p[1]) * (fx - p[0]) >= 0)(q[(k + 1) % q.length])), look: me < n * 0.2 ? spot(bare++) : null };
    }).filter((c) => c.area > 4e-4);
    cuts.set(round, done);
    return done;
  };
  const shards = (round, t) => {
    const k = Math.floor(t);
    const f = over((t - k) / 0.45);
    const gap = 0.006 * (1 - ease((t - 3.05) / 0.4)) * ease(t / 0.12);
    return shardsOf(round).map(({ q, mid, half, face, look }, i) => {
      const inside = (v, r, a) => (r * 2 < a ? clamp(v, r, a - r) : a / 2); // 凑近了看，别看到画外头去
      // 第 n 拍的样子：看哪儿、放多大、歪多少。头一拍以前和最后一拍都是原样
      const view = (n) => {
        if (n < 0 || n > 2) return [...mid, 1, 0];
        const j = (m) => side(round, i, n, m);
        const least = Math.max((half[0] * 2) / aw, (half[1] * 2) / ah) * 1.04;
        const z = Math.max(least, look ? clamp(Math.min(...half) / (look[2] * 0.8), 1.1, 3) : 1.12 + (face ? 0.2 : 0.45) * dice(round, i, n, 76));
        const [x, y] = look || mid;
        const s = face ? 0.012 : 0.045;
        return [inside(x + j(74) * s, half[0] / z, aw), inside(y + j(75) * s, half[1] / z, ah), z, j(77) * (face ? 0.1 : 0.2)];
      };
      const [p, v] = [view(k - 1), view(k)];
      const [x, y, zoom, turn] = v.map((n, j) => mix(p[j], n, f));
      const own = (face && k % 2 === 0) || (!look && (i + k + round) % 3 === 0) || t < 0.12 || t > 3.1; // 总有几块是原来的颜色
      return { quad: q, mid, half, zoom, at: [x, y], turn, on: t < 3.6, set: own ? 0 : pick(i + k), cam: [0, 0, 0.1], push: 1, gap, size: 1, bevel: gap * 1.25 };
    });
  };

  const HOW = { strips, grid, insets, shards };
  /** 这一刻的每一格，后面的盖在前面的上头 */
  const at = ({ k, t, round }) => HOW[k](round, t);
  /** 底下那张整画这时候看得见吗 */
  const covered = ({ k, t }) => ({ strips: t > 2.6 && t < 3.6, grid: t > 1.8 && t < 3.6, insets: false, shards: t < 3.5 })[k];
  return { at, covered };
};
