import { buildAxes } from '../CellGrid.jsx';

describe('buildAxes', () => {
  it('never includes "none" in dsList or techniqueList, even when direct-use cells are present', () => {
    const grid = [
      { cell: 'array::two pointers', primary_ds: 'array', primary_technique: 'two pointers' },
      { cell: 'array::none', primary_ds: 'array', primary_technique: 'none' },
      { cell: 'none::math', primary_ds: 'none', primary_technique: 'math' },
    ];

    const { dsList, techniqueList } = buildAxes(grid);

    expect(dsList).not.toContain('none');
    expect(techniqueList).not.toContain('none');
    expect(dsList).toEqual(['array']);
    expect(techniqueList).toEqual(['math', 'two pointers']);
  });

  it('is unaffected when there are no direct-use cells at all', () => {
    const grid = [
      { cell: 'array::two pointers', primary_ds: 'array', primary_technique: 'two pointers' },
      { cell: 'graph::depth-first search', primary_ds: 'graph', primary_technique: 'depth-first search' },
    ];

    const { dsList, techniqueList } = buildAxes(grid);

    expect(dsList).toEqual(['array', 'graph']);
    expect(techniqueList).toEqual(['depth-first search', 'two pointers']);
  });

  it('returns empty lists for an empty grid', () => {
    expect(buildAxes([])).toEqual({ dsList: [], techniqueList: [] });
  });
});
