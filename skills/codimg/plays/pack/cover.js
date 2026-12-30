/* 卡包的封面。盲盒的包看不出里面是什么：上面只有一个 logo，好看全靠料子。四种料子，各写三样：
   draw 在印版上画什么（红是图案，绿是印上去的字，蓝是满版的小花），rule 底子上的刻线朝哪、多密，skin 每一帧怎么打光。
   印版建包时算一次：form（图案、字、影子）、rule（刻线朝哪、线的高低、每格自己的变化）、relief（图案鼓起来的坡度和高低）；wrap.js 每一帧照着印。
   几包一个样的共用一套，颜色各是各的。长度都按包身短边的一半（u）折算，原点在包身正中，y 向上。
   盲盒的卡背也在这里：和哪张画都没关系的一朵花纹 */
/** codimg 的 logo：标签页上那个 c，和页头那行字。字形是 Newsreader（SIL OFL）的轮廓 */
const PACK_LOGO = {
  c: { w: 1001, h: 1084, path: 'M604 0Q750 0 834 32Q919 63 955 109Q991 155 991 201Q991 242 970 273Q948 304 916 322Q883 339 849 339Q837 339 812 312Q787 285 754 246Q720 206 681 167Q642 128 602 101Q562 74 525 74Q489 74 462 98Q434 122 419 184Q404 245 404 358Q404 525 438 624Q471 723 536 766Q600 809 691 809Q777 809 836 786Q896 764 972 695L1001 721Q928 858 855 938Q782 1017 701 1050Q620 1084 521 1084Q362 1084 245 1021Q128 958 64 841Q0 724 0 562Q0 442 47 340Q94 237 178 161Q261 85 370 42Q480 0 604 0Z' },
  word: { w: 6531, h: 1949, path: 'M524 440Q620 440 682 460Q743 480 772 513Q801 546 801 585Q801 616 788 639Q776 662 754 674Q731 686 699 686Q691 686 674 666Q657 647 632 618Q608 590 577 561Q546 532 511 512Q476 493 438 493Q365 493 309 535Q253 577 222 664Q190 752 190 889Q190 1056 230 1160Q270 1265 348 1313Q426 1361 541 1361Q621 1361 695 1328Q769 1294 818 1226L833 1237Q774 1336 714 1394Q653 1453 587 1478Q521 1504 443 1504Q318 1504 218 1446Q117 1387 58 1272Q0 1158 0 990Q0 870 39 770Q78 669 149 595Q220 521 316 480Q411 440 524 440ZM1434 1460Q1531 1460 1597 1405Q1663 1350 1696 1242Q1730 1133 1730 973Q1730 812 1697 704Q1664 595 1600 540Q1535 484 1440 484Q1343 484 1277 539Q1211 594 1178 702Q1144 811 1144 971Q1144 1131 1177 1240Q1210 1349 1274 1404Q1339 1460 1434 1460ZM1432 1504Q1296 1504 1184 1436Q1073 1368 1007 1248Q941 1127 941 971Q941 815 1008 695Q1076 575 1190 508Q1303 440 1442 440Q1581 440 1692 508Q1803 576 1868 696Q1933 816 1933 973Q1933 1129 1864 1249Q1796 1369 1682 1436Q1568 1504 1432 1504ZM2835 713Q2835 615 2763 552Q2691 488 2585 488Q2487 488 2418 540Q2349 593 2313 694Q2277 795 2277 942Q2277 1085 2312 1180Q2347 1274 2417 1320Q2487 1367 2593 1367Q2678 1367 2750 1338Q2823 1309 2890 1238L2905 1258Q2842 1329 2788 1376Q2734 1424 2686 1452Q2638 1480 2594 1492Q2550 1504 2509 1504Q2378 1504 2282 1444Q2186 1383 2134 1274Q2081 1166 2081 1022Q2081 884 2121 776Q2161 668 2234 593Q2307 518 2407 479Q2507 440 2627 440Q2686 440 2746 448Q2806 457 2864 475Q2921 493 2969 521L2835 549V169Q2823 164 2795 151Q2767 138 2734 123Q2701 108 2672 95V77L3030 0H3033L3019 155V1383Q3028 1387 3048 1395Q3068 1403 3092 1412Q3116 1422 3139 1432Q3162 1441 3178 1447V1469L2840 1510H2835V1370ZM3463 282Q3400 282 3364 239Q3327 196 3327 143Q3327 90 3364 52Q3400 13 3463 13Q3526 13 3560 52Q3595 90 3595 143Q3595 196 3560 239Q3526 282 3463 282ZM3571 429V624V1427L3714 1457V1484H3244V1457L3387 1427V628Q3376 621 3354 607Q3332 593 3304 575Q3275 557 3244 538V520L3567 429ZM4121 624V1427L4264 1457V1484H3794V1457L3937 1427V628Q3921 618 3892 600Q3862 581 3794 538V520L4117 429H4121ZM4729 748V1427L4872 1457V1484H4401V1457L4545 1427V768Q4545 706 4524 665Q4502 624 4458 603Q4413 582 4343 582Q4272 582 4206 602Q4140 621 4096 643L4084 616Q4158 561 4212 526Q4266 492 4308 473Q4350 454 4388 447Q4426 440 4468 440Q4560 440 4618 472Q4675 505 4702 573Q4729 641 4729 748ZM5337 748V1427L5480 1457V1484H5009V1457L5153 1427V768Q5153 706 5132 665Q5110 624 5066 603Q5021 582 4951 582Q4880 582 4814 602Q4748 621 4704 643L4692 616Q4766 561 4820 526Q4874 492 4916 473Q4958 454 4996 447Q5034 440 5076 440Q5214 440 5276 514Q5337 587 5337 748ZM5952 1949Q5834 1949 5751 1930Q5668 1912 5616 1879Q5564 1846 5540 1803Q5516 1760 5516 1712Q5516 1674 5536 1638Q5555 1602 5599 1570Q5643 1537 5716 1508Q5790 1479 5898 1456H5965V1474Q5850 1491 5784 1524Q5719 1556 5692 1598Q5664 1641 5664 1689Q5664 1758 5704 1806Q5743 1854 5816 1880Q5888 1905 5988 1905Q6106 1905 6184 1877Q6261 1849 6300 1801Q6338 1753 6338 1693Q6338 1648 6316 1616Q6295 1585 6247 1564Q6199 1542 6120 1528Q6042 1515 5928 1507Q5836 1498 5776 1480Q5717 1461 5684 1434Q5650 1406 5636 1372Q5623 1337 5623 1295Q5623 1219 5692 1166Q5761 1114 5878 1082L5892 1106Q5820 1111 5792 1142Q5765 1174 5765 1206Q5765 1235 5776 1256Q5788 1277 5818 1292Q5849 1306 5906 1316Q5962 1327 6052 1335Q6165 1345 6246 1366Q6327 1388 6380 1422Q6432 1455 6457 1501Q6482 1547 6482 1607Q6482 1696 6424 1774Q6366 1852 6248 1900Q6131 1949 5952 1949ZM5965 1120Q5858 1120 5772 1076Q5685 1032 5634 956Q5584 879 5584 781Q5584 682 5634 605Q5685 528 5772 484Q5858 440 5965 440Q6049 440 6120 466Q6190 491 6242 537Q6294 583 6322 645Q6351 707 6351 781Q6351 879 6301 956Q6251 1032 6164 1076Q6077 1120 5965 1120ZM5998 1086Q6094 1074 6137 980Q6180 886 6165 756Q6151 621 6090 544Q6029 466 5932 474Q5844 483 5800 578Q5756 673 5769 802Q5782 933 5844 1014Q5905 1094 5998 1086ZM6093 479 6052 448Q6184 458 6266 456Q6347 454 6392 446Q6437 438 6459 431Q6481 424 6494 424Q6510 424 6520 436Q6531 449 6531 478Q6531 539 6499 572Q6467 605 6432 605Q6410 605 6386 588Q6363 572 6328 549Q6292 526 6236 506Q6180 486 6093 479Z' },
}; // prettier-ignore
/** 几种料子的着色器都用得上的 */
const PACK_COVER_GL = `const vec4 LIT[4]=vec4[4](vec4(-.36,.19,2.03,1.),vec4(.5,.53,1.39,1.),vec4(.85,-.67,2.05,1.),vec4(-1.06,-.62,1.19,.8)); // 和照卡面的是同一组灯
// 一道道刻线把倒影横着拉开，顺着线的方向还是清楚的。gB 横着线的方向，coh 刻得多齐，ln 这一根线的高低，own 这一根刻歪了多少，res 看不看得清一根根
// 法线往横里偏 d 以后照见的：gB 和 n 垂直，反射的方向可以直接写出来，不用重新归一
float aslant(vec3 V,vec3 n,vec3 gB,float d,float wide){return sky(2.*(dot(V,n)+dot(V,gB)*d)/(1.+d*d)*(n+gB*d)-V,wide);}
float drawn(vec3 V,vec3 n,vec3 gB,float coh,float ln,float own,float res,float wide){
 if(coh<.004)return sky(reflect(-V,n),wide); // 封口、斜面上没有刻线
 const float W[4]=float[4](.05763,.12547,.20005,.23371); // 离正中三格、两格、一格、正中的，各占几成
 float m=0.,one=.6*res*coh;for(int i=0;i<7;i++)m+=W[3-abs(i-3)]*aslant(V,n,gB,(float(i)-3.)*.55/3.*coh,.09*coh+wide);
 return one>.004?mix(m,aslant(V,n,gB,ln*.45+(own-.5)*.5,.05+wide),one):m;}
float gleam(vec3 P,vec3 V,vec3 gT,vec3 gB){float s=0.;for(int j=0;j<4;j++){vec3 S=normalize(LIT[j].xyz-P)+V;float a=dot(S,gT),b=dot(S,gB);s+=LIT[j].w*exp(-a*a/.05-b*b/.012);}return s;}
// logo 那几扇窗里的颜色，首尾相接：日落的橙、珊瑚、紫、夜蓝、青、金
vec3 dusk(float x){const vec3 C[6]=vec3[6](vec3(1.,.42,.16),vec3(1.,.30,.42),vec3(.72,.34,.95),vec3(.16,.30,.95),vec3(.05,.62,.78),vec3(1.,.72,.30));x=fract(x)*6.;int i=int(x);float f=x-float(i);f=f*f*(3.-2.*f);return mix(C[i%6],C[(i+1)%6],f);}
const vec3 SILVER=vec3(.80,.81,.84);`;
/** 一种料子一项。draw(画笔) 画印版，画笔的用法见 packCover 的 pen；pitch 刻线隔多远（u，不写就是印版上六个像素一根）；coarse 另备一套几倍粗的，放在印版的红里，离远了用；pen 背面的字什么颜色，不写就看底色深浅；still 背面有字的地方，刻线停在哪（0 到 1，不写是正中）；
    rule 印版上这一点（p）的刻线：写好 dir（朝哪）、f（第几根，小数部分是线里的位置）、on（刻得多齐）、own（这一格自己的数 0..1）；shade 影子，写好 sh；
    skin 每一帧的颜色，写进 c2。现成的有：fm 印版、sw 鼓起来的坡度和高低、n 法线、V 看过来的方向、T U N 包面的三根轴、
    gT gB 顺着和横着刻线、coh ln res 见 drawn、tint 底色、bare 是不是封口、env dif fr 倒影、漫反射、边缘的反光、back 是不是背面 */
