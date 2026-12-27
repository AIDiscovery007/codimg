// 自动试数：给出「哪个元素的哪个属性、大概在什么范围」，在同一个打开的页面里逐个试，挑和原图差得最少的值。
// 省掉「改一点、截图、再比」的手工循环。
import { decodePNG } from './png.mjs';

const NUM = '-?\\d*\\.?\\d+';
const RULE = new RegExp(
  `^(.+?)\\{\\s*([-\\w]+)\\s*:\\s*(${NUM})\\s*([a-z%]*)\\s*\\.\\.\\s*(${NUM})\\s*([a-z%]*)\\s*(?:/\\s*(${NUM}))?\\s*;?\\s*\\}$`,
  'i',
);

/** 'h1{letter-spacing:0..4px/0.1}' → { sel, prop, lo, hi, unit, step } */
export function parseRule(s) {
  const m = RULE.exec(s.trim());
  if (!m) throw new Error(`看不懂「${s}」。写法：'选择器{属性:从..到px}'，例如 'h1{letter-spacing:0..4px}'，要指定步长写成 0..4px/0.1`);
  const [lo, hi] = [+m[3], +m[5]].sort((a, b) => a - b);
  const unit = m[6] || m[4] || (/^(line-height|opacity|font-weight|flex|scale|--.*)$/.test(m[2]) ? '' : 'px');
  return { sel: m[1].trim(), prop: m[2], lo, hi, unit, step: m[7] ? Math.abs(+m[7]) : 0 };
}
const inside = (b, x, y) => x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h;
const touches = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const join = (a, b) => {
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};
const tidy = (v) => +v.toFixed(4);
const digits = (v) => (String(tidy(v)).split('.')[1] || '').length;

