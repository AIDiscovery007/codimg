/* 破格长什么样：着色器都在这里，只编抽到的那几样要用的。长度以画的长边为 1，y 往下。离屏的图和贴图一样，第一行在最上面 */
const comicLook = async (kit, deck, aw, ah) => {
  const has = (...k) => k.some((v) => Object.values(deck).flat().includes(v));
  const COMMON = `
uniform vec2 uAsp;uniform float uScreen;
const float PI=3.14159265;
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
vec2 hash2(vec2 p){return vec2(hash(p),hash(p+17.7));}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float gray(vec3 c){return dot(c,vec3(.3,.59,.11));}
vec2 turn(vec2 p,float a){return vec2(cos(a)*p.x-sin(a)*p.y,sin(a)*p.x+cos(a)*p.y);}
vec3 lin(vec3 c){return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c));}
vec3 lab(vec3 c){c=lin(c);vec3 m=vec3(dot(c,vec3(.4122215,.5363325,.0514460)),dot(c,vec3(.2119035,.6806995,.1073970)),dot(c,vec3(.0883025,.2817188,.6299787)));
 m=pow(max(m,0.),vec3(1./3.));return vec3(dot(m,vec3(.2104543,.7936178,-.0040720)),dot(m,vec3(1.9779985,-2.4285922,.4505937)),dot(m,vec3(.0259040,.7827718,-.8086758)));}
/* 网点：a 铺几成。浅处一颗颗小点，深处连成片、留小洞。线网是一道道平行的线，越深越粗 */
float dots(float a,vec2 h){float t=uScreen<.5?.5+.25*(cos(h.x*2.*PI)+cos(h.y*2.*PI)):.5+.5*cos((h.y+.25*noise(h*.35))*2.*PI),w=max(fwidth(t),.02);return a<=.02?0.:a>=.98?1.:smoothstep(-w,w,a-1.+t);}
/* 走过一个点子那么远，v 变多少 */
float pace(float v,vec2 p,float pitch){return length(vec2(dFdx(v),dFdy(v)))/max(length(dFdx(p)),1e-7)/pitch;}
float tone(sampler2D t,vec2 u){return pow(gray(textureLod(t,u,0.).rgb),.42);}
/* 排线：a 铺几成，越深线越粗；一根根平行，长短不齐，头上收尖，手只抖一点点 */
float hatch(float a,vec2 p,float ang,float pitch,float tick){vec2 q=turn(p,ang);float y=q.y*pitch+(noise(vec2(q.x*4.,q.y*pitch*.12)+tick*3.7)-.5)*.5,id=floor(y),t=abs(y-id-.5)*2.,w=max(fwidth(y)*2.,.03);
 a+=(hash(vec2(id,3.))-.5)*1.1*a*(1.-a)+(noise(vec2(id*7.3,q.x*9.))-.5)*.5*a*(1.-a);return a<=.05?0.:a>=.97?1.:smoothstep(-w,w,a*1.06-t);}
`;
  const make = async (fs) => {
    const p = await kit.progSoon(null, COMMON + fs);
    return (v) => p.full({ uAsp: [aw, ah], uScreen: deck.screen === 'lines' ? 1 : 0, ...v });
  };
  // 离屏的图第一行在最上面，整屏三角形要倒过来
  const V = 'in vec2 v;out vec4 o;\n#define U vec2(v.x,1.-v.y)\n';
  // 盖在背景那一层上的几样（喷漆、炸开、重影、能量）都这样开头。远远在主角后头的才盖得住：紧挨着他的（坐着的椅子、怀里的衣服）和他脚边的地不盖，边上用网点过渡
  const BEHIND = `${V}uniform sampler2D uDeep;uniform vec4 uWin;uniform float uWall,uGround,uDot,uTick,uSeed;
vec4 behind(vec3 c,float m,vec2 u,vec2 q){vec3 D=texture(uDeep,u).rgb;m*=dots(smoothstep(uWall*1.06+.004,uWall*.94-.004,D.g+D.b*uGround*uWall),turn(q,.35)*uDot*.8);return vec4(c*m,m);}
`;

  /** 明暗往哪边变、变得多快 */
  const tensor = make(`${V}uniform sampler2D uPic;uniform vec2 uPx;
vec3 P(vec2 d){return textureLod(uPic,U+d*uPx,0.).rgb;}
void main(){vec3 x=(P(vec2(1,-1))+2.*P(vec2(1,0))+P(vec2(1,1))-P(vec2(-1,-1))-2.*P(vec2(-1,0))-P(vec2(-1,1)))/4.,y=(P(vec2(-1,1))+2.*P(vec2(0,1))+P(vec2(1,1))-P(vec2(-1,-1))-2.*P(vec2(0,-1))-P(vec2(1,-1)))/4.;
 o=vec4(dot(x,x),dot(y,y),dot(x,y),1.);}`);
  /** 走向：xy 是顺着走的方向，z 有多齐 */
  const flow = make(`${V}uniform sampler2D uT;
void main(){vec3 t=texture(uT,U).xyz;float d=sqrt((t.x-t.y)*(t.x-t.y)+4.*t.z*t.z),l=.5*(t.x+t.y+d);vec2 g=vec2(t.z,l-t.x);if(dot(g,g)<1e-12)g=vec2(l-t.y,t.z);if(dot(g,g)<1e-12)g=vec2(0.,1.);g=normalize(g);
 o=vec4(-g.y,g.x,d/(t.x+t.y+1e-4),1.);}`);
  /** 顺着边、横着边各抹一遍，跨过颜色的界线不抹：碎的细节并成一块块 */
  const calm = make(`${V}uniform sampler2D uPic,uFlow;uniform vec2 uPx;uniform float uAlong,uR,uTol;
void main(){vec3 c=textureLod(uPic,U,0.).rgb,s=c;float n=1.;vec2 f=texture(uFlow,U).xy;
 for(int k=0;k<2;k++){float sg=k==0?1.:-1.;vec2 q=U,d=(uAlong>.5?f:vec2(-f.y,f.x))*sg;
  for(int i=1;i<=12;i++){float r=float(i);if(r>uR)break;q+=d*uPx;vec3 e=textureLod(uPic,q,0.).rgb;vec3 m=e-c;float w=exp(-r*r/(uR*uR*.36))*exp(-dot(m,m)/(uTol*uTol));s+=e*w;n+=w;
   if(uAlong>.5){vec2 g=texture(uFlow,q).xy;d=dot(g,d)<0.?-g:g;}}}
 o=vec4(s/n,1.);}`);
  const copy = make(`${V}uniform sampler2D uPic;void main(){o=texture(uPic,U);}`);
  /** 刀刻的边，第一步：顺着边把颜色抹匀，不管跨没跨过界线，抖抖的边就顺成一条弧。走向越乱的地方（眼睛、手指尖）抹得越短 */
  const glide = make(`${V}uniform sampler2D uPic,uFlow;uniform vec2 uPx;uniform float uR;
void main(){vec3 f=texture(uFlow,U).xyz;float R=uR*smoothstep(.25,.75,f.z);vec3 s=textureLod(uPic,U,0.).rgb;float n=1.;
 for(int k=0;k<2;k++){vec2 q=U,d=f.xy*(k==0?1.:-1.);
  for(int i=1;i<=14;i++){float r=float(i);if(r>R)break;q+=d*uPx;float w=exp(-2.*r*r/(R*R));s+=textureLod(uPic,q,0.).rgb*w;n+=w;vec2 g=texture(uFlow,q).xy;d=dot(g,d)<0.?-g:g;}}
 o=vec4(s/n,1.);}`);
  /** 第二步：界线两边各往自己那头收，抹糊的地方重新变成一刀切 */
  const carve = make(`${V}uniform sampler2D uPic,uFlow;uniform vec2 uPx;uniform float uR;
vec3 P(vec2 q){return textureLod(uPic,q,0.).rgb;}
void main(){vec2 f=texture(uFlow,U).xy,g=vec2(-f.y,f.x)*uPx;vec3 c=P(U);float l=gray(c),hump=gray(P(U+g*uR*1.2))+gray(P(U-g*uR*1.2))+gray(P(U+g*uR*.6))+gray(P(U-g*uR*.6))-4.*l;
 vec3 b=c;float m=l;if(abs(hump)>.006)for(int i=1;i<=6;i++){float r=float(i)*.5;if(r>uR)break;for(int k=0;k<2;k++){vec3 e=P(U+g*(k==0?r:-r));float x=gray(e);if(hump>0.?x<m:x>m){m=x;b=e;}}}
 o=vec4(mix(c,b,smoothstep(.006,.03,abs(hump))),1.);}`);
  /** 墨线第一步：横着边看，中间比两旁暗多少 */
  const across = make(`${V}uniform sampler2D uPic,uFlow;uniform vec2 uPx;uniform float uFat,uRho;
void main(){vec2 f=texture(uFlow,U).xy,g=vec2(-f.y,f.x);float a=0.,b=0.,na=0.,nb=0.,s2=uFat*1.6;
 for(int i=-14;i<=14;i++){float r=float(i);if(abs(r)>s2*2.6)continue;float l=gray(textureLod(uPic,U+g*r*uPx,0.).rgb);l=pow(l,.75);float u=exp(-r*r/(2.*uFat*uFat)),w=exp(-r*r/(2.*s2*s2));a+=l*u;na+=u;b+=l*w;nb+=w;}
 float d=a/na-uRho*b/nb;o=vec4(d,0.,0.,1.);}`);
  /** 第二步：顺着边连起来，断断续续的点就成了线 */
  const along = make(`${V}uniform sampler2D uPic,uFlow;uniform vec2 uPx;uniform float uR;
void main(){float s=texture(uPic,U).r,n=1.;for(int k=0;k<2;k++){vec2 q=U,d=texture(uFlow,U).xy*(k==0?1.:-1.);
  for(int i=1;i<=16;i++){float r=float(i);if(r>uR*2.2)break;q+=d*uPx;float w=exp(-r*r/(2.*uR*uR));s+=texture(uPic,q).r*w;n+=w;vec2 g=texture(uFlow,q).xy;d=dot(g,d)<0.?-g:g;}}
 o=vec4(s/n,0.,0.,1.);}`);

  /** 画缩成看远近那张图的大小，好对着颜色找边 */
  const guide = make(`${V}uniform sampler2D uPic;uniform vec2 uCell;
void main(){vec4 s=vec4(0.);for(int y=0;y<6;y++)for(int x=0;x<6;x++)s+=textureLod(uPic,U+(vec2(x,y)-2.5)/6.*uCell,0.);o=s/36.;}`);
  /** 远近、朝向、谁在前头，放大到贴住画里真正的边 */
  const relief = make(`${V}uniform sampler2D uPic,uGuide,uLand;uniform vec2 uGrid;
void main(){vec3 c=textureLod(uPic,U,0.).rgb;vec2 g=U*uGrid-.5;ivec2 b=ivec2(floor(g+.5)),m=ivec2(uGrid)-1;vec4 s=vec4(0.);float t=0.;
 for(int y=-3;y<=3;y++)for(int x=-3;x<=3;x++){ivec2 q=clamp(b+ivec2(x,y),ivec2(0),m);vec2 d=vec2(b+ivec2(x,y))-g;vec3 e=texelFetch(uGuide,q,0).rgb-c;
  float w=exp(-dot(d,d)*.18-dot(e,e)*60.)+1e-4*exp(-dot(d,d)*.4);s+=w*texelFetch(uLand,q,0);t+=w;}
 o=s/t;}`);
  /** 剪影修一遍：毛刺剪掉，边走得顺 */
  const trim = make(`${V}uniform sampler2D uRaw,uSoft;void main(){vec4 r=texture(uRaw,U);o=vec4(r.rgb,clamp((texture(uSoft,U).a-.5)*2.6+.5,0.,1.));}`);
  /** 人走开以后背景是什么样：只留背景的颜色，前头的挖掉，等着四周的颜色漫进来 */
  const hole = make(`${V}uniform sampler2D uPic,uRelief;uniform vec2 uGap;
void main(){float m=0.;for(int i=0;i<16;i++){float a=float(i)*2.4,r=sqrt((float(i)+.5)/16.);m=max(m,texture(uRelief,U+vec2(cos(a),sin(a))*r*uGap).a);}float w=1.-smoothstep(.1,.4,m);o=vec4(textureLod(uPic,U,0.).rgb*w,w);}`);
  const plate = make(`${V}uniform sampler2D uPic,uA,uB,uC,uD;
void main(){vec4 a=texture(uA,U),b=texture(uB,U),c=texture(uC,U),d=texture(uD,U);vec4 p=textureLod(uPic,U,0.);vec4 s=p+a*.02+b*.0008+c*.00003+d*.000002;o=vec4(s.rgb/max(s.a,1e-7),1.);}`);

  /** 印出来：一处只用一种墨，两档之间靠网点、排线过渡。uWin 是只印画的哪一块（特写时放大着印，网点和线照样是清楚的）；uLayer 0 是背景，1 是前头的人 */
  const cel = make(`${V}${[['dash', 'DASH'], ['collage', 'COLLAGE'], ['wash', 'WASH'], ['sketch', 'DRAFT'], ['pencil', 'DRAFT'], ['blinds', 'BLINDS']].map(([k, v]) => (has(k) ? `#define ${v}\n` : '')).join('')}uniform sampler2D uCalm,uSoft,uBlob,uInk,uRelief,uForm,uEdge,uInks,uDeep;uniform vec4 uWin;uniform vec2 uFam[8];uniform float uLift[8];uniform int uMany;uniform vec3 uTone;uniform float uTick,uSet,uStar,uLayer,uHaze;
uniform vec4 uWay,uLampA,uLampB;uniform vec2 uReach;uniform vec3 uNeonA,uNeonB;uniform vec4 uBar;
#ifdef DASH
uniform vec4 uDash; // 往哪边冲（x、y），冲了多远，冲得多狠
#endif
#ifdef COLLAGE
uniform vec4 uRip,uScrap[14],uTorn[14],uWays[9]; // uRip：贴了几张，主角用哪套墨，他的白边有多宽，在不在贴。一张纸：中心和半个宽高；歪多少、哪套墨、放多大、上头印的是不是字
float scrap(vec2 q,int i){vec2 d=abs(turn(q-uScrap[i].xy,uTorn[i].x))-uScrap[i].zw;float s=float(i)*3.7;return max(d.x+(d.x>d.y?.35:1.)*(noise(q*vec2(24.,31.)+s)-.5)*.02,d.y+(noise(q*31.+s)-.5)*.022)+(noise(q*120.+s)-.5)*.006;}
#endif
#ifdef WASH
uniform vec4 uWet; // 水洇到多远、干到多远，颜色往下流了多久，第几回
#endif
#ifdef DRAFT
uniform vec4 uDraft; // 稿子铺到哪、铅笔画到哪、墨线勾到哪、颜色填到哪
uniform vec3 uSheet[2]; // 纸和铅笔
#endif
vec3 glow(vec3 n,int i){return i<1?n*.12+vec3(.03,.0,.07):i<2?n*.42+vec3(.06,.0,.12):i<3?n*.86:i<4?mix(n,vec3(1.),.28):mix(n,vec3(1.),.72);}
void main(){vec2 u=uWin.xy+U*uWin.zw,q=u*uAsp;vec4 way=uWay;int set=int(uSet);
#ifdef COLLAGE
 // 身后撕成一张张纸片贴上去：找盖在最上头的那一张，它印的是这幅画的一块，挪过、放大过，用它自己那套墨
 float white=0.,shade=0.,text=-1.;vec2 slip=vec2(0.);
 if(uRip.w>.5){if(uLayer>.5){set=int(uRip.y);way=uWays[set];}
  else for(int i=13;i>=0;i--){if(float(i)>=uRip.x)continue;float e=scrap(q,i);if(e<0.){vec2 l=turn(q-uScrap[i].xy,uTorn[i].x);set=int(uTorn[i].y);way=uWays[set];white=smoothstep(-.0095,-.007,e);
    if(uTorn[i].w>.5){text=l.y*112.+500.;slip=l;}u=clamp((uScrap[i].xy+l/uTorn[i].z)/uAsp,.004,.996);break;}shade=max(shade,smoothstep(.02,0.,e+.004));}}
#endif
 u+=(vec2(noise(q*13.+uTick*2.3),noise(q*13.+40.-uTick*1.7))-.5)*.0016/uAsp; // 每一张都是重新描的，线会轻轻地抖
 vec4 R=texture(uRelief,u),D=texture(uDeep,u);float fg=uLayer,dot_=way.x;
 float z=fg>.5?D.r:D.g,far=fg>.5?0.:smoothstep(.10,.42,uStar-z)*uHaze; // 背景里离主角越远越简
#ifdef COLLAGE
 if(uRip.w>.5&&set>0)far=0.;
#endif
#ifdef WASH
 // 水洇开的地方：颜色被水带歪，再一绺一绺往下淌
 float wet=0.;if(uWet.w>.5){float d=length(q-vec2(.5,.42)*uAsp)+(noise(q*6.+uWet.w)-.5)*.2+(noise(q*34.)-.5)*.02;wet=step(d,uWet.x)*step(uWet.y,d);
  if(wet>.5){float k=fg>.5?.3:1.,cx=q.x*34.+uWet.w*7.+noise(q*vec2(9.,3.))*.5,fx=fract(cx)*2.-1.,hx=hash(vec2(floor(cx),uWet.w)),run=fg>.5?0.:max(0.,hx-.52)*2.*hx*pow(1.-fx*fx,.4)*uWet.z*.36*smoothstep(0.,.3,u.y);u+=((vec2(noise(q*4.5+uWet.w),noise(q*4.5+9.))-.5)*.05+(vec2(noise(q*21.),noise(q*21.+5.))-.5)*.014)*k/uAsp;u.y=clamp(u.y-run,.003,.997);far=0.;}}
#endif
 vec3 C=textureLod(uCalm,u,0.).rgb;if(fg<.5)C=mix(C,texture(uBlob,u).rgb,far);
#ifdef WASH
 if(wet>.5){vec2 e=.011/uAsp;C=fg>.5?mix(C,texture(uSoft,u).rgb,.25):(texture(uBlob,u).rgb*2.+texture(uBlob,u+vec2(e.x,0.)).rgb+texture(uBlob,u-vec2(e.x,0.)).rgb+texture(uBlob,u+vec2(0.,e.y)).rgb+texture(uBlob,u-vec2(0.,e.y)).rgb)/6.;}
#endif
#ifdef DASH
 // 背景顺着冲的方向抹成一条条色带，一条一条错开
 float gust=0.,ds=0.,dv=0.;if(uDash.w>0.&&fg<.5){vec2 dir=uDash.xy;ds=dot(q,dir);dv=q.x*-dir.y+q.y*dir.x;float row=floor(dv*34.+1.6*noise(vec2(dv*11.,3.))),r=hash(vec2(row,7.));
  gust=uDash.w;vec3 m=vec3(0.);for(int k=0;k<8;k++)m+=textureLod(uBlob,clamp(u+dir*((float(k)-3.5)*.085+(r-.5)*.4)/uAsp,.002,.998),0.).rgb;C=mix(C,m/8.,gust);far=mix(far,.3,gust);}
#endif
 vec3 K=lab(C),S=lab(texture(uSoft,u).rgb);
 float L=K.x;
 // 颜色归哪一族：最近的那族，边上一两个像素揉开
 vec2 s=K.yz/max(L,.18);float sat=length(s);s*=.1*log(1.+sat/.05)/max(sat,1e-5);float near=1e9;for(int k=0;k<uMany;k++){vec2 d=s-uFam[k];near=min(near,dot(d,d));}
 float like[8],W=0.,gam=0.;for(int k=0;k<uMany;k++){vec2 d=s-uFam[k];like[k]=exp(-(dot(d,d)-near)/.0009);W+=like[k];gam+=like[k]*uLift[k];}
 // 明暗按这张画自己的范围拉开，再把局部的起伏撑大
 gam*=uTone.z/W;float t=pow(clamp((L-uTone.x)/uTone.y,0.,1.),gam),ts=pow(clamp((S.x-uTone.x)/uTone.y,0.,1.),gam);
 t+=(t-ts)*.3;
#ifdef DASH
 if(gust>0.){float row=floor(dv*78.);t=mix(t,t*.9+.05+(noise(vec2(ds*2.4-uDash.z*(1.5+hash(vec2(row,2.))),row*3.7))-.5)*.75,gust);}
#endif
 // 朝向：远近看出来的
 vec4 Q=texture(uForm,u);vec3 n=vec3(Q.b*2.-1.,1.-Q.g*2.,0.)*smoothstep(0.,.18,Q.r);
 if(fg<.5)n*=1.-smoothstep(.2,.6,R.a);
 n.xy/=max(1.,length(n.xy)*1.03);n.z=sqrt(max(0.,1.-dot(n.xy,n.xy)));
 // 一小块一小块像刀切出来的面
 vec2 g=q*30.,gi=floor(g),id=vec2(0.);float bd=9.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 c=gi+vec2(x,y),p=c+hash2(c)-g;float d=dot(p,p);if(d<bd){bd=d;id=c;}}
 float facet=hash(id+3.)-.5;
 t+=(dot(n,vec3(-.47,-.52,.71))-.7)*.38+facet*.012;
 t=mix(t,smoothstep(.12,.78,t),way.z);t=mix(t,1.-t,way.w);
#ifdef BLINDS
 // 百叶窗：一条条斜着的影子慢慢爬过去，贴着起伏拐弯
 if(uBar.w<0.){float y=(q.y+q.x*uBar.z+(z-uStar)*.3+n.y*.05+facet*.01)*uBar.y-uBar.x,k=smoothstep(.0,.1,abs(fract(y)-.5)-.24);t=mix(t,t*mix(.42,1.12,1.-k),-uBar.w*(fg>.5?1.:.75));}
#endif
 // 两盏霓虹灯：照在朝着它的面上，换位置的时候光在身上一格格地走
 float wob=facet*.03+(noise(q*9.+uTick*3.)-.5)*.05,soft_=fg>.5?1.:.55*(1.-far*.8);
 float la=smoothstep(uReach.x-.07,uReach.x+.07,dot(n,uLampA.xyz)+wob)*uLampA.w*soft_,lb=smoothstep(uReach.y-.07,uReach.y+.07,dot(n,uLampB.xyz)+wob)*uLampB.w*soft_;
 // 车灯、招牌的光一道扫过去，贴着起伏拐弯
 float lc=0.;if(uBar.w>0.){float d=abs(q.x+q.y*uBar.z+(z-uStar)*.35+n.x*.07-uBar.x)/uBar.y+facet*.2;lc=smoothstep(1.,.5,d)*uBar.w*(fg>.5?1.:.6*(1.-far));}
 // 轮廓光：只有朝着灯的那一侧有，胳膊、栏杆这些细的地方收窄
 vec4 E=texture(uEdge,u);vec2 eg=E.rg*2.-1.;float ra=0.,rb=0.;if(fg>.5){float w=smoothstep(.42,.12,E.b)*smoothstep(.15,.6,E.a);eg=normalize(eg+1e-4);ra=w*smoothstep(.35,.8,dot(eg,normalize(uLampA.xy+1e-4)))*min(1.,uLampA.w*1.3);rb=w*smoothstep(.35,.8,dot(eg,normalize(uLampB.xy+1e-4)))*min(1.,uLampB.w*1.3);}
 la=max(la,ra);lb=max(lb,rb);
 // 明暗在这儿是一刀切的还是慢慢过去的：隔着一个点子看四头差多少
 float pitch=dot_*mix(1.,.6,far),reach_=.5/pitch;vec2 rx=vec2(reach_/uAsp.x,0.),ry=vec2(0.,reach_/uAsp.y);
 float steep=length(vec2(tone(uCalm,u+rx)-tone(uCalm,u-rx),tone(uCalm,u+ry)-tone(uCalm,u-ry)))/uTone.y+pace(dot(n,vec3(-.47,-.52,.71))*.38,q,pitch);
 float x=clamp(t,0.,.999)*4.;int i=int(floor(x));float f=x-float(i);
 vec3 A=vec3(0.),B=vec3(0.),ink=vec3(0.);
 for(int k=0;k<uMany;k++){int r=k+set*8;A+=like[k]*texelFetch(uInks,ivec2(i,r),0).rgb;B+=like[k]*texelFetch(uInks,ivec2(i+1,r),0).rgb;ink+=like[k]*texelFetch(uInks,ivec2(way.w>.5?4:0,r),0).rgb;}
 A/=W;B/=W;ink/=W;
 vec2 h=turn(q,.35);
 float e=smoothstep(.5-mix(.28,.16,far),.5+mix(.28,.16,far),f);
 // 明暗一下子就变的地方是一刀，慢慢变的地方才铺点子、排线
 bool lines_=i<=1&&far<.5||way.y>.5;float w_=fwidth(f)*.7+.01;e=mix(e,smoothstep(.5-w_,.5+w_,f),smoothstep(.045,.10,steep));
 float cut=lines_?1.-hatch(1.-e,q,-.75,dot_*.9,uTick):dots(e,h*pitch);
#ifdef WASH
 if(wet>.5){float w=t*3.+noise(q*7.)*.7;cut=smoothstep(.1,.9,f);la*=.7;lb*=.7;lc=0.;}
#endif
 vec3 col=mix(A,B,cut);
 float dark=smoothstep(.04,.26,t);
 la=mix(la,smoothstep(.42,.58,la),smoothstep(.07,.16,pace(dot(n,uLampA.xyz),q,pitch)));lb=mix(lb,smoothstep(.42,.58,lb),smoothstep(.07,.16,pace(dot(n,uLampB.xyz),q,pitch)));
 float a=hatch(la,q,.8,dot_*.9,uTick),b=dots(lb,h*pitch),c=dots(lc,h*pitch);
#ifdef WASH
 if(wet>.5){a=la;b=lb;}
#endif
 // 照亮的地方也只有几档：霓虹的暗、本色、亮、近白，跟着底下那几档走
 vec3 gA=mix(glow(uNeonA,i),glow(uNeonA,i+1),cut),gB=mix(glow(uNeonB,i),glow(uNeonB,i+1),cut);
 col=mix(col,gB,c*dark*.9);col=mix(col,gB,b*dark);col=mix(col,gA,a*dark);
 // 墨线：远处的不画
 float line=texture(uInk,u).r,lw=fwidth(line)+.003;
 float l=1.-smoothstep(-lw,lw,line+.014-.01*noise(q*40.+uTick*5.));
 l*=1.-far;
#ifdef DASH
 // 再画上几层飞过去的线，是干笔刷出来的：中间一整条平的，毛一根根的，起笔齐、收笔劈成好几绺，墨快没了的地方露着底
 if(gust>0.){l*=1.-gust;for(int j=0;j<3;j++){float n=j==0?9.:j==1?23.:70.,y=dv*n+float(j)*.37+.12*noise(vec2(ds*2.,float(j)*5.)),id=floor(y),h1=hash(vec2(id,float(j)+1.)),x=ds*(.9+.7*h1)-uDash.z*(2.4+1.6*h1)*(j==0?.8:1.2)+h1*19.,c1=floor(x),f1=fract(x),h2=hash(vec2(id*3.1+c1,c1+float(j)*9.));
   if(h2<(j==0?.42:j==1?.40:.46)*gust){float v2=(fract(y)-.5)*2.,hair=floor(dv*430.),h3=hash(vec2(hair,c1+7.)),h4=noise(vec2(dv*140.,c1*3.)),
     tail=.04+.34*h3*h3+.22*h4,head=.985-.05*h4-.03*h3,w=(j==0?.42+.4*hash(vec2(c1,id+3.)):.55)*smoothstep(0.,.5,f1)*(1.-.35*smoothstep(.9,1.,f1)),e_=fwidth(y)*2.4;
     float on=smoothstep(w+e_,w-e_,abs(v2+.12*(h4-.5)))*step(tail,f1)*step(f1,head)*(j==2?1.:step(.16+.5*smoothstep(.55,.05,f1),noise(vec2(dv*260.,ds*7.-c1*3.))+.1));
     float pk=fract(h2*37.);float white=j==0?.5:.62;col=mix(col,pk<.36?ink*.7:pk<white?vec3(1.,.99,.95):pk<white*.5+.5?uNeonA:uNeonB,on);}}}
#endif
 if(fg>.5){float rim=1.-smoothstep(0.,.5,abs(R.a-.62)/.3);l=max(l,smoothstep(.2,.6,rim)*smoothstep(.75,.25,max(ra,rb))*.95);}
#ifdef WASH
 if(wet>.5){
  float s=uWet.w*3.,mood=smoothstep(.15,.85,q.y/uAsp.y*.7+noise(q*2.6+s)*.6);
  if(fg<.5)col=mix(col,mix(mix(uNeonB,vec3(1.),.35),mix(uNeonA,vec3(1.),.3),mood),.42+.2*noise(q*3.4+s));
  // 一层颜色干了，边上积着一道深的；纸是糙的，颜色卡在坑里
  float k=t*3.+noise(q*8.+s)*.8+noise(q*2.7+s)*1.4,f2=fract(k),e2=fwidth(k)+.02;col*=1.-.2*smoothstep(.13,.02,f2)*smoothstep(0.,e2,f2);
  col=mix(col,vec3(1.,.985,.96),.16*step(.5,fract(k*.5)));
  float grit=noise(q*310.)*.55+noise(q*720.)*.45;col*=.93+.14*grit;
  // 画边上留一圈白，笔锋在那儿散开
  if(fg<.5){vec2 b=min(q,uAsp-q);float brush=noise(turn(q,-.2)*vec2(5.,110.)+s),rim=min(b.x,b.y)-.05-.07*noise(q*8.+s)-.045*brush*brush;col=mix(col,vec3(.985,.975,.95)*(.95+.07*grit),smoothstep(.003,-.003,rim));}
  l*=smoothstep(.25,.5,noise(q*18.+uTick*2.))*.75;
  col=mix(col,vec3(.16,.1,.36),l);l=0.;}
#endif
#ifdef COLLAGE
 // 印的是字：一栏一栏，一行一行长短不齐的小黑块，隔一阵一行大标题
 if(text>=0.){float row=floor(text),big=step(mod(row,17.),1.),y=big>.5?fract((row-floor(row/17.)*17.+fract(text))*.5):fract(text),x=slip.x*(big>.5?52.:210.),
   w=step(.4,noise(vec2(x,floor(row/(big>.5?17.:1.))*9.)))*step(.2,noise(vec2(x*3.7,row*5.)));col=mix(texelFetch(uInks,ivec2(4,set*8),0).rgb,ink,step(.3,y)*step(y,.8)*w*step(abs(fract(slip.x*4.+.5)-.5),.46));l=0.;}
#endif
 col=mix(col,ink*(way.w>.5?1.:.75),l);
#ifdef COLLAGE
 if(uRip.w>.5&&fg<.5){float r=noise(q*200.);col=mix(col,vec3(.99,.98,.95)*(.88+.14*r),white);col*=1.-.6*dots(shade*.9,h*150.);}
#endif
#ifdef DRAFT
 // 稿纸：先是铅笔，再勾墨线，再一种颜色一种颜色往里填
 if(uDraft.x>-1.){float go=q.x/uAsp.x*.62+q.y/uAsp.y*.38+(noise(q*5.)-.5)*.16+(noise(q*70.)-.5)*.03,v=clamp(t,0.,1.),p1=step(go,uDraft.y),p2=step(go,uDraft.z);
  if(go<uDraft.x){vec2 o=(vec2(noise(q*7.+uTick),noise(q*7.-uTick+3.))-.5)*.009/uAsp;
   float ln2=texture(uInk,u+o).r,l2=(1.-smoothstep(-lw,lw,ln2+.009))*(1.-far*.7),an=facet*.7;
   float hs=max(hatch(clamp((.66-v)*1.5,0.,.62),q,-.8+an,120.,uTick),max(hatch(clamp((.4-v)*2.,0.,.62),q,.55+an,130.,uTick),hatch(clamp((.2-v)*3.4,0.,.75),q,1.5+an,140.,uTick)))*(1.-far*.6);
   float grit=noise(q*260.)*.6+noise(q*600.)*.4;
   vec3 sheet=uSheet[0]*(.965+.05*noise(q*3.)+.03*grit);
   float pen=max(l2,hs*(fg>.5?.95:.5))*(.65+.5*grit);
   vec3 k=mix(sheet,uSheet[1],clamp(pen,0.,1.)*p1*(uDraft.z>9.?1.:1.-.55*p2));
   k=mix(k,uDraft.z>9.?uSheet[1]*.42:ink*.75,max(l,l2*step(9.,uDraft.z)*.4)*p2);
   // 填色：哪一族先填由它自己的号码定
   float mine=1e9,who=0.;for(int j=0;j<uMany;j++){vec2 d=s-uFam[j];float e_=dot(d,d);if(e_<mine){mine=e_;who=float(j);}}
   if(hash(vec2(who,5.))*.8+.2*step(.5,1.-fg)>uDraft.w)col=k;}}
#endif
 float aw_=clamp(fwidth(R.a)*.8,.05,.45),al=fg>.5?smoothstep(.5-aw_,.5+aw_,R.a):1.;
#ifdef COLLAGE
 // 他是剪下来贴上去的，剪得毛毛糙糙，留着一圈白
 if(uRip.w>.5&&fg>.5){float w=smoothstep(.0,.05,E.a+(noise(q*21.+3.)-.5)*.16+(noise(q*70.)-.5)*.05-uRip.z);col=mix(vec3(.99,.98,.95),col,al);al=max(al,w);}
#endif
 o=vec4(col,al);}`);

  /** 主角身后炸开的一团：一圈尖角、里头放射的光、边上一粒粒黑点，外头是往中心收的线。直接盖在背景上，比主角近的地方（脚下的地）不盖 */
  const burst = has('burst') && make(`${BEHIND}uniform vec3 uHeart;uniform float uGrow,uLines;uniform vec3 uHue[4];
float spike(float a,float n,float s){float x=a*n,i=floor(x),f=x-i;float p=.5+.3*(hash(vec2(i,s))-.5);float r=f<p?f/p:(1.-f)/(1.-p);return r*(.55+.45*hash(vec2(i,s+7.)));}
void main(){vec2 u=uWin.xy+U*uWin.zw,q=u*uAsp,d=q-uHeart.xy;float r=length(d),a=fract(atan(d.y,d.x)/(2.*PI)+.5),px=fwidth(r)+1e-5;
 vec3 c=vec3(0.);float m=0.;vec2 h=turn(q,.35);
 float N=floor(17.+6.*hash(vec2(uSeed,1.))),R=uGrow*uHeart.z;
 float R1=R*(.80+.62*spike(a,N,uSeed)),R2=R*(.52+.5*spike(fract(a+.013),N-4.,uSeed+3.)),R3=R*(.26+.3*spike(fract(a+.03),N-7.,uSeed+5.));
 // 往中心收的线
 float M=110.,x=a*M,i=floor(x),f=abs(x-i-.5)*2.,s0=uSeed*13.+floor(uTick/2.);
 float from=max(R1*1.04,uHeart.z*(.75+.75*hash(vec2(i,s0)))),w=(.12+.75*pow(hash(vec2(i,s0+3.)),2.))*smoothstep(from,from+.42,r);
 float ln=step(.38,hash(vec2(i,s0+5.)))*uLines*step(from,r)*(1.-smoothstep(w-fwidth(x)*2.,w+fwidth(x)*2.,f));
 c=mix(c,uHue[3],ln);m=max(m,ln);
 if(uGrow>0.){
  float in1=smoothstep(px,-px,r-R1);
  float ray=step(.5,fract(a*N+.25*sin(uTick*.5)));
  vec3 k=mix(uHue[0],uHue[0]*.72+uHue[1]*.1,ray*.0);
  k=mix(k,uHue[1],dots(smoothstep(R*1.15,R*.45,r)*.95,h*uDot*.75));
  k=mix(k,uHue[1],smoothstep(px,-px,r-R2));
  k=mix(k,uHue[2],dots(smoothstep(R*.75,R*.2,r)*.95,h*uDot*.75)*step(r,R2));
  k=mix(k,uHue[2],smoothstep(px,-px,r-R3));
  c=mix(c,k,in1);m=max(m,in1);
  // 一粒粒的黑点，挤在炸开的边上
  float blob=0.;for(int j=0;j<3;j++){float gs=(j==0?13.:j==1?24.:42.)/max(uHeart.z*2.2,.2);vec2 G=q*gs+float(j)*7.3,C=floor(G);for(int y=-1;y<=1;y++)for(int x_=-1;x_<=1;x_++){vec2 e=C+vec2(x_,y),pp=e+.5+(hash2(e+uSeed)-.5)*.7,w_=(pp-float(j)*7.3)/gs-uHeart.xy;float rr=length(w_),aa=fract(atan(w_.y,w_.x)/(2.*PI)+.5),lump=noise(vec2(aa*9.,uSeed))*noise(vec2(aa*21.+4.,uSeed));
   float near=exp(-pow(abs((rr-R*(.92+.25*noise(vec2(aa*7.,uSeed+2.))))/(R*.2+1e-4)),2.))*smoothstep(.12,.34,lump);float rad=(.18+.36*hash(e+uSeed+9.))*smoothstep(.12,.7,near);blob=max(blob,step(.03,rad)*smoothstep(1.5*gs*px,-1.5*gs*px,length(G-pp)-rad));}}
  blob*=step(.02,uGrow);
  c=mix(c,uHue[3],blob);m=max(m,blob);
  // 尖角边上一道墨
  float rimw=.004;float edge=smoothstep(rimw+px,rimw-px,abs(r-R1));c=mix(c,uHue[3],edge);m=max(m,edge);
 }
 o=behind(c,m,u,q);}`);

  /** 一串重影：他的剪影一张张往身后错开，一张一种颜色，先蹦出来的在前头。uFan 每一张错开多少（x、y）、歪多少、大多少 */
  const echo = has('echo') && make(`${BEHIND}uniform sampler2D uRelief;uniform vec2 uFoot;uniform vec4 uFan;uniform float uMany;uniform vec3 uHue[4],uInk;
void main(){vec2 u=uWin.xy+U*uWin.zw,q=u*uAsp,h=turn(q,.35)*uDot*.7;vec3 c=vec3(0.);float m=0.;
 for(int i=7;i>=1;i--){float k=min(float(i),uMany);if(uMany<float(i)-1.)continue;
  vec2 p=turn(q-uFoot-uFan.xy*k+(vec2(noise(q*9.+float(i)*7.+floor(uTick/2.)),noise(q*9.+float(i)*3.-floor(uTick/2.)))-.5)*.004,-uFan.z*k)/(1.+uFan.w*k)+uFoot;
  float a=texture(uRelief,p/uAsp).a*smoothstep(.05,.3,texture(uDeep,p/uAsp).a),in_=smoothstep(.45,.55,a),ink=smoothstep(.16,.24,a);
  vec3 A=uHue[(i-1)%4],B=uHue[i%4];
  vec3 w=mix(A,B,dots(smoothstep(-.3,.75,(uFoot.y-p.y)/max(uFoot.y,.2)-.35)*.8,h));
  c=mix(c,uInk,ink);c=mix(c,w,in_);m=max(m,ink);}
 o=behind(c,m,u,q);}`);

  /** 一股能量从他身后斜着穿过去：里头白热，往外一层层变色，边上翻着大大小小的黑点 */
  const cosmic = has('cosmic') && make(`${BEHIND}uniform vec3 uHeart;uniform float uGrow,uTilt,uTime;uniform vec3 uHue[5];
float power(vec2 q){vec2 d=turn(q-uHeart.xy,uTilt);float w=uHeart.z,s=uSeed*3.7;
 float up=noise(vec2(d.x*2.6-uTime,s))*.75+noise(vec2(d.x*7.-uTime*2.2,s+9.))*.35,dn=noise(vec2(d.x*2.6-uTime,s+4.))*.75+noise(vec2(d.x*7.-uTime*2.2,s+13.))*.35;
 float reach=w*(d.y<0.?.38+.8*up:.38+.8*dn)*uGrow,e=1.-abs(d.y+(noise(vec2(d.x*1.7-uTime*.6,s+2.))-.5)*w*.5)/reach;
 return max(e,1.-length(d*vec2(.9,1.))/(w*(.85+.35*noise(vec2(atan(d.y,d.x)*2.,uTime+s)))*uGrow+1e-4))+(noise(q*16.+vec2(-uTime*3.,s))-.5)*.16;}
void main(){vec2 u=uWin.xy+U*uWin.zw,q=u*uAsp,h=turn(q,.35)*uDot*.75;float e=power(q),px=length(fwidth(q));
 vec3 c=uHue[0];c=mix(c,uHue[1],dots(smoothstep(.02,.34,e),h));c=mix(c,uHue[2],step(.3,e));c=mix(c,uHue[3],dots(smoothstep(.34,.62,e),h));c=mix(c,uHue[4],step(.62,e));
 float m=step(0.,e);
 // 里头几道更亮的筋
 float vein=abs(noise(turn(q,uTilt)*vec2(5.,30.)+vec2(-uTime*4.,uSeed))-.5);c=mix(c,uHue[4],step(vein,.045)*step(.12,e));
 // 黑点挤在两圈边上，近边的大、远边的小
 float blob=0.;for(int j=0;j<3;j++){float gs=(j==0?12.:j==1?21.:38.)/max(uHeart.z*2.4,.25);vec2 G=q*gs+float(j)*7.3+vec2(-uTime*.5,0.)*gs*.12,C=floor(G);for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 n=C+vec2(x,y),r=hash2(n+uSeed),P=n+.5+(r-.5)*.7;
  float a=power((P-float(j)*7.3-vec2(-uTime*.5,0.)*gs*.12)/gs),near=max(exp(-pow(abs((a+.03)/.13),2.)),.8*exp(-pow(abs((a-.31)/.07),2.))),lump=smoothstep(.25,.55,noise(n/gs*7.+uSeed));
  float rad=(.2+.38*r.x)*smoothstep(.2,.75,near)*lump;blob=max(blob,step(.03,rad)*smoothstep(1.5*gs*px,-1.5*gs*px,length(G-P)-rad));}}
 blob*=smoothstep(0.,.3,uGrow);c=mix(c,uHue[0]*.12,blob);m=max(m,blob);
 o=behind(c,m,u,q);}`);

  /** 平涂的闪卡：身后一片纯色加一种图案（放射、大点子、斜条），他只剩两种颜色 */
  const card = has('cards') && make(`${V}uniform sampler2D uCalm,uSoft,uInk,uRelief;uniform vec4 uWin;uniform float uLayer,uKind,uTick,uScene,uMid;uniform vec2 uHome;uniform vec3 uHue[4];
