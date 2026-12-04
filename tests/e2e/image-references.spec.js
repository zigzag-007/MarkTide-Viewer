const { test, expect } = require('playwright/test');
const { waitForMarkTide, renderMarkdown, setTheme } = require('../helpers/marktide-page');
const { captureHtmlExport, capturePdfPreparation } = require('../helpers/export-capture');
const { monitorPageErrors } = require('../helpers/console-monitor');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const imageFile = path.resolve(__dirname, '../../assets/img/icon.jpg');
const data = 'data:image/jpeg;base64,' + fs.readFileSync(imageFile).toString('base64');
const entry = (label = 'Robot', id = 'image-1') => `![${label}][${id}]`;
const definition = (id = 'image-1', url = data) => `[${id}]:\n<${url}>\n`;
const markdown = (label = 'Robot') => entry(label) + '\n\nAfter the image\n\n' + definition();
const source = page => page.evaluate(() => window.MarkTideMonaco.getEditor().getValue().replace(/\r\n/g, '\n'));

async function setup(page, theme, width, text = markdown()) {
  await page.setViewportSize({ width, height: width === 1920 ? 1080 : 860 });
  await page.goto('/index.html');
  await waitForMarkTide(page);
  await setTheme(page, theme);
  await renderMarkdown(page, text);
  await expect(page.getByRole('button', { name: 'Expand source', exact: true })).toBeVisible();
}

async function position(page, line, column = 3) {
  await page.evaluate(({ line, column }) => {
    const editor = window.MarkTideMonaco.getEditor();
    editor.setPosition({ lineNumber: line, column });
    editor.revealLine(line);
    editor.focus();
  }, { line, column });
  await page.getByRole('textbox', { name: 'Editor content', exact: true }).focus();
  await expect(page.getByRole('textbox', { name: 'Editor content', exact: true })).toBeFocused();
}

async function shot(page, name) {
  const folder = process.env.MARKTIDE_REFERENCE_REVIEW_DIR;
  if (!folder) return;
  fs.mkdirSync(folder, { recursive: true });
  await page.screenshot({ path: path.join(folder, name + '.png') });
}

