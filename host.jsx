/*
 * AeM-Text: lado do After Effects (ExtendScript ES3: sem JSON, sem forEach, sem indexOf em arrays).
 *
 * Cada legenda e um grupo de camadas com o mesmo ID no comentario:
 *   AeM-Text#<id>#<tipo>#<destaques>#<startTime ao salvar>#<dados>
 * tipo: main (frase), tr (traducao) ou fx (camada de impacto .ffx).
 * <dados> e um JSON codificado pelo painel (tempo por palavra, efeitos, estilo).
 * O painel sempre manda os dados ja como objeto, entao este arquivo nunca le JSON.
 *
 * Animadores criados aqui tem nome comecando com "AeM " e sao refeitos a cada edicao.
 * O resto (Position, keyframes e efeitos do usuario) nao e tocado.
 */
var AEMTEXT_TAG = "AeM-Text";
var AEMTEXT_PRESETS = "AeM-Text Modelos";
var aemText_serial = 0;

function aemText_comp(id) {
    var c = id ? app.project.itemByID(id) : app.project.activeItem;
    if (!(c && c instanceof CompItem)) throw new Error("Abra uma composicao primeiro.");
    return c;
}

function aemText_err(e) { return "ERR|" + e.message; }

function aemText_undo(name, work) {
    var open = false;
    try {
        app.beginUndoGroup(name);
        open = true;
        var out = work();
        app.endUndoGroup();
        return "OK|" + out;
    } catch (e) {
        if (open) app.endUndoGroup();
        return aemText_err(e);
    }
}

/* ---------- identificacao ---------- */
function aemText_uid() {
    aemText_serial++;
    return new Date().getTime().toString(36) + "-" + aemText_serial;
}

function aemText_meta(layer) {
    var c = layer.comment;
    if (!c || (c !== AEMTEXT_TAG && c.indexOf(AEMTEXT_TAG + "#") !== 0)) return null;
    var p = c.split("#");
    return {
        uid: p[1] || "", kind: p[2] || "main", kw: p[3] || "",
        st: p.length > 5 ? p[4] : "", data: p.length > 5 ? p[5] : ""
    };
}

function aemText_tag(l, uid, kind, kw, enc) {
    l.comment = AEMTEXT_TAG + "#" + uid + "#" + kind + "#" + (kw || "") + (enc ? "#" + l.startTime + "#" + enc : "");
}

function aemText_find(c, uids) {
    var found = [], i, k;
    for (i = c.numLayers; i >= 1; i--) {
        var l = c.layer(i), m = aemText_meta(l);
        if (!m) continue;
        for (k = 0; k < uids.length; k++) {
            if (m.uid === uids[k]) { found.push({ layer: l, kind: m.kind, meta: m }); break; }
        }
    }
    return found;
}

function aemText_kind(found, kind) {
    for (var i = 0; i < found.length; i++) if (found[i].kind === kind) return found[i].layer;
    return null;
}

/* ---------- texto ---------- */
function aemText_doc(l) { return l.property("ADBE Text Properties").property("ADBE Text Document"); }

function aemText_flat(text) { return text.replace(/[\r\n\u0003]+/g, " "); }

function aemText_split(text) {
    var out = [], p = text.split(/\s+/), i;
    for (i = 0; i < p.length; i++) if (p[i]) out.push(p[i]);
    return out;
}

function aemText_style(prop, c, s, size, color, text) {
    var d = prop.value;
    d.resetCharStyle();
    d.text = text;
    d.fontSize = Math.max(1, size);
    if (s.font) d.font = s.font;
    d.applyFill = true;
    d.fillColor = color;
    d.applyStroke = s.stroke > 0;
    if (s.stroke > 0) {
        d.strokeColor = [0, 0, 0];
        d.strokeWidth = s.stroke;
        d.strokeOverFill = false;
    }
    d.justification = ParagraphJustification.CENTER_JUSTIFY;
    prop.setValue(d);
}

function aemText_balance(text) {
    var words = aemText_split(text), best = null, i;
    for (i = 1; i < words.length; i++) {
        var top = words.slice(0, i).join(" "), bottom = words.slice(i).join(" ");
        var size = Math.max(top.length, bottom.length);
        if (!best || size < best.size) best = { size: size, text: top + "\r" + bottom };
    }
    return best ? best.text : text;
}

