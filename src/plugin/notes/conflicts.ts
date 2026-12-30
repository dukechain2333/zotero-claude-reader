// When two devices have gone on with a conversation before Zotero could sync,
// both have changed its note. Zotero then asks which of the two to keep, and
// the answers in the other one would be lost. Here, the note gets all of them,
// and Zotero only asks if the user has also edited the text.

import { logError } from "../env.ts";
import { CONVERSATION_TAG, haveSameText, isConversationNote, mergeNotes } from "./conversation-note.ts";

/** What Zotero's window returns. "left" is this device: Zotero uploads the result as a change that was made here. */
interface Choice {
  data: any;
  selected: "left" | "right";
}

/** Starts to merge such notes. Returns a function that stops it. */
export function mergeConflicts(): () => void {
  const sync = Zotero.Sync.Data.Local;
  const askUser = sync.showConflictResolutionWindow;
  const resolve = (conflicts: any[]): Choice[] | undefined => {
    const merged = conflicts.map((conflict) => attempt(() => mergeAlone(conflict), null));
    const others = conflicts.filter((_, index) => !merged[index]);
    const choices: Choice[] | undefined = others.length ? askUser.call(sync, others) : [];
    // If the user cancels, Zotero comes back with all of them at the next sync.
    if (!choices) return choices;
    others.forEach((conflict, index) => {
      choices[index] = attempt(() => addAnswers(conflict, choices[index]!), choices[index]!);
    });
    return merged.map((choice) => choice ?? choices.shift()!);
  };
  sync.showConflictResolutionWindow = resolve;
  return () => {
    if (sync.showConflictResolutionWindow === resolve) sync.showConflictResolutionWindow = askUser;
  };
}

/** Whatever happens here must not get in the way of Zotero's sync. */
function attempt<T>(task: () => T, otherwise: T): T {
  try {
    return task();
  } catch (error) {
    logError(error);
    return otherwise;
  }
}

/** Null if the user has to decide. */
function mergeAlone(conflict: any): Choice | null {
  const { left, right, changes, conflicts } = conflict;
  if (!isConversation(conflict) || conflicts.length !== 1 || !haveSameText(left.note, right.note)) return null;
  const data = { ...left };
  Zotero.DataObjectUtilities.applyChanges(data, changes);
  return { data: { ...data, note: mergeNotes(left.note, right.note) }, selected: "left" };
}

/** The user has chosen one of the notes. The new answers of the other one come along. */
function addAnswers(conflict: any, choice: Choice): Choice {
  if (!isConversation(conflict)) return choice;
  const { data, selected } = choice;
  const note = mergeNotes(data.note, conflict[selected === "left" ? "right" : "left"].note);
  return note === data.note ? choice : { data: { ...data, note }, selected: "left" };
}

/** Is this about the text of a conversation? If one side is in the trash, Zotero would erase the item. */
function isConversation({ left, right, conflicts }: any): boolean {
  return (
    !left.deleted &&
    !right.deleted &&
    conflicts.some(([{ field }]: any) => field === "note") &&
    [left, right].every(({ note, tags }: any) => {
      const names = tags.map(({ tag }: { tag: string }) => tag);
      return names.includes(CONVERSATION_TAG) && isConversationNote(note, names);
    })
  );
}
