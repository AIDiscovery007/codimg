// 雪落在哪些面上：地面、屋坡、车盖是大片的平面，伞、帽子、肩膀从雪线往下铺一段；有东西挡在头顶的地方不积
import { shrink } from './ledge.mjs';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** 这条雪线信得过几成。若有若无的，底下不铺雪 */
const trust = (r) => smooth(0.2, 0.45, r.sure);
/** 小范围平均，r 是半径（格） */
function blur(a, w, h, r) {
  const run = (src, n, m, step, line) => {
    const out = new Float32Array(src.length);
    for (let j = 0; j < m; j++) {
      let [s, t] = [0, 0];
      for (let i = -r; i < n; i++) {
        if (i + r < n) (s += src[j * line + (i + r) * step]), t++;
        if (i - r - 1 >= 0) (s -= src[j * line + (i - r - 1) * step]), t--;
        if (i >= 0) out[j * line + i * step] = s / t;
      }
    }
    return out;
  };
  return run(run(a, w, h, 1, w), h, w, w, 1);
}

/** land 每一格站不站得住雪，0..1；ground 是不是地面；floor 是地面的那个函数（见 plains）。顺手去掉平铺在地上的线，再算出每条线头顶露不露天，写进 open */
export function cover(rims, M, im) {
  const { w, h, near, up } = M;
  const [aw, ah] = [im.w, im.h].map((v) => v / Math.max(im.w, im.h));
  const cell = 1 / Math.max(w, h);
  const at = (x, y) => near[clamp(Math.floor((y / ah) * h), 0, h - 1) * w + clamp(Math.floor((x / aw) * w), 0, w - 1)];
  // 头顶同样远近的地方有伞、有屋檐，底下就积不起雪：往上看先变远，再猛地近回来。风会吹斜，所以往几个方向各看一眼。
  // 轮廓边上的远近是糊的，从远到近什么数都有，碰巧和这里一样近的不算：再往上几格还是这么近，才真有东西挡着
  const solid = (X, Y, e) => [2, 4].every((k) => Math.abs(at(X, Y - k * cell) / e - 1) < 0.07);
  /** 挡着的东西是不是够宽：雪斜着飘，宽得比离地还多才挡得住地上的雪。人是竖着的，衣摆底下照样积；桌子、屋檐、车是横着的。它后面露出来的地不算它的宽 */
  const wideEnough = (X, Y, e, d, high) => {
    const run = (x, y, dx, dy, near) => {
      let n = 0;
      for (; x > 0 && x < aw && y > 0 && Math.abs(at(x, y) / e - 1) < near && flat(x, y) !== 1; x += dx, y += dy) n += cell;
      return n;
    };
    return run(X, Y, -cell, 0, 0.16) + run(X, Y, cell, 0, 0.16) > Math.max(0.4 * d, 1.1 * high, 1.2 * run(X, Y, 0, -cell, 0.07));
  };
  let above = 0; // 刚才那一眼看到的，隔着几格
  const shut = (x, y, d, floor) => {
    const tight = floor ? 0.4 : 1; // 大片的平面往前后铺得远，要卡得紧些
    let n = 0;
    above = 1e4;
    for (const lean of [-0.2, -0.07, 0.07, 0.2]) {
      let low = d; // 一路看到的最远的
      for (let k = 3; k < 600; k++) {
        const [X, Y] = [x + lean * k * cell, y - k * cell];
        if (Y < 0 || X < 0 || X > aw) break;
        const e = at(X, Y);
        low = Math.min(low, e);
        if (low < d * 0.9 && e > low * 1.1 && e > d * (1 - 0.17 * tight) && e < d * (1 + 0.2 * tight) && solid(X, Y, e)) {
          if (floor && !wideEnough(X, Y, e, d, k * cell)) continue;
          n++;
          above = Math.min(above, k);
          break;
        }
      }
    }
    return n / 4;
  };
  const wide = blur(up, w, h, 4);
  const swing = blur(up.map((v, i) => Math.abs(v - wide[i])), w, h, 4);
  // 每一竖条里雪线在什么高度、有多准，用来认「这片斜面的上沿就是一条雪线」
  const crest = Array.from({ length: 65 }, () => []);
  for (const r of rims) r.y.forEach((y, j) => crest[clamp(Math.floor(((r.x + j * r.step) / aw) * 64), 0, 64)].push([y / ah, trust(r)]));
  // 平地、桌面、大屋顶：远近在一整片上顺着变。墙根、胸前那种「从远慢慢过渡到近」的地方看着也像朝上，但凑不成一个平面
  const { out, which, floor } = plains(M, (x, y) => Math.max(0, ...(crest[Math.floor((x / w) * 64)] ?? []).map(([v, q]) => (y - v * h > -4 && y - v * h < 0.03 * Math.max(w, h) ? q : 0))));
  const tint = shrink(im, w, h);
  const blank = paper(tint, w, h);
  // 远处一小片平地里有三成是空白的纸：那儿什么也没画，不是能积雪的面
  for (const part of pieces((i) => which[i] > 1 && out[i] > 0.1, w, h)) if (part.filter((i) => blank[i]).length > 0.3 * part.length) for (const i of part) out[i] = which[i] = 0;
  const seen = floor ? seep(M, floor, (i) => out[i] > 0.5 && which[i] === 1, tint) : [];
  for (const i of seen) [out[i], which[i]] = [1, 1];
  const plane = (i) => ((i % w) + 0.5) * cell * floor[0] + (Math.floor(i / w) + 0.5) * cell * floor[1] + floor[2];
  // 四面都是地、又不比地高的小窟窿，是地上的褶子，不是搁在地上的东西，一样铺
  if (floor)
    for (const p of pieces((i) => !(out[i] > 0.5 && which[i] === 1), w, h)) {
      if (p.length > 0.004 * w * h || p.some((i) => i < w || i >= w * (h - 1) || i % w === 0 || i % w === w - 1)) continue;
      if (p.filter((i) => near[i] - plane(i) > 0.03).length < 0.1 * p.length) for (const i of p) [out[i], which[i]] = [1, 1];
    }
  /** 是不是在一片平面上，在哪一片：1 是地面 */
  const flat = (x, y) => {
    const i = clamp(Math.floor((y / ah) * h), 0, h - 1) * w + clamp(Math.floor((x / aw) * w), 0, w - 1);
    return out[i] > 0.5 && which[i];
  };
  const roof = new Float32Array(w * h);
  // 从高处往下看的画（地平线在画面上边外头），看不到东西底下，看得见的地都淋得着
  const bird = floor && -(floor[2] + (floor[0] * aw) / 2) / floor[1] < 0.05 * ah;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (up[i] <= 0.2) continue;
      const lies = out[i] > 0.5 && which[i] === 1;
      if (lies && bird) continue;
      const v = shut((x + 0.5) * cell, (y + 0.5) * cell, lies ? Math.min(near[i], plane(i)) : near[i], lies);
      if (lies && above * cell > 0.6 * near[i]) continue; // 高高在上的（树冠、阳台）挡不住风里斜着飘的雪
      // 挡着地的东西就贴在上面（车底、椅子底）：从这里到那东西的下沿，看进去全是它的底下
      for (let k = 0; k < (lies && above < 0.1 * Math.max(w, h) ? above : 1); k++) roof[i - k * w] = Math.max(roof[i - k * w], v);
    }
  // 车底、桌底有一小块地没认出来头上有东西：从底下往上看，先是淋不着的，再是它，再上去就是车了，它也淋不着
  for (let x = 0; x < w; x++)
    for (let y = h - 1, last = -1, n = 0; y >= 0; y--) {
      const i = y * w + x;
      const dry = roof[i] >= 0.5;
      if (!dry && out[i] > 0.5 && which[i] === 1) continue;
      if (n > 2 && last - y > 1 && last - y < 0.05 * Math.max(w, h)) for (let t = y + 1; t < last; t++) roof[t * w + x] = 0.8;
      [last, n] = dry ? [y, last - y === 1 ? n + 1 : 1] : [-1, 0];
    }
  // 窄窄一条的（两腿中间、人和人的缝）雪会灌进去，不算淋不着。淋不着的地方天光也照不着，要比旁边的地暗一截：车底是黑的，猫坐着的那块、马肚子底下不黑，雪照样刮进去
  const done = new Uint8Array(w * h);
  const R = Math.round(0.05 * Math.max(w, h));
  const bright = (list) => list.reduce((n, j) => n + tint[0][j] * 0.3 + tint[1][j] * 0.59 + tint[2][j] * 0.11, 0) / list.length;
  for (let i = 0; i < w * h; i++) {
    const dim = (j) => !done[j] && roof[j] > 0.2 && out[j] > 0.5 && which[j] === 1;
    if (!dim(i)) continue;
    const list = [i];
    done[i] = 1;
    for (const j of list) {
      const x = j % w;
      for (const k of [x ? j - 1 : j, x < w - 1 ? j + 1 : j, j - w, j + w]) if (k >= 0 && k < w * h && dim(k)) (done[k] = 1), list.push(k);
    }
    const tall = new Set(list.map((j) => Math.floor(j / w))).size; // 平均下来每一行多宽
    const beside = new Set(list.flatMap((j) => [j - R, j + R, j - R * w, j + R * w].filter((k) => k >= 0 && k < w * h && Math.abs((k % w) - (j % w)) <= R && out[k] > 0.5 && which[k] === 1 && roof[k] < 0.05)));
    if (list.length / tall < 0.075 * Math.max(w, h) || !(bright(list) < 0.72 * bright([...beside]))) for (const j of list) roof[j] = 0;
  }
  const shade = blur(blur(roof, w, h, 3), w, h, 3);
  const ground = Uint8Array.from(out, (v, i) => +(v > 0.5 && !!floor && Math.abs(plane(i) / near[i] - 1) < 0.15));
  for (const i of seen) ground[i] = 1;
  // 底下就是地面的（路沿、水洼的边、墙根、脚边），或者底下是一片平面、上面和它接着的（杯底），雪是平铺的，不会单独拱起一条
  for (let k = rims.length; k--; ) {
    const r = rims[k];
    let n = 0;
    r.y.forEach((y, j) => {
      const [x, up, down] = [r.x + j * r.step, y - 0.012, y + 0.012];
      const on = flat(x, down);
      if (on === 1 || (on && (on === flat(x, up) || at(x, down) < 1.25 * at(x, up)))) n++;
    });
    if (n > 0.4 * r.y.length) rims.splice(k, 1);
  }
  // 其余的雪都从边上往下铺：伞面、帽顶、肩头、屋坡，铺到不朝上了、或者换了一样东西为止
  const zoom = scale(M, floor);
  const steep = zoom > 1 ? 0.15 : 0; // 特写里衣服前襟也有点朝上，要更平才算
  for (const r of rims) {
    const deep = Math.min(0.42 * r.y.length * r.step, (0.016 + 0.1 * r.near) / zoom ** 0.6);
    r.y.forEach((y, j) => {
      const x = clamp(Math.floor(((r.x + j * r.step) / aw) * w), 0, w - 1);
      let miss = 0;
      const top = Math.max(0, Math.floor((y / ah) * h));
      let gap = 0; // 从边上往下空了几格。轮廓边上的朝向不准，再往里站得住雪，边上也站得住
      for (let Y = top; Y < h && miss < 3; Y++) {
        const down = (Y + 0.5) * cell - y;
        if (down > deep) break;
        const i = Y * w + x;
        const same = Math.abs(near[i] / r.d[j] - 1) < 0.16;
        if (!same || up[i] < 0.2) {
          miss++;
          gap++;
          continue;
        }
        // 皱巴巴的（衣服）只积最上面一点，平整的（车盖、伞面）能铺很远。两头收圆：帽子、脑袋上的雪中间垂得低，往两边越来越薄
        const end = clamp((Math.min(j + 1, r.y.length - j) * r.step) / (deep * (zoom > 1 ? 2 : 1)), 0, 1);
        const far = deep * (0.35 + 0.65 * (1 - smooth(0.08, 0.24, swing[i]))) * Math.sqrt(1 - (1 - end) ** 2);
        const v = smooth(0.3 + steep, 0.7 + steep, up[i]) * (1 - smooth(0.55, 1, down / far)) * trust(r);
        out[i] = Math.max(out[i], v);
        if (v > 0.5 && gap < 0.4 * deep / cell) for (; gap; gap--) out[i - gap * w] = Math.max(out[i - gap * w], v);
        gap = v > 0.5 ? 0 : gap + 1;
      }
    });
    const R = Math.max(1, Math.round(0.012 / r.step));
    const raw = r.y.map((y, j) => 1 - shut(r.x + j * r.step, y, r.d[j]));
    r.open = raw.map((_, j) => {
      let [s, t] = [0, 0];
      for (let k = Math.max(0, j - R); k <= Math.min(raw.length - 1, j + R); k++) (s += raw[k]), t++;
      return s / t;
    });
  }
  // 头顶一直有东西挡着的（下巴、衣摆、桌底），用不上
  for (let k = rims.length; k--; ) if (Math.max(...rims[k].open) < 0.15) rims.splice(k, 1);
  if (zoom > 1) {
    // 木地板、干草地也是皮肤的颜色：地大半是这个颜色，地上就不看了
    const warm = skin(tint, w, h);
    const lies = [...warm.keys()].filter((i) => which[i] === 1);
    const same = lies.reduce((n, i) => n + warm[i], 0) > 0.4 * lies.length;
    warm.forEach((v, i) => (out[i] *= same && which[i] === 1 ? 1 : 1 - 0.85 * v));
  }
  // 海报的白边：当成一片不积雪的地。它的远近是网络猜的，忽前忽后，不这样会当成站在雪里的东西
  const edge = margin(blank, w, h);
  edge.forEach((v, i) => v && (ground[i] = 0));
  let fade = inked(blank, ground, w, h);
  if (floor && edge.includes(1)) {
    fade ||= new Float32Array(w * h).fill(1);
    edge.forEach((v, i) => v && plane(i) > 0.02 && ([ground[i], fade[i]] = [1, 0]));
  }
  const off = (i) => blank[i] && !ground[i];
  const soft = blur(out.map((v, i) => (off(i) ? 0 : v)), w, h, 1); // prettier-ignore
  // 淋不着的地不写 0，留一点点数当记号：网页里认得出这儿是地，不是立着的东西
  return { land: soft.map((v, i) => (off(i) ? 0 : Math.max(v * (1 - smooth(0.2, 0.75, shade[i])), ground[i] && shade[i] > 0.4 ? 0.05 : 0))), ground, fade, floor, zoom };
}

