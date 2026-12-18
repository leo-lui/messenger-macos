const { app, BrowserWindow, shell, Menu, dialog, session, clipboard, ipcMain, net, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { isAppHostedUrl, isMessengerUrl, isSafeExternalUrl, isSupportedImageUrl } = require('./url-utils');
const { compareVersions } = require('./version-utils');

const execFileAsync = promisify(execFile);
const MAX_IMAGE_IMPORT_BYTES = 40 * 1024 * 1024;
const GITHUB_REPOSITORY = 'leo-lui/messenger-macos';
const UPDATE_CHECK_INTERVAL = 6 * 60 * 60 * 1000;
let updateCheckInFlight = false;
let lastNotifiedVersion = '';
let imageImportInFlight = false;

async function fetchImageResponse(imageSession, imageUrl) {
  let currentUrl = imageUrl;
  for (let redirectCount = 0; redirectCount <= 5; redirectCount += 1) {
    if (!isSupportedImageUrl(currentUrl)) {
      throw new Error('This image host is not supported. Use a Facebook or Messenger image.');
    }

    const response = await imageSession.fetch(currentUrl, {
      credentials: 'include',
      redirect: 'manual',
      signal: AbortSignal.timeout(30000),
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;

    const location = response.headers.get('location');
    if (!location) throw new Error('The image redirect did not include a destination.');
    currentUrl = new URL(location, currentUrl).href;
  }
  throw new Error('The image redirected too many times.');
}

async function readImageResponseBuffer(response) {
  if (!response.body) return Buffer.alloc(0);

  const reader = response.body.getReader();
  const chunks = [];
  let totalLength = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalLength += value.byteLength;
      if (totalLength > MAX_IMAGE_IMPORT_BYTES) {
        throw new Error('The image is too large to import (40 MB maximum).');
      }
      chunks.push(Buffer.from(value));
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, totalLength);
}

function startsWithBytes(buffer, bytes) {
  return buffer.length >= bytes.length && bytes.every((byte, index) => buffer[index] === byte);
}

function hasIsoImageBrand(buffer, brands) {
  return buffer.length >= 12 &&
    buffer.toString('ascii', 4, 8) === 'ftyp' &&
    brands.includes(buffer.toString('ascii', 8, 12));
}

function getImageExtension(buffer, mimeType) {
  const normalizedType = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;
  let valid;
  switch (normalizedType) {
    case 'image/jpeg':
      valid = startsWithBytes(buffer, [0xff, 0xd8, 0xff]);
      return valid ? '.jpg' : null;
    case 'image/png':
      valid = startsWithBytes(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      return valid ? '.png' : null;
    case 'image/gif':
      valid = ['GIF87a', 'GIF89a'].includes(buffer.toString('ascii', 0, 6));
      return valid ? '.gif' : null;
    case 'image/webp':
      valid = buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
      return valid ? '.webp' : null;
    case 'image/heic':
      return hasIsoImageBrand(buffer, ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1']) ? '.heic' : null;
    case 'image/heif':
      return hasIsoImageBrand(buffer, ['mif1', 'msf1', 'heic', 'heix']) ? '.heif' : null;
    case 'image/tiff':
      valid = startsWithBytes(buffer, [0x49, 0x49, 0x2a, 0x00]) || startsWithBytes(buffer, [0x4d, 0x4d, 0x00, 0x2a]);
      return valid ? '.tiff' : null;
    case 'image/bmp':
      return startsWithBytes(buffer, [0x42, 0x4d]) ? '.bmp' : null;
    case 'image/avif':
      return hasIsoImageBrand(buffer, ['avif', 'avis']) ? '.avif' : null;
    default:
      throw new Error(`Images of type ${mimeType || 'unknown'} are not supported.`);
  }
}

async function readImageForPhotos(imageUrl, browserWindow) {
  if (!browserWindow || browserWindow.isDestroyed()) {
    throw new Error('The Messenger window was closed.');
  }

  let protocol;
  try {
    protocol = new URL(imageUrl).protocol;
  } catch {
    throw new Error('This image source cannot be imported.');
  }

  let buffer;
  let mimeType;

  if (protocol === 'https:') {
    // Use Chromium's network stack with Messenger's cookies. Unlike a page
    // fetch, this does not require disabling CORS or web security.
    const response = await fetchImageResponse(browserWindow.webContents.session, imageUrl);
    if (!response.ok) {
      throw new Error(`Image download failed (HTTP ${response.status}).`);
    }

    const contentLength = response.headers.get('content-length');
    if (contentLength && Number(contentLength) > MAX_IMAGE_IMPORT_BYTES) {
      throw new Error('The image is too large to import (40 MB maximum).');
    }

    mimeType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    buffer = await readImageResponseBuffer(response);
  } else if (protocol === 'blob:' || protocol === 'data:') {
    if (protocol === 'blob:' && !isMessengerUrl(new URL(imageUrl).origin)) {
      throw new Error('This blob image does not belong to Messenger.');
    }
    // Blob and data URLs belong to the renderer and must be read there.
    const dataUrl = await browserWindow.webContents.executeJavaScript(`
      (async () => {
        const response = await fetch(${JSON.stringify(imageUrl)}, {
          signal: AbortSignal.timeout(30000),
        });
        if (!response.ok) throw new Error('Image download failed (HTTP ' + response.status + ').');
        const blob = await response.blob();
        if (blob.size > ${MAX_IMAGE_IMPORT_BYTES}) {
          throw new Error('The image is too large to import (40 MB maximum).');
        }
        return await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error('Could not read the downloaded image.'));
          reader.readAsDataURL(blob);
        });
      })()
    `, true);

    const commaIndex = dataUrl.indexOf(',');
    const header = commaIndex > 5 ? dataUrl.slice(5, commaIndex) : '';
    mimeType = header.split(';')[0].toLowerCase();
    if (!dataUrl.startsWith('data:') || !header.endsWith(';base64')) {
      throw new Error('The image data was returned in an unsupported format.');
    }
    buffer = Buffer.from(dataUrl.slice(commaIndex + 1), 'base64');
  } else {
    throw new Error('This image source cannot be imported.');
  }

  if (!mimeType.startsWith('image/')) {
    throw new Error('The selected item is not a still image.');
  }
  if (buffer.length === 0 || buffer.length > MAX_IMAGE_IMPORT_BYTES) {
    throw new Error('The downloaded image is empty or too large.');
  }
  return { buffer, mimeType };
}

async function addImageToPhotos(imageUrl, browserWindow) {
  if (imageImportInFlight) {
    await showMessage(browserWindow, {
      type: 'info',
      message: 'Image Import in Progress',
      detail: 'Wait for the current image to finish importing before trying again.',
    });
    return;
  }

  imageImportInFlight = true;
  let tempDir;
  try {
    const { buffer, mimeType } = await readImageForPhotos(imageUrl, browserWindow);
    const extension = getImageExtension(buffer, mimeType);
    if (!extension) {
      throw new Error('The downloaded bytes do not match the declared image format.');
    }

    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'messenger-photos-'));
    const imagePath = path.join(tempDir, `messenger-image${extension}`);
    await fs.promises.writeFile(imagePath, buffer, { mode: 0o600 });

    await execFileAsync('/usr/bin/osascript', [
      '-e', 'on run argv',
      '-e', 'set imageFile to POSIX file (item 1 of argv) as alias',
      '-e', 'tell application "Photos" to import {imageFile}',
      '-e', 'end run',
      imagePath,
    ], { timeout: 60000 });

    new Notification({
      title: 'Messenger',
      body: 'Image added to your Photos library.',
    }).show();
  } catch (error) {
    console.error('Failed to add image to Photos:', error);
    const detail = error && error.message ? error.message : String(error);
    dialog.showMessageBox({
      type: 'error',
      message: 'Couldn’t Add Image to Photos',
      detail: `Messenger could not download or import this image.\n\n${detail}`,
    });
  } finally {
    imageImportInFlight = false;
    if (tempDir) {
      fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

function showAppContextMenu(params, browserWindow) {
  if (!browserWindow || browserWindow.isDestroyed()) return;

  const items = [];
  const searchText = params.selectionText.replace(/\s+/g, ' ').trim();

  if (params.linkURL) {
    items.push(
      {
        label: 'Open Link in New Window',
        enabled: isAppHostedUrl(params.linkURL) || isSafeExternalUrl(params.linkURL),
        click: () => openInNewWindow(params.linkURL),
      },
      {
        label: 'Copy Link',
        click: () => clipboard.writeText(params.linkURL),
      },
      { type: 'separator' }
    );
  }

  if (params.hasImageContents && params.srcURL) {
    items.push(
      {
        label: 'Add Image to Photos',
        click: () => addImageToPhotos(params.srcURL, browserWindow),
      },
      {
        label: 'Open Image in New Window',
        enabled: /^https?:/i.test(params.srcURL),
        click: () => openInNewWindow(params.srcURL),
      },
      {
        label: 'Copy Image Address',
        click: () => clipboard.writeText(params.srcURL),
      },
      { type: 'separator' }
    );
  }

  if (params.isEditable) {
    items.push(
      { role: 'cut', enabled: Boolean(params.editFlags?.canCut) },
      { role: 'copy', enabled: Boolean(params.editFlags?.canCopy) },
      { role: 'paste', enabled: Boolean(params.editFlags?.canPaste) },
      { role: 'selectAll', enabled: Boolean(params.editFlags?.canSelectAll) }
    );
  } else {
    if (params.selectionText) {
      items.push({ role: 'copy', enabled: Boolean(params.editFlags?.canCopy) });
    }
    items.push(
      { role: 'selectAll', enabled: Boolean(params.editFlags?.canSelectAll) }
    );
  }

  if (searchText && !params.linkURL) {
    const preview = searchText.slice(0, 30) + (searchText.length > 30 ? '…' : '');
    items.push(
      { type: 'separator' },
      {
        label: 'Search Google for “' + preview + '”',
        click: () => {
          openExternalUrl(
            'https://www.google.com/search?q=' + encodeURIComponent(searchText)
          );
        },
      }
    );
  }

  if (items.length === 0) return;

  // Let Electron place the menu at the cursor (x/y from the page are not screen coords)
  Menu.buildFromTemplate(items).popup({ window: browserWindow });
}

function openExternalUrl(url) {
  if (!isSafeExternalUrl(url)) {
    console.warn('Blocked unsafe external URL scheme.');
    return;
  }
  shell.openExternal(url).catch((error) => {
    console.error('Failed to open external URL:', error.message);
  });
}

function getWebPreferences() {
  return {
    preload: path.join(__dirname, 'preload.js'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    spellcheck: true,
    partition: 'persist:messenger',
  };
}

function configureWebContents(browserWindow) {
  const { webContents } = browserWindow;
  webContents.setUserAgent(USER_AGENT);

  webContents.setWindowOpenHandler(({ url }) => {
    openInNewWindow(url);
    return { action: 'deny' };
  });

  const guardNavigation = (event, url) => {
    if (isAppHostedUrl(url)) return;
    event.preventDefault();
    openInNewWindow(url);
  };
  webContents.on('will-navigate', guardNavigation);
  webContents.on('will-redirect', guardNavigation);

  webContents.on('context-menu', (event, params) => {
    event.preventDefault();
    showAppContextMenu(params, browserWindow);
  });

  webContents.on('dom-ready', async () => {
    try {
      const css = await fs.promises.readFile(path.join(__dirname, 'styles.css'), 'utf8');
      if (!browserWindow.isDestroyed()) await webContents.insertCSS(css);
    } catch (error) {
      console.error('Failed to apply custom styles:', error.message);
    }
  });
}

function openInNewWindow(url) {
  if (!url || url === 'about:blank') return;
  // Keep trusted Facebook/Messenger/auth flows in-app; open safe external
  // links in the system browser and reject executable/local URL schemes.
  if (isAppHostedUrl(url)) {
    const child = new BrowserWindow({
      width: 1000,
      height: 800,
      minWidth: 400,
      minHeight: 500,
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 16, y: 16 },
      webPreferences: getWebPreferences(),
      show: true,
    });
    configureWebContents(child);
    child.loadURL(url).catch((error) => {
      console.error('Failed to load app window:', error.message);
    });
    return;
  }
  openExternalUrl(url);
}

function showMessage(browserWindow, options) {
  if (browserWindow && !browserWindow.isDestroyed()) {
    return dialog.showMessageBox(browserWindow, options);
  }
  return dialog.showMessageBox(options);
}

function getReleaseDownloadUrl(release) {
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const zipAssets = assets.filter((asset) => /\.zip$/i.test(asset.name));
  const architectureZip = zipAssets.find((asset) =>
    asset.name.endsWith(`-macOS-${process.arch}.zip`)
  );
  const genericZip = zipAssets.find((asset) => /-macOS\.zip$/i.test(asset.name));
  const zipAsset = architectureZip || genericZip || zipAssets[0];
  return (zipAsset && zipAsset.browser_download_url) || release.html_url;
}

async function checkForUpdates({ interactive = false } = {}) {
  if (updateCheckInFlight) {
    if (interactive) {
      await showMessage(mainWindow, {
        type: 'info',
        message: 'Update Check in Progress',
        detail: 'Messenger is already checking GitHub for a new release.',
      });
    }
    return;
  }

  updateCheckInFlight = true;
  const browserWindow = mainWindow;
  try {
    const response = await net.fetch(
      `https://api.github.com/repos/${GITHUB_REPOSITORY}/releases/latest`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Messenger-Desktop/${app.getVersion()}`,
        },
        signal: AbortSignal.timeout(15000),
      }
    );
    if (!response.ok) {
      throw new Error(`GitHub returned HTTP ${response.status}.`);
    }

    const release = await response.json();
    const latestVersion = String(release.tag_name || '');
    const displayVersion = latestVersion.replace(/^v/, '');
    const versionComparison = compareVersions(latestVersion, app.getVersion());
    if (!latestVersion || versionComparison === null) {
      throw new Error('The latest release has an invalid version tag.');
    }

    if (versionComparison <= 0) {
      if (interactive) {
        await showMessage(browserWindow, {
          type: 'info',
          message: 'No Update Available',
          detail: `Installed version: ${app.getVersion()}\nLatest GitHub release: ${displayVersion}`,
        });
      }
      return;
    }

    const downloadUrl = getReleaseDownloadUrl(release);
    const notes = typeof release.body === 'string' ? release.body.trim() : '';
    const detail = `Messenger ${displayVersion} is available. You have ${app.getVersion()}.` +
      (notes ? `\n\n${notes.slice(0, 1200)}${notes.length > 1200 ? '…' : ''}` : '');

    const showUpdateDialog = async () => {
      const result = await showMessage(browserWindow, {
        type: 'info',
        message: 'Messenger Update Available',
        detail,
        buttons: ['Download Update', 'Later'],
        defaultId: 0,
        cancelId: 1,
      });
      if (result.response === 0) openExternalUrl(downloadUrl);
    };

    if (interactive) {
      await showUpdateDialog();
    } else if (lastNotifiedVersion !== displayVersion) {
      lastNotifiedVersion = displayVersion;
      const notification = new Notification({
        title: 'Messenger Update Available',
        body: `Version ${displayVersion} is available. Click to download.`,
      });
      notification.on('click', () => {
        showUpdateDialog().catch((error) => {
          console.error('Failed to show update dialog:', error.message);
        });
      });
      notification.show();
    }
  } catch (error) {
    console.error('Failed to check for updates:', error.message);
    if (interactive) {
      await showMessage(browserWindow, {
        type: 'error',
        message: 'Couldn’t Check for Updates',
        detail: 'Check your internet connection and try again later.',
      });
    }
  } finally {
    updateCheckInFlight = false;
  }
}

// Force same userData for dev and packaged builds
app.setPath('userData', path.join(app.getPath('appData'), 'messenger-desktop'));

// Match the embedded Chromium version without exposing Electron in the UA.
const CHROME_VERSION = process.versions.chrome || '122.0.0.0';
const USER_AGENT = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_VERSION} Safari/537.36`;
app.userAgentFallback = USER_AGENT;

// One process per profile — avoids LOCK / quota DB errors on shared session data
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
  process.exit(0);
}

let mainWindow;

const MESSENGER_URL = 'https://www.facebook.com/messages/';

function createWindow() {
  const windowState = loadWindowState();

  mainWindow = new BrowserWindow({
    width: windowState.width || 1200,
    height: windowState.height || 800,
    x: windowState.x,
    y: windowState.y,
    minWidth: 400,
    minHeight: 500,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 16 },
    backgroundColor: '#f2f4f7',
    webPreferences: getWebPreferences(),
    icon: path.join(__dirname, 'assets', 'icon.png'),
    show: true,
  });

  configureWebContents(mainWindow);

  mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (isMainFrame && errorCode !== -3) {
      console.error('[did-fail-load]', errorCode, errorDescription, validatedURL);
    }
  });

  mainWindow.webContents.on('render-process-gone', (event, details) => {
    console.error('[render-process-gone]', details);
    if (mainWindow && !mainWindow.isDestroyed()) {
      dialog.showErrorBox(
        'Messenger crashed',
        `The page renderer stopped (${details.reason}). Try quitting and reopening the app.`
      );
    }
  });

  // Load Facebook Messages directly with normal Chromium security enabled.
  mainWindow.loadURL(MESSENGER_URL).catch((error) => {
    console.error('Failed to load Messenger:', error.message);
  });

  const revealWindow = () => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.show();
    }
  };

  mainWindow.once('ready-to-show', () => {
    revealWindow();

    // Auto-open DevTools only when explicitly requested
    if (process.argv.includes('--devtools')) {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.openDevTools({ mode: 'detach' });
        }
      }, 500);
    }

    // Session info
    const ses = mainWindow.webContents.session;
    console.log('Session partition:', ses.partition);
    console.log('Session path:', ses.getStoragePath?.());
  });

  mainWindow.webContents.on('did-finish-load', () => {
    revealWindow();
  });

  // Window state
  mainWindow.on('close', () => {
    saveWindowState();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function loadWindowState() {
  try {
    const statePath = path.join(app.getPath('userData'), 'window-state.json');
    if (fs.existsSync(statePath)) {
      const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      if (!state || typeof state !== 'object') return {};
      return {
        width: Number.isFinite(state.width) ? Math.max(400, Math.min(10000, Math.round(state.width))) : undefined,
        height: Number.isFinite(state.height) ? Math.max(500, Math.min(10000, Math.round(state.height))) : undefined,
        x: Number.isFinite(state.x) ? Math.round(state.x) : undefined,
        y: Number.isFinite(state.y) ? Math.round(state.y) : undefined,
      };
    }
  } catch (e) {
    console.error('Failed to load window state:', e);
  }
  return {};
}

function saveWindowState() {
  if (!mainWindow) return;
  try {
    const bounds = mainWindow.getBounds();
    const statePath = path.join(app.getPath('userData'), 'window-state.json');
    fs.writeFileSync(statePath, JSON.stringify(bounds));
  } catch (e) {
    console.error('Failed to save window state:', e);
  }
}

function createMenu() {
  const template = [
    {
      label: 'Messenger',
      submenu: [
        { role: 'about' },
        {
          label: 'Check for Updates…',
          click: () => checkForUpdates({ interactive: true }),
        },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'close' }
      ]
    }
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

app.on('second-instance', () => {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

app.whenReady().then(() => {
  const persistentSession = session.fromPartition('persist:messenger');
  persistentSession.setUserAgent(USER_AGENT);

  persistentSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    callback(
      permission === 'notifications' &&
      details.isMainFrame &&
      isMessengerUrl(details.requestingUrl)
    );
  });
  persistentSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    return permission === 'notifications' && isMessengerUrl(requestingOrigin);
  });

  // Preload captures right-click (Facebook cancels Chromium's context menu).
  // Treat the payload as untrusted even though the page cannot access IPC directly.
  ipcMain.on('show-context-menu', (event, params) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (
      !win ||
      event.senderFrame !== event.sender.mainFrame ||
      !params ||
      typeof params !== 'object'
    ) return;

    const text = (value) => typeof value === 'string' ? value : '';
    const editFlags = params.editFlags || {};
    const sourceUrl = text(params.srcURL);
    const sourceUrlLimit = sourceUrl.startsWith('data:')
      ? Math.ceil(MAX_IMAGE_IMPORT_BYTES * 4 / 3) + 1024
      : 8192;
    showAppContextMenu({
      linkURL: text(params.linkURL).slice(0, 8192),
      srcURL: sourceUrl.slice(0, sourceUrlLimit),
      hasImageContents: params.hasImageContents === true,
      selectionText: text(params.selectionText).slice(0, 10000),
      isEditable: params.isEditable === true,
      editFlags: {
        canCut: editFlags.canCut === true,
        canCopy: editFlags.canCopy === true,
        canPaste: editFlags.canPaste === true,
        canSelectAll: editFlags.canSelectAll === true,
      },
    }, win);
  });

  createMenu();
  createWindow();

  // Do not slow down launch. Background checks never show error dialogs.
  const initialUpdateCheck = setTimeout(() => checkForUpdates(), 15000);
  const updateInterval = setInterval(() => checkForUpdates(), UPDATE_CHECK_INTERVAL);
  initialUpdateCheck.unref();
  updateInterval.unref();

  app.on('activate', () => {
    if (!mainWindow) {
      createWindow();
    } else {
      mainWindow.show();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});