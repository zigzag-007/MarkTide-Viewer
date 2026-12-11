const { test, expect } = require('playwright/test');
const { setTheme, waitForMarkTide } = require('../helpers/marktide-page');

for (const theme of ['light', 'dark']) {
  for (const width of [280, 390, 768, 810, 1080, 1200]) {
    test(`Preview header has separate touch controls at ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 844 });
      await page.goto('/index.html');
      await waitForMarkTide(page);
      await setTheme(page, theme);
      await page.locator('#show-code-button').click();
      const hide = page.getByRole('button', { name: 'Hide header', exact: true });
      await expect(hide).toBeVisible();
      await page.setViewportSize({ width, height: 844 });
      await expect(page.locator('#dropzone')).toBeHidden();
      const spacing = await page.evaluate(() => {
        const hide = document.querySelector('.preview-header-hide').getBoundingClientRect();
        const menu = document.querySelector('#mobile-menu-toggle').getBoundingClientRect();
        return { width: hide.width, height: hide.height, gap: hide.left - menu.right,
          menuWidth: menu.width, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      });
      expect(spacing).toEqual({ width: 40, height: 44, gap: 8, menuWidth: 36, overflow: 0 });
      await hide.click();
      const show = page.getByRole('button', { name: 'Show header', exact: true });
      await expect(show).toBeVisible();
      await expect(page.locator('.preview-header-space')).toHaveCSS('height', '0px');
      await expect(show).toHaveCSS('pointer-events', 'auto');
      const handle = await show.evaluate(button => {
        const box = button.getBoundingClientRect();
        return { width: box.width, height: box.height, clearance: document.documentElement.clientWidth - box.right,
          reachable: document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('button') === button };
      });
      expect(handle).toEqual({ width: 40, height: 44, clearance: 8, reachable: true });
      await show.press('Enter');
      await expect(hide).toBeFocused();
      await expect(hide).toBeVisible();
      await page.getByRole('button', { name: 'Toggle menu', exact: true }).click();
      const importButton = page.locator('#mobile-import-button');
      await expect(importButton).toBeVisible();
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'), importButton.click()
      ]);
      expect(chooser.isMultiple()).toBe(false);
    });
  }
}
