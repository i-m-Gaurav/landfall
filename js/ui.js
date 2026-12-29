/* Landfall interface: wires the page to the game and the globe. */
(function (LF) {
  'use strict';
  var Game = LF.game, Globe = LF.globe;
  var $ = function (id) { return document.getElementById(id); };
  var esc = LF.esc;
  var options = [], active = -1;
  var lastOutcome = null;
  var clock = null, resetArmed = false, keepOpenUntil = 0;
  var lastGuessAt = Date.now(), STUCK_MS = 5000;   // learning: hover hints wake up after this long without a guess

  function start(carried) {
    LF.load().then(function () {
      Game.boot(carried);
      Globe.init($('globe'), { onHover: onHover, onView: onView, onPick: onPick });
      $('loading').hidden = true;
      buildRegions();
      bind();
      applyPalette();
      renderAll();
      frame(0);
      if (window.claude && claude.hot && claude.hot.snapshot) claude.hot.snapshot(function () { return Game.snapshot(); });
      if (!LF.store.get('seenHelp', false)) { LF.store.set('seenHelp', true); openDialog('dlg-help'); }
    }).catch(function (err) {
      $('loading').textContent = 'The map could not be loaded. Reload the page to try again.';
      if (window.console) console.error(err);
    });
  }

  /* ---------- static parts ---------- */
  function buildRegions() {
    $('regions').innerHTML = LF.REGIONS.map(function (r) {
      return '<button type="button" data-region="' + esc(r.id) + '" id="region-' + r.id.toLowerCase().replace(/\s+/g, '-') + '">' +
        esc(r.name) + ' <small>' + LF.pools[r.id].length + '</small></button>';
    }).join('') + '<span class="regions-note">Pick more than one continent to play them together</span>';
  }

  function applyPalette() {
    var safe = Game.settings.safe, pal = LF.PALETTES[safe ? 'safe' : 'warm'];
    if (pal.found) document.documentElement.style.setProperty('--found', pal.found);
    else document.documentElement.style.removeProperty('--found');
    var css = LF.rampCSS(safe ? 'safe' : 'warm');
    Array.prototype.forEach.call(document.querySelectorAll('.ramp'), function (el) { el.style.background = css; });
    Globe.refreshColors();
  }

  /* ---------- rendering ---------- */
  function noun(plural) {
    var cap = Game.settings.type === 'capital';
    return plural ? (cap ? 'capitals' : 'countries') : (cap ? 'capital' : 'country');
  }
  function regionName() {
    var r = Game.settings.region;
    return r === 'world' ? 'the world' : LF.regionName(r);
  }
  function dist(km) { return LF.fmtDist(km, Game.settings.miles); }
  function cssColor(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function namedColor() { return cssColor('--found') || cssColor('--accent'); }
  function missedColor() { return LF.heat(0.5, Game.settings.safe ? 'safe' : 'warm'); }

  function renderAll() {
    var set = Game.settings, s = Game.session, learn = Game.isLearn(), route = Game.isRoute(), click = Game.isClick();
    press('[data-type]', 'type', set.type);
    press('[data-cadence]', 'cadence', set.cadence);
    var parts = LF.regionParts(set.region);
    Array.prototype.forEach.call(document.querySelectorAll('[data-region]'), function (b) {
      var on = b.dataset.region === 'world' ? !parts.length : parts.indexOf(b.dataset.region) >= 0;
      b.setAttribute('aria-pressed', String(on));
    });
    press('[data-sort]', 'sort', set.sort);

    // eyebrow
    var bits = [];
    if (route) {
      bits.push('Route');
      bits.push(s.guesses.length + ' of ' + Game.routeLimit() + ' guesses used');
    } else if (learn) {
      bits.push('Learning');
      bits.push(s.guesses.length + ' of ' + Game.pool().length + ' named');
    } else if (set.cadence === 'daily') {
      bits.push('Daily');
      bits.push(new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }));
    } else {
      var dp = Game.deckProgress(Game.deckType(), set.region);
      bits.push(click ? 'Click' : 'Unlimited');
      bits.push(dp.seen + ' of ' + dp.total + ' this round');
      if (s.review) bits.push('one you missed');
    }
    $('eyebrow').textContent = bits.join(' · ');

    $('headline').textContent = route ? (s.done === 'won' ? 'You made it across.'
        : s.done ? 'Here is a way across.'
        : 'Travel from ' + LF.byId[s.a].name + ' to ' + LF.byId[s.b].name)
      : learn ? (s.done === 'won' ? 'Every one named. Well done.'
        : s.done ? 'Here are the ones you missed.'
        : 'Name every ' + noun() + ' in ' + regionName())
      : s.done === 'won' ? 'Landfall. You found it.'
      : s.done ? 'Here is the answer.'
      : click ? 'Click on ' + LF.byId[s.target].name
      : 'Find the mystery ' + noun() + (set.region === 'world' ? '' : ' in ' + regionName());

    $('guess').placeholder = set.type === 'capital' ? 'Type a capital city' : 'Type a country';
    $('guess').disabled = !!s.done;
    $('guess-go').disabled = !!s.done;
    $('guess-form').hidden = !!s.done || click;
    $('globe').classList.toggle('picking', click && !s.done);
    document.querySelector('.hints-label').textContent = click ? 'Can\'t place it?' : 'Stuck?';
    $('hints').hidden = !!s.done;
    $('give-up').textContent = route ? 'Show a way across' : click ? 'Show me where it is' : learn ? 'Show the ones I missed' : 'Show the answer';
    document.querySelector('.legend').hidden = learn || route;
    document.querySelector('.guesses-head .seg').hidden = learn || route;

    renderStatus();
    renderHints();
    renderResult();
    renderGuesses();
    renderGlobe();
    $('legend-far').textContent = dist(Game.far);
  }

  function press(sel, key, value) {
    Array.prototype.forEach.call(document.querySelectorAll(sel), function (b) {
      b.setAttribute('aria-pressed', String(b.dataset[key] === value));
    });
  }

  function renderStatus() {
    var s = Game.session, set = Game.settings, el = $('status');
    if (s.done) { el.textContent = ''; return; }
    if (Game.isRoute()) {
      var need = Game.routeNeed(), rl = Game.routeLeft();
      if (!s.guesses.length) {
        el.textContent = 'Name the countries that join them, border to border. The shortest way needs ' + need +
          (need === 1 ? ' country' : ' countries') + ' in between. You have ' + rl + ' guesses.';
        return;
      }
      var rg = s.guesses[s.guesses.length - 1], kind = Game.routeKind(rg.id);
      var rh = '<b>' + esc(LF.label(s.type, rg.id)) + '</b> ' +
        (kind === 'best' ? 'is on a shortest way across.' : kind === 'near' ? 'is a detour, but not far off.' : 'does not help.') +
        (Game.routeLinked()[rg.id] ? '' : ' It is grey because it does not touch your chain yet.') +
        ' ' + rl + (rl === 1 ? ' guess left.' : ' guesses left.');
      var rsay = LF.say && LF.say[rg.id];
      if (rsay) rh += '<span class="say">Say it: <b>' + esc(rsay) + '</b>' + speaker(rg.id) + '</span>';
      el.innerHTML = rh;
      return;
    }
    if (Game.isLearn()) {
      var total = Game.pool().length, left = total - s.guesses.length;
      if (!s.guesses.length) {
        el.textContent = 'There are ' + total + ' ' + noun(true) + ' in ' + regionName() + '. Type each one you can name. There is no list to pick from.';
        return;
      }
      var lg = s.guesses[s.guesses.length - 1];
      var lh = '<b>' + esc(LF.label(s.type, lg.id)) + '</b> is on the map. ' + left + ' to go.';
      var lsay = s.type === 'country' && LF.say && LF.say[lg.id];
      if (lsay) lh += '<span class="say">Say it: <b>' + esc(lsay) + '</b>' + speaker(lg.id) + '</span>';
      el.innerHTML = lh;
      return;
    }
    if (Game.isClick()) {
      var target = esc(LF.byId[s.target].name);
      if (!s.guesses.length) {
        el.textContent = 'The borders are hidden. Click the spot on the globe where you think it is. Drag to turn the globe.';
        return;
      }
      var cg = s.guesses[s.guesses.length - 1], co = lastOutcome && lastOutcome.id === cg.id ? lastOutcome : null;
      var ch = 'That was <b>' + esc(LF.byId[cg.id].name) + '</b>. ' +
        (cg.d === 0 ? 'It touches ' + target + '.' : target + ' is ' + dist(cg.d) + ' from it.');
      if (co && co.trend === 'warmer') ch += ' Warmer.';
      if (co && co.trend === 'colder') ch += ' Colder.';
      el.innerHTML = ch;
      return;
    }
    if (!s.guesses.length) {
      el.textContent = 'One of ' + Game.pool().length + ' ' + noun(true) + ' in ' + regionName() + '. ' +
        (set.type === 'capital' ? 'Distance is measured city to city.' : 'Distance is measured edge to edge, so neighbours are 0 away.');
      return;
    }
    var g = s.guesses[s.guesses.length - 1], o = lastOutcome && lastOutcome.id === g.id ? lastOutcome : null;
    var html = '<b>' + esc(LF.label(s.type, g.id)) + '</b> ';
    html += g.d === 0 && s.type === 'country' ? 'touches the answer' : 'is ' + dist(g.d) + ' away';
    html += '.';
    if (o && o.trend === 'warmer') html += ' Warmer.';
    if (o && o.trend === 'colder') html += ' Colder.';
    if (o && o.closest && s.guesses.length > 1) html += ' Your closest yet.';
    // one line on how to say the country just guessed
    var say = s.type === 'country' && LF.say && LF.say[g.id];
    if (say) html += '<span class="say">Say it: <b>' + esc(say) + '</b>' + speaker(g.id) + '</span>';
    el.innerHTML = html;
  }

  function renderHints() {
    var s = Game.session;
    $('hint-buttons').innerHTML = Game.hintKinds().map(function (k) {
      return '<button type="button" data-hint="' + k + '"' + (s.hints.indexOf(k) >= 0 ? ' disabled' : '') + '>' + Game.HINT_NAMES[k] + '</button>';
    }).join('');
    if (Game.isLearn()) {
      $('hint-list').innerHTML = s.done ? '' : '<li>Can\'t remember one? Wait 5 seconds, then point at a ' + noun() +
        ' next to one you have named. Its first letter will show on the map.</li>';
      return;
    }
    $('hint-list').innerHTML = s.hints.map(function (k) { return '<li>' + esc(Game.hintText(k)) + '</li>'; }).join('');
  }

  function renderResult() {
    var s = Game.session, set = Game.settings, el = $('result');
    stopClock();
    if (!s.done) { el.hidden = true; el.innerHTML = ''; return; }
    if (Game.isRoute()) { renderRouteResult(el); return; }
    if (Game.isLearn()) { renderLearnResult(el); return; }
    var c = LF.byId[s.target], n = s.guesses.length, m = Game.modeStats();
    var tries = Game.isClick() ? (n === 1 ? ' click' : ' clicks') : (n === 1 ? ' guess' : ' guesses');
    var kicker = (s.done === 'won' ? 'Found in ' : 'Shown after ') + n + tries;
    if (s.hints.length) kicker += ' · ' + s.hints.length + (s.hints.length === 1 ? ' hint' : ' hints');
    var borders = (c.neighbors || []).map(function (id) { return LF.byId[id] ? LF.byId[id].name : null; }).filter(Boolean).sort();
    var facts = '';
    if (set.type === 'country' && LF.say && LF.say[c.id]) facts += '<dt>Say it</dt><dd>' + esc(LF.say[c.id]) + speaker(c.id) + '</dd>';
    facts += set.type === 'capital' ? row('Country', c.name) : row('Capital', c.capital.name);
    facts += row('Continent', c.continent);
    facts += row('Borders', borders.length ? borders.join(', ') : 'No land borders');
    var line = '';
    if (s.done === 'won') {
      if (s.record) line = 'A new best for this mode.';
      else if (m.won > 1) line = 'Your average here is ' + (m.sum / m.won).toFixed(1) + (Game.isClick() ? ' clicks' : ' guesses') + '. Your best is ' + m.best + '.';
      if (set.cadence === 'daily' && Game.liveStreak(m) > 1) line += (line ? ' ' : '') + 'Daily streak: ' + Game.liveStreak(m) + ' days.';
    } else {
      line = 'Have a look at where it sits and what it touches. It will come round again.';
    }
    var actions = '';
    if (set.cadence === 'unlimited' || set.cadence === 'click') {
      actions += '<button type="button" class="btn" id="next-game">Next ' + noun() + '</button>';
    } else {
      actions += '<button type="button" class="btn" id="go-unlimited">Keep playing in Unlimited</button>';
    }
    actions += '<button type="button" class="btn ghost" id="copy-result">Copy result</button>';
    if (set.cadence === 'daily' && s.date !== LF.dateKey()) actions += '<button type="button" class="btn ghost" id="new-daily">Play today\'s puzzle</button>';
    else if (set.cadence === 'daily') actions += '<span class="next-in" id="next-in"></span>';
    el.innerHTML = '<p class="kicker">' + esc(kicker) + '</p><h2>' + esc(LF.label(s.type, c.id)) + '</h2>' +
      '<dl class="facts">' + facts + '</dl>' + (line ? '<p class="line">' + esc(line) + '</p>' : '') +
      '<div class="actions">' + actions + '</div>';
    el.hidden = false;
    if (set.cadence === 'daily') startClock();
  }
  function row(k, v) { return '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>'; }
  var ROUTE_WORD = { best: 'on route', near: 'detour', off: 'no help' };
  // start, end, and everything filled in between
  function routeColors() {
    return Game.settings.safe ? { a: '#d55e00', b: '#009e73', mid: '#f7e9a0', loose: '#9aa3a8' } : { a: '#d7252b', b: '#2e9e5b', mid: '#f7e9a0', loose: '#9aa3a8' };
  }
  function chain(ids) {
    var s = Game.session;
    return [s.a].concat(ids, [s.b]).map(function (id) { return LF.byId[id].name; }).join(' → ');
  }
  function renderRouteResult(el) {
    var s = Game.session, n = s.guesses.length, need = Game.routeNeed(), made = Game.routeMade();
    var kicker = s.done === 'won' ? 'Crossed in ' + n + (n === 1 ? ' guess' : ' guesses') : s.out ? 'Out of guesses' : 'Shown after ' + n + (n === 1 ? ' guess' : ' guesses');
    var facts = '';
    if (made) facts += row('Your way', chain(made));
    if (!made || made.length > need) facts += row('Shortest', chain(Game.routeShortest()));
    var line = s.done !== 'won' ? 'The way across is drawn on the map. Borders are back so you can see how they join.'
      : n === need ? 'That is the shortest way there is, with no wasted guesses.'
      : made.length === need ? 'You found a shortest way. It can be done in ' + need + (need === 1 ? ' guess.' : ' guesses.')
      : 'The shortest way needs only ' + need + (need === 1 ? ' country' : ' countries') + ' in between.';
    el.innerHTML = '<p class="kicker">' + esc(kicker) + '</p><h2>' + esc(LF.byId[s.a].name + ' → ' + LF.byId[s.b].name) + '</h2>' +
      '<dl class="facts">' + facts + '</dl><p class="line">' + esc(line) + '</p>' +
      '<div class="actions"><button type="button" class="btn" id="next-game">Next route</button>' +
      '<button type="button" class="btn ghost" id="copy-result">Copy result</button></div>';
    el.hidden = false;
  }
  function renderLearnResult(el) {
    var s = Game.session, total = Game.pool().length, n = s.guesses.length;
    var missed = Game.remaining().map(function (id) { return LF.label(s.type, id); }).sort();
    var html = '<p class="kicker">' + (s.done === 'won' ? 'All ' + total + ' named' : 'Named ' + n + ' of ' + total) + '</p>' +
      '<h2>' + esc(LF.regionName(s.region)) + '</h2>';
    if (missed.length) html += '<dl class="facts">' + row('Missed', missed.join(', ')) + '</dl>' +
      '<p class="line">The ones you missed are named on the map in a second colour. Have a look, then try again.</p>';
    else html += '<p class="line">You named every ' + noun() + ' in ' + esc(regionName()) + '.</p>';
    html += '<div class="actions"><button type="button" class="btn" id="next-game">Start again</button>' +
      '<button type="button" class="btn ghost" id="copy-result">Copy result</button></div>';
    el.innerHTML = html;
    el.hidden = false;
  }

  /* ---------- saying a name out loud ---------- */
  var synth = window.speechSynthesis && window.SpeechSynthesisUtterance ? window.speechSynthesis : null;
  // names a speech voice would otherwise read wrongly
  var SPOKEN = { CD: 'D R Congo' };
  function speaker(id) {
    if (!synth) return '';
    return ' <button type="button" class="speak" data-speak="' + esc(id) + '" aria-label="Hear ' + esc(LF.byId[id].name) + ' said out loud" title="Hear it">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9.5v5h3.5L11 18.5v-13L6.5 9.5z" fill="currentColor"/>' +
      '<path d="M14.5 8.5a5 5 0 0 1 0 7M17 5.5a9 9 0 0 1 0 13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>';
  }
  // English voices, the likeliest to work first. A browser's default voice can be a
  // silent one (Linux without a speech engine), so each is tried in turn.
  function voiceOrder() {
    var all = synth.getVoices().filter(function (v) { return /^en([-_]|$)/i.test(v.lang); });
    function score(v) {
      var l = v.lang.replace('_', '-').toLowerCase();
      return (/google/i.test(v.name) ? 0 : 10) + (l === 'en-gb' ? 0 : l === 'en-us' ? 1 : 2);
    }
    all.sort(function (x, y) { return score(x) - score(y); });
    return all.slice(0, 3).concat([null]);       // null: whatever the browser picks itself
  }
  var speakTurn = 0, speaking = null;            // the utterance is kept so it is not thrown away mid-word
  function speak(id) {
    var c = LF.byId[id];
    if (!synth || !c) return;
    var text = SPOKEN[id] || c.name, order = voiceOrder(), i = 0, turn = ++speakTurn;
    function attempt() {
      if (turn !== speakTurn) return;
      if (i >= order.length) { note('This browser has no working voice to read the name out.'); return; }
      var v = order[i++], u = new SpeechSynthesisUtterance(text), started = false;
      if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-GB';
      u.rate = 0.85;
      var timer = setTimeout(function () {       // never started: give up on this voice
        if (started || turn !== speakTurn) return;
        u.onerror = null; synth.cancel(); setTimeout(attempt, 150);
      }, 3500);
      u.onstart = function () { started = true; clearTimeout(timer); };
      u.onend = function () { clearTimeout(timer); };
      u.onerror = function (e) {
        clearTimeout(timer);
        if (turn !== speakTurn || e.error === 'interrupted' || e.error === 'canceled') return;
        setTimeout(attempt, 150);
      };
      speaking = u;
      if (synth.paused) synth.resume();
      synth.speak(u);
    }
    // speaking straight after cancel() is dropped by Chrome, so leave a short gap
    if (synth.speaking || synth.pending) { synth.cancel(); setTimeout(attempt, 150); }
    else attempt();
  }
  if (synth) { synth.getVoices(); if (synth.addEventListener) synth.addEventListener('voiceschanged', function () { synth.getVoices(); }); }
  function onSpeak(e) {
    var b = e.target.closest('[data-speak]');
    if (b) speak(b.dataset.speak);
  }

  function renderGuesses() {
    var s = Game.session, set = Game.settings, list = s.guesses.map(function (g, i) { return { id: g.id, d: g.d, n: i + 1 }; });
    var latest = list.length ? list[list.length - 1].id : null;
    $('guesses-head').querySelector('h2').firstChild.nodeValue = Game.isClick() ? 'Clicks ' : 'Guesses ';
    if (Game.isLearn() || Game.isRoute()) {
      var isRoute = Game.isRoute();
      list.reverse();
      $('guesses-head').hidden = !list.length;
      $('guess-count').textContent = list.length ? '(' + list.length + ' of ' + (isRoute ? Game.routeLimit() : Game.pool().length) + ')' : '';
      var col = namedColor(), linked = isRoute ? Game.routeLinked() : null;
      $('guesses').innerHTML = list.map(function (g) {
        var sub = s.type === 'capital' ? '<small>' + esc(LF.byId[g.id].name) + '</small>' : '';
        var kind = isRoute ? Game.routeKind(g.id) : null;
        return '<li class="' + (g.id === latest && !s.done ? 'latest' : '') + '">' +
          '<span class="n">' + g.n + '</span><span class="sw" style="background:' + (isRoute ? (linked[g.id] ? routeColors().mid : routeColors().loose) : col) + '"></span>' +
          '<button type="button" class="nm" data-fly="' + g.id + '">' + esc(LF.label(s.type, g.id)) + sub + '</button>' +
          '<span class="km">' + (isRoute ? ROUTE_WORD[kind] + (linked[g.id] ? '' : ' · not joined') : '') + '</span></li>';
      }).join('');
      $('empty').textContent = list.length || s.done ? '' : isRoute ? 'No guesses yet. Think about which countries lie between the two.'
        : 'Nothing named yet. Start with any ' + noun() + ' you know.';
      return;
    }
    if (set.sort === 'near') list.sort(function (a, b) { return a.d - b.d || a.n - b.n; });
    else list.reverse();
    $('guesses-head').hidden = !list.length;
    $('guess-count').textContent = list.length ? '(' + list.length + ')' : '';
    $('guesses').innerHTML = list.map(function (g) {
      var hit = g.id === s.target, c = LF.byId[g.id];
      var sub = s.type === 'capital' ? '<small>' + esc(c.name) + '</small>' : '';
      var tag = !hit && g.d === 0 && s.type === 'country' ? '<span class="tag">borders</span>' : '';
      return '<li class="' + (hit ? 'hit ' : '') + (g.id === latest && !s.done ? 'latest' : '') + '">' +
        '<span class="n">' + g.n + '</span>' +
        '<span class="sw" style="background:' + (hit ? 'var(--found, var(--accent))' : Game.color(g.d)) + '"></span>' +
        '<button type="button" class="nm" data-fly="' + g.id + '">' + esc(LF.label(s.type, g.id)) + tag + sub + '</button>' +
        '<span class="km">' + (hit ? 'found' : dist(g.d)) + '</span></li>';
    }).join('');
    $('empty').textContent = list.length || s.done ? '' : Game.isClick() ? 'No clicks yet. A wrong click is filled in, named, and shows how far off it was.' : 'No guesses yet. Start anywhere: your first guess tells you how far off you are.';
  }

  function renderGlobe() {
    var s = Game.session, set = Game.settings, fills = {}, names = {}, pool = null;
    if (Game.isRoute()) {
      var rc = routeColors(), joined = Game.routeLinked();
      fills[s.a] = rc.a; fills[s.b] = rc.b;
      names[s.a] = LF.byId[s.a].name; names[s.b] = LF.byId[s.b].name;
      s.guesses.forEach(function (g) { fills[g.id] = joined[g.id] ? rc.mid : rc.loose; names[g.id] = LF.byId[g.id].name; });
      if (s.done) (Game.routeMade() || Game.routeShortest()).forEach(function (id) {
        if (!joined[id]) { fills[id] = rc.mid; names[id] = LF.byId[id].name; }
      });
    } else if (Game.isLearn()) {
      var named = namedColor(), miss = missedColor();
      s.guesses.forEach(function (g) { fills[g.id] = named; names[g.id] = LF.label(s.type, g.id); });
      if (s.done) Game.remaining().forEach(function (id) { fills[id] = miss; names[id] = LF.label(s.type, id); });
    } else {
      s.guesses.forEach(function (g) { fills[g.id] = Game.color(g.d); names[g.id] = LF.label(s.type, g.id); });
      if (s.done) names[s.target] = LF.label(s.type, s.target);
    }
    if (set.region !== 'world') { pool = {}; Game.pool().forEach(function (id) { pool[id] = true; }); }
    Globe.set({ type: s.type, pool: pool, region: set.region, fills: fills, found: s.done && s.target ? s.target : null, blank: Game.isRoute() && !s.done, noBorders: Game.isClick() && !s.done, labels: set.labels, names: names });
  }

  // Point the globe at the region, or at the answer once the game is over.
  function frame(ms) {
    var s = Game.session, view = LF.regionView(Game.settings.region);
    if (Game.isRoute()) {
      // both ends in view
      var pa = LF.byId[s.a].centroid, pb = LF.byId[s.b].centroid, half = Math.min(Math.PI / 2, d3.geoDistance(pa, pb) / 2);
      Globe.flyTo(d3.geoInterpolate(pa, pb)(0.5), Math.max(1, Math.min(4.5, 0.55 / Math.sin(Math.max(0.05, half)))), ms);
      return;
    }
    if (s.done && s.target) Globe.flyTo(LF.point(s.type, s.target), Math.max(view[2], Math.min(Globe.zoomFor(s.target), 5)), ms);
    else Globe.flyTo([view[0], view[1]], view[2], ms);
  }

  /* ---------- guessing ---------- */
  function submit(id) {
    var s = Game.session, out = Game.guess(id);
    closeSuggest();
    if (out.error === 'endpoint') { note(esc(LF.label(s.type, id)) + ' is one end of the route. Name the countries in between.'); return; }
    if (out.error === 'repeat') { note(esc(LF.label(s.type, id)) + ' is already on your list.'); return; }
    if (out.error === 'outside') { note(esc(LF.label(s.type, id)) + ' is not in ' + esc(regionName()) + '.'); return; }
    if (out.error) return;
    lastOutcome = out;
    lastGuessAt = Date.now();
    onHover(null);
    $('guess').value = ''; note('');
    renderAll();
    var c = LF.byId[id];
    if (out.complete) {
      frame(900);
      var again = $('next-game');
      if (again) again.focus({ preventScroll: true });
    } else if (out.hit) {
      Globe.flyTo(LF.point(s.type, id), Math.min(Globe.zoomFor(id), 5), 900);
      Globe.pulse();
      var btn = $('next-game') || $('copy-result');
      if (btn) btn.focus({ preventScroll: true });
    } else if (Game.settings.spin && !Game.isClick()) {
      var z = c.tiny && s.type === 'country' && Globe.getZoom() < 3.5 ? 3.5 : null;
      Globe.flyTo(LF.point(s.type, id), z, 700);
    }
  }

  function note(html) { $('form-note').innerHTML = html; }

  function onSubmit(e) {
    e.preventDefault();
    var s = Game.session, text = $('guess').value.trim();
    if (s.done) return;
    if (active >= 0 && options[active]) { choose(options[active].id); return; }
    if (!text) { note('Type a ' + noun() + ' first.'); return; }
    if (Game.isLearn()) {
      // no list to pick from here: the whole name (or a known other name) has to be typed
      var exact = LF.search(s.type, Game.pool(), text, 8);
      if (exact.length && exact[0].rank < 1) choose(exact[0].id);
      else explainMiss(text);
      return;
    }
    var found = LF.search(s.type, Game.pool(), text, 8);
    if (found.length && (found[0].rank < 1 || found.length === 1)) { submit(found[0].id); return; }
    if (found.length) { note('Pick one from the list.'); showSuggest(found); keepOpenUntil = Date.now() + 400; $('guess').focus({ preventScroll: true }); return; }
    explainMiss(text);
  }
  function choose(id) {
    if (Game.hasGuessed(id)) { note(esc(LF.label(Game.session.type, id)) + ' is already on your list.'); return; }
    submit(id);
  }

  function explainMiss(text) {
    var s = Game.session, other = s.type === 'capital' ? 'country' : 'capital';
    var near = LF.nearestSpelling(s.type, Game.pool(), text);
    if (near) {
      note('No match. Did you mean <button type="button" data-mean="' + near + '">' + esc(LF.label(s.type, near)) + '</button>?');
      return;
    }
    var elsewhere = LF.exactIn(s.type, text);
    if (elsewhere && s.region !== 'world') { note(esc(LF.label(s.type, elsewhere)) + ' is not in ' + esc(regionName()) + '. Only places in ' + esc(regionName()) + ' count in this mode.'); return; }
    var wrongKind = LF.exactIn(other, text);
    if (wrongKind) {
      note(s.type === 'capital' ? 'That is a country. This mode wants its capital city.' : 'That is a capital city. This mode wants the country.');
      return;
    }
    note('No ' + noun() + ' by that name. Check the spelling.');
  }

  /* ---------- suggestions ---------- */
  function onInput() {
    var text = $('guess').value;
    note('');
    if (!text.trim() || Game.isLearn()) { closeSuggest(); return; }
    showSuggest(LF.search(Game.session.type, Game.pool(), text, 8));
  }
  function showSuggest(list) {
    var s = Game.session, box = $('suggest');
    options = list; active = -1;
    if (!list.length) { closeSuggest(); return; }
    box.innerHTML = list.map(function (o, i) {
      var used = Game.hasGuessed(o.id);
      var sub = used ? 'guessed' : s.type === 'capital' ? LF.byId[o.id].name : '';
      return '<li role="option" id="opt-' + i + '" data-i="' + i + '" aria-selected="false"' + (used ? ' aria-disabled="true"' : '') + '>' +
        '<span>' + esc(o.label) + '</span>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</li>';
    }).join('');
    box.hidden = false;
    $('guess').setAttribute('aria-expanded', 'true');
  }
  function closeSuggest() {
    options = []; active = -1;
    $('suggest').hidden = true; $('suggest').innerHTML = '';
    $('guess').setAttribute('aria-expanded', 'false');
    $('guess').removeAttribute('aria-activedescendant');
  }
  function setActive(i) {
    if (!options.length) return;
    active = (i + options.length) % options.length;
    Array.prototype.forEach.call($('suggest').children, function (li, j) {
      li.setAttribute('aria-selected', String(j === active));
      if (j === active) li.scrollIntoView({ block: 'nearest' });
    });
    $('guess').setAttribute('aria-activedescendant', 'opt-' + active);
  }
  function onKey(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!options.length) onInput(); else setActive(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active < 0 ? options.length - 1 : active - 1); }
    else if (e.key === 'Escape') { closeSuggest(); }
  }

  /* ---------- globe callbacks ---------- */
  var tipFor = null;
  function onHover(id, x, y) {
    var s = Game.session, tip = $('tip');
    var show = id && (s.done || Game.hasGuessed(id) || id === s.a || id === s.b);
    // learning: after a while without a guess, an unnamed neighbour of a named place gives up its first letter
    var letter = !show && id && Date.now() - lastGuessAt >= STUCK_MS ? Game.neighbourLetter(id) : null;
    if (letter) {
      if (x == null) return;
      if (tipFor !== id + '?') { tip.textContent = 'Starts with ' + letter; tipFor = id + '?'; }
      tip.style.left = x + 'px'; tip.style.top = y + 'px'; tip.hidden = false;
      return;
    }
    if (!show) { tip.hidden = true; tipFor = null; return; }
    if (x == null) return;
    if (tipFor !== id) {
      var g = s.guesses.filter(function (q) { return q.id === id; })[0];
      var text = LF.label(s.type, id);
      if (s.type === 'capital') text += ', ' + LF.byId[id].name;
      if (id !== s.target && g && s.target) text += ' · ' + dist(g.d);
      tip.textContent = text; tipFor = id;
    }
    tip.style.left = x + 'px'; tip.style.top = y + 'px'; tip.hidden = false;
  }
  // Click mode: a tap on the globe is the guess.
  function onPick(id) {
    var s = Game.session;
    if (!Game.isClick() || s.done) return;
    if (!id) { $('status').textContent = 'Nothing to pick there. Click on land' + (Game.settings.region === 'world' ? '.' : ' in ' + regionName() + '.'); return; }
    if (Game.hasGuessed(id)) { $('status').innerHTML = 'You already tried <b>' + esc(LF.byId[id].name) + '</b>.'; return; }
    submit(id);
  }
  function onView(lon, lat, zoom) {
    var la = Math.abs(lat).toFixed(0) + '°' + (lat >= 0 ? 'N' : 'S'), lo = Math.abs(lon).toFixed(0) + '°' + (lon >= 0 ? 'E' : 'W');
    $('readout').textContent = la + ' ' + lo + '  ×' + zoom.toFixed(1);
  }

  /* ---------- daily clock ---------- */
  function startClock() {
    function tick() {
      var el = $('next-in');
      // past midnight: keep the result on screen and offer the new puzzle
      if (el && Game.session.date !== LF.dateKey()) { renderResult(); return; }
      if (!el) return;
      var now = new Date(), end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      var sec = Math.max(0, Math.floor((end - now) / 1000));
      var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), ss = sec % 60;
      el.textContent = 'Next daily in ' + h + ':' + String(m).padStart(2, '0') + ':' + String(ss).padStart(2, '0');
    }
    tick(); clock = setInterval(tick, 1000);
  }
  function stopClock() { if (clock) { clearInterval(clock); clock = null; } }

  /* ---------- modes ---------- */
  function switchMode(patch) {
    var set = Game.settings;
    for (var k in patch) set[k] = patch[k];
    Game.saveSettings();
    lastOutcome = null;
    lastGuessAt = Date.now();
    $('guess').value = ''; note(''); closeSuggest();
    Game.open();
    renderAll();
    if (Game.routeFallback) note('There are no land routes inside ' + esc(Game.routeFallback) + ', so this one uses the whole world.');
    frame(700);
  }

  /* ---------- progress dialog ---------- */
  function renderStats() {
    var set = Game.settings, m = Game.modeStats(), html = '';
    var title = (set.cadence === 'route' ? 'Route' : set.cadence === 'click' ? 'Click' : set.cadence === 'learn' ? 'Learning' : set.cadence === 'daily' ? 'Daily' : 'Unlimited') + ' · ' + (set.type === 'capital' ? 'Capitals' : 'Countries') + ' · ' + LF.regionName(set.region);
    if (set.cadence === 'route') {
      html += '<h3>' + esc(title) + '</h3><div class="stat-grid">' + tile(Game.session.guesses.length, 'guesses used') +
        tile(Game.routeLeft(), 'left') + tile(Game.routeNeed(), 'shortest') + '</div>';
    } else if (set.cadence === 'learn') {
      var ln = Game.session.guesses.length, lt = Game.pool().length;
      html += '<h3>' + esc(title) + '</h3><div class="stat-grid">' + tile(ln, 'named') + tile(lt - ln, 'to go') + tile(lt, 'in all') + '</div>';
    } else html += '<h3>' + esc(title) + '</h3><div class="stat-grid">' +
      tile(m.played, 'played') + tile(m.won, 'found') +
      tile(m.won ? (m.sum / m.won).toFixed(1) : '–', set.cadence === 'click' ? 'average clicks' : 'average guesses') +
      (set.cadence === 'daily' ? tile(Game.liveStreak(m), 'day streak') : tile(m.best || '–', 'best')) + '</div>';
    if (set.cadence === 'unlimited' || set.cadence === 'click') {
      var dp = Game.deckProgress(Game.deckType(), set.region);
      html += '<p>Round ' + dp.round + ' of the shuffled deck: ' + dp.seen + ' of ' + dp.total + ' dealt. Nothing repeats until all ' + dp.total + ' have come up.</p>';
    }
    html += '<h3>' + (set.type === 'capital' ? 'Capitals' : 'Countries') + ' you have found</h3><div class="bars">';
    LF.REGIONS.forEach(function (r) {
      var total = LF.pools[r.id].length, got = Game.foundCount(set.type, r.id);
      html += '<div class="bar"><span>' + esc(r.name) + '</span><span class="track"><span class="fill" style="width:' + (100 * got / total).toFixed(1) + '%"></span></span><span class="num">' + got + '/' + total + '</span></div>';
    });
    html += '</div>';
    var hard = Game.hardest(set.type, 10);
    html += '<h3>Ones to practise</h3>';
    if (hard.length) {
      html += '<ul class="weak">' + hard.map(function (h) {
        var info = h.misses ? 'missed ' + h.misses + '×' : h.avg.toFixed(0) + ' guesses';
        return '<li>' + esc(LF.label(set.type, h.id)) + '<small>' + info + '</small></li>';
      }).join('') + '</ul>';
    } else {
      html += '<p>Nothing yet. Places you miss or take many guesses on will be listed here.</p>';
    }
    $('stats-body').innerHTML = html;
  }
  function tile(v, label) { return '<div class="stat"><b>' + v + '</b><span>' + label + '</span></div>'; }

  /* ---------- dialogs and settings ---------- */
  function openDialog(id) {
    var d = $(id);
    if (d.showModal) { if (!d.open) d.showModal(); } else d.setAttribute('open', '');
  }
  var TOGGLES = { 'set-miles': 'miles', 'set-labels': 'labels', 'set-spin': 'spin', 'set-safe': 'safe', 'set-review': 'review' };
  function syncSettings() {
    for (var id in TOGGLES) $(id).checked = !!Game.settings[TOGGLES[id]];
    resetArmed = false; $('reset-all').textContent = 'Erase my progress'; $('reset-note').textContent = '';
  }

  function bind() {
    $('guess-form').addEventListener('submit', onSubmit);
    $('guess').addEventListener('input', onInput);
    $('guess').addEventListener('keydown', onKey);
    $('guess').addEventListener('blur', function () {
      setTimeout(function () { if (Date.now() > keepOpenUntil && document.activeElement !== $('guess')) closeSuggest(); }, 150);
    });
    // mousedown keeps the focus in the box; the choice is made on click, so a
    // finger scrolling the list does not guess by accident
    $('suggest').addEventListener('mousedown', function (e) { e.preventDefault(); });
    $('suggest').addEventListener('click', function (e) {
      var li = e.target.closest('li'); if (!li) return;
      var o = options[+li.dataset.i]; if (o) choose(o.id);
    });
    $('form-note').addEventListener('click', function (e) {
      var b = e.target.closest('[data-mean]'); if (b) choose(b.dataset.mean);
    });

    document.querySelector('.switches').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      // routes and click are played with countries, so picking Capitals leaves them
      if (b.dataset.type && b.dataset.type !== Game.settings.type) switchMode(Game.isRoute() || Game.isClick() ? { type: b.dataset.type, cadence: 'unlimited' } : { type: b.dataset.type });
      if (b.dataset.cadence && b.dataset.cadence !== Game.settings.cadence) switchMode({ cadence: b.dataset.cadence });
    });
    $('regions').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      // World stands alone; continents switch on and off, so several can be played together
      var id = b.dataset.region, parts = LF.regionParts(Game.settings.region), at = parts.indexOf(id);
      if (id === 'world') parts = [];
      else if (at >= 0) parts.splice(at, 1);
      else parts.push(id);
      var next = LF.useRegion(LF.regionKey(parts));
      if (next && next !== Game.settings.region) switchMode({ region: next });
    });

    $('hint-buttons').addEventListener('click', function (e) {
      var b = e.target.closest('[data-hint]'); if (!b) return;
      Game.useHint(b.dataset.hint); renderHints();
      if (e.detail === 0) $('guess').focus({ preventScroll: true });   // keyboard users keep their place
    });
    $('give-up').addEventListener('click', function () {
      Game.reveal(); renderAll(); frame(900); Globe.pulse();
      lastGuessAt = Date.now();
      var nb = $('next-game') || $('go-unlimited'); if (nb) nb.focus({ preventScroll: true });
    });
    $('status').addEventListener('click', onSpeak);
    $('result').addEventListener('click', function (e) {
      onSpeak(e);
      var b = e.target.closest('button'); if (!b) return;
      if (b.id === 'next-game') { Game.next(); lastOutcome = null; lastGuessAt = Date.now(); renderAll(); frame(700); $('guess').focus({ preventScroll: true }); }
      if (b.id === 'go-unlimited') switchMode({ cadence: 'unlimited' });
      if (b.id === 'new-daily') switchMode({});
      if (b.id === 'copy-result') {
        var text = Game.shareText();
        var done = function (ok) { b.textContent = ok ? 'Copied' : 'Copy failed'; setTimeout(function () { b.textContent = 'Copy result'; }, 1600); };
        try { navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); }); } catch (err) { done(false); }
      }
    });
    $('guesses').addEventListener('click', function (e) {
      var b = e.target.closest('[data-fly]'); if (!b) return;
      var id = b.dataset.fly, c = LF.byId[id];
      Globe.flyTo(LF.point(Game.session.type, id), c.tiny && Globe.getZoom() < 3.5 ? 3.5 : null, 600);
    });
    document.querySelector('.guesses-head').addEventListener('click', function (e) {
      var b = e.target.closest('[data-sort]'); if (!b) return;
      Game.settings.sort = b.dataset.sort; Game.saveSettings(); press('[data-sort]', 'sort', b.dataset.sort); renderGuesses();
    });

    $('zoom-in').addEventListener('click', function () { Globe.zoomBy(1.5); });
    $('zoom-out').addEventListener('click', function () { Globe.zoomBy(1 / 1.5); });
    $('zoom-home').addEventListener('click', function () { frame(600); });

    $('open-help').addEventListener('click', function () { openDialog('dlg-help'); });
    $('open-stats').addEventListener('click', function () { renderStats(); openDialog('dlg-stats'); });
    $('open-settings').addEventListener('click', function () { syncSettings(); openDialog('dlg-settings'); });
    Array.prototype.forEach.call(document.querySelectorAll('dialog'), function (d) {
      d.addEventListener('click', function (e) { if (e.target === d) d.close(); });
    });
    Object.keys(TOGGLES).forEach(function (id) {
      $(id).addEventListener('change', function () {
        Game.settings[TOGGLES[id]] = $(id).checked; Game.saveSettings();
        if (id === 'set-safe') applyPalette();
        renderAll();
      });
    });
    $('reset-all').addEventListener('click', function () {
      if (!resetArmed) { resetArmed = true; $('reset-all').textContent = 'Press again to erase everything'; return; }
      LF.store.clear(); LF.store.set('seenHelp', true);
      Game.saveSettings(); Game.open(); lastOutcome = null;
      resetArmed = false; $('reset-all').textContent = 'Erase my progress'; $('reset-note').textContent = 'Progress erased.';
      renderAll(); frame(0);
    });

    // a new day starts a new daily puzzle, even if the tab was left open
    document.addEventListener('visibilitychange', function () {
      var gs = Game.session;
      if (document.hidden || gs.cadence !== 'daily' || gs.date === LF.dateKey()) return;
      if (gs.done) renderResult();                       // shows the "Play today's puzzle" button
      else if (!gs.guesses.length) switchMode({});       // untouched: move straight to today's
    });
    setInterval(function () {
      var gs = Game.session;
      if (gs.cadence === 'daily' && !gs.done && !gs.guesses.length && gs.date !== LF.dateKey()) switchMode({});
    }, 30000);
    document.addEventListener('visibilitychange', function () {
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === '/' && document.activeElement !== $('guess') && !document.querySelector('dialog[open]')) { e.preventDefault(); $('guess').focus(); }
    });
  }

  var hot = window.claude && window.claude.hot;
  if (hot && hot.ready) hot.ready(function (data) { start(data || {}); });
  else start((hot && hot.data) || {});
})(window.LF);
