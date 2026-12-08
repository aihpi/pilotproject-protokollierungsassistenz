"""
LLM configuration registry and prompt loading.

Defines the named model configurations the frontend can switch between and loads
their system prompts from .txt files in this directory. All configurations share
the same OpenAI-compatible endpoint (LLM_BASE_URL / LLM_API_KEY, defined in
summarize.py / extract_tops.py); they differ only in the model name and the
system prompt.
"""

import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Optional

_PROMPT_DIR = Path(__file__).parent

# Default model names. Both configurations talk to the same server, so only the
# model and the prompt differ between them.
DEFAULT_MODEL = os.environ.get("LLM_MODEL", "qwen3:8b")
GEMMA_MODEL = os.environ.get("GEMMA_MODEL", "gemma-4-31b")

# Prompt files that are not tied to a single configuration.
EXTRACTION_PROMPT_FILE = "prompt_extraction.txt"
GENERIC_PROMPT_FILE = "prompt_generic.txt"


@lru_cache(maxsize=None)
def load_prompt(name: str) -> str:
    """Read a prompt or notes file from the backend directory (cached per process)."""
    return (_PROMPT_DIR / name).read_text(encoding="utf-8").strip()


@dataclass(frozen=True)
class LLMConfig:
    """A named model configuration the frontend can select by id."""

    id: str
    label: str
    model: str
    prompt_file: str
    prompt_editable: bool
    # Optional markdown shown to the user as "Hinweise zur Nutzung" for this config.
    notes_file: Optional[str] = None
    # Optional hint shown under the prompt editor in place of the generic one.
    prompt_note: Optional[str] = None
    # False for a fine-tuned model: the no-TOP path then keeps this config's own
    # prompt instead of the generic "whole conversation" prompt.
    uses_generic_prompt: bool = True

    @property
    def system_prompt(self) -> str:
        return load_prompt(self.prompt_file)

    @property
    def usage_notes(self) -> Optional[str]:
        return load_prompt(self.notes_file) if self.notes_file else None


_CONFIGS: dict[str, LLMConfig] = {
    "standard": LLMConfig(
        id="standard",
        label="Standard",
        model=DEFAULT_MODEL,
        prompt_file="prompt_llama.txt",
        prompt_editable=True,
    ),
    # prompt_gemma.txt is the gemma-4-31b LoRA adapter's training prompt
    # (single source of truth: scripts/utils/prompt_summarize.txt in
    # pilotproject-automatic-protocols; stripped sha256 46aa5c0b0587). Keep the two in
    # sync — a different prompt degrades the fine-tuned output. See issue #6.
    # Users may edit the prompt; prompt_note tells them the default is the trained one.
    "gemma": LLMConfig(
        id="gemma",
        label="Landtagstil",
        model=GEMMA_MODEL,
        prompt_file="prompt_gemma.txt",
        prompt_editable=True,
        notes_file="notes_gemma.md",
        uses_generic_prompt=False,
        prompt_note=(
            "Der Standard-Prompt ist der Prompt, mit dem das Modell trainiert wurde. "
            "Ein geänderter Prompt kann die Qualität des Protokolls verringern. "
            "Mit „Standard“ stellen Sie den Trainings-Prompt wieder her."
        ),
    ),
}

DEFAULT_CONFIG_ID = os.environ.get("LLM_DEFAULT_CONFIG", "standard")

# Fail fast at import time: /api/llm-configs advertises DEFAULT_CONFIG_ID and
# get_config(None) dereferences it, so a mis-set LLM_DEFAULT_CONFIG must surface
# as a startup error rather than a broken default on the first request.
if DEFAULT_CONFIG_ID not in _CONFIGS:
    raise RuntimeError(
        f"Unknown LLM_DEFAULT_CONFIG '{DEFAULT_CONFIG_ID}'. "
        f"Expected one of: {', '.join(_CONFIGS)}"
    )


def get_config(config_id: Optional[str]) -> LLMConfig:
    """Resolve a config id. Empty/None -> default config; unknown -> KeyError."""
    if not config_id:
        return _CONFIGS[DEFAULT_CONFIG_ID]
    return _CONFIGS[config_id]


def list_configs() -> list[LLMConfig]:
    """All configurations, in registration order, for the discovery endpoint."""
    return list(_CONFIGS.values())
