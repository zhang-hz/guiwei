import { describe, expect, it } from "vitest";
import {
  CABINET_STRUCTURE_ID_PATTERN,
  CabinetDTO,
  CabinetResponse,
  type CabinetWriteRequest,
  validateStructure,
} from "@guiwei/shared";

import { AppError } from "../../data/http/app-error";
import { createMemoryDataSource } from "../../data/datasource/memory-datasource";
import {
  applyCabinetTemplate,
  cabinetDimensionErrors,
  cabinetDefinitionFromDto,
  cabinetDefinitionStats,
  cabinetDetailPath,
  cabinetPatchRequest,
  cabinetStructureCandidate,
  cabinetStructureFromDefinition,
  cabinetTemplatePreset,
  cabinetWriteRequest,
  createCabinetDefinition,
  describeCabinetWriteError,
  emptyRoomsGuidance,
  isCabinetStructureDirty,
  resolveDefinitionPageState,
  validateCabinetDefinition,
} from "./definition";
import { addShelfToSection } from "./model";
import { createCabinetCommand } from "./mutations";

describe("柜子定义（共享结构）", () => {
  it("每个模板都生成共享 schema 合法的结构与格位", () => {
    for (const template of [
      "wardrobe",
      "drawer_unit",
      "wall_cabinet",
      "bookshelf",
      "shoe_rack",
    ] as const) {
      const state = applyCabinetTemplate(createCabinetDefinition("room-1"), template);
      const structure = cabinetStructureFromDefinition(state);
      expect(structure).not.toBeNull();
      expect(structure?.template).toBe(template);
      expect(structure?.schema).toBe("guiwei.cabinet/2");
      expect(cabinetDefinitionStats(state).cells).toBeGreaterThan(0);
    }
  });

  it("新建请求包含房间、名称、模板与共享结构，不携带容量", () => {
    const state = createCabinetDefinition("room-1");
    const request = cabinetWriteRequest(state);
    expect(request).not.toBeNull();
    expect(request?.roomId).toBe("room-1");
    expect(request?.template).toBe("wardrobe");
    expect(request?.structure?.dimsCm.w).toBe(180);
    expect(JSON.stringify(request)).not.toContain("capacity");
  });

  it("缺少名称或房间时校验失败", () => {
    const state = { ...createCabinetDefinition(""), name: "   " };
    const errors = validateCabinetDefinition(state);
    expect(errors).toContain("请填写柜子名称");
    expect(errors).toContain("请选择柜子所在的房间");
  });

  it("原始尺寸越界或超过 1 位小数时由定义校验直接报错，不被候选结构静默钳制", () => {
    const base = createCabinetDefinition("room-1");
    expect(cabinetDimensionErrors({ ...base, width: 400 })).toEqual({
      width: "宽度需在 30–300 cm 之间",
    });
    expect(validateCabinetDefinition({ ...base, width: 400 }).join(" ")).toContain(
      "宽度需在 30–300 cm 之间",
    );
    expect(validateCabinetDefinition({ ...base, height: 20 }).join(" ")).toContain(
      "高度需在 30–300 cm 之间",
    );
    expect(validateCabinetDefinition({ ...base, depth: 5 }).join(" ")).toContain(
      "深度需在 15–100 cm 之间",
    );
    expect(validateCabinetDefinition({ ...base, width: 180.55 }).join(" ")).toContain(
      "宽度最多保留 1 位小数",
    );
    expect(cabinetDimensionErrors({ width: 30, height: 300, depth: 15 })).toEqual({});
    expect(cabinetDimensionErrors({ width: 300, height: 30, depth: 100 })).toEqual({});
  });

  it("超过分区/每分区层数上限不被静默截断，保留超限元素交由共享校验报错", () => {
    const base = createCabinetDefinition("room-1");
    const thirteenRows = Array.from({ length: 13 }, (_, index) => ({
      id: `r${index}`,
      kind: "shelf" as const,
      slots: 1,
      heightRatio: 1 / 13,
    }));
    const rowState = {
      ...base,
      sections: [{ id: "s1", widthRatio: 1, rows: thirteenRows }],
    };
    const rowCandidate = cabinetStructureCandidate(rowState) as {
      sections: { rows: unknown[] }[];
    };
    expect(rowCandidate.sections[0]!.rows).toHaveLength(13);
    expect(validateStructure(rowCandidate).ok).toBe(false);
    expect(cabinetStructureFromDefinition(rowState)).toBeNull();

    const fiveSections = {
      ...base,
      sections: Array.from({ length: 5 }, (_, index) => ({
        id: `s${index}`,
        widthRatio: 0.2,
        rows: base.sections[0]!.rows.map((row) => ({ ...row })),
      })),
    };
    const sectionCandidate = cabinetStructureCandidate(fiveSections) as {
      sections: unknown[];
    };
    expect(sectionCandidate.sections).toHaveLength(5);
    expect(validateStructure(sectionCandidate).ok).toBe(false);
  });

  it("结构超过总行数上限时不可保存（共享 validateStructure 报错）", () => {
    const base = createCabinetDefinition("room-1");
    const rows = Array.from({ length: 12 }, (_, index) => ({
      id: `r${index}`,
      kind: "shelf" as const,
      slots: 1,
      heightRatio: 1 / 12,
    }));
    const state = {
      ...base,
      sections: Array.from({ length: 4 }, (_, index) => ({
        id: `s${index}`,
        widthRatio: 0.25,
        rows: rows.map((row) => ({ ...row })),
      })),
    };
    expect(cabinetStructureFromDefinition(state)).toBeNull();
    expect(validateCabinetDefinition(state).join(" ")).toContain("行总数");
  });

  it("编辑映射保留原分区/行 id，结构可原样回写", () => {
    const state = createCabinetDefinition("room-1");
    const structure = cabinetStructureFromDefinition(state)!;
    const dto = CabinetDTO.parse({
      id: "0193a1f2-0000-7000-8000-000000000001",
      roomId: "room-1",
      name: "玄关柜",
      template: "wardrobe",
      structure,
      structureRevision: 1,
      generatorVersion: 1,
      version: 3,
      coverFileId: null,
      sortOrder: 1,
      note: null,
      deletedAt: null,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    });
    const form = cabinetDefinitionFromDto(dto);
    expect(form.name).toBe("玄关柜");
    expect(form.sections.map((section) => section.id)).toEqual(
      structure.sections.map((section) => section.id),
    );
    expect(form.sections[0]?.rows.map((row) => row.id)).toEqual(
      structure.sections[0]?.rows.map((row) => row.id),
    );
    expect(isCabinetStructureDirty(form, dto)).toBe(false);
    expect(cabinetPatchRequest(form, dto)).toBeNull();
  });

  it("编辑时只有名称变化才产生 PATCH 请求", () => {
    const state = createCabinetDefinition("room-1");
    const structure = cabinetStructureFromDefinition(state)!;
    const dto = CabinetDTO.parse({
      id: "0193a1f2-0000-7000-8000-000000000002",
      roomId: "room-1",
      name: "旧名字",
      template: "wardrobe",
      structure,
      structureRevision: 1,
      generatorVersion: 1,
      version: 2,
      coverFileId: null,
      sortOrder: 1,
      note: null,
      deletedAt: null,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    });
    const form = { ...cabinetDefinitionFromDto(dto), name: "新名字", roomId: "room-2" };
    expect(cabinetPatchRequest(form, dto)).toEqual({ name: "新名字", roomId: "room-2" });
    expect(isCabinetStructureDirty(form, dto)).toBe(false);
  });

  it("模板保留用户已改的名称，但重置默认名称", () => {
    const initial = createCabinetDefinition("room-1");
    const renamed = { ...initial, name: "我的柜子" };
    expect(applyCabinetTemplate(renamed, "bookshelf").name).toBe("我的柜子");
    expect(applyCabinetTemplate(initial, "bookshelf").name).toBe("新书架");
    expect(cabinetTemplatePreset("bookshelf").glyph).toBe("bookshelf");
  });

  it("行容量覆盖写入共享结构并随编辑回填，上限 20、格位上限 4", () => {
    const state = createCabinetDefinition("room-1");
    const withOverrides = {
      ...state,
      sections: state.sections.map((section, sectionIndex) => ({
        ...section,
        rows: section.rows.map((row, rowIndex) => ({
          ...row,
          slots: 5,
          ...(sectionIndex === 0 && rowIndex === 0 ? { capacity: 8 } : {}),
        })),
      })),
    };
    const structure = cabinetStructureFromDefinition(withOverrides);
    expect(structure).not.toBeNull();
    expect(structure?.sections[0]?.rows[0]?.slots).toBe(4);
    expect(structure?.sections[0]?.rows[0]?.capacity).toBe(8);
    // 未配置容量的行不写字段，保持契约可选语义。
    expect(structure?.sections[0]?.rows[1]).not.toHaveProperty("capacity");

    const clamped = {
      ...withOverrides,
      sections: withOverrides.sections.map((section, sectionIndex) => ({
        ...section,
        rows: section.rows.map((row, rowIndex) =>
          sectionIndex === 0 && rowIndex === 0 ? { ...row, capacity: 99 } : row,
        ),
      })),
    };
    expect(cabinetStructureFromDefinition(clamped)?.sections[0]?.rows[0]?.capacity).toBe(20);

    const dto = CabinetDTO.parse({
      id: "0193a1f2-0000-7000-8000-000000000003",
      roomId: "room-1",
      name: "玄关柜",
      template: "wardrobe",
      structure,
      structureRevision: 1,
      generatorVersion: 1,
      version: 1,
      coverFileId: null,
      sortOrder: 1,
      note: null,
      deletedAt: null,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    });
    const form = cabinetDefinitionFromDto(dto);
    expect(form.sections[0]?.rows[0]?.capacity).toBe(8);
    expect(isCabinetStructureDirty(form, dto)).toBe(false);
  });
});

