#!/usr/bin/env node
/**
 * 常见家庭物品盲评工具：准备盲评包、汇总盲评记录。
 *
 * 职责：
 * - `--prepare`：读取 50 件物品清单与 Clay Library 清单，生成随机化盲评包
 *   （worksheet.csv、key.json、README.md、packet.json）与已有 candidate 的五视图拷贝；
 * - `--summary`：读取已填写完成的 worksheet 与 key，统计可辨认率、失败分类与维度均值，
 *   写出 summary.json/report.md；
 * - `--validate`：只校验清单与盲评包结构，不读写评分结果。
 *
 * 边界：
 * - 不生成、不渲染、不修改模型内容；候选图必须来自官方 golden（sha 与清单一致）或
 *   由评估流程另行放入，工具不伪造图片；
 * - 不猜测评分：worksheet 空行即未完成，`--summary` 在记录不完整时拒绝汇总（退出 1），
 *   不把缺失项当作通过，也不补默认分；
 * - 不访问数据库、网络与模型服务；不写入 golden 与 library 产物。
 *
 * 依赖方向：只依赖 Node 内建模块与仓库内 JSON 数据（物品清单、library/golden 清单）；
 * 不被产品代码导入。状态目录由调用方 `--out` 指定。
 *
 * 关键不变量：
 * - 盲评包内不得出现目标名称、modelId、anchorModelId；这些只写入 key.json（`--key`）；
 * - blindId 由 `sha256(salt + ':' + item.id)` 排序确定性生成，salt 记录在 packet.json，
 *   重新执行同一 salt/清单得到同一包；
 * - candidate 图片必须与 golden manifest 的 sha256/尺寸一致，不一致即失败；
 * - 50 件清单唯一、id 稳定；anchorModelId 必须存在于 library manifest 的 canonical 角色。
 *
 * 用法：
 *   node scripts/clay/blind-eval.mjs --prepare --out <dir> [--salt text]
 *   node scripts/clay/blind-eval.mjs --summary --worksheet <csv> [--key <json>] [--out <dir>]
 *   node scripts/clay/blind-eval.mjs --validate [--out <dir>]
 *   node scripts/clay/blind-eval.mjs --help
 *   退出码：0 成功；1 记录不完整/校验失败；2 用法错误。
 *
 * 权威设计：`docs/progress/model-generator-v2.md` §12.6（盲评方法与评分维度）。
 */

import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_ITEMS = join(REPO_ROOT, 'scripts', 'clay', 'blind-eval-items.json');
const DEFAULT_LIBRARY = join(REPO_ROOT, 'packages', 'clay-library', 'dist', 'library.manifest.json');
const DEFAULT_GOLDEN = join(REPO_ROOT, 'packages', 'clay-library', 'golden');
/** 盲评五视图（与 viewSet/3 的 draft 视图一致；不含 thumb）。 */
const VIEWS = Object.freeze(['hero', 'front', 'right', 'back', 'left']);
/** 盲评记录列；顺序即 CSV 顺序。 */
const WORKSHEET_COLUMNS = Object.freeze([
  'blind_id',
  'candidate_status',
  'images_dir',
  'guess',
  'confidence_1_5',
  'identifiable_yes_no',
  'structure_1_5',
  'proportion_1_5',
  'style_1_5',
  'view_consistency_1_5',
  'usability_1_5',
  'failure_category',
  'notes',
  'evaluator',
  'evaluated_at',
]);
/** 失败分类闭集：辨识/结构/比例/风格/视图。 */
const FAILURE_CATEGORIES = Object.freeze(['辨识', '结构', '比例', '风格', '视图']);
/** 维度评分列。 */
const SCORE_COLUMNS = Object.freeze([
  'structure_1_5',
  'proportion_1_5',
  'style_1_5',
  'view_consistency_1_5',
  'usability_1_5',
]);

/**
 * 规范化 CLI 参数。
 *
 * @param {string[]} argv 命令行参数（不含 node 与脚本路径）。
 * @returns {{mode: 'prepare'|'summary'|'validate'|'help', out: string|null, items: string,
 *   library: string, golden: string, salt: string, worksheet: string|null, key: string|null}}
 *   解析结果；布尔开关以 mode 表达。
 * @throws {Error} 未知参数、缺值或互斥模式同时出现。
 */
