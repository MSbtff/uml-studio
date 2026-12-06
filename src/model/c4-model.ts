'use strict';

type C4ModelApi = ReturnType<typeof createC4Model>;
declare var UMLC4Model: C4ModelApi;

(function initC4Model(root: typeof globalThis, factory: () => C4ModelApi) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.UMLC4Model = api;
})(globalThis, createC4Model);

function createC4Model() {
  const { label: uiLabel, text: uiText } = globalThis.UMLLanguage
    ?? require('../editor/language.js') as typeof UMLLanguage;
  const BOUNDARY_PADDING = 24;
  const BOUNDARY_HEADER = 64;
  type JsonRecord = Record<string, unknown>;
  type ContextView = { kind: string; c4ContextFocus?: boolean };

  const scopes: Readonly<Partial<Record<string, { boundaryKind: string; ownedKind?: string }>>> = Object.freeze({
    c4container: { boundaryKind: 'c4system', ownedKind: 'c4container' },
    c4component: { boundaryKind: 'c4container', ownedKind: 'c4component' },
    c4code: { boundaryKind: 'c4component' },
  });

  function diagramScope(type: string) {
    return Object.hasOwn(scopes, type) ? scopes[type] : undefined;
  }

  function codeRegistry() {
    return globalThis.UMLDiagramRegistry ?? require('./diagram-registry.js') as DiagramRegistryApi;
  }

  function scopeContainsKind(type: string, kind: unknown) {
    return type === 'c4code' ? codeRegistry().isCodeClassifier(kind)
      : typeof kind === 'string' && kind === diagramScope(type)?.ownedKind;
  }

  function isCodeRelationship(kind: unknown, from: unknown, to: unknown) {
    const { isCodeClassifier, diagramAllowsRelationKind } = codeRegistry();
    if (typeof kind !== 'string' || !diagramAllowsRelationKind('c4code', kind)) return false;
    if (kind === 'notelink') {
      return (from === 'note' && (to === 'note' || isCodeClassifier(to))) || (to === 'note' && isCodeClassifier(from));
    }
    return isCodeClassifier(from) && isCodeClassifier(to);
  }

  function isC4Diagram(type: string) {
    return type === 'c4context' || !!diagramScope(type);
  }

  function scopeBoundary<View extends { c4Boundary?: boolean }>(diagram: { type: string; elements: View[] }) {
    return diagramScope(diagram.type) ? diagram.elements.find(view => view.c4Boundary === true) : undefined;
  }

  function canPlaceScopedModel(diagram: EditorDiagram, model: DiagramModel) {
    if (diagram.type === 'c4code') return !scopeContainsKind(diagram.type, model.kind) || !!scopeBoundary(diagram);
    if (model.kind !== 'c4container' && model.kind !== 'c4component') return true;
    const boundary = scopeBoundary(diagram);
    if (!boundary?.modelId || model.id === boundary.modelId) return false;
    if (model.kind === diagramScope(diagram.type)?.ownedKind) return model.c4OwnerModelId === boundary.modelId;
    return diagram.type === 'c4component' && model.kind === 'c4container'
      && model.c4OwnerModelId === boundary.c4OwnerModelId;
  }

  function boundaryLabel(kind: string) {
    if (kind === 'c4component') return uiLabel('Component Boundary', '컴포넌트 경계');
    if (kind === 'c4container') return uiLabel('Container Boundary', '컨테이너 경계');
    return uiLabel('Software System Boundary', '소프트웨어 시스템 경계');
  }

  function contextSystem<View extends ContextView>(diagram: { elements: View[] }) {
    return diagram.elements.find(view => view.c4ContextFocus)
      || diagram.elements.find(view => view.kind === 'c4system');
  }

  function updateScopedDiagramNames(diagrams: EditorDiagram[]) {
    diagrams.forEach(diagram => {
      if (!diagram.c4AutoName) return;
      const boundary = scopeBoundary(diagram);
      if (!boundary) return;
      const name = String(boundary.name || uiText('(unnamed)', '(이름 없음)')).slice(0, 200);
      if (diagram.type === 'c4code') diagram.name = uiText('{0} · Code', '{0} · 코드', name);
      else if (diagram.type === 'c4component') diagram.name = uiText('{0} · Components', '{0} · 컴포넌트', name);
      else diagram.name = uiText('{0} · Containers', '{0} · 컨테이너', name);
    });
  }

  function layoutScopedViews(diagram: EditorDiagram) {
    const boundary = scopeBoundary(diagram);
    if (!boundary) return;
    diagram.elements.forEach(view => {
      if (view.parentId !== boundary.id) return;
      view.x = Math.max(view.x, boundary.x + BOUNDARY_PADDING);
      view.y = Math.max(view.y, boundary.y + BOUNDARY_HEADER);
      boundary.w = Math.max(boundary.w, view.x + view.w - boundary.x + BOUNDARY_PADDING);
      boundary.h = Math.max(boundary.h, view.y + view.h - boundary.y + BOUNDARY_PADDING);
    });
  }

  function isRelationshipEndpoint(kind: unknown, view: { c4Boundary?: unknown } | null | undefined) {
    return !!view && !view.c4Boundary && (kind === 'c4person' || kind === 'c4system' || kind === 'c4container' || kind === 'c4component');
  }

  type C4DiagramData = { id: string; type: string; elements: JsonRecord[]; relations: JsonRecord[] };
  type ModelFor = (view: JsonRecord) => JsonRecord | undefined;

  function validateCodeDiagram(diagram: C4DiagramData, modelFor: ModelFor) {
    const boundaries = diagram.elements.filter(view => view.c4Boundary === true);
    const [boundary] = boundaries;
    if (boundaries.length !== 1 || modelFor(boundary)?.kind !== 'c4component'
      || typeof boundary.modelId !== 'string' || boundary.parentId || boundary.c4ContextFocus) {
      throw new Error(uiText('Invalid C4 component boundary: {0}', 'C4 컴포넌트 경계가 올바르지 않습니다: {0}', diagram.id));
    }
    const { isCodeClassifier } = codeRegistry();
    const kindsByView = new Map<unknown, unknown>();
    for (const view of diagram.elements) {
      if (view === boundary) continue;
      const kind = modelFor(view)?.kind;
      if (view.c4Boundary || view.c4ContextFocus || (kind === 'note' ? !!view.parentId
        : !isCodeClassifier(kind) || view.parentId !== boundary.id)) {
        throw new Error(uiText('Invalid C4 Code view: {0}', 'C4 Code 뷰의 배치가 올바르지 않습니다: {0}', view.id));
      }
      kindsByView.set(view.id, kind);
    }
    for (const relation of diagram.relations) {
      const kind = modelFor(relation)?.kind;
      if (!isCodeRelationship(kind, kindsByView.get(relation.from), kindsByView.get(relation.to))) {
        throw new Error(uiText('Invalid C4 Code relationship: {0}', 'C4 Code 관계가 올바르지 않습니다: {0}', relation.id));
      }
    }
    return boundary.modelId;
  }

  function validateDiagram(diagram: C4DiagramData, modelFor: ModelFor) {
    if (diagram.type === 'c4code') return validateCodeDiagram(diagram, modelFor);
    if (!isC4Diagram(diagram.type)) return;
    const scope = diagramScope(diagram.type);
    const isComponent = diagram.type === 'c4component';
    const boundaries = diagram.elements.filter(view => view.c4Boundary === true);
    if (boundaries.length !== Number(!!scope)) {
      throw new Error(isComponent
        ? uiText('Invalid C4 container boundary: {0}', 'C4 컨테이너 경계가 올바르지 않습니다: {0}', diagram.id)
        : uiText('Invalid C4 system boundary: {0}', 'C4 시스템 경계가 올바르지 않습니다: {0}', diagram.id));
    }
    const boundary = boundaries[0];
    const boundaryModel = boundary && modelFor(boundary);
    const kinds = ['c4person', 'c4system', 'note'];
    if (scope) kinds.push('c4container');
    if (isComponent) kinds.push('c4component');
    const views = new Map(diagram.elements.map(view => [view.id, view]));
    let hasFocus = false;
    diagram.elements.forEach(view => {
      const model = modelFor(view);
      const kind = model?.kind;
      if (typeof kind !== 'string' || !kinds.includes(kind)
        || (view.c4Boundary && (view !== boundary || kind !== scope?.boundaryKind))) {
        throw new Error(uiText('Unsupported C4 element: {0}', '지원하지 않는 C4 요소: {0}', view.id));
      }
      if (view.c4ContextFocus) {
        if (view.c4ContextFocus !== true || scope || kind !== 'c4system' || hasFocus) {
          throw new Error(uiText('Invalid C4 context system: {0}', 'C4 Context의 중심 시스템이 올바르지 않습니다: {0}', view.id));
        }
        hasFocus = true;
      }
      if (kind === scope?.ownedKind) {
        if (view.parentId !== boundary.id || model?.c4OwnerModelId !== boundary.modelId) {
          throw new Error(isComponent
            ? uiText('Invalid C4 component owner: {0}', 'C4 Component의 소속 컨테이너가 올바르지 않습니다: {0}', view.id)
            : uiText('Invalid C4 container owner: {0}', 'C4 Container의 소속 시스템이 올바르지 않습니다: {0}', view.id));
        }
      } else if (view.parentId || (boundary && view !== boundary && view.modelId === boundary.modelId)
        || (isComponent && kind === 'c4container' && model?.c4OwnerModelId !== boundaryModel?.c4OwnerModelId)) {
        throw new Error(uiText('Invalid C4 view placement: {0}', 'C4 경계의 뷰 배치가 올바르지 않습니다: {0}', view.id));
      }
    });
    diagram.relations.forEach(relation => {
      const kind = modelFor(relation)?.kind;
      if (kind === 'notelink') return;
      const from = views.get(relation.from), to = views.get(relation.to);
      if (kind !== 'c4relationship' || !from || !to || from === to
        || !isRelationshipEndpoint(modelFor(from)?.kind, from)
        || !isRelationshipEndpoint(modelFor(to)?.kind, to)) {
        throw new Error(uiText('Invalid C4 relationship endpoint: {0}', 'C4 관계의 연결 대상이 올바르지 않습니다: {0}', relation.id));
      }
    });
    return typeof boundary?.modelId === 'string' ? boundary.modelId : undefined;
  }

  return { diagramScope, scopeContainsKind, isC4Diagram, scopeBoundary, boundaryLabel, canPlaceScopedModel, contextSystem, updateScopedDiagramNames, layoutScopedViews, isRelationshipEndpoint, isCodeRelationship, validateDiagram };
}
