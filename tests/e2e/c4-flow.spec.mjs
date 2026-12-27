import { test, expect } from './fixtures.mjs';
import {
  addDiagram,
  clickCanvasElement,
  clickTool,
  createCanvasElement,
  createEmptyProject,
  currentProjectId,
  downloadFromToolbar,
  renameSelectedElement,
  waitForStoredProject,
} from './studio-helpers.mjs';

async function inspectSvg(page, source) {
  return page.evaluate((xml) => {
    const root = new DOMParser().parseFromString(xml, 'image/svg+xml').documentElement;
    return {
      namespace: root.namespaceURI,
      labels: [...root.querySelectorAll('text')].map((node) => node.textContent),
      databaseShape: Boolean(root.querySelector('g[data-element-family="c4"] path[fill="none"]')),
    };
  }, source);
}

test('C4 diagrams share one system through editing, SQLite recovery, and SVG export', async ({ studioPage: page }) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  await createEmptyProject(page);
  await addDiagram(page, 'C4 System Context');
  const canvas = page.locator('#canvas');
  const props = page.locator('#props');
  const tab = page.locator('#tabs .tab.active .tab-name');
  const openContainers = props.getByRole('button', { name: 'Open Container Diagram' });
  const openContext = props.getByRole('button', { name: 'Open System Context' });

  const person = await createCanvasElement(page, 'Person', { x: 24, y: 162 });
  await renameSelectedElement(page, 'Employee');
  const system = await createCanvasElement(page, 'Software System', { x: 320, y: 170 });
  await renameSelectedElement(page, 'ERP');
  await props.getByLabel('Description', { exact: true }).fill('Manages invoices and approvals');
  await createCanvasElement(page, 'Software System', { x: 604, y: 170 });
  await renameSelectedElement(page, 'Identity Provider');
  await expect(canvas).toContainText('External Software System');

  await clickTool(page, 'Relationship');
  await clickCanvasElement(page, person);
  await clickCanvasElement(page, system);
  await props.getByLabel('Name', { exact: true }).fill('Submits invoices');

  const l1 = await downloadFromToolbar(page, 'exportsvg');
  const contextSvg = await inspectSvg(page, l1.text);
  expect(contextSvg.namespace).toBe('http://www.w3.org/2000/svg');
  expect(contextSvg.labels).toEqual(
    expect.arrayContaining([
      'Employee',
      'ERP',
      'Identity Provider',
      'Manages invoices and approvals',
      'Submits invoices',
    ]),
  );

  await clickCanvasElement(page, system);
  await openContainers.click();
  await expect(tab).toHaveText('ERP · Containers');
  await expect(props.getByLabel('Name', { exact: true })).toHaveValue('ERP');
  await renameSelectedElement(page, 'ERP Platform');
  await expect(tab).toHaveText('ERP Platform · Containers');
  await expect(openContext).toBeVisible();

  const api = await createCanvasElement(page, 'Container', { x: 240, y: 180 });
  await renameSelectedElement(page, 'Billing API');
  await props.getByLabel('Technology', { exact: true }).fill('Spring Boot');
  const database = await createCanvasElement(page, 'Container', { x: 510, y: 180 });
  await renameSelectedElement(page, 'Billing DB');
  await props.getByLabel('Container Type').selectOption('database');
  await props.getByLabel('Technology', { exact: true }).fill('PostgreSQL');

  await clickTool(page, 'Relationship');
  await clickCanvasElement(page, api);
  await clickCanvasElement(page, database);
  await props.getByLabel('Name', { exact: true }).fill('Stores invoices');
  await props.getByLabel('Technology / Protocol').fill('JDBC');
  await canvas.click({ position: { x: 472, y: 218 } });
  await expect(props.getByLabel('Technology / Protocol')).toHaveValue('JDBC');

  const l2 = await downloadFromToolbar(page, 'exportsvg');
  const svg = await inspectSvg(page, l2.text);
  expect(svg.namespace).toBe('http://www.w3.org/2000/svg');
  expect(svg.labels).toEqual(
    expect.arrayContaining([
      'ERP Platform',
      'Software System Boundary',
      'Billing API',
      'Container · Spring Boot',
      'Billing DB',
      'Container · Database · PostgreSQL',
      'Stores invoices [JDBC]',
    ]),
  );
  expect(svg.databaseShape).toBe(true);

  const saved = JSON.parse((await downloadFromToolbar(page, 'save')).text);
  const context = saved.diagrams.find((diagram) => diagram.type === 'c4context');
  const containers = saved.diagrams.find((diagram) => diagram.type === 'c4container');
  const boundary = containers.elements.find((view) => view.c4Boundary);
  expect(context.elements.find((view) => view.c4ContextFocus).modelId).toBe(boundary.modelId);
  expect(saved.models[boundary.modelId].name).toBe('ERP Platform');
  const databaseModel =
    saved.models[containers.elements.find((view) => saved.models[view.modelId].name === 'Billing DB').modelId];
  expect(databaseModel).toMatchObject({ c4OwnerModelId: boundary.modelId, c4ContainerType: 'database' });
  await waitForStoredProject(
    page,
    (data) =>
      data.models[databaseModel.id]?.c4Technology === 'PostgreSQL' &&
      data.diagrams
        .find((diagram) => diagram.id === containers.id)
        ?.relations.some((view) => data.models[view.modelId].c4Technology === 'JDBC'),
  );

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(tab).toHaveText('ERP Platform · Containers');
  await expect(canvas).toContainText('Stores invoices [JDBC]');
  await canvas.click({ position: { x: 260, y: 96 } });
  await page.locator('#toolbar [data-cmd="delete"]').click();
  await expect(canvas).toContainText('Software System Boundary');
  await openContext.click();
  await expect(tab).toHaveText('C4 System Context');
  await expect(props.getByLabel('Name', { exact: true })).toHaveValue('ERP Platform');
  await openContainers.click();
  await expect(page.getByRole('tab', { name: /Containers/ })).toHaveCount(1);
  await expect(canvas).toContainText('Billing DB');
});

async function dragSelectedRelationshipTarget(page, target, position) {
  const handle = page.locator('#canvas [data-endpoint="dst"]').last();
  let endpoint;
  let box;
  await expect(async () => {
    [endpoint, box] = await Promise.all([handle.boundingBox(), target.boundingBox()]);
    expect(endpoint, 'Relationship handle bounds').not.toBeNull();
    expect(box, 'Drop target bounds').not.toBeNull();
  }).toPass({ timeout: 8000 });
  await page.mouse.move(endpoint.x + endpoint.width / 2, endpoint.y + endpoint.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + (position?.x ?? box.width / 2), box.y + (position?.y ?? box.height / 2), { steps: 12 });
  await page.mouse.up();
}

async function openBackup(page, backup) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#toolbar [data-cmd="open"]').click();
  await (
    await chooser
  ).setFiles({
    name: backup.filename,
    mimeType: 'application/json',
    buffer: Buffer.from(backup.text),
  });
}

async function reopenBackup(page, backup, activeTabName) {
  await createEmptyProject(page);
  await openBackup(page, backup);
  await expect(page.locator('#tabs .tab.active .tab-name')).toHaveText(activeTabName);
}

async function confirmModelDeletion(page, accept) {
  const prompt = page.waitForEvent('dialog');
  const click = page.locator('#toolbar [data-cmd="deletemodel"]').click();
  const dialog = await prompt;
  const message = dialog.message();
  if (accept) await dialog.accept();
  else await dialog.dismiss();
  await click;
  return message;
}

test('C4 rejects invalid relationship drops and can reopen the JSON backup', async ({ studioPage: page }) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  await createEmptyProject(page);
  await addDiagram(page, 'C4 System Context');
  await createCanvasElement(page, 'Software System', { x: 320, y: 170 });
  await renameSelectedElement(page, 'ERP');
  await page.getByRole('button', { name: 'Open Container Diagram' }).click();
  const canvas = page.locator('#canvas');
  const api = await createCanvasElement(page, 'Container', { x: 240, y: 180 });
  await renameSelectedElement(page, 'Billing API');
  const db = await createCanvasElement(page, 'Container', { x: 510, y: 180 });
  await renameSelectedElement(page, 'Billing DB');
  const note = await createCanvasElement(page, 'Note', { x: 400, y: 320 });

  await clickTool(page, 'Relationship');
  await clickCanvasElement(page, api);
  await clickCanvasElement(page, db);
  await page.getByLabel('Name', { exact: true }).fill('Stores invoices');
  await expect(canvas.locator('g[data-rel]')).toContainText('Stores invoices');

  await dragSelectedRelationshipTarget(page, note);
  await dragSelectedRelationshipTarget(page, canvas, { x: 260, y: 96 });
  const backup = await downloadFromToolbar(page, 'save');
  await reopenBackup(page, backup, 'ERP · Containers');
  const [diagram] = JSON.parse(backup.text).diagrams.filter((entry) => entry.type === 'c4container');
  expect(diagram.relations[0].to).toBe(await db.getAttribute('data-id'));
  await expect(canvas.locator('g[data-rel]')).toContainText('Stores invoices');
});

test('C4 preserves the original relationship after a pasted view is reconnected and its target deleted', async ({
  studioPage: page,
}) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  await createEmptyProject(page);
  await addDiagram(page, 'C4 System Context');
  const canvas = page.locator('#canvas');
  const person = await createCanvasElement(page, 'Person', { x: 24, y: 162 });
  await renameSelectedElement(page, 'Employee');
  const system = await createCanvasElement(page, 'Software System', { x: 320, y: 170 });
  await renameSelectedElement(page, 'ERP');
  await clickTool(page, 'Relationship');
  await clickCanvasElement(page, person);
  await clickCanvasElement(page, system);
  await page.getByLabel('Name', { exact: true }).fill('Submits invoices');

  await person.click();
  await system.click({ modifiers: ['Shift'] });
  await page.locator('#toolbar [data-cmd="copy"]').click();
  await page.locator('#tabs .tab-add').click();
  await page.locator('#tab-menu').getByText('C4 System Context', { exact: true }).click();
  await page.locator('#toolbar [data-cmd="paste"]').click();
  await expect(canvas.locator('g[data-rel]')).toHaveCount(1);

  const alternate = await createCanvasElement(page, 'Software System', { x: 610, y: 170 });
  await renameSelectedElement(page, 'Replacement');
  const line = await canvas.locator('g[data-rel] line').first().boundingBox();
  if (!line) throw new Error('The pasted relationship is missing.');
  await page.mouse.click(line.x + line.width / 2, line.y + line.height / 2);
  await dragSelectedRelationshipTarget(page, alternate);
  await expect(page.locator('#props .prop-kind')).toContainText('Employee → Replacement');
  await page.getByLabel('Name', { exact: true }).fill('Submits to replacement');

  await clickCanvasElement(page, alternate);
  await confirmModelDeletion(page, true);
  await expect(canvas.locator('g[data-rel]')).toHaveCount(0);
  const backup = await downloadFromToolbar(page, 'save');
  await reopenBackup(page, backup, 'C4 System Context 2');
  await page.getByRole('tab', { name: 'C4 System Context', exact: true }).click();
  await expect(canvas.locator('g[data-rel]')).toHaveCount(1);
  await expect(canvas.locator('g[data-rel]')).toContainText('Submits invoices');
});

