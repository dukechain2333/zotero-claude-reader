// Keeps keys in Zotero's login manager, which encrypts them in the profile.
// They never go into preferences, logs or conversation files.

const ORIGIN = "chrome://claude-reader";
const REALM = "Claude Reader API key";

const find = (name: string): any =>
  Services.logins.findLogins(ORIGIN, null, REALM).find((login: any) => login.username === name);

export const loadSecret = (name: string): string | null => find(name)?.password || null;

export async function saveSecret(name: string, value: string): Promise<void> {
  removeSecret(name);
  const login = Components.classes["@mozilla.org/login-manager/loginInfo;1"].createInstance(
    Components.interfaces.nsILoginInfo,
  );
  login.init(ORIGIN, null, REALM, name, value, "", "");
  await Services.logins.addLoginAsync(login);
}

export function removeSecret(name: string): void {
  const login = find(name);
  if (login) Services.logins.removeLogin(login);
}
