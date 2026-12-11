const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup() {
  const buttons = [];
  function classes() {
    const values = new Set();
    return { contains: key => values.has(key), add: key => values.add(key),
      remove: key => values.delete(key), toggle(key, on) { if (on) values.add(key); else values.delete(key); } };
  }
  function element() {
    return { classList: classes(), attributes: {}, listeners: {}, style: { setProperty() {} },
      setAttribute(key, value) { this.attributes[key] = value; },
      addEventListener(key, fn) { this.listeners[key] = fn; },
      focus() { doc.activeElement = this; }, append(node) { buttons.push(node); } };
  }
  const row = element();
  const header = { ...element(), offsetHeight: 74, querySelector: () => row, after() {} };
  const doc = { readyState: 'loading', addEventListener() {}, createElement: element,
    getElementById: () => null, querySelector: () => header, body: element(), documentElement: element() };
  const moves = [];
  const win = { document: doc, scrollY: 500, scrollBy: (...args) => moves.push(args),
    addEventListener() {}, dispatchEvent() {}, Event: class {},
    MutationObserver: class { observe() {} }, ResizeObserver: class { observe() {} },
    MarkTideViewManager: { applyPreviewOnlyMinHeight() {} } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../assets/js/preview-header.js'), 'utf8'), { window: win });
  const control = win.MarkTideCreatePreviewHeader();
  return { control, doc, header, buttons, moves };
}

test('header controls follow Preview mode and reset when leaving it', () => {
  const { control, doc, header, buttons } = setup();
  assert.ok(buttons.every(button => button.hidden));
  doc.body.classList.add('preview-only-active');
  control.sync();
  assert.equal(buttons[0].hidden, false);
  assert.equal(buttons[1].hidden, true);
  assert.equal(doc.body.classList.contains('preview-header-moving'), false);
  assert.equal(doc.documentElement.classList.contains('preview-page-scrollbar'), true);
  control.setCollapsed(true);
  assert.equal(doc.body.classList.contains('preview-header-moving'), true);
  assert.equal(header.inert, true);
  assert.equal(doc.activeElement, buttons[1]);
  assert.equal(buttons[1].attributes['aria-label'], 'Show header');
  assert.equal(buttons[1].attributes['aria-expanded'], 'false');
  const viewButton = { focus() { doc.activeElement = this; } };
  doc.getElementById = () => viewButton;
  doc.body.classList.remove('preview-only-active');
  control.sync();
  assert.equal(doc.activeElement, viewButton);
  assert.equal(header.inert, false);
  assert.equal(doc.body.classList.contains('preview-header-moving'), false);
  assert.equal(doc.body.classList.contains('preview-header-collapsed'), false);
  assert.equal(doc.documentElement.classList.contains('preview-page-scrollbar'), false);
  assert.ok(buttons.every(button => button.hidden));
});

test('collapse and restore let the document move naturally and transfer focus', () => {
  const { control, doc, buttons, moves } = setup();
  doc.body.classList.add('preview-only-active');
  control.sync();
  control.setCollapsed(true);
  control.setCollapsed(false);
  assert.deepEqual(moves, []);
  assert.equal(doc.activeElement, buttons[0]);
  assert.equal(buttons[0].attributes['aria-label'], 'Hide header');
  assert.equal(buttons[0].attributes['aria-expanded'], 'true');
});

test('only pointer collapse requests a delayed handle entrance', () => {
  const { control, doc, buttons } = setup();
  doc.body.classList.add('preview-only-active');
  control.sync();
  buttons[0].listeners.click({ detail: 1 });
  assert.equal(buttons[1].classList.contains('preview-header-reveal'), true);
  buttons[1].listeners.click();
  buttons[0].listeners.click({ detail: 0 });
  assert.equal(buttons[1].classList.contains('preview-header-reveal'), false);
  assert.equal(doc.activeElement, buttons[1]);
});
