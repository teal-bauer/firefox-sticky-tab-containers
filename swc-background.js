const blankPages = new Set(['about:blank', 'about:newtab']);
const defaultCookieStoreId = 'firefox-default';
const privateCookieStorePrefix = 'firefox-private';
const FACEBOOK_CONTAINER_NAME = 'Facebook';

let abandonedTabId;
let winCookieMap = {};

/**
 * Returns true if the url is "privileged",
 * that means one of the firefox's internal URLs
 */
const isPrivilegedURL = function(url) {
  return url.startsWith('about:') ||
    url.startsWith('chrome:') ||
    url.startsWith('javascript:') ||
    url.startsWith('data:') ||
    url.startsWith('file:') ||
    url.startsWith('moz-extension:');
  
}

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


//
// Event flow is:
//
// tab.onCreated (tab URL not yet set)
// tab.onActivated
// tab.onUpdated -> status:loading
// webNavigation.onBeforeNavigate -> details.url
// tab.onUpdated -> status:loading + url
// tab.onUpdated -> status:complete


/*
 onCreated ->
  opens a tab with
    a default cookie id 
    a null url

  When not to switch:
  * The tab has a container already (user explicit request)
  * The tab has an operner (ctrl+click)
  * The tab is the customise tab or add ons. (starts with "about:")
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
    console.debug('about:* tab. Skipping')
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


/*
browser.webNavigation.onBeforeNavigate.addListener(details => {
  //console.debug('webNaviagation onBeforeNavigate');
  if (details.tabId == abandonedTabId) {
    console.debug('abandoned tab');
    return;
  }
  if (isPrivilegedURL(details.url)) {
    console.debug("Privileged URL, didn't try containers", details.url);
    return;
  }

  // Get the facebook container cookieStoreId. Could this be moved to the setup phase?
  getFacebookContainerId().then(fbCookieStoreId => {
    browser.tabs.get(details.tabId).then(tab => {
      console.debug('onBeforeNavigate: tab', tab);
      console.debug('blankPages.has(tab.url)', blankPages.has(tab.url));
      console.debug('tab.openerTabId == undefined', tab.openerTabId == undefined);
      console.debug('tab.cookieStoreId', tab.cookieStoreId);
      console.debug('fbCookieStoreId', fbCookieStoreId);
      console.debug('tab.cookieStoreId == defaultCookieStoreId', tab.cookieStoreId == defaultCookieStoreId);
      if(
        // tab will be pre-navigation still, so old URL here:
        blankPages.has(tab.url)
        // if we came from another tab, we should let the normal container inheritance
        // happen without overriding it ourselves
        && tab.openerTabId == undefined
        // ...and nothing else has pushed it out of the default container (e.g. incognito)
        && tab.cookieStoreId == defaultCookieStoreId
        // ...this is the only way to find about customize tab
        && tab.title != 'Customize Firefox'
      ) {
        // It'd be nice if tabs.update worked for this, but it doesn't.
        // TODO: think about the chosen cookie store harder? This works great for new-tab
        // from a container tab, but opening a link from an external handler might grab an
        // unrelated window.
        if (tab.windowId != browser.windows.WINDOW_ID_NONE) {
          browser.tabs.query({windowId: tab.windowId}).then(tabs => {
            console.debug('Window Tab Length', tabs.length);
            console.debug('tabs[0].cookieStoreId', tabs[0].cookieStoreId);
            if (tabs.length > 1 && tabs[0].cookieStoreId != defaultCookieStoreId && tabs[0].cookieStoreId != fbCookieStoreId) {
              console.debug('Updating tab container');
              updateLastCookieStoreId(tabs[0]);
              openInDifferentContainer(lastCookieStoreId, tab, details.url);
            }
            else {
              console.debug('Single Tab Window or first tab is facebook container');
            }
          }, e => console.error(e));
        }
        else {
          console.debug('WINDOW_ID_NONE');
        }
      }
    }, e => console.error(e));
  }); // Query contexts
});
*/
