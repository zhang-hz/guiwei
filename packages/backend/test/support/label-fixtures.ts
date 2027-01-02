/**
 * 标签域集成测试夹具。
 *
 * 职责：在已迁移的测试库上组装真实 labels 服务（码/模板/记录/渲染）与 items/spaces 创建路径，
 * 注入确定性假渲染器（不跑 canvas/字体），供码生命周期、转移、触发器、摘要、记录与模板用例共用。
 *
 * 边界：只用于测试；假渲染器字节是固定前缀（不校验像素），像素/字体断言属渲染域自测。
 * 测试代码可以直连数据库（种子/软删/硬删/触发器等夹具需要走业务 service 之外的路径）。
 */
import { createHash } from 'node:crypto';

import type { Pool } from 'pg';

import type { LabelTemplateSpec } from '@guiwei/shared';
import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow';
import { ContainerService } from '../../src/modules/spaces/container-service';
import { SpaceService } from '../../src/modules/spaces/space-service';
import { SceneService } from '../../src/modules/spaces/scene-service';
import { ItemService } from '../../src/modules/items/service';
import { createLabelItemReader } from '../../src/modules/items/label-reader';
import { createLabelContainerReader } from '../../src/modules/spaces/label-reader';
import { createLabelFamilyReader } from '../../src/modules/authFamily/family-label-reader';
import { createLabelEntityReadPort, type LabelEntityReadPort } from '../../src/modules/labels/entity-port';
import { CodeService } from '../../src/modules/labels/code-service';
import { TemplateService } from '../../src/modules/labels/template-service';
import { PrintService } from '../../src/modules/labels/print-service';
import { RenderService } from '../../src/modules/labels/render-service';
import { createLabelsTxPort } from '../../src/modules/labels/tx-port';
import type { LabelRenderInput, LabelRenderResult, LabelRendererPort } from '../../src/modules/labels/render-port';
import type { LabelsScope } from '../../src/modules/labels/service-types';
import { createFamilyFixture, type FamilyFixture } from './database-fixture';

/** 测试部署 origin。 */
export const TEST_PUBLIC_ORIGIN = 'https://guiwei.test';

/** 固定字体 SHA（假渲染器）。 */
export const FAKE_FONT_SHA256 = createHash('sha256').update('test-font-assets').digest('hex');

/** 假渲染器（确定性字节；版本/字体 SHA 固定，用于 renderKey 重算）。 */
export interface FakeLabelRenderer extends LabelRendererPort {
  /** 单件渲染调用记录。 */
  readonly renderCalls: LabelRenderInput[];
  /** 批量渲染调用次数。 */
  readonly batchCallCount: number;
}

/**
 * 创建确定性假渲染器。
 *
 * @returns 假渲染器（version=`label-renderer/1`、fontSha256=固定 sha）。
 */
export function createFakeLabelRenderer(): FakeLabelRenderer {
  const renderCalls: LabelRenderInput[] = [];
  let batchCalls = 0;
  const render = async (input: LabelRenderInput): Promise<LabelRenderResult> => {
    renderCalls.push(input);
    const pdf = input.variant === 'label_pdf' || input.variant === 'batch_pdf';
    return {
      bytes: Buffer.from(pdf ? '%PDF-1.7\n%%EOF\n' : '\u0089PNG\r\n\u001a\n', 'latin1'),
      contentType: pdf ? 'application/pdf' : 'image/png',
      // 输出宽高按标签逻辑 dots（模板尺寸）；2× 像素差异由变体表达（与渲染实现元数据口径一致）。
      widthDots: input.spec.size.widthDots,
      heightDots: input.spec.size.heightDots,
      warnings: [],
    };
  };
  return {
    version: 'label-renderer/1',
    fontSha256: FAKE_FONT_SHA256,
    renderCalls,
    get batchCallCount() {
      return batchCalls;
    },
    render,
    async renderBatchPdf(inputs) {
      batchCalls += 1;
      return {
        bytes: Buffer.from(`%PDF-1.7\n%pages=${inputs.length}\n%%EOF\n`, 'latin1'),
        contentType: 'application/pdf',
        widthDots: inputs[0]?.spec.size.widthDots ?? 480,
        heightDots: inputs[0]?.spec.size.heightDots ?? 320,
        warnings: [],
      };
    },
  };
}

