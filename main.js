(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var cep = window.__adobe_cep__;
  var proc = null, nextLine = 0, busy = false;

  function status(msg, kind) { $('status').textContent = msg; $('status').className = kind || ''; }

  // JSON vira literal do ExtendScript (que não tem JSON nativo)
  function lit(v) { return JSON.stringify(v).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'); }

  function host(call) {
    return new Promise(function (resolve, reject) {
      if (!cep) return reject(new Error('Abra o painel dentro do After Effects.'));
      cep.evalScript(call, function (r) {
        if (typeof r !== 'string' || r.indexOf('OK') !== 0) {
          return reject(new Error(String(r).replace(/^ERR\|/, '') || 'Falha no After Effects.'));
        }
        resolve(r);
      });
    });
  }

  function lines() {
    return $('lyrics').value.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
  }
  function refresh() { var n = lines().length; $('count').textContent = n + (n === 1 ? ' linha' : ' linhas'); }

  function style() {
    var h = $('color').value;
    return {
      size: +$('size').value || 5, pos: +$('pos').value || 80, stroke: +$('stroke').value || 0,
      color: [1, 3, 5].map(function (i) { return parseInt(h.substr(i, 2), 16) / 255; })
    };
  }

  function create(compId, items) {
    return host('aemText_create(' + lit(compId) + ',' + lit(items) + ',' + lit(style()) + ')');
  }

  function fail(e) { status(e.message, 'err'); }

  function setBusy(b) {
    busy = b;
    ['autoBtn', 'allBtn', 'nextBtn', 'clearBtn', 'srtBtn'].forEach(function (id) { $(id).disabled = b; });
    $('cancelBtn').hidden = !b; $('bar').hidden = !b;
    if (b) $('bar').firstElementChild.style.width = '0';
  }

  function parseSrt(text) {
    function sec(t) { var m = t.match(/(\d+):(\d+):(\d+)[,.](\d+)/); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +('0.' + m[4]) : null; }
    return text.replace(/^﻿/, '').replace(/\r/g, '').split(/\n\s*\n/).map(function (block) {
      var ls = block.split('\n'), i = 0;
      while (i < ls.length && ls[i].indexOf('-->') < 0) i++;
      if (i === ls.length) return null;
      var t = ls[i].split('-->'), a = sec(t[0]), b = sec(t[1]);
      var body = ls.slice(i + 1).join('\r').replace(/<[^>]+>/g, '').trim();
      return a === null || b === null || !body ? null : { t: body, start: a, end: b };
    }).filter(Boolean);
  }

  $('lyrics').addEventListener('input', function () { nextLine = 0; refresh(); });

  $('srtBtn').onclick = function () { $('srtFile').click(); };
  $('srtFile').onchange = function () {
    var f = this.files[0]; this.value = '';
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () {
      var cues = parseSrt(reader.result);
      if (!cues.length) return status('Não achei legendas nesse SRT (salve em UTF-8).', 'err');
      create(0, cues).then(function () { status(cues.length + ' legendas criadas a partir do SRT.', 'ok'); }).catch(fail);
    };
    reader.readAsText(f, 'utf-8');
  };

  $('allBtn').onclick = function () {
    var ls = lines(), d = Math.max(0.2, +$('dur').value || 2);
    if (!ls.length) return status('Cole o texto primeiro.', 'err');
    host('aemText_time()').then(function (r) {
      var t0 = +r.split('|')[1];
      return create(0, ls.map(function (t, i) { return { t: t, start: t0 + i * d, end: t0 + (i + 1) * d }; }));
    }).then(function () { status(ls.length + ' legendas criadas.', 'ok'); }).catch(fail);
  };

  $('nextBtn').onclick = function () {
    var ls = lines(), d = Math.max(0.2, +$('dur').value || 2);
    if (!ls.length) return status('Cole o texto primeiro.', 'err');
    if (nextLine >= ls.length) nextLine = 0;
    var i = nextLine;
    $('nextBtn').disabled = true;
    host('aemText_next(' + lit(ls[i]) + ',' + d + ',' + lit(style()) + ')').then(function () {
      nextLine = i + 1;
      status('Linha ' + (i + 1) + '/' + ls.length + ' marcada.', 'ok');
    }).catch(fail).then(function () { $('nextBtn').disabled = false; });
  };

  $('clearBtn').onclick = function () {
    host('aemText_clear()').then(function (r) { nextLine = 0; status(r.split('|')[1] + ' legendas apagadas.', 'ok'); }).catch(fail);
  };

  $('cancelBtn').onclick = function () { if (proc) { proc.cancelled = true; proc.kill(); } };

  $('autoBtn').onclick = function () {
    if (busy) return;
    var fs, path, os, cp;
    try { fs = require('fs'); path = require('path'); os = require('os'); cp = require('child_process'); }
    catch (e) { return status('Node não está ativo no painel. Rode o INSTALAR.bat e reabra o After.', 'err'); }

    host('aemText_info()').then(function (r) {
      var p = r.split('\n');
      var info = { file: decodeURIComponent(p[1]), start: +p[2], inPoint: +p[3], outPoint: +p[4], stretch: +p[5] / 100, compId: +p[6] };
      var py = path.join(process.env.APPDATA || '', 'AeM-Text', 'venv', 'Scripts', 'python.exe');
      if (!fs.existsSync(py)) throw new Error('Motor de IA não instalado. Rode o INSTALAR.bat.');
      var ext = decodeURI(cep.getSystemPath('extension')).replace(/^file:\/+/, '');
      var tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aemtext-'));
      var job = path.join(tmp, 'job.json'), out = path.join(tmp, 'out.json');
      fs.writeFileSync(job, JSON.stringify({
        file: info.file,
        from: (info.inPoint - info.start) / info.stretch,
        to: (info.outPoint - info.start) / info.stretch,
        model: $('model').value, lang: $('lang').value, music: $('music').checked, separate: $('separate').checked,
        words: Math.max(1, parseInt($('words').value, 10) || 4), lines: lines()
      }), 'utf8');

      var shift = (+$('offset').value || 0) / 1000;
      var stageName = 'Preparando';
      setBusy(true);
      status('Preparando (na 1ª vez baixa os modelos, pode demorar)...');
      var errTail = '', buf = '';
      proc = cp.spawn(py, ['-u', path.join(ext, 'engine', 'transcribe.py'), job, out], { windowsHide: true });
      var child = proc;

      function done() {
        proc = null; setBusy(false);
        try { [job, out].forEach(function (f) { if (fs.existsSync(f)) fs.unlinkSync(f); }); fs.rmdirSync(tmp); } catch (e) {}
      }
      child.stdout.on('data', function (d) {
        buf += d; var parts = buf.split('\n'); buf = parts.pop();
        parts.forEach(function (l) {
          var s = l.match(/^STAGE (.+?)\s*$/), m = l.match(/^PROGRESS (\d+)/);
          if (s) stageName = s[1];
          if (m) { $('bar').firstElementChild.style.width = m[1] + '%'; status(stageName + '... ' + m[1] + '%'); }
        });
      });
      child.stderr.on('data', function (d) { errTail = (errTail + d).slice(-400); });
      child.on('error', function (e) { done(); fail(e); });
      child.on('close', function (code) {
        if (!proc) return;
        if (child.cancelled) { done(); return status('Cancelado.'); }
        var res;
        try { res = JSON.parse(fs.readFileSync(out, 'utf8')); }
        catch (e) { done(); return status('A IA falhou (código ' + code + '): ' + errTail, 'err'); }
        done();
        if (res.error) return status(res.error, 'err');
        var items = res.captions.map(function (c) {
          return {
            t: c.t, est: !!c.est,
            start: Math.max(0, info.start + c.start * info.stretch + shift),
            end: Math.min(info.outPoint, info.start + c.end * info.stretch + shift)
          };
        }).filter(function (c) { return c.end > c.start; });
        if (!items.length) return status('Nenhuma fala encontrada nesse trecho.', 'err');
        status('Criando ' + items.length + ' camadas...');
        create(info.compId, items).then(function () {
          var extra = res.estimated ? ' ' + res.estimated + ' tiveram o tempo estimado (nomes começam com "?").' : '';
          if (res.removed) extra += ' ' + res.removed + ' linhas sem voz foram deixadas de fora.';
          if (res.warning) extra += ' ' + res.warning;
          status(items.length + ' legendas sincronizadas.' + extra, res.warning ? 'err' : 'ok');
        }).catch(fail);
      });
    }).catch(function (e) { setBusy(false); fail(e); });
  };

  refresh();
})();