/** 海报、拍立得四周留的那圈白边，1 是白边：画顶着直边画到头，边外头是纸，不是地。没有直边的那一头（画到底边慢慢淡掉的）不算 */
function margin(blank, w, h) {
  const out = new Uint8Array(w * h);
  /** 从一头往里数到第几行（列）是直边：前面几乎全空，一下子画满大半；没有是 0 */
  const edge = (n, m, at) => {
    const full = (k) => Array.from({ length: m }, (_, j) => +!blank[at(k, j)]).reduce((a, b) => a + b) / m;
    for (let k = 0; k < 0.2 * n; k++) if (full(k) > 0.5) return k > 2 && full(k - 3) < 0.1 ? k : 0;
    return 0;
  };
  const [top, low] = [edge(h, w, (k, j) => k * w + j), edge(h, w, (k, j) => (h - 1 - k) * w + j)];
  const [left, right] = [edge(w, h, (k, j) => j * w + k), edge(w, h, (k, j) => j * w + w - 1 - k)];
  for (let i = 0; i < w * h; i++) {
    const [x, y] = [i % w, Math.floor(i / w)];
    if (blank[i] && (x < left || x >= w - right || y < top || y >= h - low)) out[i] = 1;
  }
  return out;
}

/** 画在白纸上的地是一笔一笔的，石板缝、草丛里露出来的纸也是地：看这一带的地画了几成，画得密的连成一片，往外慢慢淡出去，零星几笔不算。
 *  返回每一格的地积得住几成雪，0..1；没有这样的纸是 null */