function parseArgs(argv) {
  const options = {
    mode: 'help',
    out: null,
    items: DEFAULT_ITEMS,
    library: DEFAULT_LIBRARY,
    golden: DEFAULT_GOLDEN,
    salt: 'guiwei-blind-eval/1',
    worksheet: null,
    key: null,
  };
  const modes = new Set();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const nextValue = () => {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`${arg} 缺少取值`);
      index += 1;
      return value;
    };
    if (arg === '--help' || arg === '-h') options.mode = 'help';
    else if (arg === '--prepare') modes.add('prepare');
    else if (arg === '--summary') modes.add('summary');
    else if (arg === '--validate') modes.add('validate');
    else if (arg === '--out') options.out = resolve(nextValue());
    else if (arg === '--items') options.items = resolve(nextValue());
    else if (arg === '--library') options.library = resolve(nextValue());
    else if (arg === '--golden') options.golden = resolve(nextValue());
    else if (arg === '--salt') options.salt = nextValue();
    else if (arg === '--worksheet') options.worksheet = resolve(nextValue());
    else if (arg === '--key') options.key = resolve(nextValue());
    else throw new Error(`未知参数：${arg}`);
  }
  if (modes.size > 1) throw new Error('--prepare/--summary/--validate 只能选择一个');
  const [mode] = modes;
  if (mode !== undefined) options.mode = mode;
  return options;
}

/** 读取并解析 JSON 文件。 */
function readJson(path) {
  if (!existsSync(path)) throw new Error(`文件不存在：${path}`);
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`JSON 解析失败：${path}（${error instanceof Error ? error.message : String(error)}）`);
  }
}

/** sha256 十六进制。 */
function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * 校验物品清单结构与 50 件约束。
 *
 * @param {unknown} itemsFile 解析后的清单 JSON。
 * @returns {{schemaVersion: number, title: string, targetCount: number, items: Array<object>}}
 *   合法清单。
 * @throws {Error} 数量、id 唯一性或字段缺失/非法。
 */
function validateItems(itemsFile) {
  if (typeof itemsFile !== 'object' || itemsFile === null) throw new Error('物品清单必须是对象');
  const items = itemsFile.items;
  if (!Array.isArray(items)) throw new Error('物品清单缺少 items 数组');
  const targetCount = Number(itemsFile.targetCount ?? 50);
  if (!Number.isInteger(targetCount) || targetCount < 1) throw new Error('targetCount 必须是正整数');
  if (items.length !== targetCount) throw new Error(`物品数量 ${items.length} 与 targetCount ${targetCount} 不一致`);
  const seen = new Set();
  for (const item of items) {
    if (typeof item !== 'object' || item === null) throw new Error('物品条目必须是对象');
    if (typeof item.id !== 'string' || !/^[a-z0-9-]+$/u.test(item.id)) throw new Error(`物品 id 非法：${String(item.id)}`);
    if (seen.has(item.id)) throw new Error(`物品 id 重复：${item.id}`);
    seen.add(item.id);
    if (typeof item.name !== 'string' || item.name.length === 0) throw new Error(`${item.id} 缺少 name`);
    if (typeof item.category !== 'string' || item.category.length === 0) throw new Error(`${item.id} 缺少 category`);
    if (item.anchorModelId !== null && typeof item.anchorModelId !== 'string') {
      throw new Error(`${item.id} 的 anchorModelId 必须是字符串或 null`);
    }
  }
  return { schemaVersion: Number(itemsFile.schemaVersion ?? 1), title: String(itemsFile.title ?? '盲评'), targetCount, items };
}

/**
 * 用 SHA-256 排序生成确定性打乱顺序，避免目标名称与盲评编号相关。
 *
 * @param {Array<object>} items 物品条目。
 * @param {string} salt 打乱盐。
 * @returns {Array<object>} 每项附带 `blindId`（B-01…）与 `orderHash`，按 orderHash 升序。
 */
function blindOrder(items, salt) {
  const ranked = items.map((item) => ({
    item,
    orderHash: sha256(`${salt}:${item.id}`),
  }));
  ranked.sort((left, right) => (left.orderHash < right.orderHash ? -1 : 1));
  return ranked.map((entry, index) => ({
    ...entry.item,
    blindId: `B-${String(index + 1).padStart(2, '0')}`,
    orderHash: entry.orderHash,
  }));
}

