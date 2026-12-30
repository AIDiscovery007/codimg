/* 红包：一张洒了金的大红纸折成的信封，封舌从顶上折下来盖住口子，舌尖压着一枚火漆印。往上一掀，火漆先粘一下再脱开，封舌翻过去，露出里头的金衬。
   用法和 wrap.js 的锡纸包一样（set seam back front whole strip ready），play.js 里哪种包就用哪个；tear 在这里是封舌掀开了几成。
   世界单位和镜头同 foil.js，尺寸都按包身短边的一半（下面叫 u）折算，原点在包身正中，y 向上，z 朝着人。
   没有深度缓冲，先后自己排：背面那张 → 卡 → 正面那张 → 封舌和火漆；封舌翻过去以后，排到卡的后头。
   纸是在正侧面切一刀弯的：封舌从折线到舌尖分成一小段一小段，每段朝哪边斜在 bend() 里定，着色器照着摆 */
const packEnvelope = (kit, { D, seed = 1, sky }) => {
  const { gl, clamp, mix } = kit;
  const STEPS = 32; // 封舌顺着分几段
  const LAYERS = 14; // 火漆有厚度：一层层叠出来
  const [CARD, SOFT] = [0.885, 0.45]; // 卡叠占包身几成（同 wrap.js）；四边的坡，到了顶上要圆多宽
  const STICK = 0.13; // 掀到这里，火漆才脱开
  const sm = (a, b, x) => ((x = clamp((x - a) / (b - a))), x * x * (3 - 2 * x));

  /* ── 各处都用的 ── */
  const GLSL = `${PACK_GL}
${SKY_GL}
uniform vec2 uB,uView,uEdge;uniform vec3 uC,uLit,uGape;uniform vec4 uFat,uTongue,uShade;uniform mat3 uR;uniform float uD,uKey,uDim,uSweep; // uFat：半厚、一个 u 多大、一个像素多大（u）、纸翘几成；uGape：口子张开几成、往外鼓多少、里头的光多亮
const vec3 LAMPAT=vec3(-.9,1.45,1.7);
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float knee(float t){t=max(t,0.);float k=max(t-1.+${SOFT},0.);return t<1.+${SOFT}?t-k*k/(4.*${SOFT}):1.;}
// 封舌的边：两肩浅，到正中垂成一个圆尖。x 处的边离折线多远
float hem(float x){float t=min(abs(x)/uB.x,1.);return uTongue.x*mix(uTongue.y,1.,.5+.5*cos(PI*t));}
// 离边多远，里面是正的；肩上的角是圆的
float brim(vec2 p){float t=min(abs(p.x)/uB.x,1.),g=uTongue.x*(1.-uTongue.y)*.5*PI/uB.x*sin(PI*t),a=(hem(p.x)-p.y)/sqrt(1.+g*g),b=uB.x*.994-abs(p.x),k=max(.09-abs(a-b),0.)/.09;return min(a,b)-k*k*.0225;}
// 包身鼓起来多高：中间一片是平的，四边坡下去；整张纸有一点点不平
float wave(vec2 p){return sin(dot(p,vec2(1.1,2.1))+uKey*1.7)*.5+sin(dot(p,vec2(-2.3,1.2))+uKey*2.9)*.3+sin(dot(p,vec2(3.1,3.7))+uKey)*.2;}
float swell(vec2 p){vec2 t=(uB-abs(p))/uEdge;float a=knee(t.x),b=knee(t.y),m=min(a,b),k=max(.3-abs(a-b),0.)/.3;return uFat.x*max(m-k*k*.075,0.)+uFat.w*wave(p)*min(m,1.);}
// 口子：前面那张的上沿剪成一道浅弧
float lip(float x){float t=min(abs(x)/uB.x,1.);return uB.y-.03-uShade.w*(1.-t*t);}`;
  /** 光照在纸上、金上。n 法线，V 朝着人，sh 有多少光照得到 */
  const LIGHT = `
uniform sampler2D uPulp;uniform vec3 uInk,uGold,uWax;uniform vec4 uGlow;uniform float uFlip,uPearl;
float aa(float f){return clamp(.5+f/max(length(vec2(dFdx(f),dFdy(f))),1e-7),0.,1.);}
float lamp(vec3 P,vec3 n,out vec3 l){vec3 d=LAMPAT-P;float q=dot(d,d);l=d/sqrt(q);return (.5+.5*dot(n,l))*mix(1.,5.6/q,.8);}
// 纸浆：细纤维的坡度、深浅、一根根长丝。两套大小叠着，看不出是重复的
vec4 pulp(vec2 p){vec4 a=texture(uPulp,p*.43+uKey*.17),b=texture(uPulp,p.yx*1.13+uKey*.31+.5);return vec4((a.xy+b.xy-1.)*2.,a.z*.6+b.z*.4,a.w);}
// 金：亮处发白，暗处是深琥珀色，不是把一种黄调暗。x 有多亮
vec3 aurum(vec3 g,float x){vec3 low=g*g*vec3(.36,.38,.46);return x<.5?mix(low,g,smoothstep(0.,1.,x*2.)):mix(g,vec3(1.,.96,.80),clamp((x-.5)*1.25,0.,1.));}
vec3 sheet(vec3 ink,vec3 P,vec3 n,vec3 V,float sh){vec3 l;float d=lamp(P,n,l)*sh,gloss=sky(reflect(-V,n),.8),fr=pow(1.-max(dot(n,V),0.),4.);
 vec3 c=ink*(.24+.86*d*d+.30*gloss*mix(.5,1.,sh))+vec3(1.,.90,.82)*gloss*(.028+.12*fr)*sh;
 if(uPearl>0.){vec3 h=normalize(l+V);float x=.04+.40*d*d+.55*gloss*mix(.5,1.,sh)+.30*pow(max(dot(n,h),0.),9.)*sh;c=mix(c,aurum(min(ink*1.18,1.),x*(1.+.5*fr)),uPearl);} // 珠光纸：跟着光走一片亮
 return c;}
// 一道光从左上往右下扫过烫金和火漆：从这儿掀
float swipe(vec2 p){float x=(p.x+p.y*.55-uSweep)/.13;return exp(-x*x);}
// 金箔：亮不亮全看照见了什么
vec3 leaf(vec3 P,vec3 n,vec3 V,float rough,float sh){vec3 l;float d=lamp(P,n,l)*sh,e=sky(reflect(-V,n),rough),fr=pow(1.-max(dot(n,V),0.),3.);
 vec3 h=normalize(l+V);float hot=pow(max(dot(n,h),0.),mix(90.,14.,clamp(rough*2.,0.,1.)))*sh;
 return aurum(uGold,(.05+.34*d*d+e*.80*mix(.45,1.,sh)+hot*.5)*(1.+.6*fr));}
// 洒金：一片片撕碎的金箔，大小悬殊，各朝各的方向。出：盖住几成、这一片自己的两个数
vec3 fleck(vec2 p,float cell,float key,float some,vec2 size){vec2 g=p/cell,b=floor(g-.5);vec3 best=vec3(0.);float px=uFat.z;
 for(int i=0;i<4;i++){vec2 c=b+vec2(i&1,i>>1);float r=hash(c+key),a=hash(c+key+17.3),k=hash(c+key+41.9);if(r>some)continue;
  vec2 d=(g-c-.5-(vec2(a,k)-.5)*.7)*cell;float s=mix(size.x,size.y,pow(r/some,5.));if(dot(d,d)>s*s*4.)continue;float e=-1.;
  for(int j=0;j<5;j++){float t=a*TAU+float(j)*1.2566+(hash(c+key+float(j)*3.1)-.5)*1.2;e=max(e,dot(d,vec2(cos(t),sin(t)))-s*(.35+.75*hash(c+key+float(j)*7.7)));}
  float on=clamp(.5-e/px,0.,1.);if(on>best.x)best=vec3(on,a,k);}
 return best;}
// 大红纸：p 是摊平了的那张纸上的位置。emb 压出来的坡度，gild 烫金盖住几成
vec3 redpaper(vec2 p,vec3 P,vec3 N,vec3 T,vec3 U,vec3 V,vec2 emb,float gild,float glint,float sh){
 vec4 w=pulp(p);float near=1.-smoothstep(.006,.02,uFat.z);vec2 rough=w.xy*mix(.14,.30,near);
 vec3 n=normalize(N-T*(rough.x+emb.x)-U*(rough.y+emb.y));
 vec3 ink=uInk*(.88+.24*w.z)*(1.+.07*(w.w-.3));vec3 c=sheet(ink,P,n,V,sh);
 float thick_=n2(p*1.7+uKey*3.);vec3 f=fleck(p,.15,uKey+3.,.40+.50*thick_,vec2(.0035,.029)),g=fleck(p+7.7,.055,uKey+9.,.25+.45*thick_,vec2(.0016,.0068));if(g.x>f.x)f=g;
 if(f.x>0.){vec2 lean=(f.yz-.5)*.8;vec3 m=normalize(N-T*(lean.x+w.x*.30)-U*(lean.y+w.y*.30));c=mix(c,leaf(P,m,V,.05,sh),f.x);}
 if(gild>0.){vec3 m=normalize(N-T*(emb.x+w.x*.10)-U*(emb.y+w.y*.10));c=mix(c,leaf(P,m,V,.06,sh)+vec3(1.,.86,.55)*glint,gild);}
 return c;}
// 金衬：哑金的底，套着一层铜钱纹，钱纹是亮的
float coins(vec2 p,out vec2 dir){p/=.135;vec2 b=floor(p);float best=9.;dir=vec2(0.);
 for(int y=-1;y<=2;y++)for(int x=-1;x<=2;x++){vec2 c=b+vec2(x,y);if(mod(c.x+c.y,2.)>.5)continue;vec2 d=p-c;float l=length(d),e=abs(l-1.);if(e<best)best=e,dir=d/max(l,1e-3)*sign(l-1.);}
 return best*.135;}
vec3 lining(vec2 p,vec3 P,vec3 N,vec3 T,vec3 U,vec3 V,float sh){vec4 w=pulp(p*1.3+5.);vec2 dir;float d=coins(p,dir),px=uFat.z,line=smoothstep(.0085+px,.0085-px*.3,d),in_=line*(1.-smoothstep(.002,.0085,d));
 vec3 n=normalize(N-T*(w.x*.22+dir.x*in_*.5)-U*(w.y*.22+dir.y*in_*.5));
 vec3 c=mix(leaf(P,n,V,.34,sh)*.74,leaf(P,n,V,.05,sh)*1.12,line*.85);return c*(.91+.18*w.z);}
vec3 finish(vec3 c){float hi=max(c.r,max(c.g,c.b));if(hi>.8)c*=(.8+(1.-exp(-(hi-.8)*1.6))*.17)/hi;return (c+(hash(gl_FragCoord.xy)-.5)/255.)*uDim;}
// 封舌和火漆落在包身上的影子：顺着灯光往回找，碰不碰得到它们。uShade：封舌整个掀起来的角度、离包身多高、火漆在哪、（口子的弧）
float veil(vec2 p){float d=uB.y-p.y,c=cos(uShade.x),s=sin(uShade.x),z=uLit.z*c+uLit.y*s;if(z<.05||uLit.z<.05)return 1.;
 float k=(d*s+uShade.y*c)/z,at=abs(c)>.5?(d-k*uLit.y)/c:(k*uLit.z-uShade.y)/s;if(k<0.||at<-.02)return 1.;vec2 q=vec2(p.x+k*uLit.x,at);
 float soft=.012+.30*k,e=max(brim(q),uTongue.w-length(vec2(q.x,q.y-uShade.z)));return 1.-smoothstep(-soft,soft*.6,e)*mix(.62,.38,clamp(k*1.6,0.,1.))*smoothstep(-.02,.03,at);}`;

  /* ── 形状 ── */
  const GRID = `int k=gl_VertexID%6,c=gl_VertexID/6;ivec2 d=ivec2(k==1||k==2||k==4?1:0,k==2||k==4||k==5?1:0);vec2 g=vec2(ivec2(c%uGrid.x,c/uGrid.x)+d)/vec2(uGrid);`;
  const CAST = `vP=w;gl_Position=vec4(w.xy*uView,0.,1.-w.z/uD);`;
  /** 正面、背面那张。网格往四边挤：坡在那儿 */
  const PANEL = `
float bow(vec2 p){float t=min(abs(p.x)/uB.x,1.);return (1.-t*t)*exp(-max(uB.y-p.y,0.)*2.4);} // 口子张开：上沿往外鼓
float height(vec2 p){return uSide>0.?mix(swell(p),max(swell(p),uFat.x*knee((uB.x-abs(p.x))/uEdge.x)),uGape.x*smoothstep(-.4*uB.y,.6*uB.y,p.y))+uGape.y*bow(p):-swell(p)*step(p.y,uB.y)-uGape.y*.25*bow(p)*smoothstep(0.,.3,uB.y-p.y);}`;
  const VS = `${GLSL}
uniform ivec2 uGrid;uniform float uSide;out vec2 vQ;out vec3 vP;
${PANEL}
void main(){${GRID}vec2 t=g*2.-1.;t=sign(t)*(1.-pow(1.-abs(t),vec2(1.6)));vec2 p=t*(uB+uFat.z*1.5);vQ=p;
 vec3 w=uC+uR*vec3(p,height(p))*uFat.y;${CAST}}`;
  /** 封舌：横着照包身的宽，竖着从折线排到边上 */
  const FOLD = `uniform vec4 uFold[${STEPS + 1}]; // 一段段的：y、z、朝哪边斜、合着的时候底下鼓多高
vec4 fold(float s){float f=clamp(s/uTongue.z*${STEPS}.,0.,${STEPS}.-.001);int i=int(f);return mix(uFold[i],uFold[i+1],f-float(i));}`;
  const recipes = {
    /** 正面那张 */
    front: () => [
      VS,
      `${GLSL}${LIGHT}
uniform float uSide;in vec2 vQ;in vec3 vP;out vec4 o;
${PANEL}
void main(){vec2 p=vQ;float e=.004;vec3 V=normalize(vec3(0.,0.,uD)-vP),a=vec3(e,0.,height(p+vec2(e,0.))-height(p)),b=vec3(0.,e,height(p+vec2(0.,e))-height(p)),N=uR*normalize(cross(a,b)),T=uR*normalize(a),U=uR*normalize(b);
 vec2 q=uB-abs(p);float r=.035,side=p.y<0.?(q.x<r&&q.y<r?r-length(r-q):min(q.x,q.y)):q.x,top=lip(p.x)-p.y,al=aa(side)*aa(top);
 float sh=veil(p);vec3 c=redpaper(vec2(p.x*uFlip,p.y),vP,N,T,U,V,vec2(0.),0.,0.,sh);
 c*=1.-.30*exp(-side/.02);                                            // 折边：纸在这里转过去
 c=mix(c,uInk*1.5+.10,.55*uGape.x*smoothstep(uFat.z*2.2,uFat.z*.6,top)); // 剪开的边露着纸芯
 c+=uGlow.rgb*uGape.z*(.55*exp(-top/.03)+.16*exp(-top/.22));
 o=vec4(finish(c)*al,al);}`,
    ],
    /** 背面那张，从背后看：一整张没有接缝的纸，封舌就是它伸出去的那一截；偏下烫着一个小小的 logo */
    back: () => [
      VS,
      `${GLSL}${LIGHT}
uniform float uSide;uniform sampler2D uPrint;in vec2 vQ;in vec3 vP;out vec4 o;
${PANEL}
void main(){vec2 p=vQ;float e=.004;vec3 V=normalize(vec3(0.,0.,uD)-vP),a=vec3(e,0.,height(p+vec2(e,0.))-height(p)),b=vec3(0.,e,height(p+vec2(0.,e))-height(p)),N=-uR*normalize(cross(a,b)),T=uR*normalize(a),U=uR*normalize(b);
 vec2 q=uB-abs(p);float r=.035,side=p.y<0.&&q.x<r&&q.y<r?r-length(r-q):min(q.x,q.y),al=aa(side);
 vec2 at=vec2(.5-p.x/uB.x*.5,.5-p.y/uB.y*.5);
 vec3 c=redpaper(vec2(-p.x*uFlip,p.y+9.),vP,N,T,U,V,vec2(0.),texture(uPrint,at).a,0.,1.);c*=1.-.30*exp(-side/.02);
 o=vec4(finish(c)*al,al);}`,
    ],
    /** 背面那张朝里的一面：从口子里看得见的金衬，越往里越暗 */
    inner: () => [
      VS,
      `${GLSL}${LIGHT}
uniform float uSide;in vec2 vQ;in vec3 vP;out vec4 o;
${PANEL}
void main(){vec2 p=vQ;float e=.004;vec3 V=normalize(vec3(0.,0.,uD)-vP),a=vec3(e,0.,height(p+vec2(e,0.))-height(p)),b=vec3(0.,e,height(p+vec2(0.,e))-height(p)),N=uR*normalize(cross(a,b)),T=uR*normalize(a),U=uR*normalize(b);
 float al=aa(uB.x-abs(p.x))*aa(uB.y+uFat.z-p.y),deep=max(lip(p.x)-p.y,0.),lit=exp(-max(uB.y-p.y,0.)*2.2);
 vec3 c=lining(p,vP,N,T,U,V,lit)*(.25+.75*lit)*exp(-deep*7.);c+=uGlow.rgb*uGape.z*(.30+.55*exp(-abs(p.y-lip(p.x))/.10));
 o=vec4(finish(c)*al,al);}`,
    ],
    /** 封舌。uIn：看的是里子（金衬，四周留一圈红纸边）还是外头（红纸，边上烫一粗一细两道金线） */
    flap: () => [
      `${GLSL}
${FOLD}
uniform ivec2 uGrid;out vec2 vQ;out vec3 vP,vN,vU;
void main(){${GRID}float x=(g.x*2.-1.)*(uB.x+uFat.z);float s=(1.-g.y)*(hem(x)+uFat.z*3.5)-uFat.z*1.5;vec4 f=fold(max(s,0.));if(s<0.)f.xy-=vec2(cos(f.z),-sin(f.z))*s;float side=knee((uB.x-abs(x))/uEdge.x),ex=(knee((uB.x-abs(x)+.004)/uEdge.x)-side)/.004*sign(x);
 vec3 T=normalize(vec3(1.,0.,ex*f.w)),U=vec3(0.,cos(f.z),-sin(f.z));vQ=vec2(x,s);vN=uR*normalize(cross(T,U));vU=uR*U;
 vec3 w=uC+uR*vec3(x,f.x,f.y-(1.-side)*f.w)*uFat.y;${CAST}}`,
      `${GLSL}${LIGHT}
uniform int uIn;in vec2 vQ;in vec3 vP,vN,vU;out vec4 o;
void main(){vec2 p=vQ;float e=brim(p),al=aa(e)*aa(p.y);if(al<=0.)discard;vec3 V=normalize(vec3(0.,0.,uD)-vP),N=normalize(vN),U=normalize(vU-N*dot(N,vU)),T=cross(U,N),c;float px=uFat.z;
 float cut=smoothstep(px*2.4,px*.5,e);
 if(uIn==1){float in_=e-.055,on=aa(in_);vec3 M=-N;float lit=exp(-p.y*1.6);vec2 at=vec2(p.x,uB.y+p.y);
  c=mix(sheet(uInk*.92,vP,M,V,1.),lining(at,vP,M,T,U,V,1.)*(1.-.35*exp(-max(in_,0.)/.012)),on);
  c+=uGlow.rgb*uGape.z*(.05+.30*lit)*mix(.5,1.,on)*(.35+c);c*=1.-.45*exp(-p.y/.035);c=mix(c,uInk*1.35+.08,.6*cut);}
 else{ // 一粗一细两道烫金
  float a=abs(e-.052)-.0075,b=abs(e-.078)-.0022,w1=clamp(.5-a/px,0.,1.),w2=clamp(.5-b/px,0.,1.)*clamp(.0044/px,.35,1.),gild=max(w1,w2);
  vec2 k=vec2(brim(p+vec2(.004,0.))-e,-(brim(p+vec2(0.,.004))-e))/.004;vec2 emb=k*(-.55*exp(-pow((e-.0445)/.004,2.))+.55*exp(-pow((e-.0595)/.004,2.)));
  float bend_=exp(-p.y/.016);vec3 M=normalize(N+U*bend_*.9); // 折线上纸是圆着转过去的
  c=redpaper(vec2(p.x*uFlip,uB.y+p.y+3.),vP,M,T,U,V,emb,gild,swipe(vec2(p.x,uB.y-p.y)),1.);c*=1.-.22*exp(-e/.012);c=mix(c,uInk*1.5+.12,.65*cut);}
 o=vec4(finish(c)*al,al);}`,
    ],
    /** 火漆：一层层叠出厚度，每层照高低图裁。uAt：正中在哪、印面朝哪、哪边是上 */
    seal: () => [
      `${GLSL}
uniform vec3 uAt,uUp,uOut;uniform float uTall;out vec2 vQ;out vec3 vP;out float vH;
void main(){int k=gl_VertexID;vec2 c=vec2(k==1||k==2||k==4?1.:-1.,k==2||k==4||k==5?1.:-1.)*1.12;vH=float(gl_InstanceID)/${LAYERS - 1}.*uTall;vQ=c;
 vec3 w=uC+uR*(uAt+(vec3(c.x,0.,0.)+uUp*c.y+uOut*vH)*uTongue.w)*uFat.y;${CAST}}`,
      `${GLSL}${LIGHT}
uniform sampler2D uSeal;uniform vec3 uUp,uOut;uniform float uShine;in vec2 vQ;in vec3 vP;in float vH;out vec4 o;
void main(){vec2 uv=vQ/2.24+.5;vec4 s=texture(uSeal,uv);vec3 V=normalize(vec3(0.,0.,uD)-vP),N=uR*uOut,X=uR*vec3(1.,0.,0.),Y=uR*uUp;
 float al=vH>0.?clamp(.5+(s.z-vH)/max(fwidth(s.z),1e-4),0.,1.):clamp(.5+s.z/max(length(fwidth(vQ))*.5,1e-4),0.,1.);if(al<=0.)discard;
 if(dot(N,V)<0.){vec4 w=pulp(vQ*.7);float r=length(vQ),fuzz=smoothstep(.56,.80,n2(vQ*5.+uKey)*.5+w.z*.35+w.w*.35)*smoothstep(.88,.55,r);vec3 l;float d=lamp(vP,normalize(-N+X*(w.x*.25+vQ.x*.35*smoothstep(.6,1.,r))+Y*(w.y*.25+vQ.y*.35*smoothstep(.6,1.,r))),l);
  vec3 c=mix(mix(uWax*(.2+.6*d*d),aurum(uWax,.02+.30*d*d*d+.05*w.z),uShine),sheet(uInk*.8,vP,-N,V,1.),fuzz*.7);c+=uGlow.rgb*uGape.z*.10;o=vec4(finish(c)*al,al);return;} // 背面：粘过纸的一面，哑的，带着几块扯下来的红纸
 vec2 g=vQ*46.;vec2 mica=vec2(hash(floor(g)),hash(floor(g)+31.7))-.5;float near=1.-smoothstep(.2,.6,length(fwidth(g)));
 vec3 n=normalize(N-X*s.x-Y*s.y),m=normalize(n+(X*mica.x+Y*mica.y)*.34*near),l;float d=lamp(vP,n,l),wide=length(fwidth(n))*.6,fr=pow(1.-max(dot(n,V),0.),3.);
 vec3 R=reflect(-V,n),h=normalize(l+V);float env=sky(R,.045+wide),broad=sky(R,.4+wide),hot=pow(max(dot(n,h),0.),70.),pearl=pow(max(dot(m,h),0.),40.);
 float pit=clamp(1.-s.w*7.,.35,1.);
 float top=smoothstep(.10,.135,s.z)*step(length(vQ),.72);
 vec3 metal=aurum(uWax,((.05+.56*d*d*d)*mix(.88,1.14,top)+env*.62+broad*.20+pearl*.26+hot*.6)*pit*(1.+.5*fr))+vec3(1.,.86,.55)*swipe(vec2(vQ.x*uTongue.w,uB.y-uShade.z+vQ.y*uTongue.w))*.55*pit;
 vec3 resin=uWax*(.20+.95*d*d)*pit+uWax*broad*.35+vec3(1.,.90,.84)*(env*(.20+.5*fr)+hot*.6+pearl*.05);
 vec3 c=mix(resin,metal,uShine);o=vec4(finish(c)*al,al);}`,
    ],
    /** 口子里漏出来的光：往上散开的一片柔光，只加亮 */
    beam: () => [
      `${GLSL}
out vec2 vQ;void main(){vec2 g=vec2(gl_VertexID&1,gl_VertexID>>1),p=mix(vec2(-uB.x-1.6,uB.y-.5),vec2(uB.x+1.6,uB.y+2.6),g);vec3 w=uC+uR*vec3(p,0.)*uFat.y;vQ=p;gl_Position=vec4(w.xy*uView,0.,1.-w.z/uD);}`,
      `${GLSL}
in vec2 vQ;out vec4 o;uniform vec4 uGlow;
void main(){vec2 e=vec2(vQ.x,vQ.y-uB.y+.10);float up=max(e.y,0.),wide=uB.x*(.62+.24*up)+.03,x=e.x/wide,ray=.78+.44*n2(vec2(atan(e.x,e.y+1.3*uB.x)*8.,uKey)),b=exp(-x*x*1.7)*(exp(-up/.55)*.24+exp(-up/.12)*.20)*smoothstep(-.30,.02,e.y)*ray;
 vec3 c=uGlow.rgb*uGape.z*b;c+=(hash(gl_FragCoord.xy)-.5)/255.*step(1e-4,b);o=vec4(max(c,0.)*uDim,0.);}`,
    ],
  };
  const made = {};
  const shader = (name) => (made[name] ||= kit.prog(...recipes[name]()));

  /* ── 建一次就够的图 ── */
  /** 画到自己的离屏图上，画完把帧缓冲、视口、混合原样还回去 */
  const aside = (fn) => {
    const [fb, box, blend] = [gl.getParameter(gl.FRAMEBUFFER_BINDING), gl.getParameter(gl.VIEWPORT), gl.isEnabled(gl.BLEND)];
    gl.disable(gl.BLEND);
    const out = fn();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.viewport(...box);
    if (blend) gl.enable(gl.BLEND);
    return out;
  };
  /** 纸浆：六个方向的长纤维压在一起，底下垫着两层絮。四边对得上，能一直铺下去。红绿是坡度，蓝是深浅，透明度是一根根长丝 */
  let pulp = null;
  const makePulp = () =>
    (pulp ||= aside(() => {
      const n = kit.low ? 768 : 1024;
      const T = kit.target(n, n, { filter: 'mip' });
      T.bind();
      kit
        .prog(
          null,
          `${PACK_GL}
out vec4 o;uniform float uSize;
float tile(vec2 p,vec2 m,float k){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
#define H(a) hash(mod(i+a,m)+k)
 return mix(mix(H(vec2(0,0)),H(vec2(1,0)),f.x),mix(H(vec2(0,1)),H(vec2(1,1)),f.x),f.y);}
// 一把纤维：在格子上斜着拉开的噪声。方向是整数格子的斜线，所以铺起来接得上
float strand(vec2 u,vec2 a,vec2 b,vec2 m,float k){float bent=(tile(u*8.,vec2(8.),k)-.5)*.05;vec2 q=vec2(dot(u,a)+bent,dot(u,b)+bent);return tile(q*m,vec2(m),k);}
float pile(vec2 u,out float hair){float h=0.;hair=0.;
 for(int i=0;i<6;i++){vec2 a=i==0?vec2(1,0):i==1?vec2(0,1):i==2?vec2(1,1):i==3?vec2(-1,1):i==4?vec2(2,1):vec2(-1,2),b=vec2(-a.y,a.x);
  float s=smoothstep(.70,.96,strand(u,a,b,floor(vec2(17.,330.)/length(a)),float(i)*13.+2.));h+=s*.55;hair=max(hair,s);h+=.30*strand(u,a,b,floor(vec2(30.,460.)/length(a)),float(i)*7.+61.);}
 return h+.9*tile(u*26.,vec2(26.),5.)+.45*tile(u*90.,vec2(90.),9.);}
void main(){vec2 u=gl_FragCoord.xy/uSize;float e=1./uSize,a,b,c=pile(u,a),x=pile(u+vec2(e,0.),b)-c,y=pile(u+vec2(0.,e),b)-c;
 float tone=.5*tile(u*5.,vec2(5.),3.)+.3*tile(u*13.,vec2(13.),4.)+.2*tile(u*41.,vec2(41.),6.);o=vec4(clamp(vec2(x,y)*.9,-1.,1.)*.5+.5,tone,a);}`,
        )
        .full({ uSize: n });
      const t = T.t.mips();
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.REPEAT);
      const sharp = gl.getExtension('EXT_texture_filter_anisotropic');
      if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 4);
      return t;
    }));
  const seals = new Map();
  /** 一枚火漆：滴下来一摊，边上挤出一圈不匀的唇，正中是印章压平的底，字是凸的。出：坡度、高低、凹进去多深。长度以火漆的半径为 1 */
  const makeSeal = (mark, key) => {
    const id = mark.id + '|' + key;
    if (seals.has(id)) return seals.get(id);
    const n = kit.low ? 448 : 640;
    const cv = Object.assign(document.createElement('canvas'), { width: n, height: n });
    const c = cv.getContext('2d');
    c.fillStyle = '#000';
    c.fillRect(0, 0, n, n);
    // 印面是个圆：方的字顶到圆的 0.62，长条的横着放得宽一点
    const [w, h] = [mark.w, mark.h];
    const s = (0.625 * 2) / Math.hypot(w, h) / (1 - 0.12 * Math.min(1, Math.abs(Math.log(w / h))));
    const px = n / 2.24;
    mark.fill(c, n / 2 - (w * s * px) / 2, n / 2 - (h * s * px) / 2, w * s * px, '#fff');
    const t = aside(() => {
      const flat = kit.tex(n, n, { data: cv });
      const blur = kit.prog(null, `out vec4 o;uniform sampler2D uSrc;uniform vec2 uDir;uniform float uSize;void main(){vec2 v=gl_FragCoord.xy/uSize;vec4 s=vec4(0.);float w=0.;for(int i=-12;i<=12;i++){float g=exp(-float(i*i)/50.);s+=texture(uSrc,v+uDir*float(i)/uSize)*g;w+=g;}o=s/w;}`);
      const [a, b, d] = [0, 1, 2].map(() => kit.target(n, n, { format: 'rgba16f' }));
      const k = n / 512;
      const round = (src, to, r) => (a.bind(), blur.full({ uSrc: src, uDir: [(r * k) / 5, 0], uSize: n }), to.bind(), blur.full({ uSrc: a, uDir: [0, (r * k) / 5], uSize: n }));
      round(flat, b, 2.4);
      round(b, d, 7);
      const T = kit.target(n, n, { format: 'rgba16f' });
      T.bind();
      kit
        .prog(
          null,
          `${PACK_GL}
out vec4 o;uniform sampler2D uThin,uWide;uniform float uSize,uKey;
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float H(vec2 p){float r=length(p),t=atan(p.y,p.x);vec2 c=vec2(cos(t),sin(t));
 float edge=.965+.075*(n2(c*1.5+uKey)-.5)*2.+.022*(n2(c*4.2+uKey*2.)-.5)*2.,e=edge-r;if(e<=0.)return e;
 float body=.125*sqrt(clamp(1.-pow(1.-min(e/.15,1.),2.),0.,1.)),roll=n2(c*2.1+uKey*3.+5.);
 body+=(.030+.050*roll)*exp(-pow((r-.865)/(.045+.025*roll),2.))+.006*sin(p.x*7.+uKey)*sin(p.y*8.+uKey*2.);
 float die=smoothstep(.800,.765,r),base=.070+.0045*(sin(p.x*5.1+p.y*2.3+uKey)+sin(p.y*6.3-p.x*3.1+uKey*2.)+.6*sin(p.x*9.7+p.y*8.1+uKey*3.));
 // 印面：两圈细线，字的边是圆的，里面微微鼓着
 float ring=.026*smoothstep(.019,.005,abs(r-.722));
 vec2 v=p/2.24+.5;v.y=1.-v.y;float ch=.62*texture(uThin,v).r+.38*texture(uWide,v).r;
 return mix(body,base+ring+.080*ch,die);}
void main(){vec2 p=(gl_FragCoord.xy/uSize-.5)*2.24;float e=2.24/uSize,h=H(p),x=H(p+vec2(e,0.))-H(p-vec2(e,0.)),y=H(p+vec2(0.,e))-H(p-vec2(0.,e)),m=0.;
 for(int i=0;i<12;i++){float a=float(i)*.5236;m+=max(H(p+vec2(cos(a),sin(a))*(i%2==0?.05:.025)),0.);}
 o=vec4(vec2(x,y)/(2.*e),h,max(m/12.-h,0.));}`,
        )
        .full({ uThin: b, uWide: d, uSize: n, uKey: key });
      for (const x of [flat, a.t, b.t, d.t]) x.drop();
      return T.t;
    });
    seals.set(id, t);
    return t;
  };

  let P = null;
  let G = null;
  const folds = new Float32Array((STEPS + 1) * 4);
  const world = ([x, y, z]) => [P.R[0] * x + P.R[3] * y + P.R[6] * z, P.R[1] * x + P.R[4] * y + P.R[7] * z, P.R[2] * x + P.R[5] * y + P.R[8] * z];
  const knee = (t) => ((t = Math.max(t, 0)), t < 1 + SOFT ? t - Math.max(t - 1 + SOFT, 0) ** 2 / (4 * SOFT) : 1);
  const steep = (t) => (t < 0 || t > 1 + SOFT ? 0 : 1 - Math.max(t - 1 + SOFT, 0) / (2 * SOFT));
  /** 封舌现在怎么弯。t 掀开了几成，返回一段段的 [y, z, 朝哪边斜, 合着时底下多高]；斜 0 是贴着包身往下垂，π 是翻到顶上去 */
  const bend = (t, out = folds) => {
    const { L, S, h, Ly, By } = G;
    const q = clamp((t - STICK) / (1 - STICK));
    const stuck = sm(0, STICK, t) * (1 - sm(STICK, STICK + 0.07, t)); // 火漆还粘着：纸先拱起来
    const swing = 0.2 * Math.exp(-3.4 * P.after) * Math.sin(10.5 * P.after) * (t >= 1); // 翻过去以后弹两下
    const hinge = mix(2.62, 3.02, sm(0.5, 0, P.full)) * sm(0, 1, q * 0.93 + 0.07 * q * q) + swing;
    const curl = 1.35 * Math.sin(Math.PI * q ** 0.75) - 0.16 * q; // 手捏着舌尖：尖先翻过来，折线后跟上
    const at = (s) => Math.atan((h * steep(s / Ly)) / Ly) * (1 - sm(0, 0.35, q)) + hinge + curl * Math.min(s / L, 1) ** 1.5 + stuck * 0.42 * Math.sin(2 * Math.PI * Math.min(s / (L * 0.8), 1));
    let [y, z] = [By, 0];
    const ds = S / STEPS;
    for (let i = 0; i <= STEPS; i++) {
      const s = i * ds;
      out.set([y, z + (0.006 + 0.01 * (s / L) ** 2) * (1 - q), at(s), h * knee(s / Ly) * (1 - sm(0, 0.5, q))], i * 4);
      const a = at(s + ds / 2);
      y -= Math.cos(a) * ds;
      z += Math.sin(a) * ds;
    }
    return out;
  };
  /** 封舌上离折线 s 的一点 */
  const tongue = (s, f = folds) => {
    const k = Math.min((s / G.S) * STEPS, STEPS - 1e-3);
    const i = Math.floor(k);
    return [0, 1, 2, 3].map((c) => mix(f[i * 4 + c], f[i * 4 + 4 + c], k - i));
  };
  const GRIDS = { near: [22, 24], far: [12, 12] };
  const common = () => ({
    uB: G.B, uEdge: [G.Lx, G.Ly], uFat: [G.h, G.u, G.px, 0.006], uGape: [G.open, 0.2 * G.open, G.lit], uTongue: [G.L, G.shoulder, G.S, G.r], uShade: [G.lift, G.gap, G.at, G.dip], uKey: P.seed * 1.31 + (P.cover?.turn || 0) * 0.37,
    uView: [(2 * kit.H) / kit.W, 2], uD: D, uR: P.R, uC: [P.x, P.y, P.z], uLit: G.light, uSky: sky, uPulp: pulp, uInk: P.cover.ink, uGold: P.cover.gold, uWax: P.cover.wax, uShine: P.cover.shine, uPearl: P.cover.pearl, uGlow: [...P.glow, 1], uSweep: P.sweep == null ? 99 : mix(-1.7, 1.9, P.sweep) * G.B[0], uFlip: P.flip ? -1 : 1, uDim: P.dim, uFold: folds,
  }); // prettier-ignore
  const blend = () => (gl.enable(gl.BLEND), gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA), gl.bindVertexArray(null));
  /** 画一张网格，只画朝着人的：out 1 要朝外（z 正）的那面，-1 要朝里的 */
  const mesh = (name, out, values) => {
    blend();
    const grid = GRIDS[P.far ? 'far' : 'near'];
    gl.enable(gl.CULL_FACE);
    gl.frontFace(out > 0 ? gl.CCW : gl.CW);
    shader(name).set({ ...common(), uGrid: grid, ...values });
    gl.drawArrays(gl.TRIANGLES, 0, grid[0] * grid[1] * 6);
    gl.disable(gl.CULL_FACE);
    gl.frontFace(gl.CCW);
  };
  const flap = () => {
    const [y, z, a] = tongue(G.at);
    const [up, out] = [[0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]]; // prettier-ignore
    const at = [0, y + out[1] * 0.004, z + out[2] * 0.004];
    const [n, c] = [world(out), world(at.map((v) => v * G.u))];
    const faces = n[2] * (D - P.z - c[2]) - n[0] * (P.x + c[0]) - n[1] * (P.y + c[1]) > 0; // 印面朝不朝着人
    const wax = () => {
      blend();
      shader('seal').set({ ...common(), uSeal: P.cover.seal, uAt: at, uUp: up, uOut: out, uTall: 0.2 });
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, faces ? LAYERS : 1);
    };
    mesh('flap', 1, { uIn: 0 });
    if (!faces) wax();
    mesh('flap', -1, { uIn: 1 });
    if (faces) wax();
  };
  /** 里面 n 张时整包有多厚，单位是包身短边的一半（同 wrap.js） */
  const thick = (n) => 0.012 + 0.0155 * n;
  return {
    up: true, // 往上掀，不是横着撕
    thick,
    /** 一个红包的料子。mark 火漆上的字或 logo（cover.js 的 emblem），paper gold wax 三样颜色，shine 火漆有几成像金属，pearl 纸有几成珠光，turn 每包错开一点 */
    coat({ kind, paper, gold, wax, shine, pearl = 0, turn = 0 }, { px, mark }) {
      makePulp();
      return { kind, ink: paper, gold, wax, shine, pearl, turn, px, seal: makeSeal(mark, 1.7 + turn), drop() {} };
    },
    /** 这一帧的样子，和 wrap.js 的 set() 一样；只用得着这几样：摆在哪、怎么转、多大、里面几张、cover（coat() 给的）、full、tear、open、light、glow、dim、far、seed，
        after 封舌翻过去以后过了几秒 */
    set(p) {
      P = { x: 0, y: 0, z: 0, cards: 5, full: 1, flip: false, ink: null, far: false, seed, tear: 0, open: 0, light: 0, glow: [1, 0.86, 0.6], dim: 1, after: 9, ...p };
      const u = Math.min(P.w, P.h) / 2;
      const B = [P.w / 2 / u, P.h / 2 / u];
      const h = (thick(P.cards) / 2) * mix(0.25, 1, P.full);
      const L = 0.8 * B[1];
      const r = 0.34 * Math.min(1, B[1] / 1.1);
      const at = L - 0.04;
      const R = P.R;
      const lamp = [-0.42, 0.68, 0.6];
      G = {
        u, B, By: B[1], h, L, r, at, S: at + r * 1.2, px: 1 / kit.H / u, Lx: (1 - CARD) * B[0], Ly: (1 - CARD) * B[1], shoulder: 0.34, dip: 0.14, open: P.open, lit: P.light,
        light: [0, 3, 6].map((i) => R[i] * lamp[0] + R[i + 1] * lamp[1] + R[i + 2] * lamp[2]),
      }; // prettier-ignore
      bend(P.tear);
      const [y, z] = tongue(at);
      const rise = z - h - 0.006; // 舌尖离开包身多高
      G.lift = P.tear > 0 ? Math.atan2(Math.max(rise, 0), G.By - y) : 0;
      if (G.lift < 0) G.lift += 2 * Math.PI;
      G.gap = 0.02 * (1 - sm(0, 0.5, P.tear));
    },
    /** 掀到 t 的时候，舌尖在哪（世界坐标）。外面拿它把手指对到掀开几成 */
    seam(t) {
      const f = bend(clamp(t), new Float32Array(folds.length));
      const [y, z] = tongue(G.at, f);
      const v = world([0, y * G.u, z * G.u]);
      return [P.x + v[0], P.y + v[1], P.z + v[2]];
    },
    /** 口子上从左到右 t（0..1）的一点（世界坐标）：金粉从这儿飘出来 */
    mouth(t) {
      const v = world([mix(-0.8, 0.8, t) * G.B[0] * G.u, (G.By - 0.06) * G.u, 0]);
      return [P.x + v[0], P.y + v[1], P.z + v[2]];
    },
    /** seen：背面朝不朝着人。口子开了，连里头的金衬、漏出来的光一起画；封舌整个翻过去了，也在这里画，卡升起来要压着它 */
    back(seen = true) {
      const print = seen && P.ink?.back(G.B);
      mesh('back', -1, { uSide: -1, uPrint: print ? print.tex : pulpless() });
      if (!(P.tear > 0)) return;
      mesh('inner', 1, { uSide: -1 });
      if (P.tear >= 1) flap();
      if (!(G.lit > 0)) return;
      blend();
      shader('beam').set(common());
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    front: () => mesh('front', 1, { uSide: 1 }),
    /** 还没翻过去的封舌：盖在最前面 */
    strip: () => P.tear < 1 && flap(),
    /** 合着的红包，从哪边看都对 */
    whole() {
      const out = world([0, 0, 1]);
      if (out[2] * (D - P.z) > out[0] * P.x + out[1] * P.y) this.back(false), this.front(), flap();
      else this.front(), flap(), this.back();
    },
    /** 趁早把要用的都在后台编好，再在一张看不见的小图上画一遍（见 wrap.js 的 ready） */
    async ready(look) {
      await Promise.all(Object.keys(recipes).map(async (k) => made[k] || (made[k] = await kit.progSoon(...recipes[k]()))));
      const [was, fb, box, kept] = [[P, G], gl.getParameter(gl.FRAMEBUFFER_BINDING), gl.getParameter(gl.VIEWPORT), folds.slice()];
      const T = kit.target(16, 16, { depth: true }).bind();
      for (const tear of [0.5, 1]) this.set({ ...look, tear, open: 0.5, light: 0.5 }), this.back(), this.front(), this.strip();
      T.t.drop();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.viewport(...box);
      [P, G] = was;
      folds.set(kept);
    },
  };
  /** 什么也没印的一张 */
  function pulpless() {
    return (made.none ||= kit.tex(1, 1));
  }
};