void main(){vec2 u=uWin.xy+U*uWin.zw,q=u*uAsp;float ln=texture(uInk,u).r,l=1.-smoothstep(-.004,.004,ln+.011),v=pow(gray(textureLod(uCalm,u,0.).rgb),.8),
 mid=clamp(mix(uMid,pow(gray(texture(uSoft,u).rgb),.8)-.02,.6),.16,.8),e=v-mid+(noise(q*30.)-.5)*.04,w=clamp(fwidth(e),.003,.03),dark=1.-smoothstep(-w,w,e);
 if(uLayer<.5&&uScene<.5){vec2 d=q-uHome;float r=length(d),a=atan(d.y,d.x)/(2.*PI)+uTick*.002,k=floor(a*22.),p=uKind<.5?step(abs(fract(a*22.)-.5)*2.,.35+.45*hash(vec2(k,3.))):uKind<1.5?dots(smoothstep(.62,.02,abs(r-.06))*.95,turn(q,.35)*24.):step(.5,fract((q.x*.8+q.y)*8.));
  o=vec4(mix(uHue[0],uHue[1],p),1.);return;}
 o=vec4(mix(uHue[2],uHue[3],max(dark,l)),uLayer<.5?1.:smoothstep(.4,.6,texture(uRelief,u).a));}`);

  /** 喷漆：顺着一条路喷过去，中间是实的，边上散成雾和点子，喷过的地方往下淌。uPath 是路上的点（z 是喷到这儿的时刻），uGo 喷到什么时候了，uDust 边上散得多厉害 */
  const spray = has('spray') && make(`${BEHIND}uniform vec3 uPath[24];uniform int uNum;uniform float uGo,uFat,uDust;uniform vec3 uPaint,uPaint2;uniform vec4 uDrip[8];
