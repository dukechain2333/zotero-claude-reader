// Finds the local Claude Code installation and checks whether it can be used.

import { homeDir, log } from "../env.ts";
import { prefs } from "../prefs.ts";
import { REQUIRED_FLAGS } from "./args.ts";
import { runCommand } from "./process.ts";

export interface Install {
  executable: string;
  version: string;
  /** Folders to put in front of PATH. Apps started from the Dock get a very short one. */
  extraPath: string[];
}

export interface AuthStatus {
  loggedIn: boolean;
  /** For example "max" or "pro". Empty when signed in without a plan. */
  plan: string;
}

export class InstallError extends Error {
  readonly kind: "not-installed" | "outdated";
  constructor(kind: "not-installed" | "outdated", message: string) {
    super(message);
    this.kind = kind;
  }
}

let cached: { setting: string; install: Install } | null = null;

export async function findInstall(refresh = false): Promise<Install> {
  const setting = prefs.executable;
  if (!refresh && cached?.setting === setting && (await IOUtils.exists(cached.install.executable))) {
    return cached.install;
  }
  cached = null;
  const executable = setting ? await checkedSetting(setting) : await search();
  if (!executable) {
    throw new InstallError(
      "not-installed",
      "Claude Code was not found on this computer. Install it from https://code.claude.com, " +
        "or set the path to the claude executable in the settings.",
    );
  }
  const extraPath = [PathUtils.parent(executable), ...commonBinDirs()];
  const install = { executable, extraPath, version: await checkVersion(executable, extraPath) };
  log(`Using Claude Code ${install.version} at ${executable}`);
  cached = { setting, install };
  return install;
}

export async function authStatus(install: Install): Promise<AuthStatus> {
  const { stdout } = await runCommand({
    executable: install.executable,
    extraPath: install.extraPath,
    args: ["auth", "status"],
    timeoutMs: 15_000,
  });
  try {
    const status = JSON.parse(stdout);
    return { loggedIn: status.loggedIn === true, plan: String(status.subscriptionType ?? "") };
  } catch {
    return { loggedIn: false, plan: "" };
  }
}

async function checkedSetting(path: string): Promise<string> {
  if (await IOUtils.exists(path)) return path;
  throw new InstallError("not-installed", `There is no Claude Code executable at ${path}. Check the path in the settings.`);
}

async function checkVersion(executable: string, extraPath: string[]): Promise<string> {
  const run = (args: string[]) => runCommand({ executable, extraPath, args, timeoutMs: 30_000 });
  const [version, help] = await Promise.all([run(["--version"]), run(["--help"])]);
  const missing = REQUIRED_FLAGS.filter((flag) => !help.stdout.includes(flag));
  if (missing.length) {
    log(`Claude Code lacks ${missing.join(", ")}`);
    throw new InstallError(
      "outdated",
      `Claude Code ${version.stdout.trim()} is too old for this plugin. Run "claude update" and try again.`,
    );
  }
  return version.stdout.trim().split(" ")[0] ?? "";
}

function commonBinDirs(): string[] {
  const home = homeDir();
  if (Zotero.isWin) return [PathUtils.join(home, ".local", "bin")];
  return [
    PathUtils.join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    PathUtils.join(home, ".npm-global", "bin"),
    PathUtils.join(home, ".bun", "bin"),
    PathUtils.join(home, ".volta", "bin"),
  ];
}

async function search(): Promise<string | null> {
  const name = Zotero.isWin ? "claude.exe" : "claude";
  for (const dir of [...commonBinDirs(), PathUtils.join(homeDir(), ".claude", "local")]) {
    const path = PathUtils.join(dir, name);
    if (await IOUtils.exists(path)) return path;
  }
  return Zotero.isWin ? null : searchLoginShell();
}

/** Version managers such as nvm only add claude to PATH in a login shell. */
async function searchLoginShell(): Promise<string | null> {
  const shell = Services.env.get("SHELL") || "/bin/sh";
  try {
    const { stdout } = await runCommand({
      executable: shell,
      extraPath: [],
      args: ["-ilc", "command -v claude"],
      timeoutMs: 10_000,
    });
    // The shell's startup files may print text of their own.
    const path = stdout.split("\n").map((line) => line.trim()).findLast((line) => line.startsWith("/"));
    return path && (await IOUtils.exists(path)) ? path : null;
  } catch (error) {
    log(`Login shell lookup failed: ${error}`);
    return null;
  }
}
