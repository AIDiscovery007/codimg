# 写一个新玩法

套现成的不用读这份：`codimg play` 列出有哪些，`codimg play <玩法> --help` 是用法。现成的都不合适时，在 `plays/` 下加一个文件夹，不改别处：

```
plays/<名字>/index.mjs   说明和准备工作（Node 里跑）
plays/<名字>/play.js     网页里跑的代码
plays/<名字>/guide.md    --help 打印的就是它：一句话说清做什么，用法，设定，常见问题
```

照着 `plays/shatter/` 写，它把下面这些都用到了。

**index.mjs** 默认导出 `{ order, name, line, suits, takes: [最少几张画, 最多], files, words: { zh, en }, css, prepare }`。`order` 是列表里排第几。`line` 一句话说清是什么，`suits` 说适合什么画，都会打印在 `codimg play` 的列表里。`files` 是要带上的共用代码（如 `shards.js`，有哪些看最后的零件表）；`words` 是界面文字，中英文的键要一样。底色、画幅从头到尾只看第一张画的，写 `lead: true`，别的画底色不同、横竖不同就不提醒。能收很多张画的，写 `trace: (n) => ['--max-mp', '0.5']`：给 n 张图片时，描稿带上这几个参数，网页才不会太大（已经描好的网页不受影响）。页面底色不从画里取的，写 `ground: ['#f6f2e9', '信纸的颜色']`。收的不只是图的（一篇文章），写 `gather({ files, given, die })`，认出自己那份文件，返回真正的 `{ files: 几张画, given: 设定 }`。后两样照 `plays/letter/`。
`prepare({ datas, arts, small, names, bg, settle, points, note, die, render, trace, cache })`：
- `settle({ 名: 默认值 })` 取出用户的设定，写错名字会报错；取值范围自己查，错了用 `die(一句人话)`。查别处来的一份设定（演员表里的一项）写 `settle(默认值, '第 3 个演员', 那一份)`。所有玩法共用的 `names title lang bg words sound size`（画最多占窗口的几成）已经取走，不会混进来。
- 几个玩法都有、意思也一样的设定，名字照用，不用再查：`auto`（没人碰时隔几秒自己演，`false` 不自动，拿到的是 0）、`once`（只放一遍）、`seed`（随机种子）写进默认值，`settle` 就已经查好；画里要紧的一处 `focus`，写 `points('focus', s.focus)`，得到每张画一个 `[x, y]`（原图像素），没写的是 `null`。
- `render(i, { scale })` 把第 i 张画成像素；`cache(键, 函数)` 存住很慢的中间结果；`await trace(文件, '--max-mp', '0.8')` 把画之外用户另给的一张图（卡包的封面、logo）也描成数据，照 `plays/pack/`。
- 返回 `{ title, spec, blobs, proof }`：`spec` 是给网页的设定，`size lang bg once pics play sound sounds ui words` 这几个名字底座要用，别占（占了 `size`，整张画会被摆得很小）；`blobs` 是给网页的二进制数据，网页里用 `await kit.blob(名)` 取，`encode` 出来的矢量数据能直接 `kit.open(名)`、`kit.sheet(名, k)`。只放算法参数和矢量，不放位图。`proof` 是给人核对的图 `{ w, h, px }`，或返回它的函数（只在要检查图时才画）；默认导出里再写 `proof: ['剪影', '图上是什么、该看什么']`，加了 `--check` 就存成 `检查-剪影.png` 并打印后面那句。网页里除了画还有要读的东西，再返回 `css` 和 `body`：它们排在网页最前头，后面十几兆的画还在路上，人已经能读了。一打开看见的不是第一张画的，返回 `bg`（页面底色）和 `early: true`：代码排到画的数据前头，不等画下载完就开起来，`kit.open`、`kit.blob` 要用哪份，自己会等哪份。
- 要把画里的东西剪下来，用 `cutout.mjs`：`table(art).cut({ poly, keep, minus })`，粗略圈一圈就会沿画里真正的边剪。挖掉以后要补上，用 `fill.mjs`。用法照 `plays/night/`。
- 要认得出「这是一朵花、一个人」，连绒毛、发丝、细杆带半透明的边抠下来，用 `matte.mjs`（见下面「抠东西」）。它头一次用要联网下 56 MB 的模型，补身后再下 93 MB；只要剪硬边，还是用 `cutout.mjs`。
- 要知道画里谁是谁、东西背后是什么，用图层：默认导出里写 `split: '拆哪几样'`，`prepare` 会多收到 `layers`，`const S = layers(im)`（用户没加 `--ai`、也没有存好的图层，得到 undefined，要能照常做）。`await S.who([{ name }])` 每样东西的位置，`S.shadows(名字们)` `S.eyes()` `S.heads(名字)` `S.ground(空景)`，`S.empty(挖掉的地方, 人们, 检查)` 空景，`S.behind(要补的地方, 拿走谁, 画完整谁, 拿走以后的样子, 第几张, 检查)` 被挡住的身子，`S.json(名, 问什么)` 看着画答一份 JSON。都存在 `<输出名>-图层/`，存过的不再问；没联网又缺的记在 `S.missing`，画空景以后才加的人记在 `S.late`，该怎么补要告诉用户。它会照着盖住的样子画出一个别人，「检查」就是防这个的：给一张画好的，用 `ghost` 看，返回谁的地方没空出来，有就自动重画，最多三张。实现在 `scripts/lib/split.mjs`。
- **图层只用来定轮廓、补背景，不进成品**：剪影交给 `cut({ shape })` 沿描稿的边剪，颜色一律取自描稿；空景用 `lay` 和原画对齐、调色，再用同一套描稿引擎描成矢量。模型画的像素一个都不能写进 `spec` 和 `blobs`。
- 写成像素的尺寸要按图的边长折算（`table(art).U`），同一张图放大缩小，做出来才一样。透明底的画，后面垫的是 `bg` 这个页面底色。

