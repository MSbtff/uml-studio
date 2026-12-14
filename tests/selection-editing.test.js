'use strict';

const assert = require('node:assert/strict');
const {
  REQUIRED_FUNCTIONS,
  REQUIRED_VALUES,
  CLONED_MODEL_LIST_FIELDS,
  CLONED_MODEL_STRUCTURED_FIELDS,
  MODEL_REFERENCE_FIELDS,
  PASTE_OFFSET,
  create,
} = require('../dist/browser/editor/selection-editing.js');
const { GRID, snap } = require('../dist/browser/canvas/canvas-geometry.js');
const { sequenceLifelineTop } = require('../dist/browser/canvas/sequence-layout.js');

function harness(overrides = {}) {
  let idSeq = 1;
  const diagram = overrides.diagram || { id: 'd1', type: 'class', name: 'D', elements: [], relations: [] };
  const state = {
    diagrams: [diagram, ...(overrides.extraDiagrams || [])],
    activeId: diagram.id,
    models: overrides.models || {},
    projectId: 'test-project',
    selection: [],
    selectedId: null,
    tool: 'select',
  };
  const log = { status: [], render: [], snapshots: 0, confirmations: [], confirmResult: true };
  const dg = () => state.diagrams.find(d => d.id === state.activeId);
  const byId = id => dg().elements.find(e => e.id === id);
  const relById = id => dg().relations.find(r => r.id === id);
  const childViews = (parentId, d = dg()) => d.elements.filter(e => e.parentId === parentId);
  const descendantViews = (parentId, d = dg()) => {
    const out = [];
    const visit = id => childViews(id, d).forEach(child => { out.push(child); visit(child.id); });
    visit(parentId);
    return out;
  };
  const deps = {
    adoptView: view => {
      if (!view.modelId) {
        const id = 'm' + (idSeq++);
        state.models[id] = { id, kind: view.kind, name: view.name || '' };
        view.modelId = id;
      }
      return view;
    },
    byId,
    confirmAction: message => {
      log.confirmations.push(message);
      return log.confirmResult;
    },
    descendantViews,
    dg,
    diagramAllowsElementKind: (type, kind) => !(type === 'class' && kind === 'lifeline'),
    flashStatus: message => { log.status.push(message); },
    isMsg: kind => kind?.startsWith('msg-'),
    modelUid: () => 'm' + (idSeq++),
    moveViewTree: (view, dx, dy, origins, grid) => {
      [view, ...descendantViews(view.id)].forEach(node => {
        const origin = origins && origins.get(node.id);
        node.x = Math.max(0, snap((origin ? origin.x : node.x) + dx, grid));
        node.y = Math.max(0, snap((origin ? origin.y : node.y) + dy, grid));
      });
    },
    relById,
    render: () => { log.render.push('canvas'); },
    renderAll: () => { log.render.push('all'); },
    renderProps: () => { log.render.push('props'); },
    rootViews: views => {
      const selected = new Set(views.map(e => e.id));
      return views.filter(view => {
        let parent = byId(view.parentId);
        while (parent) {
          if (selected.has(parent.id)) return false;
          parent = byId(parent.parentId);
        }
        return true;
      });
    },
    setSelection: ids => { state.selection = ids; state.selectedId = ids.length === 1 ? ids[0] : null; },
    sequenceLifelineTop,
    snap,
    snapshot: () => { log.snapshots += 1; },
    switchDiagram: id => {
      state.activeId = id;
      state.selection = [];
      state.selectedId = null;
      log.render.push('all');
      return true;
    },
    syncRelationModel: (relation, d) => {
      const model = state.models[relation.modelId];
      if (!model || !d) return;
      const from = d.elements.find(e => e.id === relation.from);
      const to = d.elements.find(e => e.id === relation.to);
      model.fromModelId = from ? from.modelId : null;
      model.toModelId = to ? to.modelId : null;
    },
    uid: () => 'e' + (idSeq++),
    state,
    GRID,
    ...overrides.deps,
  };
  return { deps, state, diagram, dg, byId, log, editing: create(deps) };
}

const view = (id, kind, extra = {}) => ({ id, kind, modelId: 'model-' + id, x: 0, y: 0, w: 80, h: 40, name: id, ...extra });

assert.ok(Object.isFrozen(REQUIRED_FUNCTIONS));
assert.ok(Object.isFrozen(REQUIRED_VALUES));
assert.ok(Object.isFrozen(CLONED_MODEL_LIST_FIELDS));
assert.ok(Object.isFrozen(CLONED_MODEL_STRUCTURED_FIELDS));
assert.ok(Object.isFrozen(MODEL_REFERENCE_FIELDS));
assert.equal(PASTE_OFFSET, 24);
assert.ok(CLONED_MODEL_LIST_FIELDS.includes('columns'));
assert.ok(CLONED_MODEL_STRUCTURED_FIELDS.includes('erdIndexes'));
assert.ok(MODEL_REFERENCE_FIELDS.includes('classifierModelId'));

assert.throws(() => create(), /Selection Editing 의존성이 없습니다/);
assert.throws(() => create({}), /adoptView/);
{
  const { deps } = harness();
  const { state: _state, ...withoutState } = deps;
  assert.throws(() => create(withoutState), /state/);
  assert.throws(() => create({ ...deps, state: { selection: null } }), /state\.selection/);
  assert.throws(() => create({ ...deps, GRID: null }), /GRID/);
}
{
  const { editing } = harness();
  assert.ok(Object.isFrozen(editing));
  assert.equal(editing.hasClipboard(), false);
}

