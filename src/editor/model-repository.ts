'use strict';

type ModelRepositoryApi = ReturnType<typeof createModelRepositoryModule>;
declare var UMLModelRepository: ModelRepositoryApi;

(function initModelRepositoryModule(root: typeof globalThis & { UMLModelRepository?: ModelRepositoryApi }, factory: () => ModelRepositoryApi) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.UMLModelRepository = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, createModelRepositoryModule);

function createModelRepositoryModule() {
  const c4Model = globalThis.UMLC4Model
    ?? require('../model/c4-model.js') as C4ModelApi;
  const { displayLabel, label: uiLabel, text: uiText } = globalThis.UMLLanguage
    ?? require('./language.js') as typeof UMLLanguage;

  const REQUIRED_FUNCTIONS = Object.freeze([
    'adoptView',
    'createElement',
    'diagramAllowsElementKind',
    'dg',
    'flashStatus',
    'measure',
    'render',
    'renderAll',
    'renderProps',
    'sequenceLifelineTop',
    'setSelection',
    'snap',
    'snapUp',
    'snapshot',
    'uid',
  ] as const);
  const REQUIRED_VALUES = Object.freeze([
    'BDD_CLASSIFIER_KINDS',
    'CANVAS_W',
    'CANVAS_H',
    'FILL_DEFAULT',
    'KIND_META',
    'REL_STYLE',
    'TIMING_INTERNAL_KINDS',
    'document',
    'modalFocus',
    'state',
    'wrap',
  ] as const);
  const DERIVED_VIEW_KINDS = Object.freeze(['region', 'connectionpointref', 'ibdframe', 'parametricframe',
    'part', 'reference', 'value', 'port', 'constraintproperty', 'constraintparameter', 'collaborationuse']);
  const VIEW_PRESETS: Readonly<Partial<Record<string, { w?: number; h?: number; fill?: string }>>> = Object.freeze({
    fragment: Object.freeze({ w: 240, h: 160 }),
    frame: Object.freeze({ w: 520, h: 360, fill: '#ffffff' }),
    interactionuse: Object.freeze({ w: 200, h: 60 }),
    interactioninline: Object.freeze({ w: 400, h: 240, fill: '#ffffff' }),
    informationitem: Object.freeze({ w: 208, h: 88, fill: '#eef8f8' }),
    requirement: Object.freeze({ w: 296, h: 144, fill: '#edf4fa' }),
    continuation: Object.freeze({ w: 120, h: 30 }),
    boundary: Object.freeze({ w: 280, h: 200 }),
    database: Object.freeze({ fill: '#dff0e5' }),
    mindnode: Object.freeze({ fill: '#d7e6f7' }),
    compositestate: Object.freeze({ w: 360, h: 280, fill: '#f2f4ff' }),
    submachinestate: Object.freeze({ w: 240, h: 96, fill: '#eef1ff' }),
    object: Object.freeze({ fill: '#f8f0fb' }),
    artifactinstance: Object.freeze({ w: 160, h: 64, fill: '#f5f1fb' }),
    componentinstance: Object.freeze({ w: 176, h: 64, fill: '#f5f1fb' }),
    nodeinstance: Object.freeze({ w: 184, h: 96, fill: '#f5f1fb' }),
    collaboration: Object.freeze({ w: 440, h: 320, fill: '#f5f6ff' }),
  });
  const BDD_CLASSIFIER_PRESET = Object.freeze({ w: 256, h: 88, fill: '#edf4f7' });
  const TIMING_LIFELINE_PRESET = Object.freeze({ w: 1000, h: 132, fill: '#f8eadf' });
  const MODAL_ID = 'model-repository-modal';
  const DEFAULT_VIEW_SIZE = Object.freeze({ halfWidth: 60, halfHeight: 30, margin: 8 });
  const C4_VIEW_GAP = 32;

  interface RepositoryModal {
    close: (options?: { restoreFocus?: boolean }) => boolean;
    requestClose: (reason: string) => void;
    focusInitial: (element: HTMLElement) => void;
  }

  interface ParticipantSelection {
    ids: Set<string>;
    update: () => void;
  }

  type UnhydratedView = Omit<DiagramElement, 'kind'> & { modelId: string };

  interface SharedC4Relationship {
    model: DiagramModel;
    from: DiagramElement;
    to: DiagramElement;
  }

  interface ModelRepositoryDependencies {
    adoptView: {
      (view: DiagramElement | UnhydratedView): DiagramElement;
      (view: DiagramRelation): DiagramRelation;
    };
    createElement: (kind: string, x: number, y: number) => DiagramElement;
    diagramAllowsElementKind: (type: string, kind: string) => boolean;
    dg: () => EditorDiagram;
    flashStatus: (message: string) => void;
    measure: (view: DiagramElement) => Pick<ElementMeasurement, 'minW' | 'minH'>;
    render: () => void;
    renderAll: () => void;
    renderProps: () => void;
    sequenceLifelineTop: (diagram: EditorDiagram) => number;
    setSelection: (ids: string[]) => void;
    snap: (value: number) => number;
    snapUp: (value: number) => number;
    snapshot: () => void;
    uid: () => string;
    BDD_CLASSIFIER_KINDS: ReadonlySet<string>;
    CANVAS_W: number;
    CANVAS_H: number;
    FILL_DEFAULT: string;
    KIND_META: Record<string, { label: string; icon: string; color: string }>;
    REL_STYLE: Partial<Record<string, object>>;
    TIMING_INTERNAL_KINDS: ReadonlySet<string>;
    document: Document;
    modalFocus: {
      activate: (options: { overlay: HTMLElement; dialog: HTMLElement; initialFocus: HTMLElement }) => RepositoryModal;
      closeOverlay: (overlay: HTMLElement, options: { restoreFocus: boolean }) => boolean;
    };
    state: { zoom: number; models: DiagramModels; diagrams: EditorDiagram[]; selectedId?: string | null };
    wrap: HTMLElement;
  }

  function create(dependencies?: ModelRepositoryDependencies) {
    const deps: Partial<ModelRepositoryDependencies> = dependencies || {};
    const missing: string[] = REQUIRED_FUNCTIONS.filter(name => typeof deps[name] !== 'function');
    REQUIRED_VALUES.forEach(name => {
      if (deps[name] == null) missing.push(name);
    });
    (['BDD_CLASSIFIER_KINDS', 'TIMING_INTERNAL_KINDS'] as const).forEach(name => {
      if (deps[name] != null && typeof deps[name].has !== 'function') missing.push(`${name}.has`);
    });
    if (deps.document != null && typeof deps.document.createElement !== 'function') {
      missing.push('document.createElement');
    }
    if (deps.modalFocus != null) {
      (['activate', 'closeOverlay'] as const).forEach(name => {
        if (typeof deps.modalFocus?.[name] !== 'function') missing.push(`modalFocus.${name}`);
      });
    }
    if (missing.length) {
      throw new TypeError(`Model Repository 의존성이 없습니다: ${[...new Set(missing)].join(', ')}`);
    }

    const {
      adoptView,
      createElement,
      diagramAllowsElementKind,
      dg,
      flashStatus,
      measure,
      render,
      renderAll,
      renderProps,
      sequenceLifelineTop,
      setSelection,
      snap,
      snapUp,
      snapshot,
      uid,
      BDD_CLASSIFIER_KINDS,
      CANVAS_W,
      CANVAS_H,
      FILL_DEFAULT,
      KIND_META,
      REL_STYLE,
      TIMING_INTERNAL_KINDS,
      document,
      modalFocus,
      state,
      wrap,
    } = deps as ModelRepositoryDependencies;

    function canPlaceKind(kind: string) {
      return diagramAllowsElementKind(dg().type, kind)
        && !DERIVED_VIEW_KINDS.includes(kind)
        && !TIMING_INTERNAL_KINDS.has(kind);
    }

    function canPlaceModel(model: DiagramModel) {
      const diagram = dg();
      return canPlaceKind(model.kind) && c4Model.canPlaceScopedModel(diagram, model)
        && (diagram.type !== 'c4deployment' || model.kind !== 'c4container' || !!c4Model.deploymentTarget(diagram, state.selectedId));
    }

    function viewportCentre() {
      return {
        x: snap((wrap.scrollLeft + wrap.clientWidth / 2) / state.zoom - DEFAULT_VIEW_SIZE.halfWidth),
        y: snap((wrap.scrollTop + wrap.clientHeight / 2) / state.zoom - DEFAULT_VIEW_SIZE.halfHeight),
      };
    }

    function createViewForModel(modelId: string, bounds?: DiagramBounds) {
      const model = state.models[modelId];
      if (!model) return null;
      if (model.kind === 'execution' || !canPlaceModel(model)) return null;
      const diagram = dg();
      const boundary = c4Model.scopeBoundary(diagram);
      const outside = diagram.type === 'c4component' && boundary
        && (model.kind === 'c4container' || model.kind === 'c4person' || model.kind === 'c4system');
      const contained = boundary && c4Model.scopeContainsKind(diagram.type, model.kind);
      const code = diagram.type === 'c4code' && contained;
      const deploymentNode = diagram.type === 'c4deployment' && model.kind === 'c4container'
        ? c4Model.deploymentTarget(diagram, state.selectedId) : undefined;
      const inside = deploymentNode || (code ? boundary : undefined);
      if (!bounds && (diagram.type === 'c4dynamic' || diagram.type === 'c4landscape') && c4Model.isParticipantKind(model.kind)) {
        bounds = findParticipantBounds(model, diagram.elements);
        if (!bounds) return null;
      }
      if (!bounds && (outside || inside)) {
        const { minW, minH } = measure({ ...model, x: 0, y: 0, w: 0, h: 0 });
        if (inside) {
          const left = snapUp(inside.x + C4_VIEW_GAP);
          const top = snapUp(inside.y + 64);
          const right = Math.min(CANVAS_W, Math.max(inside.x + inside.w, left + minW + C4_VIEW_GAP));
          const occupied = diagram.elements.filter(view => deploymentNode ? view.parentId === deploymentNode.id : view !== inside);
          bounds = findC4ViewBounds(minW, minH, occupied, left, top, right);
        } else if (outside) {
          bounds = findContextViewBounds(minW, minH, boundary, diagram.elements);
        }
        if (!bounds) return null;
      }
      const centre = bounds ?? viewportCentre();
      const y = dg().type === 'sequence' && model.kind === 'lifeline'
        ? sequenceLifelineTop(dg())
        : centre.y;
      const view: UnhydratedView = {
        id: uid(), modelId,
        x: Math.max(DEFAULT_VIEW_SIZE.margin, centre.x),
        y: Math.max(DEFAULT_VIEW_SIZE.margin, y),
        w: bounds?.w ?? 0, h: bounds?.h ?? 0, fill: FILL_DEFAULT,
      };
      if (deploymentNode) view.parentId = deploymentNode.id;
      if (contained) {
        view.parentId = boundary.id;
        if (!code) {
          view.x = Math.min(view.x, boundary.x + boundary.w - 216);
          view.y = Math.min(view.y, boundary.y + boundary.h - 96);
        }
      }
      if (VIEW_PRESETS[model.kind]) Object.assign(view, VIEW_PRESETS[model.kind]);
      if (model.kind === 'boundary' && dg().type === 'deployment') view.fill = '#ffffff';
      if (BDD_CLASSIFIER_KINDS.has(model.kind)) Object.assign(view, BDD_CLASSIFIER_PRESET);
      if (model.kind === 'lifeline' && dg().type === 'timing') Object.assign(view, TIMING_LIFELINE_PRESET);
      return adoptView(view);
    }

    function findContextViewBounds(w: number, h: number, boundary: DiagramBounds, occupied: DiagramBounds[]) {
      const gap = C4_VIEW_GAP;
      return findC4ViewBounds(w, h, occupied, gap, gap, CANVAS_W, snapUp(boundary.y + boundary.h + gap));
    }

    function findParticipantBounds(model: DiagramModel, occupied: DiagramBounds[]) {
      const { minW, minH } = measure({ ...model, x: 0, y: 0, w: 0, h: 0 });
      const obstacles = occupied.map(view => ({ ...view, w: view.w + 128 }));
      const right = Math.min(CANVAS_W, Math.max(wrap.clientWidth / state.zoom, minW + 96));
      return findC4ViewBounds(minW, minH, obstacles, snapUp(32), snapUp(96), right);
    }

    function findC4ViewBounds(w: number, h: number, occupied: DiagramBounds[], left: number, top: number, right: number, preferredY = top) {
      const gap = C4_VIEW_GAP;
      const rows = [...new Set([top, preferredY, ...occupied.map(view => snapUp(view.y + view.h + gap))])]
        .sort((a, b) => a - b);
      const rowOrder = rows.filter(y => y >= preferredY).concat(rows.filter(y => y < preferredY));
      const obstacles = occupied.slice().sort((a, b) => a.x - b.x);
      for (const y of rowOrder) {
        if (y < top || y + h + gap > CANVAS_H) continue;
        let x = left;
        for (const obstacle of obstacles) {
          if (obstacle.y + obstacle.h + gap <= y || y + h + gap <= obstacle.y) continue;
          if (x + w + gap <= obstacle.x) break;
          x = Math.max(x, snapUp(obstacle.x + obstacle.w + gap));
        }
        if (x + w + gap <= right) return { x, y, w, h };
      }
      return undefined;
    }

    function addC4ContextViews(context: EditorDiagram) {
      const diagram = dg();
      const boundary = c4Model.scopeBoundary(diagram);
      if (diagram.type !== 'c4container' || !boundary?.modelId || context.type !== 'c4context'
        || c4Model.contextSystem(context)?.modelId !== boundary.modelId) return;

      const placed = new Set(diagram.elements.map(view => view.modelId));
      const occupied: DiagramBounds[] = [...diagram.elements];
      const additions = new Map<string, DiagramBounds>();
      for (const { modelId } of context.elements) {
        if (!modelId || placed.has(modelId)) continue;
        const model = state.models[modelId];
        if (model?.kind !== 'c4person' && model?.kind !== 'c4system') continue;
        const { minW, minH } = measure({ ...model, x: 0, y: 0, w: 0, h: 0 });
        const bounds = findContextViewBounds(minW, minH, boundary, occupied);
        if (!bounds) {
          flashStatus(uiText('There is not enough space to add all context views.', '컨텍스트 뷰를 모두 배치할 공간이 부족합니다.'));
          return;
        }
        additions.set(modelId, bounds);
        occupied.push(bounds);
        placed.add(modelId);
      }

      if (!additions.size) {
        flashStatus(uiText('There are no new context views to add.', '추가할 새 컨텍스트 뷰가 없습니다.'));
        return;
      }
      snapshot();
      additions.forEach((bounds, modelId) => {
        const view = createViewForModel(modelId, bounds);
        if (view) diagram.elements.push(view);
      });
      render();
      flashStatus(uiText('Added {0} shared views from {1}.', '{1}에서 공유 뷰 {0}개를 추가했습니다.', additions.size, context.name));
    }

    let activeModal: RepositoryModal | null = null;

    function close(restoreFocus = true) {
      const overlay = document.getElementById(MODAL_ID);
      if (!overlay) { activeModal = null; return false; }
      const closed = activeModal?.close({ restoreFocus })
        || modalFocus.closeOverlay(overlay, { restoreFocus });
      activeModal = null;
      return closed;
    }

    function browsableModels(query: string) {
      const q = String(query || '').trim().toLowerCase();
      return Object.values(state.models)
        .filter(m => KIND_META[m.kind] && !REL_STYLE[m.kind] && m.kind !== 'execution')
        .filter(m => !q || `${m.name || ''} ${KIND_META[m.kind].label} ${displayLabel(KIND_META[m.kind])}`.toLowerCase().includes(q))
        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    }

    function viewCount(modelId: string) {
      return state.diagrams.reduce((n, d) => n + d.elements.filter(v => v.modelId === modelId).length, 0);
    }

    function hintText() {
      const type = dg().type;
      if (type === 'c4deployment') {
        return uiText('Select a deployment node, then add instances of existing C4 containers.',
          '배치 노드를 선택한 뒤 기존 C4 컨테이너의 인스턴스를 추가하세요.');
      }
      if (type === 'informationflow') {
        return uiText(
          'Use Add View to place a class, component, or actor as the sender or receiver of an information flow.',
          '클래스, 컴포넌트, 액터 등의 기존 모델을 뷰로 추가한 뒤 정보 흐름의 송신·수신 주체로 사용하세요.',
        );
      }
      if (type === 'requirement') {
        return uiText(
          'Use Add View to place a model, then connect it to a requirement with Satisfy, Verify, Refine, or Trace.',
          '기존 모델을 뷰로 추가한 뒤 요구사항에 충족, 검증, 구체화, 추적 관계로 연결하세요.',
        );
      }
      return uiText('Views of the same model share its name and properties.', '같은 모델을 여러 다이어그램에 배치하면 이름과 속성이 함께 동기화됩니다.');
    }

    function addView(modelId: string, modal: RepositoryModal) {
      const view = createViewForModel(modelId);
      if (!view) {
        flashStatus(uiText('This model view could not be placed in the diagram.', '이 다이어그램에 모델 뷰를 배치할 수 없습니다.'));
        return;
      }
      snapshot();
      dg().elements.push(view);
      if (view.kind === 'compositestate') {
        const region = adoptView(createElement('region', view.x, view.y));
        region.parentId = view.id; region.regionOrder = 0;
        dg().elements.push(region);
      }
      setSelection([view.id]); modal.close(); renderAll();
    }

    function addParticipants(ids: ReadonlySet<string>, modal: RepositoryModal, feedback: HTMLElement) {
      const diagram = dg();
      if ((diagram.type !== 'c4dynamic' && diagram.type !== 'c4landscape') || !ids.size) return;
      const placed = new Set(diagram.elements.map(view => view.modelId));
      const occupied: DiagramBounds[] = [...diagram.elements];
      const placements = new Map<string, DiagramBounds>();
      for (const id of ids) {
        const model = state.models[id];
        if (!model || placed.has(id) || !c4Model.isParticipantKind(model.kind) || !canPlaceModel(model)) {
          feedback.textContent = uiText('A selected participant is no longer available.', '선택한 참여자 중 추가할 수 없는 모델이 있습니다.');
          return;
        }
        const bounds = findParticipantBounds(model, occupied);
        if (!bounds) {
          feedback.textContent = uiText('There is not enough room to place all selected participants.', '선택한 참여자를 모두 배치할 공간이 부족합니다.');
          return;
        }
        placements.set(id, bounds);
        occupied.push(bounds);
      }
      snapshot();
      const views = [...placements].map(([id, bounds]) => createViewForModel(id, bounds)!);
      diagram.elements.push(...views);
      setSelection(diagram.type === 'c4dynamic' ? views.map(view => view.id) : []);
      modal.close();
      renderAll();
    }

    function sharedC4Relationships(diagram: EditorDiagram) {
      const views = new Map<string, DiagramElement>();
      for (const view of diagram.elements) {
        if (!view.modelId || !c4Model.isRelationshipEndpoint(view.kind, view)) continue;
        if (!views.has(view.modelId) || view.c4ContextFocus) views.set(view.modelId, view);
      }
      const placed = new Set(diagram.relations.map(view => view.modelId));
      const matches: SharedC4Relationship[] = [];
      for (const model of Object.values(state.models)) {
        if (model.kind !== 'c4relationship' || placed.has(model.id) || !model.fromModelId || !model.toModelId) continue;
        const from = views.get(model.fromModelId);
        const to = views.get(model.toModelId);
        if (from && to && from !== to) matches.push({ model, from, to });
      }
      return matches;
    }

    function addSharedC4Relationship(modelId: string, diagram: EditorDiagram, modal: RepositoryModal) {
      if (dg() !== diagram) return;
      const match = sharedC4Relationships(diagram).find(({ model }) => model.id === modelId);
      if (!match) return;
      snapshot();
      const relation = adoptView({
        id: uid(), modelId, kind: match.model.kind, from: match.from.id, to: match.to.id,
      });
      diagram.relations.push(relation);
      setSelection([relation.id]);
      modal.close({ restoreFocus: false });
      renderAll();
      wrap.focus?.({ preventScroll: true });
    }

    let rowNameSequence = 0;

    function repositoryRow(model: DiagramModel, title: string, detail: string) {
      const row = document.createElement('div'); row.className = 'model-repository-row';
      row.setAttribute('role', 'listitem');
      const icon = document.createElement('span');
      icon.className = 'ex-icon'; icon.style.background = KIND_META[model.kind].color; icon.textContent = KIND_META[model.kind].icon;
      const info = document.createElement('div'); info.className = 'model-repository-info';
      const name = document.createElement('div'); name.className = 'model-repository-name'; name.textContent = title;
      name.id = `uml-model-row-${++rowNameSequence}`;
      const meta = document.createElement('div'); meta.className = 'model-repository-meta'; meta.textContent = detail;
      info.append(name, meta);
      icon.setAttribute('aria-hidden', 'true');
      return { row, icon, info, name, meta };
    }

    function buildRelationshipRow({ model, from, to }: SharedC4Relationship, diagram: EditorDiagram, modal: RepositoryModal) {
      const endpoints = uiLabel('{0} → {1}', '{0} → {1}', from.name || from.modelId, to.name || to.modelId);
      const detail = model.c4Technology ? `${endpoints} · ${model.c4Technology}` : endpoints;
      const { row, icon, info, name, meta } = repositoryRow(model, model.name || uiLabel('Relationship', '관계'), detail);
      meta.id = `${name.id}-endpoints`;
      const action = document.createElement('button');
      action.type = 'button';
      action.id = `${name.id}-action`;
      action.className = 'model-repository-action';
      action.textContent = uiLabel('Add Relationship', '관계 추가');
      action.setAttribute('aria-labelledby', `${action.id} ${name.id} ${meta.id}`);
      action.addEventListener('click', () => addSharedC4Relationship(model.id, diagram, modal));
      row.append(icon, info, action);
      return row;
    }

    function buildRow(model: DiagramModel, modal: RepositoryModal, participants?: ParticipantSelection) {
      const count = viewCount(model.id);
      const detail = uiLabel('{0} · {1} · {2} view{3}', '{0} · {1} · 뷰 {2}개', displayLabel(KIND_META[model.kind]), model.id, count, count === 1 ? '' : 's');
      const { row, icon, info, name } = repositoryRow(model, model.name || '(unnamed)', detail);
      if (participants) {
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.id = `${name.id}-participant`;
        checkbox.setAttribute('aria-labelledby', name.id);
        checkbox.checked = participants.ids.has(model.id);
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) participants.ids.add(model.id);
          else participants.ids.delete(model.id);
          participants.update();
        });
        const label = document.createElement('label');
        label.htmlFor = checkbox.id;
        label.className = 'model-participant-label';
        label.append(icon, info);
        row.append(checkbox, label);
        return row;
      }
      const action = document.createElement('button'); action.className = 'model-repository-action';
      const diagram = dg();
      const isInstance = diagram.type === 'c4deployment' && model.kind === 'c4container';
      const existing = diagram.elements.find(v => v.modelId === model.id);
      if (existing && !isInstance) {
        action.textContent = uiLabel('Select', '선택');
        action.addEventListener('click', () => {
          setSelection([existing.id]); modal.close(); render(); renderProps();
        });
      } else if (canPlaceModel(model)) {
        action.textContent = isInstance ? uiLabel('Add Instance', '인스턴스 추가') : uiLabel('Add View', '뷰 추가');
        action.addEventListener('click', () => addView(model.id, modal));
      } else {
        action.textContent = uiLabel('Not compatible', '이 다이어그램에서 사용할 수 없음'); action.disabled = true;
      }
      action.id = `${name.id}-action`;
      action.setAttribute('aria-labelledby', `${action.id} ${name.id}`);
      row.append(icon, info, action);
      return row;
    }

    function open(mode?: 'participants' | 'relationships') {
      const diagram = dg();
      const landscape = diagram.type === 'c4landscape';
      const selectingRelationships = mode === 'relationships';
      if (selectingRelationships && !landscape && diagram.type !== 'c4context') return;
      const selectingParticipants = mode === 'participants' && (diagram.type === 'c4dynamic' || landscape);
      close(false);
      const overlay = document.createElement('div');
      overlay.id = MODAL_ID;
      overlay.className = 'modal-overlay';
      const dialog = document.createElement('div');
      dialog.className = 'model-repository-dialog';
      const header = document.createElement('div');
      header.className = 'model-repository-header';
      const title = document.createElement('strong');
      title.textContent = selectingRelationships ? uiLabel('Add Shared Relationships', '공유 관계 추가')
        : selectingParticipants ? landscape ? uiLabel('Add Shared Views', '공유 뷰 추가') : uiLabel('Add Participants', '참여자 추가')
          : uiLabel('Project Models', '프로젝트 모델');
      const closeButton = document.createElement('button'); closeButton.type = 'button'; closeButton.className = 'modal-close'; closeButton.textContent = '×';
      closeButton.title = uiText('Close', '닫기');
      closeButton.setAttribute('aria-label', selectingRelationships
        ? uiText('Close Shared Relationships', '공유 관계 닫기') : uiText('Close Project Models', '프로젝트 모델 닫기'));
      header.append(title, closeButton);
      const search = document.createElement('input');
      const searchLabel = selectingRelationships
        ? uiText('Search by relationship, endpoint, or protocol', '관계 이름, 연결 대상 또는 프로토콜 검색')
        : uiText('Search by model name or type', '모델 이름 또는 종류 검색');
      search.className = 'model-search'; search.type = 'search'; search.placeholder = searchLabel;
      search.setAttribute('aria-label', searchLabel);
      const list = document.createElement('div'); list.className = 'model-repository-list';
      list.setAttribute('aria-live', 'polite');
      const hint = document.createElement('div');
      hint.className = 'model-repository-hint';
      hint.textContent = selectingRelationships
        ? uiText('Both endpoint models must already be in this diagram.', '관계의 양쪽 모델이 이 다이어그램에 이미 배치되어 있어야 합니다.')
        : selectingParticipants
          ? uiText('Select models to place their shared views in this diagram.', '이 다이어그램에 공유 뷰로 배치할 모델을 선택하세요.')
          : hintText();
      const footer = document.createElement('div');
      footer.className = 'model-participant-footer';
      const feedback = document.createElement('span');
      feedback.setAttribute('role', 'status');
      const addSelected = document.createElement('button');
      addSelected.type = 'button';
      addSelected.className = 'model-repository-action';
      const participants: ParticipantSelection | undefined = selectingParticipants ? {
        ids: new Set(),
        update() {
          feedback.textContent = '';
          addSelected.disabled = !this.ids.size;
          addSelected.textContent = uiLabel('Add Selected ({0})', '선택 항목 추가 ({0})', this.ids.size);
        },
      } : undefined;

      const renderList = () => {
        list.textContent = '';
        let rows: HTMLElement[];
        if (selectingRelationships) {
          const query = search.value.trim().toLowerCase();
          rows = sharedC4Relationships(diagram)
            .filter(({ model, from, to }) =>
              [model.name, from.name, to.name, model.c4Technology].join(' ').toLowerCase().includes(query))
            .sort((a, b) => (a.model.name || '').localeCompare(b.model.name || ''))
            .map(relationship => buildRelationshipRow(relationship, diagram, modal));
        } else {
          const matches = browsableModels(search.value);
          const placed = participants && new Set(dg().elements.map(view => view.modelId));
          const models = placed ? matches.filter(model =>
            c4Model.isParticipantKind(model.kind) && !placed.has(model.id) && canPlaceModel(model)) : matches;
          rows = models.map(model => buildRow(model, modal, participants));
        }
        if (!rows.length) {
          list.removeAttribute('role'); list.removeAttribute('aria-label');
          const empty = document.createElement('div'); empty.className = 'model-repository-empty';
          empty.textContent = selectingRelationships ? uiText('No matching relationships.', '일치하는 관계가 없습니다.')
            : uiText('No matching models.', '일치하는 모델이 없습니다.');
          list.appendChild(empty); return;
        }
        list.setAttribute('role', 'list');
        list.setAttribute('aria-label', selectingRelationships
          ? uiText('Relationships: {0}', '관계 {0}개', rows.length) : uiText('Models: {0}', '모델 {0}개', rows.length));
        rows.forEach(row => list.appendChild(row));
      };
      search.addEventListener('input', renderList);
      dialog.append(header, search, hint, list);
      if (participants) {
        participants.update();
        addSelected.addEventListener('click', () => addParticipants(participants.ids, modal, feedback));
        footer.append(feedback, addSelected);
        dialog.appendChild(footer);
      }
      overlay.appendChild(dialog); document.body.appendChild(overlay);
      const modal = modalFocus.activate({ overlay, dialog, initialFocus: search });
      activeModal = modal;
      closeButton.addEventListener('click', () => modal.requestClose('close-button'));
      overlay.addEventListener('mousedown', ev => {
        if (ev.target === overlay) modal.requestClose('backdrop');
      });
      renderList(); modal.focusInitial(search);
      return overlay;
    }

    return Object.freeze({
      canPlaceKind,
      addC4ContextViews,
      close,
      createViewForModel,
      open,
    });
  }

  return Object.freeze({
    REQUIRED_FUNCTIONS,
    REQUIRED_VALUES,
    DERIVED_VIEW_KINDS,
    VIEW_PRESETS,
    MODAL_ID,
    create,
  });
}
