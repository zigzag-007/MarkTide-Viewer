const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { minify } = require('terser');
const { transform } = require('lightningcss');
const { prepareAssets, readableAssets, javascriptOptions, cssOptions } = require('../prepare-html-export');

const filename = path.resolve(__dirname, '../../assets/generated/html-export.json');

test('prepared assets reproduce every serialized controller and shared stylesheet', async () => {
  const first = await prepareAssets();
  const second = await prepareAssets();
  assert.deepEqual(first, second);
  assert.equal(fs.readFileSync(filename, 'utf8'), JSON.stringify(first, null, 2) + '\n');
  const original = readableAssets();
  assert.deepEqual(Object.keys(first.scripts).sort(), Object.keys(original.scripts).sort());
  for (const [name, source] of Object.entries(first.scripts)) {
    assert.ok(source.length < original.scripts[name].length, `${name} must actually shrink`);
    assert.doesNotThrow(() => new vm.Script(source));
    assert.doesNotMatch(source, /<\/script/i);
  }
  assert.ok(first.styles.length < original.styles.length);
  assert.match(first.styles, /html:is\(\.preview-page-scrollbar,\.marktide-html-export\)/);
  assert.match(first.styles, /scrollbar-width:thin/);
  assert.match(first.scripts.imageViewer, /Copyright.*Dmitry Semenov/);
  assert.match(first.styles, /PhotoSwipe main CSS/);
  for (const name of ['MarkTideCreateMermaidShared', 'MarkTideMermaidShared', 'MarkTideMermaidRenderPromise',
    'MarkTideMermaidToolbar', 'MarkTideMathJax', 'MarkTideCodeWrap', 'MarkTideTableScroll',
    'MarkTideBackToTop', 'MarkTideOutline', 'MarkTideImageViewer', 'MarkTideImageFallback']) {
    assert.ok(Object.values(first.scripts).some(source => source.includes(name)), name);
  }
});

test('JavaScript keeps inline literals and license notices without unsafe optimizations', async () => {
  const values = ['</script>', '<!--', 'Unicode 🐒 සිංහල', 'quotes " and \\ backslashes', '  two  spaces\n    four'];
  const source = '/*! Required notice */\nwindow.example = ' + JSON.stringify(values) + ';\n'
    + 'function publicName(first, second) { return [first, second]; }\nwindow.call = publicName;';
  const result = await minify(source, javascriptOptions);
  const context = vm.createContext({ window: {} });
  vm.runInContext(result.code, context);
  assert.equal(JSON.stringify(context.window.example), JSON.stringify(values));
  assert.equal(context.window.call.name, 'publicName');
  assert.equal(JSON.stringify(context.window.call('a', 'b')), '["a","b"]');
  assert.match(result.code, /Required notice/);
  assert.doesNotMatch(result.code, /<\/script/i);
  assert.equal(javascriptOptions.compress, false);
  assert.equal(javascriptOptions.mangle.properties, false);
  assert.equal(javascriptOptions.toplevel, false);
});

test('CSS minification retains string whitespace, variables, prefixes and print rules', () => {
  const source = '/*! Required CSS notice */\n:root { --example: "two  spaces /* literal */"; }\n'
    + '.example::before { content: "a  b > c ; /* not a comment */"; -webkit-user-select: none; user-select: none; }\n'
    + '@media print { .example { display: none !important; } }\n'
    + '@media (max-width: 600px) { .example { color: var(--color); } }';
  const result = transform({ ...cssOptions, code: Buffer.from(source) }).code.toString();
  assert.match(result, /two  spaces \/\* literal \*\//);
  assert.match(result, /a  b > c ; \/\* not a comment \*\//);
  assert.match(result, /-webkit-user-select:none/);
  assert.match(result, /@media print/);
  assert.match(result, /max-width:600px/);
  assert.doesNotMatch(result, /width<=600px/);
  assert.match(result, /var\(--color\)/);
  assert.match(result, /Required CSS notice/);
});

test('minifier failures report the asset and leave the last valid bundle unchanged', async () => {
  const previous = fs.readFileSync(filename, 'utf8');
  await assert.rejects(prepareAssets({ javascript: async () => { throw new Error('Simulated Terser failure'); } }),
    /JavaScript preparation failed for imageFallback: Simulated Terser failure/);
  await assert.rejects(prepareAssets({ css: () => { throw new Error('Simulated Lightning CSS failure'); } }),
    /CSS preparation failed: Simulated Lightning CSS failure/);
  assert.equal(fs.readFileSync(filename, 'utf8'), previous);
});
