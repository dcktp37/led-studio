"""Optional mobile browser test using local Chromium, Playwright and a fake HA instance."""
import os
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from unittest.mock import patch
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from test_server import FakeCore, s

with TemporaryDirectory() as root, patch.object(s, "INGRESS", "127.0.0.1"), sync_playwright() as pw:
    ha = FakeCore()
    path = Path(root)
    (path / 'options.json').write_text('{"preview_only":false,"log_level":"debug"}')
    http = s.ThreadingHTTPServer(("127.0.0.1", 0), s.Handler)
    http.studio = s.Studio(path, ha)
    Thread(target=http.serve_forever, daemon=True).start()
    browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM"))
    page = browser.new_page(viewport={"width":390,"height":844}, has_touch=True, is_mobile=True)
    errors = []
    page.set_default_timeout(4000)
    page.on("pageerror", lambda e: (errors.append(str(e)),print("Page error", e.stack)))
    page.goto("http://127.0.0.1:%d/" % http.server_port)
    page.wait_for_selector("#saved:has-text('5 found')")
    page.click("#clear")
    page.click("text=Start blank")
    page.click("#haLights")
    page.locator(".haLight").filter(has_text="light.wall").locator("input").check()
    page.click("#addSelected")
    page.click("#toolbar .primary")
    page.fill("#name","Test scene")
    page.click("#saveForm .primary")
    page.wait_for_selector("#toast:has-text('Scene saved')")
    page.reload()
    page.wait_for_selector("#saved:has-text('5 found')")
    page.wait_for_selector("#members:has-text('Fixture & <wall>')")
    assert not ha.calls
    page.click("#applyNow")
    page.click("#sendNow")
    page.wait_for_selector("#modal:has-text('1 of 1')")
    assert len(ha.calls)==1 and ha.calls[0][1]["entity_id"]=="light.wall"
    page.click("#modal .secondary")
    page.wait_for_selector("#logLines:has-text('service_accepted')")
    page.click("#modal .icon")
    page.click("#stream")
    assert page.is_disabled("#playNow")
    page.locator("#rateList select").select_option("500")
    page.click("#playNow")
    page.wait_for_selector("#playStatus")
    page.close()
    previous = len(ha.calls)
    time.sleep(1.25)
    assert len(ha.calls)>previous, "No commands after closing the UI"
    page = browser.new_page(viewport={"width":390,"height":844}, has_touch=True, is_mobile=True)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(5000)
    page.goto("http://127.0.0.1:%d/" % http.server_port)
    page.wait_for_selector("#playStatus")
    page.click("#playing")
    page.wait_for_selector("#playStats:has-text('light.wall')")
    page.click("#modal .icon")
    page.click("#stopStream")
    page.wait_for_selector("#playStatus",state="hidden")
    assert not http.studio.playback_status()["active"]
    page.click("nav button:text('Scenes')")
    page.wait_for_selector("#other:has-text('Test scene')")
    assert not errors, errors
    browser.close()
    http.shutdown()
    http.server_close()
    print("Passed mobile discovery, linking, save, reload, frame apply, logs, background playback after closing tab, reconnect, stop and scenes")
