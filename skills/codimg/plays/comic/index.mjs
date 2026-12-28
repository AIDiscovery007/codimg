// 破格：说明和准备工作
import { look } from '../depth.mjs';
import { read, skirt } from '../scene.mjs';
import { cast, frame } from './cast.mjs';
import { POOL, SLOT, deal, draw, menu, next, spell } from './deck.mjs';
import { families, neon, worlds } from './ink.mjs';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const round = (v) => Math.round(v * 1e4) / 1e4;

// 这套把戏自己的动静，和哪样戏要用哪几段录音
const CLIPS = {
  sweep: ['broom/sweep', '刮板'],
  gate: ['switch/industrial', '铁闸'],
  drum: ['frame_drum/deep', '砸下来'],
  whoosh: ['whoosh/soft', '掠过'],
  heavy: ['whoosh/heavy', '大块的光和风掠过'],
  flap: ['whoosh/cloth', '影子一张张蹦出来'],
  spray: ['spray_can/spray', '喷漆'],
  blast: ['explosion/near', '炸开'],
  fire: ['fire/whoosh', '能量涌出来'],
  slap: ['next/page', '纸拍下来'],
  click: ['camera/shutter', '换一套颜色'],
  tear: ['envelope/tear', '撕纸'],
  page: ['page/turn', '翻页'],
  pencil: ['pencil/write', '铅笔'],
  glass: ['glass/break', '碎玻璃'],
  blind: ['curtain/draw', '拉百叶窗'],
  lamp: ['switch/wall', '开灯'],
  drop: ['water/plop', '水滴下去'],
  pour: ['drink/pour', '水淌开'],
};
const HEARD = {
  ...{ tear: ['tear'], pencil: ['pencil', 'spray'], flip: ['page'] },
  ...{ sweep: ['heavy'], blinds: ['blind'], pulse: ['lamp'] },
  ...{ spray: ['spray'], burst: ['blast'], echo: ['flap'], dash: ['heavy'], cosmic: ['fire'], splinter: ['glass'], drops: ['drop', 'pour'] },
  ...{ words: ['slap'], doodle: ['pencil'], stickers: ['slap'] },
  ...{ strips: ['slap'], insets: ['slap'], grid: ['slap', 'click'], shards: ['glass'] },
  ...{ flash: ['click'], collage: ['tear', 'slap'], wash: ['drop', 'pour'], sketch: ['pencil'] },
  ...{ glitch: ['click'], cards: ['click'] },
};

