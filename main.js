(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var all = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };
  var C = window.AemCaptions;
  var cep = window.__adobe_cep__;
  var proc = null, busy = false, nextLine = 0;
  var App = window.AemApp = { tab: 'text' };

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
  function css(c, fallback) {
    if (!c || c.length < 3) return fallback;
    return 'rgb(' + c.slice(0, 3).map(function (v) { return Math.round(v * 255); }).join(',') + ')';
  }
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
    all('#presets .card').forEach(function (b) { b.setAttribute('aria-pressed', b.value === preset); });
    $('templateBtn').setAttribute('aria-pressed', preset === 'layer');
    $('ffxBtn').setAttribute('aria-pressed', preset === 'ffx');
    $('custom').textContent = preset === 'layer' ? 'Modelo: ' + custom.layer + '. Cor, fonte e posição vêm dele.'
      : preset === 'ffx' ? 'Preset: ' + custom.ffx.split(/[\\/]/).pop()
      : 'Anime uma camada de texto no After, selecione ela e clique.';
    store('aemtext-style', styleData());
    preview();
    if (App.onStyle) App.onStyle();
  }

  // card de animacao com uma miniatura que toca no hover
  function card(label, value) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'card glass'; b.value = value;
    var demo = document.createElement('span');
    demo.className = 'demo demo-' + value;
    demo.setAttribute('aria-hidden', 'true');
    ['essa', 'é', 'minha'].forEach(function (w, i) {
      var s = document.createElement('i'); s.textContent = w; s.style.setProperty('--i', i); demo.appendChild(s);
    });
    var name = document.createElement('span'); name.className = 'name'; name.textContent = label;
    b.appendChild(demo); b.appendChild(name);
    b.onclick = function () { applyStyle({ preset: value }); };
    $('presets').appendChild(b);
  }

  function chip(parent, label, onClick) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'btn'; b.textContent = label; b.onclick = onClick;
    $(parent).appendChild(b);
  }

  // reflexo do vidro acompanha o cursor
  document.addEventListener('pointermove', function (e) {
    var el = e.target.closest && e.target.closest('.glass');
    if (!el) return;
    var r = el.getBoundingClientRect();
    el.style.setProperty('--mx', (e.clientX - r.left) + 'px');
    el.style.setProperty('--my', (e.clientY - r.top) + 'px');
  });

  /* ---------- previa da aba Estilo ---------- */
  var tick = 0;
  var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function lines(id) {
    return $(id || 'lyrics').value.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
  }

  function preview() {
    if (App.tab === 'review') return;  // a aba Revisar desenha a frase escolhida
    var parsed = C.keywords(lines()[0] || 'Sua legenda aparece assim');
    var words = parsed.t.split(' ').slice(0, 8);
    var box = $('sample'), height = $('stage').clientHeight || 160;
    var s = style(), step = tick % (words.length + 2);
    var px = Math.max(9, height * s.size / 100 * 1.5);
    box.textContent = '';
    box.style.opacity = '';
    box.style.transform = '';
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
        if ((preset === 'reveal' || preset === 'typewriter') && i > step) span.style.opacity = 0;
        if (preset === 'pop' && step === 0) span.style.transform = 'scale(.7)';
        if (preset === 'shake') span.style.transform = 'translate(' + ((tick + i) % 3 - 1) + 'px,' + ((tick * 2 + i) % 3 - 1) + 'px)';
        if (preset === 'glitch' && step === 0) span.style.transform = 'translateX(' + (i % 2 ? 6 : -6) + 'px)';
      }
      box.appendChild(span);
    });
  }

  /* ---------- abas ---------- */
  var tabs = all('[role=tab]');
  function ink(tab) {
    var line = $('tabInk');
    line.style.width = tab.offsetWidth + 'px';
    line.style.transform = 'translateX(' + tab.offsetLeft + 'px)';
  }
  function openTab(tab) {
    tabs.forEach(function (t) {
      var on = t === tab;
      t.setAttribute('aria-selected', on);
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute('aria-controls')).hidden = !on;
    });
    ink(tab);
    App.tab = tab.id.replace('tab-', '');
    document.body.setAttribute('data-tab', App.tab);
    if (App.onTab) App.onTab(App.tab);
    preview();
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
  window.addEventListener('resize', function () {
    ink(tabs.filter(function (t) { return t.getAttribute('aria-selected') === 'true'; })[0]);
  });

  /* ---------- motor (Python) ---------- */
  function setBusy(b) {
    busy = b;
    ['autoBtn', 'allBtn', 'nextBtn', 'srtBtn'].forEach(function (id) { $(id).disabled = b; });
    $('autoBtn').hidden = b; $('cancelBtn').hidden = !b; $('bar').hidden = !b;
    if (b) progress(0);
    if (App.onBusy) App.onBusy(b);
  }
  function progress(v) {
    $('bar').firstElementChild.style.transform = 'scaleX(' + v / 100 + ')';
    $('bar').setAttribute('aria-valuenow', v);
  }

  function node() {
    try {
      return { fs: require('fs'), path: require('path'), os: require('os'), cp: require('child_process') };
    } catch (e) {
      throw new Error('Node não está ativo no painel. Rode o INSTALAR.bat e reabra o After.');
    }
  }

  // roda engine/transcribe.py com os dados; resolve com a resposta em JSON
  function spawnEngine(data, quiet) {
    return new Promise(function (resolve, reject) {
      var n = node(), fs = n.fs, path = n.path;
      var py = path.join(process.env.APPDATA || '', 'AeM-Text', 'venv', 'Scripts', 'python.exe');
      if (!fs.existsSync(py)) throw new Error('Motor de IA não instalado. Rode o INSTALAR.bat.');
      var ext = decodeURI(cep.getSystemPath('extension')).replace(/^file:\/+/, '');
      var tmp = fs.mkdtempSync(path.join(n.os.tmpdir(), 'aemtext-'));
      var job = path.join(tmp, 'job.json'), out = path.join(tmp, 'out.json');
      fs.writeFileSync(job, JSON.stringify(data), 'utf8');
      var stageName = 'Preparando', errTail = '', buf = '', ended = false;
      if (!quiet) { setBusy(true); status('Preparando. Na primeira vez os modelos são baixados.'); }
      var child = proc = n.cp.spawn(py, ['-u', path.join(ext, 'engine', 'transcribe.py'), job, out], { windowsHide: true });
      function done(error, res) {
        if (ended) return;
        ended = true; proc = null;
        if (!quiet) setBusy(false);
        try { [job, out].forEach(function (f) { if (fs.existsSync(f)) fs.unlinkSync(f); }); fs.rmdirSync(tmp); } catch (e) {}
        if (error) reject(error); else resolve(res);
      }
      child.stdout.on('data', function (d) {
        buf += d; var parts = buf.split('\n'); buf = parts.pop();
        parts.forEach(function (l) {
          var s = l.match(/^STAGE (.+?)\s*$/), m = l.match(/^PROGRESS (\d+)/);
          if (s) stageName = s[1];
          if (m && !quiet) { progress(+m[1]); status(stageName + ': ' + m[1] + '%'); }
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
  }

  // de onde vem o audio: dados salvos na legenda ou a camada selecionada
  function audioInfo(src) {
    if (src && src.f) {
      return Promise.resolve({ file: src.f, start: src.s, stretch: src.x, inPoint: src.i, outPoint: src.o, compId: App.compId || 0 });
    }
    return host('info').then(function (r) {
      var p = r.split('\n');
      return { file: decodeURIComponent(p[1]), start: +p[2], inPoint: +p[3], outPoint: +p[4], stretch: +p[5] / 100, compId: +p[6] };
    });
  }

  function runEngine(extra, window_, src) {
    return audioInfo(src).then(function (info) {
      var from = info.inPoint, to = info.outPoint;
      if (window_) { from = Math.max(from, window_[0]); to = Math.min(to, window_[1]); }
      if (to <= from) throw new Error('O áudio não cobre esse trecho.');
      var data = {
        file: info.file, from: (from - info.start) / info.stretch, to: (to - info.start) / info.stretch,
        model: $('model').value, lang: $('lang').value, music: $('music').checked, separate: $('separate').checked,
        beats: $('beat').checked, words: Math.max(1, parseInt($('words').value, 10) || 4)
      };
      Object.keys(extra).forEach(function (k) { data[k] = extra[k]; });
      return spawnEngine(data).then(function (res) { return { res: res, info: info }; });
    });
  }

  function srcOf(info) {
    return info ? { f: info.file, s: info.start, x: info.stretch, i: info.inPoint, o: info.outPoint } : null;
  }

  // dados que ficam na camada: tempo por palavra, animacao, cores, efeitos e audio de origem
  function attach(items, s, src) {
    items.forEach(function (it) {
      it.d = {
        v: 2, p: s.preset, a: s.accent, c: s.color, w: it.w || [], kw: it.kw || [],
        bt: s.beat ? it.beats || [] : [], fx: it.fx || null, est: !!it.est, src: src || null
      };
      it.enc = C.pack(it.d);
    });
    return items;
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
      var s = style();
      var items = attach(C.build(r.res.captions, r.res.beats, r.info, options(translation)), s, srcOf(r.info));
      if (!items.length) throw new Error('Nenhuma fala encontrada nesse trecho.');
      status('Criando ' + items.length + ' camadas...');
      App.compId = r.info.compId;
      return host('create', r.info.compId, items, s).then(function () {
        var msg = items.length + ' legendas criadas.';
        if (r.res.estimated) msg += ' ' + r.res.estimated + ' com tempo estimado: veja em Revisar.';
        if (r.res.removed) msg += ' ' + r.res.removed + ' linhas sem voz ficaram de fora.';
        if (r.res.warning) msg += ' ' + r.res.warning;
        status(msg, r.res.warning ? 'err' : 'ok');
      });
    }).catch(fail).then(function () { $('autoBtn').disabled = busy; });
  };

  $('cancelBtn').onclick = function () { if (proc) { proc.cancelled = true; proc.kill(); } };

  /* ---------- sem IA ---------- */
  function manual(text, a, b, translation) {
    var p = C.keywords(text), words = p.t.split(' '), step = (b - a) / words.length;
    return { t: p.t, kw: p.kw, start: a, end: b, tr: translation || '', est: true,
      w: words.map(function (_, i) { return [a + i * step, a + (i + 1) * step]; }) };
  }
  function shaped(items) { return preset === 'word' ? C.splitWords(items) : items; }

  $('allBtn').onclick = function () {
    var ls = lines(), tr = lines('translation'), d = Math.max(0.2, num('dur', 2));
    if (!ls.length) return status('Cole o texto primeiro.', 'err');
    host('time').then(function (r) {
      var t0 = +r.split('|')[1], s = style();
      var items = attach(shaped(ls.map(function (t, i) { return manual(t, t0 + i * d, t0 + (i + 1) * d, tr[i]); })), s, null);
      return host('create', 0, items, s);
    }).then(function () { status(ls.length + ' legendas criadas. Ajuste o tempo das palavras em Revisar.', 'ok'); }).catch(fail);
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
      return host('next', attach([manual(ls[i], t, t + d, lines('translation')[i])], s, null)[0], s);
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

  function pickFfx(title) {
    var dialog = window.cep && window.cep.fs && window.cep.fs.showOpenDialogEx;
    if (!dialog) { status('Abra o painel dentro do After Effects.', 'err'); return null; }
    var picked = window.cep.fs.showOpenDialogEx(false, false, title, '', ['ffx']);
    return picked && picked.data && picked.data[0] ? picked.data[0] : null;
  }

  $('srtBtn').onclick = function () {
    readFile($('srtFile'), function (text) {
      var cues = C.parseSrt(text);
      if (!cues.length) return status('Não achei legendas nesse SRT. Salve o arquivo em UTF-8.', 'err');
      var s = style();
      var items = attach(shaped(cues.map(function (c) { return manual(c.t, c.start, c.end); })), s, null);
      host('create', 0, items, s)
        .then(function () { status(cues.length + ' legendas criadas a partir do SRT.', 'ok'); }).catch(fail);
    });
  };

  $('templateBtn').onclick = function () {
    host('setTemplate').then(function (r) {
      custom.layer = decodeURIComponent(r.slice(3));
      applyStyle({ preset: 'layer' });
      status('Camada "' + custom.layer + '" salva como modelo neste projeto.', 'ok');
    }).catch(fail);
  };
  $('ffxBtn').onclick = function () {
    var file = pickFfx('Escolha o preset de animação');
    if (!file) return;
    custom.ffx = file;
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

  /* ---------- inicio ---------- */
  PRESETS.forEach(function (p) { card(p[1], p[0]); });
  Object.keys(LOOKS).forEach(function (name) {
    chip('looks', name, function () { applyStyle(LOOKS[name]); status('Visual "' + name + '" aplicado.'); });
  });
  all('[data-ratio]').forEach(function (b) {
    b.onclick = function () {
      all('[data-ratio]').forEach(function (o) { o.setAttribute('aria-pressed', o === b); });
      $('stage').className = b.getAttribute('data-ratio');
      preview();
      if (App.onStyle) App.onStyle();
    };
  });
  $('panel-style').addEventListener('input', function () { store('aemtext-style', styleData()); preview(); if (App.onStyle) App.onStyle(); });
  $('lyrics').addEventListener('input', function () {
    nextLine = 0;
    var n = lines().length;
    $('count').textContent = n + (n === 1 ? ' linha' : ' linhas');
    preview();
  });
  $('lang').value = 'pt';

  App.host = host; App.status = status; App.fail = fail; App.style = style; App.rgb = rgb; App.css = css;
  App.store = store; App.runEngine = runEngine; App.spawnEngine = spawnEngine; App.attach = attach;
  App.saveFile = saveFile; App.pickFfx = pickFfx; App.isBusy = function () { return busy; };
  App.calm = calm; App.presetName = function (v) {
    var p = PRESETS.filter(function (x) { return x[0] === v; })[0];
    return p ? p[1] : v === 'layer' ? 'Minha camada' : v === 'ffx' ? 'Arquivo .ffx' : 'Versão antiga';
  };

  applyStyle(store('aemtext-style') || LOOKS.Edit);
  openTab(tabs[0]);
  if (!calm) setInterval(function () { tick++; preview(); }, 420);
})();
