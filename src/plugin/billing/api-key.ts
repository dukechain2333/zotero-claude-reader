// Keeps the Anthropic API key in Zotero's login manager, which encrypts it in
// the profile. It never goes into preferences, logs or conversation files.

const ORIGIN = "chrome://claude-reader";
const REALM = "Claude Reader API key";
const USERNAME = "anthropic-api-key";

function find(): any {
  return Services.logins
    .findLogins(ORIGIN, null, REALM)
    .find((login: any) => login.username === USERNAME);
}

let isSaved: boolean | null = null;

export function loadApiKey(): string | null {
  const key: string | null = find()?.password || null;
  isSaved = key !== null;
  return key;
}

/** Cheap enough to ask on every redraw of the chat. */
export function hasApiKey(): boolean {
  return isSaved ?? loadApiKey() !== null;
}

export async function saveApiKey(key: string): Promise<void> {
  removeApiKey();
  const login = Components.classes["@mozilla.org/login-manager/loginInfo;1"].createInstance(
    Components.interfaces.nsILoginInfo,
  );
  login.init(ORIGIN, null, REALM, USERNAME, key, "", "");
  await Services.logins.addLoginAsync(login);
  isSaved = true;
}

export function removeApiKey(): void {
  const login = find();
  if (login) Services.logins.removeLogin(login);
  isSaved = false;
}
