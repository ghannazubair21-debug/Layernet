"""Draws the Transformer-release (12 December 2026) versions of the report diagrams as
hand-written SVG. Derived from draw_dec2026_diagrams.py (figures at f03a6f6); the
figures drawn here were checked against the code on main at c10a2e4 (11 December
2026), where the account-history Transformer is the only scoring engine.
Output: report/diagrams/src/<name>_dec2026b.svg. Render with render_svgs_dec2026b.mjs.
"""
import os
from xml.sax.saxutils import escape

OUT = os.path.join(os.path.dirname(__file__), "..", "diagrams", "src")
FILL, STROKE, INK, LINE, BG = "#fdf2f4", "#8a3b52", "#1f1f1f", "#333", "#f3f4f6"
FONT = "Arial, Helvetica, sans-serif"


def tw(s, size):
    return len(s) * size * 0.53


class SVG:
    def __init__(self, w, h):
        self.w, self.h, self.parts = w, h, []

    def add(self, s):
        self.parts.append(s)

    def text(self, x, y, s, size=17, anchor="middle", bold=False, italic=False, color=INK):
        st = (' font-weight="bold"' if bold else "") + (' font-style="italic"' if italic else "")
        self.add(f'<text x="{x:.1f}" y="{y:.1f}" text-anchor="{anchor}" font-size="{size}" fill="{color}"{st}>{escape(s)}</text>')

    def lines(self, cx, cy, ls, size=17, bold_first=False, anchor="middle"):
        lh = size * 1.3
        y0 = cy - lh * (len(ls) - 1) / 2 + size * 0.35
        for i, s in enumerate(ls):
            self.text(cx, y0 + i * lh, s, size, anchor=anchor, bold=bold_first and i == 0)

    def box(self, x, y, w, h, ls, size=17, bold_first=False, fill=FILL, stroke=STROKE, rx=0):
        self.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" stroke="{stroke}" stroke-width="2"/>')
        self.lines(x + w / 2, y + h / 2, ls, size, bold_first)

    def cyl(self, x, y, w, h, ls, size=17):
        e = 14
        self.add(f'<path d="M{x},{y+e} A{w/2},{e} 0 0 1 {x+w},{y+e} L{x+w},{y+h-e} A{w/2},{e} 0 0 1 {x},{y+h-e} Z" fill="{FILL}" stroke="{STROKE}" stroke-width="2"/>')
        self.add(f'<path d="M{x},{y+e} A{w/2},{e} 0 0 0 {x+w},{y+e}" fill="none" stroke="{STROKE}" stroke-width="2"/>')
        self.lines(x + w / 2, y + h / 2 + 6, ls, size)

    def container(self, x, y, w, h, title, size=19, stereo=None):
        self.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="#fafafa" stroke="#777" stroke-width="1.5"/>')
        if stereo:
            self.text(x + w / 2, y + 24, stereo, size - 2)
            self.text(x + w / 2, y + 46, title, size, bold=True)
        else:
            self.text(x + w / 2, y + 28, title, size, bold=True)

    def node3d(self, x, y, w, h, stereo, title, d=14, inner=False):
        f = "#fff" if inner else "#fafafa"
        self.add(f'<polygon points="{x},{y} {x+d},{y-d} {x+w+d},{y-d} {x+w},{y}" fill="#eee" stroke="#777" stroke-width="1.5"/>')
        self.add(f'<polygon points="{x+w},{y} {x+w+d},{y-d} {x+w+d},{y+h-d} {x+w},{y+h}" fill="#e2e2e2" stroke="#777" stroke-width="1.5"/>')
        self.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{f}" stroke="#777" stroke-width="1.5"/>')
        self.text(x + w / 2, y + 24, stereo, 17)
        self.text(x + w / 2, y + 46, title, 18, bold=True)

    def label(self, x, y, ls, size=15):
        wmax = max(tw(s, size) for s in ls) + 10
        h = len(ls) * size * 1.3 + 6
        self.add(f'<rect x="{x - wmax/2:.1f}" y="{y - h/2:.1f}" width="{wmax:.1f}" height="{h:.1f}" fill="{BG}"/>')
        self.lines(x, y, ls, size)

    def arrow(self, pts, lab=None, dashed=False, start=False, end=True, head="tri", lab_at=None, size=15, color=LINE):
        d = "M" + " L".join(f"{a:.1f},{b:.1f}" for a, b in pts)
        dash = ' stroke-dasharray="8,6"' if dashed else ""
        me = f' marker-end="url(#{head})"' if end else ""
        ms = f' marker-start="url(#{head}s)"' if start else ""
        self.add(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="1.8"{dash}{me}{ms}/>')
        if lab:
            if lab_at is None:
                (a, b), (c, e) = pts[len(pts) // 2 - 1], pts[len(pts) // 2]
                lab_at = ((a + c) / 2, (b + e) / 2)
            self.label(lab_at[0], lab_at[1], lab if isinstance(lab, list) else [lab], size)

    def save(self, name):
        defs = f"""<defs>
<marker id="tri" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="9" markerHeight="9" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="{LINE}"/></marker>
<marker id="tris" viewBox="0 0 10 10" refX="0" refY="5" markerWidth="9" markerHeight="9" orient="auto"><path d="M10,0 L0,5 L10,10 z" fill="{LINE}"/></marker>
<marker id="open" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="12" markerHeight="12" orient="auto"><path d="M0,0 L11,6 L0,12" fill="none" stroke="{LINE}" stroke-width="1.6"/></marker>
<marker id="hollow" viewBox="0 0 14 14" refX="13" refY="7" markerWidth="16" markerHeight="16" orient="auto"><path d="M0,0 L13,7 L0,14 z" fill="#fff" stroke="{LINE}" stroke-width="1.4"/></marker>
<marker id="diamond" viewBox="0 0 16 10" refX="0" refY="5" markerWidth="16" markerHeight="10" orient="auto"><path d="M0,5 L8,0 L16,5 L8,10 z" fill="#fff" stroke="{LINE}" stroke-width="1.4"/></marker>
</defs>"""
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{self.w}" height="{self.h}" viewBox="0 0 {self.w} {self.h}" font-family="{FONT}">\n'
               f'<rect width="{self.w}" height="{self.h}" fill="#fff"/>\n{defs}\n' + "\n".join(self.parts) + "\n</svg>\n")
        with open(os.path.join(OUT, name + "_dec2026b.svg"), "w", encoding="utf-8") as f:
            f.write(svg)


def actor(s, x, y, ls):
    c = STROKE
    s.add(f'<circle cx="{x}" cy="{y}" r="20" fill="{FILL}" stroke="{c}" stroke-width="2.5"/>')
    s.add(f'<path d="M{x},{y+20} L{x},{y+75} M{x-35},{y+38} L{x+35},{y+38} M{x},{y+75} L{x-26},{y+120} M{x},{y+75} L{x+26},{y+120}" stroke="{c}" stroke-width="2.5" fill="none"/>')
    for i, t in enumerate(ls):
        s.text(x, y + 148 + i * 22, t, 18)
    return (x, y + 50)


def ell(s, cx, cy, rx, ry, ls, size=17):
    s.add(f'<ellipse cx="{cx}" cy="{cy}" rx="{rx}" ry="{ry}" fill="{FILL}" stroke="{STROKE}" stroke-width="2"/>')
    s.lines(cx, cy, ls, size)


# ---------------------------------------------------------------- Figure 3.1
def usecase():
    s = SVG(1260, 1110)
    s.container(270, 20, 790, 1070, "LayerNet web application", 20)
    names = ["UC-01 Analyse transaction", "UC-02 View dashboard", "UC-03 Review history", "UC-04 View analytics",
             "UC-05 Run benchmark replay", "UC-06 Manage settings", "UC-07 Ask assistant", "UC-08 Check system health",
             "UC-09 Manage case", "UC-10 Import legacy records"]
    cx, rx, ry = 520, 210, 34
    ys = [110 + i * 90 for i in range(10)]
    for n, y in zip(names, ys):
        ell(s, cx, y, rx, ry, [n])
    ell(s, 905, 205, 120, 34, ["Validate input"])
    ell(s, 920, 370, 135, 46, ["Save record to", "workspace database"])
    s.arrow([(728, 104), (815, 186)], dashed=True, head="open")
    s.text(820, 135, "«include»", 15)
    s.arrow([(720, 126), (858, 330)], dashed=True, head="open")
    s.text(895, 288, "«include»", 15)
    a = actor(s, 120, 400, ["Analyst"])
    for y in ys[:9]:
        s.add(f'<path d="M{a[0]+38},{a[1]} L{cx-rx},{y}" stroke="{LINE}" stroke-width="1.8"/>')
    ad = actor(s, 120, 840, ["Admin"])
    s.arrow([(120, 818), (120, 590)], head="hollow")
    s.add(f'<path d="M{ad[0]+38},{ad[1]} L{cx-rx},{ys[9]}" stroke="{LINE}" stroke-width="1.8"/>')
    py = actor(s, 1150, 390, ["«system»", "Python ML"])
    s.add(f'<path d="M1112,440 L{cx+rx},{ys[4]}" stroke="{LINE}" stroke-width="1.8"/>')
    gm = actor(s, 1150, 690, ["«system»", "Gemini API"])
    s.add(f'<path d="M1112,740 L{cx+rx},{ys[6]}" stroke="{LINE}" stroke-width="1.8"/>')
    s.add(f'<path d="M1112,740 L{cx+rx},{ys[8]}" stroke="{LINE}" stroke-width="1.8"/>')
    s.text(665, 1050, "Every use case needs sign-in; the member's role (viewer, analyst, lead, admin) decides which are allowed.", 14, italic=True)
    s.save("fig3_1_usecase")


# ---------------------------------------------------------------- Figure 4.1
def context():
    s = SVG(1500, 700)
    s.box(40, 130, 250, 90, ["Analyst", "(web browser)"])
    s.box(40, 430, 250, 90, ["ULB-format CSV file", "(user supplied)"])
    s.box(560, 290, 330, 110, ["LayerNet", "Next.js web application", "(Vercel)"])
    s.box(1150, 20, 320, 90, ["Clerk", "sign-in and sessions"])
    s.cyl(1150, 150, 320, 120, ["Neon Postgres", "records, cases, audit events"])
    s.box(1150, 310, 320, 90, ["Google Gemini API", "gemini-2.5-flash"])
    s.box(1150, 450, 320, 90, ["Local Python runtime", "layernet_ml + saved artifacts"])
    s.cyl(560, 560, 330, 110, ["Browser localStorage", "layernet-settings (theme)"])
    s.arrow([(290, 165), (560, 310)], ["transaction details,", "filters, cases"], lab_at=(420, 205))
    s.arrow([(560, 360), (290, 200)], ["score, factors, charts,", "records, cases"], lab_at=(430, 310))
    s.arrow([(290, 475), (560, 385)], "upload", lab_at=(420, 440))
    s.arrow([(890, 300), (1150, 65)], ["session check", "(HTTPS)"], start=True, lab_at=(1010, 165))
    s.arrow([(890, 325), (1150, 215)], ["SQL over HTTPS", "(restricted login)"], start=True, lab_at=(1030, 268))
    s.arrow([(890, 345), (1150, 355)], ["chat / selected", "transactions; streamed text"], start=True, lab_at=(1020, 350))
    s.arrow([(890, 380), (1150, 495)], ["CSV on stdin; JSON scores", "(local installation only)"], start=True, lab_at=(1015, 455))
    s.arrow([(725, 400), (725, 560)], "theme only", start=True, lab_at=(725, 480))
    s.save("fig4_1_context")


# ---------------------------------------------------------------- Figure 4.2
def layers():
    s = SVG(1400, 900)
    def band(y, h, title, boxes):
        s.container(20, y, 1360, h, title, 19)
        n = len(boxes); gap = 20; w = (1360 - 40 - gap * (n - 1)) / n
        for i, ls in enumerate(boxes):
            s.box(40 + i * (w + gap), y + 48, w, h - 66, ls, 15)
    band(20, 170, "Presentation", [
        ["Pages: Sign-in, Dashboard, Analysis,", "History, Cases, Case detail, Analytics,", "Benchmark, Health, Settings"],
        ["Shared components: AppShell,", "TransactionTable, WorkspaceSwitcher,", "case views, charts, AIChat"],
        ["LegacyImportPanel,", "ThemeSettings, ScoreIndicator"]])
    band(225, 170, "Application logic (client)", [
        ["TransactionStore", "(lib/records: server mode", "for every signed-in session)"],
        ["assessmentView", "(model score or historical", "rules score, never mixed)"],
        ["transactionMetrics,", "benchmark client"]])
    band(430, 210, "Server and API (Node.js functions)", [
        ["proxy.ts", "Clerk session check", "on every page and API"],
        ["Records and cases API", "/api/transactions", "/api/cases, /api/imports", "/api/workspace(s)"],
        ["Request guard:", "origin, role, rate limit;", "Zod validation"],
        ["Services: ingest", "(HMAC pseudonyms),", "cases, legacy import"],
        ["Model scoring (lib/ml):", "eligibility, Transformer,", "Shapley + occlusion"],
        ["/api/chat, case assist,", "/api/benchmark"]])
    band(675, 200, "Persistence and external services", [
        ["Neon Postgres", "repository.ts, cases.ts;", "11 tables, append-only audit"],
        ["Transformer bundle", "models/account-transformer", "(SHA-256 checked)"],
        ["Clerk", "identity provider"],
        ["Google Gemini API"],
        ["Python layernet_ml", "benchmark_replay", "(local installation)"]])
    for y1, y2 in [(190, 225), (395, 430), (640, 675)]:
        s.arrow([(700, y1), (700, y2)])
    s.save("fig4_2_layers")


# ---------------------------------------------------------------- Figure 4.8
def cls(s, x, y, w, name, attrs, stereo=None, size=15):
    lh = size * 1.35
    hh = 34 + (20 if stereo else 0)
    h = hh + max(1, len(attrs)) * lh + 12
    s.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h:.0f}" fill="{FILL}" stroke="{STROKE}" stroke-width="2"/>')
    if stereo:
        s.text(x + w / 2, y + 20, stereo, size - 1)
    s.text(x + w / 2, y + hh - 10, name, size + 1, bold=True)
    s.add(f'<line x1="{x}" y1="{y+hh}" x2="{x+w}" y2="{y+hh}" stroke="{STROKE}" stroke-width="1.5"/>')
    for i, a in enumerate(attrs):
        s.text(x + 10, y + hh + 6 + (i + 0.8) * lh, a, size, anchor="start")
    return (x, y, w, h)