function inked(blank, ground, w, h) {
  if (!blank.some((v, i) => v && ground[i])) return null;
  const R = Math.round(0.025 * Math.max(w, h));
  const around = (on) => blur(blur(Float32Array.from(blank, on), w, h, R), w, h, R);
  const all = around((_, i) => ground[i]);
  const ink = around((v, i) => +(ground[i] && !v));
  return all.map((v, i) => (v > 0.01 ? smooth(0.15, 0.45, ink[i] / v) : 1));
}

/** 两腿中间、桌脚中间、人和人的缝里露出来的地，远近图分不清，颜色分得清：和旁边认准了的地一个颜色、又不像挡在前面的那样东西，就接着算地。
 *  人和东西身边那一圈，算朝向的时候混进了前头的东西，朝向不准，远近是准的：和旁边认准了的地接得上，也算。
 *  从认准了的地一格一格往里渗，不会隔空跳过去。返回渗进去的格号 */
function seep({ w, h, near }, floor, sure, tint) {
  const cell = 1 / Math.max(w, h);
  const R = Math.round(0.035 / cell);
  const plane = (i) => ((i % w) + 0.5) * cell * floor[0] + (Math.floor(i / w) + 0.5) * cell * floor[1] + floor[2];
  const c = [tint[0].map((r, i) => r * 0.3 + tint[1][i] * 0.6 + tint[2][i] * 0.1), tint[0].map((r, i) => (r - tint[1][i]) * 1.6), tint[2].map((b, i) => (b - tint[1][i]) * 1.6)]; // 亮暗、偏红、偏蓝
  /** 周围一圈里，on 的那些平均什么颜色、有多杂、占几成 */
  const look = (on) => {
    const n = blur(on, w, h, R);
    const mean = c.map((a) => blur(a.map((v, i) => v * on[i]), w, h, R).map((v, i) => v / (n[i] + 1e-6))); // prettier-ignore
    const rough = c.map((a, k) => blur(a.map((v, i) => v * v * on[i]), w, h, R).map((v, i) => Math.sqrt(Math.max(0, v / (n[i] + 1e-6) - mean[k][i] ** 2)))); // prettier-ignore
    return { n, mean, rough };
  };
  const base = Float32Array.from(near, (_, i) => +sure(i));
  const land = look(base);
  const body = look(Float32Array.from(near, (v, i) => +(!base[i] && v > plane(i) * 1.12)));
  const odd = base.map((v) => (v ? 0 : 99)); // 颜色和旁边的地差多少
  const level = blur(base.map((v, i) => v && near[i] / plane(i)), w, h, R).map((v, i) => v / (land.n[i] + 1e-6)); // 旁边的地比平面近几成
  const front = peak(near, w, h, Math.round(0.03 / cell));
  /** 远近和旁边的地接得上，跟前又有东西挡着 */
  const flush = (i) => Math.abs(near[i] / plane(i) / level[i] - 1) < 0.03 && front[i] > near[i] * 1.2;
  const like = (i) => {
    const e = plane(i);
    if (e < 0.05 || near[i] < e * 0.85 || near[i] > e * 1.75 || land.n[i] < 0.03) return false;
    let [p, q] = [0, 0];
    for (let k = 0; k < 3; k++) {
      const wide = k ? 5 : 16; // 影子里的地暗一截，颜色还是那个颜色
      p += ((c[k][i] - land.mean[k][i]) / (land.rough[k][i] * (k ? 0.8 : 1.2) + wide)) ** 2;
      q += ((c[k][i] - body.mean[k][i]) / (body.rough[k][i] * 0.7 + wide)) ** 2;
    }
    odd[i] = p;
    return flush(i) ? p < 6 && p < q : p < 2.2 && (body.n[i] < 0.02 || p < q * 0.6);
  };
  const may = Uint8Array.from(near, (_, i) => +(!base[i] && like(i)));
  // 只渗进窄缝：两头都是颜色明显不一样的东西，或者两头都是地。大片同色的（白桌布上的蛋糕、浅色的裤腿）不算
  const thin = 0.022 / cell;
  const slit = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0, a = 0; x <= w; x++) {
      const i = y * w + x;
      if (x < w && may[i]) continue;
      const wall = (x, dir) => [0, 1].some((k) => x + k * dir < 0 || x + k * dir >= w || odd[y * w + x + k * dir] > 3);
      const both = (a > 0 && x < w && base[i - x + a - 1] && base[i]) || (wall(a - 1, -1) && wall(x, 1));
      if (x - a <= thin && both) slit.fill(1, i - x + a, i);
      a = x + 1;
    }
  const far = new Uint8Array(w * h);
  const list = [];
  for (let i = 0; i < w * h; i++) if (base[i]) list.push(i);
  const n = list.length;
  for (let k = 0; k < list.length; k++) {
    const [i, x] = [list[k], list[k] % w];
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j < 0 || j >= w * h || far[j] || !may[j] || !(slit[j] || far[i] < (flush(j) ? 0.06 : 0.009) / cell)) continue;
      far[j] = Math.min(250, far[i] + 1);
      list.push(j);
    }
  }
  return list.slice(n).filter((i) => slit[i] || flush(i)); // 其余的轮廓边上，网页里铺雪的时候会接到跟前
}

