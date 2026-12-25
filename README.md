# CrossPoint Quotes

An Obsidian plugin that adds highlights from a CrossPoint reader to your own notes. It never edits, renames or removes what you wrote.

**So far:** it adds quotes from books and Wallabag articles, by command or automatically.

## Set up

Needs Obsidian 1.11.4 or later, on a computer.

1. On the reader, turn on **Sync Clippings** and **Send Document Metadata** in the CrossPoint Sync settings.
2. In the plugin's settings, enter your CrossPoint Sync username.
3. Next to **Password**, create or choose a secret that holds your CrossPoint Sync password.
4. Enter the folder that holds your book notes.
5. If you used the `highlights.py` script, copy its `imported.json` into the plugin's folder. It is read once.
6. Run **Preview new highlights** to see which note each quote would go to.
7. Run **Import new highlights** to add them. It shows "Syncing highlights..." until it ends, then the result. A window opens only when something was skipped.

## Automatic import

Turn on **Import automatically on this device** in the settings. It is off by default, and each device has its own switch.

- It checks when Obsidian starts, then every 15 minutes. Obsidian must be open, and the reader must have synced.
- It waits while you're typing, and while the plugin's settings are open.
- It only uses a book note whose name matches exactly (`Title` or `Author - Title`), or one you've imported into before. If the title on the reader has a subtitle that your note's name doesn't, import that book once yourself.
- While it runs, the status bar shows "Syncing highlights...". It tells you when quotes were added or something failed, and otherwise stays quiet. It shows a problem once, not every time.
- **Turn it on for one device only.** Two devices adding to the same synced note can create conflict copies.

## Wallabag articles

Articles are recognised by their file name on the reader: `WB <id> - <title>.epub`. Set that name in the reader's Wallabag plugin.

1. Enter an articles folder, and your Wallabag address with `http://` or `https://`.
2. In Wallabag, open **API clients management** and create a client. Enter its ID, and store its secret and your password as secrets.
3. Press **Check connection**.

### Send highlights to Wallabag

Off by default. When **Send highlights to Wallabag** is on, words you highlight on the reader are also marked in the article on Wallabag.

- Only highlights imported after you turn it on are sent.
- A highlight is sent only when its words appear exactly once in the article. Otherwise the plugin tells you and skips it.
- It checks what Wallabag already has, so nothing is sent twice. One you delete in Wallabag doesn't come back.
- Notes you wrote on a highlight are not sent.

### Article notes

An article's quotes go to the note with the same `wallabag_id`, or the same name. If there is none, a new note is created. An existing note's properties are never changed.

## What it does to a note

- It adds quotes at the end of the `Highlights` section, as `4. "Quote"`. A note without that heading gets one at the end.
- If the highlight has a note in CrossPoint Sync, it goes on an indented line under the quote. This happens only when the quote is added. Later changes to that note are ignored.
- It fills the empty numbers at the very end of the section.
- It changes nothing else, and never creates, renames or deletes a book note. Only article notes are created.
- A book is skipped when no note, or more than one, matches its title.
- A quote you delete from a note isn't added again.

## What it contacts

- **CrossPoint Sync**, at the address in the settings. It sends your username and the MD5 of your password, which is how CrossPoint Sync signs in.
- **Your Wallabag server**, only to create an article note, when you press **Check connection**, or to send highlights if you turned that on. It signs in, reads that article and its highlights, and adds new ones.

It sends nothing from your vault.

Passwords and the client secret stay in Obsidian's secret storage. The plugin's `data.json` holds your settings, the secrets' names, the IDs of imported highlights and the paths of their notes.

## Limit

The server returns at most your newest 5000 highlights. The plugin warns you when it reaches that number.

## Development

Put the plugin folder of a **test vault** in `.env.local`:

```
OBSIDIAN_PLUGIN_DIR=/path/to/Vaults/Plugin-Test/.obsidian/plugins/crosspoint-quotes
```

```bash
npm ci
npm run dev        # rebuild into the test vault on every save
npm run dev:once   # build into the test vault once
npm test
npm run lint
npm run build
```

The build refuses to write anywhere except a vault called `Plugin-Test`.

## Licence

MIT. See `THIRD_PARTY_NOTICES.md` for the code it builds on.
