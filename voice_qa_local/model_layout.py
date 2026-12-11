"""Paths shared by model preparation and the local workbench."""
from pathlib import Path

APP = Path(__file__).resolve().parent
PROJECT = APP.parent
BASELINE = PROJECT.parent / "version1"
PREPARED_DIR = Path("local_data/model-dependencies")
PREPARED = PROJECT / PREPARED_DIR
TRIALS = Path("reproduction_check/private/model_trials")
LISTEN = Path("reproduction_check/private/listen03")
BROWSER_MODELS = Path("voice_qa_local/models")
LLAMA_FOLDER = "llama-b12854-vulkan"
GGUF = "Qwen3.5-4B-Q4_K_M.gguf"
FUN_FOLDER = "sherpa-onnx-funasr-nano-int8-2025-12-30"
BGE_FOLDER = "bge-small-zh-v1.5"

LLAMA_FILES = ("llama-server.exe", "llama-server-impl.dll", "ggml-vulkan.dll")
ASR_FILES = ("encoder_adaptor.int8.onnx", "embedding.int8.onnx", "llm.int8.onnx", "Qwen3-0.6B/tokenizer.json")


def contains_files(folder, names):
    return all((folder / name).is_file() for name in names)


def browser_model_roots():
    return tuple((root / BROWSER_MODELS).resolve() for root in (PREPARED, BASELINE, PROJECT))


def asr_project():
    runtime = PREPARED / LISTEN
    if contains_files(runtime / FUN_FOLDER, ASR_FILES) and (runtime / "node_modules/sherpa-onnx-node").is_dir():
        return PREPARED
    return BASELINE
