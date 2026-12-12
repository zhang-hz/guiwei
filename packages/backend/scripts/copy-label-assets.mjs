/**
 * 构建期复制标签渲染字体资产到 `dist/`（tsc 不会复制非 TS 文件）。
 *
 * 职责：把 `src/modules/labels/render/assets/` 下的字体 TTF、manifest 与 OFL 许可原样复制到
 * `dist/modules/labels/render/assets/`，使 `dist` 内渲染器按 `import.meta.url` 相对路径即可加载
 * 字体（API 镜像/worker 直接运行 dist 时不依赖仓库源码目录）。
 *
 * 边界：只复制（幂等覆盖），不生成/校验字体内容（生成与校验由 `tools/labels/build-font.mjs`
 * 负责）；不参与运行时代码路径。
 * 依赖方向：node 标准库；被 `packages/backend` 的 `build` 脚本调用。
 *
 * 关键不变量：目标目录与源目录文件集合一致；复制前后字节一致（不重编码/不改名）。
 */
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 包根目录。 */
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** 字体资产源目录（入库生成物）。 */
const SOURCE_DIR = path.join(PACKAGE_ROOT, 'src/modules/labels/render/assets');
/** 构建产物中的目标目录。 */
const TARGET_DIR = path.join(PACKAGE_ROOT, 'dist/modules/labels/render/assets');

if (!existsSync(SOURCE_DIR)) {
  throw new Error(`标签字体资产目录缺失：${SOURCE_DIR}（运行 node tools/labels/build-font.mjs）`);
}
mkdirSync(TARGET_DIR, { recursive: true });
cpSync(SOURCE_DIR, TARGET_DIR, { recursive: true, force: true });
const files = readdirSync(TARGET_DIR).sort();
console.log(`[labels-assets] copied ${files.length} files → ${path.relative(PACKAGE_ROOT, TARGET_DIR)}：${files.join(', ')}`);