def classdiagram():
    s = SVG(1560, 1000)
    s.text(380, 30, "Client (browser)", 18, bold=True)
    s.text(1170, 30, "Server (Node.js functions)", 18, bold=True)
    s.add('<line x1="770" y1="15" x2="770" y2="985" stroke="#999" stroke-width="1.5" stroke-dasharray="6,6"/>')
    tr = cls(s, 20, 50, 300, "TransactionRecord", ["+transactionId: string", "+timestamp: string", "+amount: number", "+type: string", "+channel?, location?", "+accountId?, deviceId?"])
    tx = cls(s, 20, 330, 300, "Transaction", ["+assessment: AssessmentView?", "+risk: RiskLevel?", "+status (incl. Unscored)"])
    st = cls(s, 400, 50, 340, "TransactionStore", ["+mode: server | local", "+list() Transaction[]", "+analyzeAndSave(record)"], stereo="«interface»")
    ss = cls(s, 580, 280, 160, "serverStore", ["recordTransaction()", "fetchServer..."])
    ls_ = cls(s, 400, 280, 160, "localStore", ["dev test", "bypass only"])
    ar = cls(s, 20, 520, 300, "RecordedAnalysis", ["+transactionId: string", "+assessment: AssessmentView?", "+unavailable: reasons?"])
    fe = cls(s, 20, 760, 340, "ModelExplanation", ["+contributions: Shapley per", "  input group (log-odds)", "+history: occlusion per", "  earlier transaction"])
    fa = cls(s, 400, 520, 340, "AssessmentView", ["+assessorKind: model | rules", "+score, scoreScale, threshold", "+decision, limitations", "+explanation?"])
    # server side
    api = cls(s, 800, 50, 330, "records API route", ["+POST /api/transactions", "+GET /api/transactions", "beginRecordsRequest()"], stereo="«module»")
    ing = cls(s, 800, 290, 330, "ingest", ["+ingestManualTransaction()", "+pseudonymize(kind, raw, key)", "TransactionInputSchema (Zod)"], stereo="«module»")
    an = cls(s, 800, 540, 330, "modelAssessment", ["+assessWithModel(db, fact)", "+buildModelAssessment()"], stereo="«module»")
    mr = cls(s, 1200, 50, 340, "modelRegistry, explain", ["+loadActiveModel(): SHA-256", "+scoreAndExplain(): Transformer,", "  Platt scaling, Shapley, occlusion"], stereo="«module»")
    rp = cls(s, 1200, 290, 340, "repository", ["+insertTransactionFact()", "+appendRiskAssessment()", "+listPriorFactsForAccount()", "+listRecentTransactions()"], stereo="«module»")
    tf = cls(s, 1200, 560, 340, "TransactionFact", ["+id, workspaceId", "+sourceTransactionId", "+eventTime, amount, currency", "+accountRef?, deviceRef? (HMAC)"])
    ra = cls(s, 1200, 800, 340, "RiskAssessment", ["+assessor: Transformer v1", "  (older rows: rules 1.1)", "+score 0–1, threshold, decision", "+factors, explanation"])
    ac = cls(s, 800, 760, 330, "WorkspaceAccess", ["+workspace, user", "+role: viewer | analyst |", "  lead | admin"])
    # relations
    s.arrow([(170, 330), (170, tr[1] + tr[3])], head="hollow")                                   # Transaction extends TransactionRecord
    s.arrow([(480, 280), (520, st[1] + st[3])], dashed=True, head="hollow")                      # realizes
    s.arrow([(660, 280), (620, st[1] + st[3])], dashed=True, head="hollow")
    s.arrow([(400, 110), (320, 110)], dashed=True, head="open", lab="uses", lab_at=(360, 95))
    s.arrow([(740, 300), (800, 140)], dashed=True, head="open", lab="HTTPS", lab_at=(760, 230))
    s.arrow([(965, api[1] + api[3]), (965, 290)], dashed=True, head="open", lab="calls ingest", lab_at=(1040, 262))
    s.arrow([(1130, 345), (1200, 345)], dashed=True, head="open")
    s.arrow([(965, 417), (965, 540)], dashed=True, head="open", lab="uses", lab_at=(1005, 480))
    s.arrow([(1130, 560), (1150, 560), (1150, 113), (1200, 113)], dashed=True, head="open", lab="uses", lab_at=(1150, 230))
    s.arrow([(1130, 625), (1260, 437)], dashed=True, head="open", lab="reads", lab_at=(1215, 520))
    s.arrow([(1370, rp[1] + rp[3]), (1370, 560)], dashed=True, head="open", lab="stores", lab_at=(1410, 540))
    s.arrow([(1370, tf[1] + tf[3]), (1370, 800)], lab="1 — *", end=False, lab_at=(1410, 780))
    s.text(965, 760 + 125, "checked by the request guard of every API route", 13, italic=True)
    s.arrow([(170, ar[1]), (170, tx[1] + tx[3])], dashed=True, head="open", lab="sets assessment of", lab_at=(240, 495))
    s.add(f'<path d="M320,600 L400,600" stroke="{LINE}" stroke-width="1.8" marker-start="url(#diamond)"/>')
    s.add(f'<path d="M520,{fa[1]+fa[3]} L300,{fe[1]}" stroke="{LINE}" stroke-width="1.8" marker-start="url(#diamond)"/>')
    s.save("fig4_8_class")


