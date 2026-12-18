const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const source = path.join(__dirname, 'dist', 'Messenger.app');
const destination = process.env.MESSENGER_INSTALL_PATH ||
  path.join(os.homedir(), 'Applications', 'Messenger.app');
const parent = path.dirname(destination);
const staging = path.join(parent, `.Messenger-${process.pid}-new.app`);
const backup = path.join(parent, `.Messenger-${process.pid}-backup.app`);
let backupCreated = false;
let installed = false;

function run(command, args, options = {}) {
  return execFileSync(command, args, { stdio: 'inherit', ...options });
}

try {
  if (!fs.existsSync(path.join(source, 'Contents', 'MacOS', 'Electron'))) {
    throw new Error('dist/Messenger.app is missing. Run npm run build first.');
  }

  fs.mkdirSync(parent, { recursive: true });
  run('ditto', [source, staging]);
  run('xattr', ['-cr', staging]);
  run('codesign', ['--verify', '--deep', '--strict', staging]);

  const binaryDescription = run('file', [path.join(staging, 'Contents', 'MacOS', 'Electron')], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const expectedArchitecture = process.arch === 'x64' ? 'x86_64' : process.arch;
  if (!binaryDescription.includes(expectedArchitecture)) {
    throw new Error(`The staged app does not contain the expected ${expectedArchitecture} executable.`);
  }

  if (fs.existsSync(destination)) {
    fs.renameSync(destination, backup);
    backupCreated = true;
  }
  fs.renameSync(staging, destination);
  installed = true;

  if (backupCreated) fs.rmSync(backup, { recursive: true, force: true });
  console.log(`✅ Messenger.app installed to ${destination}`);
} catch (error) {
  if (!installed && backupCreated && fs.existsSync(backup) && !fs.existsSync(destination)) {
    fs.renameSync(backup, destination);
  }
  console.error(`❌ Installation failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true });
  if (installed && fs.existsSync(backup)) fs.rmSync(backup, { recursive: true, force: true });
}