const PACK_COVER = {
  /* 画窗：素银的包，logo 是镂空的窗，窗里的光一直在流。刻线从 logo 的轮廓一圈圈漾开 */
  window: {
    draw: (pen) => pen.mark(1.56, '#f00'),
    outward: true,
    coarse: 3,
    rule: 'f=ripple(p)/uPitch;float k=floor(f+.5);own=mix(hash(vec2(k,7.)),hash(vec2(k+1.,7.)),smoothstep(.7,1.,f+.5-k));dir=normalize(vec2(ripple(p-vec2(0.,.01))-ripple(p+vec2(0.,.01)),ripple(p+vec2(.01,0.))-ripple(p-vec2(.01,0.)))+1e-6);on=smoothstep(.036,.05,d);',
    // 第三个颜色是切口上那圈抛光的边
    edge: 'smoothstep(.036+uPx,.036-uPx,d)*(1.-inM)',
    shade: 'sh=inM*clamp(.62*smoothstep(-.10,.02,drop(.8))+.35*exp(d/.03),0.,1.);',
    bump: 'sw.xy*fm.z*.9',
    decl: `float tide(vec2 p){float t=uTime;vec2 q=p*.92+.50*vec2(sin(p.y*1.7+t*.31),cos(p.x*1.9-t*.27));q+=.35*vec2(sin(q.y*2.9-t*.23+1.3),cos(q.x*2.6+t*.29+.7));q+=.07*vec2(sin(q.y*5.3+t*.4),cos(q.x*4.9-t*.35));return .5+.5*sin(q.x*1.9+q.y*1.5+1.1*sin(q.y*1.3-q.x*.7+t*.2));}`,
    skin: `c2=vec3(0.);
  if(back>0.||fm.y<1.){vec3 body=mix(tint,SILVER,bare);
   // 离远了细线分不清，换成三倍粗的那一套：躺在台上也看得出是刻过的
   float far=.6*(1.-res)*(1.-smoothstep(.16,.42,length(fwidth(q/u))*uPlate.z/3.))*(1.-back),l3=ln+(fm.x*2.-1.)*far*inb*flat_;
   c2=body*(.20+1.25*drawn(V,n,gB,coh,l3,rl2.w,max(res,far),wide))*(1.+l3*.12)+body*gleam(vP,V,gT,gB)*coh*.5+env*(.06+.3*fr);
   // 窗里的光漫到窗框和旁边的银面上
   if(back<1.&&sw.w<.2)c2+=dusk(tide(q/u-sw.xy*(sw.w+.06))*.95+.10+.02*uTime)*exp(-sw.w/.04)*(.10+.32*fm.z);}
  if(back<1.&&fm.y>0.){
   // 窗里比包面深，包一转，里面的光就和窗框错开
   vec3 see=vec3(dot(V,T),dot(V,U),dot(V,N));vec2 P=q/u-see.xy/max(see.z,.3)*.55;float e=.02,h=tide(P),hx=(tide(P+vec2(e,0.))-h)/e,hy=(tide(P+vec2(0.,e))-h)/e;
   vec3 w=normalize(N-(T*hx+U*hy)*.40),pal=dusk(h*.95+.45*(1.-max(dot(w,V),0.))+.10+.02*uTime);
   c2=mix(c2,(pal*(.62+.80*sky(reflect(-V,w),.35))+mix(pal,vec3(1.),.6)*sky(reflect(-V,w),.03)*.50)*(1.-.92*fm.w),fm.y);
  }`,
  },
  /* 液态金属：磨砂的包，正中一滴鼓起来的液态金属，是 logo 的形状 */
  metal: {
    draw: (pen) => pen.mark(1.56, '#f00'),
    rule: 'on=0.;f=.25;',
    shade: 'sh=.6*exp(-max(drop(1.),0.)/.05)*(1.-inM);',
    bump: 'sw.xy*fm.y*-1.15',
    skin: `vec2 gr=q/u*430.;float fine=1.-smoothstep(.35,.9,length(fwidth(gr))),speck=hash(floor(gr))-.5;
  vec3 frost=normalize(n+(T*speck+U*(hash(floor(gr)+37.)-.5))*.5*fine);
  vec3 body=mix(tint*(.30+.62*dif+.10*speck*fine)+(.45*uTone[0]+.05)*pow(sky(reflect(-V,frost),.42),1.5)*.55+fr*env*.2,SILVER*(.12+1.1*env),bare)*(1.-fm.w);
  vec3 r=reflect(-V,n);float fz=1.-max(dot(n,V),0.);
  vec3 drip=mix(vec3(.05,.055,.07),vec3(.92,.94,.98),smoothstep(.25,.75,.5+.5*sin(3.3*r.y+1.7*r.x+.5)))*(.45+.55*smoothstep(-.35,.55,r.y))+sky(r,.02+.4*length(fwidth(n)))*.55;
  c2=mix(body,mix(drip,drip*dusk(.2+.7*fz+.25*r.x)*1.5,.35*smoothstep(.1,.8,fz)),fm.y*(1.-back));`,
  },
  /* 刻线浮雕：整包一道道细线，绕过 logo 的时候跟着鼓起来，像徽章和钞票上的浮雕。线是露出来的金属，线缝里是漆 */
  relief: {
    draw: (pen) => pen.mark(1.62, '#f00'),
    pitch: 0.0285,
    still: '.3', // 让开的地方只剩漆
    lift: 'clamp(.2/top,1.,1.8)', // 笔画细的 logo 鼓不高，线绕过去几乎看不出弯：替它抬高一点
    rule: 'float s=swell(p);f=(p.y-.42*s)/uPitch;dir=normalize(vec2(1.-42.*(swell(p+vec2(0.,.01))-s),42.*(swell(p+vec2(.01,0.))-s)));',
    shade: '',
    bump: 'sw.xy*fm.y*.5',
    // 漆有颜色的（vivid），线刻得细一点、金属也染上一点，看着才是那个颜色，不是一片银
    skin: `vec3 lac=mix(tint,SILVER*.8,bare);
  float top=max(lac.r,max(lac.g,lac.b)),grey=min(lac.r,min(lac.g,lac.b))/max(top,1e-3),vivid=smoothstep(.25,.7,1.-grey);
  float up=mix(smoothstep(.35,.65,rl2.z+.18*dot(sw.xy,vec2(-.5,.8))*fm.y-.16*vivid),.5,1.-res),m=drawn(V,n,gB,coh,ln,rl2.w,res,wide);
  vec3 met=mix(uTone[3]*mix(vec3(1.),lac/top,.45*vivid),SILVER,bare);
  // 离远了一根根分不开：看着是一片带着漆色的金属，不是漆和银搅在一起的灰
  vec3 all=lac*(.30+1.55*m)+met*m*(.08+.34*grey*grey+.45*gleam(vP,V,gT,gB)*coh),one=mix(lac*(.10+.14*vivid+(.75+.4*vivid)*m)+sky(reflect(-V,n),.16+wide)*.05,met*(.10+1.25*m)+met*gleam(vP,V,gT,gB)*coh*.55,mix(1.,up,inb*flat_));
  c2=mix(one,mix(all,one,res),inb*flat_);
  c2+=sky(reflect(-V,n),.16+wide)*.05+env*(.04+.35*fr);`,
  },
  /* 满版镭射：一层满是小 logo 的镭射膜，每个小 logo 的光栅朝着自己的方向，轮流闪；中间压一条实底的大字 */
  holo: {
    pen: [0.05, 0.05, 0.06],
    draw: (pen) => (pen.tiles(0.19, '#00f'), pen.band(0.29, 0.1, '#f00'), pen.word(1.36, 0.1, '#0f0')),
    rule: 'vec2 c=floor(p/.19+vec2(.5*mod(floor(p.y/.19),2.),0.));float a=mk.b>.5?hash(c+3.7)*PI:.9;dir=vec2(cos(a),sin(a));own=mk.b>.5?.3+.6*hash(c+9.1):.5;f=.25;',
    shade: 'sh=.4*exp(-max(d,0.)/.05)*(1.-inM);',
    decl: `vec3 rainbow(vec3 P,vec3 V,vec3 gT,vec3 gB,float own){vec3 h=vec3(0.);float top=0.,sum=1e-4;
 for(int j=0;j<4;j++){vec3 S=normalize(LIT[j].xyz-P)+V;float a=dot(S,gT),b=dot(S,gB),k=LIT[j].w*exp(-a*a/.35-b*b/.5);h+=k*k*k*mix(vec3(.2),grating(b*(.5+own)),.95)*(.35+1.6*exp(-a*a/.03));sum+=k*k*k;top=max(top,k);}return h*top/sum;} // 几盏灯不加在一起，哪盏最亮就是哪盏的颜色`,
    skin: `c2=SILVER*(.20+1.0*sky(reflect(-V,n),.12+wide))+rainbow(vP,V,gT,gB,rl2.w)*.85*inb*mix(.35,1.,flat_)+env*(.12+.4*fr);
  c2=mix(c2*(1.-fm.w),uTone[0]*(.42+.5*dif)+sky(reflect(-V,n),.16+wide)*.05+env*.03,fm.y);c2=mix(c2,uTone[4]*(.5+.45*dif),fm.z);`,
  },
  /* 整张的封面图：直接印在金属膜上。印版就是那张图（form），照满包身的大小铺，封口上接着的是它的倒影；背面是它放大、柔化、压暗 */
  print: {
    pen: [0.957, 0.945, 0.918],
    skin: `vec2 pu=abs(vec2(q.x*(1.-2.*back),-q.y)/(u*uPlate.xy)*.5+.5);pu=1.-abs(1.-pu);
  if(back>0.){vec2 z=(pu-.5)*.6+.5,d=vec2(.04);float lod=log2(float(textureSize(uForm,0).x)*.6/24.);
   c2=(textureLod(uForm,z+d,lod)+textureLod(uForm,z-d,lod)+textureLod(uForm,z+vec2(d.x,-d.y),lod)+textureLod(uForm,z+vec2(-d.x,d.y),lod)).rgb*.065+.014;}
  else{c2=texture(uForm,pu).rgb;c2=mix(c2,mix(c2,vec3(dot(c2,vec3(.3,.6,.1)))*.5+.42,.5),bare);}
  c2=c2*(.34+.42*dif)+mix(c2,vec3(1.),.08)*env*.9+vec3(1.,.99,.97)*env*(.16+.4*fr);`,
  },
};

