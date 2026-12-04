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

  root.AemCaptions = { keywords: keywords, parseSrt: parseSrt, exportAs: exportAs, build: build, splitWords: splitWords };
})(this);
