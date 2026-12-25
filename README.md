# Flipside

A music player for your own playlists. Bring them in from Spotify and YouTube, add songs from your device, and play everything in one place on a computer or phone.

## Start it

You need [Node.js](https://nodejs.org) 22.9 or newer. There is nothing else to install.

```
npm start
```

Then open <http://localhost:3000>.

**On your phone:** connect to the same Wi-Fi and open the "On your phone" address that `npm start` prints. If Windows asks, allow Node.js on private networks. The computer has to stay on. To use it anywhere, put it online (below).

## First-time setup: the YouTube key

Spotify doesn't let other sites play its songs, so Flipside plays the YouTube version of each one. To find that version by itself it needs a free key from Google. The steps are in the app under **Settings**.

These work without a key: single YouTube links, songs from your device, and everything from Audius.

## What it does

| | |
|---|---|
| **Spotify playlists** | Paste a public playlist's link. New songs are added while Flipside is open (checked on opening and every 5 minutes). |
| **YouTube playlists** | Same, with a link to a public or unlisted playlist. Needs the key. |
| **Your own songs** | Add MP3, M4A, FLAC and other files. They stay in your browser. |
| **Remixes and remakes** | Search Audius (free, full songs) and YouTube, or choose a different version from any song's menu. |
| **Queue** | Play next, add to queue, drag to reorder. |
| **Shuffle and repeat** | Turning shuffle off restores the original order. |
| **Suggestions** | Based on the artists you play. Similar songs can carry on when the queue ends. |

## Limits worth knowing

- **Spotify shows other sites only the first 30 songs of a playlist.** For longer ones, export a CSV with [Exportify](https://exportify.net) and add it in the app. For automatic syncing, keep a small playlist for new finds. Spotify's official API would remove this limit, but it requires a Premium account.
- **Ads:** Flipside has none. YouTube may show its own inside its player, and YouTube's rules don't allow removing them.
- **Locked phone:** YouTube pauses when the screen locks. Audius songs and your own files can keep playing.
- **A new YouTube key finds about 100 songs a day.** Each song is looked up once and remembered.
- **Playlists live in the browser you use.** Settings has a file export for moving them to another device.
- Reading Spotify's public page isn't an official feature, so it could stop working if Spotify changes the page. CSV import doesn't depend on it.

This is a personal project. Before opening it to the public, check the terms of Spotify, YouTube, Apple, Deezer and Audius.

## Put it online

1. Push this folder to a GitHub repo.
2. On [Render](https://render.com), choose **New > Blueprint** and pick the repo. `render.yaml` has the settings.
3. Open the address Render gives you on your phone, then use **Add to Home Screen**.

Render's free plan sleeps when unused, so the first visit can take about a minute.

If you add a shared key (`YOUTUBE_API_KEY`), everyone who opens your site uses up the same daily searches. Never commit the key: `.env` is already ignored by Git.

## For developers

`npm test` runs the tests. No dependencies, no build step.

- `server.js`: serves the site and talks to services browsers can't reach directly
- `spotify.js`: reads Spotify's public pages
- `public/js/sources.js`: search, import, matching and suggestions
- `public/js/player.js`: playback
- `public/js/queue.js`, `parse.js`, `match.js`: logic, covered by tests
- `public/js/app.js`: the interface
- `public/js/store.js`: saving in the browser
