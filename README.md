# codimg

English | [中文](README.zh.md)

Redraw any picture as pure code, then make it playable.

See it move: [codimg.dev](https://codimg.dev/?utm_source=github). Start with [four machines in a card pack](https://codimg.dev/examples/four-machines-card-pack?utm_source=github), [a boba shop cat you can peel off](https://codimg.dev/examples/boba-shop-siamese-sticker?utm_source=github) or [a hill town under snow](https://codimg.dev/examples/hill-town-train-snowfall?utm_source=github).

codimg is a skill for coding agents such as Claude Code, Codex, Cursor and Gemini CLI. Hand your agent a picture and it traces the pixels into vector data, then gives you a web page, SVG, JS module, PNG or video. The original image isn't embedded in the result.

<p align="center">
  <a href="https://codimg.dev/plays/comic?utm_source=github"><img src=".github/images/comic.gif" height="360" alt="A painting of a man reading on a tram, with a cat asleep beside him, reprinted as a moving comic"></a>
  <a href="https://codimg.dev/plays/sticker?utm_source=github"><img src=".github/images/sticker.gif" height="360" alt="A teapot, a vase and three cups peeling out of their picture as stickers"></a>
</p>

Each started as one picture and became one web page.

## Install

```sh
npx skills add AIDiscovery007/codimg
```

That installs it into the current project. Add `-g` to have it in every project:

```sh
npx skills add AIDiscovery007/codimg -g
```

Update it later with `npx skills update codimg`, or `npx skills update codimg -g` if you installed it with `-g`.

## Use

Put a picture in your project and ask your agent in plain words:

- Recreate `poster.png` in code.
- Turn `logo.png` into a clean SVG.
- Split this icon sheet into separate SVGs.
- Make the people in `painting.jpg` come alive at night.
- Turn these eight photos into fireworks and film it.
- Put our family photos in a red envelope for Lunar New Year, then write 新年快乐 in fireworks.

The skill's instructions are written in Chinese. You can talk to your agent in any language, and the pages it makes have Chinese and English buttons.

## Plays

| Play | What it does | Pictures |
|---|---|---|
| `stitch` [Embroidery](https://codimg.dev/plays/embroidery?utm_source=github) | Stitches the picture in silk, thread by thread | 1 or 2 |
| `pack` [Card Pack](https://codimg.dev/plays/card-pack?utm_source=github) | Tear the foil and flip shiny cards, or open a red envelope for Lunar New Year | any number |
| `letter` [Letter](https://codimg.dev/plays/letter?utm_source=github) | Tap a word and it becomes a picture | 1 to 12, with a text |
| `night` [After Dark](https://codimg.dev/plays/after-dark?utm_source=github) | Lights off, and the picture wakes up | 1 |
| `snow` [Snowfall](https://codimg.dev/plays/snowfall?utm_source=github) | Snow falls and settles on hats, roofs and streets | 1 |
| `storm` [Thunderstorm](https://codimg.dev/plays/thunderstorm?utm_source=github) | Rain and lightning inside the picture | 1 |
| `comic` [Comic](https://codimg.dev/plays/comic?utm_source=github) | Reprints as a moving comic, a new mix every time | 1 |
| `sticker` [Sticker](https://codimg.dev/plays/sticker?utm_source=github) | Peel the subject off the page and stick it on a desk | 1 |
| `bloom` [Bloom](https://codimg.dev/plays/bloom?utm_source=github) | Brush the grass and flowers, and they sway back | 1 |
| `firework` [Fireworks](https://codimg.dev/plays/fireworks?utm_source=github) | The night sky draws your picture and writes your wish in brush letters | 1 to 8 |
| `shatter` [Shatter](https://codimg.dev/plays/shatter?utm_source=github) | Breaks into shards that form another picture | 1 to 8 |
| `hole` [Black Hole](https://codimg.dev/plays/black-hole?utm_source=github) | Swallowed grain by grain, then given back | 1 to 8 |
| `marble` [Marbling](https://codimg.dev/plays/marbling?utm_source=github) | Comb the paint apart and watch it flow back | 1 to 8 |
| `align` [Alignment](https://codimg.dev/plays/alignment?utm_source=github) | Pieces that only line up from one angle | 1 to 3 |

## Requirements

- Node 22.20 or later to run the install and update commands above. codimg itself runs on Node 18 or later, with nothing else to install.
- Chrome, Edge or Chromium, to read JPG, WebP and HEIC, export SVG and check pages.
- ffmpeg, only to export video.
- For `sticker` and `bloom`, an internet connection the first time. They download 60 to 150 MB of models and keep them in your user cache folder. `firework` and `pack` come with brush lettering for common greetings, and download 6 to 15 MB of fonts the first time you write anything else.
- `GEMINI_API_KEY`, only if you want AI to split a picture into layers for `night`.

## Privacy

Tracing runs on your computer. Your agent may still send the picture to its own model when it looks at it. With `night --ai`, the picture is also sent to Google's Gemini API. `letter` asks Google Fonts or jsDelivr for a font, and Google Fonts is sent the characters your text uses. `sticker` and `bloom` only download their models, and `firework` and `pack` only download whole fonts. Nothing of yours is uploaded, including the words you write.

## License

[FSL-1.1-MIT](LICENSE.md). Use codimg for anything you like, except selling a product that competes with it. Each version becomes MIT two years after it comes out.

What you make is yours. The pages, SVGs, modules, images and videos codimg gives you, including the code inside them, can be used for any purpose, commercial work included, with no notice needed. Web pages carry a small codimg logo in one corner that links to codimg.dev. Ask your agent to leave it out, or pass `--no-credit`.

Third-party work is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Redrawing a picture doesn't change who owns it, so check the rights before you publish someone else's work.
