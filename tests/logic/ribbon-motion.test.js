const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const acorn = require('acorn');

const source = fs.readFileSync(path.join(__dirname, '../../assets/js/formatting-ribbon.js'), 'utf8');
const tree = acorn.parse(source, { ecmaVersion: 'latest' });
const body = tree.body[0].expression.callee.body.body;
const declaration = body.find(node => node.type === 'FunctionDeclaration' && node.id.name === 'setCollapsed');

function setup(reduced = false) {
  const classes = new Set();
  const animations = [];
  let height = 94;
  let layouts = 0;
  const clipReads = [];
  const ribbon = { hidden: false, attributes: {},
    setAttribute(key, value) { this.attributes[key] = value; },
    getBoundingClientRect: () => ({ height: 94 }), querySelector: () => ({}) };
  const toggle = { attributes: {}, dataset: {},
    setAttribute(key, value) { this.attributes[key] = value; }, querySelector: () => ({}) };
  const host = { getBoundingClientRect: () => ({ height }),
    classList: { toggle(key, on) { if (on) classes.add(key); else classes.delete(key); },
      remove: key => classes.delete(key) },
    animate(frames, options) {
      const animation = { frames, options, cancelled: false,
        cancel() { this.cancelled = true; },
        finished: { then(done) { animation.complete = done; } } };
      animations.push(animation);
      return animation;
    } };
  const context = vm.createContext({ host, ribbon, toggle, fold: null, foldRevision: 0, collapsed: false,
    closeMenu() {}, hideTip() {}, fitGutter() {},
    win: { matchMedia: () => ({ matches: reduced }), getComputedStyle(element) {
      clipReads.push({ ribbon: element === ribbon, moving: classes.has('ribbon-folding'), collapsed: classes.has('ribbon-collapsed') });
      return { clipPath: 'inset(0)' };
    },
      MarkTideMonaco: { refreshLayout() { layouts++; } } } });
  const setCollapsed = vm.runInContext(`(${source.slice(declaration.start, declaration.end)})`, context);
  return { setCollapsed, host, ribbon, toggle, classes, animations, clipReads,
    height: value => { height = value; }, layouts: () => layouts };
}

test('pointer folding keeps a visible 420ms motion and removes hidden commands from focus', () => {
  const app = setup();
  app.setCollapsed(true, true);
  assert.deepEqual(app.clipReads, [
    { ribbon: true, moving: true, collapsed: false },
    { ribbon: false, moving: true, collapsed: false }
  ]);
  assert.equal(app.animations[0].options.duration, 420);
  assert.equal(app.animations[0].options.easing, 'cubic-bezier(0.32, 0.72, 0, 1)');
  assert.equal(app.ribbon.inert, true);
  assert.equal(app.ribbon.hidden, false);
  assert.equal(app.toggle.attributes['aria-expanded'], 'false');
  app.animations[0].complete();
  assert.equal(app.ribbon.hidden, true);
  assert.equal(app.classes.has('ribbon-folding'), false);
  assert.equal(app.layouts(), 1);
});

test('reversing a fold starts at the measured height and ignores stale completion', () => {
  const app = setup();
  app.setCollapsed(true, true);
  const first = app.animations[0];
  app.height(32);
  app.setCollapsed(false, true);
  assert.equal(first.cancelled, true);
  assert.equal(app.animations[1].frames[0].height, '32px');
  assert.equal(app.animations[1].frames[1].height, '94px');
  assert.equal(app.animations[1].options.easing, 'cubic-bezier(0.32, 0.72, 0, 1)');
  first.complete();
  assert.equal(app.classes.has('ribbon-folding'), true);
  assert.equal(app.layouts(), 0);
  app.animations[1].complete();
  assert.equal(app.ribbon.hidden, false);
  assert.equal(app.ribbon.inert, false);
  assert.equal(app.classes.has('ribbon-folding'), false);
});

test('keyboard and reduced motion folding settle without an animation', () => {
  for (const [reduced, animate] of [[false, false], [true, true]]) {
    const app = setup(reduced);
    app.setCollapsed(true, animate);
    assert.equal(app.animations.length, 0);
    assert.equal(app.ribbon.hidden, true);
    assert.equal(app.classes.has('ribbon-folding'), false);
    app.setCollapsed(false, animate);
    assert.equal(app.ribbon.hidden, false);
    assert.equal(app.ribbon.inert, false);
    assert.equal(app.toggle.attributes['aria-expanded'], 'true');
  }
});

test('a toolbar size change updates navigation before its observer returns', () => {
  function observerCallback(node) {
    if (!node || typeof node !== 'object') return null;
    if (node.type === 'NewExpression' && node.callee.property?.name === 'ResizeObserver') return node.arguments[0];
    for (const value of Object.values(node)) {
      for (const child of Array.isArray(value) ? value : [value]) {
        const result = observerCallback(child);
        if (result) return result;
      }
    }
    return null;
  }
  const callback = observerCallback(tree);
  const events = [];
  const ribbon = { hidden: false, clientWidth: 1280,
    style: { setProperty(name, value) { events.push([name, value]); } } };
  const context = vm.createContext({ ribbon, win: { MarkTideOutline: { layout() { events.push('layout'); } } } });
  const resize = vm.runInContext(`(${source.slice(callback.start, callback.end)})`, context);
  resize();
  assert.deepEqual(events, [['--ribbon-width', '1280px'], 'layout']);
  ribbon.hidden = true;
  events.length = 0;
  resize();
  assert.deepEqual(events, ['layout']);
});
