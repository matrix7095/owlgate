/**
 * The only looks a framed area of the panel may have. Views spread one of these on a `Box` and write no
 * `radius`, `background` or `border` of their own, so cards, drawers and hints cannot drift apart.
 */
const AREA = { direction: "column", gap: "xs", padding: "sm", radius: "md" } as const;
/** A group of settings, a drawer or a docked bar: the page's own surface with a frame. */
export const CARD = { ...AREA, background: "card", border: true } as const;
/** A card whose only content is a `Collapsible`. The title row has room of its own above and below, so the card adds less. */
export const CARD_FOLD = { ...CARD, paddingY: "xs" } as const;
/** Content that belongs to the row above it: an option, a detail, a question or a hint. No frame. */
export const INSET = { ...AREA, background: "muted" } as const;
/** An inset whose content is a list. The rows bring their own room at the sides, so a title in it takes `paddingX="sm"`. */
export const LIST_INSET = { direction: "column", gap: "xs", paddingY: "sm", radius: "md", background: "muted" } as const;
/** The one row that is running now. The frame sets it apart from an opened row. */
export const LIVE = { direction: "column", gap: "xs", paddingY: "xs", radius: "md", background: "muted", border: true } as const;
/** A one-line receipt. */
export const STRIP = { paddingX: "sm", paddingY: "xs", radius: "md", background: "muted" } as const;
/** The frame of the row whose editor is open below it. */
export const EDITING = { border: "accent", radius: "md" } as const;
/** The arrow of a row that opens in place. It is Orca's own, like the arrow of a `Collapsible`. */
export const disclosure = (isOpen: boolean): "expand" | "next" => (isOpen ? "expand" : "next");
