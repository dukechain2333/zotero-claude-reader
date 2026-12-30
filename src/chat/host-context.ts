import { createContext } from "preact";
import type { ChatActions } from "../shared/host.ts";

/** What components deep inside a message need from the plugin. */
export const HostContext = createContext<{ actions: ChatActions; pageLabels: string[] }>(null!);
