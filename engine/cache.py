"""Guarda a voz ja isolada para refazer a legenda sem separar tudo de novo."""
import glob
import hashlib
import os

import numpy as np

import models

KEEP = 12


def _folder():
    return os.path.join(os.path.dirname(models.ROOT), "cache")


def _key(path):
    info = os.stat(path)
    raw = "%s|%d|%d" % (os.path.abspath(path), info.st_size, int(info.st_mtime))
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]


def load(path, lo, hi, rate):
    """Devolve a voz de [lo, hi] se algum trecho salvo cobrir esse intervalo."""
    for name in glob.glob(os.path.join(_folder(), _key(path) + "_*.npy")):
        try:
            a, b = (int(v) / 1000 for v in os.path.basename(name)[:-4].split("_")[1:])
            if a <= lo + 0.01 and b >= hi - 0.01:
                voice = np.load(name)[int((lo - a) * rate):int((hi - a) * rate)]
                os.utime(name)
                return voice.astype(np.float32)
        except (ValueError, OSError):
            continue
    return None


def save(path, lo, hi, voice):
    try:
        os.makedirs(_folder(), exist_ok=True)
        name = "%s_%d_%d.npy" % (_key(path), round(lo * 1000), round(hi * 1000))
        np.save(os.path.join(_folder(), name), voice.astype(np.float16))
        old = sorted(glob.glob(os.path.join(_folder(), "*.npy")), key=os.path.getmtime)[:-KEEP]
        for item in old:
            os.remove(item)
    except OSError:
        pass  # sem cache nao e erro