/** 每一格周围 r 格里最大的数 */
function peak(a, w, h, r) {
  const run = (src, x, n, step, i) => {
    let most = 0;
    for (let k = Math.max(-r, -x); k <= Math.min(r, n - 1 - x); k++) most = Math.max(most, src[i + k * step]);
    return most;
  };
  const mid = a.map((_, i) => run(a, i % w, w, 1, i));
  return mid.map((_, i) => run(mid, Math.floor(i / w), h, w, i));
}

/** 像不像皮肤，0..1：暖色、不太艳、又光滑。雪落在脸上就化了，积不住；只在特写里用，远处的木头、沙地也是这个颜色 */
function skin([r, g, b], w, h) {
  const light = r.map((v, i) => (v * 0.3 + g[i] * 0.6 + b[i] * 0.1) / 255);
  const mean = blur(light, w, h, 2);
  const rough = blur(light.map((v, i) => Math.abs(v - mean[i])), w, h, 2); // prettier-ignore
  const like = r.map((v, i) => {
    const span = v - b[i];
    if (span <= 0 || g[i] > v) return 0;
    const hue = (g[i] - b[i]) / span; // 0 是红，1 是黄
    const vivid = span / v;
    return smooth(0.03, 0.15, hue) * (1 - smooth(0.7, 0.85, hue)) * smooth(0.12, 0.22, vivid) * (1 - smooth(0.62, 0.75, vivid)) * smooth(45, 75, v) * (1 - smooth(0.035, 0.07, rough[i]));
  });
  return blur(like, w, h, 2);
}

