"""Simulated card transactions after the design published in the Fraud Detection Handbook.

Written from the description in Le Borgne et al., *Reproducible Machine Learning for Credit Card Fraud
Detection - Practical Handbook*, section 3.2 (Université Libre de Bruxelles). No code or data of the
book is used. ``PUBLISHED`` holds the totals printed there and is used only to check the simulation.
"""
from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from .account_sequence import CHANNELS, build_account_table
from .sparkov_data import SPLIT_CODES, SparkovData

DATASET_ID = "handbook-simulator-layernet-v1"
CUSTOMERS, TERMINALS, DAYS, RADIUS = 5_000, 10_000, 183, 5.0
START = pd.Timestamp("2018-04-01")
VALIDATION_DAY, TEST_DAY = 122, 153  # 1 August and 1 September 2018
PUBLISHED = {"transactions": 1_754_155, "fraud": 14_681, "scenario_1": 973, "scenario_2": 9_077, "scenario_3": 4_631}


def simulate(seed: int, customers: int = CUSTOMERS, terminals: int = TERMINALS, days: int = DAYS, radius: float = RADIUS) -> pd.DataFrame:
    """One row per transaction in time order: customer, terminal, day, second, amount, scenario (0 = legitimate)."""
    rng = np.random.default_rng(seed)
    home, sites = rng.uniform(0, 100, (customers, 2)), rng.uniform(0, 100, (terminals, 2))
    mean_amount, daily_rate = rng.uniform(5, 100, customers), rng.uniform(0, 4, customers)
    parts = []
    for customer in range(customers):
        near = np.flatnonzero(((sites - home[customer]) ** 2).sum(1) < radius**2)
        if not near.size:
            continue
        day = np.repeat(np.arange(days), rng.poisson(daily_rate[customer], days))
        second = rng.normal(43_200, 20_000, day.size).astype(np.int64)
        keep = (second > 0) & (second < 86_400)  # a time outside the day is not a transaction
        day, second = day[keep], second[keep]
        amount = rng.normal(mean_amount[customer], mean_amount[customer] / 2, day.size)
        amount = np.where(amount < 0, rng.uniform(0, 2 * mean_amount[customer], day.size), amount)
        parts.append((np.full(day.size, customer), rng.choice(near, day.size), day, day * 86_400 + second, np.round(amount, 2)))
    frame = pd.DataFrame(dict(zip(("customer", "terminal", "day", "second", "amount"), map(np.concatenate, zip(*parts)))))
    frame = frame.sort_values("second", kind="mergesort").reset_index(drop=True)

    day, amount = frame["day"].to_numpy(), frame["amount"].to_numpy(copy=True)
    scenario = np.where(amount > 220, 1, 0).astype(np.int8)
    at_terminal, of_customer = frame.groupby("terminal").indices, frame.groupby("customer").indices
    empty = np.empty(0, dtype=np.int64)
    for start in range(days):
        for terminal in rng.choice(terminals, min(2, terminals), replace=False):
            rows = at_terminal.get(terminal, empty)
            scenario[rows[(day[rows] >= start) & (day[rows] < start + 28)]] = 2
    for start in range(days):
        chosen = [of_customer.get(c, empty) for c in rng.choice(customers, min(3, customers), replace=False)]
        rows = np.concatenate(chosen)
        rows = rows[(day[rows] >= start) & (day[rows] < start + 14)]
        rows = rng.choice(rows, rows.size // 3, replace=False)
        amount[rows] = np.round(amount[rows] * 5, 2)
        scenario[rows] = 3
    frame["amount"], frame["scenario"] = amount, scenario
    return frame


def load_handbook(frame: pd.DataFrame) -> tuple[SparkovData, np.ndarray]:
    """The account-sequence table, labels and time split, and the scenario of each table row (evaluation only)."""
    if frame["second"].diff().min() < 0 or not (np.isfinite(frame["amount"]) & (frame["amount"] >= 0)).all():
        raise ValueError("Transactions must be in time order with finite, non-negative amounts.")
    frame = frame.sort_values(["customer", "second"], kind="mergesort").reset_index(drop=True)
    second, day, scenario = (frame[c].to_numpy() for c in ("second", "day", "scenario"))
    table = build_account_table(
        account_codes=frame["customer"].to_numpy(),
        seconds=second + (START - pd.Timestamp("1970-01-01")) // pd.Timedelta(seconds=1),
        hour=second % 86_400 // 60 / 60.0,
        weekday=(day + START.weekday()) % 7,
        amount=frame["amount"].to_numpy(dtype=np.float64),
        channel_code=np.full(len(frame), CHANNELS.index("unknown")),  # the simulator has no channel
    )
    labels = (scenario > 0).astype(np.int8)
    split = np.select([day < VALIDATION_DAY, day < TEST_DAY], [SPLIT_CODES["train"], SPLIT_CODES["validation"]], SPLIT_CODES["test"]).astype(np.int8)
    counts = lambda mask: {"rows": int(mask.sum()), "fraud": int(labels[mask].sum()), **{f"scenario_{k}": int((scenario[mask] == k).sum()) for k in (1, 2, 3)}}
    intake: dict[str, Any] = {
        "dataset_id": DATASET_ID, "accounts": int(frame["customer"].nunique()), "terminals": int(frame["terminal"].nunique()),
        "all": counts(np.ones(len(frame), dtype=bool)), "splits": {name: counts(split == code) for name, code in SPLIT_CODES.items()},
        "median_history": float(np.median(table.history_end - table.history_start)),
    }
    return SparkovData(table=table, labels=labels, split=split, intake=intake), scenario


def check_simulation(counts: dict[str, int]) -> dict[str, float]:
    """Ratio of each total to the published one; refuses a simulation that is clearly not the same design."""
    limits = {"transactions": 0.04, "fraud": 0.12, "scenario_1": 0.40, "scenario_2": 0.15, "scenario_3": 0.15}
    ratios = {name: counts["rows" if name == "transactions" else name] / total for name, total in PUBLISHED.items()}
    wrong = {name: ratio for name, ratio in ratios.items() if abs(ratio - 1) > limits[name]}
    if wrong:
        raise ValueError(f"The simulation does not match the published totals: {wrong}")
    return ratios
