# Recova build plan

This plan covers the roadmap on slide 10 of `Recova_-_Idea_Submission_V2_4.pptx`: the voice agent on Twilio, the campaign planner and scheduler, lender connectors, post-call QA and the manager agent. It starts from the code in `backend/` and `frontend/` as it stands today.

## 1. What the deck promises

The build has to make these statements true, because the deck makes them:

| Promise in the deck | What it requires in the product |
|---|---|
| The agent says it is an AI and confirms the right person before naming any debt | A fixed opening, and a server-side gate that refuses account data until identity is verified |
| Every amount, date and offer comes from a tool call against lender data | The agent has no account figures in its prompt beyond what tools return; every offer passes `check_policy` |
| "Call me after salary on the 5th" becomes a call on the 5th that picks up where the last one left off | Calls carry a scheduled time and a context note; the next call loads the previous outcome |
| Disputes and hardship are resolved on the call, with no human handover | A dispute log checked against the ledger, lender-approved relief plans, and no escalation desk |
| The agent plans the day's calls; rules approve the plan | Gemini proposes a plan; the existing contact rules accept or reject each item |
| Connects to lender systems through MCP, REST, a database or a file drop | One connector interface with four implementations |
| Every call is checked, not a sample | Gemini scores each transcript against a compliance checklist |
| Not tied to one market | Currency, time zone and calling hours come from settings, not code |

## 2. Where the code is today

Built:

- Console pages: dashboard, borrowers, borrower detail, calls, call detail, campaigns, policy.
- Models: `Borrower`, `Loan`, `Policy`, `Call`, `Promise`, `Payment`, `Message`.
- Policy engine: `check_offer` and `contact_block_reason` in `backend/core/policy.py`.
- One agent tool endpoint: `POST /api/agent/check_policy/`.
- Campaigns that queue `Call` rows by fixed rules (due in 3 days, overdue, promise passed).

Gaps against the deck:

| Today | Needed |
|---|---|
| Old app branding | Recova |
| Escalation desk with human take-over (`escalation_status`, `take_over`, `resolve`) | Dispute log; no take-over |
| Hardship loans are blocked as "human handling only" | Agent offers a lender-approved relief plan |
| Campaigns log an SMS per loan (`Message`, `sms_text`) | Voice only; remove the SMS log |
| `TIME_ZONE = "Asia/Kolkata"`, amounts shown in rupees | Time zone and currency from settings |
| One loan per borrower in practice, no product type | Several accounts per customer: card, loan, other |
| Queued calls have no time and nothing dials them | Scheduled calls and a dialler |
| No tests (`core/tests.py` is empty) | Tests for the policy engine and every tool endpoint |
| API is open with no authentication | Shared secret on agent endpoints; Twilio signature check |

## 3. Target design

```
Borrower phone
     |  PSTN
Twilio Programmable Voice
     |  Media Streams (WebSocket, mu-law 8 kHz, 20 ms frames)
Voice bridge (new service, FastAPI)  <---->  Gemini Live API (PCM 16 kHz in, 24 kHz out)
     |  HTTPS tool calls
Django API (existing)  ---- database
     |                 \--- Lender connectors (file drop, REST, database, MCP)
React console (existing)
```

### 3.1 Voice bridge as a separate service

The bridge is a small FastAPI app in a new `voice/` folder. It holds one WebSocket to Twilio and one to Gemini for each call, converts audio between them, and turns Gemini's function calls into HTTPS requests to Django.

It is separate from Django for three reasons. The Django app runs as a plain request/response server today and would need Channels to hold WebSockets. The audio loop is long-lived and should not share workers with the console API. And it maps to its own Cloud Run service, which is how the architecture slide draws it.

The bridge keeps no business rules. Everything it knows about the account comes from Django, so the "enforced outside the model" claim has one place to be checked.

### 3.2 Call sequence

1. The scheduler picks a `Call` whose time has come and re-runs `contact_block_reason`. If blocked, the call is marked skipped with the reason.
2. Django asks Twilio to dial, passing a TwiML URL and a status callback URL.
3. When the borrower answers, the TwiML returns `<Connect><Stream>` pointing at the bridge, with the `call_id` as a stream parameter.
4. The bridge receives Twilio's `start` event, reads the `call_id`, and fetches the call context from Django: borrower's first name, language, purpose of the call, and the note from the last call. No amounts.
5. The bridge opens a Gemini Live session with the system instruction and tool declarations, then pipes audio both ways.
6. The agent discloses that it is an AI, verifies identity with `verify_identity`, and only then can `get_account` succeed.
7. When Gemini reports an interruption, the bridge sends Twilio a `clear` message so the agent stops talking.
8. The call ends through the `end_call` tool, which requires a disposition and a next action.
9. The bridge posts the transcript to Django. Django runs post-call QA.
10. Twilio's status callback covers calls that never connect: no answer, busy, failed.

### 3.3 Audio conversion