void main(){vec2 u=uWin.xy+U*uWin.zw,q=u*uAsp;float d=9.;for(int i=0;i<uNum-1;i++){vec3 a=uPath[i],b=uPath[i+1];if(a.z>uGo)break;if(b.z<a.z)continue;float e=clamp((uGo-a.z)/max(b.z-a.z,1e-4),0.,1.);vec2 w=(b.xy-a.xy)*e;float k=clamp(dot(q-a.xy,w)/max(dot(w,w),1e-7),0.,1.);d=min(d,length(q-a.xy-w*k)/(uFat*(.82+.36*noise(vec2(float(i)+k,uSeed)))));}
 // 边：近处一粒粒的雾，再远是甩出去的点子
 float mist=smoothstep(1.+uDust*.9,1.-uDust*.35,d),grit=hash(floor(q*560.)+uSeed)*.6+noise(q*210.+uSeed)*.4;
 float m=max(smoothstep(1.,1.-.1*uDust-.04,d),step(1.-mist*mist*.75,grit));
 float fleck=noise(q*46.+uSeed*7.);m=max(m,step(.86,fleck)*smoothstep(2.1,1.,d)*uDust*step(.35,noise(q*9.+uSeed)));
 float drip=0.;for(int i=0;i<8;i++){vec4 D=uDrip[i];if(D.w<=0.)continue;float w=D.z;vec2 e=q-D.xy;float y=clamp(e.y,0.,D.w);w*=.8+.2*noise(vec2(e.y*40.,float(i)))+.7*smoothstep(D.w-w*4.,D.w,e.y);drip=max(drip,smoothstep(w+.001,w-.001,length(vec2(e.x+.0018*sin(e.y*50.+float(i)*2.),e.y-y))));}
 m=max(m,drip);
 // 喷得厚的地方透出第二种颜色，用网点过渡
 vec3 c=mix(uPaint,uPaint2,dots(smoothstep(.95,.05,d+(noise(q*14.+uSeed)-.5)*.9)*.92*(1.-drip),turn(q,.35)*uDot*.8));
 o=behind(c,m,u,q);}`);

  /** 拼起来贴到屏幕上。p 是一格画框里的位置，镜头挪一点，前后错开；背景的几块版没套准；主角可以伸出画框 */
  const show = make(`${deck.open === 'tear' ? '#define TEAR\n' : ''}${has('shards') ? '#define SHARDS\n' : ''}in vec2 v;out vec4 o;uniform sampler2D uBackT,uForeT,uAltT,uPic,uDeep,uHandT,uBitA,uBitB;uniform vec4 uHop;uniform float uThin;uniform vec2 uBit;uniform float uBevel;uniform vec3 uHand;uniform float uFlat,uFold,uRag;
