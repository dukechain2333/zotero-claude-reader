import { useLayoutEffect, useRef } from "preact/hooks";
import type { ChatActions, ChatState } from "../shared/host.ts";
import type { UsageWindow } from "../shared/types.ts";
import { Attachments, Selection } from "./attachments.tsx";
import { capitalize, dollars, formatResetTime, percent } from "../shared/format.ts";
import { defaultLabel, modelLabel, modelOptions } from "../shared/models.ts";
import { Icon } from "./icons.tsx";
import { Menu, MenuHeading, MenuItem } from "./menu.tsx";

const FIELD_ID = "composer";

/** Puts the cursor in the question field, even if the focus is in the document. */
export function focusComposer(): void {
  window.focus();
  document.getElementById(FIELD_ID)?.focus();
}

/** Lets the user type right after clicking a button, while its action may still be running. */
export function thenFocus<A extends unknown[]>(action: (...args: A) => void) {
  return (...args: A): void => {
    action(...args);
    focusComposer();
  };
}

interface Props {
  state: ChatState;
  actions: ChatActions;
}

export function Composer({ state, actions }: Props) {
  const { about, draft, selection, running, quickPrompts } = state;
  const isLibrary = about === "library";
  const field = useRef<HTMLTextAreaElement>(null);
  const canSend = !running && (draft.text.trim() !== "" || draft.attachments.length > 0);

  // The plugin owns the draft. The field is only written to when the draft was
  // changed from outside, so typing and input methods are never disturbed.
  // Checked on every render: a question that is typed and sent within one frame
  // leaves the state as it was, but the field still has to be cleared.
  useLayoutEffect(() => {
    if (field.current!.value === draft.text) return;
    field.current!.value = draft.text;
    fitHeight(field.current!);
  });

  // The field can be ahead of the state, so let the plugin decide if it can send.
  const send = () => actions.send(field.current!.value);

  return (
    <div class="composer">
      <Selection items={selection} onRemove={thenFocus(actions.dismissSelection)} />
      <Attachments attachments={draft.attachments} onRemove={thenFocus(actions.removeAttachment)} />
      {!isLibrary && draft.attachments.length > 0 && !draft.text.trim() && !running && (
        <div class="quick-prompts">
          {quickPrompts.map(({ label, prompt }) => (
            <button key={label} type="button" class="chip" title={prompt} onClick={thenFocus(() => actions.send(prompt))}>
              {label}
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={field}
        id={FIELD_ID}
        rows={1}
        placeholder={placeholderFor(state)}
        aria-label="Question"
        onInput={(event) => {
          fitHeight(event.currentTarget);
          actions.setDraftText(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          // While an input method is composing, Enter picks a candidate.
          if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
          event.preventDefault();
          send();
        }}
        onPaste={(event) => {
          const image = pastedImage(event.clipboardData);
          if (!image) return;
          event.preventDefault();
          void image.arrayBuffer().then(actions.pasteImage);
        }}
      />
      <div class="toolbar">
        {!isLibrary && (
          <button
            type="button"
            class="icon-button"
            title="Capture a region of the document"
            aria-label="Capture a region of the document"
            onClick={() => void actions.captureRegion().then(focusComposer)}
          >
            <Icon name="region" />
          </button>
        )}
        {state.canAttachPage && (
          <button
            type="button"
            class="icon-button"
            title="Attach the current page as an image"
            aria-label="Attach the current page as an image"
            onClick={thenFocus(actions.attachPage)}
          >
            <Icon name="page" />
          </button>
        )}
        <ModelMenu state={state} actions={actions} />
        <Usage state={state} />
        {running ? (
          <button type="button" class="send-button" title="Stop" aria-label="Stop" onClick={actions.stop}>
            <Icon name="stop" size={14} />
          </button>
        ) : (
          <button type="button" class="send-button" title="Send" aria-label="Send" disabled={!canSend} onClick={send}>
            <Icon name="arrowUp" size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

function placeholderFor({ about, draft, selection }: ChatState): string {
  if (draft.attachments.length || selection.length) return "Ask about the selection";
  return about === "library" ? "Ask about your library" : "Ask about this paper";
}

function pastedImage(data: DataTransfer | null): File | undefined {
  // Office programs add a picture of the text that was copied. Paste the text then,
  // but not if it is only the address that comes with an image from a web page.
  const text = data?.getData("text/plain").trim();
  if (text && !/^[a-z-]+:\S+$/i.test(text)) return undefined;
  return [...(data?.files ?? [])].find(({ type }) => type.startsWith("image/"));
}

/** Grows the field with its text. The style sheet limits the height. */
function fitHeight(field: HTMLTextAreaElement): void {
  field.style.height = "auto";
  field.style.height = `${field.scrollHeight}px`;
}

const EFFORTS = ["", "low", "medium", "high", "xhigh", "max"];

function effortLabel(effort: string): string {
  return effort === "xhigh" ? "Extra high" : capitalize(effort) || "Default effort";
}

function ModelMenu({ state, actions }: Props) {
  const { model, effort, models } = state;
  // The settings have the older versions too. Here they would only be in the way.
  const options = modelOptions(model, models).filter(({ value, isOlder }) => !isOlder || value === model);
  return (
    <Menu
      class="model-button"
      title="Model and effort"
      onOpen={actions.refreshModels}
      label={
        <>
          <span class="ellipsis">{[modelLabel(model, models), effort && effortLabel(effort)].filter(Boolean).join(" · ")}</span>
          <Icon name="chevron" size={12} />
        </>
      }
    >
      <MenuHeading>Model</MenuHeading>
      <MenuItem checked={!model} title={models?.defaultId} onSelect={() => actions.setModel("")}>
        {defaultLabel("", models)}
      </MenuItem>
      {options.map(({ value, id, description }) => (
        <MenuItem
          key={value}
          checked={value === model}
          title={[description, id].filter(Boolean).join("\n")}
          onSelect={() => actions.setModel(value)}
        >
          {modelLabel(value, models)}
        </MenuItem>
      ))}
      <MenuHeading>Effort</MenuHeading>
      {EFFORTS.map((option) => (
        <MenuItem key={option} checked={option === effort} onSelect={() => actions.setEffort(option)}>
          {effortLabel(option)}
        </MenuItem>
      ))}
    </Menu>
  );
}

/** What this month's API budget and the plan's limits look like. */
function Usage({ state: { usage, billingMode } }: { state: ChatState }) {
  const parts: string[] = [];
  const details: string[] = [];
  if (usage.api && billingMode !== "subscription") {
    const { spentUSD, budgetUSD } = usage.api;
    parts.push(`API ${dollars(spentUSD)}`);
    details.push(`API key: ${dollars(spentUSD)} of ${dollars(budgetUSD)} used in this budget period`);
  }
  if (usage.plan && billingMode !== "api") {
    const { fiveHour, sevenDay } = usage.plan;
    if (fiveHour) parts.push(`Plan ${percent(fiveHour.utilization)}`);
    const describe = (name: string, window: UsageWindow | undefined) =>
      window &&
      details.push(`${name}: ${percent(window.utilization)} used, resets ${formatResetTime(window.resetsAt)}`);
    describe("Plan, 5-hour limit", fiveHour);
    describe("Plan, weekly limit", sevenDay);
  }
  return (
    <span class="usage ellipsis" title={details.join("\n")}>
      {parts.join(" · ")}
    </span>
  );
}
