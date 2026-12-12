/**
 * 五工具契约、作者/评价 Prompt 与形态提示测试。
 *
 * 覆盖：唯一 5 个工具名；旧 8 工具/registry 路径 0；Prompt 不含旧 cue/模板/baseline/元数据字段；
 * 六阶段顺序与预算常量；Profile 工具白名单与版本；形态判读、特征问句、描述截断、
 * 九维评价权重/阈值/决定与 Prompt 版本。
 */
import { describe, expect, it } from 'vitest';

import { serializeCallVersion } from '@guiwei/harness';

import { CLAY_AUTHOR_OUTPUT_SCHEMA_VERSION } from '../author-model-port.js';
import {
  CLAY_AUTHOR_DESCRIPTION_LIMIT,
  CLAY_AUTHOR_FEATURE_HINT_LIMIT,
  CLAY_AUTHOR_GENERATION_PARAMS,
  CLAY_AUTHOR_PROFILE,
  CLAY_AUTHOR_PROFILE_ID,
  CLAY_AUTHOR_PROFILE_VERSION,
  CLAY_AUTHOR_PROMPT_VERSION,
  CLAY_AUTHOR_SYSTEM_PROMPT,
  CLAY_AUTHOR_USER_PROMPT_TEMPLATE,
  CLAY_EVALUATION_APPROVE_THRESHOLD,
  CLAY_EVALUATION_DIMENSIONS,
  CLAY_EVALUATION_HARD_DIMENSIONS,
  CLAY_EVALUATION_GENERATION_PARAMS,
  CLAY_EVALUATION_OUTPUT_SCHEMA_VERSION,
  CLAY_EVALUATION_PROMPT_VERSION,
  CLAY_EVALUATION_RUBRIC_VERSION,
  CLAY_EVALUATION_SYSTEM_PROMPT,
  buildClayAuthorFeatureHints,
  buildClayAuthorUserPrompt,
  buildClayEvaluationBlindUserPrompt,
  buildClayEvaluationTargetSystemPrompt,
  computeEvaluationScore,
  describeClayAuthorOrientation,
  resolveEvaluationDecision,
  type ClayAuthorOrientationCode,
} from './profile.js';
import type {
  ClayEvaluationDimensionKey,
  ClayEvaluationWrong,
} from './ports.js';
import { CLAY_EVALUATION_WEIGHTS } from './ports.js';
import { CLAY_AUTHOR_TOOL_NAMES, CLAY_TOOL_METADATA } from './tool-schemas.js';
import { CLAY_AUTHORING_STAGES, CLAY_RUN_BUDGET } from './run-types.js';

/** 旧 Prompt 字段（必须 0 命中）。 */
const OLD_PROMPT_FIELDS = [
  '@clay-meta',
  'baselineSource',
  'baselineOnly',
  'few-shot',
  'FEW_SHOT',
  '查看五视图',
  '3–8 部件',
  'clay.getKitDocs',
  'clay.getReference',
  'clay.validateRecipe',
  'clay.createDraft',
  'clay.reviseDraft',
  'clay.compareStyle',
  'clay.compileRecipe',
  'clay.renderRecipe',
];

/** 作者 user prompt 输入。 */
function authorPromptInput(overrides: Partial<Parameters<typeof buildClayAuthorUserPrompt>[0]> = {}) {
  return {
    entryId: 'model-1',
    request: {
      name: '抽纸盒',
      category: 'paper',
      description: '带抽取口的方形盒',
      referenceFileIds: ['file-1', 'file-2'],
    },
    color: '#d8c7b2',
    dimsCm: [20, 10, 12] as const,
    constraints: '加高 10%',
    ...overrides,
  };
}

