/* Aba Revisar: linha do tempo com forma de onda, frases, palavras e ajustes da selecao. */
(function () {
  'use strict';
  var App = window.AemApp, C = window.AemCaptions;
  var $ = function (id) { return document.getElementById(id); };
  var RULER = 16, WAVE = 52;

  var comp = { id: 0, fps: 30, duration: 0, markers: [], layers: 0, width: 1920, height: 1080 };
  var rows = [], byUid = {}, sel = [], anchor = null, primary = null, word = -1;
  var pps = Math.min(900, Math.max(6, App.store('aemtext-zoom') || 90)), snapOn = true, now = 0;
  var playing = false, loop = null, sound = null, soundSrc = null, soundBusy = false;
  var drag = null, scrub = null, nudge = null, pollTimer = null, polling = false, lastHostSel = '';
  var loaded = false, inspectorKey = '', version = 0, armed = null;
  var audio = $('audio'), sc = $('tlScroll'), inner = $('tlInner');

  /* ---------- utilidades ---------- */
  function fps() { return comp.fps || 30; }
  function frame() { return 1 / fps(); }
  function q(t) { return snapOn ? C.snap(t, fps()) : t; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function fmt(t) { return t.toFixed(2).replace('.', ',') + ' s'; }
  function clock(t) {
    var m = Math.floor(t / 60), s = t - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + (s % 1 ? s.toFixed(1) : s.toFixed(0));
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function h(tag, props) {
    var el = document.createElement(tag), k;
    for (k in props || {}) {
      if (k === 'text') el.textContent = props[k];
      else if (k === 'cls') el.className = props[k];
      else if (k.indexOf('on') === 0) el[k] = props[k];
      else if (props[k] !== null && props[k] !== undefined && props[k] !== false) el.setAttribute(k, props[k]);
    }
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined || c === false) continue;
      el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return el;
  }
  function selected() { return rows.filter(function (r) { return sel.indexOf(r.uid) >= 0; }); }

  /* ---------- dados ---------- */
  function load(r) {
    var lines = r.split('\n'), head = lines.shift().split('|'), map = {};
    comp = {
      width: +head[1], height: +head[2], id: +head[3], fps: +head[4] || 30, duration: +head[5] || 0, time: +head[6] || 0,
      markers: head[7] ? head[7].split(',').map(Number) : [], layers: +head[8] || 0
    };
    App.compId = comp.id;
    lines.forEach(function (line) {
      if (!line) return;
      var p = line.split('\t'), g = map[p[0]] || (map[p[0]] = { uid: p[0] });
      var info = {
        start: +p[2], end: +p[3], st: +p[4], locked: p[9] === '1', name: decodeURIComponent(p[10] || ''),
        text: decodeURIComponent(p[5]).replace(/[\r\n\u0003]+/g, ' ').replace(/\s+/g, ' ').trim()
      };
      if (p[1] === 'main') {
        for (var k in info) g[k] = info[k];
        g.main = true;
        g.kw = p[6] ? p[6].split(',').map(Number) : [];
        g.savedSt = p[7] === '' || p[7] === undefined ? null : +p[7];
        g.d = C.unpack(p[8]);
      } else if (p[1] === 'tr') g.tr = info;
      else if (p[1] === 'fx') g.fxLayer = info;
    });
    rows = Object.keys(map).map(function (k) { return map[k]; }).filter(function (g) { return g.main; })
      .sort(function (a, b) { return a.start - b.start; });
    byUid = {};
    rows.forEach(function (row, i) { row.n = i; byUid[row.uid] = row; });
    sel = sel.filter(function (u) { return byUid[u]; });
    if (primary && !byUid[primary]) { primary = null; word = -1; }
    if (!primary && sel.length) primary = sel[sel.length - 1];
    loaded = true;
    version++;
  }

  function reload() {
    var first = !loaded;
    return App.host('list', App.compId || 0).then(function (r) {
      load(r);
      render();
      if (first && rows.length) reveal(byUid[primary] || rows[0]);
    });
  }

  function count(row) { return C.words(row.text).length; }
  function shift(row) { return row.savedSt === null ? 0 : row.st - row.savedSt; }
  function timed(row) { return !!(row.d && row.d.w && row.d.w.length === count(row)); }
  function needsReview(row) { return !timed(row) || !!row.d.est; }

  function wordsOf(row) {
    if (row.draft) return row.draft;
    if (timed(row)) {
      var sh = shift(row);
      return row.d.w.map(function (w) { return [w[0] + sh, w[1] + sh]; });
    }
    return C.spread(count(row), row.start, row.end);
  }

  function findSrc() {
    if (soundSrc) return soundSrc;
    for (var i = 0; i < rows.length; i++) if (rows[i].d && rows[i].d.src && rows[i].d.src.f) return rows[i].d.src;
    return null;
  }

  // dados atuais da frase, com os tempos ja na posicao de hoje
  function dataOf(row) {
    var s = App.style(), sh = shift(row);
    var d = row.d ? clone(row.d) : { v: 2, p: 'legacy', a: s.accent, c: s.color, kw: [], bt: [], fx: null, est: true };
    d.w = wordsOf(row).map(function (w) { return w.slice(); });
    d.bt = (d.bt || []).map(function (t) { return t + sh; });
    if (!d.src) d.src = findSrc();
    return d;
  }

  // indice antigo -> novo, casando palavras iguais na ordem
  function follow(oldText, newText) {
    var a = C.words(oldText).map(function (w) { return w.toLowerCase(); });
    var b = C.words(newText).map(function (w) { return w.toLowerCase(); });
    var map = [], j = 0;
    a.forEach(function (w, i) {
      map[i] = -1;
      for (var k = j; k < b.length; k++) if (b[k] === w) { map[i] = k; j = k + 1; break; }
    });
    return map;
  }

  /* ---------- gravar no After ---------- */
  function apply(row, patch, d) {
    if (typeof patch.a === 'number') { row.st += patch.a - row.start; row.start = patch.a; }
    if (typeof patch.b === 'number') row.end = patch.b;
    if (typeof patch.t === 'string') row.text = patch.t;
    if (typeof patch.tr === 'string' && row.tr) row.tr.text = patch.tr;
    if (d) {
      row.d = d; row.savedSt = row.st; row.kw = d.kw || [];
      row.fxLayer = d.fx && d.fx.k === 'ffx' ? row.fxLayer || { start: 0 } : null;
    }
    row.draft = null; row.offset = 0;
  }

  function commit(row, patch, d, msg) {
    version++;
    return App.host('edit', comp.id, row.uid, patch, d, d ? C.pack(d) : '').then(function () {
      apply(row, patch, d);
      version++;
      render();
      if (msg) App.status(msg + ' Ctrl+Z desfaz.', 'ok');
    }).catch(function (e) {
      row.draft = null; row.offset = 0;
      render();
      App.fail(e);
    });
  }

  function commitMany(list, msg) {
    var payload = list.map(function (x) { return { uid: x.row.uid, patch: x.patch, d: x.d, enc: C.pack(x.d) }; });
    return App.host('editMany', comp.id, payload).then(function () {
      list.forEach(function (x) { apply(x.row, x.patch, x.d); });
      version++;
      render();
      App.status(msg + ' Ctrl+Z desfaz.', 'ok');
    }).catch(App.fail);
  }

  function moveRow(row, a, b) {
    a = q(a); b = q(b);
    if (b - a < frame()) return App.status('O fim precisa ser depois do início.', 'err');
    var delta = a - row.start, d = dataOf(row);
    d.w = d.w.map(function (w) { return [Math.min(w[0] + delta, b - frame()), Math.min(w[1] + delta, b)]; });
    d.bt = d.bt.map(function (t) { return t + delta; });
    return commit(row, { a: a, b: b }, d, 'Frase ' + (row.n + 1) + ' em ' + fmt(a) + '.');
  }

  function setText(row, text) {
    text = text.replace(/\s+/g, ' ').trim();
    if (!text || text === row.text) return;
    var d = dataOf(row), r = C.retime(row.text, d.w, text, row.start, row.end), map = follow(row.text, text), note = '';
    d.w = r.w;
    if (r.est) d.est = true;
    d.kw = (d.kw || []).map(function (i) { return map[i]; }).filter(function (i) { return i >= 0; });
    if (d.fx) {
      if (map[d.fx.i] >= 0) d.fx.i = map[d.fx.i];
      else { d.fx = null; note = ' O efeito saiu porque a palavra dele mudou.'; }
    }
    commit(row, { t: text }, d, 'Texto atualizado; animações mantidas.' + note);
  }

  // move o inicio de uma palavra sem passar das vizinhas
  function moveWord(row, i, start, base) {
    var fr = frame(), n = base.length;
    var lo = i > 0 ? base[i - 1][0] + fr : row.start;
    var hi = i < n - 1 ? base[i + 1][0] - fr : row.end - fr;
    start = clamp(start, lo, Math.max(lo, hi));
    var out = base.map(function (w) { return w.slice(); });
    var len = Math.max(base[i][1] - base[i][0], fr);
    out[i] = [start, Math.min(start + len, i < n - 1 ? base[i + 1][0] : row.end)];
    if (i > 0 && (base[i - 1][1] > start || base[i][0] - base[i - 1][1] < 0.02)) out[i - 1][1] = start;
    return out;
  }

  function saveWords(row, msg) {
    var d = dataOf(row);
    d.est = false;  // ajustado a mao: revisado
    return commit(row, {}, d, msg);
  }

  /* ---------- encaixe ---------- */
  function snapTo(t, free) {
    if (!snapOn || free) return { t: t };
    var best = null;
    comp.markers.forEach(function (m) {
      if (Math.abs(m - t) * pps < 9 && (best === null || Math.abs(m - t) < Math.abs(best - t))) best = m;
    });
    return best === null ? { t: q(t) } : { t: best, marker: best };
  }

  function pulse(t) {
    var el = $('pulse');
    el.style.left = t * pps + 'px';
    el.classList.remove('go');
    void el.offsetWidth;
    el.classList.add('go');
  }

  /* ---------- selecao ---------- */
  function key(uids, kind) { return uids.map(function (u) { return u + ':' + kind; }).sort().join(','); }

  function pushSelection(kind) {
    kind = kind || 'main';
    lastHostSel = key(sel, kind);
    App.host('select', comp.id, sel, kind).catch(App.fail);
  }

  function choose(row, e) {
    var i = rows.indexOf(row);
    if (e && e.shiftKey && anchor && byUid[anchor]) {
      var a = rows.indexOf(byUid[anchor]), lo = Math.min(a, i), hi = Math.max(a, i);
      sel = rows.slice(lo, hi + 1).map(function (r) { return r.uid; });
    } else if (e && (e.ctrlKey || e.metaKey)) {
      var at = sel.indexOf(row.uid);
      if (at >= 0) sel.splice(at, 1); else sel.push(row.uid);
      anchor = row.uid;
    } else {
      sel = [row.uid];
      anchor = row.uid;
    }
    primary = sel.indexOf(row.uid) >= 0 ? row.uid : sel[sel.length - 1] || null;
    word = -1;
    if (playing) loop = loopRange();
    pushSelection('main');
    if (!fitWords(byUid[primary])) render();
  }

  // so aproxima: se a menor palavra da frase ficar estreita demais, a frase ocupa a largura toda
  function fitWords(row) {
    if (!row) return false;
    var ws = wordsOf(row), narrow = Infinity;
    ws.forEach(function (w, i) { narrow = Math.min(narrow, ((ws[i + 1] ? ws[i + 1][0] : row.end) - w[0]) * pps); });
    if (narrow >= 46) return false;
    var want = clamp(sc.clientWidth * 0.86 / Math.max(0.2, row.end - row.start), pps, 900);
    if (want <= pps * 1.05) return false;
    pps = want;
    render();
    sc.scrollLeft = Math.max(0, row.start * pps - sc.clientWidth * 0.07);
    return true;
  }

  function chooseWord(i) {
    word = i;
    var row = byUid[primary];
    if (row && !playing) setNow(wordsOf(row)[i][0]);
    renderWords();
    renderInspector();
    renderStage();
  }

  function reveal(row) {
    if (!row) return;
    var x = row.start * pps, w = sc.clientWidth;
    if (x < sc.scrollLeft + 16 || x > sc.scrollLeft + w - 48) sc.scrollLeft = Math.max(0, x - w * 0.25);
  }

  /* ---------- desenho ---------- */
  function render() {
    if (!loaded) return;
    var last = rows.length ? rows[rows.length - 1].end : 0;
    var total = Math.max(comp.duration, last + 2, sc.clientWidth / pps);
    inner.style.width = Math.ceil(total * pps) + 'px';
    $('timeline').classList.toggle('empty', !rows.length);
    $('tlEmpty').textContent = rows.length ? '' : 'Nenhuma legenda nesta comp. Gere na aba Texto.';
    renderPhrases();
    renderWords();
    renderMarks();
    renderHead();
    drawWave();
    renderInspector();
    renderStage();
    var pending = rows.filter(needsReview).length;
    $('reviewCount').textContent = pending;
    $('nextReview').disabled = !pending;
  }

  function renderPhrases() {
    var box = $('phrases');
    box.textContent = '';
    rows.forEach(function (row) {
      var on = sel.indexOf(row.uid) >= 0, start = row.start + (row.offset || 0);
      var el = h('div', {
        id: 'ph-' + row.uid, role: 'option', 'aria-selected': on ? 'true' : 'false',
        cls: 'phrase' + (on ? ' sel' : '') + (row.uid === primary ? ' primary' : '') + (needsReview(row) ? ' review' : '') +
          (row.locked ? ' locked' : ''),
        title: row.text + '\n' + fmt(row.start) + ' até ' + fmt(row.end) + (needsReview(row) ? '\nTempo estimado: revisar' : '')
      }, h('span', { cls: 't', text: row.text }));
      if (row.tr) el.appendChild(h('i', { cls: 'mark-tr', title: 'Tem tradução' }));
      if (row.d && row.d.fx) el.appendChild(h('i', { cls: 'mark-fx', title: 'Tem efeito numa palavra' }));
      el.style.left = start * pps + 'px';
      el.style.width = Math.max(3, (row.end - row.start) * pps - 1) + 'px';
      el.onclick = function (e) { choose(row, e); $('timeline').focus({ preventScroll: true }); };
      el.ondblclick = function () { goto(row.start); };
      box.appendChild(el);
    });
    var row = byUid[primary];
    $('tlLoop').hidden = !row;
    if (row) {
      $('tlLoop').style.left = row.start * pps + 'px';
      $('tlLoop').style.width = (row.end - row.start) * pps + 'px';
    }
  }

  function renderWords() {
    var box = $('wordsTrack'), row = byUid[primary];
    box.textContent = '';
    if (!row) {
      box.appendChild(h('span', { cls: 'hint', text: rows.length ? 'Clique numa frase para ver as palavras' : '' }));
      box.firstChild.style.left = sc.scrollLeft + 8 + 'px';
      return;
    }
    var ws = wordsOf(row), list = C.words(row.text), fx = row.d && row.d.fx, est = !timed(row);
    list.forEach(function (w, i) {
      var t = ws[i], next = ws[i + 1] ? ws[i + 1][0] : row.end;
      var el = h('div', {
        id: 'wd-' + i, role: 'option', 'aria-selected': i === word ? 'true' : 'false',
        'aria-label': w + ', ' + fmt(t[0]) + (fx && fx.i === i ? ', com efeito' : ''),
        cls: 'word' + (i === word ? ' sel' : '') + (fx && fx.i === i ? ' fx' : '') + (est ? ' est' : '') +
          (playing && now >= t[0] && now < next ? ' live' : ''),
        title: w + ' em ' + fmt(t[0]) + ' (quadro ' + Math.round(t[0] * fps()) + ')'
      }, h('span', { text: w }));
      el.style.left = t[0] * pps + 'px';
      el.style.width = Math.max(6, (next - t[0]) * pps - 2) + 'px';
      if (fx && fx.i === i && fx.lead) {
        var lead = h('i', { cls: 'lead', title: 'O efeito começa ' + Math.round(fx.lead * fps()) + ' quadros antes' });
        lead.style.width = fx.lead * pps + 'px';
        el.appendChild(lead);
      }
      el.onpointerdown = function (e) { startDrag(e, row, i, el); };
      box.appendChild(el);
    });
  }

  function renderMarks() {
    var box = $('tlMarks');
    box.textContent = '';
    comp.markers.forEach(function (m) {
      var el = h('i', { title: 'Marker em ' + fmt(m) });
      el.style.left = m * pps + 'px';
      box.appendChild(el);
    });
  }

  function renderHead() { $('playhead').style.transform = 'translateX(' + now * pps + 'px)'; }

  var waveQueued = false;
  function drawWave() {
    if (waveQueued) return;
    waveQueued = true;
    requestAnimationFrame(function () { waveQueued = false; paintWave(); });
  }

  function paintWave() {
    var cv = $('wave'), W = sc.clientWidth, H = RULER + WAVE, dpr = window.devicePixelRatio || 1;
    if (!W) return;
    cv.width = W * dpr; cv.height = H * dpr;
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
    var ctx = cv.getContext('2d'), x0 = sc.scrollLeft;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    var steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120], step = 120, t, x;
    for (var k = 0; k < steps.length; k++) if (steps[k] * pps >= 58) { step = steps[k]; break; }
    ctx.font = '10px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(205,212,230,.62)';
    for (t = Math.floor(x0 / pps / step) * step; t * pps < x0 + W; t += step) {
      x = Math.round(t * pps - x0) + 0.5;
      ctx.fillRect(x, 10, 1, 6);
      ctx.fillText(clock(Math.round(t * 10) / 10), x + 3, 9);
    }
    var mid = RULER + WAVE / 2, row = byUid[primary];
    if (!sound) return;
    var m = sound.map, pk = sound.peaks.peaks, rate = sound.peaks.rate;
    for (var px = 0; px < W; px++) {
      var ta = (x0 + px) / pps, tb = (x0 + px + 1) / pps;
      if (tb < m.i || ta > m.o) continue;
      var ia = Math.floor((ta - m.s) / m.x * rate), ib = Math.max(ia + 1, Math.ceil((tb - m.s) / m.x * rate)), v = 0;
      for (var j = Math.max(0, ia); j < Math.min(pk.length, ib); j++) if (pk[j] > v) v = pk[j];
      var hgt = Math.max(0.5, v / 255 * (WAVE / 2 - 3));
      ctx.fillStyle = row && ta >= row.start && ta <= row.end ? 'rgba(196,180,255,.95)' : 'rgba(140,186,240,.55)';
      ctx.fillRect(px, mid - hgt, 1, hgt * 2);
    }
  }

  /* ---------- previa no palco ---------- */
  function curve(t, keys) {
    if (t <= keys[0][0]) return keys[0][1];
    for (var i = 1; i < keys.length; i++) {
      if (t < keys[i][0]) {
        var a = keys[i - 1], b = keys[i], f = (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
        return a[1] + (b[1] - a[1]) * f;
      }
    }
    return keys[keys.length - 1][1];
  }
  function noise(n) { var x = Math.sin(n * 12.9898) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; }

  function renderStage() {
    if (App.tab !== 'review') return;
    var box = $('sample'), note = $('stageNote'), row = byUid[primary];
    box.textContent = '';
    box.style.transform = '';
    if (!row) { note.textContent = rows.length ? 'Selecione uma frase' : ''; box.style.opacity = ''; return; }
    note.textContent = '';
    var s = App.style(), d = row.d || {}, ws = wordsOf(row), list = C.words(row.text), t = now, fr = frame();
    var stage = $('stage'), height = stage.clientHeight || 160, longest = Math.max.apply(null, list.map(function (w) { return w.length; }).concat([row.text.length * 0.5]));
    var px = clamp(Math.min(height * 0.2, stage.clientWidth * 0.9 / (longest * 0.62)), 11, 30);
    var base = App.css(d.c, $('color').value), acc = App.css(d.a, $('accent').value);
    box.style.fontSize = px + 'px';
    box.style.top = (s.safe ? Math.min(72, Math.max(15, s.pos)) : s.pos) + '%';
    box.style.webkitTextStroke = s.stroke ? Math.min(px / 5, s.stroke / 2) + 'px #000' : '0';
    box.style.opacity = t >= row.start - 1e-6 && t < row.end ? 1 : 0.35;
    var since = t - row.start, dur = row.end - row.start, p = d.p || 'none', fx = d.fx;
    if ((p === 'pop' || p === 'word') && since >= 0 && since < 0.2) box.style.transform = 'translateY(-70%) scale(' + curve(since, [[0, 0.6], [0.12, 1.12], [0.2, 1]]) + ')';
    list.forEach(function (w, i) {
      var sp = h('span', { text: w + (i < list.length - 1 ? ' ' : '') });
      var at = ws[i] ? ws[i][0] : row.start, next = ws[i + 1] ? ws[i + 1][0] : row.end;
      var color = (row.kw || []).indexOf(i) >= 0 ? acc : base, opacity = 1, tf = '';
      if (p === 'karaoke' && t >= at && t < next) color = acc;
      if (p === 'reveal' && t < at) opacity = 0;
      if (p === 'typewriter' && since < Math.min(0.9, dur * 0.6) && (i + 1) / list.length > since / Math.min(0.9, dur * 0.6)) opacity = 0;
      if (fx && fx.i === i) {
        var hit = at, from = hit - (fx.lead || 0), tt = t - from;
        if (fx.k === 'ffx') {
          opacity = t >= from ? 1 : 0;
          sp.className = t >= from && t < hit ? 'charging' : t >= hit ? 'landed' : '';
        } else {
          if (fx.k !== 'destaque' && t < from && from - row.start > fr / 2) opacity = 0;
          if (fx.k === 'impacto') {
            var s0 = Math.max(row.start, from), k1 = Math.max(hit, s0 + 2 * fr);
            tf = 'scale(' + curve(t, [[s0, 2.4], [k1, 0.92], [k1 + 2 * fr, 1]]) + ')';
          } else if (fx.k === 'destaque') {
            if (t >= hit) color = acc;
            tf = 'scale(' + curve(t, [[Math.max(row.start, from), 1], [hit, 1.35], [hit + 4 * fr, 1]]) + ')';
          } else if (fx.k === 'tremor' && tt >= 0 && tt < 0.6) {
            var k = px * 0.3 * (1 - tt / 0.6), n = Math.floor(t * 24);
            tf = 'translate(' + noise(n) * k + 'px,' + noise(n + 7) * k + 'px)';
          } else if (fx.k === 'glitch' && tt >= 0 && tt < 0.35) {
            tf = 'translateX(' + noise(Math.floor(t * 18)) * px * 0.6 + 'px)';
          }
        }
      }
      sp.style.color = color;
      sp.style.opacity = opacity;
      if (tf) sp.style.transform = tf;
      if (i === word) sp.classList.add('focus');
      if (playing && t >= at && t < next) sp.classList.add('live');
      box.appendChild(sp);
    });
  }

  function setNow(t) {
    now = Math.max(0, t);
    renderHead();
    renderStage();
    var row = byUid[primary];
    if (!row) return;
    var ws = wordsOf(row);
    for (var i = 0; i < ws.length; i++) {
      var el = $('wd-' + i);
      if (!el) continue;
      var next = ws[i + 1] ? ws[i + 1][0] : row.end;
      el.classList.toggle('live', playing && now >= ws[i][0] && now < next);
    }
  }

  /* ---------- arrastar palavra ---------- */
  function startDrag(e, row, i, el) {
    if (e.button !== 0 || App.isBusy()) return;
    e.preventDefault();
    if (word !== i) chooseWord(i);
    el = $('wd-' + i) || el;
    drag = { row: row, i: i, x: e.clientX, base: wordsOf(row).map(function (w) { return w.slice(); }), moved: false, mark: null, id: e.pointerId };
    try { el.setPointerCapture(e.pointerId); } catch (err) {}
    el.classList.add('held');
    el.onpointermove = function (ev) {
      if (!drag) return;
      var dx = ev.clientX - drag.x;
      if (!drag.moved && Math.abs(dx) < 3) return;
      drag.moved = true;
      var hit = snapTo(drag.base[i][0] + dx / pps, ev.altKey);
      row.draft = moveWord(row, i, hit.t, drag.base);
      if (hit.marker !== undefined && drag.mark !== hit.marker) pulse(hit.marker);
      drag.mark = hit.marker;
      var w = row.draft[i], next = row.draft[i + 1] ? row.draft[i + 1][0] : row.end;
      el.style.left = w[0] * pps + 'px';
      el.style.width = Math.max(6, (next - w[0]) * pps - 2) + 'px';
      var prev = $('wd-' + (i - 1));
      if (prev) prev.style.width = Math.max(6, (w[0] - row.draft[i - 1][0]) * pps - 2) + 'px';
      setNow(w[0]);
    };
    el.onpointerup = el.onpointercancel = function (ev) {
      el.onpointermove = el.onpointerup = el.onpointercancel = null;
      el.classList.remove('held');
      var d = drag;
      drag = null;
      if (!d || !d.moved) return;
      if (ev.type === 'pointercancel') { row.draft = null; renderWords(); return; }
      var w = C.words(row.text)[i];
      saveWords(row, '"' + w + '" em ' + fmt(row.draft[i][0]) + '.');
    };
  }

  /* ---------- teclado ---------- */
  function nudgeBy(steps) {
    var row = byUid[primary];
    if (!row || row.locked) return;
    clearTimeout(nudge);
    if (word >= 0) {
      var ws = wordsOf(row);
      row.draft = moveWord(row, word, ws[word][0] + steps * frame(), ws);
      renderWords();
      setNow(row.draft[word][0]);
      nudge = setTimeout(function () {
        nudge = null;
        saveWords(row, '"' + C.words(row.text)[word] + '" em ' + fmt(row.draft[word][0]) + '.');
      }, 450);
    } else {
      row.offset = (row.offset || 0) + steps * frame();
      renderPhrases();
      nudge = setTimeout(function () {
        nudge = null;
        var off = row.offset;
        row.offset = 0;
        moveRow(row, row.start + off, row.end + off);
      }, 450);
    }
  }

  function typing(el) {
    return /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable;
  }

  document.addEventListener('keydown', function (e) {
    if (App.tab !== 'review' || typing(e.target) || e.target.getAttribute('role') === 'tab') return;
    var k = e.key;
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
    if (e.target.tagName === 'BUTTON' && (k === ' ' || k === 'Enter')) return;
    if (e.ctrlKey || e.metaKey) return;
    var row = byUid[primary];
    if (k === 'ArrowLeft' || k === 'ArrowRight') {
      var dir = k === 'ArrowLeft' ? -1 : 1;
      if (e.altKey) {  // frase anterior/seguinte
        var i = row ? rows.indexOf(row) + dir : 0;
        if (rows[i]) { choose(rows[i]); reveal(rows[i]); }
      } else nudgeBy(dir * (e.shiftKey ? 10 : 1));
    } else if (k === '[' || k === ']') {
      if (row) chooseWord(clamp(word + (k === ']' ? 1 : -1), 0, count(row) - 1));
    } else if (k === ' ') togglePlay();
    else if (k === 'n' || k === 'N') nextReview();
    else if (k === '+' || k === '=') zoom(1.5);
    else if (k === '-') zoom(1 / 1.5);
    else if (k === 'Escape') { if (word >= 0) { word = -1; renderWords(); renderInspector(); renderStage(); } }
    else return;
    e.preventDefault();
  });

  /* ---------- tocar ---------- */
  function loopRange() {
    var row = byUid[primary];
    return row ? [Math.max(0, row.start - 0.25), row.end + 0.25] : [now, now + 6];
  }

  function togglePlay() { if (playing) stop(); else play(); }

  function play() {
    if (!sound) return App.status('Carregue o áudio para ouvir (botão na linha do tempo).', 'err');
    loop = loopRange();
    var m = sound.map;
    audio.currentTime = Math.max(0, (loop[0] - m.s) / m.x);
    var started = audio.play();
    playing = true;
    $('playBtn').classList.add('on');
    $('playBtn').setAttribute('aria-label', 'Pausar');
    if (started && started.catch) started.catch(function (e) { stop(); App.status('Não consegui tocar o áudio: ' + e.message, 'err'); });
    requestAnimationFrame(tick);
  }

  function stop() {
    playing = false;
    audio.pause();
    $('playBtn').classList.remove('on');
    $('playBtn').setAttribute('aria-label', 'Ouvir o trecho em loop');
    renderWords();
    renderStage();
  }

  function tick() {
    if (!playing || !sound) return;
    var m = sound.map, t = m.s + audio.currentTime * m.x;
    if (t >= loop[1] || audio.ended) {
      audio.currentTime = Math.max(0, (loop[0] - m.s) / m.x);
      t = loop[0];
      if (audio.paused) audio.play();
    }
    setNow(t);
    var x = t * pps;
    if (x < sc.scrollLeft || x > sc.scrollLeft + sc.clientWidth - 24) sc.scrollLeft = x - sc.clientWidth * 0.2;
    requestAnimationFrame(tick);
  }

  function fileUrl(p) { return 'file:///' + encodeURI(p.replace(/\\/g, '/')).replace(/#/g, '%23').replace(/\?/g, '%3F'); }

  function loadSound(src) {
    if (soundBusy || !src) return;
    if (sound && sound.map.f === src.f && sound.map.s === src.s) return;
    soundBusy = true;
    waveNote('Lendo o áudio...');
    App.spawnEngine({ mode: 'preview', file: src.f }, true).then(function (res) {
      var peaks = JSON.parse(require('fs').readFileSync(res.peaks, 'utf8'));
      sound = { map: src, peaks: peaks };
      audio.src = fileUrl(res.wav);
      waveNote('');
      drawWave();
    }).catch(function (e) {
      waveNote('Sem forma de onda: ' + e.message, true);
    }).then(function () { soundBusy = false; });
  }

  // sem dados de audio salvos (legenda antiga): usa a camada selecionada
  function pickSound() {
    App.host('info').then(function (r) {
      var p = r.split('\n');
      soundSrc = { f: decodeURIComponent(p[1]), s: +p[2], i: +p[3], o: +p[4], x: +p[5] / 100 };
      loadSound(soundSrc);
    }).catch(App.fail);
  }

  function waveNote(text, action) {
    var el = $('tlEmpty');
    if (!rows.length) return;
    el.textContent = '';
    el.className = 'tl-empty wave-note';
    if (!text) return;
    el.appendChild(document.createTextNode(text + ' '));
    if (action) el.appendChild(h('button', { type: 'button', cls: 'link', onclick: pickSound, text: 'Usar a camada de áudio selecionada' }));
  }

  /* ---------- navegacao ---------- */
  var gotoTimer = null;
  function goto(t) {
    setNow(t);
    clearTimeout(gotoTimer);
    gotoTimer = setTimeout(function () { App.host('goto', comp.id, t).catch(App.fail); }, 60);
  }

  function zoom(f) {
    var center = byUid[primary] ? byUid[primary].start : now, offset = center * pps - sc.scrollLeft;
    pps = clamp(pps * f, 6, 900);
    App.store('aemtext-zoom', pps);
    render();
    sc.scrollLeft = Math.max(0, center * pps - offset);
  }

  function nextReview() {
    var list = rows.filter(needsReview);
    if (!list.length) return App.status('Nada para revisar.', 'ok');
    var from = byUid[primary] ? byUid[primary].start : now - 1e-3;
    var row = list.filter(function (r) { return r.start > from + 1e-6; })[0] || list[0];
    choose(row);
    reveal(row);
    goto(row.start);
    App.status('Frase ' + (row.n + 1) + ': ' + (timed(row) ? 'tempo estimado pela IA.' : 'sem tempo por palavra.'));
  }

  function undo() {
    if (drag) return;
    App.host('undoLast').then(reload).then(function () { App.status('Desfeito no After.'); }).catch(App.fail);
  }

  /* ---------- alinhar com a IA (sem recriar camadas) ---------- */
  function align(list) {
    list = list.slice().sort(function (a, b) { return a.start - b.start; });
    if (!list.length || App.isBusy()) return;
    var src = list.map(function (r) { return r.d && r.d.src; }).filter(Boolean)[0] || findSrc();
    var window_ = [list[0].start - 1.5, list[list.length - 1].end + 1.5];
    App.runEngine({ lines: list.map(function (r) { return r.text; }) }, window_, src).then(function (r) {
      var caps = r.res.captions, info = r.info, edits = [];
      var at = function (t) { return Math.max(0, info.start + t * info.stretch); };
      caps.forEach(function (c) {
        var row = list[typeof c.i === 'number' ? c.i : -1];
        if (!row || !c.words || c.words.length !== count(row)) return;
        var a = q(at(c.start)), b = q(at(c.end));
        if (b - a < frame()) return;
        var d = dataOf(row), delta = a - row.start;
        d.w = c.words.map(function (w) { return [clamp(at(w[0]), a, b), clamp(at(w[1]), a, b)]; });
        d.bt = d.bt.map(function (t) { return t + delta; });
        d.est = !!c.est;
        d.src = d.src || { f: info.file, s: info.start, x: info.stretch, i: info.inPoint, o: info.outPoint };
        edits.push({ row: row, patch: { a: a, b: b }, d: d });
      });
      if (!edits.length) throw new Error('Não consegui alinhar essas frases. Confira o texto e a camada de áudio.');
      var missing = list.length - edits.length;
      return commitMany(edits, edits.length + (edits.length === 1 ? ' frase alinhada' : ' frases alinhadas') + ' no lugar.' +
        (missing ? ' ' + missing + ' não foram encontradas no áudio.' : ''));
    }).catch(App.fail);
  }

  /* ---------- estilo nas frases selecionadas ---------- */
  function styleMode(list) {
    var s = App.style();
    if (s.preset === 'word') return 'word';
    var replace = s.preset === 'layer' || s.preset === 'ffx' ||
      list.some(function (r) { return !r.d || r.d.p === 'legacy' || r.d.p === 'layer' || r.d.p === 'ffx'; });
    return replace ? 'replace' : 'inplace';
  }

  function applyStyle(list) {
    var s = App.style(), mode = styleMode(list);
    if (mode === 'word') return App.status('"Uma palavra" só vale ao gerar. Escolha outra animação na aba Estilo.', 'err');
    if (mode === 'inplace') {
      var entries = list.map(function (row) {
        var d = dataOf(row);
        d.p = s.preset; d.a = s.accent; d.c = s.color;
        return { uid: row.uid, d: d, enc: C.pack(d), row: row };
      });
      return App.host('restyle', comp.id, entries.map(function (e) { return { uid: e.uid, d: e.d, enc: e.enc }; }), s)
        .then(function () {
          entries.forEach(function (e) { apply(e.row, {}, e.d); });
          version++; render();
          App.status('Estilo aplicado em ' + list.length + (list.length === 1 ? ' frase' : ' frases') + ', no lugar. Ctrl+Z desfaz.', 'ok');
        }).catch(App.fail);
    }
    var items = list.map(function (row) {
      var d = dataOf(row);
      return {
        t: row.text, start: row.start, end: row.end, w: d.w, kw: d.kw || row.kw || [], est: !!d.est,
        tr: row.tr ? row.tr.text : '', beats: d.bt, fx: d.fx
      };
    });
    App.attach(items, s, findSrc());
    return App.host('replace', comp.id, list.map(function (r) { return r.uid; }), items, s).then(function () {
      sel = []; primary = null; word = -1;
      return reload();
    }).then(function () {
      App.status(list.length + (list.length === 1 ? ' camada recriada' : ' camadas recriadas') + ' com o novo estilo. Ctrl+Z desfaz.', 'ok');
    }).catch(App.fail);
  }

  /* ---------- inspetor ---------- */
  function field(label, input, extra) { return h('label', { cls: 'field' }, label, input, extra || null); }

  // botao que pede um segundo clique antes de algo que nao da para refazer facilmente
  function confirmBtn(id, label, armedLabel, run, cls) {
    var b = h('button', { type: 'button', cls: 'btn ' + (cls || ''), text: armed === id ? armedLabel : label });
    b.onclick = function () {
      if (armed !== id) { armed = id; b.textContent = armedLabel; setTimeout(function () { if (armed === id) { armed = null; b.textContent = label; } }, 4000); return; }
      armed = null;
      run();
    };
    return b;
  }

  function stepper(value, onSet, label, unit) {
    var input = h('input', { type: 'number', step: unit === 'f' ? '1' : String(Math.round(frame() * 1e4) / 1e4), value: value, 'aria-label': label });
    var amount = unit === 'f' ? 1 : frame();
    var set = function (v) { if (isFinite(v)) onSet(v); };
    input.onchange = function () { set(parseFloat(input.value)); };
    input.onkeydown = function (e) { if (e.key === 'Enter') input.blur(); };
    return h('div', { cls: 'stepper' },
      h('button', { type: 'button', cls: 'btn', 'aria-label': label + ': 1 quadro antes', text: '‹', onclick: function () { set(parseFloat(input.value) - amount); } }),
      input,
      h('button', { type: 'button', cls: 'btn', 'aria-label': label + ': 1 quadro depois', text: '›', onclick: function () { set(parseFloat(input.value) + amount); } }));
  }

  function textInput(value, label, onSet) {
    var input = h('input', { type: 'text', value: value, 'aria-label': label, spellcheck: 'false' });
    input.onchange = function () { onSet(input.value); };
    input.onkeydown = function (e) { if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { input.value = value; input.blur(); } };
    return input;
  }

  function layerChips(row) {
    var kinds = [['main', 'Principal']];
    if (row.tr) kinds.push(['tr', 'Tradução']);
    if (row.fxLayer) kinds.push(['fx', 'Impacto']);
    if (kinds.length < 2) return null;
    var seg = h('div', { cls: 'segment', role: 'group', 'aria-label': 'Camada para selecionar no After' });
    kinds.forEach(function (k) {
      seg.appendChild(h('button', { type: 'button', cls: 'pill glass', text: k[1],
        onclick: function () { pushSelection(k[0]); App.status('Camada "' + k[1] + '" selecionada no After.'); } }));
    });
    return h('div', { cls: 'group' }, h('span', { cls: 'muted small', text: 'Selecionar no After' }), seg);
  }

  function styleBlock(list) {
    var mode = styleMode(list), name = App.presetName(App.style().preset);
    var note = mode === 'inplace' ? 'Troca cor, tamanho e animação no lugar. Position, keyframes e efeitos seus ficam.'
      : mode === 'word' ? '"Uma palavra" só vale ao gerar.'
      : 'Vai recriar ' + (list.length === 1 ? 'a camada' : 'as ' + list.length + ' camadas') + ': ajustes manuais nelas se perdem.';
    var label = 'Aplicar "' + name + '"' + (list.length > 1 ? ' nas ' + list.length : '');
    var btn = mode === 'replace' ? confirmBtn('style', label, 'Clique de novo para recriar', function () { applyStyle(list); }, 'warn')
      : h('button', { type: 'button', cls: 'btn', text: label, disabled: mode === 'word' ? 'disabled' : null, onclick: function () { applyStyle(list); } });
    return h('div', { cls: 'group' }, h('span', { cls: 'muted small', text: 'Estilo da aba Estilo' }), btn,
      h('p', { cls: 'note' + (mode === 'replace' ? ' warn' : ''), text: note }));
  }

  function renderInspector(force) {
    var box = $('inspector');
    var k = JSON.stringify([sel, primary, word, version, rows.length, App.isBusy(), App.style().preset, loaded]);
    if (!force && k === inspectorKey) return;
    if (!force && box.contains(document.activeElement) && document.activeElement.tagName === 'INPUT' && inspectorKey.split(',')[0] === k.split(',')[0]) return;
    inspectorKey = k;
    box.textContent = '';
    box.className = 'inspector glass';
    var list = selected(), row = byUid[primary];
    if (!loaded) { box.appendChild(h('p', { cls: 'muted', text: 'Abra a comp com as legendas.' })); return; }
    if (!list.length) return summary(box);
    if (list.length > 1) return many(box, list);
    if (word >= 0 && row) return wordPanel(box, row, word);
    phrasePanel(box, row);
  }

  function summary(box) {
    var pending = rows.filter(needsReview).length;
    box.appendChild(h('h2', { text: rows.length ? rows.length + ' frases nesta comp' : 'Sem legendas' }));
    if (rows.length) box.appendChild(h('p', { cls: 'muted', text: pending ? (pending === 1 ? '1 precisa' : pending + ' precisam') + ' de revisão. Use "Próxima para revisar".' : 'Todas revisadas.' }));
    box.appendChild(h('div', { cls: 'actions' },
      h('button', { type: 'button', cls: 'btn', text: 'Atualizar', onclick: function () { reload().catch(App.fail); } }),
      h('button', { type: 'button', cls: 'btn', text: 'Carregar áudio', onclick: function () { var s = findSrc(); if (s) { sound = null; loadSound(s); } else pickSound(); } })));
    if (!rows.length) return;
    var exp = h('div', { cls: 'actions three' });
    ['srt', 'vtt', 'ass'].forEach(function (kind) {
      exp.appendChild(h('button', { type: 'button', cls: 'btn', text: kind.toUpperCase(), onclick: function () { exportAs(kind); } }));
    });
    box.appendChild(h('div', { cls: 'group' }, h('span', { cls: 'muted small', text: 'Exportar' }), exp));
    box.appendChild(confirmBtn('clear', 'Apagar todas as legendas desta comp', 'Clique de novo para apagar', function () {
      App.host('clear').then(function (r) { sel = []; primary = null; return reload().then(function () { App.status(r.split('|')[1] + ' camadas apagadas. Ctrl+Z desfaz.', 'ok'); }); }).catch(App.fail);
    }, 'danger'));
  }

  function many(box, list) {
    box.appendChild(h('h2', { text: list.length + ' frases selecionadas' }));
    box.appendChild(h('p', { cls: 'muted', text: 'Ctrl+clique tira ou põe uma frase. Shift+clique pega o trecho todo.' }));
    box.appendChild(styleBlock(list));
    box.appendChild(h('div', { cls: 'group' }, h('span', { cls: 'muted small', text: 'Tempo' }),
      h('button', { type: 'button', cls: 'btn', text: 'Alinhar as ' + list.length + ' frases com a IA', disabled: App.isBusy() ? 'disabled' : null, onclick: function () { align(list); } }),
      h('p', { cls: 'note', text: 'Preenche o tempo de cada palavra sem recriar as camadas.' })));
    box.appendChild(confirmBtn('del', 'Apagar ' + list.length + ' frases', 'Clique de novo para apagar', function () {
      App.host('remove', comp.id, list.map(function (r) { return r.uid; })).then(function () { sel = []; primary = null; return reload(); })
        .then(function () { App.status('Frases apagadas. Ctrl+Z desfaz.', 'ok'); }).catch(App.fail);
    }, 'danger'));
  }

  function phrasePanel(box, row) {
    var review = needsReview(row);
    box.appendChild(h('div', { cls: 'title' },
      h('h2', { text: 'Frase ' + (row.n + 1) + ' de ' + rows.length }),
      review ? h('span', { cls: 'tag', text: timed(row) ? 'Tempo estimado' : 'Sem tempo por palavra' }) : null));
    if (row.locked) box.appendChild(h('p', { cls: 'note warn', text: 'A camada está travada no After.' }));
    box.appendChild(field('Texto', textInput(row.text, 'Texto da frase', function (v) { setText(row, v); })));
    if (row.tr) box.appendChild(field('Tradução', textInput(row.tr.text, 'Tradução', function (v) { commit(row, { tr: v.trim() }, null, 'Tradução atualizada.'); })));
    box.appendChild(h('div', { cls: 'two' },
      field('Início (s)', stepper(row.start.toFixed(3), function (v) { moveRow(row, v, row.end + (v - row.start)); }, 'Início')),
      field('Fim (s)', stepper(row.end.toFixed(3), function (v) { moveRow(row, row.start, v); }, 'Fim'))));
    box.appendChild(h('p', { cls: 'note', text: 'Mudar o início leva as palavras e os keyframes juntos.' }));
    var chips = layerChips(row);
    if (chips) box.appendChild(chips);
    var words = h('div', { cls: 'group' }, h('span', { cls: 'muted small', text: 'Palavras' }),
      h('p', { cls: 'note', text: timed(row) ? 'Clique numa palavra na linha do tempo para ajustar o quadro ou pôr um efeito.' : 'Esta frase ainda não tem tempo por palavra. Dá para arrastar as palavras ou alinhar com a IA.' }));
    if (review) words.appendChild(h('button', { type: 'button', cls: 'btn', text: 'Alinhar esta frase', disabled: App.isBusy() ? 'disabled' : null, onclick: function () { align([row]); } }));
    box.appendChild(words);
    box.appendChild(styleBlock([row]));
    box.appendChild(h('div', { cls: 'actions' },
      h('button', { type: 'button', cls: 'btn', text: 'Levar a agulha', onclick: function () { goto(row.start); } }),
      h('button', { type: 'button', cls: 'btn', text: 'Ouvir', onclick: function () { if (playing) stop(); play(); } })));
  }

  var FX = [['none', 'Nenhum'], ['impacto', 'Impacto'], ['tremor', 'Tremor'], ['glitch', 'Glitch'], ['destaque', 'Destaque'], ['ffx', 'Arquivo .ffx']];

  function setFx(row, i, kind, extra) {
    var d = dataOf(row), old = d.fx && d.fx.i === i ? d.fx : null, msg;
    if (kind === 'none') {
      d.fx = null;
      msg = 'Efeito removido de "' + C.words(row.text)[i] + '".';
    } else {
      d.fx = { i: i, k: kind, lead: old ? old.lead || 0 : 0, f: old ? old.f || '' : '' };
      for (var k in extra || {}) d.fx[k] = extra[k];
      if (kind === 'ffx' && !d.fx.f) {
        var file = App.pickFfx('Escolha o .ffx de impacto');
        if (!file) return;
        d.fx.f = file;
      }
      msg = (old && old.k === kind ? 'Efeito ajustado em "' : 'Efeito "' + FX.filter(function (f) { return f[0] === kind; })[0][1] + '" em "') +
        C.words(row.text)[i] + '".';
    }
    var w = d.w[i];
    commit(row, {}, d, msg).then(function () {
      if (d.fx) setNow(w[0] - (d.fx.lead || 0));
    });
  }

  function wordPanel(box, row, i) {
    var list = C.words(row.text), ws = wordsOf(row), w = ws[i], fx = row.d && row.d.fx && row.d.fx.i === i ? row.d.fx : null;
    var other = row.d && row.d.fx && row.d.fx.i !== i ? row.d.fx : null;
    box.appendChild(h('button', { type: 'button', cls: 'back link', text: '‹ Frase ' + (row.n + 1), onclick: function () { word = -1; renderWords(); renderInspector(); renderStage(); } }));
    box.appendChild(h('div', { cls: 'title' }, h('h2', { cls: 'word-title', text: list[i] }),
      h('span', { cls: 'muted small', text: 'palavra ' + (i + 1) + ' de ' + list.length })));
    box.appendChild(field('Bate em (s)', stepper(w[0].toFixed(3), function (v) {
      row.draft = moveWord(row, i, snapTo(v).t, ws);
      saveWords(row, '"' + list[i] + '" em ' + fmt(row.draft[i][0]) + '.');
    }, 'Bate em'), h('span', { cls: 'muted small', text: 'quadro ' + Math.round(w[0] * fps()) + '. Setas movem 1 quadro.' })));

    var seg = h('div', { cls: 'fx-grid', role: 'radiogroup', 'aria-label': 'Efeito nesta palavra' });
    FX.forEach(function (f) {
      var on = fx ? fx.k === f[0] : f[0] === 'none';
      seg.appendChild(h('button', { type: 'button', role: 'radio', 'aria-checked': on ? 'true' : 'false', cls: 'pill glass', text: f[1],
        onclick: function () { if (!on || f[0] === 'ffx') setFx(row, i, f[0], f[0] === 'ffx' && fx && fx.k === 'ffx' ? { f: '' } : null); } }));
    });
    box.appendChild(h('div', { cls: 'group' }, h('span', { cls: 'muted small', text: 'Efeito nesta palavra' }), seg,
      other ? h('p', { cls: 'note', text: 'Esta frase já tem efeito em "' + list[other.i] + '". Escolher aqui move o efeito para esta palavra.' }) : null));

    if (fx) {
      var lead = Math.round((fx.lead || 0) * fps());
      var hitFrame = Math.round(w[0] * fps());
      box.appendChild(field('Começar a entrada antes (quadros)', stepper(lead, function (v) {
        setFx(row, i, fx.k, { lead: Math.max(0, Math.round(v)) / fps() });
      }, 'Quadros antes', 'f'), h('span', { cls: 'muted small', text: fx.k === 'ffx'
        ? 'O .ffx começa no quadro ' + (hitFrame - lead) + '. A palavra continua marcada no quadro ' + hitFrame + '.'
        : 'A entrada começa no quadro ' + (hitFrame - lead) + ' e a palavra bate no quadro ' + hitFrame + '.' })));
      if (fx.k === 'ffx') {
        box.appendChild(h('div', { cls: 'group' },
          h('span', { cls: 'muted small', text: 'Arquivo' }),
          h('p', { cls: 'file', text: (fx.f || '').split(/[\\/]/).pop() || 'nenhum' }),
          h('div', { cls: 'actions' },
            h('button', { type: 'button', cls: 'btn', text: 'Trocar .ffx', onclick: function () { setFx(row, i, 'ffx', { f: '' }); } }),
            h('button', { type: 'button', cls: 'btn primary-soft', text: 'Testar na comp', onclick: function () {
              goto(w[0] - (fx.lead || 0));
              pushSelection(row.fxLayer ? 'fx' : 'main');
              App.status('Agulha no início do efeito. Dê play na comp para ver o .ffx.');
            } })),
          h('p', { cls: 'note', text: 'O painel mostra o tempo; o visual do .ffx só aparece no After. A camada de impacto é uma cópia da frase com só esta palavra visível.' })));
      }
    }
    box.appendChild(h('p', { cls: 'note', text: 'Só esta palavra recebe o efeito; o resto da frase segue a animação dela.' }));
  }

  function exportAs(kind) {
    var list = rows.map(function (r) { return { start: r.start, end: r.end, text: r.text, tr: r.tr ? r.tr.text : '' }; });
    App.saveFile('legendas.' + kind, C.exportAs(kind, list, comp.width, comp.height));
  }

  /* ---------- sincronia com o After ---------- */
  function poll() {
    if (polling || drag || scrub || App.isBusy() || document.hidden) return;
    polling = true;
    App.host('state').then(function (r) {
      var p = r.split('|'), id = +p[1];
      if (!id) return;
      if (id !== comp.id || +p[3] !== comp.layers) { App.compId = id; return reload(); }
      if (!playing && Math.abs(+p[2] - now) > 1e-4) setNow(+p[2]);
      var picked = p[4] ? p[4].split(',') : [], k = picked.slice().sort().join(',');
      if (k === lastHostSel) return;
      lastHostSel = k;
      var uids = [];
      picked.forEach(function (x) { var u = x.split(':')[0]; if (byUid[u] && uids.indexOf(u) < 0) uids.push(u); });
      if (!uids.length) return;
      sel = uids;
      if (uids.indexOf(primary) < 0) { primary = uids[0]; word = -1; }
      anchor = primary;
      render();
      reveal(byUid[primary]);
    }).catch(function () {}).then(function () { polling = false; });
  }

  App.onTab = function (tab) {
    if (tab === 'review') {
      $('stageNote').textContent = '';
      reload().then(function () {
        var src = findSrc();
        if (src) loadSound(src); else if (rows.length) waveNote('Sem áudio carregado.', true);
        if (!pollTimer) pollTimer = setInterval(poll, 650);
      }).catch(function (e) { loaded = true; render(); App.fail(e); });
    } else {
      if (playing) stop();
      clearInterval(pollTimer); pollTimer = null;
      $('stageNote').textContent = '';
    }
  };
  App.seek = setNow;  // usado nos testes e por outras partes do painel
  App.onStyle = function () { if (App.tab === 'review') { renderInspector(); renderStage(); } };
  App.onBusy = function () { if (App.tab === 'review') renderInspector(); };
  window.addEventListener('focus', function () { if (App.tab === 'review' && !drag) reload().catch(function () {}); });

  /* ---------- controles ---------- */
  $('playBtn').onclick = togglePlay;
  $('zoomIn').onclick = function () { zoom(1.5); };
  $('zoomOut').onclick = function () { zoom(1 / 1.5); };
  $('undoBtn').onclick = undo;
  $('nextReview').onclick = nextReview;
  $('snapBtn').onclick = function () {
    snapOn = !snapOn;
    $('snapBtn').setAttribute('aria-pressed', snapOn);
    App.status(snapOn ? 'Encaixe em quadros e markers ligado.' : 'Encaixe desligado. Segure Alt para soltar livre mesmo com ele ligado.');
  };
  sc.addEventListener('scroll', function () {
    drawWave();
    var hint = $('wordsTrack').querySelector('.hint');
    if (hint) hint.style.left = sc.scrollLeft + 8 + 'px';
  });
  sc.addEventListener('wheel', function (e) {
    if (e.ctrlKey) { e.preventDefault(); zoom(e.deltaY < 0 ? 1.25 : 0.8); return; }
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { sc.scrollLeft += e.deltaY; e.preventDefault(); }
  }, { passive: false });
  // clicar na regua ou na onda leva a agulha (arrastando, faz scrub)
  $('wave').addEventListener('pointerdown', function (e) {
    var cv = $('wave'), at = function (ev) { return (sc.scrollLeft + ev.clientX - cv.getBoundingClientRect().left) / pps; };
    scrub = true;
    cv.setPointerCapture(e.pointerId);
    goto(q(at(e)));
    if (playing && sound) audio.currentTime = Math.max(0, (now - sound.map.s) / sound.map.x);
    cv.onpointermove = function (ev) { goto(q(at(ev))); };
    cv.onpointerup = cv.onpointercancel = function () { scrub = null; cv.onpointermove = cv.onpointerup = cv.onpointercancel = null; };
  });
  window.addEventListener('resize', function () { if (App.tab === 'review') { drawWave(); renderStage(); } });
})();
