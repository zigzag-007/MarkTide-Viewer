// Native manual fold ranges leave Monaco's other folding rules in charge.
(function (win) {
  let editor = null, model = null, frame = null;
  let records = [], subscriptions = [], revision = 0;
  let imageContext = null;
  let currentImages = [];
  let pending = Promise.resolve();
  const editing = win.MarkTideMarkdownEditing;
  const collapsed = line => editor.getLineDecorations(line)?.some(decoration =>
    decoration.options.afterContentClassName === 'inline-folded');

  function sourceImages() {
    return editing.embeddedImages(model.getValue().replace(/\r\n/g, '\n'), win.marked).map(image => ({ ...image,
      entryStartLine: image.startLine, entryEndLine: image.endLine,
      startLine: image.reference?.startLine || image.startLine, endLine: image.reference?.endLine || image.endLine }));
  }

  function atLine(line) {
    return currentImages.find(image => line >= image.entryStartLine && line <= image.entryEndLine
      || line >= image.startLine && line <= image.endLine);
  }

  function updateContext() {
    const line = editor?.getPosition()?.lineNumber;
    const image = line && atLine(line);
    imageContext?.set(Boolean(image && !image.orphan));
  }

  function updateButtons() {
    if (!model || model.isDisposed()) return;
    for (const record of records) {
      const range = model.getDecorationRange(record.marker);
      if (!range) continue;
      const folded = collapsed(range.startLineNumber);
      record.toggle.textContent = folded ? 'Expand source' : 'Collapse source';
      record.toggle.setAttribute('aria-expanded', String(!folded));
      record.widgetNode.style.width = `${Math.min(420, Math.max(240, editor.getLayoutInfo().contentWidth - 16))}px`;
      record.visible = isVisible(range.startLineNumber);
      editor.layoutContentWidget(record.widget);
    }
    updateAvailability();
    updateContext();
  }

  function updateAvailability() {
    for (const record of records) {
      record.edit.disabled = record.orphan || !win.MarkTideCommands?.isAvailable('image');
      record.toggle.disabled = !win.MarkTideCommands?.isAvailable('copy');
    }
  }

  function isVisible(line) {
    return editor.getVisibleRanges().some(range => range.startLineNumber <= line && range.endLineNumber >= line);
  }

  function updateVisibility() {
    for (const record of records) {
      const range = model?.getDecorationRange(record.marker);
      const visible = Boolean(range && isVisible(range.startLineNumber));
      if (record.visible === visible) continue;
      record.visible = visible;
      editor.layoutContentWidget(record.widget);
    }
  }

  function clear() {
    revision++;
    if (frame !== null) win.cancelAnimationFrame(frame);
    frame = null;
    editor?.changeViewZones(accessor => records.forEach(record => accessor.removeZone(record.zone)));
    records.forEach(record => editor?.removeContentWidget(record.widget));
    if (model && !model.isDisposed()) model.deltaDecorations(records.map(record => record.marker), []);
    records = [];
    currentImages = [];
  }

  function imageAt(record) {
    const range = model?.getDecorationRange(record.marker);
    return range && sourceImages()
      .find(image => image.startLine === range.startLineNumber);
  }

  async function toggle(record) {
    const image = imageAt(record);
    if (!image) return;
    const currentEditor = editor, currentModel = model, version = model.getVersionId();
    const scroll = editor.getScrollTop();
    await editor.getAction(collapsed(image.startLine) ? 'editor.unfold' : 'editor.fold')
      ?.run({ levels: 1, selectionLines: [image.startLine - 1] });
    if (editor !== currentEditor || model !== currentModel || model.isDisposed() || model.getVersionId() !== version) return;
    editor.setScrollTop(scroll);
    updateButtons();
  }

  function edit(record) {
    const image = imageAt(record);
    if (!image || image.orphan) return;
    editor.setPosition({ lineNumber: image.entryStartLine, column: 3 });
    editor.focus();
    win.MarkTideCommands.execute('image');
  }

  function create(image, filename, number) {
    const node = win.document.createElement('div');
    node.className = 'embedded-image-controls';
    node.setAttribute('role', 'group');
    // Keep Monaco's editor gestures from consuming native button taps.
    node.addEventListener('touchstart', event => event.stopPropagation(), { passive: true });
    node.addEventListener('pointerdown', event => event.stopPropagation());
    const name = image.label.trim() || filename || image.reference?.id || `Image ${number}`;
    node.setAttribute('aria-label', name);
    const label = win.document.createElement('span');
    label.textContent = name;
    label.title = name;
    const toggleButton = win.document.createElement('button');
    toggleButton.type = 'button';
    const editButton = win.document.createElement('button');
    editButton.type = 'button';
    editButton.textContent = 'Edit image';
    node.append(label, toggleButton, editButton);
    const marker = model.deltaDecorations([], [{ range: new win.monaco.Range(image.startLine, 1, image.startLine, 1),
      options: { description: 'embedded-image-entry', stickiness: win.monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges } }])[0];
    const widgetNode = win.document.createElement('div');
    widgetNode.className = 'embedded-image-widget';
    widgetNode.append(node);
    const record = { marker, node, widgetNode, toggle: toggleButton, edit: editButton, filename, orphan: image.orphan,
      startLine: image.startLine, needsFold: true, visible: isVisible(image.startLine) };
    toggleButton.addEventListener('click', () => { toggle(record).catch(error => win.console.error(error)); });
    editButton.addEventListener('click', () => edit(record));
    record.widget = { getId: () => marker, getDomNode: () => widgetNode, suppressMouseDown: true,
      getPosition: () => {
        const range = model?.getDecorationRange(marker);
        return range && record.visible ? { position: { lineNumber: range.startLineNumber, column: 1 },
          preference: [win.monaco.editor.ContentWidgetPositionPreference.ABOVE] } : null;
      } };
    editor.addContentWidget(record.widget);
    editor.changeViewZones(accessor => {
      record.zone = accessor.addZone({ afterLineNumber: image.startLine - 1, heightInPx: win.matchMedia('(pointer: coarse)').matches ? 50 : 38,
        domNode: win.document.createElement('div'), showInHiddenAreas: false });
    });
    return record;
  }

  async function scan(filename, reference) {
    if (!editor || !model || model.isDisposed() || model.getLanguageId() !== 'markdown') return;
    const currentModel = model, version = model.getVersionId(), currentRevision = revision;
    if (!records.length && !/data:image\//i.test(model.getValue())) return;
    const previousScroll = editor.getScrollTop();
    currentImages = sourceImages();
    const images = currentImages.filter((image, index, all) => image.endLine > image.startLine
      && all.findIndex(entry => entry.startLine === image.startLine) === index);
    const added = [];
    const remaining = new Set(records);
    for (const [index, image] of images.entries()) {
      let record = records.find(record => model.getDecorationRange(record.marker)?.startLineNumber === image.startLine);
      if (record) {
        remaining.delete(record);
        record.orphan = image.orphan;
        if (record.startLine !== image.startLine) {
          editor.changeViewZones(accessor => {
            accessor.removeZone(record.zone);
            record.zone = accessor.addZone({ afterLineNumber: image.startLine - 1, heightInPx: win.matchMedia('(pointer: coarse)').matches ? 50 : 38,
              domNode: win.document.createElement('div'), showInHiddenAreas: false });
          });
          record.startLine = image.startLine;
        }
        if (filename && (reference ? image.reference?.id === reference : editor.getPosition()?.lineNumber === image.entryStartLine)) record.filename = filename;
        const name = image.label.trim() || record.filename || image.reference?.id || `Image ${index + 1}`;
        record.node.firstElementChild.textContent = name;
        record.node.firstElementChild.title = name;
        record.node.setAttribute('aria-label', name);
      } else {
        record = create(image, !reference || image.reference?.id === reference ? filename : undefined, index + 1);
        records.push(record);
      }
      if (record.needsFold) added.push(image);
      editor.layoutContentWidget(record.widget);
    }
    for (const record of remaining) {
      const range = model.getDecorationRange(record.marker);
      if (range && collapsed(range.startLineNumber)) {
        await editor.getAction('editor.unfold')?.run({ levels: 1, selectionLines: [range.startLineNumber - 1] });
        if (model !== currentModel || model.isDisposed() || revision !== currentRevision || model.getVersionId() !== version) return;
        editor.setScrollTop(previousScroll);
      }
      editor.changeViewZones(accessor => accessor.removeZone(record.zone));
      editor.removeContentWidget(record.widget);
      model.deltaDecorations([record.marker], []);
      records.splice(records.indexOf(record), 1);
    }
    if (added.length) {
      // Wait only for new ranges. Ordinary scans must not restore old scrolling.
      await editor.getAction('editor.fold')?.run({ selectionLines: [] });
      if (model !== currentModel || model.isDisposed() || revision !== currentRevision || model.getVersionId() !== version) return;
      editor.setScrollTop(previousScroll);
      const selections = editor.getSelections();
      const scroll = editor.getScrollTop();
      editor.setSelections(added.map(image => new win.monaco.Selection(image.startLine, 1, image.endLine,
        model.getLineMaxColumn(image.endLine))));
      await editor.getAction('editor.createFoldingRangeFromSelection')?.run();
      if (model !== currentModel || model.isDisposed() || revision !== currentRevision || model.getVersionId() !== version) return;
      records.forEach(record => { record.needsFold = false; });
      // Restore source selections without revealing folded image destinations.
      editor.setSelections(selections.map(selection => {
        const image = added.find(image => selection.startLineNumber > image.startLine && selection.startLineNumber <= image.endLine);
        return image ? new win.monaco.Selection(image.startLine, 1, image.startLine, 1) : selection;
      }));
      editor.setScrollTop(scroll);
    }
    updateButtons();
  }

  function refresh(filename, reference) {
    if (frame !== null) win.cancelAnimationFrame(frame);
    frame = null;
    pending = pending.catch(() => {}).then(() => scan(filename, reference));
    return pending;
  }

  function schedule(event) {
    if (event?.isFlush) { clear(); model = editor.getModel(); }
    if (frame === null) frame = win.requestAnimationFrame(() => { frame = null; refresh().catch(error => win.console.error(error)); });
  }

  function destroy() {
    clear();
    subscriptions.forEach(subscription => subscription.dispose());
    subscriptions = [];
    editor = model = null;
    imageContext?.reset();
    imageContext = null;
  }

  function init() {
    const next = win.MarkTideMonaco?.getEditor();
    if (!next || next === editor) return;
    destroy();
    editor = next;
    model = editor.getModel();
    imageContext = editor.createContextKey('marktideEmbeddedImage', false);
    editor.updateOptions({ showFoldingControls: 'always' });
    win.document.addEventListener('marktide:commands-updated', updateAvailability);
    subscriptions = [editor.onDidChangeModelContent(schedule), editor.onDidChangeHiddenAreas(updateButtons),
      { dispose: () => win.document.removeEventListener('marktide:commands-updated', updateAvailability) },
      editor.onDidChangeConfiguration(updateButtons), editor.onDidLayoutChange(updateButtons), editor.onDidScrollChange(updateVisibility),
      editor.onDidContentSizeChange(updateButtons), editor.onDidChangeCursorSelection(updateContext),
      editor.onDidChangeModel(() => { clear(); model = editor.getModel(); schedule(); }),
      editor.onDidDispose(destroy), editor.addAction({ id: 'marktide.editEmbeddedImage', label: 'Edit embedded image',
        contextMenuGroupId: '1_modification', contextMenuOrder: 4, precondition: '!editorReadonly && marktideEmbeddedImage && marktideCommandReady',
        run: (_, args) => {
          const image = atLine(args?.lineNumber || editor.getPosition().lineNumber);
          if (!image || image.orphan) return;
          editor.setPosition({ lineNumber: image.entryStartLine, column: 3 });
          editor.focus();
          win.MarkTideCommands.execute('image');
        } }), editor.addAction({ id: 'marktide.revealEmbeddedImage', label: 'Show embedded image source',
        contextMenuGroupId: '1_modification', contextMenuOrder: 5, precondition: 'marktideEmbeddedImage && marktideCommandReady',
        run: async (_, args) => {
          const image = atLine(args?.lineNumber || editor.getPosition().lineNumber);
          if (!image) return;
          const currentEditor = editor, currentModel = model, version = model.getVersionId();
          await editor.getAction('editor.unfold').run({ levels: 1, selectionLines: [image.startLine - 1] });
          if (editor !== currentEditor || model !== currentModel || model.isDisposed() || model.getVersionId() !== version) return;
          editor.setPosition({ lineNumber: image.startLine, column: 1 });
          editor.revealLineInCenter(image.startLine, win.monaco.editor.ScrollType.Immediate);
          editor.focus();
        } }), win.monaco.languages.registerHoverProvider('markdown', { provideHover: (hoverModel, position) => {
        if (hoverModel !== model) return null;
        const image = currentImages.find(image => image.reference && !image.orphan && position.lineNumber === image.entryStartLine);
        if (!image) return null;
        return { range: new win.monaco.Range(image.entryStartLine, 1, image.entryEndLine, model.getLineMaxColumn(image.entryEndLine)),
          contents: [{ value: `Embedded image: **${editing.escapeText(image.label || image.reference.id)}**\n\nUse the Image menu or the editor context menu to edit this image.`,
            isTrusted: false }] };
      } })];
    schedule();
  }

  win.MarkTideEmbeddedImages = { init, destroy, refresh };
  win.addEventListener('marktide:monaco-ready', () => win.requestAnimationFrame(init));
  if (win.document.readyState === 'loading') win.document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(window);
