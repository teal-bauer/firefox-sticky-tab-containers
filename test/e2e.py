"""End-to-end checks in a real Firefox.

Needs a Firefox build and geckodriver (paths in FIREFOX and GECKODRIVER) and,
for the Multi-Account Containers checks, its .xpi. The external-link checks
need real focus changes, so set WINDOW_MANAGER to a window manager command
(e.g. openbox) when running under Xvfb:

    xvfb-run -a uv run --with selenium python test/e2e.py web-ext-artifacts/addon.zip --mac multi-account-containers.xpi
"""
import argparse
import json
import tempfile
import zipfile
import http.server
import os
import subprocess
import sys
import threading
import time

from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

FIREFOX = os.environ["FIREFOX"]
GECKODRIVER = os.environ["GECKODRIVER"]
WORK, BANKING = 2, 3

CHROME_HELPERS = """
const sys = Services.scriptSecurityManager.getSystemPrincipal();
const wins = () => Array.from(Services.wm.getEnumerator('navigator:browser'));
"""


class Quiet(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        body = f"<title>{self.path}</title>page {self.path}".encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def serve():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Quiet)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{srv.server_address[1]}"


HELPER_ID = "tab-opener@test"


def helper_addon():
    """A second extension that opens a tab on request after a delay."""
    path = os.path.join(tempfile.mkdtemp(), "helper.zip")
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("manifest.json", json.dumps({
            "manifest_version": 2, "name": "tab opener", "version": "1",
            "browser_specific_settings": {"gecko": {"id": HELPER_ID}},
            "background": {"scripts": ["bg.js"]}, "permissions": ["tabs"]}))
        z.writestr("bg.js", """
            browser.runtime.onMessage.addListener(m => {
              setTimeout(() => browser.tabs.create({url: m.url}), m.delay);
            });""")
    return path


