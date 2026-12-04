/* Funcoes puras: texto, SRT/VTT/ASS e montagem das legendas. */
(function (root) {
  'use strict';

  // "*palavra*" marca destaque. Devolve o texto limpo e os indices destacados.
  function keywords(line) {
    var open = false, kw = [];
    var words = line.split(/\s+/).filter(Boolean).map(function (w) {
      var starts = w.charAt(0) === '*';
      var ends = /\*[.,!?;:)]*$/.test(w) && w.length > 1;
      if (starts) open = true;
      var marked = open;
      if (ends) open = false;
      return { text: w.replace(/\*/g, ''), marked: marked };
    }).filter(function (w) { return w.text; });
    words.forEach(function (w, i) { if (w.marked) kw.push(i); });
    return { t: words.map(function (w) { return w.text; }).join(' '), kw: kw };
  }

  function parseSrt(text) {
    function sec(t) {
      var m = t.match(/(\d+):(\d+):(\d+)[,.](\d+)/);
      return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +('0.' + m[4]) : null;
    }
    return text.replace(/^\uFEFF/, '').replace(/\r/g, '').split(/\n\s*\n/).map(function (block) {
      var ls = block.split('\n'), i = 0;
      while (i < ls.length && ls[i].indexOf('-->') < 0) i++;
      if (i === ls.length) return null;
      var t = ls[i].split('-->'), a = sec(t[0]), b = sec(t[1]);
      var body = ls.slice(i + 1).join(' ').replace(/<[^>]+>/g, '').trim();
      return a === null || b === null || !body ? null : { t: body, start: a, end: b };
    }).filter(Boolean);
  }

  function pad(n, size) { return ('000' + n).slice(-size); }

  function stamp(sec, mark, digits) {
    var unit = Math.pow(10, digits);
    var total = Math.round(Math.max(0, sec) * unit);
    var s = Math.floor(total / unit);
    return pad(Math.floor(s / 3600), 2) + ':' + pad(Math.floor(s / 60) % 60, 2) + ':' + pad(s % 60, 2) +
      mark + pad(total % unit, digits);
  }

  // rows: [{start, end, text, tr}]
  function exportAs(kind, rows, width, height) {
    var list = rows.slice().sort(function (a, b) { return a.start - b.start; });
    function body(r, glue) {
      return [r.text, r.tr].filter(Boolean).map(function (s) { return s.replace(/[\r\n]+/g, glue); }).join(glue);
    }
    if (kind === 'ass') {
      var size = Math.round(height * 0.05);
      return ['[Script Info]', 'ScriptType: v4.00+', 'PlayResX: ' + width, 'PlayResY: ' + height, '',
        '[V4+ Styles]',
        'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
        'Style: Default,Arial,' + size + ',&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,3,0,2,40,40,' + Math.round(height * 0.12) + ',1',
        '', '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text']
        .concat(list.map(function (r) {
          return 'Dialogue: 0,' + stamp(r.start, '.', 2).slice(1) + ',' + stamp(r.end, '.', 2).slice(1) +
            ',Default,,0,0,0,,' + body(r, '\\N').replace(/[{}]/g, '');
        })).join('\n') + '\n';
    }
    var mark = kind === 'vtt' ? '.' : ',';
    var out = list.map(function (r, i) {
      return (kind === 'vtt' ? '' : (i + 1) + '\n') + stamp(r.start, mark, 3) + ' --> ' + stamp(r.end, mark, 3) + '\n' + body(r, '\n');
    }).join('\n\n') + '\n';
    return kind === 'vtt' ? 'WEBVTT\n\n' + out : out;
  }

  /* Junta a resposta da IA com o texto do painel, ja no tempo da composicao. */
  function build(captions, beats, info, opt) {
    function at(t) { return Math.max(0, info.start + t * info.stretch + opt.shift); }
    var pulses = (beats || []).map(at);
    var out = [];
    captions.forEach(function (c) {
      var index = typeof c.i === 'number' ? c.i : null;
      var parsed = keywords(c.t);
      var item = {
        t: parsed.t, kw: parsed.kw, est: !!c.est,
        start: at(c.start), end: Math.min(info.outPoint, at(c.end)),
        w: (c.words || []).map(function (w) { return [at(w[0]), at(w[1])]; }),
        tr: index !== null && opt.translation[index] ? opt.translation[index] : ''
      };
      if (item.end <= item.start || !item.t) return;
      var within = pulses.filter(function (t) { return t > item.start && t < item.end; });
      if (within.length) item.beats = within;
      out.push(item);
    });
    return opt.preset === 'word' ? splitWords(out) : out;
  }

  // preset "uma palavra por vez": cada palavra vira uma legenda
  function splitWords(items) {
    var out = [];
    items.forEach(function (item) {
      var words = item.t.split(' ');
      var step = (item.end - item.start) / words.length;
      words.forEach(function (word, i) {
        var timed = item.w && item.w.length === words.length;
        var a = i === 0 ? item.start : (timed ? item.w[i][0] : item.start + i * step);
        var b = i === words.length - 1 ? item.end : (timed ? item.w[i + 1][0] : item.start + (i + 1) * step);
        if (b - a < 0.03) b = a + 0.03;
        out.push({ t: word, kw: item.kw.indexOf(i) >= 0 ? [0] : [], est: item.est, start: a, end: b, w: [[a, b]], tr: '',
          beats: item.beats });
      });
    });
    return out;
  }

  /* ---------- dados por legenda (guardados no comentario da camada) ---------- */
  function words(text) { return String(text).split(/\s+/).filter(Boolean); }

  function round(v) { return Math.round(v * 1000) / 1000; }

  function pack(d) {
    return encodeURIComponent(JSON.stringify(d, function (k, v) { return typeof v === 'number' ? round(v) : v; }));
  }

  function unpack(s) {
    if (!s) return null;
    try { var d = JSON.parse(decodeURIComponent(s)); return d && typeof d === 'object' ? d : null; } catch (e) { return null; }
  }

  // tempos iguais para n palavras entre a e b
  function spread(n, a, b) {
    var out = [], step = (b - a) / Math.max(1, n);
    for (var i = 0; i < n; i++) out.push([a + i * step, a + (i + 1) * step]);
    return out;
  }

  // novo texto: mantem o tempo das palavras que continuam iguais, na ordem
  function retime(oldText, oldW, newText, a, b) {
    var before = words(oldText), after = words(newText);
    if (before.length === after.length && oldW.length === after.length) return { w: oldW.slice(), est: false };
    var map = [], j = 0, i, k;
    for (i = 0; i < after.length; i++) {
      for (k = j; k < before.length; k++) {
        if (before[k].toLowerCase() === after[i].toLowerCase()) { map[i] = k; j = k + 1; break; }
      }
    }
    var w = [], last = a;
    for (i = 0; i < after.length; i++) {
      if (map[i] !== undefined && oldW[map[i]]) { w[i] = oldW[map[i]].slice(); last = w[i][1]; continue; }
      var next = b;
      for (k = i + 1; k < after.length; k++) if (map[k] !== undefined && oldW[map[k]]) { next = oldW[map[k]][0]; break; }
      var gap = 0;
      for (k = i; k < after.length && (map[k] === undefined || !oldW[map[k]]); k++) gap++;
      var step = Math.max(0, next - last) / gap;
      if (step < 0.08 && i > 0) {  // sem espaco: divide com a palavra anterior
        var from = w[i - 1][0], share = Math.max(0, next - from) / (gap + 1);
        w[i - 1] = [from, from + share];
        last = from + share;
        step = share;
      }
      w[i] = [last, last + step];
      last += step;
    }
    return { w: w, est: true };
  }

  function snap(t, fps) { return Math.round(t * fps) / fps; }

  root.AemCaptions = { keywords: keywords, parseSrt: parseSrt, exportAs: exportAs, build: build, splitWords: splitWords,
    words: words, pack: pack, unpack: unpack, spread: spread, retime: retime, snap: snap };
})(this);
