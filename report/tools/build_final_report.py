"""Assembles the complete report (front matter, Chapters 1 to 6, appendix, references).

    python report/tools/build_final_report.py <12 December report.docx> <out.docx> [--final-numbers file.json]

The 12 December 2026 Word report is only read. In a copy, its tracked changes are accepted,
Chapters 1 to 4 and the appendix are brought in line with the current application, figures are
replaced or added, and Chapters 5 and 6 are built from report/source/chapters_5_6.txt.
Every text edit must match exactly once, so a change in the source report cannot pass unnoticed.
Afterwards run finalize_with_word.ps1 to refresh numbering, contents and lists, and export the PDF.
"""
import argparse
import copy
import json
import re
import struct
from pathlib import Path

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_BREAK
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt

REPORT = Path(__file__).resolve().parent.parent
DIAGRAMS = REPORT / "diagrams" / "out"
SCREENS = REPORT / "figures" / "screens"
TEXT_W = 210 / 25.4 - 2 * 1.0  # A4 with 1-inch margins

# Chapter 4 figure numbers: 12 December report -> this report (four figures were added).
FIGURE_MAP = {4: 5, 5: 6, 6: 9, 7: 10, 8: 11, 9: 12, 10: 13, 11: 15, 12: 16, 13: 17, 14: 18}


# ---------------------------------------------------------------- Word helpers

def accept_all_changes(doc):
    body = doc.element.body
    for el in list(body.iter(qn("w:del"))):
        el.getparent().remove(el)
    for el in list(body.iter(qn("w:ins"))):
        parent = el.getparent()
        if parent.tag == qn("w:rPr"):
            parent.remove(el)
            continue
        at = parent.index(el)
        for child in list(el):
            parent.insert(at, child)
            at += 1
        parent.remove(el)


def all_paragraphs(doc):
    """Every paragraph except the entries of the contents and lists, which Word rebuilds."""
    yield from (p for p in doc.paragraphs if not p.style.name.lower().startswith(("toc", "table of figures")))
    for table in doc.tables:
        for row in table.rows:
            for cell in row.cells:
                yield from cell.paragraphs


def set_text(paragraph, text):
    """Puts new text in the first run that holds text, so the paragraph keeps its look."""
    runs = [r for r in paragraph.runs if r.text]
    runs[0].text = text
    for run in runs[1:]:
        run.text = ""


def replace(doc, old, new):
    hits = [p for p in all_paragraphs(doc) if old in p.text]
    if len(hits) != 1 or hits[0].text.count(old) != 1:
        raise ValueError(f"{len(hits)} paragraphs contain {old!r}")
    replace_span(hits[0], hits[0].text.index(old), len(old), new)


def replace_span(paragraph, start, length, new):
    """Replaces characters of a paragraph and leaves the formatting and fields around them alone."""
    runs = paragraph.runs
    if "".join(run.text for run in runs) != paragraph.text:
        raise ValueError(f"Text outside plain runs in: {paragraph.text[:80]}")
    end, at = start + length, 0
    for run in runs:
        text = run.text
        first, last = max(start - at, 0), min(end - at, len(text))
        if first < last:
            run.text = text[:first] + new + text[last:]
            new = ""
        at += len(text)


def renumber_figures(doc):
    """Shifts 'Figure 4.n' mentions; captions number themselves through their SEQ field."""
    def shift(match):
        return re.sub(r"4\.(\d+)", lambda m: f"4.{FIGURE_MAP.get(int(m[1]), int(m[1]))}", match[0])
    pattern = re.compile(r"Figures?\s4\.\d+(?:(?:,\s|\sand\s|\sto\s)4\.\d+)*")
    for paragraph in all_paragraphs(doc):
        if paragraph.style.name == "Caption" or not pattern.search(paragraph.text):
            continue
        for match in reversed(list(pattern.finditer(paragraph.text))):
            replace_span(paragraph, match.start(), len(match[0]), shift(match))


