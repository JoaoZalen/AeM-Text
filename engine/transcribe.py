"""Uso: python transcribe.py job.json out.json"""
import difflib
import json
import os
import sys
import unicodedata

import numpy as np

import align
import beats
import cache
import models
import voice

RATE = 16000


def norm(word):
    text = unicodedata.normalize("NFKD", word.lower())
    return "".join(c for c in text if c.isalnum() and not unicodedata.combining(c))


def match_words(lyric, heard):
    """Alinhamento em ordem: devolve {indice_da_letra: indice_ouvido}."""
    n, m, gap, cache = len(lyric), len(heard), -0.4, {}

    def score(a, b):
        if (a, b) not in cache:
            r = 1.0 if a == b else difflib.SequenceMatcher(None, a, b, autojunk=False).ratio()
            cache[a, b] = 2 * r if r >= 0.6 else -1.0
        return cache[a, b]

    prev = [j * gap for j in range(m + 1)]
    back = []
    for i in range(1, n + 1):
        cur, row = [i * gap] + [0.0] * m, bytearray(m + 1)
        for j in range(1, m + 1):
            best, step = prev[j - 1] + score(lyric[i - 1], heard[j - 1]), 0
            if prev[j] + gap > best:
                best, step = prev[j] + gap, 1
            if cur[j - 1] + gap > best:
                best, step = cur[j - 1] + gap, 2
            cur[j], row[j] = best, step
        back.append(row)
        prev = cur
    pairs, i, j = {}, n, m
    while i and j:
        step = back[i - 1][j]
        if step == 0:
            if score(lyric[i - 1], heard[j - 1]) > 0:
                pairs[i - 1] = j - 1
            i, j = i - 1, j - 1
        elif step == 1:
            i -= 1
        else:
            j -= 1
    return pairs


def finish(caps, limit):
    """Evita sobreposicao e legendas que piscam."""
    for k, c in enumerate(caps):
        nxt = caps[k + 1]["start"] if k + 1 < len(caps) else limit
        c["end"] = min(max(c["end"] + 0.15, c["start"] + 0.4), max(nxt, c["start"] + 0.05), limit)
    return caps


def word_times(line, known, usable):
    """Um [inicio, fim] por palavra escrita; pontuacao solta herda o tempo vizinho."""
    out, it = [], iter(known)
    last = known[0][0] if known else 0.0
    for ok in usable[:len(line.split())]:
        span = next(it, None) if ok else None
        span = [span[0], span[1]] if span else [last, last]
        last = span[1]
        out.append(span)
    return out


def from_lyrics(lines, words, lo, hi):
    tokens, owner = [], []
    for li, line in enumerate(lines):
        for raw in line.split():
            if norm(raw):
                tokens.append(norm(raw))
                owner.append(li)
    pairs = match_words(tokens, [norm(w[0]) for w in words])
    times = [(words[pairs[i]][1], words[pairs[i]][2]) if i in pairs else None for i in range(len(tokens))]

    # preenche as palavras que a IA nao reconheceu, entre os vizinhos conhecidos
    i = 0
    while i < len(times):
        if times[i]:
            i += 1
            continue
        j = i
        while j < len(times) and not times[j]:
            j += 1
        count = j - i
        left = times[i - 1][1] if i else None
        right = times[j][0] if j < len(times) else None
        if left is None:
            left = max(lo, right - 0.35 * count) if right is not None else lo
        if right is None:
            right = min(hi, left + 0.35 * count)
        step = max(0.0, right - left) / count
        for k in range(count):
            times[i + k] = (left + k * step, left + (k + 1) * step)
        i = j

    caps = []
    for li, line in enumerate(lines):
        idx = [i for i, o in enumerate(owner) if o == li]
        if not idx:
            continue
        hit = [i for i in idx if i in pairs]
        shown = word_times(line, [times[i] for i in idx], [bool(norm(w)) for w in line.split()])
        caps.append({"t": line, "i": li, "start": times[idx[0]][0], "end": times[idx[-1]][1], "est": not hit,
                     "words": shown})
    ratio = len(pairs) / max(1, len(tokens))
    return finish(caps, hi), ratio


def from_speech(words, size, hi):
    caps, group = [], []

    def flush():
        if group:
            caps.append({"t": " ".join(w[0] for w in group), "start": group[0][1], "end": group[-1][2],
                         "words": [[w[1], w[2]] for w in group]})
            group.clear()

    for w in words:
        if group and w[1] - group[-1][2] > 0.6:
            flush()
        group.append(w)
        if len(group) >= size or w[0].endswith((".", "!", "?")):
            flush()
    flush()
    return finish(caps, hi)


def stage(text, pct=0):
    print("STAGE " + text, flush=True)
    print("PROGRESS %d" % pct, flush=True)