#ifdef TEAR
uniform vec4 uRent; // 裂口走到多低，张开多大，两半又各退开多远，在不在撕
float rent(float y){return uAsp.x*.52+(y-uAsp.y*.5)*.16+(noise(vec2(y*4.3,2.))-.5)*.13+(noise(vec2(y*19.,5.))-.5)*.035+(noise(vec2(y*90.,8.))-.5)*.009;}
#endif
uniform vec4 uBox,uCam,uMid,uWin,uPop,uGlitch;uniform vec2 uRes,uStep;uniform float uDrop;uniform vec3 uEdges[8],uPlate,uPaper,uNeonA,uNeonB;uniform vec4 uGhost;uniform float uOff,uStar,uTurn,uLine,uSwing,uBend,uTick,uShade,uWipe;
vec2 at(vec2 c,float z){return uMid.zw+(c-uCam.xy*(z-uStar))/(uCam.w*max(.2,1.+uCam.z*(z-uStar)));}
void main(){vec2 p=(v*uRes-uBox.xy)/uBox.z*uAsp.x;float px=uAsp.x/uBox.z,gone=0.;
 // 翻页：绕着左边那条边立起来，越立越窄，近的一头大一点
 if(uFold>0.){float a=uFold*PI*.5,X=p.x/max(1e-3,cos(a)+.55*p.x*sin(a));p.y=(p.y-uAsp.y*.5)*(1.-.55*X*sin(a))+uAsp.y*.5;p.x=X;gone=step(uAsp.x,X)+step(X,0.);}
 // 离四条边多远，里头是正的。边是手裁的，不太直
 vec2 side_=vec2(0.);float along=0.,in_=9.,keep=9.,out_=9.;for(int i=0;i<8;i++){vec3 e=uEdges[i];vec2 t=vec2(-e.y,e.x);float d=e.z-dot(p,e.xy)+(noise(vec2(dot(p,t)*9.+float(i)*5.,floor(uTick/4.)))-.5)*.0035*min(1.,uLine*300.)+uRag*((noise(vec2(dot(p,t)*34.+float(i)*9.,2.))-.5)*.016+(noise(vec2(dot(p,t)*150.,float(i))) -.5)*.005);if(d<in_){in_=d;side_=e.xy;along=dot(p,t);}out_=min(out_,e.z-dot(p-uDrop,e.xy));if(i>3||uPop[i]<.5)keep=min(keep,d);}
 float frame=smoothstep(0.,px*1.5,in_),hole=smoothstep(0.,px*1.5,in_-uLine*(1.+uRag*(noise(p*46.)+.6*noise(p*130.)-.5))),keepA=smoothstep(0.,px*1.5,keep-uLine);
 // 故障：主角碎成一片片斜着的块，各自错开一截、换一套颜色；身后甩出两个平涂的影子
 vec2 dis=vec2(0.);float alt=0.,split=1.,seam=0.;
 if(uGlitch.x>0.){vec2 G=turn(p,-.3)*vec2(5.,12.),g=floor(G),id=vec2(0.);float b1=9.,b2=9.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 c=g+vec2(x,y),e=c+.15+.7*hash2(c+uGlitch.y)-G;float d=abs(e.x)*.75+abs(e.y);if(d<b1){b2=b1;b1=d;id=c;}else if(d<b2)b2=d;}
  float h=hash(id+uGlitch.y*3.1);if(h<uGlitch.x*.7){dis=turn((hash2(id+uGlitch.y+4.)-.5)*vec2(.22,.03),.3)*uGlitch.x;alt=1.+floor(hash(id+uGlitch.y+8.)*3.);split=3.;seam=smoothstep(.07,.03,b2-b1);}}
 vec2 c=turn(p+dis*uGlitch.w-uMid.xy,-uTurn),cf=turn(p+dis-uMid.xy,-uTurn);
 // 主角自己一格格地动，镜头是顺滑的：先挪、再歪，越靠上弯得越多，脚不动
 float up=clamp(.5-cf.y/uAsp.y,0.,1.);vec2 fs=turn(cf-uStep-vec2(uBend*up*up,0.),-uSwing);fs=uHop.xy+(fs-uHop.xy)/uHop.z;
 vec2 a=at(fs,uStar),b=at(c,uStar);for(int i=0;i<5;i++){a=at(fs,texture(uDeep,a/uAsp).r);b=at(c,mix(texture(uDeep,b/uAsp).g,uStar*.4,uFlat));}
 vec2 ua=(a/uAsp-uWin.xy)/uWin.zw,ub=(b/uAsp-uWin.xy)/uWin.zw,k=1./uAsp/uWin.zw;
 float zb=mix(texture(uDeep,b/uAsp).g,uStar*.4,uFlat);vec4 B1=texture(uBackT,ub);vec2 d=vec2(1.,.35)*k*uOff*mix(.22,.1+smoothstep(.08,.5,abs(uStar-zb)),B1.a),e=vec2(1.,.35)*k*uOff*.18*split;
 vec3 B=vec3(texture(uBackT,ub-d).r,B1.g,texture(uBackT,ub+d).b);
 vec4 F0=texture(uForeT,ua-e),F1=texture(uForeT,ua),F2=texture(uForeT,ua+e);
 if(alt>.5&&alt<2.5){F0=texture(uAltT,ua-e);F1=texture(uAltT,ua);F2=texture(uAltT,ua+e);}
 vec4 F=vec4(F0.r,F1.g,F2.b,F1.a);if(alt>2.5)F.rgb=F.brg;F.rgb=mix(F.rgb,alt<1.5?uNeonB:uNeonA,seam);
 if(uGlitch.w>.5&&alt>0.)B=mix(alt<1.5?B.brg:alt<2.5?B.gbr:1.-B,alt<1.5?uNeonB:uNeonA,seam);
 // 手画的：大字在他身后，涂鸦和贴纸贴在最前头
 vec4 H=vec4(0.);if(uHand.x>.5){vec2 k=1./(uAsp+2.*uHand.y),w=(at(c,uHand.z)+uHand.y)*k,e=vec2(1.,.35)*k*uOff*.25;H=texture(uHandT,w);H.r=texture(uHandT,w-e).r;H.b=texture(uHandT,w+e).b;H.rgb=min(H.rgb,H.a);if(uHand.x<1.5)B=H.rgb+B*(1.-H.a);}
 // 飞过去的碎玻璃、水滴：一半从他身后过，一半从他身前过
 vec4 X=vec4(0.);if(uBit.x>.5){
#define INSIDE(w) step(0.,min(min(w.x,w.y),min(1.-w.x,1.-w.y)))
vec2 k=1./(uAsp+2.*uBit.y),e=vec2(1.,.35)*k*uOff*.16,w=(at(c,uStar*.6)+uBit.y)*k;vec4 A=texture(uBitA,w);A.r=texture(uBitA,w-e).r;A.b=texture(uBitA,w+e).b;A.rgb=min(A.rgb,A.a);A*=INSIDE(w);B=A.rgb+B*(1.-A.a);
  w=(at(c,uStar+.22)+uBit.y)*k;X=texture(uBitB,w);X.r=texture(uBitB,w-e).r;X.b=texture(uBitB,w+e).b;X.rgb=min(X.rgb,X.a);X*=INSIDE(w);}
 // 主角落在背景上的影子，用网点印的
 float sh=texture(uForeT,ua+vec2(-.018,-.012)*k*uShade).a,near_=texture(uForeT,ua+vec2(-.009,-.006)*k*uShade).a,on_=smoothstep(.02,.16,uStar-zb)*min(1.,uShade);B=mix(B,B*vec3(.3,.24,.48),step(.5,on_)*max(near_,dots(sh*.55,turn(b,.35)*190.)));
 // 几块版没套准：他左右两边各露出一道窄窄的、实实在在的颜色，不是糊的彩边
 vec2 snug=k*uShade*uThin/max(1.,uCam.w);float r0=texture(uForeT,ua-vec2(.0036,.0014)*snug).a,r1=texture(uForeT,ua+vec2(.0024,.0009)*snug).a;B=mix(B,uNeonB,r0*uShade);B=mix(B,uNeonA,r1*uShade);
 // 重影：前两张画里他在的地方，印成平平的一片霓虹色。挪得快的时候、出故障的时候才有
 vec4 gh=uGhost+vec4(.055,.012,-.055,-.012)*uGlitch.x*(1.+.5*sin(uGlitch.y*2.));
 if(dot(gh,gh)>1e-7){float g0=texture(uForeT,ua+gh.zw*k).a,g1=texture(uForeT,ua+gh.xy*k).a,air=1.-dots(.35,turn(p,.35)*150.);B=mix(B,uNeonB,g0*air);B=mix(B,uNeonA,g1*air);}
 // 伸出画框的那一截只到画边为止，画外头没有他
 vec2 rim=min(ua,1.-ua)*uWin.zw*uAsp;F.a*=keepA*max(hole,smoothstep(0.,px,min(rim.x,rim.y)));
 vec3 page=mix(uPaper,B,hole);
 vec4 r=vec4(page*frame,max(frame,uDrop>0.?.8*smoothstep(0.,px*1.5,out_):0.));r=vec4(mix(r.rgb,F.rgb,F.a),max(r.a,F.a));r=X+r*(1.-X.a);if(uHand.x>1.5)r=H+r*(1.-H.a); // 弹在上头的小格，身后一块硬邦邦的影子