{
  const h = harness({
    diagram: {
      id: 'd1', type: 'class', name: 'D', relations: [],
      elements: [view('a', 'class'), view('b', 'class', { x: 100 })],
    },
  });
  h.editing.selectAllViews();
  assert.deepEqual(h.state.selection, ['a', 'b']);
  assert.ok(h.log.render.includes('canvas'));
}
{
  const h = harness({
    diagram: {
      id: 'd1', type: 'class', name: 'D', relations: [],
      elements: [
        view('parent', 'class', { x: 100, y: 100 }),
        view('child', 'part', { x: 120, y: 120, parentId: 'parent' }),
      ],
    },
  });
  assert.equal(h.editing.moveSelectionByKey('ArrowRight', false), false, '선택이 없으면 움직이지 않습니다');
  h.state.selection = ['parent', 'child'];
  assert.equal(h.editing.moveSelectionByKey('ArrowRight', false), true);
  assert.equal(h.byId('parent').x, 101, '기본 이동은 1px이며 그리드 스냅에 먹히면 안 됩니다');
  assert.equal(h.byId('child').x, 121, '자손도 함께 움직입니다');
  h.editing.moveSelectionByKey('ArrowLeft', false);
  assert.equal(h.byId('parent').x, 100, '되돌리는 것도 1px입니다');
  assert.equal(h.editing.moveSelectionByKey('ArrowDown', true), true);
  assert.equal(h.byId('parent').y, snap(100 + GRID), 'coarse 이동은 그리드에 맞춥니다');
  assert.equal(h.byId('parent').x, snap(100), '그리드 이동은 어긋난 축도 정렬합니다');
  assert.equal(h.log.snapshots, 3);
}

{
  const h = harness({
    diagram: {
      id: 'd1', type: 'class', name: 'D',
      elements: [view('a', 'class'), view('b', 'class', { x: 200 }), view('c', 'class', { x: 400 })],
      relations: [
        { id: 'r1', kind: 'association', modelId: 'model-r1', from: 'a', to: 'b' },
        { id: 'r2', kind: 'association', modelId: 'model-r2', from: 'b', to: 'c' },
      ],
    },
    models: {
      'model-a': { id: 'model-a', kind: 'class', name: 'A', classifierModelId: 'model-shared' },
      'model-b': { id: 'model-b', kind: 'class', name: 'B' },
      'model-c': { id: 'model-c', kind: 'class', name: 'C' },
      'model-r1': { id: 'model-r1', kind: 'association', name: '' },
      'model-r2': { id: 'model-r2', kind: 'association', name: '' },
      'model-shared': { id: 'model-shared', kind: 'class', name: 'Shared' },
    },
  });
  assert.equal(h.editing.copySelection(), false, '선택이 없으면 복사하지 않습니다');
  assert.equal(h.editing.hasClipboard(), false);

  h.state.selection = ['a', 'b'];
  assert.equal(h.editing.copySelection(), true);
  assert.equal(h.editing.hasClipboard(), true);
  assert.match(h.log.status.at(-1), /요소 2개 \(관계 1개 포함\) 복사됨/,
    '양 끝이 모두 선택된 관계만 함께 복사됩니다');

  h.state.selection = ['a'];
  h.editing.copySelection();
  assert.match(h.log.status.at(-1), /"a" 복사됨/);
}
{
  const h = harness({
    diagram: {
      id: 'd1', type: 'class', name: 'D',
      elements: [view('a', 'class'), view('b', 'class')],
      relations: [{ id: 'r1', kind: 'association', modelId: 'model-r1', from: 'a', to: 'b' }],
    },
  });
  h.state.selection = ['r1'];
  h.state.selectedId = 'r1';
  assert.equal(h.editing.copySelection(), false);
  assert.match(h.log.status.at(-1), /관계\(선\)는 단독으로 복사할 수 없습니다/);
}
{
  const h = harness({
    diagram: {
      id: 'd1', type: 'state', name: 'S', relations: [],
      elements: [
        view('cs', 'compositestate'),
        view('r1', 'region', { parentId: 'cs' }),
        view('inner', 'state', { parentId: 'r1' }),
      ],
    },
  });
  h.state.selection = ['r1'];
  assert.deepEqual(h.editing.expandedElementSelection().map(v => v.id).sort(), ['cs', 'inner', 'r1']);
}
{
  const h = harness({
    diagram: {
      id: 'd1', type: 'timing', name: 'T', relations: [],
      elements: [
        view('seg', 'timesegment'),
        view('tc', 'timeconstraint', { constrainedViewId: 'seg' }),
        view('other', 'timesegment'),
      ],
    },
  });
  h.state.selection = ['seg'];
  assert.equal(h.editing.copySelection(), true);
  assert.match(h.log.status.at(-1), /요소 2개/);
}