**play.js** 是一句 `codimgStage(async (kit) => ({ … }))`。`kit` 里有：
- 画面：`kit.gl`（WebGL2），`kit.W kit.H` 画布像素，`kit.view` 画摆在哪、多大，`kit.fit(pic)` 另一张画摆在哪，`kit.look(i)` 换一张取景。
- 贴图：`kit.first()` 第一张画，正好是屏幕上的大小；`kit.sheet(i, k)` 第 i 张画按 k 倍；`kit.tex` `kit.target` `kit.prog` `kit.buffer` `kit.vao` `kit.soften`（柔化、泛光、柔影）。`await kit.open(i)` 取矢量数据，用完 `kit.shut(i)`。
- 交互：`kit.at` 指针（原图坐标、速度、按住多久），`kit.main(文字, 做什么)` 主按钮，`kit.slider`，`kit.hint(一句话, 几秒)`，`kit.tone(底下亮不亮)` 换提示和角落 logo 的深浅，`kit.t(键)` 取界面文字。
- 声音：`kit.sound.play('glass', {…})` 响一声，`kit.sound.bed('wind', 0..1)` 背景声；自己的声音加到 `kit.sound.voices`（`tone`、`hiss`、`noise` 是现成的零件）；手机喇叭放不出 200 Hz 以下，背景声别只有低频；挑音高、左右用 `kit.sound.dice()`，不用 `Math.random`。整段演示的响度在 -28 到 -18 LUFS，峰值低于 -3 dB，`--check` 会量。
- 声音表：用户照画写的 `sounds`，命令行已经查好、嵌好，在 `kit.spec.sounds`。`kit.sound.scene(0..1, 第几张)` 每一步都调：画完整时 1，碎了、藏起来了就小；`kit.sound.whole(第几张)` 画拼好的那一下调一次；`kit.sound.shot([名字, 音量], { gain, pan, rate })` 放一段录音。要多收几样，默认导出里写 `sounds: ['bed', …]`，`prepare` 返回 `sounds({ given, use, pics })`，照 `plays/night/`；`--help` 里那一样怎么写，加在 `play.mjs` 的 `ROWS`。声音固定、不收声音表的，写 `sounds: []`，照 `plays/firework/`。加声音见 `sounds/make.py`。
- 自己往网页里放了能点的元素：点到时先调 `kit.wake()`，演示才停、声音才放得出来。录像只录得到画布，`kit.filming` 为真时把网页里的字画上去。
- 没人碰时自己演：画停稳了、能演了，就在 `step` 里每一步问一次 `kit.due(spec.auto)`，返回 true 就开演。歇够了没有、手还按着没有、开了「减少动态效果」的人不给他自己动、只放一遍的打开就放，都由它管，玩法里不用再写。还没人碰过时想早点开演，传短一点的秒数；第二个数是只放一遍时先停几秒，不写是 1.2。
- 嵌在别人网页里：能玩时自动发过 `ready`，放完了由玩法说 `kit.tell('done')`，外层收到的是 `{ codimg: 'done' }`。只放一遍的，停在最后一张时每一步都说也不要紧，只算头一回。常有人拿它当网站开场，外层盖着等这一声，漏了就一直盖着。
- 看懂一张画：`files` 里写上 `focus.mjs`，`codimgEyes({ px, w, h })` 收一张固定大小的小图，返回最像眼睛、最抓人的一两处和有多像 `p`；写上 `flow.mjs`，有处处平滑的走向，头发、皮毛、水纹往哪走就往哪走。都慢，放后台线程算，照 `plays/pack/flow.js`。
- 其他：`kit.time`，`kit.idle` 多久没人碰，`kit.calm` 用户要求减少动画，`kit.low` 手机或弱机，`kit.q` 忙不过来时降到 0.5，`kit.rng(种子)`。