def paragraph_starting(doc, start, style=None):
    hits = [p for p in doc.paragraphs if p.text.startswith(start) and (style is None or p.style.name == style)]
    if len(hits) != 1:
        raise ValueError(f"{len(hits)} paragraphs start with {start!r}")
    return hits[0]


def png_size(path):
    data = path.read_bytes()
    return struct.unpack(">II", data[16:24])


def picture_before(doc, caption):
    element = caption._p.getprevious()
    while element is not None and element.find(".//" + qn("a:blip")) is None:
        element = element.getprevious()
    return element


def replace_picture(doc, caption_start, png):
    picture = picture_before(doc, paragraph_starting(doc, caption_start, "Caption"))
    relation = picture.find(".//" + qn("a:blip")).get(qn("r:embed"))
    doc.part.related_parts[relation]._blob = png.read_bytes()
    width_px, height_px = png_size(png)
    extent = picture.find(".//" + qn("wp:extent"))
    old_width = extent.get("cx")
    width, height = int(old_width), int(int(old_width) * height_px / width_px)
    limit = int(Inches(8.3))  # leave room for the caption on the page
    if height > limit:
        width, height = int(width * limit / height), limit
    for node in [extent, *picture.iter(qn("a:ext"))]:
        if node.get("cx") == old_width:
            node.set("cx", str(width))
            node.set("cy", str(height))


def insert_text_after(anchor, text):
    """A body paragraph with the look of `anchor` (a body paragraph)."""
    new = copy.deepcopy(anchor._p)
    runs = new.findall(qn("w:r"))
    for extra in runs[1:] + new.findall(qn("w:hyperlink")):
        new.remove(extra)
    for node in runs[0].findall(qn("w:t"))[1:]:
        runs[0].remove(node)
    node = runs[0].find(qn("w:t"))
    node.text = text
    node.set(qn("xml:space"), "preserve")
    anchor._p.addnext(new)
    return next(p for p in anchor._parent.paragraphs if p._p is new)


def add_field(paragraph, instruction, shown, bold=True):
    def part(kind=None, text=None, instr=None):
        run = paragraph.add_run(text or "")
        run.bold = bold
        if kind:
            char = OxmlElement("w:fldChar")
            char.set(qn("w:fldCharType"), kind)
            run._r.append(char)
        if instr:
            node = OxmlElement("w:instrText")
            node.set(qn("xml:space"), "preserve")
            node.text = f" {instr} "
            run._r.append(node)
    part(kind="begin"); part(instr=instruction); part(kind="separate"); part(text=shown); part(kind="end")


INLINE = re.compile(r"(\*\*.+?\*\*|`.+?`)")


def add_inline(paragraph, text, size=None, bold=False):
    for piece in INLINE.split(text):
        if not piece:
            continue
        strong = piece.startswith("**")
        run = paragraph.add_run(piece.strip("*") if strong else piece.strip("`"))
        run.bold = True if (bold or strong) else None
        if size:
            run.font.size = Pt(size)


def caption_paragraph(doc, kind, chapter, number, text):
    paragraph = doc.add_paragraph(style="Caption")
    paragraph.add_run(f"{kind} {chapter}.").bold = True
    add_field(paragraph, f"SEQ {kind} \\* ARABIC \\s 1", str(number))
    add_inline(paragraph, f": {text}", bold=True)
    return paragraph


def insert_figure_after(doc, anchor, chapter, png, text, width=TEXT_W):
    """Picture and caption after `anchor`; returns the caption."""
    width_px, height_px = png_size(png)
    width = min(width, 8.3 * width_px / height_px)
    picture = doc.add_paragraph()
    picture.alignment = 1
    picture.paragraph_format.keep_with_next = True
    picture.add_run().add_picture(str(png), width=Inches(width))
    caption = caption_paragraph(doc, "Figure", chapter, 0, text)
    anchor._p.addnext(picture._p)
    picture._p.addnext(caption._p)
    return caption


