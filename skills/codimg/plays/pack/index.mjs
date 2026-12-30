// 开卡：说明和准备工作。卡面、封面全在网页里现算，这里只核对设定、分好包、定好每张画是哪一级的哪种卡、每包盖什么封面
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { render, unpack } from '../../scripts/lib/render.mjs';
import { brush } from '../brush.mjs';
import { silhouette } from './logo.mjs';
/** 稀有度从低到高，固定的：[码, 中文, 英文, 这一级有哪几种工艺]。边框、铭牌、光的颜色写在 foil.js 的 PACK_TIER */
const TIERS = [
  ['N', '普通', 'Common', ['gloss']],
  ['R', '稀有', 'Rare', ['ice', 'tile', 'cosmos']],
  ['SR', '超稀有', 'Super rare', ['ray', 'dust', 'ink']],
  ['SSR', '特稀有', 'Special rare', ['gold', 'relief', 'sand']],
  ['UR', '极稀有', 'Ultra rare', ['etch', 'rainbow', 'ghost']],
  ['SP', '隐藏款', 'Secret', ['black']],
];
const KINDS = {
  gloss: ['亮膜', 'Gloss'], ice: ['冰裂', 'Cracked ice'], tile: ['方格', 'Tiles'], cosmos: ['泡闪', 'Cosmos'], ray: ['放射', 'Radiant'], dust: ['星尘', 'Stardust'], ink: ['银版', 'Silver engraving'],
  gold: ['金箔', 'Gold leaf'], relief: ['浮雕', 'Relief'], sand: ['流沙', 'Liquid glitter'], etch: ['刻纹', 'Etched holo'], rainbow: ['彩虹', 'Rainbow'], ghost: ['幻影', 'Ghost'], black: ['黑金', 'Black gold'],
}; // prettier-ignore
const LEVEL = (code) => TIERS.findIndex(([c]) => c === code);
const TIER_OF = Object.fromEntries(TIERS.flatMap(([code, , , kinds]) => kinds.map((k) => [k, code])));
const NAMED = Object.fromEntries(Object.entries(KINDS).flatMap(([k, names]) => [k, ...names].map((n) => [n.toLowerCase(), k])));
const RANKED = Object.fromEntries(TIERS.flatMap(([code, ...names]) => [code, ...names.slice(0, 2)].map((n) => [n.toLowerCase(), code])));
/** 一包 n 张，照翻的顺序是哪几级：越往后越稀有，最后是星卡。10 张以上按比例接着排 */
const LADDER = ['UR', 'SR UR', 'R SSR UR', 'R SR SSR UR', 'N R SR SSR UR', 'N R R SR SSR UR', 'N R R SR SR SSR UR', 'N R R R SR SR SSR UR', 'N R R R SR SR SR SSR UR', 'N R R R SR SR SR SSR SSR UR'];
const ladder = (n) => {
  if (n <= 10) return LADDER[n - 1].split(' ');
  const [r, sr, ssr] = [0.33, 0.27, 0.2].map((k) => Math.round(n * k));
  return [...Array(n - 1 - r - sr - ssr).fill('N'), ...Array(r).fill('R'), ...Array(sr).fill('SR'), ...Array(ssr).fill('SSR'), 'UR'];
};
/** 卡包封面的料子：[中文, 英文, 没指定颜色时几包轮着用哪几种]。怎么画、怎么闪写在 cover.js 的 PACK_COVER */
const COVERS = {
  window: ['画窗', 'Window', ['银']],
  metal: ['液态金属', 'Liquid metal', ['黑', '蓝', '红', '绿']],
  relief: ['刻线', 'Engraved', ['黑', '蓝', '红', '绿']],
  holo: ['镭射', 'Holographic', ['黑', '青柠', '白']],
  envelope: ['红包', 'Red envelope', ['大红']], // 不是锡纸，是纸信封，写在 envelope.js
};
const LUCK = ['福', '春', '吉', '喜', '财']; // 红包火漆上的字，几包轮着用
const COLOURS = { 银: '#e6e9ee', 白: '#f4f5f7', 黑: '#17181c', 灰: '#5b5f6b', 红: '#9c1420', 大红: '#b9151c', 橙: '#c9541c', 金: '#b98a3c', 青柠: '#e1ff67', 绿: '#07583f', 蓝: '#16288c', 紫: '#5527a8', 粉: '#cf5b8d' };
const ENGLISH = { silver: '银', white: '白', black: '黑', grey: '灰', gray: '灰', red: '红', orange: '橙', gold: '金', lime: '青柠', green: '绿', blue: '蓝', purple: '紫', pink: '粉' };
const STYLED = Object.fromEntries(Object.entries(COVERS).flatMap(([k, [zh, en]]) => [k, zh, en].map((n) => [n.toLowerCase(), k])));
/** sRGB 0..1 ↔ 明暗、浓淡、色相（OKLab 的极坐标） */
const toLCH = (rgb) => {
  const [r, g, b] = rgb.map((v) => (v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92));
  const [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt);
  const [A, B] = [1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), Math.atan2(B, A)];
};
const fromLCH = (L, C, h) => {
  const [A, B] = [C * Math.cos(h), C * Math.sin(h)];
  const [l, m, s] = [L + 0.3963377774 * A + 0.2158037573 * B, L - 0.1055613458 * A - 0.0638541728 * B, L - 0.0894841775 * A - 1.291485548 * B].map((v) => v ** 3);
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map((v) => Math.min(1, Math.max(0, v)))
    .map((v) => +(v > 0.0031308 ? 1.055 * v ** (1 / 2.4) - 0.055 : v * 12.92).toFixed(4));
};
/** 一个颜色 → 封面要的一整套：ink 五个颜色（离正中近的底色、底色、远处的底色、露出来的金属、印上去的字），lum 多亮，deep 卡背的底色，cloth 台布的颜色 */
const palette = (rgb) => {
  const [L, C, h] = toLCH(rgb);
  return {
    ink: [fromLCH(Math.min(0.985, L + 0.045 + 0.9 * C), C * 1.15, h), rgb.map((v) => +v.toFixed(4)), fromLCH(Math.max(0.08, L - 0.05 - 0.45 * C), C * 0.9, h), fromLCH(0.92, Math.min(0.022, 0.008 + C * 0.12), C > 0.03 ? h : 1.6), L > 0.66 ? [0.05, 0.05, 0.06] : [0.965, 0.965, 0.975]],
    lum: +(0.08 + 0.5 * L).toFixed(3),
    deep: fromLCH(0.2, Math.min(0.075, 0.018 + C * 0.45), C > 0.03 ? h : 4.7),
    cloth: fromLCH(0.225, Math.min(0.022, 0.006 + C * 0.12), C > 0.03 ? h : 4.7),
  };
};
/** 一个颜色 → 红包的一整套：纸、烫的金、火漆三样颜色，shine 火漆有几成像金属，pearl 纸有几成珠光（金的才有），glow 里头漏出来的光。纸是浅的、金的，火漆就换成红的，不然看不出来 */
const envelopeOf = (rgb) => {
  const [L, C, h] = toLCH(rgb);
  const golden = C > 0.05 && h > 1 && h < 1.9;
  const pale = L > 0.66 || golden;
  return { ...palette(rgb), paper: rgb.map((v) => +v.toFixed(4)), gold: pale ? [0.78, 0.55, 0.22] : [0.93, 0.7, 0.36], wax: pale ? [0.66, 0.06, 0.07] : [0.9, 0.66, 0.31], shine: pale ? 0.1 : 1, pearl: golden ? 0.85 : 0, glow: [1, 0.82, 0.52] };
};
/** 动作声用声音库里的哪几段 */
const CLIPS = { foil: 'crisp_packet/rustle', tear: 'envelope/tear', flip: 'next/page', deal: 'back/turn', shine: 'shine/sweep', cloth: 'cloth/rustle', thud: 'book/shut' };
/** 红包另外用的几样 */
const PAPER = { page: 'page/turn', sheet: 'sticker/sheet', snap: 'twigs/snap' };
const MOST = 20; // 一包最多装得下几张
/** 两个宽高比差几倍 */
const apart = (a, b) => Math.max(a / b, b / a);
/** 拆成几包，尽量一样多：23 张、每包 10 张，是 8 8 7 */
const share = (list, per) => {
  const k = Math.ceil(list.length / per);
  let from = 0;
  return Array.from({ length: k }, (_, i) => list.slice(from, (from += Math.floor(list.length / k) + (i < list.length % k ? 1 : 0))));
};
/** 没说怎么分的时候：一包装得下就一包；装不下，横的、竖的各自成包（各有三张以上、又不会多出两包时），第一张画领第一包 */
const split = (list, arts, per) => {
  if (list.length <= per) return list.length ? [list] : [];
  const tall = (i) => arts[i].w / arts[i].h < 1.05;
  const [a, b] = [list.filter((i) => tall(i) === tall(list[0])), list.filter((i) => tall(i) !== tall(list[0]))];
  const parts = [...share(a, per), ...share(b, per)];
  return Math.min(a.length, b.length) >= 3 && parts.length <= Math.ceil(list.length / per) + 1 ? parts : share(list, per);
};
export default {
  order: 12,
  name: '开卡',
  line: '一包没拆的锡纸闪卡，看不出里面是谁，封面能换颜色、质感，换成自己的 logo 或整张图；几张就有多厚；沿封口撕开，一张张翻过来，从普通到隐藏款六级稀有度、十四种卡面；最后那张星卡铺平，变回原画。画多了自动拆成几包，摊在拆包台上自己挑',
  suits: '任何画；头发、皮毛、羽毛、水纹多的最闪。给几张就开几张，最想要的放第一个；超过 10 张自动分包',
  takes: [1, 60],
  lead: true,
  wide: true, // 画之外是桌面和看过的卡：竖的片子里画小一点也不空
  /** 张数多的时候描稿小一点：卡面最多一千来像素宽，几十张加起来还要发得出去 */
  trace: (n) => (n > 6 ? ['--max-mp', String(Math.max(0.2, Math.min(1.2, 10 / n)).toFixed(2))] : []),
  files: ['focus.mjs', 'flow.mjs', 'pack/flow.js', 'pack/foil.js', 'pack/film.js', 'pack/metal.js', 'pack/sand.js', 'pack/group.js', 'pack/cover.js', 'pack/wrap.js', 'pack/envelope.js', 'pack/mat.js', 'pack/voice.js'],
  look: '最后这一格是合影：星卡在前，别的在它身后和两边，每张都认得出是哪张画，反光不脏。分了包的，前一格是拆包台：每包平放着，谁也不压谁。封面看第一格：摆得正，没裁掉要紧的地方',
  poses: ['每张卡', '每张卡的正面往左、往右各倾斜一次：画认得清，两次的反光落在不同的地方，底下的铭牌是它的稀有度'],
  words: {
    zh: {
      open: '开包', deal: '摆上拆包台', pick: '随手拿一包', tear: '撕开', unseal: '拆红包', flip: '翻开', next: '下一张', group: '合影', stow: '放回台上', back: '收回画里', busy: '正在印卡…',
      pull: '沿着封口一拉；拖着包身能转过去看背面', lift: '捏住火漆往上一掀；拖着红包能转过去看背面', tap: '点一下翻开', tilt: '动一动，看反光', swap: '点后面的换到前面，点前面的拿近看', choose: '想先拆哪包，点哪包', done: '全拆完了。点哪一叠，再看哪一叠',
      card: '{0} · {1} / {2}', packed: '{0} · {1} 张', nth: '第 {0} 包', foot: '每包最后一张是星卡。画面全部由代码画成。',
      ...Object.fromEntries(TIERS.map(([code, zh]) => ['rank' + code, zh])), ...Object.fromEntries(Object.entries(KINDS).map(([k, [zh]]) => [k, zh])),
    },
    en: {
      open: 'Open the pack', deal: 'Lay out the packs', pick: 'Pick one for me', tear: 'Tear it', unseal: 'Open it', flip: 'Flip', next: 'Next card', group: 'All together', stow: 'Back on the table', back: 'Back to the picture', busy: 'Printing the cards…',
      pull: 'Drag along the seal to tear; drag the pack to turn it around', lift: 'Lift the wax seal to open; drag the envelope to turn it around', tap: 'Click to flip', tilt: 'Move around to catch the light', swap: 'Click one behind to swap it in, the front one to look closer', choose: 'Click the pack you want to open first', done: 'All open. Click a pile to see it again',
      card: '{0} · {1} / {2}', packed: '{0} · {1} cards', nth: 'Pack {0}', foot: 'The last card in every pack is the star. Every pixel is drawn by code.',
      ...Object.fromEntries(TIERS.map(([code, , en]) => ['rank' + code, en])), ...Object.fromEntries(Object.entries(KINDS).map(([k, [, en]]) => [k, en])),
    },
  }, // prettier-ignore
  async prepare({ arts, datas, names, die, note, settle, points, trace }) {
    const s = settle({ foil: 'auto', per: 10, packs: 'auto', cards: 5, focus: null, cover: 'auto', auto: 9, once: false, seed: 1 });
    const many = arts.length > 1;
    const dice = (n) => ((s.seed * 9301 + n * 49297) % 233280) / 233280;
    const how = `foil 写工艺的名字，或者只写稀有度、由它挑：${TIERS.map(([code, zh, , kinds]) => `${code} ${zh}（${kinds.map((k) => `${k} ${KINDS[k][0]}`).join('、')}）`).join('；')}`;

    /* 分包：每包是一串画的序号，第一个是星卡 */
    const per = Number(s.per);
    if (!(Number.isInteger(per) && per >= 1 && per <= MOST)) die(`per 是一包最多几张，写 1 到 ${MOST} 的整数，默认 10。收到「${s.per}」`);
    const given = [];
    if (s.packs !== 'auto') {
      const seen = new Map();
      for (const [k, p] of [].concat(s.packs).entries()) {
        const pics = Array.isArray(p) ? p : p?.pics;
        const where = `packs 第 ${k + 1} 包`;
        if (!many || !Array.isArray(pics) || !pics.length) die(`${where}${many ? '' : '：只有一张画，不用分包。要多开几张写 cards'}。写法：packs='[{"name":"家人","pics":[1,4,5]},{"name":"风景","pics":[2,3]}]'，pics 是第几张画，每包第一个是星卡`);
        for (const n of pics) {
          if (!(Number.isInteger(n) && n >= 1 && n <= arts.length)) die(`${where}里的 ${n} 不对：一共 ${arts.length} 张画，写 1 到 ${arts.length}`);
          if (seen.has(n)) die(seen.get(n) === k + 1 ? `${where}把第 ${n} 张画写了两遍` : `第 ${n} 张画同时写进了 packs 第 ${seen.get(n)} 包和第 ${k + 1} 包，一张画只能在一包里`);
          seen.set(n, k + 1);
        }
        if (pics.length > MOST) die(`${where}有 ${pics.length} 张，一包最多装 ${MOST} 张`);
        if (pics.length > per) note(`${where}有 ${pics.length} 张，超过每包 ${per} 张：照你写的装`);
        given.push({ name: p.name, cover: p.cover, pics: pics.map((n) => n - 1) });
      }
      const left = arts.map((_, i) => i).filter((i) => !seen.has(i + 1));
      if (left.length) note(`第 ${left.map((i) => i + 1).join('、')} 张没写进 packs，另外装包`);
      given.push(...split(left, arts, per).map((pics) => ({ pics })));
      const lead = given.findIndex((p) => p.pics.includes(0));
      if (given[lead].pics[0]) note('最后变回的是第 1 张画：它会当那包的星卡');
      given[lead].pics = [0, ...given[lead].pics.filter(Boolean)];
      given.unshift(...given.splice(lead, 1));
    } else if (many) given.push(...split([...arts.keys()], arts, per).map((pics) => ({ pics })));

    /* 每张画是哪种工艺：写了的照写的，没写的照稀有度表 */
    const asked = s.foil === 'auto' ? [] : [].concat(s.foil);
    const wish = asked.map((v, i) => {
      const k = String(v).trim().toLowerCase();
      return k === 'auto' ? null : NAMED[k] ? { kind: NAMED[k] } : RANKED[k] ? { tier: RANKED[k] } : die(`${how}。第 ${i + 1} 个写的是「${v}」`);
    });
    if (many && wish.length > arts.length) die(`foil 写了 ${wish.length} 个，画只有 ${arts.length} 张：一张画一个，按给画的顺序写，不想管的写 "auto"`);
    if (!many) {
      const n = wish.length || Number(s.cards);
      if (!(Number.isInteger(n) && n >= 1 && n <= 10)) die(wish.length ? `只有一张画时，foil 写几个就开几张卡，1 到 10 个，最后一个是星卡，比如 ["ink","ice","etch"]。收到 ${wish.length} 个` : `cards 是一张画开几张卡，写 1 到 10 的整数。收到「${s.cards}」`);
      given.push({ pics: Array(n).fill(0) });
    }
    // 隐藏款整套只有一张，藏在够大的一包里；自己指定了的就不再给
    const big = given.flatMap((p, k) => (p.pics.length >= 8 ? [k] : []));
    const own = wish.some((w) => w && (w.tier || TIER_OF[w.kind]) === 'SP');
    const hidden = big.length && !own ? big[Math.floor(dice(3) * big.length)] : -1;
    const used = {};
    /** 这一级里轮到哪种工艺：几包之间接着轮，同一包里不重样 */
    const turn = (tier, had) => {
      const kinds = TIERS.find(([code]) => code === tier)[3];
      for (let i = 0; i < kinds.length; i++) {
        const k = kinds[((used[tier] ??= 0) + i) % kinds.length];
        if (!had.has(k)) return (used[tier] += i + 1), k;
      }
      return kinds[used[tier]++ % kinds.length];
    };

    const focus = points('focus', s.focus).map((p, i) => p && [p[0] / arts[i].w, p[1] / arts[i].h]);

    const ratio = (i) => arts[i].w / arts[i].h;
    const call = (i) => `第 ${i + 1} 张${names[i] ? `「${names[i]}」` : ''}`;
    const [turned, padded] = [[], []]; // 侧着印的、四周留衬底的
    /* 封面：没说就是盲盒，盖着内置的封面 */
    const COVER_HOW = `cover 能写：料子（${Object.values(COVERS).map(([zh]) => zh).join('、')}）；颜色（${Object.keys(COLOURS).join('、')}，或 "#1b2a86"）；一张图的路径，整张当封面；"画"，包上印着里面的画，不是盲盒；要几样一起定，写 {"style":"刻线","color":"蓝","logo":"我的logo.png 或几个字"}；几包各不一样，写成数组，一包一个`; // prettier-ignore
    const isFile = (v) => /\.(png|jpe?g|webp|avif|gif|bmp|tiff?|heic|svg|html?)$/i.test(v) || fs.existsSync(v);
    const colour = (v) => {
      const k = String(v).trim().replace(/色$/, '');
      const [, x] = (COLOURS[k] || COLOURS[ENGLISH[k.toLowerCase()]] || k).match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i) || [];
      return x && [0, 1, 2].map((i) => parseInt(x.length === 3 ? x[i] + x[i] : x.slice(i * 2, i * 2 + 2), 16) / 255);
    };
    /** 写的是什么 → { style, color, logo, image }，"画" 是 null */
    const readCover = (v, where) => {
      if (v === undefined || v === null || v === 'auto') return {};
      if (typeof v === 'object' && !Array.isArray(v)) {
        const o = settle({ style: undefined, color: undefined, logo: undefined, image: undefined }, where, v);
        const style = o.style === undefined ? undefined : STYLED[String(o.style).trim().toLowerCase()] || die(`${where} 的 style 没有「${o.style}」。${COVER_HOW}`);
        const color = o.color === undefined ? undefined : colour(o.color) || die(`${where} 的 color 不认识「${o.color}」。${COVER_HOW}`);
        if (o.image && (o.style || o.color || o.logo)) note(`${where}写了 image：整张封面就是那张图，style、color、logo 没用上`);
        return { style, color, logo: o.logo, image: o.image };
      }
      const s = String(v).trim();
      if (/^(画|印画|picture|art)$/i.test(s)) return null;
      const style = STYLED[s.toLowerCase()];
      return style ? { style } : colour(s) ? { color: colour(s) } : isFile(s) ? { image: s } : die(`${where} 看不懂「${typeof v === 'string' ? v : JSON.stringify(v)}」。${COVER_HOW}`);
    };
    /** 封面用到的图，描成数据 */
    const draw = (file, where, mp) => (fs.existsSync(file) ? trace(file, '--max-mp', String(mp)) : die(`${where}：没有这个文件 ${file}`));
    const blobs = {};
    const placed = new Map();
    /** 整张的封面图放进网页，同一张只放一份。返回它在网页里叫什么 */
    const place = (data) => {
      if (!placed.has(data)) placed.set(data, `cover${placed.size}`), (blobs[placed.get(data)] = zlib.inflateRawSync(Buffer.from(data, 'base64')));
      return placed.get(data);
    };
    const stamps = new Map();
    /** logo 只取形状，变成一串轮廓 */
    const stamp = async (file, where) => {
      if (stamps.has(file)) return stamps.get(file);
      const data = await draw(file, where, 0.8);
      const { w, h, open } = unpack(data);
      const { part, rough, ...shape } = silhouette({ ...(await render(data, { scale: 1600 / Math.max(w, h), grain: false })), open });
      const why = rough > 0.1 ? '颜色太碎，像照片或插画' : part < 0.005 ? '几乎是空的' : part > 0.97 ? '差不多铺满了' : '';
      if (why) die(`${where}：${path.basename(file)} 里认不出形状（${why}）。要透明底，或者纯色底的图；想把整张图当封面，写 {"image":"${file}"}`);
      stamps.set(file, shape);
      return shape;
    };
    /** 火漆上的字用毛笔写：一个字顶满，两个字上下叠，四个字排成方的，别的排一行。取不到毛笔字就是 null */
    const signet = async (text) => {
      const chars = [...text];
      const glyphs = /^[\u4e00-\u9fff]{1,6}$/.test(text) && (await brush(text, { note }));
      if (!glyphs) return null;
      const cols = chars.length === 2 ? 1 : chars.length === 4 ? 2 : chars.length;
      const at = chars.map((c, i) => ({ g: glyphs[c], x: (i % cols) * 960, y: Math.floor(i / cols) * 960 }));
      const box = at.reduce(([a, b, c, d], { g, x, y }) => [Math.min(a, x + g.box[0]), Math.min(b, y - g.box[3]), Math.max(c, x + g.box[2]), Math.max(d, y - g.box[1])], [1e9, 1e9, -1e9, -1e9]);
      return { w: box[2] - box[0], h: box[3] - box[1], rule: 'nonzero', path: at.map(({ g, x, y }) => `M${x - box[0]} ${y - box[1]}${g.path}`).join('') };
    };
    /** 第 k 包的封面，写进网页的样子 */
    const coverOf = async (own, k) => {
      const list = Array.isArray(s.cover) ? s.cover : null;
      const where = own !== undefined ? `packs 第 ${k + 1} 包的 cover` : list ? `cover 第 ${(k % list.length) + 1} 个` : 'cover';
      const o = readCover(own !== undefined ? own : list ? list[k % list.length] : s.cover, where);
      if (!o) return null;
      if (o.image) {
        const data = await draw(o.image, where, 1.5);
        const { w, h } = unpack(data);
        const { rgba } = await render(data, { scale: 48 / Math.max(w, h), grain: false, threads: 1 });
        const sum = [0, 0, 0];
        for (let i = 0; i < rgba.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += rgba[i + c] * (rgba[i + 3] / 255) + 208 * (1 - rgba[i + 3] / 255);
        return { kind: 'print', pic: place(data), ...palette(sum.map((v) => v / (rgba.length / 4) / 255)) };
      }
      const style = o.style || 'window';
      const [, , inks] = COVERS[style];
      const paper = style === 'envelope';
      const cover = { kind: style, turn: k * 7, ...(paper ? envelopeOf : palette)(o.color || colour(inks[k % inks.length])) };
      if (o.logo === undefined && !paper) return cover;
      const logo = o.logo === undefined ? LUCK[k % LUCK.length] : String(o.logo).trim();
      if (!isFile(logo)) return !logo || [...logo].length > 12 ? die(`${where} 的 logo 写一张图的路径，或者 12 个字以内的几个字。收到「${logo}」`) : { ...cover, logo: (paper && (await signet(logo))) || { text: logo } };
      return { ...cover, logo: await stamp(logo, `${where} 的 logo`) };
    };
    const covers = [];
    for (const [k, p] of given.entries()) covers.push(await coverOf(p.cover, k));
    const blind = !!covers[0];

    const packs = given.map(({ name, pics }, k) => {
      // 包和卡的外框：照这包的星卡；和第一包差不多的就用第一包的，横竖相反的把第一包放倒，一套里大小才齐
      const [own, first] = [ratio(pics[0]), ratio(given[0].pics[0])];
      const a = apart(own, first) <= 1.25 ? first : apart(own, 1 / first) <= 1.25 ? 1 / first : own;
      const order = many ? pics.slice(1).concat(pics[0]) : pics; // 翻的顺序：星卡最后
      const ranks = ladder(order.length);
      if (k === hidden) ranks[ranks.length - 2] = 'SP';
      const picked = order.map((pic, n) => wish[many ? pic : n] || {});
      const had = new Set(picked.map((w) => w.kind).filter(Boolean));
      const cards = order.map((pic, n) => {
        const kind = picked[n].kind || turn(picked[n].tier || ranks[n], had);
        had.add(kind);
        const r = ratio(pic);
        const lie = apart(r, 1 / a) * 1.1 < apart(r, a);
        const off = apart(r, lie ? 1 / a : a);
        if (lie) turned.push(pic);
        if (off > 1.25) padded.push(pic);
        return { pic, kind, tier: TIER_OF[kind], lie, way: off > 1.25 ? 'pad' : off > 1.01 ? 'crop' : 'full' };
      });
      // 逐张指定过的，先后也按稀有度从低到高重排；星卡总在最后
      if (many) cards.splice(0, cards.length - 1, ...cards.slice(0, -1).sort((x, y) => LEVEL(x.tier) - LEVEL(y.tier)));
      return { name: name ? String(name) : '', a, cards, ...(covers[k] && { cover: covers[k] }) };
    });
    const which = (list) => (list.length === 1 ? call(list[0]) : `第 ${list.map((i) => i + 1).sort((x, y) => x - y).join('、')} 张`);
    if (turned.length) note(`${which(turned)}和那包的星卡横竖相反：侧着印在卡上，翻开时转正`);
    if (padded.length) note(`${which(padded)}的宽高比和卡差得多：整张放进去，四周留衬底。想铺满就先裁成和星卡差不多的比例`);
    const tally = (cards) => TIERS.flatMap(([code]) => (cards.some((c) => c.tier === code) ? [`${code}×${cards.filter((c) => c.tier === code).length}`] : [])).join(' ');
    if (packs.length > 1) note(`${arts.length} 张画分成 ${packs.length} 包，摊在拆包台上自己挑先拆哪包：`);
    packs.forEach((p, k) => {
      const star = p.cards[p.cards.length - 1];
      note(`${packs.length > 1 ? `第 ${k + 1} 包${p.name ? `「${p.name}」` : ''} ` : ''}${p.cards.length} 张，厚 ${(1 + 0.3 * p.cards.length).toFixed(1)} mm：${tally(p.cards)}；星卡是${many ? call(star.pic) : ''}${KINDS[star.kind][0]}${many ? `，里面有第 ${p.cards.map((c) => c.pic + 1).sort((x, y) => x - y).join('、')} 张` : ''}`);
    });
    const looks = [...new Set(covers.map((c) => (c ? (c.pic ? '你给的图' : COVERS[c.kind][0]) : '印着里面的画')))];
    note(`封面：${looks.join('、')}${covers.every(Boolean) ? '。拆开前看不出里面是什么；想让包上印着里面的画，写 cover=画' : ''}`);
    const bytes = datas.reduce((sum, d) => sum + d.length, 0);
    if (bytes > 28e6) note(`画的数据一共 ${Math.round(bytes / 1e6)} MB，网页太大，发不成 Artifact（上限 32 MB），手机上也慢：描稿时加 --max-mp ${Math.max(0.2, 10 / arts.length).toFixed(1)}，或者直接给图片，它会自己描小`);
    return {
      title: blind ? (covers.every((c) => c?.kind === 'envelope') ? '拆红包' : '开卡') : many ? (names.length > 6 ? names[0] : names.join(' · ')) : names[0], // 盲盒的标题不能说出里面是谁
      ...(blind && { bg: '#0b0b0d', early: true }), // 一打开看见的是台布，不是画的底色；用不着画，先开起来
      blobs,
      spec: { packs, ranks: TIERS.map(([code, , , kinds]) => [code, kinds]), focus, auto: s.auto, once: s.once, seed: s.seed },
      sounds: ({ use }) => {
        const paper = covers.map((c) => c?.kind === 'envelope');
        const { foil, ...rest } = CLIPS;
        return Object.fromEntries(Object.entries({ ...rest, ...(!paper.every(Boolean) && { foil }), ...(paper.some(Boolean) && PAPER) }).map(([k, id]) => [k, use(id, k)]));
      },
    };
  },
};
