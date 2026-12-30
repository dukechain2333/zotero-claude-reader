import { createContext } from "preact";
import type { ChatActions } from "../shared/host.ts";

/** What components deep inside a message need from the plugin. */
interface Context {
  actions: ChatActions;
  /** The file that page references point to. */
  attachmentKey: string;
  pageLabels: string[];
}

export const HostContext = createContext<Context>(null!);
