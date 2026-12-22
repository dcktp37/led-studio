"""One home-wide setup. Lights are discovered by the card and the app."""
import voluptuous as vol
from homeassistant import config_entries
from . import DOMAIN


class StudioFlow(config_entries.ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input=None):
        if self._async_current_entries():
            return self.async_abort(reason="already_configured")
        if user_input is None:
            return self.async_show_form(step_id="user", data_schema=vol.Schema({}))
        await self.async_set_unique_id("home")
        self._abort_if_unique_id_configured()
        return self.async_create_entry(title="LED Studio", data={})
