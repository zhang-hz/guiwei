# 第三方许可与声明（THIRD_PARTY_NOTICES）

本文件汇总归位（GUIWEI）仓库内随产品分发或用于生成产品资产的第三方作品与许可。
项目自身代码许可见根 [LICENSE](./LICENSE)（MIT）。

## 1. 随产品分发的字体

### Noto Sans SC Variable（SIL Open Font License 1.1）

- 用途：Web 端统一中文字体。经子集化后以三层 woff2 随站点分发（`apps/web/src/assets/fonts/`），
  许可正文随站点包提供（`/licenses/OFL-NotoSansSC.txt`）。
- 源字体：`NotoSansSC[wght].ttf`，Version 2.004-H2，SHA-256
  `a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da`。
- 来源：<https://github.com/google/fonts/tree/main/ofl/notosanssc>。
- 版权声明：Copyright 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'。
- 许可：SIL Open Font License, Version 1.1（OFL-1.1）。子集化与随应用嵌入属于 OFL 允许的用法；
  本项目的字体文件不单独售卖，字体族名保持 `"Noto Sans SC"`，不主张 Reserved Font Name。
- 标签渲染复用同一 pinned 源与版本：标签服务端字体由本可变字体按 GB2312+ASCII 子集化并钉到
  wght=400（见下节），不另立第二套字体 pin。
- 许可全文如下：

```
Copyright 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

### Noto Sans SC 标签 GB2312 静态子集（SIL Open Font License 1.1）

- 用途：服务端标签渲染的 CJK 字体（GB2312 全集 7445 字 + 可打印 ASCII），随 API 镜像分发于
  `packages/backend/src/modules/labels/render/assets/`；由 `tools/labels/build-font.mjs` 从上方
  pinned 可变源字体生成（显式 `variationAxes: {wght: 400}`，静态 TTF，约 2.43MB）。
- 版权声明：Copyright 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'。
- 许可：SIL Open Font License, Version 1.1（OFL-1.1）；许可正文随字体资产入库
  （`packages/backend/src/modules/labels/render/assets/OFL-NotoSansSC.txt`），全文同本文件 §1。
- 子集化属 OFL 允许的修改/嵌入用法；本项目不单独售卖字体，不主张 Reserved Font Name。

### Noto Sans Mono Regular（SIL Open Font License 1.1）

- 用途：服务端标签底部 17 字符短码的等宽字体；版本 `Version 2.006; ttfautohint (v1.8.3)`，
  SHA-256 `6b692c4b6d15ccf59f1c1fe8d11cb8a92f51960f3e9f1f523781755a3af7e29f`，字节数 510,612；
  归档于 `packages/backend/src/modules/labels/render/assets/label-mono-regular.ttf`。
- 来源：上游 google/fonts `ofl/notosansmono`（Debian `fonts-noto-mono` 20201225-2build1 归档的
  静态 Regular TTF）；<https://github.com/google/fonts/tree/main/ofl/notosansmono>。
- 版权声明：Copyright 2015 Google LLC. All Rights Reserved.
- 许可：SIL Open Font License, Version 1.1（OFL-1.1）；许可正文随字体资产入库
  （`packages/backend/src/modules/labels/render/assets/OFL-NotoSansMono.txt`）。

## 2. 仅用于生成构建资产的数据与工具

以下作品不随 Web 产品运行时分发，但参与生成入库的字体/清单/样式，按许可要求保留声明。

### jieba 词表 `dict.txt`（MIT）

- 用途：推导 `tools/fonts/frequency.txt`（前 1500 个常用汉字），进而划分 core/ui/ext 三层字体子集；
  生成物不包含词表原文，只包含按频率排序的汉字集合。
- 来源：<https://github.com/fxsjy/jieba>（`jieba/dict.txt`，SHA-256
  `7197c3211ddd98962b036cdf40324d1ea2bfaa12bd028e68faa70111a88e12a8`）。
- 许可：MIT License。
- 许可全文如下：

```
The MIT License (MIT)

