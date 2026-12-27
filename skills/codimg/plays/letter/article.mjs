// 读一篇文章：Markdown 里最常用的那几样。[词](图片) 是会飞的词，[词](网址) 是普通链接
import path from 'node:path';

const PIC = /\.(png|jpe?g|webp|heic|heif|avif|gif|bmp|tiff?|svg|html?)$/i;
const HAN = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/;
const wide = (s) => [...s].reduce((n, c) => n + (c < '\u2e80' ? 0.5 : 1), 0); // 大约几个汉字宽

/** 一段里的字 → [文字, { w: 词, i: 第几张画 }, { w: 词, url }, { b: 粗体 }]。pic(路径, 词) 登记一张画，返回它排第几 */
function inline(text, pic, die, fix) {
  const out = [];
  const say = (t, s = fix(t)) => s && (typeof out.at(-1) === 'string' ? (out[out.length - 1] += s) : out.push(s));
  const re = /\\([\\`*_{}[\]()#+\-.!>~])|!?\[([^\]]*)\]\(\s*(<[^>]*>|(?:[^()]|\([^()]*\))*?)(?:\s+["'][^"']*["'])?\s*\)|\*\*(.+?)\*\*|__(.+?)__|`([^`]+)`/g;
  let from = 0;
  for (const m of text.matchAll(re)) {
    say(text.slice(from, m.index));
    from = m.index + m[0].length;
    const [all, esc, word, raw, b1, b2, code] = m;
    if (esc) say(esc);
    else if (word !== undefined) {
      const to = raw.replace(/^<|>$/g, '').trim();
      const w = fix(word.replace(/\*\*|__|`/g, '').trim());
      if (!to) die(`文章里的「${all}」没写图片，括号里写上图片的路径`);
      if (/^(https?:|mailto:|tel:)/i.test(to) && !(PIC.test(to.split(/[?#]/)[0]) && !/\.html?$/i.test(to.split(/[?#]/)[0]))) {
        if (w) out.push({ w, url: to });
        continue;
      }
      if (/^https?:/i.test(to)) die(`「${all}」是网上的图片，先存到本地，括号里写本地的路径`);
      if (!w) die(`「${all}」没写词：方括号里写上读者要点的那个词，比如 [狮子](${to})`);
      out.push({ w, i: pic(to, w) });
    } else if (b1 || b2) out.push({ b: fix(b1 || b2) });
    else say(code);
  }
  say(text.slice(from));
  return out;
}
const plain = (s) => s.map((x) => (typeof x === 'string' ? x : x.w || x.b)).join('');

/** 整篇 → { title, blocks: [{ t, s }], pics: [路径], names: [第一次点它的那个词] }。t：h1 h2 p quote sign hr */
export function article(md, dir, die) {
  const pics = [];
  const names = [];
  const fix = HAN.test(md) ? (s) => s.replace(/([A-Za-z])’(?=[A-Za-z])/g, "$1'") : (s) => s; // 中文字体里的 ’ 有一个汉字宽，夹在英文词里的换成直的
  const pic = (to, w) => {
    let file = to.replace(/^file:\/\//, '');
    try {
      file = decodeURI(file);
    } catch {}
    file = path.resolve(dir, file);
    const i = pics.indexOf(file);
    if (i >= 0) return i;
    names.push(w);
    return pics.push(file) - 1;
  };
  const rows = md.replace(/^\ufeff/, '').replace(/^---\n[\s\S]*?\n---\n/, '').replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/);
  const blocks = [];
  let open = null; // 还没写完的一段：英文一段常常折成好几行，中文一行就是一段
  const shut = () => {
    if (open) blocks.push({ t: open.t, s: inline(open.text, pic, die, fix) });
    open = null;
  };
  for (const row of rows) {
    const text = row.trim();
    const head = text.match(/^(#{1,6})\s+(.*?)\s*#*$/);
    if (!text) shut();
    else if (head) shut(), blocks.push({ t: head[1].length === 1 ? 'h1' : 'h2', s: inline(head[2], pic, die, fix) });
    else if (/^([-*_])(\s*\1){2,}$/.test(text)) shut(), blocks.push({ t: 'hr', s: [] });
    else {
      const [, mark, rest] = text.match(/^(>\s?|——|--\s|[-*+]\s+(?=\S))?(.*)$/);
      const t = !mark ? 'p' : mark[0] === '>' ? 'quote' : /^(——|--)/.test(mark) ? 'sign' : 'p';
      const line = t === 'sign' ? '——' + rest : t === 'p' && mark ? '· ' + rest : rest;
      if (open && open.t === t && !mark && !HAN.test(open.text.slice(-1)) && !HAN.test(line[0])) open.text += ' ' + line;
      else if (open && t === 'quote' && open.t === 'quote' && !HAN.test(open.text.slice(-1)) && !HAN.test(line[0])) open.text += ' ' + line;
      else {
        shut();
        open = { t, text: line };
      }
    }
  }
  shut();
  // 是不是一封信：开头是「亲爱的小满：」这样顶格的一句。信的正文缩进两格，落款靠右
  const body = blocks.filter((b) => b.t === 'p');
  const letter = body.length > 1 && /[:：]$|^dear\b.*,$/i.test(plain(body[0].s)) && wide(plain(body[0].s)) <= 16;
  if (letter) {
    body[0].t = 'hello';
    for (let i = blocks.length - 1, n = 0; i > 0 && n < 2 && blocks[i].t === 'p'; i--, n++) {
      const s = plain(blocks[i].s);
      if (wide(s) > 16 || /[。！？；.!?;]$/.test(s)) break;
      blocks[i].t = 'sign';
    }
  }
  const title = blocks.find((b) => b.t === 'h1');
  return { title: title && plain(title.s), blocks, pics, names, letter };
}
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const TAG = { h1: 'h1', h2: 'h2', quote: 'blockquote' };
/** 文章 → 网页。会飞的词是 a.pic，data-i 是第几张画，--c 是词底下那一抹颜色 */
export const html = ({ blocks, letter }, hues) =>
  `<article${letter ? ' class="mail"' : ''}>\n${blocks
    .map(({ t, s }) => {
      if (t === 'hr') return '<hr>';
      const kids = s.map((x) => (typeof x === 'string' ? esc(x) : x.b ? `<b>${esc(x.b)}</b>` : x.url ? `<a class="out" href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.w)}</a>` : `<a class="pic" role="button" tabindex="0" data-i="${x.i}" style="--c:${hues[x.i]}">${esc(x.w)}</a>`));
      return TAG[t] ? `<${TAG[t]}>${kids.join('')}</${TAG[t]}>` : `<p${t === 'p' ? '' : ` class="${t}"`}>${kids.join('')}</p>`;
    })
    .join('\n')}\n</article>`;
/** 全篇用到的字，去重、排好序：向字体网站要子集时只给这个，看不出写了什么 */
export const letters = (blocks) => [...new Set(blocks.map((b) => plain(b.s)).join(''))].filter((c) => c > ' ').sort().join('');
export const textOf = plain;
