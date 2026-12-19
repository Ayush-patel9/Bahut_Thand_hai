# Local release evidence · 19 December 2026 IST

The Chrome captures use fictional demo records from the clean-checkout release candidate. They show only the app viewport. Workspace fragments, account identifiers, credentials, CSV rows with IDs, browser profiles and network traces are excluded.

| Check | Evidence |
| --- | --- |
| Responsive overview | [Desktop 1280 px](desktop.png), [tablet 820 px](tablet.png), [phone 360 px](mobile.png) |
| Navigation | [Collection points](collection.png), [shelter requests](requests.png), [pickups](pickups.png), [activity](activity.png) |
| Before the race | [Read-only +12 donation preview](preview.png) |
| Competition | [Two real browser sessions, losing browser and next task](race.png), [demo race showing both outcomes](demo-race.png) |
| Reallocation | [6/8/0 review](review.png), [committed handoff](changed.png) |
| Final state | [6/8/10 recorded receipts](receipts.png), [two-sweater request](draft.png) |

## Verification summary

A fresh remote clone at `5a20428` ran `npm ci` and `npm run dev` with a cleared inherited environment and a temporary home. The full demo passed against that clone's Vite and ExtendDB servers. The release candidate was then applied in that checkout. The final regression ran with the same isolation.

| Command or check | Result |
| --- | --- |
| `npm test` | 21 passed on in-memory ExtendDB |
| `WARMROUTE_STORAGE=file npm test` | 20 passed, one DynamoDB-only expiry test skipped |
| `node scripts/warmroute-checks.mjs` | 110,250 valid and 63,000 out-of-scope arithmetic combinations |
| `node scripts/local-checks.mjs` | Four HTTP acceptance scenarios passed per adapter |
| `npm run package:aws` | Production Vite build and Lambda packaging passed |
| `node scripts/browser-checks.mjs` | Two isolated browser profiles. 200/409, one 14-unit claim, 6/8/10 receipts, two sweaters still needed, no negative inventory, old receipt rejection, stale edits, partial returns, preview immutability, CSV and all five views |
| `sam validate --lint --region ap-south-1` and `sam build` | Passed with SAM CLI 1.175.0 |
| `node scripts/package-checks.mjs` | Tested API Gateway-shaped events, JSON enforcement, demo-only creation, assets and conditional writes into local ExtendDB |
| Read-only AWS preflight | No configured profiles. STS had no credentials. No public URL yet. |

## Seven-commit review

| Commit | Review and outcome |
| --- | --- |
| `a9a11dd` | Traced holds, net stock used, returns and replay through both stores. Forced-write races and the limited-room and zero-receipt scenarios passed. Added expiry enforcement for reads and conditional updates. |
| `b40f8a5` | Checked split confirmation, stored legs, retired receipt IDs and lineage export. Added versioned stock edits and fixed the Activity view's stray pickup-filter banner. |
| `d0afa19` | Checked the detached planner against fresh state and confirmed the 21/15 preview produced no version change. Compared the draft with the final actual two-unit shortage. |
| `e384e45` | Used separate browser contexts and independently submitted the same claim. Checked that the offer appears on the losing side and that accepting it requires confirmation. |
| `bfd55a0` | Replayed the committed-but-lost response and the pre-commit network failure. Verified stale snapshots and delayed responses during workspace switches. |
| `224e510` | Ran clean-clone tests across adapters, checked the bounded item shape and rejected an update to an expired demo. |
| `5a20428` | Followed the documented setup and demo. Updated the report, AWS decisions and exact contest voiceover with release evidence. |

Remaining boundaries include editable demo links, best-effort public throttling, bounded action replay, synthetic test data, and a local smoke test of the SAM package. The [AWS review](../aws.md) describes the pending live checks.
