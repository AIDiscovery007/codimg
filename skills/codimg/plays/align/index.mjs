// 错位：说明和准备工作。画面全在网页里现算，这里只核对设定
const SIDES = ['light', 'hue'];
export default {
  order: 9,
  name: '错位',
  line: '一团悬浮的碎片，正面看是第一张画，转到侧面严丝合缝拼成第二张，从头顶看是第三张；碎片不动，动的只是你的眼睛',
  suits: '任何画，两三张颜色拉得开的最惊人；只有一张时，侧面是同一批碎片按颜色排好队的色谱',
  takes: [1, 3],
  files: ['shards.js'],
  look: '转到一半，碎片散开成一团，最立体',
  poses: ['每一面', '每一面对准时的样子：都该是一张完整的画，没有缝、没有错开；只有一张画时，第二格是它的色谱'],
  words: {
    zh: { to: '转到{0}', next: '转到下一面', side: '转到侧面', back: '转回正面', hint: '拖着它转，转到对的角度，碎片会拼成另一张画', solo: '拖着它转，转到侧面，碎片会按颜色排好队' },
    en: { to: 'Turn to {0}', next: 'Next side', side: 'Turn to the side', back: 'Back to the front', hint: 'Drag to turn it. At the right angle the pieces become another picture.', solo: 'Drag to turn it. From the side the pieces line up by colour.' },
  },
  async prepare({ arts, names, die, settle }) {
    const s = settle({ pieces: undefined, depth: 1, side: 'light', seconds: undefined, auto: 7, once: false, seed: 1, title: undefined });
    if (s.pieces !== undefined && !(s.pieces >= 200 && s.pieces <= 30000)) die(`pieces 是每张画碎成多少片，200 到 30000。收到「${s.pieces}」`);
    if (!(s.depth >= 0.2 && s.depth <= 1.6)) die(`depth 是云团有多厚，0.2 到 1.6，默认 1。收到「${s.depth}」`);
    if (!SIDES.includes(s.side)) die(`side 是只有一张画时侧面怎么排：light（由深到浅）或 hue（按色相，像彩虹），收到「${s.side}」`);
    const seconds = s.seconds ?? (arts.length > 2 ? 4.2 : 5);
    if (!(seconds >= 2 && seconds <= 20)) die(`seconds 是转一面用几秒，2 到 20。收到「${s.seconds}」`);
    // 块数少的平涂图碎太细只是一层沙，片大一点才像玻璃；块越多片越细，中间连续过渡
    const pieces = arts.map((a) => s.pieces ?? Math.round(3000 + 6000 * Math.min(1, Math.max(0, Math.log10(a.regions.length / 300) / 1.2))));
    return {
      title: names.length > 1 ? names.join(' · ') : names[0],
      spec: { pieces, depth: s.depth, side: s.side, seconds, auto: s.auto, once: s.once, seed: s.seed },
    };
  },
};
