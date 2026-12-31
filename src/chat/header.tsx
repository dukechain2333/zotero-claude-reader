import { folderName, relativeTime } from "../shared/format.ts";
import type { ChatActions, ChatState } from "../shared/host.ts";
import type { ConversationSummary, MarkStyle, Place } from "../shared/types.ts";
import { describePlace } from "./attachments.tsx";
import { thenFocus } from "./composer.tsx";
import { Icon } from "./icons.tsx";
import { Menu, MenuHeading, MenuItem, MenuSeparator } from "./menu.tsx";

interface Props {
  state: ChatState;
  actions: ChatActions;
}

interface HeaderProps extends Props {
  onSaveAsNote(): void;
  onClose?(): void;
}

export function Header({ state, actions, onSaveAsNote, onClose }: HeaderProps) {
  const { about, conversation, conversations } = state;
  const heading = `Conversations about ${about === "library" ? "your library" : "this paper"}`;
  return (
    <header class="header">
      <Menu
        class="title-button"
        title={heading}
        label={
          <>
            <span class="ellipsis">{conversation?.title || "New conversation"}</span>
            <Icon name="chevron" size={12} />
          </>
        }
      >
        <MenuHeading>{heading}</MenuHeading>
        {conversations.map((summary) => (
          <ConversationItems
            key={summary.id}
            summary={summary}
            isOpen={summary.id === conversation?.id}
            actions={actions}
          />
        ))}
        {!conversations.length && <div class="menu-empty">None yet</div>}
      </Menu>
      <LocationMenu state={state} actions={actions} />
      <button
        type="button"
        class="icon-button"
        title="New conversation"
        aria-label="New conversation"
        disabled={!conversation}
        onClick={thenFocus(actions.newConversation)}
      >
        <Icon name="plus" />
      </button>
      {state.canSaveNotes && (
        <button
          type="button"
          class="icon-button"
          title="Save as note: bring conversations together in one note"
          aria-label="Save as note"
          disabled={!conversations.length || (state.noteTask !== null && state.noteTask.state !== "saved")}
          onClick={onSaveAsNote}
        >
          <Icon name="noteAdd" />
        </button>
      )}
      <MoreMenu state={state} actions={actions} />
      {onClose && (
        <button type="button" class="icon-button" title="Close" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      )}
    </header>
  );
}

interface ConversationProps {
  summary: ConversationSummary;
  isOpen: boolean;
  actions: ChatActions;
}

/** Choosing a conversation also shows the place in the document that it is about. */
function ConversationItems({ summary, isOpen, actions }: ConversationProps) {
  const { id, title, updatedAt, running, waiting, places } = summary;
  const [first, ...others] = places;
  const single = others.length ? undefined : first;
  const showPlace = ({ messageId, attachment }: Place) => {
    actions.openConversation(id, messageId);
    actions.showSource(attachment);
  };
  return (
    <>
      <MenuItem
        checked={isOpen}
        detail={waiting ? "waiting for you" : running ? "answering…" : relativeTime(updatedAt)}
        note={single && describePlace(single.attachment, title)}
        title={title}
        onSelect={() => {
          actions.openConversation(id);
          if (single) actions.showSource(single.attachment);
        }}
      >
        {title}
      </MenuItem>
      {others.length > 0 &&
        places.map((place) => (
          <MenuItem key={place.attachment.id} nested title="Show in the document" onSelect={() => showPlace(place)}>
            {describePlace(place.attachment)}
          </MenuItem>
        ))}
    </>
  );
}

/** Where the conversation is filed in Claude Code. */
function LocationMenu({ state, actions }: Props) {
  const { location, recentFolders, running, working } = state;
  const path = location.type === "folder" ? location.path : null;
  const folders = path && !recentFolders.includes(path) ? [path, ...recentFolders] : recentFolders;
  return (
    <Menu
      class="location-button"
      align="right"
      title={path ? `Folder: ${path}` : "This conversation is in No folder"}
      disabled={running || working !== null}
      label={
        <>
          <Icon name="folder" size={13} />
          <span class="ellipsis folder-name">{path ? folderName(path) : "No folder"}</span>
        </>
      }
    >
      <MenuHeading>{state.conversation ? "Move conversation to" : "Start conversation in"}</MenuHeading>
      <MenuItem checked={!path} onSelect={() => actions.setLocation({ type: "none" })}>
        No folder
      </MenuItem>
      {folders.map((folder) => (
        <MenuItem
          key={folder}
          checked={folder === path}
          title={folder}
          onSelect={() => actions.setLocation({ type: "folder", path: folder })}
        >
          {folderName(folder)}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem onSelect={actions.chooseFolder}>Choose folder…</MenuItem>
    </Menu>
  );
}

const MARK_STYLES: Record<MarkStyle, string> = { highlight: "Highlight", box: "Box", none: "None" };

function MoreMenu({ state, actions }: Props) {
  const { about, conversation, running } = state;
  const isPaper = about === "paper";
  const started = conversation?.session?.started === true;
  return (
    <Menu class="icon-button" align="right" title="More" label={<Icon name="more" />}>
      <MenuItem disabled={!started || running} onSelect={actions.openInClaude}>
        Open in Claude app
      </MenuItem>
      <MenuItem disabled={!started} onSelect={actions.copyResumeCommand}>
        Copy terminal command
      </MenuItem>
      {isPaper && (
        <MenuItem disabled={!conversation?.notes?.keys.length} onSelect={actions.openNote}>
          Open Zotero note
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem disabled={!conversation} onSelect={() => actions.renameConversation(conversation!.id)}>
        Rename…
      </MenuItem>
      <MenuItem
        danger
        disabled={!conversation || running}
        onSelect={() => actions.deleteConversation(conversation!.id)}
      >
        Delete…
      </MenuItem>
      {isPaper && (
        <>
          <MenuSeparator />
          <MenuHeading>Marks in the document</MenuHeading>
          {Object.entries(MARK_STYLES).map(([style, label]) => (
            <MenuItem
              key={style}
              checked={style === state.markStyle}
              onSelect={() => actions.setMarkStyle(style as MarkStyle)}
            >
              {label}
            </MenuItem>
          ))}
        </>
      )}
      <MenuSeparator />
      <MenuItem onSelect={actions.openSettings}>Settings…</MenuItem>
    </Menu>
  );
}
