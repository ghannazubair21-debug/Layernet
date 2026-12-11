"""Account-history Transformer: model definition, reference inference and serving export.

The PyTorch module is written with explicit tensor operations (no
``nn.TransformerEncoderLayer``) so that ``lib/ml/transformer.ts`` can repeat
the exact evaluation-mode arithmetic. ``numpy_forward`` is a second,
independent implementation of the same arithmetic used to check the export.
"""
from __future__ import annotations

import hashlib
import json
import math
import struct
from dataclasses import asdict, dataclass
from typing import Any, Iterable

import numpy as np
import torch
from torch import nn

from .account_sequence import FEATURE_COUNT, FEATURE_NAMES, FEATURE_SCHEMA_VERSION, SEQUENCE_LENGTH

ARCHITECTURE = "layernet-account-transformer.v1"
SERVING_FORMAT = "layernet.serving-bundle.v1"
LAYER_NORM_EPS = 1e-5


@dataclass(frozen=True)
class TransformerConfig:
    feature_count: int = FEATURE_COUNT
    sequence_length: int = SEQUENCE_LENGTH
    model_width: int = 32
    heads: int = 4
    layers: int = 2
    feedforward_width: int = 64
    dropout: float = 0.1

    def __post_init__(self) -> None:
        if self.model_width % self.heads:
            raise ValueError("model_width must be divisible by heads")


class _EncoderLayer(nn.Module):
    def __init__(self, config: TransformerConfig) -> None:
        super().__init__()
        width = config.model_width
        self.heads = config.heads
        self.query = nn.Linear(width, width)
        self.key = nn.Linear(width, width)
        self.value = nn.Linear(width, width)
        self.attention_out = nn.Linear(width, width)
        self.norm1 = nn.LayerNorm(width, eps=LAYER_NORM_EPS)
        self.ff1 = nn.Linear(width, config.feedforward_width)
        self.ff2 = nn.Linear(config.feedforward_width, width)
        self.norm2 = nn.LayerNorm(width, eps=LAYER_NORM_EPS)
        self.dropout = nn.Dropout(config.dropout)

    def forward(self, x: torch.Tensor, mask: torch.Tensor) -> torch.Tensor:
        batch, length, width = x.shape
        head_width = width // self.heads

        def split(t: torch.Tensor) -> torch.Tensor:
            return t.view(batch, length, self.heads, head_width).transpose(1, 2)

        q, k, v = split(self.query(x)), split(self.key(x)), split(self.value(x))
        scores = q @ k.transpose(-1, -2) / math.sqrt(head_width)
        scores = scores.masked_fill(~mask[:, None, None, :], float("-inf"))
        attended = torch.softmax(scores, dim=-1) @ v
        attended = attended.transpose(1, 2).reshape(batch, length, width)
        x = self.norm1(x + self.dropout(self.attention_out(attended)))
        x = self.norm2(x + self.dropout(self.ff2(torch.relu(self.ff1(x)))))
        return x


class AccountTransformer(nn.Module):
    def __init__(self, config: TransformerConfig = TransformerConfig()) -> None:
        super().__init__()
        self.config = config
        self.input_projection = nn.Linear(config.feature_count, config.model_width)
        self.position = nn.Parameter(torch.zeros(config.sequence_length, config.model_width))
        nn.init.normal_(self.position, std=0.02)
        self.layers = nn.ModuleList(_EncoderLayer(config) for _ in range(config.layers))
        self.head = nn.Linear(config.model_width, 1)

    def forward(self, features: torch.Tensor, mask: torch.Tensor) -> torch.Tensor:
        x = self.input_projection(features) + self.position[None, :, :]
        for layer in self.layers:
            x = layer(x, mask)
        return self.head(x[:, -1, :]).squeeze(-1)


def parameter_count(model: nn.Module) -> int:
    return int(sum(p.numel() for p in model.parameters()))


# ---------------------------------------------------------------------------
# Serving export
# ---------------------------------------------------------------------------


def _weights_in_order(model: AccountTransformer) -> list[tuple[str, np.ndarray]]:
    """Every parameter, in the fixed order the serving bundle and its hash use."""
    ordered: list[tuple[str, np.ndarray]] = [
        ("input_projection.weight", model.input_projection.weight),
        ("input_projection.bias", model.input_projection.bias),
        ("position", model.position),
    ]
    for index, layer in enumerate(model.layers):
        for name in ("query", "key", "value", "attention_out", "ff1", "ff2"):
            module = getattr(layer, name)
            ordered.append((f"layers.{index}.{name}.weight", module.weight))
            ordered.append((f"layers.{index}.{name}.bias", module.bias))
        for name in ("norm1", "norm2"):
            module = getattr(layer, name)
            ordered.append((f"layers.{index}.{name}.weight", module.weight))
            ordered.append((f"layers.{index}.{name}.bias", module.bias))
    ordered.append(("head.weight", model.head.weight))
    ordered.append(("head.bias", model.head.bias))
    return [(name, tensor.detach().cpu().to(torch.float64).numpy().copy()) for name, tensor in ordered]