describe('四工具契约', () => {
  it('作者只允许 4 个工具，clay.render 不声明给模型', () => {
    expect(CLAY_AUTHOR_TOOL_NAMES).toEqual([
      'clay.docs.read',
      'clay.source.read',
      'clay.compile',
      'clay.source.submit',
    ]);
    expect(CLAY_AUTHOR_PROFILE.tools).toEqual(CLAY_AUTHOR_TOOL_NAMES);
    expect(CLAY_AUTHOR_TOOL_NAMES).not.toContain('clay.render');
    expect(CLAY_TOOL_METADATA['clay.render']).toBeDefined();
    for (const name of [
      'clay.getKitDocs',
      'clay.getReference',
      'clay.validateRecipe',
      'clay.compileRecipe',
      'clay.renderRecipe',
      'clay.compareStyle',
      'clay.createDraft',
      'clay.reviseDraft',
    ]) {
      expect(CLAY_AUTHOR_TOOL_NAMES).not.toContain(name);
    }
  });

  it('工具元数据有稳定 schema/sideEffect/timeout', () => {
    for (const name of CLAY_AUTHOR_TOOL_NAMES) {
      const metadata = CLAY_TOOL_METADATA[name];
      expect(metadata.name).toBe(name);
      expect(metadata.inputSchema['type']).toBe('object');
      expect(metadata.outputSchema['type']).toBe('object');
      expect(metadata.timeoutMs).toBeGreaterThan(0);
      expect(['read', 'compute', 'draft_write']).toContain(metadata.sideEffect);
    }
  });

  it('Profile 版本/预算与六阶段固定', () => {
    expect(CLAY_AUTHOR_PROFILE.id).toBe(CLAY_AUTHOR_PROFILE_ID);
    expect(CLAY_AUTHOR_PROFILE.version).toBe(CLAY_AUTHOR_PROFILE_VERSION);
    expect(CLAY_AUTHOR_PROFILE.capability).toBe('model.author');
    expect(CLAY_AUTHOR_PROFILE.budget.maxModelCalls).toBe(1_000);
    expect(CLAY_AUTHOR_PROFILE.budget.maxDurationMs).toBe(1_800_000);
    expect(CLAY_AUTHOR_PROFILE.budget.maxToolCalls).toBe(5_000);
    expect(CLAY_AUTHOR_PROFILE.budget.maxOutputRepairAttempts).toBe(10);
    expect(CLAY_AUTHOR_PROFILE.budget.maxRevisions).toBe(4);
    expect(CLAY_RUN_BUDGET.maxRepairRounds).toBe(4);
    expect(CLAY_AUTHORING_STAGES).toEqual([
      'authoring',
      'validating',
      'compiling',
      'rendering',
      'reviewing',
      'drafting',
    ]);
    expect(CLAY_AUTHOR_PROFILE.requiresNativeToolUpdate).toBe(false);
  });

  it('Prompt/规则版本与输出 schema 版本固定', () => {
    expect(CLAY_AUTHOR_PROFILE_VERSION).toBe('6');
    expect(CLAY_AUTHOR_PROMPT_VERSION).toBe('clay-author/18');
    expect(CLAY_EVALUATION_PROMPT_VERSION).toBe('clay-evaluate/9');
    expect(CLAY_EVALUATION_RUBRIC_VERSION).toBe('clay-rubric/6');
    expect(CLAY_EVALUATION_OUTPUT_SCHEMA_VERSION).toBe('clay-evaluation-output/4');
  });

  it('作者与评价版本可原样进入 Harness 调用版本（版本段允许 /）', () => {
    const author = serializeCallVersion({
      provider: 'deepseek',
      model: 'deepseek-chat',
      promptVersion: CLAY_AUTHOR_PROMPT_VERSION,
      outputSchemaVersion: CLAY_AUTHOR_OUTPUT_SCHEMA_VERSION,
      generationParams: { temperature: 0.2, maxOutputTokens: 32_768 },
    });
    expect(author).toBe(
      'cv1:deepseek/deepseek-chat#p=clay-author/18#s=clay-author-tools/1#g=m=32768,t=0.2',
    );

    const evaluation = serializeCallVersion({
      provider: 'deepseek',
      model: 'deepseek-chat',
      promptVersion: CLAY_EVALUATION_PROMPT_VERSION,
      outputSchemaVersion: CLAY_EVALUATION_OUTPUT_SCHEMA_VERSION,
      generationParams: { temperature: 0, maxOutputTokens: 2_048 },
    });
    expect(evaluation).toBe(
      'cv1:deepseek/deepseek-chat#p=clay-evaluate/9#s=clay-evaluation-output/4#g=m=2048,t=0',
    );
  });

  it('作者全流程 max，评价 high 思考', () => {
    expect(CLAY_AUTHOR_GENERATION_PARAMS.planReasoningEffort).toBe('max');
    expect(CLAY_AUTHOR_GENERATION_PARAMS.toolReasoningEffort).toBe('max');
    expect(CLAY_AUTHOR_GENERATION_PARAMS.thinkingEnabled).toBe(true);
    // 温度/topP 语义不变；思考模式下 Provider 会忽略温度，调用版本仍记录配置意图。
    expect(CLAY_AUTHOR_GENERATION_PARAMS.temperature).toBe(0.2);
    expect(CLAY_AUTHOR_GENERATION_PARAMS.topP).toBe(0.95);
    // 思考与正文共享 max_tokens：作者默认 256K，单次超时覆盖 256K 的合法完成时间。
    expect(CLAY_AUTHOR_GENERATION_PARAMS.maxOutputTokens).toBe(384_000);
    expect(CLAY_AUTHOR_GENERATION_PARAMS.timeoutMs).toBe(600_000);
    expect(CLAY_RUN_BUDGET.modelTimeoutMs).toBe(600_000);
    expect(CLAY_RUN_BUDGET.maxDurationMs).toBe(1_800_000);
    expect(CLAY_EVALUATION_GENERATION_PARAMS.reasoningEffort).toBe('high');
    expect(CLAY_EVALUATION_GENERATION_PARAMS.thinkingEnabled).toBe(true);
    // 评价启用 high 思考；输出预算必须容纳完整 JSON 与共享预算的推理。
    expect(CLAY_EVALUATION_GENERATION_PARAMS.maxOutputTokens).toBe(384_000);
    expect(CLAY_EVALUATION_GENERATION_PARAMS.timeoutMs).toBe(300_000);
    expect(CLAY_EVALUATION_GENERATION_PARAMS.temperature).toBe(0);
    expect(CLAY_EVALUATION_GENERATION_PARAMS.topP).toBe(1);
    // 评价阈值/硬维度不随输出预算变化。
    expect(CLAY_EVALUATION_APPROVE_THRESHOLD).toBe(0.75);
    expect(CLAY_EVALUATION_HARD_DIMENSIONS).toEqual([
      'signature',
      'coreParams',
      'structure',
      'requirements',
    ]);
  });
});

