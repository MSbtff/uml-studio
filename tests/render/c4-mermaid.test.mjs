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

async function renderExport(name, diagram, models) {
  const source = exporters.exportMermaid(diagram, models);
  await writeFile(new URL(`${name}.mmd`, artifactDirectory), source);
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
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
    return await page.locator('main svg').evaluate(inspectSvg);
  } finally {
    await page.close();
  }
}

function inspectSvg(svg) {
  const text = (element) => {
    const rows = element?.querySelectorAll('.row');
    return rows?.length ? [...rows].map((row) => row.textContent).join(' ') : (element?.textContent.trim() ?? '');
  };
  const boundsOf = (element) => element.getBoundingClientRect().toJSON();
  const participants = [...svg.querySelectorAll('.c4-name')].map((label) => {
    const shape = label.closest('.label').parentElement;
    const outline = shape.querySelector(':scope > .label-container');
    return { name: text(label), bounds: boundsOf(shape), fill: outline ? getComputedStyle(outline).fill : '' };
  });
  const nodes = [...svg.querySelectorAll('g')].flatMap((group) => {
    const title = group.querySelector(':scope > text');
    const boundary = group.querySelector(':scope > rect:not(.background)');
    return title && boundary ? [{ name: text(title), bounds: boundsOf(boundary) }] : [];
  });
  const distanceToBounds = ({ x, y }, { left, top, right, bottom }) =>
    Math.hypot(Math.max(left - x, x - right, 0), Math.max(top - y, y - bottom, 0));
  const nearestParticipant = (point) =>
    participants.reduce((closest, candidate) => {
      if (!closest || distanceToBounds(point, candidate.bounds) < distanceToBounds(point, closest.bounds)) {
        return candidate;
      }
      return closest;
    }, null)?.name;
  const arrowElements = [...svg.querySelectorAll('line[marker-end], path[marker-end]')];
  const arrows = arrowElements.map((arrow) => {
    const matrix = arrow.getScreenCTM();
    const label = arrow.nextElementSibling;
    return {
      from: nearestParticipant(arrow.getPointAtLength(0).matrixTransform(matrix)),
      to: nearestParticipant(arrow.getPointAtLength(arrow.getTotalLength()).matrixTransform(matrix)),
      label: text(label),
      protocol: text(label?.nextElementSibling),
    };
  });
  return {
    namespace: svg.namespaceURI,
    labels: [...svg.querySelectorAll('text')].map(text),
    participants,
    nodes,
    arrows,
    relationshipTextBounds: arrowElements.flatMap((arrow) =>
      [arrow.nextElementSibling, arrow.nextElementSibling?.nextElementSibling]
        .filter((element) => element?.matches('text'))
        .map(boundsOf),
    ),
  };
}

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
  assert.equal(svg.relationshipTextBounds.length, 4);
  for (const label of svg.relationshipTextBounds) {
    assert.ok(
      svg.participants.every(
        ({ bounds }) =>
          label.right <= bounds.left ||
          label.left >= bounds.right ||
          label.bottom <= bounds.top ||
          label.top >= bounds.bottom,
      ),
      'Relationship labels must stay clear of the participant shapes',
    );
  }
});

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

test('renders numbered Dynamic arrows and their protocols for repeated and reverse interactions', async () => {
  const models = {
    buyer: { id: 'buyer', kind: 'c4person', name: 'Buyer' },
    api: { id: 'api', kind: 'c4container', name: 'Orders API', c4Technology: 'TypeScript' },
    db: { id: 'db', kind: 'c4container', name: 'Orders DB', c4ContainerType: 'database', c4Technology: 'PostgreSQL' },
  };
  const elements = Object.keys(models).map((id) => ({ id, modelId: id }));
  const steps = [
    ['buyer', 'api', 'Submit order', 'HTTPS'],
    ['api', 'db', 'Read orders', 'SQL/TLS'],
    ['api', 'buyer', 'Return receipt', 'HTTP/2'],
    ['buyer', 'api', 'Retry order', 'gRPC'],
    ['db', 'api', 'Return rows', 'TCP'],
    ['buyer', 'api', 'Replay request', 'AMQP'],
  ];
  const relations = steps.map(([from, to, name, protocol], index) => {
    const id = `step_${index + 1}`;
    models[id] = { id, kind: 'c4interaction', name, c4Technology: protocol };
    return { id, modelId: id, from, to };
  });
  const svg = await renderExport('checkout', { type: 'c4dynamic', name: 'Checkout', elements, relations }, models);
  assert.ok(svg.labels.includes('Checkout'));
  assert.deepEqual(
    svg.arrows,
    steps.map(([from, to, name, protocol], index) => ({
      from: models[from].name,
      to: models[to].name,
      label: `${index + 1}: ${name}`,
      protocol: `[${protocol}]`,
    })),
  );
});

function findBounds(shapes, name) {
  const matches = shapes.filter((shape) => shape.name === name);
  assert.equal(matches.length, 1, `Expected exactly one rendered ${name}`);
  return matches[0].bounds;
}

test('renders Deployment instances within their nested nodes', async () => {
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
  const inside = (child, parent) =>
    child.left > parent.left && child.right < parent.right && child.top > parent.top && child.bottom < parent.bottom;
  assert.ok(inside(cluster, vpc), 'API Cluster must render inside Production VPC');
  const replicas = svg.participants.filter(({ name }) => name === 'Orders API');
  assert.equal(replicas.length, 2);
  assert.ok(
    replicas.every(({ bounds }) => inside(bounds, cluster)),
    'Both replicas must render inside API Cluster',
  );
  assert.ok(inside(db, host), 'Orders DB must render inside Database Host');
  assert.deepEqual(svg.arrows, [{ from: 'Orders API', to: 'Orders DB', label: 'Reads orders', protocol: '[SQL/TLS]' }]);
});
