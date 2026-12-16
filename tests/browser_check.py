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
from test_server import FakeCore, row, s
import json

with TemporaryDirectory() as root, patch.object(s, "INGRESS", "127.0.0.1"), sync_playwright() as pw:
    ha = FakeCore()
    ha.states.extend(row('fixture_'+str(i), 'rgb', 'unavailable' if i<6 else 'off') for i in range(29))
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
    # Fresh preview-only install, with the same count as a multi-integration home.
    http.studio.preview = True
    page.goto("http://127.0.0.1:%d/" % http.server_port)
    page.wait_for_selector("#saved:has-text('31 color · 24 available · 0 linked here')")
    assert page.is_visible("#linkFirst") and not page.is_visible("#stream")
    assert page.locator("#members .member").count()==0
    assert page.locator("#haLights").bounding_box()["height"] < 50
    page.click("nav button:text('Devices')")
    page.wait_for_selector("#foundList:has-text('light.wall')")
    assert page.locator(".foundDevice").count()==31
    assert "Color · XY" in page.inner_text("#foundList")
    assert "light.lamp" not in page.inner_text("#foundList")
    page.check("#managerWhite")
    assert page.locator(".foundDevice").count()==33
    assert "light.porch" not in page.inner_text("#foundList")
    assert "light.lamp" in page.inner_text("#foundList")
    page.uncheck("#managerWhite")
    assert page.locator("#deviceCards article").count()==0
    page.locator(".foundDevice").filter(has_text='light.wall').click()
    page.wait_for_selector("#saved:has-text('1 linked here')")
    assert page.is_hidden("#stream") and not ha.calls
    page.close()
    # Upgrade an auto-saved sample room. No manual clearing should be needed.
    other=path / 'upgrade'
    http.studio = s.Studio(other,ha)
    http.studio.preview = False
    s.LOG.setLevel("DEBUG")
    draft=Path(__file__).with_name("legacy-draft.json").read_text()
    http.studio.workspace({"rev":0,"data":{"ledDraft2":json.dumps(json.loads(draft),separators=(",",":"))}})
    page = browser.new_page(viewport={"width":390,"height":844}, has_touch=True, is_mobile=True)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(5000)
    page.goto("http://127.0.0.1:%d/" % http.server_port)
    page.wait_for_selector("#saved:has-text('31 color')")
    page.wait_for_selector("#linkFirst")
    assert page.locator("#members .member").count()==0
    page.click("#linkFirst")
    assert page.locator(".haLight").count()==31
    page.check("#pickerWhite")
    assert page.locator(".haLight").count()==33
    assert "light.porch" not in page.inner_text("#rows")
    page.fill("#findLight","light.wall")
    page.locator(".haLight").filter(has_text="light.wall").locator("input").check()
    page.uncheck("#pickerWhite")
    page.fill("#findLight","")
    assert page.locator(".haLight input:checked").count()==1
    page.click("#addSelected")
    assert page.locator("#members .member").count()==1
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    page.click("#toolbar .primary")
    page.fill("#name","Test scene")
    page.click("#saveForm .primary")
    page.wait_for_selector("#toast:has-text('Scene saved')")
    page.reload()
    page.wait_for_selector("#saved:has-text('31 color')")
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
    print("Passed fresh and upgraded mobile layouts, color filtering, switch exclusion, discovery, linking, save, reload, frame apply, logs, background playback after closing tab, reconnect, stop and scenes")