{
  const h = harness({
    diagram: {
      id: 'd1', type: 'class', name: 'D',
      elements: [view('a', 'class', { x: 100, y: 100 }), view('b', 'class', { x: 300, y: 100 })],
      relations: [{ id: 'r1', kind: 'association', modelId: 'model-r1', from: 'a', to: 'b' }],
    },
    models: {
      'model-a': { id: 'model-a', kind: 'class', name: 'A' },
      'model-b': { id: 'model-b', kind: 'class', name: 'B' },
      'model-r1': { id: 'model-r1', kind: 'association', name: '' },
    },
  });
  h.editing.pasteClipboard();
  assert.equal(h.log.status.at(-1), '클립보드가 비어 있습니다');

  h.state.selection = ['a', 'b'];
  h.editing.copySelection();
  h.editing.pasteClipboard();
  assert.equal(h.diagram.elements.length, 4);
  assert.equal(h.diagram.relations.length, 2, '관계도 함께 붙여넣습니다');
  const pasted = h.diagram.elements.slice(2);
  assert.equal(pasted[0].x, snap(100 + PASTE_OFFSET), '붙여넣기는 오프셋을 줍니다');
  assert.deepEqual(h.state.selection, pasted.map(e => e.id), '붙여넣은 요소가 선택됩니다');
  assert.equal(pasted[0].modelId, 'model-a', '같은 프로젝트에서는 모델을 공유합니다');
  const newRelation = h.diagram.relations[1];
  assert.equal(newRelation.from, pasted[0].id);
  assert.equal(newRelation.to, pasted[1].id);
  assert.notEqual(newRelation.id, 'r1');

  h.editing.pasteClipboard();
  assert.equal(h.diagram.elements.at(-2).x, snap(100 + PASTE_OFFSET * 2));
}
{
  const h = harness({
    diagram: {
      id: 'd1', type: 'erd', name: 'E', relations: [],
      elements: [view('t', 'entity', { x: 0, y: 0 })],
    },
    models: { 'model-t': {
      id: 'model-t', kind: 'entity', name: 'TB_USER', columns: ['PK id: VARCHAR2(50)'],
      erdColumnDetails: { id: { defaultValue: '1' } },
      erdIndexes: [{ kind: 'index', name: 'id_idx', columns: [{ name: 'id', order: '' }] }],
    } },
  });
  h.state.selection = ['t'];
  h.editing.copySelection();
  h.editing.pasteClipboard();
  const pasted = h.diagram.elements[1];
  assert.notEqual(pasted.modelId, 'model-t', 'ERD 테이블은 새 모델을 받습니다');
  const clone = h.state.models[pasted.modelId];
  assert.equal(clone.name, 'TB_USER');
  assert.notEqual(clone.columns, h.state.models['model-t'].columns, '열 배열도 복제해야 원본이 안전합니다');
  clone.columns.push('NN name: VARCHAR2(50)');
  clone.erdColumnDetails.id.defaultValue = '2';
  clone.erdIndexes[0].columns[0].name = 'other';
  assert.equal(h.state.models['model-t'].columns.length, 1, '복사본을 고쳐도 원본은 그대로입니다');
  assert.equal(h.state.models['model-t'].erdColumnDetails.id.defaultValue, '1');
  assert.equal(h.state.models['model-t'].erdIndexes[0].columns[0].name, 'id');
  assert.match(h.log.status.at(-1), /테이블 1개를 독립 모델로 붙여넣었습니다/);
}
{
  const h = harness({
    diagram: {
      id: 'd1', type: 'sequence', name: 'S', relations: [],
      elements: [view('l', 'lifeline', { x: 40, y: 32 })],
    },
    models: {
      'model-l': { id: 'model-l', kind: 'lifeline', name: ':CanvasView', classifierModelId: 'model-c' },
      'model-c': { id: 'model-c', kind: 'class', name: 'CanvasView', attributes: ['+ id: String'] },
    },
  });
  h.state.selection = ['l'];
  h.editing.copySelection();
  h.editing.pasteClipboard();
  const pasted = h.diagram.elements[1];
  assert.notEqual(pasted.modelId, 'model-l', '라이프라인 복사본은 새 모델을 받습니다');
  const clone = h.state.models[pasted.modelId];
  clone.name = 'COPY_RENAMED';
  assert.equal(h.state.models['model-l'].name, ':CanvasView',
    '복사본 이름을 바꿔도 원본 라이프라인은 그대로여야 합니다');
  assert.equal(clone.classifierModelId, 'model-c',
    '라이프라인이 가리키는 분류자는 여전히 같은 Class여야 합니다');
  assert.equal(Object.values(h.state.models).filter(model => model.kind === 'class').length, 1,
    '라이프라인을 복사했다고 Class 모델이 복제되면 안 됩니다');
  assert.match(h.log.status.at(-1), /라이프라인 1개를 독립 모델로 붙여넣었습니다/);
}
{
  const fragment = { id: 'model-f', kind: 'fragment', name: 'Fragment', operator: 'alt',
    condition: '[fallback]', operands: ['[success]', '[else]'] };
  const h = harness({
    diagram: { id: 'd1', type: 'sequence', elements: [view('f', 'fragment')], relations: [] },
    models: { [fragment.id]: fragment },
  });
  h.state.selection = ['f'];
  h.editing.copySelection();
  h.editing.pasteClipboard();
  h.editing.pasteClipboard();
  h.state.selection = ['f'];
  h.editing.duplicateSelection();

  const ids = h.diagram.elements.map(element => element.modelId);
  assert.equal(new Set(ids).size, 4);
  const copies = ids.slice(1).map(id => h.state.models[id]);
  copies.forEach(copy => assert.deepEqual(copy, { ...fragment, id: copy.id }));
  copies[0].operator = 'opt';
  copies[0].condition = '[new condition]';
  copies[0].operands[0] = '[new guard]';
  for (const model of [fragment, ...copies.slice(1)]) {
    assert.equal(model.operator, 'alt');
    assert.equal(model.condition, '[fallback]');
    assert.deepEqual(model.operands, ['[success]', '[else]']);
  }
  h.editing.cutSelection();
  h.editing.pasteClipboard();
  assert.equal(h.diagram.elements.at(-1).modelId, ids.at(-1));
}
{
  const h = harness({
    diagram: {
      id: 'd1', type: 'sequence', name: 'S', relations: [],
      elements: [view('l', 'lifeline', { x: 40, y: 32 })],
    },
    models: { 'model-l': { id: 'model-l', kind: 'lifeline', name: ':CanvasView' } },
  });
  h.state.selection = ['l'];
  h.editing.cutSelection();
  h.editing.pasteClipboard();
  assert.equal(h.diagram.elements[0].modelId, 'model-l', '잘라내기 후 붙여넣기는 같은 모델을 유지합니다');
}
{
  const h = harness({
    diagram: {
      id: 'd1', type: 'object', name: 'O', relations: [],
      elements: [
        view('o', 'object', { x: 0, y: 0 }),
        view('n', 'nodeinstance', { x: 200, y: 0 }),
      ],
    },
    models: {
      'model-o': { id: 'model-o', kind: 'object', name: 'canvasView', classifierModelId: 'model-c' },
      'model-n': { id: 'model-n', kind: 'nodeinstance', name: 'appServer' },
      'model-c': { id: 'model-c', kind: 'class', name: 'CanvasView' },
    },
  });
  h.state.selection = ['o', 'n'];
  h.editing.copySelection();
  h.editing.pasteClipboard();
  const pasted = h.diagram.elements.slice(2);
  assert.equal(pasted.length, 2);
  assert.notEqual(pasted[0].modelId, 'model-o', '인스턴스 복사본은 새 모델을 받습니다');
  assert.notEqual(pasted[1].modelId, 'model-n');
  h.state.models[pasted[0].modelId].name = 'RENAMED';
  assert.equal(h.state.models['model-o'].name, 'canvasView', '복사본을 고쳐도 원본 인스턴스는 그대로입니다');
  assert.equal(h.state.models[pasted[0].modelId].classifierModelId, 'model-c',
    '인스턴스가 가리키는 Class는 계속 공유해야 합니다');
  assert.equal(Object.values(h.state.models).filter(model => model.kind === 'class').length, 1);
  assert.match(h.log.status.at(-1), /^인스턴스 2개를 독립 모델로 붙여넣었습니다$/,
    '라벨이 같은 종류는 하나로 합쳐 세야 합니다');
}
{
  const h = harness({
    diagram: {
      id: 'd1', type: 'deployment', name: 'D', relations: [],
      elements: [
        view('n', 'node', { x: 0, y: 0 }),
        view('a', 'artifact', { x: 200, y: 0 }),
      ],
    },
    models: {
      'model-n': { id: 'model-n', kind: 'node', name: 'Client PC', stereotype: 'device' },
      'model-a': { id: 'model-a', kind: 'artifact', name: 'app.war' },
    },
  });
  h.state.selection = ['n', 'a'];
  h.editing.copySelection();
  h.editing.pasteClipboard();
  const pasted = h.diagram.elements.slice(2);
  assert.notEqual(pasted[0].modelId, 'model-n', 'Node 복사본은 새 모델을 받습니다');
  h.state.models[pasted[0].modelId].name = 'Server PC';
  assert.equal(h.state.models['model-n'].name, 'Client PC', '복사본 이름을 바꿔도 원본 Node는 그대로입니다');
  assert.equal(h.state.models[pasted[0].modelId].stereotype, 'device', '나머지 속성은 그대로 복제됩니다');
  assert.match(h.log.status.at(-1), /^노드 1개, 아티팩트 1개를 독립 모델로 붙여넣었습니다$/,
    '라벨이 다른 종류는 각각 세어 알려야 합니다');
}
{
  const h = harness({
    diagram: {
      id: 'd1', type: 'class', name: 'C', relations: [],
      elements: [view('c', 'class', { x: 0, y: 0 })],
    },
    models: { 'model-c': { id: 'model-c', kind: 'class', name: 'CanvasView' } },
  });
  h.state.selection = ['c'];
  h.editing.copySelection();
  h.editing.pasteClipboard();
  assert.equal(h.diagram.elements[1].modelId, 'model-c',
    '두 다이어그램에 보이는 Class는 하나의 Class여야 합니다');
  assert.doesNotMatch(h.log.status.at(-1) || '', /독립 모델/);
}
{
  const h = harness({
    diagram: {
      id: 'd1', type: 'class', name: 'D', relations: [],
      elements: [
        view('p', 'class', { x: 0, y: 0 }),
        view('c', 'part', { x: 10, y: 10, parentId: 'p' }),
        view('lonely', 'part', { x: 500, y: 0, parentId: 'missing' }),
      ],
    },
  });
  h.state.selection = ['p'];
  h.editing.copySelection();
  h.editing.pasteClipboard();
  const [newParent, newChild] = h.diagram.elements.slice(3);
  assert.equal(newChild.parentId, newParent.id);

  h.state.selection = ['lonely'];
  h.editing.copySelection();
  h.editing.pasteClipboard();
  assert.equal(h.diagram.elements.at(-1).parentId, undefined, '없는 부모 참조는 떨어뜨립니다');
}
{
  const h = harness({
    diagram: {
      id: 'd1', type: 'class', name: 'D', relations: [],
      elements: [view('a', 'class'), view('l', 'lifeline')],
    },
    models: {
      'model-a': { id: 'model-a', kind: 'class', name: 'A' },
      'model-l': { id: 'model-l', kind: 'lifeline', name: 'L' },
    },
  });
  h.state.selection = ['a', 'l'];
  h.editing.copySelection();
  h.editing.pasteClipboard();
  assert.equal(h.diagram.elements.length, 3, '맞지 않는 요소는 제외하고 붙여넣습니다');
  assert.ok(h.log.status.some(m => /일부 요소는 이 다이어그램 타입에 맞지 않아 제외되었습니다/.test(m)));
}
{
  const { diagramAllowsElementKind } = require('../dist/browser/model/diagram-registry.js');
  const models = {
    controller: { id: 'controller', kind: 'c4component', c4OwnerModelId: 'api', name: 'Controller' },
    api: { id: 'api', kind: 'c4container', c4OwnerModelId: 'erp', name: 'API' },
    worker: { id: 'worker', kind: 'c4container', c4OwnerModelId: 'erp', name: 'Worker' },
    db: { id: 'db', kind: 'c4container', c4OwnerModelId: 'erp', name: 'DB' },
    foreign: { id: 'foreign', kind: 'c4container', c4OwnerModelId: 'other', name: 'Foreign' },
    erp: { id: 'erp', kind: 'c4system', name: 'ERP' },
  };
  const scope = (id, modelId) => view(id, 'c4container', {
    modelId, c4Boundary: true, c4OwnerModelId: 'erp', x: 0, y: 0, w: 400, h: 320,
  });
  const context = {
    id: 'l1', type: 'c4context',
    elements: [view('system', 'c4system', { modelId: 'erp' })], relations: [],
  };
  const l2 = {
    id: 'l2', type: 'c4container',
    elements: [
      view('db-view', 'c4container', { modelId: 'db', x: 80, y: 80 }),
      view('foreign-view', 'c4container', { modelId: 'foreign', x: 80, y: 80 }),
    ],
    relations: [],
  };
  const l3 = {
    id: 'l3', type: 'c4component',
    elements: [
      scope('api-scope', 'api'),
      view('controller-view', 'c4component', { modelId: 'controller', parentId: 'api-scope' }),
    ],
    relations: [],
  };
  const code = {
    id: 'l4', type: 'c4code', name: 'Controller Code',
    elements: [
      view('controller-scope', 'c4component', { modelId: 'controller', c4Boundary: true }),
      view('code-class', 'class', { parentId: 'controller-scope' }),
    ],
    relations: [],
  };
  models['model-code-class'] = { id: 'model-code-class', kind: 'class', name: 'OrderValidator' };
  const worker = { id: 'worker-l3', type: 'c4component', elements: [scope('worker-scope', 'worker')], relations: [] };
  const h = harness({ diagram: l3, extraDiagrams: [l2, worker, context, code], models, deps: { diagramAllowsElementKind } });
  h.state.selection = ['controller-view'];
  h.editing.copySelection();
  h.state.activeId = worker.id;
  h.editing.pasteClipboard();
  const copied = worker.elements.at(-1);
  assert.notEqual(copied.modelId, 'controller');
  assert.equal(copied.parentId, 'worker-scope');
  assert.equal(models[copied.modelId].c4OwnerModelId, 'worker');

  h.state.activeId = l2.id;
  h.state.selection = ['db-view', 'foreign-view'];
  h.editing.copySelection();
  h.state.activeId = l3.id;
  h.editing.pasteClipboard();
  assert.equal(l3.elements.length, 3);
  assert.equal(l3.elements.at(-1).modelId, 'db');
  assert.equal(l3.elements.at(-1).parentId, undefined);
  assert.ok(l3.elements.at(-1).y >= l3.elements[0].h);

  h.state.activeId = context.id;
  h.state.selection = ['system'];
  h.log.confirmResult = false;
  const snapshotsBeforeDeletion = h.log.snapshots;
  h.editing.deleteFromModel();
  assert.ok(models.controller);
  assert.equal(h.log.snapshots, snapshotsBeforeDeletion);
  assert.match(h.log.confirmations.at(-1), /다이어그램 전체 삭제/);
  assert.match(h.log.confirmations.at(-1), /Controller Code · 관계선 0개 · 다이어그램 전체 삭제/);
  h.log.confirmResult = true;
  h.editing.deleteFromModel();
  assert.equal(h.log.snapshots, snapshotsBeforeDeletion + 1);
  assert.deepEqual(h.state.diagrams.map(diagram => diagram.id), [l2.id, context.id]);
  assert.equal(models.api, undefined);
  assert.equal(models.controller, undefined);
  assert.equal(models[copied.modelId], undefined);
  assert.ok(models.foreign);
  assert.ok(models['model-code-class']);
}