/** 标签域测试上下文。 */
export interface LabelTestContext {
  /** 连接池。 */
  readonly pool: Pool;
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /** 家庭夹具。 */
  readonly family: FamilyFixture;
  /** 家庭作用域。 */
  readonly scope: LabelsScope;
  /** 空间服务（房间/柜体/格位）。 */
  readonly spaces: SpaceService;
  /** 场景服务（柜体格位列表）。 */
  readonly scenes: SceneService;
  /** 收纳盒服务（创建即发码）。 */
  readonly containers: ContainerService;
  /** 物品服务（创建/拆分即发码）。 */
  readonly items: ItemService;
  /** 实体只读端口。 */
  readonly entities: LabelEntityReadPort;
  /** 码服务。 */
  readonly codes: CodeService;
  /** 模板服务。 */
  readonly templates: TemplateService;
  /** 记录服务。 */
  readonly prints: PrintService;
  /** 渲染服务。 */
  readonly renders: RenderService;
  /** 假渲染器。 */
  readonly renderer: FakeLabelRenderer;
}

/**
 * 在已迁移测试库上构建标签域上下文（同时创建家庭夹具）。
 *
 * @param pool 测试连接池（已执行全量迁移）。
 * @returns 上下文（真实端口 + 假渲染器）。
 */
export async function createLabelTestContext(pool: Pool): Promise<LabelTestContext> {
  const uow = createUnitOfWork({ pool });
  const labelsTx = createLabelsTxPort();
  const spaces = new SpaceService({ uow });
  const scenes = new SceneService({ uow, spaces });
  const containers = new ContainerService({ uow, labels: labelsTx });
  const items = new ItemService({
    uow,
    placement: { resolve: (familyId, target) => containers.resolveItemPlacement({ familyId }, target) },
    labels: labelsTx,
  });
  const db = pool as never;
  const entities = createLabelEntityReadPort({
    items: createLabelItemReader({ db }),
    containers: createLabelContainerReader({ db }),
  });
  const familyReader = createLabelFamilyReader({ db });
  const family = await createFamilyFixture(pool);
  const renderer = createFakeLabelRenderer();
  const glyphs = { missingGlyphs: (): readonly string[] => [] };
  const templates = new TemplateService({
    uow,
    entities,
    family: familyReader,
    renderer,
    glyphs,
    publicOrigin: TEST_PUBLIC_ORIGIN,
  });
  const codes = new CodeService({
    uow,
    entities,
    family: familyReader,
    templates,
    publicOrigin: TEST_PUBLIC_ORIGIN,
  });
  const prints = new PrintService({
    uow,
    entities,
    family: familyReader,
    templates,
    renderer,
    publicOrigin: TEST_PUBLIC_ORIGIN,
  });
  const renders = new RenderService({
    executor: db,
    entities,
    family: familyReader,
    templates,
    renderer,
    glyphs,
    publicOrigin: TEST_PUBLIC_ORIGIN,
  });
  return {
    pool,
    uow,
    family,
    scope: {
      familyId: family.familyId,
      userId: family.userId,
      memberId: family.memberId,
      role: 'owner',
    },
    spaces,
    scenes,
    containers,
    items,
    entities,
    codes,
    templates,
    prints,
    renders,
    renderer,
  };
}

/**
 * 构造 60×40 物品模板 spec（保留尺寸的系统模板口径，测试自定义 spec 时使用）。
 *
 * @param overrides 覆盖字段。
 * @returns 完整 spec。
 */
export function templateSpec(overrides: Partial<LabelTemplateSpec> = {}): LabelTemplateSpec {
  return {
    format: 1,
    dpi: 203,
    kind: 'item',
    layout: 'standard',
    size: { widthDots: 480, heightDots: 320 },
    media: {
      presetId: 'media-60x40-gap',
      paper: 'gap',
      material: 'thermal',
      print: { widthMm: 60, heightMm: 40, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
      offsetDots: { x: 0, y: 0 },
      calibratedAt: null,
      note: '',
    },
    fields: {
      name: { enabled: true, sizePt: 8, maxLines: 4, align: 'left' },
      location: { enabled: true, sizePt: 6.5, maxLines: 2, align: 'left' },
      meta: { enabled: false, sizePt: 5.5 },
      footer: { enabled: false, text: '', sizePt: 5.5 },
      separator: false,
    },
    ...overrides,
  };
}

/**
 * 构造 40×30 物品模板 spec（默认尺寸的系统模板口径，测试自定义 spec 时使用）。
 *
 * @param overrides 覆盖字段。
 * @returns 完整 spec。
 */
export function templateSpec40(overrides: Partial<LabelTemplateSpec> = {}): LabelTemplateSpec {
  return templateSpec({
    size: { widthDots: 320, heightDots: 240 },
    media: {
      presetId: 'media-40x30-gap',
      paper: 'gap',
      material: 'thermal',
      print: { widthMm: 40, heightMm: 30, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
      offsetDots: { x: 0, y: 0 },
      calibratedAt: null,
      note: '',
    },
    ...overrides,
  });
}

/** 请求元信息（测试）。 */
export function testMeta(requestId = 'test-request'): { requestId: string } {
  return { requestId };
}