返回的对象：
- 必须有 `step(dt)` 推进、`paint()` 画一帧、`rest()` 回到原画、`demo: { seconds, run(t, dt) }` 自动演示。演示里用 `kit.fake(x, y, 按下没有)` 假装有人在动鼠标；检查图、出片、录像放的都是它。检查图平均抽八格，有哪一刻非看不可，就写 `demo.look: [第几秒, …]`，index.mjs 里写 `look: '这一格看什么'`。
- 可以有 `move press release leave wheel key`（收到的是 `kit.at`），`size(停稳了没有, 时钟停着没有)` 窗口变了，存图时也会换成图的大小再换回来，那时时钟停着，别等弹簧，直接摆好，`quiet()` 返回 true 就不用重画（省电），`waiting()` 返回还没备好的 Promise（演示每走一步等它一次，这一帧要用的都得算进去），`state()` 给检查用的数；几张画大小不同的写 `shown()`，返回眼前是 `kit.pics` 里的哪张，存图按它的大小。
- 动起来的样子不好在八格里看清的，写 `poses: { count, show(i) }`：摆出第 i 种样子并画好，返回要放大看的地方 `[{ no, name, box: [x, y, w, h] }]`（屏幕坐标）；index.mjs 里再写 `poses: ['动作', '图上是什么、该看什么']`，就多出一张 `检查-动作.png`。还有一处要单独放大看的，写 `after()`，摆好后返回一个 `{ no, name, box }`。

