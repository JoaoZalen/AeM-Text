"""Isola a voz com o modelo MDX-Net Kim_Vocal_2 (ONNX, CPU)."""
import numpy as np
import onnxruntime as ort

N_FFT, HOP, DIM_F, DIM_T = 7680, 1024, 3072, 256
CHUNK = HOP * (DIM_T - 1)
TRIM = N_FFT // 2
WINDOW = np.hanning(N_FFT + 1)[:-1].astype(np.float32)


def stft(x):  # (2, CHUNK) -> (4, DIM_F, DIM_T)
    out = []
    for ch in x:
        p = np.pad(ch, TRIM, mode="reflect")
        frames = np.lib.stride_tricks.sliding_window_view(p, N_FFT)[::HOP]
        s = np.fft.rfft(frames * WINDOW, axis=1).T[:DIM_F]
        out += [s.real, s.imag]
    return np.stack(out).astype(np.float32)


def istft(spec):  # (4, DIM_F, DIM_T) -> (2, CHUNK)
    out = []
    length = N_FFT + HOP * (DIM_T - 1)
    norm = np.zeros(length, np.float32)
    for t in range(DIM_T):
        norm[t * HOP:t * HOP + N_FFT] += WINDOW ** 2
    for c in range(2):
        s = np.zeros((N_FFT // 2 + 1, DIM_T), np.complex64)
        s[:DIM_F] = spec[2 * c] + 1j * spec[2 * c + 1]
        frames = np.fft.irfft(s.T, n=N_FFT, axis=1) * WINDOW
        y = np.zeros(length, np.float32)
        for t in range(DIM_T):
            y[t * HOP:t * HOP + N_FFT] += frames[t]
        out.append((y / np.maximum(norm, 1e-8))[TRIM:TRIM + CHUNK])
    return np.stack(out)


def vocals(mix, model_path, progress=lambda f: None):
    """mix: float32 (2, n) em 44100 Hz. Devolve a voz no mesmo formato."""
    sess = ort.InferenceSession(model_path, providers=["CPUExecutionProvider"])
    n = mix.shape[1]
    step = CHUNK - 2 * TRIM  # descarta as bordas de cada bloco
    padded = np.pad(mix, ((0, 0), (TRIM, CHUNK)))
    out = np.zeros((2, n), np.float32)
    for start in range(0, n, step):
        spec = stft(padded[:, start:start + CHUNK])
        spec[:, :3, :] = 0
        pred = sess.run(None, {sess.get_inputs()[0].name: spec[None]})[0][0]
        piece = istft(pred)[:, TRIM:TRIM + step]
        size = min(step, n - start)
        out[:, start:start + size] = piece[:, :size] * 1.009
        progress(min(1.0, (start + step) / n))
    return out