for (const theme of ['light', 'dark']) for (const width of [1081, 1920]) {
  test(`image source buttons share toolbar hover and visible borders at ${width}px in ${theme}`, async ({ page }) => {
    await setup(page, theme, width);
    const style = locator => locator.evaluate(element => {
      const css = getComputedStyle(element), rect = element.getBoundingClientRect();
      return { background: css.backgroundColor, color: css.color, radius: css.borderRadius,
        shadow: css.boxShadow, border: css.borderTopColor, borderWidth: css.borderTopWidth,
        outline: css.outlineStyle, width: rect.width, height: rect.height };
    });
    const toolbar = page.getByRole('button', { name: 'Image', exact: true });
    await toolbar.hover();
    await expect(toolbar).toHaveCSS('box-shadow', /inset/);
    const active = await style(page.getByRole('button', { name: 'Align Left', exact: true }));
    await expect(toolbar).toHaveCSS('background-color', active.background);
    const reference = await style(toolbar);
    await page.mouse.move(0, 0);
    for (const name of ['Expand source', 'Edit image']) {
      const button = page.getByRole('button', { name, exact: true });
      const normal = await style(button);
      expect(normal.borderWidth).toBe('1px');
      expect(normal.border).not.toBe(normal.background);
      await button.hover();
      await expect.poll(async () => {
        const hovered = await style(button);
        return [hovered.background, hovered.color, hovered.radius, hovered.shadow];
      }).toEqual([reference.background, reference.color, reference.radius, reference.shadow]);
      const hovered = await style(button);
      expect([hovered.width, hovered.height]).toEqual([normal.width, normal.height]);
      await shot(page, `reference-hover-${name === 'Expand source' ? 'expand' : 'edit'}-${theme}-${width}`);
      await page.mouse.move(0, 0);
      await page.keyboard.press('Tab');
      await button.focus();
      await expect(button).toHaveCSS('outline-style', 'solid');
      await shot(page, `reference-focus-${theme}-${width}`);
      await button.evaluate(element => { element.blur(); element.disabled = true; });
      await button.hover();
      await expect(button).toHaveCSS('box-shadow', 'none');
      await expect(button).toHaveCSS('background-color', normal.background);
      await button.evaluate(element => { element.disabled = false; });
      await page.mouse.move(0, 0);
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.getByRole('button', { name: 'Expand source', exact: true })).toHaveCSS('transition-duration', '0s');
  });

  test(`reference entries stay clean and source actions edit the image at ${width}px in ${theme}`, async ({ page }) => {
    const original = markdown();
    await setup(page, theme, width, original);
    const monitor = monitorPageErrors(page);
    await expect(page.locator('#markdown-preview img')).toHaveAttribute('src', data);
    expect(await source(page)).toBe(original);
    const geometry = await page.locator('.embedded-image-controls').evaluate(element => ({
      controls: element.getBoundingClientRect().top,
      entry: [...document.querySelectorAll('.view-line')].find(line => line.textContent.includes('![Robot][image-1]')).getBoundingClientRect().bottom,
    }));
    expect(geometry.controls).toBeGreaterThan(geometry.entry + 20);
    await position(page, 3, 1);
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Keep writing here.');
    await expect(page.getByRole('button', { name: 'Expand source' })).toBeVisible();
    await expect(page.locator('#markdown-preview')).toContainText('Keep writing here.');
    await shot(page, `reference-collapsed-${theme}-${width}`);
    await position(page, 1);
    await page.keyboard.press('Shift+F10');
    await page.getByRole('menuitem', { name: /Edit embedded image/ }).click();
    await expect(page.getByLabel('Image URL', { exact: true })).toHaveValue(data);
    await page.getByLabel('Alternative text', { exact: true }).fill('Updated robot');
    await page.getByRole('button', { name: 'Insert', exact: true }).click();
    await expect(page.locator('#markdown-preview img')).toHaveAttribute('alt', 'Updated robot');
    expect(await source(page)).toContain(entry('Updated robot'));
    expect(await source(page)).toContain(definition());
    await page.keyboard.press('Control+z');
    await expect(page.locator('#markdown-preview img')).toHaveAttribute('alt', 'Robot');
    await page.keyboard.press('Control+y');
    await expect(page.locator('#markdown-preview img')).toHaveAttribute('alt', 'Updated robot');
    await position(page, 1);
    await page.keyboard.press('Shift+F10');
    await page.getByRole('menuitem', { name: /Show embedded image source/ }).click();
    await expect(page.getByRole('button', { name: 'Collapse source' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.MarkTideMonaco.getEditor().getPosition().lineNumber)).toBe(6);
    await shot(page, `reference-expanded-${theme}-${width}`);
    await page.getByRole('button', { name: 'Collapse source' }).click();
    await expect(page.getByRole('button', { name: 'Expand source' })).toBeVisible();
    monitor.assertEmpty(expect);
  });
}

for (const theme of ['light', 'dark']) for (const width of [1081, 1920]) {
  test(`touch can edit a reference entry and inspect its source at ${width}px in ${theme}`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ hasTouch: true, baseURL,
      storageState: { cookies: [], origins: [{ origin: baseURL, localStorage: [{ name: 'marktide-whats-new-dismissed', value: 'v1.8.7' }] }] } });
    const page = await context.newPage();
    try {
      await setup(page, theme, width);
      await position(page, 1);
      await page.getByRole('button', { name: 'Image', exact: true }).tap();
      await page.getByRole('menuitem', { name: 'Image from URL' }).tap();
      await expect(page.getByLabel('Image URL', { exact: true })).toHaveValue(data);
      await page.getByLabel('Alternative text', { exact: true }).fill('Touch image');
      await page.getByRole('button', { name: 'Insert', exact: true }).tap();
      await expect(page.locator('#markdown-preview img')).toHaveAttribute('alt', 'Touch image');
      const expand = page.getByRole('button', { name: 'Expand source' });
      expect((await expand.boundingBox()).height).toBeGreaterThanOrEqual(44);
      await expand.tap();
      await expect(page.getByRole('button', { name: 'Collapse source' })).toBeVisible();
      await page.getByRole('button', { name: 'Collapse source' }).tap();
      await expect(expand).toBeVisible();
      await shot(page, `reference-touch-${theme}-${width}`);
    } finally { await context.close(); }
  });
}

