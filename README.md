# Discography rater

Find an artist on Spotify, rate every song from 1 to 5 stars, play songs in the page, and save your favourites as a private playlist.

It is a static site: four files (`index.html`, `app.js`, `lib.js`, `config.js`), no server and no build step. Your ratings stay in your browser.

## Setup (about 10 minutes)

### 1. Put the files online

Any free static host that serves over https works. GitHub Pages:

1. Create a new public repository and upload all the files from this folder.
2. In the repository, open Settings, then Pages, and publish from the `main` branch, root folder.
3. Your site address will look like `https://YOURNAME.github.io/REPONAME/`.

### 2. Register a Spotify app

1. Go to https://developer.spotify.com/dashboard and create an app. Choose the Web API.
2. Add a redirect URI that exactly matches your site address, including the trailing slash, for example `https://YOURNAME.github.io/REPONAME/`. The site's setup panel shows the exact text to paste.
3. Copy the app's Client ID (32 letters and numbers). You do not need the Client Secret and should never paste it anywhere.

As of early 2026, Spotify requires a Premium account to use apps in development mode, and limits each app to a handful of named users. If you see a "forbidden" message, check Settings, then User management, in the dashboard and add your own Spotify account email. Spotify changes these rules from time to time.

### 3. First visit

Open your site, paste the Client ID, choose Save, then Connect Spotify and approve. Your sign-in and Client ID are kept in this browser only.

You can also paste the Client ID into `config.js` before uploading, to skip that step.

## Testing on your own computer first

```
cd discography-rater-site
python3 -m http.server 8080 --bind 127.0.0.1
```

Open `http://127.0.0.1:8080/` and register `http://127.0.0.1:8080/` as the redirect URI. Spotify does not accept `localhost`, only the numeric address.

## What it does

- Search an artist and see their albums, singles and compilations, with exact track lists from Spotify. Deluxe, remastered and live editions are hidden by default, and a checkbox brings them back.
- Tap a play button to load the song in Spotify's embedded player. Signed in to Spotify in the same browser you get full songs, otherwise 30-second previews.
- Rate songs. Choose how many stars count as a favourite, then create a private playlist or copy the list.

## Limits

- A song must be on a release you have opened for the playlist to include it, because the page records Spotify's track ID when it loads the release.
- The same song on several releases is treated as one song, so rating it once rates it everywhere.
- Spotify rate limits large back catalogues. The page waits and retries once, and loading a long list of releases can take a minute.
- Autoplay inside the embedded player depends on your browser. If a song doesn't start, tap play in the player bar.
