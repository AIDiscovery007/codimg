/* 流沙：卡是一片透明的亚克力，画在后面，前面夹着粘稠的液体和一把亮粉；倾斜时亮粉慢慢流过去，松手慢慢沉到底。
   插槽怎么写见 film.js 开头。亮粉在 CPU 上算，位置的单位是卡面短边的一半，原点在卡面正中，y 向上 */
const PACK_SAND = {
  FULL: 0.3, // 堆实了的地方亮粉占几成面积
  GLSL: `// 亚克力照见的两块柔光板：边缘利落的一整块，倾斜时滑过卡面
float glass(vec3 r){float s=0.;for(int k=0;k<2;k++){vec3 a=normalize(k==0?vec3(-.3,.36,.9):vec3(.42,-.12,.9)),u=normalize(vec3(a.z,0.,-a.x)),v=cross(a,u);
  vec2 q=abs(vec2(dot(r,u),dot(r,v))/max(dot(r,a),.05))-(k==0?vec2(.1,.16):vec2(.05,.14));s+=(k==0?1.:.7)*(1.-smoothstep(-.006,.006,length(max(q,0.))+min(max(q.x,q.y),0.)-.02))*step(0.,dot(r,a));}return s;}`,
  /** 一张卡的亮粉。起点是刚摇过的样子：满卡飘着，水还在转，一部分已经沉下去 */
  make(C, kit) {
    const n = kit.low ? 380 : 700;
    const rnd = kit.rng(77 + C.F.i * 13);
    const [hx, hy] = C.a < 1 ? [1, 1 / C.a] : [C.a, 1];
    const cell = 0.1;
    const [gw, gh] = [Math.ceil((2 * hx) / cell), Math.ceil((2 * hy) / cell)];
    const S = { n, hx, hy, cell, gw, gh, rho: new Float32Array(gw * gh), g: [0, -1], swirl: 1.6, p: new Float32Array(n * 2), v: new Float32Array(n * 2), r: new Float32Array(n), fall: new Float32Array(n), data: new Float32Array(n * 5) };
    for (let i = 0; i < n; i++) {
      const r = (S.r[i] = 0.006 + 0.02 * rnd() ** 2.4);
      S.p[i * 2] = (rnd() * 2 - 1) * (hx - 0.05);
      S.p[i * 2 + 1] = (rnd() * 2 - 1) * (hy - 0.05);
      S.fall[i] = (0.3 + 0.55 * Math.sqrt(r / 0.026)) * (0.75 + 0.5 * rnd()); // 大片沉得快
      S.data.set([0, 0, rnd() * 40, r, rnd()], i * 5);
    }
    PACK_SAND.count(S);
    for (let k = 0; k < 70; k++) PACK_SAND.move(S, 1 / 60, [0, -1]);
    return S;
  },
  /** 数密度：每片按面积摊到最近的四格。这两段每帧跑几千遍，所以写得直白，不拆数组 */
  count(S) {
    const { n, hx, hy, cell, gw, gh, rho, p, r } = S;
    rho.fill(0);
    for (let i = 0; i < n; i++) {
      const fx = Math.min(gw - 1.001, Math.max(0, (p[i * 2] + hx) / cell - 0.5));
      const fy = Math.min(gh - 1.001, Math.max(0, (p[i * 2 + 1] + hy) / cell - 0.5));
      const tx = fx - (fx | 0);
      const ty = fy - (fy | 0);
      const o = (fy | 0) * gw + (fx | 0);
      const a = (Math.PI * r[i] * r[i]) / (cell * cell);
      rho[o] += a * (1 - tx) * (1 - ty);
      rho[o + 1] += a * tx * (1 - ty);
      rho[o + gw] += a * (1 - tx) * ty;
      rho[o + gw + 1] += a * tx * ty;
    }
  },
  /** 走一小步。粘稠：速度很快追上「重力 × 沉降快慢 + 水流」；脚下已经堆实了就停住；比堆实还挤的地方往疏处推 */
  move(S, dt, g) {
    const { n, hx, hy, cell, gw, gh, rho, p, v, r, fall, data } = S;
    const FULL = PACK_SAND.FULL;
    const at = (x, y) => {
      const fx = Math.min(gw - 1.001, Math.max(0, (x + hx) / cell - 0.5));
      const fy = Math.min(gh - 1.001, Math.max(0, (y + hy) / cell - 0.5));
      const tx = fx - (fx | 0);
      const o = (fy | 0) * gw + (fx | 0);
      const lo = rho[o] + (rho[o + 1] - rho[o]) * tx;
      return lo + (rho[o + gw] + (rho[o + gw + 1] - rho[o + gw]) * tx - lo) * (fy - (fy | 0));
    };
    const over = (x, y) => Math.max(0, at(x, y) - FULL);
    // 晃得快：重力的方向转了多少，整缸水就得多少涡流，再慢慢停下来
    S.swirl = Math.max(-3, Math.min(3, (S.swirl + (S.g[0] * g[1] - S.g[1] * g[0]) * 3) * Math.exp(-dt / 0.9)));
    const gx = (S.g[0] = g[0]);
    const gy = (S.g[1] = g[1]);
    const pull = Math.hypot(gx, gy);
    const dx = pull > 1e-3 ? gx / pull : 0;
    const dy = pull > 1e-3 ? gy / pull : 0;
    const quick = 1 - Math.exp(-dt / 0.1);
    let far = 0;
    const half = cell * 0.5;
    for (let i = 0; i < n; i++) {
      const x = p[i * 2];
      const y = p[i * 2 + 1];
      // 脚下半格的地方有多实（不算自己）。多实才算踩住了各片不一样，不然堆的顶上会排出一条齐齐的线
      const held = Math.min(1, Math.max(0, (at(x + dx * half, y + dy * half) - (0.3 * Math.PI * r[i] * r[i]) / (cell * cell) - FULL * (0.45 + 0.5 * data[i * 5 + 4])) / (FULL * 0.45)));
      const free = 1 - held * held * (3 - 2 * held);
      const u = x / hx;
      const w = y / hy;
      const sway = Math.sin(data[i * 5 + 2] * 0.6 + i) * 0.22 * fall[i] * pull * free; // 飘着往下落的片左右晃
      const loose = (0.25 + 0.75 * free) * S.swirl;
      const vx = (v[i * 2] += (gx * fall[i] * free - dy * sway - 2 * w * (1 - u * u) * loose - v[i * 2]) * quick);
      const vy = (v[i * 2 + 1] += (gy * fall[i] * free + dx * sway + 2 * u * (1 - w * w) * loose - v[i * 2 + 1]) * quick);
      let px = 0;
      let py = 0;
      if (at(x, y) > FULL * 0.6) {
        px = (over(x - half, y) - over(x + half, y)) * 0.9;
        py = (over(x, y - half) - over(x, y + half)) * 0.9;
        const push = Math.hypot(px, py);
        if (push > 0.8) (px *= 0.8 / push), (py *= 0.8 / push);
      }
      const mx = (vx + px) * dt;
      const my = (vy + py) * dt;
      const wx = hx - r[i] - 0.03;
      const wy = hy - r[i] - 0.03;
      const nx = (p[i * 2] = data[i * 5] = Math.min(wx, Math.max(-wx, x + mx)));
      const ny = (p[i * 2 + 1] = data[i * 5 + 1] = Math.min(wy, Math.max(-wy, y + my)));
      if (nx === wx || nx === -wx) v[i * 2] = 0;
      if (ny === wy || ny === -wy) v[i * 2 + 1] = 0;
      const go = Math.hypot(mx, my);
      far += go;
      data[i * 5 + 2] += go * 26; // 走多远翻多少：流着才闪，停了就不动
    }
    S.flow = far / n / dt; // 平均流得多快
    PACK_SAND.count(S);
  },
  /** 画亮粉的着色器和缓冲，整页共用一套 */
  tools(kit) {
    if (PACK_SAND.T) return PACK_SAND.T;
    const { gl } = kit;
    const buf = kit.buffer(new Float32Array(700 * 5), gl.DYNAMIC_DRAW);
    const vao = kit.vao([[0, buf, 4, { stride: 20, div: 1 }], [1, buf, 1, { stride: 20, off: 16, div: 1 }]]); // prettier-ignore
    const prog = kit.prog(
      `${PACK_GL}${PACK_LAMPS}
layout(location=0) in vec4 aP;layout(location=1) in float aK; // 位置、翻到哪了、大小；各自的随机数
uniform sampler2D uSoft;uniform mat3 uR;uniform vec3 uC;uniform vec4 uCrop;uniform vec2 uView,uIn;uniform float uD,uBend,uPx,uShade;out vec2 vQ,vL;out vec3 vP,vK;out vec4 vCol;
void main(){int k=gl_VertexID;vec2 c=vec2(k==1||k==2||k==4?1.:-1.,k==2||k==4||k==5?1.:-1.);
 float m=min(uIn.x,uIn.y),h1=hash(vec2(aK*91.7,1.7)),h2=hash(vec2(aK*57.3,5.3)),h3=hash(vec2(aK*33.1,9.1)),h4=hash(vec2(3.3,aK*71.9)),h5=hash(vec2(aK*17.3,2.9));
 float kind=h1<.7?0.:h1<.86?1.:2.,rad=aP.w*m*(kind==1.?1.5:1.),deep=mix(.012,.05,h3)*m,big=max(1.,.9*uPx/rad);
 // 每一片有自己的朝向，一边走一边翻：歪向哪边就往哪边压扁，法线对上灯的半角向量才亮
 float turn=aP.z*(.6+.8*h4)+h2*TAU,spin=h5*TAU+aP.z*.35;vec2 lean=vec2(cos(turn),sin(turn))*mix(.12,.72,h4),ld=lean/length(lean);
 vec2 q=c*(kind==2.?vec2(2.6,1.):vec2(1.7)),off=mat2(cos(spin),sin(spin),-sin(spin),cos(spin))*q*rad*big;off-=ld*dot(off,ld)*(1.-sqrt(1.-dot(lean,lean)))*step(kind,1.5);
 vec2 p=aP.xy*m+off+(uShade>.5?vec2(.35,-.6)*deep:vec2(0.));float a=p.x*uBend;vec3 l=abs(uBend)<1e-3?vec3(p,0.):vec3(sin(a)/uBend,p.y,(1.-cos(a))/uBend);
 l+=vec3(-sin(a),0.,cos(a))*(uShade>.5?0.:deep);vec3 w=uC+uR*l,V=normalize(vec3(0.,0.,uD)-w);
 float sp=0.;for(int j=0;j<4;j++){vec3 h=normalize(normalize(LAMP[j].xyz-w)+V);vec2 d=vec2(dot(h,uR[0]),dot(h,uR[1]))-lean;sp+=LAMP[j].w*exp(-dot(d,d)/.014);}
 // 金、银，少量和画同色的
 vec2 in01=vec2(aP.x*m,-aP.y*m)/uIn*.5+.5;vec3 own=textureLod(uSoft,uCrop.xy+in01*uCrop.zw,0.).rgb;own=mix(vec3(dot(own,vec3(.33))),own,1.8)+.25;
 vec3 col=h1>.86?vec3(.93,.95,1.):h2<.5?vec3(1.,.76,.34):h2<.86?vec3(.88,.9,.95):own;
 vCol=vec4(col*((kind==2.?.8:.5)+.32*h3+sp*1.5),1./(big*big));vK=vec3(kind,min(sp,1.6)/(big*big),0.);vQ=q;vL=p;vP=w;gl_Position=vec4(w.xy*uView,0.,1.-w.z/uD);}`,
      `${PACK_GL}${PACK_SAND.GLSL}
in vec2 vQ,vL;in vec3 vP,vK;in vec4 vCol;out vec4 o;uniform mat3 uR;uniform vec4 uPlate;uniform vec2 uIn;uniform float uD,uRound,uShade,uFade,uDim;
float round2(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
void main(){vec2 q=abs(vQ);float d=vK.x<.5?max(q.x*.866+q.y*.5,q.y)-.92:vK.x<1.5?pow(q.x,.6)+pow(q.y,.6)-1.:max(q.x-2.2,q.y-.16);
 float w=max(fwidth(d),1e-4),cov=clamp(.5-d/w,0.,1.),in1=round2(vL,uIn,uRound),clip=clamp(.5-in1/max(fwidth(in1),1e-6),0.,1.)*uFade;
 vec2 pl=(abs(vL-uPlate.xy)-uPlate.zw)/uPlate.w;float in2=max(max(pl.x,pl.y),(pl.x+pl.y+.6)*.7071);clip*=clamp(.5+in2/max(fwidth(in2),1e-6),0.,1.); // 铭牌压在亚克力外面，亮粉从它后面过
 if(uShade>.5){o=vec4(0.,0.,0.,(1.-smoothstep(-.5,.5,d))*.22*clip);return;}
 // 片上一点明暗，对上光的那一下溢出一圈光；上面还隔着亚克力的倒影
 vec3 c=vCol.rgb*(.85+.3*vQ.y)*cov*vCol.a+vec3(1.,.95,.85)*vK.y*vK.y*(exp(-dot(vQ,vQ)*1.6)*.5+exp(-abs(vQ.x*vQ.y)*9.-dot(vQ,vQ)*.7)*.4);
 c+=vec3(.9,.95,1.)*glass(reflect(-normalize(vec3(0.,0.,uD)-vP),uR[2]))*.17*cov*vCol.a;
 o=vec4(c*uDim,cov*vCol.a)*clip;}`,
    );
    return (PACK_SAND.T = { buf, vao, prog });
  },
};
Object.assign(PACK_FINISH, {
  sand: {
    raw: true,
    decl: PACK_SAND.GLSL,
    // 画沉在亚克力后面一点（跟着视角错开），面上一整块柔光板的倒影，四边看得出厚度
    mix: `{vec3 Vl=vec3(dot(gV,gX),dot(gV,gY),dot(gV,gN));float m=min(uIn.x,uIn.y);vec2 dl=-Vl.xy/max(Vl.z,.25)*m*.06;
  vec3 sunk=mat?art:texture(uArt,uv+vec2(dl.x,-dl.y)/(2.*uIn)*uCrop.zw).rgb;
  float wall=clamp(1.+ed/(m*.07),0.,1.),le=(ed+m*.045)/(m*.008),lip=exp(-le*le);vec2 G=grad2(l,uIn,max(uRound-rim,0.));
  c=sunk*(.95-.3*wall*wall)+vec3(.9,.95,1.)*(glass(reflect(-gV,gN))*.17+pow(1.-max(Vl.z,0.),4.)*.35+lip*.1*shine(normalize(vec3(-G*.8,1.)),24.));c=mix(art,c,uFoil);}`,
    make: (C, kit) => (C.live.sand ||= PACK_SAND.make(C, kit)), // 存在 live 里：同一张卡的几份共用一把亮粉
    ready: (kit) => PACK_SAND.tools(kit),
    /** dt 秒，g 是卡面里往哪边沉 [右, 上]，1 是立着时的重力。一步约 0.1 毫秒，一帧最多走四步 */
    step(C, dt, g, kit) {
      const S = PACK_FINISH.sand.make(C, kit);
      for (let left = Math.min(dt, 1 / 15); left > 1e-4; left -= 1 / 60) PACK_SAND.move(S, Math.min(left, 1 / 60), g);
      return S.flow;
    },
    /** 正面画完接着画亮粉：先是落在画上的淡影子，再是浮在画前面的亮粉。U 是正面那些 uniform */
    after(C, U, kit) {
      if (U.uFoil <= 0) return;
      const { gl } = kit;
      const S = PACK_FINISH.sand.make(C, kit);
      const { buf, vao, prog } = PACK_SAND.tools(kit);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, S.data);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      gl.bindVertexArray(vao);
      const rim = U.uBox[0] - U.uIn[0];
      prog.set({ ...U, uRound: Math.max(U.uRound - rim, 0), uFade: U.uFoil * U.uAlpha });
      for (const shade of [1, 0]) {
        prog.set({ uShade: shade });
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, S.n);
      }
      gl.bindVertexArray(null);
    },
  },
});
