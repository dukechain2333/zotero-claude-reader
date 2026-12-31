// Changes the user's libraries. Every function here only plans a change and
// says what it would do. Whoever has the user's permission applies it. All of
// a change is one step in Zotero's undo history.

import { saveOptions } from "../notes/library.ts";
import { plural } from "../../shared/format.ts";
import { collectionPath, collectionsOf, findCollection, findItem, findItems, relatedItems, titleOf } from "./read.ts";

export interface Change {
  /** For example "Move 3 items to the trash". */
  title: string;
  /** One line for each thing that is different afterwards. */
  details: string[];
  /** Nothing that is there now is changed or lost. */
  isAdditive: boolean;
  /** How often the user has to choose Undo to take it back. None if Zotero cannot do that. */
  undoSteps?: number;
  apply(): Promise<void>;
}

const quote = (text: string) => `“${text.length > 90 ? `${text.slice(0, 89)}…` : text}”`;
/** Tells items with the same title apart. */
const titleAndSource = (item: any): string =>
  [titleOf(item), ...(item.isRegularItem() ? [item.firstCreator, item.getField("year")] : [])]
    .filter(Boolean)
    .join(" · ");
/** “Attention Is All You Need”, or "3 items". */
const nameItems = (items: any[]) => (items.length === 1 ? quote(titleOf(items[0])) : plural(items.length, "item"));

function requireEditable(libraryID: number): void {
  const library = Zotero.Libraries.get(libraryID);
  if (!library.editable) throw new Error(`The user cannot change the library “${library.name}”.`);
}

/** Changes objects and saves them as one step. If something goes wrong, all of them stay as they are. */
async function commit(objects: any[], action: string, make: () => void): Promise<void> {
  try {
    await Zotero.DB.executeTransaction(async () => {
      make();
      for (const object of objects) await object.save(saveOptions());
      Zotero.UndoHistory.stageAction(`undo-action-${action}`, { count: objects.length });
    });
  } catch (error) {
    for (const object of objects) await object.reload(null, true);
    throw error;
  }
}

/** Plans to give a note another text. */
export const replaceNote = (note: any, html: string): Change => ({
  title: `Replace the text of the note ${quote(titleOf(note))}`,
  details: [],
  isAdditive: false,
  undoSteps: 1,
  apply: () => commit([note], "edit-note", () => note.setNote(html)),
});

export interface ItemChange {
  items: string[];
  fields?: Record<string, string | number | null>;
  creators?: { name?: string; first_name?: string; last_name?: string; type?: string }[];
  type?: string;
  add_tags?: string[];
  remove_tags?: string[];
  add_to?: string[];
  remove_from?: string[];
  relate_to?: string[];
  unrelate_from?: string[];
  parent?: string | null;
}

/** One difference in one item. */
interface Edit {
  text: string;
  isAdditive: boolean;
  /** Changes the item, but does not save it. */
  make(): void;
  /** Another item that this changes too. */
  other?: any;
}

const FIELD_ALIASES: Record<string, string> = {
  abstract: "abstractNote",
  journal: "publicationTitle",
  publication: "publicationTitle",
  year: "date",
  doi: "DOI",
  URL: "url",
  isbn: "ISBN",
  issn: "ISSN",
};

/** The name that a field has in a type of item. The journal of an article is the book of a chapter, for example. */
function fieldFor(typeID: number, name: string): string | null {
  const { ItemFields } = Zotero;
  const id = ItemFields.getID(FIELD_ALIASES[name] ?? name);
  if (!id) return null;
  if (ItemFields.isValidForType(id, typeID)) return ItemFields.getName(id);
  const mapped = ItemFields.getFieldIDFromTypeAndBase(typeID, id);
  return mapped ? ItemFields.getName(mapped) : null;
}

/** The names that the user knows from Zotero's own windows. */
const labelOf = (field: string): string => Zotero.ItemFields.getLocalizedString(field);
const labelOfType = (typeID: number): string => Zotero.ItemTypes.getLocalizedString(typeID);

function requireField(typeID: number, name: string): string {
  const field = fieldFor(typeID, name);
  if (field) return field;
  const { ItemFields, ItemTypes } = Zotero;
  const names = ItemFields.getItemTypeFields(typeID).map((id: number) => ItemFields.getName(id));
  throw new Error(
    `An item of the type ${ItemTypes.getName(typeID)} has no field “${name}”. It has: ${names.join(", ")}.`,
  );
}

