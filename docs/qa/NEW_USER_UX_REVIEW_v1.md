# LayerNet: New-User (Analyst) Review

**Date:** 2026-12-15. **Version:** `main` at `5aa3ea6`. **Method:** a first-time visitor's path from a web search to the landing page and sign-in on Production (`https://layernet.vercel.app`, signed out, nothing entered); then every signed-in screen walked as a new analyst on the local server in its test mode (same pages and model), entering three transactions the way a newcomer would. Screens: Home, Sign-in, Dashboard (empty and with data), Analysis (empty submit, scored, not scored), History and details, Cases, Analytics, Benchmark, Settings, Health, AI Assistant.

**Overall:** the system works and is honest about its limits, but it is built around the model, not around the analyst's job. A busy analyst would struggle with three things: transactions must be typed in one at a time, the first transaction they try is likely not to be scored, and almost every screen speaks in research terms.

## 1. The journey, step by step

| Step | What a new analyst meets | Problem |
|---|---|---|
| Web search | "LayerNet" does not appear in search results; `/robots.txt` redirects to sign-in | Acceptable while public production is NO-GO, but `robots.txt` should answer directly (for example `Disallow: /`) instead of redirecting |
| Landing page | Signed out, but the full app menu is shown; "Sign in" is small at the bottom left; "Workspace · 8 records" appears for a visitor | Unclear what to do first; menu links all lead to sign-in |
| "Open Dashboard" | Nothing visible happens for several seconds, then sign-in opens | No feedback; signed-out buttons should link straight to sign-in |
| Sign-in | "Sign in to **clerk-apricot-desert**", "Development mode" | The random Clerk application name makes the site look wrong or unsafe. The console also shows the CSP blocking Clerk's bot-protection checks on ports such as 8443 |
| Dashboard (empty) | Eight empty panels, "uncalibrated model outputs, not confirmed fraud labels" | No "start here" step |
| Analysis form | Seven fields for one transaction; Location required; Account "optional"; currency starts at **PKR** | The model needs the account and USD; it ignores location and device. A newcomer's first try is therefore usually **not scored** |
| Result | "Platt-calibrated", "exact Shapley values, log-odds", "occlusion", "Artifact SHA-256", "Shapley efficiency gap 1.8e-15" | The answer an analyst needs ("Block: the amount is unusually high for this account") is buried in research detail |
| History | Same record called **Block** on Analysis, **Flagged** in History, "Review or Block" in Analytics | Three words for one decision |
| Times | Entered 02:40 (Pakistan time), shown as Dec 10, 9:40 PM UTC | The analyst sees a different date and time from the one they typed |
| Analytics | Mostly repeats the Dashboard | Two pages for one purpose |
| Benchmark | ULB, V1–V28, XGBoost, artifacts | A research tool, not an analyst task; sits in the main menu |
| Settings, Health | Environment variable names (`GOOGLE_GENERATIVE_AI_API_KEY`), `ml/.venv`, `manifest.json`, "Model loadability" | Developer information shown to analysts |
| Score 0.000 | A low-risk transaction shows exactly "0.000" | Looks like an error; "below 0.001" or "Very low" reads better |

There is also a direct contradiction: the result says the score is "Platt-calibrated", while the Dashboard and Analytics charts say "uncalibrated".

## 2. Main point: an analyst should not type transactions one by one

In practice, transactions come from the payment system automatically, the model scores all of them, and the analyst works only on the ones that need attention. LayerNet now asks the analyst to type each transaction into a seven-field form, which no busy analyst would do and which also creates a lot of the "not scored" results.

**Proposed workflow (within FYP scope, synthetic data only):**

1. **Upload transactions (CSV).** An analyst or admin uploads a file of transactions (for example the Sparkov-format demonstration file). The server checks, scores and saves every row in the workspace, with the same limits, permissions and audit trail as today. Rows outside the model's input rules are saved as "Not scored" with the reason.
2. **"To review" queue as the analyst's home.** Only transactions the model marked Review or Block, highest score first, each with a one-line reason ("Amount much higher than this account's usual"). One click opens the details; from there the analyst opens a case or marks it cleared.
3. **"Check one transaction"** stays as a secondary tool for what-if checks and demonstrations, with only the fields the model uses (account, amount, channel, time), USD preselected, and the rest under "More details".
4. **Future work (outside FYP):** a live connection from a payment system (API or webhook), so even the upload step disappears.

## 3. Plain-language wording

Rule: say what the analyst should do and why, in everyday words; keep the technical detail one click away under "Technical details" (for the report, the defence and auditors).

