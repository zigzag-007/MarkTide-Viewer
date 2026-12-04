const { test, expect } = require('playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { renderMarkdown, setTheme, waitForMarkTide } = require('../helpers/marktide-page');
const { captureHtmlExport, capturePdfPreparation } = require('../helpers/export-capture');
const { installStandaloneCdnMirror } = require('../helpers/standalone-cdn-mirror');

const review = process.env.MARKTIDE_IMAGE_FALLBACK_REVIEW_DIR;
const longPath = `missing/${'a-long-folder/'.repeat(18)}artwork.png`;
const source = `# Image loading\n\nBefore the images.\n\n`
  + '<img src="missing/cover.png?private=secret#detail" alt="Cover artwork">\n\n'
  + '<img src="https://user:password@images.invalid/remote.png?token=secret#detail" alt="Remote illustration">\n\n'
  + '<img src="missing/empty.png" alt="">\n\n'
  + `<img src="${longPath}">\n\n`
  + '<figure><img src="missing/authored.png" alt="Authored illustration"><figcaption>Keep this authored caption.</figcaption></figure>\n\n'
  + '<p>Inline before <img src="missing/&lt;script&gt;unsafe.png?secret=1" alt="&lt;svg onload=alert(1)&gt;"> inline after.</p>\n\n'
  + '<img id="successful" src="/assets/img/icon1.jpg" alt="Successful artwork" width="120" height="120">\n\n'
  + 'After the images.';

async function setup(page, context) {
  await installStandaloneCdnMirror(context);
  await page.goto('/index.html');
  await waitForMarkTide(page);
  const closeDropzone = page.locator('#close-dropzone');
  if (await closeDropzone.isVisible()) await closeDropzone.click();
  await renderMarkdown(page, source);
}

async function check(page) {
  const panels = page.locator('.marktide-image-error');
  await expect(panels).toHaveCount(6);
  await expect(panels.locator('strong')).toHaveText(Array(6).fill('Image unavailable'));
  await expect(panels.nth(0)).toContainText('Cover artwork');
  await expect(panels.nth(0)).toContainText('Could not load missing/cover.png.');
  await expect(panels.nth(0)).toContainText('Check the image path or whether the file is accessible.');
  await expect(panels.nth(1)).toContainText('Could not load https://images.invalid/remote.png.');
  await expect(panels.nth(1)).toContainText('Check the link or your connection.');
  expect(await panels.nth(2).locator(':scope > span:last-child > span').count()).toBe(2);
  await expect(panels.nth(2)).not.toContainText('Cover artwork');
  await expect(panels.nth(3)).toContainText(`Could not load ${longPath}.`);
  await expect(panels.nth(5)).toContainText('<svg onload=alert(1)>');
  await expect(panels.nth(5)).toContainText('Could not load missing/<script>unsafe.png.');
  expect((await panels.allTextContents()).join(' ')).not.toMatch(/password|user:|secret|token=|#detail/);
  expect(await panels.locator('script, svg, [onload], [onerror]').count()).toBe(0);
  await expect(page.getByText('Keep this authored caption.', { exact: true })).toBeVisible();
  await expect(page.getByText('After the images.', { exact: true })).toBeVisible();
  await expect(page.locator('figcaption[data-marktide-generated-caption]').filter({ hasText: 'Cover artwork' })).toBeHidden();
  await expect(page.locator('figcaption[data-marktide-generated-caption]').filter({ hasText: 'Successful artwork' })).toBeVisible();
  await expect(page.locator('#successful')).toBeVisible();
  await expect(page.locator('#successful')).toHaveJSProperty('naturalWidth', 960);
  expect(await page.locator('img.marktide-image-failed').evaluateAll(images => images.every(image =>
    getComputedStyle(image).display === 'none' && !image.classList.contains('marktide-viewable-image')))).toBe(true);
  const overflow = await panels.evaluateAll(elements => elements.some(element => element.scrollWidth > element.clientWidth + 1));
  expect(overflow).toBe(false);
}

async function shot(page, name) {
  if (!review) return;
  fs.mkdirSync(review, { recursive: true });
  await page.screenshot({ path: path.join(review, `${name}.png`), fullPage: true });
}

for (const theme of ['light', 'dark']) for (const width of [1440, 768, 390]) {
  test(`Preview and fresh HTML image fallbacks at ${width}px in ${theme}`, async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width, height: 950 });
    await setup(page, context);
    await setTheme(page, theme);
    await page.evaluate(() => window.MarkTideViewManager.setView('preview-only'));
    await check(page);
    const size = await page.locator('#successful').boundingBox();
    expect(size.width).toBe(120); expect(size.height).toBe(120);
    await shot(page, `preview-${theme}-${width}`);
    const html = await captureHtmlExport(page);
    const exported = await context.newPage();
    await exported.setViewportSize({ width, height: 950 });
    await exported.setContent(html.replace('<head>', `<head><base href="${baseURL}/">`));
    await check(exported);
    await shot(exported, `html-${theme}-${width}`);
    await exported.locator('.marktide-image-error').first().click();
    await expect(exported.locator('.pswp')).toHaveCount(0);
    const exportedSize = await exported.locator('#successful').boundingBox();
    expect(exportedSize.width).toBe(size.width); expect(exportedSize.height).toBe(size.height);
    await exported.close();
  });
}

