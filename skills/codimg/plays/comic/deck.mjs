// 破格：抽牌。一轮戏分几个位子，每个位子有几种演法。用户没点名的，一个位子抽一种
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SLOT = { open: '开场', gait: '身法', light: '灯光', back: '身后', hand: '手画', cells: '分格', place: '换世界', last: '收尾', frame: '画框', screen: '网点' };
export const POOL = {
  open: { plates: '三版滚印', tear: '撕开', pencil: '铅笔稿', flip: '翻页' },
  gait: { jump: '一张张跳', charge: '先晃后冲', steady: '稳着' },
  light: { sweep: '一道光扫过', blinds: '百叶窗', pulse: '两盏灯轮着亮' },
  back: { spray: '喷漆', burst: '炸开', echo: '一串重影', dash: '速度线', cosmic: '黑点能量', splinter: '飞碎片', drops: '水滴' },
  hand: { words: '拟声大字', doodle: '涂鸦', stickers: '贴纸' },
  cells: { strips: '三格斜条', insets: '小格弹出', grid: '同一格印几遍', shards: '碎镜' },
  place: { flash: '半拍换一套颜色', collage: '撕纸拼贴', wash: '水彩', sketch: '羊皮纸手稿' },
  last: { glitch: '碎成片', cards: '平涂闪卡' },
  frame: { cut: '手裁的框', slant: '斜框', torn: '撕边的框' },
  screen: { dots: '细网点', bold: '大网点', lines: '线网' },
};
const MANY = { back: 2 }; // 一轮放两样的，别的都是一样
// 四段戏怎么排：身后两样、分格、换世界
const ORDER = ['back back cells place', 'back cells back place', 'back place back cells', 'cells back place back'];

const mess = (...k) => {
  let h = 2166136261;
  for (const v of k) for (const c of String(v)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
/** k 张牌轮着发，挨着的 k-1 回绝不重样；轮过四遍换个次序，各个位子错开着换，免得老是那几样凑在一起。返回第 n 回发到第几张 */
export function deal(what, k, n) {
  const m = n + Math.floor(mess(what) * 97);
  if (k < 3) return ((m % k) + k) % k || 0;
  const wash = (...r) => Array.from({ length: k }, (_, i) => i).sort((a, b) => mess(what, ...r, a) - mess(what, ...r, b));
  const lap = Math.floor(m / (k * 4));
  let order = wash(lap);
  // 换次序的地方，两头都别接上同一张：双数的随便洗，单数的洗到两头都不重
  if (lap % 2) for (let t = 0; order[0] === wash(lap - 1)[k - 1] || order[k - 1] === wash(lap + 1)[0]; t++) order = wash(lap, t);
  return order[m % k];
}

/** 没说要第几副，就接着上一回的往下抽：数记在临时文件夹里。头一回从哪儿起是随手定的 */
export function next() {
  const book = path.join(os.tmpdir(), 'codimg-play', '破格抽到第几副.json');
  let n = NaN;
  try {
    n = JSON.parse(fs.readFileSync(book, 'utf8')) + 1;
  } catch {}
  if (!(Number.isInteger(n) && n > 0 && n < 1e6)) n = 1 + Math.floor(Math.random() * 99);
  try {
    fs.mkdirSync(path.dirname(book), { recursive: true });
    fs.writeFileSync(book, String(n));
  } catch {} // 记不下来就算了，下回再随手定
  return n;
}

/** 都有哪些可以点，一个位子一行 */
export const menu = () => Object.entries(SLOT).map(([k, name]) => `  ${name}：${Object.entries(POOL[k]).map(([id, zh]) => `${id} ${zh}`).join('、')}`).join('\n'); // prettier-ignore
/** 这副牌里都有什么，写成一行 */
export const spell = (deck) => Object.entries(SLOT).filter(([k]) => deck[k]?.length).map(([k, name]) => `${name} ${[deck[k]].flat().map((v) => POOL[k][v]).join('、')}`).join('；'); // prettier-ignore

/** 第 seed 副牌。want 是点了名的，not 是不要的，fit 说这张画放不放得下。返回 { open, light, back: [两样], …, acts: 四段戏的顺序 } */
export function draw(seed, { want = [], not = [], fit = () => true }) {
  const n = Math.floor(Math.abs(seed));
  const deck = {};
  for (const [slot, all] of Object.entries(POOL)) {
    const many = MANY[slot] || 1;
    const got = [...new Set(want)].filter((k) => all[k]).slice(0, many);
    const rest = Object.keys(all).filter((k) => !got.includes(k) && !not.includes(k) && fit(k));
    const need = Math.min(many - got.length, rest.length);
    for (let i = 0; i < need; i++) got.push(rest[deal(slot, rest.length, n * need + i)]);
    deck[slot] = many > 1 ? got : got[0];
  }
  // 开场、画框、网点总得有一样，全不要也留着最平常的
  for (const slot of ['open', 'frame', 'screen']) deck[slot] ||= Object.keys(POOL[slot])[0];
  const back = deck.back.slice();
  deck.acts = ORDER[deal('order', ORDER.length, n)].split(' ').map((k) => (k === 'back' ? back.shift() : deck[k]) || '');
  return deck;
}
