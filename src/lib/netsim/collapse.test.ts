import { describe, expect, it } from 'vitest';
import { applyCollapsedVisibility, collapsedSummaries, COLLAPSED_SIZE, toggleCollapsed, visibleAncestor, type CollapsibleNode } from './collapse';

const node = (id: string, type: string, x: number, y: number, width?: number, height?: number, parentId?: string): CollapsibleNode => ({
  id,
  type,
  parentId,
  position: { x, y },
  width,
  height,
  data: { name: id },
});

/** Two VNets side by side and one below, each with a subnet and a VM; an NSG on vnet A's subnet. */
function grid(): CollapsibleNode[] {
  return [
    node('a', 'vnet', 0, 0, 600, 400),
    node('a-snet', 'subnet', 20, 70, 250, 170, 'a'),
    node('a-vm', 'vm', 73, 56, undefined, undefined, 'a-snet'),
    node('b', 'vnet', 720, 0, 600, 400),
    node('b-snet', 'subnet', 20, 70, 250, 170, 'b'),
    node('c', 'vnet', 0, 520, 600, 400),
    node('nsg', 'nsg', 0, 1100),
  ];
}
const edges = [{ type: 'association', source: 'nsg', target: 'a-snet' }];
const byId = (list: CollapsibleNode[]) => new Map(list.map((n) => [n.id, n]));

describe('collapsing', () => {
  it('collapses a VNet, hides its contents and closes the gap', () => {
    const result = byId(toggleCollapsed(grid(), 'a', edges));
    expect(result.get('a')).toMatchObject({ width: COLLAPSED_SIZE.vnet.width, height: COLLAPSED_SIZE.vnet.height });
    expect(result.get('a')!.data).toMatchObject({ collapsed: true, expandedSize: { width: 600, height: 400 } });
    expect(result.get('a-snet')!.hidden).toBe(true);
    expect(result.get('a-vm')!.hidden).toBe(true);
    // Its NSG only serves hidden subnets, so it hides too.
    expect(result.get('nsg')!.hidden).toBe(true);
    // b moves left by the width change; c stays because b keeps the row 400 tall.
    expect(result.get('b')!.position.x).toBe(720 - (600 - COLLAPSED_SIZE.vnet.width));
    expect(result.get('c')!.position.y).toBe(520);
  });

  it('expanding restores size and positions', () => {
    const collapsed = toggleCollapsed(grid(), 'a', edges);
    const expanded = byId(toggleCollapsed(collapsed, 'a', edges));
    expect(expanded.get('a')).toMatchObject({ width: 600, height: 400 });
    expect(expanded.get('a')!.data.collapsed).toBeUndefined();
    expect(expanded.get('b')!.position).toEqual({ x: 720, y: 0 });
    expect(expanded.get('a-vm')!.hidden).toBe(false);
    expect(expanded.get('nsg')!.hidden).toBe(false);
  });

  it('pushes the rows below down when a row gets taller', () => {
    let list = toggleCollapsed(grid(), 'a', edges);
    list = toggleCollapsed(list, 'b', edges);
    const rowsUp = byId(list);
    // Both VNets in the first row are collapsed, so the second row moves up.
    expect(rowsUp.get('c')!.position.y).toBe(520 - (400 - COLLAPSED_SIZE.vnet.height));
    const reopened = byId(toggleCollapsed(list, 'b', edges));
    expect(reopened.get('c')!.position.y).toBe(520);
  });

  it('collapsing a subnet resizes its VNet', () => {
    const result = byId(toggleCollapsed(grid(), 'a-snet', edges));
    expect(result.get('a-snet')).toMatchObject({ width: COLLAPSED_SIZE.subnet.width, height: COLLAPSED_SIZE.subnet.height });
    expect(result.get('a')!.height).toBe(400 - (170 - COLLAPSED_SIZE.subnet.height));
    expect(result.get('a-vm')!.hidden).toBe(true);
  });

  it('summarises and resolves what a collapsed container hides', () => {
    const list = toggleCollapsed(grid(), 'a', edges);
    expect(collapsedSummaries(list).get('a')).toEqual({ subnets: 1, resources: 1, kinds: [['vm', 1]] });
    expect(visibleAncestor(byId(list), 'a-vm')).toBe('a');
    expect(visibleAncestor(byId(list), 'b-snet')).toBe('b-snet');
  });

  it('keeps unchanged nodes identical', () => {
    const list = grid();
    const result = applyCollapsedVisibility(list, edges);
    result.forEach((n, i) => expect(n).toBe(list[i]));
  });
});
