// The chat page. The plugin loads it in a frame and calls `mount`.

import { render } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { inQuotes } from "../shared/format.ts";
import type { ChatActions, ChatHost, ChatPage, ChatState } from "../shared/host.ts";
import { PAPER_PROMPTS } from "../shared/quick-prompts.ts";
import { Composer, focusComposer, thenFocus } from "./composer.tsx";
import { Header } from "./header.tsx";
import { HostContext } from "./host-context.ts";
import { Icon } from "./icons.tsx";
import { handleCopy } from "./markdown.tsx";
import { ErrorCard, Messages } from "./messages.tsx";
import { NoteProgress, NoteSheet } from "./note-sheet.tsx";

/** Follows the plugin's state, at most once per frame. */
function useChatState(host: ChatHost): ChatState {
  const [state, setState] = useState(() => host.getState());
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        setState(host.getState());
      });
    };
    const unsubscribe = host.subscribe(update);
    update();
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
    };
  }, [host]);
  return state;
}

function App({ host, onClose }: { host: ChatHost; onClose?: () => void }) {
  const state = useChatState(host);
  const { actions } = host;
  const { attachmentKey, pageLabels, conversation, problem, working, noteTask } = state;
  const context = useMemo(() => ({ actions, attachmentKey, pageLabels }), [actions, attachmentKey, pageLabels]);
  const [choosing, setChoosing] = useState(false);
  // A selection from the document, or a click on a mark in it, brings the chat back.
  useEffect(() => setChoosing(false), [state.draft.attachments, state.target]);

  if (choosing) return <NoteSheet state={state} actions={actions} onClose={() => setChoosing(false)} />;
  return (
    <HostContext.Provider value={context}>
      <Header state={state} actions={actions} onSaveAsNote={() => setChoosing(true)} onClose={onClose} />
      {conversation?.messages.length ? (
        <Messages key={conversation.id} conversation={conversation} target={state.target} />
      ) : (
        <Introduction state={state} actions={actions} />
      )}
      {working && <p class="activity working">{working}</p>}
      {noteTask && <NoteProgress task={noteTask} onDismiss={actions.dismissNoteTask} />}
      {problem && <ErrorCard error={problem} onDismiss={actions.dismissProblem} />}
      <Composer state={state} actions={actions} />
    </HostContext.Provider>
  );
}

function Introduction({ state: { previous, draft }, actions }: { state: ChatState; actions: ChatActions }) {
  // After a selection, while another conversation was open
  if (previous) {
    return (
      <div class="introduction">
        <p>Your question starts a new conversation about this selection.</p>
        <button
          type="button"
          class="link ellipsis"
          title={previous.title}
          onClick={thenFocus(() => actions.openConversation(previous.id))}
        >
          Ask in {inQuotes(previous.title)} instead
        </button>
      </div>
    );
  }
  return (
    <div class="introduction">
      <p>
        Select text in the document and choose <strong>Ask Claude</strong>.
      </p>
      <p>
        For figures, formulas and tables, capture a region with <Icon name="region" size={14} />.
      </p>
      {/* With a selection, the composer offers questions about that. */}
      {!draft.attachments.length && (
        <div class="quick-prompts">
          {PAPER_PROMPTS.map(({ label, prompt }) => (
            <button key={label} type="button" class="chip" title={prompt} onClick={thenFocus(() => actions.send(prompt))}>
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const root = () => document.getElementById("root")!;

const page: ChatPage = {
  mount: (host, onClose) => {
    // Start afresh, so that nothing of the chat before stays open.
    render(null, root());
    render(<App host={host} onClose={onClose} />, root());
  },
  focusComposer,
};

document.addEventListener("copy", handleCopy);
// The host outlives this page, so stop following its state.
window.addEventListener("pagehide", () => render(null, root()));
Object.assign(window, { ClaudeReaderChat: page });