// quebra em duas linhas e, se ainda nao couber, diminui a fonte
function aemText_fit(l, c, s, size, color, text) {
    var prop = aemText_doc(l);
    var max = c.width * (s.safe ? 0.8 : 0.9);
    aemText_style(prop, c, s, size, color, text);
    var w = l.sourceRectAtTime(l.inPoint, false).width;
    if (w > max && text.indexOf(" ") > 0) {
        text = aemText_balance(text);
        aemText_style(prop, c, s, size, color, text);
        w = l.sourceRectAtTime(l.inPoint, false).width;
    }
    if (w > max) aemText_style(prop, c, s, size * max / w, color, text);
}

// troca so o texto, mantendo fonte, cor e tamanho que o usuario deixou
function aemText_retext(c, l, text, est) {
    var prop = aemText_doc(l), d = prop.value, old = aemText_flat(d.text);
    if (old === text) return;
    d.text = text;
    prop.setValue(d);
    var w = l.sourceRectAtTime(l.inPoint, false).width;
    if (w > c.width * 0.9 && text.indexOf(" ") > 0) {
        d = prop.value;
        d.text = aemText_balance(text);
        prop.setValue(d);
    }
    if (l.name === old || l.name === "? " + old) l.name = est ? "? " + text : text;
}

/* ---------- animadores ---------- */
// Referencias do AE ficam invalidas depois de addProperty, por isso sempre busca de novo.
function aemText_animators(l) { return l.property("ADBE Text Properties").property("ADBE Text Animators"); }

function aemText_animator(l, name, props) {
    var list = aemText_animators(l), i;
    list.addProperty("ADBE Text Animator");
    var n = list.numProperties;
    list.property(n).name = name;
    for (i = 0; i < props.length; i++) {
        aemText_animators(l).property(n).property("ADBE Text Animator Properties").addProperty(props[i][0]);
        aemText_prop(l, n, props[i][0]).setValue(props[i][1]);
    }
    aemText_animators(l).property(n).property("ADBE Text Selectors").addProperty("ADBE Text Selector");
    return n;
}

function aemText_prop(l, n, matchName) {
    return aemText_animators(l).property(n).property("ADBE Text Animator Properties").property(matchName);
}

function aemText_selector(l, n) {
    return aemText_animators(l).property(n).property("ADBE Text Selectors").property(1);
}

function aemText_byWord(l, n) {
    var adv = aemText_selector(l, n).property("ADBE Text Range Advanced");
    adv.property("ADBE Text Range Units").setValue(2);  // indice
    adv.property("ADBE Text Range Type2").setValue(3);  // palavras
}

function aemText_range(l, n, from, to) {
    aemText_byWord(l, n);
    aemText_selector(l, n).property("ADBE Text Index End").setValue(to);
    aemText_selector(l, n).property("ADBE Text Index Start").setValue(from);
}

function aemText_hold(prop, time, value) {
    prop.setValueAtTime(time, value);
    var k = prop.nearestKeyIndex(time);
    prop.setInterpolationTypeAtKey(k, KeyframeInterpolationType.HOLD, KeyframeInterpolationType.HOLD);
}

// remove so o que esta extensao criou
function aemText_clean(l) {
    var list = aemText_animators(l), i;
    for (i = list.numProperties; i >= 1; i--) {
        if (list.property(i).name.indexOf("AeM ") === 0) list.property(i).remove();
    }
}

function aemText_num(v) { return Math.round(v * 1000) / 1000; }

/* Refaz os animadores "AeM" a partir dos dados.
 * d: { p: animacao, a: cor de destaque, c: cor do texto, w: [[inicio, fim]] por palavra (tempo da comp),
 *      kw: palavras destacadas, bt: batidas, fx: { i: palavra, k: tipo, lead: segundos, f: arquivo .ffx } } */
