// What Claude cannot do without the user: a change in the library, or a sign-in.

import { useContext } from "preact/hooks";
import { inQuotes } from "../shared/format.ts";
import type { RequestAnswer, UserRequest } from "../shared/types.ts";
import { HostContext } from "./host-context.ts";

/** Asks for one thing after the other. */
export function RequestCard({ requests }: { requests: UserRequest[] }) {
  const { actions } = useContext(HostContext);
  const [request] = requests;
  if (!request) return null;
  const answer = (value: RequestAnswer) => () => actions.answerRequest(request.id, value);
  const heading = (title: string) => (
    <header class="request-title">
      <strong>{title}</strong>
      {requests.length > 1 && <span class="caption">1 of {requests.length}</span>}
    </header>
  );
  if (request.kind === "sign-in") {
    return (
      <section class="request" role="alert">
        {heading(`Sign in at ${request.host}?`)}
        <p>
          The website wants to know who you are before it gives you {inQuotes(request.paper)}. You sign in yourself, in
          a window that Claude does not see.
        </p>
        <div class="request-actions">
          <button type="button" class="button primary" onClick={answer("yes")}>
            Sign in…
          </button>
          <button type="button" class="button" onClick={answer("no")}>
            Skip
          </button>
        </div>
      </section>
    );
  }
  return (
    <section class="request" role="alert">
      {heading(`${request.title}?`)}
      {request.details.length > 0 && (
        // The next request starts at the top of its own list.
        <ul key={request.id} class="request-details">
          {request.details.map((detail, index) => (
            <li key={index}>{detail}</li>
          ))}
        </ul>
      )}
      {request.isFinal && <p class="caption">Undo in Zotero does not take this back.</p>}
      <div class="request-actions">
        <button type="button" class="button primary" onClick={answer("yes")}>
          Allow
        </button>
        <button type="button" class="button" onClick={answer("no")}>
          Don’t allow
        </button>
        <button
          type="button"
          class="link"
          title="Claude does not ask again in this conversation until you restart Zotero."
          onClick={answer("always")}
        >
          Allow everything in this conversation
        </button>
      </div>
    </section>
  );
}
