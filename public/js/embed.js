// Loads the official players that YouTube and Spotify offer to other sites. Neither needs a key.

const offline = (who) => Object.assign(new Error(`Couldn't load the ${who} player. Check your internet or ad blocker.`), { code: 'offline' });

function loader(who, src, callbackName, ready) {
  let promise = null;
  return () => {
    promise ||= new Promise((resolve, reject) => {
      if (ready()) return resolve(ready());
      const s = document.createElement('script');
      const fail = () => { promise = null; s.remove(); reject(offline(who)); };
      const timer = setTimeout(fail, 15000);
      window[callbackName] = (api) => { clearTimeout(timer); resolve(ready() || api); };
      s.src = src;
      s.onerror = () => { clearTimeout(timer); fail(); };
      document.head.append(s);
      return undefined;
    });
    return promise;
  };
}

export const youtubeApi = loader('YouTube', 'https://www.youtube.com/iframe_api', 'onYouTubeIframeAPIReady', () => window.YT?.Player && window.YT);
export const spotifyApi = loader('Spotify', 'https://open.spotify.com/embed/iframe-api/v1', 'onSpotifyIframeApiReady', () => null);

/** The video ids in a public playlist (up to 200), read by YouTube's own player. Nothing is played. */
export async function playlistIds(list) {
  const YT = await youtubeApi();
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:-9999px;width:320px;height:200px';
  const spot = box.appendChild(document.createElement('div'));
  document.body.append(box);
  let probe;
  try {
    return await new Promise((resolve) => {
      const give = setTimeout(() => resolve([]), 12000);
      const check = () => {
        const ids = probe?.getPlaylist?.();
        if (ids?.length) { clearTimeout(give); resolve(ids); return true; }
        return false;
      };
      probe = new YT.Player(spot, {
        width: '320', height: '200', playerVars: { listType: 'playlist', list, origin: location.origin },
        events: { onReady: () => { if (!check()) { const t = setInterval(() => check() && clearInterval(t), 400); setTimeout(() => clearInterval(t), 12000); } }, onStateChange: check },
      });
    });
  } finally {
    probe?.destroy?.();
    box.remove();
  }
}