function readType(name: string): number {
  const id = Zotero.ItemTypes.getID(name);
  if (!id) {
    const names = Zotero.ItemTypes.getTypes().map((type: any) => type.name);
    throw new Error(`There is no item type “${name}”. There are: ${names.join(", ")}.`);
  }
  return id;
}

function readCreator(input: NonNullable<ItemChange["creators"]>[number] | string, typeID: number): any {
  const {
    name,
    first_name: firstName,
    last_name: lastName,
    type = "author",
  } = typeof input === "string" ? { name: input } : input;
  const creatorTypeID = Zotero.CreatorTypes.getID(type);
  if (!creatorTypeID || !Zotero.CreatorTypes.isValidForItemType(creatorTypeID, typeID)) {
    throw new Error(`This type of item has no creators of the type “${type}”.`);
  }
  if (lastName) return { firstName: firstName ?? "", lastName, creatorTypeID, fieldMode: firstName ? 0 : 1 };
  if (!name) throw new Error("Every creator needs a name.");
  const parts = Zotero.Utilities.cleanAuthor(name, type, name.includes(","));
  return parts.firstName
    ? { firstName: parts.firstName, lastName: parts.lastName, creatorTypeID, fieldMode: 0 }
    : { firstName: "", lastName: name, creatorTypeID, fieldMode: 1 };
}

const nameOf = ({ firstName, lastName }: any) => [firstName, lastName].filter(Boolean).join(" ");
const list = (value: string[] | undefined): string[] => (Array.isArray(value) ? value : value ? [value] : []);

/** What a change does to one item. */
async function editsFor(item: any, change: ItemChange, mayOpen: (address: string) => boolean): Promise<Edit[]> {
  const edits: Edit[] = [];
  const { libraryID } = item;
  let typeID: number = item.itemTypeID;

  if (change.type) {
    const target = readType(change.type);
    if (target !== typeID) {
      const lost = (item.getUsedFields(true) as string[]).filter((name) => {
        const base = Zotero.ItemFields.getBaseIDFromTypeAndField(typeID, name);
        return !fieldFor(target, base ? Zotero.ItemFields.getName(base) : name);
      });
      edits.push({
        text:
          `${labelOf("itemType")}: ${labelOfType(typeID)} → ${labelOfType(target)}` +
          (lost.length ? `, which has no ${lost.map(labelOf).join(", ")}` : ""),
        isAdditive: false,
        make: () => void item.setType(target),
      });
      typeID = target;
    }
  }
  for (const [name, value] of Object.entries(change.fields ?? {})) {
    const field = requireField(typeID, name);
    const before: string = item.getField(field);
    const after = String(value ?? "").trim();
    if (before === after) continue;
    // Zotero opens this address when it looks for the PDF, so the user has to see all of it.
    const isAddressNew = field === "url" && after !== "" && !mayOpen(after);
    const shown = isAddressNew ? after : after ? quote(after) : "(empty)";
    edits.push({
      text: `${labelOf(field)}: ${before ? `${quote(before)} → ` : ""}${shown}`,
      isAdditive: !before && !isAddressNew,
      make: () => void item.setField(field, after),
    });
  }
  if (change.creators) {
    const creators = change.creators.map((creator) => readCreator(creator, typeID));
    const before = item.getCreators().map(nameOf).join(", ");
    edits.push({
      text: `Creators: ${before ? `${quote(before)} → ` : ""}${quote(creators.map(nameOf).join(", "))}`,
      isAdditive: !before,
      make: () => void item.setCreators(creators),
    });
  }
  for (const tag of list(change.add_tags)) {
    if (!item.hasTag(tag))
      edits.push({ text: `add the tag ${quote(tag)}`, isAdditive: true, make: () => void item.addTag(tag) });
  }
  for (const tag of list(change.remove_tags)) {
    if (item.hasTag(tag))
      edits.push({ text: `remove the tag ${quote(tag)}`, isAdditive: false, make: () => void item.removeTag(tag) });
  }
  for (const ref of list(change.add_to)) {
    const collection = await findCollection(ref, libraryID);
    if (collection.libraryID !== libraryID)
      throw new Error("A collection can only have items from its own library. Use copy_items.");
    if (!item.isTopLevelItem())
      throw new Error(`${quote(titleOf(item))} belongs to another item, so it cannot be in a collection.`);
    if (item.inCollection(collection.id)) continue;
    edits.push({
      text: `add to ${quote(collectionPath(collection))}`,
      isAdditive: true,
      make: () => item.addToCollection(collection.id),
    });
  }
  for (const ref of list(change.remove_from)) {
    const collection = await findCollection(ref, libraryID);
    if (!item.inCollection(collection.id)) continue;
    edits.push({
      text: `remove from ${quote(collectionPath(collection))}`,
      isAdditive: false,
      make: () => item.removeFromCollection(collection.id),
    });
  }
  for (const ref of list(change.relate_to)) {
    const other = await findItem(ref);
    if (other === item || relatedItems(item).includes(other)) continue;
    if (other.libraryID !== libraryID) throw new Error("Only items in the same library can be related.");
    edits.push({
      text: `relate to ${quote(titleOf(other))}`,
      isAdditive: true,
      make: () => {
        item.addRelatedItem(other);
        other.addRelatedItem(item);
      },
      other,
    });
  }
  for (const ref of list(change.unrelate_from)) {
    const other = await findItem(ref);
    if (!relatedItems(item).includes(other)) continue;
    edits.push({
      text: `no longer related to ${quote(titleOf(other))}`,
      isAdditive: false,
      make: () => {
        item.removeRelatedItem(other);
        other.removeRelatedItem(item);
      },
      other,
    });
  }
  if (change.parent !== undefined) edits.push(...(await editParent(item, change.parent)));
  return edits;
}

