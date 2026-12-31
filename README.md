# Zotero Claude Reader

Ask Claude about a passage, a formula or a figure without leaving the paper. Select something in Zotero's reader, ask, and read the answer in a panel next to the document. Next to your library, the same panel finds, sorts and adds papers for you. The answers come from the [Claude Code](https://code.claude.com) that is installed on your computer.

![A paper in Zotero's reader with marks where questions were asked, and Claude's answer in the panel next to it](docs/screenshot.png)

This is an unofficial project. It is not affiliated with Anthropic or Zotero.

## Features

- **Ask about text.** Select it and click **Ask Claude**, or get an explanation with one click.
- **Ask about anything else.** Draw a box around any part of a page. The plugin renders it again at high resolution, so formulas and small print stay readable.
- **Answers for papers.** LaTeX math, tables, and page references that take you to the page.
- **One conversation per place.** Select something new, and your question starts a new conversation about it. Choose a conversation from the list, and the document goes to its place.
- **See where you have asked.** The document shows a mark at each place with a conversation. It looks different from your own highlights, and a click on it opens the question. You can remove a mark with or without its conversation.
- **Conversations that stay.** Each one is kept as a Zotero note under the paper, so Zotero syncs it to your other computers. You can also go on in the Claude app or a terminal.
- **Notes and pictures.** Let Claude bring several conversations together in one note, or ask it for a note or a drawing. They are saved under the paper too.
- **Translate in place.** Select a passage and read the translation right there. It is not kept anywhere.
- **Find other papers.** Ask what to read next, which paper a reference means, or who has built on a result. Claude looks it up and shows you the papers as cards. One click adds a paper to your library, with its PDF.
- **Papers that are not free.** Tell the plugin what your university is. You sign in yourself when its library asks for it, and the plugin gets the PDFs from there.
- **A chat for your whole library.** Claude searches and compares what you have, and sorts, tags, corrects, merges and exports it when you ask for that. Before it changes or removes something, it asks you.
- **Filed where you want.** Conversations start in *No folder* and can be moved to any folder.
- **Two ways to pay.** Your Claude subscription, the monthly API credit of a Max plan, or one after the other.

You can ask about PDFs, EPUBs and web page snapshots, in tabs and in separate reader windows.

## Requirements

