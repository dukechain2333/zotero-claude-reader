// Line icons on a 16 × 16 grid.

const PATHS = {
  arrowDown: "M8 3v10M3.5 8.5 8 13l4.5-4.5",
  arrowUp: "M8 13V3M3.5 7.5 8 3l4.5 4.5",
  check: "m3 8.5 3.5 3.5L13 4.5",
  chevron: "m4.5 6.5 3.5 3.5 3.5-3.5",
  close: "m4 4 8 8M12 4l-8 8",
  copy: "M5.5 5.5h7v8h-7zM10.5 5.5v-3h-7v8h2",
  folder: "M2 4.5v7.5A1 1 0 0 0 3 13h10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H8L6.5 3.5H3a1 1 0 0 0-1 1Z",
  library: "M2.5 2.5h3v11h-3zM5.5 2.5h3v11h-3zM9.3 3.3l2.6-.8 2.9 10.2-2.6.8z",
  locate: "M8 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM8 1.5V4M8 12v2.5M1.5 8H4M12 8h2.5",
  more: "M3.5 8h.01M8 8h.01M12.5 8h.01",
  note: "M3 2.5h10v7L9.5 13.5H3zM13 9.5H9.5v4M5.5 5.5h5M5.5 8h3",
  noteAdd: "M13 8V2.5H3v11h5M5.5 5.5h5M5.5 8h3M12 10v4.5M9.8 12.2h4.5",
  page: "M4 2h5l3 3v9H4zM9 2v3h3M6 8.5h4M6 11h4",
  pencil: "m3 13 .8-3.2 6.9-6.9 2.4 2.4-6.9 6.9zM9.2 4.4l2.4 2.4",
  plus: "M8 3v10M3 8h10",
  region: "M2 5V3.5A1.5 1.5 0 0 1 3.5 2H5M7 2h2M11 2h1.5A1.5 1.5 0 0 1 14 3.5V5M14 7v2M14 11v1.5a1.5 1.5 0 0 1-1.5 1.5H11M9 14H7M5 14H3.5A1.5 1.5 0 0 1 2 12.5V11M2 9V7",
  retry: "M13 8a5 5 0 1 1-1.5-3.6M13 2v3h-3",
  search: "M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10ZM10.7 10.7 14 14",
  stop: "M4.5 4.5h7v7h-7z",
  warning: "M8 2.5 14.5 13.5h-13zM8 6.5v3.5M8 12h.01",
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      class={`icon icon-${name}`}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width={name === "more" ? 2 : 1.3}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