#ifdef SHARDS
 // 碎镜的断口：玻璃是有厚度的。迎光的边露一道冰白，背光的边是深蓝，上头几道划痕，里头再勾一道墨
 if(uBevel>0.){float d=in_-uLine,lit=dot(side_,vec2(.55,.83)),w=uBevel*(lit>0.?1.:.45)*(.75+.5*noise(vec2(along*5.,side_.x*9.))),m=smoothstep(0.,px*1.5,d)*smoothstep(w+px,w-px,d),nick=step(.8,noise(vec2(along*330.+d*260.,side_.y*31.)))*step(noise(vec2(along*90.,3.))*w*1.3,d);vec2 rim_=min(p,uAsp-p);m*=step(.014,min(rim_.x,rim_.y));
  vec3 g=lit>0.?mix(vec3(.92,.96,1.),uNeonB*.5+.5,step(.62,noise(vec2(along*7.,side_.y*17.)))):vec3(.12,.12,.36);g=mix(g,vec3(.04,.02,.09),nick*(lit>0.?1.:.0));float ink_=smoothstep(.0017+px,.0017-px,abs(d-w))*step(.014,min(rim_.x,rim_.y));
  r.rgb=mix(r.rgb,g,m*r.a);r.rgb=mix(r.rgb,vec3(.04,.02,.09),ink_*r.a);}
