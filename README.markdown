# Sticky Window Containers (fork)

Firefox extension that opens new tabs in the container of the tab you opened them from. Press Ctrl+T (or click +) while on a Work tab and the page you load opens in Work; do the same from a tab without a container and it stays without one.

This is a fork of [chronakis/firefox-sticky-window-containers](https://github.com/chronakis/firefox-sticky-window-containers), which takes the container from the first tab in the window. Upstream has had no changes since 2021.

## Differences from upstream

- New tabs take the container of the tab that was active when they were opened, not the window's first tab.
- Only tabs opened as a new tab page are changed. Links from other applications, tabs opened by other extensions, and "Reopen in Container" keep the container Firefox gave them. Upstream issues 14 and 17.
- The reopened tab stays in its window instead of jumping to the focused one. Upstream issue 19.
- Sites assigned to a container in Multi-Account Containers are left to it, so they no longer open twice. Upstream issue 15.

Multi-Account Containers is not required.

## Tests

`test/e2e.py` drives a real Firefox through geckodriver and checks the behaviors above. See the docstring for how to run it.

## Credits

Based on [Sticky Window Containers](https://github.com/chronakis/firefox-sticky-window-containers) by Yiannis Chronakis, itself based on [Sticky Containers](https://github.com/kemayo/firefox-sticky-containers) by kemayo. MPL-2.0.