function aemText_build(l, d) {
    aemText_clean(l);
    if (!d) return;
    var a = l.inPoint, b = l.outPoint, dur = b - a, i, n, p;
    var fr = l.containingComp.frameDuration;
    var count = aemText_split(aemText_doc(l).value.text).length;
    var w = d.w && d.w.length === count ? d.w : [];
    var accent = d.a || [1, 0.72, 0.3];
    try {
        // escala de cada palavra a partir do proprio centro
        l.property("ADBE Text Properties").property("ADBE Text More Options")
            .property("ADBE Text Anchor Point Option").setValue(2);
    } catch (e) {}

    if (d.p === "karaoke" && w.length) {
        n = aemText_animator(l, "AeM animacao", [["ADBE Text Fill Color", accent]]);
        aemText_byWord(l, n);
        aemText_hold(aemText_selector(l, n).property("ADBE Text Index Start"), a, 0);
        aemText_hold(aemText_selector(l, n).property("ADBE Text Index End"), a, 0);
        for (i = 0; i < w.length; i++) {
            aemText_hold(aemText_selector(l, n).property("ADBE Text Index Start"), Math.max(a, w[i][0]), i);
            aemText_hold(aemText_selector(l, n).property("ADBE Text Index End"), Math.max(a, w[i][0]), i + 1);
        }
    } else if (d.p === "reveal" && w.length) {
        n = aemText_animator(l, "AeM animacao", [["ADBE Text Opacity", 0]]);
        aemText_byWord(l, n);
        aemText_selector(l, n).property("ADBE Text Index End").setValue(w.length);
        aemText_hold(aemText_selector(l, n).property("ADBE Text Index Start"), a, 0);
        for (i = 0; i < w.length; i++) {
            aemText_hold(aemText_selector(l, n).property("ADBE Text Index Start"), Math.max(a, w[i][0]), i + 1);
        }
    } else if (d.p === "typewriter") {
        n = aemText_animator(l, "AeM animacao", [["ADBE Text Opacity", 0]]);
        p = aemText_selector(l, n).property("ADBE Text Percent Start");
        p.setValueAtTime(a, 0);
        p.setValueAtTime(a + Math.min(0.9, dur * 0.6), 100);
    } else if (d.p === "pop" || d.p === "word") {
        n = aemText_animator(l, "AeM animacao", [["ADBE Text Scale 3D", [100, 100, 100]], ["ADBE Text Opacity", 100]]);
        p = aemText_prop(l, n, "ADBE Text Scale 3D");
        p.setValueAtTime(a, [60, 60, 100]);
        p.setValueAtTime(a + Math.min(0.12, dur / 3), [112, 112, 100]);
        p.setValueAtTime(a + Math.min(0.2, dur / 2), [100, 100, 100]);
        p = aemText_prop(l, n, "ADBE Text Opacity");
        p.setValueAtTime(a, 0);
        p.setValueAtTime(a + Math.min(0.08, dur / 4), 100);
    } else if (d.p === "glitch") {
        n = aemText_animator(l, "AeM animacao", [["ADBE Text Position 3D", [0, 0, 0]]]);
        aemText_prop(l, n, "ADBE Text Position 3D").expression =
            "posterizeTime(18); seedRandom(Math.floor(time * 18) + index, true);\n" +
            "(time - inPoint < 0.25) ? [random(-1, 1) * thisComp.width * 0.02, random(-6, 6), 0] : [0, 0, 0];";
    } else if (d.p === "shake") {
        n = aemText_animator(l, "AeM animacao", [["ADBE Text Position 3D", [0, 0, 0]]]);
        aemText_prop(l, n, "ADBE Text Position 3D").expression =
            "var v = wiggle(14, thisComp.height * 0.004); [v[0], v[1], 0];";
    }

    var kw = d.kw || [];
    for (i = 0; i < kw.length; i++) {
        if (kw[i] >= count) continue;
        n = aemText_animator(l, "AeM destaque", [["ADBE Text Fill Color", accent]]);
        aemText_range(l, n, kw[i], kw[i] + 1);
    }

    var beats = d.bt || [];
    if (beats.length && d.p !== "layer" && d.p !== "ffx" && d.p !== "legacy") {
        n = aemText_animator(l, "AeM batida", [["ADBE Text Scale 3D", [100, 100, 100]]]);
        p = aemText_prop(l, n, "ADBE Text Scale 3D");
        for (i = 0; i < beats.length; i++) {
            var t = beats[i];
            if (t < a + 0.25 || t > b - 0.18) continue;
            p.setValueAtTime(t, [100, 100, 100]);
            p.setValueAtTime(t + 0.04, [107, 107, 100]);
            p.setValueAtTime(t + 0.16, [100, 100, 100]);
        }
    }

    aemText_wordFx(l, d, w, a, fr, accent);
}

