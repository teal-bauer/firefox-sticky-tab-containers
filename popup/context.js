const FACEBOOK_CONTAINER_NAME = 'Facebook';
let div = document.getElementById('identity-list');


// Initialise
browser.windows.getCurrent().then(w => {
  browser.runtime.getBackgroundPage().then(
    p => {
      let configuredId = p.getWindowConfiguredId(w.id);
      if (!configuredId)
        configuredId = "__first-tab";
      console.debug('configuredId', configuredId);
      buildPage(configuredId);  
    },
    e => {
      console.error('Error getting getBackgroundPage', e);
  });
});

function identityHandler(event) {
  console.log('opt click', event);
  browser.windows.getCurrent().then(w => {
    browser.runtime.getBackgroundPage().then(
      p => {
        console.debug('windowid', w.id, 'cookiestoreid', event.target.value);
        p.setWindowCookieStoreId(w.id, event.target.value);
      },
      e => {
        console.error('Error getting getBackgroundPage', e);
    });
  });
}

function createIdentityRow(name, cookieStoreId, color, configuredId) {
  let row = document.createElement('div');
  row.className = 'identityrow';

  let radio = document.createElement('input');
  radio.type = 'radio';
  radio.name = 'identity-radio';
  radio.id = cookieStoreId;
  radio.value = cookieStoreId;
  radio.addEventListener('click', identityHandler);
  radio.checked = (cookieStoreId == configuredId);

  let label = document.createElement('label');
  label.htmlFor = cookieStoreId;

  label.innerText = name;
  label.style = `color: ${color}`;

  row.appendChild(radio);
  row.appendChild(label);
  return row;  
}

function buildPage(configuredId) {
  if (browser.contextualIdentities === undefined) {
    div.innerText = 'browser.contextualIdentities not available. Check that the privacy.userContext.enabled pref is set to true, and reload the add-on.';
  }
  else {
    browser.contextualIdentities.query({})
      .then((identities) => {
        if (!identities.length) {
          div.innerText = 'No identities returned from the API.';
          return;
        }

        div.appendChild(createIdentityRow('Match first tab', '__first-tab', 'black', configuredId));
        div.appendChild(createIdentityRow('No container', 'firefox-default', 'black', configuredId));

       for (let identity of identities) {
         console.debug('identity', identity);
         if (identity.name != FACEBOOK_CONTAINER_NAME)
          div.appendChild(createIdentityRow(identity.name, identity.cookieStoreId, identity.color, configuredId));
       }
    });
  }
}