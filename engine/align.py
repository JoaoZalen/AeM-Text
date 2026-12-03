"""Alinhamento forcado: encaixa um texto conhecido no audio usando um modelo CTC."""
import numpy as np
import onnxruntime as ort

RATE = 16000


def load_tokens(path):
    table = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            tok, _, idx = line.rstrip("\n").rpartition(" ")
            table[tok] = int(idx)
    return table


def mel_filters(n_mels=80, n_fft=512):
    def to_mel(f):
        return np.where(f < 1000, f * 3 / 200, 15 + np.log(np.maximum(f, 1000) / 1000) * 27 / np.log(6.4))

    def to_hz(m):
        return np.where(m < 15, m * 200 / 3, 1000 * np.exp((m - 15) * np.log(6.4) / 27))

    pts = to_hz(np.linspace(0, to_mel(np.float64(RATE / 2)), n_mels + 2))
    freqs = np.linspace(0, RATE / 2, n_fft // 2 + 1)
    bank = np.zeros((n_mels, len(freqs)))
    for i in range(n_mels):
        lo, mid, hi = pts[i:i + 3]
        tri = np.maximum(0, np.minimum((freqs - lo) / (mid - lo), (hi - freqs) / (hi - mid)))
        bank[i] = tri * 2 / (hi - lo)
    return bank.astype(np.float32)


def features(x):
    """Log-mel no formato que os modelos NeMo esperam."""
    x = np.append(x[:1], x[1:] - 0.97 * x[:-1]).astype(np.float32)
    window = np.zeros(512, np.float32)
    window[56:456] = np.hanning(400)
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(x, 256), 512)[::160]
    power = np.abs(np.fft.rfft(frames * window, axis=1)) ** 2
    mel = np.log(power @ mel_filters().T + 2 ** -24).T
    mel = (mel - mel.mean(1, keepdims=True)) / (mel.std(1, ddof=1, keepdims=True) + 1e-5)
    return mel.astype(np.float32)


def emissions(x, model_path, progress=lambda f: None):
    """Probabilidades (frames, tokens) do audio inteiro, em blocos com contexto."""
    sess = ort.InferenceSession(model_path, providers=["CPUExecutionProvider"])
    frame = 1280  # 80 ms (subsampling 8 x 10 ms)
    core, ctx = 250 * frame, 60 * frame
    out = []
    for start in range(0, len(x), core):
        a = max(0, start - ctx)
        piece = x[a:start + core + ctx]
        if len(piece) < frame * 4:
            piece = np.pad(piece, (0, frame * 4 - len(piece)))
        mel = features(piece)
        logp = sess.run(None, {"audio_signal": mel[None], "length": np.array([mel.shape[1]], np.int64)})[0][0]
        first = (start - a) // frame
        count = int(np.ceil(min(core, len(x) - start) / frame))
        out.append(logp[first:first + count])
        progress(min(1.0, (start + core) / len(x)))
    return np.concatenate(out), frame / RATE


def pieces(word, table):
    """Divide a palavra no menor numero de pedacos do vocabulario."""
    s = "▁" + word
    best = [None] * (len(s) + 1)
    best[0] = []
    for i in range(len(s)):
        if best[i] is None:
            continue
        for j in range(i + 1, min(len(s), i + 12) + 1):
            idx = table.get(s[i:j])
            if idx is not None and (best[j] is None or len(best[i]) + 1 < len(best[j])):
                best[j] = best[i] + [idx]
    return best[-1]


def forced(logp, lines_tokens, blank):
    """Viterbi CTC. lines_tokens: lista de linhas, cada uma lista de palavras (listas de ids).

    Entre as linhas ha um estado coringa opcional, que absorve vozes fora do texto
    (gritos, ad-libs, trechos que nao foram colados).
    Devolve {(linha, palavra): (frame_inicial, frame_final, confianca)}.
    """
    T = len(logp)
    labels, owner = [], []  # label -1 = coringa

    def add(label, who):
        labels.append(label)
        owner.append(who)

    add(blank, None)
    for li, words in enumerate(lines_tokens):
        add(-1, None)
        add(blank, None)
        for wi, toks in enumerate(words):
            for t in toks:
                add(t, (li, wi))
                add(blank, None)
    add(-1, None)
    add(blank, None)
    S = len(labels)
    labels = np.array(labels)

    star = np.delete(logp, blank, axis=1).max(1) - 1.5
    emit_index = np.where(labels < 0, logp.shape[1], labels)
    table = np.concatenate([logp, star[:, None]], axis=1)

    # saltos permitidos alem de ficar/avancar 1
    skip = np.zeros(S, bool)  # vem de s-2
    for s in range(2, S):
        if labels[s] != blank and labels[s - 1] == blank and labels[s] != labels[s - 2]:
            skip[s] = True
        if labels[s - 1] == -1 or (labels[s] == blank and labels[s - 1] == -1):
            skip[s] = True  # pula o coringa
    over = np.zeros(S, bool)  # vem de s-3 (pula "coringa + blank")
    for s in range(3, S):
        if labels[s - 2] == -1:
            over[s] = True

    score = np.full(S, -np.inf)
    score[0] = table[0, emit_index[0]]
    for s in (1, 2, 3):
        if s < S and (s == 1 or labels[1] == -1):
            score[s] = table[0, emit_index[s]]
    back = np.zeros((T, S), np.uint8)
    cand = np.empty((4, S))
    cols = np.arange(S)
    for t in range(1, T):
        cand.fill(-np.inf)
        cand[0] = score
        cand[1, 1:] = score[:-1]
        cand[2, 2:] = np.where(skip[2:], score[:-2], -np.inf)
        cand[3, 3:] = np.where(over[3:], score[:-3], -np.inf)
        back[t] = cand.argmax(0)
        score = cand[back[t], cols] + table[t, emit_index]

    ends = [s for s in range(max(0, S - 4), S) if np.isfinite(score[s])]
    if not ends:
        raise ValueError("O texto e longo demais para esse trecho de audio.")
    s = max(ends, key=lambda k: score[k])
    spans = {}
    for t in range(T - 1, -1, -1):
        who = owner[s]
        if who is not None:
            p = float(np.exp(logp[t, labels[s]]))
            a, b, c = spans.get(who, (t, t, 0.0))
            spans[who] = (t, b, max(c, p))
        if t:
            s -= int(back[t, s])
    return spans