/** 四边是同一种颜色的（白底的贴纸、线稿，留着纸边的海报），从边上一路同色连过来的是空白的纸，不是地面 */
function paper(c, w, h) {
  const ring = [];
  for (let i = 0; i < w * h; i++) if (i < w || i >= w * (h - 1) || i % w === 0 || i % w === w - 1) ring.push(i);
  const tone = c.map((a) => ring.map((i) => a[i]).sort((x, y) => x - y)[ring.length >> 1]);
  const same = (i) => c.every((a, k) => Math.abs(a[i] - tone[k]) < 9);
  const out = new Uint8Array(w * h);
  if (ring.filter(same).length < 0.9 * ring.length) return out;
  for (const part of pieces(same, w, h)) if (part.some((i) => i < w || i >= w * (h - 1) || i % w === 0 || i % w === w - 1)) for (const i of part) out[i] = 1;
  return out;
}

/** 连在一起的格子算一块。on(i) 说这一格算不算，返回一块块的格号 */
function pieces(on, w, h) {
  const seen = new Uint8Array(w * h);
  const list = [];
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || !on(s)) continue;
    seen[s] = 1;
    const part = [s];
    for (let k = 0; k < part.length; k++) {
      const [i, x] = [part[k], part[k] % w];
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= w * h || seen[j] || !on(j)) continue;
        seen[j] = 1;
        part.push(j);
      }
    }
    list.push(part);
  }
  return list;
}

