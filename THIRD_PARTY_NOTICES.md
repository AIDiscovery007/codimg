# Third-party notices

codimg itself is under the [Functional Source License 1.1, MIT Future License](LICENSE.md). It also ships these.

## Depth Anything V2 Small

`skills/codimg/plays/depth.bin` holds weights converted from [Depth Anything V2 Small](https://huggingface.co/depth-anything/Depth-Anything-V2-Small-hf), under the Apache License 2.0. Authors, changes and the full licence are in [`skills/codimg/plays/depth-LICENSE`](skills/codimg/plays/depth-LICENSE).

## Ma Shan Zheng and Yuji Boku

`skills/codimg/plays/brush.json` holds outlines of about 150 common characters from two fonts, both under the SIL Open Font License 1.1: [Ma Shan Zheng](https://github.com/googlefonts/mashanzheng), Copyright 2018 The Ma Shan Zheng Project Authors, and [Yuji Boku](https://github.com/Kinutafontfactory/Yuji), Copyright 2021 The Yuji Project Authors. The full licence is in [`skills/codimg/plays/brush-LICENSE`](skills/codimg/plays/brush-LICENSE).

## earshot

Most of the sounds in `skills/codimg/sounds` were rendered with [earshot](https://github.com/Leonxlnx/earshot), MIT License, Copyright (c) 2026 Leon Lin.

## Freesound

The fireworks, sand and sticker sounds are cut from recordings on [Freesound](https://freesound.org) released under CC0. Each recording's number is listed in [`skills/codimg/sounds/目录.txt`](skills/codimg/sounds/目录.txt).

# Downloaded on first use

These aren't in this repository. `sticker` and `bloom` download the models to your user cache folder the first time they run. `firework` and `pack` download the two fonts to your temporary folder the first time you write a character that isn't in `brush.json`.

- [SAM 2.1](https://github.com/facebookresearch/sam2) small, Meta, Apache License 2.0, in the [ONNX build by aletrn](https://huggingface.co/aletrn/sam2-onnx-weights).
- [U²-Net](https://github.com/xuebinqin/U-2-Net) small, Apache License 2.0, in the [ONNX build by BritishWerewolf](https://huggingface.co/BritishWerewolf/U-2-Netp). `sticker` only.
- [LaMa](https://github.com/advimman/lama), Apache License 2.0, in the [ONNX build by OpenCV](https://huggingface.co/opencv/inpainting_lama). `bloom` only.
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime), Microsoft, MIT License.
- Ma Shan Zheng and Yuji Boku, SIL Open Font License 1.1, from [Google Fonts](https://github.com/google/fonts). `firework` and `pack` only.
