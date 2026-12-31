// The chat page. The plugin loads it in a frame and calls `mount`.

import { render } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { inQuotes } from "../shared/format.ts";
import type { ChatActions, ChatHost, ChatPage, ChatState } from "../shared/host.ts";
import { firstPrompts } from "../shared/quick-prompts.ts";
import { Composer, focusComposer, thenFocus } from "./composer.tsx";
import { Header } from "./header.tsx";
import { HostContext, PapersContext } from "./host-context.ts";
import { Icon } from "./icons.tsx";
import { handleCopy } from "./markdown.tsx";
import { ErrorCard, Messages } from "./messages.tsx";
import { NoteProgress, NoteSheet } from "./note-sheet.tsx";
import { RequestCard } from "./requests.tsx";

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
  const { attachmentKey, pageLabels, conversation, requests, problem, working, noteTask } = state;
  const context = useMemo(() => ({ actions, attachmentKey, pageLabels }), [actions, attachmentKey, pageLabels]);
  const [choosing, setChoosing] = useState(false);
  // A selection from the document, or a click on a mark in it, brings the chat back.
  useEffect(() => setChoosing(false), [state.draft.attachments, state.target]);

  if (choosing) return <NoteSheet state={state} actions={actions} onClose={() => setChoosing(false)} />;
  return (
    <HostContext.Provider value={context}>
      <Header state={state} actions={actions} onSaveAsNote={() => setChoosing(true)} onClose={onClose} />
      {conversation?.messages.length ? (
        <PapersContext.Provider value={state}>
          <Messages
            key={conversation.id}
            conversation={conversation}
            target={state.target}
            isWaiting={requests.length > 0}
          />
        </PapersContext.Provider>
      ) : (
        <Introduction state={state} actions={actions} />
      )}
      {working && <p class="activity working">{working}</p>}
      {noteTask && <NoteProgress task={noteTask} onDismiss={actions.dismissNoteTask} />}
      {problem && <ErrorCard error={problem} onDismiss={actions.dismissProblem} />}
      <RequestCard requests={requests} />
      <Composer state={state} actions={actions} />
    </HostContext.Provider>
  );
}

function Introduction({ state, actions }: { state: ChatState; actions: ChatActions }) {
  const { about, previous, draft, canUseLibrary } = state;
  return (
    <div class="introduction">
      {previous ? (
        <NewConversation title={previous.title} onReturn={() => actions.openConversation(previous.id)} />
      ) : about === "paper" ? (
        <DocumentHelp />
      ) : canUseLibrary ? (
        <LibraryHelp />
      ) : (
        <NoAccessHelp onOpenSettings={actions.openSettings} />
      )}
      {/* With a selection from the document, the composer offers questions about that. */}
      {!draft.attachments.length && (
        <div class="quick-prompts">
          {firstPrompts(state).map(({ label, prompt }) => (
            <button key={label} type="button" class="chip" title={prompt} onClick={thenFocus(() => actions.send(prompt))}>
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** After a selection, while another conversation was open */
function NewConversation({ title, onReturn }: { title: string; onReturn(): void }) {
  return (
    <>
      <p>Your question starts a new conversation about this selection.</p>
      <button type="button" class="link ellipsis" title={title} onClick={thenFocus(onReturn)}>
        Ask in {inQuotes(title)} instead
      </button>
    </>
  );
}

function DocumentHelp() {
  return (
    <>
      <p>
        Select text in the document and choose <strong>Ask Claude</strong>.
      </p>
      <p>
        For figures, formulas and tables, capture a region with <Icon name="region" size={14} />.
      </p>
    </>
  );
}

function LibraryHelp() {
  return (
    <>
      <p>Ask Claude to find, compare or sort what is in your library, or to add more to it.</p>
      <p>What you select in Zotero goes along with your question.</p>
    </>
  );
}

/** Next to the library, when the user has turned off the access to it */
function NoAccessHelp({ onOpenSettings }: { onOpenSettings(): void }) {
  return (
    <>
      <p>Claude only knows what you select in Zotero, because its access to your library is turned off.</p>
      <button type="button" class="link" onClick={onOpenSettings}>
        Open Settings
      </button>
    </>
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
