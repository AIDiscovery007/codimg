// codimg play：把画放进现成的玩法里，出一个单文件网页。
// 玩法各自住在 plays/<名字>/：index.mjs 是说明和准备工作，play.js 是网页里跑的代码，guide.md 是用法。
// 这里和 plays/kit.js 都不认识任何一个具体的玩法；加玩法只加文件夹，不改这里
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch, rasterSVG, svgSize } from './lib/chrome.mjs';
import { render, unpack } from './lib/render.mjs';
import { compare } from './lib/metrics.mjs';
import { loudness } from './lib/loud.mjs';
import { decodePNG, encodePNG } from './lib/png.mjs';
import { MADE, esc, fromHTML, inline, js, made, playerFor, sameFile } from './lib/out.mjs';
import { Sheet } from './lib/sheet.mjs';
import { choir, perPicture, vet } from './lib/sounds.mjs';
import { beside, layers } from './lib/split.mjs';

const DIR = fileURLToPath(new URL('../plays/', import.meta.url));
const die = (m) => {
  throw new Error(m);
};
const read = (...p) => fs.readFileSync(path.join(DIR, ...p), 'utf8');
const save = (f, d) => {
  fs.mkdirSync(path.dirname(path.resolve(f)), { recursive: true });
  fs.writeFileSync(f, d);
};
const KB = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.round(n / 1e3) + ' KB');
const wrap = (t) => t.replace(/(.{4000})/g, '$1\n');

/** 全部玩法 */
export async function plays() {
  const ids = fs.readdirSync(DIR).filter((d) => fs.existsSync(path.join(DIR, d, 'index.mjs')));
  const list = await Promise.all(ids.map(async (id) => ({ id, ...(await import(pathToFileURL(path.join(DIR, id, 'index.mjs')).href)).default })));
  return list.sort((a, b) => a.order - b.order);
}

const USAGE = `codimg play —— 让画活过来：把一张或几张画放进现成的玩法，出一个单文件网页

  codimg play                              有哪些玩法
  codimg play <玩法> --help                 这个玩法怎么用、JSON 里能写什么
  codimg play <玩法> <图或描稿.html> … [设定.json] -o 成品.html
        图片会先自动描稿（同一张图只描一次），.svg 也行；已经用 trace 描好的网页直接给，画面就用那一份
        --check 检查.png          把演示过程抽成一张图，外加手机竖屏、静止时和原画差多少、帧率、报错
        --video 片.mp4            按演示过程出片（要有 ffmpeg），带声音；--seconds 秒 --size 1080x1920 --fps 30
        --set 名=值               改一项设定，不用另写 JSON；可重复
        --ai                      请 Nano Banana 3 拆图层：照名字找人、补他们身后的地方（要 GEMINI_API_KEY，画会发给它）
        --title 标题  --lang zh|en（默认跟着看的人的浏览器走）  --bg '#14161a'
        --no-credit               角落不放 codimg 的文字 logo`;

function parse(argv) {
  const pos = [];
  const opt = { set: [] };
  const VALUE = new Set('out check video seconds size fps set title lang bg at'.split(' '));
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!/^--?[a-zA-Z]/.test(a)) {
      pos.push(a);
      continue;
    }
    let [k, v] = a.replace(/^--?/, '').split(/=(.*)/s);
    if (k === 'o') k = 'out';
    if (k === 'no-credit') {
      opt.credit = false;
      continue;
    }
    if (k === 'h' || k === 'help' || k === 'ai') {
      opt[k === 'ai' ? k : 'help'] = true;
      continue;
    }
    if (!VALUE.has(k)) die(`不认识的参数 --${k}（codimg play --help 看全部参数）`);
    v ??= argv[++i];
    if (v === undefined) die(`参数 --${k} 缺少值`);
    if (k === 'set') opt.set.push(v);
    else opt[k] = v;
  }
  return { pos, opt };
}

/** 放中间结果的地方：同一张图、同样的程序，第二次就不用再算 */
function cache(name, make) {
  const dir = path.join(os.tmpdir(), 'codimg-play');
  const file = path.join(dir, name);
  try {
    if (fs.existsSync(file)) return fs.readFileSync(file);
  } catch {}
  const data = make();
  const put = (d) => {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file + '.' + process.pid, d);
      fs.renameSync(file + '.' + process.pid, file);
    } catch {} // 写不进去就算了，只是下次要重算
    return d;
  };
  return data instanceof Promise ? data.then(put) : put(data);
}
const KEYLESS = '--ai 要有 GEMINI_API_KEY 这个环境变量（Nano Banana 3 的 key；走别家网关再加 GEMINI_BASE_URL）';
const hash = (...parts) => {
  const h = createHash('sha1');
  for (const p of parts) h.update(p);
  return h.digest('hex').slice(0, 16);
};
/** 描稿程序的指纹：程序改了，旧的描稿就不能再用 */
let stamp;
const engine = () =>
  (stamp ??= hash(
    ...['trace', 'pipeline', 'vec', 'clean', 'grain'].map((n) => fs.readFileSync(new URL(`./lib/${n}.mjs`, import.meta.url))),
  ));

const FINE = 2000; // SVG 画成多大的图再描，长边多少像素：满屏放也看不出描边的起伏

const tracing = new Set(); // 正在描稿的进程

/** 图片或描稿网页 → 描稿数据。lean：玩法自己要的描稿参数，比如张数多时描小一点 */
async function dataOf(file, lean = []) {
  if (!fs.existsSync(file)) die('文件不存在：' + file);
  if (/\.html?$/i.test(file)) {
    const data = fromHTML(fs.readFileSync(file, 'utf8'));
    return data || die(`${file} 里没有描稿数据：要用 codimg trace 描出来的网页，或者直接给图片`);
  }
  const main = fileURLToPath(new URL('./codimg.mjs', import.meta.url));
  const svg = /\.svg$/i.test(file);
  const out = await cache(`${hash(fs.readFileSync(file), engine(), svg ? String(FINE) : '', ...lean)}.txt`, async () => {
    console.log(`· 先描稿 ${path.basename(file)} …`);
    const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'codimg-t-')), 'a.html');
    let from = file;
    const run = (...more) =>
      new Promise((ok, no) => {
        const kid = execFile(process.execPath, [main, 'trace', from, '-o', tmp, '--closeup', ...lean, ...more], { encoding: 'utf8', maxBuffer: 1e8 }, (e, log, bad) => {
          tracing.delete(kid);
          if (e) no(new Error(`${path.basename(file)} 描不了：${(bad || e.message).trim().replace(/^✗ /, '')}`));
          else ok(log);
        });
        tracing.add(kid);
      });
    try {
      if (svg) {
        const own = svgSize(fs.readFileSync(file, 'utf8'));
        const big = await rasterSVG(file, { width: Math.round((FINE * own.w) / Math.max(own.w, own.h)) }).catch((e) => {
          throw /decode/.test(e.message) ? new Error(`${file} 画不出来，不是完整的 SVG`) : e;
        });
        from = path.join(path.dirname(tmp), 'a.png');
        fs.writeFileSync(from, encodePNG(big.rgba, big.w, big.h, 4));
      }
      let log = await run();
      // 盖着胶片颗粒的图：颗粒按公式现算，不然飞起来是一地碎点
      if (log.includes('trace 加 --grain')) log = await run('--grain');
      console.log(`  ${path.basename(file)} ${(log.match(/还原度：.*/) || ['描好了'])[0]}`);
      return fromHTML(fs.readFileSync(tmp, 'utf8'));
    } finally {
      fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
    }
  });
  return out.toString();
}