def add_row(doc, after_first_cell, cells):
    """Adds a table row after the row whose first cell has this text, with the same formatting."""
    for table in doc.tables:
        for row in table.rows:
            if row.cells[0].text.strip() == after_first_cell and len(row.cells) == len(cells):
                new = copy.deepcopy(row._tr)
                row._tr.addnext(new)
                fresh = next(r for r in table.rows if r._tr is new)
                for cell, text in zip(fresh.cells, cells):
                    set_text(cell.paragraphs[0], text)
                    for extra in cell.paragraphs[1:]:
                        extra._p.getparent().remove(extra._p)
                return
    raise ValueError(f"No {len(cells)}-column row starts with {after_first_cell!r}")


# ---------------------------------------------------------------- Chapters 1 to 4 and appendix

def update_chapters(doc, n):
    edit = lambda old, new: replace(doc, old, new)

    # Front matter
    edit("It scores a manually entered transaction with a small account-history Transformer",
         "It scores transactions, typed in one at a time or uploaded together as a CSV file, with a small account-history Transformer")
    edit("Analysts can open investigation cases that link transactions",
         "A review queue puts the transactions that need a person first, and analysts can open investigation cases that link transactions")
    edit("In continuous integration the application passed 408 unit, component, route and database tests and 38 browser tests with automated accessibility checks, 53 signed-in browser tests passed (one after a rerun) in a local test environment, and its layout was checked at five screen widths.",
         n["abstract_tests"])

    # Chapter 1
    edit("in which an analyst enters a transaction, receives a score", "in which an analyst enters a transaction or uploads a file of transactions, receives a score")
    edit("Manual entry of transactions through a validated, accessible form", "Entry of single transactions through a validated, accessible form, and CSV upload of up to 1,000 transactions")
    edit("Public production use, member invitations and role management screens", "Public production use")
    edit("Investigation cases and an optional Gemini assistant", "A review queue, investigation cases, member management and an optional Gemini assistant")
    edit("The version-control history of the main branch contains 93 commits and 27 merged pull requests from 12 August to 4 December 2026, grouped into seven increments:",
         f"The version-control history of the main branch contains {n['commits']} commits and {n['pull_requests']} merged pull requests from 12 August to {n['last_commit_date']}, grouped into eight increments:")
    edit("and finally verification and workspace management.",
         "verification and workspace management, and finally the Transformer release with member management, the additional evaluation and a plainer interface. CSV upload and the review queue were added after that, on a separate branch.")
    edit("and the logical data model. Appendix – I traces every requirement",
         "and the logical data model. Chapter 5 reports how the software was tested and what the evaluation of the model shows, and Chapter 6 gives the conclusion, the limitations and the future scope. Appendix – I traces every requirement")

    # Chapter 2
    edit("Yes: dashboard, history, analytics, benchmark", "Yes: review queue, cases, dashboard, history, benchmark")

    # Chapter 3
    edit("Sixteen of the seventeen application requirements are implemented and FR-04 was replaced,", "Nineteen of the twenty application requirements are implemented and FR-04 was replaced,")
    edit("The system shall let the analyst enter a transaction with Transaction ID, Amount, Type, Location, Channel and Timestamp, and optional Account ID and Device ID.",
         "The system shall let the analyst enter a transaction with Transaction ID, Account ID, Amount, Currency, Type, Channel and Date and time, and optional Location and Device ID.")
    add_row(doc, "FR-17", ["FR-20", "The system shall show a review queue of the transactions whose latest decision is Review or Block and that are in no case, Block first and then by score, each with its main reason.", "Implemented"])
    add_row(doc, "FR-17", ["FR-19", "The system shall accept a CSV file of at most 1 MB and 1,000 transactions, save and score every valid row under the same rules as FR-03 and FR-05, and report for every row whether it was scored, not scored, already saved or rejected, with the reason.", "Implemented"])
    add_row(doc, "FR-17", ["FR-18", "The system shall let an admin invite members with single-use links, change roles and remove members, while every workspace keeps at least one admin.", "Implemented"])
    edit("whose role in the workspace decides which of the ten use cases are allowed", "whose role in the workspace decides which of the twelve use cases are allowed")
    edit("The use case for analyzing a transaction always includes input validation and saving the record to the workspace database, which is shown with «include» relationships.",
         "The use cases for analyzing one transaction and for uploading a file always include input validation and saving to the workspace database, which is shown with «include» relationships.")
    edit("The remaining eight use cases follow the same pattern", "The remaining ten use cases follow the same pattern")
    edit("3.5.3 Use Cases UC-02 to UC-04 and UC-06 to UC-10", "3.5.3 Use Cases UC-02 to UC-04 and UC-06 to UC-12")
    add_row(doc, "UC-10", ["UC-12", "Work the review queue", "The analyst sees the transactions that need a person, most urgent first, reads the main reason, opens the details and opens a case with one of them, which takes it out of the queue (FR-20)."])
    add_row(doc, "UC-10", ["UC-11", "Upload transactions", "The analyst chooses a CSV file, sees which rows can be sent and which are wrong, confirms, and gets a result for every row; the same file can be sent again safely, because saved transactions are skipped (FR-19)."])
    edit("because the analyst works through records one at a time and waits for each result.", "because the analyst waits for the result. A file is sent in batches of 25 rows, and the page shows the progress.")
    edit("The version-control history runs from 12 August to 4 December 2026, about 3.8 calendar months, so the effort of the three-member team was at most about eleven person-months;",
         f"The version-control history runs from 12 August to {n['last_commit_date']}, about {n['months']} calendar months, so the effort of the three-member team was at most about {n['person_months']} person-months;")
    edit("The schema is created by five migrations and has eleven tables: users, workspaces and memberships for identity and roles;",
         "The schema is created by seven migrations and has twelve tables: users, workspaces, memberships and workspace_invitations for identity, roles and invitations;")
    edit("(the fifth migration adds the stored model explanation and refuses new rules-based assessments)",
         "(the fifth migration adds the stored model explanation and refuses new rules-based assessments, and the seventh allows a CSV upload as the recorded source of a transaction)")
    edit("This chapter specified seventeen functional requirements for the web application, seven for the research pipeline, ten use cases,",
         "This chapter specified twenty functional requirements for the web application, eight for the research pipeline, twelve use cases,")

    # Chapter 4
    edit("The diagrams were drawn from the source code; Figures 4.1 to 4.3, 4.11 to 4.13 and 4.16 to 4.18 show the December 2026 release with Transformer scoring, and the remaining figures show parts that did not change.",
         "The diagrams were drawn from the source code and show the December 2026 version of the application, including CSV upload and the review queue; the diagram of the benchmark replay shows a part that did not change.")
    edit("stores records and cases in a Neon Postgres database; only the theme", "stores records, cases, workspace memberships and invitations in a Neon Postgres database; only the theme")
    edit("The persistence and server layer contains the authenticated records API with its Postgres repository, the cases API,",
         "The persistence and server layer contains the authenticated records API with its Postgres repository, the CSV upload and review queue routes, the cases API,")
    edit("It also made the most important constraint, that live scoring must remain separate from trained models, a decision about module boundaries that could be enforced from the start.",
         "It also made the most important constraint, that a live score may come only from the one verified scoring module and never from the benchmark models, a decision about module boundaries that could be enforced from the start.")
    edit("The interface was designed around the analyst's workflow: analyze a transaction, see why it scored as it did, and review saved records later.",
         "The interface was designed around the analyst's workflow: upload or enter transactions, work through the ones that need a person, see why each scored as it did, and open a case where needed.")
    edit("The application now has eleven screens: Sign-in, Dashboard, Analysis, History, Cases, Case detail, Analytics, Benchmark, Settings, Health and the assistant panel.",
         "The application now has fourteen screens: Sign-in, Dashboard, Analysis, Upload CSV, Review queue, History, Cases, Case detail, Analytics, Benchmark, Settings with the workspace members panel, Health, the invitation page and the assistant panel. Every page states in its footer that the system is a demonstration that accepts only synthetic or demonstration data, and the pages that list records say so when a list stops at its limit of 500 records.")
    figures_paragraph = paragraph_starting(doc, "The figures in this section are screenshots")
    set_text(figures_paragraph, n["screens_text_1"])
    history_paragraph = paragraph_starting(doc, "Figure 4.9 shows the History page")
    set_text(history_paragraph, n["screens_text_2"])
    edit("UC-05, the benchmark replay, exercises the server route, the Python component and the artifact store, as shown in Figures 4.15, 4.16 and 4.17. Together, the two scenarios cover every element of the architecture.",
         "UC-11 and UC-12, uploading a file and working the review queue, exercise the same scoring path for many transactions and lead to a case, as shown in Figure 4.14. UC-05, the benchmark replay, exercises the server route, the Python component and the artifact store, as shown in Figures 4.15, 4.16 and 4.17. Together, these scenarios cover every element of the architecture.")
    edit("the process view shows the run-time behavior in an activity diagram and two sequence diagrams.", "the process view shows the run-time behavior in an activity diagram, two sequence diagrams and a workflow diagram.")
    edit("twelve API route files and the server services", "nineteen API route files and the server services")
    edit("its proxy and its twelve API route files run as Node.js functions", "its proxy and its nineteen API route files run as Node.js functions")
    insert_text_after(paragraph_starting(doc, "Figure 4.17 shows the deployment diagram"), n["release_note"])
    edit("the logical data model of the Postgres database: its eleven tables,", "the logical data model of the Postgres database: its twelve tables,")
    edit("The theme is not part of the database; it stays in the browser under layernet-settings.",
         "Invitations are kept in workspace_invitations: each row holds the workspace, the role offered, the expiry and the creator, and records who used or revoked the invitation and when. Only the SHA-256 hash of the token is stored, so the database never holds a usable link. The review queue needs no table of its own: it is a query for transactions whose latest decision is Review or Block and that are in no case. The theme is not part of the database; it stays in the browser under layernet-settings, and the selected workspace and an invitation waiting for sign-in are kept per browser tab in sessionStorage.")
    edit("whose live scoring is an account-history Transformer trained on synthetic data, a separate benchmark path",
         "whose live scoring is an account-history Transformer trained on synthetic data, CSV upload and a review queue that lead into investigation cases, role-based workspaces that members join through single-use invitations, a separate benchmark path")

    edit("Dashboard with four records created through the Analysis form", "Dashboard with the saved records of the workspace")
    edit("Deployment diagram of the December 2026 release", "Deployment diagram of LayerNet (December 2026)")
    edit("shows the deployment diagram of the December 2026 release.", "shows the deployment diagram of LayerNet as described in this report.")

    edit("Since the December 2026 release, Figure 4.18 is the logical data model", "Figure 4.18 is the logical data model")

    edit("The data came from the public ULB/Worldline dataset [6] and the public PaySim data [32].", "The data came from the public ULB/Worldline dataset [6], the public PaySim data [32] and the public Sparkov data [40].")

    edit("but they are rarely shown together with an honest statement of what a score means.", "but they are rarely shown together with an honest statement of what a score means. Table 2.2 then analyzes the key studies one by one.")

    # Appendix
    edit("at commit c10a2e4 (11 December 2026). In continuous integration the web application passed 408 unit, component, route and database tests and 38 browser tests, and the Python tests of the research pipeline passed (118 passed, 2 skipped); the 53 signed-in browser tests passed in a local test environment before the Transformer release was merged, one of them after a rerun.",
         n["appendix_tests"])
    add_row(doc, "FR-17", ["FR-20", "app/review-queue, app/api/review-queue/route.ts, lib/server/db/repository.ts", "Route, database and page tests; signed-in E2E", "Implemented"])
    add_row(doc, "FR-17", ["FR-19", "app/upload, lib/csv/transactionCsv.ts, app/api/transactions/upload/route.ts, lib/server/transactions/csvUpload.ts", "Unit, route, database and page tests; signed-in E2E", "Implemented"])
    add_row(doc, "FR-17", ["FR-18", "app/invite, app/api/workspace, app/api/invitations, lib/server/db/members.ts", "Route, database and component tests; signed-in E2E", "Implemented"])