/** 大片的平面：在远近图里，一个平面上的「近」是坐标的一次函数。最大的那片是地面，和它同一条地平线的是桌面、台阶，斜着的是屋坡、车盖；
 *  后两种要上沿正好是一条雪线才算，crest(x, y) 说这一格上面那条有几成准，没有是 0。人和墙之间那圈从近到远的过渡也凑得成平面，靠这一条认出来。
 *  返回每一格在不在平面上、是第几片（1 是地面），和地面的那个函数 [a, b, c]：近 = a·x + b·y + c，x、y 以画的长边为 1 */
function plains({ w, h, near, up }, crest) {
  const out = new Float32Array(w * h);
  const which = new Uint8Array(w * h);
  const long = Math.max(w, h);
  let left = [];
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (up[y * w + x] > 0.6 && near[y * w + x] > 0.03) left.push([x, y, near[y * w + x]]);
  let s = 7;
  const pick = (n) => (s = (s * 16807) % 2147483647) % n;
  let floor = null;
  let sky = 0; // 地平线在第几行
  const rest = []; // 地面以外的面，等全认完了再一块块验
  const farthest = Float32Array.from(near).sort()[Math.floor(near.length * 0.02)];
  const good = ([a, b]) => b > 0 && Math.abs(a) <= b * 0.6; // 朝上的面，越往画的下面越近
  /** 合得上几个点，越贴合算得越多；hop 是隔几个看一个 */
  const count = ([a, b, c], hop = 3) => {
    let n = 0;
    for (let k = 0; k < left.length; k += hop) {
      const [x, y, d] = left[k];
      const e = (a * x + b * y + c - d) / (0.05 * d + 0.004);
      if (e * e < 1) n += 1 - e * e;
    }
    return (n * hop) / 3;
  };
  /** 用合得上的那些点把平面修准。只凭随手挑的三个点不准，画稍微差一点，认出来的地就可能是两个样 */
  const tune = (plane) => {
    const some = left.filter((_, k) => k % 3 === 0);
    for (let t = 0; t < 4 && plane; t++) {
      const [a, b, c] = plane;
      plane = press(some, ([x, y, d]) => (Math.abs(a * x + b * y + c - d) < 0.05 * d + 0.004 ? 1 / (0.05 * d + 0.004) ** 2 : 0));
    }
    return plane;
  };
  /** 一块面的上沿有几成是雪线 */
  const held = (part) => {
    const tops = new Map();
    for (const i of part) tops.set(i % w, Math.min(Math.floor(i / w), tops.get(i % w) ?? h));
    return [...tops].reduce((n, [x, y]) => n + crest(x, y), 0) / tops.size;
  };
  /** 一块斜面单独再修准一次，只留贴得上的格，返回 [格号, 有几成] 一对一对。贴不上的多，说明是好几样东西碰巧连在一起（胳膊和大腿、伞和背后的墙），返回空的 */
  const trim = (part, close) => {
    const pts = part.map((i) => [i % w, Math.floor(i / w), near[i]]);
    let plane = null;
    const off = ([x, y, d]) => Math.abs(plane[0] * x + plane[1] * y + plane[2] - d) / (d + 0.02);
    for (let t = 0; t < 5; t++) {
      plane = press(pts, (q) => 1 / (q[2] + 0.02) ** 2 / (plane ? 1 + (off(q) / 0.03) ** 2 : 1));
      if (!plane) return [];
    }
    const tight = pts.filter((q) => off(q) < 0.05).length / part.length;
    const flat = part.reduce((n, i) => n + up[i], 0) / part.length;
    // 特写里大半是衣服、脸，要更平更整才算；上沿整条都是雪线的是帽顶、头顶，可以圆一点
    if (tight < (close ? 0.85 : 0.74) || (close && flat < (held(part) > 0.95 ? 0.72 : 0.8))) return [];
    // 栅栏、墙、树篱：下沿接着地，从上到下又几乎一样远，是立着的。真的坡收得和地面差不多快。远山不管
    if (floor && plane[1] * long < 0.2 * floor[1] && part.reduce((n, i) => n + near[i], 0) / part.length > 0.1) {
      const low = new Map();
      for (const i of part) low.set(i % w, Math.max(low.get(i % w) ?? 0, i));
      const stands = [...low.values()].filter((i) => [1, 2, 3, 4, 5, 6].some((k) => which[i + k * w] === 1)).length;
      if (stands > 0.2 * low.size) return [];
    }
    const kept = squat(part.filter((_, k) => off(pts[k]) < 0.08), w, h);
    return kept.map((i) => [i, (1 - smooth(0.05, 0.08, off([i % w, Math.floor(i / w), near[i]]))) * smooth(0.45, 0.75, up[i])]);
  };
  for (let round = 0; round < 9 && left.length * 4 > 0.008 * w * h; round++) {
    let best = null;
    let most = 0;
    for (let t = 0; t < 1200; t++) {
      const [p, q, r] = [left[pick(left.length)], left[pick(left.length)], left[pick(left.length)]];
      const det = (q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1]);
      if (Math.abs(det) < 60) continue;
      const a = ((q[2] - p[2]) * (r[1] - p[1]) - (r[2] - p[2]) * (q[1] - p[1])) / det;
      const b = ((r[2] - p[2]) * (q[0] - p[0]) - (q[2] - p[2]) * (r[0] - p[0])) / det;
      let plane = [a, b, p[2] - a * p[0] - b * p[1]];
      if (!good(plane) || count(plane, 29) < 0.6 * most) continue;
      plane = tune(plane);
      const n = plane && good(plane) ? count(plane) : 0;
      if (n > most) [most, best] = [n, plane];
    }
    // 至少占整张画的百分之几，不然是碰巧
    if (!best || most * 3 * 4 < 0.003 * w * h) break;
    const [a, b, c] = best;
    left = left.filter(([x, y, d]) => Math.abs(a * x + b * y + c - d) > 0.12 * d + 0.004);
    const off = (i) => Math.abs(a * (i % w) + b * Math.floor(i / w) + c - near[i]) / (near[i] + 0.02);
    const fit = (i) => (1 - smooth(0.08, 0.2, off(i))) * smooth(0.45, 0.75, up[i]);
    const parts = pieces((i) => fit(i) > 0.3, w, h).filter((p) => p.length > 0.002 * w * h);
    const span = (p) => {
      const d = p.map((i) => near[i]).sort((x, y) => x - y);
      return d[Math.floor(d.length * 0.95)] / d[Math.floor(d.length * 0.05)];
    };
    const rise = -(a * w * 0.5 + c) / b;
    let keep = [];
    if (!floor && round < 3) {
      // 地面：够大，铺满画的底边，从左到右都有，不歪，而且从近铺到远；看得见地平线的，要一直铺到快到地平线。胸口、肩膀也平，但够不上这几条。
      // 平常拍的、画的，地平线都在画的中间。跑到顶上去的是俯视的场景，这种更要够大；平涂的画远近差得少，整张看着都像斜着的地，不算
      const all = parts.flat();
      const foot = Math.floor(h * 0.94);
      const base = all.filter((i) => i >= foot * w).length / ((h - foot) * w);
      const wide = new Set(all.map((i) => i % w)).size / w;
      const steep = rise < 0.3 * h;
      if (all.length > (steep ? 0.15 : 0.05) * w * h && !(steep && farthest > 0.2) && base > 0.3 && wide > 0.5 && Math.abs(a) < 0.25 * b && rise < 0.85 * h && rise > -1.5 * h && span(all) > (rise > -0.1 * h ? 2.4 : 1.35)) {
        [floor, sky, keep] = [[a * long, b * long, a * 0.5 + b * 0.5 + c].map((v) => +v.toFixed(5)), rise, parts];
      }
    }
    if (!keep.length) {
      const level = floor && Math.abs(rise - sky) < 0.12 * h;
      keep = parts.filter((p) => {
        const wide = new Set(p.map((i) => i % w)).size;
        const deep = span(p);
        // 斜着的里头一小半本来就是地面，剩下的是地面顺着书堆、墙根爬上去的，不是另一个面
        if (!level && p.filter((i) => which[i] === 1).length > 0.3 * p.length) return false;
        // 屋坡宽，站着的人高；从近到远差得太多的是过渡，差得太少又在眼前的是墙、是胸口
        return held(p) > 0.5 && p.length / wide < (level ? 0.9 : 0.66) * wide && (level || (deep < 2.2 && (deep > 1.15 || near[p[p.length >> 1]] < 0.3)));
      });
    }
    if (keep === parts) {
      // 地不是处处都正好在一个平面上，远处、两边会翘起一点：从认准的地接着往外铺，一样平、远近也差不太多的都算。比平面近出一截的是搁在地上的东西，不算
      const more = (i) => {
        const front = near[i] - a * (i % w) - b * Math.floor(i / w) - c;
        return Math.max(fit(i), (front > 0 ? 1 - smooth(0.025, 0.045, front) : 1 - smooth(0.2, 0.35, off(i))) * smooth(0.8, 0.92, up[i]));
      };
      const sure = new Set(keep.flat());
      for (const i of pieces((i) => more(i) > 0.3, w, h).filter((p) => p.some((i) => sure.has(i))).flat()) [out[i], which[i]] = [Math.max(out[i], more(i)), 1]; // prettier-ignore
    } else for (const p of keep) rest.push([p, round + 2]);
  }
  const close = scale({ w, h, near, up }, floor) > 1;
  for (const [p, id] of rest) for (const [i, v] of trim(p, close)) if (v > out[i]) [out[i], which[i]] = [v, id];
  return { out, which, floor };
}