/** 页面底色和选它的理由：[颜色, 理由]。画的四边是同一种颜色（白底的商品图、贴纸、纸面），页面就用那种颜色，看不出画到哪为止；
 *  不是就把边上的颜色压到很暗，像画的背景一直延伸出去。透明底的另算，见最后 */
function tint({ w, h, rgba }) {
  const rim = new Map();
  let all = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x += y && y < h - 1 ? w - 1 : 1) {
      const i = (y * w + x) * 4;
      const k = rgba[i + 3] < 250 ? -1 : (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2];
      rim.set(k, (rim.get(k) || 0) + 1);
      all++;
    }
  const [top] = [...rim].sort((a, b) => b[1] - a[1])[0];
  const flat = [top >> 16, (top >> 8) & 255, top & 255];
  const same = [...rim].reduce((n, [k, v]) => n + (k >= 0 && Math.max(Math.abs((k >> 16) - flat[0]), Math.abs(((k >> 8) & 255) - flat[1]), Math.abs((k & 255) - flat[2])) <= 6 ? v : 0), 0); // prettier-ignore
  // 白底、黑底的，主体碰到一条边也算；别的颜色可能是天空、墙，要四边都是才算
  const plain = Math.min(...flat) > 238 || Math.max(...flat) < 18;
  if (top >= 0 && same > all * (plain ? 0.55 : 0.94)) return [flat, `画的${same > all * 0.94 ? '四边都' : '边上大半'}是这个颜色`];
  const c = [0, 0, 0];
  let n = 0;
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      const far = Math.max(Math.abs(x / w - 0.5), Math.abs(y / h - 0.5)) * 2;
      const a = (rgba[i + 3] / 255) * (0.06 + far ** 6);
      for (let k = 0; k < 3; k++) c[k] += rgba[i + k] * a;
      n += a;
    }
  const v = c.map((x) => x / Math.max(1e-3, n));
  const y = Math.max(1, 0.299 * v[0] + 0.587 * v[1] + 0.114 * v[2]);
  const dark = v.map((x) => Math.round(Math.max(0, Math.min(60, (y + (x - y) * 0.85) * (20 / y)))));
  if (top >= 0) return [dark, '取边上的颜色压暗'];
  // 透明底的（logo、贴纸）：轮廓上有一截颜色太深，垫深色就看不见了，这时垫白
  const light = (r, g, b) => [r, g, b].reduce((s, x, k) => s + [0.2126, 0.7152, 0.0722][k] * (x / 255) ** 2.2, 0.05);
  const [night, day] = [light(...dark), light(255, 255, 255)];
  let [sunk, faint, edge] = [0, 0, 0];
  for (let y = 1, i; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      i = (y * w + x) * 4;
      if (rgba[i + 3] < 200 || Math.min(rgba[i - 1], rgba[i + 7], rgba[i - w * 4 + 3], rgba[i + w * 4 + 3]) > 60) continue;
      const l = light(rgba[i], rgba[i + 1], rgba[i + 2]);
      if (l / night < 1.8) sunk++;
      if (day / l < 1.5) faint++;
      edge++;
    }
  return sunk > edge * 0.06 && sunk > faint ? [[255, 255, 255], '透明底，画的颜色深，垫白'] : [dark, '透明底，取画的颜色压暗'];
}
const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
/** 用户写的底色。页面里按 #rrggbb 一位一位取，写成别的样子整个画面会变黑 */
const colour = (v) => {
  const [, c] = String(v).trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i) || die(`bg 要写成 #rrggbb（白色是 #ffffff），收到「${v}」`);
  return '#' + (c.length === 3 ? c.replace(/./g, '$&$&') : c).toLowerCase();
};

/** 「名=值」→ 数字、布尔、JSON 或原样文字 */
const value = (v) => {
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};

/** 界面文字：{ 名: 字 }，或者分语言 { zh: {…}, en: {…} } */
function wording(play, given) {
  const { zh = {}, en = zh } = play.words || {};
  if (given === undefined) return { zh, en };
  const both = given?.zh || given?.en ? given : { zh: given, en: given };
  settle(both, { zh: 0, en: 0 }, 'words ');
  for (const part of Object.values(both)) {
    if (typeof part !== 'object') die(`words 要写成 { "名": "字" }，名有：${Object.keys(zh).join('、')}`);
    settle(part, zh, 'words ');
  }
  return { zh: { ...zh, ...both.zh }, en: { ...en, ...both.en } };
}

/** 设定里写错名字当场报出来。shape：{ 名: 默认值 } */
export function settle(given, shape, where = '设定') {
  for (const k of Object.keys(given)) if (!(k in shape)) die(`${where}里不认识「${k}」，能写的是：${Object.keys(shape).join('、')}`);
  return { ...shape, ...given };
}
/** 好几个玩法都有、意思也一样的几样，在这里查好，玩法拿到就能用 */
function usual(s, shape) {
  for (const k of ['auto', 'seed']) if (typeof s[k] === 'string' && s[k].trim() && !isNaN(s[k])) s[k] = +s[k];
  if ('auto' in s && s.auto !== false && !(Number.isFinite(s.auto) && s.auto >= 0)) die(`auto 是没人碰时隔几秒自己演，写秒数；不要自动就写 false。收到「${s.auto}」`);
  if ('once' in s && typeof s.once !== 'boolean') die(`once 是只放一遍就停住，写 true 或 false。收到「${s.once}」`);
  if ('seed' in s && !Number.isFinite(s.seed)) die(`seed 写一个数，换一个，随机的地方就换一种样子。收到「${s.seed}」`);
  // 不自动的是 0。只放一遍的打开就放，不管写没写 auto；演到一半歇多久，照它平常的
  if ('auto' in s) s.auto ||= (s.once && shape.auto) || 0;
  return s;
}
/** 画里的一处：一张画写 "x,y"，几张画写数组，单位是原图像素。返回每张画一个 [x, y]，没写的是 null。
    图太大、缩小了再描的，照原来那么大的图写，返回的是缩小以后的 */
