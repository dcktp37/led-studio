## 0.4.0-alpha.8

- Send H7075 wall lights 10 blended colors instead of three separate ones. On a real one, an animation now moves smoothly instead of jumping. **After updating, open LED Studio once** and wait for the scan, so that saved designs change too.
- Govee LAN lights with a weak Wi-Fi connection start more reliably. A lost command could leave a light off, or without colors for up to 40 seconds. The app now repeats the start commands.
- Turning a light effect off now turns the light off. Before, a light that was on when the effect started went back to its earlier color, often white. Rooms still put every light back.
- Notice when a Govee LAN light that also has a Home Assistant entity is turned off in its own app. The effect kept playing to a dark light, and stopping it later could turn the light on.
- Ask a Govee LAN light for its status again if the reply got lost, so that a room can put it back.

## 0.4.0-alpha.7

- Fix Govee LAN lights that stayed on one color while an animation played along their length. The app sent some models more colors than they accept, so they ignored all of them. 24 models now get fewer.
- Animate nine more models along their length: H6072, H61F2, H7058, H70C5, H70C7, H70C9, H8057, H80C4 and H80C5.
- Apply library changes to saved rooms and effects. **After updating, open LED Studio once** and wait for the scan. Until then, saved designs play with their old colors. For an unsaved design that is playing, choose **Update lights**.
- Restore the brightness of a Govee LAN light that was off before it played.
- Start these lights with fewer commands, the way SignalRGB does.
- Remove the **Animate along the light** switch and the choice of one color for Govee LAN lights. Size and position on the canvas decide now. Stretch a light for many colors or shrink it to one spot for a single color.
- Replace the six shapes with two, **Point** and **Strip**. A strip can be stretched, turned and bent, so it covers light bars, wall lights and TV backlights. Lights you already placed keep their position. For a TV backlight that starts at another corner, use **Mirror** or rotate it.
- Stop blending the colors on 16 Govee LAN models made of separate pieces, such as light bars, panels, flood lights and string lights. Each piece gets a clear color, as in Govee's desktop app. H7075 now gets three colors this way instead of 10 blended ones.
- Add bends to any strip and remove any of its points.
- Other Govee LAN models start with one color. Choosing **Strip** sends them up to 10. **One color** goes back.

## 0.4.0-alpha.6

- Recognize more than 350 Govee models instead of 70, each with a name and a shape. The list is now built from the one that Govee publishes and from homebridge-govee.
- Recognize more than 700 Zigbee color lights by name and shape, from the library behind Zigbee2MQTT. This works through ZHA, deCONZ, Zigbee2MQTT and Hue bridges.
- Animate along the length of two more Govee LAN models, H7057 and H70C4.
- Offer **Separate color entities** for any Home Assistant light with 2–32 zones.
- Find Govee lights whose model starts with B or R, such as refurbished ones, on the local network.

## 0.4.0-alpha.5

- Show the animation along the length of Govee LAN lights instead of one color for the whole light. This is on by default for 46 models. For others, turn on **Animate along the light** in the light's settings. It replaces **Animate zones (experimental)**.
- Recognize 70 Govee models instead of 6, each with a name, a shape and the number of colors it takes.
- Fix lights that showed a single color even with **Animate zones** on.
- Update these lights 25 times a second instead of 10, and fade between the steps of an animation.
- Keep the preview in step with the lights while the open design plays.

## 0.4.0-alpha.4

The scan now follows the same rules in every home. Rules for specific hubs and light models are gone.

- List Hubitat lights in the scan like any other light.
- Never treat two lights as one because they are the same model. Entries are matched by hardware address or name only.
- When several integrations report one light, offer an entry that is ready to use.
- Find Govee lights of every model while they are off. This used to work for six models only.
- List Govee lights through Home Assistant when no light answers on the network, for homes that do not use LAN Control.

## 0.4.0-alpha.3

- List only lights that are ready to use after a scan. Unavailable lights, Govee lights without a LAN reply, Hue rooms and Hubitat entries are under **Choose manually** with the reason.
- Remove virtual lights and the sample room. Older ones are dropped from saved rooms and effects. Real lights stay in place.
- Replace the light tray in Studio with one **Your lights** button for lights that you added before.
- Scan again when you open **Devices** more than 30 seconds after the last scan.
- Treat Hubitat and Matter entries for a Govee light as copies when GoveeLife already lists that model, even if the names differ.

