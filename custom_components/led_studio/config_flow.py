"""One home-wide setup, with optional mirrors for the native effect picker."""
import voluptuous as vol
from homeassistant import config_entries
from homeassistant.helpers.selector import EntitySelector, EntitySelectorConfig
from . import DOMAIN, compatible


class StudioFlow(config_entries.ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input=None):
        if not self._async_current_entries():
            if user_input is None:
                return self.async_show_form(step_id="user", data_schema=vol.Schema({}))
            await self.async_set_unique_id("home")
            self._abort_if_unique_id_configured()
            return self.async_create_entry(title="LED Studio", data={})
        return await self.async_step_mirror(user_input)

    async def async_step_mirror(self, user_input=None):
        errors = {}
        if user_input is not None:
            source = user_input.get("source", "")
            if compatible(self.hass.states.get(source)):
                await self.async_set_unique_id(source)
                self._abort_if_unique_id_configured()
                state = self.hass.states.get(source)
                return self.async_create_entry(
                    title=f"{state.name} · LED Studio", data={"source": source})
            errors["source"] = "invalid_source"
        return self.async_show_form(
            step_id="mirror", errors=errors,
            data_schema=vol.Schema({vol.Required("source"):
                EntitySelector(EntitySelectorConfig(domain="light"))}),
        )
