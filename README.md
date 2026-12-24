# LED Studio

A touch-friendly Home Assistant app that does two things:

- **Room** plays one animation across all of your lights, the way you arranged them on the canvas. Choose **Play room** and close the app. When you choose **Stop**, each light goes back to what it was doing.
- **Light effect** saves an animation to one light. Turn it on and off later from the app, a dashboard, voice or an automation.

Both use the same editor: scan for lights, drag them onto a blank grid or room photo, and pick an animation.

**0.4.0-alpha.7** is an early test build. Preview mode is enabled on first start. Discover compatible Govee lights directly over LAN or use your existing Home Assistant integrations. No vendor account or separate MQTT broker is required by this app.

[![Add this repository to Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fdcktp37%2Fled-studio)

## Install on Home Assistant OS

1. Open **Settings → Apps → Install app → ⋮ → Repositories**.
2. Add `https://github.com/dcktp37/led-studio` and close the dialog.
3. Find **LED Studio**, select **Install** and wait for the local Docker build. The device needs access to GitHub and Docker Hub. Supported targets are amd64 and aarch64.
4. Start the app. Check **Log** for `startup`, `ingress_ready` and `discovery`. Choose **Open web UI** or enable **Show in sidebar**.

See [first run and troubleshooting](led_studio/DOCS.md) for linking devices, testing output and reading logs. This repository is for the Home Assistant app store. HACS is not required.

The app uses host networking for Govee multicast discovery. Its web UI binds only to the Supervisor bridge on HAOS. Use a trusted LAN. Govee LAN packets are unauthenticated.

## Add the integration

The app plays everything by itself. The LED Studio integration adds a switch to Home Assistant for each room and effect you save, plus a dashboard card. It also tells the app when you change a light yourself, so an effect can stop.

Install the [LED Studio integration](https://my.home-assistant.io/redirect/marketplace_repository/?owner=dcktp37&repository=led-studio&category=integration) from **Settings → Marketplace → Add from link** on Home Assistant 2026.11 or newer. Enter `https://github.com/dcktp37/led-studio` and choose **Integration** if prompted. On older releases, use HACS custom repositories. Home Assistant 2026.3 or newer is required. Then set it up once under **Devices & services**.

See [Use it in Home Assistant](led_studio/DOCS.md#use-it-in-home-assistant). If you already have LED Studio, read [Updating from 0.3 or earlier](led_studio/DOCS.md#updating-from-03-or-earlier) first.

## Current scope

- Choose a light in **Scan lights**. LED Studio matches Govee controllers by model and full identifier, prefers LAN and applies known shapes. Tap a preview in **Devices → Light scan** to add a detected controller or select it in Studio. Each Govee LAN tile represents one reply to the latest scan. Other tiles show available devices reported by Home Assistant. Use **Choose manually** for compatible entities missing from the scan. If several integrations report the same light, the scan shows it once. LED Studio matches entries by hardware address, or by name when an integration does not report the address. It offers an entry that is ready to use. It also leaves out groups whose lights are listed, and lights that you hide in Home Assistant. All of these stay under **Choose manually** with the reason. Only lights that are ready to use are listed. A light that is unavailable, or a Govee light that does not answer while others do, is under **Choose manually** too. Choose **Review** to check a possible duplicate before pairing. Standard LAN supports whole-light color, brightness and power. Known models also show several colors along their length over LAN. Stretch the light on the canvas for more colors or shrink it to one spot for a single color. For other Govee lights, choose a shape to try it. A LAN reply alone cannot establish support. Home Assistant provides control for other registered lights.
- Discover color lights by their reported capabilities. Optionally include tunable whites and dimmers. Switch-only entities stay out of discovery.
- Show each light as a point or a strip. Stretch, turn and bend a strip to match your light. Each zone samples the shared canvas. For lights in Home Assistant, send a blend, follow one sample, or assign a separate Home Assistant color entity per zone.
- Save rooms and light effects in the app. Photos stay in the browser.
- Play up to 24 lights at once. LED Studio picks an update speed for each one. Lights controlled through Home Assistant change color at most twice a second, and Govee, GoveeLife and Tuya cloud lights every 15 seconds.
- Save an effect to any linked light with color or white control, including lights on direct Govee LAN and fixtures with separate zone entities.
- Import WLED preset files, preview supported effects and export an approximate native command. Direct slot recall requires a reachable controller and browser permission.

Automatically merging devices with no shared identifier, native HA scene creation, per-pixel hardware output and automatic WLED preset writes are outside this alpha.

## Development

The server uses Python's standard library. UI assets are included. No frontend package build is required.

```sh
python3 -m unittest discover -s tests -v
node tests/effects.test.cjs
node tests/editor.test.cjs
docker build -t led-studio:test led_studio
```

The light library in `led_studio/web/library.js` is generated from public lists. To add new models, run the script below with Node 20 or newer and npm, then review the changes. Shapes and color counts are in `led_studio/web/models.js`. See [sources and licenses](led_studio/web/THIRD_PARTY.md).

```sh
node scripts/build_library.mjs
```

For the optional mobile test, install Playwright for Python and its Chromium browser, then run `python3 tests/browser_check.py`. The test uses an isolated loopback server with a fake Core API. Set `CHROMIUM` to use an installed Chrome executable.

The production server accepts the Supervisor Ingress peer only. No external host port or user-supplied API token is needed.