// efeito so numa palavra: ela bate no quadro do golpe; a entrada pode comecar antes (lead)
function aemText_wordFx(l, d, w, a, fr, accent) {
    var fx = d.fx, n, p;
    if (!fx || !w.length || fx.i >= w.length) return;
    var hit = w[fx.i][0], from = hit - Math.max(0, fx.lead || 0);
    if (fx.k === "ffx") {  // a camada de impacto mostra a palavra; aqui ela some
        n = aemText_animator(l, "AeM oculta", [["ADBE Text Opacity", 0]]);
        aemText_range(l, n, fx.i, fx.i + 1);
        return;
    }
    var props = [["ADBE Text Opacity", 100]];
    if (fx.k === "impacto" || fx.k === "destaque") props.push(["ADBE Text Scale 3D", [100, 100, 100]]);
    if (fx.k === "destaque") props.push(["ADBE Text Fill Color", accent]);
    if (fx.k === "tremor" || fx.k === "glitch") props.push(["ADBE Text Position 3D", [0, 0, 0]]);
    n = aemText_animator(l, "AeM impacto", props);
    aemText_range(l, n, fx.i, fx.i + 1);

    // a entrada comeca em "from"; a palavra bate (fica no tamanho certo) no quadro do golpe
    if (fx.k !== "destaque" && from - a > fr / 2) {
        p = aemText_prop(l, n, "ADBE Text Opacity");
        aemText_hold(p, a, 0);
        aemText_hold(p, from, 100);
    }
    var rel = aemText_num(from - l.startTime);
    if (fx.k === "impacto") {
        var s0 = Math.max(a, from), k1 = Math.max(hit, s0 + 2 * fr);
        p = aemText_prop(l, n, "ADBE Text Scale 3D");
        p.setValueAtTime(s0, [240, 240, 100]);
        p.setValueAtTime(k1, [92, 92, 100]);
        p.setValueAtTime(k1 + 2 * fr, [100, 100, 100]);
    } else if (fx.k === "destaque") {
        p = aemText_prop(l, n, "ADBE Text Scale 3D");
        p.setValueAtTime(Math.max(a, from), [100, 100, 100]);
        p.setValueAtTime(Math.max(hit, a), [135, 135, 100]);
        p.setValueAtTime(Math.max(hit, a) + 4 * fr, [100, 100, 100]);
        p = aemText_prop(l, n, "ADBE Text Fill Color");
        if (hit - a > fr / 2) {
            aemText_hold(p, a, d.c || [1, 1, 1]);
            aemText_hold(p, hit, accent);
        }
    } else if (fx.k === "tremor") {
        aemText_prop(l, n, "ADBE Text Position 3D").expression =
            "var t = time - (thisLayer.startTime + " + rel + "); posterizeTime(24);\n" +
            "seedRandom(Math.floor(time * 24), true); var k = thisComp.height * 0.015 * Math.max(0, 1 - t / 0.6);\n" +
            "(t >= 0 && t < 0.6) ? [random(-k, k), random(-k, k), 0] : [0, 0, 0];";
    } else if (fx.k === "glitch") {
        aemText_prop(l, n, "ADBE Text Position 3D").expression =
            "var t = time - (thisLayer.startTime + " + rel + "); posterizeTime(18);\n" +
            "seedRandom(Math.floor(time * 18), true);\n" +
            "(t >= 0 && t < 0.35) ? [random(-1, 1) * thisComp.width * 0.03, random(-4, 4), 0] : [0, 0, 0];";
    }
}

/* ---------- camada de impacto (.ffx numa palavra) ---------- */
// centro da palavra no espaco da camada, medindo numa copia temporaria
function aemText_wordCenter(l, index) {
    var d = aemText_doc(l).value, lines = d.text.split(/[\r\n\u0003]/), k, j = index, words = [];
    for (k = 0; k < lines.length; k++) {
        words = aemText_split(lines[k]);
        if (j < words.length) break;
        j -= words.length;
    }
    if (k === lines.length) return null;
    var temp = l.duplicate(), t = l.inPoint, out = null;
    try {
        var list = aemText_animators(temp);
        while (list.numProperties > 0) { list.property(1).remove(); list = aemText_animators(temp); }
        var prop = aemText_doc(temp);
        var rect = function (text, just) {
            var x = prop.value;
            x.text = text;
            x.justification = just;
            prop.setValue(x);
            return temp.sourceRectAtTime(t, false);
        };
        var just = d.justification, left = ParagraphJustification.LEFT_JUSTIFY;
        var center = rect(lines[k], just), plain = rect(lines[k], left);
        var through = rect(words.slice(0, j + 1).join(" "), left), alone = rect(words[j], left);
        var right = through.left + through.width, x0 = right - alone.width;
        var step = 0;
        if (lines.length > 1) {
            var first = rect(lines[0], just), whole = rect(d.text, just);
            step = (whole.height - first.height) / (lines.length - 1);
        }
        out = [(x0 + right) / 2 + center.left - plain.left, center.top + center.height / 2 + k * step];
    } catch (e) {
        out = null;
    }
    temp.remove();
    return out;
}

// muda o ponto de ancora para o centro da palavra sem mexer na posicao na tela
function aemText_pivot(l, xy) {
    var tr = l.property("ADBE Transform Group");
    var ap = tr.property("ADBE Anchor Point"), pos = tr.property("ADBE Position");
    try {
        if (ap.numKeys || pos.numKeys || ap.expressionEnabled || pos.expressionEnabled || pos.dimensionsSeparated) return;
    } catch (e) { return; }
    var old = ap.value, sc = tr.property("ADBE Scale").value, p = pos.value;
    var dx = (xy[0] - old[0]) * sc[0] / 100, dy = (xy[1] - old[1]) * sc[1] / 100;
    ap.setValue(old.length > 2 ? [xy[0], xy[1], old[2]] : [xy[0], xy[1]]);
    pos.setValue(p.length > 2 ? [p[0] + dx, p[1] + dy, p[2]] : [p[0] + dx, p[1] + dy]);
}