test('failure recovery, source updates, rerenders and repeated initialization', async ({ page, context, baseURL }) => {
  await setup(page, context);
  const html = await captureHtmlExport(page);
  const exported = await context.newPage();
  await exported.setContent(html.replace('<head>', `<head><base href="${baseURL}/">`));
  for (const surface of [page, exported]) {
    await check(surface);
    await surface.locator('img').first().evaluate(image => { image.src = '/assets/img/icon1.jpg'; });
    await expect(surface.locator('.marktide-image-error')).toHaveCount(5);
    await expect(surface.locator('img').first()).toBeVisible();
    await expect(surface.locator('img').first()).toHaveClass(/marktide-viewable-image/);
    await expect(surface.locator('[data-marktide-generated-caption]').first()).toBeVisible();
    await surface.locator('img').first().evaluate(image => { image.src = '/missing/again.png'; });
    await expect(surface.locator('.marktide-image-error')).toHaveCount(6);
    await expect(surface.locator('.marktide-image-error').first()).toContainText('Could not load /missing/again.png.');
    await surface.evaluate(() => { window.MarkTideImageFallback.init(); window.MarkTideImageFallback.refresh(); });
    await expect(surface.locator('.marktide-image-error')).toHaveCount(6);
    await surface.evaluate(() => window.MarkTideImageFallback.destroy());
    await expect(surface.locator('.marktide-image-error')).toHaveCount(0);
    await surface.evaluate(() => window.MarkTideImageFallback.init());
    await expect(surface.locator('.marktide-image-error')).toHaveCount(6);
  }
  for (let count = 0; count < 3; count++) { await renderMarkdown(page, source); await check(page); }
  await renderMarkdown(page, '# Clean\n\nNo images here.');
  await expect(page.locator('.marktide-image-error')).toHaveCount(0);
  await exported.close();
});

test('PDF includes safe readable fallbacks and successful images', async ({ page, context, baseURL }, testInfo) => {
  await setup(page, context);
  const prepared = await capturePdfPreparation(page, 'Image fallback', { includeDocumentHtml: true });
  expect(prepared.unsafeArticleMarkupCount).toBe(0);
  const printed = await context.newPage();
  await printed.emulateMedia({ media: 'print' });
  await printed.setContent(prepared.documentHtml.replace('<head>', `<head><base href="${baseURL}/">`));
  await check(printed);
  const pdf = await printed.pdf({ preferCSSPageSize: true, printBackground: true });
  const result = spawnSync('pdftotext', ['-', '-'], { input: pdf });
  expect(result.status).toBe(0);
  const text = result.stdout.toString();
  expect(text.match(/Image unavailable/g)).toHaveLength(6);
  expect(text).toContain('Keep this authored caption.');
  expect(text).toContain('Successful artwork');
  expect(text).not.toMatch(/password|token=|secret|#detail/);
  expect(text.match(/Cover artwork/g)).toHaveLength(1);
  if (review) {
    fs.mkdirSync(review, { recursive: true });
    fs.writeFileSync(path.join(review, 'image-fallback.pdf'), pdf);
    // Rasterize the same bytes for visual review.
    fs.writeFileSync(testInfo.outputPath('fallback.pdf'), pdf);
    const rendered = spawnSync('pdftoppm', ['-png', testInfo.outputPath('fallback.pdf'), path.join(review, 'pdf-page')]);
    expect(rendered.status, rendered.stderr?.toString()).toBe(0);
  }
  await printed.close();
});

test('cached failure markup recovers when its image loads before initialization', async ({ page, context }) => {
  await setup(page, context);
  await check(page);
  await page.evaluate(async () => {
    const copy = document.createElement('article');
    copy.id = 'cached-document';
    copy.className = 'markdown-body';
    copy.innerHTML = document.querySelector('#markdown-preview figure').outerHTML;
    const image = copy.querySelector('img');
    image.src = '/assets/img/icon1.jpg';
    document.body.appendChild(copy);
    await image.decode();
    const controller = window.MarkTideCreateImageFallback(window, {rootSelector: '#cached-document'});
    controller.init();
  });
  await expect(page.locator('#cached-document img')).toBeVisible();
  await expect(page.locator('#cached-document figcaption')).toBeVisible();
  await expect(page.locator('#cached-document .marktide-image-error')).toHaveCount(0);
});
