const test = require('node:test');
const assert = require('node:assert/strict');

const {
  isAppHostedUrl,
  isMessengerUrl,
  isSafeExternalUrl,
  isSupportedImageUrl,
} = require('../url-utils');

test('accepts HTTPS Facebook, Messenger, and login helper hosts', () => {
  assert.equal(isAppHostedUrl('https://www.facebook.com/messages/'), true);
  assert.equal(isAppHostedUrl('https://messenger.com/login'), true);
  assert.equal(isAppHostedUrl('https://scontent.fbcdn.net/image.jpg'), true);
  assert.equal(isAppHostedUrl('https://accounts.google.com/signin'), true);
});

test('rejects lookalike and credential-based hostnames', () => {
  assert.equal(isAppHostedUrl('https://evilfacebook.com/messages/'), false);
  assert.equal(isAppHostedUrl('https://www.facebook.com.evil.example/'), false);
  assert.equal(isAppHostedUrl('https://www.facebook.com@evil.example/'), false);
  assert.equal(isAppHostedUrl('https://fbcdn.net.evil.example/image.jpg'), false);
});

test('only allows HTTPS pages to remain inside the app', () => {
  assert.equal(isAppHostedUrl('http://www.facebook.com/messages/'), false);
  assert.equal(isAppHostedUrl('file:///etc/passwd'), false);
  assert.equal(isAppHostedUrl('javascript:alert(1)'), false);
  assert.equal(isAppHostedUrl('not a URL'), false);
});

test('notification permission is limited to Messenger and Facebook', () => {
  assert.equal(isMessengerUrl('https://www.facebook.com/messages/'), true);
  assert.equal(isMessengerUrl('https://www.messenger.com/'), true);
  assert.equal(isMessengerUrl('https://accounts.google.com/'), false);
  assert.equal(isMessengerUrl('https://www.facebook.com.evil.example/'), false);
});

test('image downloads are HTTPS-only and limited to Facebook image hosts', () => {
  assert.equal(isSupportedImageUrl('https://scontent.fbcdn.net/image.jpg'), true);
  assert.equal(isSupportedImageUrl('https://scontent.fbsbx.com/image.jpg'), true);
  assert.equal(isSupportedImageUrl('https://www.facebook.com/image.jpg'), true);
  assert.equal(isSupportedImageUrl('http://scontent.fbcdn.net/image.jpg'), false);
  assert.equal(isSupportedImageUrl('https://localhost/image.jpg'), false);
  assert.equal(isSupportedImageUrl('https://127.0.0.1/image.jpg'), false);
  assert.equal(isSupportedImageUrl('https://example.com/image.jpg'), false);
  assert.equal(isSupportedImageUrl('https://user:pass@scontent.fbcdn.net/image.jpg'), false);
  assert.equal(isSupportedImageUrl('https://scontent.fbcdn.net.evil.example/image.jpg'), false);
});

test('external navigation excludes executable and local schemes', () => {
  assert.equal(isSafeExternalUrl('https://example.com/article'), true);
  assert.equal(isSafeExternalUrl('http://example.com/legacy'), true);
  assert.equal(isSafeExternalUrl('mailto:person@example.com'), true);
  assert.equal(isSafeExternalUrl('file:///Users/leo/document.txt'), false);
  assert.equal(isSafeExternalUrl('javascript:alert(1)'), false);
  assert.equal(isSafeExternalUrl('data:text/html,hello'), false);
  assert.equal(isSafeExternalUrl('fb://profile'), false);
});