// copia o texto e o estilo da frase e deixa visivel so a palavra do efeito
function aemText_mirror(fxl, main, index) {
    var prop = aemText_doc(fxl), md = aemText_doc(main).value;
    if (prop.value.text !== md.text || prop.value.fontSize !== md.fontSize) prop.setValue(md);
    aemText_clean(fxl);
    var n = aemText_animator(fxl, "AeM mostra", [["ADBE Text Opacity", 0]]);
    aemText_range(fxl, n, 0, index);
    n = aemText_animator(fxl, "AeM mostra", [["ADBE Text Opacity", 0]]);
    aemText_range(fxl, n, index + 1, 9999);
    var xy = aemText_wordCenter(fxl, index);
    if (xy) aemText_pivot(fxl, xy);
}

function aemText_applyAt(c, l, file, t) {
    var before = c.time, sel = c.selectedLayers, i;
    for (i = 0; i < sel.length; i++) sel[i].selected = false;
    l.selected = true;
    c.time = Math.max(0, t);
    l.applyPreset(file);
    l.selected = false;
    c.time = before;
}

function aemText_fxSync(c, main, d, uid) {
    var old = aemText_kind(aemText_find(c, [uid]), "fx");
    var fx = d && d.fx, w = d && d.w;
    var count = aemText_split(aemText_doc(main).value.text).length;
    if (!(fx && fx.k === "ffx" && fx.f && w && w.length === count && fx.i < count)) {
        if (old && !old.locked) old.remove();
        return;
    }
    var start = Math.max(0, w[fx.i][0] - Math.max(0, fx.lead || 0));
    var file = encodeURIComponent(fx.f);
    var word = aemText_split(aemText_doc(main).value.text)[fx.i];
    if (old && aemText_meta(old).kw === file) {
        // mesmo arquivo: so acompanha o tempo (os keyframes do .ffx vao junto)
        old.startTime += start - old.inPoint;
        old.inPoint = start;
        old.outPoint = main.outPoint;
        aemText_mirror(old, main, fx.i);
        old.name = "Impacto: " + word;
        return;
    }
    if (old) old.remove();
    var f = new File(fx.f);
    if (!f.exists) throw new Error("Nao achei o arquivo .ffx do efeito. Escolha de novo.");
    var dup = main.duplicate();
    dup.outPoint = main.outPoint;
    dup.inPoint = start;
    dup.name = "Impacto: " + word;
    aemText_mirror(dup, main, fx.i);
    aemText_tag(dup, uid, "fx", file, "");
    aemText_applyAt(c, dup, f, start);
}

/* ---------- modelo feito pelo usuario ---------- */
function aemText_presetComp(create, like) {
    for (var i = 1; i <= app.project.numItems; i++) {
        var item = app.project.item(i);
        if (item instanceof CompItem && item.name === AEMTEXT_PRESETS) return item;
    }
    if (!create) return null;
    return app.project.items.addComp(AEMTEXT_PRESETS, like.width, like.height, like.pixelAspect, 30, like.frameRate);
}

function aemText_template() {
    var comp = aemText_presetComp(false);
    if (comp) {
        for (var i = 1; i <= comp.numLayers; i++) {
            if (comp.layer(i).comment === "AeM-Template") return comp.layer(i);
        }
    }
    throw new Error("Escolha de novo a camada modelo na aba Estilo.");
}

function aemText_setTemplate() {
    return aemText_undo("AeM-Text modelo", function () {
        var c = aemText_comp();
        if (c.name === AEMTEXT_PRESETS) throw new Error("Selecione a camada na sua comp, nao na comp de modelos.");
        if (c.selectedLayers.length !== 1) throw new Error("Selecione UMA camada de texto animada.");
        var l = c.selectedLayers[0];
        if (!(l instanceof TextLayer)) throw new Error("O modelo precisa ser uma camada de TEXTO.");
        var name = l.name;
        var home = aemText_presetComp(true, c);
        for (var i = home.numLayers; i >= 1; i--) home.layer(i).remove();
        l.copyToComp(home);
        var copy = home.layer(1);
        copy.startTime -= copy.inPoint;
        copy.comment = "AeM-Template";
        if (home.duration < copy.outPoint) home.duration = copy.outPoint;
        return encodeURIComponent(name);
    });
}

