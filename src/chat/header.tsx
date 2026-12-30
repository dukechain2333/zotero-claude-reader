import type { ChatActions, ChatState } from "../shared/host.ts";
import { thenFocus } from "./composer.tsx";
import { folderName, relativeTime } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Menu, MenuHeading, MenuItem, MenuSeparator } from "./menu.tsx";

interface Props {
  state: ChatState;
  actions: ChatActions;
}

export function Header({ state, actions }: Props) {
  const { conversation, conversations } = state;
  return (
    <header class="header">
      <Menu
        class="title-button"
        title="Conversations about this paper"
        label={
          <>
            <span class="ellipsis">{conversation?.title || "New conversation"}</span>
            <Icon name="chevron" size={12} />
          </>
        }
      >
        <MenuHeading>Conversations about this paper</MenuHeading>
        {conversations.map(({ id, title, updatedAt, running }) => (
          <MenuItem
            key={id}
            checked={id === conversation?.id}
            detail={running ? "answering…" : relativeTime(updatedAt)}
            title={title}
            onSelect={() => actions.openConversation(id)}
          >
            {title}
          </MenuItem>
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
      <MoreMenu state={state} actions={actions} />
    </header>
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
          <span class="ellipsis">{path ? folderName(path) : "No folder"}</span>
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

function MoreMenu({ state, actions }: Props) {
  const { conversation, running } = state;
  const started = conversation?.session?.started === true;
  return (
    <Menu class="icon-button" align="right" title="More" label={<Icon name="more" />}>
      <MenuItem disabled={!started || running} onSelect={actions.openInClaude}>
        Open in Claude app
      </MenuItem>
      <MenuItem disabled={!started} onSelect={actions.copyResumeCommand}>
        Copy terminal command
      </MenuItem>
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
      <MenuSeparator />
      <MenuItem onSelect={actions.openSettings}>Settings…</MenuItem>
    </Menu>
  );
}