规矩：
- **静止时一个像素都不差**：`rest()` 之后 `paint()` 就是整张原画，`--check` 会量。
- **时钟只走 `step(dt)`**：不用 `Date`、`setTimeout`、`requestAnimationFrame` 推动画，不然检查图和出片对不上；随机数用 `kit.rng`。
- **不含位图**：所有像素由矢量数据和公式现算。
- **着色器里 `pow` 的底数不能是负的**：Safari 会得出「不是数」，再一叠加、一模糊，整屏都黑，Chrome 上却看不出来。平方写成 `x*x`，别的先 `max(0.,x)`。
- **着色器别等演到那一刻才头一次用**：现编、显卡头一次画都要停一下，长的能停大半秒，而且只停这一回，再放就看不出来。用 `kit.progSoon`（参数同 `kit.prog`，返回 Promise）一打开就在后台编，编好在一张小图上悄悄画一遍，照 `plays/pack/foil.js` 的 `ready` 和 `rehearse`。小图的格式、有没有深度要和正式画的那张一样，不一样等于没排。`kit.prog` 也只是先下单，头一回 `set` 才等它编好，写错了也到那时才报。
- **正在画的那张图，别还挂在贴图位上**：哪怕这一遍用不上那张贴图，浏览器也整遍不画，只在控制台说一句。一个着色器分几遍画的，每一遍都把贴图给全，用不上的给它一张别的。
- **没人碰也好看**：几秒没人动就自己演一段；第一眼就要看得出能玩。
- **自己的函数，名字前面带上玩法名**（`packFlow`）：一张网页的代码都放在一起，和共用的重名，后来的会悄悄盖掉先来的。
- 重活放后台线程或切开做，第一眼的原画不等它；手机上每张贴图不超过约 400 万像素。
- 交付前至少在竖图、横图、小图（512×512）、几百块的平涂图上各跑一次 `--check`。

## 现成的零件

直接放在 `plays/` 下面的是共用的：`.js` 写进 `files`，`.mjs` 在 index.mjs 里引；`focus.mjs`、`flow.mjs` 两边都能用，写进 `files` 时末尾那行 `export` 会自动去掉。

| 共用的 | 在哪 |
|---|---|
| 把画敲成碎片（大小均匀，或像碎玻璃），两张画的碎片一一配对 | `shards.js`：`codimgChunk`、`codimgBreak`、`codimgMatch` |
| 找眼睛、最抓人的一两处；把一层数糊开 | `focus.mjs`：`codimgEyes`、`codimgBlur` |
| 画里处处平滑的走向 | `flow.mjs`：`codimgEdges`、`codimgSlant`、`codimgSpread`，三步怎么接照 `stitch/thread.js` |
| 沿画里真正的边剪东西，挖空的地方补上 | `cutout.mjs`、`fill.mjs` |
| 圈一下、点几下抠出一样东西，边是半透明的；沿着点几下抠出整根细杆；补上身后 | `matte.mjs` 的 `scissors`、`gap`、`inward`，跑模型的是 `onnx.mjs` |
| 从一张画看出远近、哪里朝上、往哪边歪（不联网，模型随 skill 带着，14.6 MB，一张约三秒） | `depth.mjs` 的 `look`，数据在旁边的 `depth.bin`；`snow`、`storm`、`comic` 在用 |
| 毛笔字：简体、繁体、日文、字母变成轮廓，写进网页就不挑看的人有没有字体；过年、生日、结婚、毕业、过节常说的话随 skill 带着，不用联网，别的字头一次联网取整套字库；要添在 `evals/毛笔字/话.txt` 加一行 | `brush.mjs` 的 `brush`，字存在旁边的 `brush.json`；`firework`、`pack` 在用 |
| 看懂一张画：地面在哪，哪些东西站在上头、上半身在哪，主角和脸在哪，每一处多近、朝哪边 | `scene.mjs` 的 `read`，先拿 `skirt` 把东西边上那圈歪了的朝向理好；`storm`、`comic` 在用 |
| 画里的主角是哪几样，挨在一起的分开，满画都是主角的就说没有 | `subject.mjs` 的 `leads`、`ready`，出来的 `mask` 直接交给 `matte.mjs` 的 `thing`；`sticker` 在用 |
| 按名字拆图层、补人身后的背景（要 `--ai`） | `prepare` 收到的 `layers`，实现在 `scripts/lib/split.mjs` |

看懂一张画的本事，第二个玩法真用上了就挪到 `plays/` 下面共用，别抄两份。这几样现在各只有一个玩法在用：

