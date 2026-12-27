/* 彩虹膜：画的原色都保住，光加在上面。每一项是接进 foil.js 正面着色器的片段，能写的插槽：
   seat   照灯之前，改 t（丝的走向）、off（这一点朝哪偏）、rel（起伏）
   light  照灯之后，改 f（彩光）、glit（亮片）；lit、env 是这里有多亮
   mix    画和光怎么合成 c，不写就是保住原色的那种；uFoil 是 0 时必须正好等于 art
   decl   自己要的 uniform 和函数，值由 set(C) 给
   raw    灰蒙蒙的画，art 默认已经把明暗撑开了（foil.js 的 punch）；要画本来样子的、自己另算明暗的写 true */
/** 零星的亮点：每格一粒，keep 是留下几成；朝向各不相同，按 .8 一圈绕回来，怎么歪都有几粒正亮着。cs 是短边为 1 的卡面坐标，fp 是一个像素多大 */
const PACK_STARS = (n, keep, cs, fp) => `{vec2 p=mat2(.8,.6,-.6,.8)*${cs}*${n}.,id=floor(p);float h1=hash(id+.31),h2=hash(id.yx+17.7),h3=hash(id*1.31+41.3),h4=hash(id+vec2(5.1,71.9));
   float fw=${fp}*${n}.,rad=mix(.06,.16,h3*h3),big=max(rad,fw*.6),cov=clamp((big-length(p-id-.5-(vec2(h1,h2)-.5)*.6))/fw+.5,0.,1.)*rad*rad/(big*big)*(1.-smoothstep(.5,1.,fw));
   if(cov>0.&&h4<${keep}){vec2 nf=vec2(h2,h4/${keep})*.8;float sp=0.;for(int j=0;j<4;j++){vec2 dq=mod(Q[j]-nf+.4,.8)-.4;sp+=LAMP[j].w*exp(-dot(dq,dq)/.012);}
    glit+=cov*sp*mix(vec3(1.),spectral(h1*.85+.07)*1.8,.5)*2.5;}}`;