async function editParent(item: any, ref: string | null): Promise<Edit[]> {
  if (item.isRegularItem()) throw new Error("Only notes and files can belong to another item.");
  const parent = ref ? await findItem(ref) : null;
  if (parent && (!parent.isRegularItem() || parent.libraryID !== item.libraryID)) {
    throw new Error("Notes and files can only belong to a document in the same library.");
  }
  if ((item.parentItem || null) === parent) return [];
  const make = () => {
    // Something that belongs to an item cannot be in a collection itself.
    if (parent) item.setCollections([]);
    item.parentID = parent ? parent.id : false;
  };
  return [
    { text: parent ? `move under ${quote(titleOf(parent))}` : "make it an item of its own", isAdditive: false, make },
  ];
}

/** Null if everything is already the way it should be. `mayOpen` is explained in ToolContext. */
export async function planItemChanges(
  changes: ItemChange[],
  mayOpen: (address: string) => boolean,
): Promise<Change | null> {
  const planned = new Map<any, Edit[]>();
  for (const change of changes) {
    for (const item of await findItems(change.items)) {
      requireEditable(item.libraryID);
      const edits = await editsFor(item, change, mayOpen);
      if (edits.length) planned.set(item, [...(planned.get(item) ?? []), ...edits]);
    }
  }
  if (!planned.size) return null;
  const items = [...planned.keys()];
  const edits = [...planned.values()].flat();
  return {
    title: `Change ${nameItems(items)}`,
    details:
      items.length === 1
        ? edits.map(({ text }) => text)
        : items.map(
            (item) =>
              `${quote(titleOf(item))}: ${planned
                .get(item)!
                .map(({ text }) => text)
                .join("; ")}`,
          ),
    isAdditive: edits.every(({ isAdditive }) => isAdditive),
    undoSteps: 1,
    apply: () => {
      const changed = new Set([...items, ...edits.flatMap(({ other }) => other ?? [])]);
      return commit([...changed], "edit-metadata", () => {
        for (const { make } of edits) make();
      });
    },
  };
}

export async function planTrash(refs: unknown, isRestored: boolean): Promise<Change> {
  const items = await findItems(refs);
  for (const { libraryID } of items) requireEditable(libraryID);
  return {
    title: isRestored ? `Take ${nameItems(items)} out of the trash` : `Move ${nameItems(items)} to the trash`,
    details: items.length === 1 ? [] : items.map(titleAndSource),
    isAdditive: isRestored,
    undoSteps: 1,
    apply: () =>
      isRestored
        ? commit(items, "restore-items", () => {
            for (const item of items) item.deleted = false;
          })
        : Zotero.Items.trashTx(items.map(({ id }) => id)),
  };
}