def add_followup_results(doc):
    """The experiments of 23 December 2026 (Section 5.14) where Chapters 1 to 4 mention what they settled."""
    def edit(old, new):
        replace(doc, old, new)

    edit("but neither its advantage over the history-enabled linear model nor the mean history gain of 0.048 was established, because both 95 % intervals include zero.",
         "and a repeat with 30 new seeds established that history helps a linear model (0.100 against 0.036) and that the Transformer is ahead of that model on this split.")
    edit("an effect whose intervals exclude zero.",
         "an effect whose intervals exclude zero. The benefit of history repeated on a second simulator (0.331 against 0.259), where the live model, applied without new training, flagged nothing.")
    edit("so no Transformer advantage is claimed.",
         "so these three seeds do not establish a Transformer advantage. Section 5.14 reports a repeat with 30 new seeds that settles both questions for this split.")
    edit("the PaySim history ablation is implemented but its result is partial,",
         "the first PaySim history ablation is partial and was completed by a repeat with 30 seeds (Section 5.14),")
    status = [row.cells for table in doc.tables for row in table.rows if row.cells[0].text == "O6"]
    if len(status) != 1 or status[0][2].text != "Partial":
        raise ValueError("Objective O6 not found")
    set_text(status[0][2].paragraphs[0], "Completed by a repeat (Section 5.14)")

    last = paragraph_starting(doc, "[40]")
    for text in (
        '[41]\tY.-A. Le Borgne, W. Siblini, B. Lebichot, and G. Bontempi, Reproducible Machine Learning for Credit Card Fraud Detection: Practical Handbook. Université Libre de Bruxelles, 2022. [Online]. Available: https://fraud-detection-handbook.github.io/fraud-detection-handbook/ (accessed Dec. 23, 2026).',
        '[42]\tY. Elmougy and L. Liu, "Demystifying fraudulent transactions and illicit nodes in the Bitcoin network for financial forensics," in Proc. 29th ACM SIGKDD Conf. Knowledge Discovery and Data Mining (KDD), Long Beach, CA, USA, 2023, doi: 10.1145/3580305.3599803.',
    ):
        entry = copy.deepcopy(last._p)
        last._p.addnext(entry)
        last = type(last)(entry, last._parent)
        set_text(last, text)