# ---------------------------------------------------------------- Figure 4.10
def sequence():
    parts = ["Analyst", "AnalysisPage", "TransactionStore", "records API route", "request guard", "ingest + model", "Neon Postgres"]
    X = [80 + i * 228 for i in range(len(parts))]
    s = SVG(X[-1] + 260, 100)
    for i, (p, x) in enumerate(zip(parts, X)):
        if i == 0:
            actor(s, x, 30, [])
            s.text(x, 178, p, 17)
        else:
            s.box(x - 100, 100, 200, 56, [p], 18)
    mark = len(s.parts)
    y = [230]
    n = [0]

    def msg(a, b, t, ret=False, step=46):
        n[0] += 1
        xa, xb = X[a], X[b]
        lab = f"{n[0]}. {t}"
        if a == b:
            s.add(f'<path d="M{xa},{y[0]} L{xa+45},{y[0]} L{xa+45},{y[0]+22} L{xa+4},{y[0]+22}" fill="none" stroke="{LINE}" stroke-width="1.8" marker-end="url(#tri)"/>')
            w = tw(lab, 17) + 8
            s.add(f'<rect x="{xa+50}" y="{y[0]-8}" width="{w:.0f}" height="22" fill="#fff"/>')
            s.text(xa + 54, y[0] + 8, lab, 17, anchor="start")
            y[0] += step + 10
            return
        s.arrow([(xa, y[0]), (xb, y[0])], dashed=ret, head="open" if ret else "tri")
        w = tw(lab, 17) + 10
        s.add(f'<rect x="{(xa+xb)/2 - w/2:.0f}" y="{y[0]-25}" width="{w:.0f}" height="20" fill="#fff"/>')
        s.text((xa + xb) / 2, y[0] - 9, lab, 17)
        y[0] += step

    def frame(x1, x2, y1, y2, title, guards):
        s.add(f'<rect x="{x1}" y="{y1}" width="{x2-x1}" height="{y2-y1}" fill="none" stroke="#666" stroke-width="1.4"/>')
        s.add(f'<path d="M{x1},{y1} L{x1+52},{y1} L{x1+52},{y1+16} L{x1+44},{y1+24} L{x1},{y1+24} Z" fill="#eee" stroke="#666" stroke-width="1.2"/>')
        s.text(x1 + 24, y1 + 17, title, 14, bold=True)
        for gy, g in guards:
            if gy != y1:
                s.add(f'<line x1="{x1}" y1="{gy}" x2="{x2}" y2="{gy}" stroke="#666" stroke-width="1.2" stroke-dasharray="7,5"/>')
            s.text(x1 + 60 if gy == y1 else x1 + 8, gy + 17, g, 14, anchor="start", italic=True)

    msg(0, 1, "submit form")
    msg(1, 1, "validate fields")
    f1 = y[0] - 8
    y[0] += 34
    msg(1, 0, "field errors, aria-invalid", ret=True)
    g1 = y[0] - 14
    y[0] += 34
    msg(1, 2, "analyzeAndSave(record)")
    msg(2, 3, "POST /api/transactions (JSON)")
    msg(3, 4, "check origin, Clerk session, role, rate limit")
    f2 = y[0] - 8
    y[0] += 34
    msg(4, 3, "401 / 403 / 429", ret=True)
    g2 = y[0] - 14
    y[0] += 34
    msg(4, 3, "access (workspace, user, role)", ret=True)
    msg(3, 5, "ingestManualTransaction(body)")
    msg(5, 5, "Zod schema; HMAC pseudonyms")
    msg(5, 5, "loadActiveModel(): SHA-256 check")
    msg(5, 6, "BEGIN; insert fact")
    f3 = y[0] - 8
    y[0] += 34
    msg(6, 5, "unique (workspace, source id) violated", ret=True)
    msg(3, 2, "409 duplicate", ret=True)
    g3 = y[0] - 14
    y[0] += 34
    msg(5, 6, "listPriorFactsForAccount()")
    msg(6, 5, "earlier facts (up to 32 used)", ret=True)
    msg(5, 5, "Transformer; Shapley, occlusion")
    msg(5, 6, "append assessment; COMMIT")
    msg(6, 5, "fact, assessment", ret=True)
    msg(5, 3, "fact + assessment, or reasons", ret=True)
    msg(3, 2, "201 { fact, assessment, model }", ret=True)
    end3 = y[0] - 20
    msg(2, 1, "RecordedAnalysis, notices", ret=True)
    msg(1, 0, "score, decision, explanation", ret=True)
    end1 = y[0] - 10
    frame(X[0] - 50, X[6] + 150, f1, end1, "alt", [(f1, "[invalid]"), (g1, "[valid]")])
    frame(X[2] - 20, X[6] + 140, f2, end3, "alt", [(f2, "[refused]"), (g2, "[allowed]")])
    frame(X[2] - 10, X[6] + 130, f3, g3, "alt", [(f3, "[duplicate id]")])
    s.h = int(y[0] + 30)
    lines = [f'<line x1="{x}" y1="190" x2="{x}" y2="{s.h-15}" stroke="#999" stroke-width="1.5" stroke-dasharray="6,5"/>' for x in X]
    s.parts[mark:mark] = lines
    s.save("fig4_10_seq_analyse")


