# LED Studio

## First test

1. Start the app and select **Open web UI**. The first screen shows how many color lights were found and available, plus the total linked to this layout. Discovery sends no light commands.
2. Select **Add lights** on the empty canvas or use **Devices → Discovered lights**. Pick one color light you can see, check its entity ID and select **Update layout**. If a fixture appears through several integrations, select only one. Avoid adding both a group and its members.
3. Under **Devices**, select the linked light. Set its shape, optional LED count and wiring direction. A TV backlight can wrap three or four sides. Each numbered zone samples its own position. A single Home Assistant entity receives one color at a time.
4. In **Studio**, drag the fixture, choose a palette, lower the brightness and save a scene. Reopen it under **Scenes**. Photos stay in the browser where you chose them. The app shares layouts and scenes across sessions, so edit in one window at a time.
5. When ready to send commands, open the app's **Configuration** tab, disable `preview_only`, save, restart and reopen the UI. Select **Apply frame**, review the captured targets, then confirm. **Play on lights** appears when output is enabled and a Home Assistant entity is in the layout. A zero level turns the light off. For on/off lights, any positive level turns them on at their normal level. Re-enable preview and restart to block further output.

**Apply frame** targets up to 32 linked entities once. If a light advertises effects, its menu also lets you select one. This sends that effect name and the requested brightness instead of a sampled color. Playback of that effect depends on the integration. It can continue independently until changed through the device or Home Assistant.

## Map a fixture to the canvas

Tap a light in Studio, then **Shape**. Select the type, review the diagram and choose **Save device**. A profile is shared by all scenes. Placement and rotation stay with the scene. A read-only model lookup during discovery can suggest a shape or set it for a newly linked RGB light. Existing devices keep their current shape. If the integration omits model information or the template API is restricted, choose the shape manually.

For a Govee H7075, choose **Wall light**. The ribbed end marks the top of the housing. Numbering starts at the first illuminated band below it. Tap **↻ 90°** to rotate or drag an endpoint to match the mounting angle and size. Use **Reverse zone order** to swap the order of the outputs without moving the housing. For a TV, select three or four sides and match the start corner and direction to the installation.

Try **Rainbow**, select the light and tap **Scene · Left to right** to change the field to **Top to bottom**. All points in one column of a horizontal rainbow see the same color. A vertical sweep shows different colors along an upright wall light. The numbered swatches follow the animation. Use **Follow palette** if the fixture has a fixed color. Use the shared palette under **Layout** for spatial sampling.

### Physical output

- **One color · blend all zones** averages the RGB samples for one light. Large strips use up to 128 evenly spaced samples for the blend.
- **One color · follow one zone** sends the chosen numbered sample to the whole light.
- **Separate color entities** requires one distinct RGB-capable light entity per zone. Under **Shape**, assign the actual segment entities in order. The whole-light entity is excluded from output. Avoid linking the same segments as standalone lights or through groups. Never assign duplicate integrations for the same physical fixture. Review the target list before sending.
- Previewing or saving a shape sends no commands. Apply frame supports 32 total targets. Play on lights defaults to Skip per output and allows up to eight selected tracks within the existing rate budget. Start playback again after editing to capture the new map.

A model match describes geometry only. It does not grant independent hardware access. The profile is an editable representation of the installation. It cannot detect which way the light is mounted.

## Which lights appear?

**Add lights** and **Devices** initially show color-capable lights. Each entry shows its supported formats. LED Studio checks the `supported_color_modes` attribute on Home Assistant light entities for RGB, RGBW, RGBWW, HS or XY. A light can be switched off or set to warm white and still qualify.

Select **Include tunable whites and dimmers** for other adjustable lights. This filter is shared between the two views until you reload. Power-only lights, switches and entities without recognized modes stay out of discovery. If a color fixture is missing, check what its integration exposes in Home Assistant and refresh discovery. The discovery log counts color lights, power-only lights and lights with unknown capabilities.

Filtering never removes a fixture from a saved scene. Existing power-only links can still receive a confirmed frame when shown on the canvas. Remove any unwanted fixture from the layout before applying a frame.

## Upgrading from the sample room

An untouched sample room from older versions opens on the empty canvas. Edited layouts and saved scenes are preserved. **Remove samples** clears legacy placeholders from the current layout. It leaves your linked and custom devices in place. Use Undo if needed.

The **Virtual** tray lets you design fixtures without hardware. Virtual devices never receive commands. Use **Manage lights** to add real lights. The canvas play button controls the preview.

## Background playback

1. Choose an animated palette such as Rainbow. At 1× speed, one cycle takes 8.5 seconds. Slower speeds work well with longer update intervals.
2. Choose **Play on lights**. Pick **Every 2 s** on one known local color or tunable white entity. Leave cloud-controlled devices and duplicate paths on **Skip**. The app cannot tell which path is local. A fixed override can be cleared through **Follow palette**.
3. Leave **30 seconds · Test** selected and choose **Start playback**. The app turns on selected lights at their scene brightness. It sends a color or white temperature on changes, with transitions for lights that advertise them. Repeated commands can override manual controls or automations, including turning a light back on.
4. Close the editor and reopen it. Tap the playback banner to view progress or **Stop playback** to end the run. A request already in flight can finish. The lights keep their last setting. The local preview pause button affects only the canvas.

The player captures a loop of 256 samples per selected light from the layout. A strip exposed as one light receives one color at a time. Playback uses a shared clock and skips late updates. One run supports up to eight entities with a combined limit of six requested calls per second. These are app limits, not vendor guarantees. Use a device effect for smooth high-speed motion where available.

The host runs the captured loop without an open browser. Editing or saving another scene does not alter an active run. Stop playback before starting another scene or applying a frame. The timer and Skip choices reset for each new run. **Run until stopped** ends on manual stop or app restart. A light stops participating after three consecutive reported service failures. No playback resumes automatically on boot.

**Logs** shows the current or most recent run. Rates reflect accepted Home Assistant calls. Check the actual lights to confirm their response. Skipped updates indicate a slow service call. Unchanged samples do not need a new command.

## WLED

Use the WLED shelf to import a preset backup or connect directly from the browser. Direct access can be blocked by HTTPS or LAN permissions. Imported files are read-only. The export tool creates JSON for manual use in WLED. Direct recall of a connected slot changes the controller and is disabled in preview mode. Browser-to-controller requests report their result in the editor, outside the HA service log.

## Logs and troubleshooting

- **Log** in Home Assistant shows startup, discovery totals, command results and errors. **Logs** in the editor shows the latest 300 events since startup. Choose **Refresh** or **Copy logs**.
- For per-entity timing, set `log_level` to `debug`, save and restart. Reproduce the issue and copy the log before restarting again. Return to `info` for routine use. Review and redact entity IDs before sharing logs.
- If installation fails before startup, inspect the Supervisor logs in **Settings → System → Logs**. Check Docker Hub connectivity and available storage.
- If discovery fails, check that Home Assistant Core is running and use **Refresh discovery**. A missing Supervisor token or HTTP 401/403 suggests an app permission or installation problem. Never paste a token into the editor.
- If an update fails for one light, check its state and integration in Home Assistant. The response lists rejected and unavailable entities. Other lights can still change.
- A save conflict means another session updated the shared workspace. Reload to get the latest version. Uncommitted edits in this tab will be lost.

The app uses Supervisor Ingress and the Home Assistant API. It reads states for discovery and requests only light power, color, brightness, transitions and effects. The Supervisor credential stays on the server. Saved app data lives in `/data/studio.sqlite`. Make a backup before uninstalling.