test('C4 adds shared context views in one undoable batch and reopens them from JSON', async ({ studioPage: page }) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  await createEmptyProject(page);
  await addDiagram(page, 'C4 System Context');
  const person = await createCanvasElement(page, 'Person', { x: 24, y: 162 });
  await renameSelectedElement(page, 'Employee');
  const personId = await person.getAttribute('data-id');
  const system = await createCanvasElement(page, 'Software System', { x: 320, y: 170 });
  await renameSelectedElement(page, 'ERP');
  const external = await createCanvasElement(page, 'Software System', { x: 604, y: 170 });
  await renameSelectedElement(page, 'Identity Provider');
  const externalId = await external.getAttribute('data-id');
  await createCanvasElement(page, 'Note', { x: 24, y: 360 });
  await clickTool(page, 'Relationship');
  await clickCanvasElement(page, person);
  await clickCanvasElement(page, system);

  const canvas = page.locator('#canvas');
  await expect(canvas.locator('g[data-rel]')).toHaveCount(1);
  await system.click();
  await page.getByRole('button', { name: 'Open Container Diagram' }).click();
  await createCanvasElement(page, 'Container', { x: 240, y: 180 });
  await renameSelectedElement(page, 'Billing API');

  const views = canvas.locator('g[data-element-family="c4"]');
  const addContextViews = page.getByRole('button', { name: 'Add Context Views' });
  await canvas.click({ position: { x: 260, y: 96 } });
  await addContextViews.click();
  await expect(views).toHaveCount(4);
  await expect(canvas).toContainText('Employee');
  await expect(canvas).toContainText('Identity Provider');
  await expect(canvas.locator('g[data-rel]')).toHaveCount(0);
  await addContextViews.click();
  await expect(views).toHaveCount(4);

  await page.locator('#toolbar [data-cmd="undo"]').click();
  await expect(views).toHaveCount(2);
  await expect(canvas).toContainText('Billing API');
  await page.locator('#toolbar [data-cmd="redo"]').click();
  await expect(views).toHaveCount(4);

  await clickCanvasElement(page, views.filter({ hasText: 'Employee' }));
  await renameSelectedElement(page, 'Finance Staff');
  const backup = await downloadFromToolbar(page, 'save');
  const saved = JSON.parse(backup.text);
  const context = saved.diagrams.find((diagram) => diagram.type === 'c4context');
  const containers = saved.diagrams.find((diagram) => diagram.type === 'c4container');
  const boundary = containers.elements.find((view) => view.c4Boundary);
  const contextViews = [personId, externalId].map((id) => context.elements.find((view) => view.id === id));
  for (const original of contextViews) {
    const added = containers.elements.find((view) => view.modelId === original.modelId);
    expect(added.id).not.toBe(original.id);
    expect(added.parentId).toBeUndefined();
    expect(added.y).toBeGreaterThan(boundary.y + boundary.h);
  }
  expect(context.relations).toHaveLength(1);
  expect(containers.relations).toHaveLength(0);
  expect(containers.elements).toHaveLength(4);

  await reopenBackup(page, backup, 'ERP · Containers');
  await expect(views).toHaveCount(4);
  await expect(canvas).toContainText('Finance Staff');
  await expect(canvas).toContainText('Identity Provider');
  await canvas.click({ position: { x: 260, y: 96 } });
  await page.getByRole('button', { name: 'Open System Context' }).click();
  await expect(canvas).toContainText('Finance Staff');
  await page.getByRole('button', { name: 'Open Container Diagram' }).click();
  await expect(addContextViews).toBeVisible();
});

test('C4 L2 opens and imports views from its own L1 before and after JSON restore', async ({ studioPage: page }) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  await createEmptyProject(page);
  await addDiagram(page, 'C4 System Context');
  const canvas = page.locator('#canvas');
  const props = page.locator('#props');
  const activeTab = page.locator('#tabs .tab.active .tab-name');
  const openContext = props.getByRole('button', { name: 'Open System Context', exact: true });
  const openContainers = props.getByRole('button', { name: 'Open Container Diagram', exact: true });
  const addContextViews = props.getByRole('button', { name: 'Add Context Views', exact: true });
  const selectBoundary = () => canvas.click({ position: { x: 260, y: 96 } });

  await createCanvasElement(page, 'Person', { x: 24, y: 162 });
  await renameSelectedElement(page, 'Orders Buyer');
  await createCanvasElement(page, 'Software System', { x: 320, y: 170 });
  await renameSelectedElement(page, 'Orders');
  const billing = await createCanvasElement(page, 'Software System', { x: 612, y: 170 });
  await renameSelectedElement(page, 'Billing');
  await expect(billing).toContainText('External Software System');
  await openContainers.click();
  await expect(activeTab).toHaveText('Billing · Containers');
  await expect(addContextViews).toHaveCount(0);

  const withoutContext = await downloadFromToolbar(page, 'save');
  await reopenBackup(page, withoutContext, 'Billing · Containers');
  await selectBoundary();
  await expect(addContextViews).toHaveCount(0);
  await openContext.click();
  await expect(activeTab).toHaveText('Billing · Context');
  await expect(props.getByLabel('Name', { exact: true })).toHaveValue('Billing');
  await expect(canvas).not.toContainText('Orders Buyer');
  const billingFocus = canvas
    .locator('g[data-element-family="c4"]')
    .filter({ has: page.getByText('Billing', { exact: true }) });
  await expect(billingFocus).not.toContainText('External Software System');

  await createCanvasElement(page, 'Person', { x: 24, y: 162 });
  await renameSelectedElement(page, 'Billing Staff');
  await createCanvasElement(page, 'Software System', { x: 612, y: 170 });
  await renameSelectedElement(page, 'Tax Provider');
  await billingFocus.click();
  await openContainers.click();
  await expect(activeTab).toHaveText('Billing · Containers');
  await addContextViews.click();
  for (const label of ['Billing Staff', 'Tax Provider']) await expect(canvas).toContainText(label);
  await expect(canvas).not.toContainText('Orders Buyer');

  const backup = await downloadFromToolbar(page, 'save');
  const { diagrams } = JSON.parse(backup.text);
  const context = diagrams.find((diagram) => diagram.name === 'Billing · Context');
  const containers = diagrams.find((diagram) => diagram.name === 'Billing · Containers');
  expect(containers.elements.find((view) => view.c4Boundary).modelId).toBe(
    context.elements.find((view) => view.c4ContextFocus).modelId,
  );
  expect(containers.elements.map((view) => view.modelId).sort()).toEqual(
    context.elements.map((view) => view.modelId).sort(),
  );

  await reopenBackup(page, backup, 'Billing · Containers');
  await selectBoundary();
  await addContextViews.click();
  await expect(canvas.locator('g[data-element-family="c4"]')).toHaveCount(3);
  for (const label of ['Billing Staff', 'Tax Provider']) await expect(canvas).toContainText(label);
  await expect(canvas).not.toContainText('Orders Buyer');
  await openContext.click();
  await expect(activeTab).toHaveText('Billing · Context');
  await expect(page.getByRole('tab', { name: 'Billing · Context', exact: true })).toHaveCount(1);
  await expect(props.getByLabel('Name', { exact: true })).toHaveValue('Billing');
});

