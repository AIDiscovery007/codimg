// 文成画：说明和准备工作。读文章、取字体、找每张画的眼睛；碎成尘埃、聚成画，全在网页里现算
import fs from 'node:fs';
import path from 'node:path';
import { article, html, letters, textOf } from './article.mjs';
import { face } from './face.mjs';

const read = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
/** 找眼睛是几个玩法共用的：尘埃先从那里落成画 */
const eyes = new Function(read('../focus.js') + ';return codimgEyes')();

// 纸和字。字距、标点都关掉自动挤压：画布要照着一个字一个字画出一模一样的
const CSS = `
#still{display:none}
#c{background:var(--paper)}
#read{position:fixed;inset:0;overflow-y:auto;scroll-padding-top:env(safe-area-inset-top);overscroll-behavior:contain;touch-action:pan-y;scrollbar-width:none;outline:0;visibility:hidden;color:var(--ink);font:400 17px/var(--p,1.95) codimg-text,var(--face);-webkit-text-size-adjust:100%;text-size-adjust:100%;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;font-kerning:none;font-variant-ligatures:none;font-feature-settings:"palt" 0,"halt" 0,"chws" 0,"liga" 0;text-spacing-trim:space-all;text-autospace:no-autospace;-webkit-user-select:text;user-select:text;cursor:default}
#read::-webkit-scrollbar{display:none}
#read.on{visibility:visible;animation:appear .7s}
#read.off{visibility:hidden}
@keyframes appear{from{opacity:0}}
#read article{box-sizing:border-box;position:relative;width:calc(var(--wide,35em) + .1px);margin:0 auto 0 var(--left,auto);padding:var(--top,15vh) 0 var(--end,52vh);text-align:justify;overflow-wrap:break-word;line-break:strict}
#read p,#read blockquote{margin:0 0 var(--gap,1.15em)}
#read h1{margin:0 0 calc(var(--gap,1em)*2);font-size:1.62em;line-height:var(--h1,1.5);font-weight:700;text-align:left;letter-spacing:.02em}
#read h2{margin:calc(var(--gap,1em)*2) 0 var(--gap,1em);font-size:1.16em;line-height:var(--h2,1.6);font-weight:700;text-align:left}
#read blockquote{padding-left:1.1em;line-height:var(--blockquote,1.95);opacity:.78}
#read .sign{text-align:right}
#read hr{width:2.6em;height:1px;border:0;margin:calc(var(--gap,1em)*2) auto}
#read .mail p:not([class]){text-indent:2em}
#read a{color:inherit;text-decoration:none;-webkit-tap-highlight-color:transparent}
#read .pic{cursor:pointer;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-box-decoration-break:clone;box-decoration-break:clone;border-radius:2px;outline-offset:3px;outline-color:color-mix(in srgb,var(--c) 60%,var(--ink));background:linear-gradient(color-mix(in srgb,var(--c) 36%,transparent),color-mix(in srgb,var(--c) 36%,transparent)) 0 84%/100% 38% no-repeat;transition:background-size .45s cubic-bezier(.3,.7,.2,1)}
.on #read .pic{animation:breathe 5s 1.6s ease-in-out infinite}
#read.whole article{cursor:pointer;outline-offset:-8px}
#read .out{text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:.28em;text-decoration-color:color-mix(in srgb,currentColor 45%,transparent)}
@media (hover:hover){.on #read .pic:hover{background-size:100% 88%;animation:none}}
@keyframes breathe{0%,34%,100%{background-size:100% 38%}16%{background-size:100% 58%}}
@media (min-width:760px){#read{font-size:19px}}
@media (prefers-reduced-motion:reduce){#read.on,.on #read .pic{animation:none}}
body::after{content:"";position:fixed;left:0;right:0;bottom:0;height:calc(128px + env(safe-area-inset-bottom));background:linear-gradient(transparent,var(--paper) 62%);pointer-events:none}
body.bare::after,.still #read,body.still::after{display:none}
#hint,#load{z-index:1}
#bar{z-index:2}
#hint{left:0;right:0;bottom:0;padding:44px 24px calc(64px + max(14px,env(safe-area-inset-bottom)));background:linear-gradient(transparent,var(--paper) 44px)}
#hint.on{opacity:1}
#hint.low{padding-top:10px;background:linear-gradient(transparent,var(--paper) 10px)}
.light #bar{background:rgba(255,253,248,.74);box-shadow:0 0 0 1px rgba(60,48,30,.1),0 6px 22px rgba(60,48,30,.12)}
.light #bar button{color:#4a423a}
.light #bar .tools button:hover{background:rgba(60,48,30,.08)}
.light #bar #go{background:#3a332d;color:#f8f4ea}
`;

