// The tools with which Claude searches and manages the user's library.

import { plural } from "../../shared/format.ts";
import type { Tool } from "../claude/mcp-protocol.ts";
import {
  count,
  flag,
  inputOf,
  listOf,
  MAX_RESULT,
  oneOf,
  requireText,
  text,
  texts,
  type ToolContext,
} from "../conversations/tools.ts";
import { mainWindow } from "../env.ts";
import { libraryLinks, saveOptions } from "../notes/library.ts";
import { loadDocument } from "../reader/document.ts";
import { saveTextFile } from "../ui/dialogs.ts";
import {
  type Change,
  type CollectionChanges,
  createCollections,
  type ItemChange,
  type MergeSet,
  planCollectionChanges,
  planItemChanges,
  planMerge,
  planTagChanges,
  planTrash,
  type TagChanges,
} from "./changes.ts";
import { exportItems, FORMATS } from "./export.ts";
import { describeFacts, GAPS, ORDERS } from "./facts.ts";
import { copiedParts, copyItems, identifyFiles, planFileNames } from "./files.ts";
import { describePages, findPassages, parsePages } from "./passages.ts";
import {
  collectionPath,
  describeItem,
  describeLibrary,
  describeTags,
  factsOf,
  findCollection,
  findDuplicates,
  findItem,
  findItems,
  findLibrary,
  refOf,
  searchLibrary,
  titleOf,
} from "./read.ts";
import { showCollection, showItems } from "./view.ts";

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 200;
const MAX_DUPLICATES = 60;
const MAX_CHECKED = 40;

const LIBRARY = text("Name of the library. Leave it out for the one that the user is looking at.");
const ITEMS = texts("Keys of the items.");
const COLLECTION = "Key, name or path such as “Physics/Optics”.";

/** What Claude can tell the user about taking a change back. */
const undoAdvice = ({ undoSteps }: Change): string =>
  undoSteps
    ? ` The user can take it back with Undo in Zotero's Edit menu${undoSteps > 1 ? `, ${undoSteps} times` : ""}.`
    : "";

