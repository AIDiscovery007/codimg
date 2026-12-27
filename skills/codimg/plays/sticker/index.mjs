// 贴贴：说明和准备工作。找出画里的主角、抠下来、算出贴纸的裁切线；印着什么、什么膜、怎么揭怎么贴，全在网页里现算
import { MATTE, inward, scissors } from '../matte.mjs';
import { SUBJECT, leads, ready } from '../subject.mjs';
import { dieLine, thin } from './die.mjs';

// 换膜的一排小圆，样子就是那种膜
const CSS = `
      #films{position:fixed;left:50%;bottom:calc(58px + max(14px,env(safe-area-inset-bottom)));transform:translateX(-50%);display:flex;gap:4px;padding:4px;opacity:0;pointer-events:none}
      #films.on{pointer-events:auto}
      .bare #films{display:none}
      #films button{all:unset;box-sizing:border-box;position:relative;width:40px;height:40px;border-radius:50%;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
      #films button::before{content:"";position:absolute;inset:7px;border-radius:50%;box-shadow:0 0 0 1px rgba(0,0,0,.14),0 1px 3px rgba(0,0,0,.28)}
      #films button[aria-pressed=true]::after{content:"";position:absolute;inset:2.5px;border-radius:50%;border:1.5px solid #fff}
      #films button:focus-visible{outline:2px solid #3b82f6;outline-offset:-1px}
      #films .gloss::before{background:linear-gradient(135deg,#fff 0 34%,#d9dadd 35% 58%,#f1f1f2 59%)}
      #films .matte::before{background:#d6d5d1}
      #films .holo::before{background:conic-gradient(from 40deg,#f7c6e6,#c9c4ff,#b6e6ff,#bff5d8,#fdf3b8,#ffd0c4,#f7c6e6)}
      #films .glitter::before{background:radial-gradient(circle at 30% 34%,#fff 0 1.4px,transparent 1.8px),radial-gradient(circle at 62% 26%,#ffe7f6 0 1.2px,transparent 1.6px),radial-gradient(circle at 72% 58%,#fff 0 1.5px,transparent 1.9px),radial-gradient(circle at 42% 70%,#e2f6ff 0 1.3px,transparent 1.7px),radial-gradient(circle at 24% 60%,#fff6cf 0 1px,transparent 1.4px),#a9abb3}
      #films .dome::before{background:radial-gradient(circle at 34% 28%,#fff 0 12%,rgba(255,255,255,0) 30%),radial-gradient(circle at 66% 74%,rgba(255,255,255,.75),rgba(255,255,255,0) 40%),#aeb9c4}
      #hint{bottom:calc(104px + max(14px,env(safe-area-inset-bottom)))!important}`;

/** 五种膜，先后和 film.js 里的号码一样 */
const FILMS = { gloss: '亮膜', matte: '哑膜', holo: '镭射', glitter: '闪粉', dome: '滴胶' };