| Now | Proposed |
|---|---|
| Account-history Transformer | Risk model (looks at this account's recent transactions) |
| Model score (0–1): Platt-calibrated on synthetic validation data; not a fraud probability for real traffic | Risk score from 0 to 1. Higher means more unusual. It is not the chance of fraud. |
| What moved the score (exact Shapley values, log-odds) | Why this score |
| Amount +10.012 | Amount: raised the risk a lot |
| Earlier transactions whose removal would change the score most (occlusion, log-odds) | Earlier transactions that mattered most |
| Decision: Block / Flagged / Review or Block | One set of words everywhere: **Clear**, **Review**, **Block** |
| Model score unavailable — no risk score was produced | Not checked by the model. Why: it checks only USD purchases on Web or POS with an account. |
| Assessment dossier | Result |
| Local vault, artifacts, manifest, SHA-256, seed42 | Move under "Technical details" or remove from analyst screens |
| Scores are uncalibrated model outputs, not confirmed fraud labels | Scores rank transactions by how unusual they are. They are not proof of fraud. |
| ULB benchmark replay (menu) | Move to a "Research" section, or show only to admins |
| Configure with the GOOGLE_GENERATIVE_AI_API_KEY environment variable | Assistant is not set up. Ask your administrator. |
| Sign in to clerk-apricot-desert | Sign in to LayerNet (rename the application in the Clerk dashboard) |

The demonstration-data notice and the "not a fraud probability" caution must stay, in plain words: they are honesty requirements of the project.

## 4. Simplify the menu

| Now (11 items) | Proposed (analyst) |
|---|---|
| Dashboard, Analysis, History, Cases, Analytics, Benchmark, AI Assistant, Health, Settings (+ Component Lab in development) | **To review**, **Transactions** (list, search, upload), **Cases**, **Overview** (Dashboard and Analytics merged), **Assistant**, **Settings** |
| | Admin or research only: Benchmark, Health, Members |

## 5. Suggested order of work

| # | Change | Size | Risk |
|---|---|---|---|
| 1 | Wording pass (§3), one decision vocabulary, fix the calibrated/uncalibrated contradiction, show local time with UTC on hover, "below 0.001" | Small to medium; mostly text and existing tests updated | Low |
| 2 | Analysis form: account required, USD default, Location and Device optional under "More details" | Small | Low |
| 3 | Signed-out landing: one clear "Sign in" button, hide the app menu, no record count | Small | Low |
| 4 | CSV upload of transactions with server-side scoring (§2.1) | Medium to large: new API route, limits, audit, tests | Medium (new write path) |
| 5 | "To review" queue as home and menu simplification (§2.2, §4) | Medium | Low to medium |
| 6 | Owner, outside the code: rename the Clerk application to "LayerNet"; allow `*.protect.clerk.com` on any port in the CSP (code) | Small | Low |

Items 1 to 3 change no security rule. Item 4 adds a new way to write data, so it needs the same permission, size and rate limits and audit events as the existing records API, plus tests at every level.

## 6. Done so far (2026-12-16, branch `feat/plain-language-ui`, not merged)

Items 1 to 3 of §5. No API, permission, database or model change; the server already treated Location and Device as optional.

| Area | Change |
|---|---|
| Analysis form | Account ID required (with its own error and focus order); USD preselected; Location and Device moved to "Extra details (optional)" with a note that the model does not use them; each field says what the model checks; "Timestamp" is now "Date and time"; simpler error messages |
| Result | Title "Result"; one decision line instead of "Risk: High" plus "Decision: Block"; one plain sentence per decision; "Why this score" in words ("raised the risk a lot"); earlier transactions in hours or days; model version, artifact hash, exact Shapley and occlusion values, method and limitations kept under a folded "Technical details" |
| Not scored | "No risk score: the risk model could not check this transaction. Why: …", and that the record is still saved |
| Decision words | Clear / Review / Block everywhere (History and tables said "Needs review" and "Flagged") |
| History table | One Decision column instead of Risk (High/Low) plus Decision; no "MODEL" tag on scores; times in the viewer's local time, as entered, with UTC in the tooltip (it showed UTC only, so 02:40 in Pakistan appeared as 9:40 PM the day before) |
| Score text | "Risk score from 0 to 1 … not the chance of fraud" (gauge, charts, footer); the "Platt-calibrated" versus "uncalibrated" contradiction removed; a score that rounds to zero shows "< 0.001" |
| Home page | Signed out: Sign in and Create an account buttons at the top, tiles lead to sign-in; plain purpose sentence; the ULB/XGBoost banner replaced by one plain caution |
| Sidebar | The record count is hidden from signed-out visitors; "Local vault" is now "This browser" |
| Dashboard, History, Analytics, Settings, Health | Plain wording; environment-variable names no longer shown to analysts; the Dashboard storage line now says "Your workspace" when signed in (it always said "This browser") |

Still open: CSV upload and a "To review" queue (§5 items 4 and 5), the Clerk application name and the CSP for Clerk's bot checks (item 6), and a public `robots.txt`.

## 7. Update (2026-12-22)

Items 1 to 3 of §5 were merged in PR #42. Items 4 and 5 are built on `feat/csv-upload-review-queue` (not merged): an **Upload CSV** page and a **Review queue** page, both in the menu. The menu merge proposed in §4 was not done, because it would remove pages the thesis describes. An analyst still cannot mark an item as cleared without opening a case.
