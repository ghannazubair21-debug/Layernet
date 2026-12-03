/**
 * Initial ML research evidence, transcribed (not recomputed) from the main
 * LayerNet project's verified research records. No model was trained and no
 * experiment was run for this prototype. Values are exactly as recorded.
 *
 * Sources (paths in the main LayerNet repository, branch main):
 *   - ml/reports/research-findings-v1.md          (Track A and Track B metric tables)
 *   - ml/reports/paysim-transformer-seeds-v1.md   (3-seed Transformer replication)
 *   - ml/research/CLAIMS_EVIDENCE_MATRIX.md       (what may and may not be claimed)
 *
 * tests/unit/researchEvidence.test.ts cross-checks every value against those
 * files whenever the main project is present next to this folder.
 */
export type MetricRow = {
  model: string;
  averagePrecision: number;
  prAuc: number;
  rocAuc: number;
  precision: number;
  recall: number;
  f1: number;
  /** TP / TN / FP / FN at the recorded threshold. */
  confusion: [number, number, number, number];
};

export const ULB_TRACK = {
  title: "Track A — ULB / Worldline card transactions (classical ML baselines)",
  dataset:
    "Public ULB credit-card dataset: 283,726 transactions after exact-duplicate removal (473 fraud). Anonymised PCA features V1–V28 plus log-amount and cyclic time.",
  split: "Chronological 60/20/20 split by elapsed time. Test partition: 56,746 transactions, 74 fraud (≈0.13%).",
  thresholdNote: "XGBoost and Random Forest at threshold 0.5; Isolation Forest at its native threshold 0; the ensemble at a validation-F1 threshold.",
  source: "ml/reports/research-findings-v1.md (Track A, test rows); manifests ml/artifacts/{xgboost-v1,random-forest-v1,isolation-forest-v1,ensemble-v1}/manifest.json",
  test: [
    { model: "XGBoost", averagePrecision: 0.7725965689814533, prAuc: 0.7722870806297158, rocAuc: 0.9802946209196209, precision: 0.3391812865497076, recall: 0.7837837837837838, f1: 0.47346938775510206, confusion: [58, 56559, 113, 16] },
    { model: "Random Forest", averagePrecision: 0.8072680865582504, prAuc: 0.8070187152386684, rocAuc: 0.9779061732186732, precision: 0.9814814814814815, recall: 0.7162162162162162, f1: 0.8281250000000001, confusion: [53, 56671, 1, 21] },
    { model: "Isolation Forest (unsupervised)", averagePrecision: 0.03573313815796601, prAuc: 0.03479275685126939, rocAuc: 0.9431369893326415, precision: 0.026899480887210947, recall: 0.7702702702702703, f1: 0.05198358413132695, confusion: [57, 54610, 2062, 17] },
    { model: "Weighted ensemble", averagePrecision: 0.6109966561114698, prAuc: 0.6087938217094901, rocAuc: 0.9794835287362461, precision: 0.6231884057971014, recall: 0.581081081081081, f1: 0.6013986013986014, confusion: [43, 56646, 26, 31] },
  ] satisfies MetricRow[],
} as const;

export const PAYSIM_TRACK = {
  title: "Track B — PaySim synthetic recipient histories (offline Transformer experiment)",
  dataset:
    "PaySim synthetic mobile-money simulation (6,362,620 rows). Target: fraud on transactions to C-prefixed recipients, using up to 17 earlier hourly steps of the recipient's history.",
  split: "Chronological by hourly step. Test partition: steps 356–743, 817,649 targets, 4,250 fraud (≈0.52%).",
  source: "ml/reports/research-findings-v1.md (Track B, test rows); ml/artifacts/paysim-temporal-v1/manifest.json",
  test: [
    { model: "Current-only control (SGD logistic)", averagePrecision: 0.03860775928674746, prAuc: 0.033573001984945054, rocAuc: 0.8355716396475126, precision: 0.027524004012611063, recall: 0.7230588235294118, f1: 0.05302938791005885, confusion: [3073, 704824, 108575, 1177] },
    { model: "Temporal linear baseline (SGD logistic)", averagePrecision: 0.0803969248906291, prAuc: 0.07960732924771989, rocAuc: 0.867372727790131, precision: 0.133440961977398, recall: 0.564, f1: 0.2158195651195246, confusion: [2397, 797833, 15566, 1853] },
    { model: "Temporal Transformer (1 layer, 2 heads)", averagePrecision: 0.14578967124048028, prAuc: 0.14759999719607347, rocAuc: 0.8940755646801805, precision: 0.16123778501628663, recall: 0.5590588235294117, f1: 0.25028968713789107, confusion: [2376, 801039, 12360, 1874] },
  ] satisfies MetricRow[],
  seeds: {
    source: "ml/reports/paysim-transformer-seeds-v1.md (§1, §3, §4)",
    seedLabels: [42, 123, 2026],
    testApMean: "0.145838",
    testApSd: "0.000049",
    testRocAucMean: "0.894688",
    testRocAucSd: "0.000682",
    differenceVsHistorySgdMean: "+0.0665",
    differenceInterval: "[−0.0216, +0.1547]",
    liftOverPrevalence: "≈28× on test",
  },
} as const;

/** Status of each kind of intelligence in this build. */
export const INTELLIGENCE_STATUS = [
  {
    name: "Rules-based live scoring",
    status: "Live in this prototype",
    tone: "success",
    detail: "LayerNet rules baseline v1.1 scores every submitted transaction on the server and stores the assessment with it.",
  },
  {
    name: "Behavioural context",
    status: "Live, display only",
    tone: "info",
    detail: "Account history, velocity and change indicators are computed on the server and shown to the analyst. They do not change the score.",
  },
  {
    name: "Classical ML research (ULB)",
    status: "Offline research — not integrated",
    tone: "neutral",
    detail: "XGBoost, Random Forest, Isolation Forest and an ensemble trained and evaluated offline in Python. Not used to score transactions here.",
  },
  {
    name: "Temporal Transformer (PaySim)",
    status: "Offline research — not integrated",
    tone: "neutral",
    detail: "A small Transformer over recipient histories, evaluated offline on synthetic data. Application-compatible inference is planned for FYP-II.",
  },
] as const;

/** Wording limits from the claims–evidence matrix (C2, C8, C10, C12, P2). */
export const CLAIM_LIMITS = [
  "No trained model (Transformer or otherwise) is integrated into live transaction scoring.",
  "Random Forest's higher ULB Average Precision is a single-run observation on one split, not a general ranking.",
  "The Transformer scored higher than the history-enabled SGD model in all three seeds, but the difference is not established (the 95% interval includes zero).",
  "PaySim is synthetic: these results do not indicate real-world banking performance.",
  "Model scores are uncalibrated; they are not fraud probabilities.",
] as const;
