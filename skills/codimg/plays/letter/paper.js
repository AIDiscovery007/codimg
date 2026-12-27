/* 文成画的纸面。文章是真的网页文字：能滚、能选、能用键盘点，手机屏幕有多细就有多清楚。
   这一段跟着文章放在网页最前头，后面十几兆的画还在路上，文章已经能读了；
   要飞的时候量出每个字在哪儿，照原样画一份给画布，画布接手的那一帧看不出换过 */
globalThis.codimgSheet = (() => {
  const root = document.getElementById('read');
  const sheet = root.firstElementChild;
  const words = [...root.querySelectorAll('.pic')].map((el) => ({ el, i: +el.dataset.i })); // 会飞的词：第几张画
  const blocks = [...sheet.children].map((el) => ({ el, t: el.tagName }));
  const make = (tag, kids = []) => {
    const e = document.createElement(tag);
    e.append(...kids);
    return e;
  };

  const cut = globalThis.Intl?.Segmenter ? new Intl.Segmenter('zh', { granularity: 'grapheme' }) : null;
  const each = (s) => (cut ? [...cut.segment(s)].map((x) => x.segment) : [...s]);
  let fonts = new Map(); // 元素 → 字体，连同字框顶到基线有多远
  let origin = null;
  const range = document.createRange();
  const face = (el) => {
    let f = fonts.get(el);
    if (f) return f;
    const st = getComputedStyle(el);
    // 基线：旁边照样放一个字，后面跟一个零高的盒子，盒子的底就在基线上
    const [twin, foot] = [el.cloneNode(false), make('span')];
    twin.style.cssText += ';position:absolute;visibility:hidden;white-space:nowrap;text-indent:0;margin:0';
    foot.style.cssText = 'display:inline-block;width:0;height:0';
    twin.append([...el.textContent.trim()][0] || '字', foot);
    el.after(twin);
    range.selectNodeContents(twin.firstChild);
    const { top, height } = range.getBoundingClientRect();
    f = {
      tall: height,
      font: `${st.fontStyle} ${st.fontWeight} ${st.fontSize} ${st.fontFamily}`,
      bold: +st.fontWeight >= 600,
      size: parseFloat(st.fontSize),
      base: foot.getBoundingClientRect().bottom - top,
      ink: st.color,
    };
    twin.remove();
    fonts.set(el, f);
    return f;
  };
  const texts = (el) => {
    const [walk, out] = [document.createTreeWalker(el, NodeFilter.SHOW_TEXT), []];
    for (let n; (n = walk.nextNode()); ) out.push(n);
    return out;
  };
  /** Safari 把每个字的框都凑成整数，左右能差出一个像素。那就照这一段的样子另排一份看不见的，一个字套一个 span，量 span */
  let rough = null;
  const exact = (el, r) => {
    if (rough === null) {
      const t = make('span', ['字字字']);
      t.style.cssText = 'position:absolute;visibility:hidden;font-size:16.4px';
      sheet.append(t);
      range.setStart(t.firstChild, 1);
      range.setEnd(t.firstChild, 2);
      rough = Math.abs(range.getBoundingClientRect().left - t.getBoundingClientRect().left - 16.4) > 0.2;
      t.remove();
    }
    if (!rough) return null;
    const twin = el.cloneNode(true);
    twin.style.cssText += `;position:absolute;visibility:hidden;left:0;top:0;margin:0;box-sizing:border-box;width:${r.width}px`;
    const kids = texts(twin).map((n) => {
      const list = each(n.data).map((c) => make('span', [c]));
      n.replaceWith(...list);
      return list;
    });
    el.after(twin);
    const o = twin.getBoundingClientRect();
    const at = kids.map((l) => l.map((k) => (({ left, top, width, height }) => ({ left: left - o.left + r.left, top: top - o.top + r.top, width, height }))(k.getBoundingClientRect())));
    twin.remove();
    return at;
  };
  /** 一段里每个字的位置：css 像素，从文章顶上算 */
  const look = (b) => {
    if (b.g) return b;
    const [ox, oy] = origin;
    const r = b.el.getBoundingClientRect();
    const up = root.scrollTop;
    Object.assign(b, { g: [], x: r.left - ox, y: r.top - oy + up, w: r.width, h: r.height });
    const fine = exact(b.el, r);
    let row = -1;
    let seen = -1e9;
    for (const [n, node] of texts(b.el).entries()) {
      const from = node.parentElement;
      const f = face(from);
      const word = words.findIndex((w) => w.el === from);
      let at = 0;
      for (const [i, c] of each(node.data).entries()) {
        range.setStart(node, at);
        range.setEnd(node, (at += c.length));
        if (!c.trim()) continue;
        const rs = range.getClientRects();
        let q = rs[rs.length - 1];
        if (!q?.width) continue;
        const better = fine?.[n][i];
        if (better && Math.abs(better.top - q.top) < 3 && Math.abs(better.left - q.left) < 3) q = better; // 折行折得不一样的不算
        const y = q.top - oy + up;
        if (Math.abs(y - seen) > f.size * 0.5) row++;
        seen = y;
        b.g.push({ c, f, x: q.left - ox, y, w: q.width, h: q.height, row, word });
      }
    }
    return b;
  };
  /** 和 y0..y1 沾边的段落 */
  const near = (y0, y1) => {
    origin ||= (({ left, top }) => [left, top])(root.getBoundingClientRect());
    const top = root.scrollTop - origin[1];
    return blocks.filter((b) => {
      if (b.g) return b.y < y1 && b.y + b.h > y0;
      const r = b.el.getBoundingClientRect();
      return r.top + top < y1 && r.bottom + top > y0 && look(b);
    });
  };

  /** 屏幕上头让出多少：手机 App 里打开时，顶栏盖在网页上 */
  const safe = () => parseFloat(getComputedStyle(root).scrollPaddingTop) || 0;
  /** 行高、段距都取整数像素，每一行都从整数像素开始：浏览器给文字对齐像素时有它自己的取整办法，不留零头两边才画得一样 */
  const tidy = () => {
    const px = parseFloat(getComputedStyle(root).fontSize);
    const set = (k, v) => root.style.setProperty(k, Math.round(v) + 'px');
    // 一行正好放得下整数个字，右边才齐。样式里多给 0.1 像素：带链接的那行，Chrome 会差一丝放不下最后一个字
    const wide = Math.floor(Math.min(innerWidth - Math.max(40, innerWidth * 0.1), px * 35) / px) * px;
    set('--wide', wide);
    set('--left', (innerWidth - wide) / 2);
    set('--top', safe() + Math.max(72, innerHeight * 0.15));
    set('--end', innerHeight * 0.52);
    set('--gap', px * 1.15);
    const done = new Set();
    for (const { el, t } of blocks) {
      if (t === 'HR' || done.has(t)) continue;
      done.add(t);
      const f = face(el);
      const k = { H1: 1.5, H2: 1.6 }[t] || (px > 18 ? 2 : 1.95);
      const h = Math.round(f.size * k);
      set('--' + t.toLowerCase(), h + ((h - Math.round(f.tall)) & 1));
    }
    fonts = new Map();
  };

  const page = {
    root,
    sheet,
    words,
    blocks,
    safe,
    /** 版面变了：量过的都不算了，行高重新定 */
    reflow() {
      fonts = new Map();
      origin = null;
      for (const b of blocks) b.g = null;
      tidy();
    },
    /** y0..y1 里的字，一行挨一行 */
    glyphs: (y0, y1) => near(y0, y1).flatMap((b) => b.g.filter((g) => g.y < y1 && g.y + g.h > y0).map((g) => ((g.line = blocks.indexOf(b) * 1000 + g.row), g))),
    /** 不是字的：词下面那一抹颜色、引文旁边的竖线、分隔线。{ x, y, w, h, word 或 ink } */
    marks(y0, y1) {
      const [ox, oy] = (near(y0, y1), origin);
      const up = root.scrollTop - oy;
      const out = [];
      for (const [k, { el }] of words.entries()) {
        const tall = parseFloat(getComputedStyle(el).backgroundSize.split(' ')[1]) / 100;
        for (const r of el.getClientRects()) {
          const h = r.height * tall;
          const y = r.top + up + (r.height - h) * 0.84;
          if (y < y1 && y + h > y0) out.push({ x: r.left - ox, y, w: r.width, h, word: k, full: [r.top + up + r.height * 0.06, r.height * 0.9] });
        }
      }
      for (const b of near(y0, y1)) if (b.t === 'BLOCKQUOTE') out.push({ x: b.x, y: b.y, w: 2, h: b.h, ink: 0.28 });
        else if (b.t === 'HR') out.push({ x: b.x, y: b.y, w: b.w, h: b.h, ink: 0.28 }); // prettier-ignore
      return out;
    },
    /** 把 y0 往下 h 高的一条字画到 ctx 上，左上角是 (x0, y0)。only：只画这几个字 */
    print(ctx, x0, y0, h, dpr, only) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, -x0 * dpr, -y0 * dpr);
      ctx.fontKerning = 'none';
      ctx.textBaseline = 'alphabetic';
      for (const { g } of only ? [{ g: only }] : near(y0, y0 + h))
        for (const { c, f, x, y, h: tall } of g) {
          if (y > y0 + h || y + tall < y0) continue;
          ctx.font = f.font;
          ctx.fillStyle = f.ink;
          ctx.fillText(c, x, y + f.base);
        }
    },
  };
  // 字体嵌在网页里，解开只要一眨眼；行高定好再露面，后面就不会挪动
  page.ready = Promise.race([Promise.all([400, 700].map((w) => document.fonts.load(w + ' 20px codimg-text', root.textContent))), new Promise((r) => setTimeout(r, 1500))])
    .catch(() => {})
    .then(() => {
      page.reflow();
      root.classList.add('on');
    });
  return page;
})();