{
  const scope = {
    id: 'scoped', type: 'c4component', name: 'API Components',
    elements: [view('api-scope', 'c4container', { c4Boundary: true, modelId: 'api' })],
    relations: [],
  };
  const other = {
    id: 'other', type: 'c4dynamic', name: 'Other',
    elements: [view('api-scope', 'c4person', { modelId: 'buyer' })],
    relations: [],
  };
  const h = harness({
    diagram: scope,
    models: {
      api: { id: 'api', kind: 'c4container', name: 'API' },
      buyer: { id: 'buyer', kind: 'c4person', name: 'Buyer' },
    },
  });
  h.state.selection = ['api-scope'];
  h.editing.deleteFromModel();
  assert.equal(h.log.snapshots, 0);
  assert.equal(h.log.confirmations.length, 0);
  assert.match(h.log.status.at(-1), /다이어그램이 하나 이상 필요합니다/);
  h.state.diagrams.push(other);
  h.editing.deleteFromModel();
  assert.equal(h.state.activeId, other.id);
  assert.deepEqual(h.state.diagrams, [other]);
  assert.equal(h.state.models.api, undefined);
  assert.equal(h.state.models.buyer.name, 'Buyer');
  assert.equal(other.elements.length, 1);
  assert.match(h.log.confirmations.at(-1), /영향받는 다이어그램 1개 · 삭제될 관계선 0개/);
}

