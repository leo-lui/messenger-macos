const test = require('node:test');
const assert = require('node:assert/strict');

const { compareVersions, isNewerVersion } = require('../version-utils');

test('compares release versions with optional v prefixes', () => {
  assert.equal(isNewerVersion('v1.2.0', '1.1.5'), true);
  assert.equal(isNewerVersion('1.1.6', 'v1.1.5'), true);
  assert.equal(isNewerVersion('1.1.5', 'v1.1.5'), false);
  assert.equal(isNewerVersion('1.1.4', '1.1.5'), false);
  assert.equal(isNewerVersion('2.0.0', '10.0.0'), false);
  assert.equal(isNewerVersion('10.0.0', '2.0.0'), true);
});

test('normalizes missing numeric components', () => {
  assert.equal(compareVersions('1.1', '1.1.0'), 0);
  assert.equal(compareVersions('1.1.1', '1.1'), 1);
});

test('orders prereleases below their stable versions', () => {
  assert.equal(isNewerVersion('1.2.0-beta.1', '1.1.5'), true);
  assert.equal(isNewerVersion('1.2.0', '1.2.0-beta.1'), true);
  assert.equal(isNewerVersion('1.2.0-beta.1', '1.2.0'), false);
  assert.equal(compareVersions('1.2.0-beta.2', '1.2.0-beta.1'), 1);
  assert.equal(compareVersions('1.2.0-beta.10', '1.2.0-beta.2'), 1);
});

test('rejects malformed versions instead of prompting for an update', () => {
  assert.equal(compareVersions('not-a-version', '1.1.5'), null);
  assert.equal(isNewerVersion('not-a-version', '1.1.5'), false);
  assert.equal(isNewerVersion('1.2.0', '41.10.7-invalid'), false);
});
