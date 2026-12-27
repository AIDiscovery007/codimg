/* 霹雳长什么样：着色器都在这里。
   画里的长度都以长边为 1，y 往下。离屏的图和贴图一样，第一行在最上面 */
const stormLook = async (kit, aw, ah) => {
  const COMMON = `
uniform vec2 uAsp;
const float PI=3.14159265;
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float gray(vec3 c){return dot(c,vec3(.3,.59,.11));}
/* 网点：a 是要铺几成，h 是网点坐标。浅处是一颗颗小点，深处连成片、留出小洞 */
float dots(float a,vec2 h){float t=.5+.25*(cos(h.x*2.*PI)+cos(h.y*2.*PI)),w=max(fwidth(t),.02);return a<=.01?0.:a>=.99?1.:smoothstep(-w,w,a-1.+t);}
vec2 turn(vec2 p,float a){return vec2(cos(a)*p.x-sin(a)*p.y,sin(a)*p.x+cos(a)*p.y);}
/* 闪电在 y 那么高的地方有多近。n：落点多近、落点多高、往天上去顶多再近多少、近得多快；foot：落点往下，地面近得多快 */
float depthOf(vec4 n,float foot,float y){return n.x+min(n.z,n.w*clamp(1.-y/n.y,0.,1.))+foot*max(0.,y-n.y);}
/* 闪电照上去加多少光：a 照到了，b 照得最亮，ink 是不是墨线、五官这种比四周暗的细处，是就少提亮，照得再亮也看得清画 */
vec3 blaze(vec3 p,vec3 hot,float a,float b,float ink){return (p*(.75+.5*hot)*a+(p*.5+.22*(1.-ink))*b)*hot;}
/* 天暗下来，灯留着。night 暗了几成，dark 最暗时有多暗 */
vec3 dusk(vec3 c,float night,float dark){float keep=smoothstep(.72,.95,max(c.r,max(c.g,c.b)))*smoothstep(.6,.2,dark);
 vec3 n=mix(vec3(gray(c)),c,.88)*vec3(1.-dark*1.06,1.-dark*.94,1.-dark*.74);return mix(c,mix(n,c,keep*.85),night);}
`;
  const V3 = '#version 300 es\nprecision highp float;precision highp int;precision highp sampler2D;';
  const SHEET = 'out vec2 v;void main(){v=vec2(gl_VertexID&1,gl_VertexID>>1)*2.;gl_Position=vec4(v*2.-1.,0.,1.);}';
  const CORNER = 'vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;';
  const SCREEN = 'uniform vec4 uBox;uniform vec2 uRes;vec4 seen(vec2 p){vec2 s=(uBox.xy+p/uAsp*uBox.zw)/uRes;return vec4(s.x*2.-1.,1.-s.y*2.,0.,1.);}';
  const make = async (vs, fs) => {
    const p = await kit.progSoon(vs && V3 + COMMON.replace(/float dots.*\n/, '') + vs, COMMON + fs);
    return { set: (v) => p.set({ uAsp: [aw, ah], ...v }), full: (v) => p.full({ uAsp: [aw, ah], ...v }) };
  };

  /** 画缩成看远近那张图的大小，好对着颜色找边 */
  const guide = make(SHEET, `in vec2 v;uniform sampler2D uPic;uniform vec2 uCell;out vec4 o;
void main(){vec4 s=vec4(0.);for(int y=0;y<6;y++)for(int x=0;x<6;x++)s+=textureLod(uPic,v+(vec2(x,y)-2.5)/6.*uCell,0.);o=s/36.;}`);

  /** 远近和朝向放大到看得清边：粗格子里挑颜色和自己像的来平均，边就贴到画里真正的轮廓上。最后一格放这儿是不是平整的地面 */
  const relief = make(SHEET, `in vec2 v;uniform sampler2D uPic,uGuide,uLand;uniform vec2 uGrid;out vec4 o;
void main(){vec3 c=textureLod(uPic,v,0.).rgb;vec2 g=v*uGrid-.5;ivec2 b=ivec2(floor(g+.5)),m=ivec2(uGrid)-1;vec4 s=vec4(0.);float t=0.;
 for(int y=-3;y<=3;y++)for(int x=-3;x<=3;x++){ivec2 q=clamp(b+ivec2(x,y),ivec2(0),m);vec2 d=vec2(b+ivec2(x,y))-g;vec3 e=texelFetch(uGuide,q,0).rgb-c;
  float w=exp(-dot(d,d)*.18-dot(e,e)*60.)+1e-4*exp(-dot(d,d)*.4);s+=w*texelFetch(uLand,q,0);t+=w;}
 // 平不平：草地、碎石毛糙，水面、柏油路平，平的才映得出闪电
 float a=0.,r=0.;for(int i=0;i<12;i++){float k=float(i);vec2 d=vec2(cos(k*2.4),sin(k*2.4))*sqrt((k+.5)/12.)*1.6/uGrid;float l=gray(textureLod(uPic,v+d,0.).rgb);a+=l;r+=l*l;}
 s/=t;o=vec4(s.rgb,s.a*smoothstep(.055,.025,sqrt(max(0.,r/12.-a*a/144.))));}`);

  /** 灯：画里亮的地方，晕开以后给雨丝染色 */
  const lamp = make(SHEET, `in vec2 v;uniform sampler2D uPic;out vec4 o;
void main(){vec4 c=texture(uPic,v);float m=max(c.r,max(c.g,c.b));o=vec4(c.rgb*smoothstep(.45,.95,m),1.);}`);

  /** 闪电照到哪儿有多亮：主干上十个点当灯，按每一处的朝向和离得多远算。只有迎着光的那一面亮 */
  const light = make(SHEET, `in vec2 v;uniform sampler2D uRelief,uPic;uniform vec3 uWay[10];uniform vec2 uPx;out vec4 o;
void main(){vec4 R=texture(uRelief,v);vec2 q=v*uAsp;float z=R.r*.6;
 vec3 n=vec3(R.b*2.-1.,1.-R.g*2.,0.)*smoothstep(0.,.18,R.r); // 天边的朝向看不准，当它正对着我们
 // 衣褶、砖缝这样的小起伏，看远近的模型看不出来，借画自己的明暗
 vec2 e=uPx*1.5;float a=gray(texture(uPic,v-vec2(e.x,0.)).rgb)-gray(texture(uPic,v+vec2(e.x,0.)).rgb),b=gray(texture(uPic,v-vec2(0.,e.y)).rgb)-gray(texture(uPic,v+vec2(0.,e.y)).rgb);
 n.xy+=clamp(vec2(a,b)*1.1,-.35,.35);n.xy/=max(1.,length(n.xy)*1.03);n.z=sqrt(max(0.,1.-dot(n.xy,n.xy)));
 // 灯往我们这边挪一点：闪电在人身后，人侧过来的那半边也照得到，不只亮一条边
 float s=0.;for(int i=0;i<10;i++){vec3 d=vec3(uWay[i].xy-q,uWay[i].z*.6+.12-z);float r=dot(d,d);s+=max(0.,dot(n,d/sqrt(r+1e-6)))/(.03+r);}
 o=vec4(s*.01,0.,0.,1.);}`);

  /** 闪电的网格。uGrow 往外撑多少（描边），uOff 错开多少（套色、立体的侧面；侧面是 uMany 层叠出来的，细的地方薄，收得成尖），uBreak 碎开了几成 */
  const bolt = make(
    `layout(location=0) in vec4 aA;layout(location=1) in vec4 aB;layout(location=2) in vec4 aC;layout(location=3) in float aD;uniform vec2 uOff;uniform float uGrow,uBreak,uSeed,uMany;out vec3 vC;out vec2 vP;flat out vec3 vD;
void main(){vec2 g=aA.zw,p=aA.xy+g*uGrow*(1.+.6*dot(g/max(length(g),1e-5),vec2(.6,.8)));
 if(uBreak>0.){float r=hash(vec2(aC.w,uSeed)),k=hash(vec2(uSeed,aC.w+7.));vec2 d=turn(p-aB.zw,uBreak*(r-.5)*3.)*max(0.,1.-uBreak*(.6+.7*k));
  p=aB.zw+d+vec2(aB.y,-aB.x)*(mod(aC.w,2.)>.5?1.:-1.)*uBreak*(.003+.02*k)+vec2(0.,uBreak*uBreak*.02);}
 p+=uOff*float(gl_InstanceID+1)/uMany*smoothstep(-.05,.6,aD)*(1.-.75*uBreak);vP=p;vC=aC.xyz;vD=vec3(aB.xy,aC.w);gl_Position=vec4(p/uAsp*2.-1.,0.,1.);}`,
    `in vec3 vC;in vec2 vP;flat in vec3 vD;uniform vec3 uTone[5];uniform float uFlat,uHead,uCore,uDot,uSeed;out vec4 o;
float saw(float x,float k){float i=floor(x);return mix(hash(vec2(i,uSeed+k)),hash(vec2(i+1.,uSeed+k)),x-i)*2.-1.;} // 一串不等高的尖角
void main(){if(vC.z>uHead)discard;if(uFlat>.5){o=vec4(uTone[0],1.);return;}
 float s=mod(vD.z,2.)>.5?-1.:1.,a=abs(vC.x),l=vC.y,w=fwidth(a)*.7+1e-4;
 // 这一面朝左上就亮，朝右下就暗；每一片再差一点
 float q=dot(vec2(vD.y,-vD.x)*-s,vec2(-.5,-.866))+(hash(vec2(vD.z,uSeed))-.5)*.5;
 vec2 h=turn(vP,.5)*uDot;
 vec3 lo=q>.4?uTone[2]:q>-.35?uTone[3]:uTone[4],c=q>.4?uTone[1]:q>-.35?uTone[2]:uTone[3];
 c=mix(c,lo,dots(smoothstep(.34,.98,a+.12*saw(l*.9,s))*.8,h));
 c=mix(c,lo,smoothstep(-w,w,a-.8-.14*saw(l*1.3,s+3.)));
 float k=uCore*(.34+.26*saw(l*.75,s+9.));
 c=mix(c,uTone[1],smoothstep(w,-w,a-k-.13));c=mix(c,uTone[0],smoothstep(w,-w,a-k));
 o=vec4(c,1.);}`,
  );

  /** 劈中的地方崩起来的碎片：就是那一小块画，飞起来时迎光的更亮，侧面是墨；落回去严丝合缝。
      aB：多亮，哪一种（0 画，1 侧面，2 底下烧红的坑），坑里从中心 0 到边 1，坑还多烫 */
  const chip = make(
    `layout(location=0) in vec4 aA;layout(location=1) in vec4 aB;out vec2 vU;out vec4 vB;void main(){vU=aA.zw/uAsp;vB=aB;gl_Position=vec4(aA.xy/uAsp*2.-1.,0.,1.);}`,
    `in vec2 vU;in vec4 vB;uniform sampler2D uPic;uniform vec3 uTone[5],uInk,uHot;uniform float uNight,uDark;out vec4 o;
void main(){vec3 c=uInk,p=texture(uPic,vU).rgb,n=dusk(p,uNight,uDark);if(vB.y<.5)c=n+blaze(p+.07,uHot,vB.x,vB.x,0.);
 else if(vB.y>1.5){float h=vB.w-vB.z;c=h>.62?uTone[0]:h>.45?uTone[1]:h>.28?uTone[2]:h>.12?uTone[3]:h>0.?uTone[4]:mix(uInk,n,.3);}
 o=vec4(min(c,vec3(1.)),1.);}`,
  );

  /** 两头圆的短线和圆点：涂鸦的随手几笔、墨点。aQ：颜色、半宽 */
  const mark = make(
    `layout(location=0) in vec4 aP;layout(location=1) in vec4 aQ;uniform float uPx;out vec2 vL;flat out vec4 vQ;flat out float vLen;
void main(){${CORNER}vec2 d=aP.zw-aP.xy;float l=max(length(d),1e-6),r=aQ.w+uPx;vec2 t=d/l,n=vec2(-t.y,t.x);
 vL=vec2((c.x*.5+.5)*(l+2.*r)-r,c.y*r);vLen=l;vQ=aQ;gl_Position=vec4((mix(aP.xy,aP.zw,c.x*.5+.5)+t*c.x*r+n*c.y*r)/uAsp*2.-1.,0.,1.);}`,
    `in vec2 vL;flat in vec4 vQ;flat in float vLen;uniform float uPx;out vec4 o;
void main(){float a=clamp(.5-(length(vec2(vL.x-clamp(vL.x,0.,vLen),vL.y))-vQ.w)/uPx,0.,1.);if(a<=.003)discard;o=vec4(vQ.rgb*a,a);}`,
  );

  /** 雨丝和溅起的水星：从画上裁下来的细丝，那儿是什么颜色它就带什么颜色。直接画在屏幕上，才细得下去。aQ：半宽、多近、多浓、尾巴剩几成 */
  const drop = make(
    `${SCREEN}layout(location=0) in vec4 aP;layout(location=1) in vec4 aQ;uniform float uPx;out vec2 vL,vU;flat out vec4 vQ;flat out vec2 vR;
void main(){${CORNER}vec2 d=aP.zw-aP.xy;float l=max(length(d),1e-6),w=max(aQ.x,uPx*.5),r=w+uPx;vec2 t=d/l,n=vec2(-t.y,t.x),p=mix(aP.xy,aP.zw,c.x*.5+.5)+t*c.x*r+n*c.y*r;
 vL=vec2((c.x*.5+.5)*(l+2.*r)-r,c.y*r);vR=vec2(l,w);vQ=vec4(w,aQ.y,aQ.z*min(1.,aQ.x/w),aQ.w);vU=p/uAsp;gl_Position=seen(p);}`,
    `in vec2 vL,vU;flat in vec4 vQ;flat in vec2 vR;uniform sampler2D uRelief,uLamp,uSoft,uLight;uniform float uPx,uFlash,uNight;uniform vec3 uWater,uHot;out vec4 o;
void main(){if(vU.x<0.||vU.y<0.||vU.x>1.||vU.y>1.)discard;float z=texture(uRelief,vU).r;if(z>vQ.y+.05)discard;
 float k=clamp(vL.x/vR.x,0.,1.),d=length(vec2(vL.x-k*vR.x,vL.y))-vR.y*mix(vQ.w,1.,k),a=clamp(.5-d/uPx,0.,1.)*vQ.z*mix(vQ.w*vQ.w,1.,k);if(a<=.003)discard;
 vec3 c=uWater+texture(uSoft,vU).rgb*.55+texture(uLamp,vU).rgb*1.1+uHot*uFlash*(.35+1.1*min(1.,texture(uLight,vU).r));
 o=vec4(min(c,vec3(1.))*a,a);}`,
  );

  /** 地上一圈圈化开的水纹。aP：在哪、多大、扁成几成；aQ：多近、多浓 */
  const ring = make(
    `${SCREEN}layout(location=0) in vec4 aP;layout(location=1) in vec2 aQ;uniform float uPx;out vec2 vL,vU;flat out vec4 vP;flat out vec2 vQ;
void main(){${CORNER}vec2 r=vec2(aP.z,aP.z*aP.w)+uPx*2.,p=aP.xy+c*r;vL=c*r;vP=aP;vQ=aQ;vU=p/uAsp;gl_Position=seen(p);}`,
    `in vec2 vL,vU;flat in vec4 vP;flat in vec2 vQ;uniform sampler2D uRelief,uLamp,uSoft,uLight;uniform float uPx,uFlash;uniform vec3 uWater,uHot;out vec4 o;
void main(){if(texture(uRelief,vU).r>vQ.x+.05)discard;vec2 e=vL/vec2(1.,vP.w);float l=length(e),d=abs(l-vP.z)*mix(vP.w,1.,abs(e.x)/max(l,1e-6)),a=clamp(1.-d/uPx,0.,1.)*vQ.y;if(a<=.003)discard;
 vec3 c=uWater+texture(uSoft,vU).rgb*.6+texture(uLamp,vU).rgb+uHot*uFlash*(.3+min(1.,texture(uLight,vU).r));o=vec4(min(c,vec3(1.))*a,a);}`,
  );

  /** 合到屏幕上。uLit：照到多亮算亮、算最亮 */
  const show = make(
    null,
    `in vec2 v;out vec4 o;uniform sampler2D uPic,uRelief,uEven,uLight,uBolt,uGlow,uSoft;uniform vec4 uBox,uNear;uniform vec2 uRes;uniform vec3 uBack,uHot,uHalo,uShade;uniform vec2 uLit;uniform float uOn,uNight,uDark,uFlash,uGlare,uGlory,uFoot,uDot,uWet,uTime,uFine;
void main(){vec2 u=(v*uRes-uBox.xy)/uBox.zw;
 if(u.x<0.||u.y<0.||u.x>1.||u.y>1.){o=vec4(dusk(uBack,uNight,uDark),1.);return;}
 vec4 P=textureLod(uPic,u,0.);P.rgb=mix(uBack,P.rgb,P.a);if(uOn<.5){o=vec4(P.rgb,1.);return;}
 vec2 q=u*uAsp;vec4 R=texture(uRelief,u);vec3 c=dusk(P.rgb,uNight,uDark);
 // 雨幕：远处蒙一层斜斜的灰
 float far=(1.-R.r)*P.a;c+=(vec3(.10,.12,.15)+texture(uSoft,u).rgb*.12)*uWet*far*far*(.35+.65*noise(vec2(q.x*7.+q.y*1.6+uTime*.25,q.y*1.3-uTime*1.7)))*.55;
 vec2 h=turn(q,.35)*uDot;
 if(uFlash>.003){
  float f=texture(uLight,u).r*P.a;
  float a=dots(smoothstep(uLit.x*.8,uLit.x*1.3,f),h),b=dots(smoothstep(uLit.y*.85,uLit.y*1.25,f),h+.5);
  c*=mix(vec3(1.),uShade,min(1.,uFlash)*(1.-a)*.6*P.a);
  float m=gray(textureLod(uPic,u,uFine).rgb),ink=smoothstep(.06,.4,1.-gray(P.rgb)/max(m,.04));
  c+=blaze(P.rgb,uHot,a,b,ink)*uFlash;
  // 照亮的地方压进 1 以内，压得缓一些，白的脸上也分得出深浅
  float x=max(c.r,max(c.g,c.b));if(x>.55)c*=mix(1.,(.55+.45*(1.-exp(-(x-.55)/.48)))/x,a*min(1.,uFlash*4.));
 }
 if(uGlare>.003){
  float z=depthOf(uNear,uFoot,q.y),s=smoothstep(.05,-.02,R.r-z-.02);
  // 晕在空气里的光：离闪电越远的东西，隔着的空气越厚；就在它边上的人不会被糊掉
  float g=texture(uGlow,u).a*mix(.4,1.,smoothstep(0.,.35,z-R.r));
  c=mix(c,uHalo,dots(smoothstep(.02,.55,g)*.72*s*uGlory,h*1.25)*.8);
  c+=uHalo*g*.35*uGlory;
  vec4 B=texture(uBolt,u);c=mix(c,B.rgb/max(B.a,1e-3),B.a*s);
  // 湿地上的倒影：闪电从落点倒着往下，被水纹扯成一道一道
  float t=q.y-uNear.y;if(t>0.&&R.g>.6){vec2 m=vec2(q.x+(noise(vec2(q.x*18.,q.y*150.-uTime*2.))-.5)*(.012+t*.08),uNear.y-t*1.25);vec4 M=texture(uBolt,m/uAsp);
   float k=smoothstep(.6,.9,R.g)*smoothstep(.5,.72,texture(uEven,u).a)*uWet*uGlory*(1.-B.a)*smoothstep(.35,.0,t)*step(0.,m.y);c+=(M.rgb*.42+uHalo*texture(uGlow,m/uAsp).a*.2)*k;}
 }
 float m=max(c.r,max(c.g,c.b));if(m>.8)c*=mix(1.,(.8+.2*(1.-exp(-(m-.8)/.2)))/m,min(1.,uFlash*4.)*P.a);
 o=vec4(c,1.);}`,
  );

  // 一起在后台编，画面不停
  const all = { guide, relief, lamp, light, bolt, chip, mark, drop, ring, show };
  const done = await Promise.all(Object.values(all));
  return Object.fromEntries(Object.keys(all).map((k, i) => [k, done[i]]));
};