export interface MergeSet {
  keep: string;
  merge: string[];
}

export async function planMerge(sets: MergeSet[]): Promise<Change> {
  const planned = await Promise.all(
    sets.map(async ({ keep, merge }) => {
      const item = await findItem(keep);
      const others = (await findItems(merge)).filter((other) => other !== item);
      requireEditable(item.libraryID);
      if (!others.length) throw new Error(`Say which items go into ${keep}.`);
      for (const other of [item, ...others]) {
        if (!other.isRegularItem()) throw new Error("Only documents can be merged, not notes or files.");
        if (other.libraryID !== item.libraryID) throw new Error("Only items in the same library can be merged.");
        if (other.itemTypeID !== item.itemTypeID) {
          throw new Error(
            `${quote(titleOf(other))} is a ${other.itemType}, and the item to keep is a ${item.itemType}. ` +
              "Give them the same type with update_items first.",
          );
        }
      }
      return { item, others };
    }),
  );
  const count = planned.reduce((sum, { others }) => sum + others.length + 1, 0);
  return {
    title: planned.length === 1 ? `Merge ${count} items into one` : `Merge ${planned.length} sets of duplicates`,
    details: planned.map(
      ({ item, others }) => `Keep ${quote(titleOf(item))}, and move ${plural(others.length, "duplicate")} to the trash`,
    ),
    isAdditive: false,
    undoSteps: planned.length,
    apply: async () => {
      const { mergeItems } = ChromeUtils.importESModule("chrome://zotero/content/mergeItems.mjs");
      for (const { item, others } of planned) await mergeItems(item, others);
    },
  };
}

export interface CollectionChanges {
  rename?: { collection: string; name: string }[];
  move?: { collection: string; parent: string | null }[];
  trash?: string[];
  restore?: string[];
}

/** Everything but new collections, see createCollections. */
export async function planCollectionChanges(changes: CollectionChanges, libraryID: number): Promise<Change | null> {
  const details: string[] = [];
  const makes: (() => void)[] = [];
  const changed = new Set<any>();
  const trashed: any[] = [];
  const find = async (ref: string) => {
    const collection = await findCollection(ref, libraryID);
    requireEditable(collection.libraryID);
    changed.add(collection);
    return collection;
  };
  for (const { collection: ref, name } of changes.rename ?? []) {
    const collection = await find(ref);
    details.push(`Rename ${quote(collectionPath(collection))} to ${quote(name)}`);
    makes.push(() => void (collection.name = name));
  }
  for (const { collection: ref, parent: parentRef } of changes.move ?? []) {
    const collection = await find(ref);
    const parent = parentRef ? await findCollection(parentRef, collection.libraryID) : null;
    if (parent && (parent === collection || collection.hasDescendent("collection", parent.id))) {
      throw new Error(`${quote(collection.name)} cannot be moved into itself.`);
    }
    details.push(
      `Move ${quote(collectionPath(collection))} ${parent ? `into ${quote(collectionPath(parent))}` : "to the top level"}`,
    );
    makes.push(() => void (collection.parentID = parent ? parent.id : false));
  }
  for (const ref of changes.trash ?? []) {
    const collection = await find(ref);
    details.push(
      `Move the collection ${quote(collectionPath(collection))} to the trash. Its items stay in the library`,
    );
    makes.push(() => void (collection.deleted = true));
    trashed.push(collection);
  }
  for (const ref of changes.restore ?? []) {
    const collection = await find(ref);
    details.push(`Take the collection ${quote(collectionPath(collection))} out of the trash`);
    makes.push(() => void (collection.deleted = false));
  }
  if (!details.length) return null;
  const action = trashed.length ? "trash-collection" : changes.move?.length ? "move-collection" : "rename-collection";
  return {
    ...summarize(details, "collection"),
    isAdditive: !changes.rename?.length && !changes.move?.length && !trashed.length,
    undoSteps: 1,
    apply: () =>
      commit([...changed], action, () => {
        for (const make of makes) make();
      }),
  };
}

/** One difference is the title itself. Several of them are listed below a title. */
const summarize = (details: string[], kind: string) =>
  details.length === 1
    ? { title: details[0]!, details: [] }
    : { title: `Change ${plural(details.length, kind)}`, details };

