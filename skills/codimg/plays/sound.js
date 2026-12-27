/* codimg 玩法的声音：动作声现场合成；画里的人和东西、环境用声音库里的录音（kit.spec.sounds，见 scripts/lib/sounds.mjs）。
   kit.sound.play('glass', { f, gain, pan, wait })  响一声
   kit.sound.bed('wind', 0.4)                       背景声渐变到这个音量，0 就停
   kit.sound.shot([名字, 音量], { gain, pan, rate })  放一段录音，几遍轮着来，每次音高差一点
   kit.sound.scene(0..1, 第几张)                      画里的环境声：画完整时是 1，碎了、藏起来了就小下去
   kit.sound.whole(第几张)                            这张画刚拼好：它自己叫一声
   玩法可以往 kit.sound.voices / beds 里加自己的声音：(声音环境, 接到哪里, 开始时刻, 参数)
   检查和出片时时钟是停着的：先把每一声记进 log，再离线合成成 wav */
const codimgSound = (kit) => {
  let ctx = null;
  let desk = null;
  let tape = null;
  let room = 0; // 屋里有多空：回声的多少
  let dawn = 0; // 声音环境刚叫醒，还要一会儿才真的出声：这之前响的先排着，不丢
  const noises = new WeakMap();
  /** 两秒白噪声，每个声音环境存一份。用固定种子，离线合成时每次都一样 */
  const noise = (c) => {
    let b = noises.get(c);
    if (!b) {
      b = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
      const d = b.getChannelData(0);
      const r = kit.rng(7);
      for (let i = 0; i < d.length; i++) d[i] = r() * 2 - 1;
      noises.set(c, b);
    }
    return b;
  };
  const env = (c, t, peak, attack, dur) => {
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + dur);
    return g;
  };
  const side = (c, out, pan = 0) => {
    if (!pan || !c.createStereoPanner) return out;
    const p = c.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    p.connect(out);
    return p;
  };
  /** 一段滤过的噪声：from → to 是滤波频率怎么走 */
  const hiss = (c, out, t, { from, to = from, dur, gain, q = 1, type = 'bandpass', attack = 0.01, pan }) => {
    const s = c.createBufferSource();
    s.buffer = noise(c);
    s.loop = true;
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + attack + dur);
    s.connect(f)
      .connect(env(c, t, gain, attack, dur))
      .connect(side(c, out, pan));
    s.start(t, (from * 0.37) % 1.7);
    s.stop(t + attack + dur + 0.05);
  };
  /** 一个音：f → to 是音高怎么走 */
  const tone = (c, out, t, { f, to, dur, gain, type = 'sine', attack = 0.004, pan, bend = dur }) => {
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + bend);
    o.connect(env(c, t, gain, attack, dur)).connect(side(c, out, pan));
    o.start(t);
    o.stop(t + attack + dur + 0.05);
  };
  /* 录音：解码不用等人碰页面，先备好 */
  const says = kit.spec.sounds || {};
  const bank = new Map();
  const loaded = Promise.all(
    Object.entries(says.clips || {}).map(async ([id, { takes, loop }]) => {
      const list = await Promise.all(
        takes.map(async ([n, loud, long]) => {
          const raw = Uint8Array.from(atob(document.getElementById('codimg-s' + n).textContent.replace(/\s/g, '')), (c) => c.charCodeAt(0));
          const A = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
          const buf = await new Promise((ok, no) => new A(1, 44100, 44100).decodeAudioData(raw.buffer, ok, no));
          const top = buf.getChannelData(0).reduce((m, v) => Math.max(m, Math.abs(v)), 1e-4);
          return { buf, k: Math.min(10 ** ((-20 - loud) / 20), 0.5 / top), long }; // 咔哒声又短又尖，照响度拉平会顶到头
        }),
      );
      bank.set(id, { list, loop });
    }),
  ).catch((e) => console.error('声音没解开：' + e));
  const toss = kit.rng(31); // 挑哪一遍、音高差多少。和 dice 分开，加了录音不改动原来的声音
  /** 一直响着的录音 */
  const ring = (id) => (c, out) => {
    const go = () => {
      const { list, loop } = bank.get(id) || {};
      if (!list) return;
      const [s, g] = [c.createBufferSource(), c.createGain()];
      s.buffer = list[0].buf;
      s.loop = true;
      [s.loopStart, s.loopEnd] = loop || [0, list[0].long];
      g.gain.value = list[0].k * 0.3; // 音量写 1 的底声比响一声的低 10 dB
      s.connect(g).connect(out);
      s.start(c.currentTime, s.loopStart);
    };
    if (bank.has(id)) go();
    else loaded.then(go);
  };
  const S = {
    on: kit.spec.sound !== false,
    log: [],
    dice: kit.rng(23), // 挑音高、左右用的随机数，和画面的分开，出片时每次一样
    tone,
    hiss,
    noise,
    voices: {
      /** 一段录音。low 是远处的闷，rise 是几秒才慢慢响起来；at 从录音的第几秒切进来，dur 是只要几秒 */
      clip(c, out, t, { id, n, gain = 1, rate = 1, pan = 0, low, rise, at = 0, dur }) {
        const one = bank.get(id)?.list[n];
        if (!one) return;
        const [s, g] = [c.createBufferSource(), c.createGain()];
        s.buffer = one.buf;
        s.playbackRate.value = rate;
        let end = s;
        if (low) {
          const f = c.createBiquadFilter();
          f.type = 'lowpass';
          f.frequency.value = low;
          end = s.connect(f);
        }
        const soft = rise || (at && 0.006); // 半当中切进来，不垫一下会咔一声
        g.gain.setValueAtTime(soft ? 0 : gain * one.k, t);
        if (soft) g.gain.linearRampToValueAtTime(gain * one.k, t + soft);
        if (dur) g.gain.setTargetAtTime(0, t + dur, Math.min(0.05, dur / 2));
        end.connect(g).connect(side(c, out, pan));
        s.start(t, at);
        if (dur) s.stop(t + dur + 0.4);
      },
      /** 碎玻璃叮一声 */
      glass(c, out, t, { f = 2400, gain = 0.05, pan = 0, dur = 0.5 }) {
        for (const [m, g, d] of [
          [1, 1, 1],
          [2.32, 0.5, 0.6],
          [4.25, 0.22, 0.35],
        ])
          tone(c, out, t, { f: f * m, gain: gain * g, dur: dur * d, pan, attack: 0.002 });
      },
      /** 呼地掠过 */
      whoosh(c, out, t, { gain = 0.12, dur = 1.2, from = 300, to = 1400, pan = 0 }) {
        hiss(c, out, t, { from, to, dur: dur * 0.62, gain, q: 0.8, attack: dur * 0.38, pan });
      },
      /** 脚步、木头轻磕 */
      tap(c, out, t, { f = 180, gain = 0.08, pan = 0 }) {
        tone(c, out, t, { f: f * 1.7, to: f * 0.7, dur: 0.07, gain, pan, bend: 0.05 });
        hiss(c, out, t, { from: f * 9, dur: 0.025, gain: gain * 0.5, q: 0.7, pan, attack: 0.001 });
      },
      /** 开关咔哒 */
      click(c, out, t, { gain = 0.16, low = false }) {
        hiss(c, out, t, { from: low ? 1300 : 2600, dur: 0.018, gain, q: 1.5, attack: 0.001 });
        tone(c, out, t + 0.012, { f: low ? 120 : 190, to: 70, dur: 0.05, gain: gain * 0.8 });
      },
      /** 钟声 */
      bell(c, out, t, { f = 440, gain = 0.08, dur = 2.2, pan = 0 }) {
        for (const [m, g, d] of [
          [1, 1, 1],
          [2.003, 0.45, 0.7],
          [2.99, 0.25, 0.5],
          [5.4, 0.1, 0.25],
        ])
          tone(c, out, t, { f: f * m, gain: gain * g, dur: dur * d, pan });
      },
    },
    beds: {
      /** 空屋子里的风声 */
      wind(c, out) {
        const s = c.createBufferSource();
        s.buffer = noise(c);
        s.loop = true;
        const f = c.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.value = 260;
        const wob = c.createOscillator();
        const by = c.createGain();
        wob.frequency.value = 0.13;
        by.gain.value = 120;
        wob.connect(by).connect(f.frequency);
        s.connect(f).connect(out);
        s.start();
        wob.start();
      },
      /** 一大群碎片飞过的沙沙声 */
      rustle(c, out) {
        const s = c.createBufferSource();
        s.buffer = noise(c);
        s.loop = true;
        const f = c.createBiquadFilter();
        f.type = 'bandpass';
        f.frequency.value = 3800;
        f.Q.value = 0.5;
        const wob = c.createOscillator();
        const by = c.createGain();
        wob.frequency.value = 0.31;
        by.gain.value = 1500;
        wob.connect(by).connect(f.frequency);
        s.connect(f).connect(out);
        s.start();
        wob.start();
      },
    },
    /** 出片、检查时从头来：记下的都不要，背景声也当没开过 */
    fresh() {
      S.log.length = 0;
      if (kit.manual) level.clear();
    },
    /** 有人碰了页面才许出声 */
    wake() {
      if (kit.manual || !S.on) return;
      if (!ctx) {
        const A = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!A) return;
        ctx = new A();
        desk = mixer(ctx, ctx.destination);
        for (const [k, v] of level) bed(ctx, desk, k).gain.setTargetAtTime(v, ctx.currentTime, 0.3);
      }
      if (ctx.state !== 'running') {
        dawn = performance.now() + 1500;
        ctx.resume();
      }
    },
    /** 切到别的标签页就停住，回来接着响 */
    hush(away) {
      if (ctx) away ? ctx.suspend() : S.on && ctx.resume();
    },
    set(on) {
      S.on = on;
      if (on) S.wake();
      if (desk) desk.out.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.04);
    },
    /** 声音环境现在的时刻；没开就是 null */
    now: () => (ctx?.state === 'running' ? ctx.currentTime : null),
    play(name, o = {}) {
      if (kit.manual) return void S.log.push([kit.time, name, o]);
      if (!S.on || !ctx || (ctx.state !== 'running' && performance.now() > dawn)) return;
      S.voices[name](ctx, desk.in, ctx.currentTime + 0.004 + (o.wait || 0), o);
    },
    bed(name, v) {
      if (Math.abs((level.get(name) || 0) - v) < 0.004) return;
      level.set(name, v);
      if (kit.manual) return void S.log.push([kit.time, '~' + name, v]);
      if (ctx) bed(ctx, desk, name).gain.setTargetAtTime(v, ctx.currentTime, 0.12);
    },
    shot(ref, { gain = 1, rate = 1, ...o } = {}) {
      if (!ref || !says.clips?.[ref[0]]) return;
      const [id, vol] = ref;
      const count = says.clips[id].takes.length;
      const n = count > 1 ? (turns.set(id, ((turns.get(id) ?? -1) + 1 + Math.floor(toss() * (count - 1))) % count), turns.get(id)) : 0; // 不连着放同一遍
      S.play('clip', { id, n, gain: gain * vol, rate: rate * (0.96 + 0.08 * toss()), ...o });
      return says.clips[id].takes[n][2];
    },
    scene(v, i = 0) {
      for (const [j, p] of (says.pics || []).entries()) for (const [id, vol] of p.bed) if (j === i || !says.pics[i]?.bed.some((b) => b[0] === id)) S.bed('@' + id, j === i ? v * vol : 0);
    },
    whole(i = 0) {
      S.shot(says.pics?.[i]?.arrive);
    },
    /** 回声的多少，0..1 */
    room(v) {
      room = v;
      if (desk) desk.wet.gain.value = v;
    },
    /** 录像用的音轨 */
    tap() {
      if (!ctx) return null;
      if (!tape) {
        tape = ctx.createMediaStreamDestination();
        desk.out.connect(tape);
      }
      return tape.stream.getAudioTracks()[0];
    },
    /** 把 log 里记下的声音合成成 16 位 wav，返回 base64 */
    async wav(seconds) {
      await loaded;
      const c = new OfflineAudioContext(2, Math.ceil(seconds * 44100), 44100);
      const d = mixer(c, c.destination);
      for (const [t, name, o] of S.log) {
        if (t >= seconds) continue;
        if (name[0] === '~') bed(c, d, name.slice(1)).gain.setTargetAtTime(o, t, 0.12);
        else S.voices[name](c, d.in, t + (o.wait || 0), o);
      }
      const b = await c.startRendering();
      const [L, R] = [b.getChannelData(0), b.getChannelData(1)];
      const v = new DataView(new ArrayBuffer(44 + b.length * 4));
      const text = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
      text(0, 'RIFF');
      v.setUint32(4, 36 + b.length * 4, true);
      text(8, 'WAVEfmt ');
      v.setUint32(16, 16, true);
      v.setUint16(20, 1, true);
      v.setUint16(22, 2, true);
      v.setUint32(24, 44100, true);
      v.setUint32(28, 44100 * 4, true);
      v.setUint16(32, 4, true);
      v.setUint16(34, 16, true);
      text(36, 'data');
      v.setUint32(40, b.length * 4, true);
      for (let i = 0; i < b.length; i++) {
        v.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i])) * 32767, true);
        v.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i])) * 32767, true);
      }
      return await new Promise((r) => {
        const f = new FileReader();
        f.onload = () => r(f.result.split(',')[1]);
        f.readAsDataURL(new Blob([v]));
      });
    },
  };
  const level = new Map();
  const turns = new Map(); // 每种录音上回放的是第几遍
  /** 总线：干声 + 回声 → 限幅 → 输出 */
  const mixer = (c, to) => {
    const input = c.createGain();
    const out = c.createGain();
    const wet = c.createGain();
    const hall = c.createConvolver();
    const n = Math.floor(c.sampleRate * 1.8);
    const b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      const r = kit.rng(11 + ch);
      for (let i = 0; i < n; i++) d[i] = (r() * 2 - 1) * Math.exp((-i / n) * 6.5);
    }
    hall.buffer = b;
    wet.gain.value = room;
    const lim = c.createDynamicsCompressor();
    lim.threshold.value = -12;
    lim.ratio.value = 6;
    input.connect(out);
    input.connect(hall).connect(wet).connect(out);
    out.connect(lim).connect(to);
    return { in: input, out, wet, beds: new Map() };
  };
  const bed = (c, d, name) => {
    let g = d.beds.get(name);
    if (!g) {
      g = c.createGain();
      g.gain.value = 0;
      g.connect(d.in);
      (name[0] === '@' ? ring(name.slice(1)) : S.beds[name])(c, g);
      d.beds.set(name, g);
    }
    return g;
  };
  return S;
};