describe('Prompt 去旧入口', () => {
  it('作者 Prompt v17 使用新版章节与四工具白名单', () => {
    for (const marker of [
      '## 1. Success Criteria & Priority',
      '## 2. Reason Through the Real Object Before Coding',
      '## 3. Structural & Proportional Guardrails',
      '## 4. Clay Language, Tools & Execution Efficiency',
      '## 5. Using Evaluator Feedback for Revisions',
      '## 6. Output Discipline',
    ]) {
      expect(CLAY_AUTHOR_SYSTEM_PROMPT).toContain(marker);
    }
    expect(CLAY_AUTHOR_PROFILE.tools).toEqual(CLAY_AUTHOR_TOOL_NAMES);
    expect(CLAY_AUTHOR_TOOL_NAMES).toEqual([
      'clay.docs.read',
      'clay.source.read',
      'clay.compile',
      'clay.source.submit',
    ]);
    expect(CLAY_AUTHOR_SYSTEM_PROMPT).toContain('clay.render');
    expect(CLAY_AUTHOR_PROFILE.tools).not.toContain('clay.render');
    expect(CLAY_AUTHOR_SYSTEM_PROMPT.length).toBeGreaterThan(10_000);
  });

  it('作者 Prompt 保留真实结构、核心参数与反盒子化规则', () => {
    for (const marker of [
      'Real Part Decomposition & Full Primitive Selection',
      'Decompose only parts that actually exist',
      'Per-Part Core Parameters & Independent Proportions',
      'the bounding envelope is the **outcome** of accurate geometry',
      'Picking the wrong primitive is worse than a dimensional error',
      'No Boxification or Stickers',
      'True Openings & Continuity',
      'Parameterized Coordinates & Physical Attachment',
      'Pose is identity',
      'Flat-lying objects** must lie in the XZ plane',
      'thin thickness along the Y axis',
      'a flat object rendered as a vertical arch/plate is a different object',
      'After compiling, inspect geometry metrics first',
      'grounded=true',
      'Coordinate convention',
      '[sizeX, sizeY, sizeZ]',
      'X = left-right length, Y = up-down height, Z = front-back depth',
    ]) {
      expect(CLAY_AUTHOR_SYSTEM_PROMPT).toContain(marker);
    }
    expect(CLAY_AUTHOR_USER_PROMPT_TEMPLATE).toContain('【先拆真实结构】');
    expect(CLAY_AUTHOR_USER_PROMPT_TEMPLATE).toContain('不存在的不列、不补');
  });

  it('作者 Prompt 含四级 severity 处理与收敛纪律', () => {
    for (const marker of [
      'critical` first',
      'major` second',
      'moderate` third',
      'minor` last',
      'minimize tool round-trips',
      'converge promptly through targeted fixes',
      'stop iterating and submit your current best version',
      'DONE ok=<true|false>',
    ]) {
      expect(CLAY_AUTHOR_SYSTEM_PROMPT).toContain(marker);
    }
  });

  it('作者 Prompt 的 import/硬上限与 compile 参数保持不变', () => {
    for (const name of ['Box', 'Cyl', 'Sphere', 'Lathe', 'Torus', 'Circle', 'Plate', 'Wedge', 'Capsule', 'Tube', 'Cable', 'Strap', 'Frame', 'Coil', 'Group', 'shade', 'palette', 'RecipeProps']) {
      expect(CLAY_AUTHOR_SYSTEM_PROMPT).toContain(name);
    }
    expect(CLAY_AUTHOR_SYSTEM_PROMPT).toContain('@guiwei/clay-kit');
    expect(CLAY_AUTHOR_SYSTEM_PROMPT).toContain('source ≤ 48KB');
    expect(CLAY_AUTHOR_SYSTEM_PROMPT).toContain('parts ≤ 48');
    expect(CLAY_AUTHOR_SYSTEM_PROMPT).toContain('nodes ≤ 160');
    expect(CLAY_AUTHOR_SYSTEM_PROMPT).toContain('triangles ≤ 80k');
    expect(CLAY_AUTHOR_SYSTEM_PROMPT).toContain('size:[w,h,d]');
    expect(CLAY_AUTHOR_SYSTEM_PROMPT).toContain('color:"<target primary color>"');
  });

  it('作者 Prompt 不包含旧 cue/baseline/registry 字段', () => {
    for (const field of OLD_PROMPT_FIELDS) {
      expect(CLAY_AUTHOR_SYSTEM_PROMPT.toLowerCase()).not.toContain(field.toLowerCase());
    }
  });

  it('user prompt 只注入目标规格与真实结构/优先级', () => {
    const prompt = buildClayAuthorUserPrompt(authorPromptInput());
    expect(prompt).toContain('抽纸盒');
    expect(prompt).toContain('加高 10%');
    expect(prompt).toContain('2 张');
    expect(prompt).toContain('形态参考');
    expect(prompt).toContain('不是形状模板');
    expect(prompt).toContain('[20,10,12]');
    expect(prompt).toContain('物品主色：#d8c7b2');
    expect(prompt).toContain('建议检查的识别特征');
    expect(prompt).toContain('【先拆真实结构】');
    expect(prompt).toContain('【判断后直接建模】');
    expect(prompt).toContain('真实部分 → 组件');
    expect(prompt).not.toContain('{{');
  });

  it('user 模板按 brief 顺序组织字段，占位符与填充函数一致', () => {
    const template = CLAY_AUTHOR_USER_PROMPT_TEMPLATE;
    const keys = [...new Set([...template.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]))].sort();
    expect(keys).toEqual([
      'category', 'color', 'constraints', 'd', 'description', 'entryId',
      'featureHints', 'h', 'name', 'orientation', 'referenceCount', 'w',
    ]);
    const order = ['【目标】', '【先拆真实结构】', '【先做判断】', '【判断后直接建模】'];
    const indexes = order.map((label) => template.indexOf(label));
    expect(indexes.every((index) => index >= 0)).toBe(true);
    expect(indexes).toEqual([...indexes].sort((left, right) => left - right));
    expect(template).toContain('不存在的不列、不补');
    expect(template).toContain('真实部分 → 组件');
    expect(template).toContain('200px 下能认出');
    expect(template).toContain('目标尺寸是最大外廓，不是要填满的实体');
    expect(template).toContain('把“真实部分 → 组件”映射、核心参数与最像邻居作为计划的一部分');
    expect(template.length).toBeGreaterThan(400);
    expect(template.length).toBeLessThan(1_200);
  });

  it('描述上限 8000 且按完整句边界截断，保留特征词', () => {
    const description = `${'甲'.repeat(CLAY_AUTHOR_DESCRIPTION_LIMIT - 100)}。${'乙'.repeat(50)}带盖双提手。${'丙'.repeat(100)}`;
    const prompt = buildClayAuthorUserPrompt(
      authorPromptInput({ request: { name: '收纳盒', category: 'paper', description, referenceFileIds: [] } }),
    );
    const descriptionLine = prompt.split('\n').find((line) => line.startsWith('用户显式描述')) ?? '';
    expect(descriptionLine).toContain('带盖双提手');
    expect(descriptionLine.endsWith('…')).toBe(true);
    expect(descriptionLine.length).toBeLessThanOrEqual(CLAY_AUTHOR_DESCRIPTION_LIMIT + 20);
  });

  it('描述不足 8000 时原样保留；空名称/描述/约束有兜底', () => {
    const full = '方形盒，带抽取口。';
    const prompt = buildClayAuthorUserPrompt(
      authorPromptInput({
        request: { name: '', category: '', description: full, referenceFileIds: [] },
        constraints: '   ',
      }),
    );
    expect(prompt).toContain(full);
    expect(prompt).toContain('（未提供）');
    expect(prompt).toContain('参考照片：0 张');
  });

  it("字段替换安全：名称/约束中的 $&、$' 原样保留", () => {
    const prompt = buildClayAuthorUserPrompt(
      authorPromptInput({
        request: { name: "A$&B$'C", category: 'paper', description: '', referenceFileIds: [] },
        constraints: "X$&Y$'Z",
      }),
    );
    expect(prompt).toContain("A$&B$'C");
    expect(prompt).toContain("X$&Y$'Z");
  });
});

