# Recova: the AI collections voice agent

Recova phones borrowers about overdue credit cards and loans, in their own language, and resolves the account on the call: it explains the dues, answers questions from the lender's own policies, reverses wrong charges in the ledger, agrees payment plans within the lender's limits, books callbacks, and hands decisions that need judgment to a human supervisor while the borrower holds.

Built for **Build with Google Gemini**, problem statement 3: Customer & Frontline Voice Agents.

**Live:** https://recova-245151745420.us-central1.run.app (phone app: `/m`) ·
**Supervisor agent (Vertex AI Agent Engine):** `projects/245151745420/locations/us-central1/reasoningEngines/1367415057587109888`

## The four things the brief asks us to define

| | |
|---|---|
| **Target user and setting** | Borrowers of an Indian lender (credit cards, personal, two-wheeler, consumer-durable, BNPL and gold loans), reached on their phone wherever they are: on a street, at a shop counter, in a vehicle. Collections supervisors in the lender's call centre watch live and decide escalations. |
| **Operational friction** | Early-bucket collection (pre-due to 60 days past due) is high-volume and repetitive, so lenders outsource it to calling floors that are costly to scale, hard to keep compliant (the lender is liable for every agent's conduct), weak in regional languages and code-switching, and lose follow-ups ("call me after salary on the 1st"). |
| **Action execution path** | Speech → Gemini Live (native audio) → function call → Recova API → lender ledger and rules → spoken answer. Every figure comes from a tool, every offer passes a code-enforced policy check, and anything beyond policy goes to a person. |
| **Commercial viability** | AI cost of about ₹3 a connected minute (Gemini Live plus telephony) against about ₹38 per human call: 80–86% lower cost per resolved account on the demo portfolio, live on the Impact page with editable assumptions and a 10k / 50k / 100k-accounts-a-month projection. |

## How Recova meets each requirement

| Requirement | Where to see it |
|---|---|
| Native real-time voice, turn-taking, interruptions | Gemini Live API native audio (`gemini-3.8-live`), tuned voice-activity detection; barge-in instantly flushes playback. Studio shows barge-in markers. |
| Visible response latency | Measured per turn from end of borrower speech to first agent audio; live readout, sparkline and median in Studio, call record and Command center. |
| Real-time understanding | Every borrower utterance is analysed as it lands (intent, sentiment, language, entities) with a suggested next step for the supervisor. |
| Vernacular and code-switched speech | The agent mirrors the borrower's language mix (Hinglish, Tanglish, Hindi, Tamil and more); post-call QA checks it. |
| Noise resilience | Tuned voice-activity detection with an adaptive noise floor; the agent asks the borrower to repeat rather than guess when the line is unclear. |
| Grounded in organisational knowledge | `search_knowledge` over the lender's fee schedule, posting cut-offs, hardship programme, settlement and complaints policies; cited in the transcript and on the Knowledge page. |
| Real backend actions | `raise_dispute` reverses fees in the ledger, `create_payment_plan` writes a plan and schedule, `record_promise`, `schedule_callback`, `verify_identity`, `get_accounts`, `get_ledger`. Lender connectors: CSV file drop, REST payments feed and an MCP server (simulated core banking). |
| Human oversight and hand-off | `request_supervisor`: the borrower holds while a supervisor sees the agent's summary, recommendation and talking points and clicks Approve, Decline or Take over (Studio, Supervisor desk, global alert, or from Gemini Enterprise). No answer in 45 s books a priority human callback. |
| Channel readiness | Mobile app calls: the console rings the borrower's phone (`/m`), who answers and talks to the same Gemini Live agent. Telephony through Twilio Programmable Voice and Media Streams (μ-law 8 kHz, stateful resampling) is built and tested against Twilio's stream protocol; the free trial line drops calls, so the demo uses the app channel. A browser channel is also available. |
| Compliance | Code-enforced calling hours, attempt caps, consent and identity gate; every call scored, not a sample (AI disclosure, identity before details, no third-party disclosure, figures from tools, offers within policy, respectful, language matched, next action). |
| Gemini Enterprise | `agents/recova_supervisor`: an ADK agent for collections managers (deployable to Vertex AI Agent Engine and registered in Gemini Enterprise). It reports on the portfolio, plans and launches the day's campaign, and decides pending hand-offs. |
| Bonus: insights | Gemini reads all calls and returns recurring themes, non-payment reasons, top questions and what the lender should change. |

## Architecture

```
Borrower phone ──PSTN── Twilio ──Media Streams (WS)──┐
Browser (microphone) ──────────────── WS ────────────┤
                                                      ▼
                          Recova server (FastAPI + Django, Cloud Run)
                          ├─ Voice bridge ⇄ Gemini Live API (native audio, tools)
                          ├─ Agent tools → rules engine → ledger, plans, promises, disputes
                          ├─ Knowledge base search
                          ├─ Supervisor hand-offs (live events to the console)
                          ├─ Campaign planner (Gemini) → rules approve each call → scheduler → Twilio
                          ├─ Post-call QA and live understanding (Gemini)
                          ├─ Lender connectors: file drop, REST feed, MCP server
                          └─ React console (Command center, Studio, Supervisor, Campaigns, ...)
Gemini Enterprise ── ADK supervisor agent (Agent Engine) ── Recova API
```

Models: `gemini-3.8-live` (voice), `gemini-3.8-flash` (planner, QA, insights), `gemini-3.5-flash-lite` (live understanding), all on Vertex AI.

## Run locally

```bash
cd backend && python3.12 -m venv venv && venv/bin/pip install -r requirements.txt
gcloud auth application-default login        # Vertex AI access
venv/bin/python manage.py migrate && venv/bin/python manage.py seed
PORT=8100 venv/bin/python -m uvicorn server:app --port 8100
cd ../frontend && npm ci && npm run build    # served by the backend at http://127.0.0.1:8100
```

`backend/.env`: `ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `PUBLIC_URL` (for Twilio calls), `RECOVA_PHONE_VIA` (`app` or `twilio`), optional `RECOVA_ACCESS_KEY`, and `DEMO_LEAD_NAME` / `DEMO_LEAD_PHONE` / `DEMO_LEAD_DOB` for the demo borrower who receives real calls.

## Deploy

```bash
deploy/deploy_cloud_run.sh                                     # console, API, voice bridge
backend/venv/bin/python deploy/deploy_agent_engine.py <run-url>  # ADK supervisor agent
```

## Demo data

Meridian Finance is a fictional lender. The 34 borrowers, their accounts and two weeks of call history are generated sample data. One demo borrower, configured through environment variables, receives real calls. `POST /api/demo/reset/` restores the portfolio.
