# Zotero Claude Reader

Ask Claude about a passage, a formula or a figure without leaving the paper. Select something in Zotero's reader, ask, and read the answer in a panel next to the document. The answers come from the [Claude Code](https://code.claude.com) that is installed on your computer.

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
- **Filed where you want.** Conversations start in *No folder* and can be moved to any folder.
- **Two ways to pay.** Your Claude subscription, the monthly API credit of a Max plan, or one after the other.

It works with PDFs, EPUBs and web page snapshots, in tabs and in separate reader windows.

## Requirements

- Zotero 10.0
- A current version of [Claude Code](https://code.claude.com), signed in with `claude auth login`. If you only want to pay with an API key, you do not need to sign in.

It was developed and tested on macOS with Zotero 10.0.12 and Claude Code 2.1.358. The code covers Windows and Linux, but nobody has tried it there yet.

## Install

1. Download the `.xpi` file of the [latest release](https://github.com/dukechain2333/zotero-claude-reader/releases/latest). In Firefox, right-click it and choose **Save Link As…**, or Firefox tries to install it itself.
2. In Zotero, open **Tools → Plugins**, click the gear, and choose **Install Plugin From File…**
3. Select the file.

Once a day, Zotero looks for a new version on GitHub and installs it by itself. An update waits while Claude is working or while you have a question that you have not sent. To turn this off, open the plugin in **Tools → Plugins** and set **Allow automatic updates** to **Off**.

The settings are in Zotero's settings window, under **Claude Reader**. The first line there says whether the plugin found Claude Code and which plan it is signed in with.

## Use

The Claude button at the right end of the tab bar opens and closes the chat. It has a panel of its own, so Zotero's pane with the info, abstract and tags stays as it is.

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

### Marks

Places you have asked about get a mark in the color of the Claude button: a highlight with a dashed line, and a speech bubble next to it. Click the bubble to open the question. In the **⋯** menu you can change the marks to boxes, or turn them off. They are not Zotero annotations, so they do not show up in your annotation list, in exports, or in Zotero on a phone.

To remove a mark, right-click it and choose **Remove Claude Mark…**, or point at the question in the chat and click the × on its selection. Then choose what happens to the conversation:

- **Remove Mark Only** keeps it. You can still go to the place from the list.
- **Delete Conversation Too** moves the conversation and its note to Zotero's trash. If the conversation is also about other places, the plugin only deletes the questions that you asked at this one. You cannot get those back, but Claude still remembers them if you go on with the conversation.

### Notes and pictures

- **Save as note**, the button with a sheet of paper at the top of the chat, turns the conversations you choose into one note about the paper. Claude orders it by topic and leaves out what is repeated. You can say what the note should focus on.
- You can also just ask for a note or a picture, for example "Draw how the three estimators relate". Claude can look at your highlights, your notes and your other conversations about the paper when it needs them.

What Claude saves becomes a note or an image under the paper in your library, with the tag *Claude note* or *Claude picture*. Claude can only add such items. It cannot change or delete anything that is there.

## Notes and sync

Each conversation is also a Zotero note under its paper, with the tag *Claude conversation*. If you use Zotero's syncing, you find your conversations on every computer that has the plugin, including the marks, and you can continue them there. Without the plugin, for example on a phone, you can still read the notes.

- When you delete a conversation in the chat, its note goes to Zotero's trash. When you delete the note, the conversation goes too. Take it out of the trash to get both back.
- When you remove a mark or delete a question, your other computers follow after the next sync, if they have version 0.3 or later.
- You can add to a note and rearrange it. The plugin adds new answers at the end, and leaves the rest as it is unless you delete a question together with its mark. What you change in the text does not change the conversation, but a new title does.
- If you go on with the same conversation on two computers before Zotero has synced it, the note gets the answers from both. Zotero only asks which version to keep if the text was also edited by hand, and even then no new answer is lost.
- The text of notes syncs for free with every Zotero account. Captured images, and pictures by Claude, are files. They count toward your storage, and only sync if you have turned on file syncing.
- Conversations about papers in group libraries stay on your computer, unless you allow notes there in the settings. All members of a group can read its notes.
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

- Your questions, selections and the text of the paper go to Anthropic through Claude Code, under your account. The plugin has no server of its own.
- With the default settings, Claude can read the paper's extracted text, the conversation's folder, and what your library has about this paper: highlights, notes and other conversations. It can add notes and pictures to the paper. It cannot change or delete anything, run commands or use the web. A setting turns off its access to the library.
- Claude Code reaches the library through a small server that the plugin runs on your computer while Claude answers. It only accepts connections from this computer that know a secret, which is a new one for every question.
- You can turn on web access, and you can load your own Claude Code customizations (CLAUDE.md, skills, plugins, hooks, MCP servers). Hooks can run commands, and MCP tools can do whatever your Claude Code settings allow.
- Answers are displayed without running any HTML or script from them.
- The API key is kept with Zotero's saved passwords. Like those, it can be read by anyone who has access to your Zotero profile.
- Conversations are stored in Zotero notes, in `claude-reader` in Zotero's data directory, and by Claude Code itself in `~/.claude/projects`. If you sync your library, the notes go to Zotero's server like all others.

## Limits

- Claude Code deletes sessions after 30 days by default. This does not touch your conversations, which the plugin keeps itself. When you go on with an old one, or with one from another computer, the plugin starts a new session and repeats the conversation to Claude, with the last four images.
- Scanned papers without a text layer can only be discussed through images.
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
| `src/chat` | The chat page (Preact), in a frame of its own |
| `src/shared` | Types, and the interface between the two |
| `addon` | Manifest, settings page, styles and icons |
| `test/unit` | Tests for everything that works without Zotero |

Each question starts one `claude -p` process, which gets the question as JSON and streams the answer back. Follow-up questions resume the same session. The tools for the library come from an MCP server in the plugin. Translations and combined notes are requests without tools or a session. For the model menus, a short process without a question asks Claude Code which models there are.

### Releases

1. Set the new version with `npm version --no-git-tag-version <version>`, run `npm run check`, and commit.
2. Create a release on GitHub with the tag `v<version>`. Attach both files from `dist`: the `.xpi` and `updates.json`.

Zotero reads `updates.json` from the latest release to find out about new versions, so every release needs one. If you publish a fork, first change `homepage_url` and `update_url` in `addon/manifest.json`. Otherwise Zotero replaces your version with the next one from here.

## License

[MIT](LICENSE)