| 等着共用的 | 在哪 |
|---|---|
| 从一张画里认出一根根叶子、一瓣瓣花瓣，谁连着谁；弯的时候长短不变；让开的地方露出旁边那一条，不用真的去画 | `bloom/plant.mjs`、`bloom/blade.mjs`、`bloom/pack.mjs` |
| 背景从大片的地方往缝里漫，草再密也分得出哪里是底、哪里画了东西 | `bloom/plant.mjs` 的 `drift` |
| 抠下来的几样东西排好谁压着谁；被挡住的一截照着边接出来，前面那样让开了也不露馅；杆被草横过的几截抄旁边好的 | `bloom/bunch.mjs` |
| 画里能搁住东西的边：帽檐、伞顶、屋脊、肩膀，每条有长短、松紧和上方空多高 | `snow/ledge.mjs` |
| 地面和台面在哪、往远处怎么收，哪里被上头挡着 | `snow/cover.mjs` |
| 挑一处落东西：从天边到那儿会不会盖住主角、会不会断成两截，光照得到他几成 | `storm/aim.mjs` |
| 抠下来的东西外面一圈白边：圆顺、留够宽、里头的小洞填平 | `sticker/die.mjs` 的 `dieLine`、`thin` |
| 主角的轮廓，分成伸得出画框的一层和垫在后头的一层；凑近看哪几处、各框多大 | `comic/cast.mjs` |
| 一个玩法有好几种演法，每做一张抽一副：挨着的几次不重样，点名的、不要的、这张画放不下的都管 | `comic/deck.mjs` |

效果不共用，各画各的：抄过来改成自己的，别去引别的玩法的文件，两边才能各改各的。

| 抄过来改的 | 在哪 |
|---|---|
| 有厚度、能翻面的碎片，正面这张、背面下一张 | `shatter/play.js` |
| 绕着画转的镜头，对准时严丝合缝 | `align/play.js` |
| 一像素一粒的粉末，位置直接由时间算出，能停、能倒流 | `hole/play.js` |
| 手做过的动作记成一串步骤，倒着收就回到原画 | `marble/play.js` |
| 夜空、水面倒影、被光照亮的烟；光按真实亮度相加，最后才压成屏幕颜色；从疏密不同的光点一圈圈化开成原画 | `firework/play.js` |
| 从一点出发、顺着走向传开的先后 | `stitch/thread.js`：`codimgRoute` |
| 一根根叶子绕着自己的根弯，长短不变；手推开、风吹歪，松了晃几下站直，底下露出后面的草 | `bloom/play.js` |
| 顺着走向的反光，灯跟着手走 | `stitch/shade.js` |
| 三渲二的立体折线：一道脊、两个斜面，亮面暗面分开平涂，墨线、侧面的厚度、印歪了似的错色，一秒换十二张 | `storm/bolt.mjs`、`storm/look.js` 的 `bolt` |
| 一盏灯照进平的画里：按远近和朝向只照亮迎光的一面，边上用网点收；湿地上的倒影 | `storm/look.js` 的 `relief`、`light`、`show` |
| 几千根细雨丝，有远有近，远的绕到人后头，落在朝上的面和东西的上沿溅开，地上化开水纹 | `storm/play.js`、`storm/look.js` 的 `drop`、`ring` |
| 地面裂成碎片跳起来，露出底下烧红的坑，再落回去严丝合缝 | `storm/bolt.mjs` 的 `stormShards`、`storm/play.js` 的 `crater` |
| 整张画归成几族油墨，一族五档，两档之间只有网点和排线；几块版错开，离主角越远错得越多 | `comic/ink.mjs`、`comic/look.js` |
| 换一种印法：撕纸拼贴、水彩洇开往下流、羊皮纸上的排线素描、蓝铅笔稿、翻过去的书页 | `comic/look.js` |
| 不用字体、不用图，拿线画出来的拟声大字、马克笔涂鸦、模切贴纸、手稿批注 | `comic/hand.js` |
| 把画切成几格各拍各的：斜条、弹出的小格、同一格印几遍、绕着一点裂开 | `comic/cells.js` |
| 处处等距、顺着走向、放大不糊的刻线；歪一歪就滑过去的彩虹光 | `pack/flow.js`、`pack/foil.js` |
| 锡纸上印一个 logo 的四种质感：镂空的窗里透出虹彩、流着光的液态金属、细线刻的浮雕、满版镭射 | `pack/cover.js` |
| 从一张彩色 logo 里认出形状，像只用一种颜色印它：外圈是实的，包在里面的别的颜色是镂空 | `pack/logo.mjs`，做网页时用 |
| 一层叠一层的东西画得省：先把不透明的写进深度，被盖住的像素不算颜色；停稳了的几样并成一层，每帧只贴一次 | `pack/play.js` 的 `flush`、`flatten` |
| 十四种会反光的材质：冰裂、泡闪、星尘、银版、金箔、浮雕、幻影、黑金…… | `pack/film.js`、`pack/metal.js` |
| 一张纸从手捏的那边揭起来：只在一个方向上弯、不拉长，背面和离型纸 | `sticker/paper.js` |
| 盖在画上的膜：窗户的倒影、镭射、闪粉、鼓起来的滴胶 | `sticker/film.js` |
| 斜着看过去的一张桌面，东西躺在上面、影子落在上面，近处拿着东西时它自己糊掉 | `pack/mat.js` |
| 夹在卡里的亮粉，歪向哪边就流向哪边，慢慢沉底 | `pack/sand.js` |
| 一张薄片沿一条线撕开，撕下来的那条卷起来、飞走；锡纸裹住一叠东西，里面多厚就多厚 | `pack/wrap.js` |
| 几十万粒尘埃，位置和快慢都记在显卡里：一股股涌起来、绕着柱子转、一片片落定；从顶上塌下来、碰到纸面摊开、贴着纸弯弯曲曲淌回去；还有看不清颗粒的灰、地上的影子 | `letter/dust.js` |
| 网页里每个字的位置，量得和画布上一个像素不差；只抽用到的字嵌进网页 | `letter/paper.js`、`letter/subset.mjs` |

