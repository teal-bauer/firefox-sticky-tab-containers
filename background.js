const blankPages = new Set(['about:blank', 'about:newtab']);
const defaultCookieStoreId = 'firefox-default';
const privateCookieStorePrefix = 'firefox-private';
const FACEBOOK_CONTAINER_NAME = 'Facebook';
const addOnPageRegEx = /^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}\/.*$/;

let abandonedTabId;
let winCookieMap = {};


function getWindowConfiguredId(windowId) {
  return winCookieMap[windowId];
}

/**
 * Reurns a thenable with the facebookid or null
 * e.g.: getFacebookContainerId().then(fbid => console.log('fbid', fbid));
 */
function getFacebookContainerId() {
  return browser.contextualIdentities.query({name: FACEBOOK_CONTAINER_NAME}).then(
    contexts => {
      if (contexts.length > 0)
        return contexts[0].cookieStoreId;
      else
        return null;
    },
    error => {
      console.log('error obtaining fb context', error);
      return null;
    });
}

/**
 * Accepts the default cookie store id for the window from the configuration page
 */
function setWindowCookieStoreId(windowId, cookieStoreId) {
    browser.windows.get(windowId).then(w => {
      console.debug('setting cookie store id', windowId, cookieStoreId);
      winCookieMap[windowId] = cookieStoreId;
  });
}

/**
 * Returns a thenable with the configured cookie store id from this window
 */
function getWindowCookieStoreId(windowId) {
    return browser.windows.get(windowId).then(w => {
      let windowCookieStoreId = winCookieMap[windowId];
      if (windowCookieStoreId && !windowCookieStoreId.startsWith('__')) { // This means we will be using the first tab
        console.debug('cookie store id found in window', windowCookieStoreId);
        return windowCookieStoreId;
      }
      else {
        console.debug('cookie store id from first tabl');
        return getFirstTabCookieStoreId(windowId);
      }
    });
}


/**
 * Returns a thenable with the first tab's cookie store id
 */
function getFirstTabCookieStoreId(windowId) {
    return browser.tabs.query({windowId: windowId}).then(tabs => {
      return tabs[0].cookieStoreId;
    },
    error => {
      console.error(error);
      return null;
    });
}

/**
 * Switch a tab to a new container
 */
const switchToContainer = function(cookieStoreId, tab) {
  const tabProperties = {
    active: true,
    cookieStoreId: cookieStoreId,
    index: tab.index + 1,
    openerTabId: tab.openerTabId
  };

  console.log('switchToContainer', tabProperties);

  // TODO: this isn't ideal, as it causes a flicker when creating the tab, and
  // breaks the normal close-tab stack. However, I can't see a way to change
  // the cookieStore without making a new tab, or to hook in at the pre-tab-
  // opening stage.
  browser.tabs.create(tabProperties);
  browser.tabs.remove(tab.id);
  abandonedTabId = tab.id; // TODO: verify if this is needed or not
};


// browser.tabs.onUpdated.addListener(tabId => {
//   browser.tabs.get(tabId).then(tab => console.debug('tab onUpdated', tab.favIconUrl, tab));
// });

/*
 onCreated ->
  opens a tab with
    a default cookie id 
    a null url

When not to switch:
  * The tab has a container already (user explicit request)
  * The tab has an operner (ctrl+click)
  * Customize tab: url: about:blank and faviconUrl starting with "chrome://" (title sensitive to locale)
  * Preferences, addons, specific addon:
    - All pages that title starts with "about:" and url is "about:blank"
  * Showing a page from an addon:
    url: "about:blank"
    title matches: "a3e4937e-2a55-4609-b049-6d7fb32034fd/"
*/

browser.tabs.onCreated.addListener(tab => {
  console.debug('tab onCreated', tab);

  if (tab.favIconUrl != undefined && tab.favIconUrl.includes('customize.svg')) {
    console.debug('Customize tab. Skipping')
    return;
  } 
  if (tab.cookieStoreId != defaultCookieStoreId) {
    console.debug('Already has container. Skipping')
    return;
  }
  if (tab.openerTabId != undefined) {
    console.debug('Has an openerTabId. Skipping')
    return;
  }
  if (tab.title.startsWith('about:')) {
    console.debug('prefernces tab. title starts with "about:". Skipping')
    return;
  }
  if (addOnPageRegEx.test(tab.title)) {
    console.debug('title matches add-on page. Skipping')
    return;
  }

  // Get the default window cookie store id and switch the tab
  getWindowCookieStoreId(tab.windowId).then(windowCookieStoreId => {
    // Do checks here
    if (tab.cookieStoreId != windowCookieStoreId)
      switchToContainer(windowCookieStoreId, tab);
    else
      console.debug("Tab matches window cooki store id. Skipping");
  });
});


/**
 * Show installed and updated pages
 */
browser.runtime.onInstalled.addListener(async ({ reason, temporary }) => {
  //if (temporary) return; // skip during development
  switch (reason) {
    case "install":
      {
        const url = browser.runtime.getURL("views/installed.html");
        console.log(url);
        await browser.tabs.create({ url });
        // or: await browser.windows.create({ url, type: "popup", height: 600, width: 600, });
      }
      break;
    case "update":
      {
        const url = browser.runtime.getURL("views/updated.html");
        console.log(url);
        await browser.tabs.create({ url });
        // or: await browser.windows.create({ url, type: "popup", height: 600, width: 600, });
      }
      break;
  }
});
