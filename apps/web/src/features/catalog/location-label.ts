/**
 * 位置文案归一：把位置树/容器 DTO 中可能残留的格位 key 变成人可读的格位标签。
 *
 * 背景：位置树的格位标签由服务端投影生成；历史数据与部分投影路径会把 `s0:r0:c1`
 * 这类 key 直接当作 label 返回。UI 不允许把 key 展示给用户，也不允许在客户端拼一套
 * 与共享函数不一致的中文位置规则，因此这里只做「识别 raw key → 回落共享
 * `formatCellLabel`」的归一，不改写任何业务数据。
 *
 * 约束：
 * - 纯函数，不读时钟/网络；输入输出保持 `LocationTreeResponse` 形状；
 * - 只在标签不可读时回落；可读标签（含中文）原样保留，避免覆盖服务端文案；
 * - 无法从 key 解析行列时回退「第 N 格」，绝不把 key 原样返回。
 */
import type { CellKind, LocationTreeResponse } from "@guiwei/shared";
import { formatCellLabel } from "@guiwei/shared/pure";

/** 带柜体短 id 前缀的完整格位 key，例如 `cab-0193a1f2-s0:r2:c1`。 */
const FULL_CELL_KEY = /(?:^|-)(s[A-Za-z0-9_-]*):r([A-Za-z0-9_-]*):c(\d+)$/u;
/** 历史/相对 key，例如 `r0:c1`（没有分区段）。 */
const RELATIVE_CELL_KEY = /(?:^|[^A-Za-z0-9])r([A-Za-z0-9_-]*):c(\d+)$/u;
/** 任意位置出现的 raw 格位 token（用于判断 label 是否其实是 key）。 */
const RAW_CELL_TOKEN = /(?:^|[^A-Za-z0-9])(?:s[A-Za-z0-9_-]*:)?r[A-Za-z0-9_-]*:c\d+(?=$|[^A-Za-z0-9])/u;
/** 中文（含扩展区）判定；只要 label 含中文就视为可读文案。 */
const HAN = /\p{Script=Han}/u;

/** 判断文本是否包含 raw 格位 key。 */
export function isRawCellLabel(value: string | null | undefined): boolean {
  return typeof value === "string" && RAW_CELL_TOKEN.test(value);
}

/** 把纯数字 id 转成序号；`s0`/`r2` 这类稳定 id 可取到序号。 */
function numericId(id: string): number | null {
  return /^\d+$/u.test(id) ? Number(id) : null;
}

/**
 * 从格位 key 生成共享格位标签。
 *
 * @param cellKey 完整或相对格位 key。
 * @param kind 格位类型；缺省按层板展示。
 * @returns 可读标签；完全无法解析时返回 null，由调用方回退「第 N 格」。
 */
export function labelFromCellKey(
  cellKey: string | null | undefined,
  kind: CellKind = "shelf",
): string | null {
  const raw = cellKey?.trim() ?? "";
  if (raw.length === 0) return null;

  const full = FULL_CELL_KEY.exec(raw);
  if (full) {
    const sectionId = full[1] ?? "";
    const rowId = full[2] ?? "";
    const slotIndex = Number(full[3]);
    const sectionIndex = numericId(sectionId) ?? 0;
    const sectionCount = numericId(sectionId) === null ? 1 : sectionIndex + 1;
    const rowIndex = numericId(rowId) ?? 0;
    // slotCount 取「当前格序号 + 1」：没有行宽信息时至少保留「第 N 格」的可读语义。
    return formatCellLabel({
      kind,
      sectionIndex,
      sectionCount,
      rowIndex,
      slotIndex,
      slotCount: slotIndex + 1,
    });
  }

  const relative = RELATIVE_CELL_KEY.exec(raw);
  if (relative) {
    const rowId = relative[1] ?? "";
    const slotIndex = Number(relative[2]);
    return formatCellLabel({
      kind,
      sectionIndex: 0,
      sectionCount: 1,
      rowIndex: numericId(rowId) ?? 0,
      slotIndex,
      slotCount: slotIndex + 1,
    });
  }
  return null;
}

/** 从包含 raw key 的任意文本里抽取格位并生成标签。 */
function labelFromRawText(value: string, kind: CellKind): string | null {
  const matched = RAW_CELL_TOKEN.exec(value);
  if (!matched) return null;
  const token = matched[0].replace(/^[^A-Za-z0-9]+/u, "");
  return labelFromCellKey(token, kind);
}

/**
 * 归一单条格位标签。
 *
 * @param rawLabel 服务端/场景给出的标签（可能是 key）。
 * @param cellKey 已知格位 key；原始标签不可读时优先用它生成。
 * @param kind 格位类型。
 * @returns 必定非空的可读标签。
 */
export function readableCellLabel(
  rawLabel: string | null | undefined,
  cellKey?: string | null,
  kind: CellKind = "shelf",
): string {
  const label = rawLabel?.trim() ?? "";
  if (label.length > 0 && HAN.test(label) && !isRawCellLabel(label)) {
    return label;
  }
  return labelFromCellKey(cellKey, kind) ?? labelFromRawText(label, kind) ?? "第 1 格";
}

/**
 * 归一位置树中全部格位标签。
 *
 * @param tree 位置树；缺省时原样返回 undefined。
 * @returns 新对象（不修改入参），仅替换 `cells[].label`。
 */
export function normalizeLocationTreeLabels(
  tree: LocationTreeResponse | undefined,
): LocationTreeResponse | undefined {
  if (!tree) return undefined;
  return {
    ...tree,
    rooms: tree.rooms.map((room) => ({
      ...room,
      cabinets: room.cabinets.map((cabinet) => {
        // 历史投影会把柜名拼进格位标签；路径里柜名已单独出现，这里剥掉前缀避免重复。
        const prefix = `${cabinet.name} · `;
        return {
          ...cabinet,
          cells: cabinet.cells.map((cell) => {
            const label = cell.label.startsWith(prefix)
              ? cell.label.slice(prefix.length)
              : cell.label;
            return {
              ...cell,
              label: readableCellLabel(label, cell.key, cell.kind),
            };
          }),
        };
      }),
    })),
  };
}

/**
 * 归一「房间 / 柜子 / 格位（/ 收纳盒）」这类已拼接的位置文案。
 *
 * 位置树原始 label 可能被拼进项目符号或斜杠路径里；这里按分隔符切段，
 * 只替换仍像 raw key 的段，其余段保持不变。
 */
export function normalizeLocationText(text: string): string {
  if (!text || !RAW_CELL_TOKEN.test(text)) return text;
  return text
    .split(/(\s*[/·]\s*)/u)
    .map((part) => (isRawCellLabel(part) ? readableCellLabel(part) : part))
    .join("");
}
