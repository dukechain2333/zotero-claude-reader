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
import { dollars, inQuotes, modelName } from "../shared/format.ts";
import { answerText, currentBlocks, toExchanges } from "../shared/messages.ts";
import { toolId } from "../shared/tool-names.ts";
import { Attachments, Selection, useImage } from "./attachments.tsx";
import { HostContext } from "./host-context.ts";
import { Icon, type IconName } from "./icons.tsx";
import { Markdown } from "./markdown.tsx";
import { PaperCards } from "./paper-cards.tsx";

/** Where the user was in each conversation, for when they come back to it. */
const positions = new Map<string, { newest: string | undefined; top: number }>();
/** Questions that the user has asked since the page was opened. */
const asked = new Set<string>();
/** The last question that the page scrolled to because the plugin asked for it. */
let shownTarget: ChatState["target"] = null;

interface MessagesProps {
  conversation: Conversation;
  target: ChatState["target"];
  /** Claude cannot go on until the user has answered. */
  isWaiting: boolean;
}

export function Messages({ conversation: { id, messages }, target, isWaiting }: MessagesProps) {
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
                <Answer message={answer} isLast={question.id === newest} isWaiting={isWaiting && question.id === newest} />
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
    <Selection items={message.selection ?? []} />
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

interface AnswerProps {
  message: AssistantMessage;
  isLast: boolean;
  isWaiting: boolean;
}

const Answer = memo(({ message, isLast, isWaiting }: AnswerProps) => {
  const { actions } = useContext(HostContext);
  const running = message.state === "running";
  const text = answerText(message);
  return (
    <div class="answer" aria-busy={running}>
      {message.notice && <p class="notice">{message.notice}</p>}
      {groupTools(message.blocks).map((block, index, { length }) => {
        if (Array.isArray(block)) return <Tools key={index} tools={block} open={running && index === length - 1} />;
        if (block.type === "text") return <Markdown key={index} text={block.text} />;
        // Not the key of the item: Claude can have replaced the picture since.
        return <Outcome key={block.id} tool={block} />;
      })}
      {running && <p class="activity">{isWaiting ? "Waiting for your answer below…" : message.activity}</p>}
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
  [toolId("read_notes")]: ["Reading your notes and highlights", "Read your notes and highlights"],
  // The name of read_notes in older conversations
  [toolId("read_collection")]: ["Reading your notes and highlights", "Read your notes and highlights"],
  [toolId("save_note")]: ["Saving the note", "Saved the note"],
  [toolId("save_picture")]: ["Saving the picture", "Saved the picture"],
  [toolId("browse_library")]: ["Looking through", "Looked through"],
  [toolId("search_library")]: ["Searching your library:", "Searched your library:"],
  [toolId("get_items")]: ["Looking at", "Looked at"],
  [toolId("read_paper")]: ["Reading", "Read"],
  [toolId("find_duplicates")]: ["Looking for duplicates", "Looked for duplicates"],
  [toolId("export_items")]: ["Exporting", "Exported"],
  [toolId("show_in_zotero")]: ["Showing in Zotero:", "Showed in Zotero:"],
  [toolId("save_search")]: ["Saving the search", "Saved the search"],
  [toolId("identify_files")]: ["Identifying", "Identified"],
  [toolId("search_papers")]: ["Searching for papers:", "Searched for papers:"],
  [toolId("related_papers")]: ["Looking for papers related to", "Looked for papers related to"],
  [toolId("show_papers")]: ["Looking up papers", "Looked up papers"],
  [toolId("get_pdfs")]: ["Looking for the PDF of", "Looked for the PDF of"],
  [toolId("open_library_site")]: ["Looking in your university’s library for", "Looked in your university’s library for"],
  // The details of all others are whole sentences, such as "Move 3 items to the trash".
};
const OTHER_TOOLS = toolId("");

const PROBLEMS: Partial<Record<ToolBlock["state"], string>> = {
  failed: "failed",
  declined: "not allowed",
  stopped: "stopped",
};

/** What a step does or did, in one line. */
function describeTool({ name, detail, state }: ToolBlock): string {
  const [running, done] = TOOL_NAMES[name] ?? (name.startsWith(OTHER_TOOLS) ? ["", ""] : [name, name]);
  const action = state === "done" ? done : running;
  const text =
    (detail ? `${action} ${detail}` : action.replace(/:$/, "")).trim() ||
    (state === "done" ? "Nothing to change" : "Working on your library");
  return PROBLEMS[state] ? `${text} – ${PROBLEMS[state]}` : text;
}

type TextBlock = Extract<Block, { type: "text" }>;
type ToolBlock = Extract<Block, { type: "tool" }>;

/** Tools that change something in the library. */
const CHANGES = new Set(
  [
    "update_items",
    "edit_collections",
    "edit_tags",
    "trash_items",
    "merge_items",
    "save_search",
    "rename_files",
    "copy_items",
  ].map(toolId),
);
/** A tool has no details if it has found that there was nothing to change. */
const isChange = ({ name, detail }: ToolBlock): boolean => CHANGES.has(name) && detail !== "";

/** Puts tools that follow each other into lists. What the user can use later stands on its own. */
function groupTools(blocks: Block[]): (TextBlock | ToolBlock | ToolBlock[])[] {
  const groups: (TextBlock | ToolBlock | ToolBlock[])[] = [];
  for (const block of currentBlocks(blocks)) {
    const last = groups.at(-1);
    if (block.type === "text" || block.item || block.papers) groups.push(block);
    else if (Array.isArray(last) && isChange(last[0]!) === isChange(block)) last.push(block);
    else groups.push([block]);
  }
  return groups;
}

/** What a tool has saved, shown or added. */
function Outcome({ tool }: { tool: ToolBlock }) {
  const { item, papers = [], name } = tool;
  if (item) return <SavedCard item={item} />;
  return (
    <>
      {name !== toolId("show_papers") && <Tools tools={[tool]} open />}
      <PaperCards cards={papers} />
    </>
  );
}

/** A note or a picture that is now in the library. */
export function SavedCard({ item, remark }: { item: SavedItem; remark?: string }) {
  const { actions } = useContext(HostContext);
  const { key, kind, title, place } = item;
  const caption = [
    kind === "image" ? "Picture" : "Note",
    place ? `saved in ${inQuotes(place.name)}` : "saved under this paper",
    remark,
  ];
  return (
    <button type="button" class={`saved ${kind}`} title={`Open “${title}”`} onClick={() => actions.openItem(item)}>
      {kind === "image" ? <SavedPicture id={key} /> : <Icon name="note" size={18} />}
      <span class="saved-text">
        <span class="saved-title">{title}</span>
        <span class="caption">{caption.filter(Boolean).join(" · ")}</span>
      </span>
    </button>
  );
}

function SavedPicture({ id }: { id: string }) {
  const source = useImage(id);
  return source === "" ? <span class="caption">The picture is missing</span> : <img src={source} alt="" draggable={false} />;
}

/** What Claude looked up or changed. Several lookups fold into one line as soon as the answer goes on. */
function Tools({ tools, open }: { tools: ToolBlock[]; open: boolean }) {
  const rows = tools.map((tool) => <Tool key={tool.id} tool={tool} />);
  if (open || tools.length === 1 || isChange(tools[0]!)) return <div class="tools">{rows}</div>;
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
  [toolId("read_paper")]: "page",
  [toolId("read_notes")]: "note",
  [toolId("read_collection")]: "note",
  [toolId("save_note")]: "note",
  [toolId("save_picture")]: "note",
  [toolId("browse_library")]: "library",
  [toolId("get_items")]: "library",
  [toolId("show_in_zotero")]: "library",
  [toolId("export_items")]: "copy",
  [toolId("add_papers")]: "plus",
};

function Tool({ tool }: { tool: ToolBlock }) {
  return (
    <p class={`tool ${tool.state}`} title={tool.detail}>
      <Icon name={TOOL_ICONS[tool.name] ?? (CHANGES.has(tool.name) ? "pencil" : "search")} size={12} />
      <span class="ellipsis">{describeTool(tool)}</span>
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
