// Small text formatters.

/** "claude-opus-5-6" becomes "Opus 5.6". Unknown names stay as they are. */
export function modelName(id: string): string {
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2})(?!\d))?/.exec(id);
  if (!match) return id;
  const [, family, major, minor] = match;
  return `${capitalize(family!)} ${minor ? `${major}.${minor}` : major}`;
}

export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "1 item", "3 items" */
export const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** For titles of conversations, which often contain a quote from the document. */
export function inQuotes(title: string): string {
  return `“${title.replaceAll("“", "‘").replaceAll("”", "’")}”`;
}

/** Last part of a path, which is how people recognize a folder. */
export function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

export function relativeTime(time: number, now = Date.now()): string {
  const minutes = Math.round((now - time) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const date = new Date(time);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

export function formatResetTime(time: number, now = Date.now()): string {
  const date = new Date(time);
  const clock = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return time - now < 24 * 3600_000
    ? clock
    : `${date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}, ${clock}`;
}

export function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

export function dollars(amount: number): string {
  return amount > 0 && amount < 0.01 ? "<$0.01" : `$${amount.toFixed(2)}`;
}
