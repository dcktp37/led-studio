# LED Studio

LED Studio has two modes. Switch between them at the top of the editor. Each keeps its own work in progress.

## Room

Room plays one animation across all of your lights.

1. Choose **Scan lights**, add your lights and drag them to match your room.
2. Pick an animation such as **Rainbow**.
3. Choose **Play room**. You can close the app. The room keeps playing until you choose **Stop**, even if the app or Home Assistant restarts.
4. Choose **Save** to keep the room. After that, **Save** updates it. Use the pencil to rename it or save a copy.

**Play room** is available after you turn off `preview_only`. See [First test](#first-test).

While a room plays, it controls every light in it. If something else changes one of those lights, the room sends its color again. To leave a light out, turn it off in the **Lights** list before you play. Changes you make in the editor reach the lights when you choose **Update lights** or **Save**. One room plays at a time, so starting another one replaces it.

When you stop a room, each light goes back to what it was doing before: its color and brightness, off, or its own light effect.

## Light effects

A light effect belongs to one light.

1. Choose **Light effect** and pick a light.
2. Design the animation. **Turn on** plays it on the light now. Choose **Stop** when you are done.
3. Choose **Save** and name it. Saving does not turn the light on. If the effect is on, it switches to the new version.
4. Turn it on and off under **Saved**, or in Home Assistant.

You can have effects on for several lights at once. Each light has one effect at a time, so turning on another one replaces it. If a room uses the light, the effect waits and continues when the room stops.

Turning an effect off turns the light off. If you change the light yourself, the effect stops and the light keeps your change. Noticing your changes requires the integration.

## Use it in Home Assistant

The app plays rooms and effects by itself. The LED Studio integration adds them to Home Assistant.

1. On Home Assistant 2026.11 or newer open [LED Studio in Marketplace](https://my.home-assistant.io/redirect/marketplace_repository/?owner=dcktp37&repository=led-studio&category=integration) or use **Settings → Marketplace → Add from link**. Enter `https://github.com/dcktp37/led-studio`, connect GitHub if asked, and choose **Integration** if prompted. Install it. On older releases use **HACS → Custom repositories**.
2. Restart Home Assistant if asked. Then confirm the setup under **Settings → Devices & services → Add integration → LED Studio** if it did not open automatically.

Every saved room and effect is now a switch on the **LED Studio** device. Use the switches on dashboards, with voice assistants and in automations. The switches are unavailable while the app is stopped. Deleting a design in the app removes its switch.

```yaml
action: switch.turn_on
target:
  entity_id: switch.led_studio_movie_night
```

### Dashboard card

Edit a dashboard and choose **Add card → LED Studio**. The card controls a color light and lists its saved effects. Leave the entity blank to switch between lights on the card, or pin one color light. Refresh the browser or reopen the Companion App after installing. No separate JavaScript resource is needed. For a manual card use the following YAML.

```yaml
type: custom:led-studio-card
```

### What stops an effect

- A command to the light from a dashboard, voice, a scene or an automation. This includes commands to a group, area or label that contains the light. Adaptive Lighting and similar automations count too, so exclude lights that run effects.
- Turning the light off at the light itself or in its own app, once Home Assistant sees it. Cloud integrations can take a minute or more. The first 15 seconds of an effect do not count, or 60 for a cloud or Govee LAN light. A color change made in another app is not noticed, and the effect paints over it.

## Updating from 0.3 or earlier

This version replaces the old playback. Stop playback, make a backup, then:

1. Update the app under **Settings → Apps** and the integration in **Settings → Marketplace** (or HACS). They must have the same version.
2. Restart Home Assistant and refresh your dashboards.
3. Open LED Studio once. This hands your saved designs to the player and creates their switches.

What changes:

- Your saved scenes are now under **Saved → Rooms**.
- Effects that older versions saved to a light are gone. Make them again in **Light effect**.
- The extra **· LED Studio** light entities and the `led_studio` actions are gone. Use the new switches or the card in dashboards and automations.
- **Follow room**, rejoin rules, timers, per-light overrides and **Apply frame** are gone. **Play room** also works with still designs.

## Scan lights

Tap **Scan lights** or **Devices → Refresh**. Select a preview to place that light or reopen it in Studio. Every light on this page is ready to use. All others are under **Choose manually** with the reason. The page scans again when you open it more than 30 seconds after the last scan. Search appears when the scan has more than four results. Scanning and adding do not turn lights on.

- **Govee LAN** shows controllers that answered the local scan. Verified matches use one tile. When at least one controller answers, a Govee light that does not answer is under **Choose manually**. Check its power and LAN Control, then refresh. When none answers, the scan lists your Govee lights through Home Assistant. A saved LAN route stays assigned until you change it.
- **Via HA** includes available light entities linked to devices in the Home Assistant registry. Sources include Zigbee via ZHA or Zigbee2MQTT with MQTT discovery, Z-Wave JS, Bluetooth integrations, Matter, Hue, ESPHome and WLED. Generic MQTT entries use the MQTT label unless a Zigbee2MQTT identifier is present. Home Assistant reports the last known state, which may be stale. Pair devices in their usual integration first. LED Studio does not pair radios or poll arbitrary network devices.
- **Choose manually** lists every other compatible Home Assistant entity: unavailable lights, Govee lights without a LAN reply, copies of a listed light, groups, lights that are hidden in Home Assistant, and Hue rooms and zones. Use it also for lights without registry metadata or when registry access fails. Unavailable entries cannot be added from this list. The manual count includes those entries. Unchecking a manual light removes it from this layout. To remove a scanned light, select it in Studio and tap the trash button.
- A model description can suggest a strip or bar. A single HA color entity still receives one color unless separate controls are mapped. Integrations without a shared hardware ID may show separate entries for the same fixture if their names differ. Give both entries the same name, or turn off **Visible** for one of them in its Home Assistant settings.

## Govee over the local network

1. In Govee Home, open the light’s settings and enable **LAN Control** if available. Put the light and Home Assistant on the same trusted local network. Give other lighting controllers a break during the test.
2. Open **Scan lights**. Discovery checks Home Assistant and Govee LAN together, even in preview. Select the fixture once. Matched lights use the Home Assistant name and local controller. Existing lights with an exact match are updated in place. No output is sent during discovery.
3. Open **Devices → Light scan** and tap **Refresh** after enabling LAN Control. Each controller that replied gets a selectable preview. Tap its name or diagram to place the light in Studio or select it in the current layout. **Configure** edits a saved device. Selecting a preview sends no commands. The diagram illustrates the fixture shape. **On at scan**, **Off at scan** and **Power unknown** describe the power reported during discovery. A device can answer while its LEDs are off.

   A saved light that misses a scan leaves this page until it answers again. It stays in your saved rooms and effects. To place it before then, use **Your lights** in Studio.
4. If two Home Assistant entries share a name and entity stem and only one has a verified Govee match, the other can inherit a suggested shape. Choose **Review** and check the address and controller suffix in Govee Home. **Use LAN** keeps the saved fixture and changes its control path everywhere it is used. **Add separately** creates another fixture. Close the dialog to leave the route unchanged. If the device ID is unavailable, the LAN result stays separate. Add that local fixture once, or use **Configure → Advanced settings → Control path** to pair it after verifying its identity. Avoid adding an additional copy of the same light.
5. With output enabled and playback stopped, choose **Test → Send blue** beside a LAN controller to check its identity. This turns only that controller blue at 35% brightness and leaves it on. A test does not change saved pairings.
6. With output enabled, choose **Play room** on a layout containing only your test light. A local send reports the datagram leaving the app. Check the physical light to verify it arrived. While the open design plays, the preview shows the same moment of the animation as the lights.
7. Size and position on the canvas decide what a light shows. Stretch it across the animation for many colors at once. Shrink it to one spot for a single color that changes with that spot. This works right away for the models in [the table below](#map-a-fixture-to-the-canvas). To try it on another Govee LAN light, open **Shape → Advanced settings** and choose its shape. It then gets up to 10 colors. If it ignores them, choose **One color** there. The colors follow the direction in which you draw the light. An upright lamp shows one color at a time in an animation that moves sideways, so rotate the light or change the direction under **Palette mapping**. If the colors run the wrong way, use **Reverse zone order**. Stopping restores the previous color.

While it plays, tap the playback banner to see the route, accepted Home Assistant calls, local sends and errors for each light. If the blue test worked, the details should show the light on Govee LAN. A Home Assistant entity listed there uses the integration instead. If a light does not respond, choose **Shape → Advanced settings → One color** and try again.

Home Assistant entities, including Matter or cloud integrations, are optional alternatives. For a paired Home Assistant fixture, switch back explicitly under **Advanced settings → Control path**. For a LAN-only fixture, remove it from the layout and link the desired Home Assistant entity separately. Avoid high-frequency updates on cloud routes. Saved LAN pairings use a device identifier and refresh addresses through discovery when opening the editor and before output as needed. If a light gets a new address while it plays, the app may keep sending to the old one. Stop and play again.

The app uses host networking for multicast. On HAOS the web UI listens on the Supervisor bridge at the assigned Ingress port and checks the Supervisor peer. Local scans send UDP to `239.255.255.250:4001`, use reply port 4002 briefly, and query private IPv4 devices on port 4003. LAN commands are unauthenticated. Only use this feature on a trusted network. If port 4002 is busy, another integration or app may own it. Choose one LAN listener or keep the existing Home Assistant route. If the scan is empty, check LAN Control, multicast routing and Wi-Fi client isolation.

Protocol references include [Govee LAN Control](https://app-h5.govee.com/user-manual/wlan-guide) and [community documentation of the experimental segment channel](https://github.com/damient/govee-toolkit/blob/main/docs/protocol/lan.md).

## First test

1. Start the app and select **Open web UI**. The first screen shows how many color lights were found and available, plus the total linked to this layout. Discovery sends no light commands.
2. Select **Scan lights** on the empty canvas and tap one color light you can see. For a missing light, use **Choose manually** and select **Update layout**. If a fixture appears through several integrations, select only one. Avoid adding both a group and its members.
3. Known models get a profile automatically. Drag the light into place. Use **Advanced settings** to change its shape, optional LED count or wiring direction. A strip can bend around a corner or a screen. Each numbered zone samples its own position. A single Home Assistant entity receives one color at a time.
4. In **Studio**, drag the fixture, choose a palette, lower the brightness and choose **Save**. Reopen it under **Saved**. Photos stay in the browser where you chose them. The app shares rooms and effects across sessions, so edit in one window at a time.
5. When ready to send commands, open the app's **Configuration** tab, disable `preview_only`, save, restart and reopen the UI. Choose **Play room**, check the light, then choose **Stop**. Re-enable preview and restart to block further output.

## Color palette

The palette is one gradient shared by all lights without a fixed color. The dots mark colors along it. **Rainbow** starts and ends with the same red so the moving pattern loops smoothly. The gradient direction decides where the gradient runs across the layout.

- Tap a dot to change or remove its color. Use **+** to add a color. A palette holds two to seven stops.
- Drag dots closer together for a sharper change. Spread them out for a longer blend. The two arrows reverse the colors. The shuffle icon selects a random still palette.
- **Brightness** scales each light’s own level. A light set to 50% with brightness at 82% receives 41%.
- **Speed** controls motion. **Pattern repetitions** changes how many times the pattern fits across the layout. **Background visibility** affects only the editor preview.

For an upright strip try **Top to bottom**. With a horizontal rainbow, all of its zones sample the same column. **One output** means the whole light gets a single color per update. The numbered swatches show what the canvas samples at each zone.

## Map a fixture to the canvas

Tap a light in Studio, then **Shape** to review its diagram. Manual adjustments are under **Advanced settings**. A profile is shared everywhere the light is used. Placement and rotation stay with each room or effect. A read-only registry lookup checks model, controller identifiers and device membership. Known models replace the default point in place. Custom paths, manual routes and explicit segment assignments take precedence.

There are two shapes:

- **Point**: one spot, one color. Use it for bulbs, spotlights and most lamps.
- **Strip**: any light with a length, such as an LED strip, light bar, upright lamp or TV backlight. Set the number of zones, then shape it on the canvas:
  - Drag an end to change the length or angle.
  - Tap **+** to add a bend and drag it into place. Select a point and use the minus button to remove it.
  - A strip that goes around a screen keeps its corners square while you drag them. Remove its last point if the bottom is open.
  - The dot with the **1** is the start. If yours starts at another corner, use **Mirror** under **Layout** or rotate it twice. **Reverse zone order** changes the direction.

LED Studio has a built-in library that gives each light a name, a shape and a starting position, such as upright or around a screen:

- **Govee**: more than 350 models.
- **Zigbee**: more than 700 color lights from many brands, whether they reach Home Assistant through ZHA, deCONZ, Zigbee2MQTT or a Hue bridge.
- **Other lights** get a shape if their model name describes one, such as "light strip". Everything else starts as a point.

These Govee models take several colors over Govee LAN, so each part of the light shows the part of the canvas under it:

H6046, H6047, H6048, H6056, H6061, H6062, H6065, H6066, H6067, H606A, H6072, H6076, H6079, H60A1, H610A, H612C, H6167, H6168, H618C, H619A, H619B, H619C, H619D, H619E, H619Z, H61A0, H61A1, H61A2, H61A3, H61A5, H61B3, H61C2, H61C3, H61C5, H61D5, H61E0, H61E1, H61E6, H61F2, H6609, H702A, H7039, H7053, H7057, H7058, H7075, H70B1, H70BC, H70C4, H70C5, H70C7, H70C9, H8022, H8057, H8072, H80C4, H80C5.

Other Govee models start with one color, because no source says that they accept several over LAN. Zigbee lights always show one color at a time.

Names come from the list that Govee publishes, from homebridge-govee and from the library behind Zigbee2MQTT. Color counts come from Govee's own apps, as collected by govee-toolkit, and from the device list of SignalRGB. If they disagree, LED Studio uses the lower number, because a light can ignore a packet with too many colors. Lights made of separate pieces, such as light bars, panels and string lights, show each color with a clear edge. On the others the light blends its colors. Listed models never get more than their number, even if you set more zones. Other models never get more than 10. H6076, H61E0 and H7075 were confirmed on real lights. Most others have not been yet. H7057 and H70C4 were tested by the author of govee-toolkit. Panels, curtains and pairs of light bars are strips in the order of their colors. Bend them to match your installation. Ceiling lights, projectors and sets of spotlights are points.

These are editable sampling defaults. They do not measure the installed LEDs or prove independent hardware control. Actual compatible segment entities take precedence on the Home Assistant route. If the integration omits model information or the template API is restricted, choose the shape manually.

Try **Rainbow**, select the light and tap **Gradient · Left to right** to change the field to **Top to bottom**. All points in one column of a horizontal rainbow see the same color. A vertical sweep shows different colors along an upright strip. The numbered swatches follow the animation. Use **Follow palette** if the fixture has a fixed color. Use the shared palette under **Layout** for spatial sampling.

### Physical output

Govee LAN lights always get the colors of their zones. For lights in Home Assistant, choose under **Shape**:

- **One color · blend all zones** averages the RGB samples for one light. Large strips use up to 128 evenly spaced samples for the blend.
- **One color · follow one zone** sends the chosen numbered sample to the whole light.
- **Separate color entities** requires one distinct RGB-capable light entity per zone. LED Studio groups two to 32 consecutive RGB entities named like `light.strip_segment_001` under `light.strip` when all share the same Home Assistant device. You can review the mapping in Advanced settings. The whole-light entity is excluded from output. Avoid linking the same segments as standalone lights or through groups. Never assign duplicate integrations for the same physical fixture. Review the target list before sending.
- Previewing or saving a shape sends no commands. Each separate color entity counts toward the limit of 24 lights. Choose **Update lights** after editing to use the new map.

A model match describes geometry only. It does not grant independent hardware access. The profile is an editable representation of the installation. It cannot detect which way the light is mounted.

## Which lights appear?

**Scan lights** and **Devices** initially show color-capable lights. Each entry shows its supported formats. LED Studio checks the `supported_color_modes` attribute on Home Assistant light entities for RGB, RGBW, RGBWW, HS or XY. A light can be switched off or set to warm white and still qualify.

Select **Include tunable whites and dimmers** for other adjustable lights. This filter is shared between the two views until you reload. Power-only lights, switches and entities without recognized modes stay out of discovery. If a color fixture is missing, check what its integration exposes in Home Assistant and refresh discovery. The discovery log counts color lights, power-only lights and lights with unknown capabilities.

Filtering never removes a fixture from a saved room or effect. Rooms play color and tunable white lights. Dimmers and on/off lights can be placed on the canvas, but they are skipped when you play.

## Your lights

**Your lights** in Studio lists the lights that you have added before. Tap one to place it again. Use **Scan lights** to add new ones. The canvas play button controls the preview.

Virtual lights and the sample room from older versions are gone. LED Studio removes them from saved rooms and effects. Your real lights stay in place.

## Playback speed and limits

LED Studio picks an update speed for each light when you play:

| Light | Updates |
| --- | --- |
| Controlled through Home Assistant or Govee LAN | Up to 3 lights: every 0.5 seconds. 6 lights: every second. 12: every 2 seconds. 24: every 4 seconds |
| Govee, GoveeLife and Tuya cloud integrations | Every 15 seconds |
| Fixed color or still design | Once, then every minute in case the light missed it |
| Several colors along a light on Govee LAN | 25 times a second, slower with more than 10 lights |

- Rooms and effects can use up to 24 lights each. Separate zone entities count as one light each.
- All animated lights share a limit of six updates per second, so more lights means slower updates for each one. Govee LAN lights with several colors have their own limit. These are app limits, not vendor guarantees.
- At 1× speed, one Rainbow cycle takes 8.5 seconds. Slower speeds look better on lights that update less often.
- Cloud accounts can have a daily command limit. One cloud light that is animated all day takes about 5,800 commands. Govee LAN has no such limit.
- A light that stops responding is tried again, at least once a minute, until it answers or you stop. Lights that are turned off in the design or have no color or white control are left out.
- After you stop, the app tries for up to 10 minutes to put an unreachable light back.
- A light that was running a scene from the Govee app gets its previous color back, but not the scene. LED Studio cannot read those scenes.

**Logs** shows what each light is doing. Rates count accepted Home Assistant calls and local UDP sends separately. Check the actual lights to confirm their response. The pause button on the canvas affects only the preview.

## WLED

Use the WLED shelf to import a preset backup or connect directly from the browser. Direct access can be blocked by HTTPS or LAN permissions. Imported files are read-only. The export tool creates JSON for manual use in WLED. Direct recall of a connected slot changes the controller and is disabled in preview mode. Browser-to-controller requests report their result in the editor, outside the HA service log.

## Logs and troubleshooting

- **Log** in Home Assistant shows startup, discovery totals, command results and errors. **Logs** in the editor shows the latest 300 events since startup. Choose **Refresh** or **Copy logs**.
- For per-entity timing, set `log_level` to `debug`, save and restart. Reproduce the issue and copy the log before restarting again. Return to `info` for routine use. Review and redact entity IDs before sharing logs.
- If installation fails before startup, inspect the Supervisor logs in **Settings → System → Logs**. Check Docker Hub connectivity and available storage.
- If discovery fails, check that Home Assistant Core is running and use **Refresh discovery**. A missing Supervisor token or HTTP 401/403 suggests an app permission or installation problem. Never paste a token into the editor.
- If an update fails for one light, check its state and integration in Home Assistant. The playback banner lists the reason. Other lights keep playing.
- If a saved design has no switch in Home Assistant, check that the integration is installed and has the same version as the app. Then open the design in LED Studio and choose **Save** again.
- A save conflict means another session updated the shared workspace. Reload to get the latest version. Uncommitted edits in this tab will be lost.

The app uses Supervisor Ingress and the Home Assistant API. It reads states for discovery and requests light power, color, brightness, transitions and effects. With the integration installed, it sends commands and shares saved designs through it. The Supervisor credential stays on the server. Saved app data lives in `/data/studio.sqlite`. Before uninstalling, stop everything that is playing so that your lights are put back, and make a backup.