def progress(frac):
    print("PROGRESS %d" % min(99, frac * 100), flush=True)


def resample(x, src, dst):
    import av
    rs = av.AudioResampler(format="flt", layout="mono", rate=dst)
    frame = av.AudioFrame.from_ndarray(np.ascontiguousarray(x[None], np.float32), format="flt", layout="mono")
    frame.sample_rate = src
    out = [f.to_ndarray()[0] for f in rs.resample(frame)]
    out += [f.to_ndarray()[0] for f in rs.resample(None)]
    return np.concatenate(out)


def load_clip(job):
    """Audio do trecho da camada em 16 kHz mono, com a voz isolada se pedido."""
    from faster_whisper.audio import decode_audio

    mix = decode_audio(job["file"], sampling_rate=RATE)
    lo = max(0.0, job["from"])
    hi = min(len(mix) / RATE, job["to"])
    clip = mix[int(lo * RATE):int(hi * RATE)]
    if len(clip) < RATE // 2:
        return None, lo, hi, []
    found = [lo + t for t in beats.find(clip)] if job.get("beats") else []
    if not job["separate"]:
        return clip, lo, hi, found

    voice_only = cache.load(job["file"], lo, hi, RATE)
    if voice_only is None:
        import separate
        stage("Isolando a voz")
        stereo = np.stack(decode_audio(job["file"], sampling_rate=44100, split_stereo=True))
        part = stereo[:, int(lo * 44100):int(hi * 44100)]
        voice_only = resample(separate.vocals(part, models.vocal_model(), progress).mean(0), 44100, RATE)
        cache.save(job["file"], lo, hi, voice_only)
    else:
        stage("Usando a voz ja isolada")
    return voice_only, lo, hi, found


def clean(word, table):
    """Tira pontuacao e caracteres que o modelo nao conhece."""
    if len(word) > 1 and word.isupper():
        word = word.lower()
    known = set("".join(t for t in table if not t.startswith("<"))) - set(".,?!\u2581")
    return "".join(c if c in known else c.lower() if c.lower() in known else "" for c in word)


def pt_lyrics(lines, logp, dt, table, lo, hi):
    """Encaixa cada linha colada direto no audio (alinhamento forcado)."""
    kept, tokens, usable = [], [], []
    for li, line in enumerate(lines):
        words = [align.pieces(w, table) if w else None for w in (clean(r, table) for r in line.split())]
        good = [w for w in words if w]
        if good:
            kept.append((li, line))
            tokens.append(good)
            usable.append([bool(w) for w in words])
    if not kept:
        return [], 0.0
    spans = align.forced(logp, tokens, table["<blk>"])
    caps, confs = [], []
    for n, (li, line) in enumerate(kept):
        got = [spans.get((n, wi)) for wi in range(len(tokens[n]))]
        found = [g for g in got if g]
        if not found:
            continue
        conf = float(np.mean([g[2] for g in found]))
        confs.append(conf)
        times = [(lo + g[0] * dt, min(hi, lo + (g[1] + 1) * dt)) if g else (lo + found[0][0] * dt,) * 2 for g in got]
        caps.append({"t": line, "i": li, "start": lo + found[0][0] * dt,
                     "end": min(hi, lo + (found[-1][1] + 1) * dt), "est": conf < 0.2,
                     "words": word_times(line, times, usable[n])})
    return caps, float(np.mean(confs)) if confs else 0.0


def pt_words(logp, dt, table, lo):
    """Transcricao simples (CTC guloso) com o tempo de cada palavra."""
    inv = {v: k for k, v in table.items()}
    blank, prev, words = table["<blk>"], table["<blk>"], []
    for f, i in enumerate(logp.argmax(1)):
        if i != prev and i != blank and inv[i] != "<unk>":
            tok = inv[i]
            if tok.startswith("\u2581") or not words:
                words.append([tok.lstrip("\u2581"), lo + f * dt, lo + (f + 1) * dt])
            else:
                words[-1][0] += tok
                words[-1][2] = lo + (f + 1) * dt
        prev = i
    return [w for w in words if any(c.isalnum() for c in w[0])]


def hold(caps, hi):
    """Sem voz isolada: segura um pouco, mas nunca atravessa um intervalo grande."""
    for k, c in enumerate(caps):
        nxt = caps[k + 1]["start"] if k + 1 < len(caps) else hi
        c["end"] = nxt if nxt - c["end"] < 1.2 else c["end"] + 0.5
        c["end"] = min(hi, max(c["end"], c["start"] + 0.05))
    return caps


