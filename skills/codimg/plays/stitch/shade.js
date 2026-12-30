/* 刺绣的着色器。坐标都是画布像素，y 朝下，z 朝着看的人 */
const codimgSilk = {
  /** 一针一个长方形，外面多一圈只压暗底下的软边。写三张：颜色；走向（倍角）和横在线上的位置；顺着线的位置、这一针的随机数、反不反光（眉眼笔画那些细针不反光，不然淡眉毛一照就没了） */
  SEW: `layout(location=0) in vec4 aP;layout(location=1) in vec4 aQ;layout(location=2) in vec4 aC;layout(location=3) in vec4 aD;
uniform vec3 uCam;uniform vec2 uRes;uniform float uGone,uFrom,uHead,uSpan,uLoose;
out vec2 vL;flat out vec4 vS;flat out vec3 vC;flat out vec3 vD;flat out vec4 vT;flat out float vM;
void main(){
 float w=max(aQ.x*.5*uCam.z,.75),l=aP.w*uCam.z,k=max(1.3,w*1.1);
 float idx=uFrom+float(gl_InstanceID);
 float g=clamp((uHead-idx)/uSpan,0.,1.);                       // 正在绣的：从一头长到另一头
 float loose=clamp((aQ.y-uGone)/uLoose,0.,1.);                  // 正在拆的：从一头缩回去
 if(uGone<=0.)loose=1.;
 float cut=min(g,loose);
 vec2 T=vec2(cos(aP.z),sin(aP.z)),B=vec2(-T.y,T.x);
 vec2 c=aP.xy*uCam.z+uCam.xy;
 float a0=-l,a1=l;
 if(g<1.)a1=mix(-l,l,g);else if(loose<1.)a0=mix(l,-l,loose);
 vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1);
 float a=mix(a0-k,a1+k,q.x),b=mix(-w-k,w+k,q.y);
 vec2 p=c+T*a+B*b;
 gl_Position=vec4(p/uRes*2.-1.,0.,1.);gl_Position.y*=-1.;
 if(cut<=0.)gl_Position=vec4(2.,2.,0.,1.);
 vL=vec2(a,b);vS=vec4(a0,a1,w,k);vC=aC.rgb;vD=aD.rgb;
 float s=T.x<0.?-1.:1.;                                         // 半圈内只认一个朝向，叠在一起才不会互相抵掉
 vT=vec4(cos(2.*aP.z),sin(2.*aP.z),s,aQ.z);vM=step(aQ.w,3.5);
}`,
  SEWN: `in vec2 vL;flat in vec4 vS;flat in vec3 vC;flat in vec3 vD;flat in vec4 vT;flat in float vM;
layout(location=0) out vec4 o0;layout(location=1) out vec4 o1;layout(location=2) out vec4 o2;
void main(){
 float w=vS.z,m=(vS.x+vS.y)*.5,h=(vS.y-vS.x)*.5,a=vL.x-m;
 float r=min(w,h);
 float tip=smoothstep(0.,min(4.2*w,h*.6),h-abs(a)+w*.2);       // 两头收细，挨着的针脚才咬得进去；眉眼那种短针只收一点
 float d=length(vec2(max(abs(a)-(h-r),0.),vL.y))-mix(w*.42,w,tip);
 float c=clamp(.5-d,0.,1.);
 float sk=mix(.13,.25,smoothstep(1.1,2.6,w));                  // 线细的时候影子要淡，不然满眼是裂纹
 float sh=d>0.?sk*exp(-d*d/(vS.w*vS.w)*4.):sk;
 float e=smoothstep(0.,min(5.*w,h*.7),h-abs(a));                        // 入布的两头往下扎，暗一些
 vec3 col=mix(vC,vD,clamp(a/max(h,.01)*.5+.5,0.,1.))*mix(.84,1.,e);
 o0=vec4(col*c,c+(1.-c)*sh);
 float s=clamp(vL.y/w,-1.,1.)*vT.z,u=clamp(a/max(h,.01),-1.,1.)*vT.z;
 c=mix(c,step(.5,c),smoothstep(2.,4.,w));                      // 走向不能掺着混：凑近了看，两根线的交界会冒出一串黑点
 o1=vec4(vec3(vT.xy,s)*.5+.5,1.)*c;
 o2=vec4(u*.5+.5,vT.w,vM,1.)*c;
}`,
  /** 针眼：拆掉的地方留下的一排排小孔 */
  HOLE: `layout(location=0) in vec4 aP;layout(location=1) in vec4 aQ;uniform vec3 uCam;uniform vec2 uRes;out vec2 vL;
void main(){float r=max(aQ.x*.42*uCam.z,.7)+1.;vec2 T=vec2(cos(aP.z),sin(aP.z));
 vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;vec2 p=(aP.xy+T*aP.w*.94*(aQ.z<.14?1.:-1.))*uCam.z+uCam.xy+q*r;
 gl_Position=vec4(p/uRes*2.-1.,0.,1.);gl_Position.y*=-1.;if(aQ.z>.28||aQ.w>1.5)gl_Position=vec4(2.,2.,0.,1.);vL=q*r;gl_PointSize=1.;}`,
  HOLED: `in vec2 vL;layout(location=0) out vec4 o0;layout(location=1) out vec4 o1;layout(location=2) out vec4 o2;uniform float uR;
void main(){float d=length(vL);o0=vec4(0.,0.,0.,.34*smoothstep(1.,.2,d/max(uR+1.,1.7)));o1=vec4(0.);o2=vec4(0.);}`,

  NOISE: `float hash(vec2 p){p=fract(p*vec2(.1031,.1030));p+=dot(p,p.yx+33.33);return fract((p.x+p.y)*p.x);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}`,

  /** 整块布：平时是一个长方形，翻面时是一张软的网格，离轴越远转得越慢。uBend：每一列弯到哪（离轴多远、朝人多近、转了几度），上沿一排、下沿一排 */
  SHEET: `uniform vec4 uRect;uniform vec2 uRes;uniform ivec2 uGrid;uniform vec3 uBend[82];uniform float uDeep,uLift;out vec2 vT;out vec3 vP;out float vPhi;
void main(){
 ivec2 g=ivec2(gl_InstanceID/uGrid.y,gl_InstanceID%uGrid.y);   // 一列列从左画到右：翻起来右边离人近，后画的盖住先画的
 vec2 t=(vec2(g)+vec2(gl_VertexID&1,gl_VertexID>>1))/vec2(uGrid);
 vec2 mid=uRect.xy+uRect.zw*.5,p=uRect.xy+uRect.zw*t;
 int i=g.x+(gl_VertexID&1);vec3 b=mix(uBend[i],uBend[i+41],t.y);float a=b.z;
 float lift=uLift*clamp(cos(a)*4.,-1.,1.);                     // 布的厚度总在背着人的那边；侧到最薄时正好收成零，不错台阶
 vec3 q=vec3(mid.x+b.x-lift*sin(a),p.y,b.y+lift*cos(a));
 float w=1.-q.z/uDeep;vec2 s=(mid+(q.xy-mid)/w)/uRes*2.-1.;
 gl_Position=vec4(s.x*w,-s.y*w,0.,w);vT=t;vP=q;vPhi=a;
}`,
  /** 打光：布的经纬、线稿、丝线，一次算完 */
  LIGHT: `in vec2 vT;in vec3 vP;in float vPhi;out vec4 o;
uniform sampler2D uA0,uA1,uA2,uB0,uB1,uB2,uPic,uPicB,uLineA,uLineB;
uniform int uHem;uniform vec4 uRectA,uRectB;uniform vec2 uRes,uFrom;uniform int uStill;
uniform vec4 uSizeA,uSizeB;   // 原图宽、高，一个原图像素几个画布像素，线宽（原图像素）
uniform vec3 uLamp,uClothA,uClothB,uBg;uniform vec2 uGain;uniform float uDrain,uBack,uInkA,uInkB,uSweep,uTime;
@NOISE@
vec3 cloth(vec2 q,float px,vec3 tone,vec3 L,out float ink){
 float pitch=uSizeA.w*1.35;                                   // 经纬比绣线粗一点；单位是原图像素
 vec2 c=q/pitch;float big=px*pitch;                           // 一根经线几个画布像素
 vec2 n=vec2(vnoise(vec2(c.x*.05,floor(c.y)*1.7)),vnoise(vec2(floor(c.x)*1.7,c.y*.05)));
 vec2 i=floor(c),f=fract(c)-.5;
 float over=mod(i.x+i.y,2.);
 vec2 g=over>.5?f:f.yx;                                        // g.y 横在上面那根线上
 float th=over>.5?n.x:n.y;
 float r=.44+.1*(th-.5);
 float s=clamp(g.y/r,-1.,1.);
 float body=sqrt(1.-s*s*.92)*(.86+.14*cos(g.x*6.283));
 float side=(over>.5?L.y:L.x)*s*.22;
 float gap=smoothstep(r+.09,r-.03,abs(g.y));
 float fine=(body+side)*mix(.70,1.,gap);
 float on=smoothstep(2.4,6.,big);
 float slub=(n.x+n.y-1.)*.08+(vnoise(c*.021)-.5)*.05;
 float lum=mix(.84,.07+fine*.98,on)+slub;
 ink=mix(1.,.75+.4*body,on);
 return tone*(.2+.96*lum);
}
void main(){
 if(uHem==1){o=vec4((gl_FrontFacing?uClothB:uClothA)*(.42+.3*vT.y),1.);return;}   // 布的厚度：背后垫一层，侧着时露出一道边
 bool front=uStill==1||!gl_FrontFacing;
 vec2 t=front?vT:vec2(1.-vT.x,vT.y);
 vec4 R=front?uRectA:uRectB,S=front?uSizeA:uSizeB;
 vec2 at=uStill==1?gl_FragCoord.xy/uRes:vec2(R.x+R.z*t.x,uRes.y-(R.y+R.w*t.y))/uRes;
 vec4 a0,a1,a2;
 if(front){a0=texture(uA0,at);a1=texture(uA1,at);a2=texture(uA2,at);}else{a0=texture(uB0,at);a1=texture(uB1,at);a2=texture(uB2,at);}
 vec3 X=vec3(cos(vPhi),0.,sin(vPhi)),Z=vec3(-sin(vPhi),0.,cos(vPhi));
 if(!front){X=-X;Z=-Z;}
 vec3 L=normalize(uLamp-vP),V=vec3(0.,0.,1.);
 vec3 l=vec3(dot(L,X),L.y,dot(L,Z));                           // 灯在布自己的坐标里
 vec3 v=vec3(X.z,0.,Z.z);
 vec3 h=normalize(l+v);
 vec2 q=t*S.xy;
 float ink;
 vec3 tone=front?uClothA:uClothB;
 vec3 base=cloth(q,S.z,tone,l,ink);
 float line=front?texture(uLineA,t).r*uInkA:texture(uLineB,t).r*uInkB;
 float dark=step(dot(tone,vec3(.3,.6,.1)),.35);
 base=mix(base,mix(tone*vec3(.40,.43,.52),tone+.3,dark),line*.42*ink);
 base*=.86+.2*max(l.z,0.);
 vec3 col=base*(1.-a0.a)+a0.rgb;
 float cov=a1.a;
 if(cov>.004){
  vec3 m=a1.rgb/cov*2.-1.;vec4 n=a2/cov;
  float th=.5*atan(m.y,m.x),s=clamp(m.z,-1.,1.),u=n.x*2.-1.;
  vec2 d=vec2(cos(th),sin(th));
  float wide=S.w*S.z;                                          // 一根线几个画布像素
  float close=smoothstep(3.,9.,wide);
  // 针脚两头扎进布里，中间拱起。离远了收掉大半：不然每针各闪各的，成了一地碎点，看不出成片的缎光
  float lift=-u*mix(.07,.26,close)+(n.y-.5)*mix(.08,.16,close);
  float lit=(n.y-.5)*mix(.05,.10,close);
  d=vec2(d.x-d.y*lit,d.y+d.x*lit);
  vec3 T=normalize(vec3(d,lift));
  vec3 B=vec3(-d.y,d.x,0.);
  vec3 N=normalize(cross(T,B));if(N.z<0.)N=-N;
  float near=smoothstep(5.,13.,wide),bump=0.;
  if(near>0.){                                                 // 凑近了才有的丝缕：一根绣线是一绺没绞紧的细丝，并排着、微微拧着走
   float along=dot(q,d)/S.w,id=n.y*61.;
   float x=s*3.1+sin(along*.21+id)*.5+along*.05*(n.y-.5);
   float w1=sin(x*3.1416+id),w2=sin(x*8.7+id*1.7+sin(along*.13+id)*1.3);
   float f2=smoothstep(12.,26.,wide);
   bump=near*(cos(x*3.1416+id)*.26+cos(x*8.7+id*1.7)*.34*f2);
   col*=1.+near*(w1*.045+w2*.085*f2);
   T=normalize(T+B*near*(.05*sin(along*.21+id)+.05*w2*f2));
  }
  float e=s*s*s*.75+s*.3+bump;                                 // 线是扁扁的一绺，不是圆棍：中间平，边上才弯下去
  vec3 M=normalize(N*sqrt(max(.08,1.-e*e))+B*e);
  float th_=dot(T,h),sn=sqrt(max(0.,1.-th_*th_));
  float dif=max(dot(M,l),0.),nh=max(dot(M,h),0.);
  float sheen=pow(sn,14.),glint=pow(sn,110.)*pow(nh,14.);
  float edge=1.-.24*s*s*s*s;
  float body=mix(.74+.12*dif,(mix(.58,.44,close)+.40*dif)*edge+mix(.32,.50,close)*sheen*(.35+.65*nh),mix(.72,1.,n.z)); // 离远了丝光收一点；细针也跟着亮一些，不然满脸暗点
  vec3 alb=a0.rgb/max(a0.a,.001);
  vec3 silk=mix(alb,vec3(1.),.22)*(.25+.75*sqrt(max(max(alb.r,alb.g),max(alb.b,.02))));
  float band=uSweep>0.&&uSweep<1.?exp(-pow(abs((t.x*.8+t.y*.35-mix(-.25,1.4,uSweep))*7.5),2.)):0.;
  vec3 lt=a0.rgb*body*(front?uGain.x:uGain.y)+silk*cov*mix(.2,1.,n.z)*(glint*.55+band*(.16+.62*pow(nh,8.)*(.4+sheen)));
  float hi=max(lt.r,max(lt.g,lt.b));                           // 亮处慢慢收住。三色一起收，橙还是橙，不会亮成黄的、白的
  if(hi>.80)lt*=(.80+(1.-exp(-(hi-.80)*4.))*.20)/hi;
  col=mix(col,base*(1.-a0.a)+lt,cov);
 }
 // 画和布之间：颜色从手点的地方往外褪；变回画时再一片片长回来
 if(uDrain<1.||uBack>0.){
  vec4 p4=front?texture(uPic,t):texture(uPicB,t);
  vec3 pic=mix(uBg,p4.rgb,p4.a);
  vec2 dq=(q-uFrom)/max(S.x,S.y);
  float r=length(dq)+(vnoise(q/max(S.x,S.y)*9.)-.5)*.16+(vnoise(q/max(S.x,S.y)*31.)-.5)*.05;
  if(uDrain<1.){
   float far=uDrain*1.9-.1;
   float m1=smoothstep(0.,.30,far-r),m2=smoothstep(.12,.42,far-r);
   if(uDrain<=0.)m1=m2=0.;
   float g=dot(pic,vec3(.3,.6,.1));
   vec3 pale=mix(mix(pic,vec3(g),.5),base,.55);
   col=mix(mix(pic,pale,m1),col,m2);
  }
  if(uBack>0.){float m=smoothstep(0.,.36,uBack*1.9-r);if(uBack>=1.)m=1.;col=mix(col,pic,m);}
 }
 o=vec4(col,1.);
}`,
  /** 页面底色，布底下一圈软影子 */
  PAGE: `in vec2 v;out vec4 o;uniform vec3 uBg;uniform vec4 uRect;uniform vec2 uRes;uniform float uOn;
void main(){vec2 p=v*uRes,c=uRect.xy+uRect.zw*.5+vec2(0.,uRes.y*.008);vec2 d=abs(p-c)-uRect.zw*.5;
 float r=length(max(d,0.))/(uRes.y*.022);float g=dot(uBg,vec3(.3,.6,.1));o=vec4(uBg*(1.-uOn*mix(.5,.26,g)*exp(-r*r*.5-r*.6)),1.);}`,
  /** 原画照放，一个像素都不动 */
  COPY: `in vec2 v;out vec4 o;uniform sampler2D uPic;uniform vec3 uBg;void main(){vec4 c=texture(uPic,v);o=vec4(mix(uBg,c.rgb,c.a),1.);}`,
  /** 一段线：折线两边各撑出半根线宽 */
  LINE: `layout(location=0) in vec4 aP;layout(location=1) in vec4 aC;layout(location=2) in vec4 aD;uniform vec2 uRes,uOff;uniform float uFat;out vec4 vC;out float vS;out vec3 vT;
void main(){vec2 p=aP.xy+vec2(-aD.y,aD.x)*aP.z*(aP.w+uFat)+uOff*aD.z;gl_Position=vec4(p/uRes*2.-1.,0.,1.);gl_Position.y*=-1.;vC=aC;vS=aP.z;vT=vec3(aD.xy,aP.w+uFat);}`,
  LINED: `in vec4 vC;in float vS;in vec3 vT;out vec4 o;uniform int uDark;uniform vec2 uLight;
void main(){float px=vT.z,e=clamp((1.-abs(vS))*px,0.,1.)*vC.a;
 if(uDark==1){float a=(1.-vS*vS);o=vec4(0.,0.,0.,a*a*.34*vC.a);return;}
 float k=abs(dot(normalize(vT.xy),uLight));float sn=sqrt(max(0.,1.-k*k*.8));
 float z=sqrt(max(0.,1.-vS*vS));vec3 c=vC.rgb*(.42+.62*z)+mix(vC.rgb,vec3(1.),.4)*pow(z,6.)*pow(sn,12.)*.4;o=vec4(c*e,e);}`,
  /** 针：细长的一根钢，尖上有寒光；扎进布里的那一截不画。连同布上陷下去的一小圈 */
  PIN: `layout(location=0) in vec4 aP;layout(location=1) in vec4 aD;uniform vec2 uRes;uniform int uKind;out vec2 vL;out vec4 vI;flat out vec2 vK;
void main(){vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;vec2 p;float len=length(aD.xy),w=aD.z;vec2 T=aD.xy/max(len,1e-3),B=vec2(-T.y,T.x);
 if(uKind==0){float r=len*.26;p=aP.xy+T*len*aP.w+q*r;vL=q;}
 else{float g=uKind==1?w*2.6:w+1.5;vec2 o=uKind==1?vec2(.35,.6)*aP.z*len*.5:vec2(0.);vL=vec2((q.x*.5+.5)*(len+2.*g)-g,q.y*g);p=aP.xy+T*vL.x+B*vL.y+o*(uKind==1?1.:0.);}
 vI=vec4(len,w,aP.z,aP.w);vK=vec2(aD.w,0.);gl_Position=vec4(p/uRes*2.-1.,0.,1.);gl_Position.y*=-1.;}`,
  PINNED: `in vec2 vL;in vec4 vI;flat in vec2 vK;out vec4 o;uniform int uKind;
void main(){float len=vI.x,w=vI.y,al=vK.x;
 if(uKind==0){float r=length(vL);float a=exp(-r*r*7.)*smoothstep(0.,.12,vI.w)*al;o=vec4(0.,0.,0.,a*.34);return;}
 float cut=vI.w*len,x=vL.x;                                // x=0 是针尖
 float r=w*smoothstep(-.02,.34,x/len)*mix(1.,.82,smoothstep(.8,1.,x/len));
 if(uKind==1){float d=max(abs(vL.y)-r,max(cut-x,x-len));o=vec4(0.,0.,0.,.26*al*smoothstep(w*2.4,-w*.4,d));return;}
 float d=max(abs(vL.y)-r,max(cut-x,x-len));float a=clamp(.5-d,0.,1.)*al;
 float eye=length(vec2((x-len*.93)/(len*.035),vL.y/(w*.42)));a*=mix(.15,1.,smoothstep(.7,1.2,eye));
 float s=vL.y/max(r,.4);float z=sqrt(max(0.,1.-s*s));
 vec3 c=mix(vec3(.30,.33,.40),vec3(.93,.95,1.),smoothstep(-.7,.5,-s)*z);c+=pow(max(0.,1.-abs(s+.35)*1.6),3.)*.35;
 float tip=exp(-pow(abs((x-cut-len*.05)/(len*.05)),2.));c+=tip*.35;
 o=vec4(min(c,1.)*a,a);}`,
};
codimgSilk.LIGHT = codimgSilk.LIGHT.replace('@NOISE@', codimgSilk.NOISE);
