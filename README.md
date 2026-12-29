# Flipside

A music player for your own playlists. Bring them in from Spotify and YouTube, add songs from your device, and play everything in one place on a computer or phone.

It runs in the browser. There is no database and no account: playlists, settings and added songs stay in the browser you use.

## Put it online

[Vercel](https://vercel.com) hosts it free for personal use, with an address of its own that works anywhere. Your computer doesn't have to be on.

**Quick way**, from this folder:

```
npx vercel --prod
```

Sign in when it asks, accept the suggested answers, and open the address it prints.

**With GitHub:** push this folder to a repo, then in Vercel choose **Add New > Project** and pick the repo. Every push then updates the site.

On your phone, open the address and choose **Add to Home Screen**.

## Try it on this computer

You need [Node.js](https://nodejs.org) 22 or newer. There is nothing else to install.

```
npm start
```

Then open <http://localhost:3000>. It also prints an address for phones on the same Wi-Fi. Use the one ending in `.local`: YouTube blocks many official music videos at addresses made only of numbers. Phones can play only while this computer is running Flipside. The microphone needs the online version.

## What plays, and what needs setup

| Music | Without any setup |
|---|---|
| YouTube playlists and links | Full songs |
| Audius, and songs from your device | Full songs, no ads |
| Spotify playlists | Spotify's own player: 30-second previews, or usually full songs when you're signed in to Spotify in the same browser |
| Search results, charts, CSV lists | 30-second previews |

Adding a free YouTube key once (steps in **Settings**) makes everything in the last two rows find and play its full YouTube version. The key stays in your browser and is only sent to Google.

## What it does

| | |
|---|---|
| **Your own playlists** | Press **New playlist**, name it, then search inside it and press **Add** on each song. |
| **Spotify playlists** | Paste a public playlist's link. New songs are added while Flipside is open (checked on opening and every 5 minutes). |
| **YouTube playlists** | Same, with a link to a public or unlisted playlist. No key needed for the first 200 songs. |
| **Your own songs** | Add MP3, M4A, FLAC and other files. They stay in your browser. |
| **Remixes and remakes** | Search Audius (free, full songs) and YouTube, or choose a different version from a Spotify song's menu. |
| **Queue** | Songs you add play right after the current one, in the order you added them, and stay when you play something else. |
| **Drag and drop** | Drag any song to a playlist, to an exact spot in the queue, or to a new place in a playlist. On a phone, hold the song first. Whole playlists can be dragged too. |
| **Search as you type** | Suggestions show up after two letters. Pick one with a tap or the arrow keys. |
| **Lyrics** | Press **Lyrics** next to **Up next**. The current line lights up, and pressing any line moves the song there. This needs a full song, not a 30-second preview. If nobody has added the words, it says they're not available. |
| **Shuffle and repeat** | Turning shuffle off restores the original order. |
| **Suggestions** | Flipside listens to a short clip of each song and measures its beat, bass, tone, brightness and energy. It learns from what you finish, skip, repeat and save, then ranks new songs by it. Filter by sound on Home. **Not for me** in a song's menu teaches it faster. Settings shows what it learned. |
| **Stats** | Top songs and artists for the last 7, 30 and 365 days, updated after every song. A song counts after 30 seconds. Suggestions follow this week most, then the month, then the year. |
| **Playlists that make themselves** | *Charts:* Trending now and Top 100 for your country, Global 50, Trending worldwide, and lists by kind of music, refreshed every 3 hours, with arrows for songs that climbed or fell. *Made for you:* mixes around your favourite artists and by sound every day, Weekly finds every Monday, On repeat, and Old favourites. Add any of them to your library, or save a copy that stays as it is. |
| **Artist pages** | Popular songs and similar artists. **Follow** an artist to get more like them. |
| **Sleep timer** | Fades out and stops after some minutes, or after the current song. |
| **Playlist tools** | Filter and sort long playlists, and ask for songs that fit one. |
| **Karaoke** | Press the microphone button, or **Sing it** in a song's menu. Big words fill as they're sung, with a countdown before you come in. Turn your own microphone on to get a score and a recording of your voice, which never leaves your device. **Without the singer** plays a karaoke version you pick from YouTube, or turns the voice down in your own files and Audius songs. |
| **Family code** | In **Settings**, show a QR code that sets up another phone with one scan and one tap, so nobody else types a YouTube key. The code contains your key, so share it only with people you trust. Everyone gets their own playlists. |
| **Liked Songs** | The heart on any song puts it in this playlist. |
| **Media controls** | Play, pause, next and previous work from Windows' media pop-up, keyboard keys and Android's lock screen. |
| **Sidebar** | Drag its edge to resize it, or shrink it to icons. |
| **Side panel** | The queue and lyrics slide in from the right (up from the bottom on phones). Drag the panel's edge to resize it, or let it fill the window to read lyrics from across the room (Esc goes back). |

## Limits worth knowing

- **Spotify shows other sites only the first 30 songs of a playlist.** For longer ones, export a CSV with [Exportify](https://exportify.net) and add it in the app. For automatic syncing, keep a small playlist for new finds. Spotify's official API would remove this limit, but it requires a Premium account.
- **Ads:** Flipside has none. YouTube may show its own inside its player, and YouTube's rules don't allow removing them.
- **Locked phone:** YouTube pauses when the screen locks. Audius songs and your own files can keep playing.
- **A new YouTube key finds about 100 songs a day.** Each song is looked up once and remembered.
- **Each address and each browser keeps its own playlists.** Settings has a file export for moving them.
- Reading Spotify's public page isn't an official feature, so it could stop working if Spotify changes the page or blocks the host. CSV import doesn't depend on it.

This is a personal project. Before opening it to the public, check the terms of Spotify, YouTube, Apple, Deezer and Audius.

## For developers

`npm test` runs the tests. No dependencies, no build step.

- `public/`: the whole site. `js/sources.js` handles search, import, matching and suggestions; `js/youtube.js` talks to YouTube; `js/player.js` plays; `js/embed.js` loads the official YouTube and Spotify players; `js/sound.js` measures how songs sound (in `js/sound-worker.js`), `js/taste.js` learns and ranks, `js/stats.js` counts plays, `js/lists.js` makes the automatic playlists (`js/charts.js` holds their rules), and `js/discover.js` finds candidates; `js/suggest.js` shows suggestions while typing; `js/karaoke.js` is the karaoke screen (`js/sing.js` holds its rules: line timing, hearing notes, scoring); `js/qr.js` draws the family QR code on the device; `js/lyrics.js` finds lyrics on LRCLIB, which gets the song's name and artist; `js/queue.js`, `parse.js` and `match.js` hold the tested logic; `js/app.js` is the interface; `js/store.js` saves in the browser.
- `api/`: small functions for services that don't answer browsers directly (Spotify pages, Deezer similar artists, Apple's chart).
- `vercel.json`: hosting settings and security headers, also used by the local server in `tools/serve.js`.
