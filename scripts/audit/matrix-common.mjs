#!/usr/bin/env node
/**
 * 矩阵与清单加载模型。
 *
 * 从 audit-common 拆出，避免共享工具单文件超过 800 行；
 * 只做结构归一化与发现，不做证据校验（证据校验在 validate-matrix.mjs）。
 */
import fs from 'node:fs';
import path from 'node:path';

import {
  inferKind,
  normalizeId,
  normalizeKind,
  readJsonFile,
  relativePath,
  walkFiles,
} from './audit-common.mjs';

export function statusOf(row) {
  return String(row?.status ?? row?.state ?? '').trim().toUpperCase();
}

const ROW_ARRAY_KEYS = [
  'rows', 'entries', 'items', 'records', 'matrix', 'functions', 'features', 'elements',
  'requirements', 'ui', 'req', 'uiRows', 'reqRows', 'matrixRows', 'rowList', 'checks', 'data',
];

function looksLikeRow(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const hasId = ['id', 'rowId', 'uiId', 'reqId', 'targetId', 'ids', 'uiIds', 'reqIds', 'target'].some((key) => key in value);
  if (hasId) return true;
  const hasStatus = 'status' in value || 'state' in value;
  return hasStatus && !ROW_ARRAY_KEYS.some((key) => key in value);
}

function collectRows(node, output, depth = 0) {
  if (Array.isArray(node)) {
    for (const entry of node) {
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) output.push(entry);
    }
    return;
  }
  if (!node || typeof node !== 'object') return;
  if (looksLikeRow(node)) {
    output.push(node);
    return;
  }
  let found = false;
  for (const key of ROW_ARRAY_KEYS) {
    if (node[key] !== undefined) {
      found = true;
      collectRows(node[key], output, depth + 1);
    }
  }
  if (found) return;
  const entries = Object.entries(node);
  if (entries.length > 0 && entries.every(([key, value]) => /^(UI|REQ)-/iu.test(key) && value && typeof value === 'object')) {
    for (const [key, value] of entries) output.push({ ...value, id: value.id ?? key });
  }
}

function targetsOf(raw) {
  const targets = [];
  const seen = new Set();
  const add = (kind, id) => {
    const normalized = normalizeId(id);
    if (!normalized) return;
    const effectiveKind = inferKind(normalized) ?? kind;
    if (!effectiveKind) return;
    const key = `${effectiveKind}:${normalized}`;
    if (seen.has(key)) return;
    seen.add(key);
    targets.push({ kind: effectiveKind, id: normalized });
  };
  const explicitKind = normalizeKind(raw.kind ?? raw.type ?? raw.recordKind);
  for (const value of Array.isArray(raw.uiIds) ? raw.uiIds : [raw.uiIds]) {
    if (value) add('ui', value);
  }
  for (const value of Array.isArray(raw.reqIds) ? raw.reqIds : [raw.reqIds]) {
    if (value) add('req', value);
  }
  for (const value of Array.isArray(raw.uiId) ? raw.uiId : [raw.uiId]) {
    if (value) add('ui', value);
  }
  for (const value of Array.isArray(raw.reqId) ? raw.reqId : [raw.reqId]) {
    if (value) add('req', value);
  }
  for (const value of Array.isArray(raw.targetId) ? raw.targetId : [raw.targetId]) {
    if (value) add(explicitKind, value);
  }
  if (raw.target && typeof raw.target === 'object') {
    add(normalizeKind(raw.target.kind), raw.target.id);
  }
  if (raw.id) add(explicitKind, raw.id);
  if (raw.rowId) add(explicitKind, raw.rowId);
  if (raw.ids) for (const id of Array.isArray(raw.ids) ? raw.ids : [raw.ids]) add(explicitKind, id);
  for (const value of Array.isArray(raw.ui) ? raw.ui : [raw.ui]) {
    if (typeof value === 'string' && /^UI-/iu.test(value)) add('ui', value);
  }
  for (const value of Array.isArray(raw.req) ? raw.req : [raw.req]) {
    if (typeof value === 'string' && /^REQ-/iu.test(value)) add('req', value);
  }
  if (targets.length === 0 && raw.id) {
    // 无前缀且无 kind 的 id 保留，由校验器报告 unknown，避免静默丢弃。
    targets.push({ kind: explicitKind ?? 'unknown', id: String(raw.id).trim() });
  }
  return targets;
}

export function normalizeMatrixRow(raw, file, index) {
  const status = statusOf(raw);
  return {
    raw,
    file,
    index,
    targets: targetsOf(raw),
    status,
    domain: raw.domain ?? raw.area ?? raw.screen ?? raw.section ?? null,
    title: raw.title ?? raw.name ?? null,
  };
}

export function loadMatrix(root, matrixDir) {
  const files = walkFiles(matrixDir, { match: (file) => file.toLowerCase().endsWith('.json') });
  const rows = [];
  const errors = [];
  const fileStats = [];
  for (const absolute of files) {
    const relative = relativePath(root, absolute);
    try {
      const json = readJsonFile(absolute);
      const rawRows = [];
      collectRows(json, rawRows);
      for (let index = 0; index < rawRows.length; index += 1) {
        rows.push(normalizeMatrixRow(rawRows[index], relative, index));
      }
      fileStats.push({ file: relative, rows: rawRows.length });
    } catch (error) {
      errors.push({ file: relative, message: error.message });
      fileStats.push({ file: relative, rows: 0, error: error.message });
    }
  }
  return { files: files.map((file) => relativePath(root, file)), fileStats, rows, errors };
}

export function loadInventories(root, inventoryDir) {
  const uiFile = path.join(inventoryDir, 'ui-inventory.json');
  const reqFile = path.join(inventoryDir, 'req-inventory.json');
  if (!fs.existsSync(uiFile)) throw new Error(`缺少 UI 清单：${relativePath(root, uiFile)}`);
  if (!fs.existsSync(reqFile)) throw new Error(`缺少需求清单：${relativePath(root, reqFile)}`);
  const uiJson = readJsonFile(uiFile);
  const reqJson = readJsonFile(reqFile);
  const uiItems = (uiJson.elements ?? []).map((element) => ({
    ...element,
    id: normalizeId(element.id),
  }));
  const reqItems = (reqJson.requirements ?? []).map((requirement) => ({
    ...requirement,
    id: normalizeId(requirement.id),
  }));
  return {
    ui: {
      file: relativePath(root, uiFile),
      meta: uiJson.meta ?? null,
      summary: uiJson.summary ?? null,
      items: uiItems,
    },
    req: {
      file: relativePath(root, reqFile),
      meta: reqJson.meta ?? null,
      summary: reqJson.summary ?? null,
      items: reqItems,
    },
  };
}
