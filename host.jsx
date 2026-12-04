var AEMTEXT_TAG = "AeM-Text";
var aemText_serial = 0;

function aemText_comp(id) {
    var c = id ? app.project.itemByID(id) : app.project.activeItem;
    if (!(c && c instanceof CompItem)) throw new Error("Abra uma composicao primeiro.");
    return c;
}

function aemText_err(e) { return "ERR|" + e.message; }

/* ---------- identificacao das camadas: "AeM-Text#uid#tipo#destaques" ---------- */
function aemText_uid() {
    aemText_serial++;
    return new Date().getTime().toString(36) + "-" + aemText_serial;
}

function aemText_meta(layer) {
    var c = layer.comment;
    if (!c || c.indexOf(AEMTEXT_TAG) !== 0) return null;
    var p = c.split("#");
    return { uid: p[1] || "", kind: p[2] || "main", kw: p[3] || "" };
}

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

/* ---------- modelo feito pelo usuario ---------- */
var AEMTEXT_PRESETS = "AeM-Text Modelos";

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

// guarda uma copia da camada selecionada numa comp separada, junto do projeto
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

// copia o modelo inteiro (animadores, efeitos, expressoes) e troca so o texto
function aemText_fromTemplate(c, template, item, s) {
    template.copyToComp(c);
    var l = c.layer(1);
    var length = template.outPoint - template.inPoint;
    l.startTime += item.start - l.inPoint;
    l.inPoint = item.start;
    // o texto do modelo pode ter keyframes proprios: o da legenda manda
    var source = l.property("ADBE Text Properties").property("ADBE Text Document");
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
    l.name = item.est ? "? " + item.t : item.t;
    l.enabled = true;
    return l;
}

// applyPreset comeca no tempo atual e vale para as camadas selecionadas
function aemText_applyFfx(c, l, item, s) {
    var file = new File(s.ffx);
    if (!file.exists) throw new Error("Nao achei o arquivo .ffx. Escolha de novo.");
    var before = c.time;
    for (var i = 1; i <= c.numLayers; i++) c.layer(i).selected = false;
    l.selected = true;
    c.time = item.start;
    l.applyPreset(file);
    l.selected = false;
    c.time = before;
}

/* ---------- animacoes ---------- */
// Referencias do AE ficam invalidas depois de addProperty, por isso sempre busca de novo.
function aemText_animator(l, propName, value) {
    var list = l.property("ADBE Text Properties").property("ADBE Text Animators");
    list.addProperty("ADBE Text Animator");
    var n = list.numProperties;
    list.property(n).property("ADBE Text Animator Properties").addProperty(propName);
    list.property(n).property("ADBE Text Animator Properties").property(propName).setValue(value);
    list.property(n).property("ADBE Text Selectors").addProperty("ADBE Text Selector");
    return n;
}

function aemText_selector(l, n) {
    return l.property("ADBE Text Properties").property("ADBE Text Animators").property(n)
        .property("ADBE Text Selectors").property(1);
}

function aemText_byWord(l, n) {
    var adv = aemText_selector(l, n).property("ADBE Text Range Advanced");
    adv.property("ADBE Text Range Units").setValue(2);  // indice
    adv.property("ADBE Text Range Type2").setValue(3);  // palavras
}

function aemText_hold(prop, time, value) {
    prop.setValueAtTime(time, value);
    var k = prop.nearestKeyIndex(time);
    prop.setInterpolationTypeAtKey(k, KeyframeInterpolationType.HOLD, KeyframeInterpolationType.HOLD);
}

function aemText_animate(l, item, s) {
    var a = item.start, b = item.end, dur = b - a, i, n, sel;
    var words = item.w || [];
    var tr = l.property("ADBE Transform Group");

    if (s.preset === "karaoke" && words.length) {
        n = aemText_animator(l, "ADBE Text Fill Color", s.accent);
        aemText_byWord(l, n);
        sel = aemText_selector(l, n);
        aemText_hold(sel.property("ADBE Text Index Start"), a, 0);
        aemText_hold(sel.property("ADBE Text Index End"), a, 0);
        for (i = 0; i < words.length; i++) {
            sel = aemText_selector(l, n);
            aemText_hold(sel.property("ADBE Text Index Start"), Math.max(a, words[i][0]), i);
            aemText_hold(sel.property("ADBE Text Index End"), Math.max(a, words[i][0]), i + 1);
        }
    } else if (s.preset === "reveal" && words.length) {
        n = aemText_animator(l, "ADBE Text Opacity", 0);
        aemText_byWord(l, n);
        sel = aemText_selector(l, n);
        sel.property("ADBE Text Index End").setValue(words.length);
        aemText_hold(sel.property("ADBE Text Index Start"), a, 0);
        for (i = 0; i < words.length; i++) {
            aemText_hold(aemText_selector(l, n).property("ADBE Text Index Start"), Math.max(a, words[i][0]), i + 1);
        }
    } else if (s.preset === "typewriter") {
        n = aemText_animator(l, "ADBE Text Opacity", 0);
        var start = aemText_selector(l, n).property("ADBE Text Percent Start");
        start.setValueAtTime(a, 0);
        start.setValueAtTime(a + Math.min(0.9, dur * 0.6), 100);
    } else if (s.preset === "pop") {
        var sc = tr.property("ADBE Scale");
        sc.setValueAtTime(a, [60, 60]);
        sc.setValueAtTime(a + Math.min(0.12, dur / 3), [110, 110]);
        sc.setValueAtTime(a + Math.min(0.2, dur / 2), [100, 100]);
        var op = tr.property("ADBE Opacity");
        op.setValueAtTime(a, 0);
        op.setValueAtTime(a + Math.min(0.08, dur / 4), 100);
    } else if (s.preset === "glitch") {
        tr.property("ADBE Position").expression =
            "seedRandom(index, false); posterizeTime(18); seedRandom(Math.floor(time * 18) + index, true);\n" +
            "(time - inPoint < 0.25) ? value + [random(-thisComp.width * 0.02, thisComp.width * 0.02), random(-6, 6)] : value;";
    } else if (s.preset === "shake") {
        tr.property("ADBE Position").expression = "wiggle(14, thisComp.height * 0.004);";
    }

    if (s.beat && item.beats && s.preset !== "layer" && s.preset !== "ffx") {
        var scale = tr.property("ADBE Scale");
        for (i = 0; i < item.beats.length; i++) {
            var t = item.beats[i];
            if (t < a + 0.25 || t > b - 0.18) continue;
            scale.setValueAtTime(t, [100, 100]);
            scale.setValueAtTime(t + 0.04, [107, 107]);
            scale.setValueAtTime(t + 0.16, [100, 100]);
        }
    }
}