const packCover = (kit) => {
  const { gl } = kit;
  const SEAL = 0.14; // 封口高多少 u，和 wrap.js 的一样
  const REACH = 0.4; // 刻线离图案多远以内还照着它的轮廓走，再远就圆了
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

  /* ── 离图案的边多远：先在边上下种子，再一轮轮往外传，传到的都是离自己最近的那一粒 ── */
  const SOW = kit.prog(
    null,
    `out vec4 o;uniform sampler2D uMask;
void main(){ivec2 i=ivec2(gl_FragCoord.xy),m=textureSize(uMask,0)-1;float a=texelFetch(uMask,i,0).r-.5;vec2 best=vec2(900.);
 for(int k=0;k<4;k++){ivec2 d=k==0?ivec2(1,0):k==1?ivec2(-1,0):k==2?ivec2(0,1):ivec2(0,-1);float b=texelFetch(uMask,clamp(i+d,ivec2(0),m),0).r-.5;
  if(a*b<0.){vec2 c=vec2(d)*a/(a-b);if(dot(c,c)<dot(best,best))best=c;}}
 o=vec4(best,0.,1.);}`,
  );
  const GROW = kit.prog(
    null,
    `out vec4 o;uniform sampler2D uSeed;uniform int uStep;
void main(){ivec2 i=ivec2(gl_FragCoord.xy),m=textureSize(uSeed,0);vec2 best=texelFetch(uSeed,i,0).xy;
 for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ivec2 d=ivec2(x,y)*uStep,j=i+d;if(any(lessThan(j,ivec2(0)))||any(greaterThanEqual(j,m)))continue;
  vec2 c=texelFetch(uSeed,j,0).xy;if(c.x>899.)continue;c+=vec2(d);if(dot(c,c)<dot(best,best))best=c;}
 o=vec4(best,0.,1.);}`,
  );
  /* ── 两样圆顺的场，从小图解到大图：r 像一张绷在图案轮廓上的膜被吹起来（∇²h = -4，边上是 0）；
     g 从图案往外一点点淡下去，取对数就是离它多远，和真的距离差不多，只是拐角、夹缝里没有折痕 ── */
  const SOLVE = kit.prog(
    null,
    `out vec4 o;uniform sampler2D uMask,uField;uniform float uCell;
vec2 at(ivec2 i){return texelFetch(uField,clamp(i,ivec2(0),textureSize(uField,0)-1),0).rg;}
void main(){ivec2 i=ivec2(gl_FragCoord.xy);vec2 m=vec2(textureSize(uField,0));float a=textureLod(uMask,gl_FragCoord.xy/m,log2(float(textureSize(uMask,0).x)/m.x)).r;
 vec2 s=at(i+ivec2(1,0))+at(i-ivec2(1,0))+at(i+ivec2(0,1))+at(i-ivec2(0,1));o=vec4(a*(s.x*.25+uCell*uCell),mix(s.y/(4.+uCell*uCell/${(REACH * REACH).toFixed(4)}),1.,a),0.,1.);}`,
  );
  const ENLARGE = kit.prog(null, `out vec4 o;uniform sampler2D uField;uniform vec2 uSize;void main(){o=texture(uField,gl_FragCoord.xy/uSize);}`);
  /** 一个像素：图案鼓得最高的地方多高 */
  const PEAK = kit.prog(
    null,
    `out vec4 o;uniform sampler2D uField;void main(){ivec2 m=textureSize(uField,0);float t=0.;for(int y=0;y<m.y;y++)for(int x=0;x<m.x;x++)t=max(t,texelFetch(uField,ivec2(x,y),0).r);o=vec4(sqrt(t));}`,
  );
  /** 出：坡度（往外的是正的）、鼓多高、离图案多远。uOut：坡度量的是第二样场 */
  const RELIEF = kit.prog(
    null,
    `out vec4 o;uniform sampler2D uField;uniform float uCell;uniform int uOut;
vec2 at(ivec2 i){vec2 f=texelFetch(uField,clamp(i,ivec2(0),textureSize(uField,0)-1),0).rg;return vec2(sqrt(max(f.x,0.)),-${REACH}*log(max(f.y,1e-5)));}
void main(){ivec2 i=ivec2(gl_FragCoord.xy);vec2 all=vec2(0.),x=all,y=all;
 for(int v=-1;v<=1;v++)for(int u=-1;u<=1;u++){ivec2 j=i+ivec2(u,v);all+=at(j);x+=at(j+ivec2(1,0))-at(j-ivec2(1,0));y+=at(j-ivec2(0,1))-at(j+ivec2(0,1));}
 vec2 g=(uOut==1?vec2(x.y,y.y):vec2(x.x,y.x))/(18.*uCell);o=vec4(g,all/9.);}`,
  );

  /* ── 印版 ── */
  const plate = (K) =>
    kit.prog(
      null,
      `${PACK_GL}
out vec4 o;uniform vec2 uE,uSize;uniform float uPx,uPitch;uniform sampler2D uMask,uSeed,uRelief;uniform int uOut;
float edge(ivec2 i){i=clamp(i,ivec2(0),ivec2(uSize)-1);float d=length(texelFetch(uSeed,i,0).xy)*uPx;return texelFetch(uMask,i,0).r>.5?-d:d;} // 图案的边多远，里面是负的
vec4 soft(vec2 p){return texture(uRelief,vec2(p.x,-p.y)/uE*.5+.5);}
${K.lift ? `uniform sampler2D uPeak;float swell(vec2 p){float top=max(texelFetch(uPeak,ivec2(0),0).r,1e-3);return soft(p).z*${K.lift};}` : 'float swell(vec2 p){return soft(p).z;}'}
float ripple(vec2 p){return soft(p).w;}
void main(){ivec2 i=ivec2(gl_FragCoord.xy);vec2 v=gl_FragCoord.xy/uSize,p=vec2(v.x*2.-1.,1.-v.y*2.)*uE;vec4 mk=texelFetch(uMask,i,0);
 float d=edge(i),inM=clamp(.5-d/uPx,0.,1.);
#define drop(k) edge(i-ivec2(vec2(.014,.0245)*(k)/uPx))
 float f=0.,on=1.,own=.5;vec2 dir=vec2(1.,0.);${K.rule}
 if(uOut==0){float sh=0.;${K.shade}o=vec4(${K.coarse ? `.5+.5*cos(TAU*f/${K.coarse}.)*on` : '0.'},inM,${K.edge || 'mk.g'},clamp(sh,0.,1.));return;}
 o=vec4(dir*on*.5+.5,.5+.5*cos(TAU*f)*on,own);}`,
    );
  const plates = {}; // 每种料子的印版程序
  const kept = new Map(); // 印好的，几包共用

  /** 画印版用的笔。logo 是 { w, h, fill(c, 左, 上, 宽, 颜色) }，长度按 u */
  const pen = (c, { B, px, mark, word }) => {
    const { width, height } = c.canvas;
    const [w, h] = [0.885 * B[0], 0.885 * B[1]]; // 平的那一块的半宽、半高
    const [X, Y] = [(x) => width / 2 + x * px, (y) => height / 2 - y * px];
    /** 一个 logo 摆在 (x, y)，宽 wide、最高 tall */
    const put = (L, x, y, wide, tall, color) => {
      const s = Math.min(wide, (tall * L.w) / L.h);
      L.fill(c, X(x - s / 2), Y(y + (s * L.h) / L.w / 2), s * px, color);
    };
    return {
      mark: (size, color) => put(mark, 0, 0, size * w, 1.2 * h, color),
      word: (size, y, color) => put(word, 0, y, size * B[0], 0.44, color),
      band(half, y, color) {
        c.globalCompositeOperation = 'source-over';
        c.fillStyle = color;
        c.fillRect(0, Y(y + half), width, 2 * half * px);
        c.globalCompositeOperation = 'lighter';
      },
      /** 满版的小 logo，隔行错开 */
      tiles(t, color) {
        const rows = Math.ceil((B[1] + SEAL) / t) + 1;
        const cols = Math.ceil(B[0] / t) + 1;
        for (let r = -rows; r < rows; r++) for (let k = -cols; k < cols; k++) put(mark, (k + 0.5 - 0.5 * (Math.abs(r) % 2)) * t, (r + 0.5) * t, 0.55 * t, 0.6 * t, color);
      },
    };
  };
  /** 换上的 logo：text 是几个字，用系统的黑体写；path 是一串轮廓，w、h 是它的大小，套着的轮廓一层实、一层空（毛笔字的笔画会叠着，rule 写 nonzero）。画多大、什么颜色，用的时候再定 */
  const emblem = ({ text, path, w, h, rule = 'evenodd' }) => {
    let draw = (c) => c.fill(new Path2D(path), rule);
    if (text) {
      const font = `800 400px system-ui,-apple-system,"PingFang SC","Hiragino Sans GB","Noto Sans CJK SC","Microsoft YaHei",sans-serif`;
      const m = Object.assign(document.createElement('canvas').getContext('2d'), { font }).measureText(text);
      const [l, t] = [m.actualBoundingBoxLeft, m.actualBoundingBoxAscent];
      [w, h] = [l + m.actualBoundingBoxRight || 1, t + m.actualBoundingBoxDescent || 1];
      draw = (c) => Object.assign(c, { font }).fillText(text, l, t);
    }
    return {
      id: text || path,
      w,
      h,
      fill(c, x, y, wide, color) {
        c.save();
        c.translate(x, y);
        c.scale(wide / w, wide / w);
        c.fillStyle = color;
        draw(c);
        c.restore();
      },
    };
  };
  const OWN = { mark: emblem(PACK_LOGO.c), word: emblem(PACK_LOGO.word) };

  /** 印一套。kind 哪种料子，B 包身的半宽、半高（u），px 一个 u 多少像素，logo 换成别的（不给是 codimg 的） */
  const print = ({ kind, B, px, logo }) => {
    const K = PACK_COVER[kind];
    const E = [B[0], B[1] + SEAL];
    const size = E.map((e) => Math.round(2 * e * px));
    const cv = Object.assign(document.createElement('canvas'), { width: size[0], height: size[1] });
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.fillStyle = '#000';
    c.fillRect(0, 0, ...size);
    c.globalCompositeOperation = 'lighter'; // 三个颜色各画各的，叠着也互不影响
    K.draw(pen(c, { B, px, ...(logo ? { mark: logo, word: logo } : OWN) }));
    return aside(() => {
      const uMask = kit.tex(...size, { filter: 'mip', data: cv }).mips();
      let [uSeed, spare] = [0, 1].map(() => kit.target(...size, { format: 'rgba16f', filter: 'nearest' }));
      uSeed.bind();
      SOW.full({ uMask });
      for (let k = 2 ** Math.ceil(Math.log2(0.4 * px)); k >= 1; k /= 2) {
        spare.bind();
        GROW.full({ uSeed, uStep: k });
        [uSeed, spare] = [spare, uSeed];
      }
      const peak = kit.target(1, 1, { format: 'rgba16f', filter: 'nearest' });
      let field = null;
      let uCell = 0;
      for (const [n, times] of [[48, 160], [96, 100], [192, 60], [384, 40]]) {
        const grid = [n, Math.round((n * E[1]) / E[0])];
        let [a, b] = [0, 1].map(() => kit.target(...grid, { format: 'rgba16f' }));
        a.bind();
        if (field) ENLARGE.full({ uField: field, uSize: grid });
        else gl.clearColor(0, 0, 0, 1), gl.clear(gl.COLOR_BUFFER_BIT);
        uCell = (2 * E[0]) / n;
        for (let k = 0; k < times; k++) {
          b.bind();
          SOLVE.full({ uMask, uField: a, uCell });
          [a, b] = [b, a];
        }
        field?.t.drop();
        b.t.drop();
        field = a;
        if (n === 192 && K.lift) peak.bind(), PEAK.full({ uField: field });
      } // prettier-ignore
      const relief = kit.target(field.w, field.h, { format: 'rgba16f' });
      relief.bind();
      RELIEF.full({ uField: field, uCell, uOut: K.outward ? 1 : 0 });
      const uPitch = K.pitch || 6.2 / px; // 再细，缩放一下就起摩尔纹
      const [form, rule] = [0, 1].map((uOut) => {
        const T = kit.target(...size, { filter: 'mip' });
        T.bind();
        (plates[kind] ||= plate(K)).full({ uE: E, uSize: size, uPx: 1 / px, uPitch, uMask, uSeed, uRelief: relief, uOut, ...(K.lift && { uPeak: peak }) });
        return T.t.mips();
      });
      for (const t of [uMask, uSeed.t, spare.t, field.t, peak.t]) t.drop();
      return { kind, form, rule, relief: relief.t, E, px, lines: 1 / uPitch, drop: () => [form, rule, relief.t].forEach((t) => t.drop()) };
    });
  };
  /** 整张的封面图：铺满包身，多出来的裁掉。透明的地方透出底下的银 */
  const poster = async (pic, B, px) => {
    const { art } = await kit.open(pic);
    const r = art.w / art.h;
    const E = r > B[0] / B[1] ? [B[1] * r, B[1]] : [B[0], B[0] / r];
    let form = await kit.sheet(pic, Math.min((2 * E[0] * px) / art.w, Math.sqrt(4e6 / (art.w * art.h))), { filter: 'mip' });
    kit.shut(pic);
    if (form.open) {
      const T = kit.target(form.w, form.h, { filter: 'mip' });
      aside(() => (T.bind(), kit.prog(null, 'out vec4 o;uniform sampler2D uArt;void main(){vec4 c=texelFetch(uArt,ivec2(gl_FragCoord.xy),0);o=vec4(mix(vec3(.80,.81,.84),c.rgb,c.a),1.);}').full({ uArt: form })));
      form.drop();
      form = T.t.mips();
    }
    const none = kit.tex(1, 1);
    return { kind: 'print', form, rule: none, relief: none, E, px, lines: 1, drop: () => [form, none].forEach((t) => t.drop()) };
  };

  /* ── 盲盒的卡背：一圈圈起伏的刻线围着徽记，粗细变化出花瓣。存成和一张画的走向、刻纹同样的几张图（见 foil.js 的 face），背面照样印 ── */
  const ROSE = (uOut) => `${PACK_GL}
out vec4 o;uniform vec2 uSize;uniform float uLines;
float petal(vec2 p){float r=length(p),t=atan(p.y,p.x);return r+.030*sin(t*12.)*smoothstep(.12,.7,r)+.018*sin(t*24.+r*16.)*smoothstep(.3,1.,r);}
float n2(vec2 p,float k){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i+k),hash(i+k+vec2(1.,0.)),f.x),mix(hash(i+k+vec2(0.,1.)),hash(i+k+vec2(1.,1.)),f.x),f.y);}
void main(){vec2 p=gl_FragCoord.xy/uSize*2.-1.;float r=length(p),t=atan(p.y,p.x),R=petal(p);const float e=.004;
 vec2 n=normalize(vec2(petal(p+vec2(e,0.))-petal(p-vec2(e,0.)),petal(p+vec2(0.,e))-petal(p-vec2(0.,e)))+1e-7),d=vec2(n.y,-n.x);
 ${
   [
     'o=vec4(d.x*d.x-d.y*d.y,2.*d.x*d.y,1.,min(r,1.));',
     'float a=PI*uLines*R;o=vec4(.5+.5*cos(a),.5+.5*n*sin(a),1.);',
     'o=vec4(n2(vec2(R*420.,(t+PI)*r*24.),0.),n2(vec2(R*110.,(t+PI)*r*9.),31.),n2(vec2(R*210.,(t+PI)*r*14.),67.),1.);',
     'float v=.40+.34*sin(t*12.)*smoothstep(.1,.5,r)*cos(r*9.)+.16*cos(R*22.);o=vec4(vec3(clamp(v,0.,1.)),1.);',
   ][uOut]
 }}`;
  let rose = null;
  /** 卡背的花纹，给 foil.cover()。用到才画，只画一次 */
  const back = () =>
    (rose ||= aside(() => {
      const lines = 150;
      const [wide, line, hair, soft] = [[128, 'rgba16f'], [lines * (kit.low ? 5 : 6), 'rgba8', 'mip'], [kit.low ? 640 : 1024, 'rgba8', 'mip'], [96, 'rgba8']].map(([n, format, filter = 'linear'], k) => {
        const T = kit.target(n, n, { format, filter });
        T.bind();
        kit.prog(null, ROSE(k)).full({ uSize: [n, n], uLines: lines });
        return filter === 'mip' ? T.t.mips() : T.t;
      });
      return { w: 1, h: 1, wide, line, hair, soft, lines, deep: [0.05, 0.06, 0.09] };
    })); // prettier-ignore
  return {
    OWN,
    emblem,
    back,
    /** 一包的封面。kind 料子，ink 五个颜色（近处的底色、底色、远处的底色、露出来的金属、印上去的字），turn 比别的包早几秒（会流的光各流各的），
        pic 整张封面图的描稿数据叫什么名字；B、px、logo 同上。印版一样的只印一次。用完 drop() */
    async make({ kind, ink, turn = 0, pic }, { B, px, logo }) {
      const key = [kind, pic, B.map((v) => v.toFixed(3)), Math.round(px), logo?.id].join();
      if (!kept.has(key)) kept.set(key, { ...(pic ? await poster(pic, B, px) : print({ kind, B, px, logo })), used: 0 });
      const P = kept.get(key);
      P.used++;
      return { ...P, turn, tones: new Float32Array(ink.flat()), drop: () => --P.used || (kept.delete(key), P.drop()) };
    },
  };
};