## 抠东西

```js
import { MATTE, gap, inward, scissors } from '../matte.mjs';
const S = await scissors({ w, h, rgba }, { note }); // rgba 是 render(0, { scale }) 画出来的，坐标都照它的像素
const cat = await S.thing({ box: [x, y, 宽, 高], on: [[x, y]], off: [[x, y]], also: [[x, y]] }); // { x, y, w, h, a }，a 是 0 到 255
const stalk = await S.stem([[x, y], …], { under: [cat] }); // 多一个 line：[[x, y, 半宽, 挡住没有], …]
const hole = gap([cat, stalk], w, h, 7 * S.U); // 往外多挖一点，软边上的颜色才不会留在原地
const behind = await S.empty(hole); // 补好的一整张 rgba，洞外不动
```

- 框要框住整样东西；光有框会漏掉和身子颜色差得多的地方（花心、花托、黑头发），用 `on` 点一下，还漏就用 `also` 单独点。`off` 点不要的。返回里的 `odd` 是点空了没用上的 `also`，要说给用的人听。
- 已经知道大致在哪儿的，`thing({ mask })` 直接抠边：256 × 256 的小格子铺满整张画，大于 0 是它。只想问一问「这儿是什么」、不要边，用 `S.look(点)`，三个答案和把握原样给。
- 一张画只看一次（没有显卡约 6 秒），之后一样东西一到五秒，补身后一到两分钟；结果用 `cache` 存着，键里带上 `MATTE`。
- **写进网页**：蒙版是算出来的数据，不是图，`a` 直接放进 `blobs`（页面会压，一朵花几 KB），网页里当一层单通道贴图。颜色不许写进去，从画里现取。
- **软边上的颜色**混着原来的底色。身后补好了的，着色器里算 `占几成的颜色 = 画 -（1 - 占几成）× 身后`，没动时和原画严丝合缝；没有身后的，用 `inward` 指到最近的实心处去抄。
- **补好的身后**是模型画的像素，不能写进网页：用 `traceImage` 描成矢量，放进 `blobs`，网页里用 `kit.sheet(名字, …)` 画出来，照 `plays/night/` 的空景。
- 模型下不来时 `scissors` 会抛错，错误里写着怎么办，用 `die` 报出来。