export default {
  order: 18,
  name: '贴贴',
  line: '画里的主体变成一张真贴纸：长出白边、盖上亮膜，从边上揭起来会卷，贴到桌上还能换膜',
  suits: '有主角的画：人物、动物、器物、logo；几个主角就是几张贴纸',
  takes: [1, 1],
  files: ['sticker/film.js', 'sticker/paper.js'],
  css: CSS,
  sounds: [], // 不收声音表：哪张画都只出贴纸自己的声音
  words: {
    zh: { make: '做成贴纸', peel: '揭下来', back: '贴回去', pull: '捏住它，拖一下，揭起来', desk: '拖起来换个地方，点空处再贴一张', ...FILMS },
    en: { make: 'Make stickers', peel: 'Peel', back: 'Put it back', pull: 'Drag it to peel it off', desk: 'Drag to move it. Tap an empty spot for another.', gloss: 'Gloss', matte: 'Matte', holo: 'Holographic', glitter: 'Glitter', dome: 'Epoxy dome' },
  },
  look: '桌上那几格看贴纸的样子，贴满以后看主角有没有被压住',
  proof: ['剪影', '抠下来的主角带着白边。看有没有漏一截、带上了背景、几样连成一张：不对就照上面打印的框改 who'],
  async prepare({ arts, render, cache, die, note, settle }) {
    const s = settle({ who: 'auto', film: 'gloss', edge: 1, desk: 'auto', auto: 7, once: false, seed: 1 });
    if (!(s.edge >= 0.5 && s.edge <= 2)) die(`edge 是白边多宽，1 是平常，写 0.5 到 2。收到「${s.edge}」`);
    const film = Object.entries(FILMS).findIndex((v) => v.includes(s.film));
    if (film < 0) die(`film 是先盖哪种膜：${Object.entries(FILMS).map((v) => v.join(' ')).join('、')}，写英文、中文都行。收到「${s.film}」`);
    const cloth = s.desk === 'auto' ? null : linear(s.desk, die);
    const [{ w, h, meta }] = arts;
    const [W, H] = meta?.from || [w, h]; // 用户写的坐标照他那张图
    if (s.who === 'all') die('who=all 说不清：画里每一样都要，就别写 who，工具自己找；整张画做成一张贴纸，写 who=whole');
    const whole = s.who === 'whole' || s.who === '整张';
    const asked = whole || s.who === 'auto' ? s.who : wanted(s.who, W, H, die);
    const k = Math.min(1, 2000 / Math.max(w, h)); // 太大的画缩小了抠
    const im = await render(0, { scale: k });
    const raw = whole ? null : await cache(['cut', MATTE, SUBJECT, asked, k], () => cutout(im, asked, [im.w / W, im.h / H], { note, die }).catch((e) => die(e.message))); // prettier-ignore
    let parts = raw ? unpack(raw) : [];
    if (!parts.length) {
      if (asked === 'auto') note('没找到明显的主角，整张画做成一张贴纸。想要其中一样，用 who 框出来');
      parts = [{ x: 0, y: 0, w: im.w, h: im.h, a: new Uint8Array(im.w * im.h).fill(255) }];
    }
    const cuts = [];
    const blobs = {};
    for (const [n, o] of parts.entries()) {
      const edge = 0.036 * Math.sqrt(o.w * o.h) * s.edge;
      const { line, keep } = dieLine(o, edge);
      for (let y = 0; y < o.h; y++) for (let x = 0; x < o.w; x++) if (o.a[y * o.w + x] && !keep(x, y)) o.a[y * o.w + x] = 0;
      blobs['m' + n] = o.a;
      blobs['i' + n] = Uint8Array.from(inward(o), (v) => v + 128);
      cuts.push({ at: [o.x, o.y, o.w, o.h], edge: +edge.toFixed(1), line: thin(line, 0.12).flatMap(([x, y]) => [+(x + o.x).toFixed(1), +(y + o.y).toFixed(1)]) });
    }
    if (raw && parts.length === cuts.length) {
      const boxes = parts.map((o) => [(o.x * W) / im.w, (o.y * H) / im.h, (o.w * W) / im.w, (o.h * H) / im.h].map(Math.round).join(','));
      note(`贴纸 ${parts.length} 张，各自的框（左,上,宽,高，原图像素）：${boxes.join(' ; ')}。漏了、不对就把要的框全写上：--set who='框 ; 框'；整张画做成一张写 who=whole`);
    }
    return {
      spec: { cuts, k: +(im.w / w).toFixed(5), margin: Math.round(margin(cuts, im.w, im.h)), desk: cloth || desk(im, cuts), film, auto: s.auto, once: s.once, seed: s.seed },
      blobs,
      proof: () => proof(im, cuts, blobs),
      sounds: ({ use }) => ({ off: use('sticker/off', '揭下来'), tack: use('sticker/tack', '慢慢揭'), pat: use('sticker/pat', '贴下去'), sheet: use('sticker/sheet', '抽纸'), rub: use('sticker/rub', '抹平') }),
    };
  },
};

