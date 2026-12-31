import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from '@playwright/test';
import exporters from '../../dist/browser/io/exporters.js';

const artifactDirectory = new URL('../.runtime/c4-mermaid/', import.meta.url);
let browser;
let mermaidBundle;

before(async () => {
  assert.ok(process.env.MERMAID_BUNDLE, 'Set MERMAID_BUNDLE to the path of a Mermaid browser bundle');
  mermaidBundle = resolve(process.env.MERMAID_BUNDLE);
  await mkdir(artifactDirectory, { recursive: true });
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
});

async function renderExport(name, diagram, models, width = 1440) {
  const source = exporters.exportMermaid(diagram, models);
  await writeFile(new URL(`${name}.mmd`, artifactDirectory), source);
  const viewport = { width, height: 1000 };
  const page = await browser.newPage({ viewport, screen: viewport });
  try {
    await page.setContent('<main></main>');
    await page.addScriptTag({ path: mermaidBundle });
    const markup = await page.evaluate(
      async ({ name, source }) => {
        const mermaid = window.mermaid.default ?? window.mermaid;
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' });
        const { svg } = await mermaid.render(name, source);
        document.querySelector('main').innerHTML = svg;
        return svg;
      },
      { name, source },
    );
    await writeFile(new URL(`${name}.svg`, artifactDirectory), markup);
    return await page.locator('main svg').evaluate(inspectSvg, diagram.type);
  } finally {
    await page.close();
  }
}

