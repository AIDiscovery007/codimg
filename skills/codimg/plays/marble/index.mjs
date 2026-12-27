// 湿拓：说明和准备工作。画面全在网页里现算，这里核对设定，再从画里挑出颜料的颜色、滴在哪里
const PATTERNS = ['peacock', 'nonpareil', 'bouquet', 'swirl'];

/** 从小图里找花纹最密、又靠近中间的地方。返回 0..1 的坐标 */
function busiest({ w, h, rgba: px }) {
  const lum = (x, y) => ((i) => ((px[i] * 0.3 + px[i + 1] * 0.6 + px[i + 2] * 0.1) * px[i + 3]) / 255)((y * w + x) * 4);
  const e = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++)
    for (let x = 0, row = 0; x < w; x++) {
      if (x && y) row += Math.min(60, Math.abs(lum(x, y) - lum(x - 1, y)) + Math.abs(lum(x, y) - lum(x, y - 1)));
      e[(y + 1) * (w + 1) + x + 1] = e[y * (w + 1) + x + 1] + row;
    }
  const r = Math.max(2, Math.round(Math.max(w, h) * 0.09));
  let best = [0.5, 0.45];
  let top = -1;
  for (let y = 0; y < h; y += 2)
    for (let x = 0; x < w; x += 2) {
      const [x0, x1, y0, y1] = [Math.max(0, x - r), Math.min(w, x + r), Math.max(0, y - r), Math.min(h, y + r)];
      const s = e[y1 * (w + 1) + x1] - e[y0 * (w + 1) + x1] - e[y1 * (w + 1) + x0] + e[y0 * (w + 1) + x0];
      const v = s * Math.exp(-(((x / w - 0.5) / 0.26) ** 2) - ((y / h - 0.42) / 0.26) ** 2);
      if (v > top) [top, best] = [v, [x / w, y / h]];
    }
  return best;
}

/** 四种颜料：都是画里大片出现过的颜色，彼此拉得开，深浅交替着排。plain 是画里最大的一片平涂占几成 */
function inks({ rgba: px }) {
  const bins = new Map();
  let all = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 200) continue;
    all++;
    const key = ((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4);
    const b = bins.get(key) || [0, 0, 0, 0];
    b[0] += px[i];
    b[1] += px[i + 1];
    b[2] += px[i + 2];
    b[3]++;
    bins.set(key, b);
  }
  const total = px.length / 4;
  const list = [...bins.values()].filter((b) => b[3] > all * 0.0012).map(([r, g, b, n]) => ({ c: [r / n, g / n, b / n], n: n / all }));
  if (!list.length) list.push({ c: [120, 120, 120], n: 1 });
  const far = (a, b) => Math.hypot((a[0] - b[0]) * 0.8, a[1] - b[1], (a[2] - b[2]) * 0.6);
  const paper = px[3] < 200 ? [255, 255, 255] : [...px.slice(0, 3)]; // 左上角的颜色，透明底当白纸
  const plain = Math.max(1 - all / total, ...list.map((l) => list.reduce((t, o) => t + (far(l.c, o.c) < 14 ? o.n : 0), 0)));
  const chroma = (c) => (Math.max(...c) - Math.min(...c)) / 255;
  const got = plain > 0.4 ? [{ c: paper, skip: true }] : [];
  while (got.filter((g) => !g.skip).length < 4) {
    let best = null;
    let top = -1;
    for (const l of list) {
      const d = got.length ? Math.min(...got.map((g) => far(g.c, l.c))) : 60;
      const v = Math.min(d, 110) * (0.35 + chroma(l.c)) * l.n ** 0.22;
      if (v > top) [top, best] = [v, l];
    }
    got.push({ c: best.c });
  }
  const lum = (c) => c[0] * 0.3 + c[1] * 0.6 + c[2] * 0.1;
  const s = got.filter((g) => !g.skip).map((g) => g.c).sort((a, b) => lum(b) - lum(a));
  return { plain, inks: [s[0], s[2], s[1], s[3]].flat().map((v) => Math.round(v) / 255).map((v) => +v.toFixed(3)) };
}

export default {
  order: 8,
  name: '湿拓',
  line: '画浮在水面上，拿针和梳子把它梳成一张大理石花纹纸，再让每一根丝原路流回去，变回原画；几张画就在花纹最细时换成下一张',
  suits: '任何画；颜色多、主体清楚的最惊人',
  takes: [1, 8],
  look: '先是花纹最细的那一刻，再是刚认得出原画的那一刻',
  words: {
    zh: { comb: '梳一遍', smooth: '抚平', redo: '再梳回去', hint: '拖动是拿针拉颜料，按住是一滴一滴推开', back: '点「抚平」，每一根丝都原路流回去' },
    en: { comb: 'Marble it', smooth: 'Smooth it', redo: 'Comb it again', hint: 'Drag to pull the paint. Hold to let drops fall.', back: 'Press “Smooth it” and every thread flows back.' },
  },
  async prepare({ arts, small, names, die, settle, points }) {
    const s = settle({ pattern: 'peacock', seconds: 15, focus: null, auto: 8, once: false, seed: 1 });
    const patterns = [].concat(s.pattern);
    for (const p of patterns) if (!PATTERNS.includes(p)) die(`pattern 只能是 ${PATTERNS.join('、')}，收到「${p}」`);
    if (!(s.seconds >= 8 && s.seconds <= 40)) die(`seconds 是从开始梳到变回画一共几秒，8 到 40，收到「${s.seconds}」`);
    const looks = points('focus', s.focus).map((p, i) => {
      const at = p ? [p[0] / arts[i].w, p[1] / arts[i].h] : busiest(small[i]);
      const { plain, inks: ink } = inks(small[i]);
      return { focus: at.map((v) => +v.toFixed(4)), inks: ink, plain: +plain.toFixed(2) };
    });
    return {
      title: names.length > 1 ? names.join(' → ') : names[0],
      spec: { patterns, seconds: s.seconds, looks, auto: s.auto, once: s.once, seed: s.seed },
    };
  },
};