const points = (arts) => (name, given) =>
  arts.map(({ w, h, meta }, i) => {
    const p = Array.isArray(given) ? given[i] : i ? null : given;
    if (!p) return null;
    const [x, y] = String(p).split(',').map(Number);
    const [W, H] = meta.from || [w, h];
    return x >= 0 && y >= 0 && x <= W && y <= H ? [(x * w) / W, (y * h) / H] : die(`${name} 第 ${i + 1} 个「${p}」不在画里（${W}×${H}），格式是 "x,y"，单位是原图像素`);
  });

/** 这个玩法收声音表里的哪几样。空的就是声音固定，哪张画都一样，不收声音表 */
const accepts = (play) => play.sounds || ['bed', 'arrive'];
/** 声音表 → 写进网页的设定。玩法自己多收的几样（奇妙夜的脚步、谁出什么声）交给它的 done.sounds */
function voiced(play, sheet, done, count, note) {
  const keys = accepts(play);
  if (!keys.length && sheet !== undefined) {
    note(`${play.name}的声音是固定的，写的声音表 sounds 没用上`);
    sheet = undefined;
  }
  const shape = Object.fromEntries(keys.map((k) => [k, undefined]));
  if (sheet !== undefined && (typeof sheet !== 'object' || !sheet || Array.isArray(sheet))) die(`sounds 是声音表，写成 { ${Object.keys(shape).join(', ')} }。收到「${JSON.stringify(sheet)}」`);
  const given = settle(sheet || {}, shape, `${play.name}的声音表 sounds `);
  const { used, use, pack } = choir(note);
  const pics = perPicture(given, count, use);
  const more = done.sounds?.({ given, use, written: !!sheet, pics }) || {};
  const { clips, texts } = pack();
  const heard = [...used].filter(([, c]) => c);
  if (heard.length) note(`声音：${heard.map(([, c]) => c.zh).join('、')}（${heard.length} 种，${KB(texts.reduce((t, b) => t + b.length, 0))}）`);
  if (!sheet && keys.length) note(`没写声音表${heard.length ? '，先用平常的几样' : '，只有玩法自己的动作声'}。看着画挑几样会好听得多：codimg sounds 看目录，写法见 --help 的「配声音」`);
  return { sounds: { clips, pics, ...more }, texts };
}

/** 每个玩法都能写的设定。写在命令行、JSON 里，或者玩法自己存的文件里（奇妙夜的 演员表.json），都认 */
const SHARED = ['names', 'title', 'lang', 'bg', 'words', 'sound', 'sounds', 'size', 'ui'];
function shared(play, from) {
  const s = {};
  for (const k of SHARED) if (from[k] !== undefined) s[k] = from[k];
  if (typeof (s.sound ?? true) !== 'boolean') die(`sound 只能是 true 或 false，收到「${s.sound}」`);
  if (![true, false, 'play'].includes(s.ui ?? true)) die(`ui 只能是 true、false 或 "play"（只留玩的按钮和声音），收到「${s.ui}」`);
  // 画占多大只在设定里写：命令行的 --size 是片子的尺寸
  const size = +(s.size ?? 1);
  if (!(size >= 0.3 && size <= 1)) die(`size 是画最多占窗口的几成，写 0.3 到 1 的数。收到「${s.size}」`);
  const names = [].concat(s.names || []);
  // 名字、标题、界面文字里写了中文，界面就固定用中文，不然英文浏览器里会冒出「Become 机器人」。words 分语言写的不算，两边都有话说
  const both = s.words?.zh || s.words?.en;
  const lang = s.lang || (/\p{Script=Han}/u.test(JSON.stringify([names, s.title, both ? '' : s.words])) ? 'zh' : undefined);
  return { ...s, names, size, lang, bg: s.bg && colour(s.bg), words: wording(play, s.words) };
}

