// 碎片变形：说明和准备工作。画面全在网页里现算，这里只核对设定
const WAYS = ['ring', 'burst', 'tornado', 'flip'];
export default {
  order: 1,
  name: '碎片变形',
  line: '一张画碎成上万片，每一片飞去拼成下一张；只给一张，就揉成一颗由它的颜色做成的星球，或者碎了再拼回来',
  suits: '任何画；两张颜色差得远，变起来更惊人',
  takes: [1, 8],
  files: ['shards.js'],
  look: '快拼完了，还缺着的那块就是 focus',
  words: {
    zh: { to: '变成{0}', next: '变成下一张', ball: '揉成一颗星球', back: '变回画', hint: '划过去会惊起碎片，按住会聚成一群，松开就变', spin: '拖着它转，点一下变回画', smash: '敲碎它', mend: '拼回去', tap: '点一下就碎，再点拼回来；划过去会惊起碎片', busy: '正在敲碎…' },
    en: { to: 'Become {0}', next: 'Next picture', ball: 'Roll into a planet', back: 'Back to the picture', hint: 'Swipe to scatter. Hold to gather a flock. Let go to transform.', spin: 'Drag to spin it. Click to go back.', smash: 'Shatter it', mend: 'Put it back', tap: 'Click to shatter, click again to mend. Swipe to scatter.', busy: 'Breaking the glass…' },
  },
  async prepare({ arts, given, names, die, settle, points }) {
    const s = settle({ flight: 'ring', seconds: 7, pieces: 16000, focus: null, alone: 'planet', auto: 9, once: false, loop: false, seed: 1, title: undefined });
    const ways = [].concat(s.flight);
    for (const w of ways) if (w !== 'auto' && !WAYS.includes(w)) die(`flight 只能是 ${WAYS.join('、')} 或 auto，收到「${w}」`);
    if (!(s.seconds >= 2 && s.seconds <= 30)) die('seconds 是一次变形用几秒，2 到 30');
    if (!(s.pieces >= 200 && s.pieces <= 60000)) die('pieces 是碎成多少片，200 到 60000');
    // loop：循环放。一圈一共几秒分给每一程，飞六成多，停三成多；写了 seconds 就只调停多久
    let hold = 0;
    if (s.loop) {
      if (s.once) die('once 和 loop 只能写一个：once 放一遍就停，loop 循环放');
      const legs = arts.length > 1 ? arts.length : s.alone === 'self' ? 1 : 2;
      if (s.loop === true) hold = 2.5;
      else {
        const leg = s.loop / legs;
        if (given.seconds === undefined) s.seconds = Math.min(7, Math.max(2, leg * 0.65));
        hold = leg - s.seconds;
        if (!(hold >= 0.5)) die(`loop 是转一圈一共几秒：${legs} 程，每程至少 ${(given.seconds ?? 2) + 0.5} 秒，要写 ${legs * ((given.seconds ?? 2) + 0.5)} 以上。收到「${s.loop}」`);
      }
    }
    if (!['planet', 'self'].includes(s.alone)) die(`alone 是只有一张画时变成什么：planet（揉成星球）或 self（碎了再拼回自己），收到「${s.alone}」`);
    return {
      title: names.length > 1 ? names.join(' → ') : names[0],
      spec: { flight: ways.includes('auto') ? WAYS : ways, seconds: s.seconds, pieces: s.pieces, focus: points('focus', s.focus), alone: s.alone, auto: s.auto || (hold ? 9 : 0), once: s.once, ...(hold ? { loop: Math.round(hold * 1000) / 1000 } : {}), seed: s.seed },
    };
  },
};
