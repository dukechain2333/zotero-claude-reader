// The part of the settings about papers that are not in the library, and about
// the way to those that are not free.

import { errorMessage, logError } from "../env.ts";
import { libraryAddress } from "../institution/access.ts";
import { DIRECT, type LibraryAddress, serverOf } from "../institution/address.ts";
import { findLibraries, preferHTTPS, signIn } from "../institution/setup.ts";
import type { University } from "../institution/universities.ts";
import { type KeyedService, loadServiceKey, saveServiceKey } from "../papers/service-keys.ts";
import { prefs } from "../prefs.ts";

const KEYS: Record<string, KeyedService> = {
  "openalex-key": "OpenAlex",
  "semantic-scholar-key": "Semantic Scholar",
};

export function initPaperSettings(
  window: any,
  element: (id: string) => any,
  onClick: (id: string, handler: () => Promise<void> | void) => void,
): void {
  for (const [id, service] of Object.entries(KEYS)) {
    const input = element(id);
    input.value = loadServiceKey(service);
    input.addEventListener("change", () => saveServiceKey(service, input.value.trim()).catch(logError));
  }

  const access = element("access");
  const input = element("library");
  const matches = element("library-matches");

  const showStatus = (text: string, state?: "ok" | "problem") => {
    const status = element("library-status");
    status.textContent = text;
    status.dataset.state = state ?? "";
  };
  const show = () => {
    element("library-box").hidden = access.value !== "library";
    element("direct-help").hidden = access.value !== "direct";
    element("access-help").hidden = access.value === "none";
    const address = access.value === "library" ? libraryAddress() : null;
    element("library-sign-in").disabled = !address;
    showStatus(address ? `Articles open through ${serverOf(address)}.` : "", "ok");
  };

  const save = async ({ url }: University) => {
    showStatus("Checking the address…");
    prefs.setLibraryAddress(await preferHTTPS(url));
    input.value = prefs.libraryAddress;
    show();
  };
  /** Lets the user choose if a name can mean several universities. */
  const choose = (libraries: University[]) => {
    showStatus("Which one is yours?");
    matches.replaceChildren(
      ...libraries.map((library) => {
        const item = window.document.createXULElement("menuitem");
        item.setAttribute("label", [library.name, library.country].filter(Boolean).join(", "));
        item.addEventListener("command", () => void save(library).catch(logError));
        return item;
      }),
    );
    matches.openPopup(input, "after_start");
  };
  const find = async () => {
    if (!input.value.trim()) return;
    showStatus("Looking for your library…");
    try {
      const libraries = await findLibraries(input.value);
      if (libraries.length > 1) return choose(libraries);
      if (libraries[0]) return await save(libraries[0]);
      showStatus(
        "Claude Reader has not found out how this library opens articles. Open an article through the library in your " +
          "browser, and paste its address here.",
        "problem",
      );
    } catch (error) {
      logError(error);
      showStatus(errorMessage(error), "problem");
    }
  };

  const { libraryAddress: saved } = prefs;
  access.value = !saved ? "none" : saved === DIRECT ? DIRECT : "library";
  input.value = saved === DIRECT ? "" : saved;
  access.addEventListener("command", () => {
    // The way through the library is only known when the user has entered it.
    prefs.setLibraryAddress(access.value === DIRECT ? DIRECT : "");
    show();
    if (access.value === "library") void find();
  });
  input.addEventListener("keydown", ({ key }: KeyboardEvent) => {
    if (key === "Enter") void find();
  });
  onClick("library-find", find);
  onClick("library-sign-in", async () => {
    const address: LibraryAddress | null = libraryAddress();
    if (!address) return;
    showStatus("Continue in the other window…");
    const isDone = await signIn(address);
    showStatus(
      isDone ? "You are signed in." : "The window was closed before the article appeared.",
      isDone ? "ok" : "problem",
    );
  });
  show();
}
