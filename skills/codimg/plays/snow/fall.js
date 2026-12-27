/* 雪成块地掉。抖落、自己塌、用手拂，走的都是这里。
   先把此刻的雪拍一张照（pelt），切成一小块一小块，几小块连着的是一板；切下来的从雪地里去掉，改由这里画，所以头一刻什么都没变，
   等它们各走各的，裂缝才张开。一板雪先顺着边线、顺着面滑，滑过了边就翻倒、碎开，靠重力掉下去，落在底下的雪地上。
   抖落的时候地上的雪也裂成板，朝人这边滑出画去。x、y 一律以画的长边为 1 */
const codimgFall = (kit, spec, S, bed, { rims, whose, H }, { nearAt, holds, slope }, out) => {
  const { gl, clamp, mix } = kit;
  const { rnd, soft, tall, cell, zw, zh, w, cap, G, D, zn, lies, blot } = bed;
  const [aw, ah] = S.size;
  const PULL = 1.75 * spec.zoom ** 0.3; // 重力：近处 = 1 的地方，每秒快多少。比真的慢三成，看得清
  const F = spec.floor && spec.floor[1] > 0 ? spec.floor : null;
  const eye = F && [aw / 2, -(F[2] + (F[0] * aw) / 2) / F[1]]; // 地平线上正对着人的那一点，地上的东西都朝着它变小
  const plane = (x, y) => x * F[0] + y * F[1] + F[2];
  const jit = (k) => (rnd() - 0.5) * k;
  const at = (x, y) => clamp((y / cell) | 0, 0, zh - 1) * zw + clamp((x / cell) | 0, 0, zw - 1);

  /* ── 拍照、切块 ── */
  const own = new Int32Array(zw * zh); // 照片上这一格是哪儿的雪：正数是面上第几格，负数是边上第几个点
  const nb = new Float32Array(zw * zh); // 它多近
  const tag = new Uint16Array(zw * zh); // 归哪一块
  const edge = new Uint8Array(zw * zh); // 1 毛边：静着的时候归它，动起来不算；2 藏在人后面的：静着看不见，动起来才露出来
  const [FRAY, HID, MANY] = [32768, 16384, 16000];
  const best = new Float32Array(zw * zh);
  const shots = Array.from({ length: 3 }, () => ({ pelt: null, tags: null, whoT: null, who: new Uint16Array(65536), subs: [], used: 0, last: 0, fresh: false }));
  const cross = [-1, 1, -zw, zw]; // 左右上下四格
  const nine = [0, ...cross, -zw - 1, -zw + 1, zw - 1, zw + 1];
  /** 归哪一块的图放大一倍，台阶的角顺手削掉：一个角的两边都是同一个邻居，这个角就归它 */
  const wide = new Uint16Array(zw * zh * 4);
  const twice = () => {
    for (let v = 0, i = 0; v < zh; v++)
      for (let u = 0; u < zw; u++, i++) {
        const t = tag[i];
        const up = v ? tag[i - zw] : t;
        const down = v < zh - 1 ? tag[i + zw] : t;
        const left = u ? tag[i - 1] : t;
        const right = u < zw - 1 ? tag[i + 1] : t;
        const o = v * 4 * zw + u * 2;
        const p = o + 2 * zw;
        const cut = up !== down && left !== right;
        wide[o] = cut && left === up ? up : t;
        wide[o + 1] = cut && right === up ? up : t;
        wide[p] = cut && left === down ? down : t;
        wide[p + 1] = cut && right === down ? down : t;
      }
    return wide;
  };
  let turn = 0;
  /** 断口不是直的：量距离之前先把每一格拧一拧。大弯小弯各一层 */
  const [bx, by] = [0, 1].map((k) => {
    const a = new Float32Array(zw * zh);
    for (const [size, far] of [[11, 7], [4.3, 2.6]]) // prettier-ignore
      for (let v = 0, i = 0; v < zh; v++) {
        const [Y, q] = [Math.floor(v / size), soft(0, 1, (v / size) % 1)];
        for (let u = 0; u < zw; u++, i++) {
          const [X, p] = [Math.floor(u / size), soft(0, 1, (u / size) % 1)];
          const g = (m, n) => blot[((X + m) * 57 + (Y + n) * 389 + k * 1531) & 4095];
          a[i] += far * (mix(mix(g(0, 0), g(1, 0), p), mix(g(0, 1), g(1, 1), p), q) - 0.5);
        }
      }
    return a;
  });
  const cut = (skin) => {
    const shot = shots.find((s) => !s.used) || shots.reduce((a, b) => (a.when < b.when ? a : b));
    bodies = bodies.filter((b) => b.shot !== shot);
    [shot.used, shot.when] = [0, ++turn];
    own.fill(0);
    nb.fill(0);
    tag.fill(0);
    best.fill(9);
    // 面上的雪抬高以后盖住上面几格；边上的一条在边线上面
    const lift = (i) => Math.min((i / zw) | 0, Math.round((G[i] * cap[i]) / cell));
    const base = [];
    for (let v = 0, i = 0; v < zh; v++)
      for (let u = 0, k = v * 2 * w; u < zw; u++, i++, k += 2) {
        if ((D[k] | D[k + 1] | D[k + w] | D[k + w + 1]) < 6) continue;
        base.push(i);
        const d = lies[i] ? plane((u + 0.5) * cell, (v + 0.5) * cell) : zn[i];
        for (let n = lift(i), j = i - n * zw; n >= 0; n--, j += zw) if (d > nb[j] * 0.97) (nb[j] = d), (own[j] = i + 1);
      }
    for (const r of rims)
      for (let i = 0; i < r.n; i++) {
        const [x, y, h] = [r.x + i * r.step, r.y[i], H[r.at + i]];
        if (h < cell * 0.4) continue;
        for (let v = y - h; v < y + cell; v += cell) {
          const j = at(x, v);
          if (r.d[i] * 1.03 > nb[j]) (nb[j] = r.d[i] * 1.03), (own[j] = -(r.at + i + 1));
        }
      }
    if (!own.some((v) => v)) return null;
    // 断口要圆顺：一圈九格里过半有雪才算有，边上的雪本来就是顺的，不动它
    edge.fill(0);
    for (let n = 2; n--; ) {
      const flip = [];
      for (let v = 1, i = zw + 1; v < zh - 1; v++, i += 2)
        for (let u = 1; u < zw - 1; u++, i++) {
          const on = own[i] && !edge[i];
          if (on && own[i] < 0) continue;
          let k = 0;
          let j = 0;
          for (let m = 0; m < 9; m++) {
            if (m === 5 && (k === 5 || !k)) break; // 自己和左右上下都有、都没有的，不用再看
            const q = i + nine[m];
            if (own[q] && !edge[q] && (!nb[i] || Math.abs(nb[q] / nb[i] - 1) < 0.2)) k++, (j = nb[q] > nb[j] || !j ? q : j);
          }
          if (k > 4 !== !!on) flip.push(i, k > 4 ? j : -1);
        }
      for (let k = 0; k < flip.length; k += 2) {
        const [i, j] = [flip[k], flip[k + 1]];
        if (j < 0) edge[i] = 1;
        else if (own[i]) edge[i] = 0;
        else (own[i] = own[j]), (nb[i] = nb[j]);
      }
    }
    // 地上的雪从腿、灯杆后面接着铺过去：照片上看不见，滑出来的时候要露出来，不然缺一块人影
    if (F) for (let j = 0; j < own.length; j++) if (own[j] > 0 && !edge[j] && lies[own[j] - 1] && bed.veiled(j, nb[j])) edge[j] = 2;
    // 撒种子：离已有的种子够远才算一颗；每一格归最近的那颗。前后隔得远的不连。地是斜着看的，竖着的距离当两倍算
    const subs = [null];
    const seed = (j) => {
      const [u, v, d, o] = [j % zw, (j / zw) | 0, nb[j], own[j]];
      const r = Math.max(3 * cell, 1.15 * tall(d)) / cell;
      const sq = o > 0 && lies[o - 1] ? 4 : 1.3;
      const s = { id: subs.length, n: 0, x: 0, y: 0, low: 0, d: 0, x0: 9, x1: -9, y0: 9, y1: -9, rim: 0, flat: 0, cells: [], pts: [], shot };
      if (subs.push(s) > MANY) return;
      const bend = Math.min(1, r / 9);
      const far = r * 1.2 + 5 * bend;
      for (let y = Math.max(0, Math.ceil(v - far)); y <= Math.min(zh - 1, v + far); y++)
        for (let x = Math.max(0, Math.ceil(u - far)); x <= Math.min(zw - 1, u + far); x++) {
          const i = y * zw + x;
          if (!own[i] || edge[i] === 1 || Math.abs(nb[i] / d - 1) > 0.17) continue;
          const q = ((x + bx[i] * bend - u) ** 2 + (y + by[i] * bend - v) ** 2 * sq) / (r * r);
          if (q < best[i]) (best[i] = q), (tag[i] = s.id);
        }
    };
    for (let n = zw * zh; n--; ) {
      const j = (rnd() * zw * zh) | 0;
      if (own[j] && !edge[j] && best[j] > 0.95) seed(j);
    }
    // 只有几格大的不算一块。没分到的零碎格子跟着隔壁走，隔壁也没有的才自成一块
    const many = new Uint16Array(subs.length);
    for (const t of tag) many[t]++;
    for (let j = 0; j < tag.length; j++) if (tag[j] && many[tag[j]] < 14) tag[j] = 0;
    let left = [];
    for (let j = 0; j < own.length; j++) if (own[j] && !edge[j] && !tag[j]) left.push(j);
    for (let n = 0; left.length && n !== left.length; ) {
      n = left.length;
      const got = [];
      left = left.filter((j) => {
        const o = cross.find((o) => tag[j + o] && Math.abs(nb[j + o] / nb[j] - 1) < 0.2);
        if (o) got.push(j, tag[j + o]);
        return !o;
      });
      for (let k = 0; k < got.length; k += 2) tag[got[k]] = got[k + 1];
    }
    for (let j = 0; j < own.length; j++) {
      if (!own[j] || edge[j] === 1) continue;
      if (!tag[j] && !edge[j]) seed(j);
      const s = subs[tag[j]];
      if (!s) continue;
      const x = ((j % zw) + 0.5) * cell;
      const y = (((j / zw) | 0) + 0.5) * cell;
      const o = own[j];
      s.x0 = Math.min(s.x0, x);
      s.x1 = Math.max(s.x1, x);
      if (edge[j]) continue; // 藏在人后面的那一截只占地方，不算分量
      s.n++;
      s.x += x;
      s.y += y;
      s.d += nb[j];
      s.y0 = Math.min(s.y0, y);
      s.y1 = Math.max(s.y1, y);
      if (o < 0) s.rim++;
      s.low += o > 0 ? (((o - 1) / zw) | 0) * cell : y;
      if (o > 0 && lies[o - 1]) s.flat++;
    }
    // 毛边：往外多认三格。雪的软边、雪地里的小洞都得有人领走，不然块走了还留一条白边
    for (let n = 3; n--; ) {
      const add = [];
      for (let v = 1, i = zw + 1; v < zh - 1; v++, i += 2)
        for (let u = 1; u < zw - 1; u++, i++) {
          if (tag[i] && edge[i] !== 2) continue;
          let j = 0;
          for (const o of cross) if (tag[i + o] && edge[i + o] !== 2 && (!j || nb[i + o] > nb[j])) j = i + o;
          if (j) add.push(i, j);
        }
      for (let k = 0; k < add.length; k += 2) {
        const [i, j] = [add[k], add[k + 1]];
        if (edge[i] === 2) edge[i] = 0;
        else (tag[i] = tag[j]), (nb[i] = nb[j]), (edge[i] = 1);
      }
    }
    // 毛边里头，左右、上下都是自己人的是雪面上的小坑，算实心的
    const firm = (i, step) => {
      for (let k = 1, j = i + step; k < 5 && j >= 0 && j < tag.length; k++, j += step) if (tag[j] === tag[i] && !edge[j]) return true;
      return false;
    };
    for (let i = 0; i < tag.length; i++) if (edge[i] === 1 && tag[i] && firm(i, -1) && firm(i, 1) && firm(i, -zw) && firm(i, zw)) edge[i] = 0;
    shot.lost = []; // 被前面的雪整个挡住、照片上看不见的
    shot.thin = []; // 边上薄薄一层，成不了块的
    for (const i of base) (subs[tag[i - lift(i) * zw]]?.cells || subs[tag[i]]?.cells || shot.lost).push(i);
    for (const r of rims)
      for (let i = 0, was = null; i < r.n; i++) {
        const j = r.at + i;
        if (!H[j]) continue;
        was = subs[tag[at(r.x + i * r.step, r.y[i] - H[j] * 0.5)]] || subs[tag[at(r.x + i * r.step, r.y[i])]] || (was?.x1 > r.x + (i - 9) * r.step ? was : null);
        if (was) was.pts.push(j);
        else shot.thin.push(j);
      }
    shot.subs = subs.filter((s) => s && s.n);
    for (const s of shot.subs) {
      for (const k of ['x', 'y', 'd', 'low', 'rim', 'flat']) s[k] /= s.n;
      const r = Math.max(3, (1.15 * tall(s.d)) / cell);
      s.bit = s.n < (0.45 * r * r) / (s.flat > 0.5 ? 2 : 1.14) || s.n * cell < 2 * Math.max(s.x1 - s.x0, s.y1 - s.y0, cell); // 切剩的边角料、细细的一条，成不了一块
    }
    // 照片
    const k = Math.min(1, 1600 / Math.max(skin.w, skin.h));
    shot.pelt = (shot.pelt || kit.target(4, 4)).size(skin.w * k, skin.h * k);
    shot.pelt.bind();
    gl.disable(gl.BLEND);
    S.lift.full({ uPic: skin });
    shot.tags ||= kit.tex(zw * 2, zh * 2, { format: 'rg8', filter: 'nearest' });
    for (let i = 0; i < tag.length; i++) if (tag[i] && edge[i]) tag[i] += edge[i] === 1 ? FRAY : HID;
    shot.tags.put(new Uint8Array(twice().buffer));
    shot.whoT ||= kit.tex(256, 256, { format: 'rg8', filter: 'nearest' });
    shot.who.fill(0);
    [shot.last, shot.fresh] = [0, true];
    return shot;
  };

  /* ── 脱开。stage：1 顺着边线滑，2 顺着面滑，3 掉下去，4 在地上朝人滑过来，5 落了地躺着 ── */
  let bodies = [];
  const bare = (cells) => {
    for (const i of cells) {
      const j = (i % zw) * 2 + ((i / zw) | 0) * 2 * w;
      D[j] = D[j + 1] = D[j + w] = D[j + w + 1] = G[i] = 0;
    }
  };
  /** 雪地里去掉这一小块。掉光以后总有几片沾着的 */
  const loosen = (s) => {
    s.off = true;
    bare(s.cells);
    for (let n = s.cells.length * 0.02 * (0.4 + 1.2 * rnd()); n > rnd(); n--) {
      const i = s.cells[(rnd() * s.cells.length) | 0];
      bed.stick((i % zw) * 2, ((i / zw) | 0) * 2, 1 + 1.6 * rnd() ** 3);
    }
    for (const j of s.pts) H[j] = 0;
  };
  /** 这几小块从现在起归 b */
  const join = (b) => {
    const { shot, subs } = b;
    b.id = ++shot.last;
    shot.fresh = true;
    shot.used++;
    [b.x0, b.x1, b.y0, b.y1] = [Math.min(...subs.map((s) => s.x0)), Math.max(...subs.map((s) => s.x1)), Math.min(...subs.map((s) => s.y0)), Math.max(...subs.map((s) => s.y1))];
    for (const s of subs) shot.who[s.id] = b.id;
    bodies.push(b);
    return b;
  };
  const scrap = (list) => list.every((s) => s.bit && !(s.flat > 0.5));
  const grains = (s, x, y, vx, vy) => out.crumb(x, y, vx + jit(0.05 * s.d), vy, Math.min(tall(s.d) * 0.3, Math.sqrt(s.n) * cell * 0.4), s.d);
  /** 几小块连成一板，从雪地里脱开。o.wait 秒以后才动。全是边角料就没有板，散成几粒掉下来 */
  const free = (list, o) => {
    list.forEach(loosen);
    if (scrap(list)) return void list.forEach((s) => grains(s, s.x, s.y, 0, 0));
    const b = { shot: list[0].shot, subs: list, x: 0, y: 0, low: 0, d: 0, n: 0, a: 0, k: 1, vx: 0, vy: 0, w: 0, tip: 0, up: 1, lit: 0, roll: 0, flat: 1, stage: 2, front: 0, ...o };
    for (const s of list) {
      b.n += s.n;
      for (const k of ['x', 'y', 'low', 'd']) b[k] += s[k] * s.n;
    }
    for (const k of ['x', 'y', 'low', 'd']) b[k] /= b.n;
    [b.cx, b.cy] = [b.x, b.y];
    b.T = tall(b.d);
    b.size = Math.sqrt(b.n) * cell * 0.5; // 差不多的半径
    b.lies = !!F && list.every((s) => s.flat > 0.5);
    b.t = -(o.wait || 0);
    return join(b);
  };
  /** 边上的雪顺着哪条线滑 */
  const hook = (b) => {
    const s = b.subs.find((s) => s.rim > 0.5 && s.pts.length);
    if (!s) return false;
    b.r = rims[whose[s.pts[0]]];
    b.i0 = clamp(Math.round((b.cx - b.r.x) / b.r.step), 0, b.r.n - 1);
    b.stage = 1;
    b.reach = b.T * (0.8 + 3 * rnd() ** 1.5);
    return true;
  };
  /** 把一批小块拼成板：一板横着长、竖着短。make(板) 说它怎么动 */
  const group = (list, long, make) => {
    const free = new Set(list);
    for (const s of list) {
      if (!free.has(s)) continue;
      const R = tall(s.d) * long * (0.6 + 0.8 * rnd());
      const mine = [];
      for (const q of free) {
        const dx = q.x - s.x;
        const dy = (q.y - s.y) * (s.flat > 0.5 ? 2 : 1.7);
        if (dx * dx + dy * dy < R * R && Math.abs(q.d / s.d - 1) < 0.16 && q.flat > 0.5 === s.flat > 0.5) mine.push(q);
      }
      for (const q of mine) free.delete(q);
      make(mine);
    }
  };
  /** 从 b 上断下来的几小块自成一块，接着原来的势头走。全是边角料就散成几粒 */
  const part = (b, subs) => {
    const [c, s] = [Math.cos(b.a) * b.k, Math.sin(b.a) * b.k];
    const n = subs.reduce((t, q) => t + q.n, 0);
    const [cx, cy, low] = ['x', 'y', 'low'].map((k) => subs.reduce((t, q) => t + q[k] * q.n, 0) / n);
    const [rx, ry] = [cx - b.cx, cy - b.cy];
    const [dx, dy] = [rx * c - ry * s, rx * s + ry * c];
    if (scrap(subs)) return void subs.forEach((q) => grains(q, b.x + dx, b.y + dy, b.vx, b.vy));
    return join({ ...b, gone: false, subs, n, cx, cy, low, x: b.x + dx, y: b.y + dy, dx, dy, size: Math.sqrt(n) * cell * 0.5 });
  };
  const chips = (b, q) => {
    out.crumb(q.x, q.y, b.vx + jit(0.16 * b.d), b.vy - 0.03 * b.d * rnd(), q.size * (0.14 + 0.2 * rnd()), b.d);
    if (rnd() < 0.7) out.dust(q.x, q.y, b.vx * 0.5 + jit(0.08 * b.d), b.vy * 0.4, b.d);
  };
  /** 掰成两半，各走各的；等一会儿再掰，直到剩下一小块一小块的 */
  const split = (b) => {
    const lie = b.stage === 4;
    const a = rnd() * 6.3;
    const side = (q) => (q.x - b.cx) * Math.cos(a) + (q.y - b.cy) * Math.sin(a) * 2 + jit(b.T * 0.6) > 0;
    let two = [b.subs.filter(side), b.subs.filter((q) => !side(q))];
    if (!two[0].length || !two[1].length || two[0].length + two[1].length !== b.subs.length) two = [b.subs.slice(0, b.subs.length >> 1), b.subs.slice(b.subs.length >> 1)];
    b.gone = true;
    for (const subs of two) {
      const q = part(b, subs);
      if (!q) continue;
      q.hold = subs.length > 1 ? b.t + (lie ? 0.25 : 0.05) + (lie ? 0.5 : 0.22) * rnd() : 99;
      if (lie) Object.assign(q, { ox: b.ox + q.dx / (b.k / b.k0), oy: b.oy + q.dy / (b.k / b.k0), side: b.side + jit(0.16), acc: b.acc * (0.94 + 0.12 * rnd()) });
      else Object.assign(q, { vx: b.vx - b.w * q.dy + q.dx * 1.2 + jit(0.08 * b.d), vy: b.vy + b.w * q.dx + jit(0.06 * b.d), w: b.w * 0.7 + jit(5), spin: 3 + 6 * rnd() });
      if (!lie) chips(b, q);
    }
  };
  /** 一板雪是从边上一截一截掉的：伸出去、底下没了托着的几小块先断下来，后面的接着滑 */
  const snap = (b) => {
    if (b.subs.length < 2 || b.t < (b.look || 0)) return false;
    b.look = b.t + 0.04;
    const [c, s] = [Math.cos(b.a) * b.k, Math.sin(b.a) * b.k];
    const held = (q) => {
      const [x, y] = [q.x - b.cx, q.low - b.cy];
      const [X, Y] = [b.x + x * c - y * s, b.y + x * s + y * c];
      if (b.stage === 1 && q.rim > 0.5) return !!b.r.y[b.i0 + Math.round((X - b.cx) / b.r.step)];
      return holds(X, Y) > 0.25 && Math.abs(nearAt(X, Y) / b.d - 1) < 0.24;
    };
    const on = b.subs.filter(held);
    if (!on.length || on.length === b.subs.length) return false;
    b.gone = true;
    const q = part(b, on);
    if (q && b.stage === 1) q.i0 = clamp(b.i0 + Math.round((q.cx - b.cx) / b.r.step), 0, b.r.n - 1);
    const off = part(b, b.subs.filter((s) => !on.includes(s)));
    if (off) fall(off), chips(b, off);
    return true;
  };

  /* ── 走一步 ── */
  let tilt = [0, 0]; // 抖的时候整个往这边歪
  let flow = 0; // 正在滑的雪有多少，给声音用
  const drag = (b, mu, dt) => {
    const v = Math.hypot(b.vx, b.vy);
    const k = v > 0 ? Math.max(0, 1 - (mu * PULL * b.d * dt) / v) : 0;
    b.vx *= k;
    b.vy *= k;
  };
  const fall = (b) => {
    b.stage = 3;
    b.t = 0;
    b.w = clamp((b.vx / b.d) * 5, -3, 3) * (0.5 + 0.6 * rnd()) + jit(1.2);
    b.spin = 3 + 5 * rnd();
    b.hold = b.subs.length > 1 ? 0.06 + 0.26 * rnd() : 99;
    b.vy = Math.max(b.vy, 0.04 * b.d);
  };
  const landed = (b, x, y) => {
    const { d, size } = b;
    out.thud(size, x);
    for (let n = Math.min(5, 1 + (size / b.T) * 3); n > 0; n--) out.crumb(x + jit(size), y - size * 0.3 * rnd(), jit(0.55 * d), -0.2 * d * rnd(), size * (0.12 + 0.25 * rnd()), d);
    if (rnd() < 0.6) out.puff(x, y - size * 0.4, b.vx * 0.15, size * (1.3 + rnd()), d);
  };
  const moves = {
    1(b, dt) {
      if (snap(b)) return;
      const { r } = b;
      const i = b.i0 + Math.round((b.x - b.cx) / r.step);
      if (i < 0 || i >= r.n) return fall(b);
      const m = r.slope[i];
      const c = 1 / (1 + m * m); // cos²
      b.vx += PULL * b.d * dt * (m * c * 0.8 + tilt[0]);
      const v = Math.abs(b.vx);
      b.vx *= v > 0 ? Math.max(0, 1 - (0.2 * c * PULL * b.d * dt) / v) : 0;
      b.x += b.vx * c ** 0.5 * dt;
      b.y = b.cy + r.y[clamp(b.i0 + Math.round((b.x - b.cx) / r.step), 0, r.n - 1)] - r.y[b.i0];
      b.a = (Math.atan(m) - Math.atan(r.slope[b.i0])) * 0.8;
      b.vy = b.vx * m * c ** 0.5;
      flow += b.n * v;
      // 平的地方滑一小段就从前面翻下去；斜的一直滑到头
      if (Math.abs(b.x - b.cx) > b.reach * (1 + 7 * soft(0.2, 0.7, Math.abs(m))) || b.t > 0.6 + b.reach * 9) {
        const x = b.x;
        const y = b.y - b.cy + b.low + b.T;
        if (holds(x, y) > 0.4 && Math.abs(nearAt(x, y) / b.d - 1) < 0.2) (b.stage = 2), (b.vy = Math.max(b.vy, 0.12 * b.d));
        else fall(b);
      }
    },
    2(b, dt) {
      if (snap(b)) return;
      const [x, y] = [b.x, b.y - b.cy + b.low];
      const on = holds(x, y) > 0.25 && Math.abs(nearAt(x, y) / b.d - 1) < 0.24;
      if (!on && b.t > 0.05) return fall(b);
      const [sx, sy] = slope(x, y);
      b.vx += PULL * b.d * dt * (sx + tilt[0]);
      b.vy += PULL * b.d * dt * (sy + tilt[1]);
      drag(b, b.mu ?? 0.16, dt);
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      flow += b.n * Math.hypot(b.vx, b.vy);
      if (b.pushed && b.t > 0.12 && Math.hypot(b.vx, b.vy) < 0.03 * b.d) {
        // 推到一边停住了，又是地上的雪，比原来高一道
        for (const s of b.subs) bed.heap(b.x + s.x - b.cx, y + s.low - b.low, Math.sqrt(s.n) * cell * 0.75, 0.45);
        b.gone = true;
      }
    },
    3(b, dt) {
      b.vy += PULL * b.d * dt;
      b.vx *= 1 - 0.25 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.a += b.w * dt;
      b.roll += b.spin * dt;
      b.tip = Math.min(1, b.tip + dt * 3.5);
      if (b.t > b.hold) return split(b);
      if (rnd() < dt * 9) out.dust(b.x + jit(b.size), b.y, b.vx * 0.5, b.vy * 0.35, b.d);
      const [x, y] = [b.x, b.y + b.size * 0.5];
      if (y - b.size * 2 > ah) return void (b.gone = true);
      if (b.t < 0.1 || y < 0) return;
      const near = nearAt(x, y);
      if (F && plane(x, y) > b.d && plane(x, y) > 0.05) {
        if (b.subs.length > 1) split(b);
        else if (y > ah + 0.02) b.gone = true;
        else {
          landed(b, x, y);
          [b.stage, b.t, b.gx, b.gy, b.w] = [5, 0, x, y, 0];
        }
      } else if (near > b.d * 0.98 && near < b.d * 1.18 && holds(x, y) > 0.5 && !(F && Math.abs(plane(x, y) / near - 1) < 0.16)) {
        // 掉在底下另一样东西上：还能站住就接着滑
        if (b.subs.length > 1) return split(b);
        landed(b, x, y);
        b.gone = true;
        if (!tilt[1]) bed.heap(x, y, b.size * 1.2, 0.3); // 正抖着，站不住
      }
    },
    4(b, dt) {
      b.run += b.acc * b.t * dt;
      const e = 1 / Math.max(0.12, 1 / b.e0 - b.run);
      const k = e / b.e0;
      const x = eye[0] + (b.gx - eye[0] + b.side * b.run) * k;
      const y = eye[1] + (b.gy - eye[1]) * k;
      b.x = x + b.ox * k;
      b.y = y + b.oy * k;
      [b.k, b.d] = [b.k0 * k, e];
      flow += b.n * b.acc * b.t * 0.6;
      if (b.t > b.hold) return split(b);
      if (b.y - b.size * k * 3 > ah || e > 6) b.gone = true;
    },
    5(b, dt) {
      b.lie = Math.min(1, b.t / 0.1);
      if (b.t < b.rest) return;
      if (tilt[1]) slidden(b, b.gx, b.gy);
      else {
        bed.heap(b.gx, b.gy, b.size * 1.3, 0.5);
        b.gone = true;
      }
    },
  };
  /** 开始在地上朝人滑。(x, y) 是它贴着地的那一点 */
  const slidden = (b, x, y) => {
    [b.stage, b.t, b.gx, b.gy, b.ox, b.oy, b.k0, b.run] = [4, 0, x, y, b.x - x, b.y - y, b.k, 0];
    b.e0 = plane(x, y);
    b.side = tilt[0] * 0.5 + jit(0.12);
    b.acc = (0.85 + 0.3 * rnd()) * (0.7 + 0.3 / b.e0 + 0.012 / b.e0 ** 2); // 远的要走得更远，也更快
    b.hold = b.subs.length > 1 ? 0.35 + 0.7 * rnd() : 99;
  };
  /** 雪块和它底下的人差不多远近：要么整块在前面，要么整块在后面，不能插在身子里。差得不多的算在前面 */
  const pass = (b) => {
    const [c, s] = [Math.cos(b.a) * b.k, Math.sin(b.a) * b.k];
    for (const q of b.subs) {
      const [x, y] = [q.x - b.cx, q.y - b.cy];
      const near = nearAt(b.x + x * c - y * s, b.y + x * s + y * c);
      if (near > b.front && near < b.d * 1.4) b.front = near;
    }
  };
  const later = []; // 太远、太小的雪不成块，一粒粒掉：[还有几秒, 哪一小块]
  const step = (dt) => {
    flow *= Math.exp(-dt * 9);
    let n = later.length;
    for (let i = later.length; i--; ) {
      const [t, s] = later[i];
      if ((later[i][0] = t - dt) > 0) continue;
      later[i] = later[later.length - 1];
      later.pop();
      loosen(s);
      for (let k = Math.min(3, 1 + s.n / 40); k > rnd(); k--) out.crumb(s.x + jit(s.x1 - s.x0), s.y + jit(s.y1 - s.y0), jit(0.1 * s.d) + tilt[0] * 0.2 * s.d, 0, tall(s.d) * (0.25 + 0.3 * rnd()), s.d);
    }
    for (const b of bodies.slice()) {
      if (b.gone) continue;
      b.t += dt;
      if (b.t < 0) {
        b.k = 1 - 0.016 * soft(-0.2, -0.02, b.t); // 先裂开一道缝，停一停
        continue;
      }
      if (b.start) b.start(b), (b.start = null);
      moves[b.stage](b, dt);
      if (b.stage === 3) pass(b);
      b.up += ((b.stage === 3 ? 1 - b.tip : 1) - b.up) * (1 - Math.exp(-dt * 12));
      b.flat += ((b.stage === 3 ? 1 - 0.5 * Math.sin(b.roll) ** 2 : b.stage === 5 ? 0.75 : 1) - b.flat) * (1 - Math.exp(-dt * 16)); // 翻着跟头掉：侧过来的时候看着扁，露出来的侧面厚
    }
    bodies = bodies.filter((b) => {
      if (b.gone) b.shot.used--;
      else n += b.subs.length;
      return !b.gone;
    });
    return n;
  };

  /* ── 三种掉法 ── */
  /** 整张画一抖：东西上的先掉，地上的随后裂成板滑出去。远处的只有一点点大，留着化掉 */
  const shake = (skin, dir) => {
    const shot = cut(skin);
    if (!shot) return 0;
    tilt = [dir * 0.3, 0.3];
    bare(shot.lost);
    for (const j of shot.thin) {
      const r = rims[whose[j]];
      if (rnd() < 0.12) out.crumb(r.x + (j - r.at) * r.step, r.y[j - r.at] - H[j] * 0.5, jit(0.1 * r.near), 0, H[j] * (0.4 + 0.3 * rnd()), r.d[j - r.at]);
      H[j] = 0;
    }
    const near = shot.subs.filter((s) => s.d > 0.1);
    for (const s of shot.subs) if (s.d <= 0.1 && s.d > 0.02 && s.flat < 0.5 && later.length < 900) later.push([0.1 + 0.5 * rnd(), s]);
    const ground = near.filter((s) => F && s.flat > 0.5 && plane(s.x, s.low) > 0.1);
    const off = new Set(ground);
    let mass = 0;
    group(near.filter((s) => !off.has(s) && !(s.flat > 0.5)), 3.2, (list) => {
      const b = free(list, { wait: 0.1 + 0.22 * soft(0, 1, blot[(((list[0].x * 9) | 0) * 57 + ((list[0].y * 9) | 0) * 389) & 4095]) + 0.12 * rnd() });
      if (!b) return;
      [b.vx, b.vy, b.mu] = [dir * b.d * (0.12 + 0.2 * rnd()), b.d * 0.05, 0.1];
      hook(b);
      mass += b.n;
    });
    group(ground, 4.2, (list) => {
      const e = plane(list[0].x, list[0].low);
      const b = free(list, { wait: 0.65 + 0.25 * Math.min(2, 1 / e - 1) + 0.16 * rnd() });
      if (!b) return;
      b.start = () => slidden(b, b.x, b.low);
      mass += b.n;
    });
    return mass;
  };
  let stroke = null; // 手这一下用的照片
  /** 手指从 (x, y) 拂过，半径 R，带着 (vx, vy) 的速度。返回碰掉了多少 */
  const push = (x, y, R, vx, vy) => {
    let got = 0;
    if (stroke)
      for (const s of stroke.subs) {
        if (s.off) continue;
        const [dx, dy, r] = [s.x - x, s.y - y, R + Math.sqrt(s.n) * cell * 0.25];
        if (dx * dx + dy * dy > r * r) continue;
        got += s.n;
        const b = free([s], { wait: 0 });
        if (!b) continue;
        [b.vx, b.vy, b.pushed, b.mu] = [vx * 0.5 + jit(0.05 * b.d), vy * 0.5 + jit(0.05 * b.d), true, 0.5];
        if (hook(b)) b.reach *= 0.5;
      }
    // 已经脱开还没掉的，被手接着往前推
    const v = Math.hypot(vx, vy);
    if (v > 0.05)
      for (const b of bodies) {
        if (!b.pushed || b.stage > 2) continue;
        const [dx, dy] = [b.x - x, b.y - y];
        if (dx * dx + dy * dy > R * R * 1.6 || dx * vx + dy * vy < -R * v * 0.3) continue;
        const k = 0.75 + 0.2 * rnd();
        [b.vx, b.vy] = [mix(b.vx, vx * k + (dx / R) * v * 0.25, 0.5), mix(b.vy, vy * k + (dy / R) * v * 0.25, 0.5)];
      }
    return got;
  };
  /** 手按着不动：底下那样东西抖一抖，近旁的雪裂开掉下来 */
  const knock = (x, y) => {
    let mass = 0;
    const away = (s) => Math.hypot(s.x - x, s.y - y);
    const hit = stroke?.subs.reduce((a, s) => (!a || away(s) < away(a) ? s : a), null); // 雪比底下的东西高出一截，手指底下是哪块雪就算按在哪儿
    if (!hit || away(hit) > 0.05 || hit.flat > 0.5) return 0;
    const R = 0.08 + 0.12 * hit.d;
    const list = stroke.subs.filter((s) => !s.off && !(s.flat > 0.5) && Math.abs(s.d / hit.d - 1) < 0.25 && away(s) < R);
    group(list, 2.8, (part) => {
      const [dx, dy] = [part[0].x - x, part[0].y - y];
      const b = free(part, { wait: 0.12 + (Math.hypot(dx, dy) / R) * 0.22 + 0.06 * rnd() });
      if (!b) return;
      [b.vx, b.vy, b.mu] = [(dx / R) * 0.25 * b.d, 0.08 * b.d, 0.05];
      if (hook(b)) b.reach *= 0.6;
      mass += b.n;
    });
    return mass;
  };
  /** 一片斜面上的雪自己滑下来：边线 r 底下连着的那一片，从下沿开始松 */
  const slip = (skin, r, from, to) => {
    const shot = cut(skin);
    if (!shot) return 0;
    let mass = 0;
    const list = shot.subs.filter((s) => {
      const i = Math.round((s.x - r.x) / r.step);
      return i >= from && i <= to && s.low > r.y[i] - r.T && s.low < r.y[i] + r.run[i] + 0.012 && Math.abs(s.d / r.d[i] - 1) < 0.25 && !(s.flat > 0.5);
    });
    group(list, 3.6, (part) => {
      const i = clamp(Math.round((part[0].x - r.x) / r.step), 0, r.n - 1);
      const up = clamp((r.y[i] + r.run[i] - part[0].low) / Math.max(r.run[i], 0.004), 0, 1); // 离下沿多远，0..1
      const b = free(part, { wait: 0.22 + 0.32 * up + 0.08 * rnd() });
      if (!b) return;
      [b.vy, b.mu] = [0.05 * b.d, 0.05];
      if (r.run[i] <= 0.004) hook(b);
      mass += b.n;
    });
    return mass;
  };

  /* ── 画 ── */
  const MOST = 5000;
  const data = new Float32Array(MOST * 17);
  const buf = kit.buffer(data, gl.DYNAMIC_DRAW);
  const vao = kit.vao([0, 1, 2, 3, 4].map((i) => [i, buf, i < 4 ? 4 : 1, { stride: 68, off: i * 16, div: 1 }]));
  /** 一块都没有也画一下，见 play.js 的 rehearse */
  const rehearse = (all, skin) => {
    data.fill(1, 0, 17);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, 17));
    S.chunk.set({ ...all, uPelt: skin, uTag: skin, uWho: skin, uFloor: [0, 0, 1] });
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1);
    gl.bindVertexArray(null);
  };
  const draw = (all) => {
    if (!bodies.length) return;
    bodies.sort((a, b) => a.d - b.d);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.depthMask(false);
    for (const shot of shots) {
      if (!shot.used) continue;
      let o = 0;
      for (const b of bodies) {
        if (b.shot !== shot) continue;
        if (o >= MOST * 17) break;
        const [c, s] = [Math.cos(b.a) * b.k, Math.sin(b.a) * b.k];
        const far = Math.hypot(b.x - b.cx, b.y - b.cy); // 走开多远了
        const edge = Math.min(b.size, b.T * (b.stage === 3 ? 0.35 + 1.1 * (1 - b.flat) : 0.4 * soft(0, b.T * 2, far))) * b.k;
        data[o++] = (b.x0 + b.x1) / 2;
        data[o++] = (b.y0 + b.y1) / 2;
        data[o++] = (b.x1 - b.x0) / 2 + 2 * cell;
        data[o++] = (b.y1 - b.y0) / 2 + 2 * cell;
        data[o++] = b.cx;
        data[o++] = b.cy;
        data[o++] = b.x;
        data[o++] = b.y;
        data[o++] = c;
        data[o++] = s;
        data[o++] = b.d;
        data[o++] = edge;
        data[o++] = b.id;
        // 平铺在地上的一大板，这头在人后面，那头在人前面，每一点得各算各的远近
        const near = b.lies && b.stage < 5 && b.stage !== 3 ? 1000 + Math.round(100 * clamp(b.stage === 4 ? b.d / b.e0 : plane(b.x, b.low + b.y - b.cy) / plane(b.cx, b.low), 0.2, 20)) : Math.round(clamp(b.front / b.d, 1, 1.4) * 40);
        data[o++] = Math.min(0.999, soft(0, 0.006, far)) + near;
        b.lit = Math.max(b.lit, b.tip, 0.6 * soft(0, b.T * 3, far));
        data[o++] = Math.round(b.up * 10) + b.lit * 0.99;
        data[o++] = b.stage < 3 ? b.low + b.y - b.cy : b.y;
        data[o++] = b.flat;
      }
      if (!o) continue;
      if (shot.fresh) shot.whoT.put(new Uint8Array(shot.who.buffer)), (shot.fresh = false);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, o));
      S.chunk.set({ ...all, uPelt: shot.pelt, uTag: shot.tags, uWho: shot.whoT, uFloor: F || [0, 0, 1] });
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, o / 17);
    }
    gl.depthMask(true);
    gl.bindVertexArray(null);
  };
  return {
    step,
    draw,
    rehearse,
    shake,
    push,
    slip,
    knock,
    begin(skin) {
      stroke = cut(skin);
      if (stroke) stroke.used++;
    },
    end() {
      if (stroke) stroke.used--;
      stroke = null;
    },
    still: () => (tilt = [0, 0]),
    get flow() {
      return flow;
    },
    get busy() {
      return bodies.length;
    },
    wipe() {
      for (const s of shots) s.used = 0;
      bodies = [];
      later.length = 0;
      stroke = null;
      tilt = [0, 0];
      flow = 0;
    },
  };
};