def canonical_weights_sha256(config: dict[str, Any], weights: Iterable[tuple[str, list[int], list[float]]]) -> str:
    """SHA-256 over the config JSON and every weight as little-endian float64, in bundle order.

    ``lib/ml/modelBundle.ts`` recomputes exactly this digest before a bundle may score.
    """
    digest = hashlib.sha256()
    digest.update(json.dumps(config, sort_keys=True, separators=(",", ":")).encode("utf-8"))
    for name, shape, values in weights:
        digest.update(name.encode("utf-8"))
        digest.update(struct.pack(f"<{len(shape)}I", *shape))
        digest.update(struct.pack(f"<{len(values)}d", *values))
    return digest.hexdigest()


def numpy_forward(bundle_weights: dict[str, np.ndarray], config: TransformerConfig, features: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """Evaluation-mode logits in float64, written independently of torch (mirrors lib/ml/transformer.ts)."""
    w = bundle_weights
    x = features @ w["input_projection.weight"].T + w["input_projection.bias"] + w["position"][None]
    batch, length, width = x.shape
    heads = config.heads
    head_width = width // heads

    def layer_norm(t: np.ndarray, gamma: np.ndarray, beta: np.ndarray) -> np.ndarray:
        mean = t.mean(axis=-1, keepdims=True)
        var = ((t - mean) ** 2).mean(axis=-1, keepdims=True)
        return (t - mean) / np.sqrt(var + LAYER_NORM_EPS) * gamma + beta

    for index in range(config.layers):
        p = f"layers.{index}."
        q = (x @ w[p + "query.weight"].T + w[p + "query.bias"]).reshape(batch, length, heads, head_width).transpose(0, 2, 1, 3)
        k = (x @ w[p + "key.weight"].T + w[p + "key.bias"]).reshape(batch, length, heads, head_width).transpose(0, 2, 1, 3)
        v = (x @ w[p + "value.weight"].T + w[p + "value.bias"]).reshape(batch, length, heads, head_width).transpose(0, 2, 1, 3)
        scores = q @ k.transpose(0, 1, 3, 2) / math.sqrt(head_width)
        scores = np.where(mask[:, None, None, :], scores, -np.inf)
        scores = scores - scores.max(axis=-1, keepdims=True)
        probabilities = np.exp(scores)
        probabilities /= probabilities.sum(axis=-1, keepdims=True)
        attended = (probabilities @ v).transpose(0, 2, 1, 3).reshape(batch, length, width)
        x = layer_norm(x + attended @ w[p + "attention_out.weight"].T + w[p + "attention_out.bias"], w[p + "norm1.weight"], w[p + "norm1.bias"])
        hidden = np.maximum(x @ w[p + "ff1.weight"].T + w[p + "ff1.bias"], 0.0)
        x = layer_norm(x + hidden @ w[p + "ff2.weight"].T + w[p + "ff2.bias"], w[p + "norm2.weight"], w[p + "norm2.bias"])
    return (x[:, -1, :] @ w["head.weight"].T + w["head.bias"])[:, 0]


@dataclass(frozen=True)
class ServingPolicy:
    """Everything besides the weights that the application needs to score and explain."""

    model_version: str
    calibration: dict[str, float]  # Platt: probability = sigmoid(a * logit + b)
    review_threshold: float
    block_threshold: float | None
    reference_token: list[float]  # attribution baseline for the current-token feature groups
    eligibility: dict[str, Any]
    evaluation_summary: dict[str, Any]
    limitations: list[str]


def build_serving_bundle(model: AccountTransformer, policy: ServingPolicy) -> dict[str, Any]:
    model.eval()
    config = asdict(model.config)
    config["dropout"] = 0.0  # serving is evaluation mode only
    weights = _weights_in_order(model)
    serialised = [(name, list(array.shape), [float(v) for v in array.reshape(-1)]) for name, array in weights]
    digest = canonical_weights_sha256(config, serialised)
    return {
        "format": SERVING_FORMAT,
        "architecture": ARCHITECTURE,
        "featureSchemaVersion": FEATURE_SCHEMA_VERSION,
        "featureNames": list(FEATURE_NAMES),
        "config": config,
        "weights": [{"name": name, "shape": shape, "values": values} for name, shape, values in serialised],
        "weightsSha256": digest,
        "modelVersion": policy.model_version,
        "calibration": policy.calibration,
        "thresholds": {"review": policy.review_threshold, "block": policy.block_threshold},
        "referenceToken": policy.reference_token,
        "eligibility": policy.eligibility,
        "evaluationSummary": policy.evaluation_summary,
        "limitations": policy.limitations,
    }


def bundle_weight_arrays(bundle: dict[str, Any]) -> dict[str, np.ndarray]:
    return {item["name"]: np.asarray(item["values"], dtype=np.float64).reshape(item["shape"]) for item in bundle["weights"]}
