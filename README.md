# Zotero Claude Reader

Ask Claude about a passage, a formula or a figure without leaving the paper. Select something in Zotero's reader, ask, and read the answer in the side panel. The answers come from the [Claude Code](https://code.claude.com) that is installed on your computer.

![A formula captured in Zotero's reader, with a question about it and Claude's answer in the side panel](docs/screenshot.png)

This is an unofficial project. It is not affiliated with Anthropic or Zotero.

## Features

- **Ask about text.** Select it and click **Ask Claude**, or get an explanation with one click.
- **Ask about anything else.** Draw a box around any part of a page. The plugin renders it again at high resolution, so formulas and small print stay readable.
- **Answers for papers.** LaTeX math, tables, and page references that take you to the page.
- **One list of conversations per paper.** They are still there after a restart, and you can go on in the Claude app or a terminal.
- **Filed where you want.** Conversations start in *No folder* and can be moved to any folder.
- **Two ways to pay.** Your Claude subscription, the monthly API credit of a Max plan, or one after the other.

It works with PDFs, EPUBs and web page snapshots, in tabs and in separate reader windows.

## Requirements

- Zotero 10.0
- A current version of [Claude Code](https://code.claude.com), signed in with `claude auth login`. If you only want to pay with an API key, you do not need to sign in.

It was developed and tested on macOS with Zotero 10.0.12 and Claude Code 2.1.358. The code covers Windows and Linux, but nobody has tried it there yet.

## Install

1. Build the plugin with Node.js 22.18 or later:

   ```sh
   npm ci
   npm run build
   ```

2. In Zotero, open **Tools → Plugins**, click the gear, and choose **Install Plugin From File…**
3. Select `dist/zotero-claude-reader-0.1.0.xpi`.

The settings are in Zotero's settings window, under **Claude Reader**. The first line there says whether the plugin found Claude Code and which plan it is signed in with.

## Use

| To ask about | Do this |
| --- | --- |
| A sentence or a passage | Select it and click **Ask Claude** or **Explain** |
| A figure, formula or table | Click the dashed frame in the toolbar or in the chat, then draw a box. It can span two pages. Esc cancels. |
| A whole page | Click the page button in the chat, or right-click the page |
| A highlight, note, image or drawing | Right-click the annotation and choose **Ask Claude** |
| Another image | Paste it into the question field |
| The paper in general | Just type a question |

You can collect several selections before you ask. Click one to go back to its place in the document. Enter sends the question and Shift+Enter starts a new line.

Below the question field you can choose the model and effort for each conversation. In the settings you can choose the defaults, add your own instructions, change the one-click questions, and let Claude search the web.

With the first question, the plugin sends the text of the whole paper. Long documents (over about 35,000 tokens) are sent as the pages around your selection, and Claude can search the rest in a text file. The settings let you send less.

## Folders

Every Claude Code session belongs to a folder. A new conversation goes to *No folder*, which is what the Claude desktop app calls a session without a project. To change that, click **No folder** at the top of the chat and pick a folder. This also works for conversations that already exist: the session moves with everything in it. You can set another default in the settings.

Before it uses a folder for the first time, the plugin asks whether you trust it. Claude can read the files in that folder.

**Open in Claude app** in the **⋯** menu adds the conversation to the desktop app's sidebar. **Copy terminal command** gives you the command that resumes it in a terminal. What you write there is not copied back to Zotero.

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
- With the default settings, Claude can read two things: the paper's extracted text and the conversation's folder. It cannot change files, run commands or use the web.
- You can turn on web access, and you can load your own Claude Code customizations (CLAUDE.md, skills, plugins, hooks, MCP servers). Hooks can run commands, and MCP tools can do whatever your Claude Code settings allow.
- Answers are displayed without running any HTML or script from them.
- The API key is kept with Zotero's saved passwords. Like those, it can be read by anyone who has access to your Zotero profile.
- Conversations are stored in `claude-reader` in Zotero's data directory, and by Claude Code itself in `~/.claude/projects`. Zotero does not sync them.

## Limits

- Claude Code deletes sessions after 30 days by default. The plugin keeps its own copy, so you can still read and continue the conversation. It then starts a new session and repeats the conversation to Claude, without the earlier images.
- Scanned papers without a text layer can only be discussed through images.
- Two features rely on details of Claude Code and the Claude app that are not documented: the folder layout behind *No folder*, and the `set_cwd` request that moves a session. If an update breaks one of them, new conversations use a folder in Zotero's data directory, and a moved conversation continues in a new session that is given the conversation so far.

## Development

```sh
npm run watch   # rebuild on every change
npm run check   # types, unit tests and a build
```

To run the plugin from the build folder, create an [extension proxy file](https://www.zotero.org/support/dev/client_coding/plugin_development) named `zotero-claude-reader@local` that contains the absolute path of `build/addon`. After each build, restart Zotero with `-purgecaches`.

Zotero requires an `update_url` in the manifest. It is only a placeholder here, so Zotero does not update the plugin by itself. To update, build it and install it again.

| Folder | Content |
| --- | --- |
| `src/plugin` | Runs in Zotero: Claude Code processes, billing, conversations, the reader, settings |
| `src/chat` | The chat page (Preact), in a frame of its own |
| `src/shared` | Types, and the interface between the two |
| `addon` | Manifest, settings page, styles and icons |
| `test/unit` | Tests for everything that works without Zotero |

Each question starts one `claude -p` process, which gets the question as JSON and streams the answer back. Follow-up questions resume the same session.

## License

[MIT](LICENSE)
