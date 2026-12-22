# LED Studio

LED Studio has two modes. Switch between them at the top of the editor. Each keeps its own work in progress.

## Room

Room plays one animation across all of your lights.

1. Choose **Scan lights**, add your lights and drag them to match your room.
2. Pick an animation such as **Rainbow**.
3. Choose **Play room**. You can close the app. The room keeps playing until you choose **Stop** or the app restarts.
4. Choose **Save** to keep the room. After that, **Save** updates it. Use the pencil to rename it or save a copy.

**Play room** is available after you turn off `preview_only`. See [First test](#first-test).

While a room plays, it controls every light in it. Turning one of those lights off in Home Assistant only lasts until the next update. To leave a light out, turn it off in the **Lights** list before you play. Changes you make while a room is playing apply the next time you play it.

When you stop, a light that was playing a saved effect goes back to it. Other lights keep the last color they received.

See [Playback speed and limits](#playback-speed-and-limits) for how fast each light can change.

## Light effects

A light effect belongs to one light. You design it here and turn it on and off in Home Assistant.

### Set up the integration

The LED Studio integration keeps your saved effects and plays them. Set it up once for all of your lights.

1. On Home Assistant 2026.11 or newer open [LED Studio in Marketplace](https://my.home-assistant.io/redirect/marketplace_repository/?owner=dcktp37&repository=led-studio&category=integration) or use **Settings → Marketplace → Add from link**. Enter `https://github.com/dcktp37/led-studio`, connect GitHub if asked, and choose **Integration** if prompted. Install it. On older releases use **HACS → Custom repositories**.
2. Confirm the setup under **Settings → Devices & services → Add integration → LED Studio** if it did not open automatically. It creates no new light entities.
3. Edit a dashboard and choose **Add card → LED Studio**. Leave the entity blank to switch between lights on the card, or pin one color light. Refresh the browser or reopen the Companion App after installing. No separate JavaScript resource is needed. For a manual card use the following YAML.

```yaml
type: custom:led-studio-card
```

### Make an effect

1. Choose **Light effect** and pick a light.
2. Design the animation. **Try on light** plays it on the light now. Choose **Stop** when you are done.
3. Choose **Save** and name it. Saving does not turn the light on. If the light is already playing that effect, it switches to the new version.
4. On the card, pick the effect by name to start it. Choose **No effect**, a color or a white to stop it.

Under **Saved**, each effect shows whether it is **Saved to light**. **LED Studio only** means the design is kept here but the light does not have it. **Light has an older version** means the last save did not reach the light. Open the effect and save it again.

Renaming an effect renames it on the light. Deleting it removes it from the light too.

### Use an effect in an automation

Call the **LED Studio → Control a light** action. The name on the light starts with `Studio · `.

```yaml
action: led_studio.control
data:
  source: light.desk_strip
  effect: "Studio · Rainbow"
```

Use `effect: Manual` to stop the effect. The light keeps its current color.

### Good to know

- Effects can be saved to color lights controlled through Home Assistant. Lights on direct Govee LAN and fixtures with separate zone entities are not supported yet. You can still save those designs in LED Studio.
- The whole light shows one color at a time. It changes at most twice a second, or every 15 seconds for Govee, GoveeLife and Tuya cloud lights.
- Each light holds up to 32 effects.
- Effects run in Home Assistant Core, so they keep going when the LED Studio app is stopped. They do not start again after Core restarts.
- Effects are stored by entity ID. Save them again after renaming an entity.
- Changing a light in Home Assistant stops its effect when the command names that exact entity. Vendor apps, wall switches, groups and area commands may not be noticed. Use the card to stop an effect reliably.

## Updating from 0.3 or earlier

Make a backup, stop playback, then update the integration in **Settings → Marketplace** and the app under **Settings → Apps**. Restart Home Assistant Core and refresh your dashboards.

- The extra **· LED Studio** light entities are removed. Their effects move to the original light. Change any dashboard or automation that used one of them to the LED Studio card or the `led_studio.control` action.
- **Follow room**, rejoin rules, timers and per-light overrides are gone. A room controls its lights until you stop it.
- Your saved scenes are now under **Saved → Rooms**.
- Effects that older versions saved to a light stay on that light, but are not listed under **Saved**. To remove one, use the **LED Studio → Remove an effect** action with the light and the full effect name.
- **Apply frame** is gone. **Play room** also works with still designs.

If only the app is updated, rooms play through ordinary light commands and effects cannot be saved until you update the integration.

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

   **Saved outside this scan** keeps Govee fixtures with no confirmed LAN match, including lights disconnected at a wall switch. Missing a reply alone cannot establish the power state. Refresh after power returns. Saved rooms and effects are preserved.
4. If two Home Assistant entries share a name and entity stem and only one has a verified Govee match, the other can inherit a suggested shape. Choose **Review** and check the address and controller suffix in Govee Home. **Use LAN** keeps the saved fixture and changes its control path everywhere it is used. **Add separately** creates another fixture. Close the dialog to leave the route unchanged. If the device ID is unavailable, the LAN result stays separate. Add that local fixture once, or use **Configure → Advanced settings → Control path** to pair it after verifying its identity. Avoid adding an additional copy of the same light.
5. With output enabled and playback stopped, choose **Test → Send blue** beside a LAN controller to check its identity. This turns only that controller blue at 35% brightness and leaves it on. A test does not change saved pairings.
6. With output enabled, choose **Play room** on a layout containing only your test light. A local send reports the datagram leaving the app. Check the physical light to verify it arrived. Standard LAN uses the blend or single sample for the whole fixture.
7. For experimental independent colors, open **Shape**, set 2–64 zones and turn on **Animate zones**. Then pick an animation and choose **Play room**. Every zone is sampled, even when the whole-light mode is set to blend. Try a top-to-bottom rainbow on an upright wall fixture. Some firmware ignores these packets or groups samples differently. Stop requests release of the stream. The previous whole-light color may return.

After a run, tap **Last playback** to see the route, accepted Home Assistant calls, local sends and errors for each target. If the blue test worked, the details should show the light on Govee LAN. A Home Assistant entity listed there uses the integration instead. Try whole-light color before **Animate zones**.

Home Assistant entities, including Matter or cloud integrations, are optional alternatives. For a paired Home Assistant fixture, switch back explicitly under **Advanced settings → Control path**. For a LAN-only fixture, remove it from the layout and link the desired Home Assistant entity separately. Avoid high-frequency updates on cloud routes. Saved LAN pairings use a device identifier and refresh addresses through discovery when opening the editor and before output as needed. If a light disappears during a running UDP stream, the app may continue reporting sends to the old address. Stop and rescan.

The app uses host networking for multicast. On HAOS the web UI listens on the Supervisor bridge at the assigned Ingress port and checks the Supervisor peer. Local scans send UDP to `239.255.255.250:4001`, use reply port 4002 briefly, and query private IPv4 devices on port 4003. LAN commands are unauthenticated. Only use this feature on a trusted network. If port 4002 is busy, another integration or app may own it. Choose one LAN listener or keep the existing Home Assistant route. If the scan is empty, check LAN Control, multicast routing and Wi-Fi client isolation.

Protocol references include [Govee LAN Control](https://app-h5.govee.com/user-manual/wlan-guide) and [community documentation of the experimental segment channel](https://github.com/damient/govee-toolkit/blob/main/docs/protocol/lan.md).

## First test

1. Start the app and select **Open web UI**. The first screen shows how many color lights were found and available, plus the total linked to this layout. Discovery sends no light commands.
2. Select **Scan lights** on the empty canvas and tap one color light you can see. For a missing light, use **Choose manually** and select **Update layout**. If a fixture appears through several integrations, select only one. Avoid adding both a group and its members.
3. Known models get a profile automatically. Drag the light into place. Use **Advanced settings** to change its shape, optional LED count or wiring direction. A TV backlight can wrap three or four sides. Each numbered zone samples its own position. A single Home Assistant entity receives one color at a time.
4. In **Studio**, drag the fixture, choose a palette, lower the brightness and choose **Save**. Reopen it under **Saved**. Photos stay in the browser where you chose them. The app shares rooms and effects across sessions, so edit in one window at a time.
5. When ready to send commands, open the app's **Configuration** tab, disable `preview_only`, save, restart and reopen the UI. Choose **Play room**, check the light, then choose **Stop**. Re-enable preview and restart to block further output.

## Color palette

The palette is one gradient shared by all lights without a fixed color. The dots mark colors along it. **Rainbow** starts and ends with the same red so the moving pattern loops smoothly. The gradient direction decides where the gradient runs across the layout.

- Tap a dot to change or remove its color. Use **+** to add a color. A palette holds two to seven stops.
- Drag dots closer together for a sharper change. Spread them out for a longer blend. The two arrows reverse the colors. The shuffle icon selects a random still palette.
- **Brightness** scales each light’s own level. A light set to 50% with brightness at 82% receives 41%.
- **Speed** controls motion. **Pattern repetitions** changes how many times the pattern fits across the layout. **Background visibility** affects only the editor preview.

For an upright wall light try **Top to bottom**. With a horizontal rainbow, all three bands sample the same column. **One output** means the whole light gets a single color per update. The three numbered swatches show what the canvas samples at each band.

## Map a fixture to the canvas

Tap a light in Studio, then **Shape** to review its diagram. Manual adjustments are under **Advanced settings**. A profile is shared everywhere the light is used. Placement and rotation stay with each room or effect. A read-only registry lookup checks model, controller identifiers and device membership. Known models replace default bulb profiles in place. Custom paths, manual routes and explicit segment assignments take precedence.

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

Try **Rainbow**, select the light and tap **Gradient · Left to right** to change the field to **Top to bottom**. All points in one column of a horizontal rainbow see the same color. A vertical sweep shows different colors along an upright wall light. The numbered swatches follow the animation. Use **Follow palette** if the fixture has a fixed color. Use the shared palette under **Layout** for spatial sampling.

### Physical output

- **One color · blend all zones** averages the RGB samples for one light. Large strips use up to 128 evenly spaced samples for the blend.
- **One color · follow one zone** sends the chosen numbered sample to the whole light.
- **Separate color entities** requires one distinct RGB-capable light entity per zone. LED Studio groups two to 32 consecutive RGB entities named like `light.strip_segment_001` under `light.strip` when all share the same Home Assistant device. The three-band wall profile requires three. You can review the mapping in Advanced settings. The whole-light entity is excluded from output. Avoid linking the same segments as standalone lights or through groups. Never assign duplicate integrations for the same physical fixture. Review the target list before sending.
- Previewing or saving a shape sends no commands. Each separate color entity counts toward the limit of eight lights. Play again after editing to use the new map.

A model match describes geometry only. It does not grant independent hardware access. The profile is an editable representation of the installation. It cannot detect which way the light is mounted.

## Which lights appear?

**Scan lights** and **Devices** initially show color-capable lights. Each entry shows its supported formats. LED Studio checks the `supported_color_modes` attribute on Home Assistant light entities for RGB, RGBW, RGBWW, HS or XY. A light can be switched off or set to warm white and still qualify.

Select **Include tunable whites and dimmers** for other adjustable lights. This filter is shared between the two views until you reload. Power-only lights, switches and entities without recognized modes stay out of discovery. If a color fixture is missing, check what its integration exposes in Home Assistant and refresh discovery. The discovery log counts color lights, power-only lights and lights with unknown capabilities.

Filtering never removes a fixture from a saved room or effect. Rooms play color and tunable white lights. Dimmers and on/off lights can be placed on the canvas, but they are skipped when you play.

## Upgrading from the sample room

An untouched sample room from older versions opens on the empty canvas. Edited layouts and saved designs are preserved. **Remove samples** clears legacy placeholders from the current layout. It leaves your linked and custom devices in place. Use Undo if needed.

The **Virtual** tray lets you design fixtures without hardware. Virtual devices never receive commands. Use **Scan lights** to add real lights. The canvas play button controls the preview.

## Playback speed and limits

LED Studio picks an update speed for each light when you play:

| Light | Updates |
| --- | --- |
| Controlled through Home Assistant or Govee LAN | Up to 3 lights: every 0.5 seconds. 4 to 6: every second. 7 or 8: every 2 seconds |
| Govee, GoveeLife and Tuya cloud integrations | Every 15 seconds |
| Fixed color or still design | Every 5 seconds |
| **Animate zones** on Govee LAN (experimental) | 10 times a second |

- One room can play up to eight lights. Separate zone entities count as one light each.
- Lights share a limit of six updates per second, so more lights means slower updates for each one. **Animate zones** has its own limit. These are app limits, not vendor guarantees.
- At 1× speed, one Rainbow cycle takes 8.5 seconds. Slower speeds look better on lights that update less often.
- A light is skipped if it is unavailable, is turned off in the design or has no color or white control. **Details** in the playback banner lists skipped lights and the reason.
- A light drops out after three failed commands in a row. Stop and play again to bring it back.
- Only one room or **Try on light** can play at a time. Nothing resumes on its own after the app restarts.

**Logs** shows the current or most recent run. Rates count accepted Home Assistant calls and local UDP sends separately. Check the actual lights to confirm their response. The pause button on the canvas affects only the preview.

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
