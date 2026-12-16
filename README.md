# LED Studio

A touch-friendly Home Assistant app for arranging lights on a shared canvas. Select **Add lights** to choose real entities from Home Assistant, then place them on a blank grid or room photo. Drag fixtures into position, design a palette, preview motion and run an animated scene on selected Home Assistant lights after you close the editor.

**0.1.0-alpha.6** is an early test build. Preview mode is enabled on first start. Light discovery uses Home Assistant, so existing integrations can stay in place. No vendor account or separate MQTT broker is required by this app.

[![Add this repository to Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fdcktp37%2Fled-studio)

## Install on Home Assistant OS

1. Open **Settings → Apps → Install app → ⋮ → Repositories**.
2. Add `https://github.com/dcktp37/led-studio` and close the dialog.
3. Find **LED Studio**, select **Install** and wait for the local Docker build. The device needs access to GitHub and Docker Hub. Supported targets are amd64 and aarch64.
4. Start the app. Check **Log** for `startup`, `ingress_ready` and `discovery`. Choose **Open web UI** or enable **Show in sidebar**.

See [first run and troubleshooting](led_studio/DOCS.md) for linking devices, testing output and reading logs. This repository is for the Home Assistant app store. HACS is not required.

## Current scope

- Discover color lights by their reported capabilities. Optionally include tunable whites and dimmers. Switch-only entities stay out of discovery.
- Choose a bulb, strip, bar, three-band wall light or TV outline. Each zone samples the shared canvas. Send a blend, follow one sample, or assign a separate Home Assistant color entity per zone.
- Save layouts, device profiles and scenes in the app. Photos stay in the browser.
- Use **Play on lights** for a 30-second test or a longer run. Select a rate for each local color or tunable white entity. Review latency, accepted calls and skipped updates from the playback banner. Lights default to Skip.
- Choose **Apply frame** to send a single snapshot or trigger an effect exposed by a light. This works independently of the background player.
- Import WLED preset files, preview supported effects and export an approximate native command. Direct slot recall requires a reachable controller and browser permission.

Automatic duplicate merging, native HA scene creation, per-pixel hardware output and automatic WLED preset writes are outside this alpha.

## Development

The server uses Python's standard library. UI assets are included. No frontend package build is required.

```sh
python3 -m unittest discover -s tests -v
node tests/effects.test.cjs
node tests/editor.test.cjs
docker build -t led-studio:test led_studio
```

For the optional mobile test, install Playwright for Python and its Chromium browser, then run `python3 tests/browser_check.py`. The test uses an isolated loopback server with a fake Core API. Set `CHROMIUM` to use an installed Chrome executable.

The production server accepts the Supervisor Ingress peer only. No external host port or user-supplied API token is needed.
