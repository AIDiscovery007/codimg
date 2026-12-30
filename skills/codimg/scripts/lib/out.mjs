// 输出：单文件 HTML、SVG；以及从 HTML 里取回矢量数据
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { player, unpack } from './render.mjs';
import { cleanSVG } from './clean.mjs';
const asset = (n) => fs.readFileSync(new URL('../../assets/' + n, import.meta.url), 'utf8');
/** 几份代码 Node 和网页都要用：Node 直接 import，写进网页时去掉末尾那行 export */
export const inline = (code) => code.replace(/^export \{[^}]*\};\n?/m, '');
/** 播放器代码：画里没有颗粒，就不带生成颗粒的那一段 */
export const playerFor = (data) => {
  const code = inline(asset('player.mjs'));
  return unpack(data).grain ? code : code.replace(/\/\* >>> [\s\S]*?\/\* <<< \*\/\n/, '');
};
/** 往矢量数据的开头添几样：颗粒的参数 grain；缩小了再描的，原来多大 from。网页、大图、模块、动态版都从这里读 */
export function jot(data, more) {
  const raw = zlib.inflateRawSync(Buffer.from(data, 'base64'));
  const end = 4 + raw.readUInt32LE(0);
  const head = Buffer.from(JSON.stringify({ ...JSON.parse(raw.subarray(4, end)), ...more }));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(head.length);
  return zlib.deflateRawSync(Buffer.concat([size, head, raw.subarray(end)]), { level: 9 }).toString('base64');
}
/** 两个路径是不是同一个文件：输出要是写在输入上，原图就没了。照磁盘上的文件认，大小写不同、链接也逃不掉 */
export const sameFile = (a, b) => {
  try {
    const [p, q] = [fs.statSync(a), fs.statSync(b)];
    return p.dev === q.dev && p.ino === q.ino;
  } catch {
    return path.resolve(a) === path.resolve(b);
  }
};
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// 写进网页和模块的东西都先过一遍，免得标题、层名、底色里夹着的字符跑出自己的位置，变成会执行的代码
/** 写进 JS 代码里的值 */
export const js = (v) => JSON.stringify(v).replace(/[<\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
/** 画面数据：只能是 base64。每 4000 字换一行 */
const lump = (t) => {
  if (/[^\w+/=\s-]/.test(t)) throw new Error('画面数据坏了：里面有不该有的字符');
  return t.replace(/(.{4000})/g, '$1\n');
};
/** 底色：任何 CSS 颜色写法都行，别的不行 */
const paint = (c) => {
  if (!/^(#[\da-f]{3,8}|[a-z]+|[a-z]+\([\w\s.,%/+-]*\))$/i.test(String(c).trim())) throw new Error(`底色要写成 CSS 颜色，例如 '#14161a'，收到「${c}」`);
  return String(c).trim();
};
/** 角落的 codimg 文字 logo，点开是官网：只在单独打开的网页上，?ui=0 嵌进别处、大图、录像、模块里都没有；不要就是 credit: false。
    和官网页头是同一个，六个字母是六扇小窗，窗里的画描成了矢量；浅底、深底各一份（assets/logo-*.svg），深底那份提亮过。指着它，字母往右撑开。
    照底色挑一份；玩法的网页会变暗变亮（天黑、关灯），写 both 两份都带着，跟着 kit.tone 换 */
export const made = (bg, credit = true, both = false) => {
  if (credit === false) return '';
  const light = /^#[\da-f]{6}/i.test(bg) && [0.3, 0.6, 0.1].reduce((s, k, i) => s + k * parseInt(bg.slice(1 + i * 2, 3 + i * 2), 16), 0) > 150;
  const logo = (kind) => asset(`logo-${kind}.svg`).trim().replace('<svg', `<svg class="${kind}"`);
  // 两份的字母一样，轮廓写一遍就够
  const logos = both ? logo('dark') + logo('light').replace(/<clipPath.*?<\/clipPath>/g, '') : logo(light ? 'light' : 'dark');
  const glow = (kind, c) => `#made .${kind}{filter:drop-shadow(0 0 1px rgba(${c},.5)) drop-shadow(0 0 4px rgba(${c},.35))}`;
  const swap = both ? '#made svg{transition:opacity .4s}#made .light{position:absolute;left:6px;top:6px;opacity:0}.light #made .dark{opacity:0}.light #made .light{opacity:1}' : '';
  return `<style>#made{position:fixed;right:max(10px,env(safe-area-inset-right));bottom:max(10px,env(safe-area-inset-bottom));padding:6px;opacity:.9;transition:opacity .15s;-webkit-tap-highlight-color:transparent}#made svg{display:block;width:62px;overflow:visible}${glow('dark', '0,0,0')}${glow('light', '255,255,255')}${swap}#made:hover,#made:focus-visible{opacity:1}@media (hover:hover) and (prefers-reduced-motion:no-preference){#made g{transition:transform .5s cubic-bezier(.32,.72,0,1)}#made:hover g{transform:translateX(calc(var(--n)*2px))}}@media (max-width:700px){#made{bottom:auto;top:max(8px,env(safe-area-inset-top))}}</style>
    <a id="made" href="https://codimg.dev" target="_blank" rel="noopener" aria-label="made with codimg">${logos}</a>
    <script>${both && light ? "document.body.classList.add('light');" : ''}if (/[?&]ui=0/.test(location.search)) document.getElementById('made').remove()</script>`;
};
/** 做完网页说的那一句 */
export const MADE = '角落有一个小小的 codimg 文字 logo，点开是 codimg.dev；交付时说一声，不要就加 --no-credit 再跑一次';
export const toHTML = (data, { title = 'codimg', bg = '#14161a', credit } = {}) => {
  const v = { title: esc(title), bg: paint(bg), data: lump(data), player: playerFor(data), made: made(bg, credit) };
  return asset('viewer.html').replace(/\{\{(\w+)\}\}/g, (_, k) => v[k]);
};
/** 分层动态版页面 */
export const toScene = (data, layerBytes, spec, { title = 'codimg', bg = '#14161a', credit } = {}) => {
  const v = {
    made: made(bg, credit),
    title: esc(title),
    bg: paint(bg),
    data: lump(data),
    layers: lump(layerBytes),
    spec: js(spec),
    player: playerFor(data),
    scene: asset('scene.js'),
  };
  return asset('scene.html').replace(/\{\{(\w+)\}\}/g, (_, k) => v[k]);
};
/** ES 模块：嵌进现有网页 / React / Vue / Three.js 用。layerBytes 有值时可按层取画面，再有 spec 就能放分层动态版 */
export function toModule(data, { title = 'codimg', layerBytes = '', names = [], spec } = {}) {
  const { w, h } = unpack(data);
  return `// ${title.replace(/[\r\n\u2028\u2029<]+/g, ' ')} —— codimg 生成：矢量数据 + 光栅器，不含位图，无依赖
// 嵌进网页：import { mount } from './art.js'; await mount(document.querySelector('#hero'));
// 当贴图用：import { toCanvas } from './art.js'; new THREE.CanvasTexture(await toCanvas(2))${layerBytes ? '；第二个参数是层号，空白处透明' : ''}${
    spec
      ? `
// 放分层动态版：import { mountScene } from './art.js'; await mountScene(document.querySelector('#hero'))，容器要有宽高`
      : ''
  }
${playerFor(data)}${spec ? asset('scene.js') : ''}
const DATA = \`
${lump(data)}
\`.trim();
const LAYERS = \`${lump(layerBytes)}\`;
let opened;
const open = () => (opened ||= (async () => codimgPool(DATA, LAYERS ? await codimgInflate(LAYERS) : undefined))());
export const size = { w: ${w}, h: ${h} };
export const layers = ${js(names)};
/** 画到一张新画布：scale 是原图的倍数，layer 省略 = 整张 */
export async function toCanvas(scale = 1, layer) {
  const { art, raster } = await open();
  const cv = document.createElement('canvas');
  cv.width = Math.round(art.w * scale);
  cv.height = Math.round(art.h * scale);
  const g = cv.getContext('2d');
  await raster(scale, 0, 0, cv.width, cv.height, (d, y) => g.putImageData(d, 0, y), layer);
  return cv;
}
/** 放进容器：宽度自适应，高清屏自动加倍 */
export async function mount(el, { alt = ${js(title)}${unpack(data).grain ? ', grain = true' : ''} } = {}) {
${unpack(data).grain ? '  if (!grain) (await open()).art.grain = null; // 颗粒是按公式现算的，不想要就传 grain: false\n' : ''}  const cv = document.createElement('canvas');
  cv.setAttribute('role', 'img');
  cv.setAttribute('aria-label', alt);
  cv.style.cssText = 'display:block;width:100%;aspect-ratio:${w}/${h}';
  cv.width = 0;
  el.append(cv);
  let seq = 0;
  const redraw = async () => {
    const W = Math.round(cv.clientWidth * Math.min(3, devicePixelRatio || 1));
    if (!W || W === cv.width) return;
    const id = ++seq;
    const next = await toCanvas(W / size.w);
    if (id !== seq) return;
    cv.width = next.width;
    cv.height = next.height;
    cv.getContext('2d').drawImage(next, 0, 0);
  };
  globalThis.codimgBusy = (globalThis.codimgBusy || 0) + 1; // 截图工具看它归零才截
  try {
    await redraw();
  } finally {
    globalThis.codimgBusy--;
  }
  const watch = new ResizeObserver(redraw);
  watch.observe(cv);
  return { canvas: cv, redraw, remove() { watch.disconnect(); cv.remove() } };
}
${
  spec
    ? `/** 分层动态版：视差、飘动、光影。options 可以写 { still, lights, grain, alt } */
export async function mountScene(el, options = {}) {
  globalThis.codimgBusy = (globalThis.codimgBusy || 0) + 1;
  try {
    return await codimgScene(el, { art: DATA, layers: LAYERS, spec: ${js(spec)}, alt: ${js(title)}, ...options });
  } finally {
    globalThis.codimgBusy--;
  }
}
`
    : ''
}`;
}
/** 把画直接写进一个已有的网页，仍是单文件、双击能开。同一个容器再写一次就是替换 */
export function embed(page, data, at, more) {
  const code = toModule(data, more)
    .replace(/^\/\/ (嵌进网页|当贴图用|放分层动态版).*\n/gm, '')
    .replace(/^export /gm, '')
    .replace(/<\/script/gi, '<\\/script');
  const head = `<script type="module" data-codimg="${at.replace(/"/g, '&quot;')}">`;
  const block = `${head}\n${code}${more?.spec ? 'mountScene' : 'mount'}(document.querySelector(${js(at)}));\n</script>`;
  const old = page.indexOf(head);
  if (old >= 0) return page.slice(0, old) + block + page.slice(page.indexOf('</script>', old) + 9);
  const end = page.lastIndexOf('</body>');
  return end < 0 ? `${page.trimEnd()}\n${block}\n` : `${page.slice(0, end)}${block}\n${page.slice(end)}`;
}
export const fromHTML = (html) => {
  const m = html.match(/<script id="codimg-art"[^>]*>([\s\S]*?)<\/script>/);
  return m ? m[1].replace(/\s+/g, '') : null;
};
export const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
/** SVG：整数坐标 + 相对命令。先整体描一层同色粗边当底，再叠一层纯填色：接缝不露底，细线也不会变粗。适合拿去 Figma / Illustrator 继续改 */
export function toSVG(data, { title = 'codimg', seam = 0.7 } = {}) {
  const art = unpack(data);
  if (art.regions.length <= 400 && art.meta.prec > 1) return cleanSVG(art, title);
  const P = art.meta.prec,
    defs = [],
    body = [],
    translucent = art.regions.some((s) => s.a < 1);
  let gid = 0;
  for (const s of art.regions) {
    let d = '',
      px = 0,
      py = 0;
    const q = (v) => Math.round(v * P * 2) / 2,
      n = (v) => (v < 0 ? '' : ' ') + (Number.isInteger(v) ? v : String(v).replace(/^(-?)0\./, '$1.')),
      g = {
        moveTo(x, y) {
          x = q(x);
          y = q(y);
          d += (d ? 'z' : '') + 'M' + x + n(y);
          px = x;
          py = y;
        },
        lineTo(x, y) {
          x = q(x);
          y = q(y);
          if (x === px && y === py) return;
          d += x === px ? 'v' + (y - py) : y === py ? 'h' + (x - px) : 'l' + (x - px) + n(y - py);
          px = x;
          py = y;
        },
        quadraticCurveTo(a, b, x, y) {
          a = q(a);
          b = q(b);
          x = q(x);
          y = q(y);
          d += 'q' + (a - px) + n(b - py) + n(x - px) + n(y - py);
          px = x;
          py = y;
        },
      };
    for (const l of s.loops) player.codimgPath(g, l);
    d += 'z';
    let f = hex(s.c);
    if (s.c1) {
      const id = 'g' + (gid++).toString(36);
      defs.push(
        `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${q(s.axis[0])}" y1="${q(s.axis[1])}" x2="${q(s.axis[2])}" y2="${q(s.axis[3])}"><stop stop-color="${f}"/><stop offset="1" stop-color="${hex(s.c1)}"/></linearGradient>`,
      );
      f = `url(#${id})`;
    }
    body.push(`<path fill="${f}" stroke="${f}"${s.a < 1 ? ` opacity="${s.a.toFixed(3)}"` : ''} d="${d}"/>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${art.w * P} ${art.h * P}" width="${art.w}" height="${art.h}" fill-rule="evenodd" stroke-linejoin="round"><title>${esc(title)}</title><defs>${defs.join('')}<g id="art">\n${body.join('\n')}\n</g></defs>${translucent || P === 1 ? '' : `<use href="#art" stroke-width="${seam * P}"/>`}<use href="#art" stroke-width="0"${P === 1 ? ' shape-rendering="crispEdges"' : ''}/></svg>\n`;
}
