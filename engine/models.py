"""Baixa os modelos na primeira vez. Rodar direto: python models.py"""
import os
import tarfile
import urllib.request

ROOT = os.path.join(os.environ.get("MOONSUBS_MODELS") or
                    os.path.join(os.environ.get("APPDATA") or os.path.expanduser("~"), "MoonSubs", "models"))
VOCAL_URL = "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/Kim_Vocal_2.onnx"
PT_NAME = "sherpa-onnx-nemo-stt_pt_fastconformer_hybrid_large_pc-int8"
PT_URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/%s.tar.bz2" % PT_NAME


def download(url, dest):
    print("Baixando", os.path.basename(dest), flush=True)
    urllib.request.urlretrieve(url, dest + ".part")
    os.replace(dest + ".part", dest)


def vocal_model():
    path = os.path.join(ROOT, "Kim_Vocal_2.onnx")
    if not os.path.exists(path):
        os.makedirs(ROOT, exist_ok=True)
        download(VOCAL_URL, path)
    return path


def pt_model():
    """Devolve (model.onnx, tokens.txt)."""
    folder = os.path.join(ROOT, PT_NAME)
    files = [os.path.join(folder, n) for n in ("model.int8.onnx", "tokens.txt")]
    if not all(os.path.exists(f) for f in files):
        os.makedirs(folder, exist_ok=True)
        archive = os.path.join(ROOT, PT_NAME + ".tar.bz2")
        download(PT_URL, archive)
        with tarfile.open(archive) as tar:
            members = {os.path.basename(m.name): m for m in tar.getmembers()
                       if m.isfile() and not os.path.basename(m.name).startswith("._")}
            for dest in files:
                with tar.extractfile(members[os.path.basename(dest)]) as src, open(dest + ".part", "wb") as out:
                    while True:
                        block = src.read(1 << 20)
                        if not block:
                            break
                        out.write(block)
                os.replace(dest + ".part", dest)
        os.remove(archive)
    return tuple(files)


if __name__ == "__main__":
    vocal_model()
    pt_model()
    print("Modelos prontos.")
