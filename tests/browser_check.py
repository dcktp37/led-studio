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
from test_playback import FakeCompanion
from test_server import FakeCore, row, s
import json

with TemporaryDirectory() as root, patch.object(s, "INGRESS", "127.0.0.1"), patch.object(s.govee, "discover", return_value={}), sync_playwright() as pw:
    ha = FakeCore()
    ha.states.extend(row('fixture_'+str(i), 'rgb', 'unavailable' if i<6 else 'off') for i in range(29))
    ha.models = [["light.fixture_8","Outdoor Wall Light","H7075"]]
    path = Path(root)
    http = s.ThreadingHTTPServer(("127.0.0.1", 0), s.Handler)

    def launch(folder, core, preview=False):
        """Swap in another app. Its player keeps running, so stop the last one."""
        if hasattr(http, "studio"):
            http.studio.close()
        (path / folder).mkdir(exist_ok=True)
        (path / folder / 'options.json').write_text(json.dumps({"preview_only":preview,"log_level":"debug"}))
        http.studio = s.Studio(path / folder, core)
        http.studio.begin()

    # Fresh preview-only install, with the same count as a multi-integration home.
    launch('fresh', ha, preview=True)
    Thread(target=http.serve_forever, daemon=True).start()
    browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM"))
    page = browser.new_page(viewport={"width":390,"height":844}, has_touch=True, is_mobile=True)
    errors = []
    page.set_default_timeout(4000)
    page.on("pageerror", lambda e: (errors.append(str(e)),print("Page error", e.stack)))
    page.goto("http://127.0.0.1:%d/" % http.server_port)
    page.wait_for_selector("#saved:has-text('0 scanned · 31 manual · 0 linked here')")
    assert page.is_visible("#linkFirst") and not page.is_visible("#stream")
    assert page.locator("#members .member").count()==0
    assert page.locator("#haLights").bounding_box()["height"] < 50
    page.click("nav button:text('Devices')")
    page.click("#manualPicker")
    page.wait_for_selector("#rows:has-text('light.wall')")
    assert page.locator(".haLight").count()==31
    assert "Color · XY" in page.inner_text("#rows")
    assert "light.lamp" not in page.inner_text("#rows")
    page.check("#pickerWhite")
    assert page.locator(".haLight").count()==33
    assert "light.porch" not in page.inner_text("#rows")
    assert "light.lamp" in page.inner_text("#rows")
    page.uncheck("#pickerWhite")
    assert page.locator("#deviceCards article").count()==0
    page.locator(".haLight").filter(has_text='light.wall').locator("input").check()
    page.click("#addSelected")
    page.wait_for_selector("#saved:has-text('1 linked here')")
    page.click("#stream:has-text('Preview only')")
    page.wait_for_selector("#modal:has-text('preview_only')")
    page.click("#modal .icon")
    assert not ha.calls
    page.click("#inspector .shapeAction")
    page.click('[data-shape="wall"]')
    page.wait_for_selector('#outputFields')
    page.select_option('#sendMode', 'sample')
    page.fill('#pickZone', '2')
    page.fill('#nickname', 'Front Light')
    page.click('#profile .primary')
    page.wait_for_selector("#samples .sent:has-text('Use 2')")
    assert page.locator("#samples [data-z]").count() == 3
    # The inspector used to stack the fixture name one letter at a time.
    # Test its own geometry as the viewport hides overflow from the page.
    for width in (320, 365, 390, 440, 650, 651, 390):
        page.set_viewport_size({"width":width, "height":844})
        metrics = page.locator("#inspector").evaluate('''panel => {
            const name=panel.querySelector('b'), line=document.createRange()
            line.selectNodeContents(name)
            const rect=panel.getBoundingClientRect()
            const controls=[...panel.querySelectorAll('button, #samples, .fixtureLabel')]
            return {name:name.textContent,lines:line.getClientRects().length,
                    overflow:panel.scrollWidth-panel.clientWidth,
                    inside:controls.every(el=>{
                        const r=el.getBoundingClientRect()
                        return r.left>=rect.left-1 && r.right<=rect.right+1
                    }), rowGap:panel.querySelector('.mini').getBoundingClientRect().top-
                        panel.querySelector('.fixtureLabel').getBoundingClientRect().bottom}
        }''')
        assert metrics['name']=='Front Light' and metrics['lines']==1, (width,metrics)
        assert metrics['inside'] and metrics['overflow']<=1, (width,metrics)
        if width <= 650:
            assert metrics['rowGap']>=0, (width,metrics)
    assert page.locator("#bar .stop").count()==7
    assert page.locator("#paletteHint").is_visible()
    assert page.locator("#brightness label").inner_text()=="Brightness"
    page.locator("#bar .stop").nth(3).tap()
    page.wait_for_selector("#modal:has-text('Color 4 of 7')")
    assert '50%' in page.inner_text('#modal')
    page.click("#modal .icon")
    page.click('#canvasDirection')
    page.wait_for_function("new Set([...document.querySelectorAll('#samples [data-z]')].map(e=>e.style.getPropertyValue('--zone'))).size === 3")
    page.click('[aria-label="Rotate 90 degrees"]')
    page.wait_for_function("new Set([...document.querySelectorAll('#samples [data-z]')].map(e=>e.style.getPropertyValue('--zone'))).size === 1")
    page.click("#inspector .shapeAction")
    page.select_option("#sendMode","split")
    for i in range(3):
        page.select_option(f'[data-zone="{i}"]', "light.fixture_"+str(6+i))
    page.click("#profile .primary")
    page.wait_for_selector("#inspector:has-text('Separate outputs')")
    page.evaluate("flushWorkspace()")
    page.reload()
    page.wait_for_selector("#saved:has-text('1 linked here')")
    page.click("#members .grip")
    page.wait_for_selector("#inspector:has-text('Separate outputs')")
    assert page.evaluate("Math.abs(state.lights[0].path[0][1]-state.lights[0].path[1][1])<.001")
    assert not ha.calls
    page.close()
    # A real parent and three numbered segment entities on the same device.
    original_models = ha.models
    original_states = ha.states.copy()
    segments = ['fixture_8_segment_%03d' % z for z in (2, 0, 1)]
    ha.states += [row(name, 'rgb') for name in segments]
    ha.models = [['light.'+name,'Outdoor Wall Light','H7075','one-device',[], '']
                 for name in ['fixture_8', *segments]]
    launch('model', ha)
    page = browser.new_page(viewport={"width":390,"height":844}, has_touch=True, is_mobile=True)
    page.set_default_timeout(5000)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto("http://127.0.0.1:%d/" % http.server_port)
    page.click("#linkFirst")
    page.locator(".scanRow").filter(has_text="H7075").locator(".mapView").click()
    page.wait_for_selector("#inspector:has-text('Separate outputs')")
    page.click('#canvasDirection')
    page.click("#inspector .shapeAction")
    assert not page.locator("#advanced").evaluate("(d)=>d.open")
    assert page.input_value("#kind") == "wall"
    assert page.input_value("#sendMode") == "split"
    assert [page.input_value(f'[data-zone="{i}"]') for i in range(3)] == [
        "light.fixture_8_segment_%03d" % i for i in range(3)]
    page.click("#profile .primary")
    # One button plays the whole room. Nothing to configure first.
    page.click("#stream:has-text('Play room')")
    page.wait_for_selector("#playStatus")
    page.wait_for_function("running.tracks.every(t=>t.accepted>0)")
    assert {p['entity_id'] for _,p in ha.calls} == {'light.'+name for name in segments}
    assert len({tuple(p['rgb_color']) for _,p in ha.calls[:3]})==3
    page.wait_for_selector("#stream:has-text('Update lights')")
    page.click("#playStatus .danger")
    page.wait_for_selector("#playStatus",state="hidden")
    ha.calls.clear()
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    page.close()
    ha.models, ha.states = original_models, original_states
    # A light effect is saved to one light without starting playback or
    # touching the room that was open before.
    home = FakeCompanion()
    home.states, home.installed = ha.states, False
    launch('effect', home)
    page = browser.new_page(viewport={"width":390,"height":844}, has_touch=True, is_mobile=True)
    page.set_default_timeout(5000)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto("http://127.0.0.1:%d/" % http.server_port)
    page.wait_for_selector("#saved:has-text('0 linked here')")
    page.click("#modeSwitch button:text('Light effect')")
    assert page.get_attribute("#modeSwitch button.active","aria-pressed")=="true"
    page.wait_for_selector("#introTitle:has-text('Choose a light')")
    page.click("#linkFirst")
    page.click("#manualPicker")
    # Choosing a second light replaces the first.
    page.locator(".haLight").filter(has_text="light.fixture_9").locator("input").check()
    page.locator(".haLight").filter(has_text="light.wall").locator("input").check()
    assert page.locator(".haLight input:checked").count()==1
    page.click("#addSelected")
    assert page.locator("#members .member").count()==1
    page.wait_for_selector("#stream:has-text('Turn on')")
    page.wait_for_selector("#modeHint.problem:has-text('Install the LED Studio integration')")
    page.wait_for_function("!dirty && !saving")
    home.installed = True
    launch('effect', home)
    page.reload()
    page.wait_for_selector("#modeHint:not(.problem):has-text('one light')")
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    page.click("#toolbar .primary")
    page.fill("#name","Shower rainbow")
    page.click("#saveForm .primary")
    page.wait_for_selector("#toast:has-text('Saved for Fixture & <wall>')")
    saved = lambda: [(i["name"],i["on"]) for i in http.studio.player.shared()["items"]]
    assert saved()==[("Shower rainbow",False)]
    assert not home.calls and not http.studio.playback_status()["active"]
    assert page.inner_text("#room")=="Shower rainbow"
    # Save again updates it without a dialog, and so does a new name.
    page.locator("#level").fill("35")
    page.click("#toolbar .primary")
    page.wait_for_function("!publishing")
    assert not page.is_visible("#modal")
    page.click('[aria-label="Rename or save as new"]')
    page.fill("#name","Shower glow")
    page.click("#saveForm .primary")
    page.wait_for_function("!publishing")
    assert saved()==[("Shower glow",False)]
    page.wait_for_function("!dirty && !saving")
    page.reload()
    page.wait_for_selector("#room:has-text('Shower glow')")
    page.click("#modeSwitch button:text('Room')")
    assert page.locator("#members .member").count()==0
    # Turn it on from the saved list, then off from Home Assistant.
    page.click("nav button:text('Saved')")
    page.click("#other [data-play]:has-text('Play')")
    page.wait_for_selector("#playStatus:has-text('on for')")
    page.wait_for_selector("#other [data-play]:has-text('Stop')")
    page.wait_for_function("document.documentElement.scrollWidth <= window.innerWidth")
    page.wait_for_function("running.tracks[0].accepted>0")
    assert home.frames[0]["entity"]=="light.wall" and home.frames[0]["data"]["brightness_pct"]==35
    home.ask(id=http.studio.playback_status()["active"][0]["id"], on=False)
    page.wait_for_selector("#playStatus",state="hidden")
    page.click("#other [data-play]:has-text('Play')")
    page.wait_for_selector("#playStatus")
    # Deleting an effect that is on turns it off first.
    page.click("#other button:text('Delete')")
    page.click("#delete")
    page.wait_for_selector("#other:has-text('No saved effects yet')")
    page.wait_for_selector("#playStatus",state="hidden")
    assert saved()==[]
    page.close()
    # Upgrade an auto-saved sample room. No manual clearing should be needed.
    launch('upgrade', ha)
    draft=Path(__file__).with_name("legacy-draft.json").read_text()
    http.studio.workspace({"rev":0,"data":{"ledDraft2":json.dumps(json.loads(draft),separators=(",",":"))}})
    page = browser.new_page(viewport={"width":390,"height":844}, has_touch=True, is_mobile=True)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(5000)
    page.goto("http://127.0.0.1:%d/" % http.server_port)
    page.wait_for_selector("#saved:has-text('31 manual')")
    page.wait_for_selector("#linkFirst")
    assert page.locator("#members .member").count()==0
    page.click("#linkFirst")
    page.click("#manualPicker")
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
    page.fill("#name","Test room")
    page.click("#saveForm .primary")
    page.wait_for_selector("#toast:has-text('Room saved')")
    page.reload()
    page.wait_for_selector("#saved:has-text('31 manual')")
    page.wait_for_selector("#members:has-text('Fixture & <wall>')")
    assert not ha.calls
    page.click("#stream")
    page.wait_for_selector("#playStatus")
    page.wait_for_function("running.tracks[0].accepted>0")
    assert ha.calls[0][1]["entity_id"]=="light.wall"
    page.click("#haLog")
    page.wait_for_selector("#logLines:has-text('started')")
    page.close()
    previous = len(ha.calls)
    time.sleep(1.25)
    assert len(ha.calls)>previous, "No commands after closing the UI"
    page = browser.new_page(viewport={"width":390,"height":844}, has_touch=True, is_mobile=True)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(5000)
    page.goto("http://127.0.0.1:%d/" % http.server_port)
    page.wait_for_selector("#playStatus")
    page.click("#playStatus .playing:has-text('Test room')")
    page.wait_for_selector("#playStats:has-text('light.wall')")
    assert "accepted" in page.inner_text("#playStats")
    page.click("#modal .icon")
    page.click("#playStatus .danger")
    page.wait_for_selector("#playStatus",state="hidden")
    assert not http.studio.playback_status()["active"]
    page.click("nav button:text('Saved')")
    page.wait_for_selector("#other:has-text('Test room')")
    from test_govee import KEY, LIGHT
    ha.models = original_models + [
        ["light.wall", "H7075", "", "wall", [["goveelife","AA:BB:CC:DD:EE:FF:01:02"]], ""],
        ["light.fixture_9", "H7075", "", "side", [["goveelife","FF:BB:CC:DD:EE:FF:01:02"]], ""]]
    http.studio.lan = s.govee.Directory()
    before = len(ha.calls)
    with patch.object(s.govee, 'discover', return_value={KEY: LIGHT}), patch.object(s.govee, 'transmit') as send:
        page.reload()
        page.wait_for_selector("#saved:has-text('2 scanned · 29 manual')")
        page.click("nav button:text('Devices')")
        page.wait_for_selector("#deviceCards:has-text('Govee LAN')")
        page.click("#manualPicker")
        assert "light.wall" not in page.inner_text("#rows")
        page.click("#modal .icon")
        page.locator("#deviceCards button:has-text('Configure')").first.click()
        assert not page.locator("#advanced").evaluate("(d)=>d.open")
        assert page.input_value("#source")==KEY
        assert page.input_value("#kind") == "wall"
        assert page.locator("#sendMode option[value=split]").count() == 0
        page.click("#profile .primary")
        page.locator("#deviceCards button:has-text('Show in Studio')").first.click()
        page.wait_for_function("!dirty && !saving")
        page.reload()
        page.wait_for_function("typeof lanLights !== 'undefined' && lanLights.length === 1")
        # One color for the whole light unless zone streaming was turned on.
        page.click("#stream")
        page.wait_for_function("running.tracks[0]?.accepted>0")
        assert page.evaluate("running.tracks[0].entity")==KEY
        assert send.call_count >= 3
        page.click("#playStatus .danger")
        page.wait_for_selector("#playStatus",state="hidden")
        assert not any('razer' in str(c.args) for c in send.call_args_list)
        page.locator("#members .grip").click()
        page.click("#inspector .shapeAction")
        page.check("#animateZones")
        page.click("#profile .primary")
        send.reset_mock()
        page.click("#stream")
        page.wait_for_function("running.active.length && running.tracks[0].hz>0")
        assert any('razer' in str(c.args) for c in send.call_args_list)
        page.click("#playStatus .danger")
        page.wait_for_selector("#playStatus",state="hidden")
        assert len(ha.calls) == before
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    # Three saved cards and four LAN replies, including two HA paths for a strip.
    ha = FakeCore()
    ha.states, ha.models = [], []
    scanned = {}
    for i, (name, model) in enumerate([('strip_2','H61E0'), ('side','H7075'),
                                      ('tv','H6167'), ('roof','H707C')], 1):
        ip, serial = f"10.0.0.{i}", f"12345678000{i}"
        reply = s.govee.parse_reply(s.govee.packet("scan", sku=model, ip=ip, device=serial), ip)[1]
        if i<=2:
            reply["on"] = i==1
        scanned[reply["entity"]] = reply
        ha.states.append(row(name, "rgb"))
        ha.models.append(["light."+name, "", "" if i==1 else model, name, [["goveelife",serial]], ""])
    ha.states.extend([row('strip','rgb'),row('front','rgb')])
    ha.states[0]['attributes']['friendly_name'] = ha.states[-2]['attributes']['friendly_name'] = 'Test strip'
    ha.models[0] += ['goveelife', '', [], '', False]
    ha.models.append(['light.strip', 'Cloud driver', '', 'hub', [['hubitat','7']], '', 'hubitat', '', [], '', False])
    ha.models.append(['light.front', 'H7075', '', 'front', [['goveelife','123456780005']], ''])
    ha.states[-1]['attributes']['friendly_name'] = 'Front fixture'
    ha.states[1]['attributes']['friendly_name'] = 'Side fixture'
    with patch.object(s.govee, 'discover', return_value={}) as discover, patch.object(s.govee, 'transmit') as send:
        launch('scan', ha)
        page.reload()
        page.wait_for_selector("#saved:has-text('5 scanned · 1 manual')")
        page.click("#haLights")
        page.wait_for_selector("#deviceCards article:has-text('Front fixture'):has-text('No LAN reply')")
        page.click("#manualPicker")
        assert "Same light as Test strip · GoveeLife" in page.inner_text("#rows")
        page.locator('#rows label').filter(has=page.get_by_text('light.strip', exact=True)).locator('input').check()
        page.click('#addSelected')
        # Neither wall light answers, but both can be placed.
        for name in ('Front fixture','Side fixture'):
            page.click("nav button:text('Devices')")
            page.locator('.scanRow').filter(has_text=name).get_by_role('button',name='Add to layout',exact=True).click()
        page.wait_for_function("state.lights.length===3")
        page.wait_for_function("!dirty && !saving")
        discover.return_value=scanned
        page.click("#haLights")
        page.wait_for_selector(".discoveryBar:has-text('5 found · 4 Govee LAN')")
        page.wait_for_function("!dirty && !saving")
        page.click("nav button:text('Studio')")
        assert "light.strip" in page.evaluate("outputLinks().links.map(t=>t.entity)")
        page.click("nav button:text('Devices')")
        page.click("#scanLan")
        page.wait_for_selector(".discoveryBar:has-text('5 found · 4 Govee LAN')")
        assert page.locator("#deviceCards article").count() == 5
        assert page.locator(".scanRow:visible").count() == 5
        assert page.locator("#deviceCards .mapView").count()==5
        assert "Side fixture" in page.inner_text("#deviceCards")
        assert "Test strip" in page.text_content("#outsideScan")
        assert "Front fixture" not in page.text_content("#outsideScan")
        assert not page.locator("#outsideScan").evaluate("el=>el.open")
        assert page.locator(".scanRow .power").all_text_contents()==["On at scan","Off at scan","Power unknown","Power unknown","No LAN reply"]
        assert page.locator(".scanRow .mapView").evaluate_all("els=>els.map(e=>e.dataset.kind)")==["strip","wall","tv4","strip","wall"]
        # A second H7075 joins and leaves while HA keeps reporting it on.
        front=s.govee.parse_reply(s.govee.packet("scan",sku="H7075",ip="10.0.0.5",device="123456780005"),"10.0.0.5")[1]
        scanned[front["entity"]]=front
        page.click("#scanLan")
        page.wait_for_selector(".discoveryBar:has-text('5 Govee LAN')")
        assert page.locator("#deviceCards article").count()==5
        assert "10.0.0.5" in page.locator(".scanRow").filter(has_text="Front fixture").inner_text()
        assert "10.0.0.2" in page.locator(".scanRow").filter(has_text="Side fixture").inner_text()
        del scanned[front["entity"]]
        page.click("#scanLan")
        page.wait_for_selector(".discoveryBar:has-text('5 found · 4 Govee LAN')")
        assert "No LAN reply" in page.locator(".scanRow").filter(has_text="Front fixture").inner_text()
        assert page.evaluate("state.lights.length")==3
        for width in (320,390):
            page.set_viewport_size({"width":width, "height":844})
            assert page.locator(".scanRow").evaluate_all("rows=>rows.every(r=>r.scrollWidth<=r.clientWidth+1)")
        strip_card=page.locator('#deviceCards article').filter(has_text="Test strip")
        assert '15 zones' in strip_card.inner_text()
        strip_row=page.locator(".scanRow").filter(has_text="H61E0")
        strip_row.locator(".lanTest").click()
        send.assert_not_called()
        page.click("#testBlue")
        page.wait_for_selector("#testStatus:has-text('Sent over LAN')")
        assert send.call_count==3 and all(c.args[0]=="10.0.0.1" for c in send.call_args_list)
        assert json.loads(send.call_args.args[1])["msg"]["data"]["color"] == dict(r=0,g=0,b=255)
        send.reset_mock()
        page.click("#modal .icon")
        strip_row.locator(".mapView").click()
        page.click("#pairLan")
        page.wait_for_function("page==='Studio' && routed(selected)===lanLights[0].entity")
        page.wait_for_function("!dirty && !saving")
        page.reload()
        page.wait_for_selector("#saved:has-text('3 linked here')")
        page.click("nav button:text('Devices')")
        assert 'M1 strip · H61E0 · Govee LAN' in strip_card.inner_text()
        assert page.locator("#deviceCards article").count() == 5
        strip_card.locator(".mapView").click()
        page.wait_for_function("page==='Studio' && routed(selected)===lanLights[0].entity")
        assert page.evaluate("state.lights.length")==3
        page.click("nav button:text('Devices')")
        page.locator(".scanRow").filter(has_text="H6167").locator(".mapView").click()
        page.wait_for_selector("#saved:has-text('4 linked here')")
        assert page.evaluate("state.lights.at(-1).kind==='tv4'")
        assert not ha.calls
        send.assert_not_called()
        # One light left the network. The rest of the room still plays.
        page.click("#stream")
        page.wait_for_selector("#toast:has-text('Playing on 4 lights')")
        page.wait_for_selector("#playStatus:has-text('playing on 4 lights')")
        page.wait_for_function("running.tracks.filter(t=>t.accepted).length===3")
        page.click("#playStatus .playing")
        assert "Govee LAN" in page.inner_text("#playStats")
        page.click("#modal .icon")
        page.click("#playStatus .danger")
        page.wait_for_selector("#playStatus",state="hidden")
        assert {c.args[0] for c in send.call_args_list}=={"10.0.0.1","10.0.0.2","10.0.0.3"}
    # One scan across local controllers and paired HA lights. Only unscanned
    # entities belong in the fallback picker, including unavailable devices.
    ha = FakeCore()
    ha.models = []
    for name, domain, model in [('tape','mqtt','RGB LED strip'), ('spot','zha','Color bulb'),
                               ('door','zwave_js','RGB'), ('bar','led_ble','Light bar'),
                               ('desk_rgb','matter','Color bulb')]:
        ha.states.append(row(name, "rgb", "off"))
        ha.models.append(['light.'+name, model, '', name, [[domain,'zigbee2mqtt_test']],
                          '', domain, 'Example', [], '', False])
    with patch.object(s.govee,'discover',return_value={KEY:LIGHT}), patch.object(s.govee,'transmit') as send:
        launch('mixed', ha, preview=True)
        page.reload()
        page.wait_for_selector("#saved:has-text('6 scanned · 2 manual')")
        page.click("#haLights")
        page.wait_for_selector(".discoveryBar:has-text('6 found')")
        cards = page.locator("#deviceCards .scanRow")
        assert cards.count()==6
        for label in ('Govee LAN','Zigbee2MQTT','ZHA','Z-Wave JS','Bluetooth','Matter'):
            assert cards.filter(has_text=label).count()==1, label
        assert cards.filter(has_text="HA reports off").count()==5
        page.fill('#scanSearch', 'zigbee2mqtt')
        assert page.locator('.scanRow:visible').count()==1
        page.locator('.scanRow:visible [data-kind=strip]').click()
        page.wait_for_function("page==='Studio' && routed(selected)==='light.tape' && !dirty && !saving")
        page.click("nav button:text('Devices')")
        page.click("#manualPicker")
        assert page.locator('#rows input').count()==2
        assert 'light.wall' in page.inner_text('#rows') and 'light.missing' in page.inner_text('#rows')
        assert page.locator('#rows input:disabled').count()==1
        page.locator('#rows input:enabled').check()
        page.click('#addSelected')
        page.wait_for_function("state.lights.length===2 && !dirty && !saving")
        page.reload()
        page.wait_for_selector("#saved:has-text('2 linked here')")
        assert page.evaluate("state.lights[0].kind==='strip' && state.lights[0].zones===1")
        assert not ha.calls
        send.assert_not_called()
    # The packaged dashboard card runs independently from the app's Ingress UI.
    page.close()
    page=browser.new_page(viewport={"width":320,"height":720},has_touch=True,is_mobile=True)
    page.set_default_timeout(3500)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_content('<meta name="viewport" content="width=device-width"><led-studio-card></led-studio-card>')
    page.add_script_tag(path='custom_components/led_studio/card.js', type='module')
    page.evaluate("""async () => {
      await customElements.whenDefined('led-studio-card')
      const card=window.card=document.querySelector('led-studio-card')
      const make=(name,modes,extra={})=>({entity_id:'light.'+name,state:'on',
        attributes:{friendly_name:name,supported_color_modes:modes,brightness:150,...extra}})
      const lights=[make('bathroom',['rgb','color_temp'],{effect_list:['Relax'],color_temp_kelvin:2900}),
        make('tv',['hs']),make('switch',['onoff'])]
      const design=(id,name,kind,...lights)=>({entity_id:'switch.'+id,state:'off',
        attributes:{friendly_name:name,led_studio:kind,lights}})
      const saved=[design('rainbow','LED Studio Rainbow','effect','light.bathroom'),
        design('ember','Ember','effect','light.bathroom'),
        design('party','LED Studio Party','room','light.bathroom','light.tv')]
      window.events=[]
      const show=()=>{card.hass=window.testHA={
        states:Object.fromEntries([...lights,...saved].map(s=>[s.entity_id,s])),
        callService:async(...call)=>{events.push(call)}}}
      // Home Assistant replaces the state object of whatever changed.
      window.set=(id,state,attributes={})=>{
        for(const list of [lights,saved])for(const [i,s] of list.entries())
          if(s.entity_id===id)list[i]={...s,state,attributes:{...s.attributes,...attributes}}
        show()
      }
      card.setConfig({})
      show()
    }""")
    assert page.locator('#source option').count()==2
    assert page.locator('#effect option').all_text_contents()==['No effect','Ember','Rainbow','Relax']
    assert not page.evaluate('window.events')
    assert page.evaluate("card.shadowRoot.querySelector('ha-card').scrollWidth<=card.clientWidth+1")
    page.select_option('#effect',label='Rainbow')
    page.evaluate("set('switch.rainbow','on')")
    assert page.inner_text('#status')=='Rainbow'
    page.select_option('#effect',label='No effect')
    page.evaluate("set('switch.rainbow','off')")
    page.select_option('#effect',label='Relax')
    page.evaluate("set('light.bathroom','on',{effect:'Relax'})")
    assert page.locator('#effect option:checked').inner_text()=='Relax'
    page.click('#power')
    page.locator('#brightness').fill('40')
    assert page.evaluate('window.events')==[
        ['switch','turn_on',{'entity_id':'switch.rainbow'}],
        ['switch','turn_off',{'entity_id':['switch.rainbow']}],
        ['light','turn_on',{'entity_id':'light.bathroom','effect':'Relax'}],
        ['light','turn_off',{'entity_id':'light.bathroom'}],
        ['light','turn_on',{'entity_id':'light.bathroom','brightness_pct':40}]]
    # A light without saved effects still says when a room is using it.
    page.evaluate("set('switch.party','on')")
    page.select_option('#source',value='light.tv')
    assert page.inner_text('#status')=='Party is playing'
    assert page.is_hidden('#whiteRow')
    assert page.locator('#effect option').count()==1
    page.evaluate("card.setConfig({entity:'light.bathroom'})")
    assert page.locator('#effect option').count()==4
    assert page.is_hidden('#source')
    assert page.is_visible('#whiteRow')
    assert not errors, errors
    browser.close()
    http.studio.close()
    http.shutdown()
    http.server_close()
    print("Passed fresh and upgraded mobile layouts, color filtering, switch exclusion, discovery, linking, save, reload, logs, background playback after closing tab, reconnect, stop, light effects and saved rooms")