async function build(play, files, given, opt) {
  const [min, max] = play.takes;
  if (files.length < min || files.length > max) die(`${play.name}要 ${min === max ? min : `${min} 到 ${max}`} 张画，收到 ${files.length} 张`);
  // 几张一起描：一张占一个核，内存每 4 GB 开一张
  const [datas, lanes] = [[], Math.max(1, Math.min(4, os.cpus().length - 1, Math.floor(os.totalmem() / 4e9)))];
  let next = 0;
  const lane = async () => {
    for (let i; (i = next++) < files.length; ) datas[i] = await dataOf(files[i], play.trace?.(files.length));
  };
  await Promise.all(Array.from({ length: lanes }, lane)).catch((e) => {
    for (const kid of tracing) kid.kill(); // 有一张描不了，别的也不用描了
    throw e;
  });
  const arts = datas.map(unpack);
  const tiny = files.flatMap((f, i) => (Math.max(arts[i].w, arts[i].h) < 700 && !/\.(html?|svg)$/i.test(f) ? [i] : []));
  if (tiny.length) {
    const f = files[tiny[0]];
    console.log(`  ${tiny.map((i) => `${path.basename(files[i])} 只有 ${arts[i].w}×${arts[i].h}`).join('，')}，满屏放会看出描边的起伏。是 logo 就先 codimg trace "${f}" --svg "${f.replace(/\.[^.]+$/, '')}.svg"，再把这个 .svg 给 play`);
  }
  // 小图一份：算底色，玩法准备时也常用
  const small = await Promise.all(datas.map((d, i) => render(d, { scale: Math.min(1, 240 / Math.max(arts[i].w, arts[i].h)), grain: false, threads: 1 })));
  const said = {}; // 说过的通用设定，先说的（命令行）优先
  const lift = (from) => {
    for (const k of SHARED) {
      if (from[k] !== undefined) said[k] ??= from[k];
      delete from[k];
    }
  };
  lift({ title: opt.title, lang: opt.lang, bg: opt.bg });
  lift(given);
  let common = shared(play, said);
  const picked = small.map((s) => (common.bg ? [common.bg, '你指定的'] : play.ground || (([c, why]) => [hex(c), why])(tint(s))));
  const grounds = picked.map(([c]) => c);
  const done = await play.prepare({
    files,
    datas,
    arts,
    small,
    bg: grounds[0],
    given,
    names: common.names,
    die,
    settle(shape, where, from = given) {
      if (from !== given && from.bg && !said.bg) die(`${where}里的 bg 要写在命令行上：--bg '${from.bg}'`);
      lift(from);
      const s = settle(from, shape, where);
      return from === given ? usual(s, shape) : s;
    },
    points: points(arts),
    note: (s) => console.log('  ' + s),
    // 拆好的图层放在网页旁边，名字跟着 -o 走。没开 --ai 就只用以前拆好的，一样都没有就是 undefined
    layers(im) {
      if (!fs.existsSync(opt.layers)) {
        const [old] = beside(opt.layers, im);
        if (old && opt.split) {
          fs.cpSync(old, opt.layers, { recursive: true });
          console.log(`  这张画拆过图层（${old}/），拷过来接着用。想从头拆：清空 ${opt.layers}/ 再跑`);
        } else if (old) console.log(`  ${old}/ 是这张画以前拆好的图层，这次没用，想用就加 --ai`);
        else if (opt.split && !opt.ai) die(KEYLESS);
        if (!opt.split) return;
      }
      return layers(opt.layers, im, { live: opt.ai });
    },
    render: (i, o) => render(datas[i], { grain: false, ...o }),
    trace: (file, ...lean) => dataOf(file, lean), // 画之外还要的图（卡包的封面、logo）：一样描成数据
    cache: (key, make) => cache(`${play.id}-${hash(JSON.stringify(key), ...datas, engine())}`, make),
  });
  common = shared(play, said);
  const pics = arts.map((a, i) => ({ w: a.w, h: a.h, name: common.names[i] || '', bg: grounds[i], ...(a.open ? { open: 1 } : {}) }));
  const title = common.title || done.title || path.basename(files[0]).replace(/\.[^.]+$/, '');
  const voice = voiced(play, common.sounds, done, arts.length, (s) => console.log('  ' + s));
  const spec = {
    play: play.id,
    pics,
    ...(common.lang ? { lang: common.lang } : {}),
    ...(common.sound === false ? { sound: false } : {}),
    ...(common.size < 1 ? { size: common.size } : {}),
    ...(common.ui === false || common.ui === 'play' ? { ui: common.ui } : {}),
    words: common.words,
    ...done.spec,
    sounds: voice.sounds,
  };
  const code = [
    // 有一张带颗粒，就都带上生成颗粒的那一段
    playerFor(datas.find((d, i) => arts[i].grain) || datas[0]),
    read('sound.js'),
    read('kit.js'),
    ...(play.files || []).map((f) => inline(read(f))),
    read(play.id, 'play.js'),
  ].join('\n');
  const text = (id, d) => `    <script id="codimg-${id}" type="text/plain">\n${wrap(d)}\n    </script>`;
  const [art, blobs, clips] = [datas.map((d, i) => text(i ? `art-${i}` : 'art', d)), Object.entries(done.blobs || {}).map(([k, d]) => text(k, zlib.deflateRawSync(d, { level: 9 }).toString('base64'))), voice.texts.map((b, i) => text('s' + i, b))]; // prettier-ignore
  const run = `    <script>\n${code.replace(/<\/script/gi, '<\\/script')}\n    </script>`;
  const about = '    <!-- 画面数据：每块的曲线控制点 + 颜色，deflate 压缩后的文本，不是位图 -->';
  const v = {
    title: esc(title),
    lang: common.lang === 'en' ? 'en' : 'zh-CN',
    bg: done.bg || pics[0].bg, // 一打开不是第一张画的玩法，自己定页面底色
    made: made(done.bg || pics[0].bg, opt.credit, true),
    wait: common.lang === 'en' ? 'Getting ready…' : '正在准备…',
    css: [play.css, done.css].filter(Boolean).join('\n'),
    body: done.body ? done.body.trimEnd() + '\n' : '', // 玩法自己放在最前头的网页内容
    spec: js(spec),
    // 一打开用不着画的玩法（early），代码排在画前头：几兆、十几兆的画还在路上，人已经看见东西、能动手了
    rest: (done.early ? [run, about, ...blobs, ...clips, ...art] : [about, ...art, ...blobs, ...clips, run]).join('\n'),
  };
  // 几张画的底色一样，或者只看第一张的，就只说一次
  const ground = new Set(grounds).size > 1 && !play.lead ? picked.map(([c, why], i) => `第 ${i + 1} 张 ${c}（${why}）`).join('，') : `${picked[0][0]}（${picked[0][1]}）`;
  // 一张亮底一张暗底，来回变的时候整块背景跟着跳
  const light = grounds.map((c) => [1, 3, 5].reduce((t, k, i) => t + parseInt(c.slice(k, k + 2), 16) * [0.3, 0.6, 0.1][i], 0));
  if (!play.lead && Math.max(...light) - Math.min(...light) > 110) console.log(`  几张画的底色一明一暗，变的时候整块背景跟着跳。想固定一种，加 --bg '${grounds[0]}'`);
  return { play, ground, quiet: common.sound === false, proof: done.proof, html: read('page.html').replace(/\{\{(\w+)\}\}/g, (_, k) => v[k]), spec, datas, arts };
}

const url = (file, q) => pathToFileURL(path.resolve(file)).href + q;
async function open(file, q, w, h, dpr = 1, mobile = false) {
  const pg = await launch({ width: w, height: h, dpr });
  if (mobile) await pg.size(w, h, dpr, true);
  const t = Date.now();
  await pg.goto(url(file, q));
  await pg.eval(
    `(async()=>{const t=performance.now();while((codimgBusy>0||document.documentElement.dataset.ready!=='1')&&performance.now()-t<90000)await new Promise(r=>setTimeout(r,30))})()`,
  );
  pg.born = t;
  if (!(await pg.eval('!!globalThis.codimgPlay'))) {
    const why = (await pg.eval(`document.getElementById('load').textContent`)) || pg.logs.join('\n');
    await pg.close();
    die('网页没能动起来：' + why);
  }
  return pg;
}