function inspectSvg(svg, sourceType) {
  const text = (element) => {
    const rows = element?.querySelectorAll('.row');
    return rows?.length ? [...rows].map((row) => row.textContent).join(' ') : (element?.textContent.trim() ?? '');
  };
  const boundsOf = (element) => element.getBoundingClientRect().toJSON();
  const diagramType = svg.getAttribute('aria-roledescription');
  const distanceToBounds = ({ x, y }, { left, top, right, bottom }) =>
    Math.hypot(Math.max(left - x, x - right, 0), Math.max(top - y, y - bottom, 0));
  const nearestShape = (point, shapes) =>
    shapes.reduce((closest, candidate) => {
      if (!closest || distanceToBounds(point, candidate.bounds) < distanceToBounds(point, closest.bounds)) {
        return candidate;
      }
      return closest;
    }, null);
  const arrowShapes = (arrow, shapes) => {
    const matrix = arrow.getScreenCTM();
    const points = [0, arrow.getTotalLength()].map((distance) =>
      arrow.getPointAtLength(distance).matrixTransform(matrix),
    );
    return points.map((point) => {
      const shape = nearestShape(point, shapes);
      return { shape, gap: shape ? distanceToBounds(point, shape.bounds) : Infinity };
    });
  };
  const arrowEndpoints = (arrow, shapes) => {
    const [from, to] = arrowShapes(arrow, shapes);
    return { from: from.shape?.name, to: to.shape?.name };
  };

  if (diagramType === 'classDiagram') {
    const classes = [...svg.querySelectorAll('g.nodes > g.node:has(.label-group)')].map((node) => ({
      name: text(node.querySelector('.label-group')),
      members: [...node.querySelectorAll('.members-group .nodeLabel, .methods-group .nodeLabel')].map(text),
      bounds: boundsOf(node),
    }));
    const scopes = [...svg.querySelectorAll('g.cluster')].map((scope) => ({
      name: text(scope.querySelector('.cluster-label')),
      bounds: boundsOf(scope.querySelector(':scope > rect')),
    }));
    const arrows = [...svg.querySelectorAll('path[data-edge="true"]')].map((arrow) => {
      const markerId = arrow.getAttribute('marker-end')?.match(/^url\(#(.+)\)$/)?.[1];
      const marker = markerId && svg.getElementById(markerId);
      return { ...arrowEndpoints(arrow, classes), marker: marker?.id };
    });
    return {
      namespace: svg.namespaceURI,
      diagramType,
      title: text(svg.querySelector('.classDiagramTitleText')),
      classes,
      scopes,
      arrows,
      relationshipLabels: [...svg.querySelectorAll('span.edgeLabel')].map(text),
    };
  }

  const participantLabels = [...svg.querySelectorAll('.c4-name')];
  const participants = participantLabels.map((label) => {
    const shape = label.closest('.label').parentElement;
    const outline = shape.querySelector(':scope > .label-container');
    return {
      id: shape.id,
      name: text(label),
      bounds: boundsOf(shape),
      fill: outline ? getComputedStyle(outline).fill : '',
      outline: outline?.localName,
    };
  });
  const nodes = [...svg.querySelectorAll('g')].flatMap((group) => {
    const title = group.querySelector(':scope > text');
    const boundary = group.querySelector(':scope > rect:not(.background)');
    if (!title || !boundary) return [];
    const heading = [...group.querySelectorAll(':scope > text')].map(boundsOf);
    return [{ name: text(title), bounds: boundsOf(boundary), heading }];
  });
  const arrowElements = [...svg.querySelectorAll('line[marker-end], path[marker-end]')];
  const connections =
    sourceType === 'c4deployment'
      ? arrowElements.map((arrow) => {
          const [from, to] = arrowShapes(arrow, participants);
          const markerId = arrow.getAttribute('marker-end')?.match(/^url\(#(.+)\)$/)?.[1];
          const marker = markerId && svg.getElementById(markerId);
          return {
            from: from.shape?.id,
            to: to.shape?.id,
            maxGap: Math.max(from.gap, to.gap),
            directed:
              marker?.localName === 'marker' &&
              marker.getAttribute('orient') === 'auto' &&
              !arrow.hasAttribute('marker-start'),
          };
        })
      : [];
  const relationshipTextBounds = [];
  const arrows = arrowElements.map((arrow) => {
    const lines = [];
    let protocol = '';
    for (let label = arrow.nextElementSibling; label?.matches('text'); label = label.nextElementSibling) {
      if (!text(label)) continue;
      relationshipTextBounds.push(boundsOf(label));
      if (label.getAttribute('font-style') === 'italic') protocol = text(label);
      else lines.push(text(label));
    }
    return { ...arrowEndpoints(arrow, participants), label: lines.join('\n'), protocol };
  });
  const pathCollisions = [];
  const shapeCollisions = [];
  const sharedPaths = [];
  const checkRouting = sourceType === 'c4landscape' || sourceType === 'c4deployment';
  if (checkRouting || ['c4context', 'c4container', 'c4component', 'c4dynamic', 'c4deployment'].includes(sourceType)) {
    const outlines = checkRouting
      ? participantLabels.map((name) =>
          [
            ...name
              .closest('.label')
              .parentElement.querySelectorAll(':scope > .label-container, :scope > .label-container *'),
          ]
            .filter((shape) => shape instanceof SVGGeometryElement)
            .map((shape) => ({ shape, inverse: shape.getScreenCTM().inverse() })),
        )
      : [];
    if (outlines.some((parts) => !parts.length)) throw new Error('Missing C4 participant outline');
    const inversePaths = checkRouting ? arrowElements.map((arrow) => arrow.getScreenCTM().inverse()) : [];
    for (const [index, arrow] of arrowElements.entries()) {
      const matrix = arrow.getScreenCTM();
      const length = arrow.getTotalLength();
      const steps = Math.max(1, Math.ceil(length));
      const ends = [0, length].map((d) =>
        nearestShape(arrow.getPointAtLength(d).matrixTransform(matrix), participants),
      );
      const others = outlines.filter((_, i) => !ends.includes(participants[i])).flat();
      const runs = new Array(checkRouting ? index : 0).fill(0);
      const longest = new Array(runs.length).fill(0);
      let crossesShape = false;
      for (let step = 0; step <= steps; step++) {
        const point = arrow.getPointAtLength((step * length) / steps).matrixTransform(matrix);
        if (others.some(({ shape, inverse }) => shape.isPointInFill(point.matrixTransform(inverse)))) {
          crossesShape = true;
        }
        for (let i = 0; i < runs.length; i++) {
          runs[i] = arrowElements[i].isPointInStroke(point.matrixTransform(inversePaths[i]))
            ? runs[i] + length / steps
            : 0;
          longest[i] = Math.max(longest[i], runs[i]);
        }
        const hit = relationshipTextBounds.findIndex(
          ({ left, right, top, bottom }) =>
            point.x >= left - 2 && point.x <= right + 2 && point.y >= top - 2 && point.y <= bottom + 2,
        );
        if (hit !== -1 && pathCollisions.at(-1)?.arrow !== index) {
          pathCollisions.push({ arrow: index, type: arrow.localName, text: hit });
        }
      }
      if (crossesShape) shapeCollisions.push(index);
      longest.forEach((distance, i) => {
        if (distance >= 16) sharedPaths.push([i, index, Math.round(distance)]);
      });
    }
  }
  return {
    namespace: svg.namespaceURI,
    diagramType,
    labels: [...svg.querySelectorAll('text')].map(text),
    participants,
    nodes,
    arrows,
    connections,
    viewport: boundsOf(svg),
    arrowBounds: arrowElements.map(boundsOf),
    relationshipTextBounds,
    pathCollisions,
    shapeCollisions,
    sharedPaths,
  };
}

function findBounds(shapes, name) {
  const matches = shapes.filter((shape) => shape.name === name);
  assert.equal(matches.length, 1, `Expected exactly one rendered ${name}`);
  return matches[0].bounds;
}

function inside(child, parent) {
  return (
    child.left > parent.left && child.right < parent.right && child.top > parent.top && child.bottom < parent.bottom
  );
}

function separated(first, second, tolerance = 0) {
  return (
    first.right <= second.left + tolerance ||
    first.left >= second.right - tolerance ||
    first.bottom <= second.top + tolerance ||
    first.top >= second.bottom - tolerance
  );
}

function assertClearRelationshipText(svg, expectedCount) {
  assert.equal(svg.relationshipTextBounds.length, expectedCount);
  if (svg.participants.length > 2) {
    assert.deepEqual(svg.sharedPaths, [], 'Arrows must not follow another stroke for 16 SVG units');
  }
  assert.deepEqual(svg.shapeCollisions, [], 'An arrow must avoid other participants');
  assert.deepEqual(svg.pathCollisions, [], 'Relationship paths must stay clear of labels and protocols');
  for (const [index, label] of svg.relationshipTextBounds.entries()) {
    assert.ok(inside(label, svg.viewport), 'Relationship text must fit inside the SVG');
    assert.ok(
      svg.participants.every(({ bounds }) => separated(label, bounds)),
      'Relationship text must stay clear of participant shapes',
    );
    assert.ok(
      svg.nodes.every(({ heading }) => heading.every((line) => separated(label, line))),
      'Relationship text must stay clear of boundary headings',
    );
    assert.ok(
      svg.relationshipTextBounds.slice(index + 1).every((other) => separated(label, other, 0.125)),
      'Relationship text must stay clear of other labels',
    );
  }
}

function assertClearBoundaryOutlines(svg) {
  for (const label of svg.relationshipTextBounds) {
    assert.ok(
      svg.nodes.every(({ bounds }) => inside(label, bounds) || separated(label, bounds)),
      'Text must clear the node outlines',
    );
  }
}

const requestLabel = '신규 주문 처리에서 결제 승인과 배송 상태 변경 이력까지 확인하고 결과를 기록합니다';
const responseLabel = '주문 처리 결과와 환불 승인 상태 변경 내역을 검증한 뒤 다시 알려줍니다';

function assertContainerScope(svg, textCount) {
  const boundary = findBounds(svg.nodes, 'Orders');
  assert.ok(svg.labels.includes('[SYSTEM]'));
  for (const name of ['Orders API', 'Orders DB']) {
    assert.ok(inside(findBounds(svg.participants, name), boundary), `${name} must render inside Orders`);
  }
  assert.equal(svg.participants.find(({ name }) => name === 'Orders API').outline, 'rect');
  assert.equal(svg.participants.find(({ name }) => name === 'Orders DB').outline, 'path');
  assert.ok(separated(findBounds(svg.participants, 'Buyer'), boundary), 'Buyer must render outside Orders');
  assertClearRelationshipText(svg, textCount);
  for (const label of svg.relationshipTextBounds) {
    assert.ok(inside(label, boundary) || separated(label, boundary), 'Relationship text must clear the system outline');
  }
}

for (const width of [800, 1440]) {
  test(`renders L1 relationships with clear labels and correct directions at ${width}px`, async () => {
    const models = {
      buyer: { id: 'buyer', kind: 'c4person', name: '구매 담당자' },
      identity: { id: 'identity', kind: 'c4system', name: 'Identity Provider' },
      orders: { id: 'orders', kind: 'c4system', name: 'Orders', c4Description: '주문 처리\nRegional fulfillment' },
      submit: { id: 'submit', kind: 'c4relationship', name: 'Checks out', c4Technology: 'HTTPS' },
      authenticate: { id: 'authenticate', kind: 'c4relationship', name: 'Issues token', c4Technology: 'OIDC' },
    };
    const elements = [
      { id: 'buyer', modelId: 'buyer' },
      { id: 'orders', modelId: 'orders', c4ContextFocus: true },
      { id: 'identity', modelId: 'identity' },
    ];
    const relations = [
      { id: 'submit', modelId: 'submit', from: 'buyer', to: 'orders' },
      { id: 'authenticate', modelId: 'authenticate', from: 'identity', to: 'orders' },
    ];

    const svg = await renderExport(`l1-context-${width}`, { type: 'c4context', elements, relations }, models, width);
    assert.equal(svg.diagramType, 'c4');
    assert.ok(svg.labels.includes('주문 처리 Regional fulfillment'));
    assert.deepEqual(svg.arrows, [
      { from: '구매 담당자', to: 'Orders', label: 'Checks out', protocol: '[HTTPS]' },
      { from: 'Identity Provider', to: 'Orders', label: 'Issues token', protocol: '[OIDC]' },
    ]);
    assertClearRelationshipText(svg, 4);

    models.authenticate.name = requestLabel;
    models.callback = { id: 'callback', kind: 'c4relationship', name: responseLabel, c4Technology: 'AMQP' };
    relations.push({ id: 'callback', modelId: 'callback', from: 'orders', to: 'identity' });
    const bidirectional = await renderExport(
      `l1-bidirectional-${width}`,
      { type: 'c4context', elements, relations },
      models,
      width,
    );
    assert.deepEqual(bidirectional.arrows, [
      { from: '구매 담당자', to: 'Orders', label: 'Checks out', protocol: '[HTTPS]' },
      { from: 'Identity Provider', to: 'Orders', label: requestLabel, protocol: '[OIDC]' },
      { from: 'Orders', to: 'Identity Provider', label: responseLabel, protocol: '[AMQP]' },
    ]);
    assertClearRelationshipText(bidirectional, 6);
  });

  test(`renders L2 relationship labels clear of arrows and containers at ${width}px`, async () => {
    const models = {
      orders: { id: 'orders', kind: 'c4system', name: 'Orders' },
      buyer: { id: 'buyer', kind: 'c4person', name: 'Buyer' },
      api: { id: 'api', kind: 'c4container', name: 'Orders API', c4Technology: 'TypeScript' },
      db: { id: 'db', kind: 'c4container', name: 'Orders DB', c4ContainerType: 'database', c4Technology: 'PostgreSQL' },
      write: { id: 'write', kind: 'c4relationship', name: 'Writes orders', c4Technology: 'SQL/TLS' },
    };
    const elements = [
      { id: 'buyer', modelId: 'buyer' },
      { id: 'system-boundary', modelId: 'orders', c4Boundary: true },
      { id: 'api', modelId: 'api', parentId: 'system-boundary' },
      { id: 'db', modelId: 'db', parentId: 'system-boundary' },
    ];
    const relations = [{ id: 'write', modelId: 'write', from: 'api', to: 'db' }];

    const svg = await renderExport(
      `l2-container-${width}`,
      { type: 'c4container', elements, relations },
      models,
      width,
    );
    assertContainerScope(svg, 2);
    assert.deepEqual(svg.arrows, [
      { from: 'Orders API', to: 'Orders DB', label: 'Writes orders', protocol: '[SQL/TLS]' },
    ]);

    const customerLabel = '고객이 주문 승인 결과와 처리 상태 변경 내역을 확인합니다';
    models.write.name = requestLabel;
    models.receipt = { id: 'receipt', kind: 'c4relationship', name: responseLabel, c4Technology: 'AMQP' };
    models.submit = { id: 'submit', kind: 'c4relationship', name: customerLabel, c4Technology: 'HTTPS' };
    const bidirectional = await renderExport(
      `l2-bidirectional-${width}`,
      {
        type: 'c4container',
        elements,
        relations: [
          ...relations,
          { id: 'receipt', modelId: 'receipt', from: 'db', to: 'api' },
          { id: 'submit', modelId: 'submit', from: 'buyer', to: 'api' },
        ],
      },
      models,
      width,
    );
    assert.deepEqual(bidirectional.arrows, [
      { from: 'Orders API', to: 'Orders DB', label: requestLabel, protocol: '[SQL/TLS]' },
      { from: 'Orders DB', to: 'Orders API', label: responseLabel, protocol: '[AMQP]' },
      { from: 'Buyer', to: 'Orders API', label: customerLabel, protocol: '[HTTPS]' },
    ]);
    assertContainerScope(bidirectional, 6);
  });
}

test('renders L3 components inside their container boundary and a sibling container outside it', async () => {
  const models = {
    api: {
      id: 'api',
      kind: 'c4container',
      name: 'Orders API',
      c4Technology: 'Node.js',
      c4Description: 'Handles checkout',
    },
    db: { id: 'db', kind: 'c4container', name: 'Orders DB', c4ContainerType: 'database' },
    controller: { id: 'controller', kind: 'c4component', name: 'Order Controller', c4Technology: 'Express' },
    repository: { id: 'repository', kind: 'c4component', name: 'Order Repository', c4Technology: 'TypeScript' },
    write: { id: 'write', kind: 'c4relationship', name: 'Stores orders', c4Technology: 'SQL/TLS' },
  };
  const elements = [
    { id: 'db', modelId: 'db' },
    { id: 'container-boundary', modelId: 'api', c4Boundary: true },
    { id: 'controller', modelId: 'controller', parentId: 'container-boundary' },
    { id: 'repository', modelId: 'repository', parentId: 'container-boundary' },
  ];
  const relations = [{ id: 'write', modelId: 'write', from: 'repository', to: 'db' }];

  const svg = await renderExport('l3-component', { type: 'c4component', elements, relations }, models);
  const boundary = findBounds(svg.nodes, 'Orders API');
  for (const label of [
    '[CONTAINER]',
    'Node.js',
    'Handles checkout',
    '[Component: Express]',
    '[Component: TypeScript]',
  ]) {
    assert.ok(svg.labels.includes(label), `Expected rendered label ${label}`);
  }
  for (const name of ['Order Controller', 'Order Repository']) {
    assert.ok(inside(findBounds(svg.participants, name), boundary), `${name} must render inside Orders API`);
  }
  assert.ok(separated(findBounds(svg.participants, 'Orders DB'), boundary), 'Orders DB must render outside Orders API');
  assert.deepEqual(svg.arrows, [
    { from: 'Order Repository', to: 'Orders DB', label: 'Stores orders', protocol: '[SQL/TLS]' },
  ]);
  assertClearRelationshipText(svg, 2);

  models.write.name = requestLabel;
  models.reply = { id: 'reply', kind: 'c4relationship', name: responseLabel, c4Technology: 'AMQP' };
  relations.push({ id: 'reply', modelId: 'reply', from: 'db', to: 'repository' });
  for (const width of [1440, 800]) {
    const result = await renderExport(
      'l3-bidirectional-' + width,
      { type: 'c4component', elements, relations },
      models,
      width,
    );
    const scope = findBounds(result.nodes, 'Orders API');
    for (const name of ['Order Controller', 'Order Repository']) {
      assert.ok(inside(findBounds(result.participants, name), scope));
    }
    assert.ok(separated(findBounds(result.participants, 'Orders DB'), scope));
    assert.deepEqual(result.arrows, [
      { from: 'Order Repository', to: 'Orders DB', label: requestLabel, protocol: '[SQL/TLS]' },
      { from: 'Orders DB', to: 'Order Repository', label: responseLabel, protocol: '[AMQP]' },
    ]);
    assertClearRelationshipText(result, 4);
    assertClearBoundaryOutlines(result);
  }
});

for (const width of [800, 1440]) {
  test(`renders L3 internal and cross-boundary relationships with clear labels at ${width}px`, async () => {
    const models = {
      api: {
        id: 'api',
        kind: 'c4container',
        name: 'Orders API',
        c4Technology: 'Node.js',
        c4Description: 'Handles checkout',
      },
      buyer: { id: 'buyer', kind: 'c4person', name: 'Buyer' },
      db: { id: 'db', kind: 'c4container', name: 'Orders DB', c4ContainerType: 'database' },
      controller: { id: 'controller', kind: 'c4component', name: 'Order Controller', c4Technology: 'Express' },
      service: { id: 'service', kind: 'c4component', name: 'Order Service', c4Technology: 'TypeScript' },
      repository: { id: 'repository', kind: 'c4component', name: 'Order Repository', c4Technology: 'TypeScript' },
    };
    const internal = ['controller', 'service', 'repository'];
    const external = ['buyer', 'db'];
    const elements = [
      ...external.map((id) => ({ id, modelId: id })),
      { id: 'container-boundary', modelId: 'api', c4Boundary: true },
      ...internal.map((id) => ({ id, modelId: id, parentId: 'container-boundary' })),
    ];
    const relationships = [
      ['buyer', 'controller', requestLabel, 'HTTPS'],
      ['controller', 'service', requestLabel, 'JSON/RPC'],
      ['service', 'repository', responseLabel, 'gRPC'],
      ['repository', 'db', requestLabel, 'SQL/TLS'],
      ['db', 'repository', responseLabel, 'AMQP'],
      ['service', 'buyer', responseLabel, 'SSE'],
    ];
    const relations = relationships.map(([from, to, name, protocol], index) => {
      const id = 'relationship-' + index;
      models[id] = { id, kind: 'c4relationship', name, c4Technology: protocol };
      return { id, modelId: id, from, to };
    });
    const result = await renderExport(`l3-mixed-${width}`, { type: 'c4component', elements, relations }, models, width);
    const boundary = findBounds(result.nodes, 'Orders API');
    for (const id of internal) {
      assert.ok(inside(findBounds(result.participants, models[id].name), boundary));
    }
    for (const id of external) {
      assert.ok(separated(findBounds(result.participants, models[id].name), boundary));
    }
    for (const label of ['[CONTAINER]', 'Node.js', 'Handles checkout']) {
      assert.ok(result.labels.includes(label));
    }
    assert.deepEqual(
      result.arrows,
      relationships.map(([from, to, label, protocol]) => ({
        from: models[from].name,
        to: models[to].name,
        label,
        protocol: `[${protocol}]`,
      })),
    );
    assertClearRelationshipText(result, relationships.length * 2);
    assertClearBoundaryOutlines(result);
  });
}

const engine = { id: 'engine', kind: 'c4component', name: 'Billing Engine' };
const codeBoundary = { id: 'component-boundary', modelId: 'engine', c4Boundary: true };

test('renders L4 classes in their component namespace with a directed dependency', async () => {
  const models = {
    engine,
    service: {
      id: 'service',
      kind: 'class',
      name: 'InvoiceService',
      attributes: ['- currency: string'],
      operations: ['+ total(): Money'],
    },
    repository: { id: 'repository', kind: 'interface', name: 'InvoiceRepository' },
    dependency: { id: 'dependency', kind: 'dependency', name: 'stores' },
  };
  const elements = [
    codeBoundary,
    { id: 'service-view', modelId: 'service', parentId: codeBoundary.id },
    { id: 'repository-view', modelId: 'repository', parentId: codeBoundary.id },
  ];
  const relations = [{ id: 'dependency-view', modelId: 'dependency', from: 'service-view', to: 'repository-view' }];

  const svg = await renderExport('l4-code', { type: 'c4code', elements, relations }, models);
  assert.equal(svg.diagramType, 'classDiagram');
  const scope = findBounds(svg.scopes, 'Billing Engine');
  assert.deepEqual(svg.classes.map(({ name }) => name).sort(), ['InvoiceRepository', 'InvoiceService']);
  for (const { name, bounds } of svg.classes) {
    assert.ok(inside(bounds, scope), `${name} must render inside Billing Engine`);
  }
  const service = svg.classes.find(({ name }) => name === 'InvoiceService');
  assert.deepEqual(service.members, ['-string currency', '+total() : Money']);
  assert.equal(svg.arrows.length, 1);
  const [arrow] = svg.arrows;
  assert.equal(arrow.from, 'InvoiceService');
  assert.equal(arrow.to, 'InvoiceRepository');
  assert.match(arrow.marker, /_classDiagram-dependencyEnd(?:-margin)?$/);
  assert.deepEqual(svg.relationshipLabels, ['stores']);
});

test('renders an empty L4 with the component title and no classes, scopes, or relationships', async () => {
  const svg = await renderExport(
    'l4-empty-code',
    { type: 'c4code', elements: [codeBoundary], relations: [] },
    { engine },
  );
  assert.equal(svg.namespace, 'http://www.w3.org/2000/svg');
  assert.equal(svg.diagramType, 'classDiagram');
  assert.equal(svg.title, 'Billing Engine');
  assert.deepEqual(svg.classes, []);
  assert.deepEqual(svg.scopes, []);
  assert.deepEqual(svg.arrows, []);
  assert.deepEqual(svg.relationshipLabels, []);
});

test('renders a Landscape with distinct internal and external systems and their relationships', async () => {
  const models = {
    buyer: { id: 'buyer', kind: 'c4person', name: 'Buyer' },
    orders: { id: 'orders', kind: 'c4system', name: 'Orders', c4Description: 'Places orders' },
    billing: { id: 'billing', kind: 'c4system', name: 'Billing', c4Description: 'Issues invoices' },
    identity: { id: 'identity', kind: 'c4system', name: 'Identity Provider', c4Description: 'Authenticates users' },
    invoices: { id: 'invoices', kind: 'c4relationship', name: 'Creates invoices', c4Technology: 'HTTPS' },
    login: { id: 'login', kind: 'c4relationship', name: 'Signs in', c4Technology: 'OIDC' },
  };
  const elements = [
    { id: 'buyer', modelId: 'buyer' },
    { id: 'orders', modelId: 'orders' },
    { id: 'billing', modelId: 'billing' },
    { id: 'identity', modelId: 'identity', c4External: true },
  ];
  const relations = [
    { id: 'invoices', modelId: 'invoices', from: 'orders', to: 'billing' },
    { id: 'login', modelId: 'login', from: 'billing', to: 'identity' },
  ];
  const svg = await renderExport(
    'landscape',
    { type: 'c4landscape', name: 'Commerce Landscape', elements, relations },
    models,
  );
  assert.deepEqual(
    svg.participants.map(({ name }) => name),
    ['Buyer', 'Orders', 'Billing', 'Identity Provider'],
  );
  const fills = svg.participants.map(({ fill }) => fill);
  assert.ok(fills[1] && fills[3]);
  assert.equal(fills[1], fills[2]);
  assert.notEqual(fills[1], fills[3]);
  for (const label of ['Commerce Landscape', 'Places orders', 'Issues invoices', 'Authenticates users']) {
    assert.ok(svg.labels.includes(label), `Expected rendered label ${label}`);
  }
  assert.deepEqual(svg.arrows, [
    { from: 'Orders', to: 'Billing', label: 'Creates invoices', protocol: '[HTTPS]' },
    { from: 'Billing', to: 'Identity Provider', label: 'Signs in', protocol: '[OIDC]' },
  ]);
  assertClearRelationshipText(svg, 4);
});

test('keeps long Korean Landscape labels clear on opposite arrows with distinct protocols', async () => {
  const models = {
    orders: { id: 'orders', kind: 'c4system', name: 'Orders' },
    billing: { id: 'billing', kind: 'c4system', name: 'Billing' },
    request: { id: 'request', kind: 'c4relationship', name: requestLabel, c4Technology: 'HTTPS' },
    response: { id: 'response', kind: 'c4relationship', name: responseLabel, c4Technology: 'AMQP' },
  };
  const diagram = {
    type: 'c4landscape',
    name: 'Commerce Landscape',
    elements: [
      { id: 'source', modelId: 'orders' },
      { id: 'target', modelId: 'billing', c4External: true },
    ],
    relations: [
      { id: 'outbound', modelId: 'request', from: 'source', to: 'target' },
      { id: 'inbound', modelId: 'response', from: 'target', to: 'source' },
    ],
  };
  const svg = await renderExport('landscape-bidirectional', diagram, models);
  assert.deepEqual(svg.arrows, [
    { from: 'Orders', to: 'Billing', label: requestLabel, protocol: '[HTTPS]' },
    { from: 'Billing', to: 'Orders', label: responseLabel, protocol: '[AMQP]' },
  ]);
  assertClearRelationshipText(svg, 4);
});

const densePairs = ['AD', 'BC', 'AC', 'DB', 'AF', 'CA', 'EB', 'FA', 'DE', 'EF'];

for (const [scenario, systems, pairs] of [
  ['single', 'AB', ['AB']],
  ['opposite', 'AB', ['AB', 'BA']],
  ['dense', 'ABCDEF', densePairs],
  ['reordered', 'ABEDCF', densePairs],
  ['diagonal', 'ABCD', ['AD']],
  ['crossing', 'ABCD', ['AD', 'BC']],
  ['roundtrip', 'ABCD', ['AD', 'BC', 'DA', 'CB', 'AB', 'CD']],
  ['mixed', 'ABCD', ['AB', 'BC', 'CA', 'DB']],
  ['person', 'ABCDE', ['CB', 'ED', 'AD', 'BC']],
  ['parallel', 'ABCD', ['AD', 'AD', 'BC', 'DA']],
  ['wide', 'ABC', ['AB', 'AC']],
  ['triangle', 'ABC', ['AB', 'BC', 'AC']],
  ['multiple', 'ABCDEF', ['AB', 'BA', 'BC', 'CD', 'DE', 'EF', 'FA']],
]) {
  for (const width of [800, 1440]) {
    test(`keeps ${scenario} Landscape relationships legible at ${width}px`, async () => {
      const models = {};
      const externalId = pairs === densePairs ? 'F' : systems.at(-1);
      const elements = [...systems].map((id) => {
        models[id] = { id, kind: 'c4system', name: 'System ' + id };
        if (scenario === 'person') {
          if (id === 'D') models[id] = { id, kind: 'c4person', name: 'Buyer' };
          if (id === 'B') models[id].c4Description = 'Handles orders';
        }
        if (scenario === 'mixed') {
          if (id === 'A') models[id] = { id, kind: 'c4person', name: 'Buyer' };
          else models[id].c4Description = 'Orders and billing';
        }
        return { id, modelId: id, c4External: id === externalId };
      });
      const expected = pairs.map(([from, to], index) => ({
        from: models[from].name,
        to: models[to].name,
        label:
          scenario === 'wide' ? requestLabel.repeat(3) : `${from} → ${to} ${index % 2 ? responseLabel : requestLabel}`,
        protocol: ['HTTPS', 'AMQP', 'gRPC', 'SQL/TLS'][index % 4],
      }));
      if (scenario === 'person') {
        for (const [index, label] of [responseLabel, responseLabel, 'Sends', requestLabel].entries()) {
          expected[index].label = label;
          expected[index].protocol = index === 3 ? '' : 'SQL/TLS';
        }
      }
      const relations = pairs.map(([from, to], index) => {
        const id = 'edge-' + index;
        models[id] = {
          id,
          kind: 'c4relationship',
          name: expected[index].label,
          c4Technology: expected[index].protocol,
        };
        return { id, modelId: id, from, to };
      });
      const svg = await renderExport(
        `landscape-${scenario}-${width}`,
        { type: 'c4landscape', name: 'Commerce Landscape', elements, relations },
        models,
        width,
      );
      const arrows = expected.map((edge) => ({ ...edge, protocol: edge.protocol ? `[${edge.protocol}]` : '' }));
      if (scenario === 'parallel') {
        const [first, second] = arrows;
        arrows.splice(0, 2, {
          from: first.from,
          to: first.to,
          label: `${first.label} ${first.protocol}\n${second.label} ${second.protocol}`,
          protocol: '',
        });
      }
      assert.deepEqual(svg.arrows, arrows);
      assert.deepEqual(
        svg.participants.map(({ name }) => name).sort(),
        [...systems].map((id) => models[id].name).sort(),
      );
      if (pairs === densePairs) {
        const external = svg.participants.find(({ name }) => name === models[externalId].name);
        assert.notEqual(external.fill, svg.participants.find(({ name }) => name === models.A.name).fill);
      }
      if (scenario === 'crossing') {
        const [a, b, c, d] = svg.participants.map(({ bounds }) => bounds);
        assert.ok(a.right < b.left && c.right < d.left);
        assert.ok(a.top === b.top && c.top === d.top && a.bottom < c.top);
        assert.ok(!separated(...svg.arrowBounds));
      }
      assertClearRelationshipText(
        svg,
        arrows.reduce((count, arrow) => count + arrow.label.split('\n').length + Number(Boolean(arrow.protocol)), 0),
      );
    });
  }
}

test('renders an empty Dynamic scenario with its title and no participants or arrows', async () => {
  const svg = await renderExport(
    'empty-dynamic',
    {
      type: 'c4dynamic',
      name: 'Empty checkout',
      elements: [],
      relations: [],
    },
    {},
  );
  assert.equal(svg.namespace, 'http://www.w3.org/2000/svg');
  assert.ok(svg.labels.includes('Empty checkout'));
  assert.deepEqual(svg.participants, []);
  assert.deepEqual(svg.arrows, []);
});

for (const width of [800, 1440]) {
  for (const name of ['checkout', 'long-checkout', 'retry-loop', 'wide-checkout']) {
    test(`renders numbered Dynamic arrows without collisions for ${name} at ${width}px`, async () => {
      const models = {
        buyer: { id: 'buyer', kind: 'c4person', name: 'Buyer' },
        api: { id: 'api', kind: 'c4container', name: 'Orders API', c4Technology: 'TypeScript' },
        db: {
          id: 'db',
          kind: 'c4container',
          name: 'Orders DB',
          c4ContainerType: 'database',
          c4Technology: 'PostgreSQL',
        },
      };
      const steps = [
        ['buyer', 'api', 'Submit order', 'HTTPS'],
        ['api', 'db', 'Read orders', 'SQL/TLS'],
        ['api', 'buyer', 'Return receipt', 'HTTP/2'],
        ['buyer', 'api', 'Retry order', 'gRPC'],
        ['db', 'api', 'Return rows', 'TCP'],
        ['buyer', 'api', 'Replay request', 'AMQP'],
      ];
      const examples = {
        checkout: steps,
        'long-checkout': steps.map(([from, to, , protocol], index) => [
          from,
          to,
          index % 2 ? responseLabel : requestLabel,
          protocol,
        ]),
        'retry-loop': Array.from({ length: 10 }, (_, index) => [
          index % 2 ? 'api' : 'buyer',
          index % 2 ? 'buyer' : 'api',
          index % 2 ? responseLabel : requestLabel,
          index ? 'gRPC' : '',
        ]),
        'wide-checkout': steps.map(([from, to, label, protocol], index) => [
          from,
          to,
          index === 0 ? requestLabel.repeat(3) : label,
          protocol,
        ]),
      };
      const selected = examples[name];
      const participantIds = new Set(selected.flatMap(([from, to]) => [from, to]));
      const elements = [...participantIds].map((id) => ({ id, modelId: id }));
      const relations = selected.map(([from, to, name, protocol], index) => {
        const id = `step_${index + 1}`;
        models[id] = { id, kind: 'c4interaction', name, c4Technology: protocol };
        return { id, modelId: id, from, to };
      });
      const svg = await renderExport(
        `${name}-${width}`,
        { type: 'c4dynamic', name: 'Checkout', elements, relations },
        models,
        width,
      );
      assert.ok(svg.labels.includes('Checkout'));
      assert.deepEqual(
        svg.arrows,
        selected.map(([from, to, name, protocol], index) => ({
          from: models[from].name,
          to: models[to].name,
          label: `${index + 1}: ${name}`,
          protocol: protocol ? `[${protocol}]` : '',
        })),
      );
      const count = selected.length + selected.filter(([, , , protocol]) => protocol).length;
      assertClearRelationshipText(svg, count);
    });
  }
}

function deploymentFixture() {
  const models = {
    vpc: { id: 'vpc', kind: 'c4deploymentnode', name: 'Production VPC', c4Technology: 'AWS' },
    cluster: { id: 'cluster', kind: 'c4deploymentnode', name: 'API Cluster', c4Technology: 'Kubernetes' },
    host: { id: 'host', kind: 'c4deploymentnode', name: 'Database Host' },
    api: { id: 'api', kind: 'c4container', name: 'Orders API', c4Technology: 'TypeScript' },
    db: { id: 'db', kind: 'c4container', name: 'Orders DB', c4ContainerType: 'database', c4Technology: 'PostgreSQL' },
    read: { id: 'read', kind: 'c4relationship', name: 'Reads orders', c4Technology: 'SQL/TLS' },
  };
  const elements = [
    { id: 'vpc', modelId: 'vpc' },
    { id: 'cluster', modelId: 'cluster', parentId: 'vpc' },
    { id: 'api-a', modelId: 'api', parentId: 'cluster' },
    { id: 'api-b', modelId: 'api', parentId: 'cluster' },
    { id: 'host', modelId: 'host' },
    { id: 'db-a', modelId: 'db', parentId: 'host' },
  ];
  return { models, elements };
}

function assertDeploymentRelationships(svg, name, relationships) {
  const instance = (id) => `${name}-c4_${id.replace('-', '_')}`;
  assert.deepEqual(
    svg.connections.map(({ from, to, directed }) => ({ from, to, directed })),
    relationships.map(([from, to]) => ({ from: instance(from), to: instance(to), directed: true })),
  );
  assert.ok(
    svg.connections.every(({ maxGap }) => maxGap <= 2),
    'Paths must reach their rendered instances',
  );
  assert.deepEqual(
    svg.arrows.map(({ label, protocol }) => ({ label, protocol })),
    relationships.map(([, , label, protocol]) => ({ label, protocol: `[${protocol}]` })),
  );
}

test('renders Deployment instances within their nested nodes', async () => {
  const { models, elements } = deploymentFixture();
  const relations = [{ id: 'read', modelId: 'read', from: 'api-a', to: 'db-a' }];
  const svg = await renderExport(
    'production',
    { type: 'c4deployment', c4Environment: 'production', elements, relations },
    models,
  );
  assert.ok(svg.labels.includes('Deployment - Production'));
  const vpc = findBounds(svg.nodes, 'Production VPC');
  const cluster = findBounds(svg.nodes, 'API Cluster');
  const host = findBounds(svg.nodes, 'Database Host');
  const db = findBounds(svg.participants, 'Orders DB');
  assert.ok(inside(cluster, vpc), 'API Cluster must render inside Production VPC');
  const replicas = svg.participants.filter(({ name }) => name === 'Orders API');
  assert.equal(replicas.length, 2);
  assert.ok(
    replicas.every(({ bounds }) => inside(bounds, cluster)),
    'Both replicas must render inside API Cluster',
  );
  assert.ok(inside(db, host), 'Orders DB must render inside Database Host');
  assert.deepEqual(svg.arrows, [{ from: 'Orders API', to: 'Orders DB', label: 'Reads orders', protocol: '[SQL/TLS]' }]);
  assertClearRelationshipText(svg, 2);

  models.read.name = requestLabel;
  models.reply = { id: 'reply', kind: 'c4relationship', name: responseLabel, c4Technology: 'AMQP' };
  relations.push({ id: 'reply', modelId: 'reply', from: 'db-a', to: 'api-a' });
  for (const width of [1440, 800]) {
    const result = await renderExport(
      'deployment-bidirectional-' + width,
      { type: 'c4deployment', c4Environment: 'production', elements, relations },
      models,
      width,
    );
    const nested = findBounds(result.nodes, 'API Cluster');
    assert.ok(inside(nested, findBounds(result.nodes, 'Production VPC')));
    const instances = result.participants.filter(({ name }) => name === 'Orders API');
    assert.equal(instances.length, 2);
    assert.ok(result.arrowBounds.every((arrow) => separated(arrow, instances[1].bounds)));
    assert.ok(instances.every(({ bounds }) => inside(bounds, nested)));
    assert.ok(inside(findBounds(result.participants, 'Orders DB'), findBounds(result.nodes, 'Database Host')));
    assert.deepEqual(result.arrows, [
      { from: 'Orders API', to: 'Orders DB', label: requestLabel, protocol: '[SQL/TLS]' },
      { from: 'Orders DB', to: 'Orders API', label: responseLabel, protocol: '[AMQP]' },
    ]);
    assertClearRelationshipText(result, 4);
    assertClearBoundaryOutlines(result);
  }
});

for (const width of [800, 1440]) {
  test(`renders distinct Deployment replica endpoints with clear relationship labels at ${width}px`, async () => {
    const { models, elements } = deploymentFixture();
    const relationships = [
      ['api-a', 'db-a', requestLabel, 'SQL/TLS'],
      ['db-a', 'api-b', responseLabel, 'AMQP'],
      ['api-b', 'api-a', '복제본 간 주문 처리 상태를 동기화합니다', 'gRPC'],
    ];
    const relations = relationships.map(([from, to, name, protocol], index) => {
      const id = 'relationship-' + index;
      models[id] = { id, kind: 'c4relationship', name, c4Technology: protocol };
      return { id, modelId: id, from, to };
    });
    const name = `deployment-replicas-${width}`;
    const svg = await renderExport(
      name,
      { type: 'c4deployment', c4Environment: 'production', elements, relations },
      models,
      width,
    );
    const cluster = findBounds(svg.nodes, 'API Cluster');
    assert.ok(inside(cluster, findBounds(svg.nodes, 'Production VPC')));
    assert.ok(inside(findBounds(svg.participants, 'Orders DB'), findBounds(svg.nodes, 'Database Host')));
    const replicas = svg.participants.filter((shape) => shape.name === 'Orders API');
    assert.deepEqual(replicas.map(({ id }) => id).sort(), [`${name}-c4_api_a`, `${name}-c4_api_b`]);
    assert.ok(replicas.every(({ bounds }) => inside(bounds, cluster)));
    assertDeploymentRelationships(svg, name, relationships);
    assertClearRelationshipText(svg, relationships.length * 2);
    assertClearBoundaryOutlines(svg);
  });
}

for (const width of [800, 1440]) {
  test(`routes Deployment links around replicas in different nested nodes at ${width}px`, async () => {
    const { models, elements } = deploymentFixture();
    for (const [id, name, c4Technology] of [
      ['zone', 'Recovery Zone', 'AWS'],
      ['rack', 'Recovery Rack', 'Kubernetes'],
      ['pod', 'Recovery Pod', 'Linux'],
    ]) {
      models[id] = { id, kind: 'c4deploymentnode', name, c4Technology };
    }
    elements.push(
      { id: 'zone', modelId: 'zone' },
      { id: 'rack', modelId: 'rack', parentId: 'zone' },
      { id: 'pod', modelId: 'pod', parentId: 'rack' },
      { id: 'api-c', modelId: 'api', parentId: 'pod' },
    );
    const relationships = [
      ['api-a', 'db-a', requestLabel, 'SQL/TLS'],
      ['db-a', 'api-b', responseLabel, 'AMQP'],
      ['api-b', 'api-a', '복제본 간 주문 처리 상태를 동기화합니다', 'gRPC'],
      ['api-c', 'db-a', responseLabel, 'SQL/TLS'],
      ['db-a', 'api-c', requestLabel, 'AMQP'],
      ['api-a', 'api-c', responseLabel, 'gRPC'],
      ['api-c', 'api-b', requestLabel, 'gRPC'],
    ];
    const relations = relationships.map(([from, to, name, protocol], index) => {
      const id = 'relationship-' + index;
      models[id] = { id, kind: 'c4relationship', name, c4Technology: protocol };
      return { id, modelId: id, from, to };
    });
    const name = `deployment-cross-node-${width}`;
    const svg = await renderExport(
      name,
      { type: 'c4deployment', c4Environment: 'production', elements, relations },
      models,
      width,
    );
    assertDeploymentRelationships(svg, name, relationships);
    for (const [id, node] of [
      ['api-a', 'API Cluster'],
      ['api-b', 'API Cluster'],
      ['api-c', 'Recovery Pod'],
      ['db-a', 'Database Host'],
    ]) {
      const bounds = svg.participants.find(
        ({ id: shapeId }) => shapeId === `${name}-c4_${id.replace('-', '_')}`,
      ).bounds;
      assert.ok(inside(bounds, findBounds(svg.nodes, node)), `${id} must stay in ${node}`);
    }
    assert.ok(inside(findBounds(svg.nodes, 'API Cluster'), findBounds(svg.nodes, 'Production VPC')));
    assert.ok(inside(findBounds(svg.nodes, 'Recovery Pod'), findBounds(svg.nodes, 'Recovery Rack')));
    assert.ok(inside(findBounds(svg.nodes, 'Recovery Rack'), findBounds(svg.nodes, 'Recovery Zone')));
    assertClearRelationshipText(svg, relationships.length * 2);
    assertClearBoundaryOutlines(svg);
  });
}
