/* 开卡的声音。纸、箔、牌是声音库里的录音（kit.spec.sounds 的 foil tear flip deal shine，见 index.mjs），叮当和和弦现场合成。
   返回一组函数，每个是一件事：hear.rip({ speed, pan })。
   调：D 大调五声（D E F♯ A B）。chime 一张张往上走，swell 爬到属音 A 上悬着，star 和 settle 落回 D，连起来是一小段音乐。
   稀有度一级比一级多一层：N 只点一下，R 一个带倚音的钢片音，SR 上面多一个和音和一把亮点，SSR 前面多一串上行的音、金箔抖一下，
   UR 是星卡（star），SP 落在同一个音阶的小调那一面（B），先低后高 */
const packVoice = (kit) => {
  const { tone, hiss, shot, play, dice } = kit.sound;
  const clip = kit.spec.sounds;
  /** 五声音阶上的第 n 个音，0 是 D4 */
  const pent = (n) => 293.66 * 2 ** (Math.floor(n / 5) + [0, 2, 4, 7, 9][((n % 5) + 5) % 5] / 12);
  /** 每一声自己的随机：按开始时刻取种子，离线合成几遍都一样 */
  const luck = (t, k) => kit.rng((Math.round(t * 1000) % 1e6) * 16 + k);
  const place = (c, out, pan) => {
    if (!pan || !c.createStereoPanner) return out;
    const p = c.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    p.connect(out);
    return p;
  };
  const made = new WeakMap();
  /** 现算一段素材，每个声音环境存一份：一颗颗很短的声音撒在时间上，疏密自己游走，首尾相接。
      滤过的白噪声是一片嘶嘶；玻璃珠、铜管的声音是一颗一颗的，大小悬殊。
      calm 是最疏的时候还剩几成（1 就是一直匀着来）；
      pick(随机, 在这段里的位置 0..1) 给出一颗的 [频率, 衰减秒数, 大小, 多纯（1 是一个音，0 是一粒噪声）, 偏左偏右 0..1] */
  const stock = (c, name, seconds, per, calm, pick) => {
    let all = made.get(c);
    if (!all) {
      made.set(c, (all = {}));
      // 头一声响过以后，趁空把别的素材一份份备好：星卡亮相那一帧不能因为现算素材卡一下。离线合成不用
      if (!c.startRendering) [beads, rise, spray, sand].forEach((make, i) => setTimeout(() => make(c), 300 + i * 200));
    }
    if (all[name]) return all[name];
    const n = Math.floor(c.sampleRate * seconds);
    const b = (all[name] = c.createBuffer(2, n, c.sampleRate));
    const [left, right] = [b.getChannelData(0), b.getChannelData(1)];
    const r = kit.rng(31 + per);
    let [at, mood, sum] = [0, 1, 0];
    for (;;) {
      mood = Math.min(2.5, Math.max(calm, mood * 2 ** ((r() - 0.5) * 0.7)));
      at += (-Math.log(1 - r()) * c.sampleRate) / (per * mood);
      if (at >= n) break;
      const [f, life, loud, pure, pan = r()] = pick(r, at / n);
      if (loud < 0.004) continue;
      const [w, fade, turn] = [(2 * Math.PI * f) / c.sampleRate, Math.exp(-1 / (life * c.sampleRate)), r() * 6.28];
      // 衰减的正弦用两项递推算，不用每个采样求一次 sin 和 exp：手机上现算也不卡
      let [y1, y2, amp, j] = [loud * pure * Math.sin(turn), (loud * pure * Math.sin(turn - w)) / fade, loud * (1 - pure), Math.floor(at)];
      const [k1, k2, wl, wr] = [2 * fade * Math.cos(w), fade * fade, Math.cos(pan * 1.57), Math.sin(pan * 1.57)];
      for (let i = life * c.sampleRate * 5; i > 0; i--) {
        const v = amp ? y1 + amp * (r() * 2 - 1) : y1;
        left[j] += v * wl;
        right[j] += v * wr;
        if (++j === n) j = 0;
        const y = k1 * y1 - k2 * y2;
        y2 = y1;
        y1 = y;
        amp *= fade;
      }
    }
    // 按平均的轻重对齐，不按最响的那一颗：大小悬殊的东西，最响的一颗是多大全凭运气
    for (let i = 0; i < n; i++) sum += left[i] * left[i] + right[i] * right[i];
    for (const d of [left, right]) for (let i = 0; i < n; i++) d[i] *= 0.1 / Math.sqrt(sum / n / 2);
    return b;
  };
  /** 玻璃珠在滚：音高落在调里，很高，每颗只响一瞬 */
  const beads = (c) => stock(c, 'beads', 5.3, 55, 0.4, (r) => [pent(17 + Math.floor(r() * 9)) * 2 ** ((r() - 0.5) / 20), 0.004 + 0.022 * r() * r(), r() ** 2.5, 0.9]);
  /** 一排小铜管从低往高刮上去 */
  const rise = (c) => stock(c, 'rise', 1, 21, 0.7, (r, x) => [pent(Math.floor(3 + 19 * x)), 0.1 + 0.12 * r(), x < 0.84 ? 0.6 + 0.4 * r() : 0, 1, 0.15 + 0.7 * x]);
  /** 亮音往外散：先密后疏，越来越高，越来越靠两边 */
  const spray = (c) => stock(c, 'spray', 3, 42, 0.5, (r, x) => [pent(Math.floor(12 + 5 * x + 8 * r())), 0.06 + 0.16 * r(), (1 - x) ** 2 * (0.3 + 0.7 * r()), 1, 0.5 + (r() < 0.5 ? -0.5 : 0.5) * Math.min(1, 0.25 + x * 3) * r() ** 0.5]);
  /** 极细的沙子在玻璃里滑：一粒一粒很短的噪声，偶尔一粒碰到玻璃，带一点音高 */
  const sand = (c) => stock(c, 'sand', 4.7, 1600, 0.45, (r) => [3000 + 6000 * r(), 0.0004 + 0.0012 * r(), r() ** 2.5, 0.65]);
  /** 放一段素材：滤一下，套上起落。shape 是自己画的音量曲线（0..1），不给就是一起一落 */
  const strip = (c, out, t, { buf, at = 0, rate = 1, dur, gain, attack = 0.005, type = 'bandpass', f, to = f, q = 0.7, pan = 0, shape }) => {
    const s = c.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.playbackRate.value = rate;
    const b = c.createBiquadFilter();
    b.type = type;
    b.Q.value = q;
    b.frequency.setValueAtTime(f, t);
    b.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = c.createGain();
    if (shape) {
      g.gain.value = 0;
      g.gain.setValueCurveAtTime(Float32Array.from(shape, (v) => v * gain), t, dur);
    } else {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gain, t + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    }
    s.connect(b).connect(g).connect(place(c, out, pan));
    s.start(t, at % buf.duration);
    s.stop(t + dur + 0.05);
  };
  /** 一左一右两个出口，一声里的几个音共用，省节点 */
  const pair = (c, out, pan = 0) => [place(c, out, pan - 0.3), place(c, out, pan + 0.3)];
  /** 一个晶莹的音，像敲一根小钢片：两个挨得很近的基音一左一右互相拍，音高随着余音微微落下去；上面两层不成倍数的泛音只响一瞬 */
  const bell = (c, [left, right], t, f, gain, dur) => {
    tone(c, left, t, { f, to: f * 0.9975, gain, dur, attack: 0.005 });
    tone(c, right, t, { f: f * 1.0025, to: f, gain: gain * 0.7, dur: dur * 0.8, attack: 0.005 });
    tone(c, right, t, { f: f * 2.32, gain: gain * 0.3, dur: dur * 0.45, attack: 0.003 });
    tone(c, left, t, { f: f * 4.25, gain: gain * 0.12, dur: dur * 0.2, attack: 0.002 });
  };
  Object.assign(kit.sound.voices, {
    /** 亮出来是什么卡：step 第几张，从 0 起，越往后越高；rank 稀有度排第几，一级多一层。
        R 是原样：前面带一个小小的倚音，上面跟一粒高八度的亮点 */
    chime(c, out, t, { gain = 0.07, step = 0, pan = 0, rank = 1 }) {
      gain *= 1.5;
      const n = 7 + Math.min(8, step);
      const both = pair(c, out, pan);
      // 普通：钢片上轻轻点一下，手指马上按住，没有余音
      if (!rank) {
        hiss(c, out, t + 0.05, { from: 5000, dur: 0.01, gain: gain * 0.35, q: 1, attack: 0.001, pan });
        tone(c, both[0], t + 0.05, { f: pent(n), to: pent(n) * 0.995, gain: gain * 0.7, dur: 0.13, attack: 0.003 });
        tone(c, both[1], t + 0.05, { f: pent(n) * 2.32, gain: gain * 0.12, dur: 0.04, attack: 0.002 });
        tone(c, both[0], t + 0.05, { f: pent(n) * 4.25, gain: gain * 0.05, dur: 0.02, attack: 0.001 });
        return;
      }
      const long = [0, 1.3, 1.8, 2.3][rank];
      // 特稀有：主音前面一串往上跑的小音，越来越响，落在主音上
      const run = rank > 2 ? 3 : 0;
      for (let i = 0; i < run; i++) bell(c, both, t + i * 0.042, pent(n - 6 + i * 2), gain * (0.26 + 0.07 * i), 0.4);
      const at = t + run * 0.042;
      hiss(c, out, at + 0.05, { from: 6000, dur: 0.012, gain: gain * 0.6, q: 1, attack: 0.001, pan });
      if (!run) bell(c, both, at, pent(n - 2), gain * 0.45, 0.5);
      bell(c, both, at + 0.05, pent(n), gain, long);
      tone(c, both[1], at + 0.13, { f: pent(n + 5), gain: gain * 0.22, dur: long - 0.7, attack: 0.003 });
      if (rank < 2) return;
      // 超稀有：高处多一个和音，再往上多一粒亮点，周围一小把玻璃珠
      bell(c, both, at + 0.14, pent(n + 2), gain * 0.5, long * 0.9);
      tone(c, both[0], at + 0.24, { f: pent(n + 7), gain: gain * 0.16, dur: long * 0.4, attack: 0.003 });
      strip(c, out, at + 0.05, { buf: beads(c), at: step * 0.61, dur: 0.5 * long, gain: gain * 1.6, type: 'highpass', f: 5000, pan });
      if (rank < 3) return;
      // 特稀有：钢片换成金属片，多两层不成倍数的泛音；低八度垫一个音；一片金箔抖了一下，抖得越来越细
      tone(c, both[0], at + 0.05, { f: pent(n) * 2.76, gain: gain * 0.2, dur: 0.9, attack: 0.002 });
      tone(c, both[1], at + 0.05, { f: pent(n) * 5.4, gain: gain * 0.1, dur: 0.5, attack: 0.002 });
      tone(c, out, at + 0.05, { f: pent(n - 5), to: pent(n - 5) * 0.998, gain: gain * 0.4, dur: long, attack: 0.01, pan });
      const shiver = Array.from({ length: 48 }, (_, i) => (1 - i / 47) ** 1.5 * (0.55 + 0.45 * Math.cos(i * 1.9)));
      strip(c, out, at + 0.04, { buf: beads(c), at: 1.7 + step * 0.61, dur: 0.75, gain: gain * 6, type: 'highpass', f: 7000, to: 3500, pan, shape: shiver });
    },
    /** 隐藏款：先低后高。低处一个暗的空五度慢慢浮上来（敲出来的钟听着像提示音，不神秘）；高处两粒很纯的音悬着不落。
        落在这个音阶小调的那一面（B、F♯），和别的几级一听就不是一路 */
    hidden(c, out, t, { gain = 0.07, pan = 0 }) {
      gain *= 1.6;
      const both = pair(c, out, pan);
      hiss(c, out, t, { from: 180, to: 900, dur: 0.25, gain: gain * 1.2, q: 0.6, type: 'lowpass', attack: 0.22, pan });
      for (const [n, g, d] of [[-6, 0.9, 2.2], [-3, 0.8, 2.4], [-1, 0.55, 2]]) tone(c, both[n & 1], t, { f: pent(n) * 0.992, to: pent(n), gain: gain * g, dur: d, attack: 0.09, bend: 0.3 });
      bell(c, both, t + 0.46, pent(12), gain * 0.75, 2.6);
      bell(c, both, t + 0.7, pent(14), gain * 0.6, 3);
      tone(c, both[0], t + 0.78, { f: pent(19), gain: gain * 0.14, dur: 1.6, attack: 0.004 });
      strip(c, out, t + 0.46, { buf: spray(c), at: 0.4, dur: 2, attack: 0.03, gain: gain * 2.2, type: 'highpass', f: 2500, pan });
    },
    /** 好卡翻开前背面先亮：swell 的缩小版，一口气往上提 dur 秒，到头正好收住。rank 2 轻，3 亮，5 暗而重 */
    charge(c, out, t, { gain = 0.1, dur = 0.5, rank = 2 }) {
      const dark = rank > 4;
      gain *= dark ? 0.75 : rank > 2 ? 0.7 : 0.5;
      const up = dur * 0.9;
      const hold = c.createGain();
      hold.gain.setValueAtTime(1, t + up);
      hold.gain.linearRampToValueAtTime(0, t + dur);
      hold.connect(out);
      const shape = Array.from({ length: 32 }, (_, i) => 0.06 + 0.94 * (i / 31) ** 2.4);
      if (dark) hiss(c, hold, t, { from: 140, to: 1100, dur: dur * 0.04, gain: gain * 2, q: 0.6, type: 'lowpass', attack: up });
      else hiss(c, hold, t, { from: 600, to: rank > 2 ? 7000 : 4000, dur: dur * 0.04, gain: gain * 1.5, q: 0.7, attack: up });
      strip(c, hold, t, { buf: beads(c), dur: up, gain: gain * (dark ? 1.5 : 5), type: 'highpass', f: 9000, to: dark ? 5000 : 2500, shape });
      if (rank > 2 && !dark) strip(c, hold, t, { buf: rise(c), at: 0.45, rate: 0.5 / dur, dur: up, gain: gain * 0.9, type: 'highpass', f: 300, shape });
      for (const [n, g] of dark ? [[-6, 1], [-3, 0.8], [-1, 0.5]] : rank > 2 ? [[3, 0.6], [6, 0.4], [8, 0.3]] : [[3, 0.6], [6, 0.35]]) tone(c, hold, t, { f: pent(n) * (dark ? 0.94 : 0.985), to: pent(n), gain: gain * g, dur: 0.05, attack: up, bend: up });
    },
    /** 落在布垫上闷的一下「噗」：压出来的一小团气，底下一个很快落下去的低音。w 多沉，0..1 */
    thud(c, out, t, { gain = 0.08, w = 0.5, pan = 0 }) {
      hiss(c, out, t, { from: 1000 - 350 * w, to: 240, dur: 0.07 + 0.05 * w, gain: gain * 1.3, q: 0.5, type: 'lowpass', attack: 0.008, pan });
      tone(c, out, t, { f: 300 - 90 * w, to: 115 - 30 * w, dur: 0.08 + 0.06 * w, gain: gain * (0.4 + 0.6 * w), attack: 0.006, pan, bend: 0.07 });
    },
    /** 所有包都拆完了：往上跳的一小句，落在主和弦的三音上，比 settle 亮 */
    cheer(c, out, t, { gain = 0.07 }) {
      const both = pair(c, out, 0);
      [[8, 0, 0.5], [9, 0.11, 0.5], [10, 0.22, 0.9], [12, 0.4, 2]].forEach(([n, at, d], i) => bell(c, both, t + at, pent(n), gain * (0.6 + 0.12 * i), d));
      bell(c, both, t + 0.4, pent(10), gain * 0.45, 1.8);
      tone(c, out, t + 0.4, { f: 293.66, gain: gain * 0.4, dur: 1.6, attack: 0.02 });
      strip(c, out, t + 0.42, { buf: spray(c), at: 0.3, dur: 1.4, attack: 0.02, gain: gain * 2, type: 'highpass', f: 3000 });
    },
    /** 星卡要来了：憋着往上涨，dur 秒。一排小铜管从低刮到高，停在属音上，快到顶时一把收住，留一瞬间的空 */
    swell(c, out, t, { gain = 0.1, dur = 0.9 }) {
      gain *= 0.7;
      const hold = c.createGain();
      hold.gain.setValueAtTime(1, t + dur * 0.86);
      hold.gain.linearRampToValueAtTime(0, t + dur * 0.9);
      hold.connect(out);
      const shape = Array.from({ length: 32 }, (_, i) => 0.06 + 0.94 * (i / 31) ** 2.4);
      // 一口气越吸越亮，细碎的亮点越来越密，底下属音越来越近；铜管只是里面隐约的一道线
      hiss(c, hold, t, { from: 500, to: 6000, dur: dur * 0.04, gain: gain * 1.5, q: 0.7, attack: dur * 0.86 });
      strip(c, hold, t, { buf: beads(c), dur: dur * 0.9, gain: gain * 5, type: 'highpass', f: 9000, to: 2500, shape });
      strip(c, hold, t, { buf: rise(c), rate: 0.9 / dur, dur: dur * 0.9, gain: gain * 0.8, type: 'highpass', f: 300, shape });
      for (const [n, g] of [[-2, 0.7], [1, 0.45], [3, 0.4]]) tone(c, hold, t, { f: pent(n) * 0.985, to: pent(n), gain: gain * g, dur: 0.05, attack: dur * 0.86, bend: dur * 0.86 });
    },
    /** 星卡亮相：低处托一下（泛音落在手机喇叭放得出的 300 到 600），中间一把琶音，高处一串细碎的亮音越散越开 */
    star(c, out, t, { gain = 0.09 }) {
      gain *= 1.25;
      const r = luck(t, 7);
      tone(c, out, t, { f: 220, to: 73.4, dur: 0.5, gain: gain * 1.3, attack: 0.004, bend: 0.14 });
      hiss(c, out, t, { from: 900, to: 200, dur: 0.14, gain: gain * 1.6, q: 0.6, type: 'lowpass', attack: 0.003 });
      [[146.83, 1, 2.6], [293.66, 0.9, 3], [440, 0.6, 2.6]].forEach(([f, g, d]) => tone(c, out, t, { f, to: f * 0.997, gain: gain * g, dur: d, attack: 0.006 }));
      const both = pair(c, out, 0);
      [5, 7, 8, 10].forEach((n, i) => bell(c, both, t + 0.02 + i * 0.06 + 0.015 * r(), pent(n), gain * (0.62 - i * 0.05), 3.6 - i * 0.3));
      for (let i = 0, at = 0.26; i < 5; i++, at += 0.05 + 0.16 * r()) tone(c, both[i % 2], t + at, { f: pent(12 + Math.floor(r() * 8)), gain: gain * (0.3 - i * 0.04), dur: 0.5 + 0.6 * r(), attack: 0.002 });
      strip(c, out, t + 0.1, { buf: spray(c), dur: 2.9, attack: 0.02, gain: gain * 4.4, type: 'highpass', f: 900 });
    },
    /** 铺平，变回画：纸落平的一下，和 star 同一个和弦轻轻收住 */
    settle(c, out, t, { gain = 0.07 }) {
      gain *= 0.6;
      hiss(c, out, t, { from: 600, to: 220, dur: 0.14, gain: gain * 1.4, q: 0.7, type: 'lowpass', attack: 0.02 });
      tone(c, out, t, { f: 146.83, gain: gain * 0.8, dur: 1.4, attack: 0.03 });
      const both = pair(c, out, 0);
      bell(c, both, t, 293.66, gain, 2);
      bell(c, both, t + 0.03, 440, gain * 0.6, 1.8);
      tone(c, out, t + 0.07, { f: 739.99, to: 738, gain: gain * 0.25, dur: 1.5, attack: 0.02 });
    },
  });
  /** 箔面晃动时一层细细的亮声，音量跟着晃得多快走：很远处一把玻璃珠在滚，每颗都在调里 */
  kit.sound.beds.shimmer = (c, out) => {
    const s = c.createBufferSource();
    s.buffer = beads(c);
    s.loop = true;
    const f = c.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 3000;
    s.connect(f).connect(out);
    s.start();
  };
  /** 流沙在流：一层极细的沙沙，慢慢地一阵密一阵疏 */
  kit.sound.beds.sand = (c, out) => {
    const s = c.createBufferSource();
    s.buffer = sand(c);
    s.loop = true;
    s.connect(out);
    s.start();
  };
  // 一点点回声：干的正弦听着是电子音，有了屋子才像敲出来的
  kit.sound.room(0.3);

  const SNAP = 0.335; // 翻牌的录音里，第几秒啪地落下
  const RANK = { N: 0, R: 1, SR: 2, SSR: 3, UR: 4, SP: 5 };
  /** n 张卡的一包有多沉：四张是 0（第一版的声音），十张是 1，一张是 −1 */
  const weigh = (n) => Math.max(-1, Math.min(1, (n - 4) / (n < 4 ? 3 : 6)));
  let fat = 0; // 手里这包多沉
  let dry = false; // 手里这包是纸的（红包），不是锡纸的
  /** 纸在手里、桌上蹭一下：从一张纸抽走的录音里随便切一小片 */
  const rub = ({ dur, ...o }) => shot(clip.sheet, { at: 0.15 + 0.7 * dice(), dur, ...o });
  /** 落在布垫上闷的一下：布被压了一下的录音放慢、滤暗，底下垫一声「噗」。w 多沉，0..1 */
  const thump = (w, { gain = 1, ...o } = {}) => {
    shot(clip.cloth, { at: 0.07, dur: 0.09, rate: 0.75 - 0.2 * w, low: 1500 - 500 * w, gain: gain * (0.2 + 0.15 * w), ...o });
    play('thud', { w, gain: gain * (0.022 + 0.03 * w), ...o });
  };
  /** 一叠卡磕下去的那一声：合上书的录音放慢、滤暗。w 多沉，0..1 */
  const knock = (w, o) => shot(clip.thud, { rate: 0.8 - 0.2 * w, low: 3200 - 1400 * w, gain: 0.25 + 0.3 * w, ...o });
  const hear = {
    /** 拿起一包：里面 n 张，paper 是不是纸的。之后鼓、捏、撕、滑都照这个厚薄来：薄的脆、轻、空，厚的沉、闷、箔绷得紧 */
    heavy: (n, paper) => void ((fat = weigh(n)), (dry = !!paper)),
    /** 画鼓成包：锡纸从零星几下到哗啦一片；纸的是折过来，再蹭着抹平 */
    puff: () => (dry ? (shot(clip.page, { gain: 0.6, wait: 0.15 }), shot(clip.sheet, { gain: 0.6, wait: 0.5 })) : shot(clip.foil, { at: 1.5, dur: 1.5, gain: 0.8 + 0.2 * fat, rate: 1 - 0.15 * fat, low: fat > 0 ? 12000 - 7000 * fat : undefined })),
    /** 手指捏到包：薄的箔松，窸窣得久；厚的一捏就到卡，短，底下闷闷地顶一下 */
    pinch({ pan }) {
      if (dry) rub({ dur: 0.09, rate: 1.15, gain: 0.5, pan });
      else shot(clip.foil, { at: 1 + 0.9 * dice(), dur: 0.2 - 0.07 * fat, rate: 1 - 0.15 * fat, gain: 0.45 + 0.25 * Math.max(0, fat), pan });
      if (fat > 0) play('thud', { w: fat, gain: 0.05 * fat, pan });
    },
    /** 撕开一小截：从撕口的录音里随便切一小片，撕得快就切得密、调子高。speed 0..1 */
    rip: ({ speed, pan }) => shot(clip.tear, { at: 0.22 + 1.35 * dice(), dur: 0.09 - 0.03 * speed + 0.02 * fat, rate: (0.85 + 0.35 * speed) * (1 - 0.15 * fat), gain: (0.35 + 0.4 * speed) * (1 + 0.25 * fat), low: fat > 0 ? 13000 - 5000 * fat : undefined, pan: pan + 0.2 * (dice() - 0.5) }),
    /** 红包：火漆脱开，干干地一声，带下来一丝纸 */
    unseal() {
      shot(clip.snap, { dur: 0.12, rate: 1.2, gain: 0.9 });
      shot(clip.tear, { wait: 0.03, at: 1.25, dur: 0.16, gain: 0.28 });
    },
    /** 封舌翻过去 */
    turn: () => shot(clip.page, { gain: 0.6 }),
    /** 最后一下扯断，断口的箔跟着抖；厚包里的卡跟着顿一下 */
    pop({ pan }) {
      shot(clip.tear, { at: 1.27, dur: 0.1, rate: 1.2 - 0.2 * fat, gain: 1, pan });
      shot(clip.foil, { at: 2.2, dur: 0.3 - 0.1 * fat, rate: 1 - 0.15 * fat, gain: 0.5 - 0.15 * fat, pan });
      if (fat > 0) thump(fat * 0.5, { gain: fat, wait: 0.03, pan });
    },
    /** 一叠卡从包里滑出来，dur 秒后在手里磕齐。厚的一张蹭着一张出来，拖得长，磕得重；薄的一抽就出来了 */
    slide({ dur }) {
      if (dry) shot(clip.sheet, { at: 0.1, dur: dur * 0.8, gain: 0.45, rate: 0.8, low: 3000 }), [0, 1].forEach((i) => shot(clip.deal, { wait: i * dur * 0.3, gain: 0.65 - 0.1 * i, rate: 0.6 + 0.05 * i }));
      else shot(clip.foil, { at: 0.25, dur: dur * (0.7 + 0.15 * fat), gain: 0.7, rate: 1 - 0.12 * fat, low: 6000 - 1500 * fat });
      for (let i = 0; i <= 3 * Math.max(0, fat); i++) shot(clip.deal, { wait: i * dur * 0.17, gain: 0.35 - 0.05 * i, rate: 0.7 + 0.07 * i });
      shot(clip.flip, { wait: dur - SNAP / (1 - 0.12 * fat), gain: 0.5 + 0.3 * fat, rate: 1 - 0.12 * fat });
      if (fat > 0) knock(fat * 0.7, { wait: dur }), thump(fat * 0.6, { gain: fat, wait: dur });
    },
    /** 空包掉下去 */
    drop: () => shot(clip.foil, { at: 2.5, dur: 0.45, rate: 0.8, gain: 0.4 }),
    /** 一包滑到拆包台上停住：箔和布垫蹭一下，0.1 秒后闷闷地停住，n 张的包有多沉就多沉。连着来几包，每包蹭的地方、停的快慢都差一点 */
    dealt({ pan, n, paper }) {
      const w = (weigh(n) + 1) / 2;
      shot(clip.cloth, { at: 0.05 * dice(), gain: 0.32, rate: 1.15 - 0.25 * w + 0.12 * (dice() - 0.5), low: 6000, pan });
      if (paper) rub({ dur: 0.17, rate: 1.1 - 0.2 * w, gain: 0.4, pan });
      else shot(clip.foil, { at: 0.3 + 2.4 * dice(), dur: 0.16, rate: 1.1 - 0.25 * w, gain: 0.3, low: 7000 - 2500 * w, pan });
      thump(w, { wait: 0.08 + 0.04 * dice(), pan });
    },
    /** 从桌上拿起一包：箔被捏住，轻轻一声；纸的蹭着桌布起来 */
    pickup: ({ pan, paper }) => (paper ? rub({ dur: 0.2, rate: 1.2, gain: 0.45, pan }) : shot(clip.foil, { at: 1 + 0.9 * dice(), dur: 0.16, rate: 1.1, gain: 0.35, pan })),
    /** 看完的一叠放回桌上：磕齐，落在布垫上 */
    putdown({ pan }) {
      shot(clip.flip, { at: SNAP - 0.04, gain: 0.3, low: 6000, pan });
      knock(0.5, { wait: 0.16, pan });
      thump(0.4, { gain: 0.8, wait: 0.16, pan });
    },
    /** 看过的卡放到垫子上：一张卡落在布上，比 deal 软、短 */
    lay({ pan }) {
      shot(clip.deal, { at: 0.2, dur: 0.1, rate: 1.15, gain: 0.2, low: 3000, pan });
      thump(0, { gain: 0.5, wait: 0.05, pan });
    },
    /** 空包扔到一边：空的锡纸包落在布上，窸窣一下，弹一下；空信封飘着翻一下，轻轻落下 */
    toss({ pan }) {
      if (dry) {
        shot(clip.page, { at: 0.15, dur: 0.45, rate: 0.9, gain: 0.3, pan });
        rub({ wait: 0.3, dur: 0.14, rate: 0.9, gain: 0.25, pan });
        return thump(0, { gain: 0.4, wait: 0.3, pan });
      }
      const at = 2.2 + 0.5 * dice();
      shot(clip.foil, { at, dur: 0.22, rate: 1.2, gain: 0.3, pan });
      shot(clip.foil, { wait: 0.3, at: at + 0.3, dur: 0.1, rate: 1.3, gain: 0.14, pan });
    },
    /** 翻一张，land 秒后啪地落定 */
    flip({ land, gain = 0.7, pan }) {
      const rate = Math.max(1, SNAP / land);
      shot(clip.flip, { wait: land - SNAP / rate, rate, gain, pan });
    },
    /** 看过的卡飞进扇子里 */
    deal: ({ pan }) => shot(clip.deal, { gain: 0.4, rate: 1.1, pan }),
    /** 都凑过来合影：左边、右边、上面，一张跟一张 */
    gather: () => [-0.5, 0.5, 0].forEach((pan, i) => shot(clip.deal, { wait: i * 0.07, rate: 0.9 + i * 0.08, gain: 0.35, pan })),
    /** 亮出来是第几张、哪一级（tier：N R SR SSR UR SP，不写是 R）。UR 就是星卡 */
    chime({ tier, ...o } = {}) {
      const rank = RANK[tier] ?? 1;
      if (rank === 4) return hear.star();
      play(rank > 4 ? 'hidden' : 'chime', { ...o, rank });
      // 特稀有和隐藏款带一串真的细铃：金的亮、近，黑金的低、远
      if (rank > 2) shot(clip.shine, { wait: rank > 4 ? 0.5 : 0.1, rate: rank > 4 ? 0.7 : 1.2, gain: rank > 4 ? 0.3 : 0.35, pan: o.pan });
    },
    /** SR 以上翻开前背面先亮，憋 dur 秒 */
    charge: ({ tier, dur }) => play('charge', { dur, rank: RANK[tier] ?? 2 }),
    /** 星卡要来了，憋 dur 秒 */
    swell: (o) => play('swell', o),
    /** 星卡亮相，亮线顺着丝跑的时候一串细铃 */
    star() {
      play('star');
      shot(clip.shine, { wait: 0.12, rate: 0.85, gain: 0.8 });
    },
    settle() {
      play('settle');
      shot(clip.deal, { gain: 0.3, rate: 0.8 });
    },
    /** 所有包都拆完，合影 */
    cheer: () => play('cheer'),
    /** 流沙在流，0..1 */
    wind: (level) => kit.sound.bed('sand', level * 0.05),
  };
  return hear;
};
