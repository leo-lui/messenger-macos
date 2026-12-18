# Messenger Desktop

A lightweight macOS wrapper for Facebook Messenger web app with persistent login and native macOS integration.

## Features

- 🔐 **Persistent Login** - Stay logged in after quitting the app (no password needed on restart!)
- 🖥️ Native macOS window with traffic light buttons and hidden title bar
- ⌨️ Keyboard shortcuts for common actions
- 🪟 Window position remembered between sessions
- 🎨 Custom styling to hide annoying "download app" prompts and fix layout issues
- 🔗 **Safe link handling** - Facebook/Messenger links stay in the app; safe external links open in your default browser
- 🖱️ **Native right-click menu** - Open/copy links, cut/copy/paste, and search selected text
- 🖼️ **Add Image to Photos** - Import a right-clicked image directly into macOS Photos
- 🔄 **GitHub update checks** - Check manually or receive a notification when a new release is available
- 📱 Single instance (clicking dock icon brings existing window to front)
- 🎯 Optimized layout - no unwanted scrollbars, proper window sizing

## Installation

### Quick Start (Development)

```bash
# Install dependencies
npm install

# Run the app
npm start
```

### Build for Production

```bash
# Build Messenger.app into dist/
npm run build
```

The built app will be at:

- **`dist/Messenger.app`** - Ready-to-run macOS app (matches your Mac’s architecture)

### Install as a Real macOS Application

**Option 1: Quick install script (recommended)**

```bash
npm run build
npm run install-app
```

This verifies and copies `dist/Messenger.app` to `~/Applications/Messenger.app` using a staged, atomic replacement. To install into `/Applications` instead:

```bash
MESSENGER_INSTALL_PATH=/Applications/Messenger.app npm run install-app
```

**Option 2: Install from .app directly**

1. Copy `dist/Messenger.app` to your Applications folder (`~/Applications` or `/Applications`)
2. Open it from Applications

**Note:** The app is ad-hoc signed but is not Developer ID signed or notarized, so macOS may show a security warning. To open it:

- Right-click the app → "Open" → Click "Open" in the security dialog
- Or go to System Settings → Privacy & Security → Allow the app

After the first launch, it will open normally like any other app!

## Right-click & Links

| Action | Behavior |
|--------|----------|
| Click a Messenger/Facebook link | Opens in a **new app window** |
| Click an external link | Opens in your **default browser** |
| Right-click a link | **Open Link in New Window** / **Copy Link** |
| Right-click an image | **Add Image to Photos** / **Open Image in New Window** / **Copy Image Address** |
| Right-click selected text | **Copy**, **Search Google**, etc. |
| Right-click in a text field | **Cut** / **Copy** / **Paste** / **Select All** |

## Updates

Choose **Messenger → Check for Updates…** to check the latest stable GitHub release. Messenger also checks in the background 15 seconds after launch and then every six hours.

When a newer version is available, choose **Download Update** to open the macOS ZIP from GitHub Releases. The app does not silently replace itself: quit Messenger, replace the old `.app` with the new one, and reopen it. Your Messenger session is stored separately and is preserved.

Drafts and prereleases are ignored. New releases include an architecture-specific asset such as `Messenger-<version>-macOS-arm64.zip`; older `Messenger-<version>-macOS.zip` assets are also supported.

### Publishing a release

After committing your changes:

```bash
npm version patch
npm run release
git push --follow-tags
gh release create "v$(node -p "require('./package.json').version")" \
  release-assets/*.dmg release-assets/*.zip release-assets/*.sha256 \
  --generate-notes
```

`npm run release` builds the app and creates the DMG, ZIP, and SHA-256 checksums in `release-assets/`.

## App Icon

The app uses a custom original icon design (not the Facebook Messenger logo) to avoid trademark issues. The icon appears in:

- Dock when the app is running
- Applications folder
- About window
- App switcher (Cmd + Tab)
- Spotlight search results

### Generating macOS Icon (.icns)

To create a proper macOS `.icns` icon from the SVG for the built app:

```bash
# Install required tool
brew install librsvg

# Create iconset
mkdir -p assets/icon.iconset

# Generate different sizes
for size in 16 32 64 128 256 512; do
  rsvg-convert -w $size -h $size assets/icon.svg > "assets/icon.iconset/icon_${size}x${size}.png"
  size2=$((size * 2))
  if [ $size -le 256 ]; then
    rsvg-convert -w $size2 -h $size2 assets/icon.svg > "assets/icon.iconset/icon_${size}x${size}@2x.png"
  fi
done

# Convert to icns
iconutil -c icns assets/icon.iconset -o assets/icon.icns

# Cleanup
rm -rf assets/icon.iconset
```

Or you can use any image and convert it with online tools like [cloudconvert](https://cloudconvert.com/png-to-icns).

**Note:** The icon is optional - if `icon.icns` doesn't exist, Electron will use a default icon. The app will still work perfectly.

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Cmd + F` | Focus Messenger search |
| `Cmd + R` | Reload page (keeps login session) |
| `Cmd + Shift + R` | Force reload page and styles |
| `Cmd + Q` | Quit |
| `Cmd + +/-` | Zoom in/out |
| `Cmd + Option + I` | Toggle developer tools |

## Session Persistence

The app uses Electron's persistent session storage to keep you logged in between app restarts.

**How it works:**

1. Log in to Messenger the first time you use the app
2. Your login cookies are automatically saved to disk
3. When you restart the app, you'll be automatically logged in - no password needed!

**Session data location:**

```
~/Library/Application Support/messenger-desktop/Partitions/messenger/
```

**Note:** Make sure to quit the app properly (Cmd + Q) to ensure your session is saved correctly.

## Customization

Edit `styles.css` to customize the appearance of the Messenger interface. After making changes:

- Press `Cmd + Shift + R` to force reload the page and styles
- Or press `Cmd + R` to reload normally (your login session is preserved either way)

## Troubleshooting

**App not staying logged in?**

- Make sure you're using `Cmd + Q` to quit (not just closing the window)
- Check that the session partition directory exists in `~/Library/Application Support/messenger-desktop/`

**Seeing unwanted scrollbars?**

- The CSS should prevent this, but if you see issues, try `Cmd + Shift + R` to reload styles
- Or restart the app

**Styles not applying?**

- Press `Cmd + Shift + R` to reload styles
- Or restart the app

**Right-click menu not showing?**

- Fully quit the app and reopen the installed build (`npm run build && npm run install-app`)
- Make sure you're not right-clicking the thin drag strip at the very top of the window

**“Messenger is damaged and can’t be opened” on another Mac?**

Usually Gatekeeper + an unsigned download — not a corrupt file. After installing:

```bash
xattr -cr /Applications/Messenger.app
# or:
xattr -cr ~/Applications/Messenger.app
```

Then open the app again (or right-click → Open).

Also check:

- Current release builds are **Apple Silicon (arm64)** only
- Prefer the **ZIP** from the GitHub release if the DMG still fails after `xattr -cr`

## License

MIT - For personal use only.
