"""Acha onde existe voz e impede legenda em instrumental ou silencio."""
import numpy as np


def mask(clip, dt, rate=16000):
    """Um booleano por frame, a partir do volume da voz ISOLADA."""
    size = int(round(dt * rate))
    n = int(np.ceil(len(clip) / size))
    padded = np.pad(clip, (0, n * size - len(clip)))
    rms = np.sqrt((padded.reshape(n, size).astype(np.float64) ** 2).mean(1))
    ref = np.percentile(rms, 95)
    on = rms > max(ref * 10 ** (-30 / 20), 1e-3)
    _fill(on, False, 4)  # respiros de ate ~0,3 s contam como voz
    _fill(on, True, 1)   # estalos isolados nao contam
    return on


def _fill(on, value, longest):
    """Inverte sequencias curtas de `value`."""
    i = 0
    while i < len(on):
        j = i
        while j < len(on) and on[j] == on[i]:
            j += 1
        inner = i > 0 and j < len(on)
        if on[i] == value and j - i <= longest and (inner or value):
            on[i:j] = not value
        i = j


def gate(logp, on, blank):
    """No silencio o alinhador so pode ficar parado (blank)."""
    out = logp.copy()
    quiet = np.flatnonzero(~on[:len(out)])
    keep = out[quiet, blank].copy()
    out[quiet] -= 8.0
    out[quiet, blank] = np.maximum(keep, -0.01)
    return out


def trim(caps, on, dt, lo, hi):
    """Cada legenda comeca quando a voz entra e some quando a voz para."""
    out = []
    for k, c in enumerate(caps):
        nxt = caps[k + 1]["start"] if k + 1 < len(caps) else hi
        a = max(0, int(round((c["start"] - lo) / dt)))
        b = min(len(on), max(a + 1, int(round((c["end"] - lo) / dt))))
        limit = min(len(on), max(b, int(round((nxt - lo) / dt))))
        voiced = np.flatnonzero(on[a:b])
        if len(voiced) == 0:
            if c.get("est"):
                continue  # sem voz e sem certeza: tira
            out.append(c)
            continue
        first = a + int(voiced[0])
        end = a + int(voiced[-1]) + 1
        if end == b:  # nota sustentada: segue enquanto houver voz
            while end < limit and on[end]:
                end += 1
        start = max(c["start"], lo + first * dt)
        stop = min(hi, nxt, lo + end * dt + 0.12)
        out.append(dict(c, start=start, end=max(stop, start + 0.05)))
    return out