describe("柜子行 id 稳定性", () => {
  it("首个分区首层连续加两块隔板后可保存，原首末行 id 保留且行 id 唯一", () => {
    const base = createCabinetDefinition("room-1");
    const first = base.sections[0]!;
    const firstRowId = first.rows[0]!.id;
    const lastRowId = first.rows[first.rows.length - 1]!.id;

    const withShelves = addShelfToSection(addShelfToSection(first, 0), 0);
    const state = {
      ...base,
      sections: [withShelves, ...base.sections.slice(1)],
    };

    expect(withShelves.rows).toHaveLength(4);
    expect(
      withShelves.rows.every(
        (row) => row.id !== undefined && CABINET_STRUCTURE_ID_PATTERN.test(row.id),
      ),
    ).toBe(true);
    expect(validateCabinetDefinition(state)).toEqual([]);

    const structure = cabinetStructureFromDefinition(state);
    expect(structure).not.toBeNull();
    const rows = structure!.sections[0]!.rows;
    const rowIds = rows.map((row) => row.id);
    expect(rowIds).toHaveLength(4);
    expect(new Set(rowIds).size).toBe(rowIds.length);
    expect(rowIds[0]).toBe(firstRowId);
    expect(rowIds[rowIds.length - 1]).toBe(lastRowId);
    expect(rowIds.every((id) => CABINET_STRUCTURE_ID_PATTERN.test(id))).toBe(true);
  });

  it("缺失行 id 的索引兜底会撞显式 id 时，规整分配未占用的确定性候选", () => {
    const base = createCabinetDefinition("room-1");
    const source = base.sections[0]!;
    const state = {
      ...base,
      sections: [
        {
          id: source.id,
          widthRatio: 1,
          rows: [
            { id: "r0", kind: "shelf" as const, slots: 2, heightRatio: 0.5 },
            { kind: "shelf" as const, slots: 2, heightRatio: 0.25 },
            { id: "r1", kind: "shelf" as const, slots: 2, heightRatio: 0.25 },
          ],
        },
      ],
    };
    const candidate = cabinetStructureCandidate(state) as {
      sections: { rows: { id: string }[] }[];
    };
    const ids = candidate.sections[0]!.rows.map((row) => row.id);
    expect(ids[0]).toBe("r0");
    expect(ids[2]).toBe("r1");
    expect(ids[1]).not.toBe("r0");
    expect(ids[1]).not.toBe("r1");
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => CABINET_STRUCTURE_ID_PATTERN.test(id))).toBe(true);
    expect(validateCabinetDefinition(state)).toEqual([]);

    const repeated = cabinetStructureCandidate(state) as {
      sections: { rows: { id: string }[] }[];
    };
    expect(repeated.sections[0]!.rows.map((row) => row.id)).toEqual(ids);
  });

  it("显式行 id 重复不被规整掩盖，仍由共享结构校验报错", () => {
    const base = createCabinetDefinition("room-1");
    const source = base.sections[0]!;
    const state = {
      ...base,
      sections: [
        {
          id: source.id,
          widthRatio: 1,
          rows: [
            { id: "r0", kind: "shelf" as const, slots: 2, heightRatio: 0.5 },
            { id: "r0", kind: "shelf" as const, slots: 2, heightRatio: 0.5 },
          ],
        },
      ],
    };
    const candidate = cabinetStructureCandidate(state) as {
      sections: { rows: { id: string }[] }[];
    };
    expect(candidate.sections[0]!.rows.map((row) => row.id)).toEqual(["r0", "r0"]);
    expect(cabinetStructureFromDefinition(state)).toBeNull();
    expect(validateCabinetDefinition(state).join(" ")).toContain("行 id「r0」重复");
  });
});

