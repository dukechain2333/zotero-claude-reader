// Selections that belong to a question, in the composer and in sent messages.

import { useContext, useEffect, useState } from "preact/hooks";
import { markedPlace } from "../shared/places.ts";
import type { Attachment, ImageAttachment, PaperRef, SourceLocation } from "../shared/types.ts";
import { HostContext } from "./host-context.ts";
import { Icon } from "./icons.tsx";

const IMAGE_NAMES = {
  region: "Region",
  page: "Whole page",
  annotation: "Annotation",
  pasted: "Pasted image",
};

interface Props {
  attachments: Attachment[];
  /** Takes a selection out of the question that the user is writing. */
  onRemove?(id: string): void;
}

export function Attachments({ attachments, onRemove }: Props) {
  if (!attachments.length) return null;
  return (
    <div class="attachments">
      {attachments.map((attachment) => (
        <AttachmentCard key={attachment.id} attachment={attachment} onRemove={onRemove} />
      ))}
    </div>
  );
}

function AttachmentCard({ attachment, onRemove }: { attachment: Attachment } & Pick<Props, "onRemove">) {
  const { actions } = useContext(HostContext);
  const { source } = attachment;
  const page = pageName(source);
  const caption = attachment.kind === "image" ? [IMAGE_NAMES[attachment.origin], page].filter(Boolean).join(" · ") : page;
  return (
    <div class={`attachment ${attachment.kind}`}>
      <button
        type="button"
        class="attachment-body"
        title={source ? "Show in the document" : undefined}
        disabled={!source}
        onClick={() => actions.showSource(attachment)}
      >
        {attachment.kind === "text" ? (
          <span class="quote">{attachment.text}</span>
        ) : (
          <Picture attachment={attachment} />
        )}
        {attachment.kind === "text" && attachment.comment && <span class="comment">{attachment.comment}</span>}
        <span class="caption">
          {source && <Icon name="locate" size={12} />}
          {caption || "Show in the document"}
        </span>
      </button>
      {onRemove ? (
        <RemoveButton title="Remove" onClick={() => onRemove(attachment.id)} />
      ) : (
        markedPlace(attachment) && (
          <RemoveButton title="Remove the mark in the document…" onClick={() => actions.removeMark(attachment)} />
        )
      )}
    </div>
  );
}

/** The items in the library that a question is about. */
export function Selection({ items, onRemove }: { items: PaperRef[]; onRemove?(): void }) {
  const { actions } = useContext(HostContext);
  if (!items.length) return null;
  const titles = items.slice(0, 20).map(({ title }) => title);
  return (
    <div class="attachment selection">
      <button
        type="button"
        class="attachment-body"
        title={[...titles, items.length > titles.length && "…"].filter(Boolean).join("\n")}
        onClick={() => actions.showItems(items)}
      >
        <span class="ellipsis">{items.length === 1 ? titles[0] : `${items.length} items: ${titles.join(", ")}`}</span>
      </button>
      {onRemove && <RemoveButton title="Ask without the selected items" onClick={onRemove} />}
    </div>
  );
}

function RemoveButton({ title, onClick }: { title: string; onClick(): void }) {
  return (
    <button type="button" class="remove-button" title={title} aria-label={title} onClick={onClick}>
      <Icon name="close" size={12} />
    </button>
  );
}

/** One line about a selection. It leaves out the quote if that is in the title next to it. */
export function describePlace(attachment: Attachment, title = ""): string {
  const quote = attachment.kind === "text" ? attachment.text.replace(/\s+/g, " ").trim() : "";
  const name = attachment.kind === "image" ? IMAGE_NAMES[attachment.origin] : `“${quote.slice(0, 200)}”`;
  const isInTitle = quote !== "" && title.includes(quote.slice(0, 40));
  return [pageName(attachment.source), !isInTitle && name].filter(Boolean).join(" · ");
}

/** The address of an image. Undefined while it loads, and "" if it is missing. */
export function useImage(id: string): string | undefined {
  const { actions } = useContext(HostContext);
  const [source, setSource] = useState<string>();
  useEffect(() => {
    let current = true;
    void actions.loadImage(id).then((url) => current && setSource(url));
    return () => {
      current = false;
    };
  }, [id]);
  return source;
}

function Picture({ attachment }: { attachment: ImageAttachment }) {
  const source = useImage(attachment.id);
  if (source === "") return <span class="caption">The image is missing</span>;
  const { width, height } = attachment;
  // The size is known in advance, so the layout does not jump when it loads.
  return (
    <img src={source} style={{ "--width": `${width}px`, "--ratio": width / height }} alt="" draggable={false} />
  );
}

function pageName(source: SourceLocation | undefined): string {
  if (source?.pageLabel) return `p. ${source.pageLabel}`;
  return source?.pageIndex === undefined ? "" : `p. ${source.pageIndex + 1}`;
}
