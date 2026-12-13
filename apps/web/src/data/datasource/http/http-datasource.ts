/**
 * HTTP DataSource：生产环境的数据访问实现。
 *
 * 组合方式：每个子域一个分组实现类，共用同一个 `HttpClient`；本类只做装配，
 * 不持有状态、不做业务判断。测试可注入自定义 `fetchImpl` 或用内存实现替换整棵字典。
 */
import type { HttpClient, HttpClientOptions } from "../../http/client";
import { createHttpClient } from "../../http/client";
import type { AppError } from "../../http/app-error";
import type { DataSource } from "../types";
import { AuthApiHttp, ExportApiHttp, FamilyApiHttp } from "./auth-family";
import { AiApiHttp, CatalogApiHttp, MediaApiHttp, SearchApiHttp } from "./discovery";
import { ModelLibraryApiHttp } from "./model-library";
import { InventoryApiHttp, ItemsApiHttp, LotsApiHttp } from "./items";
import { CabinetsApiHttp, CellsApiHttp, ContainersApiHttp, RoomsApiHttp } from "./spaces";
import { AdminApiHttp, HomeApiHttp, JobsApiHttp, NotifyApiHttp } from "./system";
import { BorrowsApiHttp, TaxonomyApiHttp } from "./taxonomy";
import {
  CodesApiHttp,
  LabelPrintsApiHttp,
  LabelRendersApiHttp,
  LabelTemplatesApiHttp,
} from "./labels";

export class HttpDataSource implements DataSource {
  readonly auth;
  readonly family;
  readonly exportJobs;
  readonly rooms;
  readonly cabinets;
  readonly cells;
  readonly containers;
  readonly items;
  readonly inventory;
  readonly lots;
  readonly taxonomy;
  readonly borrows;
  readonly catalog;
  readonly search;
  readonly ai;
  readonly media;
  readonly modelLibrary;
  readonly notify;
  readonly jobs;
  readonly home;
  readonly admin;
  readonly codes;
  readonly labelTemplates;
  readonly labelRenders;
  readonly labelPrints;

  constructor(http: HttpClient) {
    this.auth = new AuthApiHttp(http);
    this.family = new FamilyApiHttp(http);
    this.exportJobs = new ExportApiHttp(http);
    this.rooms = new RoomsApiHttp(http);
    this.cabinets = new CabinetsApiHttp(http);
    this.cells = new CellsApiHttp(http);
    this.containers = new ContainersApiHttp(http);
    this.items = new ItemsApiHttp(http);
    this.inventory = new InventoryApiHttp(http);
    this.lots = new LotsApiHttp(http);
    this.taxonomy = new TaxonomyApiHttp(http);
    this.borrows = new BorrowsApiHttp(http);
    this.catalog = new CatalogApiHttp(http);
    this.search = new SearchApiHttp(http);
    this.ai = new AiApiHttp(http);
    this.media = new MediaApiHttp(http);
    this.modelLibrary = new ModelLibraryApiHttp(http);
    this.notify = new NotifyApiHttp(http);
    this.jobs = new JobsApiHttp(http);
    this.home = new HomeApiHttp(http);
    this.admin = new AdminApiHttp(http);
    this.codes = new CodesApiHttp(http);
    this.labelTemplates = new LabelTemplatesApiHttp(http);
    this.labelRenders = new LabelRendersApiHttp(http);
    this.labelPrints = new LabelPrintsApiHttp(http);
  }
}

/**
 * 创建生产 DataSource；应用装配在 P4c 注入会话相关回调（401/403 钩子）。
 *
 * 401 语义细分：只有「会话失效」类 401 才应触发全局登出。修改密码、恢复码轮换、
 * 撤销最后一个 Passkey 等自证端点用 401 `INVALID_CREDENTIALS` / `RECOVERY_CODE_INVALID`
 * 表达「当前密码/恢复码错误」，此时必须让表单就地展示可读错误，不能把用户踢回登录页。
 * 该过滤放在 DataSource 装配层，HTTP 客户端仍保持「单次交换」的中立语义。
 */
export function createHttpDataSource(options: HttpClientOptions = {}): HttpDataSource {
  const { onUnauthorized, ...clientOptions } = options;
  return new HttpDataSource(
    createHttpClient({
      ...clientOptions,
      onUnauthorized: (error: AppError) => {
        if (error.code === "INVALID_CREDENTIALS" || error.code === "RECOVERY_CODE_INVALID") {
          return;
        }
        onUnauthorized?.(error);
      },
    }),
  );
}
