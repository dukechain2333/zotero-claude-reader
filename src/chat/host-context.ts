import { createContext } from "preact";
import type { ChatActions, ChatState } from "../shared/host.ts";

/** What components deep inside a message need from the plugin. */
interface Context {
  actions: ChatActions;
  /** The file that page references point to. Empty if there is none. */
  attachmentKey: string;
  pageLabels: string[];
}

export const HostContext = createContext<Context>(null!);

/** What the cards of papers show. It changes with every state, so only they use it. */
export const PapersContext = createContext<Pick<ChatState, "papers" | "addTo" | "hasLibraryAccess">>(null!);
