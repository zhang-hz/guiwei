import type {
  Container,
  ContainerCompartmentColumn,
  ContainerCompartmentRow,
  ContainerCompartments,
} from "../../data/model";

let seed = 0;
const uid = (prefix: string) => {
  seed += 1;
  return `${prefix}-${Date.now().toString(36)}-${seed}`;
};

export function normalizeContainerColumns(
  columns: ContainerCompartmentColumn[],
): ContainerCompartmentColumn[] {
  const safe =
    columns.length > 0
      ? columns
      : [{ id: uid("col"), widthRatio: 1, rows: [{ id: uid("row"), heightRatio: 1 }] }];
  const widthTotal = safe.reduce((sum, column) => sum + Math.max(0.08, column.widthRatio), 0);
  return safe.map((column) => {
    const rows = column.rows.length > 0 ? column.rows : [{ id: uid("row"), heightRatio: 1 }];
    const heightTotal = rows.reduce((sum, row) => sum + Math.max(0.08, row.heightRatio), 0);
    return {
      ...column,
      widthRatio: Math.max(0.08, column.widthRatio) / widthTotal,
      rows: rows.map((row) => ({
        ...row,
        heightRatio: Math.max(0.08, row.heightRatio) / heightTotal,
      })),
    };
  });
}

export function defaultContainerColumns(): ContainerCompartmentColumn[] {
  return normalizeContainerColumns([
    {
      id: uid("col"),
      widthRatio: 1,
      rows: [
        { id: uid("row"), heightRatio: 0.55 },
        { id: uid("row"), heightRatio: 0.45 },
      ],
    },
  ]);
}

export function columnsFromContainer(container?: Container): ContainerCompartmentColumn[] {
  if (container?.compartments?.columns?.length) {
    return normalizeContainerColumns(
      container.compartments.columns.map((column) => ({
        ...column,
        rows: column.rows.map((row) => ({ ...row })),
      })),
    );
  }
  return defaultContainerColumns();
}

export function compartmentsFromColumns(
  columns: ContainerCompartmentColumn[],
): ContainerCompartments {
  return { columns: normalizeContainerColumns(columns) };
}

export function addCompartmentColumn(
  columns: ContainerCompartmentColumn[],
): ContainerCompartmentColumn[] {
  if (columns.length >= 4) return columns;
  const source = columns[columns.length - 1];
  return normalizeContainerColumns([
    ...columns.map((column) => ({
      ...column,
      widthRatio: (column.widthRatio * columns.length) / (columns.length + 1),
    })),
    {
      id: uid("col"),
      widthRatio: 1 / (columns.length + 1),
      rows: source.rows.map((row) => ({ ...row, id: uid("row") })),
    },
  ]);
}

export function removeCompartmentColumn(
  columns: ContainerCompartmentColumn[],
  index: number,
): ContainerCompartmentColumn[] {
  if (columns.length <= 1) return columns;
  return normalizeContainerColumns(columns.filter((_, columnIndex) => columnIndex !== index));
}

export function addCompartmentRow(
  column: ContainerCompartmentColumn,
): ContainerCompartmentColumn {
  const rows = [...column.rows, { id: uid("row"), heightRatio: 1 }];
  const total = rows.length;
  return {
    ...column,
    rows: rows.map((row) => ({ ...row, heightRatio: 1 / total })),
  };
}

export function removeCompartmentRow(
  column: ContainerCompartmentColumn,
  index: number,
): ContainerCompartmentColumn {
  if (column.rows.length <= 1) return column;
  const rows = column.rows.filter((_, rowIndex) => rowIndex !== index);
  return { ...column, rows: rows.map((row) => ({ ...row, heightRatio: 1 / rows.length })) };
}

export function resizeContainerColumnBoundary(
  columns: ContainerCompartmentColumn[],
  index: number,
  delta: number,
): ContainerCompartmentColumn[] {
  if (index < 0 || index >= columns.length - 1) return columns;
  const left = columns[index];
  const right = columns[index + 1];
  const total = left.widthRatio + right.widthRatio;
  const nextLeft = Math.min(total - 0.1, Math.max(0.1, left.widthRatio + delta));
  return normalizeContainerColumns(
    columns.map((column, columnIndex) =>
      columnIndex === index
        ? { ...column, widthRatio: nextLeft }
        : columnIndex === index + 1
          ? { ...column, widthRatio: total - nextLeft }
          : column,
    ),
  );
}

export function resizeContainerRowBoundary(
  column: ContainerCompartmentColumn,
  index: number,
  delta: number,
): ContainerCompartmentColumn {
  if (index < 0 || index >= column.rows.length - 1) return column;
  const upper = column.rows[index];
  const lower = column.rows[index + 1];
  const total = upper.heightRatio + lower.heightRatio;
  const nextUpper = Math.min(total - 0.08, Math.max(0.08, upper.heightRatio + delta));
  return {
    ...column,
    rows: column.rows.map((row, rowIndex) =>
      rowIndex === index
        ? { ...row, heightRatio: nextUpper }
        : rowIndex === index + 1
          ? { ...row, heightRatio: total - nextUpper }
          : row,
    ),
  };
}

export type ContainerLayoutPreset = "single" | "two" | "asymmetric" | "grid";

export function containerLayoutPreset(
  preset: ContainerLayoutPreset,
): ContainerCompartmentColumn[] {
  if (preset === "single") {
    return defaultContainerColumns();
  }
  if (preset === "two") {
    return normalizeContainerColumns([
      {
        id: uid("col"),
        widthRatio: 0.5,
        rows: [{ id: uid("row"), heightRatio: 1 }],
      },
      {
        id: uid("col"),
        widthRatio: 0.5,
        rows: [{ id: uid("row"), heightRatio: 1 }],
      },
    ]);
  }
  if (preset === "asymmetric") {
    return normalizeContainerColumns([
      {
        id: uid("col"),
        widthRatio: 0.62,
        rows: [
          { id: uid("row"), heightRatio: 0.62 },
          { id: uid("row"), heightRatio: 0.38 },
        ],
      },
      {
        id: uid("col"),
        widthRatio: 0.38,
        rows: [{ id: uid("row"), heightRatio: 1 }],
      },
    ]);
  }
  return normalizeContainerColumns([
    {
      id: uid("col"),
      widthRatio: 0.5,
      rows: [
        { id: uid("row"), heightRatio: 0.5 },
        { id: uid("row"), heightRatio: 0.5 },
      ],
    },
    {
      id: uid("col"),
      widthRatio: 0.5,
      rows: [
        { id: uid("row"), heightRatio: 0.5 },
        { id: uid("row"), heightRatio: 0.5 },
      ],
    },
  ]);
}

export type { ContainerCompartmentColumn, ContainerCompartmentRow };