/** 旁边的另一张：检查.png → 检查-剪影.png，片.mp4 → 片-抽帧.png */
const side = (out, name) => out.replace(/\.(png|mp4|mov|m4v)$/i, '') + `-${name}.png`;
/** 检查图：演示抽八格 + 手机竖屏两格 + 静止时和原画的差 */
async function check(file, out, { datas, arts, spec, play }) {
  const { w, h } = arts[0];
  const lang = spec.lang ? '' : '&lang=zh'; // 命令行说中文，图上的按钮和提示也用中文
  const wide = w > h * 1.15;
  const [W, H] = wide ? [1280, 800] : [1100, 860];
  const cw = 640;
  const ch = Math.round((cw * H) / W);
  const [pw, ph] = [390, 844];
  const phw = Math.round((ch * pw) / ph);
  const S = new Sheet(4 * (cw + 8) + 8 + phw + 8, 2 * (ch + 26) + 8);
  const pg = await open(file, '?clock=0&move=1' + lang, W, H);
  let logs;
  let speed;
  let seconds;
  let look;
  let live;
  let loud;
  let heard = [];
  try {
    await pg.eval('codimgPlay.play.waiting?.()'); // 画先露面，重活在后台接着备
    live = Date.now() - pg.born;
    seconds = await pg.eval('codimgPlay.seconds');
    const times = Array.from({ length: 8 }, (_, i) => (seconds * i) / 7.6);
    look = (await pg.eval('codimgPlay.play.demo.look || []')).map((t) => +t.toFixed(1));
    // 玩法点名要看的时刻，顶掉离它最近的那格
    const free = new Set([1, 2, 3, 4, 5, 6, 7]);
    for (const t of look) {
      const i = [...free].reduce((a, b) => (Math.abs(times[b] - t) < Math.abs(times[a] - t) ? b : a));
      free.delete(i);
      times[i] = t;
    }
    times.sort((a, b) => a - b);
    for (const [i, t] of times.entries()) {
      await pg.eval(`codimgPlay.demo(${t})`);
      const b = decodePNG(await pg.shot(), true);
      const [X, Y] = [8 + (i % 4) * (cw + 8), 8 + (i >> 2) * (ch + 26)];
      S.blit({ w: b.w, h: b.h, px: b.rgba }, X, Y, cw, ch);
      S.text(t.toFixed(1), X + 4, Y + ch + 4, [255, 255, 255], 2);
    }
    if (spec.sound !== false) {
      loud = loudness(Buffer.from(await pg.eval('codimgPlay.demo(codimgPlay.seconds).then(()=>codimgPlay.sounds())'), 'base64'));
      const clips = Object.keys(spec.sounds.clips);
      if (clips.length) {
        const log = await pg.eval("codimgPlay.kit.sound.log.filter(([,n,o])=>n==='clip'||(n[0]==='~'&&n[1]==='@'&&o>0)).map(([t,n,o])=>[t+(o.wait||0),n==='clip'?o.id:n.slice(2)])");
        heard = clips.map((id) => [id, log.filter(([, n]) => n === id).map(([t]) => t)]);
      }
    }
    speed = await pg.eval('codimgPlay.demo(codimgPlay.seconds*.4),codimgPlay.fps(1500)');
    // 云端的机器没有显卡，是处理器在画，慢不怪玩法
    speed.soft = await pg.eval(`(()=>{const g=document.createElement('canvas').getContext('webgl2'),e=g?.getExtension('WEBGL_debug_renderer_info');return !!e&&/swiftshader|llvmpipe|software/i.test(g.getParameter(e.UNMASKED_RENDERER_WEBGL))})()`);
    logs = pg.logs;
  } finally {
    await pg.close();
  }
  const ph1 = await open(file, '?clock=0&move=1' + lang, pw, ph, 2, true);
  try {
    for (const [i, t] of [0.12, 0.55].entries()) {
      await ph1.eval(`codimgPlay.demo(${seconds * t})`);
      const b = decodePNG(await ph1.shot(), true);
      S.blit({ w: b.w, h: b.h, px: b.rgba }, 8 + 4 * (cw + 8), 8 + i * (ch + 26), phw, ch);
      S.text((seconds * t).toFixed(1), 12 + 4 * (cw + 8), 8 + i * (ch + 26) + ch + 4, [255, 255, 255], 2);
    }
    logs = [...logs, ...ph1.logs];
  } finally {
    await ph1.close();
  }
  save(out, encodePNG(S.px, S.w, S.h, 3));
  const more = play.poses && (await poses(file, out, arts[0], play.poses));
  const flat = await rest(file, datas[0], arts[0]);
  console.log(`  检查图 ${out}：演示 ${+seconds.toFixed(1)} 秒抽八格，最右边是手机竖屏；左下角是第几秒`);
  if (look.length) console.log(`  第 ${look.map((t) => t.toFixed(1)).join('、')} 秒：${play.look}`);
  if (more) console.log(more);
  const same = `PSNR ${flat.psnr > 99 ? '∞' : flat.psnr.toFixed(1)} dB${flat.psnr < 40 ? '  ⚠ 停下来的样子应该和描稿一样' : ''}`;
  console.log(`  静止时对原描稿：${same} · 打开 ${(live / 1000).toFixed(1)} 秒能玩 · ${Math.round(speed.fps)} 帧/秒${speed.soft ? '（没有显卡，快慢不作数）' : speed.fps < 30 ? '（⚠ 偏慢）' : ''}`);
  if (loud) {
    const { lufs, peak } = loud;
    const odd = lufs === -Infinity ? '  ⚠ 整段没有声音' : lufs > -16 || peak > -1 ? '  ⚠ 太响' : lufs < -34 ? '  ⚠ 几乎听不见' : '';
    console.log(`  声音：整段 ${lufs.toFixed(0)} LUFS，最响处 ${peak.toFixed(0)} dB${odd}`);
  }
  if (heard.length) {
    const bed = (id) => spec.sounds.clips[id]?.loop || spec.sounds.pics?.some((p) => p.bed.some((b) => b[0] === id));
    const say = ([id, t]) => `${id} ${bed(id) ? `从 ${t[0].toFixed(1)} 秒起垫着` : t.length > 3 ? `${t[0].toFixed(1)} 秒起 ${t.length} 次` : t.map((v) => v.toFixed(1)).join('、') + ' 秒'}`;
    const mute = heard.filter(([, t]) => !t.length).map(([id]) => id);
    console.log(`  演示里响过：${heard.filter(([, t]) => t.length).map(say).join('；') || '一样都没有'}${mute.length ? `\n  演示里没轮到：${mute.join('、')}（手电筒照过去、多玩一会儿才有）` : ''}`);
  }
  if (logs.length) console.log('  ⚠ 网页日志：\n    ' + [...new Set(logs)].slice(0, 8).join('\n    '));
}
/** 玩法自己摆出来给人查的样子（play.poses）：整张一格，再把每个要看的地方放大。poses.after 是另外要看的一处，排在最后 */
async function poses(file, out, art, say) {
  const LONG = 1600;
  const [W, H] = art.w > art.h ? [LONG, Math.round((LONG * art.h) / art.w)] : [Math.round((LONG * art.w) / art.h), LONG];
  const k = 2;
  const pg = await open(file, '?clock=0&move=1&ui=0', W, H, k);
  try {
    const shots = [];
    const n = await pg.eval('codimgPlay.play.poses.count');
    const snap = async (js) => ({ at: await pg.eval(`codimgPlay.play.poses.${js}`), im: decodePNG(await pg.shot(), true) });
    for (let i = 0; i < n; i++) shots.push(await snap(`show(${i})`));
    const extra = (await pg.eval('!!codimgPlay.play.poses.after')) ? await snap('after()') : null;
    if (pg.logs.length) throw new Error(pg.logs.slice(0, 3).join(' | '));
    // 每个人的几格挨在一起；人少格子就大
    const cells = shots[0].at.flatMap((_, j) => shots.map(({ at, im }) => ({ im, ...at[j] })));
    if (extra) cells.push({ im: extra.im, ...extra.at });
    const cell = cells.length > 24 ? 240 : cells.length > 12 ? 320 : 480;
    const cols = Math.floor(1970 / (cell + 6) / n) * n;
    const wide = 8 + Math.max(Math.min(cells.length, cols) * (cell + 6), n * 480);
    const wd = Math.min(Math.floor(wide / n) - 8, Math.round((620 * W) / H)); // 整张的一格
    const high = Math.round((wd * H) / W);
    const S = new Sheet(wide, high + 16 + Math.ceil(cells.length / cols) * (cell + 6));
    shots.forEach(({ at, im }, i) => {
      const X0 = 8 + i * (wd + 8);
      S.blit({ w: im.w, h: im.h, px: im.rgba }, X0, 8, wd, high);
      for (const { no, box: [x, y, w] } of at) S.text(no, X0 + Math.round(((x + w / 2) * wd) / W) - 6, 8 + Math.round((y * high) / H), [255, 235, 90], 2); // prettier-ignore
    });
    cells.forEach(({ im, no, box: [x, y, w, h] }, j) => {
      // 四周留一圈
      const r = Math.min(Math.max(w, h) * 0.62 + 12, Math.min(W, H) / 2);
      const cx = Math.min(W - r, Math.max(r, x + w / 2));
      const cy = Math.min(H - r, Math.max(r, y + h / 2));
      const len = Math.round(r * 2 * k);
      const px = new Uint8ClampedArray(len * len * 4);
      const [ox, oy] = [Math.round((cx - r) * k), Math.round((cy - r) * k)];
      for (let v = 0; v < len; v++)
        for (let u = 0; u < len; u++) {
          const p = Math.min(im.h - 1, Math.max(0, oy + v)) * im.w + Math.min(im.w - 1, Math.max(0, ox + u));
          for (let c = 0; c < 4; c++) px[(v * len + u) * 4 + c] = im.rgba[p * 4 + c];
        }
      const [X, Y] = [8 + (j % cols) * (cell + 6), high + 16 + Math.floor(j / cols) * (cell + 6)];
      S.blit({ w: len, h: len, px }, X, Y, cell, cell);
      S.text(no, X + 4, Y + 4, [255, 235, 90], 2);
    });
    const f = side(out, say[0]);
    save(f, encodePNG(S.px, S.w, S.h, 3));
    return `  ${say[0]}图 ${f}：${say[1]}。${shots[0].at.map((a) => `${a.no} ${a.name || '—'}`).join('  ')}${extra ? `。最后一格是${extra.at.name}` : ''}`;
  } finally {
    await pg.close();
  }
}
/** 静止时的画面和描稿差多少 */
export async function rest(file, data, art) {
  const pg = await open(file, '?ui=0&freeze=0,0', art.w, art.h);
  try {
    const A = await render(data, {});
    if (art.open) {
      // 透明的画：描稿也垫上页面底色再比
      const bg = await pg.eval('codimgPlay.kit.pics[0].bg');
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
      for (let i = 0; i < A.rgba.length; i += 4) {
        const a = A.rgba[i + 3] / 255;
        [r, g, b].forEach((v, c) => (A.rgba[i + c] = A.rgba[i + c] * a + v * (1 - a)));
        A.rgba[i + 3] = 255;
      }
    }
    const b = decodePNG(await pg.shot(), true);
    return compare(A.rgba, b.rgba, art.w, art.h);
  } finally {
    await pg.close();
  }
}