{
  const partner = view('partner', 'c4system', { c4External: true });
  const copiedLandscape = { id: 'second-landscape', type: 'c4landscape', elements: [], relations: [] };
  const context = { id: 'context', type: 'c4context', elements: [], relations: [] };
  const h = harness({
    diagram: { id: 'landscape', type: 'c4landscape', elements: [partner], relations: [] },
    extraDiagrams: [copiedLandscape, context],
    models: { [partner.modelId]: { id: partner.modelId, kind: 'c4system', name: 'Partner' } },
  });
  h.state.selection = [partner.id];
  h.editing.copySelection();
  h.state.activeId = copiedLandscape.id;
  h.editing.pasteClipboard();
  h.state.activeId = context.id;
  h.editing.pasteClipboard();
  assert.equal(copiedLandscape.elements[0].modelId, partner.modelId);
  assert.equal(copiedLandscape.elements[0].c4External, true);
  assert.equal(context.elements[0].modelId, partner.modelId);
  assert.equal(context.elements[0].c4External, undefined);
}

{
  const a = view('a', 'c4system');
  const b = view('b', 'c4system');
  const c = view('c', 'c4system');
  const edge = { id: 'r1', modelId: 'link', kind: 'c4relationship', from: a.id, to: b.id };
  const origin = { id: 'origin', type: 'c4context', elements: [a, b, c], relations: [edge] };
  const destination = { id: 'overview', type: 'c4landscape', elements: [], relations: [] };
  const models = Object.fromEntries([a, b, c, edge].map(({ modelId, kind }) => [modelId, { id: modelId, kind }]));
  const h = harness({ diagram: origin, extraDiagrams: [destination], models });
  h.deps.syncRelationModel(edge, origin);
  h.state.selection = [a.id, b.id];
  h.editing.copySelection();
  edge.to = c.id;
  h.deps.syncRelationModel(edge, origin);
  h.state.activeId = destination.id;
  h.editing.pasteClipboard();
  assert.equal(models.link.toModelId, c.modelId);
  assert.equal(destination.relations.length, 1);
  const pasted = models[destination.relations[0].modelId];
  assert.notEqual(pasted.id, edge.modelId);
  assert.equal(pasted.toModelId, b.modelId);
}

