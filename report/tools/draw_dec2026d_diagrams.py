"""Draws the 22 December 2026 versions of the report diagrams (CSV upload and review queue).

Checked against branch feat/csv-upload-review-queue: 19 API route files, 7 migrations,
12 tables, and the served bundle models/account-transformer (18,529 parameters).
Drawing helpers come from draw_dec2026b_diagrams.py; three figures are edited copies of
their _dec2026c sources. Output: report/diagrams/src/<name>_dec2026d.svg.
Render with: node report/tools/render_svgs_dec2026d.mjs
"""
import re
from pathlib import Path

import draw_dec2026b_diagrams as base
from draw_dec2026b_diagrams import LINE, STROKE, SVG, actor, ell

SRC = Path(__file__).resolve().parent.parent / "diagrams" / "src"


def save(svg, name):
    """Saves through the helper module, then renames its suffix to this version."""
    keep = SRC / f"{name}_dec2026b.svg"
    before = keep.read_bytes() if keep.exists() else None
    svg.save(name)
    (SRC / f"{name}_dec2026d.svg").write_bytes(keep.read_bytes())
    if before is None:
        keep.unlink()
    else:
        keep.write_bytes(before)


def edited(name, changes):
    text = (SRC / f"{name}_dec2026c.svg").read_text(encoding="utf-8")
    for old, new in changes:
        if text.count(old) != 1:
            raise ValueError(f"{name}: {old!r} found {text.count(old)} times")
        text = text.replace(old, new)
    (SRC / f"{name}_dec2026d.svg").write_text(text, encoding="utf-8")


def usecase():
    s = SVG(1260, 1260)
    s.container(270, 20, 790, 1220, "LayerNet web application", 20)
    names = ["UC-01 Analyze transaction", "UC-11 Upload transactions (CSV)", "UC-12 Work the review queue", "UC-02 View dashboard",
             "UC-03 Review history", "UC-04 View analytics", "UC-05 Run benchmark replay", "UC-06 Manage settings",
             "UC-07 Ask assistant", "UC-08 Check system health", "UC-09 Manage case", "UC-10 Import legacy records"]
    cx, rx, ry = 520, 210, 34
    ys = [110 + i * 90 for i in range(len(names))]
    for n, y in zip(names, ys):
        ell(s, cx, y, rx, ry, [n])
    ell(s, 925, 110, 120, 34, ["Validate input"])
    ell(s, 920, 290, 135, 46, ["Save record to", "workspace database"])
    s.arrow([(730, 110), (805, 110)], dashed=True, head="open")
    s.arrow([(716, 122), (850, 252)], dashed=True, head="open")
    s.arrow([(722, 190), (836, 133)], dashed=True, head="open")
    s.arrow([(726, 208), (796, 268)], dashed=True, head="open")
    s.text(905, 200, "all four dashed arrows: «include»", 14, italic=True)
    a = actor(s, 120, 500, ["Analyst"])
    for y in ys[:11]:
        s.add(f'<path d="M{a[0]+38},{a[1]} L{cx-rx},{y}" stroke="{LINE}" stroke-width="1.8"/>')
    ad = actor(s, 120, 1000, ["Admin"])
    s.arrow([(120, 978), (120, 690)], head="hollow")
    s.add(f'<path d="M{ad[0]+38},{ad[1]} L{cx-rx},{ys[11]}" stroke="{LINE}" stroke-width="1.8"/>')
    actor(s, 1150, 560, ["«system»", "Python ML"])
    s.add(f'<path d="M1112,610 L{cx+rx},{ys[6]}" stroke="{LINE}" stroke-width="1.8"/>')
    actor(s, 1150, 870, ["«system»", "Gemini API"])
    for i in (8, 10):
        s.add(f'<path d="M1112,920 L{cx+rx},{ys[i]}" stroke="{LINE}" stroke-width="1.8"/>')
    s.text(665, 1210, "Every use case needs sign-in; the member's role (viewer, analyst, lead, admin) decides which are allowed.", 14, italic=True)
    save(s, "fig3_1_usecase")