/** CSV 字段转义。 */
function csvField(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** 生成 CSV 文本。 */
function toCsv(columns, rows) {
  const lines = [columns.map(csvField).join(',')];
  for (const row of rows) lines.push(columns.map((column) => csvField(row[column])).join(','));
  return `${lines.join('\n')}\n`;
}

/**
 * 解析最小 CSV（支持双引号转义与引号内换行）。
 *
 * @param {string} text CSV 文本。
 * @returns {Array<Array<string>>} 行与字段。
 */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += character;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((entry) => entry.some((value) => value.length > 0));
}

/** 校验 golden 视图文件并拷贝到目标目录；返回视图摘要。 */
function copyGoldenViews(goldenDir, modelEntry, destination) {
  const views = {};
  for (const view of VIEWS) {
    const meta = modelEntry.views?.[view];
    if (meta === undefined) throw new Error(`${modelEntry.modelId} 缺少视图 ${view}`);
    const source = join(goldenDir, modelEntry.modelId, meta.file);
    const buffer = readFileSync(source);
    if (sha256(buffer) !== meta.sha256) throw new Error(`${modelEntry.modelId}/${view} sha256 与 golden manifest 不一致`);
    if (buffer.byteLength !== meta.bytes) throw new Error(`${modelEntry.modelId}/${view} 字节数与 golden manifest 不一致`);
    mkdirSync(destination, { recursive: true });
    const target = join(destination, meta.file);
    copyFileSync(source, target);
    views[view] = {
      file: meta.file,
      sha256: meta.sha256,
      bytes: meta.bytes,
      width: meta.width,
      height: meta.height,
    };
  }
  return views;
}

/** 渲染盲评协议文档。 */
function renderReadme({ title, targetCount, candidates, pending, salt }) {
  return `# ${title}

本盲评包由 \`scripts/clay/blind-eval.mjs --prepare\` 生成，**只包含盲评编号与候选图像，不包含目标名称**。

## 包内文件

| 文件 | 用途 | 评估者可见 |
|---|---|---|
| \`worksheet.csv\` | 逐条评分记录；空行=未评 | 是 |
| \`images/B-xx/\` | 五视图（hero/front/right/back/left，WebP） | 是 |
| \`README.md\` | 本说明 | 是 |
| \`key.json\` | 盲评编号 ↔ 目标物品映射 | **否：评分全部完成后再解盲** |
| \`packet.json\` | 生成参数、候选状态与计数 | 否 |

## 流程

1. 打开 \`worksheet.csv\`，只看 \`images/<blind_id>/\` 的五视图（hero/front/right/back/left），不要打开 \`key.json\`。
2. 在 \`guess\` 写“你认为这是什么物品”（自由文本）；\`confidence_1_5\` 写 1–5 的信心。
3. 对 structure/proportion/style/view_consistency/usability 五个维度各打 1–5 分（5 最好）。
4. 全部条目评分完成后，由**协调者**用 \`key.json\` 解盲，逐条填写 \`identifiable_yes_no\`（yes/no）；
   不能认出目标类型时，\`failure_category\` 填 \`辨识|结构|比例|风格|视图\` 之一。
5. 协调者运行：

   \`\`\`bash
   node scripts/clay/blind-eval.mjs --summary --worksheet <包目录>/worksheet.csv \\
     --key <包目录>/key.json --out <包目录>
   \`\`\`

   工具只在 50 条全部填写后出汇总；缺行、缺分、缺失败分类都会拒绝汇总（退出 1），不补默认值。

## 判定口径

- 通过：\`identifiable_yes_no=yes\` 计 1 条；批次数 ≥40/50（80%）为通过。
- 失败分类：辨识（像别的东西/无法辨认）、结构（缺部件/结构错误）、比例（变形/比例失衡）、
  风格（不像 Clay 风格）、视图（不同视图不一致）；每条失败必须且只能选一类。
- 本工具不生成、不补写、不猜测任何评分；空白记录一律视为未完成。

## 本次包状态

- 目标条目：${targetCount}
- 已有候选：${candidates}
- 待生成候选：${pending}
- 打乱盐：\`${salt}\`（记录在 \`packet.json\`，重跑同一盐得到同一编号）

> 候选仅来自官方 Clay Library golden（canonical 角色）；其余物品需经模型工作流生成后补充
> 到 \`images/<blind_id>/\` 并把 \`candidate_status\` 改为 \`ready\`，否则本包不构成有效盲评。
`;
}

