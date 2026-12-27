# 碎片变形 shatter

一张画碎成上万片，每一片飞去拼成下一张。不是淡入淡出：每片正面是这张画、背面是下一张，按位置和颜色一一配对，焦点（脸）最后拼上。只给一张时，全部碎片揉成一颗由它的颜色做成的星球，能拖着转；也可以碎了再拼回自己。

```bash
codimg play shatter 少女.html 女骑士.html --set 'names=["少女","女骑士"]' -o 变形.html --check 检查.png
codimg play shatter 姜饼人.html --set alone=self --set flight=burst --set pieces=1500 -o 掰碎.html --check 检查.png
```

1 到 8 张，按给的顺序变，变完最后一张回到第一张。几张画大小、横竖不同也行。

玩：划过去惊起碎片；按住聚成一群，松手就变；点一下也变，从点的地方开始碎；半路再点，原路折回。没人碰会自己变。

用户怎么说，就怎么选：

- 「碎掉」「掰碎」「炸开」：`flight=burst`。只有一张、碎完还要变回来，加 `alone=self`；要看得出是一块一块的，`pieces` 写 1000 到 4000。
- 「变成另一张」：`ring`，不用写。更热闹用 `tornado`。
- 「放着当背景」：`flight=flip`，加 `sound=false`。
- 「甲变成乙」的短片：`once=true`，再加 `--video 片.mp4`，从头到尾正好一遍，不用算秒数。要出竖屏，先用 `codimg trace 图 --crop x,y,w,h` 把几张都裁成 9:16；主体放不下就裁 3:4，上下留底色。再拿裁好的来做，网页照样用整张的。
- 「循环放」「店里的屏幕」：`loop=15`，转一圈正好 15 秒，每张停得一样久，首尾是同一格。要片子就加 `--video`，要网页就加 `ui=false`；底色一明一暗的，用 `--bg` 固定一种。
- 「当网站开场」：`once=true`，看最后一节。
- 「首页横幅」：`alone=self` 加 `once=true`，看最后一节。鼠标点一下、划过去，碎了都会自己拼回来。

| 名 | 默认 | |
|---|---|---|
| `flight` | `"ring"` | 怎么飞：`ring` 绕着画转成一条环；`burst` 一下炸满整个窗口，悬一会儿再收拢；`tornado` 龙卷风；`flip` 几乎不离开原地，一片片翻过去。写几个就轮着用，`"auto"` 全用上 |
| `alone` | `"planet"` | 只有一张画时变成什么：`planet` 星球，`self` 碎了再拼回自己 |
| `pieces` | 16000 | 大约碎成多少片，200 到 60000。16000 像细沙；4000 左右看得清一片片；1500 以下是厚厚的碎块。插画沿线条和色块边碎，断口直，像玻璃；照片里毛、颗粒会先连成一整片再敲，断口毛糙，像饼干。画在屏幕上很小、或在手机上，会自动少碎一些 |
| `focus` | 自动 | 最后离开、最后拼上的那一点，一般写眼睛：`"448,380"`（原图像素，`probe --grid` 看坐标），几张画写数组，不想管的那张写 `null`。裁过的画按裁后的坐标算：各减去裁掉的左边和上边 |
| `seconds` | 7 | 一次变形用几秒，2 到 30 |
| `auto` | 9 | 没人碰时，拼好以后隔几秒再变；还没人碰过时减半。`false` 不自动 |
| `once` | `false` | `true` 只放一遍：头一张停 1 秒，依次变到最后一张就停住，还能点、能划。演示和出片也照这个走，最后一张停 2.5 秒。这时 `auto` 不起作用 |
| `loop` | `false` | 循环放，写转一圈一共几秒（几张画就分几程，每程至少 2.5 秒；写 `true` 是每张停 2.5 秒）。没有演示开头假装划过的那一下，网页自己变和录的片子一个节奏 |

有脸的画都写上 `focus`，自动找的是花纹最密的地方，常常是衣服。对不对看检查图里快拼完的那几格（命令行会说是第几秒）：还缺着的地方就是焦点。`burst` 从画的正中间炸，焦点只管最后拼上哪里。

检查图第 2.7 秒那格是假装有人划过画面：中间缺一条、碎片正往回飞，不是坏了。右边手机两格的头一格也是。手机竖着看横画、方画，上下是画自己晕开的颜色。

碎的是整张画，不能只碎画里的一样东西。只要主体：
- 四边是同一种颜色（白底商品图、贴纸、logo）：不用管，页面自动用这个颜色，底不碎，只有主体飞。
- 纯色底，但主体顶到了画边：先 `codimg trace 图 --cutout` 把底去掉。
- 背景是实景、杂乱的：先裁图，或换一张抠好的透明底 PNG。

挑图：颜色有重合、主体都在中间的两张最好看。一张很暗、一张很亮也行，页面颜色会跟着变。整张都很暗的画，炸开以后碎片也暗，换亮一点的。画里有大块黑的（虎纹、黑猫、很暗的树），自动底色也近乎黑，飞起来会闷成一片：用 `--bg` 换成同一色系的中间调，暖的比如 `#43342a`，冷的比如 `#39405a`。

## 当网站开场、横幅

`codimg play shatter logo.svg --set once=true --set alone=self --set size=0.5 --set seconds=4 -o 开场.html`（画占窗口的一半，5 秒放完），再把下面这段放在首页 `<body>` 的开头，`background` 改成命令行打印的底色：

```html
<div id="cover" style="position:fixed;inset:0;z-index:99;background:#fff;transition:opacity .6s">
  <iframe src="开场.html?ui=0" style="width:100%;height:100%;border:0;pointer-events:none"></iframe>
</div>
<script>
  const cover = document.getElementById('cover'), leave = () => { cover.style.opacity = 0; setTimeout(() => cover.remove(), 600); };
  const late = setTimeout(leave, 4000); // 4 秒还没准备好，不等了
  cover.onclick = leave; // 点一下跳过
  addEventListener('message', ({ data }) => data?.codimg === 'ready' ? clearTimeout(late) : data?.codimg === 'done' && setTimeout(leave, 600));
</script>
```

网页会告诉外层两件事：`{ codimg: 'ready' }` 准备好了，`{ codimg: 'done' }` 最后一张拼好了。系统里开了「减少动态效果」的人不看动画，准备好就直接 `done`。

横幅是留在页面里的：外框写画自己的比例，`<div style="aspect-ratio:21/9;background:url(原画.jpg) center/cover">`，里面放铺满的 iframe，先 `opacity:0`，收到 `ready` 再淡入。电脑上去掉 `pointer-events:none` 让人玩，手机上留着（`@media (hover:none){iframe{pointer-events:none}}`），不然手指按在上面滚不动页面。
