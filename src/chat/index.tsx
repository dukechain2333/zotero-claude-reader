// The chat page. The plugin loads it in a frame and calls `mount`.

import { render } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { ChatHost, ChatPage, ChatState } from "../shared/host.ts";
import { Composer, focusComposer } from "./composer.tsx";
import { Header } from "./header.tsx";
import { HostContext } from "./host-context.ts";
import { Icon } from "./icons.tsx";
import { handleCopy } from "./markdown.tsx";
import { ErrorCard, Messages } from "./messages.tsx";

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

function App({ host }: { host: ChatHost }) {
  const state = useChatState(host);
  const { actions } = host;
  const { pageLabels, conversation, problem, working } = state;
  const context = useMemo(() => ({ actions, pageLabels }), [actions, pageLabels]);
  return (
    <HostContext.Provider value={context}>
      <Header state={state} actions={actions} />
      {conversation?.messages.length ? (
        <Messages key={conversation.id} messages={conversation.messages} />
      ) : (
        <Introduction />
      )}
      {working && <p class="activity working">{working}</p>}
      {problem && <ErrorCard error={problem} onDismiss={actions.dismissProblem} />}
      <Composer state={state} actions={actions} />
    </HostContext.Provider>
  );
}

function Introduction() {
  return (
    <div class="introduction">
      <p>
        Select text in the document and choose <strong>Ask Claude</strong>.
      </p>
      <p>
        For figures, formulas and tables, capture a region with <Icon name="region" size={14} />.
      </p>
    </div>
  );
}

const root = () => document.getElementById("root")!;

const page: ChatPage = {
  mount: (host) => render(<App host={host} />, root()),
  focusComposer,
};

document.addEventListener("copy", handleCopy);
// The host outlives this page, so stop following its state.
window.addEventListener("pagehide", () => render(null, root()));
Object.assign(window, { ClaudeReaderChat: page });