describe("柜子创建命令与跳转", () => {
  it("提交成功返回真实 id，跳转目标为 /cabinets/<id>", async () => {
    const state = createCabinetDefinition("room-1");
    const request = cabinetWriteRequest(state)!;
    const response = CabinetResponse.parse({
      cabinet: {
        id: "0193a1f2-0000-7000-8000-0000000000aa",
        roomId: "room-1",
        name: request.name,
        template: request.template,
        structure: request.structure,
        structureRevision: 1,
        generatorVersion: 1,
        version: 1,
        coverFileId: null,
        sortOrder: 1,
        note: null,
        deletedAt: null,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
    });
    let received: CabinetWriteRequest | undefined;
    let receivedKey: string | undefined;
    const dataSource = createMemoryDataSource({
      cabinets: {
        create: async (input, options) => {
          received = input;
          receivedKey = options?.idempotencyKey;
          return { data: response, etag: null, replayed: false };
        },
      },
    });

    const cabinet = await createCabinetCommand(dataSource, request, "idem-1");
    expect(receivedKey).toBe("idem-1");
    expect(received?.structure?.sections.length).toBeGreaterThan(0);
    expect(cabinetDetailPath(cabinet.id)).toBe(`/cabinets/${cabinet.id}`);
  });
});

describe("柜子写错误文案", () => {
  const error = (code: string, status: number) =>
    new AppError({ code, status, title: code });

  it("409 提示家人刚修改过", () => {
    expect(describeCabinetWriteError(error("CONFLICT", 409))).toContain("家人刚修改过");
  });

  it("422 优先返回字段级原因", () => {
    const failure = new AppError({
      code: "VALIDATION_FAILED",
      status: 422,
      title: "参数校验失败",
      fieldErrors: [{ path: "name", message: "柜子名称最多 40 个字符" }],
    });
    expect(describeCabinetWriteError(failure)).toBe("柜子名称最多 40 个字符");
  });

  it("403 说明需要编辑权限，网络失败不泄露内部信息", () => {
    expect(describeCabinetWriteError(error("FORBIDDEN", 403))).toContain("编辑成员");
    const network = new AppError({ code: "INTERNAL", status: 0, title: "网络错误" });
    expect(describeCabinetWriteError(network)).toContain("网络连接失败");
  });
});

describe("柜子定义页面状态与空房间引导", () => {
  it("房间加载失败优先渲染错误态", () => {
    expect(
      resolveDefinitionPageState({
        editing: false,
        roomsPending: false,
        roomsError: new Error("boom"),
        roomCount: 0,
        editPending: false,
        editError: null,
      }),
    ).toBe("error");
  });

  it("没有房间时渲染空态引导", () => {
    expect(
      resolveDefinitionPageState({
        editing: false,
        roomsPending: false,
        roomsError: null,
        roomCount: 0,
        editPending: false,
        editError: null,
      }),
    ).toBe("empty");
    expect(emptyRoomsGuidance().description).toContain("先建一个房间");
  });

  it("编辑模式等待柜体详情，忽略房间列表空态", () => {
    expect(
      resolveDefinitionPageState({
        editing: true,
        roomsPending: false,
        roomsError: null,
        roomCount: 0,
        editPending: true,
        editError: null,
      }),
    ).toBe("loading");
  });
});
