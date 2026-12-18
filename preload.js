const { ipcRenderer } = require('electron');

function closestHref(el) {
  let node = el;
  while (node && node !== document.documentElement) {
    if (node.tagName === 'A' && node.href) return node.href;
    // Messenger sometimes wraps links without a real <a href>
    const href = node.getAttribute && (node.getAttribute('href') || node.getAttribute('data-href'));
    if (href && /^(https?:|mailto:|fb:)/i.test(href)) {
      try {
        return new URL(href, location.href).href;
      } catch {
        return href;
      }
    }
    node = node.parentElement;
  }
  return '';
}

function closestImageSrc(el) {
  let node = el;
  while (node && node !== document.documentElement) {
    if (node.tagName === 'IMG' && (node.currentSrc || node.src)) {
      return node.currentSrc || node.src;
    }
    node = node.parentElement;
  }
  return '';
}

function closestEditable(el) {
  let node = el;
  while (node && node !== document.documentElement) {
    if (node.isContentEditable) return node;
    const tag = (node.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || node.getAttribute?.('role') === 'textbox') {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

function getSelectionText(editable) {
  if (editable && ['input', 'textarea'].includes(editable.tagName.toLowerCase())) {
    if (typeof editable.selectionStart === 'number' && typeof editable.selectionEnd === 'number') {
      return editable.value.slice(editable.selectionStart, editable.selectionEnd);
    }
  }
  return (window.getSelection && String(window.getSelection())) || '';
}

// Facebook cancels Chromium's context menu, so Electron's context-menu
// event never fires. Capture right-click first and ask main to show ours.
window.addEventListener(
  'contextmenu',
  (e) => {
    if (!e.isTrusted) return;

    // Don't steal the drag title bar
    if (e.target && e.target.id === 'electron-drag-bar') return;

    e.preventDefault();
    e.stopImmediatePropagation();

    const editableElement = closestEditable(e.target);
    const selectionText = getSelectionText(editableElement);
    const linkURL = closestHref(e.target);
    const srcURL = closestImageSrc(e.target);
    const editable = Boolean(editableElement);

    ipcRenderer.send('show-context-menu', {
      x: e.clientX,
      y: e.clientY,
      linkURL,
      srcURL,
      hasImageContents: Boolean(srcURL),
      selectionText,
      isEditable: editable,
      editFlags: {
        canCut: editable && selectionText.length > 0,
        canCopy: selectionText.length > 0 || Boolean(linkURL),
        canPaste: editable,
        canSelectAll: true,
      },
    });
  },
  true // capture — before Messenger's handlers
);

// Override the document title observer to track unread counts
window.addEventListener('DOMContentLoaded', () => {
  // Add custom class for styling
  document.body.classList.add('messenger-desktop-app');
  
  // Create draggable title bar area
  const dragBar = document.createElement('div');
  dragBar.id = 'electron-drag-bar';
  dragBar.style.cssText = `
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    height: 30px;
    background: transparent;
    -webkit-app-region: drag;
    z-index: 999999;
    pointer-events: auto;
  `;
  
  // Insert drag bar as first element
  document.body.insertBefore(dragBar, document.body.firstChild);
  
  // Add styles for the app
  const style = document.createElement('style');
  style.textContent = `
    .messenger-desktop-app {
      -webkit-app-region: no-drag;
    }
    
    /* Make sure content doesn't interfere with drag bar */
    body {
      padding-top: 0 !important;
    }
    
    /* Ensure drag bar stays on top */
    #electron-drag-bar {
      position: fixed !important;
      top: 0 !important;
      left: 0 !important;
      right: 0 !important;
      height: 30px !important;
      background: transparent !important;
      -webkit-app-region: drag !important;
      z-index: 999999 !important;
      pointer-events: auto !important;
    }
  `;
  document.head.appendChild(style);
});

// Handle keyboard shortcuts
document.addEventListener('keydown', (e) => {
  // Cmd+F for search
  if ((e.metaKey || e.ctrlKey) && e.key === 'f') {
    const searchInput = document.querySelector('[aria-label="Search Messenger"]') ||
                        document.querySelector('input[placeholder*="Search"]');
    if (searchInput) {
      e.preventDefault();
      searchInput.focus();
    }
  }
});