## 0.4.0-alpha.2

- Show a light once in the scan when several integrations report it, such as Hubitat and Govee. Entries are matched by hardware address, or by name when a hub does not report one.
- Offer the entry from Govee, Hue or another direct integration instead of its Hubitat copy. Hubitat keeps reporting lights that it no longer controls.
- Name Govee lights that do not answer on the network at the top of the scan, with what to check.
- Leave out groups, such as a Hue room, when their lights are already listed.
- Leave out lights that are hidden in Home Assistant. To remove an entry from the scan, turn off **Visible** in its Home Assistant settings.
- All of these stay under **Choose manually**, with the reason.
- Use the shape of a matching Govee entry even when that controller does not answer on the network.
- Never offer the lights that older versions of LED Studio created.

## 0.4.0-alpha.1

LED Studio now does two things, with a switch between them at the top of the editor.

- **Room** plays one animation across all of your lights. One button starts it and one stops it.
- **Light effect** saves an animation to one light, to turn on and off later.
- When you stop, each light goes back to what it was doing before.
- With the integration, every saved room and effect is a switch in Home Assistant. The LED Studio card lists the effects of each light.
- The app now plays effects too, so they work on Govee LAN lights and lights with separate zones.
- Play up to 24 lights at once. Playback continues after a restart, and lights that stop responding are tried again.
- **Save** updates what you have open. Use the pencil to rename it or save a copy.
- Removed **Follow room**, rejoin rules, timers, per-light overrides, the playback target dialog and **Apply frame**.

To update:

- **Update both the app and the integration**, restart Home Assistant, refresh your dashboards and open LED Studio once.
- Saved scenes are kept under **Saved → Rooms**. Effects that older versions saved to a light are gone and need to be made again.
- The extra **· LED Studio** light entities and the `led_studio` actions are gone. Use the new switches or the card in dashboards and automations.

## 0.3.0-alpha.1

- Set up the companion once for all compatible Home Assistant color lights. The default setup creates no duplicate entities.
- Add the **LED Studio** card to control original lights, select device or Studio effects and choose when to rejoin a running room.
- Existing per-light entries enable the same features and keep their native effect pickers. The companion imports their saved effects.
- **Update both the app and Marketplace integration** for home-wide controls. Restart Home Assistant Core and refresh the dashboard. Existing setups need no new entry. Direct Govee LAN streams continue to use the app.

## 0.2.0-alpha.4

- **Scan lights** combines live Govee LAN replies with available lights registered through Home Assistant. Tap a preview to place a light. Scanning and adding leave physical lights unchanged.
- See each source and distinguish power reported by Home Assistant from a LAN reply. Search larger scans by name, network or model.
- **Choose manually** lists compatible Home Assistant entities missing from the scan. Unavailable entries stay disabled for new links.
- Recognize common strip, TV backlight and light bar model descriptions without guessing additional outputs.
- Update the LED Studio app only. The optional dashboard integration is unchanged.

## 0.2.0-alpha.3

- Tap a Govee LAN preview to add that controller to your layout or select it in Studio. Every scan result gets one tile. Choosing a tile leaves physical lights unchanged.
- Keep unmatched Govee profiles under **Saved outside this scan**. Saved scenes and device positions stay intact.
- **Refresh** requests a new scan. Each tile shows the reported power at scan time or **Power unknown**. Diagram colors illustrate the fixture.
- Update only the LED Studio app. The optional dashboard integration is unchanged.

## 0.2.0-alpha.2

- Show a row for every Govee LAN scan result above the separate saved device list. Add lights directly from the scan or configure an existing device.
- Recognize strips such as the H61E0 when Home Assistant supplies a full Govee ID without a model. Preserve manual shapes and output mappings.
- Suggest a shape for a matching duplicate Home Assistant entry. Choose **Review** to verify the controller before switching that saved device to LAN.
- With preview off, use **Test → Send blue** to check a single LAN controller at 35% brightness. The light stays on until changed.
- Show the route before playback, live command counts and the last run’s errors. Home Assistant acceptance and LAN sends cannot confirm a physical change.
- Update the LED Studio app only. The optional dashboard integration is unchanged.

