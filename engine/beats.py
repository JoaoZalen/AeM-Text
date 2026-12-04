"""Batidas fortes (ataques nos graves) para o texto pulsar junto."""
import numpy as np


def find(x, rate=16000, min_gap=0.3):
    hop, size = 256, 1024
    if len(x) < size * 4:
        return []
    frames = np.lib.stride_tricks.sliding_window_view(x, size)[::hop]
    low = int(200 * size / rate) + 1
    window = np.hanning(size).astype(np.float32)
    mags = np.concatenate([np.abs(np.fft.rfft(frames[i:i + 2000] * window, axis=1))[:, :low]
                           for i in range(0, len(frames), 2000)])
    flux = np.maximum(0, np.diff(np.log1p(mags), axis=0)).sum(1)
    half = int(0.5 * rate / hop)
    padded = np.pad(flux, half, mode="reflect")
    local = np.lib.stride_tricks.sliding_window_view(padded, 2 * half + 1)
    threshold = local.mean(1) + 1.5 * local.std(1)
    out = []
    for i in range(1, len(flux) - 1):
        if flux[i] > threshold[i] and flux[i] >= flux[i - 1] and flux[i] >= flux[i + 1]:
            t = ((i + 1) * hop + size / 2) / rate
            if not out or t - out[-1] >= min_gap:
                out.append(round(float(t), 3))
    return out
