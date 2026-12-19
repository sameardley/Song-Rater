/* app.js: the page. Talks to Spotify through lib.js. */
(function () {
  'use strict';
  var F = window.Fave;

  var STAR = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2.6l2.9 5.9 6.5.95-4.7 4.6 1.1 6.5L12 17.5l-5.8 3.05 1.1-6.5-4.7-4.6 6.5-.95L12 2.6z"/></svg>';
  // Star ratings in half steps. Each of the 5 stars has a left half (x.5) and a right half (x), both real buttons,
  // so touch, mouse and keyboard can all give half stars.
  function buildStars(box, cls, label) {
    for (var i = 1; i <= 5; i++) {
      var wrap = el('span', { class: cls });
      var off = el('span', { class: 'sv' }), on = el('span', { class: 'sv fg' });
      off.innerHTML = STAR; on.innerHTML = STAR;
      wrap.append(off, on);
      [i - 0.5, i].forEach(function (v, k) {
        wrap.append(el('button', { type: 'button', class: 'hb ' + (k ? 'r' : 'l'), role: 'radio', 'aria-checked': 'false',
          'aria-label': v + (v === 1 ? ' star' : ' stars') + (label ? ', ' + label : ''), 'data-v': String(v) }));
      });
      box.append(wrap);
    }
  }
  function paintStars(box, r) {
    var wraps = box.children;
    for (var i = 0; i < wraps.length; i++) {
      var n = i + 1;
      wraps[i].classList.toggle('on', r >= n);
      wraps[i].classList.toggle('half', r < n && r >= n - 0.5);
    }
    box.querySelectorAll('.hb').forEach(function (b) { b.setAttribute('aria-checked', String(Number(b.dataset.v) === r)); });
  }
  var CHEV = '<svg class="chev" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M5 7.5l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M3 1.5v13l11-6.5z"/></svg>';
  var GROUPS = [['albums', 'Albums'], ['eps', 'EPs'], ['singles', 'Singles'], ['compilations', 'Compilations']];
  var KIND_LABEL = { albums: 'Album', eps: 'EP', singles: 'Single', compilations: 'Compilation' };

  function $(s) { return document.querySelector(s); }
  function el(tag, attrs) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === false || v == null) return;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (v === true) n.setAttribute(k, '');
      else n.setAttribute(k, v);
    });
    for (var i = 2; i < arguments.length; i++) if (arguments[i] != null) n.append(arguments[i]);
    return n;
  }
  function hueOf(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; }
  function store(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {} }
  function fetchStored(key) { try { var s = localStorage.getItem(key); return s ? JSON.parse(s) : null; } catch (e) { return null; } }

  var statusEl = $('#status'), statusText = $('#statusText'), stopBtn = $('#stop');
  var catalog = $('#catalog'), foot = $('#foot'), q = $('#q'), go = $('#go');
  var candidatesEl = $('#candidates');
  var favTitle = $('#favTitle'), favCount = $('#favCount'), favList = $('#favList');
  var makeBtn = $('#make'), copyBtn = $('#copy'), confirmBox = $('#confirm'), confirmText = $('#confirmText');
  var favStatus = $('#favStatus'), copyWrap = $('#copyWrap'), copyBox = $('#copyBox'), plName = $('#plName');
  var bar = $('#bar');
  var embedWrap = $('#embedWrap'), nowEl = $('#now');

  var state = {
    artist: null,            // { id, name }
    albums: [],              // shaped albums
    tracks: {},              // albumId -> [shaped tracks]
    loading: {},
    ratings: {},             // key -> { t, r, u }
    albumStats: {},          // albumId -> { name, year, kind, n, r, five, sum } for the profile page
    prog: {},                // albumId -> rated count, remembered from the last time its songs were loaded
    ts: 0,
    min: 4,
    open: {},
    show: { albums: true, eps: false, singles: false, compilations: false },
    hideExtra: true,
    ctl: null
  };

  // ----- status -----
  function say(kind, msg, target) {
    var t = target || statusEl;
    var span = t === statusEl ? statusText : t;
    span.textContent = msg || '';
    t.classList.remove('err', 'ok');
    if (kind === 'err' || kind === 'ok') t.classList.add(kind);
  }
  function errMsg(e) {
    if (!e) return 'Something went wrong.';
    if (e.code === 'no_session') return 'Your Spotify sign-in ended. Connect Spotify again.';
    if (e.code === 'auth_denied' || e.code === 'bad_state' || e.code === 'token') return e.message;
    if (e.status === 403) return 'Spotify refused this. Your account must be added as a user of the app (Dashboard, Settings, User management) and have Premium.';
    if (e.status === 404) return 'Spotify couldn\u2019t find that.';
    if (e.status === 429) return 'Spotify is rate limiting requests. Wait a minute and try again.';
    if (e.status >= 500) return 'Spotify is having problems. Try again shortly.';
    if (e instanceof TypeError) return 'Can\u2019t reach Spotify. Check your connection.';
    return e.message || 'Something went wrong.';
  }

  // ----- sign-in setup -----
  var redirectUri = F.redirectUriFor(window.location);
  var clientId = (function () {
    var c = window.FAVE_CONFIG && window.FAVE_CONFIG.CLIENT_ID;
    if (c && /^[0-9a-f]{32}$/i.test(c)) return c;
    var s = fetchStored('fave:clientId');
    return typeof s === 'string' && /^[0-9a-f]{32}$/i.test(s) ? s : '';
  })();
  var client = null;

  function makeClient() {
    client = F.createClient({
      clientId: clientId, redirectUri: redirectUri,
      storage: window.localStorage, fetch: window.fetch.bind(window), crypto: window.crypto,
      navigate: function (u) { window.location.assign(u); }
    });
  }

  function show(id, on) { $(id).hidden = !on; }
  function showSection() {
    var secure = window.isSecureContext || /^(127\.0\.0\.1|\[::1\])$/.test(window.location.hostname);
    show('#setup', !clientId);
    show('#connect', !!clientId && !client.isLoggedIn());
    show('#app', !!clientId && client.isLoggedIn());
    show('#tabs', !!clientId && client.isLoggedIn());
    $('#redirectShow').textContent = redirectUri;
    if (!secure) say('err', 'Spotify sign-in needs https, or http://127.0.0.1 when testing on your own computer.');
  }

  $('#clientForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var v = $('#clientId').value.trim();
    if (!/^[0-9a-f]{32}$/i.test(v)) { say('err', 'A Client ID is 32 letters and numbers. Copy it from your app in the Spotify dashboard.'); return; }
    clientId = v; store('fave:clientId', v); makeClient(); say('info', ''); showSection();
  });
  $('#changeId').addEventListener('click', function (e) {
    e.preventDefault();
    try { localStorage.removeItem('fave:clientId'); } catch (x) {}
    if (window.FAVE_CONFIG) window.FAVE_CONFIG.CLIENT_ID = '';
    clientId = ''; if (client) client.logout(); showSection();
  });
  $('#connectBtn').addEventListener('click', function () {
    this.disabled = true;
    client.login().catch(function (e) { say('err', errMsg(e)); $('#connectBtn').disabled = false; });
  });

  // ----- visibility rules -----
  function visibleAlbums() {
    var seen = {};
    return state.albums.filter(function (a) {
      if (!state.show[F.kindOf(a)]) return false;
      if (state.hideExtra && F.isExtraEdition(a.name)) return false;
      return true;
    }).sort(function (x, y) { return (x.year || '9999').localeCompare(y.year || '9999') || x.name.localeCompare(y.name); })
      .filter(function (a) { var k = F.normTitle(a.name) + '|' + a.type; if (seen[k]) return false; seen[k] = true; return true; });
  }

  // ----- persistence per artist -----
  function save(touch) {
    if (!state.artist) return;
    if (touch) state.ts = Date.now();
    var p = computeProgress();
    store('fave:artist:' + state.artist.id, {
      artist: state.artist, ratings: state.ratings, min: state.min, prog: state.prog, albums: state.albumStats, ts: state.ts,
      sum: { rated: p.rated, total: p.total, pct: p.pct }
    });
  }

  // ----- completion: how many songs on the artist's albums have a rating -----
  function countedAlbums() {
    var seen = {};
    return state.albums.filter(function (a) { return F.kindOf(a) === 'albums' && !F.isExtraEdition(a.name); })
      .filter(function (a) { var k = F.normTitle(a.name); if (seen[k]) return false; seen[k] = true; return true; });
  }
  function computeProgress() {
    var total = 0, rated = 0, opened = 0, list = countedAlbums();
    list.forEach(function (a) {
      var loaded = state.tracks[a.id];
      var n = loaded ? loaded.length : (a.total || 0);
      var r = loaded ? ratedCount(a.id) : (state.prog[a.id] || 0);
      if (loaded || state.prog[a.id] !== undefined) opened++;
      total += n; rated += Math.min(r, n);
    });
    return { total: total, rated: rated, albums: list.length, opened: opened, pct: total ? Math.round(100 * rated / total) : 0 };
  }
  // Remember, per album, how many of its songs are rated and how many got 5 stars (the profile page reads this).
  function updateStats(id) {
    var tracks = state.tracks[id];
    if (!tracks) return;
    state.prog[id] = ratedCount(id);
    var a = state.albums.filter(function (x) { return x.id === id; })[0];
    if (!a || F.isExtraEdition(a.name)) { delete state.albumStats[id]; return; }
    var r = 0, five = 0, hi = 0, sum = 0;
    tracks.forEach(function (t) {
      var x = state.ratings[trackKey(t)];
      if (x) { r++; sum += x.r; if (x.r === 5) five++; if (x.r >= 4) hi++; }
    });
    state.albumStats[id] = { name: a.name, year: a.year, kind: F.kindOf(a), n: tracks.length, r: r, five: five, hi: hi, sum: sum };
  }
  function syncProg() { Object.keys(state.tracks).forEach(updateStats); }
  function renderProgress() {
    if (!state.artist) return;
    var p = computeProgress();
    $('#artistName').textContent = state.artist.name;
    $('#pct').textContent = p.pct + '%';
    $('#pctText').textContent = p.rated + ' of ' + p.total + ' album songs rated';
    $('#meter').setAttribute('aria-valuenow', String(p.pct));
    var fill = $('#meterFill'); fill.style.width = p.pct + '%'; fill.classList.toggle('done', p.total > 0 && p.rated >= p.total);
    var unopened = p.albums - p.opened;
    $('#pctNote').textContent = !p.albums ? 'Spotify lists no studio albums for this artist, so there is nothing to count yet.'
      : unopened > 0 ? unopened + ' of ' + p.albums + ' albums not opened yet. Their songs count as unrated until you open them. EPs, singles, compilations and deluxe editions are not counted.'
      : 'Counts studio albums only. EPs, singles, compilations and deluxe editions are not included.';
    $('#loadAll').hidden = unopened <= 0;
    renderArtistStats();
  }
  // Facts about this artist from your ratings. Tiles appear only when there is something to say.
  function renderArtistStats() {
    var box = $('#artistStats'); box.textContent = '';
    var keys = Object.keys(state.ratings), n = 0, sum = 0, five = 0;
    keys.forEach(function (k) { var x = state.ratings[k]; if (x && x.r) { n++; sum += x.r; if (x.r === 5) five++; } });
    if (!n) return;
    function tile(value, label, cls) { box.append(el('div', { class: 'stat' + (cls ? ' ' + cls : '') }, el('b', { text: value }), el('span', { text: label }))); }
    tile((sum / n).toFixed(1) + ' \u2605', 'average of all ' + n + (n === 1 ? ' rating' : ' ratings'));
    tile(String(five), five === 1 ? '5 star song' : '5 star songs');
    // albums with enough of their songs rated to compare fairly
    var seen = {}, list = Object.keys(state.albumStats).map(function (id) { return state.albumStats[id]; })
      .filter(function (a) { return (a.kind === 'albums' || a.kind === 'eps') && a.r >= Math.min(3, a.n) && a.r * 2 >= a.n; })
      .filter(function (a) { var k = F.normTitle(a.name); if (seen[k]) return false; seen[k] = true; return true; })
      .map(function (a) { return { a: a, mean: a.sum / a.r }; })
      .sort(function (x, y) { return y.mean - x.mean || y.a.r - x.a.r || x.a.name.localeCompare(y.a.name); });
    if (list.length) {
      var best = list[0];
      tile(best.a.name, 'highest rated album \u00b7 ' + best.mean.toFixed(1) + ' \u2605 average', 'wide');
      if (list.length > 1) {
        var worst = list[list.length - 1];
        if (worst.mean < best.mean) tile(worst.a.name, 'lowest rated album \u00b7 ' + worst.mean.toFixed(1) + ' \u2605 average', 'wide');
        var all = 0; list.forEach(function (x) { all += x.mean; });
        tile((all / list.length).toFixed(1) + ' \u2605', 'average across ' + list.length + ' albums');
      }
    }
  }
  $('#loadAll').addEventListener('click', function () {
    loadAlbums(countedAlbums().map(function (a) { return a.id; }));
  });

  // ----- favourites panel -----
  function currentFavs() { return F.favourites(state.ratings, state.min); }
  function minLabel() { return state.min === 5 ? '5 stars' : state.min + ' stars and up'; }
  function renderFav() {
    var favs = currentFavs();
    updateBar();
    if (!state.artist) return;
    favTitle.textContent = state.artist.name + ' favourites';
    favCount.textContent = favs.length + (favs.length === 1 ? ' song' : ' songs');
    favList.textContent = '';
    favs.forEach(function (f) { favList.append(el('li', null, el('span', { text: f.t }), el('span', { class: 'r', text: f.r + ' \u2605' }))); });
    if (!favs.length) favList.append(el('li', null, el('span', { text: 'Nothing rated that high yet.' })));
    makeBtn.disabled = !favs.length; copyBtn.disabled = !favs.length;
    document.querySelectorAll('input[name="min"]').forEach(function (r) { r.checked = Number(r.value) === state.min; });
    if (!plName.dataset.touched) plName.value = state.artist.name + ' favourites';
  }
  plName.addEventListener('input', function () { plName.dataset.touched = '1'; });
  document.querySelectorAll('input[name="min"]').forEach(function (r) {
    r.addEventListener('change', function () { state.min = Number(r.value); renderFav(); save(); });
  });

  // ----- catalogue -----
  function trackKey(t) { return F.normTitle(t.name); }
  function ratedCount(id) { return (state.tracks[id] || []).filter(function (t) { return state.ratings[trackKey(t)]; }).length; }
  function metaText(a) {
    var n = state.tracks[a.id] ? state.tracks[a.id].length : a.total;
    var bits = [KIND_LABEL[F.kindOf(a)]];
    if (a.year) bits.push(a.year);
    if (n) bits.push(n + ' songs');
    var tr = state.tracks[a.id];
    if (tr) {
      var done = ratedCount(a.id);
      if (tr.length && done === tr.length) {
        var sum = 0; tr.forEach(function (t) { sum += state.ratings[trackKey(t)].r; });
        bits.push('all rated \u00b7 average ' + (Math.round(10 * sum / tr.length) / 10).toFixed(1) + ' \u2605');
      } else bits.push(done + ' rated');
    }
    return bits.join(' \u00b7 ');
  }

  function trackRow(t, i) {
    var key = trackKey(t);
    var r = state.ratings[key] ? state.ratings[key].r : 0;
    var play = el('button', { type: 'button', class: 'play', 'data-id': t.id, 'aria-label': 'Play ' + t.name, title: 'Play' });
    play.innerHTML = PLAY;
    var stars = el('div', { class: 'stars', role: 'radiogroup', 'aria-label': 'Rating for ' + t.name });
    buildStars(stars, 'star', t.name); paintStars(stars, r);
    return el('li', { class: 'track', 'data-key': key, 'data-id': t.id, 'data-url': t.url || '' },
      el('span', { class: 'num', text: String(i + 1).padStart(2, '0') }),
      el('span', { class: 'title', text: t.name }), play, stars);
  }

  function fillAlbum(wrap) {
    var a = state.albums.filter(function (x) { return x.id === wrap.dataset.id; })[0];
    if (!a) return;
    wrap.querySelector('.album-meta').textContent = metaText(a);
    var body = wrap.querySelector('.album-body');
    body.textContent = '';
    var tracks = state.tracks[a.id];
    if (state.loading[a.id]) body.append(el('p', { class: 'note', text: 'Loading songs from Spotify\u2026' }));
    else if (tracks && tracks.length) {
      var ol = el('ol', { class: 'tracks' });
      tracks.forEach(function (t, i) { ol.append(trackRow(t, i)); });
      body.append(ol);
    } else if (tracks) body.append(el('p', { class: 'note', text: 'Spotify lists no songs for this release.' }));
    else {
      body.append(el('p', { class: 'note', text: 'Songs not loaded yet.' }));
      body.append(el('button', { type: 'button', class: 'btn small', 'data-act': 'load', text: 'Load songs' }));
    }
    if (a.url) body.append(el('a', { href: a.url, target: '_blank', rel: 'noopener noreferrer', text: 'Open in Spotify' }));
  }

  function albumEl(a) {
    var open = !!state.open[a.id];
    var initial = (a.name.match(/[\p{L}\p{N}]/u) || ['\u266a'])[0].toUpperCase();
    var tile = el('span', { class: 'tile', text: initial, 'aria-hidden': 'true' });
    tile.style.setProperty('--h', String(hueOf(a.name)));
    if (a.img) {
      var cover = el('img', { src: a.img, alt: '', width: '52', height: '52', loading: 'lazy' });
      cover.addEventListener('error', function () { cover.remove(); tile.textContent = initial; });
      tile.textContent = ''; tile.append(cover);
    }
    var chev = el('span'); chev.innerHTML = CHEV;
    var head = el('button', { type: 'button', class: 'album-head', 'aria-expanded': String(open) },
      tile, el('span', { class: 'album-text' }, el('span', { class: 'album-name', text: a.name }), el('span', { class: 'album-meta' })), chev.firstChild);
    var wrap = el('article', { class: 'album', 'data-id': a.id }, head, el('div', { class: 'album-body', hidden: !open }));
    fillAlbum(wrap);
    return wrap;
  }

  function groupBtn(items, gid) {
    var btn = el('button', { type: 'button', class: 'btn ghost small', 'data-group': gid });
    var pending = items.filter(function (a) { return !state.tracks[a.id]; });
    var busy = items.some(function (a) { return state.loading[a.id]; });
    btn.textContent = busy ? 'Loading\u2026' : pending.length ? 'Load all songs' : 'Songs loaded';
    btn.disabled = busy || !pending.length;
    return btn;
  }

  function renderCatalog() {
    catalog.textContent = '';
    foot.hidden = !state.artist;
    if (!state.artist) return;
    var list = visibleAlbums();
    if (!list.length) { catalog.append(el('p', { class: 'note', text: 'No releases match these filters.' })); return; }
    GROUPS.forEach(function (g) {
      var items = list.filter(function (a) { return F.kindOf(a) === g[0]; });
      if (!items.length) return;
      var box = el('div', { class: 'albums' });
      items.forEach(function (a) { box.append(albumEl(a)); });
      catalog.append(el('section', { class: 'group' }, el('div', { class: 'group-head' }, el('h2', { text: g[1] + ' (' + items.length + ')' }), groupBtn(items, g[0])), box));
    });
  }
  function refreshAlbum(id) {
    var w = catalog.querySelector('.album[data-id="' + id + '"]');
    if (w) fillAlbum(w);
    var list = visibleAlbums();
    GROUPS.forEach(function (g) {
      var old = catalog.querySelector('button[data-group="' + g[0] + '"]');
      if (old) old.replaceWith(groupBtn(list.filter(function (a) { return F.kindOf(a) === g[0]; }), g[0]));
    });
  }

  // ----- loading songs -----
  function loadAlbums(ids) {
    var todo = ids.filter(function (id) { return !state.tracks[id] && !state.loading[id]; });
    if (!todo.length) return Promise.resolve();
    var cancelled = false, owner = state.artist && state.artist.id;
    state.ctl = { abort: function () { cancelled = true; } };
    stopBtn.hidden = false;
    todo.forEach(function (id) { state.loading[id] = true; refreshAlbum(id); });
    var done = 0, failed = null;

    function next(i) {
      if (i >= todo.length || cancelled || failed || !state.artist || state.artist.id !== owner) return Promise.resolve();
      var id = todo[i];
      say('info', 'Loading songs\u2026 ' + done + ' of ' + todo.length + ' releases');
      return client.albumTracks(id).then(function (tracks) { if (state.artist && state.artist.id === owner) { state.tracks[id] = tracks; updateStats(id); } }).catch(function (e) { failed = e; })
        .then(function () { delete state.loading[id]; done++; refreshAlbum(id); if (state.artist && state.artist.id === owner) renderProgress(); return next(i + 1); });
    }
    return next(0).then(function () {
      todo.forEach(function (id) { if (state.loading[id]) { delete state.loading[id]; refreshAlbum(id); } });
      stopBtn.hidden = true; state.ctl = null;
      if (!state.artist || state.artist.id !== owner) return;
      renderProgress(); save();
      if (failed) say('err', errMsg(failed)); else say('ok', cancelled ? 'Stopped.' : 'Songs loaded.');
    });
  }
  stopBtn.addEventListener('click', function () { if (state.ctl) state.ctl.abort(); });

  catalog.addEventListener('click', function (e) {
    var star = e.target.closest('.hb');
    if (star) {
      var li = star.closest('.track');
      setRating(li.dataset.key, li.querySelector('.title').textContent, Number(star.dataset.v), li.dataset.url);
      return;
    }
    var play = e.target.closest('.play');
    if (play) { playFrom(play.closest('.track')); return; }
    var head = e.target.closest('.album-head');
    if (head) {
      var wrap = head.closest('.album'), open = head.getAttribute('aria-expanded') !== 'true';
      head.setAttribute('aria-expanded', String(open));
      wrap.querySelector('.album-body').hidden = !open;
      state.open[wrap.dataset.id] = open;
      if (open && !state.tracks[wrap.dataset.id]) loadAlbums([wrap.dataset.id]);
      return;
    }
    var load = e.target.closest('button[data-act="load"]');
    if (load) { loadAlbums([load.closest('.album').dataset.id]); return; }
    var grp = e.target.closest('button[data-group]');
    if (grp) loadAlbums(visibleAlbums().filter(function (a) { return F.kindOf(a) === grp.dataset.group; }).map(function (a) { return a.id; }));
  });

  function setRating(key, title, v, url) {
    var cur = state.ratings[key] ? state.ratings[key].r : 0;
    if (cur === v) delete state.ratings[key];
    else state.ratings[key] = { t: title, r: v, u: state.ratings[key] && state.ratings[key].u || '' };
    if (state.ratings[key]) state.ratings[key].u = state.ratings[key].u || '';
    document.querySelectorAll('.track').forEach(function (li) {
      if (li.dataset.key !== key) return;
      var r = state.ratings[key] ? state.ratings[key].r : 0;
      paintStars(li.querySelector('.stars'), r);
    });
    // keep the Spotify track URI with the rating so the playlist is exact
    if (state.ratings[key]) {
      var uri = uriForKey(key);
      if (uri) state.ratings[key].u = uri;
    }
    document.querySelectorAll('.album').forEach(function (w) {
      var a = state.albums.filter(function (x) { return x.id === w.dataset.id; })[0];
      if (a) w.querySelector('.album-meta').textContent = metaText(a);
    });
    syncProg(); renderProgress();
    paintPlayerStars(); renderFav(); save(true);
  }
  // The same song can be on many releases. Prefer the first release the viewer has loaded it from.
  function uriForKey(key) {
    var best = '';
    visibleAlbums().concat(state.albums).some(function (a) {
      return (state.tracks[a.id] || []).some(function (t) { if (trackKey(t) === key) { best = t.uri; return true; } return false; });
    });
    return best;
  }

  // ----- filters -----
  function bindFilter(id, fn) { $(id).addEventListener('change', function () { fn(this.checked); renderCatalog(); }); }
  bindFilter('#fAlbums', function (v) { state.show.albums = v; });
  bindFilter('#fEps', function (v) { state.show.eps = v; });
  bindFilter('#fSingles', function (v) { state.show.singles = v; });
  bindFilter('#fComps', function (v) { state.show.compilations = v; });
  bindFilter('#fExtra', function (v) { state.hideExtra = v; });

  // ----- navigation: #a/<artist id> is an artist page, anything else is the home page -----
  var view = 'home', wantId = '', hint = null, navCount = 0;
  function setView(v) {
    view = v;
    ['home', 'searchView', 'artistView', 'profile'].forEach(function (id) {
      var on = (id === 'searchView' ? 'search' : id === 'artistView' ? 'artist' : id) === v;
      $('#' + id).hidden = !on;
    });
    var tab = v === 'artist' ? 'search' : v;
    document.querySelectorAll('#tabs button').forEach(function (b) {
      if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    updateBar();
  }
  $('#tabs').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-tab]');
    if (!b) return;
    window.location.hash = b.dataset.tab === 'home' ? '' : '#' + b.dataset.tab;
    if (b.dataset.tab === (view === 'home' ? 'home' : view)) route();
  });
  function updateBar() {
    var playing = !playerBox.hidden || !embedWrap.hidden || !nowEl.hidden || !reauth.hidden;
    bar.hidden = !playing;
  }
  function openArtist(a) {
    candidatesEl.textContent = '';
    hint = a;
    var h = '#a/' + a.id;
    if (window.location.hash === h) route(); else window.location.hash = h;
  }
  function route() {
    navCount++;
    var hash = window.location.hash || '';
    var m = /^#a\/([A-Za-z0-9]+)$/.exec(hash);
    if (m) showArtist(m[1], hint && hint.id === m[1] ? hint : null);
    else if (hash === '#search') showSearch();
    else if (hash === '#profile') showProfile();
    else showHome();
  }
  function showHome() {
    wantId = '';
    setView('home'); renderHome(); renderSuggestions(); paintPlayerStars();
    document.title = 'Discography rater';
    say('info', '');
    window.scrollTo(0, 0);
  }
  function showSearch() {
    wantId = '';
    setView('search'); paintPlayerStars();
    document.title = 'Search \u00b7 Discography rater';
    say('info', 'Search for an artist to see their discography.');
    rndSay('');
    window.scrollTo(0, 0);
    if (!window.matchMedia('(pointer: coarse)').matches) q.focus();
  }
  function showArtist(id, h) {
    wantId = id;
    setView('artist'); window.scrollTo(0, 0);
    if (state.artist && state.artist.id === id && state.albums.length) {
      document.title = state.artist.name + ' \u00b7 Discography rater';
      renderFav(); renderProgress(); renderCatalog(); paintPlayerStars(); say('info', '');
      return;
    }
    var saved = fetchStored('fave:artist:' + id) || {};
    var known = saved.artist || h;
    function load(a) {
      if (wantId !== id) return;
      say('info', 'Loading releases by ' + a.name + '\u2026');
      client.artistAlbums(a.id).then(function (albums) {
        if (wantId !== id) return;
        state.artist = a; state.albums = albums; state.tracks = {}; state.loading = {}; state.open = {};
        state.ratings = saved.ratings || {}; state.min = saved.min || 4; state.prog = saved.prog || {}; state.albumStats = saved.albums || {}; state.ts = saved.ts || 0;
        plName.dataset.touched = ''; confirmBox.hidden = true; copyWrap.hidden = true; favStatus.textContent = '';
        document.title = a.name + ' \u00b7 Discography rater';
        save(); renderFav(); renderProgress(); renderCatalog(); paintPlayerStars();
        say('ok', albums.length ? 'Found ' + albums.length + ' releases. Loading the songs on their albums\u2026' : 'Spotify lists no releases for this artist.');
        loadAlbums(countedAlbums().map(function (x) { return x.id; }));
      }).catch(function (e) { if (wantId === id) say('err', 'Loading releases failed. ' + errMsg(e)); });
    }
    if (known) { load(known); return; }
    client.api('/artists/' + encodeURIComponent(id)).then(function (j) { load({ id: j.id, name: j.name }); },
      function (e) { say('err', 'Loading the artist failed. ' + errMsg(e)); });
  }
  $('#back').addEventListener('click', function () {
    if (navCount > 1 && window.history.length > 1) window.history.back(); else window.location.hash = '#search';
  });
  window.addEventListener('hashchange', function () { if (client && client.isLoggedIn()) route(); });

  // ----- home: artists you have rated -----
  function ratedArtists() {
    var out = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k.indexOf('fave:artist:') !== 0) continue;
        var rec = fetchStored(k);
        if (!rec || !rec.artist || !rec.artist.id || !rec.ratings) continue;
        var n = Object.keys(rec.ratings).length;
        if (n > 0) out.push({ rec: rec, n: n });
      }
    } catch (e) {}
    out.sort(function (x, y) { return (y.rec.ts || 0) - (x.rec.ts || 0) || x.rec.artist.name.localeCompare(y.rec.artist.name); });
    return out;
  }
  function renderHome() {
    var list = ratedArtists(), ul = $('#mineList');
    ul.textContent = '';
    $('#mineEmpty').hidden = list.length > 0;
    $('#mine').hidden = false;
    $('#mineCount').textContent = list.length ? list.length + (list.length === 1 ? ' artist' : ' artists') : '';
    list.forEach(function (x) {
      var a = x.rec.artist, sum = x.rec.sum;
      var initial = (a.name.match(/[\p{L}\p{N}]/u) || ['\u266a'])[0].toUpperCase();
      var tile = el('span', { class: 'tile', text: initial, 'aria-hidden': 'true' });
      tile.style.setProperty('--h', String(hueOf(a.name)));
      var chev = el('span'); chev.innerHTML = CHEV;
      var min = x.rec.min || 4;
      var favs = F.favourites(x.rec.ratings, min).length;
      var text = el('span', { class: 'album-text' }, el('span', { class: 'artist-name', text: a.name }));
      var sub;
      if (sum && sum.total) {
        sub = sum.pct + '% \u00b7 ' + sum.rated + ' of ' + sum.total + ' album songs rated';
      } else sub = x.n + (x.n === 1 ? ' song' : ' songs') + ' rated';
      sub += ' \u00b7 ' + favs + (favs === 1 ? ' favourite' : ' favourites');
      text.append(el('span', { class: 'artist-sub', text: sub }));
      if (sum && sum.total) {
        var fill = el('div', { class: 'meter-fill' + (sum.rated >= sum.total ? ' done' : '') });
        fill.style.width = Math.min(100, sum.pct) + '%';
        text.append(el('div', { class: 'meter', role: 'presentation' }, fill));
      }
      var btn = el('button', { type: 'button', class: 'artist-btn', 'data-id': a.id, 'aria-label': 'Open ' + a.name }, tile, text, chev.firstChild);
      btn.querySelector('.chev').setAttribute('style', 'transform:rotate(-90deg)');
      btn._artist = a;
      ul.append(el('li', null, btn));
    });
  }
  $('#mineList').addEventListener('click', function (e) {
    var b = e.target.closest('.artist-btn');
    if (b && b._artist) openArtist(b._artist);
  });

  // ----- profile: insights from your ratings -----
  var PF_SONGS = 15, pfShown = PF_SONGS;
  function starsText(n) { return (Math.round(n * 10) / 10).toFixed(1) + ' \u2605'; }
  function rankItem(title, sub, right, artist) {
    var main = artist ? el('button', { type: 'button', class: 'rk-main' }) : el('div', { class: 'rk-main' });
    main.append(el('span', { class: 'rk-t', text: title }));
    if (sub) main.append(el('span', { class: 'rk-s', text: sub }));
    if (artist) main._artist = artist;
    return el('li', null, main, el('span', { class: 'rk-r', text: right }));
  }
  function renderProfile() {
    var recs = ratedArtists().map(function (x) { return x.rec; });
    var songs = [], total = 0, sum = 0, dist = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], albums = [];
    var artists = recs.map(function (rec) {
      var keys = Object.keys(rec.ratings), n = 0, s = 0, five = 0;
      keys.forEach(function (k) {
        var x = rec.ratings[k]; if (!x || !x.r) return;
        n++; s += x.r; if (x.r === 5) five++;
        dist[Math.round(x.r * 2)]++; songs.push({ t: x.t || k, r: x.r, a: rec.artist });
      });
      Object.keys(rec.albums || {}).forEach(function (id) { var st = rec.albums[id]; if (st && st.r > 0) albums.push({ st: st, a: rec.artist }); });
      total += n; sum += s;
      return { a: rec.artist, n: n, avg: n ? s / n : 0, five: five };
    }).filter(function (x) { return x.n > 0; });

    $('#pfEmpty').hidden = total > 0;
    var stats = $('#pfStats'); stats.textContent = '';
    if (total) {
      [[String(total), total === 1 ? 'song rated' : 'songs rated'], [String(artists.length), artists.length === 1 ? 'artist' : 'artists'],
       [String(dist[10]), '5 star songs'], [(sum / total).toFixed(1), 'average rating']].forEach(function (p) {
        stats.append(el('div', { class: 'stat' }, el('b', { text: p[0] }), el('span', { text: p[1] })));
      });
    }
    var d = $('#pfDist'); d.textContent = '';
    if (total) for (var k = 10; k >= 1; k--) {
      var fill = el('div', { class: 'meter-fill' }); fill.style.width = (100 * dist[k] / total).toFixed(1) + '%';
      d.append(el('div', { class: 'dist-row' }, el('span', { text: (k / 2) + ' \u2605' }), el('div', { class: 'meter', role: 'presentation' }, fill), el('span', { text: String(dist[k]) })));
    }

    // artists by average rating
    var pool = artists.filter(function (x) { return x.n >= 3; });
    if (!pool.length) pool = artists;
    pool.sort(function (x, y) { return y.avg - x.avg || y.five - x.five || y.n - x.n || x.a.name.localeCompare(y.a.name); });
    var ol = $('#pfArtists'); ol.textContent = '';
    pool.slice(0, 10).forEach(function (x) {
      ol.append(rankItem(x.a.name, x.n + (x.n === 1 ? ' song' : ' songs') + ' rated \u00b7 ' + x.five + ' at 5 stars', starsText(x.avg), x.a));
    });
    if (!pool.length) ol.append(el('li', null, el('span', { class: 'note', text: 'Nothing rated yet.' }), el('span')));

    // Albums by average rating, so long albums aren't favoured. Needs enough of the album rated to mean something.
    var seen = {};
    albums = albums.filter(function (x) { var k = x.a.id + '|' + F.normTitle(x.st.name); if (seen[k]) return false; seen[k] = true; return true; })
      .filter(function (x) { return x.st.r >= Math.min(3, x.st.n) && x.st.r * 2 >= x.st.n; })
      .map(function (x) {
        var hi = x.st.hi !== undefined ? x.st.hi : x.st.five;   // older saved data has no 4+ count until the album is opened again
        return { st: x.st, a: x.a, mean: x.st.sum / x.st.r, pct: Math.round(100 * hi / x.st.r) };
      });
    albums.sort(function (x, y) { return y.mean - x.mean || y.pct - x.pct || y.st.r - x.st.r || x.st.name.localeCompare(y.st.name); });
    var al = $('#pfAlbums'); al.textContent = '';
    albums.slice(0, 10).forEach(function (x) {
      var st = x.st;
      al.append(rankItem(st.name, x.a.name + (st.year ? ' \u00b7 ' + st.year : '') + ' \u00b7 ' + x.pct + '% of rated songs 4 stars or more \u00b7 ' + st.r + ' of ' + st.n + ' songs rated',
        starsText(x.mean), x.a));
    });
    if (!albums.length) al.append(el('li', null, el('span', { class: 'note', text: total ? 'No album has enough rated songs yet. Rate at least half of an album, and at least 3 songs.' : 'Nothing rated yet.' }), el('span')));

    // songs
    songs.sort(function (x, y) { return y.r - x.r || x.a.name.localeCompare(y.a.name) || x.t.localeCompare(y.t); });
    var sl = $('#pfSongs'); sl.textContent = '';
    songs.slice(0, pfShown).forEach(function (x) { sl.append(rankItem(x.t, x.a.name, x.r + ' \u2605', x.a)); });
    if (!songs.length) sl.append(el('li', null, el('span', { class: 'note', text: 'Nothing rated yet.' }), el('span')));
    $('#pfMore').hidden = songs.length <= pfShown;

  }
  $('#pfMore').addEventListener('click', function () { pfShown += PF_SONGS; renderProfile(); });
  ['#pfArtists', '#pfAlbums', '#pfSongs'].forEach(function (id) {
    $(id).addEventListener('click', function (e) {
      var b = e.target.closest('.rk-main'); if (b && b._artist) openArtist(b._artist);
    });
  });
  function showProfile() {
    wantId = '';
    setView('profile'); pfShown = PF_SONGS; renderProfile(); paintPlayerStars();
    document.title = 'Profile \u00b7 Discography rater';
    say('info', '');
    window.scrollTo(0, 0);
  }

  // ----- home: suggested artists from your Spotify listening -----
  var sug = { range: 'medium_term', cache: {}, token: 0 };
  function artistRow(a, sub) {
    var initial = (a.name.match(/[\p{L}\p{N}]/u) || ['\u266a'])[0].toUpperCase();
    var tile = el('span', { class: 'tile', text: initial, 'aria-hidden': 'true' });
    tile.style.setProperty('--h', String(hueOf(a.name)));
    if (a.img) {
      var im = el('img', { src: a.img, alt: '', width: '44', height: '44', loading: 'lazy' });
      im.addEventListener('error', function () { im.remove(); tile.textContent = initial; });
      tile.textContent = ''; tile.append(im);
    }
    var chev = el('span'); chev.innerHTML = CHEV;
    var text = el('span', { class: 'album-text' }, el('span', { class: 'artist-name', text: a.name }));
    if (sub) text.append(el('span', { class: 'artist-sub', text: sub }));
    var btn = el('button', { type: 'button', class: 'artist-btn', 'data-id': a.id, 'aria-label': 'Open ' + a.name }, tile, text, chev.firstChild);
    btn.querySelector('.chev').setAttribute('style', 'transform:rotate(-90deg)');
    btn._artist = { id: a.id, name: a.name };
    return el('li', null, btn);
  }
  function renderSuggestions() {
    var list = $('#suggestList'), msg = $('#suggestMsg');
    list.textContent = '';
    if (!client || !client.isLoggedIn()) return;
    if (!client.hasScope('user-top-read')) {
      $('#suggestReauth').hidden = false; $('#suggestRange').hidden = true; $('#suggestIntro').hidden = true; msg.textContent = '';
      return;
    }
    $('#suggestReauth').hidden = true; $('#suggestRange').hidden = false; $('#suggestIntro').hidden = false;
    var range = sug.range, mine = {};
    ratedArtists().forEach(function (x) { mine[x.rec.artist.id] = true; });
    function draw(all) {
      list.textContent = '';
      var fresh = all.filter(function (a) { return !mine[a.id]; });
      if (!all.length) msg.textContent = 'Spotify has no listening history for this period yet.';
      else if (!fresh.length) msg.textContent = 'You have already rated every artist in your top list for this period. Try a longer period.';
      else msg.textContent = '';
      fresh.slice(0, 10).forEach(function (a, i) { list.append(artistRow(a, '#' + (all.indexOf(a) + 1) + ' in your most played')); });
    }
    if (sug.cache[range]) { draw(sug.cache[range]); return; }
    var mine_t = ++sug.token;
    msg.textContent = 'Looking at your Spotify listening\u2026';
    client.topArtists(range).then(function (all) {
      sug.cache[range] = all;
      if (mine_t === sug.token && view === 'home') draw(all);
    }).catch(function (e) {
      if (mine_t !== sug.token) return;
      if (e && e.status === 403) { $('#suggestReauth').hidden = false; $('#suggestRange').hidden = true; msg.textContent = ''; return; }
      msg.textContent = 'Couldn\u2019t load suggestions. ' + errMsg(e);
    });
  }
  document.querySelectorAll('input[name="range"]').forEach(function (r) {
    r.addEventListener('change', function () { sug.range = r.value; renderSuggestions(); });
  });
  $('#suggestList').addEventListener('click', function (e) {
    var b = e.target.closest('.artist-btn');
    if (b && b._artist) openArtist(b._artist);
  });
  $('#suggestReauthBtn').addEventListener('click', function () {
    this.disabled = true;
    client.login().catch(function (err) { say('err', errMsg(err)); $('#suggestReauthBtn').disabled = false; });
  });

  // ----- random artist buttons -----
  function rndSay(msg, kind) { var m = $('#rndMsg'); m.textContent = msg || ''; m.classList.remove('err', 'ok'); if (kind) m.classList.add(kind); }
  function pickRandom(list) { return list[Math.floor(Math.random() * list.length)]; }
  function listeningPool() {
    var ranges = ['short_term', 'medium_term', 'long_term'];
    return Promise.all(ranges.map(function (r) {
      return sug.cache[r] ? Promise.resolve(sug.cache[r]) : client.topArtists(r).then(function (l) { sug.cache[r] = l; return l; });
    })).then(function (lists) {
      var seen = {}, out = [];
      lists.forEach(function (l) { l.forEach(function (a) { if (!seen[a.id]) { seen[a.id] = 1; out.push({ id: a.id, name: a.name }); } }); });
      return out;
    });
  }
  $('#rndMine').addEventListener('click', function () {
    var btn = this;
    if (!client.hasScope('user-top-read')) { $('#rndReauth').hidden = false; rndSay('This needs one more permission to read your top artists.', 'err'); return; }
    btn.disabled = true; rndSay('Picking from your listening\u2026');
    listeningPool().then(function (pool) {
      if (!pool.length) { rndSay('Spotify has no listening history for you yet.', 'err'); return; }
      var a = pickRandom(pool); rndSay('Picked ' + a.name + '.', 'ok'); openArtist(a);
    }).catch(function (e) { rndSay(errMsg(e), 'err'); }).then(function () { btn.disabled = false; });
  });
  $('#rndReauthBtn').addEventListener('click', function () {
    this.disabled = true;
    client.login().catch(function (err) { rndSay(errMsg(err), 'err'); $('#rndReauthBtn').disabled = false; });
  });

  // ----- search -----
  $('#search').addEventListener('submit', function (e) {
    e.preventDefault();
    var name = q.value.trim();
    if (!name) return;
    go.disabled = true; candidatesEl.textContent = '';
    say('info', 'Searching Spotify\u2026');
    client.searchArtists(name).then(function (list) {
      if (!list.length) { say('err', 'No artist found for \u201c' + name + '\u201d. Check the spelling.'); return; }
      var exact = list.filter(function (a) { return F.normTitle(a.name) === F.normTitle(name); });
      if (list.length === 1 || (exact.length === 1)) { openArtist(exact[0] || list[0]); return; }
      say('info', 'Which one?');
      list.forEach(function (a) {
        candidatesEl.append(el('button', { type: 'button', class: 'btn ghost small', text: a.name, 'data-id': a.id }));
      });
      candidatesEl._list = list;
    }).catch(function (e) { say('err', 'Artist search failed. ' + errMsg(e)); }).then(function () { go.disabled = false; });
  });
  candidatesEl.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-id]');
    if (!b) return;
    var a = (candidatesEl._list || []).filter(function (x) { return x.id === b.dataset.id; })[0];
    if (a) openArtist(a);
  });

  // ----- player -----
  var controller = null, apiPromise = null, nowTitle = '';
  function embedApi() {
    if (apiPromise) return apiPromise;
    apiPromise = new Promise(function (resolve, reject) {
      window.onSpotifyIframeApiReady = function (api) { resolve(api); };
      var s = document.createElement('script');
      s.src = 'https://open.spotify.com/embed/iframe-api/v1';
      s.async = true;
      s.onerror = function () { reject(new Error('Spotify player could not load')); };
      document.head.append(s);
      setTimeout(function () { reject(new Error('Spotify player timed out')); }, 10000);
    });
    return apiPromise;
  }
  function plainEmbed(id) {
    var holder = $('#embed');
    holder.textContent = '';
    holder.append(el('iframe', {
      title: 'Spotify player', width: '100%', height: '80', frameborder: '0',
      allow: 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture', loading: 'lazy',
      src: 'https://open.spotify.com/embed/track/' + encodeURIComponent(id)
    }));
  }
  function embedTrack(id, title, why) {
    if (!id) return;
    var uri = 'spotify:track:' + id;
    playerBox.hidden = true; setMax(false); pauseSdk();
    embedWrap.hidden = false; nowEl.hidden = false; updateBar();
    nowEl.textContent = (why ? why + ' ' : '') + 'Now showing: ' + title + '. Tap play in the player.';
    if (controller) { controller.loadUri(uri); try { controller.play(); } catch (e) {} return; }
    embedApi().then(function (api) {
      var holder = $('#embed'); holder.textContent = '';
      var node = el('div'); holder.append(node);
      api.createController(node, { uri: uri, width: '100%', height: 80 }, function (c) {
        controller = c;
        c.addListener('ready', function () { try { c.play(); } catch (e) {} });
      });
    }).catch(function () { plainEmbed(id); });
  }

  // ----- full-song player (Spotify Web Playback SDK) -----
  var playerBox = $('#player'), npTitle = $('#npTitle'), npSub = $('#npSub'), progFill = $('#progFill');
  var toggleBtn = $('#toggle'), toggleIcon = $('#toggleIcon'), reauth = $('#reauth');
  var ICON_PAUSE = 'M3 2h4v12H3zM9 2h4v12H9z', ICON_PLAY = 'M3 1.5v13l11-6.5z';
  var sdk = { playArtist: '', player: null, deviceId: '', state: 'idle', timer: 0, pos: 0, dur: 0, at: 0, paused: true, cur: null };
  var npArt = $('#npArt'), pstars = $('#pstars');
  buildStars(pstars, 'pstar', 'current song');
  pstars.addEventListener('click', function (e) {
    var b = e.target.closest('.hb');
    if (!b || !sdk.cur || !sameArtist()) return;
    setRating(sdk.cur.key, sdk.cur.title, Number(b.dataset.v), '');
  });
  // Ratings belong to the artist page that started the song. Hide the stars while another artist is open.
  function sameArtist() { return !!(sdk.cur && state.artist && sdk.cur.artistId === state.artist.id); }
  function paintPlayerStars() {
    pstars.hidden = !!sdk.cur && !sameArtist();
    var r = sameArtist() && state.ratings[sdk.cur.key] ? state.ratings[sdk.cur.key].r : 0;
    paintStars(pstars, r);
  }
  // Use the loaded song list's own title so the rating matches the one in the list above.
  function curFor(t) {
    var title = t.name || '', found = false;
    Object.keys(state.tracks).forEach(function (k) {
      (state.tracks[k] || []).forEach(function (x) { if (!found && x.id === t.id) { title = x.name; found = true; } });
    });
    return { title: title, key: F.normTitle(title), uri: t.uri, artistId: sdk.playArtist };
  }
  // Smallest cover that is still sharp at 64px.
  function pickArt(images) {
    var ok = (images || []).filter(function (i) { return i && typeof i.url === 'string' && i.url.indexOf('https://') === 0; });
    if (!ok.length) return '';
    ok.sort(function (a, b) { return (a.width || 0) - (b.width || 0); });
    for (var i = 0; i < ok.length; i++) if ((ok[i].width || 0) >= 128) return ok[i].url;
    return ok[ok.length - 1].url;
  }

  function note(msg) { nowEl.hidden = !msg; nowEl.textContent = msg || ''; updateBar(); }
  function pauseSdk() { if (sdk.player) { try { sdk.player.pause(); } catch (e) {} } }

  function setupSdk() {
    if (sdk.state !== 'idle') return;
    if (!client.hasScope('streaming')) { sdk.state = 'noscope'; reauth.hidden = false; updateBar(); return; }
    sdk.state = 'loading';
    window.onSpotifyWebPlaybackSDKReady = function () {
      var p;
      try {
        p = new window.Spotify.Player({
          name: 'Discography rater', volume: 0.8,
          getOAuthToken: function (cb) { client.token().then(cb, function () { cb(''); }); }
        });
      } catch (e) { sdk.state = 'failed'; return; }
      sdk.player = p;
      p.addListener('ready', function (e) { sdk.deviceId = e.device_id; sdk.state = 'ready'; });
      p.addListener('not_ready', function () { sdk.state = 'loading'; });
      p.addListener('initialization_error', function () { sdk.state = 'failed'; });
      p.addListener('authentication_error', function () { sdk.state = 'noscope'; reauth.hidden = false; updateBar(); });
      p.addListener('account_error', function () { sdk.state = 'account'; });
      p.addListener('playback_error', function (e) { note('Spotify couldn\u2019t play that song. ' + ((e && e.message) || '')); });
      p.addListener('player_state_changed', onPlayerState);
      p.connect();
    };
    var s = document.createElement('script');
    s.src = 'https://sdk.scdn.co/spotify-player.js'; s.async = true;
    s.onerror = function () { sdk.state = 'failed'; };
    document.head.append(s);
  }
  $('#reauthBtn').addEventListener('click', function () {
    this.disabled = true;
    client.login().catch(function (e) { say('err', errMsg(e)); $('#reauthBtn').disabled = false; });
  });

  function waitReady(ms) {
    return new Promise(function (resolve) {
      var t0 = Date.now();
      (function tick() {
        if (sdk.state === 'ready') return resolve(true);
        if (sdk.state !== 'loading' || Date.now() - t0 > ms) return resolve(false);
        setTimeout(tick, 200);
      })();
    });
  }

  function showPlayer() {
    $('#embed').textContent = ''; controller = null; embedWrap.hidden = true;
    playerBox.hidden = false; note(''); updateBar();
  }
  function fmtTime(ms) {
    var s = Math.max(0, Math.round((ms || 0) / 1000));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
  function drawProgress() {
    var pos = sdk.paused ? sdk.pos : Math.min(sdk.dur, sdk.pos + (Date.now() - sdk.at));
    progFill.style.width = sdk.dur ? (100 * pos / sdk.dur).toFixed(1) + '%' : '0';
    if (maxed && document.activeElement !== seek) {
      seek.value = sdk.dur ? String(Math.round(1000 * pos / sdk.dur)) : '0';
      tNow.textContent = fmtTime(pos);
    }
    tDur.textContent = fmtTime(sdk.dur);
  }

  // ----- minimise and maximise -----
  var barEl = $('#bar'), sizeBtn = $('#size'), sizeIcon = $('#sizeIcon'), seek = $('#seek'), tNow = $('#tNow'), tDur = $('#tDur');
  var ICON_ENLARGE = 'M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4', ICON_SHRINK = 'M6 2v4H2M10 2v4h4M14 10h-4v4M2 10h4v4';
  var maxed = false;
  function setMax(on) {
    on = !!on && !playerBox.hidden;
    if (on === maxed) return;
    maxed = on;
    barEl.classList.toggle('max', on);
    sizeBtn.setAttribute('aria-expanded', String(on));
    sizeBtn.setAttribute('aria-label', on ? 'Minimise player' : 'Enlarge player');
    sizeIcon.firstChild.setAttribute('d', on ? ICON_SHRINK : ICON_ENLARGE);
    if (on) { barEl.setAttribute('role', 'dialog'); barEl.setAttribute('aria-modal', 'true'); barEl.setAttribute('aria-label', 'Player'); }
    else { barEl.removeAttribute('role'); barEl.removeAttribute('aria-modal'); barEl.removeAttribute('aria-label'); }
    document.querySelectorAll('main.wrap > *:not(#bar)').forEach(function (n) { if (on) n.setAttribute('inert', ''); else n.removeAttribute('inert'); });
    document.body.style.overflow = on ? 'hidden' : '';
    sizeBtn.focus();
    drawProgress();
  }
  sizeBtn.addEventListener('click', function () { setMax(!maxed); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && maxed) setMax(false); });
  seek.addEventListener('input', function () { tNow.textContent = fmtTime(sdk.dur * seek.value / 1000); });
  seek.addEventListener('change', function () {
    if (!sdk.player || !sdk.dur) return;
    var ms = Math.round(sdk.dur * seek.value / 1000);
    sdk.pos = ms; sdk.at = Date.now();
    sdk.player.seek(ms);
  });
  function onPlayerState(st) {
    if (!st || !st.track_window || !st.track_window.current_track) { sdk.paused = true; toggleIcon.firstChild.setAttribute('d', ICON_PLAY); return; }
    var t = st.track_window.current_track;
    playerBox.hidden = false; embedWrap.hidden = true; updateBar();
    npTitle.textContent = t.name || '';
    npSub.textContent = (t.artists || []).map(function (a) { return a.name; }).join(', ');
    var art = pickArt(t.album && t.album.images);
    if (art) { npArt.src = art; npArt.hidden = false; } else { npArt.hidden = true; npArt.removeAttribute('src'); }
    sdk.cur = curFor(t); paintPlayerStars();
    sdk.pos = st.position || 0; sdk.dur = st.duration || 0; sdk.at = Date.now(); sdk.paused = !!st.paused;
    toggleIcon.firstChild.setAttribute('d', sdk.paused ? ICON_PLAY : ICON_PAUSE);
    toggleBtn.setAttribute('aria-label', sdk.paused ? 'Play' : 'Pause');
    clearInterval(sdk.timer);
    drawProgress();
    if (!sdk.paused) sdk.timer = setInterval(drawProgress, 500);
  }
  toggleBtn.addEventListener('click', function () { if (sdk.player) sdk.player.togglePlay(); });
  $('#prev').addEventListener('click', function () { if (sdk.player) sdk.player.previousTrack(); });
  $('#next').addEventListener('click', function () { if (sdk.player) sdk.player.nextTrack(); });

  /* Play the chosen song, then carry on through the rest of that release. */
  function playFrom(tr) {
    var id = tr.dataset.id, title = tr.querySelector('.title').textContent;
    sdk.playArtist = state.artist ? state.artist.id : '';
    var list = state.tracks[tr.closest('.album').dataset.id] || [];
    var at = -1;
    list.forEach(function (t, i) { if (t.id === id) at = i; });
    var uris = (at >= 0 ? list.slice(at) : [{ uri: 'spotify:track:' + id }]).map(function (t) { return t.uri; });
    if (sdk.player) { try { sdk.player.activateElement(); } catch (e) {} }   // must happen inside the tap
    if (sdk.state === 'noscope') return embedTrack(id, title, 'Full songs need you to reconnect Spotify.');
    if (sdk.state === 'account') return embedTrack(id, title, 'Full songs need Spotify Premium.');
    if (sdk.state === 'failed' || sdk.state === 'idle') return embedTrack(id, title, 'Full-song player isn\u2019t available in this browser.');
    note('Starting the player\u2026'); playerBox.hidden = true;
    waitReady(8000).then(function (ok) {
      if (!ok) { embedTrack(id, title, 'The full-song player didn\u2019t start.'); return; }
      return client.startPlayback(sdk.deviceId, uris).then(showPlayer, function (e) {
        embedTrack(id, title, 'Spotify wouldn\u2019t start full playback (' + errMsg(e) + ').');
      });
    });
  }

  // ----- playlist and copy -----
  var pending = null;
  makeBtn.addEventListener('click', function () {
    var favs = currentFavs();
    var withUri = favs.filter(function (f) { return f.u; });
    var missing = favs.length - withUri.length;
    pending = withUri;
    var name = plName.value.trim() || (state.artist.name + ' favourites');
    var txt = 'Create the private playlist \u201c' + name + '\u201d with ' + withUri.length + ' songs?';
    if (missing) txt += ' ' + missing + ' rated song' + (missing === 1 ? ' is' : 's are') + ' not in the releases you have opened, so ' + (missing === 1 ? 'it' : 'they') + ' will be left out. Open its release to include ' + (missing === 1 ? 'it' : 'them') + '.';
    if (!withUri.length) { say('err', 'Open the releases your rated songs are on, so the site can find them on Spotify.', favStatus); return; }
    confirmText.textContent = txt; confirmBox.hidden = false; say('info', '', favStatus);
  });
  $('#confirmNo').addEventListener('click', function () { confirmBox.hidden = true; });
  $('#confirmYes').addEventListener('click', function () {
    if (!pending || !pending.length) return;
    var items = pending, name = plName.value.trim() || (state.artist.name + ' favourites');
    confirmBox.hidden = true; makeBtn.disabled = true;
    say('info', 'Creating the playlist\u2026', favStatus);
    var created = null;
    client.createPlaylist(name, 'Favourites rated at ' + minLabel() + '.').then(function (pl) {
      created = pl;
      return client.addItems(pl.id, items.map(function (f) { return f.u; }));
    }).then(function () {
      favStatus.textContent = ''; favStatus.classList.remove('err'); favStatus.classList.add('ok');
      favStatus.append(document.createTextNode('Created with ' + items.length + ' songs. '));
      var url = created && created.external_urls && created.external_urls.spotify;
      if (url && url.indexOf('https://open.spotify.com/') === 0) favStatus.append(el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: 'Open it in Spotify' }));
    }).catch(function (e) {
      var msg = errMsg(e);
      if (created) msg = 'The playlist was created but adding songs failed: ' + msg + ' Check your Spotify library before trying again.';
      say('err', msg, favStatus);
    }).then(function () { makeBtn.disabled = false; });
  });
  copyBtn.addEventListener('click', function () {
    var favs = currentFavs();
    if (!favs.length) return;
    var text = favs.map(function (f) { return state.artist.name + ' \u2013 ' + f.t; }).join('\n');
    function fallback() { copyBox.value = text; copyWrap.hidden = false; copyBox.focus(); copyBox.select(); say('info', 'Copy the list from the box below.', favStatus); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { copyWrap.hidden = true; say('ok', 'Copied ' + favs.length + ' songs.', favStatus); }, fallback);
    } else fallback();
  });

  // ----- boot -----
  function boot() {
    if (clientId) makeClient();
    function finish() {
      showSection();
      if (clientId && client.isLoggedIn()) setupSdk();
      if (clientId && client.isLoggedIn()) {
        route();
      } else if (clientId) say('info', 'Connect Spotify to begin.');
      else say('info', 'Set up your Spotify app to begin.');
    }
    if (clientId && window.location.search) {
      client.finishLogin(window.location.search).then(function (did) {
        if (did || /[?&](code|error)=/.test(window.location.search)) history.replaceState(null, '', window.location.pathname);
        finish();
      }, function (e) {
        history.replaceState(null, '', window.location.pathname);
        finish(); say('err', errMsg(e));
      });
    } else finish();
  }
  boot();
})();