## 0.2.0-alpha.1

- Add an optional dashboard light with an Effects menu. Add this same repository to HACS as an Integration, download LED Studio, restart Core and select a local RGB light in Devices & services.
- Save animated effects to scene devices by default, or choose all compatible dashboard lights, specific lights or Studio only. Saving leaves the physical lights unchanged.
- Give a dashboard light independent control. Choose Follow room to rejoin the current frame. Configure manual, timer, power cycle, scene change or next-frame rules.
- View independent lights and their timer status from the playback banner. Release or resume a managed light while the rest of the room continues.
- Existing layouts and bindings stay in place. Dashboard handoff applies to the Home Assistant route. Direct Govee LAN and DreamView streams remain separate.

## 0.1.0-alpha.9

- Keep the selected light name and output summary readable on phones. Let editing buttons and direction controls wrap below them.
- Explain how the color dots shape the shared gradient. Show each color’s position when editing and label scene brightness separately.
- Clarify the preview visibility and pattern repetition controls.

## 0.1.0-alpha.8

- Discover Home Assistant and Govee LAN lights together. Choose a light once. Exact device matches use LAN automatically, including previously placed fixtures.
- Recognize H7075 wall lights, H707C rooflines, H61E0 strips, H6167 and H6199 TV backlights and H6076 floor lamps. Upgrade default bulb shapes in place.
- Group numbered RGB segments from the same registered device. Keep manual controls under **Advanced settings** for recognized fixtures.
- Use **Devices → Scan details** to review the matches. Two lights with the same model stay separate unless they share the full device identity.

## 0.1.0-alpha.7

- Add direct Govee discovery under **Devices → Scan LAN**. Choose **Configure → Control path** to pair an existing light without adding a duplicate.
- Send whole-light color, brightness and power directly. Home Assistant and Matter remain selectable through existing entities. A failed LAN scan never switches paths automatically.
- Try experimental DreamView in **Play on lights** for 2–64 mapped zones. Support varies by firmware. Logs distinguish local sends from Home Assistant responses.
- Use host networking for multicast discovery with Supervisor-only web access. Discovery briefly needs UDP 4002. Check LAN Control in Govee Home before scanning.

## 0.1.0-alpha.6

- Tap a fixture and choose **Shape** to set its orientation and sample zones. Existing lights keep their placement.
- Add a three-band H7075 wall light and recognize selected models during discovery.
- Rotate devices on the canvas and inspect live samples. Preview, Apply frame and background playback use the same zone positions.
- For single-color entities choose a blend or one zone. Map independent color entities for separate zone output.

## 0.1.0-alpha.5

- Show color lights by default in Add lights and Devices. Label supported color formats.
- Hide power-only lights and switches. Offer tunable whites and dimmers through an optional filter.
- Preserve existing layouts and scene links. Report discovery counts by capability in Logs.

## 0.1.0-alpha.4

- Start with a blank canvas and a light picker. Devices lists discovered Home Assistant entities.
- Recognize the untouched sample draft from previous versions. Keep edited layouts and saved scenes.
- Separate linked lights from virtual fixtures and hide playback when output is unavailable.
- Give discovery, output setup and playback controls room on narrow screens.

## 0.1.0-alpha.3

- Added timed and continuous background playback for selected color and tunable white entities.
- Added per-light update rates, transition support, skipped-update counts, latency, and automatic error cutoff.
- Added built-in effects reported by Home Assistant to Apply frame.
- Kept preview-only mode and made every light opt-in for each new run.

## 0.1.0-alpha.2

- Start canvas resizing after layout and effect initialization to avoid errors when loading a saved scene.

## 0.1.0-alpha.1

- First HAOS test package with Ingress and preview enabled by default.
- Added Home Assistant light discovery and manual frame output.
- Added persistent layouts, device profiles and scenes, animated canvas previews and WLED preset tools.
- Added structured logs, per-device debug timing and an in-app log viewer.
