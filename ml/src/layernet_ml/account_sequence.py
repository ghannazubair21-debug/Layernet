"""Account-history sequence features shared by training (here) and serving (TypeScript).

This module is the single written definition of the LayerNet account-sequence
input contract ``layernet.account-sequence.v1``. ``lib/ml/accountSequence.ts``
implements the same arithmetic for the application; the parity fixtures
exported by ``account_transformer.export_serving_bundle`` pin both to the same
numbers.

One example is the current transaction plus up to ``MAX_HISTORY`` earlier
transactions of the same account (strictly earlier event time, oldest first).
Every token has ``FEATURE_NAMES`` values computed only from that transaction's
own amount, clock time and channel, and from its time distance to the current
transaction. No label, identifier, merchant, location, device or future event
is an input.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime
from typing import Literal, Sequence

import numpy as np

FEATURE_SCHEMA_VERSION = "layernet.account-sequence.v1"
MAX_HISTORY = 32
SEQUENCE_LENGTH = MAX_HISTORY + 1

Channel = Literal["pos", "web", "unknown"]
CHANNELS: tuple[Channel, ...] = ("pos", "web", "unknown")

FEATURE_NAMES: tuple[str, ...] = (
    "amount_log1p_div10",
    "hour_sin",
    "hour_cos",
    "weekday_sin",
    "weekday_cos",
    "channel_pos",
    "channel_web",
    "channel_unknown",
    "age_hours_log1p_div10",
    "is_current",
)
FEATURE_COUNT = len(FEATURE_NAMES)

#: Feature groups used for attribution. Indices into FEATURE_NAMES.
FEATURE_GROUPS: dict[str, tuple[int, ...]] = {
    "amount": (0,),
    "time_of_day": (1, 2),
    "day_of_week": (3, 4),
    "channel": (5, 6, 7),
}


@dataclass(frozen=True)
class SequenceEvent:
    """One transaction as the model sees it. ``time`` is a naive clock time (see contract notes)."""

    time: datetime
    amount: float
    channel: Channel


def channel_from_sparkov_category(category: str) -> Channel:
    """Sparkov categories end in ``_pos`` (card present) or ``_net`` (online); others carry no channel."""
    if category.endswith("_pos"):
        return "pos"
    if category.endswith("_net"):
        return "web"
    return "unknown"


def _clock_features(moment: datetime) -> tuple[float, float, float, float]:
    hour = moment.hour + moment.minute / 60.0
    weekday = moment.weekday()  # Monday = 0
    return (
        math.sin(2 * math.pi * hour / 24.0),
        math.cos(2 * math.pi * hour / 24.0),
        math.sin(2 * math.pi * weekday / 7.0),
        math.cos(2 * math.pi * weekday / 7.0),
    )


def token_features(event: SequenceEvent, current_time: datetime, *, is_current: bool) -> list[float]:
    if not math.isfinite(event.amount) or event.amount < 0:
        raise ValueError("amount must be finite and non-negative")
    if event.channel not in CHANNELS:
        raise ValueError(f"unsupported channel {event.channel!r}")
    age_seconds = (current_time - event.time).total_seconds()
    if age_seconds < 0 or (not is_current and age_seconds == 0):
        raise ValueError("history events must be strictly earlier than the current event")
    hs, hc, ws, wc = _clock_features(event.time)
    return [
        math.log1p(event.amount) / 10.0,
        hs,
        hc,
        ws,
        wc,
        1.0 if event.channel == "pos" else 0.0,
        1.0 if event.channel == "web" else 0.0,
        1.0 if event.channel == "unknown" else 0.0,
        math.log1p(age_seconds / 3600.0) / 10.0,
        1.0 if is_current else 0.0,
    ]


def encode_sequence(current: SequenceEvent, history: Sequence[SequenceEvent]) -> tuple[np.ndarray, np.ndarray]:
    """Returns (features [SEQUENCE_LENGTH, FEATURE_COUNT], valid mask [SEQUENCE_LENGTH]).

    Left-padded: the newest ``MAX_HISTORY`` history events fill the slots
    before the last one, oldest first; the current event is always last.
    """
    times = [event.time for event in history]
    if any(later < earlier for earlier, later in zip(times, times[1:])):
        raise ValueError("history must be ordered oldest first")
    kept = list(history)[-MAX_HISTORY:]
    features = np.zeros((SEQUENCE_LENGTH, FEATURE_COUNT), dtype=np.float64)
    mask = np.zeros(SEQUENCE_LENGTH, dtype=bool)
    offset = MAX_HISTORY - len(kept)
    for index, event in enumerate(kept):
        features[offset + index] = token_features(event, current.time, is_current=False)
        mask[offset + index] = True
    features[-1] = token_features(current, current.time, is_current=True)
    mask[-1] = True
    return features, mask


# ---------------------------------------------------------------------------
# Vectorised construction for training (same arithmetic as token_features)
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class AccountTable:
    """Transactions sorted by (account, time); arrays are aligned row by row."""

    account_codes: np.ndarray  # int64
    seconds: np.ndarray  # int64, naive clock time as POSIX-like seconds
    hour: np.ndarray  # float64 hour + minute/60
    weekday: np.ndarray  # int64 Monday = 0
    amount: np.ndarray  # float64
    channel_code: np.ndarray  # int64 index into CHANNELS
    history_start: np.ndarray  # int64 first row index of the strictly-earlier window
    history_end: np.ndarray  # int64 exclusive end (first row of the account at the same second)

    def __len__(self) -> int:
        return int(self.account_codes.size)


def build_account_table(
    account_codes: np.ndarray,
    seconds: np.ndarray,
    hour: np.ndarray,
    weekday: np.ndarray,
    amount: np.ndarray,
    channel_code: np.ndarray,
) -> AccountTable:
    """Inputs must already be sorted by (account, seconds). History windows exclude same-second events."""
    n = account_codes.size
    if n == 0:
        raise ValueError("empty table")
    if np.any(np.diff(account_codes) < 0):
        raise ValueError("rows must be sorted by account")
    same_account = np.r_[False, account_codes[1:] == account_codes[:-1]]
    if np.any(same_account & (np.r_[0, np.diff(seconds)] < 0)):
        raise ValueError("rows must be sorted by time within each account")
    account_start = np.zeros(n, dtype=np.int64)
    starts = np.flatnonzero(~same_account)
    account_start[starts] = starts
    account_start = np.maximum.accumulate(account_start)
    # First row index of each (account, second) tie group.
    new_group = ~same_account | np.r_[True, seconds[1:] != seconds[:-1]]
    tie_start = np.zeros(n, dtype=np.int64)
    group_starts = np.flatnonzero(new_group)
    tie_start[group_starts] = group_starts
    tie_start = np.maximum.accumulate(tie_start)
    history_end = tie_start
    history_start = np.maximum(account_start, history_end - MAX_HISTORY)
    return AccountTable(
        account_codes=account_codes.astype(np.int64),
        seconds=seconds.astype(np.int64),
        hour=hour.astype(np.float64),
        weekday=weekday.astype(np.int64),
        amount=amount.astype(np.float64),
        channel_code=channel_code.astype(np.int64),
        history_start=history_start.astype(np.int64),
        history_end=history_end.astype(np.int64),
    )


def gather_batch(table: AccountTable, rows: np.ndarray, *, with_history: bool = True) -> tuple[np.ndarray, np.ndarray]:
    """Features [B, SEQUENCE_LENGTH, FEATURE_COUNT] (float32) and valid mask [B, SEQUENCE_LENGTH] for ``rows``."""
    rows = np.asarray(rows, dtype=np.int64)
    batch = rows.size
    slots = np.arange(MAX_HISTORY, dtype=np.int64)
    lengths = (table.history_end[rows] - table.history_start[rows]) if with_history else np.zeros(batch, dtype=np.int64)
    # Slot s (0..MAX_HISTORY-1) holds row history_end - MAX_HISTORY + s when it falls inside the window.
    source = table.history_end[rows, None] - MAX_HISTORY + slots[None, :]
    valid_history = slots[None, :] >= (MAX_HISTORY - lengths)[:, None]
    source = np.where(valid_history, source, rows[:, None])
    index = np.concatenate([source, rows[:, None]], axis=1)
    mask = np.concatenate([valid_history, np.ones((batch, 1), dtype=bool)], axis=1)

    hour = table.hour[index]
    weekday = table.weekday[index].astype(np.float64)
    channel = table.channel_code[index]
    age_hours = (table.seconds[rows, None] - table.seconds[index]) / 3600.0
    features = np.stack(
        [
            np.log1p(table.amount[index]) / 10.0,
            np.sin(2 * np.pi * hour / 24.0),
            np.cos(2 * np.pi * hour / 24.0),
            np.sin(2 * np.pi * weekday / 7.0),
            np.cos(2 * np.pi * weekday / 7.0),
            (channel == 0).astype(np.float64),
            (channel == 1).astype(np.float64),
            (channel == 2).astype(np.float64),
            np.log1p(np.maximum(age_hours, 0.0)) / 10.0,
            np.zeros_like(hour),
        ],
        axis=-1,
    )
    features[:, -1, FEATURE_COUNT - 1] = 1.0
    features[~mask] = 0.0
    return features.astype(np.float32), mask


def history_aggregates(table: AccountTable, rows: np.ndarray) -> tuple[np.ndarray, tuple[str, ...]]:
    """Hand-crafted history features for the gradient-boosting baseline (same causal window as the Transformer)."""
    rows = np.asarray(rows, dtype=np.int64)
    features, mask = gather_batch(table, rows)
    history_mask = mask[:, :-1]
    count = history_mask.sum(axis=1).astype(np.float64)
    log_amount = np.log1p(table.amount[rows])
    hist_amount = features[:, :-1, 0].astype(np.float64) * 10.0
    with np.errstate(invalid="ignore", divide="ignore"):
        mean = np.where(count > 0, (hist_amount * history_mask).sum(axis=1) / np.maximum(count, 1), 0.0)
        variance = np.where(count > 0, (((hist_amount - mean[:, None]) ** 2) * history_mask).sum(axis=1) / np.maximum(count, 1), 0.0)
    std = np.sqrt(variance)
    zscore = np.where(std > 0, (log_amount - mean) / np.where(std > 0, std, 1.0), 0.0)
    age_hours = np.expm1(features[:, :-1, 8].astype(np.float64) * 10.0)
    recent_1h = ((age_hours <= 1.0) & history_mask).sum(axis=1)
    recent_24h = ((age_hours <= 24.0) & history_mask).sum(axis=1)
    recent_7d = ((age_hours <= 168.0) & history_mask).sum(axis=1)
    last_age = np.where(count > 0, np.where(history_mask, age_hours, np.inf).min(axis=1), -1.0)
    web_share = np.where(count > 0, (features[:, :-1, 6] * history_mask).sum(axis=1) / np.maximum(count, 1), 0.0)
    pos_share = np.where(count > 0, (features[:, :-1, 5] * history_mask).sum(axis=1) / np.maximum(count, 1), 0.0)
    current = features[:, -1, :9].astype(np.float64)
    names = tuple(FEATURE_NAMES[:9]) + (
        "history_count", "history_mean_log_amount", "history_std_log_amount", "amount_zscore_vs_history",
        "history_count_1h", "history_count_24h", "history_count_7d", "hours_since_previous",
        "history_web_share", "history_pos_share",
    )
    matrix = np.column_stack([
        current, count, mean, std, zscore, recent_1h, recent_24h, recent_7d, last_age, web_share, pos_share,
    ])
    return matrix.astype(np.float32), names
