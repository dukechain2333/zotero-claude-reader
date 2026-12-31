// What Claude is waiting for: the user's permission to change something, or a
// sign-in. The chat shows these requests as cards above the text field.

import type { Conversation, RequestAnswer, UserRequest } from "../../shared/types.ts";
import { newId } from "../env.ts";
import { LibraryAccess, libraryAddress } from "../institution/access.ts";
import type { Change } from "../library/changes.ts";
import { prefs } from "../prefs.ts";
import { notifyChange } from "./store.ts";

interface Pending {
  request: UserRequest;
  answer(answer: RequestAnswer): void;
}

const pending = new Map<string, Pending[]>();
/** Conversations in which the user has allowed all changes, until Zotero closes. */
const trusted = new Set<string>();

export const requestsOf = (conversationId: string): UserRequest[] =>
  (pending.get(conversationId) ?? []).map(({ request }) => request);

/** Without the id, but still one of the two kinds. */
type NewRequest = UserRequest extends infer Request
  ? Request extends UserRequest
    ? Omit<Request, "id">
    : never
  : never;

/** Shows a request to the user. Resolves to "no" when the answer is stopped. */
function askUser(conversation: Conversation, wanted: NewRequest): Promise<RequestAnswer> {
  const { promise, resolve } = Promise.withResolvers<RequestAnswer>();
  const entry: Pending = { request: { ...wanted, id: newId() } as UserRequest, answer: resolve };
  pending.set(conversation.id, [...(pending.get(conversation.id) ?? []), entry]);
  notifyChange(conversation.paper);
  return promise.finally(() => {
    const left = (pending.get(conversation.id) ?? []).filter((other) => other !== entry);
    if (left.length) pending.set(conversation.id, left);
    else pending.delete(conversation.id);
    notifyChange(conversation.paper);
  });
}

export function answerRequest(conversationId: string, requestId: string, answer: RequestAnswer): void {
  if (answer === "always") trusted.add(conversationId);
  for (const { request, answer: respond } of pending.get(conversationId) ?? []) {
    const isMeant = request.id === requestId || (answer === "always" && request.kind === "change");
    if (isMeant) respond(answer);
  }
}

/** Tells Claude that the user has said no. */
export class DeclinedError extends Error {
  constructor() {
    super("The user did not allow this, and nothing was changed. Ask what they would like instead.");
  }
}

/** Nobody waits for the requests of an answer that has ended. */
export function dropRequests(conversationId: string): void {
  for (const { answer } of pending.get(conversationId) ?? []) answer("no");
}

/** The way to the user's library for one answer, which asks them in the chat to sign in. Null if they have not set one up. */
export function openAccess(conversation: Conversation, isStopped: () => boolean): LibraryAccess | null {
  const address = libraryAddress();
  const askToSignIn = async (host: string, paper: string) =>
    (await askUser(conversation, { kind: "sign-in", host, paper })) !== "no";
  return address && new LibraryAccess(address, { isStopped, askToSignIn });
}

/** Makes a change if the user agrees, or if the settings say that this kind of change needs no question. */
export async function applyChange(conversation: Conversation, change: Change): Promise<void> {
  const { approvals } = prefs;
  const needsAnswer = approvals === "all" || (approvals === "changes" && !change.isAdditive);
  if (needsAnswer && !trusted.has(conversation.id)) {
    const { title, details, isAdditive, undoSteps } = change;
    const isFinal = !isAdditive && !undoSteps;
    const answer = await askUser(conversation, { kind: "change", title, details, ...(isFinal ? { isFinal } : {}) });
    if (answer === "no") throw new DeclinedError();
  }
  await change.apply();
}