def layers():
    s = SVG(1400, 900)

    def band(y, h, title, boxes):
        s.container(20, y, 1360, h, title, 19)
        n, gap = len(boxes), 20
        w = (1360 - 40 - gap * (n - 1)) / n
        for i, ls in enumerate(boxes):
            s.box(40 + i * (w + gap), y + 48, w, h - 66, ls, 15)
    band(20, 170, "Presentation", [
        ["Pages: Sign-in, Dashboard, Analysis, Upload CSV,", "Review queue, History, Cases, Case detail,", "Analytics, Benchmark, Health, Settings, Invite"],
        ["Shared components: AppShell,", "TransactionTable, AssessmentDetails,", "WorkspaceSwitcher, case views, charts, AIChat"],
        ["Members panel, LegacyImportPanel,", "ThemeSettings, ScoreIndicator"]])
    band(225, 170, "Application logic (client)", [
        ["TransactionStore, csvUpload, reviewQueue", "(lib/records: server mode", "for every signed-in session)"],
        ["CSV reader (lib/csv)", "assessmentView (model or historical", "rules score, never mixed)"],
        ["transactionMetrics,", "benchmark client"]])
    band(430, 210, "Server and API (Node.js functions)", [
        ["proxy.ts", "Clerk session check", "on every page and API"],
        ["Records and cases API", "/api/transactions, /upload", "/api/review-queue", "/api/cases, /api/imports", "/api/workspace(s)"],
        ["Request guard:", "origin, role, rate limit;", "Zod validation"],
        ["Services: ingest,", "CSV upload (HMAC", "pseudonyms), cases,", "members, legacy import"],
        ["Model scoring (lib/ml):", "eligibility, Transformer,", "Shapley + occlusion"],
        ["/api/chat, case assist,", "/api/benchmark"]])
    band(675, 200, "Persistence and external services", [
        ["Neon Postgres", "repository.ts, cases.ts,", "members.ts; 12 tables,", "append-only audit"],
        ["Transformer bundle", "models/account-transformer", "(SHA-256 checked)"],
        ["Clerk", "identity provider"],
        ["Google Gemini API"],
        ["Python layernet_ml", "benchmark_replay", "(local installation)"]])
    for y1, y2 in [(190, 225), (395, 430), (640, 675)]:
        s.arrow([(700, y1), (700, y2)])
    save(s, "fig4_2_layers")


def upload():
    """From a file to an investigation: who does what, and what happens to each kind of row."""
    s = SVG(1500, 1010)
    lanes = [(20, 350, "Analyst (browser)"), (390, 690, "LayerNet server"), (1100, 380, "Postgres")]
    for x, w, title in lanes:
        s.container(x, 20, w, 970, title, 19)
    b = lambda x, y, w, h, ls: s.box(x, y, w, h, ls, 15, rx=12)
    b(45, 80, 300, 70, ["Choose a CSV file", "(at most 1 MB and 1,000 rows)"])
    s.arrow([(195, 150), (195, 185)])
    b(45, 185, 300, 90, ["Read and check every row;", "list bad rows by file line;", "sort oldest first"])
    s.arrow([(195, 275), (195, 310)])
    b(45, 310, 300, 70, ["Review the summary and", "confirm the upload"])
    s.arrow([(345, 345), (420, 345), (420, 125), (450, 125)])
    s.label(398, 300, ["25 rows", "per request"], 14)
    b(450, 80, 570, 90, ["Request guard: session, origin, role (transaction.create and", "assessment.create), write limit; each row validated again;", "account and device references pseudonymized"])
    s.arrow([(735, 170), (735, 205)])
    b(450, 205, 570, 70, ["Store the new rows; skip a transaction ID", "that is already saved"])
    s.arrow([(1020, 240), (1130, 240)])
    b(1130, 205, 320, 70, ["transaction_facts", "(provenance csv-upload)"])
    s.arrow([(735, 275), (735, 315)])
    base.diamond(s, 735, 380, 400, 130, ["Inside the model's input contract?", "(USD purchase, Web or POS,", "account given)"], 14)
    s.arrow([(735, 445), (735, 490)]); s.text(757, 473, "yes", 15, italic=True)
    b(570, 490, 330, 90, ["Transformer score, oldest first,", "with up to 32 earlier transactions;", "Shapley and occlusion explanation"])
    s.arrow([(900, 535), (1130, 535)])
    b(1130, 500, 320, 70, ["risk_assessments", "(score, decision, explanation)"])
    s.arrow([(535, 380), (480, 380), (480, 490)]); s.text(505, 370, "no", 15, italic=True)
    b(412, 490, 140, 90, ["No score;", "reasons", "returned"])
    s.arrow([(735, 580), (735, 625)])
    s.arrow([(480, 580), (480, 655), (570, 655)])
    b(570, 625, 330, 70, ["One audit event per batch;", "commit all of the batch or none"])
    s.arrow([(900, 660), (1130, 660)])
    b(1130, 625, 320, 70, ["audit_events", "(data.imported, counts only)"])
    s.arrow([(570, 680), (195, 680), (195, 625)], dashed=True)
    b(45, 535, 300, 90, ["See a result for every row:", "Clear, Review, Block, not scored,", "already saved or rejected"])
    s.arrow([(1450, 545), (1465, 545), (1465, 790), (1020, 790)], dashed=True)
    b(450, 750, 570, 80, ["Review queue: latest decision is Review or Block and the", "transaction is in no case; Block first, then highest score"])
    s.arrow([(450, 790), (345, 790)])
    b(45, 750, 300, 80, ["Open the most urgent item", "and read its main reason"])
    s.arrow([(195, 830), (195, 875)])
    b(45, 875, 300, 80, ["Open a case with it;", "it leaves the queue"])
    s.arrow([(345, 915), (1130, 915)])
    b(1130, 880, 320, 70, ["investigation_cases,", "case_transactions, case_events"])
    save(s, "fig4_x_upload_queue")


