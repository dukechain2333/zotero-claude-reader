import { memo } from "preact/compat";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AssistantMessage, Block, ErrorKind, Message, TurnError, UserMessage } from "../shared/types.ts";
import { Attachments } from "./attachments.tsx";
import { dollars, modelName } from "./format.ts";
import { HostContext } from "./host-context.ts";
import { Icon } from "./icons.tsx";
import { Markdown } from "./markdown.tsx";

/** One question with its answer. */
interface Exchange {
  question: UserMessage;
  answer?: AssistantMessage;
}

function toExchanges(messages: Message[]): Exchange[] {
  const exchanges: Exchange[] = [];
  for (const message of messages) {
    const last = exchanges.at(-1);
    if (message.role === "user") exchanges.push({ question: message });
    else if (last) last.answer = message;
  }
  return exchanges;
}

export function Messages({ messages }: { messages: Message[] }) {
  const exchanges = toExchanges(messages);
  const newest = exchanges.at(-1)?.question.id;
  const scroller = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);

  // A new question moves to the top and the answer grows below it. The view then
  // stays where it is, because text that moves is hard to read.
  useLayoutEffect(() => {
    const list = scroller.current!;
    const last = list.lastElementChild;
    // Not scrollIntoView(), which also scrolls the item pane around this page.
    if (last) list.scrollTop += last.getBoundingClientRect().top - list.getBoundingClientRect().top;
  }, [newest]);

  const measure = () => {
    const list = scroller.current;
    // A scroll event can still arrive after the list is gone.
    if (!list) return;
    setMoreBelow(list.scrollHeight - list.scrollTop - list.clientHeight > 40);
  };
  useEffect(measure, [messages]);
  useEffect(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(scroller.current!);
    return () => observer.disconnect();
  }, []);

  return (
    <div class="messages-area">
      <div ref={scroller} class="messages" onScroll={measure}>
        {exchanges.map(({ question, answer }) => (
          <section key={question.id} class="exchange">
            <Question message={question} />
            {answer && <Answer message={answer} isLast={question.id === newest} />}
          </section>
        ))}
      </div>
      {moreBelow && (
        <button
          type="button"
          class="scroll-button"
          title="Scroll to the end"
          aria-label="Scroll to the end"
          onClick={() => scroller.current!.scrollTo({ top: scroller.current!.scrollHeight, behavior: "smooth" })}
        >
          <Icon name="arrowDown" size={14} />
        </button>
      )}
    </div>
  );
}

const Question = memo(({ message }: { message: UserMessage }) => (
  <div class="question">
    <Attachments attachments={message.attachments} />
    {message.text && <div class="question-text">{message.text}</div>}
  </div>
));

const Answer = memo(({ message, isLast }: { message: AssistantMessage; isLast: boolean }) => {
  const { actions } = useContext(HostContext);
  const running = message.state === "running";
  const text = message.blocks
    .map((block) => (block.type === "text" ? block.text : ""))
    .filter(Boolean)
    .join("\n\n");
  return (
    <div class="answer" aria-busy={running}>
      {message.notice && <p class="notice">{message.notice}</p>}
      {message.blocks.map((block, index) => (
        <AnswerBlock key={index} block={block} />
      ))}
      {running && <p class="activity">{message.activity}</p>}
      {message.state === "stopped" && <p class="notice">Stopped.</p>}
      {message.error && <ErrorCard error={message.error} canRetry={isLast} />}
      {!running && (
        <footer class="answer-footer">
          {text && <CopyButton text={text} />}
          {isLast && message.state === "stopped" && (
            <button type="button" class="icon-button" title="Ask again" aria-label="Ask again" onClick={actions.retry}>
              <Icon name="retry" size={14} />
            </button>
          )}
          <span class="ellipsis">{describe(message)}</span>
        </footer>
      )}
    </div>
  );
});

function describe({ model, credential, costUSD }: AssistantMessage): string {
  const parts = [model && modelName(model)];
  if (credential === "api") parts.push(costUSD ? `API ${dollars(costUSD)}` : "API");
  return parts.filter(Boolean).join(" · ");
}

const TOOL_NAMES: Record<string, [running: string, done: string]> = {
  Read: ["Reading", "Read"],
  Grep: ["Searching the text for", "Searched the text for"],
  Glob: ["Looking for files", "Looked for files"],
  WebSearch: ["Searching the web for", "Searched the web for"],
  WebFetch: ["Opening", "Opened"],
};

function AnswerBlock({ block }: { block: Block }) {
  if (block.type === "text") return <Markdown text={block.text} />;
  const [running, done] = TOOL_NAMES[block.name] ?? [block.name, block.name];
  return (
    <p class={`tool ${block.state}`} title={block.detail}>
      <Icon name={block.name === "Read" ? "page" : "search"} size={12} />
      <span class="ellipsis">
        {block.state === "running" ? running : done} {block.detail}
        {block.state === "failed" && " (failed)"}
      </span>
    </p>
  );
}

function CopyButton({ text }: { text: string }) {
  const { actions } = useContext(HostContext);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      class="icon-button"
      title="Copy as Markdown"
      aria-label="Copy as Markdown"
      onClick={() => {
        actions.copyText(text);
        setCopied(true);
      }}
    >
      <Icon name={copied ? "check" : "copy"} size={14} />
    </button>
  );
}

const TITLES: Partial<Record<ErrorKind, string>> = {
  "not-installed": "Claude Code was not found",
  outdated: "Claude Code needs an update",
  "signed-out": "Claude Code is not signed in",
  "invalid-key": "The API key was not accepted",
  "no-key": "No API key is saved",
  budget: "The API budget is used up",
  billing: "There is a problem with billing",
  "rate-limit": "A usage limit is reached",
  model: "This model is not available",
  "folder-missing": "The folder is missing",
};

const HINTS: Partial<Record<ErrorKind, string>> = {
  "signed-out": "Run “claude auth login” in a terminal, then try again.",
  model: "Choose another model below, then try again.",
};

const NEEDS_SETTINGS: ErrorKind[] = ["not-installed", "invalid-key", "no-key", "budget", "billing"];

export function ErrorCard({ error, canRetry, onDismiss }: { error: TurnError; canRetry?: boolean; onDismiss?(): void }) {
  const { actions } = useContext(HostContext);
  const hint = HINTS[error.kind];
  return (
    <div class="error" role="alert">
      <Icon name="warning" size={14} />
      <div class="error-body">
        <strong>{TITLES[error.kind] ?? "Something went wrong"}</strong>
        <p>{error.message}</p>
        {hint && <p>{hint}</p>}
        <div class="error-actions">
          {canRetry && (
            <button type="button" class="button" onClick={actions.retry}>
              Try again
            </button>
          )}
          {NEEDS_SETTINGS.includes(error.kind) && (
            <button type="button" class="button" onClick={actions.openSettings}>
              Settings…
            </button>
          )}
          {error.kind === "folder-missing" && (
            <button type="button" class="button" onClick={actions.chooseFolder}>
              Choose folder…
            </button>
          )}
          {onDismiss && (
            <button type="button" class="button" onClick={onDismiss}>
              Dismiss
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