# ---------------------------------------------------------------- Figure 4.12
def component():
    s = SVG(1500, 890)
    s.container(20, 20, 900, 620, "Next.js application (Vercel)", 19)
    comp = lambda x, y, w, h, ls: s.box(x, y, w, h, ["«component»"] + ls, 15)
    comp(50, 70, 250, 90, ["UI pages (app/*)"])
    comp(340, 70, 250, 90, ["Shared UI (components/*)"])
    comp(630, 70, 260, 90, ["proxy.ts", "(Clerk middleware)"])
    comp(50, 220, 250, 110, ["Client records layer", "(lib/records)"])
    comp(340, 220, 250, 110, ["Domain logic (lib/*)", "model (lib/ml), metrics"])
    comp(630, 220, 260, 110, ["API routes (12 files)", "records, cases, workspaces, imports,", "chat, assist, benchmark, model"])
    comp(340, 400, 250, 110, ["Server auth and limits", "(lib/server/auth, limits)"])
    comp(630, 400, 260, 110, ["Server services", "ingest + model scoring,", "cases, legacy import"])
    comp(630, 545, 260, 80, ["Database access", "(lib/server/db)"])
    s.container(20, 680, 900, 190, "Python: layernet_ml", 19)
    comp(50, 730, 380, 90, ["benchmark_replay"])
    comp(500, 730, 390, 90, ["training + evaluation (offline)"])
    s.cyl(1060, 700, 320, 120, ["«artifact»", "ml/artifacts/*"], 16)
    s.box(1060, 60, 320, 90, ["«external»", "Clerk"], 16)
    s.box(1060, 215, 320, 90, ["«external»", "Gemini API"], 16)
    s.cyl(1060, 520, 320, 130, ["«external»", "Neon Postgres"], 16)
    s.cyl(1060, 340, 320, 130, ["«artifact»", "models/account-transformer", "(Transformer bundle)"], 16)
    s.arrow([(175, 160), (175, 220)])
    s.arrow([(300, 115), (340, 115)])
    s.arrow([(300, 275), (340, 275)])
    s.arrow([(175, 330), (175, 360), (610, 360), (610, 300), (630, 300)], "fetch (JSON)", lab_at=(400, 360))
    s.arrow([(890, 115), (1060, 105)], "session")
    s.arrow([(760, 160), (760, 220)])
    s.arrow([(720, 330), (560, 400)], "guard", lab_at=(660, 380))
    s.arrow([(820, 330), (820, 400)])
    s.arrow([(760, 510), (760, 545)])
    s.arrow([(890, 595), (1060, 595)], "SQL", lab_at=(1000, 595))
    s.arrow([(890, 255), (1060, 260)], "AI SDK", lab_at=(985, 257))
    s.arrow([(890, 305), (940, 305), (940, 660), (240, 660), (240, 730)], "spawn (local only)", lab_at=(560, 660))
    s.arrow([(240, 820), (240, 850), (1220, 850), (1220, 820)], "reads", lab_at=(700, 850))
    s.arrow([(890, 760), (1060, 740)], "writes", lab_at=(975, 735))
    s.arrow([(890, 425), (1060, 395)], "loads (hash check)", lab_at=(975, 392))
    s.arrow([(890, 800), (1010, 800), (1010, 450), (1060, 450)], "exports", lab_at=(1010, 690))
    s.save("fig4_12_component")


