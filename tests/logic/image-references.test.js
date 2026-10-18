const { test } = require('node:test');
const assert = require('node:assert/strict');
const editing = require('../../assets/js/markdown-editing');
const marked = require('../../assets/vendor/marked/marked.min');
editing.install(marked);
const data = 'data:image/png;base64,aGVsbG8=';
const nextData = 'data:image/png;base64,d29ybGQ=';
const selection = (anchor, head = anchor) => ({ anchor, head });
function insert(source, from, to = from, label = 'Robot', url = data, filename) {
  const selections = [selection(from, to)];
  return editing.link(source, selections, editing.linkTarget(source, selections, marked, true), label, url, true, { marked, filename });
}

test('references keep the writing entry short and the complete data on one source line', () => {
  const plan = insert('', 0);
  const source = editing.apply('', plan);
  assert.equal(source, `![Robot][image-1]\n\n\n\n[image-1]:\n<${data}>\n`);
  assert.deepEqual(plan.selections, [selection('![Robot][image-1]\n\n'.length)]);
  assert.equal(marked.lexer(source).links['image-1'].href, data);
  assert.match(marked.parse(source), /<img src="data:image\/png;base64,aGVsbG8=" alt="Robot">/);
  const image = editing.embeddedImages(source, marked)[0];
  assert.equal(image.startLine, 1);
  assert.equal(image.endLine, 1);
  assert.deepEqual([image.reference.startLine, image.reference.endLine], [5, 6]);
});

test('file names identify references without becoming alt text and IDs avoid collisions', () => {
  const first = editing.apply('', insert('', 0, 0, '', data, 'Robot photo.png'));
  assert.ok(first.startsWith('![][image-robot-photo-png]'));
  const point = first.indexOf('\n') + 2;
  const plan = insert(first, point, point, 'Next', data, 'Robot photo.png');
  const result = editing.apply(first, plan);
  assert.ok(result.includes('![Next][image-robot-photo-png-2]'));
  assert.equal(editing.imageReferences(result, marked).length, 2);
  const reserved = '[IMAGE-1]: https://example.com\n\n';
  assert.ok(editing.apply(reserved, insert(reserved, reserved.length, reserved.length, 'New')).includes('[image-2]:'));
});

test('dialog targets resolve from the image or its definition and edit in one plan', () => {
  const original = editing.apply('', insert('', 0));
  const image = editing.imageReferences(original, marked)[0];
  for (const at of [2, image.reference.from + 2, original.indexOf(data) + 5]) {
    const target = editing.linkTarget(original, [selection(at)], marked, true);
    assert.equal(target.url, data);
    const plan = editing.link(original, [selection(at)], target, 'New robot', nextData, true, { marked });
    const result = editing.apply(original, plan);
    assert.ok(result.startsWith('![New robot][image-1]'));
    assert.equal(editing.imageReferences(result, marked)[0].url, nextData);
    assert.equal((result.match(/\[image-1\]:/g) || []).length, 1);
    assert.equal(result.includes(data), false);
  }
});

test('shared reference changes leave other images and links on their original destination', () => {
  for (const other of ['![Second][image-1]', '[Download][image-1]', '- ![Nested][image-1]']) {
    const original = `![First][image-1]\n\n${other}\n\n[image-1]:\n<${data}>\n`;
    const result = editing.apply(original, insert(original, 3, 3, 'Changed', nextData));
    assert.ok(result.startsWith('![Changed][image-2]'));
    assert.ok(result.includes(other));
    assert.equal(marked.lexer(result).links['image-1'].href, data);
    assert.equal(marked.lexer(result).links['image-2'].href, nextData);
    const labelOnly = editing.apply(original, insert(original, 3, 3, 'Label only', data));
    assert.ok(labelOnly.startsWith('![Label only][image-1]'));
    assert.equal(labelOnly.includes('[image-2]'), false);
  }
});

test('definitions before prose retain exact source offsets and optional titles', () => {
  const original = `[image-1]:\n<${data}> "Figure title"\n\n![Robot][image-1]\n\nAfter`;
  const at = original.indexOf('![Robot]') + 3;
  const result = editing.apply(original, insert(original, at, at, 'Changed', nextData));
  assert.ok(result.includes('"Figure title"'));
  assert.equal(editing.imageReferences(result, marked)[0].url, nextData);
  for (const block of editing.blocks(original, marked)) assert.equal(original.slice(block.from, block.to), block.token.raw);
  assert.equal(editing.blocks(original, marked).at(-1).from, original.indexOf('After'));
});