/** 用户写的 who → [{ box, on, off, also }]。字符串写框，几个用分号隔开；要点几下的写成对象 */
function wanted(who, W, H, die) {
  const list = (Array.isArray(who) ? who : typeof who === 'string' ? who.split(';').filter((v) => v.trim()) : [who]).map((v) => (typeof v === 'string' ? { box: v } : v));
  const nums = (v, n) => {
    const t = (typeof v === 'string' ? v.split(',') : v || []).map(Number);
    if (t.length !== n || !t.every(Number.isFinite) || t[0] < 0 || t[1] < 0 || t[0] > W || t[1] > H || t[2] < 1 || t[3] < 1) die(`who 里的「${v}」不对：${n > 2 ? '框写成 "左,上,宽,高"' : '点写成 "x,y"'}，原图像素，这张画是 ${W}×${H}`);
    return t;
  };
  if (!list.length || list.length > 9) die('who 是哪几样东西做成贴纸，1 到 9 个框');
  return list.map((o, i) => {
    const odd = Object.keys(o || {}).filter((k) => !['box', 'on', 'off', 'also'].includes(k));
    if (!o || odd.length || !(o.box || o.on)) die(`who 第 ${i + 1} 样写成 { box: "左,上,宽,高", on: ["x,y"], off: ["x,y"], also: ["x,y"] }，box 和 on 至少写一样${odd.length ? `，没有 ${odd.join('、')} 这一项` : ''}`);
    const dots = (v) => (v === undefined ? [] : [].concat(v)).map((p) => nums(p, 2));
    return { ...(o.box ? { box: nums(o.box, 4) } : {}), on: dots(o.on), off: dots(o.off), also: dots(o.also) };
  });
}

/** 抠：写了框的照框，没写的自己找。结果压成一份字节存起来 */
async function cutout(im, asked, [kx, ky], { note, die }) {
  if (asked === 'auto') await ready(note);
  const S = await scissors(im, { note });
  const to = ([x, y, w = 0, h = 0]) => [x * kx, y * ky, w * kx, h * ky];
  const list =
    asked === 'auto'
      ? // 小东西凑近了重新认一遍，比照着小格子抠得细
        (await leads(im, S)).map((o) => (Math.max(o.box[2], o.box[3]) < 0.2 * Math.max(im.w, im.h) ? { box: o.box, on: [o.on] } : { mask: o.mask }))
      : asked.map((o) => ({ box: o.box && to(o.box), on: o.on.map(to), off: o.off.map(to), also: o.also.map(to) }));
  const out = [];
  for (const [i, o] of list.entries()) {
    const got = await S.thing({ ...o, gaps: true });
    if (got) out.push(got);
    else if (asked !== 'auto') die(`who 第 ${i + 1} 样没认出东西：框要把它整个框住，再在它身上点一下（on）`);
  }
  out.sort((a, b) => a.x + a.w / 2 - b.x - b.w / 2);
  const head = Buffer.from(JSON.stringify(out.map(({ x, y, w, h }) => ({ x, y, w, h }))));
  return Buffer.concat([Buffer.from(Uint32Array.of(head.length).buffer), head, ...out.map((o) => Buffer.from(o.a))]);
}
function unpack(raw) {
  const n = raw.readUInt32LE(0);
  let at = 4 + n;
  return JSON.parse(raw.subarray(4, at)).map((o) => ({ ...o, a: new Uint8Array(raw.subarray(at, (at += o.w * o.h))) }));
}

/** 贴纸纸四周留多宽的白边：主体碰到画边的，白边会伸出去，要包得住 */
function margin(cuts, w, h) {
  let out = 0.028 * Math.min(w, h);
  for (const { line, edge } of cuts) for (let i = 0; i < line.length; i += 2) out = Math.max(out, Math.max(-line[i], line[i] - w, -line[i + 1], line[i + 1] - h) + edge * 0.6);
  return out;
}

