const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function prepare(nodes) {
  const blocks = [];
  const paragraph = { childNodes: nodes,
    cloneNode() {
      return { id: 'images', childNodes: [], removeAttribute() { delete this.id; },
        appendChild(node) { this.childNodes.push(node); } };
    },
    replaceWith(fragment) { blocks.push(...fragment.childNodes); } };
  const window = {};
  const document = { createDocumentFragment: () => ({ childNodes: [],
    appendChild(node) { this.childNodes.push(node); } }) };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../assets/js/markdown-renderer.js'), 'utf8'),
    { window, document });
  window.MarkTideRenderer.prepareImageParagraphs({ querySelectorAll: () => [paragraph] });
  return blocks;
}

const img = () => ({ nodeName: 'IMG', nodeType: 1 });
const text = value => ({ nodeName: '#text', nodeType: 3, textContent: value });

test('image lines become separate blocks with original image nodes and one id', () => {
  for (const separator of [{ nodeName: 'BR', nodeType: 1 }, text('\n')]) {
    const first = img(), second = img();
    const result = prepare([first, separator, second]);
    assert.equal(result.length, 2);
    assert.equal(result[0].childNodes[0], first);
    assert.equal(result[1].childNodes[0], second);
    assert.equal(result[0].id, 'images');
    assert.equal(result[1].id, undefined);
  }
});

test('same line images and images mixed with prose or links keep their layout', () => {
  for (const nodes of [[img(), text(' '), img()], [img(), text('\nprose\n'), img()],
    [img(), { nodeName: 'A', nodeType: 1 }, img()], [img()]]) {
    assert.equal(prepare(nodes).length, 0);
  }
});
