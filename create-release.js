const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const version = require('./package.json').version;
const architecture = process.arch;
const appPath = path.join(__dirname, 'dist/Messenger.app');
const releasePath = path.join(__dirname, 'release-assets');
const artifactBase = `Messenger-${version}-macOS-${architecture}`;
const dmgPath = path.join(releasePath, `${artifactBase}.dmg`);
const zipPath = path.join(releasePath, `${artifactBase}.zip`);

function run(command, args, options = {}) {
  return execFileSync(command, args, { stdio: 'inherit', ...options });
}

function reportFailure(label, error) {
  process.exitCode = 1;
  console.error(`❌ ${label}: ${error.message}`);
}

console.log(`🚀 Creating ${architecture} release for version ${version}...`);

// Validate before deleting any previously generated release assets.
if (!fs.existsSync(appPath) || !fs.existsSync(path.join(appPath, 'Contents/MacOS/Electron'))) {
  console.error('❌ Messenger.app not found or incomplete. Run npm run build first.');
  process.exit(1);
}

try {
  run('codesign', ['--verify', '--deep', '--strict', appPath]);
} catch (error) {
  reportFailure('The app signature is invalid; release assets were not changed', error);
  process.exit(1);
}

if (fs.existsSync(releasePath)) {
  fs.rmSync(releasePath, { recursive: true, force: true });
}
fs.mkdirSync(releasePath, { recursive: true });

try {
  run('xattr', ['-cr', appPath]);
} catch {
  // Quarantine attributes are optional on a local build.
}

console.log('📦 Creating DMG installer...');
const tempDmgDir = path.join(releasePath, 'dmg-temp');
const stagedAppPath = path.join(tempDmgDir, 'Messenger.app');
try {
  fs.mkdirSync(tempDmgDir, { recursive: true });
  run('ditto', [appPath, stagedAppPath]);
  run('xattr', ['-cr', stagedAppPath]);
  fs.symlinkSync('/Applications', path.join(tempDmgDir, 'Applications'), 'dir');
  run('hdiutil', [
    'create',
    '-volname', artifactBase,
    '-srcfolder', tempDmgDir,
    '-ov',
    '-format', 'UDZO',
    dmgPath,
  ]);
  console.log(`✅ DMG created: ${dmgPath}`);
} catch (error) {
  reportFailure('Failed to create DMG', error);
} finally {
  fs.rmSync(tempDmgDir, { recursive: true, force: true });
}

console.log('📦 Creating ZIP...');
try {
  run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', appPath, zipPath]);
  console.log(`✅ ZIP created: ${zipPath}`);
} catch (error) {
  reportFailure('Failed to create ZIP', error);
}

console.log('🔐 Creating checksums...');
const artifacts = fs.readdirSync(releasePath)
  .filter((file) => file.endsWith('.dmg') || file.endsWith('.zip'));
for (const file of artifacts) {
  const filePath = path.join(releasePath, file);
  const digest = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  fs.writeFileSync(`${filePath}.sha256`, `${digest}  ${file}\n`);
  console.log(`   ${file}: ${digest}`);
}

if (process.exitCode) {
  console.error('⚠️  Release generation completed with errors. Fix them before publishing.');
} else {
  console.log('🎉 Release assets ready!');
  console.log(`📂 Location: ${releasePath}`);
  console.log('⚠️  Ad-hoc signed apps are not Developer ID signed or notarized.');
  for (const file of fs.readdirSync(releasePath)) {
    const stats = fs.statSync(path.join(releasePath, file));
    console.log(`   ${file} (${(stats.size / 1024 / 1024).toFixed(1)} MB)`);
  }
}
