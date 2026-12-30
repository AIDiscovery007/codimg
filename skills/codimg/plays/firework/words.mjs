// 天上的字：一行行拆成一发一发的，排成几拨。不读文件、不联网，网页里也能直接用
const HEART = { a: 1000, box: [70, -40, 930, 740], path: 'm500 40c-60-60-430-290-430-540c0-130 95-240 225-240c85 0 160 45 205 120c45-75 120-120 205-120c130 0 225 110 225 240c0 250-370 480-430 540z' };
const TAIL = /[!?,.;:~…！？，。、；：～）)」』”’]/; // 标点跟着前面那个字
/** 一行字拆成一发一发的：汉字一个字一发，字母、数字一个词一发。{ t 写什么, gap 前面空多少, a 走多宽, box, d 轮廓, red 红的那部分轮廓 }，长度以一个字高的千分之一计。取不到毛笔字就没有后几样，网页里用系统的字体写 */
const split = (line, glyphs) => {
  const out = [];
  let gap = 0;
  for (const c of line) {
    if (!c.trim()) gap = 260;
    else {
      const alone = c > '\u2e80' || /[❤♥]/.test(c);
      const last = out.at(-1);
      if (last && (TAIL.test(c) || (!alone && !last.alone && !gap))) last.t += c;
      else out.push({ t: c, alone, gap: out.length ? gap : 0 });
      gap = 0;
    }
  }
  return out.map(({ t, gap }) => {
    if (!glyphs && !/[❤♥]/.test(t)) return { t, gap };
    let a = 0;
    const box = [1e9, 1e9, -1e9, -1e9];
    let [d, red] = ['', ''];
    for (const c of t) {
      const heart = /[❤♥]/.test(c);
      const g = heart ? HEART : glyphs?.[c] || { a: 300 };
      const slack = c > '\u2e80' && g.path && TAIL.test(c) ? g.box[0] - 70 : 0; // 全角的标点居中占着一整个字，收窄了紧跟前面那个字
      const x = a - slack;
      if (g.path) {
        if (heart) red += `M${x} 0${g.path}`;
        else d += `M${x} 0${g.path}`;
        [box[0], box[1], box[2], box[3]] = [Math.min(box[0], x + g.box[0]), Math.min(box[1], g.box[1]), Math.max(box[2], x + g.box[2]), Math.max(box[3], g.box[3])];
      }
      a = slack ? x + g.box[2] + (/[！？～）]/.test(c) ? 70 : 230) : a + g.a;
    }
    return { t, gap, a, box, d, red };
  });
};
/** 挨着的 n 发并成一发 */
const merge = (line, n) =>
  Array.from({ length: Math.ceil(line.length / n) }, (_, i) =>
    line.slice(i * n, i * n + n).reduce((p, q) => {
      if (!p.box || !q.box) return { t: p.t + (q.gap ? ' ' : '') + q.t, gap: p.gap };
      const x = p.a + q.gap;
      const shift = (d) => d.replace(/M(-?\d+) 0/g, (_, v) => `M${+v + x} 0`);
      const box = [p.box[0], Math.min(p.box[1], q.box[1]), x + q.box[2], Math.max(p.box[3], q.box[3])];
      return { ...p, t: p.t + q.t, a: x + q.a, box, d: p.d + shift(q.d), red: p.red + shift(q.red) };
    }),
  );

/** lines 是几行字，glyphs 是每一行的毛笔字轮廓（brush.mjs 给的，或者从 brush.json 里挑；没有就不给，用系统的字体写）。
    出来的是 spec.wish：一起挂在天上的是一拨，最多三行；一拨最多八发，再多就几个字并成一发 */
export const words = (lines, glyphs) => {
  const few = Math.ceil(lines.length / Math.ceil(lines.length / 3));
  const sets = [];
  for (let i = 0; i < lines.length; i += few) {
    const rows = lines.slice(i, i + few).map((w, k) => split(w, glyphs?.[i + k]));
    let n = 1;
    while (rows.reduce((k, l) => k + Math.ceil(l.length / n), 0) > 8) n *= 2;
    sets.push(rows.map((l) => merge(l, n)));
  }
  return sets;
};
