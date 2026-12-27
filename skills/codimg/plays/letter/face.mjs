// 字体：iPhone 没有自带宋体、楷体，所以把文章用到的那几百个字的字形嵌进网页。
// 字形取自开源的字体（OFL，允许嵌入），只要用到的字，几十到一两百 KB
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { subset } from './subset.mjs';

/** 常用的几种起了短名字；别的直接写 Google Fonts 上的名字 */
export const FACES = {
  宋: ['Noto Serif SC', [400, 700], 'serif'],
  楷: ['LXGW WenKai', [400, 700], 'kai'],
  黑: ['Noto Sans SC', [400, 700], 'sans'],
  手写: ['Zhi Mang Xing', [400], 'kai'],
};
export const STACK = {
  serif: '"Songti SC","Noto Serif CJK SC","Source Han Serif SC","Noto Serif SC","SimSun",Georgia,serif',
  kai: '"Kaiti SC","STKaiti","KaiTi","LXGW WenKai","Songti SC",serif',
  sans: 'system-ui,-apple-system,"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif',
};
// 楷体在 Google Fonts 上只有繁体版：「没」写成「沒」，逗号句号点在正中。从它自己的仓库拿简体的整套，自己抽字；一套 14 MB，留着下次用
const WHOLE = {
  'LXGW WenKai': (weight) => ['https://cdn.jsdelivr.net/gh/lxgw/LxgwWenKai-Lite@v1.520', 'https://raw.githubusercontent.com/lxgw/LxgwWenKai-Lite/v1.520'].map((from) => `${from}/fonts/TTF/LXGWWenKaiLite-${weight === 700 ? 'Medium' : 'Regular'}.ttf`),
};
const LATIN = { 'Noto Serif SC': 'Source Serif 4', 'Noto Sans SC': 'Source Sans 3' }; // 中文字体里的英文引号有一个汉字宽；全是英文就用它的西文原版
const MOST = 400; // 一次最多要这么多个字：再多，它不报错，只回十来个
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'; // 不像浏览器的，它给的是又大又老的格式

/** 先用 curl：它认系统的代理。没有 curl 再用自带的 fetch */
async function get(url, seconds = 25) {
  try {
    return execFileSync('curl', ['-fsSL', '-m', String(seconds), '-A', UA, url], { maxBuffer: 3e7, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (e) {
    if (e.status === 22) throw new Error('没有这个字体'); // 连上了，回的是出错页
    if (e.code !== 'ENOENT' && e.status !== undefined && e.status !== 0) {
      const r = await fetch(url, { headers: { 'user-agent': UA } }).catch(() => null);
      if (r?.ok) return Buffer.from(await r.arrayBuffer());
      throw new Error('连不上');
    }
    const r = await fetch(url, { headers: { 'user-agent': UA } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return Buffer.from(await r.arrayBuffer());
  }
}

/** 整套字库：下过一次就从本地拿 */
async function whole(urls) {
  const file = path.join(os.tmpdir(), 'codimg-play', path.basename(urls[0]));
  if (fs.existsSync(file)) return fs.readFileSync(file);
  let data, why;
  for (const url of urls) {
    data = await get(url, 180).catch((e) => ((why = e), null));
    if (data) break;
  }
  if (!data) throw why;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.' + process.pid, data);
    fs.renameSync(file + '.' + process.pid, file);
  } catch {} // 存不下就算了，下次再下
  return data;
}

/** 这些字的 unicode-range，挨着的并成一段。空格跟着第一份走 */
function range(text, first) {
  const all = [...new Set([...(first ? ' ' : ''), ...text].map((c) => c.codePointAt(0)))].sort((a, b) => a - b);
  const out = [];
  for (const c of all) c === out.at(-1)?.[1] + 1 ? (out.at(-1)[1] = c) : out.push([c, c]);
  return out.map(([a, b]) => 'U+' + a.toString(16) + (b > a ? '-' + b.toString(16) : '')).join(',');
}

/** want：宋、楷、黑、手写、Google Fonts 的名字，或字体文件。body、head：正文和标题各用到哪些字
 *  返回 { name, stack, faces: [{ weight, data, range? }] }；取不到就没有 faces，网页用看的人机器上的字体 */
export async function face(want, { body, head }, { cache, note, die }) {
  if (/\.(ttf|otf|woff2?)$/i.test(want)) {
    if (!fs.existsSync(want)) die(`font 写的字体文件不存在：${want}`);
    let data = fs.readFileSync(want);
    if (/\.ttf$/i.test(want))
      try {
        data = subset(data, body);
      } catch {} // 不是平常的 ttf，整个嵌进去
    if (data.length > 3e6) die(`${path.basename(want)} 有 ${(data.length / 1e6).toFixed(1)} MB，整个嵌进网页太大。先抽出用到的字：pyftsubset "${want}" --text-file=文章.md --flavor=woff2 --output-file=小.woff2（pip install fonttools brotli），再写 font=小.woff2`);
    return { name: path.basename(want), stack: STACK.serif, faces: [{ weight: 400, data }] };
  }
  if (!FACES[want] && /[\\/.]/.test(want)) die(`font 写的像是个文件：${want}。字体文件只认 .ttf .otf .woff .woff2`);
  const [main, weights, kind] = FACES[want] || [want, [400], 'serif'];
  const name = /[\u1100-\u11ff\u2e80-\ud7ff\uf900-\uffef]/.test(body) ? main : LATIN[main] || main; // 有没有中日韩的字
  const faces = [];
  try {
    for (const weight of weights) {
      const text = [...(weight === 400 ? body : head)];
      if (WHOLE[name]) {
        if (text.length) faces.push({ weight, data: subset(await whole(WHOLE[name](weight)), text.join('')) });
        continue;
      }
      const parts = [];
      for (let i = 0; i < text.length; i += MOST) parts.push(text.slice(i, i + MOST).join(''));
      for (const [i, some] of parts.entries()) {
        const data = await cache(['字体', name, weight, some], async () => {
          const url = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(name).replace(/%20/g, '+')}:wght@${weight}&text=${encodeURIComponent(some)}`;
          const css = (await get(url)).toString();
          const [, file] = css.match(/url\((https:\/\/fonts\.gstatic\.com[^)]+)\)/) || [];
          if (!file) throw new Error('没有这个字体');
          return get(file);
        });
        faces.push({ weight, data, ...(parts.length > 1 ? { range: range(some, !i) } : {}) });
      }
    }
    note(`字体：${name}，嵌了 ${[...new Set(body + head)].length} 个字，${Math.round(faces.reduce((n, f) => n + f.data.length, 0) / 1e3)} KB`);
  } catch (e) {
    if (!FACES[want] && e.message === '没有这个字体') die(`font 里的「${want}」在 Google Fonts 上没找到。能写：${Object.keys(FACES).join('、')}、Google Fonts 上的英文名（如 "ZCOOL XiaoWei"），或字体文件的路径`);
    note(`字体没取到（${e.message}）：要联网取。先用看的人机器上自带的字体，iPhone 上会是黑体；联网后原样再跑一次就好`);
    return { name, stack: STACK[kind], faces: [] };
  }
  return { name, stack: STACK[kind], faces };
}