class Browser:
    def __init__(self, addon, mac):
        self.wm = None
        if os.environ.get("WINDOW_MANAGER"):
            self.wm = subprocess.Popen(os.environ["WINDOW_MANAGER"].split())
            time.sleep(1.0)
        opts = Options()
        opts.binary_location = FIREFOX
        opts.set_preference("privacy.userContext.enabled", True)
        opts.set_preference("browser.link.open_newwindow", 3)
        opts.set_preference("browser.tabs.warnOnClose", False)
        # Firefox otherwise picks a container for external links from open tabs
        # on the same host, which would mask what the add-on does.
        opts.set_preference("browser.link.force_default_user_context_id_for_external_opens", True)
        # WebDriver turns this on, which hides OS focus changes from Firefox.
        opts.set_preference("focusmanager.testmode", False)
        self.d = webdriver.Firefox(options=opts, service=Service(GECKODRIVER, service_args=["--allow-system-access"]))
        if mac:
            self.d.install_addon(mac)
        self.d.install_addon(addon, temporary=True)
        self.d.install_addon(helper_addon(), temporary=True)
        self.profile = self.d.capabilities["moz:profile"]
        time.sleep(1.5)

    def chrome(self, js, *args):
        with self.d.context(self.d.CONTEXT_CHROME):
            return self.d.execute_script(CHROME_HELPERS + js, *args)

    def new_window(self):
        self.chrome("OpenBrowserWindow();")
        time.sleep(1.0)
        return self.chrome("return wins().length - 1;")

    def focus(self, win):
        self.chrome("wins()[arguments[0]].focus();", win)
        time.sleep(0.5)

    def open_tab(self, win, url, ctx):
        """A tab opened directly in a container, like the container + menu."""
        self.chrome("""
            const w = wins()[arguments[0]];
            w.gBrowser.selectedTab = w.gBrowser.addTab(arguments[1], {userContextId: arguments[2], triggeringPrincipal: sys});
        """, win, url, ctx)
        time.sleep(0.8)

    def select(self, win, index):
        self.chrome("const w = wins()[arguments[0]]; w.gBrowser.selectedTab = w.gBrowser.tabs[arguments[1]];", win, index)
        time.sleep(0.3)

    def ctrl_t_and_type(self, win, url):
        """Ctrl+T, then type a URL in the address bar and press Enter."""
        self.chrome("wins()[arguments[0]].BrowserCommands.openTab();", win)
        time.sleep(0.6)
        self.chrome("""
            const w = wins()[arguments[0]];
            w.gURLBar.focus();
            w.gURLBar.value = arguments[1];
            w.gURLBar.handleCommand();
        """, win, url)
        time.sleep(1.5)

    def reopen_in(self, win, url, ctx):
        """What "Reopen in Container" and other extensions do: a new tab created with a URL."""
        self.chrome("""
            const w = wins()[arguments[0]];
            w.gBrowser.selectedTab = w.gBrowser.addTab(arguments[1], {userContextId: arguments[2], triggeringPrincipal: sys, index: w.gBrowser.selectedTab._tPos + 1});
        """, win, url, ctx)
        time.sleep(1.5)

    def blur(self):
        """Give X input focus to another application's window."""
        if not getattr(self, "other_app", None):
            self.other_app = subprocess.Popen(["xmessage", "-title", "otherapp", "other app"])
            time.sleep(1.0)
        wid = subprocess.run(["xdotool", "search", "--onlyvisible", "--name", "^otherapp$"],
                             capture_output=True, text=True, check=True).stdout.split()[0]
        subprocess.run(["xdotool", "windowactivate", "--sync", wid], check=True)
        time.sleep(0.8)

    def set_option(self, name, value):
        uuid = self.chrome("""
            return JSON.parse(Services.prefs.getStringPref('extensions.webextensions.uuids'))['sticky-window-containers@teal.is'];
        """)
        self.d.switch_to.window(self.d.window_handles[0])
        self.d.switch_to.new_window("tab")
        self.d.get(f"moz-extension://{uuid}/options.html")
        self.d.execute_async_script("""
            const [name, value, done] = arguments;
            browser.storage.sync.set({[name]: value}).then(() => done());
        """, name, value)
        self.d.close()
        self.d.switch_to.window(self.d.window_handles[0])
        time.sleep(0.5)

    def extension_opens_later(self, url, delay_ms):
        """Have another extension open a tab after delay_ms."""
        uuid = self.chrome("""
            return JSON.parse(Services.prefs.getStringPref('extensions.webextensions.uuids'))[arguments[0]];
        """, HELPER_ID)
        self.d.switch_to.window(self.d.window_handles[0])
        self.d.switch_to.new_window("tab")
        self.d.get(f"moz-extension://{uuid}/manifest.json")
        self.d.execute_script("browser.runtime.sendMessage({url: arguments[0], delay: arguments[1]});", url, delay_ms)
        self.d.close()
        self.d.switch_to.window(self.d.window_handles[0])

    def bookmark_in_new_tab(self, win, url):
        """What opening a bookmark or history entry in a new tab does."""
        self.chrome("wins()[arguments[0]].openTrustedLinkIn(arguments[1], 'tab');", win, url)
        time.sleep(1.5)

    def external(self, url):
        """A link handed over by another application, which has focus at the time."""
        self.blur()
        env = dict(os.environ, MOZ_NO_REMOTE="0")
        subprocess.run([FIREFOX, "--profile", self.profile, "--new-tab", url], env=env, check=True, timeout=30)
        time.sleep(2.0)

    def tabs(self):
        return self.chrome("""
            return wins().flatMap((w, wi) => w.gBrowser.tabs.map(t => ({
                win: wi, ctx: t.userContextId, url: t.linkedBrowser.currentURI.spec})));
        """)

    def mac_assign(self, url, ctx):
        """Assign a site to a container through Multi-Account Containers."""
        uuid = self.chrome("""
            return JSON.parse(Services.prefs.getStringPref('extensions.webextensions.uuids'))['@testpilot-containers'];
        """)
        self.d.switch_to.window(self.d.window_handles[0])
        self.d.switch_to.new_window("tab")
        self.d.get(f"moz-extension://{uuid}/popup.html")
        err = self.d.execute_async_script("""
            const [url, ctx, done] = arguments;
            browser.runtime.sendMessage({method: 'setOrRemoveAssignment', tabId: null, url, userContextId: String(ctx), value: false})
              .then(() => done(null), e => done(String(e)));
        """, url, ctx)
        assert err is None, err
        self.d.close()
        self.d.switch_to.window(self.d.window_handles[0])
        time.sleep(0.5)

    def confirm_mac(self):
        """Click "Open in <container>" on the Multi-Account Containers confirmation page."""
        for handle in self.d.window_handles:
            self.d.switch_to.window(handle)
            if "confirm-page.html" in self.d.current_url:
                self.d.find_element("id", "confirm").click()
                break
        else:
            raise AssertionError("no confirmation page")
        time.sleep(2.0)

    def close_all_but_first(self):
        self.chrome("""
            wins().slice(1).forEach(w => w.close());
            const g = wins()[0].gBrowser;
            const keep = g.addTab('about:blank', {triggeringPrincipal: sys});
            g.removeAllTabsBut(keep);
        """)
        time.sleep(1.0)

    def quit(self):
        if getattr(self, "other_app", None):
            self.other_app.kill()
        self.d.quit()
        if self.wm:
            self.wm.kill()


