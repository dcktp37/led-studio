# LED Studio

## First test

1. Start the app and select **Open web UI**. The example room uses virtual fixtures.
2. Select **Blank → Start blank**, then **Home Assistant lights**. Pick one color light you can see, check its entity ID and select **Update layout**. If a fixture appears through several integrations, select only one. Avoid adding both a group and its members.
3. Under **Devices**, select the linked light. Set its shape, optional LED count and wiring direction. A TV backlight can wrap three or four sides. Zones describe the visual preview. A single Home Assistant light receives one color, even with many simulated zones.
4. In **Studio**, drag the fixture, choose a palette, lower the brightness and save a scene. Reopen it under **Scenes**. Photos stay in the browser where you chose them. The app shares layouts and scenes across sessions, so edit in one window at a time.
5. When ready to send commands, open the app's **Configuration** tab, disable `preview_only`, save, restart and reopen the UI. Select **Apply frame**, review the captured targets, then confirm. A zero level turns the light off. For on/off lights, any positive level turns them on at their normal level. Re-enable preview and restart to block further output.

The app sends a single snapshot per confirmation, up to 32 entities. Playback stays on the canvas. A successful service call means Home Assistant accepted it. Check the actual lights before assuming a cloud service completed the change. Closing the editor or stopping the app leaves lights in their current state.

## WLED

Use the WLED shelf to import a preset backup or connect directly from the browser. Direct access can be blocked by HTTPS or LAN permissions. Imported files are read-only. The export tool creates JSON for manual use in WLED. Direct recall of a connected slot changes the controller and is disabled in preview mode. Browser-to-controller requests report their result in the editor, outside the HA service log.

## Logs and troubleshooting

- **Log** in Home Assistant shows startup, discovery totals, command results and errors. **Logs** in the editor shows the latest 300 events since startup. Choose **Refresh** or **Copy logs**.
- For per-entity timing, set `log_level` to `debug`, save and restart. Reproduce the issue and copy the log before restarting again. Return to `info` for routine use. Review and redact entity IDs before sharing logs.
- If installation fails before startup, inspect the Supervisor logs in **Settings → System → Logs**. Check Docker Hub connectivity and available storage.
- If discovery fails, check that Home Assistant Core is running and use **Refresh discovery**. A missing Supervisor token or HTTP 401/403 suggests an app permission or installation problem. Never paste a token into the editor.
- If an update fails for one light, check its state and integration in Home Assistant. The response lists rejected and unavailable entities. Other lights can still change.
- A save conflict means another session updated the shared workspace. Reload to get the latest version. Uncommitted edits in this tab will be lost.

The app uses Supervisor Ingress and the Home Assistant API. It reads states for discovery and requests only light power, color and brightness changes. The Supervisor credential stays on the server. Saved app data lives in `/data/studio.sqlite`. Make a backup before uninstalling.
