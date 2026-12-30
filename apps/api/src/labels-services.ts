/**
 * 标签域服务装配（API 组合根与测试夹具共用）。
 *
 * 职责：把 labels 模块的三个服务 + 渲染服务按生产装配方式组装为 `LabelsServices`：
 * 实体/家庭只读端口（items/spaces/authFamily 实现）、模板解析、渲染端口注入顺序在此唯一确定。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §3.3（组合根与依赖方向）、
 * §4.9（labels 服务与端口）；`docs/architecture/implementation/data-and-api.md` §7.19。
 *
 * 边界：不读取 `process.env`（字体目录/渲染器由调用方决定）；不创建连接池/UoW；
 * **渲染器初始化失败即抛错（fail-fast）**：字体资产/原生依赖缺失会在启动暴露，而不是让
 * 渲染/记录写端点在生产静默 500；测试可显式注入 `renderer: null` 覆盖该行为。
 *
 * 关键不变量：模板解析端口只有 `TemplateService` 一个实现；码/记录/渲染三服务共享同一实体端口与
 * 渲染端口，保证字段快照、renderKey 与预览口径一致。
 */
import {
  CodeService,
  PrintService,
  RenderService,
  TemplateService,
  createLabelContainerReader,
  createLabelEntityReadPort,
  createLabelFamilyReader,
  createLabelItemReader,
  createLabelRenderer,
  type LabelRenderer,
  type SqlExecutor,
  type UnitOfWork,
} from '@guiwei/backend';

import type { LabelsServices } from './deps.js';

/** 装配选项。 */
export interface CreateLabelServicesOptions {
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /** 部署 origin（二维码载荷；无尾斜杠）。 */
  readonly publicOrigin: string;
  /** 显式渲染器（测试注入假实现）；缺省创建真实渲染器。传 `null` 表示显式禁用渲染（测试 500 分支）。 */
  readonly renderer?: LabelRenderer | null | undefined;
  /** 字体资产目录（测试/开发从源码目录加载；生产由镜像/环境变量提供）。 */
  readonly fontDir?: string | undefined;
}

/**
 * 装配标签域服务包。
 *
 * @param options UoW/origin/渲染器与字体目录。
 * @returns `LabelsServices`（码/模板/记录/渲染 + 渲染端口）。
 */
export function createLabelServices(options: CreateLabelServicesOptions): LabelsServices {
  const db = options.uow.pool as unknown as SqlExecutor;
  const entities = createLabelEntityReadPort({
    items: createLabelItemReader({ db }),
    containers: createLabelContainerReader({ db }),
  });
  const family = createLabelFamilyReader({ db });
  let renderer = options.renderer === null ? undefined : options.renderer;
  if (renderer === undefined && options.renderer !== null) {
    try {
      renderer = createLabelRenderer(options.fontDir === undefined ? {} : { fontDir: options.fontDir });
    } catch (error) {
      throw new Error(
        `标签渲染器初始化失败（字体资产/原生依赖缺失）：${error instanceof Error ? error.message : String(error)}；` +
          '先构建字体资产或设置 LABEL_FONT_DIR（生产镜像需 COPY 字体资产）',
        { cause: error },
      );
    }
  }
  const templates = new TemplateService({
    uow: options.uow,
    entities,
    family,
    renderer,
    glyphs: renderer?.glyphChecker,
    publicOrigin: options.publicOrigin,
  });
  return {
    codes: new CodeService({
      uow: options.uow,
      entities,
      family,
      templates,
      publicOrigin: options.publicOrigin,
    }),
    templates,
    prints: new PrintService({
      uow: options.uow,
      entities,
      family,
      templates,
      renderer,
      publicOrigin: options.publicOrigin,
    }),
    renders: new RenderService({
      executor: db,
      entities,
      family,
      templates,
      renderer,
      glyphs: renderer?.glyphChecker,
      publicOrigin: options.publicOrigin,
    }),
    renderer,
  };
}
