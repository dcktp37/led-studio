"""Optional dashboard lights for LED Studio."""
import voluptuous as vol
from homeassistant.core import SupportsResponse
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.service import async_register_admin_service

DOMAIN = "led_studio"
MARKER = "led_studio_source"
COLORS = {"rgb", "rgbw", "rgbww", "hs", "xy"}


async def async_setup(hass, config):
    lights = hass.data[DOMAIN] = {}

    def lookup(call):
        light = lights.get(call.data["source"])
        if light is None or not light.available:
            raise ServiceValidationError("LED Studio dashboard light is unavailable")
        return light

    async def publish(call):
        await lookup(call).publish(call.data["cycle"])

    async def forget(call):
        await lookup(call).forget(call.data["name"])

    async_register_admin_service(
        hass, DOMAIN, "remove_effect", forget,
        schema=vol.Schema({vol.Required("source"): str, vol.Required("name"): str}),
    )

    async def frame(call):
        light = lookup(call)
        accepted = await light.room_frame(call.data["params"], call.context)
        ctrl = light.controller
        return {"accepted": accepted, "mode": "Off" if ctrl.powered_off else ctrl.mode, "remaining": ctrl.remaining(),
                "rule": ctrl.held_rule if not accepted and not ctrl.powered_off and ctrl.mode == "Manual" else None}

    for name, handler, key, response in (
        ("publish_effect", publish, "cycle", SupportsResponse.NONE),
        ("room_frame", frame, "params", SupportsResponse.ONLY),
    ):
        async_register_admin_service(
            hass, DOMAIN, name, handler,
            schema=vol.Schema({vol.Required("source"): str, vol.Required(key): dict}),
            supports_response=response,
        )
    return True


async def async_setup_entry(hass, entry):
    await hass.config_entries.async_forward_entry_setups(entry, ["light"])
    return True


async def async_unload_entry(hass, entry):
    return await hass.config_entries.async_unload_platforms(entry, ["light"])