#endif
 // 一版一版印上去：黄、红、蓝，三遍滚完颜色才齐
 if(uPlate.z<1.5){vec2 u=p/uAsp;vec3 w=(uWipe>.5?vec3(u.x):vec3(u.x,1.-u.x,u.x))*.88+vec3(.12)*u.y,k=clamp((uPlate-w)/.09,0.,1.);vec2 h=turn(p,.35)*95.;vec3 on=step(.5,vec3(dots(k.x,h),dots(k.y,h),dots(k.z,h)));
  vec4 P=textureLod(uPic,u,0.);vec3 s=P.rgb;if(on.x>.5){s=vec3(.985,.965,.93);s.b*=r.b;if(on.y>.5)s.g*=r.g;if(on.z>.5)s.r*=r.r;if(on.x*on.y*on.z>.5)s=r.rgb;}
  float in0=step(0.,u.x)*step(0.,u.y)*step(u.x,1.)*step(u.y,1.);
#ifdef TEAR
  // 原画从上往下撕开，两半往两边退：撕口露着白的纸芯，一边宽一边窄，底下压着一道影子
  if(uRent.w>.5){float sh=0.;for(int k=0;k<2;k++){float sg=k==0?-1.:1.,w=uRent.y*pow(max(0.,uRent.x-p.y),1.25)+uRent.z;vec2 q=p-vec2(sg*w,abs(w)*.06*sg);float e=(q.x-rent(q.y))*sg;vec2 g=q/uAsp;
    float has_=step(0.,g.x)*step(0.,g.y)*step(g.x,1.)*step(g.y,1.);
    if(e>0.&&has_>.5){float core=(k==0?.005:.017)*(.55+.9*noise(q*vec2(30.,60.)))*step(1e-5,w);s=e<core?vec3(.975,.965,.945)*(.9+.12*noise(q*260.)):textureLod(uPic,g,0.).rgb;sh=0.;break;}
    if(has_>.5)sh=max(sh,smoothstep(-.035,0.,e));}
   s*=1.-.55*sh*sh;}
#endif
  r=vec4(s,1.)*in0;}
 // 翻起来的这页背着光，外沿露着白的纸边，压一道影子在底下那页上
 if(uFold>0.){float past=p.x-uAsp.x;r=past<=0.&&gone<.5?vec4(mix(r.rgb*(1.-.2*uFold*uFold),vec3(.96,.95,.92),step(-.006-.012*uFold,past)),r.a):vec4(0.,0.,0.,past>0.?.4*pow(max(0.,1.-past/(.04+.12*uFold)),2.):0.);}
 o=r;}`);

  /** 离轮廓多远、朝外是哪边：把「谁在前头」糊开一点，再看它往哪边降 */
  const edge = make(`${V}uniform sampler2D uSoft,uWide;uniform vec2 uPx;
void main(){float r=texture(uSoft,U+vec2(uPx.x,0.)).a-texture(uSoft,U-vec2(uPx.x,0.)).a,d=texture(uSoft,U+vec2(0.,uPx.y)).a-texture(uSoft,U-vec2(0.,uPx.y)).a;vec2 g=-vec2(r,d);float l=length(g);o=vec4(g/max(l,1e-4)*min(1.,l*20.)*.5+.5,clamp((texture(uSoft,U).a-.5)*2.,0.,1.),texture(uWide,U).a);}`);

  /** 有透明的画垫上底色 */
  const solid = kit.pics[0].open && make(`${V}uniform sampler2D uPic;uniform vec3 uPage;void main(){vec4 p=textureLod(uPic,U,0.);o=vec4(mix(uPage,p.rgb,p.a),1.);}`);

  const all = { solid, tensor, flow, calm, copy, glide, carve, across, along, guide, relief, trim, hole, plate, edge, cel, burst, echo, cosmic, card, spray, show };
  const done = await Promise.all(Object.values(all));
  return Object.fromEntries(Object.keys(all).map((k, i) => [k, done[i]]));
};