/** 最贴合一串点 [x, y, 近] 的平面 近 = a·x + b·y + c，weight(点) 说这个点听几成。点太少、挤成一条线的算不出来，返回 null */
function press(pts, weight) {
  const m = new Float64Array(9);
  for (const q of pts) {
    const v = weight(q);
    if (!v) continue;
    const [x, y, d] = q;
    [1, x, y, d, x * x, x * y, y * y, x * d, y * d].forEach((n, i) => (m[i] += v * n));
  }
  const [n, X, Y, D] = [m[0], m[1] / m[0], m[2] / m[0], m[3] / m[0]];
  const [xx, xy, yy, xd, yd] = [m[4] / n - X * X, m[5] / n - X * Y, m[6] / n - Y * Y, m[7] / n - X * D, m[8] / n - Y * D];
  const det = xx * yy - xy * xy;
  if (!(det > 1)) return null;
  const [a, b] = [(xd * yy - yd * xy) / det, (yd * xx - xd * xy) / det];
  return [a, b, D - a * X - b * Y];
}

/** 一片平面里又窄又高的几条去掉：烟囱、柱子贴着屋顶，远近差不多，也连进来了。它们竖着，只有顶上站得住雪，那条由雪线管 */
function squat(part, w, h) {
  const on = new Uint8Array(w * h + w);
  for (const i of part) on[i] = 1;
  /** 这一格所在的那一横条、那一竖条有多长 */
  const run = (i, step) => {
    let [a, b] = [i, i];
    while (a >= step && on[a - step] && (step > 1 || a % w)) a -= step;
    while (on[b + step] && (step > 1 || (b + 1) % w)) b += step;
    return (b - a) / step + 1;
  };
  const thin = 0.02 * Math.max(w, h);
  return part.filter((i) => {
    const wide = run(i, 1);
    return wide > thin || run(i, w) < 1.3 * wide;
  });
}

/** 画离得多近，1 是街景，2 是半身像。看得见脚下的地，就是全景；看不见地，或者地远远地在后头、人贴在眼前，就是特写，
 *  雪花和雪粒跟着放大，雪也薄：半身像上盖一床厚雪很假。没有地、可大半是天和远山的，也算全景 */
function scale({ w, h, near, up }, floor) {
  const long = Math.max(w, h);
  if (floor && (floor[0] * w * 0.5 + floor[1] * h) / long + floor[2] > 0.58) return 1;
  if (!floor && Float32Array.from(near).sort()[near.length >> 1] < 0.1) return 1;
  let n = 0;
  near.forEach((v, i) => (n += v > 0.6 && up[i] < 0.5));
  return +(1.5 + 0.7 * clamp((n / near.length - 0.1) / 0.3, 0, 1)).toFixed(2);
}
