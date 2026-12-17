"""One explicitly selected source light per dashboard control."""
import voluptuous as vol
from homeassistant import config_entries
from homeassistant.helpers.selector import EntitySelector, EntitySelectorConfig
from . import COLORS, DOMAIN, MARKER


class StudioFlow(config_entries.ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input=None):
        errors = {}
        if user_input is not None:
            source = user_input["source"]
            state = self.hass.states.get(source)
            if (source.startswith("light.") and state and MARKER not in state.attributes
                    and COLORS.intersection(state.attributes.get("supported_color_modes") or [])):
                await self.async_set_unique_id(source)
                self._abort_if_unique_id_configured()
                return self.async_create_entry(
                    title=f"{state.name} · LED Studio", data={"source": source})
            errors["source"] = "invalid_source"
        return self.async_show_form(
            step_id="user", errors=errors,
            data_schema=vol.Schema({vol.Required("source"):
                EntitySelector(EntitySelectorConfig(domain="light"))}),
        )
