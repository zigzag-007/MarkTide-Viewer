const { test, expect } = require('playwright/test');
const { waitForMarkTide, renderMarkdown, setTheme } = require('../helpers/marktide-page');
const fs = require('node:fs');
const path = require('node:path');
const { captureHtmlExport, capturePdfPreparation } = require('../helpers/export-capture');
const { monitorPageErrors } = require('../helpers/console-monitor');
const { spawnSync } = require('node:child_process');
const imageFile = path.resolve(__dirname, '../../assets/img/icon.jpg');
const data = 'data:image/jpeg;base64,' + fs.readFileSync(imageFile).toString('base64');
const embedded = label => `![${label}](\n<${data}>\n)`;
const reference = (label, id = 'image-1') => `![${label}][${id}]`;
const definition = (id = 'image-1') => `[${id}]:\n<${data}>\n`;
const source = page => page.evaluate(() => window.MarkTideMonaco.getEditor().getValue().replace(/\r\n/g, '\n'));

async function setup(page, theme = 'light', width = 1081, markdown = '') {
  await page.setViewportSize({ width, height: 860 });
  await page.goto('/index.html');
  await waitForMarkTide(page);
  await setTheme(page, theme);
  await renderMarkdown(page, markdown);
}

async function screenshot(page, name) {
  const folder = process.env.MARKTIDE_EMBEDDED_REVIEW_DIR;
  if (!folder) return;
  fs.mkdirSync(folder, { recursive: true });
  await page.screenshot({ path: path.join(folder, name + '.png') });
}

for (const theme of ['light', 'dark']) for (const width of [1081, 1920]) {
  test(`standalone image folds independently with native controls at ${width}px in ${theme}`, async ({ page }) => {
    const markdown = '# Images\n\n' + embedded('Robot') + '\n\nBetween images\n\n' + embedded('') + '\n\nAfter images';
    await setup(page, theme, width, markdown);
    const controls = page.locator('.embedded-image-controls');
    await expect(controls).toHaveCount(2);
    await expect(controls.first().getByRole('button', { name: 'Expand source' })).toBeVisible();
    await expect(controls.last()).toContainText('Image 2');
    await expect.poll(() => page.locator('.monaco-editor .inline-folded').count()).toBe(2);
    const geometry = await controls.first().evaluate(element => {
      const buttons = [...element.querySelectorAll('button')].map(button => button.getBoundingClientRect());
      const line = document.querySelector('.view-line .inline-folded').closest('.view-line').getBoundingClientRect();
      return { buttons: buttons.map(rect => ({ top: rect.top, bottom: rect.bottom })), line: line.top,
        background: getComputedStyle(document.querySelector('.folded-background')).backgroundColor };
    });
    expect(geometry.buttons[0].top).toBe(geometry.buttons[1].top);
    expect(geometry.buttons[0].bottom).toBeLessThanOrEqual(geometry.line);
    expect(geometry.background).not.toMatch(/^rgb\(255, 0, 0\)/);
    expect(await source(page)).toBe(markdown);
    await screenshot(page, `collapsed-${theme}-${width}`);
    await controls.first().getByRole('button', { name: 'Expand source' }).click();
    await expect(controls.first().getByRole('button', { name: 'Collapse source' })).toBeVisible();
    await expect(controls.last().getByRole('button', { name: 'Expand source', includeHidden: true })).toHaveAttribute('aria-expanded', 'false');
    await screenshot(page, `expanded-${theme}-${width}`);
    await controls.first().getByRole('button', { name: 'Collapse source' }).focus();
    await page.keyboard.press('Enter');
    await expect(controls.first().getByRole('button', { name: 'Expand source' })).toBeVisible();
    await controls.first().getByRole('button', { name: 'Edit image' }).click();
    await expect(page.getByLabel('Alternative text', { exact: true })).toHaveValue('Robot');
    await expect(page.getByLabel('Image URL', { exact: true })).toHaveValue(data);
    await page.getByLabel('Alternative text', { exact: true }).fill('Updated robot');
    await page.getByRole('button', { name: 'Insert', exact: true }).click();
    const updated = markdown.replace(embedded('Robot'), reference('Updated robot')) + '\n\n' + definition();
    await expect.poll(() => source(page)).toBe(updated);
    await expect(page.locator('#markdown-preview img').first()).toHaveAttribute('src', data);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => source(page)).toBe(markdown);
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect.poll(() => source(page)).toBe(updated);
  });
}

