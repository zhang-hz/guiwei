# 字体工具链（tools/fonts）

本目录负责把**单一字体族**做成**三层受控加载**的 Web 字体产物：源字体校验 → 字符集推导 →
`subset-font` 子集化 → 3 个 woff2 + 清单 + `fonts.css` → 构建期门禁。设计约束与加载时序见
[设计系统](../../docs/design/03-design-system.md) §1.2 与
[前端实现 §3.4](../../docs/architecture/implementation/frontend.md) §3.4；本文只写工具链的
运行方式、数据来源与边界。

## 1. 产物与源数据

| 路径 | 类型 | 说明 |
|---|---|---|
| `apps/web/src/assets/fonts/noto-sans-sc-{core,ui,ext}.woff2` | 生成物（入库） | 三层子集字体；文件名稳定，构建时由 Vite 追加内容 hash |
| `apps/web/src/assets/fonts/fonts.manifest.json` | 生成物（入库） | 源字体版本/SHA-256、每层字符数/字节/SHA-256/`unicode-range`、覆盖率与预算；字体版本的权威描述 |
| `apps/web/src/styles/fonts.css` | 生成物（入库） | 唯一 `@font-face` 来源：单字体族、`font-weight: 400 700`、core/ui `swap`、ext `optional` |
| `apps/web/public/licenses/OFL-NotoSansSC.txt` | 随站点分发 | 源字体许可正文，站点路径 `/licenses/OFL-NotoSansSC.txt` |
| `tools/fonts/latin.txt` | 输入（入库） | ASCII 可打印字符 + 产品实际使用的标点/箭头/货币/圈号（不含 emoji、私用区、Latin-1 重音字母） |
| `tools/fonts/frequency.txt` | 输入（入库） | 前 1500 个常用汉字，按频率降序；来源见 §4 |
| `tools/fonts/tiers.json` | 配置（入库） | 分层来源、子集参数、`font-display`、预算 |
| `tools/fonts/source-font.json` | 配置（入库） | 源字体 pinned URL/镜像/字节/SHA-256/版本/许可 |
| `tools/fonts/source-frequency.json` | 配置（入库） | 词表 pinned URL/字节/SHA-256/许可/推导算法 |
| `tools/fonts/.cache/` | 本机缓存（**不入库**） | 源字体 TTF 与词表原始文件，供离线再生成 |

生成物入库的理由：构建与发布不下载字体、不运行字体工具、不依赖网络，且任意二进制可由
「pinned 源字体 + 入库字符集 + 固定参数」逐字节复现。源字体（17.8 MB）与词表原始文件不入库，
由 `.cache/` 或 pinned URL 获取。

## 2. 分层字符来源

| 层 | 字符来源 | 加载方式 |
|---|---|---|
| core | `latin.txt` + `frequency.txt` 前 `coreTop`(300) + 首屏源码（`tiers.json.firstScreen.entries` 去注释） | 构建期注入唯一 preload，`font-display: swap` |
| ui | 生产构建产物（`apps/web/dist` 的 JS/CSS/HTML 字符串汉字）+ `packages/backend/src/seed` 汉字 − core | `unicode-range` 命中时按需，`swap` |
| ext | `frequency.txt` 第 301–1500 个汉字 − core − ui | `unicode-range` 命中时按需，`optional` |

- 产品文案以 **dist 字符串**为准（真实发到浏览器的文案），因此再生成前需要先有一次成功的
  `pnpm --filter web build`；`seed` 数据按源码去注释提取。
- `unicode-range` 由子集化输出的 SFNT cmap 实测生成，只声明字体真实存在的码位；源字体确实
  缺字形的字符记录在清单 `coverage.fontMissingCharacters`，按系统回退处理。
- 三层互补：core/ui/ext 的字符集互不相交（ui 与 ext 都是各自「前序层之外」的剩余集合）。

## 3. 命令

