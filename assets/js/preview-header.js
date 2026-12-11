// The app header stays separate from document and standalone export styles.
(function (win) {
  function createPreviewHeader() {
    const doc = win.document;
    const header = doc.querySelector('.app-header');
    const row = header?.querySelector('.header-container');
    if (!row) return null;
    let collapsed = false;
    let active = false;
    const space = doc.createElement('div');
    space.className = 'preview-header-space';
    space.setAttribute('aria-hidden', 'true');
    header.after(space);
    if (!header.id) header.id = 'app-header';

    function button(label, icon, className) {
      const element = doc.createElement('button');
      element.type = 'button';
      element.className = 'preview-header-toggle ' + className;
      element.setAttribute('aria-label', label);
      element.setAttribute('aria-controls', header.id);
      element.title = label;
      element.innerHTML = `<i class="bi bi-chevron-${icon}" aria-hidden="true"></i>`;
      return element;
    }
    const hide = button('Hide header', 'up', 'preview-header-hide');
    const show = button('Show header', 'down', 'preview-header-restore');
    row.append(hide);
    doc.body.append(show);

    function measure() {
      if (!active) return;
      doc.body.style.setProperty('--preview-header-height', header.offsetHeight + 'px');
      win.MarkTideViewManager?.applyPreviewOnlyMinHeight();
      win.MarkTideOutline?.layout();
    }

    function sync() {
      const preview = doc.body.classList.contains('preview-only-active');
      const changed = preview !== active;
      if (changed) doc.body.classList.remove('preview-header-moving');
      active = preview;
      doc.documentElement.classList.toggle('preview-page-scrollbar', active);
      if (!active) collapsed = false;
      doc.body.classList.toggle('preview-header-collapsed', active && collapsed);
      header.inert = active && collapsed;
      hide.hidden = !active || collapsed;
      show.hidden = !active || !collapsed;
      space.hidden = !active;
      hide.setAttribute('aria-expanded', String(!collapsed));
      show.setAttribute('aria-expanded', String(!collapsed));
      if (!active && doc.activeElement === show) {
        doc.getElementById('show-code-button')?.focus({ preventScroll: true });
      }
      if (changed || active) measure();
    }

    function setCollapsed(value, animateHandle = false) {
      if (!active || collapsed === value) return;
      doc.body.classList.add('preview-header-moving');
      collapsed = value;
      show.classList.toggle('preview-header-reveal', collapsed && animateHandle);
      sync();
      (collapsed ? show : hide).focus({ preventScroll: true });
      win.dispatchEvent(new win.Event('resize'));
    }
    hide.addEventListener('click', event => setCollapsed(true, event.detail > 0));
    show.addEventListener('click', () => setCollapsed(false));
    header.addEventListener('transitionend', event => {
      if (event.target === header) win.dispatchEvent(new win.Event('resize'));
    });
    const views = new win.MutationObserver(() => {
      const preview = doc.body.classList.contains('preview-only-active');
      if (preview !== active) sync();
    });
    views.observe(doc.body, { attributes: true, attributeFilter: ['class'] });
    const sizes = new win.ResizeObserver(measure);
    sizes.observe(header);
    // Follow the moving space before paint so the rail does not lag behind it.
    sizes.observe(space);
    win.addEventListener('resize', measure);
    sync();
    return { setCollapsed, sync };
  }
  win.MarkTideCreatePreviewHeader = createPreviewHeader;
  const boot = () => { win.MarkTidePreviewHeader = createPreviewHeader(); };
  if (win.document.readyState === 'loading') win.document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})(window);