def update_figures(doc):
    """Runs before new captions exist, so the old figure numbers still identify each picture."""
    for number, png in (("3.1", DIAGRAMS / "fig3_1_usecase_dec2026d.png"),
                        ("4.2", DIAGRAMS / "fig4_2_layers_dec2026d.png"),
                        ("4.4", SCREENS / "dashboard_dec2026d.png"),
                        ("4.5", SCREENS / "analysis-result_dec2026d.png"),
                        ("4.6", SCREENS / "history-drawer_dec2026d.png"),
                        ("4.7", SCREENS / "benchmark-results_dec2026d.png"),
                        ("4.12", DIAGRAMS / "fig4_12_component_dec2026d.png"),
                        ("4.13", DIAGRAMS / "fig4_13_deployment_dec2026d.png"),
                        ("4.14", DIAGRAMS / "fig4_14_erd_dec2026c.png")):
        replace_picture(doc, f"Figure {number}:", png)


def add_figures(doc, n):
    caption = lambda text: next(p for p in doc.paragraphs if p.style.name == "Caption" and text in p.text)

    research = caption("Offline research pipeline")
    body = paragraph_starting(doc, "The offline research pipeline, shown in Figure 4.3")
    text = insert_text_after(body, "Figure 4.4 shows the served model itself. Each of the 33 places in the sequence, the current transaction and up to 32 earlier ones, is described by ten features, projected to 32 numbers and given a learned position. Two encoder layers with four attention heads let the current transaction read the earlier ones, while empty places are masked. The vector of the current transaction is then reduced to one number, which Platt scaling turns into a score from 0 to 1 and two frozen thresholds turn into Clear, Review or Block. The whole model has 18,529 parameters, which is why it can run inside an ordinary server function. The two explanations are computed by running the same model again: 32 times for the exact Shapley values of the five input groups, and once more for each earlier transaction to see how the score changes without it.")
    research._p.addnext(text._p)
    insert_figure_after(doc, text, 4, DIAGRAMS / "fig4_x_model_dec2026d.png", "The served account-history Transformer, from input to explained decision")

    analysis = caption("Analysis page showing the result")
    text = insert_text_after(body, n["screens_text_upload"])
    analysis._p.addnext(text._p)
    upload = insert_figure_after(doc, text, 4, SCREENS / "upload-result_dec2026d.png", "Upload CSV page with a result for every row of the file")
    insert_figure_after(doc, upload, 4, SCREENS / "review-queue_dec2026d.png", "Review queue: the transactions that need a person, most urgent first")

    sequence = caption("Sequence diagram: analyze and save")
    text = insert_text_after(body, "Figure 4.14 follows a CSV file from the analyst's computer to a case. The browser reads and checks the file first, so mistakes are listed by line before anything is sent. The server then treats every batch of 25 rows as untrusted: it checks the session, role and limits, validates every row again with the same schema as a typed-in transaction, and refuses nothing silently. New rows are stored first and then scored from oldest to newest, so that each transaction can use the earlier ones of its account from the same file. A row outside the model's input contract is kept without a score and with the reason; no currency is converted and no missing account is guessed. The rows, their assessments and one audit event are committed together or not at all. Transactions marked Review or Block then appear in the review queue until someone puts them in a case.")
    sequence._p.addnext(text._p)
    insert_figure_after(doc, text, 4, DIAGRAMS / "fig4_x_upload_queue_dec2026d.png", "Workflow from a CSV file to the review queue and a case")

    mobile = paragraph_starting(doc, n["screens_text_2"][:60])
    insert_text_after(mobile, "Workspace administration is part of the Settings page. An administrator sees the members of the current workspace with their roles, can change a role or remove a member after a confirmation, and can create an invitation for a chosen role that is valid for one to fourteen days, seven by default. The invitation link is shown only once and carries its token after the # sign, so the token never reaches a server log. A workspace always keeps at least one administrator: the last one can neither leave nor be demoted, and the server enforces this rule even when the page is bypassed.")


