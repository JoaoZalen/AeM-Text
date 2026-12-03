"""Uso: python transcribe.py job.json out.json"""
import difflib
import json
import os
import sys
import unicodedata

import numpy as np

import align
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
        caps.append({"t": line, "start": times[idx[0]][0], "end": times[idx[-1]][1], "est": not hit})
    ratio = len(pairs) / max(1, len(tokens))
    return finish(caps, hi), ratio


def from_speech(words, size, hi):
    caps, group = [], []

    def flush():
        if group:
            caps.append({"t": " ".join(w[0] for w in group), "start": group[0][1], "end": group[-1][2]})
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

    rate = 44100 if job["separate"] else RATE
    if job["separate"]:
        audio = np.stack(decode_audio(job["file"], sampling_rate=rate, split_stereo=True))
    else:
        audio = decode_audio(job["file"], sampling_rate=rate)[None]
    lo = max(0.0, job["from"])
    hi = min(audio.shape[1] / rate, job["to"])
    clip = audio[:, int(lo * rate):int(hi * rate)]
    if clip.shape[1] < rate // 2:
        return None, lo, hi
    if job["separate"]:
        import separate
        stage("Isolando a voz")
        voice = separate.vocals(clip, models.vocal_model(), progress)
        return resample(voice.mean(0), rate, RATE), lo, hi
    return clip[0], lo, hi


def clean(word, table):
    """Tira pontuacao e caracteres que o modelo nao conhece."""
    if len(word) > 1 and word.isupper():
        word = word.lower()
    known = set("".join(t for t in table if not t.startswith("<"))) - set(".,?!\u2581")
    return "".join(c if c in known else c.lower() if c.lower() in known else "" for c in word)


def pt_lyrics(lines, logp, dt, table, lo, hi):
    """Encaixa cada linha colada direto no audio (alinhamento forcado)."""
    kept, tokens = [], []
    for line in lines:
        words = [align.pieces(w, table) for w in (clean(r, table) for r in line.split()) if w]
        words = [w for w in words if w]
        if words:
            kept.append(line)
            tokens.append(words)
    if not kept:
        return [], 0.0
    spans = align.forced(logp, tokens, table["<blk>"])
    caps, confs = [], []
    for li, line in enumerate(kept):
        got = [spans[li, wi] for wi in range(len(tokens[li])) if (li, wi) in spans]
        if not got:
            continue
        conf = float(np.mean([g[2] for g in got]))
        confs.append(conf)
        caps.append({"t": line, "start": lo + got[0][0] * dt, "end": min(hi, lo + (got[-1][1] + 1) * dt),
                     "est": conf < 0.2})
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
    clip, lo, hi = load_clip(job)
    if clip is None:
        return {"error": "O trecho selecionado e curto demais."}
    return (run_pt if job["lang"] == "pt" else run_whisper)(job, clip, lo, hi)


def main():
    with open(sys.argv[1], encoding="utf-8") as f:
        job = json.load(f)
    os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
    try:
        result = run(job)
    except Exception as e:  # o painel mostra a mensagem
        result = {"error": "Erro na IA: %s" % e}
    with open(sys.argv[2], "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False)


if __name__ == "__main__":
    main()