test('C4 Mermaid downloads preserve context and container semantics', async ({ studioPage: page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  await createEmptyProject(page);
  await addDiagram(page, 'C4 System Context');
  const props = page.locator('#props');
  const description = props.getByLabel('Description', { exact: true });
  const relationName = props.getByLabel('Name', { exact: true });
  const protocol = props.getByLabel('Technology / Protocol', { exact: true });

  const person = await createCanvasElement(page, 'Person', { x: 24, y: 162 });
  await renameSelectedElement(page, '구매 담당자');
  await description.fill('Approves invoices');
  const system = await createCanvasElement(page, 'Software System', { x: 320, y: 170 });
  await renameSelectedElement(page, 'ERP "Billing"');
  await description.fill('Invoice & approval platform\nRegional billing');
  await createCanvasElement(page, 'Software System', { x: 604, y: 170 });
  await renameSelectedElement(page, 'Identity Provider');
  await description.fill('Manages identities');

  await clickTool(page, 'Relationship');
  await clickCanvasElement(page, person);
  await clickCanvasElement(page, system);
  await relationName.fill('Submits invoices');

  const context = await downloadFromToolbar(page, 'exportmermaid');
  expect(context.filename).toMatch(/\.mmd$/);
  expect(context.text).toMatch(
    /^---\nconfig:\n  c4:\n    c4ShapeMargin: \d+\n    diagramMarginX: 12\n---\nC4Context\n/,
  );
  expect(context.text).toMatch(/Person\(c4_\w+, "구매 담당자", "Approves invoices"\)/);
  expect(context.text).toMatch(
    /System\(c4_\w+, "ERP “Billing”", "Invoice & approval platform<br\/>Regional billing"\)/,
  );
  expect(context.text).toMatch(/System_Ext\(c4_\w+, "Identity Provider", "Manages identities"\)/);
  expect(context.text).toMatch(/Rel\(c4_\w+, c4_\w+, "Submits invoices", ""\)/);
  await testInfo.attach('c4-context.mmd', { body: context.text, contentType: 'text/plain' });

  await clickCanvasElement(page, system);
  await props.getByRole('button', { name: 'Open Container Diagram' }).click();
  const emptyContainers = await downloadFromToolbar(page, 'exportmermaid');
  expect(emptyContainers.text).toMatch(
    /^C4Container\n  System_Boundary\(c4_\w+, "ERP “Billing”<br\/>Invoice & approval platform<br\/>Regional billing"\) {\n    UpdateLayoutConfig\(\$c4ShapeInRow="4"\)\n  }\n$/,
  );
  await testInfo.attach('c4-empty-container.mmd', { body: emptyContainers.text, contentType: 'text/plain' });
  await props.getByRole('button', { name: 'Add Context Views' }).click();

  const api = await createCanvasElement(page, 'Container', { x: 240, y: 180 });
  await renameSelectedElement(page, 'Billing API');
  await description.fill('Validates invoices');
  await props.getByLabel('Technology', { exact: true }).fill('Spring Boot');
  const database = await createCanvasElement(page, 'Container', { x: 510, y: 180 });
  await renameSelectedElement(page, 'Billing DB');
  await description.fill('Stores invoices');
  await props.getByLabel('Container Type').selectOption('database');
  await props.getByLabel('Technology', { exact: true }).fill('PostgreSQL');

  await clickTool(page, 'Relationship');
  await clickCanvasElement(page, api);
  await clickCanvasElement(page, database);
  await relationName.fill('Writes invoices');
  await protocol.fill('JDBC & TLS');

  const containers = await downloadFromToolbar(page, 'exportmermaid');
  expect(containers.filename).toMatch(/\.mmd$/);
  expect(containers.text).toMatch(
    /^---\nconfig:\n  c4:\n    c4ShapeMargin: \d+\n    diagramMarginX: 12\n---\nC4Container\n/,
  );
  const sections = /\nC4Container\n([\s\S]*?)  System_Boundary\(([\s\S]*?)\n  }\n([\s\S]*)$/.exec(containers.text);
  expect(sections).not.toBeNull();
  const [, external, boundary, relationships] = sections;
  expect(external).toContain('Identity Provider');
  expect(external).toContain('구매 담당자');
  expect(boundary).toContain('"ERP “Billing”<br/>Invoice & approval platform<br/>Regional billing"');
  expect(boundary).toMatch(/Container\(c4_\w+, "Billing API", "Spring Boot", "Validates invoices"\)/);
  expect(boundary).toMatch(/ContainerDb\(c4_\w+, "Billing DB", "PostgreSQL", "Stores invoices"\)/);
  expect(relationships).toMatch(/Rel\(c4_\w+, c4_\w+, "Writes invoices", "JDBC & TLS"\)/);
  await testInfo.attach('c4-container.mmd', { body: containers.text, contentType: 'text/plain' });
});

test('C4 L3 shares its L2 container and preserves edited components through save and Mermaid export', async ({
  studioPage: page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  await createEmptyProject(page);
  await addDiagram(page, 'C4 System Context');

  const canvas = page.locator('#canvas');
  const props = page.locator('#props');
  const name = props.getByLabel('Name', { exact: true });
  const description = props.getByLabel('Description', { exact: true });
  const technology = props.getByLabel('Technology', { exact: true });
  const tab = page.locator('#tabs .tab.active .tab-name');
  const openContainer = props.getByRole('button', { name: 'Open Container Diagram', exact: true });
  const openComponent = props.getByRole('button', { name: 'Open Component Diagram', exact: true });
  const view = (label) => canvas.locator('g[data-element-family="c4"]').filter({ hasText: label });

  await createCanvasElement(page, 'Software System', { x: 320, y: 170 });
  await renameSelectedElement(page, 'ERP');
  await openContainer.click();
  await createCanvasElement(page, 'Container', { x: 510, y: 180 });
  await renameSelectedElement(page, 'Invoice DB');
  await props.getByLabel('Container Type').selectOption('database');
  await technology.fill('PostgreSQL');
  await description.fill('Persists invoices');

  await createCanvasElement(page, 'Container', { x: 240, y: 180 });
  await renameSelectedElement(page, 'Billing API');
  await technology.fill('Node.js');
  await description.fill('Handles billing');
  await openComponent.click();
  await expect(tab).toHaveText('Billing API · Components');
  await expect(canvas).toContainText('Container Boundary');
  await expect(technology).toHaveValue('Node.js');
  const empty = await downloadFromToolbar(page, 'exportmermaid');
  expect(empty.text).toMatch(/^C4Component\n  Container_Boundary\(/);
  expect(empty.text).toContain('UpdateLayoutConfig');
  await testInfo.attach('c4-empty-component.mmd', { body: empty.text, contentType: 'text/plain' });

  await renameSelectedElement(page, 'Payments API');
  await expect(tab).toHaveText('Payments API · Components');
  await clickTool(page, 'Component');
  await canvas.click({ position: { x: 28, y: 72 } });
  await expect(page.locator('#status-left')).toContainText('Click inside the container boundary');
  await expect(canvas.locator('g[data-element-family="c4"]')).toHaveCount(1);
  await canvas.click({ position: { x: 240, y: 180 } });
  await renameSelectedElement(page, 'Invoice Controller');
  await technology.fill('Express');
  await description.fill('Validates invoices');
  await createCanvasElement(page, 'Component', { x: 510, y: 180 });
  await renameSelectedElement(page, 'Invoice Repository');
  await technology.fill('TypeScript');
  await description.fill('Stores invoices');

  await page.getByRole('button', { name: 'Models', exact: true }).click();
  const models = page.locator('#model-repository-modal');
  await expect(models.getByRole('button', { name: 'Select Payments API', exact: true })).toBeVisible();
  await models.getByRole('button', { name: 'Add View Invoice DB', exact: true }).click();
  await expect(view('Invoice DB')).toBeVisible();

  await clickTool(page, 'Relationship');
  await clickCanvasElement(page, view('Invoice Repository'));
  await clickCanvasElement(page, view('Invoice DB'));
  await name.fill('Writes invoices');
  await props.getByLabel('Technology / Protocol').fill('SQL/TLS');
  await expect(canvas.locator('g[data-rel]')).toContainText('Writes invoices [SQL/TLS]');

  const mermaid = await downloadFromToolbar(page, 'exportmermaid');
  expect(mermaid.filename).toMatch(/\.mmd$/);
  expect(mermaid.text).toMatch(
    /^---\nconfig:\n  c4:\n    c4ShapeMargin: \d+\n    diagramMarginX: \d+\n---\nC4Component\n/,
  );
  expect(mermaid.text).toMatch(/ContainerDb\(c4_\w+, "Invoice DB", "PostgreSQL", "Persists invoices"\)/);
  expect(mermaid.text).toMatch(/Container_Boundary\(c4_\w+, "Payments API<br\/>Node.js<br\/>Handles billing"\) {/);
  expect(mermaid.text).toMatch(/Component\(c4_\w+, "Invoice Controller", "Express", "Validates invoices"\)/);
  expect(mermaid.text).toMatch(/Component\(c4_\w+, "Invoice Repository", "TypeScript", "Stores invoices"\)/);
  expect(mermaid.text).toMatch(/Rel\(c4_\w+, c4_\w+, "Writes invoices", "SQL\/TLS"\)/);
  await testInfo.attach('c4-component.mmd', { body: mermaid.text, contentType: 'text/plain' });

  const svg = await inspectSvg(page, (await downloadFromToolbar(page, 'exportsvg')).text);
  expect(svg.labels).toEqual(
    expect.arrayContaining([
      'Container Boundary',
      'Component · Express',
      'Component · TypeScript',
      'Writes invoices [SQL/TLS]',
    ]),
  );
  expect(svg.databaseShape).toBe(true);

  const backup = await downloadFromToolbar(page, 'save');
  const saved = JSON.parse(backup.text);
  const l2 = saved.diagrams.find((diagram) => diagram.type === 'c4container');
  const l3 = saved.diagrams.find((diagram) => diagram.type === 'c4component');
  const boundary = l3.elements.find((element) => element.c4Boundary);
  const l2Api = l2.elements.find((element) => saved.models[element.modelId].name === 'Payments API');
  const l2Db = l2.elements.find((element) => saved.models[element.modelId].name === 'Invoice DB');
  expect(boundary.modelId).toBe(l2Api.modelId);
  expect(l3.elements.find((element) => element.modelId === l2Db.modelId).parentId).toBeUndefined();
  const components = l3.elements.filter((element) => saved.models[element.modelId].kind === 'c4component');
  expect(components).toHaveLength(2);
  for (const component of components) {
    expect(component.parentId).toBe(boundary.id);
    expect(saved.models[component.modelId].c4OwnerModelId).toBe(boundary.modelId);
  }
  await waitForStoredProject(page, (data) =>
    data.diagrams.some((diagram) => diagram.id === l3.id && diagram.relations.length === 1),
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(tab).toHaveText('Payments API · Components');
  await expect(canvas).toContainText('Writes invoices [SQL/TLS]');

  await reopenBackup(page, backup, 'Payments API · Components');
  await expect(canvas).toContainText('Validates invoices');
  await canvas.click({ position: { x: 230, y: 95 } });
  await openContainer.click();
  await expect(tab).toHaveText('ERP · Containers');
  await expect(name).toHaveValue('Payments API');
  expect(await confirmModelDeletion(page, false)).toContain(
    'Payments API · Components · 1 relationship line · Delete diagram',
  );
  await openComponent.click();
  await expect(page.getByRole('tab', { name: 'Payments API · Components', exact: true })).toHaveCount(1);
  const restored = await downloadFromToolbar(page, 'exportmermaid');
  expect(restored.text).toBe(mermaid.text);
});

test('C4 L4 reuses component and UML models through navigation, JSON restore, and Mermaid export', async ({
  studioPage: page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  await createEmptyProject(page);
  const canvas = page.locator('#canvas');
  const props = page.locator('#props');
  const tab = page.locator('#tabs .tab.active .tab-name');
  const openContainer = props.getByRole('button', { name: 'Open Container Diagram', exact: true });
  const openComponent = props.getByRole('button', { name: 'Open Component Diagram', exact: true });
  const openCode = props.getByRole('button', { name: 'Open Code Diagram', exact: true });
  const name = props.getByLabel('Name', { exact: true });
  const operations = props.getByLabel('Operations', { exact: true });
  const classifier = (label) => canvas.locator('g[data-element-family="classifier"]').filter({ hasText: label });

  await createCanvasElement(page, 'Class', { x: 240, y: 180 });
  await renameSelectedElement(page, 'InvoiceService');
  await props.getByLabel('Attributes', { exact: true }).fill('- currency: string');
  await operations.fill('+ calculate(): Money');
  await createCanvasElement(page, 'Interface', { x: 520, y: 180 });
  await renameSelectedElement(page, 'InvoiceRepository');
  await operations.fill('+ store(invoice: Invoice): void');

  await addDiagram(page, 'C4 System Context');
  await createCanvasElement(page, 'Software System', { x: 320, y: 170 });
  await renameSelectedElement(page, 'ERP');
  await openContainer.click();
  await createCanvasElement(page, 'Container', { x: 240, y: 180 });
  await renameSelectedElement(page, 'Billing API');
  await openComponent.click();
  await createCanvasElement(page, 'Component', { x: 240, y: 180 });
  await renameSelectedElement(page, 'Billing Engine');
  await props.getByLabel('Technology', { exact: true }).fill('TypeScript');
  await openCode.click();
  await expect(tab).toHaveText('Billing Engine · Code');
  await expect(canvas).toContainText('Component Boundary');
  await expect(props.getByLabel('Technology', { exact: true })).toHaveValue('TypeScript');

  const empty = await downloadFromToolbar(page, 'exportmermaid');
  expect(empty.text).toBe('---\ntitle: "Billing Engine"\n---\nclassDiagram\n  direction LR\n');
  await testInfo.attach('c4-empty-code.mmd', { body: empty.text, contentType: 'text/plain' });
  await renameSelectedElement(page, 'Billing Core');
  await expect(tab).toHaveText('Billing Core · Code');

  for (const className of ['InvoiceService', 'InvoiceRepository']) {
    await page.getByRole('button', { name: 'Models', exact: true }).click();
    await page.getByRole('button', { name: `Add View ${className}`, exact: true }).click();
    await expect(classifier(className)).toBeVisible();
  }
  await clickCanvasElement(page, classifier('InvoiceService'));
  await expect(operations).toHaveValue('+ calculate(): Money');
  await operations.fill('+ total(): Money');
  await expect(canvas).toContainText('total()');
  await clickTool(page, 'Dependency');
  await clickCanvasElement(page, classifier('InvoiceService'));
  await clickCanvasElement(page, classifier('InvoiceRepository'));
  await name.fill('stores');
  await expect(canvas.locator('g[data-rel]')).toContainText('stores');

  await createCanvasElement(page, 'Note', { x: 260, y: 325 });
  await props.getByLabel('Text', { exact: true }).fill('Billing invariant');
  await expect(canvas).toContainText('Billing invariant');

  const mermaid = await downloadFromToolbar(page, 'exportmermaid');
  expect(mermaid.text).toMatch(/^classDiagram\n/);
  expect(mermaid.text).toContain('namespace c4_scope["Billing Core"] {');
  expect(mermaid.text).toContain('-string currency');
  expect(mermaid.text).toContain('+total() Money');
  expect(mermaid.text).toMatch(/c_\w+ \.\.> c_\w+ : stores/);
  expect(mermaid.text).toContain('note "Billing invariant"');
  await testInfo.attach('c4-code.mmd', { body: mermaid.text, contentType: 'text/plain' });

  const backup = await downloadFromToolbar(page, 'save');
  const saved = JSON.parse(backup.text);
  const classDiagram = saved.diagrams.find((diagram) => diagram.type === 'class');
  const l3 = saved.diagrams.find((diagram) => diagram.type === 'c4component');
  const l4 = saved.diagrams.find((diagram) => diagram.type === 'c4code');
  const scope = l4.elements.find((element) => element.c4Boundary);
  expect(scope.modelId).toBe(
    l3.elements.find((element) => saved.models[element.modelId].kind === 'c4component').modelId,
  );
  const placed = l4.elements.filter((element) => element.parentId === scope.id);
  expect(placed.map((element) => element.modelId).sort()).toEqual(
    classDiagram.elements.map((element) => element.modelId).sort(),
  );
  expect(placed.some((element) => saved.models[element.modelId].c4OwnerModelId)).toBe(false);
  expect(placed[0].x + placed[0].w <= placed[1].x || placed[0].y + placed[0].h <= placed[1].y).toBe(true);
  await waitForStoredProject(page, (data) =>
    data.diagrams.some((diagram) => diagram.id === l4.id && diagram.relations.length),
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(tab).toHaveText('Billing Core · Code');
  await expect(canvas).toContainText('total()');

  await reopenBackup(page, backup, 'Billing Core · Code');
  await page.getByRole('tab', { name: 'Class Diagram', exact: true }).click();
  await clickCanvasElement(page, classifier('InvoiceService'));
  await expect(operations).toHaveValue('+ total(): Money');
  await page.getByRole('tab', { name: 'Billing Core · Code', exact: true }).click();
  await canvas.click({ position: { x: 230, y: 95 } });
  await openComponent.click();
  await expect(tab).toHaveText('Billing API · Components');
  await expect(name).toHaveValue('Billing Core');
  expect(await confirmModelDeletion(page, false)).toContain(
    'Billing Core · Code · 1 relationship line · Delete diagram',
  );
  await openCode.click();
  await expect(page.getByRole('tab', { name: 'Billing Core · Code', exact: true })).toHaveCount(1);
  expect((await downloadFromToolbar(page, 'exportmermaid')).text).toBe(mermaid.text);
});

test('C4 Deployment keeps environments and instances linked to L2 through JSON and Mermaid export', async ({
  studioPage: page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  await createEmptyProject(page);
  const canvas = page.locator('#canvas');
  const props = page.locator('#props');
  const activeTab = page.locator('#tabs .tab.active .tab-name');
  const label = (name) => canvas.getByText(name, { exact: true });
  const instances = (name) =>
    canvas.locator('g[data-element-family="c4"]').filter({ has: page.getByText(name, { exact: true }) });
  const openContainer = props.getByRole('button', { name: 'Open Container Diagram', exact: true });
  const name = props.getByLabel('Name', { exact: true });
  const description = props.getByLabel('Description', { exact: true });
  const technology = props.getByLabel('Technology', { exact: true });
  const environment = props.getByLabel('Environment', { exact: true });

  await addDiagram(page, 'C4 System Context');
  await createCanvasElement(page, 'Software System', { x: 320, y: 170 });
  await renameSelectedElement(page, 'Orders Platform');
  await openContainer.click();
  await createCanvasElement(page, 'Container', { x: 240, y: 180 });
  await renameSelectedElement(page, 'Orders API');
  await technology.fill('Node.js');
  await description.fill('Handles orders');
  await createCanvasElement(page, 'Container', { x: 515, y: 180 });
  await renameSelectedElement(page, 'Orders DB');
  await props.getByLabel('Container Type', { exact: true }).selectOption('database');
  await technology.fill('PostgreSQL');

  const addDeployment = async () => {
    await page.locator('#tabs .tab-add').click();
    await page.locator('#tab-menu').getByText('C4 Deployment', { exact: true }).click();
  };
  const addInstance = async (modelName, nodeSelected = true) => {
    const openModels = nodeSelected
      ? props.getByRole('button', { name: 'Add Container Instance', exact: true })
      : page.getByRole('button', { name: 'Models', exact: true });
    await openModels.click();
    await page.getByRole('button', { name: `Add Instance ${modelName}`, exact: true }).click();
  };

  await addDeployment();
  await expect(activeTab).toHaveText('C4 Deployment · Production');
  await expect(environment).toHaveValue('production');
  await createCanvasElement(page, 'Deployment Node', { x: 72, y: 88 });
  await renameSelectedElement(page, 'Production VPC');
  await technology.fill('AWS');
  await createCanvasElement(page, 'Deployment Node', { x: 112, y: 180 });
  await renameSelectedElement(page, 'API Cluster');
  await technology.fill('Kubernetes');
  await description.fill('Runs API replicas');
  await addInstance('Orders API');
  await addInstance('Orders API', false);
  await expect(instances('Orders API')).toHaveCount(2);
  await expect(label('Container Instance · Node.js')).toHaveCount(2);

  await createCanvasElement(page, 'Deployment Node', { x: 655, y: 88 });
  await renameSelectedElement(page, 'Database Host');
  await addInstance('Orders DB');
  await clickTool(page, 'Relationship');
  await clickCanvasElement(page, instances('Orders API').first());
  await clickCanvasElement(page, instances('Orders DB'));
  await name.fill('Reads orders');
  await props.getByLabel('Technology / Protocol', { exact: true }).fill('SQL/TLS');
  await expect(canvas).toContainText('Reads orders [SQL/TLS]');

  await addDeployment();
  await expect(environment).toHaveValue('production');
  await environment.selectOption('staging');
  await expect(activeTab).toHaveText('C4 Deployment 2 · Staging');
  await createCanvasElement(page, 'Deployment Node', { x: 72, y: 88 });
  await renameSelectedElement(page, 'Staging VM');
  await addInstance('Orders API');
  await expect(instances('Orders API')).toHaveCount(1);

  await openContainer.click();
  await expect(activeTab).toHaveText('Orders Platform · Containers');
  await renameSelectedElement(page, 'Orders Service');

  await page.getByRole('tab', { name: 'C4 Deployment · Production', exact: true }).click();
  await expect(instances('Orders Service')).toHaveCount(2);
  await expect(canvas).toContainText('Reads orders [SQL/TLS]');
  const production = await downloadFromToolbar(page, 'exportmermaid');
  expect(production.text).toMatch(
    /^---\nconfig:\n  c4:\n    c4ShapeMargin: \d+\n---\nC4Deployment\n  title Deployment - Production\n/,
  );
  expect(production.text).toMatch(
    /  Deployment_Node\([^\n]+, "Production VPC", "AWS", ""\) {\n    Deployment_Node\([^\n]+, "API Cluster", "Kubernetes", "Runs API replicas"\) {/,
  );
  expect(production.text.match(/Container\([^\n]+, "Orders Service", "Node.js", "Handles orders"\)/g)).toHaveLength(2);
  expect(production.text).toMatch(/ContainerDb\([^\n]+, "Orders DB", "PostgreSQL", ""\)/);
  expect(production.text).toMatch(/Rel\(c4_\w+, c4_\w+, "Reads orders", "SQL\/TLS"\)/);
  await testInfo.attach('c4-production.mmd', { body: production.text, contentType: 'text/plain' });

  await page.getByRole('tab', { name: 'C4 Deployment 2 · Staging', exact: true }).click();
  await expect(instances('Orders Service')).toHaveCount(1);
  await expect(label('Production VPC')).toHaveCount(0);
  const staging = await downloadFromToolbar(page, 'exportmermaid');
  expect(staging.text).toMatch(/^C4Deployment\n  title Deployment - Staging\n/);
  expect(staging.text).toContain('Staging VM');
  expect(staging.text).not.toContain('Database Host');
  await testInfo.attach('c4-staging.mmd', { body: staging.text, contentType: 'text/plain' });

  const backup = await downloadFromToolbar(page, 'save');
  const saved = JSON.parse(backup.text);
  const source = saved.diagrams
    .find((diagram) => diagram.type === 'c4container')
    .elements.find((view) => saved.models[view.modelId].name === 'Orders Service');
  for (const [env, count, node] of [
    ['production', 2, 'API Cluster'],
    ['staging', 1, 'Staging VM'],
  ]) {
    const deployment = saved.diagrams.find(
      (diagram) => diagram.type === 'c4deployment' && diagram.c4Environment === env,
    );
    const host = deployment.elements.find((view) => saved.models[view.modelId].name === node);
    const placed = deployment.elements.filter((view) => view.modelId === source.modelId);
    expect(placed).toHaveLength(count);
    expect(placed.every((view) => view.parentId === host.id && view.id !== source.id)).toBe(true);
  }
  await waitForStoredProject(
    page,
    (data) =>
      data.diagrams.filter((diagram) => diagram.type === 'c4deployment' && diagram.elements.length > 1).length === 2,
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(activeTab).toHaveText('C4 Deployment 2 · Staging');
  await expect(instances('Orders Service')).toHaveCount(1);

  await reopenBackup(page, backup, 'C4 Deployment 2 · Staging');
  expect((await downloadFromToolbar(page, 'exportmermaid')).text).toBe(staging.text);
  await page.getByRole('tab', { name: 'C4 Deployment · Production', exact: true }).click();
  expect((await downloadFromToolbar(page, 'exportmermaid')).text).toBe(production.text);
  await clickCanvasElement(page, instances('Orders Service').last());
  await page.locator('#toolbar [data-cmd="delete"]').click();
  await expect(instances('Orders Service')).toHaveCount(1);
  await page.getByRole('tab', { name: 'C4 Deployment 2 · Staging', exact: true }).click();
  await expect(instances('Orders Service')).toHaveCount(1);
});

test('C4 Dynamic adds participants in a batch and preserves edited scenario steps through JSON and Mermaid export', async ({
  studioPage: page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  await createEmptyProject(page);
  const canvas = page.locator('#canvas');
  const props = page.locator('#props');
  const relation = (label) => canvas.locator('g[data-rel]').filter({ hasText: label });
  const participant = (name) =>
    canvas.locator('g[data-element-family="c4"]').filter({ has: page.getByText(name, { exact: true }) });
  const name = props.getByLabel('Name', { exact: true });
  const addParticipants = props.getByRole('button', { name: 'Add Participants', exact: true });
  const repository = page.locator('#model-repository-modal');
  const search = repository.getByRole('searchbox');
  const steps = props.getByRole('list', { name: 'Interaction Steps', exact: true });
  const stepLabels = steps.locator('.c4-step-label');
  const earlier = props.getByRole('button', { name: 'Move Earlier', exact: true });
  const later = props.getByRole('button', { name: 'Move Later', exact: true });
  const step = props.getByLabel('Step', { exact: true });
  const renameTab = async (scenario) => {
    await page.locator('#tabs .tab.active').press('F2');
    const input = page.locator('#tabs input.tab-rename');
    await input.fill(scenario);
    await input.press('Enter');
  };
  const openScenario = (scenario) => page.getByRole('tab', { name: scenario, exact: true }).click();

  await addDiagram(page, 'C4 System Context');
  await createCanvasElement(page, 'Person', { x: 24, y: 162 });
  await renameSelectedElement(page, 'Buyer');
  await createCanvasElement(page, 'Software System', { x: 320, y: 170 });
  await renameSelectedElement(page, 'Order Platform');
  await props.getByRole('button', { name: 'Open Container Diagram', exact: true }).click();
  await createCanvasElement(page, 'Container', { x: 240, y: 180 });
  await renameSelectedElement(page, 'Orders API');
  await props.getByLabel('Technology', { exact: true }).fill('Node.js');
  await props.getByLabel('Description', { exact: true }).fill('Receives orders');
  await createCanvasElement(page, 'Container', { x: 515, y: 180 });
  await renameSelectedElement(page, 'Orders DB');
  await props.getByLabel('Container Type', { exact: true }).selectOption('database');
  await props.getByLabel('Technology', { exact: true }).fill('PostgreSQL');

  await addDiagram(page, 'C4 Dynamic');
  await renameTab('Checkout');
  await addParticipants.click();
  await expect(repository.getByRole('button', { name: 'Add Selected (0)', exact: true })).toBeDisabled();
  await search.fill('Buyer');
  await repository.getByRole('checkbox', { name: 'Buyer', exact: true }).check();
  await search.fill('Orders');
  await repository.getByRole('checkbox', { name: 'Orders API', exact: true }).check();
  await repository.getByRole('checkbox', { name: 'Orders DB', exact: true }).check();
  await search.fill('Buyer');
  await expect(repository.getByRole('checkbox', { name: 'Buyer', exact: true })).toBeChecked();
  await repository.getByRole('button', { name: 'Add Selected (3)', exact: true }).click();
  const participants = canvas.locator('g[data-element-family="c4"]');
  await expect(participants).toHaveCount(3);
  await page.locator('#toolbar [data-cmd="undo"]').click();
  await expect(participants).toHaveCount(0);
  await page.locator('#toolbar [data-cmd="redo"]').click();
  await expect(participants).toHaveCount(3);
  await addParticipants.click();
  await expect(repository.getByRole('checkbox')).toHaveCount(1);
  await expect(repository.getByRole('checkbox', { name: 'Order Platform', exact: true })).toBeVisible();
  await search.press('Escape');
  await expect(repository).toBeHidden();

  for (const [from, to, label, protocol] of [
    ['Buyer', 'Orders API', 'Submit order', 'HTTPS'],
    ['Orders API', 'Orders DB', 'Look up order', 'SQL/TLS'],
    ['Buyer', 'Orders API', 'Retry order', 'HTTPS'],
  ]) {
    await clickTool(page, 'Interaction');
    await clickCanvasElement(page, participant(from));
    await clickCanvasElement(page, participant(to));
    await name.fill(label);
    await props.getByLabel('Technology / Protocol', { exact: true }).fill(protocol);
  }
  await expect(stepLabels).toHaveText(['Submit order [HTTPS]', 'Look up order [SQL/TLS]', 'Retry order [HTTPS]']);
  await steps.getByRole('button', { name: /Submit order/ }).click();
  await expect(name).toHaveValue('Submit order');
  await expect(earlier).toBeDisabled();
  const retry = steps.getByRole('button', { name: /Retry order/ });
  await retry.click();
  await expect(retry).toHaveAttribute('aria-current', 'step');
  await expect(retry).toContainText('Buyer → Orders API');
  await expect(retry).toBeFocused();
  await expect(name).toHaveValue('Retry order');
  await expect(step).toHaveValue('3');
  await expect(later).toBeDisabled();
  await earlier.click();
  await expect(step).toHaveValue('2');
  await expect(stepLabels).toHaveText(['Submit order [HTTPS]', 'Retry order [HTTPS]', 'Look up order [SQL/TLS]']);
  await step.fill('1');
  await step.press('Tab');
  await expect(earlier).toBeDisabled();
  await later.click();
  await expect(step).toHaveValue('2');
  await expect(retry).toHaveAttribute('aria-current', 'step');
  await expect(relation('Retry order')).toContainText('2. Retry order [HTTPS]');
  await expect(relation('Look up order')).toContainText('3. Look up order [SQL/TLS]');
  expect(await relation('Submit order').locator('line').first().getAttribute('y1')).not.toBe(
    await relation('Retry order').locator('line').first().getAttribute('y1'),
  );

  await clickCanvasElement(page, participant('Buyer'));
  await page.keyboard.down('Shift');
  await clickCanvasElement(page, participant('Orders API'));
  await clickCanvasElement(page, participant('Orders DB'));
  await page.keyboard.up('Shift');
  await page.locator('#toolbar [data-cmd="copy"]').click();
  await page.locator('#tabs .tab-add').click();
  await page.locator('#tab-menu').getByText('C4 Dynamic', { exact: true }).click();
  await renameTab('Refund');
  await page.locator('#toolbar [data-cmd="paste"]').click();
  await expect(canvas.locator('g[data-rel]')).toHaveCount(3);
  await clickCanvasElement(page, relation('Retry order').getByText('2. Retry order [HTTPS]', { exact: true }));
  await name.fill('Request refund');
  await clickCanvasElement(page, relation('Submit order').getByText('1. Submit order [HTTPS]', { exact: true }));
  await page.locator('#toolbar [data-cmd="delete"]').click();
  await expect(relation('Request refund')).toContainText('1. Request refund [HTTPS]');
  await expect(relation('Look up order')).toContainText('2. Look up order [SQL/TLS]');

  await openScenario('Order Platform · Containers');
  await clickCanvasElement(page, participant('Orders API'));
  await renameSelectedElement(page, 'Orders Service');
  await openScenario('Checkout');
  await expect(participant('Orders Service')).toHaveCount(1);
  await expect(relation('Retry order')).toContainText('2. Retry order [HTTPS]');
  const mermaid = await downloadFromToolbar(page, 'exportmermaid');
  expect(mermaid.text).toMatch(/^C4Dynamic\n  title Checkout\n/m);
  expect(mermaid.text.match(/Container\(\w+, "Orders Service", "Node.js", "Receives orders"\)/g)).toHaveLength(1);
  expect(mermaid.text.split('\n').filter((line) => line.trimStart().startsWith('RelIndex('))).toEqual([
    expect.stringMatching(/RelIndex\(1, c4_\w+, c4_\w+, "Submit order", "HTTPS"\)/),
    expect.stringMatching(/RelIndex\(2, step_2_source, c4_\w+, "Retry order", "HTTPS"\)/),
    expect.stringMatching(/RelIndex\(3, c4_\w+, c4_\w+, "Look up order", "SQL\/TLS"\)/),
  ]);
  await testInfo.attach('c4-dynamic.mmd', { body: mermaid.text, contentType: 'text/plain' });

  const backup = await downloadFromToolbar(page, 'save');
  const saved = JSON.parse(backup.text);
  const [checkout, refund] = saved.diagrams.filter((diagram) => diagram.type === 'c4dynamic');
  const sourceViews = saved.diagrams
    .filter((diagram) => ['c4context', 'c4container'].includes(diagram.type))
    .flatMap((diagram) => diagram.elements);
  const participantNames = ['Buyer', 'Orders Service', 'Orders DB'];
  expect(checkout.elements.map((view) => view.modelId)).toEqual(
    participantNames.map((label) => sourceViews.find((view) => saved.models[view.modelId].name === label).modelId),
  );
  for (const [index, view] of checkout.elements.entries()) {
    for (const other of checkout.elements.slice(index + 1)) {
      expect(
        view.x + view.w <= other.x ||
          other.x + other.w <= view.x ||
          view.y + view.h <= other.y ||
          other.y + other.h <= view.y,
      ).toBe(true);
    }
  }
  expect(checkout.elements.map((view) => view.modelId)).toEqual(refund.elements.map((view) => view.modelId));
  expect(checkout.relations.map((view) => saved.models[view.modelId].name)).toEqual([
    'Submit order',
    'Retry order',
    'Look up order',
  ]);
  expect(refund.relations.map((view) => saved.models[view.modelId].name)).toEqual(['Request refund', 'Look up order']);
  expect(checkout.relations.some((view) => refund.relations.some((copy) => copy.modelId === view.modelId))).toBe(false);

  await waitForStoredProject(page, (data) =>
    data.diagrams.some((diagram) => diagram.id === refund.id && diagram.relations.length === 2),
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('#tabs .tab.active .tab-name')).toHaveText('Checkout');
  await expect(relation('Look up order')).toContainText('3. Look up order [SQL/TLS]');
  await reopenBackup(page, backup, 'Checkout');
  await expect(stepLabels).toHaveText(['Submit order [HTTPS]', 'Retry order [HTTPS]', 'Look up order [SQL/TLS]']);
  expect((await downloadFromToolbar(page, 'exportmermaid')).text).toBe(mermaid.text);
  const svg = await inspectSvg(page, (await downloadFromToolbar(page, 'exportsvg')).text);
  expect(svg.labels).toEqual(expect.arrayContaining(['1. Submit order [HTTPS]', '2. Retry order [HTTPS]']));
  await openScenario('Refund');
  await expect(participant('Orders Service')).toHaveCount(1);
  await expect(relation('Request refund')).toContainText('1. Request refund [HTTPS]');
});

test('C4 Landscape shares existing systems, opens their own L1 diagrams, and reopens from JSON', async ({
  studioPage: page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  await createEmptyProject(page);
  const canvas = page.locator('#canvas');
  const props = page.locator('#props');
  const tab = page.locator('#tabs .tab.active .tab-name');
  const actor = (name) =>
    canvas.locator('g[data-element-family="c4"]').filter({ has: page.getByText(name, { exact: true }) });
  const openTab = (name) => page.getByRole('tab', { name, exact: true }).click();
  const openContext = props.getByRole('button', { name: 'Open System Context', exact: true });
  const name = props.getByLabel('Name', { exact: true });
  const description = props.getByLabel('Description', { exact: true });
  const landscapeName = 'C4 System Landscape';

  await addDiagram(page, 'C4 System Context');
  await createCanvasElement(page, 'Person', { x: 24, y: 162 });
  await renameSelectedElement(page, 'Buyer');
  await createCanvasElement(page, 'Software System', { x: 320, y: 170 });
  await renameSelectedElement(page, 'Orders');
  await createCanvasElement(page, 'Software System', { x: 612, y: 170 });
  await renameSelectedElement(page, 'Billing');
  await expect(actor('Billing')).toContainText('External Software System');
  await createCanvasElement(page, 'Software System', { x: 620, y: 368 });
  await renameSelectedElement(page, 'Identity Provider');
  await description.fill('Authenticates customers');

  await addDiagram(page, landscapeName);
  await props.getByRole('button', { name: 'Add Shared Views', exact: true }).click();
  const repository = page.locator('#model-repository-modal');
  for (const model of ['Buyer', 'Orders', 'Billing', 'Identity Provider']) {
    await repository.getByRole('checkbox', { name: model, exact: true }).check();
  }
  await repository.getByRole('button', { name: 'Add Selected (4)', exact: true }).click();
  await expect(canvas.locator('g[data-element-family="c4"]')).toHaveCount(4);
  await expect(actor('Billing')).toContainText('Software System');
  await expect(actor('Billing')).not.toContainText('External Software System');
  await actor('Identity Provider').click();
  const external = props.getByLabel('External System', { exact: true });
  await external.check();
  await expect(actor('Identity Provider')).toContainText('External Software System');

  for (const [from, to, relationName, protocol] of [
    ['Orders', 'Billing', 'Creates invoices', 'HTTPS'],
    ['Billing', 'Identity Provider', 'Signs in', 'OIDC'],
  ]) {
    await clickTool(page, 'Relationship');
    await actor(from).click();
    await actor(to).click();
    await name.fill(relationName);
    await props.getByLabel('Technology / Protocol', { exact: true }).fill(protocol);
  }
  await actor('Orders').click();
  await openContext.click();
  await expect(tab).toHaveText('C4 System Context');
  await expect(name).toHaveValue('Orders');
  await openTab(landscapeName);
  await actor('Billing').click();
  await openContext.click();
  await expect(tab).toHaveText('Billing · Context');
  await expect(name).toHaveValue('Billing');
  await renameSelectedElement(page, 'Billing Hub');
  await expect(tab).toHaveText('Billing Hub · Context');
  await openTab(landscapeName);
  await expect(actor('Billing Hub')).toHaveCount(1);
  await actor('Identity Provider').click();
  await openContext.click();
  await expect(tab).toHaveText('Identity Provider · Context');
  await expect(actor('Identity Provider')).not.toContainText('External Software System');
  await expect(description).toHaveValue('Authenticates customers');
  await openTab(landscapeName);

  const mermaid = await downloadFromToolbar(page, 'exportmermaid');
  expect(mermaid.text).toMatch(
    /^---\nconfig:\n  c4:\n    c4ShapeMargin: \d+\n    diagramMarginX: 12\n---\nC4Context\n  title C4 System Landscape\n/,
  );
  expect(mermaid.text).toMatch(/Person\(c4_\w+, "Buyer", ""\)/);
  expect(mermaid.text).toMatch(/System\(c4_\w+, "Orders", ""\)/);
  expect(mermaid.text).toMatch(/System\(c4_\w+, "Billing Hub", ""\)/);
  expect(mermaid.text).toMatch(/System_Ext\(c4_\w+, "Identity Provider", "Authenticates customers"\)/);
  expect(mermaid.text).toMatch(/Rel\(c4_\w+, c4_\w+, "Creates invoices", "HTTPS"\)/);
  expect(mermaid.text).toMatch(/Rel\(c4_\w+, c4_\w+, "Signs in", "OIDC"\)/);
  await testInfo.attach('c4-landscape.mmd', { body: mermaid.text, contentType: 'text/plain' });

  const backup = await downloadFromToolbar(page, 'save');
  const { diagrams, models } = JSON.parse(backup.text);
  const landscape = diagrams.find((diagram) => diagram.type === 'c4landscape');
  const contexts = diagrams.filter((diagram) => diagram.type === 'c4context');
  expect(contexts).toHaveLength(3);
  const originalContext = contexts.find((diagram) => diagram.name === 'C4 System Context');
  expect(landscape.elements.map(({ modelId }) => modelId).sort()).toEqual(
    originalContext.elements.map(({ modelId }) => modelId).sort(),
  );
  for (const [label, isExternal] of [
    ['Orders', false],
    ['Billing Hub', false],
    ['Identity Provider', true],
  ]) {
    const view = landscape.elements.find(({ modelId }) => models[modelId].name === label);
    expect(view.c4External === true).toBe(isExternal);
    expect(models[view.modelId].c4External).toBeUndefined();
    const focus = contexts
      .flatMap(({ elements }) => elements)
      .filter(({ modelId, c4ContextFocus }) => modelId === view.modelId && c4ContextFocus);
    expect(focus).toHaveLength(1);
    expect(focus[0].c4External).toBeUndefined();
  }

  await reopenBackup(page, backup, landscapeName);
  expect((await downloadFromToolbar(page, 'exportmermaid')).text).toBe(mermaid.text);
  await expect(actor('Identity Provider')).toContainText('External Software System');
  await actor('Billing Hub').click();
  await openContext.click();
  await expect(tab).toHaveText('Billing Hub · Context');
  await expect(page.getByRole('tab', { name: 'Billing Hub · Context', exact: true })).toHaveCount(1);
  await expect(name).toHaveValue('Billing Hub');
});

test('C4 Landscape and L1 reuse directed relationships and keep their metadata after JSON restore', async ({
  studioPage: page,
}) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  const element = (id, modelId, x, y, fields = {}) => ({ id, modelId, x, y, w: 192, h: 88, ...fields });
  const model = (id, kind, name, fields = {}) => ({ id, kind, name, ...fields });
  const relation = (id, modelId, from, to) => ({ id, modelId, from, to });
  const models = [
    model('orders', 'c4system', 'Orders'),
    model('billing', 'c4system', 'Billing'),
    model('identity', 'c4system', 'Identity'),
    model('invoice', 'c4relationship', 'Creates invoices', { c4Technology: 'HTTPS' }),
    model('callback', 'c4relationship', 'Reports payment', { c4Technology: 'Webhook' }),
    model('login', 'c4relationship', 'Signs in', { c4Technology: 'OIDC' }),
  ];
  const landscapeName = 'Systems Landscape';
  const contextName = 'Orders Context';
  const project = {
    version: 30,
    projectName: 'C4 Relationship Reuse',
    activeId: 'landscape',
    models: Object.fromEntries(models.map((entry) => [entry.id, entry])),
    diagrams: [
      {
        id: 'landscape',
        type: 'c4landscape',
        name: landscapeName,
        elements: [element('landscape-orders', 'orders', 120, 180), element('landscape-billing', 'billing', 630, 180)],
        relations: [relation('landscape-callback', 'callback', 'landscape-billing', 'landscape-orders')],
      },
      {
        id: 'context',
        type: 'c4context',
        name: contextName,
        elements: [
          element('context-orders', 'orders', 120, 180, { c4ContextFocus: true }),
          element('context-billing', 'billing', 630, 180),
          element('context-identity', 'identity', 120, 400),
        ],
        relations: [
          relation('context-invoice', 'invoice', 'context-orders', 'context-billing'),
          relation('context-login', 'login', 'context-orders', 'context-identity'),
        ],
      },
    ],
  };
  await reopenBackup(page, { filename: 'relationship-reuse.json', text: JSON.stringify(project) }, landscapeName);
  const props = page.locator('#props');
  const picker = page.locator('#model-repository-modal');
  const addShared = props.getByRole('button', { name: 'Add Shared Relationships', exact: true });
  const protocol = props.getByLabel('Technology / Protocol', { exact: true });
  const name = props.getByLabel('Name', { exact: true });
  const relationViews = page.locator('#canvas g[data-rel]');
  const openTab = (label) => page.getByRole('tab', { name: label, exact: true }).click();
  const addRelationship = (label) => picker.getByRole('button', { name: label, exact: true });
  const expectNoCandidates = async () => {
    await addShared.click();
    await expect(picker.getByText('No matching relationships.')).toBeVisible();
    await expect(picker.getByRole('listitem')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);
  };

  await addShared.click();
  await expect(picker.getByRole('listitem')).toHaveCount(1);
  const search = picker.getByRole('searchbox', { name: 'Search by relationship, endpoint, or protocol' });
  await expect(search).toBeFocused();
  await search.fill('OIDC');
  await expect(picker.getByText('No matching relationships.')).toBeVisible();
  await search.fill('https');
  await addRelationship('Add Relationship Creates invoices Orders → Billing · HTTPS').click();
  await expect(picker).toHaveCount(0);
  await expect(name).toHaveValue('Creates invoices');
  await expect(protocol).toHaveValue('HTTPS');
  await name.fill('Sends invoices');
  await protocol.fill('mTLS');
  await expect(relationViews).toHaveCount(2);
  await expectNoCandidates();

  await openTab(contextName);
  await expect(relationViews.filter({ hasText: 'Sends invoices [mTLS]' })).toHaveCount(1);
  await addShared.click();
  await expect(picker.getByRole('listitem')).toHaveCount(1);
  await addRelationship('Add Relationship Reports payment Billing → Orders · Webhook').click();
  await expect(name).toHaveValue('Reports payment');
  await expect(protocol).toHaveValue('Webhook');
  await name.fill('Confirms payment');
  await protocol.fill('gRPC');
  await expect(relationViews).toHaveCount(3);
  await expectNoCandidates();
  await openTab(landscapeName);
  await expect(relationViews.filter({ hasText: 'Confirms payment [gRPC]' })).toHaveCount(1);

  const backup = await downloadFromToolbar(page, 'save');
  const saved = JSON.parse(backup.text);
  for (const [id, from, to, label, technology] of [
    ['invoice', 'orders', 'billing', 'Sends invoices', 'mTLS'],
    ['callback', 'billing', 'orders', 'Confirms payment', 'gRPC'],
  ]) {
    expect(saved.models[id]).toMatchObject({
      name: label,
      c4Technology: technology,
      fromModelId: from,
      toModelId: to,
    });
    const views = saved.diagrams.map((diagram) => {
      const matches = diagram.relations.filter(({ modelId }) => modelId === id);
      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatchObject({ from: `${diagram.id}-${from}`, to: `${diagram.id}-${to}` });
      return matches[0].id;
    });
    expect(new Set(views).size).toBe(2);
  }

  await reopenBackup(page, backup, landscapeName);
  for (const [tab, count] of [
    [landscapeName, 2],
    [contextName, 3],
  ]) {
    await openTab(tab);
    await expect(relationViews).toHaveCount(count);
    await expect(relationViews.filter({ hasText: 'Sends invoices [mTLS]' })).toHaveCount(1);
    await expect(relationViews.filter({ hasText: 'Confirms payment [gRPC]' })).toHaveCount(1);
    const labels = relationViews
      .locator('text')
      .filter({ hasText: /Sends invoices \[mTLS\]|Confirms payment \[gRPC\]/ });
    await expect(labels).toHaveCount(2);
    const overlap = await labels.evaluateAll(([first, second]) => {
      const a = first.getBoundingClientRect();
      const b = second.getBoundingClientRect();
      return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    });
    expect(overlap, `Opposite relationship labels overlap on ${tab}`).toBe(false);
    await expectNoCandidates();
  }
});

function sharedRelationshipProject() {
  const element = (id, modelId, x, y) => ({ id, modelId, x, y, w: 192, h: 88 });
  const relationship = (id, modelId, from, to) => ({ id, modelId, from, to });
  const landscape = 'Orders Landscape';
  const context = 'Orders Context';
  const models = {
    orders: { id: 'orders', kind: 'c4system', name: 'Orders' },
    billing: { id: 'billing', kind: 'c4system', name: 'Billing' },
    ledger: { id: 'ledger', kind: 'c4system', name: 'Ledger' },
    invoice: { id: 'invoice', kind: 'c4relationship', name: 'Sends invoice', c4Technology: 'HTTPS' },
    status: { id: 'status', kind: 'c4relationship', name: 'Checks status', c4Technology: 'gRPC' },
    callback: { id: 'callback', kind: 'c4relationship', name: 'Reports payment', c4Technology: 'AMQP' },
  };
  const contextRelationships = [
    relationship('context-invoice', 'invoice', 'context-orders', 'context-billing'),
    relationship('context-status', 'status', 'context-orders', 'context-billing'),
    relationship('context-callback', 'callback', 'context-billing', 'context-orders'),
  ];
  const landscapeInvoice = relationship('landscape-invoice', 'invoice', 'landscape-orders', 'landscape-billing');
  const project = {
    version: 30,
    projectName: 'Shared C4 Relationships',
    activeId: 'context',
    models,
    diagrams: [
      {
        id: 'context',
        type: 'c4context',
        name: context,
        elements: [
          { ...element('context-orders', 'orders', 120, 180), c4ContextFocus: true },
          element('context-billing', 'billing', 630, 180),
        ],
        relations: contextRelationships,
      },
      {
        id: 'landscape',
        type: 'c4landscape',
        name: landscape,
        elements: [
          element('landscape-orders', 'orders', 120, 180),
          element('landscape-billing', 'billing', 630, 180),
          element('landscape-ledger', 'ledger', 630, 420),
        ],
        relations: [landscapeInvoice],
      },
    ],
  };
  return { project, context, landscape, contextRelationships, landscapeInvoice };
}

test('C4 invalid relationship imports preserve the active project, saved JSON and autosave recovery', async ({
  studioPage: page,
}) => {
  const { project, context, landscape } = sharedRelationshipProject();
  const file = (data) => ({ filename: 'relationships.json', text: JSON.stringify(data) });
  const save = async () => JSON.parse((await downloadFromToolbar(page, 'save')).text);
  const active = page.locator('#tabs .tab.active .tab-name');
  const lines = page.locator('#canvas g[data-rel]');
  await reopenBackup(page, file(project), context);
  const original = await save();
  expect(original.models.invoice).toMatchObject({ fromModelId: 'orders', toModelId: 'billing' });
  expect(original.models.status).toMatchObject({ fromModelId: 'orders', toModelId: 'billing' });
  expect(original.models.callback).toMatchObject({ fromModelId: 'billing', toModelId: 'orders' });
  await waitForStoredProject(page, (data) => data.projectId === original.projectId);

  for (const [edit, error] of [
    [(relations) => relations.push({ ...relations[0], id: 'copy' }), 'Duplicate C4 relationship model'],
    [(relations) => (relations[0].to = 'landscape-ledger'), 'Inconsistent C4 relationship endpoints'],
  ]) {
    const invalid = structuredClone(project);
    invalid.projectId = 'invalid-import';
    invalid.projectName = 'Rejected';
    invalid.activeId = 'landscape';
    edit(invalid.diagrams[1].relations);
    const prompt = page.waitForEvent('dialog');
    const importing = openBackup(page, file(invalid));
    const dialog = await prompt;
    const message = dialog.message();
    await dialog.accept();
    await importing;
    expect(message).toContain(error);
    await expect(active).toHaveText(context);
    await expect(lines).toHaveCount(3);
    expect(await currentProjectId(page)).toBe(original.projectId);
    expect(await save()).toEqual(original);
  }

  await page.locator('#explorer [data-row-key="view:context-invoice"]').click();
  await renameSelectedElement(page, 'Edited after rejection');
  const stored = await waitForStoredProject(page, (data) => data.models.invoice?.name === 'Edited after rejection');
  const edited = structuredClone(original);
  edited.models.invoice.name = 'Edited after rejection';
  expect(stored.data).toEqual(edited);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(active).toHaveText(context);
  await expect(page.locator('#status-right')).toContainText('SQLite');
  expect(await save()).toEqual(edited);

  const backup = await downloadFromToolbar(page, 'save');
  await reopenBackup(page, backup, context);
  expect(await save()).toEqual(edited);
  await page.getByRole('tab', { name: landscape, exact: true }).click();
  await expect(lines).toHaveCount(1);
  await expect(lines).toContainText('Edited after rejection');

  await page.locator('#explorer [data-row-key="view:landscape-invoice"]').click();
  await page.getByLabel('Technology / Protocol', { exact: true }).fill('HTTPS/2');
  await waitForStoredProject(page, (data) => data.models.invoice?.c4Technology === 'HTTPS/2');
  edited.models.invoice.c4Technology = 'HTTPS/2';
  await page.route('**/api/**', (route) => route.fulfill({ status: 404 }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('#status-right')).toContainText('Autosaved');
  await expect(lines).toContainText('Edited after rejection');
  expect(await save()).toEqual({ ...edited, activeId: 'landscape' });
});

test('C4 paste preserves distinct shared relationships through editing, history, and JSON restore', async ({
  studioPage: page,
}) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  const { project, context, landscape, contextRelationships, landscapeInvoice } = sharedRelationshipProject();
  await reopenBackup(page, { filename: 'shared-relationships.json', text: JSON.stringify(project) }, context);
  const command = (name) => page.locator(`#toolbar [data-cmd="${name}"]`).click();
  const openTab = (name) => page.getByRole('tab', { name, exact: true }).click();
  const canvas = page.locator('#canvas');
  const view = (id) => canvas.locator(`g[data-id="${id}"]`);
  const lines = canvas.locator('g[data-rel]');
  const selectRelation = (id) => page.locator(`#explorer [data-row-key="view:${id}"]`).click();
  const backup = () => downloadFromToolbar(page, 'save');
  const graph = (data) => ({
    relationships: Object.fromEntries(
      data.diagrams.map(({ id, relations }) => [
        id,
        relations.map(({ id, modelId, from, to }) => ({ id, modelId, from, to })),
      ]),
    ),
    models: Object.fromEntries(
      Object.entries(data.models)
        .filter(([, model]) => model.kind === 'c4relationship')
        .map(([id, { fromModelId, toModelId, name, c4Technology }]) => [
          id,
          { fromModelId, toModelId, name, c4Technology },
        ]),
    ),
  });
  const backupGraph = ({ text }) => graph(JSON.parse(text));
  const readGraph = async () => backupGraph(await backup());
  const expectStored = async (expected) => {
    const serialized = JSON.stringify(expected);
    await waitForStoredProject(page, (data) => JSON.stringify(graph(data)) === serialized);
  };

  await view('context-orders').click();
  await view('context-billing').click({ modifiers: ['Shift'] });
  await command('copy');
  await command('paste');
  await expect(lines).toHaveCount(3);
  await command('undo');
  await command('redo');
  await command('paste');
  expect((await readGraph()).relationships.context).toEqual(contextRelationships);

  await openTab(landscape);
  await command('paste');
  await expect(lines).toHaveCount(3);
  const shared = await readGraph();
  const [invoice, status, callback] = shared.relationships.landscape;
  expect(invoice).toEqual(landscapeInvoice);
  expect([status.modelId, callback.modelId]).toEqual(['status', 'callback']);
  expect([status.from, status.to]).toEqual([callback.to, callback.from]);
  expect(status.from).not.toBe(landscapeInvoice.from);
  await command('undo');
  await expect(lines).toHaveCount(1);
  await command('redo');
  await command('paste');
  expect(await readGraph()).toEqual(shared);

  await selectRelation(invoice.id);
  await dragSelectedRelationshipTarget(page, view('landscape-ledger'));
  await expect(page.locator('#props .prop-kind')).toContainText('Orders → Ledger');
  const reconnected = await readGraph();
  const [updated, ...otherRelationships] = reconnected.relationships.landscape;
  expect(updated).toMatchObject({ id: invoice.id, from: invoice.from, to: 'landscape-ledger' });
  expect(updated.modelId).not.toBe(invoice.modelId);
  expect(otherRelationships).toEqual([status, callback]);
  expect(reconnected.relationships.context).toEqual(shared.relationships.context);
  expect(reconnected.models.invoice).toEqual(shared.models.invoice);
  expect(reconnected.models[updated.modelId]).toEqual({ ...shared.models.invoice, toModelId: 'ledger' });
  await command('undo');
  await expectStored(shared);
  await command('redo');
  await expectStored(reconnected);

  await selectRelation(callback.id);
  await command('delete');
  const viewOnlyBackup = await backup();
  const viewOnly = backupGraph(viewOnlyBackup);
  expect(viewOnly.relationships.landscape).toEqual([updated, status]);
  expect(viewOnly.relationships.context).toEqual(reconnected.relationships.context);
  expect(viewOnly.models).toEqual(reconnected.models);
  await command('undo');
  await expectStored(reconnected);
  await command('redo');
  await expectStored(viewOnly);
  await command('undo');

  await selectRelation(callback.id);
  expect(await confirmModelDeletion(page, true)).toContain('2 affected diagrams · 2 relationship lines to remove');
  const deletedBackup = await backup();
  const deleted = backupGraph(deletedBackup);
  expect(deleted.relationships.landscape).toEqual([updated, status]);
  expect(deleted.relationships.context).toEqual(contextRelationships.slice(0, 2));
  expect(deleted.models.callback).toBeUndefined();
  await command('undo');
  const restoredBackup = await backup();
  expect(backupGraph(restoredBackup)).toEqual(reconnected);
  await command('redo');
  await expectStored(deleted);

  for (const [file, expected] of [
    [viewOnlyBackup, viewOnly],
    [deletedBackup, deleted],
    [restoredBackup, reconnected],
  ]) {
    await reopenBackup(page, file, landscape);
    await expect(lines).toHaveCount(expected.relationships.landscape.length);
    await openTab(context);
    await expect(lines).toHaveCount(expected.relationships.context.length);
    await expectStored(expected);
  }
});

function sharedContainerProject() {
  const model = (id, kind, name, fields = {}) => ({ id, kind, name, ...fields });
  const element = (id, modelId, x, y, fields = {}) => ({ id, modelId, x, y, w: 192, h: 88, ...fields });
  const relation = (id, from, to) => ({ id, modelId: id, from, to });
  const models = [
    model('system', 'c4system', 'Orders'),
    model('buyer', 'c4person', 'Buyer'),
    model('api', 'c4container', 'Orders API', { c4OwnerModelId: 'system', c4ContainerType: 'application' }),
    model('db', 'c4container', 'Orders DB', { c4OwnerModelId: 'system', c4ContainerType: 'database' }),
    model('controller', 'c4component', 'Order Controller', { c4OwnerModelId: 'api' }),
    model('production-node', 'c4deploymentnode', 'Production Cluster'),
    model('staging-node', 'c4deploymentnode', 'Staging Cluster'),
    model('l2-read', 'c4relationship', 'Reads orders'),
    model('l3-read', 'c4relationship', 'Queries the database'),
    model('production-read', 'c4relationship', 'Primary reads'),
    model('replica-read', 'c4relationship', 'Replica reads'),
    model('staging-read', 'c4relationship', 'Reads staging data'),
    model('dynamic-submit', 'c4interaction', 'Submits order', { c4Technology: 'HTTPS' }),
    model('dynamic-read', 'c4interaction', 'Reads orders', { c4Technology: 'SQL/TLS' }),
    model('dynamic-history', 'c4interaction', 'Checks history', { c4Technology: 'HTTPS' }),
  ];
  const deployment = (environment, replicas) => {
    const node = `${environment}-node`;
    const api = `${environment}-api`;
    const db = `${environment}-db`;
    return {
      id: environment,
      type: 'c4deployment',
      name: 'Orders Deployment',
      c4Environment: environment,
      elements: [
        element(node, node, 64, 72, { w: 840, h: 300 }),
        element(api, 'api', 104, 172, { parentId: node }),
        element(db, 'db', 640, 172, { parentId: node }),
        ...replicas.map((id) => element(id, 'api', 370, 172, { parentId: node })),
      ],
      relations: [relation(`${environment}-read`, api, db), ...replicas.map((id) => relation('replica-read', id, db))],
    };
  };
  return {
    version: 30,
    projectName: 'Shared C4 Orders',
    activeId: 'l2',
    models: Object.fromEntries(models.map((entry) => [entry.id, entry])),
    diagrams: [
      {
        id: 'l1',
        type: 'c4context',
        name: 'Orders Context',
        elements: [element('l1-system', 'system', 320, 96, { c4ContextFocus: true })],
        relations: [],
      },
      {
        id: 'l2',
        type: 'c4container',
        name: 'Orders Containers',
        elements: [
          element('l2-system', 'system', 160, 72, { c4Boundary: true, w: 640, h: 300 }),
          element('l2-api', 'api', 208, 168, { parentId: 'l2-system' }),
          element('l2-db', 'db', 536, 168, { parentId: 'l2-system' }),
        ],
        relations: [relation('l2-read', 'l2-api', 'l2-db')],
      },
      {
        id: 'l3',
        type: 'c4component',
        name: 'Orders Components',
        elements: [
          element('l3-api', 'api', 128, 72, { c4Boundary: true, w: 440, h: 300 }),
          element('l3-controller', 'controller', 180, 168, { parentId: 'l3-api' }),
          element('l3-db', 'db', 640, 168),
        ],
        relations: [relation('l3-read', 'l3-controller', 'l3-db')],
      },
      deployment('production', ['production-replica']),
      deployment('staging', []),
      {
        id: 'checkout',
        type: 'c4dynamic',
        name: 'Checkout',
        elements: [
          element('dynamic-buyer', 'buyer', 48, 174),
          element('dynamic-api', 'api', 342, 174),
          element('dynamic-db', 'db', 640, 174),
        ],
        relations: [
          relation('dynamic-submit', 'dynamic-buyer', 'dynamic-api'),
          relation('dynamic-read', 'dynamic-api', 'dynamic-db'),
          relation('dynamic-history', 'dynamic-buyer', 'dynamic-db'),
        ],
      },
    ],
  };
}

test('C4 shared model usage navigates to the exact view before and after JSON restore', async ({
  studioPage: page,
}) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  const project = sharedContainerProject();
  const production = project.diagrams.find(({ id }) => id === 'production');
  production.elements.find(({ id }) => id === 'production-node').w = 1440;
  production.elements.find(({ id }) => id === 'production-replica').x = 1240;
  project.models['preview-api'] = { ...project.models.api, id: 'preview-api' };
  project.diagrams.push({
    id: 'preview',
    type: 'c4dynamic',
    name: 'Checkout Preview',
    elements: [
      {
        ...project.diagrams.find(({ id }) => id === 'checkout').elements[1],
        id: 'preview-api',
        modelId: 'preview-api',
      },
    ],
    relations: [],
  });

  const l2Name = 'Orders Containers';
  const canvas = page.locator('#canvas-wrap');
  const view = (id) => canvas.locator(`g[data-id="${id}"]`);
  const usage = page.locator('#props').getByRole('list', { name: 'Used in', exact: true });
  const button = (name) => usage.getByRole('button', { name });
  const current = usage.locator('button[aria-current="true"]');
  const selected = page.locator('#explorer [role="treeitem"][aria-selected="true"]');
  const activeTab = page.locator('#tabs .tab.active .tab-name');
  const assertSelected = async (id, tab) => {
    await expect(activeTab).toHaveText(tab);
    await expect(selected).toHaveAttribute('data-row-key', `view:${id}`);
    await expect(current).toHaveCount(1);
    await expect(current).toContainText(tab);
  };
  const checkNavigation = async () => {
    await view('l2-api').click();
    await expect(usage.getByRole('button')).toHaveCount(6);
    await expect(usage).not.toContainText('Checkout Preview');
    await expect(button(/^Orders Containers/)).toContainText('C4 Container');
    await expect(button(/^Orders Components/)).toContainText('C4 Component');
    await expect(button(/^Checkout C4 Dynamic$/)).toBeVisible();
    await assertSelected('l2-api', l2Name);

    for (const [label, tab, id] of [
      [/^Orders Components/, 'Orders Components', 'l3-api'],
      [
        /^Orders Deployment · Production Production Cluster · View 1 of 2$/,
        'Orders Deployment · Production',
        'production-api',
      ],
      [
        /^Orders Deployment · Production Production Cluster · View 2 of 2$/,
        'Orders Deployment · Production',
        'production-replica',
      ],
      [/^Orders Deployment · Staging Staging Cluster$/, 'Orders Deployment · Staging', 'staging-api'],
      [/^Checkout C4 Dynamic$/, 'Checkout', 'dynamic-api'],
      [/^Orders Containers/, l2Name, 'l2-api'],
    ]) {
      const destination = button(label);
      await expect(destination).toBeVisible();
      await destination.click();
      await assertSelected(id, tab);
      await expect(destination).toHaveAttribute('aria-current', 'true');
      await expect(view(id)).toBeInViewport({ ratio: 0.9 });
      await expect(canvas).toBeFocused();
    }
  };

  await reopenBackup(page, { filename: 'c4-usage.json', text: JSON.stringify(project) }, l2Name);
  await checkNavigation();
  const backup = await downloadFromToolbar(page, 'save');
  await reopenBackup(page, backup, l2Name);
  await checkNavigation();
});

test('C4 usage labels follow edits without losing focus and links survive replica Undo', async ({
  studioPage: page,
}) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  const project = sharedContainerProject();
  project.diagrams.find(({ id }) => id === 'l3').c4AutoName = true;
  await reopenBackup(page, { filename: 'c4-usage-edits.json', text: JSON.stringify(project) }, 'Orders Containers');

  const props = page.locator('#props');
  const usage = props.getByRole('list', { name: 'Used in', exact: true });
  const entry = (name) => usage.getByRole('button', { name, exact: true });
  const current = usage.locator('button[aria-current="true"]');
  const view = (id) => page.locator(`#canvas g[data-id="${id}"]`);
  const tab = (id) => page.locator(`#tabs .tab[data-diagram-id="${id}"]`);
  const selected = page.locator('#explorer [role="treeitem"][aria-selected="true"]');
  const name = props.getByLabel('Name', { exact: true });
  const environment = props.getByLabel('Environment', { exact: true });

  await view('l2-api').click();
  await expect(entry('Orders API · Components C4 Component')).toBeVisible();
  await name.focus();
  await name.evaluate((input) => input.setSelectionRange(6, 6));
  await name.pressSequentially(' Core');
  await expect(name).toHaveValue('Orders Core API');
  await expect(tab('l3').locator('.tab-name')).toHaveText('Orders Core API · Components');
  await expect(entry('Orders Core API · Components C4 Component')).toBeVisible();
  await expect(entry('Orders API · Components C4 Component')).toHaveCount(0);
  await expect(name).toBeFocused();
  expect(await name.evaluate((input) => [input.selectionStart, input.selectionEnd])).toEqual([11, 11]);

  const productionUsage = 'Orders Deployment · Production Production Cluster';
  const stagingUsage = 'Orders Deployment · Staging Production Cluster';
  await entry(`${productionUsage} · View 2 of 2`).click();
  await expect(selected).toHaveAttribute('data-row-key', 'view:production-replica');
  await environment.focus();
  await environment.selectOption('staging');
  await expect(tab('production').locator('.tab-name')).toHaveText('Orders Deployment · Staging');
  await expect(current).toHaveAccessibleName(`${stagingUsage} · View 2 of 2`);
  await expect(entry(`${stagingUsage} · View 1 of 2`)).toBeVisible();
  await expect(entry(`${productionUsage} · View 2 of 2`)).toHaveCount(0);
  await expect(environment).toBeFocused();

  await environment.selectOption('production');
  await expect(tab('production').locator('.tab-name')).toHaveText('Orders Deployment · Production');
  await expect(current).toHaveAccessibleName(`${productionUsage} · View 2 of 2`);
  await expect(environment).toBeFocused();

  await page.locator('#toolbar [data-cmd="delete"]').click();
  await expect(view('production-replica')).toHaveCount(0);
  await tab('l2').click();
  await view('l2-api').click();
  await expect(usage.getByRole('button')).toHaveCount(5);
  await expect(entry(`${productionUsage} · View 2 of 2`)).toHaveCount(0);
  await entry(productionUsage).click();
  await expect(selected).toHaveAttribute('data-row-key', 'view:production-api');

  await page.locator('#toolbar [data-cmd="undo"]').click();
  await expect(view('production-replica')).toHaveCount(1);
  await tab('l2').click();
  await view('l2-api').click();
  await expect(usage.getByRole('button')).toHaveCount(6);
  await entry(`${productionUsage} · View 2 of 2`).click();
  await expect(tab('production')).toHaveAttribute('aria-selected', 'true');
  await expect(selected).toHaveAttribute('data-row-key', 'view:production-replica');
  await expect(view('production-replica')).toBeInViewport();
  await expect(name).toHaveValue('Orders Core API');
});

test('C4 shared model deletion previews its impact and round-trips view, deleted, and restored states', async ({
  studioPage: page,
}) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  await reopenBackup(
    page,
    { filename: 'shared-c4-orders.json', text: JSON.stringify(sharedContainerProject()) },
    'Orders Containers',
  );
  const api = page.locator('#canvas g[data-id="l2-api"]');
  const command = (name) => page.locator(`#toolbar [data-cmd="${name}"]`).click();
  const backup = () => downloadFromToolbar(page, 'save');
  const projectGraph = (project) => ({
    models: Object.keys(project.models).sort(),
    diagrams: project.diagrams.map(({ id, elements, relations }) => ({
      id,
      views: elements.map((view) => [view.id, view.modelId]),
      relationships: relations.map((view) => [view.id, view.modelId, view.from, view.to]),
    })),
  });
  const graph = ({ text }) => projectGraph(JSON.parse(text));
  const original = graph(await backup());
  expect(
    original.diagrams.filter(({ views }) => views.some(([, modelId]) => modelId === 'api')).map(({ id }) => id),
  ).toEqual(['l2', 'l3', 'production', 'staging', 'checkout']);

  await clickCanvasElement(page, api);
  await command('delete');
  const viewOnly = await backup();
  const withoutView = graph(viewOnly);
  expect(withoutView.models).toEqual(original.models);
  expect(withoutView.diagrams).toEqual(
    original.diagrams.map((diagram) =>
      diagram.id === 'l2'
        ? {
            ...diagram,
            views: diagram.views.filter(([id]) => id !== 'l2-api'),
            relationships: [],
          }
        : diagram,
    ),
  );
  await command('undo');
  expect(graph(await backup())).toEqual(original);
  await command('redo');
  expect(graph(await backup())).toEqual(withoutView);
  await command('undo');

  await clickCanvasElement(page, api);
  const preview = await confirmModelDeletion(page, false);
  expect(preview).toContain('5 affected diagrams · 7 relationship lines to remove');
  for (const entry of [
    'Orders Containers · 1 relationship line',
    'Orders Components · 1 relationship line · Delete diagram',
    'Orders Deployment · Production · 2 relationship lines',
    'Orders Deployment · Staging · 1 relationship line',
    'Checkout · 2 relationship lines',
  ])
    expect(preview).toContain(entry);
  expect(preview).not.toContain('Orders Context');
  expect(graph(await backup())).toEqual(original);

  expect(await confirmModelDeletion(page, true)).toBe(preview);
  const deletedBackup = await backup();
  const deleted = graph(deletedBackup);
  expect(deleted.models).toEqual(['buyer', 'db', 'dynamic-history', 'production-node', 'staging-node', 'system']);
  expect(deleted.diagrams.map(({ id }) => id)).toEqual(['l1', 'l2', 'production', 'staging', 'checkout']);
  expect(deleted.diagrams.flatMap(({ views }) => views.map(([, modelId]) => modelId))).not.toContain('api');
  expect(deleted.diagrams.flatMap(({ relationships }) => relationships.map(([id]) => id))).toEqual(['dynamic-history']);
  await expect(page.getByRole('tab', { name: 'Orders Components', exact: true })).toHaveCount(0);

  await command('undo');
  const restoredBackup = await backup();
  expect(graph(restoredBackup)).toEqual(original);
  await command('redo');
  expect(graph(await backup())).toEqual(deleted);

  for (const [file, expected] of [
    [viewOnly, withoutView],
    [restoredBackup, original],
    [deletedBackup, deleted],
  ]) {
    await reopenBackup(page, file, 'Orders Containers');
    const serializedGraph = JSON.stringify(expected);
    await waitForStoredProject(page, (data) => JSON.stringify(projectGraph(data)) === serializedGraph);
  }
  await page.getByRole('tab', { name: 'Checkout', exact: true }).click();
  await expect(page.locator('#canvas g[data-rel]')).toHaveCount(1);
  await expect(page.locator('#canvas g[data-rel]')).toContainText('1. Checks history [HTTPS]');
});
