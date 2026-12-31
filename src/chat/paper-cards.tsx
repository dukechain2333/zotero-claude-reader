// The cards of papers that Claude shows or has added.

import type { ComponentChildren } from "preact";
import { useContext } from "preact/hooks";
import { pageOfPaper } from "../shared/links.ts";
import type { PaperCard } from "../shared/types.ts";
import { HostContext, PapersContext } from "./host-context.ts";

export function PaperCards({ cards }: { cards: PaperCard[] }) {
  const { actions } = useContext(HostContext);
  const { papers, addTo } = useContext(PapersContext);
  const missing = cards.map(({ id }) => id).filter((id) => canAdd(id) && !papers[id]?.item && !papers[id]?.activity);
  return (
    <div class="papers">
      {cards.map((card) => (
        <Paper key={card.id} card={card} />
      ))}
      {missing.length > 1 && (
        <button
          type="button"
          class="link add-all"
          title={`Add to “${addTo}”`}
          onClick={() => actions.addPapers(missing)}
        >
          Add all {missing.length} to {addTo}
        </button>
      )}
    </div>
  );
}

/** Not if it is the card of an item that has been in the library, such as "item:1/ABCD2345". */
const canAdd = (id: string) => !id.startsWith("item:");

function Paper({ card }: { card: PaperCard }) {
  const { actions } = useContext(HostContext);
  const { papers, addTo, hasLibraryAccess } = useContext(PapersContext);
  const { id, title, details, citations, isOpen, remark } = card;
  const { item, activity, problem } = papers[id] ?? {};
  const isMissing = !item?.hasFile;
  const facts = [
    details,
    citations && `${citations.toLocaleString("en-US")} citation${citations === 1 ? "" : "s"}`,
    isOpen && isMissing && "free PDF",
  ];
  return (
    <article class="paper">
      <button
        type="button"
        class="paper-title"
        title={pageOfPaper(id) || "Open the web page"}
        onClick={() => actions.openPaperPage(id)}
      >
        {title}
      </button>
      <span class="caption">{facts.filter(Boolean).join(" · ")}</span>
      {remark && <span>{remark}</span>}
      {problem && isMissing && !activity && <span class="caption">{problem}</span>}
      {activity ? (
        <p class="activity">{activity}</p>
      ) : (
        <div class="paper-actions">
          {item?.hasFile && <Action onClick={() => actions.openPaper(id)}>Open PDF</Action>}
          {item && isMissing && <Action onClick={() => actions.addPapers([id])}>Get PDF</Action>}
          {item && isMissing && problem && hasLibraryAccess && (
            <Action
              title="Opens the article through your university’s library. The PDF that you open there is added to Zotero."
              onClick={() => actions.findPaperFile(id)}
            >
              Find it myself…
            </Action>
          )}
          {item && isMissing && problem && !hasLibraryAccess && (
            <Action
              title="With the address of your university’s library, Claude Reader can also get papers that are not free."
              onClick={actions.openSettings}
            >
              Set up library access…
            </Action>
          )}
          {item && <Action onClick={() => actions.showItems([item])}>Show in library</Action>}
          {!item && canAdd(id) && (
            <Action
              title={`Add to “${addTo}”, with the PDF if there is a way to get it`}
              onClick={() => actions.addPapers([id])}
            >
              Add
            </Action>
          )}
        </div>
      )}
    </article>
  );
}

function Action({ title, onClick, children }: { title?: string; onClick(): void; children: ComponentChildren }) {
  return (
    <button type="button" class="button" title={title} onClick={onClick}>
      {children}
    </button>
  );
}
