// Turns the user's conversations about a paper into one note.

import { useState } from "preact/hooks";
import type { ChatActions, ChatState, NoteTask } from "../shared/host.ts";
import { relativeTime } from "../shared/format.ts";
import { Icon } from "./icons.tsx";
import { SavedCard } from "./messages.tsx";

interface SheetProps {
  state: ChatState;
  actions: ChatActions;
  onClose(): void;
}

/** Asks which conversations the note should be about. */
export function NoteSheet({ state: { conversations }, actions, onClose }: SheetProps) {
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [wish, setWish] = useState("");
  const ready = conversations.filter(({ running }) => !running);
  const chosen = ready.filter(({ id }) => !skipped.has(id));
  const toggle = (id: string) => setSkipped(new Set(skipped.has(id) ? [...skipped].filter((other) => other !== id) : [...skipped, id]));

  return (
    <form
      class="sheet"
      onKeyDown={(event) => event.key === "Escape" && onClose()}
      onSubmit={(event) => {
        event.preventDefault();
        actions.saveAsNote(chosen.map(({ id }) => id), wish);
        onClose();
      }}
    >
      <header class="header">
        <strong class="sheet-title">Save as note</strong>
        <button type="button" class="icon-button" title="Close" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      <div class="sheet-body">
        <p>Claude brings these conversations together in one note under this paper, ordered by topic.</p>
        <div class="choices-head">
          <span class="caption">Conversations</span>
          <button
            type="button"
            class="link"
            onClick={() => setSkipped(new Set(chosen.length ? ready.map(({ id }) => id) : []))}
          >
            {chosen.length ? "Select none" : "Select all"}
          </button>
        </div>
        <div class="choices">
          {conversations.map(({ id, title, updatedAt, running }) => (
            <label key={id} class="choice" title={title}>
              <input
                type="checkbox"
                checked={!running && !skipped.has(id)}
                disabled={running}
                onChange={() => toggle(id)}
              />
              <span class="menu-text">{title}</span>
              <span class="menu-detail">{running ? "answering…" : relativeTime(updatedAt)}</span>
            </label>
          ))}
        </div>
        <label class="wish">
          <span class="caption">What should the note focus on? (optional)</span>
          <textarea
            rows={2}
            placeholder="For example: only the proof of Theorem 1, as a list of steps"
            onInput={(event) => setWish(event.currentTarget.value)}
          />
        </label>
      </div>
      <footer class="sheet-footer">
        <button type="button" class="button" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" class="button primary" disabled={!chosen.length}>
          Save note
        </button>
      </footer>
    </form>
  );
}

/** Shows how far the note is, and later the note itself. The user can go on asking in the meantime. */
export function NoteProgress({ task, onDismiss }: { task: NoteTask; onDismiss(): void }) {
  if (task.state !== "saved") {
    return (
      <div class="note-task">
        <p class="activity">{task.state === "reading" ? "Reading the conversations…" : "Writing the note…"}</p>
        <button type="button" class="button" onClick={onDismiss}>
          Stop
        </button>
      </div>
    );
  }
  return (
    <div class="note-task">
      <SavedCard item={task.item} remark={task.isComplete ? undefined : "without the oldest messages"} />
      <button type="button" class="icon-button" title="Dismiss" aria-label="Dismiss" onClick={onDismiss}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