/** 出片：时钟一格一格推，每格截一帧交给 ffmpeg；声音离线合成 */
async function film(file, out, { play, arts, quiet }, opt) {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  } catch {
    die('出片要用 ffmpeg，本机没有。装一个（macOS：brew install ffmpeg），或者打开网页点「录一段视频」');
  }
  const { w, h } = arts[0];
  const [W, H] = (opt.size || (w > h ? '1920x1080' : '1080x1920')).split('x').map(Number);
  // 横的画放进竖的片子只剩一条，先说一声再开始录，免得录完才发现
  const share = Math.min(...(play.lead ? arts.slice(0, 1) : arts).map((a) => (Math.min(W / a.w, H / a.h) * a.h) / H));
  if (H > W && share < 0.45 && !play.wide) console.log(`  画最多占录像高度的 ${Math.round(share * 100)}%，上下都空着。想让画面满一些：换个画幅（--size 1080x1350 或 1080x1080），或者先用 codimg trace 图 --crop x,y,w,h 裁到主体${arts.length > 1 ? '（几张裁成同样大小）' : ''}，再拿裁好的来出片`);
  const fps = +opt.fps || 30;
  const dpr = Math.max(1, Math.min(W, H) / 540); // 按手机 / 小窗口的版面排，再放大到成片的大小
  const pg = await open(file, '?clock=0&move=1&ui=0', Math.round(W / dpr), Math.round(H / dpr), dpr);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codimg-v-'));
  try {
    const whole = await pg.eval('codimgPlay.seconds');
    const seconds = +opt.seconds || whole;
    if (seconds < whole - 0.5) console.log(`  ⚠ 演示整段 ${+whole.toFixed(1)} 秒，只录前 ${seconds} 秒，收尾录不到。要短，不写 --seconds，改玩法设定里管快慢的那一项`);
    const wav = path.join(dir, 'a.wav');
    const mute = path.join(dir, 'v.mp4');
    // 截图是 JPEG：全范围、bt601。成片换成视频通用的有限范围、bt709，标记写全，不然有的手机按错的算，明暗就偏了。
    // 传递曲线标 sRGB（iec61966-2-1），不标 bt709：片子里存的就是网页的数值，标成 bt709，苹果的播放器和 Chrome 会再换算一次，中间调亮出 7 到 11 级。
    // ffmpeg 抽帧不理这个标记，看不出错；要核对，得用系统自带的解码取一帧。
    // 换算交给 colorspace：scale 自己换要把颜色先放大再缩小一遍，飞着的小碎片会发灰
    const tone = `scale=${W & ~1}:${H & ~1}:out_range=full,colorspace=ispace=bt470bg:irange=pc:iprimaries=bt709:itrc=srgb:space=bt709:range=tv:primaries=bt709:trc=srgb:format=yuv420p`;
    const mark = ['-color_range', 'tv', '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', '-colorspace', 'bt709'];
    const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', fps, '-c:v', 'mjpeg', '-i', '-', '-vf', tone, '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-maxrate', '14M', '-bufsize', '28M', '-pix_fmt', 'yuv420p', ...mark, mute], { stdio: ['pipe', 'ignore', 'inherit'] });
    const over = new Promise((ok, no) => ff.on('close', (c) => (c ? no(new Error('ffmpeg 出错了')) : ok())));
    const n = Math.round(seconds * fps);
    for (let i = 0; i < n; i++) {
      await pg.eval(`codimgPlay.demo(${i / fps + 1e-4},${fps >= 50 ? fps : fps * 2})`);
      const r = await pg.send('Page.captureScreenshot', { format: 'jpeg', quality: 96, optimizeForSpeed: true });
      if (!ff.stdin.write(Buffer.from(r.data, 'base64'))) await new Promise((r) => ff.stdin.once('drain', r));
      if (process.stdout.isTTY ? i % 10 === 0 : i && i % Math.ceil(n / 4) === 0) process.stdout.write(process.stdout.isTTY ? `\r  出片 ${i}/${n}` : `  出片 ${Math.round((i / n) * 100)}%\n`);
    }
    ff.stdin.end();
    await over;
    const made = path.join(dir, 'made' + path.extname(out)); // 全做完了再放过去，半截的不留
    const track = [];
    if (!quiet) {
      const sound = Buffer.from(await pg.eval(`codimgPlay.sounds(${seconds})`), 'base64');
      fs.writeFileSync(wav, sound);
      // 网页里的声音压得低，旁边还有别的在响；片子要在手机上单独放，提到 -19 LUFS，最响的几下压住
      const { lufs, peak } = loudness(sound);
      const up = Math.max(0, Math.min(-19 - lufs, 6 - peak));
      track.push('-i', wav, '-c:a', 'aac', '-b:a', '192k', ...(up && Number.isFinite(up) ? ['-af', `volume=${up.toFixed(1)}dB,alimiter=limit=0.84:level=false`] : []), '-shortest');
    }
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mute, ...track, '-c:v', 'copy', '-movflags', '+faststart', made]);
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.copyFileSync(made, out);
    const cols = W > H ? 4 : 6;
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', out, '-vf', `fps=${12 / seconds}:round=down,scale=${Math.round(1920 / cols)}:-2,tile=${cols}x${12 / cols}:padding=6`, '-frames:v', '1', side(out, '抽帧')]);
    console.log(`${process.stdout.isTTY ? '\r' : ''}  视频 ${out}（${W}×${H}，${+seconds.toFixed(1)} 秒，${fps} 帧，${KB(fs.statSync(out).size)}）`);
    if (pg.logs.length) console.log('  ⚠ 网页日志：' + pg.logs.slice(0, 5).join(' | '));
  } finally {
    await pg.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** 配声音怎么写：只列这个玩法收的几样 */
const ROWS = {
  bed: '这是什么地方，一直响着的底声，从「环境」里挑一到两样：`["stream/brook", "night/crickets 0.4"]`',
  arrive: '画拼好的那一下，主角叫一声：`"horse/neigh"`',
  step: '走动的人踩着什么，从「脚步」里挑：`"step/leaves"`',
  voices: '谁出什么声，写演员的名字（写到能分清是谁就行）：`{ "奶牛": "cow/moo", "戴帽子的农夫": "whistle/person" }`。夜里轮流叫，被手电筒照到就不出声。有动物、有机器的一定要写；画像、家具、普通站着的人不用写。睡着的默认打呼噜、浮着飞着的默认扇风声，不合适就换掉或写 `false`。一群人默认憋着笑，不是孩子就换掉或写 `false`',
  off: '关灯那一下。屋里默认拉电闸，屋外默认按开关；屋外换成 `"owl/hoot"`、`"wolf/howl 0.6"` 这类天黑了的声音更好听',
  on: '开灯那一下。屋外可以用 `"rooster/crow"`、`"chirp/robin"`',
};
const choose = (play) => {
  const keys = accepts(play);
  if (!keys.length) return ''; // 声音固定的，它自己的 guide.md 里说
  const many = play.takes[1] > 1;
  return `## 配声音

玩法自己的动作声本来就有；画里的东西该出什么声，要看着画写一张声音表，写在 JSON 的 \`sounds\` 里（能单独放一个 声音.json：\`{ "sounds": { … } }\`，和别的 JSON 一起给），或 \`--set 'sounds={…}'\`。

1. 看着画答三个问题：这是什么地方，${keys.includes('step') ? '地上是什么，谁会出声' : '主角是谁，他会出什么声'}？
2. \`codimg sounds\` 看目录，或 \`codimg sounds 马 水\` 只看有这几个字的。**名字只能照抄目录里的**；目录里没有的就不写，别拿不像的凑：没有声音比错的声音好。「环境」里的一直响着，只能写在 \`bed\`；「脚步」里的只能写在 \`step\`；别的都是响一声的。
3. 写好跑一遍，加 \`--check\` 会列出演示里第几秒响了什么。

| 名 | |
|---|---|
${keys.map((k) => `| \`${k}\` | ${ROWS[k]}${many && k === 'bed' ? '。几张画各在各的地方，就一张一份，换画时跟着换：`[["waves/sand"], ["city/street"]]`' : ''}${many && k === 'arrive' ? '；几张画一张一个：`["horse/neigh", "robot_arm"]`，没有的写 `false`' : ''} |`).join('\n')}