/* ---------- criacao ---------- */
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
    var words = text.split(" "), best = null, i;
    for (i = 1; i < words.length; i++) {
        var top = words.slice(0, i).join(" "), bottom = words.slice(i).join(" ");
        var size = Math.max(top.length, bottom.length);
        if (!best || size < best.size) best = { size: size, text: top + "\r" + bottom };
    }
    return best ? best.text : text;
}

// quebra em duas linhas e, se ainda nao couber, diminui a fonte
function aemText_fit(l, c, s, size, color, text) {
    var prop = l.property("ADBE Text Properties").property("ADBE Text Document");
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

function aemText_place(c, text, a, b, name) {
    var l = c.layers.addText(text);
    l.startTime = a;
    l.inPoint = a;
    l.outPoint = b;
    if (name) l.name = name;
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
        l = aemText_place(c, item.t, item.start, item.end, item.est ? "? " + item.t : "");
        aemText_fit(l, c, s, size, s.color, item.t);
        l.property("ADBE Transform Group").property("ADBE Position").setValue([c.width / 2, y]);
        if (s.preset === "ffx") aemText_applyFfx(c, l, item, s);
    }
    l.comment = AEMTEXT_TAG + "#" + uid + "#main#" + (item.kw || []).join(",");

    var i, kw = item.kw || [];
    for (i = 0; i < kw.length; i++) {
        var n = aemText_animator(l, "ADBE Text Fill Color", s.accent);
        aemText_byWord(l, n);
        aemText_selector(l, n).property("ADBE Text Index End").setValue(kw[i] + 1);
        aemText_selector(l, n).property("ADBE Text Index Start").setValue(kw[i]);
    }
    aemText_animate(l, item, s);

    if (item.tr) {
        var rect = l.sourceRectAtTime(item.end - 0.01, false);
        var small = size * 0.58;
        var t = aemText_place(c, item.tr, item.start, item.end, "");
        aemText_fit(t, c, s, small, [1, 1, 1], item.tr);
        t.property("ADBE Transform Group").property("ADBE Position")
            .setValue([c.width / 2, y + rect.top + rect.height + small * 1.15]);
        t.comment = AEMTEXT_TAG + "#" + uid + "#tr";
    }
}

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
            var p = c.layer(i);
            if (aemText_meta(p) && p.inPoint < t && p.outPoint > t) p.outPoint = t;
        }
        var dur = item.end - item.start;
        item.start = t;
        item.end = t + dur;
        aemText_layer(c, item, s);
        return 1;
    });
}

/* ---------- editor ---------- */
function aemText_find(c, uids) {
    var found = [], i, k;
    for (i = c.numLayers; i >= 1; i--) {
        var l = c.layer(i), m = aemText_meta(l);
        if (!m) continue;
        for (k = 0; k < uids.length; k++) {
            if (m.uid === uids[k]) { found.push({ layer: l, kind: m.kind }); break; }
        }
    }
    return found;
}

function aemText_list() {
    try {
        var c = aemText_comp(), rows = ["OK|" + c.width + "|" + c.height + "|" + c.id];
        for (var i = 1; i <= c.numLayers; i++) {
            var l = c.layer(i), m = aemText_meta(l);
            if (!m) continue;
            if (!m.uid) { m.uid = aemText_uid(); l.comment = AEMTEXT_TAG + "#" + m.uid + "#main"; }
            var text = l.property("ADBE Text Properties").property("ADBE Text Document").value.text;
            rows.push([m.uid, l.inPoint, l.outPoint, m.kind, encodeURIComponent(text), m.kw].join("\t"));
        }
        return rows.join("\n");
    } catch (e) { return aemText_err(e); }
}

function aemText_goto(compId, time) {
    try { aemText_comp(compId).time = time; return "OK"; } catch (e) { return aemText_err(e); }
}

function aemText_update(compId, uid, text, a, b) {
    return aemText_undo("AeM-Text editar", function () {
        var found = aemText_find(aemText_comp(compId), [uid]);
        if (!found.length) throw new Error("Essa legenda nao existe mais. Atualize a lista.");
        for (var i = 0; i < found.length; i++) {
            var l = found[i].layer;
            if (l.locked) throw new Error("A camada esta travada.");
            // move o inicio junto para os keyframes de animacao acompanharem
            l.startTime += a - l.inPoint;
            l.inPoint = a;
            l.outPoint = b;
            if (found[i].kind === "main" && text !== null) {
                var prop = l.property("ADBE Text Properties").property("ADBE Text Document");
                var d = prop.value;
                if (d.text.replace(/[\r\n]+/g, " ") !== text) { d.text = text; prop.setValue(d); }
            }
        }
        return 1;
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
    return aemText_undo("AeM-Text ressincronizar", function () {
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