```bash
pnpm fonts:build       # 校验/缓存源字体 → 生成 3 个 woff2 + manifest + fonts.css（入库）
pnpm fonts:frequency   # 由 source-frequency.json 的 pinned 词表重新推导 frequency.txt
pnpm fonts:verify      # 构建后门禁：生成物一致性、dist 字体/预算/preload/CSS/drift
```

推荐再生成顺序（文案或分层规则变化时）：

```bash
pnpm --filter web build    # 先产出最新 dist 字符串；字体门禁可能因新汉字失败
pnpm fonts:build           # 按新 dist 重新切分三层并落盘
pnpm --filter web build    # 重新构建；closeBundle 会注入 core preload 并重放字体门禁
```

`vite build` 的 `fontPreloadPlugin` 自动调用 `tools/fonts/verify-fonts.mjs`，失败即构建失败；
`ops test` 的 `site` 适配器也会在构建后单独重放同一条门禁命令。**门禁不提供跳过开关**。

## 4. 源数据与许可

- **字体**：Noto Sans SC Variable，Version `2.004-H2`，OFL-1.1，版权
  `Copyright 2014-2021 Adobe …, with Reserved Font Name 'Source'`。源字体固定 SHA-256，
  下载内容不匹配即失败（上游升级时必须显式更新配置并重新生成）。许可正文随站点包分发；
  完整声明见根 [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md)。
- **常用字频率**：使用 MIT 许可的 [jieba](https://github.com/fxsjy/jieba) 词表 `dict.txt` 推导：
  对每个词按「汉字出现次数 × 词频」累加，取前 1500 个汉字写入 `frequency.txt`。该排名只用于
  选择常用字集合，不对外宣称语料覆盖率；重新推导由 `pnpm fonts:frequency` 完成（输入 SHA-256
  固定，失败即报错）。
- **不采用的来源**：Jun Da Modern Chinese Character Frequency List（2004）被用于方案阶段
  的规模评估，但其页面未声明可再分发许可，因此不将其数据入库，也不作为生成链路依赖。
- **不统一边界**：emoji、`--font-mono` 等宽场景、词频前 1500 之外的生僻字回退系统字体；
  这是设计上的显式边界，不通过扩大字体文件弥补。

## 5. 子集参数与预算

参数固定记录在 `tiers.json` 并写入 manifest：`targetFormat: woff2`、`variationAxes.wght = [400,700]`
（可变字体轴收缩）、`noHinting`、`keepFeatures: [ccmp, locl, kern]`、
`preserveNameIds: [0,1,2,3,4,5,6,13,14]`。

预算（`tiers.json.budgets`，生成器与门禁共同强制）：

- 字体文件恰 3 个、合计 ≤480 KiB；
- core 单文件 ≤120 KiB（首屏 1 请求）；
- 首屏字体 preload 恰 1 个；
- 主 CSS raw ≤400 KiB、Brotli ≤80 KiB（字体声明随唯一 `style.css` 合并）；
- `unicode-range` 段数上限 2500/层。

## 6. 复现与排查

- **可复现**：同一源字体（SHA-256 固定）+ 同一 `latin.txt` / `frequency.txt` / `tiers.json`
  + 同一 `subset-font` 版本 → 逐字节相同的 woff2 与 manifest；生成过程不写时间戳。
- **换字体**：更新 `source-font.json`（版本、URL、字节、SHA-256）→ `pnpm fonts:build`
  → 更新 `apps/web/public/licenses/` 许可正文与 `THIRD_PARTY_NOTICES.md` → 重新构建。
- **文案新增生僻字导致构建失败**：按提示先 `pnpm --filter web build` 再 `pnpm fonts:build`，
  然后重新构建；若新字属于源字体缺字形（如 emoji/私用区），会进入清单的显式回退列表。
- **`--source <path>`**：离线/镜像环境可指定已校验的源字体副本，避免网络下载。
- 本工具链只用于生成与校验，不部署、不触碰生产环境；不要在 `vite build` 中调用 `subset-font`。
