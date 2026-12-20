<div align="center">

# 🧣 WarmRoute

### A passbook for a winter drive. Follow every blanket from the shelf to the shelter door.

[![CI](https://github.com/Ayush-patel9/Bahut_Thand_hai/actions/workflows/ci.yml/badge.svg)](https://github.com/Ayush-patel9/Bahut_Thand_hai/actions/workflows/ci.yml)
![AWS SAM](https://img.shields.io/badge/AWS-SAM-FF9900?logo=amazonaws&logoColor=white)
![Lambda](https://img.shields.io/badge/Lambda-Node.js%2022%20%C2%B7%20arm64-FF9900)
![DynamoDB](https://img.shields.io/badge/DynamoDB-transactions-4053D6?logo=amazondynamodb&logoColor=white)
![Region](https://img.shields.io/badge/region-ap--south--1%20(Mumbai)-232F3E)
[![MIT](https://img.shields.io/badge/licence-MIT-2ea44f)](LICENSE)

**[▶ Try the live story](https://qhlgxb26me.execute-api.ap-south-1.amazonaws.com/?new=story)** &nbsp;·&nbsp; [Architecture](#how-it-runs-on-aws) &nbsp;·&nbsp; [Proof](#proof-not-promises) &nbsp;·&nbsp; [Run it](#run-it-yourself) &nbsp;·&nbsp; [Judge FAQ](#questions-a-judge-might-ask)

<!-- DEMO VIDEO: add "[▶ Watch the 3-minute demo](YOUTUBE_URL)" to the links line above once the video is uploaded -->

![The final count shows 12 at Seva, 7 at Asha and 1 written off, with the हिसाब बराबर stamp](docs/images/tally.jpg)

</div>

---

## The problem, in one phone call

A student volunteer leaves the hostel gate with **20 donated blankets**. Halfway to the shelter, the phone rings. The shelter now needs only **12**.

> **Who has the other eight?**

Student groups, NGOs and neighbourhood volunteers often run drives like this from WhatsApp groups and spreadsheets. Two people answer the same message. A shelter changes its mind while the bag is already on a scooter. A blanket arrives torn. At the end of the night nobody can say where the missing items are, so donors lose trust and shelters go short.

The need is real. Delhi alone has about 197 shelter homes with places for 7,092 people ([Deccan Chronicle](https://www.deccanchronicle.com/nation/in-other-news/delhi-govt-to-install-400-extra-winter-tents-for-homeless-2005115), [The Patriot](https://thepatriot.in/cover-story/inside-delhis-shelter-homes-for-women-the-basics-are-broken-93084)). Every one of those places depends on donations arriving, and arriving in the right amount.

## The idea: a bank passbook for a blanket

A bank never loses your money because every change is a line in a passbook, and the balance is always the sum of the lines. WarmRoute does the same for donated goods.

| Stage | Rule | What it prevents |
| --- | --- | --- |
| **Collection point** | **Count at pickup.** The driver enters what is actually on the shelf. If it is short, the missing items stay on the collection point's books and cannot be promised again until someone finds them. | Phantom stock |
| **On the road** | **Approve a new stop.** A coordinator can propose another shelter. The whole load stays with the driver, and both the old and new plan stay visible, until the driver says yes. | Blankets that vanish in a change of plan |
| **Shelter door** | **Confirm what arrived.** The shelter counts. A damaged item stays on the books until the coordinator writes it off with a reason. | Silent losses |
| **End of night** | **Tally now.** The app replays the entire passbook and checks every holder against the drive. The stamp belongs to that drive and that version. | "We think it adds up" |

At the end of the demo story the count reads **12 + 7 + 1 = 20, हिसाब बराबर** ("the books balance").

### Where a blanket can be

```mermaid
flowchart LR
  S["On the shelf<br/>(collection point)"] -->|"volunteer claims"| P["Promised to a volunteer"]
  P -->|"driver counts at pickup"| D["With the driver"]
  P -.->|"shelf is short"| M["Missing, stays on the<br/>collection point's books"]
  M -.->|"someone finds it<br/>and recounts"| S
  D -->|"shelter confirms"| H["Counted at the shelter"]
  D -->|"stop changed, driver agrees"| D2["With the driver,<br/>new stop"]
  D2 --> H
  D -->|"not delivered"| R["Returned to the shelf"]
  R --> S
  H -->|"damaged, reason recorded"| L["Written off"]
```

Every arrow is one line in the passbook. A unit is never in two places, and the tally fails loudly if one is.

---

## See it in two minutes

> **[Open the live story →](https://qhlgxb26me.execute-api.ap-south-1.amazonaws.com/?new=story)** It runs on the AWS stack described below. Press the six buttons on **Tonight**. The people and shelters are fictional.

| # | You press | What the system does |
| --- | --- | --- |
| 1 | *Let two volunteers tap Take* | Priya and Ravi go for the same bundle. Exactly one wins; the other is offered the 6 jackets instead. |
| 2 | *Priya picks them up* | The driver counts at pickup. All 20 blankets move to Priya. Anything short would stay on the shelf's books. |
| 3 | *Seva now needs 12, not 20* | The coordinator proposes a second stop at Asha. The load stays with Priya until she agrees. |
| 4 | *Priya says yes* | Both stops appear: **12 to Seva, 8 to Asha**. |
| 5 | *Both shelters count what arrived* | Seva confirms 12. Asha accepts 7 of 8 and reports a torn blanket. The last one stays on the books. |
| 6 | *Write it off and tally* | The coordinator records the reason. **Tally now** replays the passbook: **12 + 7 + 1 = 20**. |

<table>
<tr>
<td width="50%"><b>The change arrives on the driver's phone</b><br><img src="docs/images/change-on-the-phone.jpg" alt="The driver's phone showing a change of plan from 20 to 12 blankets for Seva and 8 for Asha"></td>
<td width="50%"><b>Two stops after the driver approves</b><br><img src="docs/images/two-stops.jpg" alt="Two stops shown after driver approval: Seva 12 and Asha 8, with all 20 still accounted for"></td>
</tr>
</table>

### Then try to break it

After the story, press **Try to make it lose a blanket**. One browser simulates **25 volunteers each asking for one blanket at the same moment** on a fresh drive that holds 20.

<table>
<tr>
<td width="55%"><img src="docs/images/dare-25-taps.jpg" alt="25 taps for 20 blankets: 20 got one, 5 were told none were left, and 20 of 20 are accounted for"></td>
<td>

**Result on the deployed AWS stack:**

| | |
| --- | --- |
| Taps sent | **25** |
| Accepted | **20** |
| Refused (none left) | **5** |
| Unanswered | **0** |
| Passbook count | **20 of 20** ✅ |

<sub>Screenshot from the filmed run. The live-stack numbers are in the [live check](docs/evidence/live-2026-12-20.json).</sub>

</td>
</tr>
</table>

---

## How it runs on AWS

A volunteer's phone, a coordinator's laptop and a shelter's tablet all talk to one serverless stack in **ap-south-1 (Mumbai)**, defined in a single [`template.yaml`](template.yaml) and deployed with **AWS SAM**.

```mermaid
flowchart LR
  subgraph Clients
    V["Volunteer phone"]
    C["Coordinator laptop"]
    S["Shelter tablet"]
  end
  V & C & S -->|HTTPS| G["Amazon API Gateway<br/>HTTP API<br/>throttle: burst 100, 50/s"]
  G --> L["AWS Lambda<br/>Node.js 22 · arm64 · 1024 MB<br/>serves the app and enforces the rules"]
  L -->|"TransactWriteItems<br/>(one transaction)"| T{{"Amazon DynamoDB"}}
  T --> W[("WorkspaceTable<br/>the versioned drive")]
  T --> Q[("LedgerTable<br/>the passbook, one line per change")]
  L -.->|logs| CW["Amazon CloudWatch Logs<br/>7-day retention"]
  IAM["IAM role<br/>least privilege per table"] -.-> L
```

### The AWS pieces and why each one is there

| Service / tool | How WarmRoute uses it |
| --- | --- |
| **AWS SAM** (open source) | One template defines the whole stack. We used `sam validate --lint`, `sam build` and `sam deploy` with a reviewed change set. The demo film was recorded on the SAM-built handler. |
| **Amazon API Gateway** (HTTP API) | Front door for the page and the JSON API. Throttling is set explicitly (burst 100, 50 requests/s) so 25 simultaneous taps reach the database instead of being refused at the gateway. |
| **AWS Lambda** (Node.js 22, arm64) | One handler serves the React app and enforces the inventory rules. 1024 MB for the extra CPU, which shortens cold starts. |
| **Amazon DynamoDB** | Two pay-per-request tables with server-side encryption, point-in-time recovery and TTL. No servers to size and nothing running while nobody is packing blankets. |
| **DynamoDB transactions** | The heart of the design. See below. |
| **Amazon CloudWatch Logs** | The function's log group, kept for 7 days. |
| **AWS IAM** | A dedicated role that can only put and query the two tables and write its own logs. No credentials in the code. |
| **AWS CloudFormation** (via SAM) | Creates and updates the stack. The template outputs the app URL. |
| **Amazon EventBridge schedule** | Defined in the template for lease expiry on private drives. Switched off in the public demo stack. |
| **AWS SDK for JavaScript v3** (open source) | `@aws-sdk/lib-dynamodb` for conditional writes, transactions and queries. |
| **cfn-lint** (open source) | Template checked against `ap-south-1` with no findings. |

### The one trick that makes it trustworthy

Every change to a drive writes **two items in one DynamoDB transaction**: the new version of the drive, guarded by a version check, and a new passbook line. Both succeed or neither does ([`server/store.mjs`](server/store.mjs)).

```js
await client.send(new TransactWriteCommand({ TransactItems: [
  { Put: { TableName: table,       ...drive } },                 // new drive, only if version == expected
  { Put: { TableName: ledgerTable, Item: line,                   // new passbook line
           ConditionExpression: 'attribute_not_exists(drive)' } },
] }));
```

```mermaid
sequenceDiagram
  participant A as Volunteer A
  participant B as Volunteer B
  participant L as Lambda
  participant D as DynamoDB
  A->>L: claim the last blanket
  B->>L: claim the last blanket
  L->>D: transact: drive v7 to v8 + passbook line 8
  L->>D: transact: drive v7 to v8 + passbook line 8
  D-->>L: A: committed
  D--xL: B: condition failed, someone saved first
  L->>D: B: read latest drive (v8)
  L-->>B: "none left" (checked against the new plan)
  L-->>A: "yours"
```

If someone else saved first, the server re-reads the latest plan and **re-checks the claim**. A claim based on a stale plan is refused. Each action carries an ID, so a retry after a lost answer never counts twice. That is why 25 taps for 20 blankets can only ever end as 20 accepted and 5 refused.

The passbook is also what makes **Tally now** meaningful: it replays every line from the start and compares the result with what the drive claims. One changed count or one missing line is caught.

---

## Proof, not promises

| Claim | Evidence |
| --- | --- |
| **It runs on AWS.** | [Live check](docs/evidence/live-2026-12-20.json) on 20 Dec 2026 against the deployed stack in `ap-south-1`: storage reported as *Amazon DynamoDB*, commit `604e5c0`. Health endpoint: [`/api/health`](https://qhlgxb26me.execute-api.ap-south-1.amazonaws.com/api/health). |
| **25 taps for 20 blankets lose nothing.** | Live: 25 sent, **20 accepted, 5 refused, 0 unanswered**, tally 20. Also run locally: [local check](docs/evidence/local-2026-12-20.json). |
| **The story holds end to end.** | Live: receipts 12 and 7 (+1 damaged), tally correct, reload keeps the version. |
| **It is reasonably fast on real AWS.** | Live: claims **p50 205 ms, p95 426 ms**. Page served Brotli-compressed, script cached as immutable. |
| **Rules hold under random abuse.** | [Stress and QA report](docs/qa/STRESS_QA_REPORT.md): 100 volunteers racing one indivisible bundle (1 winner, 99 clean refusals), dropped acknowledgements, 50 simultaneous writes, role-access matrix. **410 checks across both storage adapters**, invariants checked after every scenario. |
| **Unit and API tests.** | `npm test`: 156 of 156 pass ([log](docs/evidence/verification.txt)). |
| **Real browser walkthrough.** | `npm run check:story` drives Chrome at 1280 px and 390 px through all six steps and checks 20 of 20 after each one, plus keyboard-only use, 200 % zoom, reduced motion and axe accessibility ([log](docs/evidence/check-story-2026-12-20.txt)). |
| **CI on every push.** | [GitHub Actions](.github/workflows/ci.yml) builds and verifies storage, concurrency, browser workflows and the story. |

---

## Built for a cold night in the field, not just a demo

<table>
<tr>
<td width="33%" valign="top">

**On the road**
- Drivers **count at pickup**; shortages stay visible
- **QR handoffs** between volunteers, readable from a photo
- **Offline receipts** reconcile when the signal returns
- **Send a run to WhatsApp**, where the groups already live
- Change of plan **read aloud** to the driver
- **Printable posters** with scannable codes for collection points and shelters, in three languages

</td>
<td width="33%" valign="top">

**For coordinators**
- **Dispatch map** of open shelter needs
- Shelter and volunteer **directories**
- **Bulk import and export** from spreadsheets
- Consent-based **live volunteer tracking** and route estimates
- **Notifications** and Web Push reminders
- **Receipt corrections** and **incident reports** for disputes
- **Analytics and forecasting**: fulfilment, on-time delivery, run-out estimates, weather scenarios

</td>
<td width="33%" valign="top">

**Trust and reach**
- **English, हिन्दी and বাংলা** throughout
- Works on a **390 px phone**; keyboard-only, focus-visible, reduced-motion and axe accessibility checks
- **Private drives** with role invitations and **passkeys**
- Every change is a **replayable passbook line**
- Demo drives **expire automatically**; private drives keep their lines

</td>
</tr>
</table>

Full tour of every screen: [guide](docs/guide.md).

---

## Tech stack

| Layer | Choice |
| --- | --- |
| Frontend | React 19, Vite, Recharts, Leaflet (map and heat layer), Lucide icons |
| Backend | Node.js 22 on AWS Lambda (arm64), one handler for page and API; also runs as a plain Node server for local use |
| Data | Amazon DynamoDB: `WorkspaceTable` (versioned drive) and `LedgerTable` (passbook) |
| Infra as code | AWS SAM (`template.yaml`), CloudFormation, cfn-lint |
| Auth | Role invitations and WebAuthn passkeys (SimpleWebAuthn) for private drives |
| Languages | English, Hindi, Bengali, with Anek fonts |
| Testing | `node --test`, Playwright with Chrome, axe-core, a custom stress runner, GitHub Actions |
| Local database | [ExtendDB](https://github.com/ExtendDB/extenddb), a third-party database that speaks the DynamoDB API, so tests and development need no AWS account |

---

## Run it yourself

**Locally** (Node.js 22 or newer):

```sh
npm ci
npm run build
npm start
```

Open <http://127.0.0.1:8787/?new=story> and follow the six buttons. `npm run dev` runs against local ExtendDB. `npm test` runs the test suite; `npm run check:story` walks the whole story in Chrome.

**On AWS** (SAM CLI and a configured AWS profile):

```sh
npm run package:aws
sam validate --lint --region ap-south-1
sam build
sam deploy --stack-name warmroute-winter --region ap-south-1 \
  --capabilities CAPABILITY_IAM --resolve-s3 --confirm-changeset \
  --parameter-overrides DemoOnly=true
```

Read the change set before confirming. The full runbook, including how to verify the deployed revision and how to tear it down, is in [docs/release/aws.md](docs/release/aws.md). The tables are kept if the stack is deleted.

## Repository map

| Path | What is in it |
| --- | --- |
| [`template.yaml`](template.yaml) | The whole AWS stack |
| [`server/lambda.mjs`](server/lambda.mjs), [`server/http.mjs`](server/http.mjs) | The Lambda entry point and the local Node server |
| [`server/store.mjs`](server/store.mjs) | DynamoDB access, conditional writes and the two-item transaction |
| [`server/ledger.mjs`](server/ledger.mjs), [`server/passbook.mjs`](server/passbook.mjs) | The passbook and the tally replay |
| [`server/domain.mjs`](server/domain.mjs) | The inventory and planning rules, shared with the browser for previews |
| [`src/`](src) | The React app: Tonight, Runs, Passbook, Stock, Dispatch, Analytics and the rest |
| [`scripts/`](scripts) | Browser checks, stress runner, packaging for SAM |
| [`docs/`](docs) | [Guide](docs/guide.md), [engineering notes](docs/engineering-notes.md), [QA report](docs/qa/STRESS_QA_REPORT.md), [evidence](docs/evidence), [AWS runbook](docs/release/aws.md) |

---

## Questions a judge might ask

<details>
<summary><b>Is this really deployed on AWS, or only a local demo?</b></summary>

Both. The film was recorded on the SAM-built handler running locally against ExtendDB, because it is repeatable and offline. The same build is **deployed live** in `ap-south-1` and answered the [live check](docs/evidence/live-2026-12-20.json) with Amazon DynamoDB as its storage. The live link above is that stack.
</details>

<details>
<summary><b>Why DynamoDB and not a relational database?</b></summary>

The product's hard problem is **safe concurrent updates**, not complex queries. DynamoDB gives conditional writes and multi-item transactions as first-class features, so "check the version and append the passbook line" is one atomic call. It is also serverless and pay-per-request, which fits drives that are idle for days and then busy for one evening, and TTL cleans up demo data for free.
</details>

<details>
<summary><b>What happens when two people claim the same blanket at once?</b></summary>

One transaction commits; the other fails its version condition. The loser's server re-reads the latest plan, re-checks the claim and answers "none left". Retries reuse the same action ID, so a lost response never double-counts. See [the sequence diagram](#the-one-trick-that-makes-it-trustworthy) and the 100-volunteer race in the [QA report](docs/qa/STRESS_QA_REPORT.md).
</details>

<details>
<summary><b>Why is a whole drive one document? Does it scale?</b></summary>

It is a deliberate trade-off. One versioned document per drive lets a single conditional write protect stock, needs and reservations together. It suits the real target: a student drive with tens to a few hundred items. The measured demo covers 25 concurrent requests, and a busy drive can return "try again". We make **no throughput claim for hundreds of simultaneous writers**. DynamoDB's 400 KB item limit also shaped the app: incident reports are capped at 20 per drive, with archive support. Splitting a drive across items is the first step on the [roadmap](#whats-next).
</details>

<details>
<summary><b>Is the data real? Is it safe?</b></summary>

Every person, shelter and quantity in the demo is invented, apart from the names of the two cities. Tables use server-side encryption and point-in-time recovery, and the Lambda role is least-privilege per table. Be aware: **anyone with a shared demo link can edit that demo**, so use fictional data. Private drives use role invitations and passkeys, and the public judging stack only creates expiring demo drives.
</details>

<details>
<summary><b>What does it cost to run?</b></summary>

Nothing runs while nobody is using it. API Gateway, Lambda and DynamoDB all bill per request, with no servers and no provisioned capacity, so a drive that sits idle between collection days costs almost nothing to keep.
</details>

<details>
<summary><b>What is open source here, and what was AI-assisted?</b></summary>

The code is MIT licensed and built on open source, listed in [CREDITS](CREDITS.md). On AWS we used SAM, the AWS SDK for JavaScript v3 and cfn-lint. OpenAI Codex, Claude Code and Codex Astra assisted with research, implementation, tests and release preparation, and the demo film uses locally synthesised narration. All of it is disclosed in the credits.
</details>

---

## Honest limits

- **Small drives, by design.** One document per drive; a busy drive can answer "try again". Measured at 25 concurrent requests.
- **Shared demo links are editable by anyone.** Use fictional data. Private drives are the safe option.
- **`npm start` uses a single-process file store.** DynamoDB, local or on AWS, is the real persistence layer.
- **Spoken directions depend on the device's voices.**
- **The public stack is the demo configuration**, which only creates expiring demo drives. Private drives and expiry sweeps are in the template and verified locally.

More detail in the [engineering notes](docs/engineering-notes.md).

## What's next

1. **Split a drive across items** so busy drives can take hundreds of simultaneous writers.
2. **Amazon Cognito** for sign-in and invitations at organisation level, in place of per-drive links.
3. **Amazon SNS or SES** for reminders to volunteers and shelters, beyond browser Web Push.
4. **Amazon CloudFront** in front of API Gateway for caching the static app near the user.
5. **Shelter pilots** with a real student group to learn what a coordinator actually needs on the night.

---

## Team

Built for **Winter Hacks** by WeMakeDevs and AWS.

| | Contributions |
| --- | --- |
| **[Jashandeep Singh Bedi](https://github.com/Jdsb06)** | Hindi and Bengali translation and accessibility checks, bulk import and export, directories, notification centre, live tracking, receipt corrections and incident reports, stress and concurrency tests |
| **[Kanav Kumar](https://github.com/KINGKK-007)** | Passbook and ledger design, Tonight and Runs screens and the 20-blanket story, SAM template and AWS stack, the 25-tap dare, analytics, posters, WhatsApp sharing, README and demo film |
| **[Soham Banerjee](https://github.com/oki-dokii)** | Passkeys, QR receipts, scheduled expiry, multilingual dispatch tools, shelter-needs map, GitHub Actions, private-drive handoff tests |
| **[Ayush Patel](https://github.com/Ayush-patel9)** | Baseline app, recording of actual deliveries and returned stock, deadline-aware planning and pickup recovery |

See the [write-up](docs/SUBMISSION.md), [credits](CREDITS.md) and the [MIT licence](LICENSE).
