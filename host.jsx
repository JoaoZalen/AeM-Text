var AEMTEXT_TAG = "AeM-Text";

function aemText_comp(id) {
    var c = id ? app.project.itemByID(id) : app.project.activeItem;
    if (!(c && c instanceof CompItem)) throw new Error("Abra uma composicao primeiro.");
    return c;
}

function aemText_err(e) { return "ERR|" + e.message; }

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

function aemText_layer(c, item, s) {
    var l = c.layers.addText(item.t);
    var prop = l.property("ADBE Text Properties").property("ADBE Text Document");
    var d = prop.value;
    d.resetCharStyle();
    d.fontSize = Math.max(1, c.height * s.size / 100);
    d.applyFill = true;
    d.fillColor = s.color;
    d.applyStroke = s.stroke > 0;
    if (s.stroke > 0) {
        d.strokeColor = [0, 0, 0];
        d.strokeWidth = s.stroke;
        d.strokeOverFill = false;
    }
    d.justification = ParagraphJustification.CENTER_JUSTIFY;
    prop.setValue(d);
    // encolhe linhas longas para caber na largura (bom em 9:16)
    var w = l.sourceRectAtTime(0, false).width, max = c.width * 0.9;
    if (w > max) {
        d.fontSize = d.fontSize * max / w;
        prop.setValue(d);
    }
    l.property("ADBE Transform Group").property("ADBE Position").setValue([c.width / 2, c.height * s.pos / 100]);
    l.startTime = item.start;
    l.inPoint = item.start;
    l.outPoint = item.end;
    l.comment = AEMTEXT_TAG;
    if (item.est) l.name = "? " + item.t;
    return l;
}

function aemText_create(compId, items, s) {
    var open = false;
    try {
        var c = aemText_comp(compId);
        app.beginUndoGroup("AeM-Text");
        open = true;
        // de tras para frente: a primeira legenda fica no topo
        for (var i = items.length - 1; i >= 0; i--) aemText_layer(c, items[i], s);
        app.endUndoGroup();
        return "OK|" + items.length;
    } catch (e) {
        if (open) app.endUndoGroup();
        return aemText_err(e);
    }
}

function aemText_next(text, dur, s) {
    var open = false;
    try {
        var c = aemText_comp(), t = c.time;
        app.beginUndoGroup("AeM-Text linha");
        open = true;
        // corta a legenda anterior que ainda estiver na tela
        for (var i = 1; i <= c.numLayers; i++) {
            var p = c.layer(i);
            if (p.comment === AEMTEXT_TAG && p.inPoint < t && p.outPoint > t) p.outPoint = t;
        }
        aemText_layer(c, { t: text, start: t, end: t + dur }, s);
        app.endUndoGroup();
        return "OK|1";
    } catch (e) {
        if (open) app.endUndoGroup();
        return aemText_err(e);
    }
}

function aemText_clear() {
    var open = false;
    try {
        var c = aemText_comp(), n = 0;
        app.beginUndoGroup("AeM-Text apagar");
        open = true;
        for (var i = c.numLayers; i >= 1; i--) {
            var l = c.layer(i);
            if (l.comment === AEMTEXT_TAG && !l.locked) { l.remove(); n++; }
        }
        app.endUndoGroup();
        return "OK|" + n;
    } catch (e) {
        if (open) app.endUndoGroup();
        return aemText_err(e);
    }
}
