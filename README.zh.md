# codimg

[English](README.md) | 中文

把任意图片用纯代码重新画出来，再让它变得能玩。

看它动起来：[codimg.dev](https://codimg.dev/zh?utm_source=github)。先玩这三件：[一包机械闪卡](https://codimg.dev/zh/examples/four-machines-card-pack?utm_source=github)、[能揭下来的奶茶店暹罗猫](https://codimg.dev/zh/examples/boba-shop-siamese-sticker?utm_source=github)、[下着雪的山城](https://codimg.dev/zh/examples/hill-town-train-snowfall?utm_source=github)。

codimg 是给 Claude Code、Codex、Cursor、Gemini CLI 这类编程 agent 用的 skill。把图交给 agent，它会把像素描成矢量数据，做成网页、SVG、JS 模块、PNG 或视频，成品里不嵌原图。

<p align="center">
  <a href="https://codimg.dev/zh/plays/comic?utm_source=github"><img src=".github/images/comic.gif" height="360" alt="电车上看书的人和睡着的猫，重印成会动的漫画"></a>
  <a href="https://codimg.dev/zh/plays/sticker?utm_source=github"><img src=".github/images/sticker.gif" height="360" alt="茶壶、花瓶和三只杯子从画里揭下来，变成贴纸"></a>
</p>

每一件都从一张图开始，做出来是一个网页。

## 安装

```sh
npx skills add AIDiscovery007/codimg
```

这样只装进当前项目。想在所有项目里都能用，加上 `-g`：

```sh
npx skills add AIDiscovery007/codimg -g
```

以后更新用 `npx skills update codimg`；当初加了 `-g` 的，更新时也加上。

## 怎么用

把图放进项目，直接跟 agent 说：

- 用代码复刻 `海报.png`。
- 把 `logo.png` 变成干净的 SVG。
- 把这张图标合集拆成一个个 SVG。
- 让 `画.jpg` 里的人晚上活过来。
- 把这八张照片放成烟花，录成视频。
- 过年了，把全家福装进一个能拆的红包，再放一场写着「新年快乐」的烟花。

## 玩法

| 玩法 | 是什么 | 用几张图 |
|---|---|---|
| `stitch` [刺绣](https://codimg.dev/zh/plays/embroidery?utm_source=github) | 一针一针绣出来 | 1 或 2 张 |
| `pack` [开卡](https://codimg.dev/zh/plays/card-pack?utm_source=github) | 撕开锡纸，翻出闪卡；过年能换成红包 | 几张都行 |
| `letter` [文成画](https://codimg.dev/zh/plays/letter?utm_source=github) | 点一个词，它化成一张画 | 一篇文章配 1 到 12 张 |
| `night` [奇妙夜](https://codimg.dev/zh/plays/after-dark?utm_source=github) | 关了灯，画里的人就醒了 | 1 张 |
| `snow` [落雪](https://codimg.dev/zh/plays/snowfall?utm_source=github) | 雪落下来，积在帽檐、屋顶和街道上 | 1 张 |
| `storm` [霹雳](https://codimg.dev/zh/plays/thunderstorm?utm_source=github) | 画里下雨，劈下闪电 | 1 张 |
| `comic` [破格](https://codimg.dev/zh/plays/comic?utm_source=github) | 印成一格会动的漫画，每次一套新演法 | 1 张 |
| `sticker` [贴贴](https://codimg.dev/zh/plays/sticker?utm_source=github) | 主角揭下来，变成一张真贴纸 | 1 张 |
| `bloom` [拂花](https://codimg.dev/zh/plays/bloom?utm_source=github) | 手一拂，花草弯开又站回来 | 1 张 |
| `firework` [烟花](https://codimg.dev/zh/plays/fireworks?utm_source=github) | 让夜空把画画出来，还能用毛笔写上「新年快乐」 | 1 到 8 张 |
| `shatter` [碎片变形](https://codimg.dev/zh/plays/shatter?utm_source=github) | 碎成万片，再拼成另一张 | 1 到 8 张 |
| `hole` [黑洞](https://codimg.dev/zh/plays/black-hole?utm_source=github) | 一粒粒吞进去，又原样吐出来 | 1 到 8 张 |
| `marble` [湿拓](https://codimg.dev/zh/plays/marbling?utm_source=github) | 把颜料梳开，再看它流回去 | 1 到 8 张 |
| `align` [错位](https://codimg.dev/zh/plays/alignment?utm_source=github) | 转到对的角度，碎片才合拢 | 1 到 3 张 |

## 需要什么

- Node 22.20 以上：跑上面的安装、更新命令要用。codimg 自己只要 Node 18 以上，不用再装别的依赖。
- Chrome、Edge 或 Chromium：读 JPG、WebP、HEIC，导出 SVG 和检查网页时用。
- ffmpeg：只有导出视频才用。
- 联网：头一次用 `sticker`、`bloom` 要下载 60 到 150 MB 的模型，存在用户缓存里，以后不用再下。`firework` 和 `pack` 自带常用吉利话的毛笔字，写别的字时，头一次要下 6 到 15 MB 的字库。
- `GEMINI_API_KEY`：只有想让 AI 替奇妙夜拆图层才用。

## 隐私

描图在你自己的电脑上完成。agent 看图时，可能会把图发给它自己的模型；用 `night --ai` 时，图还会发给 Google 的 Gemini。`letter` 会去 Google Fonts 或 jsDelivr 取字体，文章里用到哪些字会发给 Google Fonts。`sticker` 和 `bloom` 只下载模型，`firework` 和 `pack` 只下载整套字库，都不上传你的东西，也不会把你写的字发出去。

## 协议

[FSL-1.1-MIT](LICENSE.md)。怎么用都行，只是不能拿 codimg 去卖同类的产品；每一版发布满两年，自动变成 MIT。

做出来的东西归你：codimg 给你的网页、SVG、模块、图片和视频，连同里面的代码，想怎么用都行，商用也可以，不用署名。网页角落有一个小小的 codimg 文字 logo，点开是官网，不想要就让 agent 去掉，或者加 `--no-credit`。

第三方内容列在 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。重新画一遍不改变图的版权，发布别人的作品前先确认授权。
