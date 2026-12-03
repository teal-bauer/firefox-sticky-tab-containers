const defaultCookieStoreId = 'firefox-default';
const privateCookieStorePrefix = 'firefox-private';

// This is borrowed from the facebook container extension, background.js
const FACEBOOK_CONTAINER_NAME = 'Facebook';

let abandonedTabId;

// windowId -> {current, previous} active tab ids. A new tab is activated before
// it navigates, so "previous" is the tab the user opened it from.
const activeTabs = new Map();

browser.tabs.onActivated.addListener(({tabId, previousTabId, windowId}) => {
  activeTabs.set(windowId, {current: tabId, previous: previousTabId});
});
browser.windows.onRemoved.addListener(windowId => activeTabs.delete(windowId));

// Optional: links from other applications take the container of the tab that
// was in front in the window Firefox opens them in.
let followForExternalLinks = false;
browser.storage.sync.get({externalLinks: false}).then(s => {
  followForExternalLinks = s.externalLinks;
});
browser.storage.onChanged.addListener(changes => {
  if (changes.externalLinks) followForExternalLinks = changes.externalLinks.newValue;
});

// Links from other applications arrive while no Firefox window has focus, or
// right as Firefox raises a window for them, which tells them apart from
// bookmarks opened in a new tab. Their request also has no origin, which rules
// out Reopen in Container (origin: the page) and tabs opened by extensions
// (origin: moz-extension://) regardless of focus.
const EXTERNAL_FOCUS_WINDOW_MS = 1000;
let firefoxFocused = true;
let focusRegainedAt = 0;

browser.windows.getLastFocused().then(w => {
  firefoxFocused = w.focused;
});
browser.windows.onFocusChanged.addListener(windowId => {
  if (windowId == browser.windows.WINDOW_ID_NONE) {
    firefoxFocused = false;
  } else {
    if (!firefoxFocused) focusRegainedAt = Date.now();
    firefoxFocused = true;
  }
});

// Tabs created while Firefox was in the background. Their first request
// decides; the flag expires so it cannot apply to a later navigation.
const externalCandidates = new Set();
browser.tabs.onCreated.addListener(tab => {
  if (!firefoxFocused || Date.now() - focusRegainedAt < EXTERNAL_FOCUS_WINDOW_MS) {
    externalCandidates.add(tab.id);
    setTimeout(() => externalCandidates.delete(tab.id), 5000);
  }
});

const openInDifferentContainer = function(cookieStoreId, tab, url) {
  const tabProperties = {
    active: true,
    cookieStoreId: cookieStoreId,
    index: tab.index + 1,
    openerTabId: tab.openerTabId,
    url: url,
    windowId: tab.windowId
  };

  console.debug('openInDifferentContainer', tabProperties);

  browser.tabs.create(tabProperties);
  browser.tabs.remove(tab.id);
  abandonedTabId = tab.id;
};

const isPrivilegedURL = function(url) {
  return url.startsWith('about:') ||
    url.startsWith('chrome:') ||
    url.startsWith('javascript:') ||
    url.startsWith('data:') ||
    url.startsWith('file:') ||
    url.startsWith('moz-extension:');
};

// Multi-Account Containers reopens tabs for sites assigned to a container.
// Reopening them here as well would leave two tabs behind.
const macAssigned = async function(url) {
  try {
    return Boolean(await browser.runtime.sendMessage('@testpilot-containers', {method: 'getAssignment', url}));
  } catch (e) {
    // Multi-Account Containers is not installed or disabled.
    return false;
  }
};

const fbCookieStoreId = function() {
  return browser.contextualIdentities.query({name: FACEBOOK_CONTAINER_NAME}).then(
    contexts => contexts.length > 0 ? contexts[0].cookieStoreId : null,
    () => null
  );
};

// Container of the tab that was in front before this tab was activated, or
// null if there is nothing to inherit.
const sourceContainer = async function(tab) {
  const active = activeTabs.get(tab.windowId);
  if (!active || active.current != tab.id || active.previous == undefined) {
    return null;
  }

  let source;
  try {
    source = await browser.tabs.get(active.previous);
  } catch (e) {
    return null;
  }

  const storeId = source.cookieStoreId;
  if (
    storeId == defaultCookieStoreId
    || storeId.startsWith(privateCookieStorePrefix)
    || storeId == await fbCookieStoreId()
  ) {
    return null;
  }
  return storeId;
};

const inherit = async function(tab, url) {
  if (tab.openerTabId != undefined || tab.cookieStoreId != defaultCookieStoreId) {
    return;
  }
  const storeId = await sourceContainer(tab);
  if (!storeId || await macAssigned(url)) {
    return;
  }
  openInDifferentContainer(storeId, tab, url);
};

// Tabs the user opened as a new tab page (Ctrl+T, + button) inherit a
// container. Other tabs created with a URL (Reopen in Container, other
// extensions, bookmarks, links from other applications unless the option is
// on) and tabs opened from links (they have an opener) are left alone.
browser.webNavigation.onBeforeNavigate.addListener(async details => {
  if (details.frameId != 0 || details.tabId == abandonedTabId || isPrivilegedURL(details.url)) {
    return;
  }
  const tab = await browser.tabs.get(details.tabId);
  if (tab.url == 'about:newtab' && tab.title != 'Customize Firefox') {
    await inherit(tab, details.url);
  }
});

// Links from other applications are decided on the request, the only event
// that carries the origin. Firefox may already report the requested URL as the
// tab's URL by then.
browser.webRequest.onBeforeRequest.addListener(async details => {
  if (!externalCandidates.delete(details.tabId) || !followForExternalLinks || details.originUrl) {
    return;
  }
  const tab = await browser.tabs.get(details.tabId);
  if (tab.url == 'about:blank' || tab.url == details.url) {
    await inherit(tab, details.url);
  }
}, {urls: ['<all_urls>'], types: ['main_frame']});
