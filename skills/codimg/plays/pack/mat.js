/* 拆包台：一张铺在桌上的深色布垫，和东西落在它上面的影子。世界单位和镜头同 foil.js。
   垫子是一块往后仰的平面，上面的点用 (X, Y) 说：X 向右，Y 往远处，up 是离垫子多高。
   垫子不动，所以整块先画成一张贴图（清楚的、糊的各一张），每帧只用贴上去；手里拿着东西凑近看时换成糊的，像镜头对着近处 */
const packMat = (kit, { D, shade }) => {
  const { gl, mix, clamp } = kit;
  const TILT = 0.42; // 往后仰多少：站在桌边低头看的角度
  const [S, C] = [Math.sin(TILT), Math.cos(TILT)];
  const O = [0, -0.02, -0.75]; // 垫子正中在哪
  const LAMP = [-0.31, 0.5, 0.81]; // 投影子的灯：在左上方，偏高，影子才不会跑远
  const LIT = S * LAMP[1] + C * LAMP[2];
  const height = (y, z) => S * (y - O[1]) + C * (z - O[2]);

  /** 垫子上的一点 → 世界坐标 */
  const onto = (X, Y, up = 0) => [O[0] + X, O[1] + Y * C + up * S, O[2] - Y * S + up * C];
  /** 屏幕上的一点（世界单位，z = 0 那个平面上）指着垫子的哪里 */
  const under = (x, y) => {
    const t = (S * O[1] + C * (O[2] - D)) / (S * y - C * D);
    return [x * t - O[0], (y * t - O[1]) * C - (D * (1 - t) - O[2]) * S];
  };
  /** 一块 h 高、宽高比 a 的板子投在垫子上的影子：沿着灯光压扁到垫子上，离得越高越糊、越淡 */
  const cast = (a, { x, y, z, h, R }, alpha = 0.5, near = 0.01) => {
    const up = Math.max(0, height(y, z));
    const drop = ([x, y, z], k = (S * y + C * z) / LIT) => [x - LAMP[0] * k, y - LAMP[1] * k, z - LAMP[2] * k];
    const flat = [0, 3, 6].flatMap((i) => drop([R[i], R[i + 1], R[i + 2]]));
    const [cx, cy, cz] = drop([x, y, z], up / LIT);
    shade({ a }, { x: cx, y: cy, z: cz, h, R: flat }, { alpha: alpha / (1 + 1.6 * up), blur: near + 0.17 * up, dx: 0, dy: 0, edge: 0 });
  };

  /* 布垫：平纹织的布，印着封面那张画的走向当暗纹，四周一圈锁边的线；每包的位置印着一个浅框 */
  const BAKE = kit.prog(
    null,
    `${PACK_GL}
in vec2 v;out vec4 o;uniform sampler2D uLine;uniform vec3 uTone,uThread;uniform vec2 uHalf,uFit,uAt;uniform float uWide,uD,uDark;uniform vec4 uSlot[24];uniform int uSlots;
float noise2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float box(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
void main(){
 vec2 s=vec2((v.x-.5)*uWide,.5-v.y);const vec3 n=vec3(0.,${S.toFixed(5)},${C.toFixed(5)}),O=vec3(${O.map((v) => v.toFixed(3))});
 float t=dot(n,O-vec3(0.,0.,uD))/dot(n,vec3(s,-uD));vec3 P=vec3(0.,0.,uD)+t*vec3(s,-uD)-O;vec2 p=vec2(P.x,P.y*${C.toFixed(5)}-P.z*${S.toFixed(5)});
 float d=box(p,uHalf,.05),w=length(fwidth(p))*.7,on=clamp(.5-d/w,0.,1.);
 // 灯：左上方一团光照在垫子上，越往边上越暗
 vec2 e=p-uAt;float lamp=.27+1.4*exp(-dot(e*vec2(.8,1.),e*vec2(.8,1.))/.62);
 // 布：经线纬线一上一下，再有一点深浅不匀
 vec2 q=p*250.,f=abs(fract(q)-.5)*2.;float up=mod(floor(q.x)+floor(q.y),2.),near=1.-smoothstep(.35,.8,w*250.),yarn=mix(1.-f.x*f.x,1.-f.y*f.y,up)-.66;
 float cloth=1.+near*(yarn*.34+(hash(floor(q))-.5)*.16)+(noise2(p*9.)-.5)*.10+(noise2(p*46.)-.5)*.07;
 vec3 c=uTone*cloth;
 // 暗纹：封面那张画的走向，淡淡印在布上
 vec4 ln=texture(uLine,.5+vec2(p.x,-p.y)/(2.*uHalf)*uFit);float ink=smoothstep(.42,.62,ln.x)*ln.a;
 c*=1.+.34*ink*(.75+.25*yarn*near);
 // 每包的位置：一圈细线，四个角加粗
 for(int i=0;i<uSlots;i++){vec2 l=p-uSlot[i].xy,b=uSlot[i].zw;float k=box(l,b,.022),r=clamp(.5-(abs(k)-.0011)/w,0.,1.)*.5,a=clamp(.5-(abs(k)-.0028)/w,0.,1.)*step(b.x-.05,abs(l.x))*step(b.y-.05,abs(l.y));
  c+=uThread*max(r*.5,a)*.11*(1.+.4*yarn*near);}
 // 锁边：斜着绕过边的线，一股挨一股；垫子有厚度，朝着灯的边亮一点
 vec2 g=abs(p)-uHalf+.05;float round_=min(g.x,g.y)>0.?1.:0.,run=round_>0.?atan(g.y,g.x)*.05:(g.x>g.y?p.y:p.x),band=smoothstep(.0165+w,.0165-w,abs(d+.0165));
 float th=fract((run+d*.55)*92.),thw=min(fwidth((run+d*.55)*92.),1.),rope=mix(sqrt(max(4.*th*(1.-th),0.)),.78,smoothstep(.3,.9,thw));
 vec2 G=normalize(sign(p)*step(g.yx,g.xy)+1e-4);float bd=(d+.0165)/.0165,bend=clamp(1.-bd*bd,0.,1.);
 c=mix(c,uThread*(.10+.30*rope*(.45+.55*bend))*(1.+.25*dot(G,vec2(-.5,.8))),band*.9);
 float cut=(d+.036)/.006;c*=1.-.4*exp(-cut*cut); // 线勒进布里的一道沟
 // 垫子外面是桌面：更暗，挨着垫子的地方有一圈影子
 vec3 desk=uTone*.34*(1.+(noise2(vec2(p.x*3.,p.y*60.))-.5)*.35+(noise2(vec2(p.x*9.,p.y*210.))-.5)*.2)*(1.-.75*exp(-max(d,0.)/.03));
 c=mix(desk,c,on)*lamp*uDark;
 c*=1.-.45*smoothstep(.35,1.05,length(s*vec2(1.1/max(uWide,1.),1.)));
 c+=(hash(gl_FragCoord.xy)+hash(gl_FragCoord.xy+41.7)-1.)*1.4/255.;
 o=vec4(max(c,0.),1.);}`,
  );
  // 从页面底色化到垫子；spot 灯有多亮，far 对焦在近处几成，glow 亮相那一下垫子映上的颜色
  const LAY = kit.prog(
    null,
    `in vec2 v;out vec4 o;uniform sampler2D uMat,uSoft;uniform vec3 uPage,uGlow;uniform vec2 uAt;uniform float uStage,uSpot,uFar,uWide;
float hash(vec2 p){p=fract(p*vec2(.1031,.1030));p+=dot(p,p.yx+33.33);return fract((p.x+p.y)*p.x);}
void main(){vec2 u=vec2(v.x,1.-v.y),d=vec2((v.x-.5)*uWide,.5-v.y)-uAt;vec3 c=mix(texture(uMat,u).rgb,texture(uSoft,u).rgb,uFar)*uSpot;
 c+=uGlow*(.06+2.*c)*exp(-dot(d,d)/.16)+(hash(gl_FragCoord.xy)-.5)*1.2*uFar/255.;o=vec4(mix(uPage,c,uStage),1.);}`,
  );
  // 每包位置底下印的一行字：把那里的布印亮，布纹和灯光都还在
  const SIGN = kit.prog(
    `uniform vec4 uAt;uniform vec2 uView;uniform float uD;out vec2 q;
void main(){int k=gl_VertexID;vec2 c=vec2(k==1||k==2||k==4?1.:-1.,k==2||k==4||k==5?1.:-1.),p=uAt.xy+c*uAt.zw;q=vec2(c.x,-c.y)*.5+.5;
 vec3 w=vec3(${O.map((v) => v.toFixed(3))})+vec3(p.x,p.y*${C.toFixed(5)},-p.y*${S.toFixed(5)});gl_Position=vec4(w.xy*uView,0.,1.-w.z/uD);}`,
    `in vec2 q;out vec4 o;uniform sampler2D uText;void main(){o=vec4(vec3(2.6)*texture(uText,q).a,0.);}`,
  );
  const sharp = kit.target(2, 2);
  const small = kit.target(2, 2);
  let soft = null;
  let key = '';
  return {
    tilt: TILT,
    onto,
    under,
    height,
    cast,
    /** 铺好垫子。face 封面那张画（没有就先不印暗纹），tone 布的颜色，thread 线的颜色，slots 每包的位置 [X, Y, 半宽, 半高]，signs 位置底下的字 { at: 同上, text() 贴图 }。大小、颜色没变就不重铺 */
    spread({ face, tone, thread, slots = [], signs = [] }) {
      const now = [kit.W, kit.H, !!face, tone, slots, signs.map((g) => g.at)].join();
      if (now === key) return;
      key = now;
      // 垫子比看得见的地方小一圈：两边、远处露出一点桌面，近处伸出窗外
      const half = kit.W / kit.H / 2;
      const [, top] = under(0, 0.5 - 0.035);
      const [, low] = under(0, -0.56);
      const [side] = under(half - Math.min(0.03, half * 0.06), 0);
      const uHalf = [side, Math.max(top, -low)];
      const k = Math.min(1, Math.sqrt((kit.low ? 2e6 : 5e6) / (kit.W * kit.H)));
      const a = uHalf[0] / uHalf[1];
      const b = face ? face.w / face.h : a;
      sharp.size(kit.W * k, kit.H * k).bind();
      gl.disable(gl.BLEND);
      const list = slots.slice(0, 24);
      BAKE.full({ uLine: face ? face.line : small, uTone: tone, uThread: thread, uHalf, uFit: a > b ? [1, b / a] : [a / b, 1], uAt: [-0.16 * Math.min(1, half * 1.4), 0.16], uWide: kit.W / kit.H, uD: D, uDark: 1, uSlot: list.length ? list.flat() : [0, 0, 0, 0], uSlots: list.length });
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.DST_COLOR, gl.ONE);
      gl.bindVertexArray(null);
      for (const { at, text } of signs) SIGN.set({ uText: text(), uAt: at, uView: [(2 * kit.H) / kit.W, 2], uD: D }), gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.disable(gl.BLEND);
      small.size(sharp.w / 2, sharp.h / 2).bind();
      LAY.full({ uMat: sharp, uSoft: sharp, uPage: [0, 0, 0], uGlow: [0, 0, 0], uAt: [0, 0], uStage: 1, uSpot: 1, uFar: 0, uWide: 1 });
      soft = kit.soften(small, small.w, small.h, 3, 'pack-mat');
    },
    /** 画垫子：stage 0 是页面底色、1 是垫子 */
    draw({ page, stage, spot = 1, far = 0, glow = [0, 0, 0], at = [0, 0] }) {
      gl.disable(gl.BLEND);
      LAY.full({ uMat: sharp, uSoft: soft || sharp, uPage: page, uGlow: glow, uAt: at, uStage: stage, uSpot: spot, uFar: clamp(far), uWide: kit.W / kit.H });
    },
  };
};
