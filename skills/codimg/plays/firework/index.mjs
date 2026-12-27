// 烟花：说明和准备工作。画面全在网页里现算，这里核对设定，挑要用的录音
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
  async prepare({ arts, names, die, settle }) {
    const s = settle({ wish: '', flowers: 13, auto: 7, once: false, seed: 1, title: undefined });
    const wish = (Array.isArray(s.wish) ? s.wish : String(s.wish || '').split('|')).map((w) => String(w).trim()).filter(Boolean);
    if (wish.length > 8) die(`wish 是天上炸出的字，用 | 隔开，一次最多 8 发。收到 ${wish.length} 发`);
    const long = wish.find((w) => [...w].reduce((n, c) => n + (c < '\u2e80' ? 1 : 2), 0) > 16);
    if (long) die(`wish 里的「${long}」太长，一发最多 8 个汉字或 16 个字母，再多就小得看不清：用 | 拆成几发`);
    if (!Number.isInteger(s.flowers) || s.flowers < 0 || s.flowers > 80) die(`flowers 是中间放几发小烟花，0 到 80 的整数，0 就不放。收到「${s.flowers}」`);
    return {
      title: names.length > 1 ? names.join(' → ') : names[0],
      spec: { wish, flowers: s.flowers, auto: s.auto, once: s.once, seed: s.seed },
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