def tabs_for(tabs, url):
    return [t for t in tabs if t["url"] == url]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("addon")
    ap.add_argument("--mac")
    args = ap.parse_args()

    base = serve()
    b = Browser(os.path.abspath(args.addon), args.mac and os.path.abspath(args.mac))
    results = []

    def check(name, cond, detail):
        results.append(cond)
        print(f"{'PASS' if cond else 'FAIL'}  {name}" + ("" if cond else f"\n      {detail}"))

    try:
        # 1. Ctrl+T from a Work tab gives a Work tab.
        b.open_tab(0, f"{base}/work1", WORK)
        b.ctrl_t_and_type(0, f"{base}/typed1")
        t = tabs_for(b.tabs(), f"{base}/typed1")
        check("Ctrl+T from a Work tab opens in Work", len(t) == 1 and t[0]["ctx"] == WORK, t)

        # 2. Ctrl+T from a no-container tab stays without container, even
        #    though the window's first tab is Work.
        b.close_all_but_first()
        b.open_tab(0, f"{base}/work2", WORK)
        b.chrome("const g = wins()[0].gBrowser; g.removeTab(g.tabs[0]);")
        assert b.tabs()[0]["ctx"] == WORK, b.tabs()
        b.open_tab(0, f"{base}/plain2", 0)
        b.ctrl_t_and_type(0, f"{base}/typed2")
        t = tabs_for(b.tabs(), f"{base}/typed2")
        check("Ctrl+T from a no-container tab ignores a Work first tab", len(t) == 1 and t[0]["ctx"] == 0, t)

        # 3. External link in a window whose first tab is Work (upstream issue 17).
        b.external(f"{base}/external3")
        t = tabs_for(b.tabs(), f"{base}/external3")
        check("External link opens without container", len(t) == 1 and t[0]["ctx"] == 0, t)

        # 4. Reopen in No Container from a Work window (upstream issue 14).
        b.reopen_in(0, f"{base}/reopen4", 0)
        t = tabs_for(b.tabs(), f"{base}/reopen4")
        check("Reopen in No Container stays without container", len(t) == 1 and t[0]["ctx"] == 0, t)

        # 5. Replacement tab stays in its window (upstream issue 19).
        b.close_all_but_first()
        b.open_tab(0, f"{base}/work5a", WORK)
        w1 = b.new_window()
        b.open_tab(w1, f"{base}/work5b", WORK)
        b.focus(0)
        b.ctrl_t_and_type(w1, f"{base}/typed5")
        t = tabs_for(b.tabs(), f"{base}/typed5")
        check("Container tab stays in the window it was opened in",
              len(t) == 1 and t[0]["ctx"] == WORK and t[0]["win"] == w1, t)

        # 6. Multi-Account Containers assignment wins without a duplicate tab (upstream issue 15).
        if args.mac:
            b.close_all_but_first()
            other = base.replace("127.0.0.1", "localhost")
            b.mac_assign(f"{other}/assigned6", BANKING)
            b.open_tab(0, f"{base}/work6", WORK)
            b.chrome("const g = wins()[0].gBrowser; g.removeTab(g.tabs[0]);")
            b.ctrl_t_and_type(0, f"{other}/assigned6")
            in_work = [t for t in b.tabs() if "assigned6" in t["url"] and t["ctx"] == WORK]
            check("Site assigned in Multi-Account Containers is not also opened in Work", not in_work, b.tabs())
            b.confirm_mac()
            all_tabs = b.tabs()
            t = [x for x in all_tabs if "assigned6" in x["url"]]
            check("After confirming, the assigned site is open once, in its container",
                  len(t) == 1 and t[0]["ctx"] == BANKING and t[0]["url"] == f"{other}/assigned6", all_tabs)
        # 7. External links with the option on take the container of the tab
        #    in front; Reopen in No Container is still left alone.
        b.close_all_but_first()
        b.open_tab(0, f"{base}/work7", WORK)
        b.external(f"{base}/external7off")
        t = tabs_for(b.tabs(), f"{base}/external7off")
        check("Option off: external link from a Work tab opens without container", len(t) == 1 and t[0]["ctx"] == 0, t)

        b.set_option("externalLinks", True)
        b.select(0, 1)
        b.external(f"{base}/external7on")
        t = tabs_for(b.tabs(), f"{base}/external7on")
        check("Option on: external link takes the container of the tab in front", len(t) == 1 and t[0]["ctx"] == WORK, t)

        b.focus(0)
        b.select(0, 1)
        b.reopen_in(0, f"{base}/reopen7", 0)
        t = tabs_for(b.tabs(), f"{base}/reopen7")
        check("Option on: Reopen in No Container still stays without container", len(t) == 1 and t[0]["ctx"] == 0, t)

        b.select(0, 1)
        b.bookmark_in_new_tab(0, f"{base}/bookmark7")
        t = tabs_for(b.tabs(), f"{base}/bookmark7")
        check("Option on: bookmark opened in a new tab stays without container", len(t) == 1 and t[0]["ctx"] == 0, t)

        b.select(0, 1)
        b.extension_opens_later(f"{base}/extension7", 2500)
        b.select(0, 1)
        assert b.tabs()[1]["ctx"] == WORK, b.tabs()
        b.blur()
        time.sleep(3.0)
        t = tabs_for(b.tabs(), f"{base}/extension7")
        check("Option on: tab opened by another extension while Firefox is in the background stays without container",
              len(t) == 1 and t[0]["ctx"] == 0, t)

        b.focus(0)
        # Tabs opened within a second of Firefox regaining focus may count as
        # external; a user switching back and opening one that fast is rare.
        time.sleep(1.2)
        b.open_tab(0, f"{base}/plain7", 0)
        b.external(f"{base}/external7plain")
        t = tabs_for(b.tabs(), f"{base}/external7plain")
        check("Option on: external link from a no-container tab opens without container", len(t) == 1 and t[0]["ctx"] == 0, t)
    finally:
        b.quit()

    print(f"{sum(results)}/{len(results)} passed")
    sys.exit(0 if all(results) else 1)


if __name__ == "__main__":
    main()
