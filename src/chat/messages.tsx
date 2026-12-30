import type { ComponentChildren } from "preact";
import { memo } from "preact/compat";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ChatState } from "../shared/host.ts";
import type {
  AssistantMessage,
  Block,
  Conversation,
  ErrorKind,
  SavedItem,
  TurnError,
  UserMessage,
} from "../shared/types.ts";
import { dollars, modelName } from "../shared/format.ts";
import { answerText, currentBlocks, toExchanges } from "../shared/messages.ts";
import { toolId } from "../shared/tool-names.ts";
import { Attachments, useImage } from "./attachments.tsx";
import { HostContext } from "./host-context.ts";
import { Icon, type IconName } from "./icons.tsx";
import { Markdown } from "./markdown.tsx";

/** Where the user was in each conversation, for when they come back to it. */
const positions = new Map<string, { newest: string | undefined; top: number }>();
/** Questions that the user has asked since the page was opened. */
const asked = new Set<string>();
/** The last question that the page scrolled to because the plugin asked for it. */
let shownTarget: ChatState["target"] = null;

interface MessagesProps {
  conversation: Conversation;
  target: ChatState["target"];
}

export function Messages({ conversation: { id, messages }, target }: MessagesProps) {
  const exchanges = toExchanges(messages);
  const last = exchanges.at(-1);
  const newest = last?.question.id;
  if (last?.answer?.state === "running") asked.add(last.question.id);
  const scroller = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);

  // A new question moves to the top and the answer grows below it. The view then
  // stays where it is, because text that moves is hard to read.
  useLayoutEffect(() => {
    const list = scroller.current!;
    const before = positions.get(id);
    if (before?.newest === newest) list.scrollTop = before!.top;
    else scrollToTop(list, list.lastElementChild);
    return () => positions.set(id, { newest, top: list.scrollTop });
  }, [newest]);

  useLayoutEffect(() => {
    const list = scroller.current!;
    const element = target && list.querySelector(`[data-question="${target.messageId}"]`);
    if (!element || target === shownTarget) return;
    shownTarget = target;
    scrollToTop(list, element);
    element.firstElementChild?.animate([{ outlineColor: "var(--clay)" }, { outlineColor: "transparent" }], {
      duration: 1600,
      easing: "ease-in",
    });
  }, [target]);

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
          <section key={question.id} class={asked.has(question.id) ? "exchange asked" : "exchange"} data-question={question.id}>
            <Question message={question} />
            {answer && (
              <FileContext attachmentKey={answer.attachmentKey}>
                <Answer message={answer} isLast={question.id === newest} />
              </FileContext>
            )}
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

function scrollToTop(list: Element, element: Element | null): void {
  if (element) list.scrollTop += element.getBoundingClientRect().top - list.getBoundingClientRect().top;
}

const Question = memo(({ message }: { message: UserMessage }) => (
  <div class="question">
    <Attachments attachments={message.attachments} />
    {message.text && <div class="question-text">{message.text}</div>}
  </div>
));

/** An answer can be about another file of the paper than the one that is open. */
function FileContext({ attachmentKey, children }: { attachmentKey?: string; children: ComponentChildren }) {
  const context = useContext(HostContext);
  if (!attachmentKey || attachmentKey === context.attachmentKey) return <>{children}</>;
  return <HostContext.Provider value={{ ...context, attachmentKey, pageLabels: [] }}>{children}</HostContext.Provider>;
}

const Answer = memo(({ message, isLast }: { message: AssistantMessage; isLast: boolean }) => {
  const { actions } = useContext(HostContext);
  const running = message.state === "running";
  const text = answerText(message);
  return (
    <div class="answer" aria-busy={running}>
      {message.notice && <p class="notice">{message.notice}</p>}
      {groupTools(message.blocks).map((block, index, { length }) => {
        if (Array.isArray(block)) return <Tools key={index} tools={block} open={running && index === length - 1} />;
        return block.type === "text" ? (
          <Markdown key={index} text={block.text} />
        ) : (
          // Not the key of the item: Claude can have replaced the picture since.
          <SavedCard key={block.id} item={block.item} />
        );
      })}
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
  ToolSearch: ["Looking for tools", "Looked for tools"],
  [toolId("read_collection")]: ["Reading your notes and highlights", "Read your notes and highlights"],
  [toolId("save_note")]: ["Saving the note", "Saved the note"],
  [toolId("save_picture")]: ["Saving the picture", "Saved the picture"],
};

type TextBlock = Extract<Block, { type: "text" }>;
type ToolBlock = Extract<Block, { type: "tool" }>;
type SavedBlock = ToolBlock & { item: SavedItem };

/** Puts tools that follow each other into a list. What Claude has saved stands on its own. */
function groupTools(blocks: Block[]): (TextBlock | SavedBlock | ToolBlock[])[] {
  const groups: (TextBlock | SavedBlock | ToolBlock[])[] = [];
  for (const block of currentBlocks(blocks)) {
    const last = groups.at(-1);
    if (block.type === "text") groups.push(block);
    else if (block.item) groups.push(block as SavedBlock);
    else if (Array.isArray(last)) last.push(block);
    else groups.push([block]);
  }
  return groups;
}

/** A note or a picture that is now under the paper. */
export function SavedCard({ item: { key, kind, title }, remark }: { item: SavedItem; remark?: string }) {
  const { actions } = useContext(HostContext);
  return (
    <button type="button" class={`saved ${kind}`} title={`Open “${title}”`} onClick={() => actions.openItem(key)}>
      {kind === "image" ? <SavedPicture id={key} /> : <Icon name="note" size={18} />}
      <span class="saved-text">
        <span class="saved-title">{title}</span>
        <span class="caption">
          {[kind === "image" ? "Picture" : "Note", "saved under this paper", remark].filter(Boolean).join(" · ")}
        </span>
      </span>
    </button>
  );
}

function SavedPicture({ id }: { id: string }) {
  const source = useImage(id);
  return source === "" ? <span class="caption">The picture is missing</span> : <img src={source} alt="" draggable={false} />;
}

/** What Claude looked up. Several steps fold into one line as soon as the answer goes on. */
function Tools({ tools, open }: { tools: ToolBlock[]; open: boolean }) {
  const rows = tools.map((tool) => <Tool key={tool.id} tool={tool} />);
  if (open || tools.length === 1) return <div class="tools">{rows}</div>;
  return (
    <details class="tools">
      <summary class="tool">
        <Icon name="chevron" size={12} />
        {tools.length} steps
      </summary>
      {rows}
    </details>
  );
}

const TOOL_ICONS: Record<string, IconName> = {
  Read: "page",
  [toolId("read_collection")]: "note",
  [toolId("save_note")]: "note",
  [toolId("save_picture")]: "note",
};

function Tool({ tool }: { tool: ToolBlock }) {
  const [running, done] = TOOL_NAMES[tool.name] ?? [tool.name, tool.name];
  return (
    <p class={`tool ${tool.state}`} title={tool.detail}>
      <Icon name={TOOL_ICONS[tool.name] ?? "search"} size={12} />
      <span class="ellipsis">
        {tool.state === "done" ? done : running} {tool.detail}
        {tool.state === "failed" && " – failed"}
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
