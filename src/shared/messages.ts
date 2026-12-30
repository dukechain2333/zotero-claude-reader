import type { AssistantMessage, Block, Message, SavedItem, UserMessage } from "./types.ts";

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
  return currentBlocks(blocks).flatMap((block) => (block.type === "text" ? block.text.trim() || [] : (block.item ?? [])));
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