# ---------------------------------------------------------------- Figure 4.13
def deployment():
    s = SVG(1400, 1000)
    s.node3d(30, 50, 380, 300, "«device»", "Analyst's computer")
    s.node3d(55, 120, 320, 210, "«execution environment»", "Web browser", inner=True)
    s.box(80, 190, 270, 60, ["«artifact»", "LayerNet client bundle"], 17)
    s.box(80, 260, 270, 60, ["«artifact»", "localStorage: theme only"], 17)
    s.node3d(520, 50, 400, 440, "«cloud»", "Vercel")
    s.node3d(545, 120, 345, 350, "«execution environment»", "Node.js functions (Fluid)", inner=True)
    s.box(570, 190, 300, 60, ["«artifact»", "Next.js app + proxy.ts"], 17)
    s.box(570, 260, 300, 60, ["«artifact»", "12 API route files"], 17)
    s.box(570, 330, 300, 60, ["«artifact»", "Transformer bundle (SHA-256)"], 17)
    s.box(570, 400, 300, 60, ["«artifact»", "static client bundle"], 17)
    s.node3d(1020, 50, 340, 150, "«external service»", "Clerk")
    s.text(1190, 130, "sign-in and sessions", 15)
    s.node3d(1020, 250, 340, 190, "«cloud»", "Neon")
    s.box(1045, 320, 290, 90, ["«database»", "Postgres: 5 migrations,", "11 tables"], 17)
    s.node3d(1020, 490, 340, 130, "«external service»", "Google Gemini API")
    s.node3d(30, 550, 780, 410, "«device»", "Local PC (development and benchmark)")
    s.node3d(55, 620, 330, 300, "«execution environment»", "Node.js 24", inner=True)
    s.box(80, 690, 280, 60, ["«artifact»", "next dev server"], 17)
    s.box(80, 760, 280, 60, ["«artifact»", "/api/benchmark route"], 17)
    s.node3d(440, 620, 330, 300, "«execution environment»", "Python 3.12 venv", inner=True)
    s.box(465, 690, 280, 60, ["«artifact»", "layernet_ml package"], 17)
    s.box(465, 760, 280, 60, ["«artifact»", "ml/artifacts (SHA-256)"], 17)
    s.add(f'<path d="M410,200 L520,200" stroke="{LINE}" stroke-width="2"/>'); s.label(465, 185, ["HTTPS"])
    s.add(f'<path d="M920,120 L1020,120" stroke="{LINE}" stroke-width="2"/>'); s.label(970, 105, ["HTTPS"])
    s.add(f'<path d="M920,340 L1020,340" stroke="{LINE}" stroke-width="2"/>'); s.label(970, 325, ["HTTPS (SQL)"])
    s.add(f'<path d="M920,420 L1020,550" stroke="{LINE}" stroke-width="2"/>'); s.label(975, 490, ["HTTPS"])
    s.add(f'<path d="M360,790 L465,790" stroke="{LINE}" stroke-width="2"/>'); s.label(412, 775, ["stdin/stdout"])
    s.add(f'<path d="M810,740 L1020,600" stroke="{LINE}" stroke-width="2" stroke-dasharray="7,5"/>'); s.label(915, 670, ["HTTPS (dev)"])
    s.text(700, 988, "The deployed app scores with the Transformer bundle in Node.js; the Python replay runs on the local installation only.", 14, italic=True)
    s.save("fig4_13_deployment")


