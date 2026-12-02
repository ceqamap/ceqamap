import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STATUSES } from '../../../packages/shared/src/index.ts';
import { areaLayers } from './areaLayers.ts';

/** MapLibre reads [op, a, b] with no array operand as an old-style filter (property name, value). */
function hasLegacyComparison(f: unknown): boolean {
  if (!Array.isArray(f)) return false;
  const [op, a, b] = f;
  if (['==', '!=', '<', '<=', '>', '>='].includes(op) && f.length === 3 && !Array.isArray(a) && !Array.isArray(b)) {
    return true;
  }
  return f.some(hasLegacyComparison);
}

test('area layer filters are all expressions, however the legend is set', () => {
  const stages = STATUSES.map((s) => s.id);
  for (const marks of [[], ['approx'], ['exact', 'intersection', 'approx']] as const) {
    for (const layer of areaLayers({ mode: 'light', stages, marks: [...marks] })) {
      if ('filter' in layer) assert.equal(hasLegacyComparison(layer.filter), false, `${layer.id} with ${marks}`);
    }
  }
});

test('hiding approximate locations hides the area dots and badges', () => {
  const layers = areaLayers({ mode: 'light', stages: STATUSES.map((s) => s.id), marks: ['exact', 'intersection'] });
  const filterOf = (id: string) => JSON.stringify((layers.find((l) => l.id === id) as { filter?: unknown }).filter);
  const none = JSON.stringify(['==', ['literal', 1], 0]);
  for (const id of ['areas-dots', 'areas-badges', 'areas-badge-inner', 'areas-badge-count', 'areas-badge-name']) {
    assert.equal(filterOf(id), none, id);
  }
});
