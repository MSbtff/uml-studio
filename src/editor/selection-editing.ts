'use strict';

type SelectionEditingApi = ReturnType<typeof createSelectionEditingModule>;
declare var UMLSelectionEditing: SelectionEditingApi;

(function initSelectionEditingModule(root: typeof globalThis & { UMLSelectionEditing?: SelectionEditingApi }, factory: () => SelectionEditingApi) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.UMLSelectionEditing = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, createSelectionEditingModule);

function createSelectionEditingModule() {
  const c4Model = globalThis.UMLC4Model
    ?? require('../model/c4-model.js') as C4ModelApi;
  const { text: uiText } = globalThis.UMLLanguage
    ?? require('./language.js') as typeof UMLLanguage;

  const REQUIRED_FUNCTIONS = Object.freeze([
    'adoptView',
    'byId',
    'confirmAction',
    'descendantViews',
    'dg',
    'diagramAllowsElementKind',
    'flashStatus',
    'isMsg',
    'modelUid',
    'moveViewTree',
    'relById',
    'render',
    'renderAll',
    'renderProps',
    'rootViews',
    'sequenceLifelineTop',
    'setSelection',
    'snap',
    'snapshot',
    'switchDiagram',
    'syncRelationModel',
    'uid',
  ] as const);
  const REQUIRED_VALUES = Object.freeze([
    'state',
    'GRID',
  ] as const);
  const CLONED_MODEL_LIST_FIELDS = Object.freeze([
    'attributes', 'operations', 'literals', 'columns', 'operands', 'internalTransitions', 'slots',
    'parts', 'references', 'values', 'flowProperties', 'constraintProperties',
    'properties', 'constraints', 'constraintParameters', 'receptions',
  ] as const);
  const CLONED_MODEL_STRUCTURED_FIELDS = Object.freeze([
    'erdColumnDetails', 'erdChecks', 'erdIndexes',
  ] as const);
  const MODEL_REFERENCE_FIELDS = Object.freeze([
    'classifierModelId', 'collaborationModelId', 'providedInterfaceModelId', 'requiredInterfaceModelId',
  ] as const);
  const INDEPENDENT_COPY_KINDS: Readonly<Partial<Record<string, string>>> = Object.freeze({
    entity: uiText('table', '테이블'),
    c4container: uiText('C4 Container', 'C4 컨테이너'),
    c4component: uiText('C4 Component', 'C4 컴포넌트'),
    c4deploymentnode: uiText('Deployment Node', '배치 노드'),
    lifeline: uiText('lifeline', '라이프라인'),
    fragment: uiText('combined fragment', '결합 프래그먼트'),
    object: uiText('instance', '인스턴스'),
    artifactinstance: uiText('instance', '인스턴스'),
    componentinstance: uiText('instance', '인스턴스'),
    nodeinstance: uiText('instance', '인스턴스'),
    node: uiText('node', '노드'),
    component: uiText('component', '컴포넌트'),
    artifact: uiText('artifact', '아티팩트'),
  });
  const PASTE_OFFSET = 24;

  interface ClipboardData {
    elements: ImportedElement[];
    relations: (Omit<DiagramRelation, 'kind'> & { kind?: string })[];
    models?: DiagramModels;
  }
  interface Clipboard {
    data: string;
    count: number;
    sourceRepository: DiagramModels;
    sourceProjectId: string;
    cloneModels: boolean;
  }

  interface SelectionDependencies {
    adoptView: {
      (view: ImportedElement): DiagramElement;
      (view: ImportedRelation): DiagramRelation;
    };
    byId: (id: string | null | undefined) => DiagramElement | null | undefined;
    confirmAction: (message: string) => boolean;
    descendantViews: (id: string, diagram?: EditorDiagram) => DiagramElement[];
    dg: () => EditorDiagram;
    diagramAllowsElementKind: (type: string, kind: string | undefined) => boolean;
    flashStatus: (message: string) => void;
    isMsg: (kind: string) => boolean;
    modelUid: () => string;
    moveViewTree: (view: DiagramElement, dx: number, dy: number, origins: ReadonlyMap<string, DiagramPoint>, step: number) => void;
    relById: (id: string | null | undefined) => DiagramRelation | null | undefined;
    render: () => void;
    renderAll: () => void;
    renderProps: () => void;
    rootViews: (views: DiagramElement[]) => DiagramElement[];
    sequenceLifelineTop: (diagram: EditorDiagram) => number;
    setSelection: (ids: string[]) => void;
    snap: (value: number) => number;
    snapshot: () => void;
    switchDiagram: (id: string) => boolean;
    syncRelationModel: (relation: DiagramRelation, diagram: EditorDiagram) => void;
    uid: () => string;
    state: { selection: string[]; selectedId: string | null; diagrams: EditorDiagram[]; models: DiagramModels; projectId: string };
    GRID: number;
  }

  function present<T>(value: T | null | undefined): value is T {
    return value != null;
  }

  function create(dependencies?: SelectionDependencies) {
    const deps: Partial<SelectionDependencies> = dependencies || {};
    const missing: string[] = REQUIRED_FUNCTIONS.filter(name => typeof deps[name] !== 'function');
    REQUIRED_VALUES.forEach(name => {
      if (deps[name] == null) missing.push(name);
    });
    if (deps.state && !Array.isArray(deps.state.selection)) missing.push('state.selection');
    if (missing.length) {
      throw new TypeError(`Selection Editing 의존성이 없습니다: ${[...new Set(missing)].join(', ')}`);
    }

    const {
      adoptView,
      byId,
      confirmAction,
      descendantViews,
      dg,
      diagramAllowsElementKind,
      flashStatus,
      isMsg,
      modelUid,
      moveViewTree,
      relById,
      render,
      renderAll,
      renderProps,
      rootViews,
      sequenceLifelineTop,
      setSelection,
      snap,
      snapshot,
      switchDiagram,
      syncRelationModel,
      uid,
      state,
      GRID,
    } = deps as SelectionDependencies;

    let clipboard: Clipboard | null = null;

    function selectAllViews() {
      const diagram = dg();
      const ids = diagram.elements.map(element => element.id);
      if (diagram.type === 'sequence') {
        ids.push(...diagram.relations.filter(relation => isMsg(relation.kind)).map(relation => relation.id));
      }
      setSelection(ids);
      render();
      renderProps();
    }

    function moveSelectionByKey(key: string, coarse: boolean) {
      const selected = state.selection.map(byId).filter(present);
      if (!selected.length) return false;
      snapshot();
      const step = coarse ? GRID : 1;
      const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
      const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
      rootViews(selected).forEach(root => {
        const tree = [root, ...descendantViews(root.id)];
        const origins = new Map(tree.map(view => [view.id, { x: view.x, y: view.y }]));
        moveViewTree(root, dx, dy, origins, step);
      });
      render();
      renderProps();
      return true;
    }

    function expandedElementSelection() {
      const base = state.selection.map(byId).filter(present).filter(view => !view.c4Boundary);
      const roots = base.map(e => e.kind === 'region' ? byId(e.parentId) : e).filter(present);
      return [...new Map(roots.flatMap(root => [root, ...descendantViews(root.id)]).map(e => [e.id, e])).values()];
    }
    function copySelection(options: { cloneModels?: boolean } = {}) {
      let els = expandedElementSelection();
      if (!els.length) {
        if (relById(state.selectedId)) flashStatus(uiText(
          'Select both endpoints to copy a relationship.',
          '관계(선)는 단독으로 복사할 수 없습니다 — 양 끝 요소를 함께 선택하세요',
        ));
        return false;
      }
      let ids = new Set(els.map(e => e.id));
      let rels = dg().relations.filter(r => ids.has(r.from) && ids.has(r.to));
      const attachedConstraints = dg().elements.filter(e => e.kind === 'timeconstraint'
        && (ids.has(e.constrainedViewId || '') || rels.some(relation => relation.id === e.constrainedViewId)));
      if (attachedConstraints.length) {
        els = [...new Map([...els, ...attachedConstraints].map(e => [e.id, e])).values()];
        ids = new Set(els.map(e => e.id));
        rels = dg().relations.filter(r => ids.has(r.from) && ids.has(r.to));
      }
      const modelIds = new Set([...els, ...rels].map(v => v.modelId).filter(present));
      [...els, ...rels].forEach(view => {
        const model = view.modelId ? state.models[view.modelId] : undefined;
        MODEL_REFERENCE_FIELDS.forEach(field => {
          const id = model?.[field];
          if (id) modelIds.add(id);
        });
        (model?.conveyedModelIds || []).forEach(id => modelIds.add(id));
        (model?.itemFlowModelIds || []).forEach(id => modelIds.add(id));
      });
      const models: DiagramModels = {};
      modelIds.forEach(id => { if (state.models[id]) models[id] = state.models[id]; });
      const cloneModels = options.cloneModels ?? els.some(view => view.kind in INDEPENDENT_COPY_KINDS
        && (!['c4component', 'c4deployment'].includes(dg().type) || view.kind !== 'c4container'));
      clipboard = {
        data: JSON.stringify({
          elements: els.map(e => { const c = { ...e }; delete c._m; return c; }),
          relations: rels,
          models,
        }),
        count: 0,
        sourceRepository: state.models,
        sourceProjectId: state.projectId,
        cloneModels,
      };
      flashStatus(els.length === 1
        ? uiText(
          'Copied "{0}"{1} · Ctrl+V to paste',
          '"{0}" 복사됨{1} — Ctrl+V로 붙여넣기',
          els[0].name,
          cloneModels ? uiText(' · Independent model', ' · 독립 모델') : '',
        )
        : uiText(
          'Copied {0} elements with {1} relationships · Ctrl+V to paste',
          '요소 {0}개 (관계 {1}개 포함) 복사됨 — Ctrl+V로 붙여넣기',
          els.length,
          rels.length,
        ));
      return true;
    }
    function pasteClipboard() {
      if (!clipboard) { flashStatus(uiText('The clipboard is empty.', '클립보드가 비어 있습니다')); return; }
      const currentClipboard = clipboard;
      const src: ClipboardData = JSON.parse(currentClipboard.data);
      const sourceModels = src.models || {};
      const kindOf = (view: ImportedElement) => (view.modelId && sourceModels[view.modelId]?.kind) || view.kind;
      const d = dg();
      const boundary = c4Model.scopeBoundary(d);
      const ownedKind = c4Model.diagramScope(d.type)?.ownedKind;
      const deployment = d.type === 'c4deployment';
      const dynamic = d.type === 'c4dynamic';
      const overview = d.type === 'c4landscape' || d.type === 'c4context';
      const deploymentTarget = c4Model.deploymentTarget(d, state.selectedId)?.id;
      const copiedNodeIds = new Set(src.elements.filter(view => kindOf(view) === 'c4deploymentnode').map(view => view.id));
      const sameProject = currentClipboard.sourceRepository === state.models
        || (overview && !!state.projectId && currentClipboard.sourceProjectId === state.projectId);
      const placedModels = new Set(d.elements.map(view => view.modelId));
      const usable = src.elements.filter(view => {
        const kind = kindOf(view);
        if (view.c4Boundary || !diagramAllowsElementKind(d.type, kind)) return false;
        if (dynamic && c4Model.isParticipantKind(kind)) {
          if (!sameProject || !view.modelId || !state.models[view.modelId] || placedModels.has(view.modelId)) return false;
          placedModels.add(view.modelId);
          return true;
        }
        if (c4Model.scopeContainsKind(d.type, kind)) return !!boundary;
        if (kind !== 'c4container') return true;
        const model = view.modelId && state.models[view.modelId];
        return sameProject && !!model && c4Model.canPlaceScopedModel(d, model)
          && (!deployment || !!deploymentTarget || copiedNodeIds.has(view.parentId || ''));
      });
      if (!usable.length) {
        flashStatus(uiText('The copied elements cannot be pasted into this diagram.', '복사한 요소를 이 다이어그램에 붙여넣을 수 없습니다'));
        return;
      }
      snapshot();
      currentClipboard.count++;
      const off = PASTE_OFFSET * currentClipboard.count;
      const idMap: Record<string, string> = Object.create(null);
      const modelIdMap: Record<string, string> = Object.create(null);
      const targetModelId = (sourceId: string | undefined, viaReference = false): string => {
        const oldId = sourceId || String(sourceId);
        const source: Omit<DiagramModel, 'id'> = sourceModels[oldId] || { kind: 'note', name: 'Imported Element' };
        const changesC4Owner = source.kind === ownedKind && source.c4OwnerModelId !== boundary?.modelId;
        const sharedC4Container = (d.type === 'c4component' || deployment) && source.kind === 'c4container';
        const sharedCodeClassifier = d.type === 'c4code' && c4Model.scopeContainsKind(d.type, source.kind);
        const sharedParticipant = dynamic && c4Model.isParticipantKind(source.kind);
        const reuseModel = !currentClipboard.cloneModels || viaReference || source.kind === 'c4system'
          || sharedC4Container || sharedCodeClassifier || sharedParticipant;
        if (sameProject && state.models[oldId] && reuseModel && !changesC4Owner && source.kind !== 'c4interaction') return oldId;
        if (!modelIdMap[oldId]) {
          const nextId = modelUid();
          modelIdMap[oldId] = nextId;
          state.models[nextId] = { ...source, id: nextId };
          if (source.kind === ownedKind) state.models[nextId].c4OwnerModelId = boundary?.modelId;
          CLONED_MODEL_LIST_FIELDS.forEach(k => {
            const list = state.models[nextId][k];
            if (list) state.models[nextId][k] = [...list];
          });
          CLONED_MODEL_STRUCTURED_FIELDS.forEach(k => {
            if (state.models[nextId][k]) {
              Object.assign(state.models[nextId], { [k]: structuredClone(state.models[nextId][k]) });
            }
          });
          MODEL_REFERENCE_FIELDS.forEach(field => {
            const reference = source[field];
            if (reference && sourceModels[reference]) state.models[nextId][field] = targetModelId(reference, true);
          });
          if (Array.isArray(source.conveyedModelIds)) {
            state.models[nextId].conveyedModelIds = source.conveyedModelIds
              .filter(id => sourceModels[id])
              .map(id => targetModelId(id, true));
          }
          if (Array.isArray(source.itemFlowModelIds)) {
            state.models[nextId].itemFlowModelIds = source.itemFlowModelIds
              .filter(id => sourceModels[id])
              .map(id => targetModelId(id, true));
          }
        }
        return modelIdMap[oldId];
      };
      const newEls = usable.map(s => {
        const e = adoptView({
          ...s, id: uid(), modelId: targetModelId(s.modelId), x: snap(s.x + off),
          y: dg().type === 'sequence' && kindOf(s) === 'lifeline' ? sequenceLifelineTop(dg()) : snap(s.y + off),
        });
        idMap[s.id] = e.id;
        return e;
      });
      usable.forEach((source, index) => {
        const pasted = newEls[index];
        delete pasted.c4ContextFocus;
        if (d.type !== 'c4landscape') delete pasted.c4External;
        if (c4Model.scopeContainsKind(d.type, pasted.kind)) pasted.parentId = boundary?.id;
        else if (!dynamic && source.parentId && idMap[source.parentId]) pasted.parentId = idMap[source.parentId];
        else if (deployment && pasted.kind === 'c4container') pasted.parentId = deploymentTarget;
        else delete pasted.parentId;
        if (d.type === 'c4component' && boundary
          && ['c4person', 'c4system', 'c4container'].includes(pasted.kind)
          && pasted.x < boundary.x + boundary.w && pasted.x + pasted.w > boundary.x
          && pasted.y < boundary.y + boundary.h && pasted.y + pasted.h > boundary.y) {
          pasted.y = snap(boundary.y + boundary.h + PASTE_OFFSET);
        }
      });
      const relationIdMap: Record<string, string> = Object.create(null);
      const placedRelationships = c4Model.isC4Diagram(d.type) ? new Set(d.relations.map(relation => relation.modelId)) : null;
      const pastedBySource = new Map(usable.map((view, index) => [view.id, newEls[index]]));
      const sourceRelations = (src.relations || []).filter(relation => {
        if (!idMap[relation.from] || !idMap[relation.to]) return false;
        const kind = (relation.modelId && sourceModels[relation.modelId]?.kind) || relation.kind;
        const from = pastedBySource.get(relation.from)?.kind;
        const to = pastedBySource.get(relation.to)?.kind;
        if (deployment) return relation.from !== relation.to && c4Model.isDeploymentRelationship(kind, from, to);
        if (dynamic) return relation.from !== relation.to && c4Model.isDynamicRelationship(kind, from, to);
        if (kind === 'c4interaction') return false;
        return d.type !== 'c4code' || c4Model.isCodeRelationship(kind, from, to);
      });
      const newRels = sourceRelations.flatMap(r => {
        const id = uid();
        let modelId = targetModelId(r.modelId);
        const model = state.models[modelId];
        if (placedRelationships && model?.kind === 'c4relationship') {
          if (placedRelationships.has(modelId)) return [];
          placedRelationships.add(modelId);
          if (modelId === r.modelId && (
            (model.fromModelId && model.fromModelId !== pastedBySource.get(r.from)?.modelId)
            || (model.toModelId && model.toModelId !== pastedBySource.get(r.to)?.modelId)
          )) {
            modelId = modelUid();
            state.models[modelId] = { ...sourceModels[r.modelId], id: modelId };
          }
        }
        relationIdMap[r.id] = id;
        const pasted = {
          ...r, id, modelId, from: idMap[r.from], to: idMap[r.to],
        };
        if (Array.isArray(r.manualPoints)) {
          pasted.manualPoints = r.manualPoints
            .map(point => ({ x: snap(point.x + off), y: snap(point.y + off) }));
        }
        return [{ view: adoptView(pasted), sourceConnectorId: r.connectorId }];
      });
      newRels.forEach(({ view: relation, sourceConnectorId }) => {
        if (sourceConnectorId && relationIdMap[sourceConnectorId]) relation.connectorId = relationIdMap[sourceConnectorId];
        else if (sourceConnectorId) delete relation.connectorId;
      });
      usable.forEach((source, index) => {
        if (!source.constrainedViewId) return;
        const mapped = idMap[source.constrainedViewId] || relationIdMap[source.constrainedViewId];
        if (mapped) newEls[index].constrainedViewId = mapped;
        else delete newEls[index].constrainedViewId;
      });
      d.elements.push(...newEls);
      newRels.forEach(({ view: relation }) => d.relations.push(relation));
      newRels.forEach(({ view: relation }) => syncRelationModel(relation, d));
      if (usable.length < src.elements.length) flashStatus(uiText(
        'Skipped elements that are incompatible with this diagram type.',
        '일부 요소는 이 다이어그램 타입에 맞지 않아 제외되었습니다',
      ));
      setSelection(newEls.map(e => e.id));
      render(); renderProps();
      if (currentClipboard.cloneModels) {
        const copied = new Map<string, number>();
        newEls.forEach(view => {
          if ((d.type === 'c4component' || deployment) && view.kind === 'c4container') return;
          const label = INDEPENDENT_COPY_KINDS[view.kind];
          if (label) copied.set(label, (copied.get(label) || 0) + 1);
        });
        const summary = [...copied].map(([label, count]) => uiText('{0}: {1}', '{0} {1}개', label, count)).join(', ');
        if (summary) flashStatus(uiText('Pasted as independent models: {0}.', '{0}를 독립 모델로 붙여넣었습니다', summary));
      }
    }
    function cutSelection() {
      if (!copySelection({ cloneModels: false })) return;
      deleteSelection(state.selection.filter(id => byId(id)));
      flashStatus(uiText('Cut selection · Ctrl+V to paste', '잘라내기 완료 — Ctrl+V로 붙여넣기'));
    }
    function duplicateSelection() {
      const prev = clipboard;
      if (copySelection()) pasteClipboard();
      clipboard = prev;
    }

    function deleteSelection(selectedIds = state.selection) {
      const boundary = c4Model.scopeBoundary(dg());
      const deletable = selectedIds.filter(id => id !== boundary?.id);
      const ids = new Set(deletable);
      deletable.map(byId).filter(present).forEach(root => descendantViews(root.id).forEach(child => ids.add(child.id)));
      if (!ids.size && boundary && selectedIds.includes(boundary.id)) {
        flashStatus(uiText(
          'Close the C4 diagram to remove its scope boundary.',
          '범위 경계를 삭제하려면 C4 다이어그램을 닫으세요',
        ));
      }
      if (!ids.size) return;
      snapshot();
      const d = dg();
      const removedConnectorIds = new Set(d.relations.filter(r => ids.has(r.id) && r.kind === 'commconnector').map(r => r.id));
      d.elements = d.elements.filter(e => !ids.has(e.id) && !(e.kind === 'timeconstraint' && ids.has(e.constrainedViewId || '')));
      d.relations = d.relations.filter(r => !ids.has(r.id) && !ids.has(r.from) && !ids.has(r.to) && !removedConnectorIds.has(r.connectorId || ''));
      setSelection([]);
      render(); renderProps();
    }

    function modelDeletionImpact(diagram: EditorDiagram, modelIds: ReadonlySet<string>) {
      const boundaryId = c4Model.scopeBoundary(diagram)?.modelId;
      const removeDiagram = !!boundaryId && modelIds.has(boundaryId);
      const removedViewIds = new Set<string>();
      if (removeDiagram) return { diagram, removeDiagram, removedViewIds, removedRelations: new Set(diagram.relations) };
      for (const view of diagram.elements) {
        if (!modelIds.has(view.modelId || '')) continue;
        removedViewIds.add(view.id);
        descendantViews(view.id, diagram).forEach(child => removedViewIds.add(child.id));
      }
      diagram.elements.filter(view => view.kind === 'timeconstraint' && removedViewIds.has(view.constrainedViewId || ''))
        .forEach(view => removedViewIds.add(view.id));
      const touchesRemovedView = (relation: DiagramRelation) =>
        modelIds.has(relation.modelId || '') || removedViewIds.has(relation.from) || removedViewIds.has(relation.to);
      const removedConnectorIds = new Set(diagram.relations
        .filter(relation => relation.kind === 'commconnector' && touchesRemovedView(relation))
        .map(relation => relation.id));
      const removedRelations = new Set(diagram.relations.filter(relation =>
        touchesRemovedView(relation) || removedConnectorIds.has(relation.connectorId || '')));
      return { diagram, removeDiagram, removedViewIds, removedRelations };
    }

    function deleteFromModel() {
      const active = dg();
      const selectedViews = [...active.elements, ...active.relations].filter(view => state.selection.includes(view.id));
      const modelIds = new Set(selectedViews.map(v => v.modelId).filter(present));
      if (!modelIds.size) return;
      const models = Object.values(state.models);
      for (const kind of ['c4container', 'c4component']) {
        for (const model of models) {
          if (model.kind === kind && model.c4OwnerModelId && modelIds.has(model.c4OwnerModelId)) modelIds.add(model.id);
        }
      }
      const impact = state.diagrams.map(diagram => modelDeletionImpact(diagram, modelIds))
        .filter(change => change.removeDiagram || change.removedViewIds.size || change.removedRelations.size);
      const removedDiagramIds = new Set(impact.filter(change => change.removeDiagram).map(change => change.diagram.id));
      if (removedDiagramIds.size === state.diagrams.length) {
        flashStatus(uiText(
          'Keep at least one diagram in the project before deleting this model.',
          '이 모델을 삭제하려면 프로젝트에 남겨둘 다이어그램이 하나 이상 필요합니다',
        ));
        return;
      }
      if (impact.some(({ diagram }) => c4Model.isC4Diagram(diagram.type))) {
        const relationshipCount = impact.reduce((sum, change) => sum + change.removedRelations.size, 0);
        const details = impact.map(({ diagram, removeDiagram, removedRelations }) => {
          const name = c4Model.diagramDisplayName(diagram)?.replace(/\s+/g, ' ').trim() || diagram.id;
          const count = removedRelations.size;
          const line = uiText('{0} · {1} relationship line{2}', '{0} · 관계선 {1}개', name, count, count === 1 ? '' : 's');
          return removeDiagram ? uiText('{0} · Delete diagram', '{0} · 다이어그램 전체 삭제', line) : line;
        }).join('\n');
        if (!confirmAction(uiText(
          'Delete {0} model{1} from the project?\n\n{2} affected diagram{3} · {4} relationship line{5} to remove\n\n{6}',
          '프로젝트에서 모델 {0}개를 삭제할까요?\n\n영향받는 다이어그램 {2}개 · 삭제될 관계선 {4}개\n\n{6}',
          modelIds.size, modelIds.size === 1 ? '' : 's', impact.length, impact.length === 1 ? '' : 's',
          relationshipCount, relationshipCount === 1 ? '' : 's', details,
        ))) return;
      }
      snapshot();
      const relationModelIds = new Set<string>();
      for (const { diagram, removeDiagram, removedViewIds, removedRelations } of impact) {
        if (!removeDiagram) {
          diagram.elements = diagram.elements.filter(view => !removedViewIds.has(view.id));
          diagram.relations = diagram.relations.filter(relation => !removedRelations.has(relation));
        }
        removedRelations.forEach(relation => {
          if (relation.modelId) relationModelIds.add(relation.modelId);
        });
      }
      if (removedDiagramIds.size) state.diagrams = state.diagrams.filter(diagram => !removedDiagramIds.has(diagram.id));
      if (relationModelIds.size) {
        state.diagrams.forEach(diagram => diagram.relations.forEach(view => {
          if (view.modelId) relationModelIds.delete(view.modelId);
        }));
      }
      [...modelIds, ...relationModelIds].forEach(id => delete state.models[id]);
      if (removedDiagramIds.has(active.id)) switchDiagram(state.diagrams[0].id);
      else {
        setSelection([]);
        renderAll();
      }
      flashStatus(uiText('Deleted {0} models and their linked views from all diagrams.', '모델 {0}개와 모든 다이어그램의 연결된 뷰를 삭제했습니다', modelIds.size));
    }

    function autoSizeSelection() {
      const selected = state.selection.map(byId).filter(present);
      if (!selected.length) { flashStatus(uiText('Select elements to resize automatically.', '자동 크기를 적용할 요소를 선택하세요')); return; }
      snapshot();
      selected.forEach(e => { e.w = 0; e.h = 0; });
      render(); renderProps();
    }

    function bindingConnectorStackInfo(relation: DiagramRelation | null | undefined, diagram = dg()) {
      const connectors = diagram.relations.filter(item => item.kind === 'bindingconnector');
      return {
        connectors,
        index: connectors.findIndex(item => item.id === relation?.id),
        total: connectors.length,
      };
    }

    function reorderBindingConnector(relation: DiagramRelation, action: 'backward' | 'forward' | 'back' | 'front') {
      const diagram = dg();
      const { connectors, index, total } = bindingConnectorStackInfo(relation, diagram);
      if (index < 0 || total < 2) return false;
      const nextIndex = ({
        backward: Math.max(0, index - 1),
        forward: Math.min(total - 1, index + 1),
        back: 0,
        front: total - 1,
      })[action];
      if (!Number.isInteger(nextIndex) || nextIndex === index) return false;

      snapshot();
      const slots = diagram.relations
        .map((item, slot) => item.kind === 'bindingconnector' ? slot : -1)
        .filter(slot => slot >= 0);
      const ordered = connectors.slice();
      const [moved] = ordered.splice(index, 1);
      ordered.splice(nextIndex, 0, moved);
      slots.forEach((slot, order) => { diagram.relations[slot] = ordered[order]; });
      render(); renderProps();

      const position = nextIndex + 1;
      flashStatus(uiText('Changed binding connector order to {0}/{1}.', 'Binding Connector 순서를 {0}/{1}(으)로 변경했습니다', position, total));
      return true;
    }

    function canReorderSelection(toFront: boolean) {
      if (state.selection.some(byId)) return true;
      const relation = relById(state.selectedId);
      if (relation?.kind !== 'bindingconnector') return false;
      const stack = bindingConnectorStackInfo(relation);
      return toFront
        ? stack.index >= 0 && stack.index < stack.total - 1
        : stack.index > 0;
    }

    function reorderSelection(toFront: boolean) {
      const ids = new Set(state.selection);
      const d = dg();
      const selected = d.elements.filter(e => ids.has(e.id));
      if (!selected.length) {
        const relation = relById(state.selectedId);
        if (relation?.kind === 'bindingconnector') {
          if (!reorderBindingConnector(relation, toFront ? 'front' : 'back')) {
            flashStatus(toFront ? uiText('This connector is already at the front.', '이미 맨 앞의 커넥터입니다') : uiText('This connector is already at the back.', '이미 맨 뒤의 커넥터입니다'));
          }
          return;
        }
        flashStatus(uiText('Select an element or binding connector to reorder.', '순서를 변경할 요소 또는 Binding Connector를 선택하세요'));
        return;
      }
      snapshot();
      const rest = d.elements.filter(e => !ids.has(e.id));
      d.elements = toFront ? [...rest, ...selected] : [...selected, ...rest];
      render(); renderProps();
    }

    function hasClipboard() {
      return !!clipboard;
    }

    return Object.freeze({
      autoSizeSelection,
      bindingConnectorStackInfo,
      canReorderSelection,
      copySelection,
      cutSelection,
      deleteFromModel,
      deleteSelection,
      duplicateSelection,
      expandedElementSelection,
      hasClipboard,
      moveSelectionByKey,
      pasteClipboard,
      reorderBindingConnector,
      reorderSelection,
      selectAllViews,
    });
  }

  return Object.freeze({
    REQUIRED_FUNCTIONS,
    REQUIRED_VALUES,
    CLONED_MODEL_LIST_FIELDS,
    CLONED_MODEL_STRUCTURED_FIELDS,
    MODEL_REFERENCE_FIELDS,
    PASTE_OFFSET,
    create,
  });
}