# ---------------------------------------------------------------- Figure 4.14
def table(s, x, y, name, cols, w=330):
    lh = 25
    h = 36 + len(cols) * lh + 8
    s.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="#fff" stroke="{STROKE}" stroke-width="2"/>')
    s.add(f'<rect x="{x}" y="{y}" width="{w}" height="36" fill="{FILL}" stroke="{STROKE}" stroke-width="2"/>')
    s.text(x + w / 2, y + 24, name, 17, bold=True)
    for i, (c, k) in enumerate(cols):
        yy = y + 36 + (i + 0.8) * lh
        s.text(x + 12, yy, c, 15, anchor="start")
        if k:
            s.text(x + w - 12, yy, k, 13, anchor="end", bold=True, color=STROKE)
    return (x, y, w, h)


def erd():
    s = SVG(1520, 1060)
    us = table(s, 30, 30, "users", [("id", "PK"), ("issuer, subject", "UQ"), ("display_name", ""), ("disabled_at", "")])
    me = table(s, 410, 30, "memberships", [("workspace_id", "PK, FK"), ("user_id", "PK, FK"), ("role", ""), ("granted_by", "FK")])
    ws = table(s, 790, 30, "workspaces", [("id", "PK"), ("name", ""), ("created_at", "")])
    au = table(s, 1170, 30, "audit_events", [("id", "PK"), ("workspace_id", "FK"), ("actor_user_id", "FK"), ("action, target_type, target_id", ""), ("details", "")])
    ic = table(s, 30, 400, "investigation_cases", [("id", "PK"), ("workspace_id", "FK"), ("title, status", ""), ("assignee_user_id", "FK"), ("opened_by", "FK"), ("disposition", "")])
    ct = table(s, 410, 470, "case_transactions", [("case_id", "PK, FK"), ("transaction_id", "PK, FK"), ("workspace_id", "FK"), ("link_seq", "")])
    tf = table(s, 790, 330, "transaction_facts", [("id", "PK"), ("workspace_id", "FK"), ("source_transaction_id", "UQ"), ("event_time, amount, currency", ""), ("type, channel, location", ""), ("account_ref, device_ref", "HMAC"), ("provenance", "")])
    ce = table(s, 30, 790, "case_events", [("id", "PK"), ("workspace_id, case_id", "FK"), ("seq, type, payload", ""), ("actor_user_id", "FK")])
    ra = table(s, 790, 750, "risk_assessments", [("id", "PK"), ("workspace_id, transaction_id", "FK"), ("assessor, mode", ""), ("score, threshold, decision", ""), ("factors, limitations", ""), ("explanation (model)", "")])
    rl = table(s, 1170, 470, "rate_limit_counters", [("bucket", "PK"), ("window_start", "PK"), ("hits, expires_at", "")])
    rs = table(s, 1170, 650, "resource_leases", [("id", "PK"), ("resource, holder", ""), ("expires_at", "")])
    s.text(1335, 815, "Server limits: not linked", 14, italic=True)
    s.text(1335, 835, "to other tables", 14, italic=True)

    def rel(p1, p2, a="1", b="*", lab=None, side=1):
        s.add(f'<path d="M{p1[0]},{p1[1]} L{p2[0]},{p2[1]}" stroke="{LINE}" stroke-width="1.8"/>')
        dx, dy = p2[0] - p1[0], p2[1] - p1[1]
        L = (dx * dx + dy * dy) ** 0.5
        ux, uy = dx / L, dy / L
        s.text(p1[0] + ux * 22 - side * uy * 12, p1[1] + uy * 22 + side * ux * 12 + 5, a, 16, bold=True)
        s.text(p2[0] - ux * 22 - side * uy * 12, p2[1] - uy * 22 + side * ux * 12 + 5, b, 16, bold=True)
        if lab:
            s.label((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2, [lab], 13)

    rel((360, 80), (410, 80))                          # users - memberships
    rel((790, 80), (740, 80))                          # workspaces - memberships
    rel((1120, 80), (1170, 80))                        # workspaces - audit
    rel((955, ws[1] + ws[3]), (955, 330))              # workspaces - facts
    rel((850, ws[1] + ws[3]), (250, 400), lab="workspace_id", side=-1)  # workspaces - cases
    rel((150, us[1] + us[3]), (150, 400), "1", "*", "assignee / opened_by")
    rel((360, 480), (410, 520))                        # cases - case_transactions
    rel((790, 440), (740, 520), side=-1)                        # facts - case_transactions
    rel((150, ic[1] + ic[3]), (150, 790))              # cases - events
    rel((955, tf[1] + tf[3]), (955, 750))              # facts - assessments
    s.text(760, 1030, "Composite keys (workspace_id, id) keep linked rows in one workspace. Triggers block updates to facts, assessments, case events and audit events; deletes go only through the audited path.", 13, italic=True)
    s.save("fig4_14_erd")


# ---------------------------------------------------------------- Figure 4.3
def research():
    s = SVG(1560, 800)
    tracks = [
        ("Track A: ULB (offline)", [
            ["creditcard.csv", "284,807 rows"],
            ["Remove exact duplicates", "283,726 rows, 473 fraud"],
            ["Chronological 60/20/20 split", "by elapsed Time"],
            ["Fit XGBoost, Random Forest,", "Isolation Forest, weighted ensemble"],
            ["Validation: early stopping,", "candidate and threshold selection"],
            ["Held-out test metrics", "(manifests)"],
            ["Saved XGBoost and RF artifacts:", "Benchmark replay page"]]),
        ("Track B: PaySim (offline)", [
            ["PaySim v2 archive", "6,362,620 rows"],
            ["C-prefixed recipient targets; whole-", "step split 1–281 / 282–355 / 356–743"],
            ["As-of history:", "strictly earlier steps, cap 17"],
            None,
            ["Validation-F1 thresholds frozen;", "test replay and row-keyed export"]]),
        ("Track C: Sparkov (offline)", [
            ["fraudTrain.csv + fraudTest.csv", "1,852,394 rows, 999 cards (hashes checked)"],
            ["Time split: train to 31 Mar 2020,", "validation to 21 Jun 2020, test file"],
            ["Account sequence: up to 32", "strictly earlier transactions"],
            ["Four arms, seeds 42 / 123 / 2026: Transformer", "± history, XGBoost on aggregates, logistic"],
            ["Validation: epochs, thresholds, served", "seed frozen before test labels"],
            ["Test metrics; seed and account-", "bootstrap intervals (manifest)"],
            ["Served bundle (seed 42, Platt, SHA-256):", "live scoring in the web application"]]),
    ]
    cw, bw, bh, gap = 490, 450, 72, 34
    for ti, (title, boxes) in enumerate(tracks):
        x0 = 20 + ti * (cw + 20)
        s.container(x0, 20, cw, 760, title, 19)
        bx = x0 + (cw - bw) / 2
        y = 70
        prev = None
        split = None
        for b in boxes:
            if b is None:            # Track B: two parallel experiments
                half = (bw - 20) / 2
                s.box(bx, y, half, bh + 20, ["Phase 12: current-only,", "temporal linear,", "one-layer Transformer"], 14)
                s.box(bx + half + 20, y, half, bh + 20, ["Phase 16 ablation:", "current-only vs + history;", "seeds 42 / 123 / 2026"], 14)
                s.arrow([(bx + half / 2, prev), (bx + half / 2, y)])
                s.arrow([(bx + 1.5 * half + 20, prev), (bx + 1.5 * half + 20, y)])
                prev = y + bh + 20
                y = prev + gap
                split = (bx + half / 2, bx + 1.5 * half + 20)
                continue
            s.box(bx, y, bw, bh, b, 15)
            if prev is not None:
                if split is not None:    # join the two parallel experiments
                    s.arrow([(split[0], prev), (split[0], y)])
                    s.arrow([(split[1], prev), (split[1], y)])
                    split = None
                else:
                    s.arrow([(bx + bw / 2, prev), (bx + bw / 2, y)])
            prev = y + bh
            y = prev + gap
    s.save("fig4_3_research")


# ---------------------------------------------------------------- Figure 4.9
def diamond(s, cx, cy, w, h, ls, size=15):
    s.add(f'<polygon points="{cx},{cy-h/2} {cx+w/2},{cy} {cx},{cy+h/2} {cx-w/2},{cy}" fill="#fff" stroke="{STROKE}" stroke-width="2"/>')
    s.lines(cx, cy, ls, size)


def activity():
    s = SVG(1120, 1330)
    cx, w = 430, 500
    act = lambda y, h, ls: s.box(cx - w / 2, y, w, h, ls, 16, rx=16)
    s.add(f'<circle cx="{cx}" cy="40" r="17" fill="{INK}"/>')
    s.arrow([(cx, 57), (cx, 90)])
    act(90, 62, ["Enter transaction details", "and press Analyze Transaction"])
    s.arrow([(cx, 152), (cx, 180)])
    diamond(s, cx, 235, 280, 110, ["Required fields", "valid?"])
    s.box(760, 205, 320, 60, ["Show field errors", "(aria-invalid)"], 16, rx=16)
    s.arrow([(cx + 140, 235), (760, 235)]); s.text(cx + 175, 225, "no", 15, italic=True)
    s.arrow([(920, 205), (920, 121), (cx + w / 2, 121)])
    s.arrow([(cx, 290), (cx, 330)]); s.text(cx + 22, 318, "yes", 15, italic=True)
    act(330, 70, ["Server: check session, role and limits;", "validate; pseudonymize references"])
    s.arrow([(cx, 400), (cx, 430)])
    diamond(s, cx, 500, 380, 140, ["Inside the model's", "input contract and", "model loaded?"])
    s.box(760, 470, 320, 60, ["Keep the reasons;", "no score"], 16, rx=16)
    s.arrow([(cx + 190, 500), (760, 500)]); s.text(cx + 225, 490, "no", 15, italic=True)
    s.arrow([(cx, 570), (cx, 605)]); s.text(cx + 22, 595, "yes", 15, italic=True)
    act(605, 62, ["Read up to 32 earlier eligible", "transactions of the same account"])
    s.arrow([(cx, 667), (cx, 697)])
    act(697, 62, ["Transformer score with Platt scaling;", "Review ≥ 0.560, Block ≥ 0.635"])
    s.arrow([(cx, 759), (cx, 789)])
    act(789, 62, ["Exact Shapley values for five input", "groups; occlusion per earlier transaction"])
    s.arrow([(cx, 851), (cx, 881)])
    act(881, 62, ["Save fact (and assessment, if scored)", "in one database transaction"])
    s.arrow([(920, 530), (920, 912), (cx + w / 2, 912)])
    s.arrow([(cx, 943), (cx, 975)])
    diamond(s, cx, 1020, 220, 90, ["Saved?"])
    s.box(760, 990, 320, 60, ["Show error (duplicate", "ID or save failure)"], 16, rx=16)
    s.arrow([(cx + 110, 1020), (760, 1020)]); s.text(cx + 140, 1010, "no", 15, italic=True)
    s.arrow([(cx, 1065), (cx, 1100)]); s.text(cx + 22, 1088, "yes", 15, italic=True)
    act(1100, 80, ["Show score, decision, explanation and", "earlier transactions used (or the", "reasons), and the saved message"])
    s.arrow([(cx, 1180), (cx, 1246)])
    s.add(f'<circle cx="{cx}" cy="1270" r="22" fill="#fff" stroke="{INK}" stroke-width="2.5"/>')
    s.add(f'<circle cx="{cx}" cy="1270" r="13" fill="{INK}"/>')
    s.arrow([(920, 1050), (920, 1270), (cx + 24, 1270)])
    s.save("fig4_9_activity")


if __name__ == "__main__":
    for f in (layers, research, classdiagram, activity, sequence, component, deployment, erd):
        f()
    print("ok")

