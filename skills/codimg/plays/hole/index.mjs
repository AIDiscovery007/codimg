// 黑洞：说明和准备工作。画面全在网页里现算，这里核对设定，再替每张画挑好洞停在哪、先路过哪
export default {
  order: 10,
  name: '黑洞',
  line: '指尖一颗小黑洞，走到哪画就弯到哪；按住它就长大，把画一粒粒剥下来绕成发光的吸积盘，松手时间倒流，吞完喷出下一张画',
  suits: '任何画；颜色浓、明暗分明的，光盘最好看',
  takes: [1, 8],
  look: '吸积盘成形，画正被撕开',
  words: {
    zh: { eat: '吞掉它', back: '倒流', hint: '划过去，画会弯；按住不放，它就开始吞', let: '松手，时间倒流' },
    en: { eat: 'Swallow it', back: 'Rewind', hint: 'Move to bend the picture. Hold to let it feed.', let: 'Let go to turn back time' },
  },
  async prepare({ arts, small, names, die, settle, points }) {
    const s = settle({ at: null, tilt: 79, seconds: 8, mass: 1, auto: 7, once: false, seed: 1, title: undefined });
    const num = (k, lo, hi, say) => (Number.isFinite(s[k]) && s[k] >= lo && s[k] <= hi) || die(`${k} 是${say}，${lo} 到 ${hi}。收到「${s[k]}」`);
    num('tilt', 45, 86, '吸积盘倾斜多少度');
    num('seconds', 4, 30, '从按下到吞完用几秒');
    num('mass', 0.5, 1.6, '黑洞多大（1 是平常）');
    const spots = points('at', s.at).map((p, i) => {
      const { w, h } = arts[i];
      const { calm, busy } = scout(small[i]);
      return { at: (p || [calm[0] * w, calm[1] * h]).map(Math.round), ...(p ? { own: 1 } : {}), busy: [busy[0] * w, busy[1] * h].map(Math.round) };
    });
    return {
      title: names.length > 1 ? names.join(' → ') : names[0],
      spec: { spots, tilt: s.tilt, seconds: s.seconds, mass: s.mass, auto: s.auto, once: s.once, seed: s.seed },
    };
  },
};

/** 花纹最密的地方多半是主体：busy 是它，演示时洞从这里路过；calm 是离它远一些、又不贴边的地方，洞停在这里吞 */
function scout({ w, h, rgba }) {
  const G = 16;
  const m = new Float32Array(G * G);
  const L = (x, y) => ((i) => rgba[i] * 0.3 + rgba[i + 1] * 0.59 + rgba[i + 2] * 0.11)((y * w + x) * 4);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) m[Math.floor((y / h) * G) * G + Math.floor((x / w) * G)] += Math.min(60, Math.abs(L(x + 1, y) - L(x - 1, y)) + Math.abs(L(x, y + 1) - L(x, y - 1)));
  const top = Math.max(1e-6, ...m);
  let busy = [0.5, 0.45];
  let best = -1;
  const near = (u, v, r) => {
    let [s, n] = [0, 0];
    for (let j = 0; j < G; j++)
      for (let i = 0; i < G; i++) {
        const k = Math.exp(-(((i + 0.5) / G - u) ** 2 + ((j + 0.5) / G - v) ** 2) / (r * r));
        s += (m[j * G + i] / top) * k;
        n += k;
      }
    return s / n;
  };
  for (let v = 0.25; v <= 0.7; v += 0.05)
    for (let u = 0.25; u <= 0.76; u += 0.05) {
      const s = near(u, v, 0.16) * (1 - 0.7 * ((u - 0.5) ** 2 + (v - 0.45) ** 2));
      if (s > best) [best, busy] = [s, [u, v]];
    }
  let calm = [0.3, 0.4];
  best = 9;
  for (let v = 0.34; v <= 0.6; v += 0.04)
    for (let u = 0.26; u <= 0.75; u += 0.04) {
      const s = near(u, v, 0.13) - 0.55 * Math.min(0.32, Math.hypot(u - busy[0], v - busy[1])) + 0.5 * Math.abs(u - 0.5) ** 2 + 0.6 * (v - 0.45) ** 2;
      if (s < best) [best, calm] = [s, [u, v]];
    }
  return { busy, calm };
}
