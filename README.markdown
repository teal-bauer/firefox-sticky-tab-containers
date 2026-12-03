# Sticky Tab Containers

Firefox extension that opens new tabs in the container of the tab you opened them from. Press Ctrl+T (or click +) while on a Work tab and the page you load opens in Work; do the same from a tab without a container and it stays without one.

This is a fork of [Sticky Window Containers](https://github.com/chronakis/firefox-sticky-window-containers), which takes the container from the first tab in the window. Upstream has had no changes since 2021.

## Differences from upstream

- New tabs take the container of the tab that was active when they were opened, not the window's first tab.
- Only tabs opened as a new tab page are changed. Links from other applications, tabs opened by other extensions, and "Reopen in Container" keep the container Firefox gave them. Upstream issues 14 and 17.
- The reopened tab stays in its window instead of jumping to the focused one. Upstream issue 19.
- Sites assigned to a container in Multi-Account Containers are left to it, so they no longer open twice. Upstream issue 15.
- Optional: links from other applications take the container of the tab that was in front in the window Firefox opens them in. Off by default; turn it on in the add-on's preferences. Such links are recognized by arriving while Firefox is in the background and without an originating page or extension, which keeps bookmarks, Reopen in Container and tabs opened by other extensions out.

Multi-Account Containers is not required.

## Links from other applications

Since version 120, Firefox picks a container for links from other applications by itself: the container with the most open tabs on the link's site wins. That guess happens before this add-on sees the tab, and the add-on leaves the result alone. To have such links always arrive without a container (and, with the option above, follow the tab in front instead), set `browser.link.force_default_user_context_id_for_external_opens` to `true` in `about:config`.

## Tests

`test/e2e.py` drives a real Firefox through geckodriver and checks the behaviors above. See the docstring for how to run it.

## Credits

Based on [Sticky Window Containers](https://github.com/chronakis/firefox-sticky-window-containers) by Yiannis Chronakis, itself based on [Sticky Containers](https://github.com/kemayo/firefox-sticky-containers) by kemayo. MPL-2.0.
