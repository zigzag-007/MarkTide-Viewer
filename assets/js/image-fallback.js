// Share image failure and recovery handling across every document surface.
(function (global) {
  function createImageFallback(targetWindow, options) {
    const win = targetWindow;
    const doc = win.document;
    const root = doc.querySelector(options?.rootSelector || '#markdown-preview');
    const failures = new Map();
    let observer = null;

    function describe(source) {
      const value = String(source || '').trim();
      const remote = /^(?:https?:)?\/\//i.test(value);
      let path = value.split(/[?#]/)[0] || 'image';
      if (/^(?:data|blob):/i.test(value)) path = 'embedded image';
      else if (/^[a-z][a-z\d+.-]*:/i.test(value) || value.startsWith('//')) {
        try {
          const url = new win.URL(value, doc.baseURI);
          url.username = ''; url.password = ''; url.search = ''; url.hash = '';
          path = url.href;
        } catch (error) { path = 'image'; }
      }
      return { path, remote };
    }

    function restore(image) {
      const savedPanel = image.nextElementSibling;
      const entry = failures.get(image) || (savedPanel?.hasAttribute('data-marktide-image-fallback')
        ? { panel: savedPanel, caption: image.parentElement.querySelector('[data-marktide-generated-caption]') } : null);
      if (!entry) return;
      image.classList.remove('marktide-image-failed');
      entry.caption?.classList.remove('marktide-failed-caption');
      entry.panel.remove();
      failures.delete(image);
    }

    function unavailable(image) {
      if (!root.contains(image) || image.hidden || image.style.display === 'none') return;
      const authored = image.getAttribute('src');
      const source = authored === image.getAttribute('data-marktide-image-export-src')
        ? image.getAttribute('data-marktide-image-source') || authored : authored;
      const alt = (image.getAttribute('alt') || '').replace(/\s+/g, ' ').trim();
      const descriptive = alt && !/^(?:image|img|photo|picture|screenshot|diagram|figure|icon|logo)(?:[\s_-]*\d+)?[.!]?$/i.test(alt);
      const signature = JSON.stringify([source, alt]);
      if (failures.get(image)?.signature === signature) return;
      restore(image);
      const panel = doc.createElement('span');
      panel.className = 'marktide-image-error';
      panel.setAttribute('data-marktide-image-fallback', '');
      panel.setAttribute('role', 'group');
      panel.setAttribute('aria-label', 'Image unavailable');
      const icon = doc.createElement('span');
      icon.className = 'marktide-image-error-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = '!';
      const body = doc.createElement('span');
      const title = doc.createElement('strong');
      title.textContent = 'Image unavailable';
      body.appendChild(title);
      const line = text => {
        const element = doc.createElement('span');
        element.textContent = text;
        body.appendChild(element);
      };
      if (descriptive) line(alt);
      const details = describe(source);
      line(`Could not load ${details.path}.`);
      line(details.remote ? 'Check the link or your connection.'
        : 'Check the image path or whether the file is accessible.');
      panel.append(icon, body);
      image.after(panel);
      image.classList.add('marktide-image-failed');
      const caption = image.parentElement.querySelector('[data-marktide-generated-caption]');
      caption?.classList.add('marktide-failed-caption');
      failures.set(image, { panel, caption, signature });
    }

    function refresh() {
      if (!root) return;
      for (const image of failures.keys()) if (!root.contains(image)) restore(image);
      root.querySelectorAll('img').forEach(image => {
        if (!image.complete) return;
        if (image.naturalWidth) restore(image);
        else unavailable(image);
      });
    }
    const onError = event => { if (event.target.tagName === 'IMG') unavailable(event.target); };
    const onLoad = event => { if (event.target.tagName === 'IMG') restore(event.target); };
    function init() {
      if (!root || observer) return;
      root.addEventListener('error', onError, true);
      root.addEventListener('load', onLoad, true);
      observer = new win.MutationObserver(refresh);
      observer.observe(root, { childList: true, subtree: true, attributes: true,
        attributeFilter: ['src', 'srcset', 'alt'] });
      refresh();
    }
    function destroy() {
      observer?.disconnect();
      observer = null;
      root?.removeEventListener('error', onError, true);
      root?.removeEventListener('load', onLoad, true);
      for (const image of failures.keys()) restore(image);
    }
    return { init, refresh, destroy, describe };
  }
  global.MarkTideCreateImageFallback = createImageFallback;
  const boot = () => {
    global.MarkTideImageFallback = createImageFallback(global);
    global.MarkTideImageFallback.init();
  };
  if (global.document.readyState === 'loading') global.document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);
