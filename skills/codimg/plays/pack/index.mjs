// 开卡：说明和准备工作。卡面全在网页里现算，这里只核对设定、分好包、定好每张画是哪一级的哪种卡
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
/** 动作声用声音库里的哪几段 */
const CLIPS = { foil: 'crisp_packet/rustle', tear: 'envelope/tear', flip: 'next/page', deal: 'back/turn', shine: 'shine/sweep', cloth: 'cloth/rustle', thud: 'book/shut' };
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
  line: '画自己裹成一包锡纸闪卡，里面几张就有多厚；沿封口撕开，一张张翻过来，从普通到隐藏款六级稀有度、十四种卡面；最后那张星卡铺平，变回原画。画多了自动拆成几包，摊在拆包台上自己挑',
  suits: '任何画；头发、皮毛、羽毛、水纹多的最闪。给几张就开几张，最想要的放第一个；超过 10 张自动分包',
  takes: [1, 60],
  lead: true,
  wide: true, // 画之外是桌面和看过的卡：竖的片子里画小一点也不空
  /** 张数多的时候描稿小一点：卡面最多一千来像素宽，几十张加起来还要发得出去 */
  trace: (n) => (n > 6 ? ['--max-mp', String(Math.max(0.2, Math.min(1.2, 10 / n)).toFixed(2))] : []),
  files: ['focus.js', 'flow.js', 'pack/flow.js', 'pack/foil.js', 'pack/film.js', 'pack/metal.js', 'pack/sand.js', 'pack/group.js', 'pack/wrap.js', 'pack/mat.js', 'pack/voice.js'],
  look: '最后这一格是合影：星卡在前，别的在它身后和两边，每张都认得出是哪张画，反光不脏。分了包的，前一格是拆包台：每包平放着，谁也不压谁',
  poses: ['每张卡', '每张卡的正面往左、往右各倾斜一次：画认得清，两次的反光落在不同的地方，底下的铭牌是它的稀有度'],
  words: {
    zh: {
      open: '开包', deal: '摆上拆包台', pick: '随手拿一包', tear: '撕开', flip: '翻开', next: '下一张', group: '合影', stow: '放回台上', back: '收回画里', busy: '正在印卡…',
      pull: '沿着封口一拉；拖着包身能转过去看背面', tap: '点一下翻开', tilt: '动一动，看反光', swap: '点后面的换到前面，点前面的拿近看', choose: '想先拆哪包，点哪包', done: '全拆完了。点哪一叠，再看哪一叠',
      card: '{0} · {1} / {2}', packed: '{0} · {1} 张', nth: '第 {0} 包', foot: '每包最后一张是星卡。画面全部由代码画成。',
      ...Object.fromEntries(TIERS.map(([code, zh]) => ['rank' + code, zh])), ...Object.fromEntries(Object.entries(KINDS).map(([k, [zh]]) => [k, zh])),
    },
    en: {
      open: 'Open the pack', deal: 'Lay out the packs', pick: 'Pick one for me', tear: 'Tear it', flip: 'Flip', next: 'Next card', group: 'All together', stow: 'Back on the table', back: 'Back to the picture', busy: 'Printing the cards…',
      pull: 'Drag along the seal to tear; drag the pack to turn it around', tap: 'Click to flip', tilt: 'Move around to catch the light', swap: 'Click one behind to swap it in, the front one to look closer', choose: 'Click the pack you want to open first', done: 'All open. Click a pile to see it again',
      card: '{0} · {1} / {2}', packed: '{0} · {1} cards', nth: 'Pack {0}', foot: 'The last card in every pack is the star. Every pixel is drawn by code.',
      ...Object.fromEntries(TIERS.map(([code, , en]) => ['rank' + code, en])), ...Object.fromEntries(Object.entries(KINDS).map(([k, [, en]]) => [k, en])),
    },
  }, // prettier-ignore
  async prepare({ arts, datas, names, die, note, settle, points }) {
    const s = settle({ foil: 'auto', per: 10, packs: 'auto', cards: 5, focus: null, auto: 9, once: false, seed: 1, title: undefined });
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
        given.push({ name: p.name, pics: pics.map((n) => n - 1) });
      }
      const left = arts.map((_, i) => i).filter((i) => !seen.has(i + 1));
      if (left.length) note(`第 ${left.map((i) => i + 1).join('、')} 张没写进 packs，另外装包`);
      given.push(...split(left, arts, per).map((pics) => ({ pics })));
      const lead = given.findIndex((p) => p.pics.includes(0));
      if (given[lead].pics[0]) note('第 1 张画是一打开看见的那张，最后也变回它：它会当那包的星卡');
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
      return { name: name ? String(name) : '', a, cards };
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
    const bytes = datas.reduce((sum, d) => sum + d.length, 0);
    if (bytes > 28e6) note(`画的数据一共 ${Math.round(bytes / 1e6)} MB，网页太大，发不成 Artifact（上限 32 MB），手机上也慢：描稿时加 --max-mp ${Math.max(0.2, 10 / arts.length).toFixed(1)}，或者直接给图片，它会自己描小`);
    return {
      title: many ? (names.length > 6 ? names[0] : names.join(' · ')) : names[0],
      spec: { packs, ranks: TIERS.map(([code, , , kinds]) => [code, kinds]), focus, auto: s.auto, once: s.once, seed: s.seed },
      sounds: ({ use }) => Object.fromEntries(Object.entries(CLIPS).map(([k, id]) => [k, use(id, k)])),
    };
  },
};