for (const theme of ['light', 'dark']) {
  test(`selected reference Copy Cut and Paste carry all bytes and resolve collisions in ${theme}`, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const original = markdown();
    await setup(page, theme, 1081, original);
    const select = () => page.evaluate(() => {
      const editor = window.MarkTideMonaco.getEditor();
      editor.setSelection(new monaco.Selection(1, 1, 1, editor.getModel().getLineMaxColumn(1)));
      editor.focus();
    });
    await select();
    await page.keyboard.press('Control+c');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(entry() + '\n\n' + definition());
    await page.keyboard.press('Control+x');
    await expect.poll(() => source(page)).toBe(original.slice(entry().length));
    await expect(page.getByRole('button', { name: 'Expand source' })).toBeVisible();
    await expect(page.locator('#markdown-preview img')).toHaveCount(0);
    await page.keyboard.press('Control+z');
    await expect.poll(() => source(page)).toBe(original);
    await page.evaluate(() => window.MarkTideMonaco.getEditor().setValue(''));
    await page.keyboard.press('Control+v');
    await expect(page.locator('#markdown-preview img')).toHaveAttribute('src', data);
    await expect.poll(() => source(page)).toBe(entry() + '\n\n' + definition());
    const changed = entry('Other') + '\n\n[image-1]:\n<https://example.com/other.png>\n';
    await renderMarkdown(page, changed);
    await position(page, 1, 1);
    await page.keyboard.press('Control+v');
    await expect(page.locator('#markdown-preview img[src^="data:image/"]')).toHaveCount(1);
    expect(await source(page)).toContain('[image-1-2]:');
    expect(await source(page)).toContain('<https://example.com/other.png>');
    await page.keyboard.press('Control+z');
    await expect.poll(() => source(page)).toBe(changed);
    await renderMarkdown(page, original);
    await select();
    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(entry() + '\n\n' + definition());
    await position(page, 3, 1);
    await page.getByRole('button', { name: 'Paste', exact: true }).click();
    await expect(page.locator('#markdown-preview img')).toHaveCount(2);
    expect((await source(page)).match(/\[image-1\]:/g)).toHaveLength(1);
  });

  test(`reference Markdown save reopen offline HTML and actual PDF preserve images in ${theme}`, async ({ page, context, baseURL }) => {
    test.setTimeout(120_000);
    const original = '# Portable images\n\n' + markdown();
    await setup(page, theme, 1920, original);
    const downloaded = page.waitForEvent('download');
    await page.evaluate(() => window.MarkTideImportExport.downloadMarkdown());
    const download = await downloaded;
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    const saved = Buffer.concat(chunks).toString('utf8');
    expect(saved).toBe(original);
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#file-input').setInputFiles({ name: 'images.md', mimeType: 'text/markdown', buffer: Buffer.from(saved) });
    await expect.poll(() => source(page)).toBe(original);
    await expect(page.getByRole('button', { name: 'Expand source' })).toBeVisible();
    const html = await captureHtmlExport(page);
    const prepared = await capturePdfPreparation(page, 'Reference images', { includeDocumentHtml: true });
    const exported = await context.newPage();
    try {
      await exported.route('**/*', route => route.abort());
      await exported.setContent(html, { waitUntil: 'load' });
      await expect.poll(() => exported.locator('img[alt="Robot"]').evaluate(img => img.naturalWidth)).toBe(80);
      await expect(exported.locator('body')).not.toContainText('[image-1]:');
      await exported.unroute('**/*');
      await exported.setContent(prepared.documentHtml.replace('<head>', `<head><base href="${baseURL}/">`), { waitUntil: 'load' });
      await expect.poll(() => exported.locator('img[alt="Robot"]').evaluate(img => img.naturalWidth)).toBe(80);
      const pdf = await exported.pdf({ preferCSSPageSize: true, printBackground: true });
      const images = spawnSync('pdfimages', ['-list', '-'], { input: pdf, encoding: 'utf8' });
      expect(images.status, images.stderr).toBe(0);
      expect(images.stdout).toMatch(/\bimage\s+80\s+80\b/);
    } finally { await exported.close(); }
  });
}

test('reference edits isolate shared images and readonly source controls preserve the document', async ({ page }) => {
  const original = entry('First') + '\n\n' + entry('Second') + '\n\n' + definition();
  await setup(page, 'dark', 1081, original);
  await expect(page.locator('.embedded-image-controls')).toHaveCount(1);
  await position(page, 3);
  await page.evaluate(() => window.MarkTideMonaco.getEditor().getAction('marktide.editEmbeddedImage').run());
  await page.getByLabel('Alternative text', { exact: true }).fill('Changed');
  await page.getByLabel('Image URL', { exact: true }).fill('assets/img/icon.jpg');
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(page.locator('#markdown-preview img').first()).toHaveAttribute('src', data);
  await expect(page.locator('#markdown-preview img').last()).toHaveAttribute('src', 'assets/img/icon.jpg');
  expect(await source(page)).toContain('[image-2]:\n<assets/img/icon.jpg>');
  await page.keyboard.press('Control+z');
  await expect.poll(() => source(page)).toBe(original);
  await page.evaluate(() => window.MarkTideMonaco.getEditor().updateOptions({ readOnly: true }));
  await expect(page.getByRole('button', { name: 'Edit image' })).toBeDisabled();
  await page.getByRole('button', { name: 'Expand source' }).click();
  await expect(page.getByRole('button', { name: 'Collapse source' })).toBeVisible();
  expect(await source(page)).toBe(original);
});