Copyright (c) 2013 Sun Junyi

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### subset-font（BSD-3-Clause）

- 用途：调用 harfbuzz 的 WASM 子集器。Web 字体生成时为根 devDependency；标签 PDF 渲染时
  作为 `packages/backend` 运行时依赖，把 CJK/mono 字体按“本文档实际字符集”预子集后嵌入
  （规避 pdf-lib 1.17.1 `subset:true` 的字形映射缺陷）。
- 来源：<https://github.com/papandreou/subset-font>。
- 许可：BSD-3-Clause。
- 许可全文如下：

```
Copyright (c) 2012, Andreas Lind Petersen
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

  * Redistributions of source code must retain the above copyright
    notice, this list of conditions and the following disclaimer.
  * Redistributions in binary form must reproduce the above copyright
    notice, this list of conditions and the following disclaimer in
    the documentation and/or other materials provided with the
    distribution.
  * Neither the name of the author nor the names of contributors may
    be used to endorse or promote products derived from this
    software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS
IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED
TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A
PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## 3. 标签渲染运行时依赖（API 镜像分发）

| 包 | 版本 | 许可 | 用途 / 说明 |
|---|---|---|---|
| `@napi-rs/canvas` | 1.2.1 | MIT | 标签版式/中文/QR 逐模块栅格化（Skia 原生绑定；平台二进制随 npm 可选依赖分发） |
| `qrcode` | 1.5.4 | MIT | 生成固定 v5-Q QR 模块矩阵（逐模块整数 dots 绘制） |
| `pdf-lib` | 1.17.1 | MIT | 标签 PDF 页面/矢量 QR/嵌入字体 |
| `@pdf-lib/fontkit` | 1.1.1 | MIT | pdf-lib 的 TTF 解析/嵌入适配 |
| `fontkit` | 3.0.0 | MIT | 字体 cmap 缺字预检与文本度量 |
| `subset-font` | 2.9.0 | BSD-3-Clause | PDF 文档级字体预子集（见 §2 条目） |
| `sharp` | 0.35.5 | Apache-2.0 | 既有后端图像依赖；标签验收脚本用于 PNG 读取/重采样（渲染产物编码为自实现，避免 ICC/EXIF） |

仅用于验收、不进入产品运行时的 devDependency（根 `package.json`）：

| 包 | 版本 | 许可 | 用途 |
|---|---|---|---|
| `@zxing/library` | 0.23.0 | Apache-2.0 | 渲染样张 QR 解码验收（`packages/backend/scripts/verify-label-render.mjs`） |
| `jsqr` | 1.4.0 | Apache-2.0 | 渲染样张 QR 解码验收（第二解码器，交叉验证） |

> 说明：以上依赖的完整许可正文可由 lockfile 定位的包内 `LICENSE` 文件取得；标签字体许可正文
> 随资产入库（`packages/backend/src/modules/labels/render/assets/OFL-*.txt`）。

## 4. Web 扫码运行时依赖（站点分发）

站点在浏览器 `BarcodeDetector` 不可用或失败时使用 zxing-wasm reader 回退解码。构建只打包
`zxing-wasm/reader` 的 JS 胶水与 `assets/wasm/zxing_reader-<hash>.wasm`；许可正文与版权声明随站点分发到
`/licenses/`。根 devDependency `@zxing/library` 只用于渲染样张 QR 解码验收（见 §3），不进入
Web 扫码运行时，也不随站点分发。

### zxing-wasm 3.1.9

- 包来源：npm `zxing-wasm@3.1.9`，发布 tag `v3.1.9`（commit
  `2c002980a06a7159f30965837ad8fe91ce060101`，<https://github.com/Sec-ant/zxing-wasm/tree/v3.1.9>）。
- 用途：Web 端商品条码与标签二维码回退解码；站点加载 `zxing-wasm/reader` 的 JS 胶水与 reader
  WASM。reader WASM 只在首次扫码或相册解码时请求，首次成功后由 Service Worker 缓存复用。
- 上游组成、版权与许可：

| 组件 | 上游版本 / 固定点 | 用途 | 许可 | 版权声明 | 许可正文 |
|---|---|---|---|---|---|
| zxing-wasm 自有代码 | 3.1.9 | JS/TS 模块 API、WASM 加载与绑定胶水 | MIT | Copyright (c) 2023 Ze-Zheng Wu | `/licenses/zxing-wasm-MIT.txt` |
| zxing-cpp 核心（reader 编译输入） | 3.2.2（`ZXING_CPP_COMMIT=16f1d281f280700abb73ea14b16f6af197a98a09`，<https://github.com/zxing-cpp/zxing-cpp/tree/16f1d281f280700abb73ea14b16f6af197a98a09>） | 条码/二维码读取与解码核心；内部模块（含 `librscpp`）随 reader 目标编译 | Apache-2.0 | 各源码文件头版权（含 Copyright 2016 Nu-book Inc.、Copyright 2017-2026 Axel Waggershauser、ZXing authors 等），完整列表见 `/licenses/zxing-cpp-NOTICE.txt` | `/licenses/zxing-cpp-Apache-2.0.txt` |
| ZXingWasm.cpp 等 zxing-wasm `src/cpp/` 封装 | v3.1.9 | Emscripten/embind 封装与图像输入适配 | Apache-2.0 | Copyright 2016 Nu-book Inc.; Copyright 2023 Axel Waggershauser; Copyright 2023 Ze-Zheng Wu | `/licenses/zxing-cpp-Apache-2.0.txt`（版权行见 `/licenses/zxing-cpp-NOTICE.txt`；`src/cpp/LICENSE` 列出相同版权行） |
| libzueci（zxing-cpp `core/src/libzueci/` 内嵌副本） | 1.0.1（`zueci.h` 标注；zxing-cpp `16f1…` 副本含本地修正） | reader 的 UTF-8/ECI 字符集转换；`ZXING_ENABLE_UNICODE=ON` 默认启用后编入 | BSD-3-Clause | Copyright (C) 2022 gitlost；`zueci_sb.h` 为 Copyright (C) 2022-2026 gitlost | `/licenses/zueci-BSD-3-Clause.txt` |
| Bjoern Hoehrmann UTF-8 DFA | 2008-2009 实现（zxing-cpp `16f1…` 内嵌） | `core/src/Utf.cpp` 与 `core/src/libzueci/zueci.c` 中的 UTF-8 解码状态表 | MIT | Copyright (c) 2008-2009 Bjoern Hoehrmann <bjoern@hoehrmann.de> | `/licenses/hoehrmann-UTF8-MIT.txt` |
| stb_image | 2.32（zxing-cpp `zxing.cmake` 的 FetchContent `GIT_TAG 9f755b6`；<https://github.com/nothings/stb/blob/9f755b6/stb_image.h>） | reader 的图片字节输入解码（`StbImage.cpp`） | MIT（上游该头文件同时提供 MIT 与 Unlicense 两种许可） | Copyright (c) 2017 Sean Barrett | `/licenses/stb-MIT.txt` |
| zint（libzint，zxing-cpp 的 zint 子模块） | 2.16.0（commit `55541e139e62b9209b71cd9b0ba9010cec28b1d9`，<https://github.com/zint/zint/tree/55541e139e62b9209b71cd9b0ba9010cec28b1d9>） | zxing-wasm 上游清单中的写入/创建后端；reader WASM 未编译 zint | BSD-3-Clause | Copyright (C) 2008-2025 Robin Stuart <rstuart114@gmail.com> 及各文件头所列贡献者 | `/licenses/zint-BSD-3-Clause.txt` |

- **实际 reader 编译范围**：zxing-wasm 的 reader 目标以 `ZXING_READERS=ON`、`ZXING_WRITERS=OFF` 构建，
  zxing-cpp 默认 `ZXING_ENABLE_UNICODE=ON`。reader 编译输入包括 zxing-cpp reader/common
  源文件、`core/src/Utf.cpp`、`librscpp` 头文件、`libzueci`（`zueci.c` 与其包含的头文件）、
  zxing-wasm 的 `ZXingWasm.cpp`/`StbImage.cpp` 及 `stb_image`。`libzint` 只在 `ZXING_WRITERS_NEW`
  构建中加入，**reader WASM 未编译 zint**；zint 行保留用于 zxing-wasm 上游包组件清单。
- `zxing-cpp` 内部模块（如 `librscpp` 的 Reed-Solomon 头文件实现）由 zxing-cpp 的 Apache-2.0
  覆盖，版权行已并入 `/licenses/zxing-cpp-NOTICE.txt`。
- `libzueci`：zxing-cpp 将 libzueci 1.0.1 的 `zueci.c` 与头文件直接内嵌，并在 `zueci.c`、
  `zueci_sb.h` 上做了本地修正；文件头 `SPDX-License-Identifier: BSD-3-Clause`，版权行
  `Copyright (C) 2022 gitlost`（`zueci_sb.h` 为 2022-2026）。上游项目：
  <https://sourceforge.net/projects/libzueci/>。
- Bjoern Hoehrmann UTF-8：同一 DFA/状态表同时出现在 `core/src/Utf.cpp` 与
  `core/src/libzueci/zueci.c`，版权行 `Copyright (c) 2008-2009 Bjoern Hoehrmann <bjoern@hoehrmann.de>`；
  许可正文取自官方页面 License 段：<https://bjoern.hoehrmann.de/utf-8/decoder/dfa/>。
- 所需 NOTICE：以上固定版本的上游（zxing-wasm、zxing-cpp、libzueci、zint、stb）均未提供
  `NOTICE` 文件。站点侧以 `/licenses/zxing-cpp-NOTICE.txt` 补充汇总 reader 实际编译输入中
  zxing-cpp 与 ZXingWasm.cpp 的版权行（不是上游 NOTICE）；Apache-2.0 正文保持
  `/licenses/zxing-cpp-Apache-2.0.txt` 完整不变。`zxing-wasm` 的 `src/cpp/LICENSE` 为
  Apache-2.0 正文并包含 ZXingWasm.cpp 的版权行。
- zxing-cpp 上游 `LICENSE` 未附单一版权行；zxing-wasm 通过 `zxing_add_package_stb()` 以
  `FetchContent` 引入 `nothings/stb`，reader 目标编译 `StbImage.cpp`，故 reader WASM 含 stb_image；
  `stb_image_write` 只用于 writer 构建，当前站点不加载 writer 产物。
- zint 上游 `LICENSE` 记录其后端与 ZINT 共享库于 2013 年由 GPL 改为 BSD-3-Clause，并要求保留
  Robin Stuart 与贡献者姓名；zint 前端与 Qt 后端仍为 GPL，本站点不分发 zint 前端。
- 许可正文来源：zxing-wasm 使用已安装 npm 包的 `LICENSE`；zxing-cpp 使用固定 commit 的
  `LICENSE`；libzueci 的许可由源文件 `SPDX-License-Identifier: BSD-3-Clause` 确定，正文采用 SPDX
  BSD-3-Clause 标准文本；Bjoern Hoehrmann 的许可正文取自其官方 UTF-8 DFA 页面 License 段；
  zint 使用固定 commit 的 `backend/common.c` 文件头（BSD-3-Clause 文本与版权行）；stb_image 使用
  固定 commit 的 `stb_image.h` 中 MIT 许可文本。`zxing-cpp-NOTICE.txt` 由本项目从固定 commit 的
  reader 目标源文件头与 `src/cpp/LICENSE` 汇总生成。
