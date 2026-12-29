// 刺绣：说明和准备工作。针脚全在网页里现算，这里只核对设定
export default {
  order: 11,
  name: '刺绣',
  line: '画褪成一块带线稿的布，几根针一针针把它绣满，眼睛最后；绣好是真丝线，丝光跟着手流动，能翻面、能拆、能凑近看',
  suits: '任何画；毛发、羽毛、花、水波、人像最好看。两张画就是双面异色绣，翻过来是另一张',
  takes: [1, 2],
  files: ['focus.mjs', 'flow.mjs', 'stitch/thread.js', 'stitch/shade.js'],
  look: '绣到六成，和刚绣满、灯光扫过的那一刻',
  words: {
    zh: { sew: '绣出来', flip: '看背面', front: '翻回来', back: '变回画', hint: '点一下，从那儿开始绣', busy: '正在穿针…', done: '丝光跟着手走；滚轮凑近看，线头拽得动', other: '翻过来' },
    en: { sew: 'Embroider it', flip: 'Turn it over', front: 'Turn it back', back: 'Unstitch it', hint: 'Click anywhere to start stitching from there', busy: 'Threading the needles…', done: 'The sheen follows your hand. Scroll to look closer, pull the loose thread.', other: 'Turn it over' },
  },
  async prepare({ names, die, settle, points }) {
    const s = settle({ stitches: 'auto', cloth: 'auto', ground: 'auto', seconds: 6.5, focus: null, auto: 9, once: false, seed: 1, title: undefined });
    if (s.stitches !== 'auto' && !(s.stitches >= 5000 && s.stitches <= 200000)) die(`stitches 是一共多少针，5000 到 200000，不写就按画的大小自己定。收到「${s.stitches}」`);
    if (s.cloth !== 'auto' && !/^#[0-9a-f]{6}$/i.test(s.cloth)) die(`cloth 是布的颜色，写成 "#efe6d6" 这样；不写就自己定。收到「${s.cloth}」`);
    if (!['auto', true, false].includes(s.ground)) die(`ground 是纯色的底绣不绣：true 绣满，false 留着布，不写就是纯底留布。收到「${s.ground}」`);
    if (!(s.seconds >= 2 && s.seconds <= 60)) die(`seconds 是绣满用几秒，2 到 60。收到「${s.seconds}」`);
    return {
      title: names.length > 1 ? names.join(' · ') : names[0],
      spec: { stitches: s.stitches === 'auto' ? 0 : s.stitches, cloth: s.cloth === 'auto' ? null : s.cloth, ground: s.ground, seconds: s.seconds, focus: points('focus', s.focus), auto: s.auto, once: s.once, seed: s.seed },
    };
  },
};