/** Creates collections in the order given, so that one can be in another. Returns them. */
export async function createCollections(
  wanted: { name: string; parent?: string }[],
  libraryID: number,
): Promise<any[]> {
  requireEditable(libraryID);
  const created: any[] = [];
  for (const { name, parent } of wanted) {
    const parentCollection = parent ? await findCollection(parent, libraryID) : null;
    const existing = collectionsOf(libraryID).find(
      (collection) => collection.name === name && (collection.parentID || null) === (parentCollection?.id ?? null),
    );
    const collection = existing ?? new Zotero.Collection({ libraryID, name });
    if (!existing) {
      if (parentCollection) collection.parentID = parentCollection.id;
      await collection.saveTx(saveOptions());
    }
    created.push(collection);
  }
  return created;
}

export interface TagChanges {
  rename?: { from: string; to: string }[];
  remove?: string[];
  color?: { tag: string; color: string | null }[];
}

export async function planTagChanges(changes: TagChanges, libraryID: number): Promise<Change | null> {
  requireEditable(libraryID);
  const details: string[] = [];
  const steps: (() => Promise<void>)[] = [];
  // Zotero does not keep a history of the colors.
  let undoSteps = 0;
  const itemsWith = async (tag: string): Promise<any[]> => {
    const tagID = Zotero.Tags.getID(tag);
    const ids: number[] = tagID ? await Zotero.Tags.getTagItems(libraryID, tagID) : [];
    if (!ids.length) throw new Error(`No item in this library has the tag “${tag}”. Upper and lower case matter.`);
    return Zotero.Items.getAsync(ids);
  };
  for (const { from, to } of changes.rename ?? []) {
    const name = String(to ?? "").trim();
    if (!name || from === name) continue;
    const items = await itemsWith(from);
    const isMerge =
      Boolean(Zotero.Tags.getID(name)) &&
      (await Zotero.Tags.getTagItems(libraryID, Zotero.Tags.getID(name))).length > 0;
    const [verb, preposition] = isMerge ? ["Merge", "into"] : ["Rename", "to"];
    details.push(`${verb} the tag ${quote(from)} ${preposition} ${quote(name)} on ${plural(items.length, "item")}`);
    undoSteps++;
    steps.push(async () => {
      await commit(items, "change-tag", () => {
        for (const item of items) item.replaceTag(from, name);
      });
      const color = Zotero.Tags.getColor(libraryID, from);
      if (!color) return;
      await Zotero.Tags.setColor(libraryID, from, false);
      if (!Zotero.Tags.getColor(libraryID, name))
        await Zotero.Tags.setColor(libraryID, name, color.color, color.position);
    });
  }
  for (const tag of changes.remove ?? []) {
    const items = await itemsWith(tag);
    details.push(`Remove the tag ${quote(tag)} from ${plural(items.length, "item")}`);
    undoSteps++;
    steps.push(() =>
      commit(items, "remove-tag", () => {
        for (const item of items) item.removeTag(tag);
      }),
    );
  }
  for (const { tag, color } of changes.color ?? []) {
    if (color && !/^#[0-9a-f]{6}$/i.test(color)) throw new Error("A color looks like #FF6666.");
    const taken = Zotero.Tags.getColors(libraryID).size;
    if (color && !Zotero.Tags.getColor(libraryID, tag) && taken >= Zotero.Tags.MAX_COLORED_TAGS) {
      throw new Error(`Only ${Zotero.Tags.MAX_COLORED_TAGS} tags of a library can have a color.`);
    }
    details.push(color ? `Give the tag ${quote(tag)} the color ${color}` : `Take the color off the tag ${quote(tag)}`);
    steps.push(() =>
      Zotero.Tags.setColor(
        libraryID,
        tag,
        color ? color.toUpperCase() : false,
        Zotero.Tags.getColor(libraryID, tag)?.position,
      ),
    );
  }
  if (!details.length) return null;
  return {
    ...summarize(details, "tag"),
    isAdditive:
      !undoSteps && (changes.color ?? []).every(({ tag, color }) => color && !Zotero.Tags.getColor(libraryID, tag)),
    undoSteps,
    apply: async () => {
      for (const step of steps) await step();
    },
  };
}