- Twilio to Gemini: mu-law 8 kHz to 16-bit PCM, then upsample to 16 kHz.
- Gemini to Twilio: 24 kHz PCM, downsample to 8 kHz, encode as mu-law, send in 20 ms frames.
- The resampler must keep its state between chunks. Resampling each chunk on its own causes audible clicks.
- The backend runs Python 3.12, where the standard `audioop` module still exists. It was removed in 3.13, so pin the bridge to 3.12 or add the `audioop-lts` package.

### 3.4 Agent tools

Each tool is a Django endpoint under `/api/agent/`. The bridge passes the `call_id` itself; the model never supplies it, so the agent cannot read another customer's account.

| Tool | What it does | Rule enforced in Django |
|---|---|---|
| `verify_identity` | Checks the borrower's answer to the verification question | Sets `identity_verified`; after two failures the call must end with no debt named |
| `get_account` | Returns all liabilities, charges, recent payments and last call outcome | Refused until `identity_verified` is true |
| `check_policy` | Tests a repayment offer (exists today) | Lender limits from `Policy` |
| `record_promise` | Saves amount and date | The offer must have passed `check_policy` in this call |
| `schedule_callback` | Books the next call with a context note | Time must fall inside calling hours and attempt caps; otherwise returns the nearest allowed time |
| `raise_dispute` | Compares the disputed charge with the ledger and logs the dispute | Returns the ledger finding the agent may state; logs it either way |
| `offer_relief_plan` | Returns the relief options the lender allows for this account | Options come from `Policy`; the agent cannot invent one |
| `end_call` | Closes the call | Requires a disposition and a next action |

### 3.5 Data model changes

- `Loan` gains `product` (card, loan, other) and keeps one row per liability. `Borrower` to `Loan` is already one-to-many.
- `Borrower` gains a verification field. See open decision 1.
- `Call` gains `scheduled_for`, `purpose`, `context_note`, `provider_sid`, `next_action`, `compliance_score`, `compliance_flags` and a `tool_log`. Outcomes gain `callback`, `dispute`, `relief_plan` and `wrong_party`.
- `Call` loses `escalation_status`, `escalation_reason` and `handled_by`. The `take_over` and `resolve` actions go.
- New `Dispute`: loan, call, the charge disputed, the borrower's claim, the ledger finding, status.
- New `ReliefOption` rows under `Policy`: for example, defer the due date by up to N days, or split into N instalments with no upfront minimum.
- `Policy` gains `currency`, `time_zone` and `max_concurrent_calls`.
- `Message` and `sms_text` are removed.
- `contact_block_reason` takes the planned call time as an argument, so the same function approves a plan for later today and a dial right now. Hardship no longer blocks contact.

### 3.6 Campaign planner and scheduler

The planner is one Gemini call, not a Live session. Its input is the list of accounts that are open to contact, each with days past due, total due, last outcome, promise dates and the times earlier calls connected. Its output is structured JSON: for each account, whether to call today, when, the purpose, and a one-line opening note.

Three rules keep it honest:

- Callbacks the borrower asked for are fixed. They go into the plan before Gemini sees it and Gemini cannot move them.
- Every planned call is passed through `contact_block_reason` at its planned time. Rejected items are kept with the reason and shown in the console.
- If Gemini is unavailable, the existing rule-based campaigns still produce a plan.

The scheduler is a management command, `run_due_calls`, which dials calls whose `scheduled_for` has passed, up to `max_concurrent_calls`. In development it runs in a loop every minute. In production Cloud Scheduler triggers the planner each morning and Cloud Tasks delivers each call at its time.

### 3.7 Lender connectors

One interface, four implementations:

```python
class LenderConnector:
    def fetch_overdue_accounts(self) -> list[AccountRecord]: ...
    def fetch_ledger(self, account_ref: str) -> list[LedgerEntry]: ...
    def push_outcome(self, call_result: CallResult) -> None: ...
```

- File drop: reuses the existing CSV import; reads from a folder or a Cloud Storage bucket.
- REST: configurable base URL, credentials and field mapping.
- Database: read-only SQL against a lender view.
- MCP: an MCP client that calls tools on the lender's MCP server.

For the demo, build the file drop and MCP connectors, plus a small mock lender MCP server with `list_overdue_accounts` and `get_ledger`. That is enough to show the agent pulling accounts from a lender system. REST and database follow the same interface afterwards.

### 3.8 Post-call QA

After each call, one Gemini request reads the transcript and the tool log and returns a summary, sentiment, and a pass or fail for each item on a checklist: AI disclosed, identity verified before any debt detail, no detail given to a third party, no threats or pressure, every offer matched a `check_policy` approval, call ended with a next action. The score is the share of items passed.

Two items are not left to the model. Whether identity was verified before `get_account`, and whether each offer was approved, are read straight from the tool log.

### 3.9 Manager agent

An ADK agent with tools over the Django API: promises due today, callbacks missed, disputes by reason, compliance scores below a threshold. It is deployed to Vertex AI Agent Engine and registered in Gemini Enterprise. This is last in the order because nothing else depends on it.

## 4. Build order

Each phase ends in something that can be shown. Phases 1 to 3 are the demo; the deck's central claims all sit there.