describe('形态判读与特征问句', () => {
  const cases: readonly (readonly [string, readonly [number, number, number], ClayAuthorOrientationCode])[] = [
    ['平放薄件', [24, 2, 32], 'flat_thin'],
    ['扁平件', [26, 8, 14], 'flat_plate'],
    ['直立回转件', [9, 10, 9], 'upright_round'],
    ['直立方体件', [20, 12, 14], 'upright_box'],
    ['长杆/手持件', [4, 18, 4], 'long_shaft'],
    ['软体/叠放件', [30, 8, 24], 'soft_stack'],
    ['块状件', [10, 5, 9], 'block'],
  ];

  it.each(cases)('%s 由三轴比例确定性判定', (label, dims, code) => {
    const orientation = describeClayAuthorOrientation(dims);
    expect(orientation.code).toBe(code);
    expect(orientation.label).toBe(label);
    expect(orientation.guidance.length).toBeGreaterThan(10);
  });

  it('判读只作外观参考；upright_box 把 Box 写成候选而非主体指令', () => {
    const orientation = describeClayAuthorOrientation([20, 14, 14]);
    expect(orientation.code).toBe('upright_box');
    expect(orientation.guidance).toContain('Box 是候选');
    expect(orientation.guidance).toContain('值得先比较 Cyl(segments=4, radiusTop)/Wedge');
    expect(orientation.guidance).toContain('盖缝、正面分区与底部支撑');
    expect(orientation.guidance).not.toContain('Box 主体');
    expect(orientation.guidance).not.toMatch(/必须|禁止/);

    const prompt = buildClayAuthorUserPrompt(authorPromptInput({ dimsCm: [20, 14, 14] }));
    expect(prompt).toContain('构图参考，不是形状模板');
    expect(prompt).toContain('Box 是候选');
    expect(prompt).not.toContain('Box 主体加侧面配件');
  });

  it('细长容器不误判为长杆，非法尺寸回退块状件', () => {
    expect(describeClayAuthorOrientation([8, 24, 8]).code).toBe('upright_round');
    expect(describeClayAuthorOrientation([0, 20, 20]).code).toBe('block');
    expect(describeClayAuthorOrientation([Number.NaN, 20, 20]).code).toBe('block');
    expect(describeClayAuthorOrientation([-1, 20, 20]).code).toBe('block');
  });

  it('特征问句按形态 + 名称关键词生成，≤6 条且不含几何参数', () => {
    const hints = buildClayAuthorFeatureHints('upright_round', '保温杯');
    expect(hints.length).toBeGreaterThan(0);
    expect(hints.length).toBeLessThanOrEqual(CLAY_AUTHOR_FEATURE_HINT_LIMIT);
    expect(hints.some((hint) => hint.includes('盖缝'))).toBe(true);
    for (const hint of hints) {
      expect(hint.endsWith('？')).toBe(true);
      expect(hint).not.toMatch(/\d+(?:\.\d+)?\s*(?:cm|%|倍)/);
    }
  });

  it('平放件提示分层与内页，未知名称仍有基础问句', () => {
    const folderHints = buildClayAuthorFeatureHints('flat_thin', '文件夹');
    expect(folderHints.some((hint) => hint.includes('内页') || hint.includes('夹层'))).toBe(true);
    const unknownHints = buildClayAuthorFeatureHints('block', '某种未知物品');
    expect(unknownHints).toHaveLength(4);
  });

  it('多关键词组合去重并截断到上限', () => {
    const hints = buildClayAuthorFeatureHints('upright_box', '带盖书本收纳盒工具');
    expect(hints).toHaveLength(CLAY_AUTHOR_FEATURE_HINT_LIMIT);
    expect(new Set(hints).size).toBe(hints.length);
  });
});