// leva os keyframes da segunda metade do modelo junto com o fim da legenda
function aemText_moveExit(group, middle, delta, floor) {
    for (var i = 1; i <= group.numProperties; i++) {
        var p = group.property(i);
        if (p.propertyType !== PropertyType.PROPERTY) {
            aemText_moveExit(p, middle, delta, floor);
            continue;
        }
        if (!p.numKeys || p.matchName === "ADBE Text Document" || p.matchName === "ADBE Marker") continue;
        var keys = [], k;
        for (k = p.numKeys; k >= 1; k--) {
            if (p.keyTime(k) <= middle) break;
            var key = {
                time: p.keyTime(k), value: p.keyValue(k),
                inType: p.keyInInterpolationType(k), outType: p.keyOutInterpolationType(k),
                inEase: p.keyInTemporalEase(k), outEase: p.keyOutTemporalEase(k), spatial: null
            };
            if (p.propertyValueType === PropertyValueType.TwoD_SPATIAL || p.propertyValueType === PropertyValueType.ThreeD_SPATIAL) {
                key.spatial = [p.keyInSpatialTangent(k), p.keyOutSpatialTangent(k)];
            }
            keys.unshift(key);
            p.removeKey(k);
        }
        for (k = 0; k < keys.length; k++) {
            var t = Math.max(keys[k].time + delta, floor + k * 0.04);
            p.setValueAtTime(t, keys[k].value);
            var n = p.nearestKeyIndex(t);
            if (keys[k].spatial) p.setSpatialTangentsAtKey(n, keys[k].spatial[0], keys[k].spatial[1]);
            p.setTemporalEaseAtKey(n, keys[k].inEase, keys[k].outEase);
            p.setInterpolationTypeAtKey(n, keys[k].inType, keys[k].outType);
        }
    }
}

function aemText_fromTemplate(c, template, item, s) {
    template.copyToComp(c);
    var l = c.layer(1);
    var length = template.outPoint - template.inPoint;
    l.startTime += item.start - l.inPoint;
    l.inPoint = item.start;
    var source = aemText_doc(l);
    while (source.numKeys > 0) source.removeKey(1);
    var d = source.value;
    d.text = item.t;
    source.setValue(d);
    var max = c.width * (s.safe ? 0.8 : 0.9);
    var w = l.sourceRectAtTime(item.start + (item.end - item.start) / 2, false).width;
    if (w > max && item.t.indexOf(" ") > 0) {
        d.text = aemText_balance(item.t);
        source.setValue(d);
        w = l.sourceRectAtTime(item.start + (item.end - item.start) / 2, false).width;
    }
    if (w > max) {
        d.fontSize = d.fontSize * max / w;
        source.setValue(d);
    }
    var delta = (item.end - item.start) - length;
    if (s.exit && Math.abs(delta) > 0.01) {
        l.outPoint = Math.max(item.end, item.start + length);
        aemText_moveExit(l, item.start + length / 2, delta, item.start + Math.min(length, item.end - item.start) / 2);
    }
    l.outPoint = item.end;
    l.enabled = true;
    return l;
}

/* ---------- criacao ---------- */
function aemText_place(c, text, a, b) {
    var l = c.layers.addText(text);
    l.startTime = a;
    l.inPoint = a;
    l.outPoint = b;
    return l;
}

function aemText_layer(c, item, s) {
    var uid = aemText_uid();
    var size = c.height * s.size / 100;
    var y = c.height * s.pos / 100;
    if (s.safe) y = Math.min(Math.max(y, c.height * 0.15), c.height * 0.72);

    var l;
    if (s.preset === "layer") {
        l = aemText_fromTemplate(c, aemText_template(), item, s);
        var at = l.property("ADBE Transform Group").property("ADBE Position").value;
        y = at ? at[1] : y;
    } else {
        l = aemText_place(c, item.t, item.start, item.end);
        aemText_fit(l, c, s, size, s.color, item.t);
        l.property("ADBE Transform Group").property("ADBE Position").setValue([c.width / 2, y]);
        if (s.preset === "ffx") {
            var file = new File(s.ffx);
            if (!file.exists) throw new Error("Nao achei o arquivo .ffx. Escolha de novo.");
            aemText_applyAt(c, l, file, item.start);
        }
    }
    l.name = item.est ? "? " + item.t : item.t;
    aemText_build(l, item.d);
    aemText_tag(l, uid, "main", (item.kw || []).join(","), item.enc);

    if (item.tr) {
        var rect = l.sourceRectAtTime(item.end - 0.01, false);
        var small = size * 0.58;
        var t = aemText_place(c, item.tr, item.start, item.end);
        aemText_fit(t, c, s, small, [1, 1, 1], item.tr);
        t.property("ADBE Transform Group").property("ADBE Position")
            .setValue([c.width / 2, y + rect.top + rect.height + small * 1.15]);
        aemText_tag(t, uid, "tr", "", "");
    }
    if (item.d) aemText_fxSync(c, l, item.d, uid);
    return uid;
}

