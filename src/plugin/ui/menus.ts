// The menu items for items and collections in the library.

import { logError, PLUGIN_ID } from "../env.ts";
import { askAboutLibrary } from "./panel.ts";

/** Zotero removes them by itself when the plugin stops. */
export function registerMenus(): void {
  for (const kind of ["item", "collection"]) {
    Zotero.MenuManager.registerMenu({
      menuID: `claude-reader-${kind}`,
      pluginID: PLUGIN_ID,
      target: `main/library/${kind}`,
      menus: [
        {
          menuType: "menuitem",
          onShowing: (_event: Event, { menuElem }: any) => menuElem.setAttribute("label", "Ask Claude…"),
          onCommand: (_event: Event, { menuElem }: any) => {
            askAboutLibrary(menuElem.ownerGlobal).catch(logError);
          },
        },
      ],
    });
  }
}