名字后面空一格写音量，1 是平常那么响，0.3 到 2。用户给了录音，直接写文件路径（\`"爷爷的笑声.m4a"\`，要有 ffmpeg）；目录里没有、机器上又装了 earshot，写 \`"earshot: a temple bell"\`（英文）现做，它没有这个声音时会说，那一声就不出。只嵌用到的几段，一般多 50 到 300 KB。你听不见声音：交付时说清楚配了哪几样，请用户听一遍。

`;
};

const common = (play) => `## 每个玩法都能写的

设定（JSON 里，或 \`--set 名=值\`）：\`names\` 每张画的名字，写成 \`["甲","乙"]\`，按钮上用；\`title\`；\`lang\` 固定 \`zh\` 或 \`en\`，不写就跟着看的人的浏览器走，名字、标题、\`words\` 里有中文就固定中文；\`bg\` 页面底色，不写就看画的四边：同一种颜色（白底的商品图、贴纸）就用它，画和页面连成一片，不是就取边上的颜色压暗；\`words\` 改界面文字，如 \`--set 'words={"off":"熄灯"}'\`，分语言就写 \`{"zh":{…},"en":{…}}\`；声音默认开着，\`sound: false\` 一打开是静音的${accepts(play).length ? '，\`sounds\` 声音表，见下面「配声音」' : ''}；\`size\` 画最宽、最高占窗口的几成，0.3 到 1，不写就尽量大，嵌进网页、要给它四周留出地方时用；\`ui: false\` 没有按钮、藏起鼠标、不让屏幕熄灭，双击打开就一直自己演，店里、展台的大屏用。

${choose(play)}logo、图标直接给 \`.svg\` 最好：先按长边 2000 像素画出来再描，满屏放边也是光滑的；这时 \`focus\` 之类的坐标也按 2000 的大小写。

出短片：\`--video 片.mp4 --size 1080x1920 --seconds 15\`，按演示过程录，带声音（\`sound=false\` 就没有音轨），要有 ffmpeg；旁边的 \`片-抽帧.png\` 是抽出来的十二格。没有显卡的机器（云端）录 1 秒要十几到三十秒，放后台跑。发到群里、朋友圈就给片子，手机上点开网页文件常常玩不了；\`--size\` 照画的长宽选，横的画用 1080x1080、1080x1350。
网页后面能加：\`?ui=0\` 藏掉按钮，\`?ui=play\` 只留玩的那个按钮、声音和全屏（发给来宾、挂在店里的，不用存图和录像；要扫码打开，先请用户把网页传到能访问的地方，二维码里写带 \`?ui=play\` 的网址），\`?demo\` 打开就放一遍演示，\`?freeze\` 停在原画。
放进自己的网页：\`<iframe src="成品.html?ui=0" style="width:100%;height:100%;border:0;pointer-events:none"></iframe>\`。当背景看的留着 \`pointer-events:none\`；要让人玩就去掉，但手机上手指按在它上面就滚不动页面，四周留点空。`;

