import { pageOfPaper } from "./links.ts";
import type { AssistantMessage, Block, Message, PaperCard, SavedItem, UserMessage } from "./types.ts";

/** One question with its answer. */
export interface Exchange {
  question: UserMessage;
  answer?: AssistantMessage;
}

export function toExchanges(messages: Message[]): Exchange[] {
  const exchanges: Exchange[] = [];
  for (const message of messages) {
    const last = exchanges.at(-1);
    if (message.role === "user") exchanges.push({ question: message });
    else if (last) last.answer = message;
  }
  return exchanges;
}

/** The parts of an answer that are worth keeping, without the steps in between. */
export function answerParts({ blocks }: AssistantMessage): (string | SavedItem)[] {
  return currentBlocks(blocks).flatMap((block) => {
    if (block.type === "text") return block.text.trim() || [];
    return [...(block.papers?.length ? [listPapers(block.papers)] : []), ...(block.item ? [block.item] : [])];
  });
}

/** Whether the user has put a web address into the conversation, in a question or with a selection. */
export function hasGivenAddress(messages: Message[], address: string): boolean {
  const name = address.replace(/^https?:\/\//i, "");
  return messages.some((message) => {
    if (message.role !== "user") return false;
    const selections = message.attachments.map((attachment) => (attachment.kind === "text" ? attachment.text : ""));
    return [message.text, ...selections].some((text) => text.includes(name));
  });
}

/** The papers on all cards in a conversation. */
export const shownPapers = (messages: Message[]): PaperCard[] =>
  messages
    .flatMap((message) => (message.role === "assistant" ? message.blocks : []))
    .flatMap((block) => (block.type === "tool" && block.papers) || []);

/** The cards that the user has seen, as Markdown. */
function listPapers(papers: PaperCard[]): string {
  return papers
    .map(({ id, title, details, remark = "" }) => {
      const url = pageOfPaper(id);
      const name = escapeMarkdown(title);
      const parts = [url ? `[${name}](<${url}>)` : name, escapeMarkdown(details), escapeMarkdown(remark)];
      return `- ${parts.filter(Boolean).join(" — ")}`;
    })
    .join("\n");
}

/** Keeps the characters of a text that have a meaning in Markdown. */
function escapeMarkdown(text: string): string {
  // Brackets in pairs do no harm, but "\[x\]" would be a formula.
  const alone = new Set<number>();
  const open: number[] = [];
  for (const { 0: bracket, index } of text.matchAll(/[[\]]/g)) {
    if (bracket === "[") open.push(index);
    else if (open.pop() === undefined) alone.add(index);
  }
  for (const index of open) alone.add(index);
  return text.replace(/[\\[\]*_`$<]/g, (character, index: number) =>
    /[[\]]/.test(character) && !alone.has(index) ? character : `\\${character}`,
  );
}

/** Leaves out a picture that Claude has replaced later in the same answer. */
export function currentBlocks(blocks: Block[]): Block[] {
  const keyOf = (block: Block) => (block.type === "tool" ? block.item?.key : undefined);
  return blocks.filter((block, index) => {
    const key = keyOf(block);
    return !key || !blocks.slice(index + 1).some((later) => keyOf(later) === key);
  });
}

/** What Claude wrote, without the steps in between. */
export function answerText({ blocks }: AssistantMessage): string {
  return blocks
    .map((block) => (block.type === "text" ? block.text : ""))
    .filter(Boolean)
    .join("\n\n");
}
