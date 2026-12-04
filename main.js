(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var all = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };
  var C = window.AemCaptions;
  var cep = window.__adobe_cep__;
  var proc = null, busy = false, nextLine = 0, rows = [], comp = { width: 1920, height: 1080, id: 0 };

  var PRESETS = [['none', 'Limpo'], ['pop', 'Pop'], ['karaoke', 'Karaokê'], ['reveal', 'Palavra surge'],
    ['word', 'Uma palavra'], ['typewriter', 'Máquina'], ['glitch', 'Glitch'], ['shake', 'Tremor']];
  var LOOKS = {
    'Edit': { preset: 'karaoke', color: '#ffffff', accent: '#f2b84b', stroke: 4, size: 5, pos: 78 },
    'Anime': { preset: 'pop', color: '#ffffff', accent: '#ff4d5e', stroke: 8, size: 6.5, pos: 76 },
    'Discreto': { preset: 'none', color: '#f2f2f2', accent: '#9fd3ff', stroke: 0, size: 3.5, pos: 88 },
    'Reels': { preset: 'word', color: '#ffffff', accent: '#7dff9b', stroke: 6, size: 5.5, pos: 62 }
  };
  var STYLE_FIELDS = ['color', 'accent', 'stroke', 'size', 'pos', 'font'];
  var preset = 'karaoke', custom = { layer: '', ffx: '' };

  /* ---------- base ---------- */
  function status(msg, kind) { $('status').textContent = msg; $('status').className = kind || ''; }
  function fail(e) { status(e.message, 'err'); }
  function lit(v) { return JSON.stringify(v).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'); }

  function host(name) {
    var args = Array.prototype.slice.call(arguments, 1).map(lit).join(',');
    return new Promise(function (resolve, reject) {
      if (!cep) return reject(new Error('Abra o painel dentro do After Effects.'));
      cep.evalScript('aemText_' + name + '(' + args + ')', function (r) {
        if (typeof r !== 'string' || r.indexOf('OK') !== 0) {
          return reject(new Error(String(r).replace(/^ERR\|/, '') || 'Falha no After Effects.'));
        }
        resolve(r);
      });
    });
  }

  function store(key, value) {
    try {
      if (value === undefined) return JSON.parse(localStorage.getItem(key));
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) { return null; }
  }

  /* ---------- estilo ---------- */
  function rgb(hex) { return [1, 3, 5].map(function (i) { return parseInt(hex.substr(i, 2), 16) / 255; }); }
  function num(id, fallback) { var v = parseFloat($(id).value); return isFinite(v) ? v : fallback; }

  function style() {
    return {
      preset: preset, color: rgb($('color').value), accent: rgb($('accent').value),
      size: num('size', 5), pos: num('pos', 78), stroke: Math.max(0, num('stroke', 0)),
      font: $('font').value.trim(), safe: $('safeArea').checked, beat: $('beat').checked,
      exit: $('exit').checked, ffx: custom.ffx
    };
  }

  function styleData() {
    var data = { preset: preset, safeArea: $('safeArea').checked, beat: $('beat').checked, exit: $('exit').checked,
      templateName: custom.layer, ffx: custom.ffx };
    STYLE_FIELDS.forEach(function (k) { data[k] = $(k).value; });
    return data;
  }

  // aceita so os campos conhecidos (o arquivo pode vir de outra pessoa)
  function applyStyle(data) {
    if (!data || typeof data !== 'object') return;
    if (typeof data.templateName === 'string') custom.layer = data.templateName;
    if (typeof data.ffx === 'string' && /\.ffx$/i.test(data.ffx)) custom.ffx = data.ffx;
    if (PRESETS.some(function (p) { return p[0] === data.preset; }) || data.preset === 'layer' ||
        (data.preset === 'ffx' && custom.ffx)) preset = data.preset;
    STYLE_FIELDS.forEach(function (k) {
      if (typeof data[k] === 'string' || typeof data[k] === 'number') $(k).value = String(data[k]).slice(0, 80);
    });
    ['safeArea', 'beat', 'exit'].forEach(function (k) { if (typeof data[k] === 'boolean') $(k).checked = data[k]; });
    all('#presets button').forEach(function (b) { b.setAttribute('aria-pressed', b.value === preset); });
    $('templateBtn').setAttribute('aria-pressed', preset === 'layer');
    $('ffxBtn').setAttribute('aria-pressed', preset === 'ffx');
    $('custom').textContent = preset === 'layer' ? 'Modelo: ' + custom.layer + '. Cor, fonte e posição vêm dele.'
      : preset === 'ffx' ? 'Preset: ' + custom.ffx.split(/[\\/]/).pop()
      : 'Anime uma camada de texto no After, selecione ela e clique.';
    store('aemtext-style', styleData());
    preview();
  }

  function choice(parent, label, value, onClick) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'btn'; b.textContent = label; b.value = value;
    b.onclick = onClick;
    $(parent).appendChild(b);
    return b;
  }

  /* ---------- previa ---------- */
  var tick = 0;
  var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function lines(id) {
    return $(id || 'lyrics').value.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
  }

  function preview() {
    var parsed = C.keywords(lines()[0] || 'Sua legenda aparece assim');
    var words = parsed.t.split(' ').slice(0, 8);
    var box = $('sample'), height = $('stage').clientHeight || 160;
    var s = style(), step = tick % (words.length + 2);
    var px = Math.max(9, height * s.size / 100 * 1.5);
    box.textContent = '';
    box.style.fontSize = px + 'px';
    box.style.top = (s.safe ? Math.min(72, Math.max(15, s.pos)) : s.pos) + '%';
    box.style.fontFamily = s.font ? '"' + s.font.split('-')[0].replace(/"/g, '') + '", sans-serif' : '';
    box.style.webkitTextStroke = s.stroke ? Math.min(px / 5, s.stroke / 2) + 'px #000' : '0';
    $('stage').classList.toggle('guard', s.safe);
    words.forEach(function (w, i) {
      if (preset === 'word' && i !== Math.min(step, words.length - 1)) return;
      var span = document.createElement('span');
      span.textContent = w + ' ';
      var active = parsed.kw.indexOf(i) >= 0 || (preset === 'karaoke' && i === step);
      span.style.color = active ? $('accent').value : $('color').value;
      if (!calm) {
        if (preset === 'reveal' && i > step) span.style.opacity = 0;
        if (preset === 'typewriter' && i > step) span.style.opacity = 0;
        if (preset === 'pop' && step === 0) span.style.transform = 'scale(.7)';
        if (preset === 'shake') span.style.transform = 'translate(' + ((tick + i) % 3 - 1) + 'px,' + ((tick * 2 + i) % 3 - 1) + 'px)';
        if (preset === 'glitch' && step === 0) span.style.transform = 'translateX(' + (i % 2 ? 6 : -6) + 'px)';
      }
      box.appendChild(span);
    });
  }

  /* ---------- abas ---------- */
  var tabs = all('[role=tab]');
  function openTab(tab) {
    tabs.forEach(function (t) {
      var on = t === tab;
      t.setAttribute('aria-selected', on);
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute('aria-controls')).hidden = !on;
    });
    if (tab.id === 'tab-review' && cep && !busy) reload().catch(fail);
  }
  tabs.forEach(function (tab, i) {
    tab.onclick = function () { openTab(tab); };
    tab.onkeydown = function (e) {
      var move = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!move) return;
      var other = tabs[(i + move + tabs.length) % tabs.length];
      openTab(other); other.focus();
    };
  });

  /* ---------- revisar ---------- */
  function reload() {
    return host('list').then(function (r) {
      var data = r.split('\n'), head = data.shift().split('|');
      comp = { width: +head[1], height: +head[2], id: +head[3] };
      var tr = {};
      var found = data.map(function (line) {
        var p = line.split('\t');
        return { uid: p[0], start: +p[1], end: +p[2], kind: p[3], text: decodeURIComponent(p[4]).replace(/[\r\n]+/g, ' '),
          kw: p[5] ? p[5].split(',').map(Number) : [] };
      });
      found.forEach(function (f) { if (f.kind === 'tr') tr[f.uid] = f.text; });
      rows = found.filter(function (f) { return f.kind === 'main'; })
        .sort(function (a, b) { return a.start - b.start; });
      rows.forEach(function (f) { f.tr = tr[f.uid] || ''; });
      draw();
    });
  }

  function field(type, value, label) {
    var input = document.createElement('input');
    input.type = type; input.value = value; input.setAttribute('aria-label', label);
    return input;
  }

  function draw() {
    var list = $('rows');
    list.textContent = '';
    $('empty').hidden = rows.length > 0;
    $('resyncBtn').disabled = true;
    rows.forEach(function (row, i) {
      var li = document.createElement('li'), n = i + 1;
      var mark = field('checkbox', '', 'Marcar legenda ' + n);
      mark.onchange = function () { row.marked = mark.checked; $('resyncBtn').disabled = busy || !rows.some(function (r) { return r.marked; }); };
      var text = field('text', row.text, 'Texto da legenda ' + n);
      var start = field('number', row.start.toFixed(2), 'Início da legenda ' + n + ' em segundos');
      var end = field('number', row.end.toFixed(2), 'Fim da legenda ' + n + ' em segundos');
      start.step = end.step = '0.05';
      function save() {
        var a = parseFloat(start.value), b = parseFloat(end.value);
        if (!isFinite(a) || !isFinite(b) || b <= a) return status('O fim precisa ser depois do início.', 'err');
        host('update', comp.id, row.uid, text.value === row.text ? null : text.value, a, b)
          .then(function () { row.text = text.value; row.start = a; row.end = b; status('Legenda ' + n + ' atualizada.', 'ok'); })
          .catch(fail);
      }
      text.onchange = start.onchange = end.onchange = save;
      var times = document.createElement('div'); times.className = 'times';
      var dash = document.createElement('span'); dash.textContent = 'até'; dash.className = 'muted';
      times.appendChild(start); times.appendChild(dash); times.appendChild(end);
      var go = document.createElement('button');
      go.type = 'button'; go.className = 'btn'; go.textContent = 'Ver'; go.setAttribute('aria-label', 'Ir para a legenda ' + n);
      go.onclick = function () { host('goto', comp.id, parseFloat(start.value) + 0.01).catch(fail); };
      li.appendChild(mark); li.appendChild(text); li.appendChild(document.createElement('span')); li.appendChild(times); li.appendChild(go);
      list.appendChild(li);
    });
  }

  /* ---------- IA ---------- */
  function setBusy(b) {
    busy = b;
    ['autoBtn', 'allBtn', 'nextBtn', 'clearBtn', 'srtBtn', 'reloadBtn'].forEach(function (id) { $(id).disabled = b; });
    $('resyncBtn').disabled = b || !rows.some(function (r) { return r.marked; });
    $('autoBtn').hidden = b; $('cancelBtn').hidden = !b; $('bar').hidden = !b;
    if (b) progress(0);
  }
  function progress(v) {
    $('bar').firstElementChild.style.transform = 'scaleX(' + v / 100 + ')';
    $('bar').setAttribute('aria-valuenow', v);
  }

  // roda o motor Python; resolve com {res, info}
  function runEngine(extra, window_) {
    var fs, path, os, cp;
    try { fs = require('fs'); path = require('path'); os = require('os'); cp = require('child_process'); }
    catch (e) { return Promise.reject(new Error('Node não está ativo no painel. Rode o INSTALAR.bat e reabra o After.')); }

    return host('info').then(function (r) {
      var p = r.split('\n');
      var info = { file: decodeURIComponent(p[1]), start: +p[2], inPoint: +p[3], outPoint: +p[4], stretch: +p[5] / 100, compId: +p[6] };
      var py = path.join(process.env.APPDATA || '', 'AeM-Text', 'venv', 'Scripts', 'python.exe');
      if (!fs.existsSync(py)) throw new Error('Motor de IA não instalado. Rode o INSTALAR.bat.');
      var from = info.inPoint, to = info.outPoint;
      if (window_) { from = Math.max(from, window_[0]); to = Math.min(to, window_[1]); }
      if (to <= from) throw new Error('A camada selecionada não cobre esse trecho.');
      var ext = decodeURI(cep.getSystemPath('extension')).replace(/^file:\/+/, '');
      var tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aemtext-'));
      var job = path.join(tmp, 'job.json'), out = path.join(tmp, 'out.json');
      var data = {
        file: info.file, from: (from - info.start) / info.stretch, to: (to - info.start) / info.stretch,
        model: $('model').value, lang: $('lang').value, music: $('music').checked, separate: $('separate').checked,
        beats: $('beat').checked, words: Math.max(1, parseInt($('words').value, 10) || 4)
      };
      Object.keys(extra).forEach(function (k) { data[k] = extra[k]; });
      fs.writeFileSync(job, JSON.stringify(data), 'utf8');

      return new Promise(function (resolve, reject) {
        var stageName = 'Preparando', errTail = '', buf = '';
        setBusy(true);
        status('Preparando. Na primeira vez os modelos são baixados.');
        var child = proc = cp.spawn(py, ['-u', path.join(ext, 'engine', 'transcribe.py'), job, out], { windowsHide: true });
        var ended = false;
        function done(error, res) {
          if (ended) return;
          ended = true; proc = null; setBusy(false);
          try { [job, out].forEach(function (f) { if (fs.existsSync(f)) fs.unlinkSync(f); }); fs.rmdirSync(tmp); } catch (e) {}
          if (error) reject(error); else resolve({ res: res, info: info });
        }
        child.stdout.on('data', function (d) {
          buf += d; var parts = buf.split('\n'); buf = parts.pop();
          parts.forEach(function (l) {
            var s = l.match(/^STAGE (.+?)\s*$/), m = l.match(/^PROGRESS (\d+)/);
            if (s) stageName = s[1];
            if (m) { progress(+m[1]); status(stageName + ': ' + m[1] + '%'); }
          });
        });
        child.stderr.on('data', function (d) { errTail = (errTail + d).slice(-400); });
        child.on('error', function (e) { done(e); });
        child.on('close', function (code) {
          if (child.cancelled) return done(new Error('Cancelado.'));
          var res;
          try { res = JSON.parse(fs.readFileSync(out, 'utf8')); }
          catch (e) { return done(new Error('A IA falhou (código ' + code + '): ' + errTail)); }
          done(res.error ? new Error(res.error) : null, res);
        });
      });
    });
  }

  function options(translation) {
    return { shift: num('offset', 0) / 1000, preset: preset, translation: translation };
  }

  $('autoBtn').onclick = function () {
    if (busy) return;
    var text = lines(), translation = lines('translation');
    $('autoBtn').disabled = true;
    runEngine({ lines: text.map(function (l) { return C.keywords(l).t; }) }).then(function (r) {
      // os destaques saem antes da IA e voltam aqui, pelo indice da linha
      r.res.captions.forEach(function (c) { if (typeof c.i === 'number') c.t = text[c.i]; });
      var items = C.build(r.res.captions, r.res.beats, r.info, options(translation));
      if (!items.length) throw new Error('Nenhuma fala encontrada nesse trecho.');
      status('Criando ' + items.length + ' camadas...');
      return host('create', r.info.compId, items, style()).then(function () {
        var msg = items.length + ' legendas criadas.';
        if (r.res.estimated) msg += ' ' + r.res.estimated + ' com tempo estimado (nome começa com "?").';
        if (r.res.removed) msg += ' ' + r.res.removed + ' linhas sem voz ficaram de fora.';
        if (r.res.warning) msg += ' ' + r.res.warning;
        status(msg, r.res.warning ? 'err' : 'ok');
      });
    }).catch(fail).then(function () { $('autoBtn').disabled = busy; });
  };

  $('resyncBtn').onclick = function () {
    var marked = rows.filter(function (r) { return r.marked; });
    if (!marked.length || busy) return;
    var window_ = [marked[0].start - 1.5, marked[marked.length - 1].end + 1.5];
    var translation = marked.map(function (r) { return r.tr; });
    var marks = marked.map(function (r) {  // devolve os *destaques*
      return r.text.split(' ').map(function (w, i) { return r.kw.indexOf(i) >= 0 ? '*' + w + '*' : w; }).join(' ');
    });
    $('resyncBtn').disabled = true;
    runEngine({ lines: marked.map(function (r) { return r.text; }) }, window_).then(function (r) {
      if (r.res.captions.length !== marked.length) {
        throw new Error('Não achei todas as frases nesse trecho. Nada foi alterado.');
      }
      r.res.captions.forEach(function (c, i) { c.t = marks[typeof c.i === 'number' ? c.i : i]; });
      var items = C.build(r.res.captions, r.res.beats, r.info, options(translation));
      return host('replace', r.info.compId, marked.map(function (m) { return m.uid; }), items, style())
        .then(reload).then(function () { status(marked.length + ' legendas ressincronizadas.', 'ok'); });
    }).catch(fail).then(function () { $('resyncBtn').disabled = busy || !rows.some(function (r) { return r.marked; }); });
  };

  $('cancelBtn').onclick = function () { if (proc) { proc.cancelled = true; proc.kill(); } };

  /* ---------- sem IA ---------- */
  function manual(text, a, b, translation) {
    var p = C.keywords(text), words = p.t.split(' '), step = (b - a) / words.length;
    return { t: p.t, kw: p.kw, start: a, end: b, tr: translation || '',
      w: words.map(function (_, i) { return [a + i * step, a + (i + 1) * step]; }) };
  }
  function shaped(items) { return preset === 'word' ? C.splitWords(items) : items; }

  $('allBtn').onclick = function () {
    var ls = lines(), tr = lines('translation'), d = Math.max(0.2, num('dur', 2));
    if (!ls.length) return status('Cole o texto primeiro.', 'err');
    host('time').then(function (r) {
      var t0 = +r.split('|')[1];
      var items = shaped(ls.map(function (t, i) { return manual(t, t0 + i * d, t0 + (i + 1) * d, tr[i]); }));
      return host('create', 0, items, style());
    }).then(function () { status(ls.length + ' legendas criadas.', 'ok'); }).catch(fail);
  };

  $('nextBtn').onclick = function () {
    var ls = lines(), d = Math.max(0.2, num('dur', 2));
    if (!ls.length) return status('Cole o texto primeiro.', 'err');
    if (nextLine >= ls.length) nextLine = 0;
    var i = nextLine, s = style();
    if (s.preset === 'word') s.preset = 'pop';
    $('nextBtn').disabled = true;
    host('time').then(function (r) {
      var t = +r.split('|')[1];
      return host('next', manual(ls[i], t, t + d, lines('translation')[i]), s);
    }).then(function () { nextLine = i + 1; status('Linha ' + (i + 1) + ' de ' + ls.length + ' marcada.', 'ok'); })
      .catch(fail).then(function () { $('nextBtn').disabled = false; });
  };

  /* ---------- arquivos ---------- */
  function readFile(input, then) {
    input.onchange = function () {
      var f = input.files[0]; input.value = '';
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () { then(reader.result); };
      reader.readAsText(f, 'utf-8');
    };
    input.click();
  }

  function saveFile(name, text) {
    var dialog = window.cep && window.cep.fs && window.cep.fs.showSaveDialogEx;
    if (!dialog) {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
      a.download = name; a.click();
      return status(name + ' baixado.', 'ok');
    }
    var picked = window.cep.fs.showSaveDialogEx('Salvar ' + name, '', [name.split('.').pop()], name);
    if (!picked || !picked.data) return;
    try { require('fs').writeFileSync(picked.data, text, 'utf8'); status('Arquivo salvo.', 'ok'); }
    catch (e) { status('Não consegui salvar: ' + e.message, 'err'); }
  }

  $('srtBtn').onclick = function () {
    readFile($('srtFile'), function (text) {
      var cues = C.parseSrt(text);
      if (!cues.length) return status('Não achei legendas nesse SRT. Salve o arquivo em UTF-8.', 'err');
      var items = shaped(cues.map(function (c) { return manual(c.t, c.start, c.end); }));
      host('create', 0, items, style())
        .then(function () { status(cues.length + ' legendas criadas a partir do SRT.', 'ok'); }).catch(fail);
    });
  };

  all('[data-export]').forEach(function (b) {
    b.onclick = function () {
      var kind = b.getAttribute('data-export');
      reload().then(function () {
        if (!rows.length) throw new Error('Não há legendas para exportar nesta comp.');
        saveFile('legendas.' + kind, C.exportAs(kind, rows, comp.width, comp.height));
      }).catch(fail);
    };
  });

  $('templateBtn').onclick = function () {
    host('setTemplate').then(function (r) {
      custom.layer = decodeURIComponent(r.slice(3));
      applyStyle({ preset: 'layer' });
      status('Camada "' + custom.layer + '" salva como modelo neste projeto.', 'ok');
    }).catch(fail);
  };
  $('ffxBtn').onclick = function () {
    var dialog = window.cep && window.cep.fs && window.cep.fs.showOpenDialogEx;
    if (!dialog) return status('Abra o painel dentro do After Effects.', 'err');
    var picked = window.cep.fs.showOpenDialogEx(false, false, 'Escolha o preset de animação', '', ['ffx']);
    if (!picked || !picked.data || !picked.data[0]) return;
    custom.ffx = picked.data[0];
    applyStyle({ preset: 'ffx' });
    status('Preset .ffx escolhido.', 'ok');
  };

  $('styleSave').onclick = function () { saveFile('estilo-aemtext.json', JSON.stringify(styleData(), null, 2)); };
  $('styleOpen').onclick = function () {
    readFile($('styleFile'), function (text) {
      try { applyStyle(JSON.parse(text)); status('Estilo aplicado.', 'ok'); }
      catch (e) { status('Esse arquivo não é um estilo válido.', 'err'); }
    });
  };

  $('reloadBtn').onclick = function () { reload().then(function () { status(rows.length + ' legendas na comp.'); }).catch(fail); };

  var confirmTimer = null;
  function disarm() { clearTimeout(confirmTimer); confirmTimer = null; $('clearBtn').textContent = 'Apagar todas as legendas desta comp'; }
  $('clearBtn').onclick = function () {
    if (!confirmTimer) {
      $('clearBtn').textContent = 'Clique de novo para apagar';
      confirmTimer = setTimeout(disarm, 4000);
      return;
    }
    disarm();
    host('clear').then(function (r) {
      nextLine = 0; rows = []; draw();
      status(r.split('|')[1] + ' camadas apagadas. Ctrl+Z desfaz.', 'ok');
    }).catch(fail);
  };

  /* ---------- inicio ---------- */
  PRESETS.forEach(function (p) {
    choice('presets', p[1], p[0], function () { applyStyle({ preset: p[0] }); });
  });
  Object.keys(LOOKS).forEach(function (name) {
    choice('looks', name, name, function () { applyStyle(LOOKS[name]); status('Visual "' + name + '" aplicado.'); });
  });
  all('[data-ratio]').forEach(function (b) {
    b.onclick = function () {
      all('[data-ratio]').forEach(function (o) { o.setAttribute('aria-pressed', o === b); });
      $('stage').className = b.getAttribute('data-ratio');
      preview();
    };
  });
  $('panel-style').addEventListener('input', function () { store('aemtext-style', styleData()); preview(); });
  $('lyrics').addEventListener('input', function () {
    nextLine = 0;
    var n = lines().length;
    $('count').textContent = n + (n === 1 ? ' linha' : ' linhas');
    preview();
  });
  $('lang').value = 'pt';
  applyStyle(store('aemtext-style') || LOOKS.Edit);
  if (!calm) setInterval(function () { tick++; preview(); }, 420);
})();