/** `--prepare` 实现。 */
function prepare(options) {
  if (options.out === null) throw new Error('--prepare 需要 --out <目录>');
  const itemsFile = validateItems(readJson(options.items));
  const library = readJson(options.library);
  const goldenManifest = existsSync(join(options.golden, 'manifest.json'))
    ? readJson(join(options.golden, 'manifest.json'))
    : null;
  if (goldenManifest === null) throw new Error(`缺少 golden manifest：${join(options.golden, 'manifest.json')}`);
  const goldenModels = new Map((goldenManifest.models ?? []).map((model) => [model.modelId, model]));
  const libraryModels = new Map((library.models ?? []).map((model) => [model.modelId, model]));
  const ordered = blindOrder(itemsFile.items, options.salt);

  const outDir = options.out;
  mkdirSync(outDir, { recursive: true });
  const keyItems = [];
  const worksheetRows = [];
  let candidates = 0;
  let pending = 0;
  for (const entry of ordered) {
    const imagesDir = join(outDir, 'images', entry.blindId);
    let candidateStatus = 'pending_generation';
    let views = {};
    let anchorModelId = null;
    if (entry.anchorModelId !== null) {
      const libraryModel = libraryModels.get(entry.anchorModelId);
      if (libraryModel === undefined) throw new Error(`${entry.id} 的 anchorModelId 不存在于 library：${entry.anchorModelId}`);
      if (libraryModel.role !== 'canonical') throw new Error(`${entry.anchorModelId} 不是 canonical 角色`);
      const goldenModel = goldenModels.get(entry.anchorModelId);
      if (goldenModel === undefined) throw new Error(`${entry.anchorModelId} 缺少 golden 记录`);
      if (goldenModel.deterministic !== true) throw new Error(`${entry.anchorModelId} golden 未标记 deterministic`);
      if (goldenModel.irHash !== libraryModel.irHash) throw new Error(`${entry.anchorModelId} golden irHash 与 library 不一致`);
      views = copyGoldenViews(options.golden, goldenModel, imagesDir);
      candidateStatus = 'ready';
      anchorModelId = entry.anchorModelId;
      candidates += 1;
    } else {
      pending += 1;
    }
    keyItems.push({
      blindId: entry.blindId,
      itemId: entry.id,
      name: entry.name,
      category: entry.category,
      dimsCm: entry.dimsCm ?? null,
      color: entry.color ?? null,
      anchorModelId,
      candidateStatus,
      views,
    });
    worksheetRows.push({
      blind_id: entry.blindId,
      candidate_status: candidateStatus,
      images_dir: candidateStatus === 'ready' ? `images/${entry.blindId}` : '',
      guess: '',
      confidence_1_5: '',
      identifiable_yes_no: '',
      structure_1_5: '',
      proportion_1_5: '',
      style_1_5: '',
      view_consistency_1_5: '',
      usability_1_5: '',
      failure_category: '',
      notes: '',
      evaluator: '',
      evaluated_at: '',
    });
  }

  writeFileSync(
    join(outDir, 'key.json'),
    `${JSON.stringify({ schemaVersion: 1, salt: options.salt, generatedAt: new Date().toISOString(), items: keyItems }, null, 2)}\n`,
  );
  writeFileSync(join(outDir, 'worksheet.csv'), toCsv(WORKSHEET_COLUMNS, worksheetRows));
  writeFileSync(
    join(outDir, 'packet.json'),
    `${JSON.stringify(
      {
        schemaVersion: 1,
        title: itemsFile.title,
        targetCount: itemsFile.targetCount,
        salt: options.salt,
        generatedAt: new Date().toISOString(),
        candidates,
        pending,
        views: VIEWS,
        goldenManifestHash: goldenManifest.goldenManifestHash ?? null,
        libraryVersion: library.libraryVersion ?? null,
        readiness: pending === 0 ? 'ready' : 'pending_generation',
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(
    join(outDir, 'README.md'),
    renderReadme({ title: itemsFile.title, targetCount: itemsFile.targetCount, candidates, pending, salt: options.salt }),
  );
  console.log(`[blind-eval] 盲评包已生成：${outDir}`);
  console.log(`[blind-eval] 条目=${itemsFile.targetCount} 已有候选=${candidates} 待生成=${pending}`);
  console.log('[blind-eval] 未生成/未评分，状态=待评估者执行；--summary 在记录不完整时拒绝汇总');
  return 0;
}

/** 读取并校验 key.json。 */
function loadKey(path) {
  const key = readJson(path);
  if (!Array.isArray(key.items) || key.items.length === 0) throw new Error('key.json 缺少 items');
  const map = new Map();
  for (const item of key.items) {
    if (typeof item.blindId !== 'string' || typeof item.name !== 'string') throw new Error('key.json 条目字段非法');
    map.set(item.blindId, item);
  }
  return { salt: key.salt ?? null, map, items: key.items };
}

/** `--summary` 实现。 */
function summary(options) {
  if (options.worksheet === null) throw new Error('--summary 需要 --worksheet <csv>');
  const keyPath = options.key ?? (options.out === null ? null : join(options.out, 'key.json'));
  if (keyPath === null) throw new Error('--summary 需要 --key <json> 或 --out <包目录>');
  const key = loadKey(keyPath);
  const rows = parseCsv(readFileSync(options.worksheet, 'utf8'));
  if (rows.length < 2) throw new Error('worksheet 为空');
  const header = rows[0];
  const required = ['blind_id', 'candidate_status', 'identifiable_yes_no', ...SCORE_COLUMNS];
  for (const column of required) {
    if (!header.includes(column)) throw new Error(`worksheet 缺少列 ${column}`);
  }
  const records = rows.slice(1).map((row) => Object.fromEntries(header.map((column, position) => [column, row[position] ?? ''])));
  const problems = [];
  const seen = new Set();
  for (const record of records) {
    seen.add(record.blind_id);
    if (!key.map.has(record.blind_id)) problems.push(`${record.blind_id}: 不在 key.json`);
    if (record.candidate_status !== 'ready') problems.push(`${record.blind_id}: 候选未就绪（${record.candidate_status || '空'}）`);
    if (record.guess.trim().length === 0) problems.push(`${record.blind_id}: 缺少 guess`);
    if (record.confidence_1_5.trim().length === 0) problems.push(`${record.blind_id}: 缺少 confidence`);
    if (!['yes', 'no'].includes(record.identifiable_yes_no)) problems.push(`${record.blind_id}: identifiable_yes_no 必须是 yes/no`);
    for (const column of SCORE_COLUMNS) {
      if (!/^[1-5]$/u.test(record[column])) problems.push(`${record.blind_id}: ${column} 必须是 1–5`);
    }
    if (record.identifiable_yes_no === 'no' && !FAILURE_CATEGORIES.includes(record.failure_category)) {
      problems.push(`${record.blind_id}: 失败条目需要 failure_category（${FAILURE_CATEGORIES.join('/')}）`);
    }
    if (record.identifiable_yes_no === 'yes' && record.failure_category.length > 0) {
      problems.push(`${record.blind_id}: 可辨认条目不应填 failure_category`);
    }
  }
  for (const blindId of key.map.keys()) {
    if (!seen.has(blindId)) problems.push(`${blindId}: key 中的条目未出现在 worksheet`);
  }
  if (records.length !== key.items.length) problems.push(`worksheet 条目 ${records.length} 与 key 条目 ${key.items.length} 不一致`);
  if (problems.length > 0) {
    console.log('[blind-eval] 记录未完成/不合法，拒绝汇总：');
    for (const problem of problems.slice(0, 20)) console.log(`  - ${problem}`);
    if (problems.length > 20) console.log(`  … 其余 ${problems.length - 20} 条`);
    return 1;
  }

  const pass = records.filter((record) => record.identifiable_yes_no === 'yes').length;
  const total = records.length;
  const rate = total === 0 ? 0 : Math.round((pass / total) * 1000) / 10;
  const failureByCategory = Object.fromEntries(FAILURE_CATEGORIES.map((category) => [category, 0]));
  for (const record of records) {
    if (record.identifiable_yes_no === 'no') failureByCategory[record.failure_category] += 1;
  }
  const averages = {};
  for (const column of SCORE_COLUMNS) {
    const sum = records.reduce((accumulator, record) => accumulator + Number(record[column] || 0), 0);
    averages[column] = Math.round((sum / total) * 100) / 100;
  }
  const result = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    worksheet: options.worksheet,
    keyPath,
    total,
    recognizable: pass,
    notRecognizable: total - pass,
    ratePercent: rate,
    pass: pass >= Math.ceil(total * 0.8),
    threshold: `${Math.ceil(total * 0.8)}/${total}`,
    failureByCategory,
    dimensionAverages: averages,
    records: records.map((record) => ({
      blindId: record.blind_id,
      guess: record.guess,
      confidence: Number(record.confidence_1_5),
      identifiable: record.identifiable_yes_no === 'yes',
      failureCategory: record.failure_category || null,
      scores: Object.fromEntries(SCORE_COLUMNS.map((column) => [column, Number(record[column])])),
      evaluator: record.evaluator || null,
      evaluatedAt: record.evaluated_at || null,
    })),
    key: [...key.map.values()].map((entry) => ({
      blindId: entry.blindId,
      itemId: entry.itemId,
      name: entry.name,
      category: entry.category,
      anchorModelId: entry.anchorModelId,
    })),
  };
  if (options.out !== null) {
    mkdirSync(options.out, { recursive: true });
    writeFileSync(join(options.out, 'summary.json'), `${JSON.stringify(result, null, 2)}\n`);
    const lines = [
      '# 盲评汇总',
      '',
      `- 条目：${total}`,
      `- 可辨认：${pass}/${total}（${rate}%）`,
      `- 通过门槛：${result.threshold}（80%）→ ${result.pass ? '通过' : '未通过'}`,
      `- 失败分类：${FAILURE_CATEGORIES.map((category) => `${category}=${failureByCategory[category]}`).join('，')}`,
      `- 维度均值：${SCORE_COLUMNS.map((column) => `${column}=${averages[column]}`).join('，')}`,
      '',
      '| 盲评编号 | 目标 | 猜测 | 可辨认 | 失败分类 |',
      '|---|---|---|---|---|',
      ...result.records.map((record) => {
        const target = result.key.find((entry) => entry.blindId === record.blindId);
        return `| ${record.blindId} | ${target?.name ?? '?'} | ${record.guess} | ${record.identifiable ? '是' : '否'} | ${record.failureCategory ?? '-'} |`;
      }),
      '',
    ];
    writeFileSync(join(options.out, 'report.md'), `${lines.join('\n')}\n`);
    console.log(`[blind-eval] 汇总已写入 ${options.out}/summary.json 与 report.md`);
  }
  console.log(
    `[blind-eval] 可辨认 ${pass}/${total}（${rate}%）；门槛 ${result.threshold}；${result.pass ? '通过' : '未通过'}；失败分类 ${FAILURE_CATEGORIES.map((category) => `${category}=${failureByCategory[category]}`).join(' ')}`,
  );
  return 0;
}

/** `--validate` 实现。 */
function validate(options) {
  const itemsFile = validateItems(readJson(options.items));
  const library = readJson(options.library);
  const libraryIds = new Set((library.models ?? []).map((model) => model.modelId));
  for (const item of itemsFile.items) {
    if (item.anchorModelId !== null && !libraryIds.has(item.anchorModelId)) {
      throw new Error(`${item.id} 的 anchorModelId 不在 library：${item.anchorModelId}`);
    }
  }
  if (options.out !== null) {
    const key = loadKey(join(options.out, 'key.json'));
    if (key.items.length !== itemsFile.items.length) throw new Error('key.json 条目数与物品清单不一致');
  }
  console.log(`[blind-eval] 清单校验通过：${itemsFile.items.length} 件，${itemsFile.items.filter((item) => item.anchorModelId !== null).length} 件有 canonical 锚点`);
  return 0;
}

/** 入口。 */
function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`[blind-eval] ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  if (options.mode === 'help') {
    console.log(
      [
        '用法：',
        '  node scripts/clay/blind-eval.mjs --prepare --out <dir> [--salt text]',
        '  node scripts/clay/blind-eval.mjs --summary --worksheet <csv> [--key <json>] [--out <dir>]',
        '  node scripts/clay/blind-eval.mjs --validate [--out <dir>]',
        '',
        '--prepare 只生成空记录与候选图，不写任何评分；--summary 在记录不完整时退出 1。',
        '退出码：0 成功；1 记录不完整/校验失败；2 用法错误。',
      ].join('\n'),
    );
    return 0;
  }
  try {
    if (options.mode === 'prepare') return prepare(options);
    if (options.mode === 'summary') return summary(options);
    return validate(options);
  } catch (error) {
    console.error(`[blind-eval] ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

process.exit(main());