test('new file image collapses with its filename without putting that name in alt text', async ({ page }) => {
  await setup(page);
  await page.getByRole('button', { name: 'Image', exact: true }).click();
  const pending = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Image from file' }).click();
  await (await pending).setFiles(imageFile);
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await expect.poll(() => source(page)).toBe(reference('', 'image-icon-jpg') + '\n\n\n\n' + definition('image-icon-jpg'));
  await expect(page.locator('.embedded-image-controls')).toContainText('icon.jpg');
  await expect(page.getByRole('button', { name: 'Expand source', exact: true })).toBeVisible();
  await expect(page.locator('#markdown-preview img')).toHaveAttribute('alt', '');
});

for (const theme of ['light', 'dark']) for (const width of [1081, 1920]) for (const touch of [false, true]) {
  test(`new image allows Enter and writing below the fold at ${width}px in ${theme} with ${touch ? 'touch' : 'mouse'}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height: 860 }, hasTouch: touch,
      storageState: { cookies: [], origins: [{ origin: test.info().project.use.baseURL,
        localStorage: [{ name: 'marktide-whats-new-dismissed', value: 'v1.8.0' }] }] } });
    const page = await context.newPage();
    try {
      await page.goto(test.info().project.use.baseURL + '/index.html');
      await waitForMarkTide(page);
      await setTheme(page, theme);
      await renderMarkdown(page, '');
      const image = page.getByRole('button', { name: 'Image', exact: true });
      await (touch ? image.tap() : image.click());
      const chooser = page.waitForEvent('filechooser');
      const option = page.getByRole('menuitem', { name: 'Image from file' });
      await (touch ? option.tap() : option.click());
      await (await chooser).setFiles(imageFile);
      const insert = page.getByRole('button', { name: 'Insert', exact: true });
      await (touch ? insert.tap() : insert.click());
      await expect(page.getByRole('button', { name: 'Expand source', exact: true })).toBeVisible();
      await expect.poll(() => page.evaluate(() => window.MarkTideMonaco.getEditor().getPosition())).toEqual({ lineNumber: 3, column: 1 });
      await page.keyboard.press('Enter');
      await page.keyboard.type('Continue writing below the image.');
      await expect.poll(() => source(page)).toBe(reference('', 'image-icon-jpg') + '\n\n\nContinue writing below the image.\n\n' + definition('image-icon-jpg'));
      await expect(page.locator('.inline-folded')).toHaveCount(1);
      await expect(page.locator('#markdown-preview')).toContainText('Continue writing below the image.');
      await expect.poll(() => page.locator('#markdown-preview img').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
      if (!touch) await screenshot(page, `writing-below-${theme}-${width}`);
      const expand = page.getByRole('button', { name: 'Expand source', exact: true });
      await expand.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('button', { name: 'Collapse source', exact: true })).toBeVisible();
    } finally { await context.close(); }
  });
}

test('blocked remote images keep the exact source and display a recoverable fallback', async ({ page }) => {
  const url = 'https://fmhy.net/hall.png';
  await page.route(url, route => route.fulfill({ status: 403, contentType: 'text/plain', body: 'error code: 1011' }));
  await setup(page, 'light', 1081, `![](<${url}>)`);
  await expect(page.locator('[data-marktide-image-fallback]')).toBeVisible();
  await expect(page.locator('#markdown-preview img')).toHaveAttribute('src', url);
  expect(await source(page)).toBe(`![](<${url}>)`);
  await page.route(url, route => route.fulfill({ status: 200, contentType: 'image/png', body: fs.readFileSync(imageFile) }));
  await renderMarkdown(page, `![Working](<${url}>)`);
  await expect.poll(() => page.locator('#markdown-preview img').evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator('[data-marktide-image-fallback]')).toHaveCount(0);
});

for (const theme of ['light', 'dark']) {
  test(`native folding search copy deletion paste and history remain reliable in ${theme}`, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const markdown = 'Group\n  Existing fold\n  Keep this\n\n' + embedded('Robot') + '\n\nAfter';
    await setup(page, theme, 1081, markdown);
    const monitor = monitorPageErrors(page);
    const controls = page.locator('.embedded-image-controls');
    await expect(controls.getByRole('button', { name: 'Expand source' })).toBeVisible();
    await page.evaluate(async () => {
      const editor = window.MarkTideMonaco.getEditor();
      await editor.getAction('editor.fold').run({ selectionLines: [0] });
    });
    await expect.poll(() => page.locator('.inline-folded').count()).toBe(2);
    await page.locator('.codicon-folding-manual-collapsed').click();
    await expect(controls.getByRole('button', { name: 'Collapse source' })).toBeVisible();
    await page.locator('.codicon-folding-manual-expanded').click();
    await expect(controls.getByRole('button', { name: 'Expand source' })).toBeVisible();
    await page.getByRole('button', { name: 'Find', exact: true }).click();
    const find = page.getByRole('textbox', { name: 'Find', exact: true });
    await find.fill('base64');
    await page.locator('.find-widget').getByRole('button', { name: /Next Match/ }).click();
    await find.press('Escape');
    await page.getByRole('textbox', { name: 'Editor content', exact: true }).focus();
    await expect.poll(() => page.locator('.inline-folded').count()).toBe(1);
    expect(await page.evaluate(() => window.MarkTideMonaco.getEditor().getModel().getValueInRange(
      window.MarkTideMonaco.getEditor().getSelection()))).toBe('base64');
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Control+c');
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.replace(/\r\n/g, '\n')).toBe(markdown);
    await page.keyboard.press('Backspace');
    await expect.poll(() => source(page)).toBe('');
    await expect(controls).toHaveCount(0);
    await page.keyboard.press('Control+z');
    await expect.poll(() => source(page)).toBe(markdown);
    await expect(controls).toHaveCount(1);
    await page.keyboard.press('Control+y');
    await expect.poll(() => source(page)).toBe('');
    await page.evaluate(text => window.MarkTideCommands.execute('paste', { text }), copied);
    await expect.poll(() => source(page)).toBe(markdown);
    await expect(controls.getByRole('button', { name: 'Expand source' })).toBeVisible();
    monitor.assertEmpty(expect);
  });

  test(`save reopen HTML and actual PDF preserve the complete image in ${theme}`, async ({ page, context, baseURL }) => {
    test.setTimeout(120_000);
    const markdown = '# Embedded image\n\n' + embedded('Robot') + '\n\nAfter';
    await setup(page, theme, 1920, markdown);
    await expect(page.getByRole('button', { name: 'Expand source' })).toBeVisible();
    const downloaded = page.waitForEvent('download');
    await page.evaluate(() => window.MarkTideImportExport.downloadMarkdown());
    const download = await downloaded;
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    const saved = Buffer.concat(chunks).toString('utf8');
    expect(saved).toBe(markdown);
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#file-input').setInputFiles({ name: 'images.md', mimeType: 'text/markdown', buffer: Buffer.from(saved) });
    await expect.poll(() => source(page)).toBe(markdown);
    await expect(page.getByRole('button', { name: 'Expand source' })).toBeVisible();
    const html = await captureHtmlExport(page);
    const prepared = await capturePdfPreparation(page, 'Embedded image', { includeDocumentHtml: true });
    const exported = await context.newPage();
    try {
      await exported.route('**/*', route => route.abort());
      await exported.setContent(html, { waitUntil: 'load' });
      await expect(exported.locator('img[alt="Robot"]')).toHaveAttribute('src', data);
      await expect.poll(() => exported.locator('img[alt="Robot"]').evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
      await expect(exported.locator('.embedded-image-controls')).toHaveCount(0);
      await exported.unroute('**/*');
      await exported.setContent(prepared.documentHtml.replace('<head>', `<head><base href="${baseURL}/">`), { waitUntil: 'load' });
      await expect(exported.locator('img[alt="Robot"]')).toHaveAttribute('src', data);
      await expect.poll(() => exported.locator('img[alt="Robot"]').evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
      const pdf = await exported.pdf({ preferCSSPageSize: true, printBackground: true });
      const images = spawnSync('pdfimages', ['-list', '-'], { input: pdf, encoding: 'utf8' });
      expect(images.status, images.stderr).toBe(0);
      expect(images.stdout).toMatch(/\bimage\s+80\s+80\b/);
    } finally { await exported.close(); }
  });
}

for (const theme of ['light', 'dark']) for (const width of [1081, 1920]) {
  test(`touch image controls at ${width}px in ${theme}`, async ({ browser }) => {
    const context = await browser.newContext({ hasTouch: true });
    const page = await context.newPage();
    try {
      await setup(page, theme, width, embedded('Touch image'));
      const controls = page.locator('.embedded-image-controls');
      const toggle = controls.getByRole('button', { name: 'Expand source' });
      await expect(toggle).toBeVisible();
      expect((await toggle.boundingBox()).height).toBeGreaterThanOrEqual(44);
      await screenshot(page, `touch-collapsed-${theme}-${width}`);
      await toggle.tap();
      await expect(controls.getByRole('button', { name: 'Collapse source' })).toBeVisible();
      await controls.getByRole('button', { name: 'Collapse source' }).tap();
      await controls.getByRole('button', { name: 'Edit image' }).tap();
      await expect(page.getByLabel('Alternative text', { exact: true })).toHaveValue('Touch image');
      await page.getByRole('button', { name: 'Cancel', exact: true }).tap();
      expect(await source(page)).toBe(embedded('Touch image'));
    } finally { await context.close(); }
  });
}

test('legacy and inline sources stay unchanged until an explicit standalone image edit', async ({ page }) => {
  const legacy = `![Legacy](<${data}>)`;
  const inline = `Before ![Inline](<${data}>) after`;
  const markdown = legacy + '\n\n' + inline;
  await setup(page, 'light', 1081, markdown);
  await expect(page.locator('.embedded-image-controls')).toHaveCount(0);
  expect(await source(page)).toBe(markdown);
  await page.evaluate(() => { const editor = window.MarkTideMonaco.getEditor(); editor.setPosition({ lineNumber: 1, column: 3 }); editor.focus(); });
  await page.getByRole('button', { name: 'Image', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Image from URL' }).click();
  await expect(page.getByLabel('Image URL', { exact: true })).toHaveValue(data);
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await expect.poll(() => source(page)).toBe(reference('Legacy') + '\n\n' + inline + '\n\n' + definition());
  await expect(page.locator('.embedded-image-controls')).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => source(page)).toBe(markdown);
});

test('large data stays one line and stale folding work never changes the next document', async ({ page }) => {
  const large = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="cyan"/><!--'
    + 'x'.repeat(100_000) + '--></svg>').toString('base64');
  const markdown = `![Large image](\n<${large}>\n)\n\nAfter`;
  await setup(page, 'dark', 1081, markdown);
  const monitor = monitorPageErrors(page);
  await expect(page.getByRole('button', { name: 'Expand source' })).toBeVisible();
  expect(await source(page)).toBe(markdown);
  expect(await page.evaluate(() => window.MarkTideMonaco.getEditor().getModel().getLineCount())).toBe(5);
  await expect.poll(() => page.locator('#markdown-preview img').evaluate(image => image.naturalWidth)).toBe(80);
  await page.evaluate(() => {
    const editor = window.MarkTideMonaco.getEditor();
    editor.setValue('![Transient](\n<data:image/png;base64,aGVsbG8=>\n)');
    window.MarkTideEmbeddedImages.refresh();
    editor.setValue('Next document\n  Do not fold this');
    window.MarkTideEmbeddedImages.destroy();
    window.MarkTideEmbeddedImages.init();
    window.MarkTideEmbeddedImages.init();
  });
  await expect(page.locator('.embedded-image-controls')).toHaveCount(0);
  expect(await source(page)).toBe('Next document\n  Do not fold this');
  await renderMarkdown(page, markdown);
  await expect(page.locator('.embedded-image-controls')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Expand source' })).toBeVisible();
  await page.evaluate(() => window.MarkTideMonaco.getEditor().updateOptions({ readOnly: true }));
  await expect(page.getByRole('button', { name: 'Edit image' })).toBeDisabled();
  await page.getByRole('button', { name: 'Expand source' }).click();
  expect(await source(page)).toBe(markdown);
  monitor.assertEmpty(expect);
});

test('breaking image syntax reveals its source without moving a user selection', async ({ page }) => {
  await setup(page, 'light', 1081, '# Before\n\n' + embedded('Robot') + '\n\nAfter');
  await expect(page.getByRole('button', { name: 'Expand source' })).toBeVisible();
  await page.evaluate(() => {
    const editor = window.MarkTideMonaco.getEditor();
    editor.setPosition({ lineNumber: 7, column: 3 });
    editor.executeEdits('break-image-syntax', [{ range: new window.monaco.Range(3, 1, 3, 2), text: '' }]);
  });
  await expect(page.locator('.embedded-image-controls')).toHaveCount(0);
  await expect.poll(() => page.locator('.inline-folded').count()).toBe(0);
  expect(await page.evaluate(() => window.MarkTideMonaco.getEditor().getPosition().lineNumber)).toBe(7);
  expect(await source(page)).toBe('# Before\n\n' + embedded('Robot').slice(1) + '\n\nAfter');
});

test('image controls follow scrolling and line edits without jumping to a distant caret', async ({ page }) => {
  const markdown = Array.from({ length: 60 }, (_, index) => `Paragraph ${index + 1}\n`).join('\n') + '\n' + embedded('Distant image') + '\n\nAfter';
  await setup(page, 'dark', 1081, markdown);
  await page.evaluate(async () => {
    await window.MarkTideEmbeddedImages.refresh();
    const editor = window.MarkTideMonaco.getEditor();
    const image = window.MarkTideMarkdownEditing.embeddedImages(editor.getValue().replace(/\r\n/g, '\n'), window.marked)[0];
    editor.revealLineInCenter(image.startLine, monaco.editor.ScrollType.Immediate);
  });
  const controls = page.locator('.embedded-image-controls');
  await expect(controls.getByRole('button', { name: 'Expand source' })).toBeVisible();
  const before = await page.evaluate(() => window.MarkTideMonaco.getEditor().getScrollTop());
  expect(before).toBeGreaterThan(500);
  await controls.getByRole('button', { name: 'Expand source' }).click();
  await expect(controls.getByRole('button', { name: 'Collapse source' })).toBeVisible();
  expect(await page.evaluate(() => window.MarkTideMonaco.getEditor().getScrollTop())).toBeCloseTo(before, 0);
  await controls.getByRole('button', { name: 'Collapse source' }).click();
  await expect(controls.getByRole('button', { name: 'Expand source' })).toBeVisible();
  await page.evaluate(() => {
    const editor = window.MarkTideMonaco.getEditor();
    editor.executeEdits('insert-before-image', [{ range: new window.monaco.Range(1, 1, 1, 1), text: 'New first paragraph\n\n' }]);
  });
  await expect.poll(() => source(page)).toBe('New first paragraph\n\n' + markdown);
  await expect(controls).toHaveCount(1);
  await page.evaluate(() => {
    const editor = window.MarkTideMonaco.getEditor();
    const image = window.MarkTideMarkdownEditing.embeddedImages(editor.getValue().replace(/\r\n/g, '\n'), window.marked)[0];
    editor.revealLineInCenter(image.startLine, monaco.editor.ScrollType.Immediate);
  });
  await expect(controls.getByRole('button', { name: 'Edit image' })).toBeVisible();
  await controls.getByRole('button', { name: 'Edit image' }).focus();
  await page.keyboard.press('Space');
  await expect(page.getByLabel('Alternative text', { exact: true })).toHaveValue('Distant image');
  await page.keyboard.press('Escape');
  expect(await source(page)).toBe('New first paragraph\n\n' + markdown);
});

test('copying and pasting a collapsed image includes all hidden source bytes', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const markdown = embedded('Robot') + '\n\nAfter';
  await setup(page, 'light', 1081, markdown);
  await expect(page.getByRole('button', { name: 'Expand source' })).toBeVisible();
  await page.evaluate(() => window.MarkTideMonaco.getEditor().focus());
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+c');
  expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')).toBe(markdown);
  await page.keyboard.press('Backspace');
  await expect.poll(() => source(page)).toBe('');
  await page.keyboard.press('Control+v');
  await expect.poll(() => source(page)).toBe(markdown);
  await expect(page.getByRole('button', { name: 'Expand source' })).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect.poll(() => source(page)).toBe('');
  await page.getByRole('button', { name: 'Paste', exact: true }).click();
  await expect.poll(() => source(page)).toBe(markdown);
  await expect(page.getByRole('button', { name: 'Expand source' })).toBeVisible();
});
