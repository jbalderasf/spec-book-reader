import type { ItemReference, SpecbookItem } from './types/extraction.types';

function countNonNull(item: SpecbookItem): number {
  return Object.values(item).filter((v) => v !== null && v !== undefined).length;
}

function dedupStrings(arr: string[]): string[] {
  return [...new Set(arr.filter(Boolean))];
}

function dedupRefs(refs: ItemReference[]): ItemReference[] {
  const seen = new Set<string>();
  return refs.filter((r) => {
    if (seen.has(r.itemId)) return false;
    seen.add(r.itemId);
    return true;
  });
}

function mergeGroup(items: SpecbookItem[]): SpecbookItem {
  // Richest version first — ensures first-non-null picks best data
  const sorted = [...items].sort((a, b) => countNonNull(b) - countNonNull(a));
  const base: SpecbookItem = { ...sorted[0] };

  const scalarFields: (keyof SpecbookItem)[] = [
    'itemName',
    'specType',
    'projectName',
    'projectNumber',
    'areaName',
    'issueDate',
    'status',
    'statusDate',
    'revisions',
    'preparedBy',
    'designFirm',
    'itemQuantity',
    'itemQuantityLocations',
    'scheduleCategory',
    'manufacturer',
    'source',
    'modelNumber',
    'modelName',
    'description',
    'dimensions',
    'colorFinish',
    'notes',
    'codes',
    'fabric',
    'casegood',
    'sourceFile',
  ];

  for (const item of sorted.slice(1)) {
    for (const field of scalarFields) {
      if (base[field] == null && item[field] != null) {
        (base as unknown as Record<string, unknown>)[field] = item[field];
      }
    }
    base.pages = [...new Set([...(base.pages ?? []), ...(item.pages ?? [])])].sort(
      (a, b) => a - b,
    );
    base.instructions = dedupStrings([...(base.instructions ?? []), ...(item.instructions ?? [])]);
    base.requiredApprovals = dedupStrings([...(base.requiredApprovals ?? []), ...(item.requiredApprovals ?? [])]);
    base.references = dedupRefs([...(base.references ?? []), ...(item.references ?? [])]);
  }

  return base;
}

export function deduplicateItems(items: SpecbookItem[]): SpecbookItem[] {
  const byId = new Map<string, SpecbookItem[]>();
  const nullIdItems: SpecbookItem[] = [];

  for (const item of items) {
    if (!item.itemId) {
      nullIdItems.push(item);
    } else {
      const group = byId.get(item.itemId) ?? [];
      group.push(item);
      byId.set(item.itemId, group);
    }
  }

  const result: SpecbookItem[] = [];

  for (const group of byId.values()) {
    result.push(group.length === 1 ? group[0] : mergeGroup(group));
  }

  const seen = new Set<string>();
  for (const item of nullIdItems) {
    const key = JSON.stringify(item, Object.keys(item as object).sort());
    if (!seen.has(key)) {
      seen.add(key);
      result.push(item);
    }
  }

  return result;
}