for (const type of ['c4landscape', 'c4context', 'c4container', 'c4component']) {
  const a = view('a', 'c4system');
  const b = view('b', 'c4system');
  const forward = { id: 'r1', modelId: 'forward', kind: 'c4relationship', from: a.id, to: b.id };
  const parallel = { ...forward, id: 'r2', modelId: 'parallel' };
  const reverse = { ...forward, id: 'r3', modelId: 'reverse', from: b.id, to: a.id };
  const origin = {
    id: 'origin', type, elements: [a, b],
    relations: [forward, parallel, reverse, { ...parallel, id: 'legacy-duplicate' }],
  };
  const aCopy = { ...a, id: 'destination-a' };
  const bCopy = { ...b, id: 'destination-b' };
  const existing = { ...forward, id: 'destination-r1', from: aCopy.id, to: bCopy.id };
  const destination = {
    id: 'destination', type, elements: [aCopy, bCopy], relations: [existing],
  };
  const models = Object.fromEntries([a, b, forward, parallel, reverse].map(({ modelId, kind }) =>
    [modelId, { id: modelId, kind, name: 'Same label' }]));
  const h = harness({ diagram: origin, extraDiagrams: [destination], models });
  h.state.selection = [a.id, b.id];
  h.editing.copySelection();
  h.state.activeId = destination.id;
  h.editing.pasteClipboard();
  assert.deepEqual(destination.relations.map(r => r.modelId), ['forward', 'parallel', 'reverse']);
  assert.deepEqual(destination.relations[0], existing);
  const [first, second] = destination.elements.slice(2);
  assert.deepEqual(destination.relations.slice(1).map(r => [r.from, r.to]), [
    [first.id, second.id], [second.id, first.id],
  ]);

  if (type === 'c4landscape' || type === 'c4context') h.state.models = structuredClone(h.state.models);
  h.editing.pasteClipboard();
  assert.deepEqual(destination.relations.map(r => r.modelId), ['forward', 'parallel', 'reverse']);
  assert.deepEqual(Object.keys(h.state.models).sort(), Object.keys(models).sort());

  h.state.projectId = 'another-project';
  h.state.models = structuredClone(h.state.models);
  h.editing.pasteClipboard();
  const imported = destination.relations.slice(3);
  assert.equal(imported.length, 3);
  assert.equal(new Set(imported.map(r => r.modelId)).size, 3);
  assert.ok(imported.every(r => !(r.modelId in models)));
}

{
  const h = harness({
    diagram: { id: 'd1', type: 'class', name: 'D', relations: [], elements: [view('l', 'lifeline')] },
    models: { 'model-l': { id: 'model-l', kind: 'lifeline', name: 'L' } },
    deps: { diagramAllowsElementKind: () => false },
  });
  h.state.selection = ['l'];
  h.editing.copySelection();
  h.editing.pasteClipboard();
  assert.equal(h.log.status.at(-1), '복사한 요소를 이 다이어그램에 붙여넣을 수 없습니다');
  assert.equal(h.diagram.elements.length, 1);
}

{
  const h = harness({
    diagram: {
      id: 'd1', type: 'class', name: 'D', relations: [],
      elements: [view('a', 'class'), view('b', 'class', { x: 200 })],
    },
  });
  h.state.selection = ['a'];
  h.editing.cutSelection();
  assert.equal(h.diagram.elements.length, 1);
  assert.equal(h.diagram.elements[0].id, 'b');
  assert.match(h.log.status.at(-1), /잘라내기 완료 — Ctrl\+V로 붙여넣기/);
  h.editing.pasteClipboard();
  assert.equal(h.diagram.elements.length, 2, '잘라낸 요소를 다시 붙여넣을 수 있습니다');
}
{
  const h = harness({
    diagram: {
      id: 'd1', type: 'class', name: 'D', relations: [],
      elements: [view('a', 'class'), view('b', 'class', { x: 200 })],
    },
    models: {
      'model-a': { id: 'model-a', kind: 'class', name: 'A' },
      'model-b': { id: 'model-b', kind: 'class', name: 'B' },
    },
  });
  h.state.selection = ['a'];
  h.editing.copySelection();
  h.state.selection = ['b'];
  h.editing.duplicateSelection();
  assert.equal(h.diagram.elements.length, 3);
  h.editing.pasteClipboard();
  const restored = h.diagram.elements.at(-1);
  assert.equal(restored.modelId, 'model-a', '클립보드에는 여전히 a가 들어 있어야 합니다');
}

