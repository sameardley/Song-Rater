/* lib.js: Spotify sign-in, API calls and helpers. It never touches the page, so it can be tested in Node. */
(function (root) {
  'use strict';

  var API = 'https://api.spotify.com/v1';
  var ACCOUNTS = 'https://accounts.spotify.com';
  var SCOPES = 'playlist-modify-private streaming user-read-email user-read-private user-modify-playback-state user-top-read';

  function err(code, status, message) {
    var e = new Error(message || code);
    e.code = code;
    e.status = status;
    return e;
  }

  // ----- helpers -----
  function normTitle(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\s*[\(\[][^\)\]]*(remaster|mono|stereo|deluxe|bonus)[^\)\]]*[\)\]]/g, '')
      .replace(/\s+-\s+[^-]*(remaster|mono|stereo)[^-]*$/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  }

  function isExtraEdition(name) {
    return /\b(deluxe|remaster(ed)?|anniversary|expanded|edition|live|demos?|karaoke|instrumentals?|acoustic|mono|stereo|bonus|reissue)\b/i.test(String(name || ''));
  }

  function groupOfType(type) {
    return type === 'album' ? 'albums' : type === 'single' ? 'singles' : 'compilations';
  }
  /* Spotify reports singles and EPs both as "single". Tell them apart the usual way: an EP says so in its
     name or has four or more songs. This is a best guess, not something Spotify states. */
  function kindOf(a) {
    if (a.type === 'album') return 'albums';
    if (a.type === 'single') {
      return /\bE\.?P\b/i.test(String(a.name || '')) || (Number(a.total) || 0) >= 4 ? 'eps' : 'singles';
    }
    return 'compilations';
  }

  function favourites(ratings, min) {
    var arr = [];
    Object.keys(ratings).forEach(function (k) {
      if (ratings[k].r >= min) arr.push({ k: k, t: ratings[k].t, r: ratings[k].r, u: ratings[k].u || '' });
    });
    arr.sort(function (a, b) { return b.r - a.r || a.t.localeCompare(b.t); });
    return arr;
  }

  function ext(o) {
    var u = o && o.external_urls && o.external_urls.spotify;
    return typeof u === 'string' && u.indexOf('https://open.spotify.com/') === 0 ? u : '';
  }
  /* Smallest https cover at least minWidth wide, else the largest one. Spotify sends about 640, 300 and 64 pixels. */
  function pickCover(images, minWidth) {
    var ok = (Array.isArray(images) ? images : []).filter(function (i) { return i && typeof i.url === 'string' && i.url.indexOf('https://') === 0; });
    if (!ok.length) return '';
    ok.sort(function (a, b) { return (a.width || 0) - (b.width || 0); });
    for (var i = 0; i < ok.length; i++) if ((ok[i].width || 0) >= minWidth) return ok[i].url;
    return ok[ok.length - 1].url;
  }
  function shapeAlbum(a) {
    return { id: a.id, name: a.name, type: a.album_type, year: String(a.release_date || '').slice(0, 4), total: a.total_tracks, url: ext(a), img: pickCover(a.images, 128) };
  }
  function shapeTrack(t) {
    return { id: t.id, uri: t.uri, name: t.name, n: t.track_number, d: t.disc_number, url: ext(t) };
  }

  // ----- PKCE -----
  function b64url(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function randomString(len, cryptoObj) {
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
    var arr = new Uint8Array(len);
    cryptoObj.getRandomValues(arr);
    var out = '';
    for (var i = 0; i < len; i++) out += chars[arr[i] % chars.length];
    return out;
  }
  function challengeFor(verifier, cryptoObj) {
    return cryptoObj.subtle.digest('SHA-256', new TextEncoder().encode(verifier)).then(function (buf) {
      return b64url(new Uint8Array(buf));
    });
  }
  function redirectUriFor(loc) {
    return loc.origin + loc.pathname.replace(/index\.html$/, '');
  }
  function form(obj) { return new URLSearchParams(obj).toString(); }

  // ----- client -----
  /* o: { clientId, redirectUri, storage, fetch, crypto, navigate, now?, sleep? } */
  function createClient(o) {
    var storage = o.storage, f = o.fetch;
    var now = o.now || Date.now;
    var sleep = o.sleep || function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    var TKEY = 'fave:tokens', PKEY = 'fave:pkce';
    var c = {};

    function read(k) { try { var s = storage.getItem(k); return s ? JSON.parse(s) : null; } catch (e) { return null; } }
    function write(k, v) { try { storage.setItem(k, JSON.stringify(v)); } catch (e) {} }
    function drop(k) { try { storage.removeItem(k); } catch (e) {} }

    function tokenRequest(body, previousRefresh) {
      return f(ACCOUNTS + '/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form(body)
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (j) {
          if (!res.ok || !j.access_token) throw err('token', res.status, j.error_description || j.error || 'Token request failed');
          var prev = read(TKEY) || {};
          write(TKEY, {
            access: j.access_token,
            refresh: j.refresh_token || previousRefresh || '',
            exp: now() + (Number(j.expires_in) || 3600) * 1000,
            scope: typeof j.scope === 'string' ? j.scope : (prev.scope || (body.grant_type === 'authorization_code' ? SCOPES : ''))
          });
        });
      });
    }

    function refresh() {
      var t = read(TKEY);
      if (!t || !t.refresh) return Promise.reject(err('no_session', 401, 'Not signed in'));
      return tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: o.clientId }, t.refresh)
        .catch(function (e) { drop(TKEY); throw err('no_session', 401, e.message); });
    }

    function accessToken() {
      var t = read(TKEY);
      if (!t) return Promise.reject(err('no_session', 401, 'Not signed in'));
      if (t.exp - now() < 60000) return refresh().then(function () { return read(TKEY).access; });
      return Promise.resolve(t.access);
    }

    c.isLoggedIn = function () { var t = read(TKEY); return !!(t && t.access); };
    c.hasScope = function (name) {
      var t = read(TKEY);
      return !!(t && typeof t.scope === 'string' && t.scope.split(/\s+/).indexOf(name) !== -1);
    };
    c.token = function () { return accessToken(); };
    c.logout = function () { drop(TKEY); drop(PKEY); };

    c.login = function () {
      var verifier = randomString(96, o.crypto);
      var state = randomString(24, o.crypto);
      return challengeFor(verifier, o.crypto).then(function (challenge) {
        write(PKEY, { verifier: verifier, state: state });
        o.navigate(ACCOUNTS + '/authorize?' + form({
          client_id: o.clientId, response_type: 'code', redirect_uri: o.redirectUri, state: state,
          scope: SCOPES, code_challenge_method: 'S256', code_challenge: challenge
        }));
      });
    };

    /* Returns true when a sign-in was completed, false when the URL held nothing to do. */
    c.finishLogin = function (search) {
      var p = new URLSearchParams(search);
      if (p.has('error')) return Promise.reject(err('auth_denied', 0, 'Spotify sign-in was cancelled or refused.'));
      if (!p.has('code')) return Promise.resolve(false);
      var saved = read(PKEY);
      if (!saved || saved.state !== p.get('state')) return Promise.reject(err('bad_state', 0, 'Sign-in could not be verified. Try connecting again.'));
      return tokenRequest({
        grant_type: 'authorization_code', code: p.get('code'), redirect_uri: o.redirectUri,
        client_id: o.clientId, code_verifier: saved.verifier
      }).then(function () { drop(PKEY); return true; });
    };

    c.api = function (path, opt) {
      opt = opt || {};
      var url = path.indexOf('http') === 0 ? path : API + path;
      if (url.indexOf(API + '/') !== 0) return Promise.reject(err('bad_url', 0, 'Refusing a non-Spotify URL'));
      var retried401 = false, retried429 = false;

      function attempt() {
        return accessToken().then(function (tk) {
          var headers = { Authorization: 'Bearer ' + tk };
          if (opt.body) headers['Content-Type'] = 'application/json';
          return f(url, { method: opt.method || 'GET', headers: headers, body: opt.body ? JSON.stringify(opt.body) : undefined });
        }).then(function (res) {
          if (res.status === 401 && !retried401) { retried401 = true; return refresh().then(attempt); }
          if (res.status === 429 && !retried429) {
            retried429 = true;
            var wait = Math.min(10, Number(res.headers.get('Retry-After')) || 2);
            return sleep(wait * 1000).then(attempt);
          }
          if (!res.ok) {
            return res.json().catch(function () { return null; }).then(function (j) {
              throw err('http', res.status, j && j.error && j.error.message);
            });
          }
          if (res.status === 204) return null;
          return res.json();
        });
      }
      return attempt();
    };

    function qs(obj) { return new URLSearchParams(obj).toString(); }

    c.pages = function (path) {
      var out = [];
      function next(url, n) {
        if (!url || n >= 20) return Promise.resolve(out);
        return c.api(url).then(function (j) {
          out = out.concat(j.items || []);
          return next(j.next, n + 1);
        });
      }
      return next(path, 0);
    };

    /* Search page size has been cut more than once. Start with no limit at all (Spotify's own default is always
       accepted), then fall back to explicit small sizes. */
    /* The artists the person plays most. range: short_term (4 weeks), medium_term (6 months) or long_term (years). */
    var TOP_TRIES = [20, 10, 5, null];
    c.topArtists = function (range) {
      function attempt(i) {
        var p = { time_range: range };
        if (TOP_TRIES[i] != null) p.limit = TOP_TRIES[i];
        return c.api('/me/top/artists?' + qs(p)).catch(function (e) {
          if (e && e.status === 400 && i + 1 < TOP_TRIES.length) return attempt(i + 1);
          throw e;
        });
      }
      return attempt(0).then(function (j) {
        return ((j && j.items) || []).filter(Boolean).map(function (a) { return { id: a.id, name: a.name, img: pickCover(a.images, 64), genres: Array.isArray(a.genres) ? a.genres.filter(function (g) { return typeof g === 'string'; }) : [] }; });
      });
    };
    var SEARCH_TRIES = [null, 5, 3, 1];
    c.searchArtists = function (q) {
      function attempt(i) {
        var p = { q: q, type: 'artist' };
        if (SEARCH_TRIES[i] != null) p.limit = SEARCH_TRIES[i];
        return c.api('/search?' + qs(p)).catch(function (e) {
          if (e && e.status === 400 && i + 1 < SEARCH_TRIES.length) return attempt(i + 1);
          throw e;
        });
      }
      return attempt(0).then(function (j) {
        return ((j.artists && j.artists.items) || []).filter(Boolean).map(function (a) { return { id: a.id, name: a.name }; });
      });
    };
    /* Spotify has lowered page-size limits without announcing every change, and answers 400 "Invalid limit"
       for a size it no longer accepts. Try smaller sizes in turn and remember the one that works. */
    var LIMITS = [50, 20, 10, 5, null];   // null: send no limit and take Spotify's own default
    var learned = {};
    c.pagesFit = function (kind, path, params) {
      var start = kind in learned ? LIMITS.indexOf(learned[kind]) : 0;
      function attempt(i) {
        var limit = LIMITS[i];
        var p = {};
        Object.keys(params).forEach(function (k) { p[k] = params[k]; });
        if (limit != null) p.limit = limit;
        return c.pages(path + '?' + qs(p)).then(function (items) { learned[kind] = limit; return items; }, function (e) {
          if (e && e.status === 400 && i + 1 < LIMITS.length) return attempt(i + 1);
          throw e;
        });
      }
      return attempt(Math.max(0, start));
    };

    c.artistAlbums = function (id) {
      return c.pagesFit('albums', '/artists/' + encodeURIComponent(id) + '/albums', { include_groups: 'album,single,compilation' })
        .then(function (items) {
          var seen = {};
          return items.filter(function (a) { if (!a || !a.id || seen[a.id]) return false; seen[a.id] = true; return true; }).map(shapeAlbum);
        });
    };
    c.albumTracks = function (id) {
      return c.pagesFit('tracks', '/albums/' + encodeURIComponent(id) + '/tracks', {}).then(function (items) {
        return items.filter(function (t) { return t && t.id && t.uri; }).map(shapeTrack);
      });
    };
    /* Start these songs, in order, on the page's own player (the device id comes from the Web Playback SDK). */
    c.startPlayback = function (deviceId, uris) {
      return c.api('/me/player/play?' + qs({ device_id: deviceId }), { method: 'PUT', body: { uris: uris.slice(0, 100) } });
    };
    c.createPlaylist = function (name, description) {
      return c.api('/me/playlists', { method: 'POST', body: { name: name, description: description, public: false } });
    };
    c.addItems = function (playlistId, uris) {
      var chain = Promise.resolve();
      for (var i = 0; i < uris.length; i += 100) {
        (function (chunk) {
          chain = chain.then(function () {
            return c.api('/playlists/' + encodeURIComponent(playlistId) + '/items', { method: 'POST', body: { uris: chunk } });
          });
        })(uris.slice(i, i + 100));
      }
      return chain;
    };
    return c;
  }

  var lib = {
    normTitle: normTitle, isExtraEdition: isExtraEdition, groupOfType: groupOfType, kindOf: kindOf, pickCover: pickCover, favourites: favourites,
    shapeAlbum: shapeAlbum, shapeTrack: shapeTrack, b64url: b64url, randomString: randomString,
    challengeFor: challengeFor, redirectUriFor: redirectUriFor, createClient: createClient
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = lib;
  else root.Fave = lib;
})(typeof window !== 'undefined' ? window : globalThis);
