# WarmRoute

A passbook for donated blankets: at every moment it knows who is holding each one, from the shelf at the collection point to the shelter's door.

![The 20-blanket story at its end: 12 confirmed at Seva Community Home, 7 at Asha Night Shelter, 1 written off, and the stamp "हिसाब बराबर, tallied 20 of 20"](docs/images/tally.jpg)

**Try it:** {{live URL}}/?new=story, or run it yourself in three commands (below) and open <http://127.0.0.1:8787/?new=story>.
**Watch it:** {{video link}}

## What happens after the claim

Two volunteers tapping *Take* on the same 20 blankets is the easy half: one gets them, the other is offered the next job. Then:

1. The blankets are on a scooter, and the shelter calls: it needs 12, not 20.
2. WarmRoute lists who else is short and splits the moving load to the shelter the coordinator picks: 12 still for Seva, 8 for Asha. The change waits on the driver's phone (and is read aloud, if the phone has a voice for it) until they say yes.
3. Each shelter counts what arrived on its own phone. Asha counts 7: one is torn.
4. The torn one is not hidden and not blamed on anyone. It stays on the books until it is written off, with a reason.
5. *Tally now* adds the passbook up from its first line. 12 + 7 + 1 = 20: हिसाब बराबर, the accounts match.

![The load split in two: 12 on the way to Seva Community Home, 8 on the way to Asha Night Shelter, still 20 of 20 accounted for](docs/images/two-stops.jpg)

## How the count stays right

- **One transaction per change.** On DynamoDB, every saved change to a drive is one transaction that writes the new drive and one passbook line together, or neither ([`server/store.mjs`](server/store.mjs), [`server/commit.mjs`](server/commit.mjs)). Every writer goes through it: actions, expiry, the sweep and sign-in. The local file store used by `npm start` appends the line and then replaces the drive file, so it is for one laptop, not for production.
- **One line per change.** A line says which units moved between which holders: the shelf, promised to a volunteer, on the road, at a shelter, not accounted for, written off ([`server/ledger.mjs`](server/ledger.mjs)).
- **Tally from line one.** *Tally now* re-adds every line from the first and compares the result with the drive. No holder may go below zero. A line that cannot be built is written as a problem, so the tally fails in the open instead of passing quietly.
- **Why one document per drive.** Fair sharing depends on the whole drive (scarce stock is split in proportion to need across shelters), so a claim is checked against the whole drive in one conditional write. History, which should not live in that document, lives in its own table.
- **Measured.** 25 simultaneous claims for one blanket each, against 20, sent by the app's 25-tap dare: 20 accepted, 5 refused, 0 lost, and the passbook tallies 20 of 20 ([evidence](docs/evidence/local-2026-12-20.json), run against a local DynamoDB-compatible database). Each of those claims is checked against the live count. The ordinary claim form claims what the volunteer saw in the plan, so if the plan changed first, the claim is refused and the next job offered. The reducer was also driven through 21,000 random accepted changes with the passbook checked after every one ([`server/ledger.test.mjs`](server/ledger.test.mjs)).

## Where AWS fits

```mermaid
flowchart LR
  V["Volunteer's phone"] --> GW
  C["Coordinator's laptop"] --> GW
  S["Shelter's phone"] --> GW
  GW["API Gateway<br/>HTTP API"] --> L["Lambda, Node.js 22<br/>rules, planner, web page"]
  L -- "one transaction:<br/>new state + passbook line" --> T[("DynamoDB<br/>drives")]
  L -- "same transaction" --> P[("DynamoDB<br/>passbook")]
```

- **API Gateway (HTTP API)** takes every request, with a limit of 50 per second and bursts of 100, so 25 people tapping at once reach the database.
- **Lambda** (Node.js 22, arm64, 1024 MB) serves the page, pre-compressed, and applies the rules.
- **DynamoDB** holds each drive as one versioned document and the passbook as one line per version, written in the same transaction.
- **AWS SAM** describes all of it in one [`template.yaml`](template.yaml). On the default demo stack nothing runs between requests; with private drives turned on, a sweep runs once a minute. Logs are kept for seven days.

Locally, `npm run dev` and `npm test` run the same code against [ExtendDB](https://www.npmjs.com/package/@extenddb/dev), which speaks the DynamoDB API; `npm start` uses a local file store. {{Deployment: not deployed at the time of writing. Replace this with the live URL; the deploy commands are in docs/engineering-notes.md#deployment.}}

## Run it yourself

Node.js 22 or newer, npm, and (for the browser checks) Google Chrome.

```sh
npm ci
npm run build
npm start
```

Open <http://127.0.0.1:8787/?new=story>. You should see "1 of 6: 20 blankets are at Hostel Gate" above 20 drawn blankets and "Accounted for 20 of 20". Press the button six times. `npm run dev` runs the same app with a local DynamoDB-compatible database and live reload at <http://localhost:5173/>.

Tests:

```sh
npm test                          # unit and integration tests on ExtendDB
WARMROUTE_STORAGE=file npm test   # the same on the file store (one DynamoDB-only test skips)
npm run check:story               # the story in Chrome at 1280 and 390 px (needs npm run build first)
npm run test:browser              # the rest of the app in Chrome
```

## What is real and what is not

- Every person, shelter and quantity in the demo is invented. Every number on screen comes from the running app: the race is real, so either volunteer may win.
- Measured on 20 December 2026, on a laptop: the 25 taps, timings and first-screen weight in [`docs/evidence/local-2026-12-20.json`](docs/evidence/local-2026-12-20.json), and the story checks in [`docs/evidence/check-story-2026-12-20.txt`](docs/evidence/check-story-2026-12-20.txt). {{Add the live-site evidence file if the stack is deployed.}}
- {{One or two true sentences about the real run, or delete this line.}}
- Not built or not tested: one change per load; no offline claims; a phone must keep the page open to hear a change; counting at pickup; printed posters; an independent auditor function; tested with small drives and up to 25 simultaneous claims only; hundreds at once on one drive would mostly be told to try again. The Hindi spoken text still needs a Hindi speaker's approval.

## Questions you may have

| Question | Answer |
| --- | --- |
| Isn't this just a conditional write? | For the claim, yes. Splitting a moving load, counting receipts and proving the total is the rest. |
| What if nobody presses the button? | A missed pickup or an unanswered change is flagged on *Tonight*, and the run can be passed on. Nothing is assumed delivered: a load stays *on the road* until a shelter counts it. |
| Who checks the passbook? | On a demo drive, anyone; on a private drive, the coordinator (others see their own lines and the result). *Tally now* re-adds it from its first line. |
| Why would a group leave WhatsApp? | They don't have to. A load, a run or a shortage is shared there as a message with a link. |

## Also in the repository

Behind *More…* is the bigger app: private drives with roles and passkeys, receipt corrections, imports, directories, notifications, trip sharing, a shortage map, analytics, and English, हिन्दी and বাংলা throughout. `npm run test:browser` checks each in Chrome ([last run](docs/evidence/test-browser-2026-12-20.txt)). The [full guide](docs/guide.md) and the [engineering notes](docs/engineering-notes.md) describe them.

## Credits and licence

MIT licence ([LICENSE](LICENSE)). Fonts, libraries, data sources, research and AI tools are listed in [CREDITS.md](CREDITS.md).