{
  const h = harness({
    diagram: {
      id: 'd1', type: 'class', name: 'D',
      elements: [
        view('p', 'class'), view('c', 'part', { parentId: 'p' }), view('keep', 'class', { x: 400 }),
      ],
      relations: [{ id: 'r1', kind: 'association', modelId: 'model-r1', from: 'p', to: 'keep' }],
    },
  });
  h.editing.deleteSelection();
  assert.equal(h.diagram.elements.length, 3, '선택이 없으면 아무것도 지우지 않습니다');
  h.state.selection = ['p'];
  h.editing.deleteSelection();
  assert.deepEqual(h.diagram.elements.map(e => e.id), ['keep'], '자손도 함께 삭제합니다');
  assert.deepEqual(h.diagram.relations, [], '끊어진 관계도 삭제합니다');
  assert.deepEqual(h.state.selection, []);
}
{
  const h = harness({
    diagram: {
      id: 'd1', type: 'communication', name: 'C',
      elements: [view('l1', 'lifeline'), view('l2', 'lifeline', { x: 200 })],
      relations: [
        { id: 'conn', kind: 'commconnector', modelId: 'model-conn', from: 'l1', to: 'l2' },
        { id: 'msg', kind: 'comm-forward', modelId: 'model-msg', from: 'l1', to: 'l2', connectorId: 'conn' },
      ],
    },
  });
  h.state.selection = ['conn'];
  h.editing.deleteSelection();
  assert.deepEqual(h.diagram.relations, []);
}
{
  const h = harness({
    diagram: {
      id: 'd1', type: 'timing', name: 'T', relations: [],
      elements: [view('seg', 'timesegment'), view('tc', 'timeconstraint', { constrainedViewId: 'seg' })],
    },
  });
  h.state.selection = ['seg'];
  h.editing.deleteSelection();
  assert.deepEqual(h.diagram.elements, []);
}
{
  const other = {
    id: 'd2', type: 'class', name: 'Other',
    elements: [{ id: 'a2', kind: 'class', modelId: 'model-a', x: 0, y: 0, w: 80, h: 40, name: 'a' }],
    relations: [],
  };
  const h = harness({
    diagram: {
      id: 'd1', type: 'class', name: 'D',
      elements: [view('a', 'class'), view('b', 'class', { x: 200 })],
      relations: [{ id: 'r1', kind: 'association', modelId: 'model-r1', from: 'a', to: 'b' }],
    },
    extraDiagrams: [other],
    models: {
      'model-a': { id: 'model-a', kind: 'class', name: 'A' },
      'model-b': { id: 'model-b', kind: 'class', name: 'B' },
      'model-r1': { id: 'model-r1', kind: 'association', name: '' },
    },
  });
  h.editing.deleteFromModel();
  assert.equal(h.diagram.elements.length, 2, '선택이 없으면 아무것도 지우지 않습니다');
  h.state.selection = ['a'];
  h.editing.deleteFromModel();
  assert.deepEqual(h.diagram.elements.map(e => e.id), ['b']);
  assert.deepEqual(other.elements, [], '다른 다이어그램의 뷰도 지웁니다');
  assert.equal(h.state.models['model-a'], undefined);
  assert.equal(h.state.models['model-r1'], undefined, '끊어진 관계의 모델도 정리합니다');
  assert.equal(h.state.models['model-b'].name, 'B');
  assert.match(h.log.status.at(-1), /모델 1개와 모든 다이어그램의 연결된 뷰를 삭제했습니다/);
}

{
  const retained = { id: 'r1', kind: 'c4relationship', modelId: 'model-rel', from: 'person', to: 'erp' };
  const other = {
    id: 'd2', type: 'c4context', name: 'Other context',
    elements: [view('person-copy', 'c4person', { modelId: 'model-person' }), view('replacement', 'c4system')],
    relations: [{ ...retained, id: 'r2', from: 'person-copy', to: 'replacement' }],
  };
  const h = harness({
    diagram: {
      id: 'd1', type: 'c4context', name: 'ERP context',
      elements: [view('person', 'c4person'), view('erp', 'c4system')],
      relations: [retained],
    },
    extraDiagrams: [other],
    models: {
      'model-person': { id: 'model-person', kind: 'c4person', name: 'Employee' },
      'model-erp': { id: 'model-erp', kind: 'c4system', name: 'ERP' },
      'model-replacement': { id: 'model-replacement', kind: 'c4system', name: 'Replacement' },
      'model-rel': { id: 'model-rel', kind: 'c4relationship', name: 'Submits invoices' },
    },
  });
  h.state.activeId = other.id;
  h.state.selection = ['replacement'];
  h.editing.deleteFromModel();
  assert.deepEqual(other.relations, []);
  assert.deepEqual(h.diagram.relations, [retained]);
  assert.equal(h.state.models[retained.modelId].name, 'Submits invoices');

  h.state.activeId = h.diagram.id;
  h.state.selection = [retained.id];
  h.editing.deleteFromModel();
  assert.deepEqual(h.diagram.relations, []);
  assert.equal(h.state.models[retained.modelId], undefined);
}

{
  const h = harness({
    diagram: { id: 'd1', type: 'class', name: 'D', relations: [], elements: [view('a', 'class', { w: 400, h: 300 })] },
  });
  h.editing.autoSizeSelection();
  assert.equal(h.log.status.at(-1), '자동 크기를 적용할 요소를 선택하세요');
  h.state.selection = ['a'];
  h.editing.autoSizeSelection();
  assert.equal(h.byId('a').w, 0, '측정값이 다시 계산되도록 0으로 초기화합니다');
  assert.equal(h.byId('a').h, 0);
}

