# Ogma

A Markdown reader and editor for Android. No ads, no accounts, no tracking.

| Library | Reading | Editing | Themes |
| --- | --- | --- | --- |
| ![Library](docs/library.png) | ![Reading](docs/reading.png) | ![Editing](docs/editing.png) | ![Sepia theme](docs/sepia.png) |

Ogma is named after the Irish god credited with inventing ogham, an alphabet cut as strokes along a line. The icon spells O, G, M, A in it, and the strokes on the edge of each page mark its headings.

> Get the APK from [Releases](https://github.com/ItzAeksia/Ogma/releases).

## Reading

- GitHub-style Markdown: tables, checkboxes, footnotes, callouts, emoji, front matter
- Maths (KaTeX), Mermaid diagrams and coloured code, all offline
- Tick a checkbox and the file is updated
- Contents list, search, and a place marker that remembers where you were in every file
- Links between files, including `[[wiki links]]`
- Sixteen themes, eight dark (Night, AMOLED, Phoenix, Poseidon, Hades, Artemis, Odin, Dionysus) and eight light (Light, Sepia, Persephone, Iris, Apollo, Athena, Aphrodite, Boreas), four fonts, text size (or pinch), spacing and width. Pick one theme for day and one for night, and Ogma follows your phone
- Reads aloud with any voice on your phone, with speed and pitch, and carries on with the screen off using lock screen controls
- Drag the handle on the right to move quickly through long files
- Highlights and notes, kept in the app so your file is never changed
- Tidies broken tables, headings and unclosed code on screen, without touching the file
- Reloads by itself when another app changes the file

## Files

- Open from your files app, share to Ogma, or paste text such as an AI chat reply
- Add a folder to browse it, search across it, sort it, and see its pictures
- Create, rename and delete files in your folders
- Keep several files open in tabs, or turn tabs off
- Open Markdown from inside a ZIP
- Compare two files, or your version with the one on the phone
- Export to PDF, a single web page, or one long picture
- Copy any table as CSV
- Home screen widget for favourites
- Back up and restore highlights, notes, unsaved text, favourites and settings
- Reopen the last file at startup, if you like

## Editing

- Markdown colouring, a formatting toolbar, find and replace, undo and redo
- Add pictures from your gallery, copied into an `images` folder beside the file
- Save as you type, if you turn it on
- Drafts are kept if the app closes before you save
- Every save is read back and checked, and Ogma asks before replacing a version changed by another app
- Keeps the file's line endings and text encoding

## Privacy

Ogma uses the internet for one thing: pictures hosted on websites. They're off until you allow them, for one viewing, one file, or always. Loading one shows your IP address to the site that hosts it.

Android grants the internet permission at install without asking, so here is where to check that claim: the page can only make requests through [`Assets.kt`](app/src/main/java/io/github/itzaeksia/ogma/Assets.kt), which answers them all from the phone apart from allowed pictures.

The other permissions keep reading aloud going when the screen is off. The voices belong to your phone's text-to-speech app, and some of them send text online to be read. Ogma labels those in the voice list.

Ogma can only see files you open and folders you add. Highlights, drafts and settings stay on your phone and are left out of cloud backup.

## Good to know

- Android doesn't let apps add the top level of Download or of internal storage as a folder. A folder inside them is fine.
- Some apps lend a file only once. Ogma keeps its own read-only copy of those so they still open from Recent.
- Files over 20 MB won't open.
- Reading aloud stops if you swipe Ogma away, or after 15 minutes on pause.
- After restoring a backup on a new install, Android makes you allow access to each folder again.
- Deleting a file from Ogma is permanent.

## Building it

You need Node 22, JDK 17 and the Android SDK.

```sh
cd web && npm ci && npm test && npm run build && cd ..
./gradlew assembleDebug
```

To run the interface tests in Chrome: `cd web && CHROME=/path/to/chrome npm run test:ui`

The interface lives in `web/` and is bundled into the app. The Android side, in Kotlin, handles files, pictures, printing, speech and the widget. The build workflow only runs when started by hand, and needs four secrets for signing: `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS` and `KEY_PASSWORD`.

## Licence

[GPL-3.0-or-later](LICENSE). By [ItzAeksia](https://github.com/ItzAeksia). The libraries and fonts inside Ogma keep their own licences, listed in the app under Settings > Licences.
