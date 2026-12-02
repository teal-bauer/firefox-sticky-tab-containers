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

// Only tabs the user opened as a new tab page (Ctrl+T, + button) inherit a
// container. Links handed over by other applications start in an about:blank
// tab and are left alone, as are tabs opened from links (they have an opener).
browser.webNavigation.onBeforeNavigate.addListener(async details => {
  if (details.frameId != 0 || details.tabId == abandonedTabId || isPrivilegedURL(details.url)) {
    return;
  }

  const tab = await browser.tabs.get(details.tabId);
  if (
    tab.url != 'about:newtab'
    || tab.openerTabId != undefined
    || tab.cookieStoreId != defaultCookieStoreId
    || tab.title == 'Customize Firefox'
  ) {
    return;
  }

  const active = activeTabs.get(tab.windowId);
  if (!active || active.current != tab.id || active.previous == undefined) {
    return;
  }

  let source;
  try {
    source = await browser.tabs.get(active.previous);
  } catch (e) {
    return;
  }

  const storeId = source.cookieStoreId;
  if (
    storeId == defaultCookieStoreId
    || storeId.startsWith(privateCookieStorePrefix)
    || storeId == await fbCookieStoreId()
  ) {
    return;
  }

  if (await macAssigned(details.url)) {
    return;
  }

  openInDifferentContainer(storeId, tab, details.url);
});