{
  const h = harness({
    diagram: {
      id: 'd1', type: 'class', name: 'D', relations: [],
      elements: [view('a', 'class'), view('b', 'class'), view('c', 'class')],
    },
  });
  h.state.selection = ['a'];
  h.editing.reorderSelection(true);
  assert.deepEqual(h.diagram.elements.map(e => e.id), ['b', 'c', 'a'], '맨 앞으로 보내면 마지막에 그립니다');
  h.editing.reorderSelection(false);
  assert.deepEqual(h.diagram.elements.map(e => e.id), ['a', 'b', 'c']);
  assert.equal(h.editing.canReorderSelection(true), true);
  h.state.selection = [];
  h.state.selectedId = null;
  assert.equal(h.editing.canReorderSelection(true), false);
  h.editing.reorderSelection(true);
  assert.match(h.log.status.at(-1), /순서를 변경할 요소 또는 Binding Connector를 선택하세요/);
}
{
  const h = harness({
    diagram: {
      id: 'd1', type: 'parametric', name: 'P', elements: [],
      relations: [
        { id: 'b1', kind: 'bindingconnector', modelId: 'm1', from: 'x', to: 'y' },
        { id: 'note', kind: 'notelink', modelId: 'm2', from: 'x', to: 'y' },
        { id: 'b2', kind: 'bindingconnector', modelId: 'm3', from: 'x', to: 'y' },
      ],
    },
  });
  const stack = h.editing.bindingConnectorStackInfo({ id: 'b1' });
  assert.equal(stack.total, 2);
  assert.equal(stack.index, 0);
  assert.equal(h.editing.bindingConnectorStackInfo({ id: 'note' }).index, -1);

  h.state.selection = ['b1'];
  h.state.selectedId = 'b1';
  assert.equal(h.editing.canReorderSelection(true), true);
  assert.equal(h.editing.canReorderSelection(false), false, '이미 맨 뒤입니다');
  h.editing.reorderSelection(true);
  assert.deepEqual(h.diagram.relations.map(r => r.id), ['b2', 'note', 'b1'],
    'Binding Connector 자리만 서로 바꾸고 다른 관계는 그대로 둡니다');
  assert.match(h.log.status.at(-1), /Binding Connector 순서를 2\/2\(으\)로 변경했습니다/);

  assert.equal(h.editing.reorderBindingConnector({ id: 'b1' }, 'forward'), false, '더 앞이 없으면 실패합니다');
  assert.equal(h.editing.reorderBindingConnector({ id: 'b1' }, 'backward'), true);
  assert.deepEqual(h.diagram.relations.map(r => r.id), ['b1', 'note', 'b2']);
  assert.equal(h.editing.reorderBindingConnector({ id: 'note' }, 'front'), false,
    'Binding Connector가 아니면 순서를 바꾸지 않습니다');
}
{
  const h = harness({
    diagram: {
      id: 'd1', type: 'parametric', name: 'P', elements: [],
      relations: [{ id: 'b1', kind: 'bindingconnector', modelId: 'm1', from: 'x', to: 'y' }],
    },
  });
  h.state.selection = ['b1'];
  h.state.selectedId = 'b1';
  h.editing.reorderSelection(true);
  assert.equal(h.log.status.at(-1), '이미 맨 앞의 커넥터입니다');
  h.editing.reorderSelection(false);
  assert.equal(h.log.status.at(-1), '이미 맨 뒤의 커넥터입니다');
}

{
  const { diagramAllowsElementKind } = require('../dist/browser/model/diagram-registry.js');
  const models = {
    'model-owner': { id: 'model-owner', kind: 'c4component', name: 'Billing' },
    'model-service': { id: 'model-service', kind: 'class', name: 'Service' },
    'model-contract': { id: 'model-contract', kind: 'interface', name: 'Contract' },
    dependency: { id: 'dependency', kind: 'dependency', name: 'uses' },
    invalid: { id: 'invalid', kind: 'notelink' },
  };
  const original = {
    id: 'classes', type: 'class', elements: [view('service', 'class'), view('contract', 'interface')],
    relations: [{ id: 'a', modelId: 'dependency', from: 'service', to: 'contract' },
      { id: 'b', modelId: 'invalid', from: 'service', to: 'contract' }],
  };
  const boundary = view('owner', 'c4component', { c4Boundary: true });
  const code = { id: 'code', type: 'c4code', elements: [boundary], relations: [] };
  const h = harness({ diagram: original, extraDiagrams: [code], models, deps: { diagramAllowsElementKind } });
  h.state.selection = ['service', 'contract'];
  h.editing.copySelection();
  h.state.activeId = code.id;
  h.editing.pasteClipboard();
  assert.deepEqual(code.elements.slice(1).map(item => [item.modelId, item.parentId]),
    [['model-service', boundary.id], ['model-contract', boundary.id]]);
  assert.deepEqual(code.relations.map(item => item.modelId), ['dependency']);
  assert.equal(models['model-service'].c4OwnerModelId, undefined);
  h.editing.deleteSelection();
  assert.deepEqual(code.elements, [boundary]);
  assert.equal(original.elements.length, 2);
  assert.equal(original.relations.length, 2);
  assert.ok(models['model-service']);
}

{
  const { diagramAllowsElementKind } = require('../dist/browser/model/diagram-registry.js');
  const nodes = {
    'model-app': { id: 'model-app', kind: 'c4container', name: 'Orders' },
    'model-node': { id: 'model-node', kind: 'c4deploymentnode', name: 'VM' },
  };
  const l2 = { id: 'l2', type: 'c4container', elements: [view('app', 'c4container')], relations: [] };
  const host = view('node', 'c4deploymentnode');
  const prod = { id: 'prod', type: 'c4deployment', c4Environment: 'production', elements: [host], relations: [] };
  const staging = { id: 'stage', type: 'c4deployment', c4Environment: 'staging', elements: [], relations: [] };
  const h = harness({ diagram: l2, extraDiagrams: [prod, staging], models: nodes, deps: { diagramAllowsElementKind } });
  h.deps.setSelection(['app']);
  h.editing.copySelection();
  h.state.activeId = prod.id;
  h.deps.setSelection([]);
  h.editing.pasteClipboard();
  assert.deepEqual(prod.elements, [host]);
  h.deps.setSelection([host.id]);
  h.editing.pasteClipboard();
  const instance = prod.elements.at(-1);
  assert.equal(instance.parentId, host.id);
  assert.equal(instance.modelId, 'model-app');
  h.editing.duplicateSelection();
  assert.equal(prod.elements.at(-1).parentId, host.id);
  assert.equal(prod.elements.at(-1).modelId, 'model-app');

  h.deps.setSelection([host.id]);
  h.editing.copySelection();
  h.state.activeId = staging.id;
  h.deps.setSelection([]);
  h.editing.pasteClipboard();
  const [copiedNode, ...copiedInstances] = staging.elements;
  assert.notEqual(copiedNode.modelId, host.modelId);
  assert.equal(copiedInstances.length, 2);
  assert.ok(copiedInstances.every(view => view.modelId === 'model-app' && view.parentId === copiedNode.id));
}

console.log('selection editing tests: ok');
