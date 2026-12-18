const APP_HOSTS = [
  'facebook.com',
  'messenger.com',
  'fb.com',
  'fbcdn.net',
  'google.com',
];

const MESSENGER_HOSTS = ['facebook.com', 'messenger.com'];
const IMAGE_HOSTS = ['facebook.com', 'messenger.com', 'fb.com', 'fbcdn.net', 'fbsbx.com'];

function matchesHostname(hostname, domain) {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

function matchesAnyHostname(url, domains) {
  return domains.some((domain) => matchesHostname(url.hostname, domain));
}

function parseUrl(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isAppHostedUrl(value) {
  const url = parseUrl(value);
  return Boolean(
    url &&
    url.protocol === 'https:' &&
    matchesAnyHostname(url, APP_HOSTS)
  );
}

function isMessengerUrl(value) {
  const url = parseUrl(value);
  return Boolean(
    url &&
    url.protocol === 'https:' &&
    matchesAnyHostname(url, MESSENGER_HOSTS)
  );
}

function isSafeExternalUrl(value) {
  const url = parseUrl(value);
  return Boolean(
    url &&
    ['https:', 'http:', 'mailto:'].includes(url.protocol)
  );
}

function isSupportedImageUrl(value) {
  const url = parseUrl(value);
  return Boolean(
    url &&
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    matchesAnyHostname(url, IMAGE_HOSTS)
  );
}

module.exports = {
  isAppHostedUrl,
  isMessengerUrl,
  isSafeExternalUrl,
  isSupportedImageUrl,
};