test('existing source stays unchanged until an explicit edit and inline data remains inline', () => {
  const legacy = `![Robot](<${data}>)`;
  assert.equal(editing.embeddedImages(legacy, marked)[0].url, data);
  assert.equal(legacy, `![Robot](<${data}>)`);
  const converted = editing.apply(legacy, insert(legacy, 3));
  assert.ok(converted.startsWith('![Robot][image-1]'));
  assert.equal(marked.lexer(converted).links['image-1'].href, data);
  const inline = `Before ${legacy} after`;
  const result = editing.apply(inline, insert(inline, 10, 10, 'New'));
  assert.equal(result, `Before ![New](<${data}>) after`);
  for (const wrapped of ['```md\n' + converted + '```', '> ' + converted.replace(/\n/g, '\n> '), '- ' + legacy]) {
    assert.equal(editing.embeddedImages(wrapped, marked).length, 0);
  }
});

test('unfinished document endings reject insertion before any bytes change', () => {
  for (const ending of ['```md\nunfinished', '<!-- unfinished']) {
    const original = 'Robot\n\n' + ending;
    assert.throws(() => insert(original, 0, 5), /unfinished code block or comment/);
    assert.ok(original.endsWith(ending));
  }
});

test('removing an image entry preserves its data definition and keeps it foldable', () => {
  const original = editing.apply('', insert('', 0));
  const removed = original.slice(original.indexOf('\n'));
  const images = editing.embeddedImages(removed, marked);
  assert.equal(images.length, 1);
  assert.equal(images[0].orphan, true);
  assert.equal(images[0].url, data);
  assert.equal(marked.parse(removed).includes('<img'), false);
});

test('a definition within a paragraph is not promoted to an active reference', () => {
  const original = `Some text\n[image-1]: <${data}>\n\n![Robot][image-1]`;
  assert.equal(editing.imageReferences(original, marked).length, 0);
  assert.equal(marked.lexer(original).links['image-1'], undefined);
});

test('copying a whole image reference carries its definition but ordinary source copies stay exact', () => {
  const original = editing.apply('', insert('', 0));
  const image = editing.imageReferences(original, marked)[0];
  const body = original.slice(image.from, image.to);
  const copied = editing.portableImages(original, [{ from: image.from, to: image.to }], body, marked);
  assert.equal(copied, `![Robot][image-1]\n\n[image-1]:\n<${data}>\n`);
  assert.equal(editing.portableImages(original, [{ from: 0, to: original.length }], original, marked), original);
  assert.equal(editing.portableImages(original, [{ from: 2, to: 7 }], 'Robot', marked), 'Robot');
});

test('pasting references merges matching sources and renames conflicting destinations', () => {
  const original = editing.apply('', insert('', 0));
  const point = original.indexOf('\n') + 2;
  const copied = `![Other][image-1]\n\n[Download][image-1]\n\n[image-1]:\n<${nextData}>\n`;
  const plan = editing.pasteImages(original, [selection(point)], copied, marked);
  const result = editing.apply(original, plan);
  assert.equal(marked.lexer(result).links['image-1'].href, data);
  assert.equal(marked.lexer(result).links['image-1-2'].href, nextData);
  assert.ok(result.includes('![Other][image-1-2]'));
  assert.ok(result.includes('[Download][image-1-2]'));
  const same = editing.apply(original, editing.pasteImages(original, [selection(point)], original, marked));
  assert.equal((same.match(/\[image-1\]:/g) || []).length, 1);
  assert.equal(editing.apply('', editing.pasteImages('', [selection(0)], copied, marked)), copied);
});

test('paragraph formatting preserves image definitions and later prose source offsets', () => {
  const original = `![Robot][image-1]\n\nBefore\n\n[image-1]:\n<${data}>\n\nAfter`;
  const selected = [selection(0, original.length)];
  for (const plan of [editing.lines(original, selected, 'bullet', marked), editing.alignment(original, selected, 'center', marked)]) {
    const result = editing.apply(original, plan);
    assert.ok(result.includes(`[image-1]:\n<${data}>`));
    assert.equal(marked.lexer(result).links['image-1'].href, data);
    assert.ok(marked.parse(result).includes(`src="${data}"`));
  }
  const start = original.indexOf('After');
  const plan = editing.lines(original, [selection(start, original.length)], 'heading', marked, 2);
  assert.equal(editing.apply(original, plan), original.slice(0, start) + '## After');
});