Object.assign(PACK_FINISH, {
  /** 亮膜：普通卡。画不变，膜面照出两块柔光板，一宽一窄，转动时整块滑过去。
      柔光板挂在卡片前面、按卡的大小摆，卡在屏幕上哪里、多大，倒影都是那么大一块 */
  gloss: {
    raw: true,
    mix: `{
  float sh=min(uIn.x/uIn.y,1.),m=min(uIn.x,uIn.y),fp=pw/sh;vec2 cs=cg/sh;
  // 橘皮：膜面极细的起伏，加上整张卡一点点不平，倒影的边才不是死直的。视线只算卡片中心以外的那部分：卡挪到屏幕边上，倒影不跟着跑掉
  vec2 peel=(vec2(noise2(cs*44.),noise2(cs*44.+31.7))-.5)*(1.-smoothstep(.15,.4,fp*44.))*.006+(vec2(noise2(cs*2.6+7.),noise2(cs*2.6+19.))-.5)*.012;
  vec3 r=reflect(-normalize(gV-normalize(vec3(0.,0.,uD)-uC)+vec3(0.,0.,1.)),normalize(gN+gX*peel.x-gY*peel.y));float s=(uC.z+m*1.6-vP.z)/max(r.z,.05),g=0.;
  vec2 h=(mat2(.951,-.309,.309,.951)*((vP+r*s).xy-uC.xy))/m;
  for(int k=0;k<2;k++){vec2 q=abs(h-(k==0?vec2(.35,.3):vec2(-.8,0.)))-(k==0?vec2(.48,.85):vec2(.09,1.25));float d=length(max(q,0.))+min(max(q.x,q.y),0.)-.05;
   g+=(1.-smoothstep(-.008,.008,d))*(k==0?1.:.6)*mix(1.,.82,smoothstep(-.45,0.,d));}
  g*=step(.05,r.z)*mute;c=art*(1.-.1*smoothstep(.5,1.,lum))+g*(.09+.14*(1.-art))+studio(r)*.012;c=mix(art,c,uFoil);}`,
  },
  /** 刻纹：光顺着画里的丝走，都在 foil.js 里 */
  etch: {},
  /** 冰裂：一格一个朝向；裂缝是格子的交界，有粗有细，有的几乎看不见 */
  ice: {
    seat: `float crack,facet;{
  vec2 p=cg*5.6,ic=floor(p),fc=p-ic,mr=vec2(0.),id=ic,nb=ic;float d1=9.,de=9.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 c=ic+vec2(x,y),r=vec2(x,y)+vec2(hash(c+3.7),hash(c.yx+9.1))-fc;float q=dot(r,r);if(q<d1){d1=q;mr=r;id=c;}}
  for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){vec2 c=ic+vec2(x,y),r=vec2(x,y)+vec2(hash(c+3.7),hash(c.yx+9.1))-fc;if(dot(r-mr,r-mr)>1e-5){float q=dot(.5*(mr+r),normalize(r-mr));if(q<de){de=q;nb=c;}}}
  float w=pw*5.6,eh=hash(id+nb+.5),thick=.012*eh*eh;crack=(1.-smoothstep(thick,thick+max(w*1.5,.012),de))*mix(.12,1.25,eh);facet=(hash(id+2.9)-.5)*smoothstep(0.,.25,de);
  float th=hash(id+21.3)*PI;vec2 tc=vec2(cos(th),sin(th));t=normalize(mix(t*(dot(t,tc)<0.?-1.:1.),tc,.75));off=(vec2(hash(id+5.5),hash(id+8.8))-.5)*.5;}`,
    light: `f=f*(1.15+facet*.5)+crack*(.03+.3*lit)*mute;`,
  },
  /** 放射：光从焦点射开，彩虹沿着半径排 */
  ray: {
    light: `{
  vec2 fo=(uFocus-uCrop.xy)/uCrop.zw,gp=(in01-fo)*vec2(uIn.x/uIn.y,1.);float r=length(gp),th=atan(gp.y,gp.x)/TAU+.5,rays=0.,ph=0.;
  for(int k=0;k<3;k++){float n=k==0?38.:k==1?104.:250.,x=th*n,i=min(floor(x),n-1.),fr=x-i-.5;
   float h1=hash(vec2(i,n)),h2=hash(vec2(n,i+.5)),h3=hash(vec2(i+9.,n*.37)),wd2=mix(.16,.5,h2),far=mix(.35,1.6,h1),from=h3*.07;
   float thin=smoothstep(.15,.45,n/(TAU*max(r,1e-3))*pw); // 靠近焦点一道道挤在一起，分不开了就取平均
   rays+=(k==0?1.:k==1?.6:.3)*mix(exp(-fr*fr/(wd2*wd2)),wd2*1.77,thin)*smoothstep(from,from+.06,r)*(1.-smoothstep(far*.5,far,r));
   if(k<2)ph+=(h1-.5)*(k==0?.03:.016)*(1.-thin);}
  // 颜色只看主灯在焦点上的半角向量：一整圈一个颜色，倾斜时一圈圈往外走
  vec3 Pf=uC+uR*vec3((fo*2.-1.)*uIn*vec2(1.,-1.),0.),S=normalize(LAMP[0].xyz-Pf)+normalize(vec3(0.,0.,uD)-Pf);
  float a=r*1.5-length(vec2(dot(S,uR[0]),dot(S,uR[1])))*2.4+ph*6.,lift=.5+.5*cos(TAU*(a*.5+.08));
  f=f*.22+mix(spectral(fract(a)*.92+.04),vec3(.8),.08)*(.4+.6*lift)*(.1+.95*min(rays,1.3))*mix(mix(.08,.7,smoothstep(.18,.6,r)),1.,sure*mix(.4,1.,gr))*1.05*mute;rel*=.5;}`,
  },
  /** 星尘：一层层细小的亮片，各有各的朝向，半角向量对上了才亮 */
  dust: {
    light: `{
  float band=dot(cg-vec2(.5*uIn.x/uIn.y,.5),vec2(.53,.85))+(noise2(cg*3.1+3.)-.5)*.3,dens=(.2+.8*exp(-band*band/.03)+.25*noise2(cg*7.3))*mix(mix(.05,.6,smoothstep(.15,.5,length((in01-(uFocus-uCrop.xy)/uCrop.zw)*vec2(uIn.x/uIn.y,1.)))),1.,sure*mix(.3,1.,gr)); // 斜着一条密的，像银河
  for(int k=0;k<4;k++){float n=k==0?46.:k==1?84.:k==2?140.:230.,an=float(k)*1.9+.4;vec2 p=mat2(cos(an),sin(an),-sin(an),cos(an))*cg*n+float(k)*13.7,id=floor(p);
   float h1=hash(id+.31),h2=hash(id.yx+17.7),h3=hash(id*1.31+41.3),h4=hash(id+vec2(5.1,71.9)),h5=hash(id.yx*.77+3.3),h6=hash(id+vec2(99.1,.7));
   float fw=pw*n,rad=mix(.10,.24,h3*h3),big=max(rad,fw*.6); // 比一个像素还小的，摊成一个像素那么大、相应变暗
   float cov=clamp((big-length(p-id-.5-(vec2(h1,h2)-.5)*.5))/fw+.5,0.,1.)*rad/big*(1.-smoothstep(.5,1.,fw));
   if(cov<=0.||h5>dens)continue;
   vec2 nf=vec2(cos(h4*TAU),sin(h4*TAU))*sqrt(h6)*.8;float sp=0.;for(int j=0;j<4;j++){vec2 dq=Q[j]-nf;sp+=LAMP[j].w*exp(-dot(dq,dq)/.03);}
   glit+=cov*sp*mix(vec3(1.),spectral(fract(h3*7.3+h1+dot(Q[0],nf)*1.5)*.85+.07)*1.9,mix(.75,.35,h3))*3.;}
  f*=.85;glit*=mute;rel*=.5;}`,
  },
  /** 方格：斜着铺满的小镜子，一格一个朝向，半角向量对上了才亮；邻近的朝向差不多，亮起来成片。
      朝向按 .7 一圈绕回来（像光栅的一级级），卡片摆在哪、歪多少，亮着的格子都差不多一样多；焦点附近收着点，别盖住脸 */
  tile: {
    light: `float seam;{
  float sh=min(uIn.x/uIn.y,1.),n=18.,fw=pw/sh*n;vec2 p=mat2(.7071,.7071,-.7071,.7071)*cg/sh*n,id=floor(p),fc=p-id-.5,cc=id+.5;
  vec2 nf=vec2(noise2(cc*.17+3.1),noise2(cc*.17+41.7))*1.3+(vec2(hash(id+.31),hash(id.yx+17.7))-.5)*.14;
  float an=.6+(noise2(cc*.11+7.3)-.5)*2.4,tone=(noise2(cc*.09+23.1)-.5)*.5,d=.5-max(abs(fc.x),abs(fc.y)),gap=.03,thin=1.-smoothstep(.3,.6,fw);vec2 ax=vec2(cos(an),sin(an));
  float m=clamp((d-max(gap,fw*.5))/fw+.5,0.,1.)*thin;seam=(clamp((gap-d)/fw+.5,0.,1.)-clamp((-gap-d)/fw+.5,0.,1.))*thin;
  vec3 col=vec3(0.);float sum2=1e-4,top2=0.;
  for(int j=0;j<4;j++){vec2 dq=mod(Q[j]-nf+.35,.7)-.35;float q2=dot(dq,dq),k=LAMP[j].w*exp(-q2/.012);
   col+=k*k*(spectral(clamp(.5+dot(dq,ax)*3.2+dot(fc,ax)*.12+tone,0.,1.)*.9+.05)*(1.15+.5*dot(fc,ax))+exp(-q2/.0015)*.7);sum2+=k*k;top2=max(top2,k);}
  f=col/sum2*top2*m*mute*mix(.45,1.,smoothstep(.12,.42,length((in01-(uFocus-uCrop.xy)/uCrop.zw)*vec2(uIn.x/uIn.y,1.))/sh));}`,
    mix: `c=art*(1.-uFoil*(min(max(f.r,max(f.g,f.b)),1.)*.5*mix(.6,1.,lum)+seam*.1*mute))+f*(art*.45+.5)*uFoil;`,
  },
  /** 泡闪：三层大小不一的圆泡，大的盖住小的；每个是一颗浅浅的凸透镜，各认一盏灯，朝灯的那边一弯彩虹月牙、一道亮边，背灯的那边暗一线 */
  cosmos: {
    light: `float shade=0.;{
  float sh=min(uIn.x/uIn.y,1.),fp=pw/sh,dens=noise2(cg/sh*2.1+5.3),face=mix(.4,1.,smoothstep(.12,.42,length((in01-(uFocus-uCrop.xy)/uCrop.zw)*vec2(uIn.x/uIn.y,1.))/sh));vec2 cs=cg/sh;f=vec3(0.);
  for(int k=0;k<3;k++){float n=k==0?23.:k==1?9.5:4.4,an=float(k)*1.1+.5;vec2 p=mat2(cos(an),sin(an),-sin(an),cos(an))*cs*n+float(k)*7.3,id=floor(p);
   float h1=hash(id+.31),h2=hash(id.yx+17.7),h3=hash(id*1.31+41.3),h4=hash(id+vec2(5.1,71.9)),h5=hash(id.yx*.77+3.3);
   if(h4>(k==0?.32:k==1?.5:.55)+(dens-.5)*.9)continue;
   float rad=k==2?mix(.24,.37,h3):mix(.12,.4,h3*h3),fw=fp*n/rad;vec2 rho=(p-id-.5-(vec2(h1,h2)-.5)*(1.-2.*rad))/rad;float r=length(rho),cov=clamp((1.-r)/fw+.5,0.,1.);
   if(cov<=0.)continue;
   // 泡里的月牙：整个圆减去往背光那边挪开一点的圆。灯越偏，月牙越细；颜色从里往外走一小段光谱
   int j=int(h5*4.);vec2 dq=mod(Q[j]-vec2(h3,h1)*.8+.4,.8)-.4;float ql=length(dq),side=dot(rho,dq)/max(r*ql,1e-3),dl=mix(.55,.2,smoothstep(.05,.45,ql));
   float u=(length(rho+dq/max(ql,1e-3)*dl)-1.+.5*dl)/(1.5*dl),lit2=LAMP[j].w*mix(.5,1.,exp(-ql*ql/.08))*(1.-smoothstep(.3,.4,max(abs(dq.x),abs(dq.y)))),tiny=smoothstep(.25,.6,fw),rim=clamp((r-1.+max(.07,fw))/fw,0.,1.);
   vec3 b=spectral((.7*abs(fract(h2+dot(dq,vec2(.9,.5))*.8)*2.-1.)+.3*u)*.84+.08)*smoothstep(0.,.55,u)*(1.+u)*smoothstep(.02,.12,ql)*lit2*face*1.2+vec3(.085+.04*side*r+exp(-ql*ql/.012-r*r*1.5)*.1+rim*(.17+.3*max(side,0.)*lit2));
   f=mix(f,mix(b,vec3(.3*lit2),tiny),cov);shade=mix(shade,(.3+rim*(.4+max(-side,0.)*min(lit2*2.,1.)))*(1.-tiny),cov);}
  ${PACK_STARS(64, .16, 'cs', 'fp')}glit*=1.-min(shade*9.,1.);
  f*=mute;glit*=mute;shade*=mute;}`,
    mix: `c=art*(1.-uFoil*(min(max(f.r,max(f.g,f.b)),1.)*.6*lum+shade*.2))+(f*(art*.5+.45)+glit*(art*.6+.5))*uFoil;`,
  },
  /** 彩虹：画的明暗留着，颜色换成一层浅浅的彩虹，顺着丝和位置流；刻线和高光照旧 */
  rainbow: {
    raw: true,
    decl: `uniform vec3 uSpan;
vec3 pastel(float x){vec3 s=vec3(0.);float n=0.;
 for(int i=0;i<5;i++){float w=exp(3.*(cos(TAU*(x-float(i)*.2))-1.));s+=w*(i==0?vec3(1.,.66,.78):i==1?vec3(1.,.86,.56):i==2?vec3(.62,.95,.78):i==3?vec3(.58,.80,1.):vec3(.80,.68,1.));n+=w;}return s/n;}`,
    light: `{float sh=min(uIn.x/uIn.y,1.);${PACK_STARS(110, .1, '(cg/sh)', '(pw/sh)')}glit*=mute*smoothstep(.1,.6,lum);}`,
    mix: `{
  float sh=min(uIn.x/uIn.y,1.),x=dot(cg/sh,vec2(.55,.42))+wd.w*.3+st.y*.03+dot(Q[0],vec2(.8,.6))*.9;
  // 暗处颜色要浓（浅色压暗了就是灰的），中间调最淡，亮处往白里去
  vec3 pal=pastel(x);float v=smoothstep(-.08,1.,pow(mix(lum,clamp((lum-uSpan.x)/max(uSpan.y-uSpan.x,.2),0.,1.),.75),.8));
  c=mix(pow(pal,vec3(mix(2.6,1.,smoothstep(0.,.55,v))))*mix(.27,.78,smoothstep(0.,.5,v)),vec3(1.),.55*smoothstep(.5,1.,v));
  c=mix(c,art,.15)*mix(.85,1.1,env)*(1.+rel*e.x*.25)+f*(c*.7+.2)+glit*(c*.5+.5);c=mix(art,c,uFoil);}`,
  },
  /** 幻影：画成了封在膜下面的一层银白浮影，只剩浅浅的明暗；很宽的一道光带扫到哪，原来的颜色在哪显出来，红绿蓝先后错开一点 */
  ghost: {
    mix: `{
  float sh=min(uIn.x/uIn.y,1.);vec2 cs=cg/sh,dn=vec2(.96,.28),vt=vec2(dot(gV,X),-dot(gV,Y))/max(dot(gV,gN),.3),k=sh*uCrop.zw/vec2(uIn.x/uIn.y,1.);
  // 只认两盏灯，四盏的带子连成一片就没有银白了。光带的宽窄跟着卡的大小：卡小了，半角向量在卡面上变得少，带子也得窄，不然整张一起亮、一起灭；也不能窄得太快，小卡转半天等不到它
  vec3 rev=vec3(0.);float glare=0.,sc=sqrt(min(uIn.x,uIn.y)/.275);
  for(int j=0;j<4;j+=2){float a=dot(Q[j],dn)/sc;rev+=LAMP[j].w*(1.-smoothstep(.05,.21,abs(a+vec3(-.012,0.,.012))));glare+=LAMP[j].w*exp(-a*a/.006);}
  rev=min(rev,1.);float edge=4.*rev.g*(1.-rev.g),o=mix(.0035,0.,rev.g)+.005*edge,dz=.003*(1.-rev.g);
  // 像悬在卡面底下：顺着视线错开去取，三个颜色各在不同的深度、各偏一个方向
  vec3 s1=punch(texture(uArt,uv+(vec2(0.,-1.)*o-vt*(.02-dz))*k).rgb),s2=punch(texture(uArt,uv+(vec2(.866,.5)*o-vt*.02)*k).rgb),s3=punch(texture(uArt,uv+(vec2(-.866,.5)*o-vt*(.02+dz))*k).rgb);
  if(mat)s1=s2=s3=art;
  const vec3 W=vec3(.3,.6,.1);float l1=dot(s1,W),l2=dot(s2,W),l3=dot(s3,W),lm=(l1+l2+l3)/3.,sl=mat?lm:dot(punch(textureLod(uSoft,uv,0.).rgb),W);
  float tone=.8+clamp(lm-sl,-.22,.22)*1.1+(sl-.5)*.22+(l2-l3)*1.5+rel*e.x*.03;
  vec3 pearl=.5+.5*cos(TAU*(dot(Q[0],vec2(.7,.5))*1.3+lm*.5+cs.y*.35+vec3(0.,.33,.67)));
  vec3 silver=vec3(.87,.9,.95)*tone*(1.+(pearl-.5)*.12)*mix(.9,1.06,env)+f*.12;
  c=mix(silver,vec3(s1.r,s2.g,s3.b)*1.04,rev*.94)+glare*.1*mute;if(mat)c=art*(1.+rev.g*.3);c=mix(art,c,uFoil);}`,
  },
});