function aemText_addAll(c, items, s) {
    // de tras para frente: a primeira legenda fica no topo
    for (var i = items.length - 1; i >= 0; i--) aemText_layer(c, items[i], s);
    return items.length;
}

function aemText_create(compId, items, s) {
    return aemText_undo("AeM-Text", function () { return aemText_addAll(aemText_comp(compId), items, s); });
}

function aemText_next(item, s) {
    return aemText_undo("AeM-Text linha", function () {
        var c = aemText_comp(), t = c.time;
        for (var i = 1; i <= c.numLayers; i++) {
            var p = c.layer(i), m = aemText_meta(p);
            if (m && m.kind === "main" && p.inPoint < t && p.outPoint > t) p.outPoint = t;
        }
        aemText_layer(c, item, s);
        return 1;
    });
}

/* ---------- leitura e selecao ---------- */
function aemText_time() {
    try { return "OK|" + aemText_comp().time; } catch (e) { return aemText_err(e); }
}

function aemText_info() {
    try {
        var c = aemText_comp();
        if (c.selectedLayers.length !== 1) throw new Error("Selecione UMA camada com audio.");
        var l = c.selectedLayers[0];
        if (!(l instanceof AVLayer) || !l.hasAudio) throw new Error("A camada selecionada nao tem audio.");
        if (!(l.source instanceof FootageItem) || !l.source.file) throw new Error("Selecione o arquivo de audio/video direto (precomp nao funciona).");
        if (l.timeRemapEnabled) throw new Error("Desligue o Time Remap dessa camada.");
        if (l.stretch <= 0) throw new Error("Camada invertida nao e suportada.");
        return ["OK", encodeURIComponent(l.source.file.fsName), l.startTime, l.inPoint, l.outPoint, l.stretch, c.id].join("\n");
    } catch (e) { return aemText_err(e); }
}

function aemText_list(compId) {
    try {
        var c = aemText_comp(compId), marks = [], i;
        try {
            var mp = c.markerProperty;
            for (i = 1; i <= mp.numKeys; i++) marks.push(mp.keyTime(i));
        } catch (e) {}
        var rows = ["OK|" + [c.width, c.height, c.id, c.frameRate, c.duration, c.time, marks.join(","), c.numLayers].join("|")];
        for (i = 1; i <= c.numLayers; i++) {
            var l = c.layer(i), m = aemText_meta(l);
            if (!m) continue;
            if (!m.uid) {  // legenda de versao antiga sem ID
                m.uid = aemText_uid();
                aemText_tag(l, m.uid, "main", m.kw, "");
            }
            var text = aemText_doc(l).value.text;
            rows.push([m.uid, m.kind, l.inPoint, l.outPoint, l.startTime, encodeURIComponent(text), m.kw,
                m.st, m.data, l.locked ? 1 : 0, encodeURIComponent(l.name)].join("\t"));
        }
        return rows.join("\n");
    } catch (e) { return aemText_err(e); }
}

// leve: so a comp ativa, o tempo e as legendas selecionadas
function aemText_state() {
    try {
        var c = app.project.activeItem;
        if (!(c && c instanceof CompItem)) return "OK|0";
        var sel = c.selectedLayers, ids = [], i;
        for (i = 0; i < sel.length; i++) {
            var m = aemText_meta(sel[i]);
            if (m && m.uid) ids.push(m.uid + ":" + m.kind);
        }
        return ["OK", c.id, c.time, c.numLayers, ids.join(",")].join("|");
    } catch (e) { return aemText_err(e); }
}

// seleciona pelas IDs (renomear ou reordenar camadas nao atrapalha)
function aemText_select(compId, uids, kind) {
    try {
        var c = aemText_comp(compId), n = 0, i, k;
        for (i = 1; i <= c.numLayers; i++) {
            var l = c.layer(i), m = aemText_meta(l), want = false;
            if (m && m.kind === (kind || "main")) {
                for (k = 0; k < uids.length; k++) if (uids[k] === m.uid) want = true;
            }
            if (l.selected !== want) l.selected = want;
            if (want) n++;
        }
        return "OK|" + n;
    } catch (e) { return aemText_err(e); }
}

