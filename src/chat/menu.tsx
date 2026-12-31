// A drop-down menu that stays inside the panel.

import type { ComponentChildren } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Icon } from "./icons.tsx";

const GAP = 4;
const MARGIN = 8;

export interface MenuProps {
  /** Content of the button that opens the menu. */
  label: ComponentChildren;
  title: string;
  class?: string;
  /** Which edge of the button the menu lines up with. */
  align?: "left" | "right";
  disabled?: boolean;
  onOpen?(): void;
  children: ComponentChildren;
}

export function Menu({ label, title, align = "left", disabled, onOpen, children, ...props }: MenuProps) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const items = popup.current!;
    (items.querySelector<HTMLElement>("[aria-checked=true]") ?? items.querySelector<HTMLElement>("button"))?.focus();
    // A click in the document next to the panel does not reach this page.
    const close = () => items.hidePopover();
    addEventListener("blur", close);
    return () => removeEventListener("blur", close);
  }, [open]);

  /** Opens towards the side of the panel that has more room. */
  const place = () => {
    const { left, right, top, bottom } = button.current!.getBoundingClientRect();
    const { style } = popup.current!;
    const below = innerHeight - bottom > top;
    style.top = below ? `${bottom + GAP}px` : "auto";
    style.bottom = below ? "auto" : `${innerHeight - top + GAP}px`;
    style.maxHeight = `${(below ? innerHeight - bottom : top) - GAP - MARGIN}px`;
    style.left = align === "left" ? `${left}px` : "auto";
    style.right = align === "right" ? `${innerWidth - right}px` : "auto";
    style.maxWidth = `${(align === "left" ? innerWidth - left : right) - MARGIN}px`;
  };

  const moveFocus = (event: KeyboardEvent) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const items = [...popup.current!.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    const index = items.indexOf(document.activeElement as HTMLElement);
    items[(index + step + items.length) % items.length]?.focus();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        class={props.class}
        title={title}
        aria-label={title}
        aria-haspopup="menu"
        aria-expanded={open}
        popovertarget={id}
        disabled={disabled}
      >
        {label}
      </button>
      <div
        ref={popup}
        id={id}
        class="menu"
        role="menu"
        popover="auto"
        onBeforeToggle={(event) => {
          const opens = event.newState === "open";
          if (opens) {
            place();
            onOpen?.();
          }
          setOpen(opens);
        }}
        onKeyDown={moveFocus}
        // The chosen item may have replaced the whole page already.
        onClick={() => popup.current?.hidePopover()}
      >
        {open && children}
      </div>
    </>
  );
}

export interface MenuItemProps {
  /** Shows whether this is the current choice. Leave out for commands. */
  checked?: boolean;
  detail?: ComponentChildren;
  /** A second line. */
  note?: ComponentChildren;
  title?: string;
  danger?: boolean;
  /** Belongs to the item above. */
  nested?: boolean;
  disabled?: boolean;
  onSelect(): void;
  children: ComponentChildren;
}

export function MenuItem({ checked, detail, note, title, danger, nested, disabled, onSelect, children }: MenuItemProps) {
  return (
    <button
      type="button"
      class={["menu-item", danger && "danger", nested && "nested"].filter(Boolean).join(" ")}
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      title={title}
      disabled={disabled}
      onClick={onSelect}
    >
      {checked !== undefined && <span class="menu-check">{checked && <Icon name="check" size={12} />}</span>}
      <span class="menu-text">
        {children}
        {note && <span class="menu-note ellipsis">{note}</span>}
      </span>
      {detail && <span class="menu-detail">{detail}</span>}
    </button>
  );
}

export function MenuHeading({ children }: { children: ComponentChildren }) {
  return <div class="menu-heading">{children}</div>;
}

export function MenuSeparator() {
  return <hr class="menu-separator" />;
}