test('source reveal reaches a distant definition and native parent folding hides its controls', async ({ page }) => {
  const paragraphs = Array.from({ length: 60 }, (_, index) => `Paragraph ${index + 1}`).join('\n\n');
  const original = entry() + '\n\n' + paragraphs + '\n\n' + definition();
  await page.setViewportSize({ width: 1081, height: 860 });
  await page.goto('/index.html');
  await waitForMarkTide(page);
  await renderMarkdown(page, original);
  await page.evaluate(() => window.MarkTideEmbeddedImages.refresh());
  await position(page, 1);
  await expect.poll(() => page.evaluate(() => window.MarkTideMonaco.getEditor().getAction('marktide.revealEmbeddedImage').isSupported())).toBe(true);
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: /Show embedded image source/ }).click();
  await expect(page.getByRole('button', { name: 'Collapse source' })).toBeVisible();
  await page.getByRole('button', { name: 'Collapse source' }).click();
  await expect(page.getByRole('button', { name: 'Expand source' })).toBeVisible();
  await page.evaluate(async () => {
    const editor = window.MarkTideMonaco.getEditor();
    const model = editor.getModel();
    editor.setSelection(new monaco.Selection(1, 1, model.getLineCount(), 1));
    await editor.getAction('editor.createFoldingRangeFromSelection').run();
  });
  await expect(page.locator('.embedded-image-controls')).toBeHidden();
  expect(await source(page)).toBe(original);
  await position(page, 1, 1);
  await page.evaluate(async () => window.MarkTideMonaco.getEditor().getAction('editor.unfold').run({ levels: 1, selectionLines: [0] }));
  await page.evaluate(() => {
    const editor = window.MarkTideMonaco.getEditor();
    const image = window.MarkTideMarkdownEditing.imageReferences(editor.getValue().replace(/\r\n/g, '\n'), window.marked)[0];
    editor.revealLineInCenter(image.reference.startLine, monaco.editor.ScrollType.Immediate);
  });
  await expect(page.getByRole('button', { name: 'Expand source' })).toBeVisible();
});

test('image controls stay disabled until an insertion command has finished', async ({ page }) => {
  await setup(page, 'dark', 1081);
  await position(page, 2, 1);
  await page.evaluate(() => {
    const tools = window.MarkTideEmbeddedImages;
    const original = tools.refresh;
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    tools.refresh = (...args) => original(...args).then(() => gate);
    window.releaseImageInsertion = () => { tools.refresh = original; release(); };
  });
  await page.getByRole('button', { name: 'Image', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Image from URL' }).click();
  await page.getByLabel('Image URL', { exact: true }).fill(data);
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  try {
    await expect(page.getByRole('button', { name: 'Edit image' }).first()).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Expand source' }).first()).toBeDisabled();
  } finally { await page.evaluate(() => window.releaseImageInsertion()); }
  await expect(page.getByRole('button', { name: 'Edit image' }).first()).toBeEnabled();
  await page.getByRole('button', { name: 'Edit image' }).first().click();
  await expect(page.getByLabel('Image URL', { exact: true })).toHaveValue(data);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
});

test('large reference data stays unbroken and a pending source reveal cannot move the next document', async ({ page }) => {
  const url = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="cyan"/><!--'
    + 'x'.repeat(100_000) + '--></svg>').toString('base64');
  const original = entry('Large image') + '\n\nAfter\n\n' + definition('image-1', url);
  await setup(page, 'dark', 1081, original);
  const monitor = monitorPageErrors(page);
  expect(await page.evaluate(() => window.MarkTideMonaco.getEditor().getModel().getLineContent(6))).toBe('<' + url + '>');
  await expect.poll(() => page.locator('#markdown-preview img').evaluate(img => img.naturalWidth)).toBe(80);
  await position(page, 3, 6);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Keep writing.');
  await expect(page.getByRole('button', { name: 'Expand source' })).toBeVisible();
  expect(await source(page)).toContain('<' + url + '>');
  await position(page, 1);
  await page.evaluate(async () => {
    const editor = window.MarkTideMonaco.getEditor();
    const reveal = editor.getAction('marktide.revealEmbeddedImage').run();
    editor.setValue('Next document');
    editor.setPosition({ lineNumber: 1, column: 2 });
    await reveal;
  });
  await expect(page.locator('.embedded-image-controls')).toHaveCount(0);
  expect(await source(page)).toBe('Next document');
  expect(await page.evaluate(() => window.MarkTideMonaco.getEditor().getPosition())).toEqual({ lineNumber: 1, column: 2 });
  monitor.assertEmpty(expect);
});
