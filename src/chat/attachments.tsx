// Selections that belong to a question, in the composer and in sent messages.

import { useContext, useEffect, useState } from "preact/hooks";
import type { Attachment, ImageAttachment, SourceLocation } from "../shared/types.ts";
import { HostContext } from "./host-context.ts";
import { Icon } from "./icons.tsx";

const IMAGE_NAMES = {
  region: "Region",
  page: "Page",
  annotation: "Annotation",
  pasted: "Pasted image",
};

interface Props {
  attachments: Attachment[];
  /** Shows a remove button on each attachment. */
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
  const page = pageName(attachment.source);
  const caption = attachment.kind === "image" ? [IMAGE_NAMES[attachment.origin], page].filter(Boolean).join(" · ") : page;
  return (
    <div class={`attachment ${attachment.kind}`}>
      <button
        type="button"
        class="attachment-body"
        title={attachment.source ? "Show in the document" : undefined}
        disabled={!attachment.source}
        onClick={() => actions.showSource(attachment)}
      >
        {attachment.kind === "text" ? (
          <span class="quote">{attachment.text}</span>
        ) : (
          <Picture attachment={attachment} />
        )}
        {attachment.kind === "text" && attachment.comment && <span class="comment">{attachment.comment}</span>}
        {caption && <span class="caption">{caption}</span>}
      </button>
      {onRemove && (
        <button
          type="button"
          class="remove-button"
          title="Remove"
          aria-label="Remove"
          onClick={() => onRemove(attachment.id)}
        >
          <Icon name="close" size={12} />
        </button>
      )}
    </div>
  );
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