export async function tune(im, pg, rules, dpr = 1) {
  // 过渡动画要关掉，否则截到的是半路上的样子
  const css = () =>
    [
      '*{transition:none !important}',
      ...rules.filter((r) => r.now !== null).map((r) => `${r.sel}{${r.prop}:${tidy(r.now)}${r.unit} !important}`),
    ].join('\n');
  const shoot = async (box) => {
    await pg.eval(`(()=>{let e=document.getElementById('codimg-tune');if(!e){e=document.createElement('style');e.id='codimg-tune';document.head.append(e)}
      e.textContent=${JSON.stringify(css())}})()`); // 截图本身会等新的一帧
    return decodePNG(await pg.shot(box && { x: box.x / dpr, y: box.y / dpr, width: box.w / dpr, height: box.h / dpr }), true);
  };
  /** 截图 s 和原图在 box 这一块的均方根差，skip 里的几块不算；s 从自己的 (ox, oy) 处取 */
  const cost = (s, box, skip = [], ox = 0, oy = 0) => {
    let e = 0;
    let n = 0;
    for (let y = 0; y < box.h; y++)
      for (let x = 0; x < box.w; x++) {
        if (skip.some((o) => inside(o, box.x + x, box.y + y))) continue;
        n++;
        const p = ((oy + y) * s.w + ox + x) * 4;
        const q = ((box.y + y) * im.w + box.x + x) * 4;
        for (let c = 0; c < 3; c++) e += ((s.rgba[p + c] ?? 0) - im.rgba[q + c]) ** 2;
      }
    return Math.sqrt(e / (Math.max(1, n) * 3));
  };
  for (const r of rules) {
    r.now = null; // null = 用页面自己的写法
    r.was = await pg.eval(
      `(()=>{const e=document.querySelector(${JSON.stringify(r.sel)});return e?getComputedStyle(e).getPropertyValue(${JSON.stringify(r.prop)}).trim():null})()`,
    );
    if (r.was === null) throw new Error(`页面里没有 ${r.sel}`);
  }
  const all = { x: 0, y: 0, w: im.w, h: im.h };
  const start = await shoot();
  const first = cost(start, all);
  // 每一项会影响哪一块：两头各截一张，变了的地方就是要比的范围
  for (const r of rules) {
    const ends = [];
    for (const v of [r.lo, r.hi]) {
      r.now = v;
      ends.push(await shoot());
    }
    r.now = null;
    let [x0, y0, x1, y1] = [im.w, im.h, -1, -1];
    r.hit = [];
    for (let y = 0; y < Math.min(im.h, start.h); y++)
      for (let x = 0; x < Math.min(im.w, start.w); x++) {
        const i = (y * start.w + x) * 4;
        if (ends.every((s) => [0, 1, 2].every((k) => s.rgba[i + k] === start.rgba[i + k]))) continue;
        r.hit.push([x, y]);
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    if (x1 < 0) {
      r.dead = true;
      continue;
    }
    const box = { x: Math.max(0, x0 - 2), y: Math.max(0, y0 - 2) };
    box.w = Math.min(im.w, x1 + 3) - box.x;
    box.h = Math.min(im.h, y1 + 3) - box.y;
    r.box = box;
    r.from = r.to = cost(start, box, [], box.x, box.y);
  }
  // 一项影响的范围套着另一项的（左边一列的宽度会推动右边所有列）：从外往里找，第一轮只看它独自影响的那部分，免得互相将就
  const live = rules.filter((r) => !r.dead).sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
  for (const r of live) {
    const size = (o) => o.box.w * o.box.h;
    const inner = live.filter(
      (o) => o !== r && size(o) < size(r) * 0.97 && inside(r.box, o.box.x, o.box.y) && inside(r.box, o.box.x + o.box.w - 1, o.box.y + o.box.h - 1),
    );
    const skip = inner.map((o) => o.box);
    r.skip = r.hit.filter(([x, y]) => !skip.some((o) => inside(o, x, y))).length >= 20 ? skip : [];
    r.end = r.step || (r.unit === '%' ? 0.02 : r.unit === 'px' ? 0.1 : 0.01);
  }
  /** 沿一条线找最低点：set(t) 摆好各项的值；先粗后细，直到步长够小。from = 已知的好位置，有它就只在附近找 */
  const search = async (set, lo, hi, end, box, skip, from = null) => {
    const seen = new Map();
    const test = async (t) => {
      t = tidy(t);
      if (t < lo - 1e-9 || t > hi + 1e-9 || seen.has(t)) return;
      set(t);
      seen.set(t, cost(await shoot(box), box, skip));
    };
    const least = () => [...seen].sort((a, b) => a[1] - b[1])[0];
    let step = Math.max(end, (hi - lo) / 12);
    if (step > end) {
      const p = 10 ** Math.floor(Math.log10(step));
      step = Math.max(
        end,
        [1, 2, 5, 10].map((k) => k * p).find((v) => v >= step - 1e-9),
      );
    }
    if (from === null) {
      for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9; v += step) await test(v);
      await test(lo);
      await test(hi);
    } else await test(from);
    while (step > end + 1e-9) {
      const [mid] = least();
      const next = Math.max(end, step / 5);
      for (let v = mid - step; v <= mid + step + 1e-9; v += next) await test(Math.round(v / end) * end);
      step = next;
    }
    // 一段取值画出来都一样（文字的纵向位置会取整）：取这一段里最整齐、最居中的
    const [best, low] = least();
    const at = [...seen.keys()].sort((a, b) => a - b);
    let [a, b] = [at.indexOf(best), at.indexOf(best)];
    while (a > 0 && seen.get(at[a - 1]) <= low + 0.004) a--;
    while (b < at.length - 1 && seen.get(at[b + 1]) <= low + 0.004) b++;
    const mid = (at[a] + at[b]) / 2;
    const pick = at.slice(a, b + 1).sort((p, q) => digits(p) - digits(q) || Math.abs(p - mid) - Math.abs(q - mid))[0];
    return { best, low, pick, span: [at[a], at[b]] };
  };
  let moves = 0;
  /** 逐项找，轮流到都不再变为止 */
  const each = async (rounds, fresh) => {
    for (let round = 0; round < rounds; round++)
      for (const r of live) {
        if (r.stamp === moves) continue; // 上次找完之后别的都没动过
        const { box, now: before } = r;
        const skip = fresh && !round ? r.skip : [];
        const here = cost(await shoot(box), box, skip);
        const t = await search((v) => (r.now = v), r.lo, r.hi, r.end, box, skip, round || !fresh ? before : null);
        if (t.low < here - 1e-6) {
          Object.assign(r, { now: t.pick, span: t.span, edge: t.best <= r.lo + 1e-9 || t.best >= r.hi - 1e-9 });
          moves++;
        } else {
          r.now = before;
          if (before === null && t.low < here + 0.02) r.same = t.pick; // 页面自己的写法换算成这个单位是多少
        }
        r.stamp = skip.length ? -1 : moves;
      }
  };
  await each(4, true);
  // 两项此消彼长时（这一列宽一点、下一列窄一点）单独动哪一个都变差，会卡住：成对地动
  for (let again = live.length > 1, n = 0; again && n < 2; n++) {
    again = false;
    for (const [i, p] of live.entries())
      for (const q of live.slice(i + 1)) {
        if (p.unit !== q.unit || !touches(p.box, q.box)) continue;
        for (const sign of [-1, 1]) {
          const [a, b] = [p, q].map((r) => r.now ?? r.same);
          if (a === undefined || b === undefined) continue;
          const old = [p.now, q.now];
          const box = join(p.box, q.box);
          const here = cost(await shoot(box), box);
          const far = Math.min(p.hi - p.lo, q.hi - q.lo) / 3;
          const lo = Math.max(-far, p.lo - a, sign > 0 ? q.lo - b : b - q.hi);
          const hi = Math.min(far, p.hi - a, sign > 0 ? q.hi - b : b - q.lo);
          if (hi - lo < p.end) continue;
          const t = await search((d) => ([p.now, q.now] = [a + d, b + sign * d]), lo, hi, Math.max(p.end, q.end), box, []);
          if (t.low < here * 0.98 - 1e-6) {
            [p.now, q.now] = [tidy(a + t.best), tidy(b + sign * t.best)];
            for (const r of [p, q]) r.span = [r.now, r.now];
            moves++;
            again = true;
          } else [p.now, q.now] = old;
        }
      }
    if (again) await each(2, false);
  }
  for (const r of live) r.to = cost(await shoot(r.box), r.box);
  return { first, last: cost(await shoot(), all), rules: rules.map(({ stamp, box, hit, skip, end, same, ...r }) => r) };
}
