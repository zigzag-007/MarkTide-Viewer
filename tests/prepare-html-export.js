const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const { parse } = require('acorn');
const { minify } = require('terser');
const { transform, Features } = require('lightningcss');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'assets/generated/html-export.json');
const javascriptOptions = {
  ecma: 2020,
  module: false,
  toplevel: false,
  compress: false,
  mangle: { toplevel: false, properties: false },
  keep_fnames: true,
  keep_classnames: true,
  format: { comments: 'some', inline_script: true, ascii_only: true },
};
const cssOptions = {
  filename: 'html-export.css',
  minify: true,
  errorRecovery: false,
  // Syntax floors match optional chaining already used by the shared scripts.
  targets: { chrome: 80 << 16, edge: 80 << 16, firefox: 74 << 16,
    safari: (13 << 16) | (1 << 8), ios_saf: (13 << 16) | (4 << 8) },
  // Keep authored features and prefixes. Retain older media query syntax.
  exclude: Object.values(Features).reduce((flags, value) => flags | value, 0)
    & ~(Features.HexAlphaColors | Features.MediaRangeSyntax | Features.MediaIntervalSyntax),
  include: Features.HexAlphaColors | Features.MediaRangeSyntax | Features.MediaIntervalSyntax,
};
const factories = [
  ['mermaid-shared', 'createMermaidShared', 'MarkTideCreateMermaidShared'],
  ['code-wrap-handler', 'createMarkTideCodeWrapController', 'MarkTideCreateCodeWrapController'],
  ['table-scroll-handler', 'createMarkTideTableScrollController', 'MarkTideCreateTableScrollController'],
  ['back-to-top', 'createMarkTideBackToTopController', 'MarkTideCreateBackToTopController'],
  ['document-outline', 'createMarkTideOutlineController', 'MarkTideCreateOutlineController'],
  ['image-fallback', 'createImageFallback', 'MarkTideCreateImageFallback'],
  ['image-viewer', 'createImageViewer', 'MarkTideCreateImageViewer'],
];
const stylesheets = ['assets/css/markdown-content.css', 'assets/css/mermaid-toolbar.css',
  'assets/css/reading-controls.css', 'assets/css/document-outline.css',
  'assets/vendor/photoswipe/photoswipe.css', 'assets/css/image-viewer.css'];

function readableAssets() {
  const inputs = {};
  function read(filename) {
    const source = fs.readFileSync(path.join(root, filename), 'utf8').replace(/\r\n/g, '\n');
    inputs[filename] = createHash('sha256').update(source).digest('hex');
    return source;
  }
  const document = { styleSheets: stylesheets.map(filename => ({
    ownerNode: { getAttribute: () => filename }, cssRules: [{ cssText: read(filename) }],
  })) };
  const window = { document };
  const context = vm.createContext({ window, document, console });
  const run = source => vm.runInContext(source, context, { timeout: 5000 });
  // Extract declarations with a parser, without running preview initialization.
  function declaration(filename, name, type) {
    const source = read(filename);
    const program = parse(source, { ecmaVersion: 'latest' });
    const declarations = [...program.body];
    for (const node of program.body) {
      if (node.type === 'ExpressionStatement' && node.expression.type === 'CallExpression'
        && node.expression.callee.type === 'FunctionExpression') {
        declarations.push(...node.expression.callee.body.body);
      }
    }
    const node = declarations.find(item => item.type === type && item.id?.name === name);
    if (!node) throw new Error(`Missing shared export declaration ${name} in ${filename}`);
    return source.slice(node.start, node.end);
  }
  for (const [file, name, property] of factories) {
    run(declaration(`assets/js/${file}.js`, name, 'FunctionDeclaration') + `\nwindow.${property} = ${name};`);
  }
  for (const [file, name] of [['mermaid-toolbar', 'MermaidToolbar'], ['code-copy-handler', 'CodeCopyHandler']]) {
    run(declaration(`assets/js/${file}.js`, name, 'ClassDeclaration'));
  }
  for (const file of ['mathjax-config', 'markdown-styles', 'image-viewer-assets', 'import-export']) {
    run(read(`assets/js/${file}.js`));
  }
  const assets = run('marktideReadableHTMLAssets()');
  const license = read('assets/vendor/licenses/photoswipe-5.4.4.LICENSE');
  const vendor = read('assets/vendor/photoswipe/photoswipe.umd.min.js');
  assets.styles = `/*! PhotoSwipe main CSS | photoswipe.com\n${license} */\n${assets.styles}`;
  assets.scripts.imageViewer = `/*! ${license} */\n${vendor}\n${window.MarkTideImageViewerAssets.getAdapterScript()}`;
  for (const filename of ['tests/package.json', 'tests/package-lock.json', 'tests/prepare-html-export.js']) read(filename);
  return { ...assets, inputs };
}

async function prepareAssets(tools = {}) {
  const assets = readableAssets();
  const scripts = {};
  for (const [name, source] of Object.entries(assets.scripts)) {
    new vm.Script(source, { filename: name + '.js' });
    try {
      const result = await (tools.javascript || minify)(source, javascriptOptions);
      if (!result.code) throw new Error('Empty minifier output');
      new vm.Script(result.code, { filename: name + '.min.js' });
      if (/<\/script/i.test(result.code)) throw new Error('Unsafe inline closing script tag');
      scripts[name] = result.code;
    } catch (error) {
      throw new Error(`HTML export JavaScript preparation failed for ${name}: ${error.message}`, { cause: error });
    }
  }
  let styles;
  try {
    const result = (tools.css || transform)({ ...cssOptions, code: Buffer.from(assets.styles) });
    styles = Buffer.from(result.code).toString();
    if (!styles || /<\/style/i.test(styles)) throw new Error('Empty or unsafe CSS output');
    if (result.warnings?.length) throw new Error(result.warnings.map(warning => warning.message).join('; '));
  } catch (error) {
    throw new Error(`HTML export CSS preparation failed: ${error.message}`, { cause: error });
  }
  return { schema: 1, tools: { terser: require('terser/package.json').version,
    lightningcss: JSON.parse(fs.readFileSync(path.join(path.dirname(require.resolve('lightningcss')), '../package.json'), 'utf8')).version },
  inputs: assets.inputs, styles, scripts };
}

async function main() {
  // A failed build leaves the last valid bundle untouched.
  const serialized = JSON.stringify(await prepareAssets(), null, 2) + '\n';
  if (process.argv.includes('--check')) {
    if (!fs.existsSync(output) || fs.readFileSync(output, 'utf8') !== serialized) {
      throw new Error('Prepared HTML export assets are stale. Run npm run prepare:exports in tests.');
    }
    console.log('Prepared HTML export assets match their readable sources.');
  } else {
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, serialized);
    console.log(`Prepared ${Buffer.byteLength(serialized)} bytes in assets/generated/html-export.json`);
  }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { prepareAssets, readableAssets, javascriptOptions, cssOptions };