export function libraryTools(context: ToolContext) {
  const { place, applyChange, report, mayOpen } = context;
  const openLibrary = (name: unknown) => findLibrary(name, place.libraryID);

  /** Makes a change with the user's permission, and tells Claude what the items are like now. */
  const change = async (planned: Change | null, useId: string, items: () => any[] = () => []) => {
    if (!planned) return { text: "Everything is like this already, so nothing was changed." };
    report(useId, { detail: planned.title });
    await applyChange(planned);
    const after = items()
      .slice(0, MAX_CHECKED)
      .map((item) => describeFacts(factsOf(item)));
    return { text: [`Done: ${planned.title}.${undoAdvice(planned)}`, ...after].join("\n") };
  };

  const search: Tool = {
    name: "search_library",
    description:
      "Finds items in the user's Zotero library. All conditions have to be met, and without any you get the newest " +
      "items. Each result starts with its key in brackets, which the other tools take.",
    isReadOnly: true,
    inputSchema: inputOf({
      query: text("Words that all have to be in the item. Use few, and try synonyms if you find nothing."),
      scope: oneOf(
        ["fields", "everything"],
        "Where to look for the words: in the details, tags and notes (default), or also in annotations and the text of " +
          "files.",
      ),
      title: text("Part of the title."),
      author: text("Part of the name of an author or editor."),
      publication: text("Part of the name of the journal, conference or book."),
      year_from: count("First year."),
      year_to: count("Last year."),
      type: text(
        "Zotero's name of the type, such as journalArticle, conferencePaper, preprint, book, thesis, webpage, note or " +
          "attachment.",
      ),
      tags: texts("Tags that the item has to have, spelled exactly."),
      without_tags: texts("Tags that it must not have."),
      collection: text(`${COLLECTION} Collections in it count too.`),
      missing: { type: "array", items: { enum: Object.keys(GAPS) }, description: "What the item has to lack." },
      added_after: text("Date such as 2026-01-31."),
      modified_after: text("Date such as 2026-01-31."),
      saved_search: text("Name of one of the user's saved searches."),
      in_trash: flag("Look in the trash instead."),
      library: LIBRARY,
      sort: oneOf(Object.keys(ORDERS), "Default: best match first if there is a query, otherwise the newest first."),
      limit: count(`Number of results. Default ${DEFAULT_LIMIT}, at most ${MAX_LIMIT}.`),
      offset: count("Results to skip, to see the next ones."),
    }),
    maxResultLength: MAX_RESULT,
    run: async (input, useId) => {
      const { query, title, author, tags = [], saved_search: savedSearch, collection: ref } = input;
      const library = await openLibrary(input.library);
      const collection = ref && (await findCollection(ref, library.libraryID));
      const conditions = [query, title, author, ...tags, savedSearch, collection?.name];
      report(useId, { detail: conditions.filter(Boolean).join(", ") });
      const limit = Math.min(MAX_LIMIT, input.limit ?? DEFAULT_LIMIT);
      const { items, total, isPartial } = await searchLibrary(library, { ...input, limit });
      if (!total) return { text: "No item meets all of these conditions." };
      const first = (input.offset ?? 0) + 1;
      const part = items.length < total ? `, of which these are ${first} to ${first + items.length - 1}` : "";
      const heading = isPartial
        ? `No item has all of these words. ${plural(total, "item")} with some of them, best first:`
        : `${plural(total, "item")}${part}:`;
      return { text: [heading, ...items.map((item) => describeFacts(factsOf(item)))].join("\n") };
    },
  };

  const getItems: Tool = {
    name: "get_items",
    description:
      "Returns all details of items: fields with their Zotero names, creators, tags, collections, files, notes and " +
      "related items.",
    isReadOnly: true,
    inputSchema: inputOf({ items: ITEMS }, ["items"]),
    maxResultLength: MAX_RESULT,
    run: async ({ items: refs }, useId) => {
      const items = await findItems(refs);
      report(useId, { detail: items.length === 1 ? titleOf(items[0]) : plural(items.length, "item") });
      return { text: (await Promise.all(items.map(describeItem))).join("\n\n") };
    },
  };

  const readPaper: Tool = {
    name: "read_paper",
    description:
      "Returns the text of the file of an item, with [[page N]] where each page starts. Use `find` or `pages` when you " +
      "need only a part, because a whole paper is long.",
    isReadOnly: true,
    inputSchema: inputOf(
      {
        item: text("Key of the item, or of one of its files."),
        pages: text("Such as “1-3, 8”. Page numbers count from the start of the file."),
        find: text("Returns only the passages with these words."),
      },
      ["item"],
    ),
    maxResultLength: MAX_RESULT,
    run: async ({ item: ref, pages, find }, useId) => {
      const item = await findItem(ref);
      report(useId, { detail: titleOf(item) });
      const file = item.isAttachment() ? item : await item.getBestAttachment();
      if (!file) throw new Error("This item has no file. get_pdfs can look for one.");
      if (!(await file.getFilePathAsync())) await Zotero.Sync.Runner.downloadFile(file);
      const document = await loadDocument(file);
      if (!document.file) throw new Error("This file has no text, or it cannot be read.");
      const link = libraryLinks(file.libraryID).pageLink(file.key, 3);
      const details = `${document.details}\n\nTo link a page of this file, write [p. 3](${link}).`;
      if (find) return { text: `${details}\n\n${findPassages(document, String(find), MAX_RESULT / 4)}` };
      return {
        text: `${details}\n\n${describePages(document, pages ? parsePages(String(pages)) : null, MAX_RESULT - 5000)}`,
      };
    },
  };

  const updateItems: Tool = {
    name: "update_items",
    description:
      "Changes items: their fields, creators, type, tags, collections and relations. Put everything that belongs " +
      "together in one call, because the user is asked once for each call. Only change what the user wants changed, and " +
      "take new values from a reliable source such as search_papers or the paper itself.",
    inputSchema: inputOf(
      {
        changes: listOf(
          {
            items: texts("Keys of the items that all get the same change."),
            fields: {
              type: "object",
              description:
                'Zotero\'s field names with their new values, for example {"date": "2017"}. An empty value clears a field.',
            },
            creators: listOf(
              {
                first_name: text("Given names."),
                last_name: text("Family name, or the name of an organization."),
                type: text("Default: author."),
              },
              ["last_name"],
              "The new list of all creators.",
            ),
            type: text("New type, such as journalArticle."),
            add_tags: texts("Tags to add. Prefer tags that the user already has."),
            remove_tags: texts("Tags to remove."),
            add_to: texts(`Collections to add the items to. ${COLLECTION}`),
            remove_from: texts("Collections to remove the items from. They stay in the library."),
            relate_to: texts("Keys of items to connect as related."),
            unrelate_from: texts("Keys of items to disconnect."),
            parent: {
              type: ["string", "null"],
              description: "For a note or a file: the item to put it under, or null to make it independent.",
            },
          },
          ["items"],
          "The changes.",
        ),
      },
      ["changes"],
    ),
    run: async ({ changes }: { changes: ItemChange[] }, useId) => {
      if (!Array.isArray(changes) || !changes.length) throw new Error('"changes" is missing.');
      const items = await findItems(changes.flatMap((one) => one.items));
      return change(await planItemChanges(changes, mayOpen), useId, () => items);
    },
  };

  const browse: Tool = {
    name: "browse_library",
    description:
      "Shows what is in a library: its collections with their keys, its tags, its saved searches, how much there is " +
      "and what has gaps.",
    isReadOnly: true,
    inputSchema: inputOf({
      library: LIBRARY,
      only_tags: flag("Returns all tags with their counts and colors instead of the overview."),
    }),
    maxResultLength: MAX_RESULT,
    run: async ({ library: name, only_tags: onlyTags }, useId) => {
      const library = await openLibrary(name);
      report(useId, { detail: library.name });
      return { text: onlyTags ? await describeTags(library, true) : await describeLibrary(library) };
    },
  };

  const duplicates: Tool = {
    name: "find_duplicates",
    description:
      "Finds items that seem to be in the library more than once. In each set, the most complete item comes first.",
    isReadOnly: true,
    inputSchema: inputOf({ library: LIBRARY }),
    maxResultLength: MAX_RESULT,
    run: async ({ library: name }) => {
      const sets = await findDuplicates(await openLibrary(name));
      if (!sets.length) return { text: "Zotero finds no duplicates." };
      const shown = sets.slice(0, MAX_DUPLICATES).map((lines, index) => `Set ${index + 1}:\n${lines.join("\n")}`);
      const part = shown.length < sets.length ? `, of which these are the first ${shown.length}` : "";
      return {
        text: [`${plural(sets.length, "set")} of duplicates${part}.`, ...shown].join("\n\n"),
      };
    },
  };

  const exportTool: Tool = {
    name: "export_items",
    description:
      "Returns items as BibTeX, BibLaTeX, RIS or CSL JSON, or as a formatted bibliography. Can also save them to a " +
      "file that the user chooses.",
    isReadOnly: true,
    inputSchema: inputOf(
      {
        items: ITEMS,
        collection: text(`Exports a whole collection instead. ${COLLECTION}`),
        format: oneOf([...FORMATS.keys(), "bibliography"], "The format."),
        style: text(
          "For a bibliography: the name of a citation style that is installed, such as “APA” or “Nature”. Default: APA.",
        ),
        save_as: text("Suggested name if the user wants a file, for example “references.bib”."),
      },
      ["format"],
    ),
    maxResultLength: MAX_RESULT,
    run: async ({ items: refs, collection, format, style, save_as: fileName }, useId) => {
      const items = collection
        ? (await searchLibrary(await openLibrary(""), { collection })).items
        : await findItems(refs);
      report(useId, { detail: `${plural(items.length, "item")}, ${format}` });
      const output = await exportItems(items, format, style);
      if (!fileName) {
        if (output.length > MAX_RESULT)
          throw new Error("This is too much to show here. Save it to a file with save_as.");
        return { text: output };
      }
      const path = await saveTextFile(await mainWindow(), "Save the Export", String(fileName), output);
      return {
        text: path
          ? `The user saved ${plural(items.length, "item")} to ${path}.`
          : "The user did not choose a file, so nothing was saved.",
      };
    },
  };

  const show: Tool = {
    name: "show_in_zotero",
    description:
      "Selects items or a collection in Zotero's window, so that the user sees them there. Only when the user wants " +
      "to see them.",
    inputSchema: inputOf({ items: ITEMS, collection: text(COLLECTION) }),
    run: async ({ items: refs, collection: ref }, useId) => {
      if (ref) {
        const collection = await findCollection(ref, place.libraryID);
        report(useId, { detail: collection.name });
        await showCollection(collection);
        return { text: `The user sees the collection “${collection.name}” now.` };
      }
      const items = await findItems(refs);
      report(useId, { detail: items.length === 1 ? titleOf(items[0]) : plural(items.length, "item") });
      await showItems(items);
      return { text: `The user sees ${plural(items.length, "item")} selected now.` };
    },
  };

  const editCollections: Tool = {
    name: "edit_collections",
    description: "Creates, renames, moves, deletes or restores collections. Use update_items to put items into them.",
    inputSchema: inputOf({
      create: listOf(
        { name: text("The name."), parent: text(`The collection to create it in. ${COLLECTION}`) },
        ["name"],
        "New collections. One can be the parent of the next.",
      ),
      rename: listOf(
        { collection: text(COLLECTION), name: text("The new name.") },
        ["collection", "name"],
        "Collections to rename.",
      ),
      move: listOf(
        {
          collection: text(COLLECTION),
          parent: {
            type: ["string", "null"],
            description: "The collection to move it into, or null for the top level.",
          },
        },
        ["collection", "parent"],
        "Collections to move.",
      ),
      trash: texts("Collections to move to the trash. Their items stay in the library."),
      restore: texts("Keys of collections to take out of the trash."),
      library: LIBRARY,
    }),
    run: async (
      {
        create,
        library: name,
        ...changes
      }: CollectionChanges & { create?: { name: string; parent?: string }[]; library?: string },
      useId,
    ) => {
      const { libraryID } = await openLibrary(name);
      let created: any[] = [];
      let title = "";
      if (create?.length) {
        title =
          create.length === 1 ? `Create the collection “${create[0]!.name}”` : `Create ${create.length} collections`;
        report(useId, { detail: title });
        await applyChange({
          title,
          details: create.map(({ name: child, parent }) => (parent ? `${parent}/${child}` : child)),
          isAdditive: true,
          apply: async () => void (created = await createCollections(create, libraryID)),
        });
      }
      const planned = await planCollectionChanges(changes, libraryID);
      const result = created.map((collection) => `Created: ${collectionPath(collection)} [${refOf(collection)}]`);
      if (planned || !result.length) result.push((await change(planned, useId)).text);
      if (planned && title) report(useId, { detail: `${title}; ${planned.title}` });
      return { text: result.join("\n") };
    },
  };

  const editTags: Tool = {
    name: "edit_tags",
    description:
      "Renames, merges, removes or colors tags in the whole library. Renaming a tag to one that exists merges the two. " +
      "Upper and lower case matter. Use update_items for the tags of single items.",
    inputSchema: inputOf({
      rename: listOf({ from: text("The tag."), to: text("Its new name.") }, ["from", "to"], "Tags to rename or merge."),
      remove: texts("Tags to remove from all items."),
      color: listOf(
        {
          tag: text("The tag."),
          color: { type: ["string", "null"], description: "Such as #FF6666, or null for none." },
        },
        ["tag", "color"],
        "Tags to give a color. At most nine tags of a library can have one.",
      ),
      library: LIBRARY,
    }),
    run: async ({ library: name, ...changes }: TagChanges & { library?: string }, useId) =>
      change(await planTagChanges(changes, (await openLibrary(name)).libraryID), useId),
  };

  const trash: Tool = {
    name: "trash_items",
    description:
      "Moves items, notes or files to Zotero's trash, or takes them out of it. You cannot empty the trash, only the " +
      "user can.",
    inputSchema: inputOf({ items: ITEMS, restore: flag("Takes the items out of the trash.") }, ["items"]),
    run: async ({ items, restore }, useId) => change(await planTrash(items, restore === true), useId),
  };

  const merge: Tool = {
    name: "merge_items",
    description:
      "Merges duplicates. The item that stays gets the notes, files, tags and collections of the others, but keeps its " +
      "own fields, so correct those with update_items if another one has better details. The others go to the trash.",
    inputSchema: inputOf(
      {
        sets: listOf(
          { keep: text("Key of the item that stays."), merge: texts("Keys of its duplicates.") },
          ["keep", "merge"],
          "Sets of duplicates.",
        ),
      },
      ["sets"],
    ),
    run: async ({ sets }: { sets: MergeSet[] }, useId) => {
      const planned = await planMerge(sets);
      const kept = await findItems(sets.map(({ keep }) => keep));
      return change(planned, useId, () => kept);
    },
  };

  const saveSearch: Tool = {
    name: "save_search",
    description:
      "Creates a saved search in Zotero, which always shows the items that meet its conditions at that moment.",
    inputSchema: inputOf(
      {
        name: text("The name."),
        match: oneOf(["all", "any"], "Whether an item has to meet all conditions (default) or any of them."),
        conditions: listOf(
          {
            field: text(
              "Zotero's name of the condition, such as title, creator, tag, date, dateAdded, itemType, collection, " +
                "publicationTitle, note, fulltextContent or numAttachments.",
            ),
            operator: text(
              "Such as contains, doesNotContain, is, isNot, isBefore, isAfter, isInTheLast, isEmpty, isGreaterThan.",
            ),
            value: text(
              "For example “deep learning”, or “30 days” with isInTheLast. A collection is named by its key.",
            ),
          },
          ["field", "operator"],
          "The conditions.",
        ),
        library: LIBRARY,
      },
      ["name", "conditions"],
    ),
    run: async ({ name, match, conditions, library: libraryName }, useId) => {
      const title = requireText(name, "name");
      report(useId, { detail: title });
      const { libraryID } = await openLibrary(libraryName);
      const saved = new Zotero.Search();
      saved.libraryID = libraryID;
      saved.name = title;
      if (match === "any") saved.addCondition("joinMode", "any");
      for (const { field, operator, value } of conditions) saved.addCondition(field, operator, value ?? "");
      const found = await saved.search();
      await applyChange({
        title: `Save the search “${title}”`,
        details: [],
        isAdditive: true,
        apply: () => saved.saveTx(saveOptions()),
      });
      return { text: `Saved. It finds ${plural(found.length, "item")} now.` };
    },
  };

  const renameFiles: Tool = {
    name: "rename_files",
    description: "Renames the files of items after their details, with the pattern from Zotero's settings.",
    inputSchema: inputOf({ items: ITEMS }, ["items"]),
    run: async ({ items }, useId) => change(await planFileNames(await findItems(items)), useId),
  };

  const identify: Tool = {
    name: "identify_files",
    description: "Lets Zotero find out which papers PDFs without a parent item are, and create the items for them.",
    inputSchema: inputOf({ files: texts("Keys of the files.") }, ["files"]),
    run: async ({ files: refs }, useId) => {
      const files = await findItems(refs);
      report(useId, { detail: plural(files.length, "file") });
      let results: string[] = [];
      await applyChange({
        title: `Create items for ${plural(files.length, "file")}`,
        details: files.map(titleOf),
        isAdditive: true,
        apply: async () => void (results = await identifyFiles(files)),
      });
      return { text: results.join("\n") };
    },
  };

  const copy: Tool = {
    name: "copy_items",
    description: "Copies items with their notes and files to another library, such as a group library.",
    inputSchema: inputOf(
      {
        items: ITEMS,
        library: text("Name of the library to copy to."),
        collection: text(`A collection there. ${COLLECTION}`),
      },
      ["items", "library"],
    ),
    run: async ({ items: refs, library: name, collection: ref }, useId) => {
      const items = await findItems(refs);
      const target = await openLibrary(requireText(name, "library"));
      const collection = ref ? await findCollection(ref, target.libraryID) : null;
      const parts = new Intl.ListFormat("en-US").format(copiedParts());
      let copies: any[] = [];
      const planned: Change = {
        title: `Copy ${plural(items.length, "item")} to “${collection ? collectionPath(collection) : target.name}”`,
        details: [
          ...items.map(titleOf),
          ...(parts ? [`Together with their ${parts}`] : []),
          ...(target.isGroup ? [`Everyone in the group “${target.name}” can see them`] : []),
        ],
        isAdditive: !target.isGroup,
        apply: async () => void (copies = await copyItems(items, target, collection)),
      };
      return change(planned, useId, () => copies);
    },
  };

  return {
    /** For questions about a paper, in which other papers come up. */
    basic: [search, getItems, readPaper, updateItems],
    /** For managing the library. */
    complete: [
      browse,
      search,
      getItems,
      readPaper,
      duplicates,
      exportTool,
      show,
      updateItems,
      editCollections,
      editTags,
      trash,
      merge,
      saveSearch,
      renameFiles,
      identify,
      copy,
    ],
  };
}
