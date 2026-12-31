/* global pref */
// Path to the claude executable. Empty: find it automatically.
pref("extensions.claude-reader.executable", "");
// api-first | subscription-first | subscription | api
pref("extensions.claude-reader.billing.mode", "api-first");
pref("extensions.claude-reader.billing.monthlyBudget", 100);
pref("extensions.claude-reader.billing.resetDay", 1);
// fable | opus | sonnet | haiku, or a full name such as claude-opus-5-6. Empty: Claude Code's default.
pref("extensions.claude-reader.model", "");
pref("extensions.claude-reader.effort", "");
// full | nearby | selection
pref("extensions.claude-reader.context", "full");
pref("extensions.claude-reader.webAccess", false);
pref("extensions.claude-reader.customizations", false);
// Let Claude read and manage the library.
pref("extensions.claude-reader.libraryTools", true);
// When to ask before Claude changes the library: all | changes (not for what it only adds) | none
pref("extensions.claude-reader.approvals", "changes");
// Let Claude look for papers that are not in the library.
pref("extensions.claude-reader.papers", true);
// Proxy or link resolver of the user's library, or "direct" to sign in at the publishers. Empty: none.
pref("extensions.claude-reader.institution.address", "");
// Folder for new conversations. Empty: No folder.
pref("extensions.claude-reader.defaultFolder", "");
pref("extensions.claude-reader.trustedFolders", "[]");
pref("extensions.claude-reader.instructions", "");
// For example "French". Empty: the first language of Zotero or the system that is not English.
pref("extensions.claude-reader.translation.language", "");
// Empty: sonnet
pref("extensions.claude-reader.translation.model", "");
// highlight | box | none
pref("extensions.claude-reader.marks", "highlight");
// Keep conversations as Zotero notes, which Zotero syncs.
pref("extensions.claude-reader.notes", true);
// Add notes and pictures to group libraries too, where all members can see them.
pref("extensions.claude-reader.notes.groups", false);
pref("extensions.claude-reader.notes.checkedAt", 0);
pref("extensions.claude-reader.panel.open", false);
pref("extensions.claude-reader.panel.libraryOpen", false);
pref("extensions.claude-reader.panel.width", 400);
// One "Label | Prompt" per line. Empty: the built-in prompts.
pref("extensions.claude-reader.quickPrompts", "");