/** 可变九维结构（测试内逐维替换；对外仍按只读详情消费）。 */
type MutableDetails = Record<
  ClayEvaluationDimensionKey,
  { correct: string[]; wrong: ClayEvaluationWrong[] }
>;

/** 九维无错误详情（correct 至少一条便于断言）。 */
function emptyDetails(): MutableDetails {
  return {
    signature: { correct: ['签名特征'], wrong: [] },
    coreParams: { correct: ['核心参数'], wrong: [] },
    structure: { correct: ['结构'], wrong: [] },
    pose: { correct: ['姿态'], wrong: [] },
    proportion: { correct: ['比例'], wrong: [] },
    viewConsistency: { correct: ['视图一致'], wrong: [] },
    style: { correct: ['风格'], wrong: [] },
    readability: { correct: ['可读'], wrong: [] },
    requirements: { correct: ['要求'], wrong: [] },
  };
}

describe('九维评价规则', () => {
  it('九维键、权重与阈值固定', () => {
    expect(CLAY_EVALUATION_DIMENSIONS).toEqual([
      'signature',
      'coreParams',
      'structure',
      'pose',
      'proportion',
      'viewConsistency',
      'style',
      'readability',
      'requirements',
    ]);
    expect(CLAY_EVALUATION_WEIGHTS).toEqual({
      signature: 0.2,
      coreParams: 0.15,
      structure: 0.15,
      pose: 0.1,
      proportion: 0.1,
      viewConsistency: 0.08,
      style: 0.06,
      readability: 0.08,
      requirements: 0.08,
    });
    expect(computeEvaluationScore(emptyDetails())).toBe(1);
    expect(resolveEvaluationDecision(emptyDetails())).toBe('approved');
  });

  it('每维惩罚 = min(1, 0.5*major + 0.1*minor)，总分保留两位', () => {
    const details = emptyDetails();
    details.signature = {
      correct: [],
      wrong: [{ severity: 'major' as const, conclusion: '签名缺失', evidence: ['hero：轮廓'] }],
    };
    details.coreParams = {
      correct: [],
      wrong: [
        { severity: 'minor' as const, conclusion: '线径略细', evidence: ['front：线身'] },
        { severity: 'minor' as const, conclusion: '圆角略大', evidence: ['front：边缘'] },
      ],
    };
    details.style = {
      correct: [],
      wrong: [{ severity: 'major' as const, conclusion: '明度层次不足', evidence: ['hero：两档明度'] }],
    };
    details.pose = {
      correct: [],
      wrong: [{ severity: 'minor' as const, conclusion: '朝向偏转', evidence: ['right：正面'] }],
    };
    // 0.2×0.5 + 0.15×0.2 + 0.06×0.5 + 0.1×0.1 = 0.17 → 0.83。
    expect(computeEvaluationScore(details)).toBe(0.83);
  });

  it('critical 一票否决，评分不能抵消', () => {
    const details = emptyDetails();
    details.signature = {
      correct: [],
      wrong: [
        {
          severity: 'critical' as const,
          kind: 'target_identity_lost',
          conclusion: '认不出目标',
          evidence: ['hero：整体轮廓'],
        },
      ],
    };
    expect(resolveEvaluationDecision(details)).toBe('rejected');
  });

  it('硬维度 major → changes_requested；软维度 major 只影响分数', () => {
    const hard = emptyDetails();
    hard.coreParams = {
      correct: [],
      wrong: [{ severity: 'major' as const, conclusion: '核心参数错误', evidence: ['front：主体'] }],
    };
    expect(resolveEvaluationDecision(hard)).toBe('changes_requested');
    expect(computeEvaluationScore(hard)).toBe(0.93);

    const soft = emptyDetails();
    soft.style = {
      correct: [],
      wrong: [{ severity: 'major' as const, conclusion: '明度层次不足', evidence: ['hero：两档明度'] }],
    };
    expect(resolveEvaluationDecision(soft)).toBe('approved');
    expect(computeEvaluationScore(soft)).toBe(0.97);
  });

  it('无硬维度 major：0.79 达到 0.75 通过；低于 0.75 不通过', () => {
    const details = emptyDetails();
    for (const key of ['pose', 'proportion', 'viewConsistency', 'style', 'readability'] as const) {
      details[key] = {
        correct: [],
        wrong: [{ severity: 'major' as const, conclusion: `${key} 明显错误`, evidence: ['front：部位'] }],
      };
    }
    // 软维度全 major：0.21 扣分 → 0.79，达到 0.75。
    expect(computeEvaluationScore(details)).toBe(0.79);
    expect(resolveEvaluationDecision(details)).toBe('approved');
    details.signature = {
      correct: [],
      wrong: [1, 2, 3].map((index) => ({
        severity: 'minor' as const,
        conclusion: `签名细节 ${index}`,
        evidence: ['front：细节'],
      })),
    };
    // 再加 3 个 signature minor：0.79 - 0.06 = 0.73，低于 0.75。
    expect(computeEvaluationScore(details)).toBe(0.73);
    expect(resolveEvaluationDecision(details)).toBe('changes_requested');
  });

  it('评价 Prompt v8 输出九维 context/correct/wrong/suggestions', () => {
    for (const field of OLD_PROMPT_FIELDS) {
      expect(CLAY_EVALUATION_SYSTEM_PROMPT.toLowerCase()).not.toContain(field.toLowerCase());
    }
    for (const marker of [
      '## 4. Four-Tier Severity Standards',
      '`moderate`',
      '`context`',
      'suggestions',
      'Target:',
      'Signature:',
      'First Impression:',
      'Comparison:',
      'Root Cause:',
      'Domain:',
      'Evaluates:',
      'Goal:',
      'target_identity_lost',
      'explicit_requirement_violated',
      'geometry_invalid',
      'Nine Dimensions',
      'correct',
      'wrong',
    ]) {
      expect(CLAY_EVALUATION_SYSTEM_PROMPT).toContain(marker);
    }
    expect(CLAY_EVALUATION_SYSTEM_PROMPT).not.toContain('"score":0..1');
  });

  it('目标快照进入 system 动态段：名称/尺寸/主色/要求/测量/门禁/偏差', () => {
    const targetSystem = buildClayEvaluationTargetSystemPrompt(
      {
        name: '抽纸盒',
        category: 'paper',
        explicitRequirements: '带抽取口',
        referenceFileIds: ['ref-1'],
        dimsCm: [20, 10, 12],
        color: '#d8c7b2',
      },
      { nodes: 4, parts: 3, triangles: 1004, bboxSize: [25, 10, 12] },
      { ok: true, errorCount: 0, warningCount: 0 },
      1,
    );
    expect(targetSystem).toContain('已在本 system 消息中提供');
    expect(targetSystem).toContain('抽纸盒');
    expect(targetSystem).toContain('20×10×12 cm');
    expect(targetSystem).toContain('#d8c7b2');
    expect(targetSystem).toContain('带抽取口');
    expect(targetSystem).toContain('ΔX=+25.0%');
    expect(targetSystem).toContain('ΔY=+0.0%');
    expect(targetSystem).toContain('ΔZ=+0.0%');
    expect(targetSystem).toContain('检查次数：2');
    expect(targetSystem).toContain('不得声称“未提供目标/目标缺失/未提供名称、尺寸或主色”');
    expect(targetSystem).toContain('clay-evaluate/9');
    expect(targetSystem).toContain('九个维度');
  });

  it('评价 user 只保留五视图/第一印象，不含目标数据或可跳过的分段', () => {
    const prompt = buildClayEvaluationBlindUserPrompt(1);
    expect(prompt).toContain('第一印象');
    expect(prompt).toContain('五视图');
    expect(prompt).toContain('对照 system 消息中的目标数据');
    expect(prompt).not.toContain('盲猜：');
    expect(prompt).not.toContain('抽纸盒');
    expect(prompt).not.toContain('先不要读');
    expect(prompt).not.toContain('【第二部分');
    expect(prompt).not.toContain('20×10×12');
  });

  it('包围盒缺失时逐轴偏差标注不可计算', () => {
    const targetSystem = buildClayEvaluationTargetSystemPrompt(
      {
        name: '抽纸盒',
        category: 'paper',
        explicitRequirements: '',
        referenceFileIds: [],
        dimsCm: [20, 10, 12],
        color: '#d8c7b2',
      },
      { nodes: 4, parts: 3, triangles: 1004, bboxSize: null },
      { ok: false, errorCount: 1, warningCount: 0 },
      0,
    );
    expect(targetSystem).toContain('逐轴偏差不可计算');
  });
});