const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
function linear(hex, die) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) die(`desk 是桌面的颜色，写成 #5c6f7a 这样。收到「${hex}」`);
  return [0, 2, 4].map((i) => +lin(parseInt(m[1].slice(i, i + 2), 16)).toFixed(4));
}
/** 桌面：取画里背景的色相，收得很灰，明暗定在中间，白边才衬得出来。背景是黑白灰的，用石板蓝 */
function desk({ w, h, rgba }, cuts) {
  let [A, B, n] = [0, 0, 0];
  const own = (x, y) => cuts.some(({ at }) => x >= at[0] && y >= at[1] && x < at[0] + at[2] && y < at[1] + at[3]);
  const step = Math.max(1, Math.round(Math.sqrt((w * h) / 2e4)));
  for (const loose of [false, true]) {
    for (let y = 0; y < h; y += step)
      for (let x = 0; x < w; x += step) {
        if (!loose && own(x, y)) continue;
        const [r, g, b] = [0, 1, 2].map((c) => lin(rgba[(y * w + x) * 4 + c]));
        const [l, m, s] = [0.4122 * r + 0.5363 * g + 0.0515 * b, 0.2119 * r + 0.6807 * g + 0.1074 * b, 0.0883 * r + 0.2817 * g + 0.63 * b].map(Math.cbrt);
        (A += 1.978 * l - 2.4286 * m + 0.4506 * s), (B += 0.0259 * l + 0.7828 * m - 0.8087 * s), n++;
      }
    if (n > 400) break;
  }
  let [a, b] = [A / n, B / n];
  const c = Math.hypot(a, b);
  const C = c < 0.018 ? 0.026 : Math.min(0.052, Math.max(0.026, c * 0.55));
  if (c < 0.018) (a = -0.6), (b = -0.8);
  const t = C / Math.hypot(a, b);
  const [L, x, y] = [0.53, a * t, b * t];
  const [l, m, s] = [L + 0.3963 * x + 0.2158 * y, L - 0.1056 * x - 0.0639 * y, L - 0.0895 * x - 1.2915 * y].map((v) => v ** 3);
  return [4.0767 * l - 3.3077 * m + 0.231 * s, -1.2684 * l + 2.6098 * m - 0.3413 * s, -0.0042 * l - 0.7034 * m + 1.7076 * s].map((v) => +Math.max(0, v).toFixed(4));
}

/** 核对用的图：原画压暗，抠下来的几样带着白边 */
function proof(im, cuts, blobs) {
  const k = Math.min(1, 900 / Math.max(im.w, im.h));
  const [w, h] = [Math.round(im.w * k), Math.round(im.h * k)];
  const px = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const Y = (y + 0.5) / k;
    const cross = cuts.map(({ line }) => {
      const out = [];
      for (let i = 0, j = line.length - 2; i < line.length; j = i, i += 2) if (line[i + 1] > Y !== line[j + 1] > Y) out.push(line[i] + ((line[j] - line[i]) * (Y - line[i + 1])) / (line[j + 1] - line[i + 1]));
      return out;
    });
    for (let x = 0; x < w; x++) {
      const X = (x + 0.5) / k;
      const from = ((Y | 0) * im.w + (X | 0)) * 4;
      const n = cross.findIndex((c) => c.filter((v) => v < X).length % 2);
      let a = -1;
      if (n >= 0) {
        const [bx, by, bw, bh] = cuts[n].at;
        const [p, q] = [(X | 0) - bx, (Y | 0) - by];
        a = p >= 0 && q >= 0 && p < bw && q < bh ? blobs['m' + n][q * bw + p] / 255 : 0;
      }
      for (let c = 0; c < 3; c++) px[(y * w + x) * 3 + c] = a < 0 ? im.rgba[from + c] * 0.28 + 20 : 255 + (im.rgba[from + c] - 255) * a;
    }
  }
  return { w, h, px };
}
