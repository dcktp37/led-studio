# LED Studio

## Dashboard effects and manual control

The app works on its own. Install the companion once for the **LED Studio** dashboard card, independent effects and per-light room overrides.

### Upgrade from per-light setup

Keep your existing integration entries and make a backup. Stop active effects, update the companion in **Settings → Marketplace** and update the app under **Settings → Apps**. Choose the latest main branch version if needed. Restart Home Assistant Core and reopen the dashboard. Your existing **· LED Studio** light still works and enables home-wide support. Its saved effects are copied to the original light's Studio library when it loads. Keep at least one setup active. Removing the last setup unloads the integration.

### First setup

1. On Home Assistant 2026.11 or newer open [LED Studio in Marketplace](https://my.home-assistant.io/redirect/marketplace_repository/?owner=dcktp37&repository=led-studio&category=integration) or use **Settings → Marketplace → Add from link**. Enter `https://github.com/dcktp37/led-studio`, connect GitHub if asked, and choose **Integration** if prompted. Install it. On older releases use **HACS → Custom repositories**.
2. Confirm the setup once under **Settings → Devices & services → Add integration → LED Studio** if setup did not open automatically. The default setup creates no light entities. A second setup is optional and creates a mirror for the standard Home Assistant effects picker.
3. Edit a dashboard and choose **Add card → LED Studio**. Leave the entity blank for a switchable card or pin an original RGB light. Refresh the browser or reopen the Companion App after installing. No separate JavaScript resource is needed. For a manual card use the following YAML.

```yaml
type: custom:led-studio-card
```

The card uses the light's existing entity ID. It shows color, brightness, white temperature when supported, native effects, and its saved Studio effects. Opening the card never turns a light on. The card can control lights even when the editor is in preview mode. State changes appear through Home Assistant. The card refreshes Studio mode and effect names every 15 seconds while visible.

### Try an effect

1. In the app, refresh **Scan lights** and place an original local color light. If you want physical playback and effect publication, turn off `preview_only` in the app configuration and restart the app.
2. Choose **Rainbow → Save**. Leave **Scene devices only** selected. Saving publishes the sampled effect without starting it.
3. Choose **Studio · …** on the card. Pick a solid color or warm white to interrupt the animation. **Follow room** rejoins the next frame of an active room scene.
4. To test room handoff, select **Follow room** and start **Play on lights** with two local lights. Change just one on the card. Use **Release** and **Resume** in the playback banner to control handoff from the editor.

### Which lights get an effect?

- **Scene devices only** is the default. It publishes to available Home Assistant RGB lights that are on in this layout and following the animation. Each receives its own samples from the canvas.
- **All compatible HA lights** and **Selected devices** can also include lights outside the scene. Extra lights sample the center. **Keep in Studio only** skips publication.
- Only motion palettes on whole-light Home Assistant routes qualify. Direct LAN and separately mapped fixtures keep their existing playback paths. Use one integration per physical light. Refresh after changing routes. A device that was unavailable at save time needs another save.
- The companion stores up to 32 independent effects per light. Saving the same name replaces that effect on the selected lights the next time it plays. Removing a Studio scene or changing its target list leaves previous dashboard copies intact. Use the **LED Studio → Remove a dashboard effect** action with the original entity ID and full effect name to remove a copy.
- **Play on lights → Save a dashboard effect** also publishes to a single compatible light using the selected update interval. Publishing never starts a run. The individual effect runs in Home Assistant Core, independently of the app's room player. Stop it on the dashboard. The app's Stop button and preview setting apply only to the app.

### Rejoin rules for room playback

**Save → Playback and rejoin rules** sets the global default, this scene's rule and individual exceptions. **Devices → Configure** sets a shared device default. The card also offers **When I change this light**. A specific card rule overrides the editor on subsequent room frames and applies to future manual adjustments. Choose **Use Studio rules** to return to this order.

1. Individual device in this scene
2. Device default
3. Scene default
4. Global default, initially **Until I choose Follow room**

Changes take effect on the next room run. A manual color or brightness change can hold until you choose Follow room, for 15, 30 or 60 minutes, until off then on, until a different saved scene starts, or until the next frame. Another adjustment resets the timer. Switching off holds the light off. A deliberate **Manual** release or independent effect takes priority until you choose **Follow room** or **Resume**. A timer only releases a light into a running room. It never starts an old scene.

For TV sync, an automation can call **LED Studio → Control a light** with the original light as source and **Manual** as effect before enabling the TV's own sync mode, then select **Follow room** after disabling sync. The companion does not start Govee camera sync or monitor media players. Direct LAN and DreamView streams bypass the dashboard control.

Direct Home Assistant light commands addressed to the exact original entity can also interrupt playback. Use the LED Studio card for reliable handoff. Vendor apps, wall switches, group and area commands can bypass detection. Restarting Core or reloading the integration resets control to **Follow room**. Saved effects and card overrides are keyed to the original entity ID. Republish effects after renaming an entity. Stop room playback before reloading Core or changing routes. Active independent effects do not restart automatically.

## Scan lights

Tap **Scan lights** or **Devices → Refresh**. Select a preview to place that light or reopen it in Studio. Search appears when the scan has more than four results. Scanning and adding do not turn lights on.

- **Govee LAN** shows controllers that answered the local scan. Verified matches use one tile. If a known Govee controller misses a scan, check power and LAN Control. A saved LAN route stays assigned until you change it.
- **Via HA** includes available light entities linked to devices in the Home Assistant registry. Sources include Zigbee via ZHA or Zigbee2MQTT with MQTT discovery, Z-Wave JS, Bluetooth integrations, Matter, Hue, ESPHome and WLED. Generic MQTT entries use the MQTT label unless a Zigbee2MQTT identifier is present. Home Assistant reports the last known state, which may be stale. Pair devices in their usual integration first. LED Studio does not pair radios or poll arbitrary network devices.
- **Choose manually** lists other compatible Home Assistant entities. Use it for lights without registry metadata or when registry access fails. Unavailable entries cannot be added. The manual count includes those entries. Unchecking a manual light removes it from this layout. To remove a scanned light, select it in Studio and tap the trash button.
- A model description can suggest a strip or bar. A single HA color entity still receives one color unless separate controls are mapped. Integrations without a shared hardware ID may show separate entries for the same fixture. Choose one.

## Govee over the local network

1. In Govee Home, open the light’s settings and enable **LAN Control** if available. Put the light and Home Assistant on the same trusted local network. Give other lighting controllers a break during the test.
2. Open **Scan lights**. Discovery checks Home Assistant and Govee LAN together, even in preview. Select the fixture once. Matched lights use the Home Assistant name and local controller. Existing lights with an exact match are updated in place. No output is sent during discovery.
3. Open **Devices → Light scan** and tap **Refresh** after enabling LAN Control. Each controller that replied gets a selectable preview. Tap its name or diagram to place the light in Studio or select it in the current layout. **Configure** edits a saved device. Selecting a preview sends no commands. The diagram illustrates the fixture shape. **On at scan**, **Off at scan** and **Power unknown** describe the power reported during discovery. A device can answer while its LEDs are off.

   **Saved outside this scan** keeps Govee fixtures with no confirmed LAN match, including lights disconnected at a wall switch. Missing a reply alone cannot establish the power state. Refresh after power returns. Previously saved layouts and scene membership are preserved.
4. If two Home Assistant entries share a name and entity stem and only one has a verified Govee match, the other can inherit a suggested shape. Choose **Review** and check the address and controller suffix in Govee Home. **Use LAN** keeps the saved fixture and changes its control path across scenes. **Add separately** creates another fixture. Close the dialog to leave the route unchanged. If the device ID is unavailable, the LAN result stays separate. Add that local fixture once, or use **Configure → Advanced settings → Control path** to pair it after verifying its identity. Avoid adding an additional copy of the same light.
5. With output enabled and playback stopped, choose **Test → Send blue** beside a LAN controller to check its identity. This turns only that controller blue at 35% brightness and leaves it on. A test does not change saved pairings.
6. With output enabled, try **Apply frame** on a layout containing only your test light. A local send reports the datagram leaving the app. Check the physical light to verify it arrived. Standard LAN uses the blend or single sample for the whole fixture.
7. For experimental independent colors, choose 2–64 zones and an animated palette, then **Play on lights → Animate zones · 5 fps → 30 seconds · Test**. DreamView samples every zone even when the whole-light mode is set to blend. Try a top-to-bottom rainbow on an upright wall fixture. Some firmware ignores these packets or groups samples differently. Stop requests release of the stream. The previous whole-light color may return. Reapply a frame if needed.

After a run, tap **Last playback** to see the route, accepted Home Assistant calls, local sends and errors for each target. If the blue test worked, look for **Govee LAN** in **Play on lights**. A Home Assistant entity listed there uses the integration instead. Start with a timed whole-light interval before trying DreamView.

Home Assistant entities, including Matter or cloud integrations, are optional alternatives. For a paired Home Assistant fixture, switch back explicitly under **Advanced settings → Control path**. For a LAN-only fixture, remove it from the layout and link the desired Home Assistant entity separately. Avoid high-frequency updates on cloud routes. Saved LAN pairings use a device identifier and refresh addresses through discovery when opening the editor and before output as needed. If a light disappears during a running UDP stream, the app may continue reporting sends to the old address. Stop and rescan.

The app uses host networking for multicast. On HAOS the web UI listens on the Supervisor bridge at the assigned Ingress port and checks the Supervisor peer. Local scans send UDP to `239.255.255.250:4001`, use reply port 4002 briefly, and query private IPv4 devices on port 4003. LAN commands are unauthenticated. Only use this feature on a trusted network. If port 4002 is busy, another integration or app may own it. Choose one LAN listener or keep the existing Home Assistant route. If the scan is empty, check LAN Control, multicast routing and Wi-Fi client isolation.

Protocol references include [Govee LAN Control](https://app-h5.govee.com/user-manual/wlan-guide) and [community documentation of the experimental segment channel](https://github.com/damient/govee-toolkit/blob/main/docs/protocol/lan.md).

## First test

1. Start the app and select **Open web UI**. The first screen shows how many color lights were found and available, plus the total linked to this layout. Discovery sends no light commands.
2. Select **Scan lights** on the empty canvas and tap one color light you can see. For a missing light, use **Choose manually** and select **Update layout**. If a fixture appears through several integrations, select only one. Avoid adding both a group and its members.
3. Known models get a profile automatically. Drag the light into place. Use **Advanced settings** to change its shape, optional LED count or wiring direction. A TV backlight can wrap three or four sides. Each numbered zone samples its own position. A single Home Assistant entity receives one color at a time.
4. In **Studio**, drag the fixture, choose a palette, lower the brightness and save a scene. Reopen it under **Scenes**. Photos stay in the browser where you chose them. The app shares layouts and scenes across sessions, so edit in one window at a time.
5. When ready to send commands, open the app's **Configuration** tab, disable `preview_only`, save, restart and reopen the UI. Select **Apply frame**, review the captured targets, then confirm. **Play on lights** appears when output is enabled and a linked light is in the layout. A zero level turns the light off. For on/off lights, any positive level turns them on at their normal level. Re-enable preview and restart to block further output.

**Apply frame** targets up to 32 linked entities once. If a light advertises effects, its menu also lets you select one. This sends that effect name and the requested brightness instead of a sampled color. Playback of that effect depends on the integration. It can continue independently until changed through the device or Home Assistant.

## Color palette

The palette is one gradient shared by lights that follow the scene. The dots mark colors along it. **Rainbow** starts and ends with the same red so the moving pattern loops smoothly. The scene direction decides where the gradient runs across the layout.

- Tap a dot to change or remove its color. Use **+** to add a color. A palette holds two to seven stops.
- Drag dots closer together for a sharper change. Spread them out for a longer blend. The two arrows reverse the colors. The shuffle icon selects a random still palette.
- **Scene brightness** scales each light’s own level. A light set to 50% with scene brightness at 82% receives 41%.
- **Speed** controls motion. **Pattern repetitions** changes how many times the pattern fits across the layout. **Background visibility** affects only the editor preview.

For an upright wall light try **Top to bottom**. With a horizontal rainbow, all three bands sample the same column. **One output** means the whole light gets a single color per update. The three numbered swatches show what the canvas samples at each band.

## Map a fixture to the canvas

Tap a light in Studio, then **Shape** to review its diagram. Manual adjustments are under **Advanced settings**. A profile is shared by all scenes. Placement and rotation stay with the scene. A read-only registry lookup checks model, controller identifiers and device membership. Known models replace default bulb profiles in place. Custom paths, manual routes and explicit segment assignments take precedence.

| Model | Layout | Default canvas samples |
| --- | --- | --- |
| H7075 | Three-band wall light | 3 |
| H707C | Bendable Prism roofline | 24 |
| H61E0 | M1 strip | 15 |
| H6167 | Four-sided TV backlight | 10 |
| H6199 | Four-sided TV backlight | 16 |
| H6076 | Vertical floor lamp | 8 |

These are editable sampling defaults except for the fixed wall light. They do not measure the installed LEDs or prove independent hardware control. Actual compatible segment entities take precedence on the Home Assistant route. If the integration omits model information or the template API is restricted, choose the shape manually.

A Govee H7075 appears as **Wall light**. The ribbed end marks the top of the housing. Numbering starts at the first illuminated band below it. Tap **↻ 90°** to rotate or drag an endpoint to match the mounting angle and size. Use **Reverse zone order** to swap the order of the outputs without moving the housing. For a TV, select three or four sides and match the start corner and direction to the installation.

Try **Rainbow**, select the light and tap **Scene · Left to right** to change the field to **Top to bottom**. All points in one column of a horizontal rainbow see the same color. A vertical sweep shows different colors along an upright wall light. The numbered swatches follow the animation. Use **Follow palette** if the fixture has a fixed color. Use the shared palette under **Layout** for spatial sampling.

### Physical output

- **One color · blend all zones** averages the RGB samples for one light. Large strips use up to 128 evenly spaced samples for the blend.
- **One color · follow one zone** sends the chosen numbered sample to the whole light.
- **Separate color entities** requires one distinct RGB-capable light entity per zone. LED Studio groups two to 32 consecutive RGB entities named like `light.strip_segment_001` under `light.strip` when all share the same Home Assistant device. The three-band wall profile requires three. You can review the mapping in Advanced settings. The whole-light entity is excluded from output. Avoid linking the same segments as standalone lights or through groups. Never assign duplicate integrations for the same physical fixture. Review the target list before sending.
- Previewing or saving a shape sends no commands. Apply frame supports 32 total targets. Play on lights defaults to Skip per output and allows up to eight selected tracks within the existing rate budget. Start playback again after editing to capture the new map.

A model match describes geometry only. It does not grant independent hardware access. The profile is an editable representation of the installation. It cannot detect which way the light is mounted.

## Which lights appear?

**Scan lights** and **Devices** initially show color-capable lights. Each entry shows its supported formats. LED Studio checks the `supported_color_modes` attribute on Home Assistant light entities for RGB, RGBW, RGBWW, HS or XY. A light can be switched off or set to warm white and still qualify.

Select **Include tunable whites and dimmers** for other adjustable lights. This filter is shared between the two views until you reload. Power-only lights, switches and entities without recognized modes stay out of discovery. If a color fixture is missing, check what its integration exposes in Home Assistant and refresh discovery. The discovery log counts color lights, power-only lights and lights with unknown capabilities.

Filtering never removes a fixture from a saved scene. Existing power-only links can still receive a confirmed frame when shown on the canvas. Remove any unwanted fixture from the layout before applying a frame.

## Upgrading from the sample room

An untouched sample room from older versions opens on the empty canvas. Edited layouts and saved scenes are preserved. **Remove samples** clears legacy placeholders from the current layout. It leaves your linked and custom devices in place. Use Undo if needed.

The **Virtual** tray lets you design fixtures without hardware. Virtual devices never receive commands. Use **Scan lights** to add real lights. The canvas play button controls the preview.

## Background playback

1. Choose an animated palette such as Rainbow. At 1× speed, one cycle takes 8.5 seconds. Slower speeds work well with longer update intervals.
2. Choose **Play on lights**. Pick **Every 2 s** on one known local color or tunable white entity. Leave cloud-controlled devices and duplicate paths on **Skip**. The app cannot tell which Home Assistant integrations use cloud services. A fixed override can be cleared through **Follow palette**.
3. Leave **30 seconds · Test** selected and choose **Start playback**. The app turns on selected lights at their scene brightness. It sends a color or white temperature on changes, with transitions for lights that advertise them. Repeated commands can override manual controls or automations, including turning a light back on.
4. Close the editor and reopen it. Tap the playback banner to view progress or **Stop playback** to end the run. A request already in flight can finish. Standard outputs keep their last setting. DreamView requests release. The local preview pause button affects only the canvas.

The player captures a loop of 256 samples per selected light from the layout. A strip exposed as one light receives one color at a time. Playback uses a shared clock and skips late updates. One run supports up to eight targets. Standard outputs share a six-update-per-second limit. Experimental DreamView streams share a separate 80 fps budget. These are app limits, not vendor guarantees. Use a device effect for smooth high-speed motion where available.

The host runs the captured loop without an open browser. Editing or saving another scene does not alter an active run. Stop playback before starting another scene or applying a frame. The timer and Skip choices reset for each new run. **Run until stopped** ends on manual stop or app restart. A light stops participating after three consecutive reported service failures. No playback resumes automatically on boot.

**Logs** shows the current or most recent run. Rates count accepted Home Assistant calls and local UDP sends separately per track. Check the actual lights to confirm their response. Skipped updates indicate a slow service call. Unchanged samples are skipped except during DreamView streaming.

## WLED

Use the WLED shelf to import a preset backup or connect directly from the browser. Direct access can be blocked by HTTPS or LAN permissions. Imported files are read-only. The export tool creates JSON for manual use in WLED. Direct recall of a connected slot changes the controller and is disabled in preview mode. Browser-to-controller requests report their result in the editor, outside the HA service log.

## Logs and troubleshooting

- **Log** in Home Assistant shows startup, discovery totals, command results and errors. **Logs** in the editor shows the latest 300 events since startup. Choose **Refresh** or **Copy logs**.
- For per-entity timing, set `log_level` to `debug`, save and restart. Reproduce the issue and copy the log before restarting again. Return to `info` for routine use. Review and redact entity IDs before sharing logs.
- If installation fails before startup, inspect the Supervisor logs in **Settings → System → Logs**. Check Docker Hub connectivity and available storage.
- If discovery fails, check that Home Assistant Core is running and use **Refresh discovery**. A missing Supervisor token or HTTP 401/403 suggests an app permission or installation problem. Never paste a token into the editor.
- If an update fails for one light, check its state and integration in Home Assistant. The response lists rejected and unavailable entities. Other lights can still change.
- A save conflict means another session updated the shared workspace. Reload to get the latest version. Uncommitted edits in this tab will be lost.

The app uses Supervisor Ingress and the Home Assistant API. It reads states for discovery and requests light power, color, brightness, transitions and effects. For managed lights it calls the companion to save effects and coordinate room frames. The Supervisor credential stays on the server. Saved app data lives in `/data/studio.sqlite`. Make a backup before uninstalling.
