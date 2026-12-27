/* 金属和涂层：把画变成另一种材料。插槽怎么写见 film.js 开头 */
Object.assign(PACK_FINISH, {
  /** 银版：刻线的粗细跟着明暗走 */
  ink: {
    mix: `{float k=clamp(1.-pow(lum,.62)*1.06,.03,.95),thr=cos(PI*k),aw=clamp(px*2.6,.05,2.);
  float ink=mix(smoothstep(thr-aw*.5,thr+aw*.5,e.x),k,smoothstep(.35,.8,px));
  c=mix(vec3(.70,.72,.75)*mix(.62,1.18,env)+f*.8,vec3(.045,.045,.06)+f*.05,ink);c=mix(art,c,uFoil);}`,
  },
  /** 金箔：整张金色，明暗照画的来 */
  gold: {
    mix: `{float gv=smoothstep(0.,.95,pow(lum,.75));
  vec3 gd=gv<.4?mix(vec3(.085,.036,.008),vec3(.44,.24,.04),gv/.4):gv<.75?mix(vec3(.44,.24,.04),vec3(.80,.55,.15),(gv-.4)/.35):mix(vec3(.80,.55,.15),vec3(.97,.80,.42),(gv-.75)/.25);
  c=gd*mix(vec3(.68,.5,.28),vec3(1.1),env)*(1.+rel*e.x*.3)+(dot(f,vec3(.33))*.5+f*.14)*vec3(1.,.78,.36)*(gd*.9+.08);c=mix(art,c,uFoil);}`,
  },
  /** 浮雕：整张画冲压成一片金属。高度就是明暗，坡度在 foil.js 的 face 里算好（大形、细节两级）；颜色是画自己的，光是金属的 */
  relief: {
    raw: true,
    decl: `uniform sampler2D uBump;uniform vec3 uSpan;
// 坡度放大了看不能有棱：四次采样的三次样条
vec4 smooth4(sampler2D T,vec2 u,float lod){vec2 ts=vec2(textureSize(T,0)),p=u*ts-.5,i=floor(p),f=p-i,f2=f*f,f3=f2*f,w0=(1.-f)*(1.-f)*(1.-f)/6.,w1=(4.-6.*f2+3.*f3)/6.,w3=f3/6.,g0=w0+w1,g1=1.-g0,h0=(i-.5+w1/g0)/ts,h1=(i+1.5+w3/g1)/ts;
 return g0.y*(g0.x*textureLod(T,h0,lod)+g1.x*textureLod(T,vec2(h1.x,h0.y),lod))+g1.y*(g0.x*textureLod(T,vec2(h0.x,h1.y),lod)+g1.x*textureLod(T,h1,lod));}`,
    set: (C) => ({ uBump: C.F.bump }),
    mix: `{vec2 tp=fwidth(uv*vec2(textureSize(uBump,0)));vec4 sl=smooth4(uBump,uv,log2(max(max(tp.x,tp.y)*.75,1.))); // 缩小了看就取抹平了的那一级，不然会闪
  float amp=(mat?0.:1.)/max(uSpan.y-uSpan.x,.3),soft=dot(textureLod(uSoft,uv,0.).rgb,vec3(.3,.6,.1));
  vec2 slope=(sl.xy*5.+sl.zw*4.5)*amp*vec2(1.,-1.);
  vec3 nl=normalize(vec3(-slope,1.)),nw=normalize(gX*nl.x+gY*nl.y+gN*nl.z);float E=studio(reflect(-gV,nw)),sp=0.,wash=0.;
  // 不是镜子：一半照见摄影棚，一半是缎面上摊开的光
  for(int j=0;j<4;j++){float hn=max(dot(normalize(normalize(KEY[j].xyz-vP)+gV),nw),0.);sp+=KEY[j].w*pow(hn,40.);wash+=KEY[j].w*pow(hn,5.);}
  E=mix(E,.12+wash*.38,.5);
  // 鼓起来的棱亮一点、带金，凹下去的窝暗一点
  float ridge=clamp((lum-soft)*amp*2.5,0.,1.),pit=clamp((soft-lum)*amp*2.5,0.,1.);
  c=art*(.56+.7*E)*(1.-.4*pit)+(sp*.7+ridge*E*.25)*mix(art+.12,vec3(1.,.78,.36),.6);c=mix(art,c,uFoil);}`,
  },
  /** 黑金：黑色钢琴漆的底，画用金线刻出来，亮处金线密得连成金面；漆面上一道绕着焦点转的锥形柔光，像唱片 */
  black: {
    raw: true,
    decl: `uniform vec3 uSpan;`,
    mix: `{float v=clamp((lum-uSpan.x)/max(uSpan.y-uSpan.x,.25),0.,1.);v=mix(v,1.-v,uSpan.z); // 白底的画反过来：底是黑漆，深色的线是金
  float k=clamp(1.02-pow(v,1.1)*.98,.05,.985),thr=cos(PI*k),aw=clamp(px*2.6,.05,2.),ink=mix(smoothstep(thr-aw*.5,thr+aw*.5,e.x),k,smoothstep(.35,.8,px));
  // 漆面像一张光盘：纹路绕着焦点一圈圈，半角向量顺着半径的地方亮，所以是一对对锥形，锥形里从里到外排着彩虹，倾斜时绕着转
  vec2 gp=(in01-(uFocus-uCrop.xy)/uCrop.zw)*vec2(uIn.x/uIn.y,1.);float r=length(gp),cone=0.,gl=0.;vec2 dr=gp/max(r,1e-4);vec3 disc=vec3(0.);
  for(int j=0;j<4;j++){float a=Q[j].x*dr.y-Q[j].y*dr.x,u=dot(Q[j],dr),w=LAMP[j].w*exp(-u*u/.6),k=w*(exp(-a*a/.004)+.35*exp(-a*a/.03));cone+=k;disc+=k*grating(u*.8);}
  float groove=smoothstep(0.,.05,r)*mix(1.,.8+.4*noise1(r*240.),1.-smoothstep(.2,.6,pw*240.))*mute;cone*=groove;disc*=groove;
  // 几点金粉
  for(int n=0;n<2;n++){float m=n==0?38.:71.;vec2 p=mat2(.8,.6,-.6,.8)*cg*m+float(n)*7.3,id=floor(p);float h1=hash(id+.31),h2=hash(id.yx+17.7),h3=hash(id*1.31+41.3),fw=pw*m,rad=mix(.05,.13,h3),big=max(rad,fw*.6);
   if(hash(id+vec2(5.1,71.9))>.08)continue;
   vec2 nf=vec2(cos(h1*TAU),sin(h1*TAU))*sqrt(h2)*.7;float s=0.;for(int j=0;j<4;j++){vec2 dq=Q[j]-nf;s+=LAMP[j].w*exp(-dot(dq,dq)/.05);}
   gl+=clamp((big-length(p-id-.5-(vec2(h1,h2)-.5)*.6))/fw+.5,0.,1.)*rad*rad/(big*big)*(.04+s*s*1.3);}
  // 金线是一根根鼓起来的金属丝：朝着灯的一侧亮，背着的一侧暗；金子暗处发红、亮处发白
  float m=(.4+.62*env+cone*.5)*(1.+rel*.55*dot(e.yz,Q[0]/max(length(Q[0]),1e-3)))*mix(.8,1.08,v);
  vec3 gold=(m<.55?mix(vec3(.27,.11,.015),vec3(.86,.55,.13),m/.55):mix(vec3(.86,.55,.13),vec3(1.04,.82,.4),min((m-.55)/.8,1.)))+dot(f,vec3(.33))*.5*vec3(1.,.82,.45);
  vec3 lacquer=vec3(.012,.011,.014)+disc*.55+vec3(1.,.88,.7)*cone*.05+vec3(.9,.95,1.)*.02*env;
  c=mix(gold,lacquer,ink)+gl*vec3(1.,.8,.4)*mute;c=mix(art,c,uFoil);}`,
  },
});