# ---------------------------------------------------------------- Chapters 5 and 6

def section_properties(doc, start_text):
    """The section of a chapter's title page and of its body pages, taken from the report itself."""
    body = list(doc.element.body.iterchildren())
    at = next(i for i, el in enumerate(body) if el.tag == qn("w:p") and start_text in "".join(t.text or "" for t in el.iter(qn("w:t"))) and el.find(qn("w:pPr") + "/" + qn("w:pStyle")) is not None and el.find(qn("w:pPr") + "/" + qn("w:pStyle")).get(qn("w:val")) == "Heading1")
    found = [el.find(qn("w:pPr") + "/" + qn("w:sectPr")) for el in body[at:] if el.tag == qn("w:p")]
    found = [el for el in found if el is not None]
    return found[0], found[1]


def add_chapters(doc, source, numbers):
    title_section, body_section = section_properties(doc, "CHAPTER 4")
    end = next(p for p in doc.paragraphs if p.style.name == "Heading 1" and p.text.strip() == "APPENDICES")
    place = lambda element: end._p.addprevious(element)
    chapter = tables = 0
    pending = None

    def end_section(properties):
        paragraph = doc.add_paragraph()
        paragraph._p.get_or_add_pPr().append(copy.deepcopy(properties))
        place(paragraph._p)

    def add_table(title, widths, rows):
        nonlocal tables
        tables += 1
        caption = caption_paragraph(doc, "Table", chapter, tables, title)
        caption.paragraph_format.keep_with_next = True
        place(caption._p)
        cells = [[c.strip() for c in row.strip().strip("|").split("|")] for row in rows]
        if any(len(row) != len(cells[0]) for row in cells) or len(widths) != len(cells[0]):
            raise ValueError(f"Uneven table: {title}")
        scale = min(1, TEXT_W / sum(widths))
        table = doc.add_table(rows=0, cols=len(cells[0]))
        table.style = doc.styles["Table Grid"]
        table.alignment = WD_TABLE_ALIGNMENT.CENTER
        table.autofit = False
        for r, row in enumerate(cells):
            added = table.add_row()
            keep = OxmlElement("w:cantSplit")
            added._tr.get_or_add_trPr().append(keep)
            if r == 0:
                added._tr.get_or_add_trPr().append(OxmlElement("w:tblHeader"))
            for c, value in enumerate(row):
                cell = added.cells[c]
                cell.width = Inches(widths[c] * scale)
                paragraph = cell.paragraphs[0]
                paragraph.style = doc.styles["TableText"]
                paragraph.paragraph_format.space_before = paragraph.paragraph_format.space_after = Pt(2)
                add_inline(paragraph, value, size=10.5, bold=r == 0)
                if r == 0:
                    paragraph.paragraph_format.keep_with_next = True
                    shade = OxmlElement("w:shd")
                    for key, val in (("val", "clear"), ("color", "auto"), ("fill", "F2DCE2")):
                        shade.set(qn(f"w:{key}"), val)
                    cell._tc.get_or_add_tcPr().append(shade)
        place(table._tbl)
        gap = doc.add_paragraph()
        gap.paragraph_format.space_after = Pt(4)
        place(gap._p)

    for raw in source.read_text(encoding="utf-8").splitlines() + [""]:
        line = raw.rstrip()
        for key, value in numbers.items():
            line = line.replace("{{" + key + "}}", str(value))
        if "{{" in line:
            raise ValueError(f"No value for a placeholder in: {line[:80]}")
        if pending:
            if line.startswith("!WIDTHS"):
                pending[1] = [float(x) for x in line.split(None, 1)[1].split(",")]
                continue
            if line.startswith("|"):
                pending[2].append(line)
                continue
            add_table(*pending)
            pending = None
        if not line:
            continue
        if line.startswith("@CHAPTER"):
            if chapter:
                end_section(body_section)
            number, title = line[len("@CHAPTER"):].strip().split("|")
            chapter, tables = int(number), 0
            heading = doc.add_paragraph(style="Heading 1")
            run = heading.add_run(f"CHAPTER {number}")
            run.font.size = Pt(18)
            run.add_break(WD_BREAK.LINE)
            heading.add_run(title.upper()).font.size = Pt(22)
            heading._p.get_or_add_pPr().append(copy.deepcopy(title_section))
            place(heading._p)
        elif line.startswith("### "):
            place(doc.add_paragraph(line[4:], style="Heading 3")._p)
        elif line.startswith("## "):
            place(doc.add_paragraph(line[3:], style="Heading 2")._p)
        elif line.startswith("!TABLE "):
            pending = [line[7:].strip(), None, []]
        elif line.startswith("- "):
            paragraph = doc.add_paragraph(style="List Bullet")
            add_inline(paragraph, line[2:])
            place(paragraph._p)
        else:
            paragraph = doc.add_paragraph()
            add_inline(paragraph, line)
            place(paragraph._p)
    end_section(body_section)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("template", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--final-numbers", type=Path, default=REPORT / "source" / "final_numbers.json")
    args = parser.parse_args()
    if args.out.exists() and args.out.samefile(args.template):
        raise SystemExit("Refusing to overwrite the source report.")
    numbers = json.loads(args.final_numbers.read_text(encoding="utf-8"))
    doc = Document(args.template)
    accept_all_changes(doc)
    update_figures(doc)
    renumber_figures(doc)  # before the edits, which are written with the new numbers
    set_text(paragraph_starting(doc, "November 2026"), numbers["cover_date"])
    update_chapters(doc, numbers)
    add_followup_results(doc)
    add_figures(doc, numbers)
    add_chapters(doc, REPORT / "source" / "chapters_5_6.txt", numbers)
    doc.core_properties.comments = numbers["document_comment"]
    doc.save(args.out)
    print(args.out)


if __name__ == "__main__":
    main()
