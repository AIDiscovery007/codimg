// 烟花：说明和准备工作。画面全在网页里现算，这里核对设定，把天上的字拆成一发一发的，挑要用的录音
import { brush } from '../brush.mjs';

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
      if (g.path) {
        if (heart) red += `M${a} 0${g.path}`;
        else d += `M${a} 0${g.path}`;
        [box[0], box[1], box[2], box[3]] = [Math.min(box[0], a + g.box[0]), Math.min(box[1], g.box[1]), Math.max(box[2], a + g.box[2]), Math.max(box[3], g.box[3])];
      }
      a += g.a;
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

/** 小烟花的颜色，写名字就行 */
const HUES = { 红: '#ff4a32', 金: '#ffb640', 橙: '#ff8a2b', 黄: '#ffd84a', 绿: '#3dff8a', 青: '#4fe3ff', 蓝: '#4a7dff', 紫: '#a45bff', 粉: '#ff6fb0', 白: '#fff4e4', 银: '#dfeaff' };
const ENGLISH = { red: '红', gold: '金', orange: '橙', yellow: '黄', green: '绿', cyan: '青', blue: '蓝', purple: '紫', pink: '粉', white: '白', silver: '银' };

export default {
  order: 13,
  name: '烟花',
  line: '画熄成火星落进水里，一发升空炸开，金色的余烬慢慢飘落，落着落着浮出这张画，再烧尽成一场金雨；满天小烟花之后，压轴一发停在天上化开成原画',
  suits: '任何画，颜色浓、主体大的最好看；几张画就一张张在天上出现，还能炸出「新年快乐」这样的字',
  takes: [1, 8],
  look: '余烬落到画上、字上的那一刻，看认不认得出',
  sounds: [], // 不收声音表：哪张画都只出烟花自己的声音
  wide: true, // 画之外满天都是戏：竖的片子里画小一点也不空
  words: {
    zh: { go: '放烟花', stay: '定格成画', hint: '点一下，把这张画放上天', play: '点哪炸哪；按住时间就慢下来，往旁边拖能绕到侧面看' },
    en: { go: 'Light the fuse', stay: 'Bring it back', hint: 'Tap to send this picture into the sky', play: 'Tap to burst; hold to slow time, then drag to look from the side' },
  },
  async prepare({ arts, names, die, note, settle }) {
    const s = settle({ wish: '', flowers: 13, colors: '', auto: 7, once: false, seed: 1, title: undefined });
    const wish = (Array.isArray(s.wish) ? s.wish : String(s.wish || '').split('|')).map((w) => String(w).replace(/\ufe0f/g, '').trim()).filter(Boolean);
    if (wish.length > 8) die(`wish 是天上炸出的字，用 | 隔开，一次最多 8 发。收到 ${wish.length} 发`);
    const long = wish.find((w) => [...w].reduce((n, c) => n + (c < '\u2e80' ? 1 : 2), 0) > 16);
    if (long) die(`wish 里的「${long}」太长，一发最多 8 个汉字或 16 个字母，再多就小得看不清：用 | 拆成几发`);
    if (!Number.isInteger(s.flowers) || s.flowers < 0 || s.flowers > 80) die(`flowers 是中间放几发小烟花，0 到 80 的整数，0 就不放。收到「${s.flowers}」`);
    const said = (Array.isArray(s.colors) ? s.colors.join(',') : String(s.colors || '')).toLowerCase();
    const colors = (said.match(/#[0-9a-f]{6}\b|[a-z]+|[\u4e00-\u9fff]/g) || []).filter((c) => c !== '色').map((c) => (c[0] === '#' ? c : HUES[ENGLISH[c] || c] || die(`colors 是小烟花的颜色，不认识「${c}」。能写：${Object.keys(HUES).join('、')}，连着写就行，如 红金；或者色号 #ff4a32`)));
    // 一行用一套毛笔字写。有一行凑不齐，就全用系统的字体，免得粗细混着
    let glyphs = [];
    for (const w of wish) if (glyphs) glyphs = ((g) => g && [...glyphs, g])(await brush(w.replace(/[❤♥\s]/g, ''), { note }));
    // 一起挂在天上的是一拨，最多三行；一拨最多八发，再多就几个字并成一发
    const few = Math.ceil(wish.length / Math.ceil(wish.length / 3));
    const sets = [];
    for (let i = 0; i < wish.length; i += few) {
      const lines = wish.slice(i, i + few).map((w, k) => split(w, glyphs?.[i + k]));
      let n = 1;
      while (lines.reduce((k, l) => k + Math.ceil(l.length / n), 0) > 8) n *= 2;
      sets.push(lines.map((l) => merge(l, n)));
    }
    return {
      title: names.length > 1 ? names.join(' → ') : names[0],
      spec: { wish: sets, flowers: s.flowers, ...(colors.length && { colors }), auto: s.auto, once: s.once, seed: s.seed },
      sounds: ({ use }) => ({
        show: {
          launch: use('firework/launch', '发射'),
          whistle: use('firework/whistle', '升空的哨音'),
          burst: use('firework/burst', '画和字炸开'),
          pop: use('firework/pop', '小烟花炸开'),
          crackle: use('firework/crackle', '余烬的噼啪'),
          ember: use('firework/ember', '余烬落尽'),
        },
      }),
    };
  },
};