export default {
  order: 17,
  name: '破格',
  line: '画变成一格会动的漫画：明暗换成网点和排线，几块版故意没套准，主角一秒只画十二张、镜头却是滑的，他还走出画框，碎玻璃和水滴从他身前身后飞过去。怎么开场、身后闹什么、怎么分格、换到哪个世界，每次抽一套，张张不一样；点一下，墨一扫，还是原来那张画',
  suits: '有主角、有前后层次的最好：人物、动物、车、街景；没有主角的风景、logo 也行',
  takes: [1, 1],
  files: ['comic/look.js', 'comic/acts.js', 'comic/cells.js', 'comic/hand.js', 'comic/bits.js'],
  sounds: [], // 不收声音表：哪张画都只出这套把戏自己的声音
  look: '四段戏各看一眼，是哪几样见上面「抽到」那一行。身后的该在他身后，盖在他身上的没挡住脸，凑近看的几格拍得到脸',
  words: {
    zh: { on: '开演', off: '原画', hint: '看它变成一格漫画' },
    en: { on: 'Go comic', off: 'Original', hint: 'Watch it turn into a comic' },
  },
  async prepare({ arts, names, bg, settle, points, note, die, render }) {
    const s = settle({ auto: 2.5, once: false, seed: 0, title: undefined, focus: undefined, use: undefined, skip: undefined, neon: undefined });
    // 点名写英文名、中文名都行；不要的，写整个位子也行（skip=分格）
    const list = (name) =>
      [s[name] ?? []].flat().flatMap((v) => String(v).split(/[\s,，、]+/)).filter(Boolean).flatMap((k) => {
        const slot = Object.keys(POOL).find((v) => k === v || k === SLOT[v]);
        if (slot && name === 'skip') return Object.keys(POOL[slot]);
        const one = Object.values(POOL).flatMap((v) => Object.keys(v).filter((id) => k === id || k === v[id]));
        return one.length ? one : die(`${slot ? `「${k}」是一个位子，${name} 要写里头的哪一样` : `没有「${k}」这一样，${name} 里能写`}：\n${menu()}`);
      });
    const [want, not] = [list('use'), list('skip')];
    const lamps = s.neon === undefined ? null : [s.neon].flat().flatMap((v) => String(v).split(/[\s,，、]+/));
    if (lamps && !(lamps.length === 2 && lamps.every((c) => /^#[0-9a-f]{6}$/i.test(c)))) die('neon 写两盏灯的颜色，一热一冷，比如 ["#ff2a8c", "#12dcff"]');
    const [here] = points('focus', s.focus);
    const { w, h } = arts[0];
    const long = Math.max(w, h);
    // 透明的地方垫上网页的底色：这套把戏把整张画当一张纸重印，没有「透明」这回事
    const under = rgb(bg).map((v) => v * 255);
    const print = async (size) => {
      const im = await render(0, { scale: Math.min(1, size / long) });
      const a = im.rgba;
      return arts[0].open ? { ...im, rgba: Uint8Array.from(a, (v, i) => (i % 4 === 3 ? 255 : Math.round(under[i % 4] + ((v - under[i % 4]) * a[i | 3]) / 255))) } : im;
    };
    const im = await print(1440);
    const raw = look(im);
    const M = skirt(raw);
    const S = { ...read(im, M, rgb(bg)), near: raw.near, here: here && here.map((v) => v / long) };
    const C = cast(S);
    const F = families(await print(220));
    const pack = (...list) => {
      const out = new Uint8Array(M.w * M.h * 4);
      for (let i = 0; i < M.w * M.h; i++) list.forEach((a, k) => (out[i * 4 + k] = Math.round(clamp(a[i], 0, 1) * 255)));
      return out;
    };
    const F2 = frame(S, C);
    // 抽一副牌。没有主角的画，没有谁可以往前冲；主角不是人、不是一样东西的，也不错开影子
    const seed = s.seed || next();
    const deck = draw(seed, { want, not, fit: (k) => !(['echo', 'jump', 'charge'].includes(k) && !C.figure) && !(k === 'dash' && F2.scene) });
    note(`抽到第 ${seed} 副：${spell(deck)}`);
    const left = want.filter((k) => !Object.values(deck).flat().includes(k));
    if (left.length) note(`⚠ ${left.join('、')} 没排上：身后一次放两样，别的位子都只放一样，写在前头的先占`);
    if (!s.seed) note(`改别的设置重做，带上 seed=${seed} 就还是这一副；不带就换一副。想要哪样写 use=，不要哪样写 skip=`);
    const half = (a) => a.map((v) => 0.5 + v / 2);
    const byte = (c) => c.map((v) => Math.round(v * 255));
    return {
      title: names[0],
      spec: { auto: s.auto, once: s.once, seed, land: [M.w, M.h], fam: F.list.map((f) => [f.x, f.y].map(round)), inks: worlds(F.list).map((w) => w.map((r) => r.map(byte))), neon: (lamps ? lamps.map(rgb) : neon(F.list, (k) => deal('neon', k, seed))).map((c) => c.map(round)), deck, tone: F.tone.map(round), lift: F.list.map((f) => round(f.lift)), grey: round(F.grey), star: round(C.star), part: round(C.part), ...F2 },
      sounds: ({ use }) => Object.fromEntries([...new Set(['sweep', 'gate', 'drum', 'whoosh', ...Object.values(deck).flat().flatMap((k) => HEARD[k] || [])])].map((k) => [k, use(...CLIPS[k])])),
      blobs: { land: pack(raw.near, half(M.up), half(M.side), C.mask), deep: pack(C.fore, C.back, S.ground, C.lead) },
    };
  },
};