function aemText_goto(compId, time) {
    try { aemText_comp(compId).time = Math.max(0, time); return "OK"; } catch (e) { return aemText_err(e); }
}

function aemText_undoLast() {
    try { app.executeCommand(16); return "OK"; } catch (e) { return aemText_err(e); }  // Editar > Desfazer
}

/* ---------- edicao no lugar ---------- */
// patch: { a: inicio, b: fim, t: texto, tr: traducao }. d e enc: dados novos (ou null).
function aemText_edit(compId, uid, patch, d, enc) {
    return aemText_undo("AeM-Text editar", function () { return aemText_editOne(aemText_comp(compId), uid, patch, d, enc); });
}

// varias frases numa acao so de desfazer
function aemText_editMany(compId, list) {
    return aemText_undo("AeM-Text alinhar", function () {
        var c = aemText_comp(compId);
        for (var i = 0; i < list.length; i++) aemText_editOne(c, list[i].uid, list[i].patch, list[i].d, list[i].enc);
        return list.length;
    });
}

function aemText_editOne(c, uid, patch, d, enc) {
    {
        var found = aemText_find(c, [uid]);
        var main = aemText_kind(found, "main"), tr = aemText_kind(found, "tr"), i;
        if (!main) throw new Error("Essa legenda nao existe mais. Atualize a lista.");
        if (main.locked) throw new Error("A camada esta travada.");
        if (typeof patch.a === "number" || typeof patch.b === "number") {
            var a = typeof patch.a === "number" ? patch.a : main.inPoint;
            var b = typeof patch.b === "number" ? patch.b : main.outPoint;
            if (b <= a) throw new Error("O fim precisa ser depois do inicio.");
            var delta = a - main.inPoint, both = tr ? [main, tr] : [main];
            for (i = 0; i < both.length; i++) {
                // mover o inicio leva junto os keyframes da camada
                both[i].startTime += delta;
                if (both[i].outPoint < b) { both[i].outPoint = b; both[i].inPoint = a; }
                else { both[i].inPoint = a; both[i].outPoint = b; }
            }
        }
        if (typeof patch.t === "string") aemText_retext(c, main, patch.t, d && d.est);
        if (tr && typeof patch.tr === "string") aemText_retext(c, tr, patch.tr, false);
        if (d) {
            var text = aemText_flat(aemText_doc(main).value.text);
            if (!d.est && main.name === "? " + text) main.name = text;
            aemText_build(main, d);
            aemText_tag(main, uid, "main", (d.kw || []).join(","), enc);
            aemText_fxSync(c, main, d, uid);
        }
        return 1;
    }
}

// troca o estilo sem recriar: Position, keyframes e efeitos do usuario ficam
function aemText_restyle(compId, entries, s) {
    return aemText_undo("AeM-Text estilo", function () {
        var c = aemText_comp(compId), i, k;
        for (i = 0; i < entries.length; i++) {
            var e = entries[i], found = aemText_find(c, [e.uid]), main = null;
            for (k = 0; k < found.length; k++) {
                var l = found[k].layer;
                if (l.locked) continue;
                var text = aemText_flat(aemText_doc(l).value.text), size = c.height * s.size / 100;
                if (found[k].kind === "main") {
                    aemText_fit(l, c, s, size, s.color, text);
                    aemText_build(l, e.d);
                    aemText_tag(l, e.uid, "main", (e.d.kw || []).join(","), e.enc);
                    main = l;
                } else if (found[k].kind === "tr") {
                    aemText_fit(l, c, s, size * 0.58, [1, 1, 1], text);
                }
            }
            if (main) aemText_fxSync(c, main, e.d, e.uid);
        }
        return entries.length;
    });
}

function aemText_removeFound(found) {
    var n = 0;
    for (var i = 0; i < found.length; i++) {
        if (!found[i].layer.locked) { found[i].layer.remove(); n++; }
    }
    return n;
}

function aemText_remove(compId, uids) {
    return aemText_undo("AeM-Text apagar", function () {
        return aemText_removeFound(aemText_find(aemText_comp(compId), uids));
    });
}

function aemText_replace(compId, uids, items, s) {
    return aemText_undo("AeM-Text recriar", function () {
        var c = aemText_comp(compId);
        var old = aemText_find(c, uids);
        aemText_addAll(c, items, s);
        aemText_removeFound(old);
        return items.length;
    });
}

function aemText_clear() {
    return aemText_undo("AeM-Text apagar tudo", function () {
        var c = aemText_comp(), n = 0;
        for (var i = c.numLayers; i >= 1; i--) {
            var l = c.layer(i);
            if (aemText_meta(l) && !l.locked) { l.remove(); n++; }
        }
        return n;
    });
}