export default {
  order: 14,
  name: '文成画',
  line: '一篇能读的文章或一封信，点一下有颜色的词，那个词碎成极细的尘埃，一股一股往上涌，在纸的上方搅成一小场沙暴，再一片片落定成画；看完，画像雪一样从顶上化掉，落回纸面，聚成原来的字。整封信化成一张画也行',
  suits: '游记、日记、信、介绍；什么配图都行，主体大、颜色分明的最好看',
  takes: [1, 12],
  wide: true, // 画下面就是文章：竖的片子里画小一点也不空
  ground: ['#f6f2e9', '信纸的颜色'],
  look: '词碎成尘埃、涌上去、落定成画',
  files: ['letter/page.js', 'letter/dust.js'],
  css: CSS,
  words: {
    zh: { hint: '点有颜色的词，它会化成尘埃，聚成画', whole: '点一下这封信，它会化成尘埃，聚成画', back: '回到文章', see: '按住画，手指底下会化回尘埃' },
    en: { hint: 'Tap a coloured word: it turns to dust, and the dust into a picture', whole: 'Tap the letter: it turns to dust, and the dust into a picture', back: 'Back to the page', see: 'Press and hold: the picture turns back to dust under your finger' },
  },
  /** 给的是一篇 .md 或 .txt：配图照文章里写的去找 */
  gather({ files, given, die }) {
    const [doc, ...more] = files.filter((f) => /\.(md|markdown|txt)$/i.test(f));
    if (!doc) return { files, given };
    if (more.length) die(`一次只做一篇文章，收到 ${more.length + 1} 篇`);
    if (!fs.existsSync(doc)) die('文件不存在：' + doc);
    const text = fs.readFileSync(doc, 'utf8');
    const extra = files.filter((f) => f !== doc);
    const { pics } = article(text, path.dirname(path.resolve(doc)), die);
    for (const f of pics) if (!fs.existsSync(f)) die(`文章里写的图片不存在：${f}（路径按文章所在的文件夹算）`);
    if (!pics.length && !extra.length) die(`${path.basename(doc)} 里没有配图。在要点的词上写 [狮子](狮子.jpg)；想让整封信变成一张画，就把图片也写在命令里：codimg play letter ${path.basename(doc)} 图.jpg`);
    return { files: [...pics, ...extra.filter((f) => !pics.includes(path.resolve(f)))], given: { ...given, article: text, folder: path.dirname(path.resolve(doc)) } };
  },
  async prepare({ files, arts, small, names, bg, die, settle, points, note, render, cache }) {
    const s = settle({ article: '', folder: '', font: '宋', ink: '', pace: 1, auto: false, once: false, seed: 1, focus: null, title: undefined });
    if (typeof s.article !== 'string' || !s.article.trim()) die('没给文章。写一个 .md 或 .txt，和图片一起给：codimg play letter 文章.md -o 文章.html；文章里在词上写 [狮子](狮子.jpg)');
    if (!(s.pace >= 0.5 && s.pace <= 2)) die(`pace 是快慢，0.5 到 2，1 是平常。收到「${s.pace}」`);
    if (s.ink && !/^#[0-9a-f]{6}$/i.test(s.ink)) die(`ink 是字的颜色，写成 #rrggbb。收到「${s.ink}」`);
    const doc = article(s.article, s.folder || '.', die);
    // 文章里没提到的画：整封信点哪里都行，全部的字化成它
    const whole = [];
    const order = files.map((f) => doc.pics.indexOf(path.resolve(f)));
    order.forEach((k, i) => k < 0 && whole.push(i));
    const to = new Map(order.map((k, i) => [k, i]));
    for (const b of doc.blocks) for (const x of b.s) if (x.i !== undefined) x.i = to.get(x.i);
    if (whole.length > 1) die(`有 ${whole.length} 张画文章里没提到：${whole.map((i) => path.basename(files[i])).join('、')}。在词上写 [词](图片)，只有一张可以不写`);
    const chars = letters(doc.blocks);
    const head = letters(doc.blocks.filter((b) => b.t === 'h1' || b.t === 'h2').concat({ s: doc.blocks.flatMap((b) => b.s.filter((x) => x.b).map((x) => x.b)) }));
    const type = await face(s.font, { body: chars, head }, { cache, note, die });
    const focus = [];
    for (const [i, p] of points('focus', s.focus).entries()) {
      const a = arts[i];
      let at = p && [p[0] / a.w, p[1] / a.h];
      if (!at) {
        const { w, h, rgba } = await render(i, { scale: 420 / Math.max(a.w, a.h) });
        const e = eyes({ px: rgba, w, h }).at;
        at = [0, 1].map((c) => e.reduce((t, p) => t + p[c], 0) / e.length);
      }
      focus.push(at.map((v) => Math.round(v * 1e4) / 1e4));
    }
    const hues = small.map(hue);
    const title = doc.title || textOf(doc.blocks[0]?.s || []).slice(0, 24);
    note(`文章：${[...textOf(doc.blocks.flatMap((b) => b.s))].length} 个字，${whole.length ? '点哪里，整封信都化成那张画' : `能点的词：${[...new Set(doc.blocks.flatMap((b) => b.s.filter((x) => x.i !== undefined).map((x) => x.w)))].join('、')}`}`);
    return {
      title: s.title || title || names[0],
      spec: {
        ...(whole.length ? { whole: whole[0] } : {}),
        hues,
        focus,
        pace: s.pace,
        auto: s.auto,
        once: s.once,
        seed: s.seed,
      },
      // 文章和字体放在网页最前头，后面的画还在路上就能读了
      css: `${type.faces.map((f) => `@font-face{font-family:codimg-text;font-weight:${f.weight};${f.range ? `unicode-range:${f.range};` : ''}font-display:block;src:url(data:font/${kindOf(f.data)};base64,${f.data.toString('base64')})}`).join('\n')}
:root{--paper:${bg};--ink:${s.ink || (bright(bg) ? '#2b2724' : '#e9e3d6')};--face:${type.stack}}`,
      body: `<main id="read" tabindex="-1">${html(doc, hues)}</main>\n<script>\n${fs.readFileSync(new URL('./paper.js', import.meta.url), 'utf8')}</script>`,
      sounds: ({ use }) => ({
        show: {
          pour: use('sand/pour', '字碎开、画塌下来的一把细沙'),
          gust: use('whoosh/soft', '一股尘埃涌起来'),
          flow: use('sand/flow', '尘埃流动', 'bed'),
          storm: use('wind/gale', '尘埃搅起来的风', 'bed'),
        },
      }),
    };
  },
};

const bright = (c) => [1, 3, 5].reduce((t, k, i) => t + parseInt(c.slice(k, k + 2), 16) * [0.3, 0.6, 0.1][i], 0) > 127;
const kindOf = (b) => ({ wOF2: 'woff2', wOFF: 'woff', OTTO: 'otf' })[b.toString('latin1', 0, 4)] || 'ttf';

/** 词上那一抹颜色：画里又多又鲜的那种 */
function hue({ w, h, rgba }) {
  const bin = Array.from({ length: 24 }, () => [0, 0, 0, 0]);
  const all = [0, 0, 0, 1e-3];
  for (let i = 0; i < w * h * 4; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const c = [rgba[i], rgba[i + 1], rgba[i + 2]];
    const [hi, lo] = [Math.max(...c), Math.min(...c)];
    const sat = hi ? (hi - lo) / hi : 0;
    const k = sat * sat * Math.min(1, hi / 110) * Math.min(1, (hi - lo) / 40);
    const a = hi === lo ? 0 : hi === c[0] ? ((c[1] - c[2]) / (hi - lo) + 6) % 6 : hi === c[1] ? (c[2] - c[0]) / (hi - lo) + 2 : (c[0] - c[1]) / (hi - lo) + 4;
    const b = bin[Math.min(23, Math.floor(a * 4))];
    c.forEach((v, j) => ((b[j] += v * k), (all[j] += v)));
    b[3] += k;
    all[3]++;
  }
  const best = bin.reduce((a, b) => (b[3] > a[3] ? b : a));
  const c = (best[3] > all[3] * 0.012 ? best : all).map((v, _, b) => v / b[3]).slice(0, 3);
  // 提到同样的明亮，薄薄涂一层才干净，不发灰
  const [hi, lo] = [Math.max(...c), Math.min(...c)];
  const k = 235 / Math.max(1, hi);
  const sat = Math.min(1.35, 0.62 / Math.max(0.05, 1 - lo / Math.max(1, hi)));
  return '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, 235 - (235 - v * k) * (best[3] > all[3] * 0.012 ? sat : 1)))).toString(16).padStart(2, '0')).join('');
}
