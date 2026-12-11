"""Intake of the Sparkov-simulated credit-card dataset (Kaggle ``kartik2112/fraud-detection``).

Only the columns that the LayerNet account-sequence contract can honestly use
are read: event time, card number (as an opaque account key), category (only
for its ``_pos``/``_net`` channel suffix), amount and the label. Merchant,
cardholder personal fields, addresses and coordinates are never loaded.

Split (chronological, by file): ``fraudTrain.csv`` events before
``VALIDATION_START`` are training targets, the remaining ``fraudTrain.csv``
events are validation targets, and every ``fraudTest.csv`` event is a test
target. The intake refuses the data if ``fraudTest.csv`` starts before
``fraudTrain.csv`` ends. History for any target may use any strictly earlier
event of the same card, including events from earlier partitions; labels are
never part of history.
"""
from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from .account_sequence import CHANNELS, AccountTable, build_account_table, channel_from_sparkov_category

SPARKOV_DATASET_ID = "sparkov-kartik2112-fraud-detection"
TRAIN_FILE = "fraudTrain.csv"
TEST_FILE = "fraudTest.csv"
TIME_FORMAT = "%Y-%m-%d %H:%M:%S"
VALIDATION_START = pd.Timestamp("2020-04-01 00:00:00")
USED_COLUMNS = ("trans_date_trans_time", "cc_num", "category", "amt", "is_fraud", "trans_num")
SPLIT_CODES = {"train": 0, "validation": 1, "test": 2}


def sha256_file(path: Path, chunk: int = 1 << 20) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while block := handle.read(chunk):
            digest.update(block)
    return digest.hexdigest()


class SparkovIntakeError(ValueError):
    pass


def _read(path: Path) -> pd.DataFrame:
    header = pd.read_csv(path, nrows=0).columns
    missing = [column for column in USED_COLUMNS if column not in header]
    if missing:
        raise SparkovIntakeError(f"{path.name} is missing required columns: {missing}")
    frame = pd.read_csv(
        path,
        usecols=list(USED_COLUMNS),
        dtype={"cc_num": "string", "category": "string", "trans_num": "string", "amt": "float64", "is_fraud": "int8"},
    )
    try:
        frame["event_time"] = pd.to_datetime(frame["trans_date_trans_time"], format=TIME_FORMAT)
    except (ValueError, TypeError) as error:
        raise SparkovIntakeError(f"{path.name}: trans_date_trans_time is not in {TIME_FORMAT}") from error
    if frame[list(USED_COLUMNS)].isna().any().any():
        raise SparkovIntakeError(f"{path.name} contains missing values in used columns")
    if not frame["is_fraud"].isin([0, 1]).all():
        raise SparkovIntakeError(f"{path.name}: is_fraud must be 0/1")
    if not (np.isfinite(frame["amt"]) & (frame["amt"] >= 0)).all():
        raise SparkovIntakeError(f"{path.name}: amt must be finite and non-negative")
    return frame.drop(columns=["trans_date_trans_time"])


@dataclass(frozen=True)
class SparkovData:
    table: AccountTable
    labels: np.ndarray  # int8, aligned with table rows
    split: np.ndarray  # int8 SPLIT_CODES, aligned with table rows
    intake: dict[str, Any] = field(default_factory=dict)

    def rows(self, name: str) -> np.ndarray:
        return np.flatnonzero(self.split == SPLIT_CODES[name])


def load_sparkov(data_dir: Path) -> SparkovData:
    train_path, test_path = data_dir / TRAIN_FILE, data_dir / TEST_FILE
    for path in (train_path, test_path):
        if not path.is_file():
            raise SparkovIntakeError(f"Expected {path} (download it from Kaggle kartik2112/fraud-detection).")
    train = _read(train_path)
    test = _read(test_path)
    if train["event_time"].max() > test["event_time"].min():
        raise SparkovIntakeError("fraudTest.csv starts before fraudTrain.csv ends; the file split is not chronological.")
    train["split"] = np.where(train["event_time"] < VALIDATION_START, SPLIT_CODES["train"], SPLIT_CODES["validation"]).astype(np.int8)
    test["split"] = np.int8(SPLIT_CODES["test"])
    frame = pd.concat([train, test], ignore_index=True)
    duplicates = int(frame["trans_num"].duplicated().sum())
    if duplicates:
        raise SparkovIntakeError(f"{duplicates} duplicate trans_num values across files")

    frame["channel_code"] = frame["category"].map(lambda value: CHANNELS.index(channel_from_sparkov_category(str(value)))).astype(np.int64)
    frame["account_code"] = pd.factorize(frame["cc_num"], sort=True)[0].astype(np.int64)
    frame = frame.sort_values(["account_code", "event_time", "trans_num"], kind="mergesort").reset_index(drop=True)
    times = frame["event_time"]
    seconds = (times - pd.Timestamp("1970-01-01")) // pd.Timedelta(seconds=1)
    table = build_account_table(
        account_codes=frame["account_code"].to_numpy(),
        seconds=seconds.to_numpy(dtype=np.int64),
        hour=(times.dt.hour + times.dt.minute / 60.0).to_numpy(dtype=np.float64),
        weekday=times.dt.weekday.to_numpy(dtype=np.int64),
        amount=frame["amt"].to_numpy(dtype=np.float64),
        channel_code=frame["channel_code"].to_numpy(dtype=np.int64),
    )
    labels = frame["is_fraud"].to_numpy(dtype=np.int8)
    split = frame["split"].to_numpy(dtype=np.int8)

    def summary(mask: np.ndarray) -> dict[str, Any]:
        part = frame.loc[mask]
        return {
            "rows": int(mask.sum()),
            "fraud": int(part["is_fraud"].sum()),
            "prevalence": float(part["is_fraud"].mean()) if len(part) else None,
            "accounts": int(part["account_code"].nunique()),
            "first_event": str(part["event_time"].min()) if len(part) else None,
            "last_event": str(part["event_time"].max()) if len(part) else None,
        }

    history_lengths = table.history_end - table.history_start
    intake = {
        "dataset_id": SPARKOV_DATASET_ID,
        "files": {
            TRAIN_FILE: {"sha256": sha256_file(train_path), "bytes": train_path.stat().st_size, "rows": int(len(train))},
            TEST_FILE: {"sha256": sha256_file(test_path), "bytes": test_path.stat().st_size, "rows": int(len(test))},
        },
        "columns_used": list(USED_COLUMNS),
        "validation_start": str(VALIDATION_START),
        "splits": {name: summary(split == code) for name, code in SPLIT_CODES.items()},
        "accounts_total": int(frame["account_code"].nunique()),
        "channel_counts": {channel: int((frame["channel_code"] == index).sum()) for index, channel in enumerate(CHANNELS)},
        "fraud_by_channel": {channel: int(frame.loc[frame["channel_code"] == index, "is_fraud"].sum()) for index, channel in enumerate(CHANNELS)},
        "targets_with_same_second_events_excluded":int((table.history_end != np.arange(len(table))).sum()),
        "history_length_quantiles": {q: float(np.quantile(history_lengths, q)) for q in (0.05, 0.5, 0.95)},
        "targets_without_history": int((history_lengths == 0).sum()),
    }
    return SparkovData(table=table, labels=labels, split=split, intake=intake)
