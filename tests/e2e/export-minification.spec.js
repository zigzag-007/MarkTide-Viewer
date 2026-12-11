const { expect, test } = require('playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { waitForMarkTide, renderMarkdown, setTheme } = require('../helpers/marktide-page');
const { captureHtmlExport } = require('../helpers/export-capture');
const { installStandaloneCdnMirror } = require('../helpers/standalone-cdn-mirror');
const { monitorPageErrors } = require('../helpers/console-monitor');
const { code, image, fixtures } = require('../helpers/export-minification-fixture');

const phase = process.env.MARKTIDE_EXPORT_PHASE || 'after';
const review = process.env.MARKTIDE_EXPORT_REVIEW_DIR;
const widths = [390, 768, 1081, 1280, 1920];
const scriptOrder = ['imageFallback', 'imageViewer', 'mermaidShared', 'mermaidToolbar', 'mermaidBoot',
  'mathJax', 'codeCopy', 'codeWrap', 'tableScroll', 'backToTop', 'outline'];
const article = html => html.match(/<article class="markdown-body">([\s\S]*?)<\/article>/)[1]
  .replace(/(?:code-block|mermaid-diagram)-[a-z0-9]+/g, 'generated-id');

async function inspectCode(page, html) {
  const emitted = await page.evaluate(html => {
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    return { styles: [...parsed.querySelectorAll('head style')].map(node => node.textContent),
      scripts: [...parsed.querySelectorAll('script:not([src])')].map(node => node.textContent) };
  }, html);
  const bundle = await page.request.get('/assets/generated/html-export.json').then(response => response.json());
  expect(emitted.styles).toEqual([bundle.styles]);
  expect(emitted.scripts).toEqual(scriptOrder.map(name => bundle.scripts[name]));
  for (const source of emitted.scripts) expect(() => new vm.Script(source)).not.toThrow();
  expect(html).not.toMatch(/(?:terser|lightningcss)(?:\.wasm|\.min\.js|\/dist)/i);
}

async function ready(page) {
  await page.waitForFunction(() => window.MarkTideMermaidRenderPromise);
  await page.evaluate(async () => {
    await window.MarkTideMermaidRenderPromise;
    await window.MathJax.startup.promise;
    await document.fonts.ready;
  });
  await expect(page.locator('article mjx-container')).toHaveCount(2);
  await page.mouse.move(page.viewportSize().width - 2, 2);
  await expect(page.locator('.marktide-toc')).toBeHidden();
}

async function geometry(page) {
  return page.evaluate(() => ['article', 'h1', 'table', 'pre', '.markdown-body img', '.mermaid svg', 'mjx-container']
    .flatMap(selector => [...document.querySelectorAll(selector)].map(element => {
      const rect = element.getBoundingClientRect(), css = getComputedStyle(element);
      return { selector, width: rect.width, height: rect.height, top: rect.top + scrollY,
        color: css.color, background: css.backgroundColor, fontSize: css.fontSize, whiteSpace: css.whiteSpace };
    })));
}

function compareGeometry(before, after) {
  expect(after.length).toBe(before.length);
  for (let i = 0; i < before.length; i++) {
    const { width: oldWidth, height: oldHeight, top: oldTop, ...oldStyle } = before[i];
    const { width: newWidth, height: newHeight, top: newTop, ...newStyle } = after[i];
    expect(newStyle).toEqual(oldStyle);
    expect(Math.abs(newWidth - oldWidth)).toBeLessThan(2);
    expect(Math.abs(newHeight - oldHeight)).toBeLessThan(2);
    expect(Math.abs(newTop - oldTop)).toBeLessThan(2);
  }
}

function printPages(pdf, prefix) {
  const rendered = spawnSync('pdftoppm', ['-r', '72', '-png', pdf, prefix], { encoding: 'utf8' });
  expect(rendered.status, rendered.stderr).toBe(0);
  return fs.readdirSync(path.dirname(prefix)).filter(name => name.startsWith(path.basename(prefix) + '-')
    && name.endsWith('.png')).sort().map(name => fs.readFileSync(path.join(path.dirname(prefix), name)));
}

async function exerciseControls(page, testInfo, touch = false) {
  const activate = locator => touch ? locator.tap() : locator.click();
  const image = page.locator('.markdown-body img');
  await expect(image).toHaveAttribute('role', 'button');
  await activate(image);
  await expect(page.getByRole('dialog', { name: 'Document image viewer' })).toBeVisible();
  await activate(page.getByRole('button', { name: 'Close image viewer', exact: true }));
  await expect(page.locator('.pswp')).toHaveCount(0);
  if (!touch) {
    await image.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Document image viewer' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(image).toBeFocused();
  }
  const copy = page.locator('.enhanced-code-block .copy-code-btn').first();
  await activate(copy);
  await expect(copy).toHaveClass(/copied/);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(code.html.replace(/\n$/, ''));
  const wrap = page.locator('.wrap-code-btn--show').first();
  if (await wrap.count()) {
    await activate(wrap);
    await expect(wrap).toHaveAttribute('aria-pressed', 'true');
    await activate(wrap);
    await expect(wrap).toHaveAttribute('aria-pressed', 'false');
  }
  const preview = page.getByRole('button', { name: 'Open diagram preview', exact: true });
  await activate(page.locator('.mermaid-container'));
  if (touch) {
    await expect(page.locator('.mermaid-toolbar')).toHaveCSS('pointer-events', 'none');
    testInfo.annotations.push({ type: 'Existing limitation', description: 'Mermaid actions require hover or keyboard focus; a plain touch tap does not reveal them.' });
  } else {
    await activate(preview);
    await expect(page.locator('.mermaid-modal-overlay')).toHaveAttribute('aria-hidden', 'false');
    await activate(page.getByRole('button', { name: 'Zoom in', exact: true }));
    await expect(page.locator('.mermaid-modal-zoom')).not.toHaveText('100%');
    await activate(page.getByRole('button', { name: 'Zoom out', exact: true }));
    await expect(page.locator('.mermaid-modal-zoom')).toHaveText('100%');
    await activate(page.getByRole('button', { name: 'Close preview', exact: true }));
    const diagramCopy = page.locator('.mermaid-toolbar [data-mermaid-action="copy"]');
    await diagramCopy.focus();
    await expect(diagramCopy).toBeFocused();
    await expect(page.locator('.mermaid-toolbar')).toHaveCSS('pointer-events', 'auto');
    await page.keyboard.press('Enter');
    const mermaidSource = await page.locator('.mermaid-container').getAttribute('data-mermaid-source');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(decodeURIComponent(mermaidSource));
    const pngDownload = page.waitForEvent('download');
    await page.locator('.mermaid-toolbar [data-mermaid-action="download"]').focus();
    await page.keyboard.press('Enter');
    const png = await pngDownload;
    const pngPath = testInfo.outputPath('diagram.png');
    await png.saveAs(pngPath);
    expect(fs.readFileSync(pngPath).subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  }
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  const top = page.getByRole('button', { name: 'Back to top', exact: true });
  await expect(top).toBeVisible();
  await activate(top);
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await expect(page.locator('.markdown-body h1')).toBeFocused();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.marktide-outline')).toHaveCSS('display', 'none');
  await expect(page.locator('.mermaid-toolbar')).toHaveCSS('display', 'none');
  await expect(page.locator('.markdown-body img')).toBeVisible();
  await expect(page.locator('code.html')).toBeVisible();
  await page.emulateMedia({ media: 'screen' });
}

for (const theme of ['light', 'dark']) {
  test(`plain export size in ${theme}`, async ({ page }, testInfo) => {
    await page.goto('/index.html');
    await waitForMarkTide(page);
    await setTheme(page, theme);
    await renderMarkdown(page, fixtures.plain);
    const download = page.waitForEvent('download');
    await page.evaluate(() => window.MarkTideImportExport.exportAsHTML());
    const folder = review ? path.join(review, phase) : testInfo.outputPath('downloads');
    fs.mkdirSync(folder, { recursive: true });
    const filename = path.join(folder, `plain-${theme}.html`);
    await (await download).saveAs(filename);
    const html = fs.readFileSync(filename, 'utf8');
    if (phase === 'after') await inspectCode(page, html);
    fs.writeFileSync(path.join(folder, `plain-${theme}.json`), JSON.stringify({ bytes: Buffer.byteLength(html) }, null, 2));
  });
}

for (const theme of ['light', 'dark']) for (const width of widths) {
  test(`downloaded export preserves content at ${width}px in ${theme}`, async ({ page, context }, testInfo) => {
    test.setTimeout(90_000);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/index.html');
    await waitForMarkTide(page);
    await setTheme(page, theme);
    await renderMarkdown(page, fixtures.rich);
    const download = page.waitForEvent('download');
    await page.evaluate(() => window.MarkTideImportExport.exportAsHTML());
    const folder = review ? path.join(review, phase) : testInfo.outputPath('downloads');
    fs.mkdirSync(folder, { recursive: true });
    const filename = path.join(folder, `rich-${theme}-${width}.html`);
    await (await download).saveAs(filename);
    const html = fs.readFileSync(filename, 'utf8');
    if (phase === 'after') await inspectCode(page, html);
    const unexpected = await installStandaloneCdnMirror(context);
    const exported = await context.newPage();
    await exported.setViewportSize({ width, height: 900 });
    const monitor = monitorPageErrors(exported);
    const failures = [];
    exported.on('requestfailed', request => failures.push(request.url()));
    try {
      await exported.goto(pathToFileURL(filename).href, { waitUntil: 'load' });
      await ready(exported);
      await expect(exported.locator('.mermaid svg')).toHaveCount(1);
      await expect(exported.locator('mjx-container')).not.toHaveCount(0);
      await expect(exported.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(exported.locator('h1')).toHaveText('Export preservation');
      for (const [language, text] of Object.entries(code)) {
        const block = exported.locator(`.enhanced-code-block pre > code.${language}`);
        await expect(block).toBeVisible();
        expect(await block.textContent()).toBe(text.replace(/\n$/, ''));
      }
      await expect(exported.locator('.markdown-body img')).toHaveAttribute('src', image);
      await expect(exported.locator('.markdown-body img')).toHaveAttribute('alt', 'Robot, "quoted" alt');
      if (phase === 'after' && review) {
        const originalPath = path.join(review, 'before', `rich-${theme}-${width === 768 ? 1081 : width}.html`);
        const original = fs.readFileSync(originalPath, 'utf8');
        expect(article(html)).toBe(article(original));
        expect(Buffer.byteLength(html)).toBeLessThan(Buffer.byteLength(original));
        const before = await context.newPage();
        try {
          await before.setViewportSize({ width, height: 900 });
          await before.goto(pathToFileURL(originalPath).href);
          await ready(before);
          if (width === 768) await before.screenshot({ path: path.join(review, 'before', `rich-${theme}-${width}.png`), fullPage: true });
          compareGeometry(await geometry(before), await geometry(exported));
        } finally { await before.close(); }
      }
      const snapshot = await exported.evaluate(() => ({
        article: document.querySelector('article').textContent,
        styles: [...document.querySelectorAll('style')].filter(node => !node.id.startsWith('MJX')).map(node => node.textContent.length),
        scripts: [...document.querySelectorAll('script:not([src])')].map(node => node.textContent.length),
        bodyWidth: document.body.scrollWidth,
        code: [...document.querySelectorAll('pre code')].map(node => node.textContent),
      }));
      fs.writeFileSync(path.join(folder, `rich-${theme}-${width}.json`), JSON.stringify({ bytes: Buffer.byteLength(html), ...snapshot }, null, 2));
      if (review) await exported.screenshot({ path: path.join(folder, `rich-${theme}-${width}.png`), fullPage: true });
      if (phase === 'after') await exerciseControls(exported, testInfo);
      expect(unexpected).toEqual([]);
      expect(failures).toEqual([]);
      monitor.assertEmpty(expect);
    } finally { await exported.close(); }
  });
}

for (const theme of ['light', 'dark']) {
  test(`downloaded export print layout preserves content in ${theme}`, async ({ page, context }, testInfo) => {
    test.setTimeout(90_000);
    await page.goto('/index.html');
    await waitForMarkTide(page);
    await setTheme(page, theme);
    await renderMarkdown(page, fixtures.rich);
    const download = page.waitForEvent('download');
    await page.evaluate(() => window.MarkTideImportExport.exportAsHTML());
    const filename = testInfo.outputPath('print.html');
    await (await download).saveAs(filename);
    await installStandaloneCdnMirror(context);
    const exported = await context.newPage();
    const monitor = monitorPageErrors(exported);
    try {
      await exported.setViewportSize({ width: 1280, height: 900 });
      await exported.goto(pathToFileURL(filename).href);
      await ready(exported);
      await exported.emulateMedia({ media: 'print' });
      await expect(exported.locator('.marktide-outline')).toHaveCSS('display', 'none');
      await expect(exported.locator('.mermaid-toolbar')).toHaveCSS('display', 'none');
      await expect(exported.locator('.copy-code-btn').first()).toHaveCSS('display', 'flex');
      if (review) await exported.screenshot({ path: path.join(review, 'after', `print-${theme}.png`), fullPage: true });
      const pdf = testInfo.outputPath('after.pdf');
      await exported.pdf({ path: pdf, format: 'A4', printBackground: true });
      const text = spawnSync('pdftotext', [pdf, '-'], { encoding: 'utf8' });
      expect(text.status, text.stderr).toBe(0);
      expect(text.stdout).toContain('Export preservation');
      expect(text.stdout).toContain('Raw pre:');
      if (review) {
        const before = await context.newPage();
        try {
          await before.setViewportSize({ width: 1280, height: 900 });
          await before.goto(pathToFileURL(path.join(review, 'before', `rich-${theme}-1280.html`)).href);
          await ready(before);
          await before.emulateMedia({ media: 'print' });
          compareGeometry(await geometry(before), await geometry(exported));
          await before.screenshot({ path: path.join(review, 'before', `print-${theme}.png`), fullPage: true });
          const baselinePdf = testInfo.outputPath('before.pdf');
          await before.pdf({ path: baselinePdf, format: 'A4', printBackground: true });
          const baseline = spawnSync('pdftotext', [baselinePdf, '-'], { encoding: 'utf8' });
          expect(baseline.status, baseline.stderr).toBe(0);
          expect(text.stdout).toBe(baseline.stdout);
          const beforePages = printPages(baselinePdf, path.join(review, 'before', `print-${theme}-page`));
          const afterPages = printPages(pdf, path.join(review, 'after', `print-${theme}-page`));
          expect(afterPages.length).toBe(beforePages.length);
          afterPages.forEach((image, index) => expect(image.equals(beforePages[index]), `Printed page ${index + 1}`).toBe(true));
        } finally { await before.close(); }
      }
      monitor.assertEmpty(expect);
    } finally { await exported.close(); }
  });
}

for (const theme of ['light', 'dark']) for (const failure of ['unavailable', 'invalid', 'unsafe']) {
  test(`readable export fallback retains every controller for ${failure} assets in ${theme}`, async ({ page, context }, testInfo) => {
    const warnings = [];
    page.on('console', message => { if (message.type() === 'warning') warnings.push(message.text()); });
    await page.route('**/assets/generated/html-export.json', route => failure === 'unavailable'
      ? route.fulfill({ status: 503, body: 'Unavailable' })
      : route.fulfill({ json: failure === 'invalid' ? { schema: 1, styles: '' }
        : { schema: 1, styles: '</style><script>window.unwanted = true</script>', scripts: {} } }));
    await page.goto('/index.html');
    await waitForMarkTide(page);
    await setTheme(page, theme);
    await renderMarkdown(page, fixtures.rich);
    const html = await captureHtmlExport(page);
    expect(warnings.some(message => message.includes('Exporting readable shared code instead'))).toBe(true);
    expect(html).not.toContain('window.unwanted');
    const filename = testInfo.outputPath('fallback.html');
    fs.writeFileSync(filename, html);
    await installStandaloneCdnMirror(context);
    const exported = await context.newPage();
    const monitor = monitorPageErrors(exported);
    try {
      await exported.goto(pathToFileURL(filename).href);
      await ready(exported);
      await expect(exported.locator('.mermaid svg')).toHaveCount(1);
      await expect(exported.locator('article mjx-container')).toHaveCount(2);
      await expect(exported.locator('.markdown-body img')).toHaveAttribute('src', image);
      expect(await exported.evaluate(() => ['MarkTideImageFallback', 'MarkTideImageViewer', 'MarkTideMermaidShared',
        'MarkTideMermaidToolbar', 'MarkTideMathJax', 'MarkTideCodeWrap', 'MarkTideTableScroll', 'MarkTideBackToTop',
        'MarkTideOutline'].every(name => Boolean(window[name])))).toBe(true);
      monitor.assertEmpty(expect);
    } finally { await exported.close(); }
  });
}

test('prepared code is cached while later document content stays current', async ({ page }) => {
  let requests = 0;
  await page.route('**/assets/generated/html-export.json', route => {
    requests++;
    return route.continue();
  });
  await page.goto('/index.html');
  await waitForMarkTide(page);
  await renderMarkdown(page, '# First\n\nOriginal document.');
  const first = await captureHtmlExport(page);
  await renderMarkdown(page, '# Second\n\nA different document.');
  const second = await captureHtmlExport(page);
  expect(first).toContain('Original document.');
  expect(second).toContain('A different document.');
  expect(second).not.toContain('Original document.');
  expect(requests).toBe(1);
});

for (const theme of ['light', 'dark']) for (const width of [390, 768, 1081]) {
  test(`downloaded controls accept touch at ${width}px in ${theme}`, async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({ baseURL, hasTouch: true, viewport: { width, height: 900 },
      permissions: ['clipboard-read', 'clipboard-write'], storageState: { cookies: [], origins: [{ origin: baseURL,
        localStorage: [{ name: 'marktide-whats-new-dismissed', value: 'v1.8.8' }] }] } });
    try {
      const page = await context.newPage();
      await page.goto('/index.html');
      await waitForMarkTide(page);
      await setTheme(page, theme);
      await renderMarkdown(page, fixtures.rich);
      const filename = testInfo.outputPath('touch.html');
      const download = page.waitForEvent('download');
      await page.evaluate(() => window.MarkTideImportExport.exportAsHTML());
      await (await download).saveAs(filename);
      await installStandaloneCdnMirror(context);
      const exported = await context.newPage();
      const monitor = monitorPageErrors(exported);
      await exported.goto(pathToFileURL(filename).href);
      await ready(exported);
      if (review) {
        const before = await context.newPage();
        try {
          await before.goto(pathToFileURL(path.join(review, 'before', `rich-${theme}-${width === 768 ? 1081 : width}.html`)).href);
          await ready(before);
          await before.locator('.mermaid-container').tap();
          await expect(before.locator('.mermaid-toolbar')).toHaveCSS('pointer-events', 'none');
        } finally { await before.close(); }
      }
      await exerciseControls(exported, testInfo, true);
      monitor.assertEmpty(expect);
    } finally { await context.close(); }
  });
}

for (const theme of ['light', 'dark']) for (const touch of [false, true]) {
  test(`downloaded overflow controls preserve ${touch ? 'touch' : 'keyboard'} scrolling in ${theme}`, async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({ baseURL, hasTouch: touch, isMobile: touch, viewport: { width: 1081, height: 900 },
      storageState: { cookies: [], origins: [{ origin: baseURL,
        localStorage: [{ name: 'marktide-whats-new-dismissed', value: 'v1.8.8' }] }] } });
    try {
      const page = await context.newPage();
      await page.goto('/index.html');
      await waitForMarkTide(page);
      await setTheme(page, theme);
      const longLine = 'a_long_code_line_'.repeat(90);
      await renderMarkdown(page, fixtures.rich + '\n```text\n' + longLine + '\n```\n\n'
        + '<table width="1600" id="wide-export-table"><tr><th>First column</th><th>Last column</th></tr>'
        + '<tr><td>Keep the original width</td><td>Scroll to this column</td></tr></table>');
      const download = page.waitForEvent('download');
      await page.evaluate(() => window.MarkTideImportExport.exportAsHTML());
      const filename = testInfo.outputPath('overflow.html');
      await (await download).saveAs(filename);
      await installStandaloneCdnMirror(context);
      const exported = await context.newPage();
      const monitor = monitorPageErrors(exported);
      for (const width of [390, 768, 1081, 1920]) {
        await exported.setViewportSize({ width, height: 900 });
        await exported.goto(pathToFileURL(filename).href);
        await ready(exported);
        const block = exported.locator('.enhanced-code-block').last();
        const wrap = block.locator('.wrap-code-btn');
        await expect(wrap).toHaveClass(/wrap-code-btn--show/);
        if (touch) await wrap.tap();
        else { await wrap.focus(); await exported.keyboard.press('Enter'); }
        await expect(wrap).toHaveAttribute('aria-pressed', 'true');
        await expect(block.locator('code')).toHaveText(longLine);
        if (touch) await wrap.tap();
        else await exported.keyboard.press('Space');
        await expect(wrap).toHaveAttribute('aria-pressed', 'false');
        const scroll = exported.locator('.marktide-table-scroll').filter({ has: exported.locator('#wide-export-table') });
        await scroll.scrollIntoViewIfNeeded();
        await expect(scroll).toHaveAttribute('data-marktide-scroll-state', 'start');
        if (touch) {
          const box = await scroll.boundingBox(), session = await context.newCDPSession(exported);
          const start = { x: box.x + Math.min(box.width - 90, 220), y: box.y + 20 };
          expect(await exported.evaluate(point => Boolean(document.elementFromPoint(point.x, point.y)
            ?.closest('.marktide-table-scroll')), start)).toBe(true);
          await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
          await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: start.x - 70, y: start.y }] });
          await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + 25, y: start.y }] });
          await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          await session.detach();
        } else {
          await scroll.focus();
          await exported.keyboard.press('ArrowRight');
        }
        await expect.poll(() => scroll.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
        await expect(scroll).not.toHaveAttribute('data-marktide-scroll-state', 'start');
        await scroll.evaluate(element => { element.scrollLeft = 0; });
        expect(await exported.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      }
      monitor.assertEmpty(expect);
    } finally { await context.close(); }
  });
}