def model():
    """The served Transformer, from stored transactions to a decision (models/account-transformer)."""
    s = SVG(1400, 800)
    s.container(20, 20, 400, 760, "Input: one sequence", 19)
    s.box(50, 75, 340, 105, ["Up to 32 earlier transactions", "of the same account, strictly before", "the current one (padding is masked)"], 15)
    s.box(50, 200, 340, 60, ["Current transaction (last token)"], 15)
    s.box(50, 300, 340, 270, ["10 features per token", "log amount", "hour of day (sine, cosine)", "day of week (sine, cosine)", "channel: POS, Web, unknown", "age in hours (log-scaled)", "current-transaction flag"], 15, bold_first=True)
    s.arrow([(220, 260), (220, 300)])
    s.lines(220, 670, ["33 tokens × 10 features", "input contract", "layernet.account-sequence.v1"], 15)
    s.container(470, 20, 430, 760, "Transformer encoder (18,529 parameters)", 19)
    s.arrow([(390, 435), (440, 435), (440, 115), (500, 115)])
    s.box(500, 75, 370, 80, ["Linear 10 → 32", "+ learned position for each of 33 places"], 15)
    s.arrow([(685, 155), (685, 195)])
    s.add(f'<rect x="490" y="195" width="390" height="330" fill="none" stroke="{STROKE}" stroke-width="1.8" stroke-dasharray="8,6"/>')
    s.text(870, 218, "× 2 layers", 16, anchor="end", bold=True)
    s.box(515, 232, 340, 65, ["Self-attention, 4 heads", "(padding cannot be attended to)"], 15)
    s.arrow([(685, 297), (685, 317)])
    s.box(515, 317, 340, 42, ["Add input, layer normalization"], 15)
    s.arrow([(685, 359), (685, 379)])
    s.box(515, 379, 340, 55, ["Feed-forward 32 → 64 → 32, ReLU"], 15)
    s.arrow([(685, 434), (685, 454)])
    s.box(515, 454, 340, 42, ["Add input, layer normalization"], 15)
    s.arrow([(685, 525), (685, 570)])
    s.box(500, 570, 370, 60, ["Vector of the current transaction"], 15)
    s.arrow([(685, 630), (685, 665)])
    s.box(500, 665, 370, 60, ["Linear 32 → 1: logit"], 15)
    s.container(950, 20, 430, 760, "Output shown to the analyst", 19)
    s.arrow([(870, 695), (925, 695), (925, 115), (980, 115)])
    s.box(980, 75, 370, 80, ["Platt scaling, fitted on synthetic", "validation data: score from 0 to 1"], 15)
    s.arrow([(1165, 155), (1165, 200)])
    s.box(980, 200, 370, 110, ["Decision", "Block at 0.635 or more", "Review at 0.560 or more, otherwise Clear"], 15, bold_first=True)
    s.box(980, 385, 370, 125, ["Why this score", "exact Shapley values for amount, time of day,", "day of week, channel and account history", "(32 combinations)"], 14, bold_first=True)
    s.box(980, 535, 370, 90, ["Which earlier transactions mattered", "score change when one is removed", "(occlusion)"], 14, bold_first=True)
    s.arrow([(870, 680), (912, 680), (912, 447), (980, 447)], dashed=True)
    s.arrow([(912, 580), (980, 580)], dashed=True)
    s.lines(1165, 700, ["Not a fraud probability: trained and", "tested only on synthetic Sparkov data"], 15)
    save(s, "fig4_x_model")


def main():
    usecase()
    layers()
    upload()
    model()
    edited("fig4_12_component", [("API routes (17 files)", "API routes (19 files)"),
                                 ("records, cases, workspaces, members,", "records, upload, queue, cases,"),
                                 ("chat, assist, benchmark, model", "members, chat, benchmark, model"),
                                 ("cases, legacy import", "CSV upload, cases, legacy import")])
    edited("fig4_13_deployment", [("17 API route files", "19 API route files"), ("Postgres: 6 migrations,", "Postgres: 7 migrations,")])
    for name in ("fig4_12_component", "fig4_13_deployment", "fig3_1_usecase"):
        assert re.search(r'width="\d+" height="\d+"', (SRC / f"{name}_dec2026d.svg").read_text(encoding="utf-8"))


if __name__ == "__main__":
    main()