### Phase 0: bring the code in line with the deck

- Brand the frontend as Recova.
- Apply the data model changes in 3.5, with migrations and an updated seed command using neutral sample data.
- Replace the escalations view with a disputes view; remove take-over.
- Remove the SMS log from campaigns and the borrower page.
- Write tests for `check_offer` and `contact_block_reason`.

Done when the console shows no escalation or SMS wording and the tests pass.

### Phase 1: one real phone call, end to end

- Build the agent core with a text or microphone harness first, without telephony, so prompts and tools can be tested quickly.
- Add `verify_identity`, `get_account` and `end_call` endpoints, with the identity gate.
- Build the bridge: Twilio WebSocket, Gemini Live session, audio conversion, interruption handling.
- Add the dial endpoint, TwiML endpoint and status callback in Django.
- Expose both services through a tunnel for local development.

Done when a seeded borrower's phone rings, the agent discloses, verifies, states the dues from `get_account`, and the call record shows a transcript.

### Phase 2: commitments, callbacks, disputes and relief

- Add `record_promise`, `schedule_callback`, `raise_dispute` and `offer_relief_plan`.
- Add the `run_due_calls` scheduler.
- Load the previous call's outcome and note into the next call's context.

Done when "call me in two minutes" produces a second call two minutes later that opens by referring to the first.

### Phase 3: post-call QA

- Add the QA request and checklist; store score and flags on the call.
- Show them on the call detail page and add an average score to the dashboard.

Done when every completed call has a summary, a disposition and a compliance score.

### Phase 4: campaign planner

- Add the planner request, the rule check on each planned call, and the fallback to rule-based campaigns.
- Change the campaigns page to show the proposed plan, with approved and rejected items and reasons.

Done when the console shows a plan for the day that Gemini wrote and the rules filtered.

### Phase 5: connectors

- Add the connector interface, the file drop and MCP implementations, and the mock lender MCP server.
- Push call outcomes back through the connector.

Done when overdue accounts arrive from the mock lender server without a manual upload.

### Phase 6: manager agent and deployment

- Build the ADK agent and deploy it to Agent Engine; register it in Gemini Enterprise.
- Deploy Django and the bridge to Cloud Run with Cloud SQL; move scheduling to Cloud Scheduler and Cloud Tasks.

Done when a manager can ask "which promises are due today" in Gemini Enterprise and get the same answer the console shows.

## 5. Risks

| Risk | Effect | What to do |
|---|---|---|
| Delay between the borrower finishing and the agent replying | The call feels unnatural; people hang up | Measure it in Phase 1 before building further; keep tool endpoints fast; run the bridge in a region close to the Gemini endpoint |
| Audio artefacts from resampling | Robotic or clicking voice | Stateful resampler from the start; test on a real handset, not only a softphone |
| The model states a figure it did not get from a tool | Breaks the deck's guarantee | No amounts in the prompt; QA compares figures spoken in the transcript with tool results |
| Wrong person answers | Debt disclosed to a third party | Identity gate in Django, not in the prompt; `wrong_party` outcome ends the call |
| Voicemail answers | Agent talks to a machine and may leave debt details | Use Twilio answering-machine detection; hang up without a message |
| Live API session limits | Long calls drop | Audio-only sessions are capped at 15 minutes and connections at about 10; collection calls are about 3 minutes. Set a 6-minute cap and end politely |
| Twilio trial account | Calls only reach verified numbers and play a trial notice | Fine for the demo; upgrade before a pilot |
| Open API | Anyone on the network can read accounts or trigger calls | Shared secret between bridge and Django; validate Twilio's request signature; add console login before any real data |
| Call recording and consent | Legal exposure, varies by market | Store transcripts only until the lender confirms its recording rules |

## 6. Open decisions

1. **Identity check.** What does the borrower confirm: year of birth, postcode, or the last four digits of the account? This needs a new field on `Borrower` and has to be something the lender already holds. Suggested: year of birth, because it is easy to say and hear on a call.
2. **Relief options.** Which plans may the agent offer without a person approving them? Suggested for the demo: defer the due date by up to 15 days, or split into up to 3 instalments.
3. **Dispute outcomes.** When the ledger confirms the charge, the agent explains it. When the ledger is unclear or the borrower still disagrees, the deck says there is no handover. Suggested: the agent logs the dispute, pauses collection on that charge, and tells the borrower the lender will reply in writing.
4. **Languages for the demo.** The deck says "the borrower's language". Pick the two or three to test.
5. **Deadline.** The phases are ordered so the work can stop after any of them. The date of the prototype round decides how far down the list to go.

## 7. Demo script

1. Open the campaigns page: Gemini's plan for the day, with two items the rules rejected and why.
2. Start a call to a phone in the room. The agent discloses, verifies, states the dues.
3. Ask what the late fee is. The agent answers from the ledger.
4. Say "call me in two minutes, I am busy". The call ends; the callback appears in the console.
5. The phone rings again. The agent opens with the earlier conversation and takes a promise to pay.
6. Open the call record: transcript, summary, tool log, compliance score.
