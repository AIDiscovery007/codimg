// 霹雳：说明和准备工作。认出画里哪里近、哪些面朝上（和落雪用同一个看远近的模型），挑好闪电劈在哪（aim.mjs），雨和光在网页里现算
import { look } from '../depth.mjs';
import { read, skirt } from '../scene.mjs';
import { aim, rarest } from './aim.mjs';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// 闪电用哪套漆。tone 从白热到最深；ink 墨线，block 立体的侧面，plates 套色错开露出来的两条边，halo 网点，hot 照出去的光
const PAINTS = {
  yellow: { tone: '#ffffff #fff48a #ffd60a #ff8a00 #e0203c', ink: '#14061f', block: '#6a0f6e', plates: '#19e0ff #ff2f92', halo: '#ff6a1f', hot: [1, 0.93, 0.66] },
  cyan: { tone: '#ffffff #c4faff #38dcff #2a72ff #5a1fd8', ink: '#070620', block: '#2a1080', plates: '#ff2f92 #ffe11a', halo: '#3a6cff', hot: [0.72, 0.94, 1] },
  pink: { tone: '#ffffff #ffd3f1 #ff62c6 #c51ff0 #5514c8', ink: '#12041f', block: '#35107a', plates: '#19e0ff #ffd400', halo: '#c02af0', hot: [1, 0.8, 0.94] },
};
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

export default {
  order: 16,
  name: '霹雳',
  line: '画里下起细雨，落在人和东西上溅开；三渲二涂鸦的闪电从他们身后劈下来，只照亮迎着它的那一面，地面震起几块碎片又落回去，雨停了还是原来那张画',
  suits: '有前后层次的画最好：街景、人物、动物、海报；夜里的、阴天的最有气氛',
  takes: [1, 1],
  files: ['storm/bolt.mjs', 'storm/look.js'],
  sounds: [],
  look: '远处劈一道小的；近处劈一道大的，先白热、再换条路劈第二下；换一边又一道',
  words: {
    zh: { rain: '下雨', dry: '雨停' },
    en: { rain: 'Let it storm', dry: 'Clear up' },
  },
  async prepare({ arts, names, bg, die, settle, points, render, note }) {
    const s = settle({ rain: 1, wind: 0.22, bolt: 1, paint: 'auto', strike: 'auto', dark: 'auto', auto: 6, once: false, seed: 1, title: undefined });
    const num = (k, lo, hi, say) => (Number.isFinite(s[k]) && s[k] >= lo && s[k] <= hi) || die(`${k} 是${say}，${lo} 到 ${hi}。收到「${s[k]}」`);
    num('rain', 0, 2, '雨多大（1 是平常）');
    num('wind', -0.8, 0.8, '雨往哪边斜，正数往右');
    num('bolt', 0.4, 2, '闪电多粗（1 是平常）');
    if (s.dark !== 'auto') num('dark', 0, 0.8, '下雨时天暗几成');
    if (!s.rain && !s.strike) die('rain 和 strike 都是 0，没有雨也没有闪电，什么都不会动。留一样');
    if (s.paint !== 'auto' && !PAINTS[s.paint]) die(`paint 是闪电什么颜色：${Object.keys(PAINTS).join('、')}，不写就挑画里最少见的。收到「${s.paint}」`);
    const { w, h } = arts[0];
    const long = Math.max(w, h);
    // 劈在哪："x,y" 原图像素，写几处就轮着劈哪几处；0 是不要闪电
    const given = s.strike === 'auto' || !s.strike ? null : [].concat(s.strike).map((v) => points('strike', String(v))[0].map((c) => c / long));
    const im = await render(0, { scale: Math.min(1, 1440 / long) });
    const M = skirt(look(im));
    const S = read(im, M, rgb(bg));
    const paint = PAINTS[s.paint] || PAINTS[rarest(S, Object.fromEntries(Object.entries(PAINTS).map(([k, p]) => [k, rgb(p.tone.split(' ')[2])])))];
    const spots = s.strike ? aim(S, { wide: 0.0135 * s.bolt, seed: s.seed, spots: given }) : [];
    if (spots.length && !given) {
      const say = spots.slice(0, 3).map((b) => `"${[b.x, b.y].map((v) => Math.round(v * long * (arts[0].meta.from?.[0] || w) / w)).join()}"`);
      const at = say.map((v, i) => v + (spots[i].by ? '（身后）' : ''));
      const hid = at.join() === say.join() ? '' : '写着身后的，是从那儿的人或东西背后下去，看不见落点。';
      note(`闪电劈在：最大的 ${at[0]}，最后一道 ${at[1]}，最先远处那道 ${at[2]}，都是原图像素。${hid}哪道不好就改哪个，三处都抄上：--set 'strike=[${say.join()}]'`);
    }
    const land = new Uint8Array(M.w * M.h * 4);
    for (let i = 0; i < M.w * M.h; i++) [S.near[i], 0.5 + M.up[i] / 2, 0.5 + M.side[i] / 2, S.ground[i]].forEach((v, k) => (land[i * 4 + k] = Math.round(clamp(v, 0, 1) * 255)));
    // 亮的画，雨来了要多暗一些，雨和闪电才看得清
    const dark = s.dark === 'auto' ? clamp(1 - 0.24 / Math.max(S.lum, 0.01), 0.14, 0.62) : s.dark;
    return {
      title: names[0],
      spec: { rain: s.rain, wind: s.wind, paint, spots, dark, cool: clamp(S.sat * 12, 0, 1), auto: s.auto, once: s.once, seed: s.seed, land: [M.w, M.h] },
      blobs: { land },
      // 不下雨就没有雨声，不打闪就没有雷
      sounds: ({ use }) => ({ ...(s.rain ? { rain: use('rain/street 1.5', '雨', 'bed') } : {}), ...(spots.length ? { crack: use('thunder/crack', '炸雷'), roll: use('thunder/roll', '远雷') } : {}) }),
    };
  },
};