def run_pt(job, clip, lo, hi):
    model, tokens = models.pt_model()
    table = align.load_tokens(tokens)
    stage("Sincronizando")
    logp, dt = align.emissions(clip, model, progress)
    on = None
    if job["separate"]:  # so da para medir silencio com a voz isolada
        on = voice.mask(clip, dt)[:len(logp)]
        logp = voice.gate(logp, on, table["<blk>"])

    def finalize(caps):
        return hold(caps, hi) if on is None else voice.trim(caps, on, dt, lo, hi)

    if job["lines"]:
        caps, conf = pt_lyrics(job["lines"], logp, dt, table, lo, hi)
        if not caps:
            return {"error": "Nao consegui ler o texto colado."}
        total = len(caps)
        caps = finalize(caps)
        res = {"captions": caps, "estimated": sum(c["est"] for c in caps), "removed": total - len(caps)}
        if conf < 0.35:
            res["warning"] = "Atencao: o texto parece nao bater com o audio. Confira a letra e a camada."
        return res
    words = pt_words(logp, dt, table, lo)
    if not words:
        return {"error": "A IA nao encontrou voz nesse trecho."}
    return {"captions": finalize(from_speech(words, job["words"], hi))}


def run_whisper(job, clip, lo, hi):
    """Outros idiomas."""
    from faster_whisper import WhisperModel

    stage("Carregando o Whisper")
    model = WhisperModel(job["model"], device="cpu", compute_type="int8")
    opts = dict(
        language=None if job["lang"] == "auto" else job["lang"],
        word_timestamps=True,
        beam_size=5,
        vad_filter=not job["music"],
        condition_on_previous_text=not job["music"],
    )
    if job["music"]:
        opts.update(no_speech_threshold=None, log_prob_threshold=None)

    segments, _ = model.transcribe(clip, **opts)
    stage("Ouvindo o audio")
    words, total = [], len(clip) / RATE
    for seg in segments:
        for w in seg.words or []:
            if w.word.strip():
                words.append((w.word.strip(), lo + w.start, lo + w.end))
        progress(seg.end / total)
    if not words:
        return {"error": "A IA nao encontrou voz nesse trecho."}

    if job["lines"]:
        caps, ratio = from_lyrics(job["lines"], words, lo, hi)
        res = {"captions": caps, "estimated": sum(c["est"] for c in caps)}
        if job["separate"]:
            res["captions"] = voice.trim(caps, voice.mask(clip, 0.08), 0.08, lo, hi)
        if ratio < 0.4:
            res["warning"] = "Atencao: pouca coisa bateu com o texto. Confira a letra e o idioma, ou use um modelo maior."
        return res
    caps = from_speech(words, job["words"], hi)
    if job["separate"]:
        caps = voice.trim(caps, voice.mask(clip, 0.08), 0.08, lo, hi)
    return {"captions": caps}


def run(job):
    clip, lo, hi, found = load_clip(job)
    if clip is None:
        return {"error": "O trecho selecionado e curto demais."}
    res = (run_pt if job["lang"] == "pt" else run_whisper)(job, clip, lo, hi)
    if "captions" in res:
        for c in res["captions"]:  # palavras sempre dentro da legenda
            c["words"] = [[min(max(a, c["start"]), c["end"]), min(max(b, c["start"]), c["end"])]
                          for a, b in c.get("words", [])]
        res["beats"] = found
    return res


def preview(job):
    """Forma de onda (200 valores por segundo) e um WAV leve para ouvir no painel."""
    import wave

    folder = cache._folder()
    os.makedirs(folder, exist_ok=True)
    key = cache._key(job["file"])
    sound = os.path.join(folder, key + "_ouvir.wav")
    peaks = os.path.join(folder, key + "_onda.json")
    if not (os.path.exists(sound) and os.path.exists(peaks)):
        from faster_whisper.audio import decode_audio

        stage("Lendo o audio")
        rate = 22050
        x = decode_audio(job["file"], sampling_rate=rate)
        with wave.open(sound + ".part", "wb") as out:
            out.setnchannels(1)
            out.setsampwidth(2)
            out.setframerate(rate)
            out.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())
        os.replace(sound + ".part", sound)
        hop = rate // 200
        n = len(x) // hop
        level = np.abs(x[:n * hop]).reshape(n, hop).max(1) if n else np.zeros(0)
        top = max(float(level.max()) if n else 0.0, 1e-6)
        with open(peaks + ".part", "w", encoding="utf-8") as out:
            json.dump({"rate": 200, "duration": len(x) / rate,
                       "peaks": np.round(level / top * 255).astype(int).tolist()}, out)
        os.replace(peaks + ".part", peaks)
    return {"wav": sound, "peaks": peaks}


def main():
    with open(sys.argv[1], encoding="utf-8") as f:
        job = json.load(f)
    os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
    try:
        result = preview(job) if job.get("mode") == "preview" else run(job)
    except Exception as e:  # o painel mostra a mensagem
        result = {"error": "Erro na IA: %s" % e}
    with open(sys.argv[2], "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False)


if __name__ == "__main__":
    main()