- Zotero 10.0
- A current version of [Claude Code](https://code.claude.com), signed in with `claude auth login`. If you only want to pay with an API key, you do not need to sign in.

It was developed and tested on macOS with Zotero 10.0.12 and Claude Code 2.1.358. The code covers Windows and Linux, but nobody has tried it there yet. The way through a university's library was tested with a simulated library, not with a real one. If yours does not work, please [open an issue](https://github.com/dukechain2333/zotero-claude-reader/issues).

## Install

1. Download the `.xpi` file of the [latest release](https://github.com/dukechain2333/zotero-claude-reader/releases/latest). In Firefox, right-click it and choose **Save Link As…**, or Firefox tries to install it itself.
2. In Zotero, open **Tools → Plugins**, click the gear, and choose **Install Plugin From File…**
3. Select the file.

Once a day, Zotero looks for a new version on GitHub and installs it by itself. An update waits while Claude is working or while you have a question that you have not sent. To turn this off, open the plugin in **Tools → Plugins** and set **Allow automatic updates** to **Off**.

The settings are in Zotero's settings window, under **Claude Reader**. The first line there says whether the plugin found Claude Code and which plan it is signed in with.

## Use

The Claude button at the right end of the tab bar opens and closes the chat, next to a document or next to your library. It has a panel of its own, so Zotero's pane with the info, abstract and tags stays as it is.

### Reading

| To ask about | Do this |
| --- | --- |
| A sentence or a passage | Select it and click **Ask Claude** or **Explain** |
| A figure, formula or table | Click the dashed frame in the toolbar or in the chat, then draw a box. It can span two pages. Esc cancels. |
| A whole page | Click the page button in the chat, or right-click the page |
| A highlight, note, image or drawing | Right-click the annotation and choose **Ask Claude** |
| Another image | Paste it into the question field |
| The paper in general | Just type a question |

A question about a new selection starts a new conversation. You can collect several selections before you ask, and they all go into the same question. To use the conversation that was open before, click **Ask in “…” instead**. Without a selection, you go on in the open conversation, or click **+** for a new one. Enter sends the question and Shift+Enter starts a new line.

The title at the top of the chat opens the list of conversations about the paper. Choose one, and the document goes to the place that it is about. A conversation about several places has an entry for each of them. You can also click a selection in the chat to go back to its place.

To translate something, select it and click **Translate**. The translation appears below the button and is gone when you close it. It goes into the first language of Zotero or your system that is not English, or into another one that you enter in the settings.

Below the question field you can choose the model and effort for each conversation. The menu shows the exact version of each model, such as *Opus 5.6*, and which one *Default* stands for. The plugin gets them from Claude Code, so they stay correct when Claude Code updates itself.

In the settings you can choose the defaults, which can also be older versions. You can add your own instructions, change the one-click questions, and let Claude search the web.

With the first question of each conversation, the plugin sends the text of the whole paper. Long documents (over about 35,000 tokens) are sent as the pages around your selection, and Claude can search the rest in a text file. The settings let you send less.

### Other papers

When a paper leads you to another one, ask for it: "Which paper is reference 12?", "Who has improved on this since?" or "What should I read first to understand section 3?" Claude looks in Crossref, arXiv, Europe PMC, OpenAlex, Semantic Scholar and OpenCitations, and shows you what fits as cards:

- **Add** puts the paper into the collection of the paper that you are reading, or into the one that is open in your library. It gets all its details, and the PDF if there is a way to it.
- **Open PDF** and **Show in library** are there for papers that you have.
- The title leads to the paper's web page.

You can also have Claude add papers without the cards, for example "Add the two papers that introduced this to a new collection". It understands titles, DOIs, arXiv and PubMed IDs, ISBNs, web addresses and BibTeX. A paper that you have already is not added again.

All of this works without an account. OpenAlex and Semantic Scholar answer more questions a day if you enter a key from them in the settings. Both are free.

### Papers that are not free

Many papers can only be read by members of a university that pays for them. In the settings, under **Other Papers**, choose how you get to them:

- **Through my university's library**, if it has a proxy, a link service or a WebVPN, such as EZproxy, OpenAthens or LibKey. Enter the name of your university or the address of its library, and click **Set Up**. If that finds nothing, open any article through your library in your browser, and paste its address.
- **On the websites of the publishers**, if you choose your institution and sign in there, for example with Shibboleth or CARSI. This is also right if your computer is in your university's network.

From then on, the plugin looks there when a paper has no free PDF. If the website wants to know who you are, the chat says so. Click **Sign in…**, and do in the window what you would do in your browser. It closes when the article appears, and the PDF goes to your library. Zotero keeps the sign-in like a browser does, so you only repeat it when the library asks again.

If the plugin does not find the PDF, the card says why. **Find it myself…** opens the article in such a window, and the PDF that you open there is added to Zotero.

The plugin only opens the papers that you ask for, one after the other and with pauses, and at most 20 pages per answer. Publishers block whole universities when somebody downloads a lot, so do not use it to collect papers in bulk. It does not get around CAPTCHAs and similar checks, but shows them to you.

### Your library

![Zotero's library, and Claude's answer in the panel next to it with three papers as cards](docs/library.png)

Next to the list of your items, the chat is about everything that you have. Some things to ask for:

| | |
| --- | --- |
| Find | "Which of my papers use contrastive learning, and what for?" |
| Compare | "How do the results of these differ?" |
| Tidy up | "Merge the duplicates", "Put the papers that are in no collection where they belong" |
| Correct | "Add the missing DOIs and journals in this collection" |
| Extend | "Which important papers on this topic do I not have?" |
| Use | "Export this collection as BibTeX", "Write a note that sums these up" |

Claude knows which collection is open. The items that you have selected go along with your question, and you see them above the text field, where you can take them out. You can also right-click items or a collection and choose **Ask Claude…**.

Claude can look up all your items with their text, notes and highlights, in every library that you have. When you ask for it, Claude can also

- change the details, tags, collections and relations of items
- create, move, rename and delete collections, rename, merge and remove tags, and save searches
- merge duplicates, rename files, find out which papers loose PDFs belong to, and copy items to other libraries
- move items to the trash and back. Only you can empty the trash.

Before Claude changes or removes something, a card shows you exactly what would happen, and nothing happens until you click **Allow**. Claude does not ask before it adds something, unless it goes to a group library, where others see it. In the settings, you can choose to be asked every time or never.

**Edit → Undo** takes back nearly everything that Claude changes. When it cannot, for example after renaming files, the card says so before you decide.

### Marks

Places you have asked about get a mark in the color of the Claude button: a highlight with a dashed line, and a speech bubble next to it. Click the bubble to open the question. In the **⋯** menu you can change the marks to boxes, or turn them off. They are not Zotero annotations, so they do not show up in your annotation list, in exports, or in Zotero on a phone.

To remove a mark, right-click it and choose **Remove Claude Mark…**, or point at the question in the chat and click the × on its selection. Then choose what happens to the conversation:

- **Remove Mark Only** keeps it. You can still go to the place from the list.
- **Delete Conversation Too** moves the conversation and its note to Zotero's trash. If the conversation is also about other places, the plugin only deletes the questions that you asked at this one. You cannot get those back, but Claude still remembers them if you go on with the conversation.

### Notes and pictures

- **Save as note**, the button with a sheet of paper at the top of the chat, turns the conversations you choose into one note about the paper. Claude orders it by topic and leaves out what is repeated. You can say what the note should focus on.
- You can also just ask for a note or a picture, for example "Draw how the three estimators relate". Claude can look at your highlights, your notes and your other conversations about the paper when it needs them.

What Claude saves becomes a note or an image under the paper in your library, with the tag *Claude note* or *Claude picture*.

## Notes and sync

Each conversation is also a Zotero note under its paper, with the tag *Claude conversation*. If you use Zotero's syncing, you find your conversations on every computer that has the plugin, including the marks, and you can continue them there. Without the plugin, for example on a phone, you can still read the notes.

- When you delete a conversation in the chat, its note goes to Zotero's trash. When you delete the note, the conversation goes too. Take it out of the trash to get both back.
- When you remove a mark or delete a question, your other computers follow after the next sync, if they have version 0.3 or later.
- You can add to a note and rearrange it. The plugin adds new answers at the end, and leaves the rest as it is unless you delete a question together with its mark. What you change in the text does not change the conversation, but a new title does.
- If you go on with the same conversation on two computers before Zotero has synced it, the note gets the answers from both. Zotero only asks which version to keep if the text was also edited by hand, and even then no new answer is lost.
- The text of notes syncs for free with every Zotero account. Captured images, and pictures by Claude, are files. They count toward your storage, and only sync if you have turned on file syncing.
- Conversations about papers in group libraries stay on your computer, unless you allow notes there in the settings. All members of a group can read its notes. Conversations about your library as a whole have no note, and stay on your computer too.
- A PDF without a parent item cannot have notes below it. They are next to it instead, and connected with it as related items.

Conversations from before version 0.2 get their notes a few seconds after the update. You can turn all of this off in the settings.

## Folders

Every Claude Code session belongs to a folder. A new conversation goes to *No folder*, which is what the Claude desktop app calls a session without a project. To change that, click **No folder** at the top of the chat and pick a folder. This also works for conversations that already exist: the session moves with everything in it. You can set another default in the settings.

Before it uses a folder for the first time, the plugin asks whether you trust it. Claude can read the files in that folder.

**Open in Claude app** in the **⋯** menu adds the conversation to the desktop app's sidebar. **Copy terminal command** gives you the command that resumes it in a terminal. What you write there is not shown in Zotero, but Claude remembers it when you go on in Zotero.

If you ask more in Zotero after that, choose **Open in Claude app** again before you go on in the app, so that it reads the new messages.

## Billing

Choose in the settings what pays for your questions:

| Setting | What happens |
| --- | --- |
| API credit first, then subscription (default) | Uses the API key until your monthly budget is spent, then the subscription. Without a key, everything uses the subscription. |
| Subscription first, then API credit | Uses the API key only while your plan is at its limit |
| Subscription only | Never uses the API key |
| API key only | Never uses the subscription |

When the plugin uses the second choice, it says so above the answer.

### Your subscription

The plugin runs the `claude` command that you installed and signed in to. Questions [count toward your plan's usage limits](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan), like other use of Claude Code. The plugin never sees your login.

Anthropic allows you to use Claude Code with your own subscription, but does not allow developers to route other people's requests through one. See [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) before you build on this project.

### The monthly API credit

Max plans include [$100 of API credit a month](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans). It is separate from the plan's usage limits, and Claude Code only uses it with an API key:

1. On claude.ai, go to **Settings → Billing**. Under **API credits**, choose **Link organization** and pick a Claude Console organization. You cannot change this choice yourself later.
2. In the [Claude Console](https://platform.claude.com), create an API key in that organization.
3. Save the key in the plugin's settings, and enter the day on which your plan renews. That is when the credit is renewed. What is left of it expires.

The plugin stops using the key when it reaches your monthly budget, which is $100 unless you change it. Two things to know:

- The amounts are Claude Code's estimates, and they only include this plugin. The Console shows the real balance.
- If your organization has bought credits or turned on auto-reload, Anthropic uses those when the monthly credit runs out. Set a lower budget in the plugin if you also use the credit elsewhere.

## Privacy and safety

- Your questions, selections and the text of the paper go to Anthropic through Claude Code, under your account. So does everything that Claude looks up in your library to answer you. The plugin has no server of its own.
- With the default settings, Claude can read the paper's extracted text, the conversation's folder and your Zotero library. It adds to your library when you ask for that, and needs your permission to change or remove something. It cannot empty the trash, run commands or browse the web. Two settings turn off its access to the library and its search for other papers. The search needs access to the library.
- Papers, notes and web pages can contain text that tries to make Claude do something else. Claude is told not to follow it, but that is no guarantee. This is why the plugin shows you what Claude wants to change, and why it asks you before it opens a web address that you have not given. Keep that in mind before you let Claude do everything without asking.
- Claude Code reaches the library through a small server that the plugin runs on your computer while Claude answers. It only accepts connections from this computer that know a secret, which is a new one for every question.
- When Claude looks for papers, the search services get the words that it searches for and the papers that it looks up, but not your conversation.
- You sign in to your university's library in a window that Claude does not see. Your password and the sign-in stay in Zotero. If the plugin does not find a PDF there by itself, Claude can read the text of the article's page and the names of its links, and choose one. When you set it up, the plugin downloads a list of libraries from [libproxy-db.org](https://libproxy-db.org), and looks yours up on your computer.
- You can turn on web access, and you can load your own Claude Code customizations (CLAUDE.md, skills, plugins, hooks, MCP servers). Hooks can run commands, and MCP tools can do whatever your Claude Code settings allow.
- Answers are displayed without running any HTML or script from them.
- The API key and the keys of search services are kept with Zotero's saved passwords. Like those, they can be read by anyone who has access to your Zotero profile.
- Conversations are stored in Zotero notes, in `claude-reader` in Zotero's data directory, and by Claude Code itself in `~/.claude/projects`. If you sync your library, the notes go to Zotero's server like all others.

## Limits

- Claude Code deletes sessions after 30 days by default. This does not touch your conversations, which the plugin keeps itself. When you go on with an old one, or with one from another computer, the plugin starts a new session and repeats the conversation to Claude, with the last four images.
- Scanned papers without a text layer can only be discussed through images.
- The search services do not know every paper, and OpenAlex and Semantic Scholar sometimes refuse questions when many people without a key ask at the same time. Then Claude answers with what the others know.
- Some websites check for robots, and the plugin cannot open their pages in the background. Use **Find it myself…** for those.
- Four features rely on details of Claude Code and the Claude app that are not documented: the versions in the model menus, the folder layout behind *No folder*, the `set_cwd` request that moves a session, and the link behind **Open in Claude app**. If an update breaks one of them, the menus show the models without versions, new conversations use a folder in Zotero's data directory, a moved conversation continues in a new session that is given the conversation so far, and **Copy terminal command** still works.

## Development

You need Node.js 22.18 or later.

```sh
npm ci          # install what the build needs
npm run build   # build dist/zotero-claude-reader-<version>.xpi
npm run watch   # rebuild on every change
npm run check   # types, unit tests and a build
```

To run the plugin from the build folder, create an [extension proxy file](https://www.zotero.org/support/dev/client_coding/plugin_development) named `zotero-claude-reader@local` that contains the absolute path of `build/addon`. After each build, restart Zotero with `-purgecaches`.

| Folder | Content |
| --- | --- |
| `src/plugin` | Runs in Zotero: Claude Code processes, billing, conversations, notes, the reader, settings |
| `src/plugin/library` | What Claude can do in the library |
| `src/plugin/papers` | Search for other papers, and adding them |
| `src/plugin/institution` | The way through a university's library |
| `src/chat` | The chat page (Preact), in a frame of its own |
| `src/shared` | Types, and the interface between the two |
| `addon` | Manifest, settings page, styles and icons |
| `test/unit` | Tests for everything that works without Zotero |

Each question starts one `claude -p` process, which gets the question as JSON and streams the answer back. Follow-up questions resume the same session. The tools for the library and for other papers come from an MCP server in the plugin. Pages of university libraries load in a hidden browser of Zotero, which has the user's sign-in. Translations and combined notes are requests without tools or a session. For the model menus, a short process without a question asks Claude Code which models there are.

### Releases

1. Set the new version with `npm version --no-git-tag-version <version>`, run `npm run check`, and commit.
2. Create a release on GitHub with the tag `v<version>`. Attach both files from `dist`: the `.xpi` and `updates.json`.

Zotero reads `updates.json` from the latest release to find out about new versions, so every release needs one. If you publish a fork, first change `homepage_url` and `update_url` in `addon/manifest.json`. Otherwise Zotero replaces your version with the next one from here.

## License

[MIT](LICENSE)
