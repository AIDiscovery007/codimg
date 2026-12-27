/* 合影怎么排：一张在前，别的在它身后的上方和两边排成一两道弧；手机竖屏上就一层层往上摞。
   试几百种排法，各自放大到正好装下，挑露出来的面积最大、每张都至少露出四成半的 */
/** cards：前面那张、最靠后的、…、最靠前的，每张 { a 宽高比, t 比一般的卡高几倍 }；W、H：能用的地方多宽多高。
    返回同样顺序的 { x, y, h, roll }，原点在这块地方的正中 */
const packGroup = (cards, W, H) => {
  const m = cards.length - 1;
  /** 每张露出来几成：撒 80 个点，看被前面的挡住多少 */
  const seen = (list) =>
    list.map((c, i) => {
      if (!i) return 1;
      const [co, si] = [Math.cos(c.roll), Math.sin(c.roll)];
      let n = 0;
      for (let k = 0; k < 80; k++) {
        const [u, v] = [(((k % 8) + 0.5) / 8 - 0.5) * c.h * c.a, ((Math.floor(k / 8) + 0.5) / 10 - 0.5) * c.h];
        const [x, y] = [c.x + u * co - v * si, c.y + u * si + v * co];
        const under = (o, j) => {
          if (j && j <= i) return false;
          const [dx, dy, p, q] = [x - o.x, y - o.y, Math.cos(o.roll), Math.sin(o.roll)];
          return Math.abs(dx * p + dy * q) < (o.h * o.a) / 2 && Math.abs(dy * p - dx * q) < o.h / 2;
        };
        if (!list.some(under)) n++;
      }
      return n / 80;
    });
  /** 一种排法。rows 几行，part 后面的是前面的几倍大，rise 最前一行高出前面那张多少，gap 挨着的两张隔开几成宽（0：排到前面那张的两边去），side 一左一右（只有两张时） */
  const lay = (rows, part, rise, gap, side) => {
    const list = cards.map(({ a, t }, i) => ({ a, h: i ? t * part : t, x: 0, y: t / 2, roll: 0 }));
    const n = Math.ceil(m / rows);
    const wide = (c) => c.a * c.h;
    for (let row = 0; row < rows; row++) {
      const line = list.slice(1 + row * n, 1 + row * n + n);
      const top = list[0].h + part * (rise + 0.45 * (rows - 1 - row));
      const steps = line.map((c, i) => (i ? (wide(line[i - 1]) + wide(c)) / 2 : 0));
      const whole = steps.reduce((a, b) => a + b, 0);
      const k = gap || (whole ? Math.max(1.04, wide(list[0]) / whole + 0.55 / (line.length - 1)) : 1);
      let x = (-whole * k) / 2;
      line.forEach((c, i) => {
        c.x = x += steps[i] * k;
        c.roll = whole ? -x * Math.min(0.75 / list[0].h, 0.6 / (whole * k)) : 0;
        if (!whole && rows > 1) c.x = (row % 2 ? -0.12 : 0.12) * wide(c);
        if (side) [c.x, c.roll] = [-wide(list[0]) / 2 - 0.2 * wide(c), 0.12];
        c.y = top - c.h / 2 - Math.abs(c.x) * Math.tan(Math.abs(c.roll) / 2);
      });
    }
    // 放大到正好装下，摆到正中
    const reach = list.map((c) => [0, 1].map((k) => (Math.abs(Math[k ? 'sin' : 'cos'](c.roll)) * wide(c) + Math.abs(Math[k ? 'cos' : 'sin'](c.roll)) * c.h) / 2));
    const [l, r, b, t] = [Math.min(...list.map((c, i) => c.x - reach[i][0])), Math.max(...list.map((c, i) => c.x + reach[i][0])), Math.min(...list.map((c, i) => c.y - reach[i][1])), Math.max(...list.map((c, i) => c.y + reach[i][1]))];
    const k = Math.min(W / (r - l), H / (t - b));
    return list.map((c) => ({ a: c.a, x: (c.x - (l + r) / 2) * k, y: (c.y - (t + b) / 2) * k, h: c.h * k, roll: c.roll }));
  };
  if (!m) return lay(0, 1, 0, 1);
  let best = { score: -9 };
  for (let rows = 1; rows <= m; rows++)
    for (const part of [0.55, 0.65, 0.75, 0.85])
      for (const rise of [0, 0.25, 0.5, 0.75])
        for (const gap of m === rows ? [1] : rows > 1 ? [0.45, 0.6, 0.8, 1.04] : [0.45, 0.6, 0.8, 1.04, 1.3, 0])
          for (const side of m === 1 ? [false, true] : [false]) {
            const list = lay(rows, part, rise, gap, side);
            const size = (q) => list.reduce((s, c, i) => s + (i ? (Math.sqrt(q[i] * c.a) * c.h * 1.5) / m : Math.sqrt(c.a) * c.h * 1.25), 0);
            if (size(list.map(() => 1)) <= best.score) continue; // 全露出来也比不过，就不细看了
            const open = seen(list);
            const score = size(open) - Math.max(0, 0.45 - Math.min(...open)) * 1.2 * Math.sqrt(W * H);
            if (score > best.score) best = { score, list };
          }
  return best.list;
};