export async function run(argv) {
  const { pos, opt } = parse(argv);
  const list = await plays();
  const id = pos.shift();
  if (!id) {
    console.log(USAGE);
    if (!opt.help) console.log('\n玩法\n' + list.map((p) => `  ${p.id.padEnd(9)}${p.name}：${p.line}（${p.takes[0] === p.takes[1] ? p.takes[0] : p.takes.join('–')} 张画${p.cast ? `；${p.cast}` : ''}）${p.suits ? `\n${' '.repeat(11)}适合：${p.suits}` : ''}`).join('\n'));
    return;
  }
  const play = list.find((p) => p.id === id || p.name === id);
  if (!play) die(`没有「${id}」这个玩法，现有：${list.map((p) => p.id).join('、')}`);
  if (opt.help || !pos.length) {
    console.log(read(play.id, 'guide.md').trim() + '\n\n' + common(play));
    console.log('\n`words` 里能改的：' + Object.entries(play.words?.zh || {}).map(([k, v]) => `${k}「${v}」`).join('，'));
    if (!opt.help) process.exitCode = 1;
    return;
  }
  const spec = pos.filter((f) => /\.json$/i.test(f));
  let files = pos.filter((f) => !/\.json$/i.test(f));
  const lead = files[0]; // 没写 -o 时，成品跟着它起名
  let given = {};
  for (const f of spec) {
    if (!fs.existsSync(f)) die('文件不存在：' + f);
    try {
      given = { ...given, ...JSON.parse(fs.readFileSync(f, 'utf8')) };
    } catch (e) {
      die(`${f} 不是合法的 JSON：${e.message}`);
    }
  }
  for (const s of opt.set) {
    const i = s.indexOf('=');
    if (i < 1) die('--set 的格式是 名=值');
    given[s.slice(0, i)] = value(s.slice(i + 1));
  }
  if (play.gather) ({ files, given } = play.gather({ files, given, die })); // 玩法自己认得的文件（一篇文章），由它拆成画和设定
  const t = Date.now();
  const out = opt.out || lead.replace(/\.[^.]+$/, '') + `.${play.id}.html`;
  for (const [k, f] of [['-o', out], ['--check', opt.check], ['--video', opt.video]]) if (f && pos.some((p) => sameFile(p, f))) die(`${k} ${f} 就是输入的那个文件，写下去原来的就没了，换个名字`); // prettier-ignore
  if (opt.size && !/^[1-9]\d*x[1-9]\d*$/.test(opt.size)) die(`--size 是片子的尺寸，写成 1080x1920，收到 ${opt.size}。要改画占窗口多大，写 --set size=0.5`);
  if (opt.video && !/\.(mp4|mov|m4v)$/i.test(opt.video)) die(`--video 出的是 .mp4（或 .mov），收到 ${opt.video}。要 GIF 就先出 mp4，再用 ffmpeg 转`);
  if (opt.ai && !play.split) die(`${play.name}用不上 --ai`);
  const layers = out.replace(/\.html?$/i, '') + '-图层';
  opt.split = opt.ai;
  if (opt.ai && !process.env.GEMINI_API_KEY && !process.env.GOOGLE_API_KEY) {
    if (!fs.existsSync(layers) && !beside(layers).length) die(KEYLESS);
    console.log('  没有 GEMINI_API_KEY，只用以前拆好的图层');
    opt.ai = false;
  }
  if (accepts(play).length) vet(given.sounds);
  const done = await build(play, files, given, { ...opt, layers });
  save(out, done.html);
  console.log(`✓ ${play.name} → ${out}（${KB(done.html.length)}，${((Date.now() - t) / 1000).toFixed(1)} 秒）`);
  console.log(`  底色 ${done.ground}`);
  if (opt.credit !== false) console.log('  网页' + MADE);
  /** 后面的检查图、录像没出成：说清楚哪一步，旧文件还在原处别当成新的 */
  const step = async (what, file, run) => {
    try {
      await run();
    } catch (e) {
      const slow = /超时/.test(e.message);
      throw new Error(`网页已经写好，${what}没出成：${slow ? '浏览器半天没回应，多半是机器太忙，过一会儿原样再跑一次' : e.message}${fs.existsSync(file) ? `。${file} 还是上一次的` : ''}`);
    }
  };
  if (opt.check) {
    const proof = typeof done.proof === 'function' ? await done.proof() : done.proof;
    if (proof) {
      const [name, say] = play.proof;
      const f = side(opt.check, name);
      save(f, encodePNG(proof.px, proof.w, proof.h, 3));
      console.log(`  ${name}图 ${f}：${say}`);
    }
    await step('检查图', opt.check, () => check(out, opt.check, done));
  }
  if (opt.video) await step('录像', opt.video, () => film(out, opt.video, done, opt));
  if (!opt.check) console.log('  加 --check 检查.png 看演示过程、手机上的样子和报错');
}
