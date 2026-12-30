/* global pref */
// Path to the claude executable. Empty: find it automatically.
pref("extensions.claude-reader.executable", "");
// api-first | subscription-first | subscription | api
pref("extensions.claude-reader.billing.mode", "api-first");
pref("extensions.claude-reader.billing.monthlyBudget", 100);
pref("extensions.claude-reader.billing.resetDay", 1);
pref("extensions.claude-reader.model", "");
pref("extensions.claude-reader.effort", "");
// full | nearby | selection
pref("extensions.claude-reader.context", "full");
pref("extensions.claude-reader.webAccess", false);
pref("extensions.claude-reader.customizations", false);
// Folder for new conversations. Empty: No folder.
pref("extensions.claude-reader.defaultFolder", "");
pref("extensions.claude-reader.trustedFolders", "[]");
pref("extensions.claude-reader.instructions", "");
// One "Label | Prompt" per line. Empty: the built-in prompts.
pref("extensions.claude-reader.quickPrompts", "");
