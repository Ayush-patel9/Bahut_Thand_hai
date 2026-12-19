# WarmRoute concurrency, recovery and scale QA report

Task 8 from the team handoff. Everything below ran against fresh synthetic private drives on a loopback server. No AWS account, profile or deployed stack was used.

- **Run date:** 19 December 2026 IST, branch `feature/stress-concurrency-tests`, based on `codex/complete-warmroute` (`6ad0496`).
- **Machine:** Linux 7.0, Node 24.16.0, 8-core laptop. The server, the ExtendDB emulator and the load generator share one machine, so absolute latencies are pessimistic for the emulator and optimistic for the network.
- **Raw data:** [stress-results-full.json](stress-results-full.json), written by `npm run stress`.

## Commands

| Purpose | Command | Time |
| --- | --- | --- |
| Full QA run, both storage adapters, writes the JSON above | `npm run stress` | about 70 s |
| Small stable profile used by GitHub Actions | `npm run stress:ci` | under a minute |
| One adapter, custom seed, custom output | `node scripts/stress.mjs --profile full --storage extend --seed 11 --json out.json` | |
| Capacity review of the stored document only | `node scripts/stress-capacity.mjs` | 1 s |
| Existing 50-claim replay | `node scripts/local-replay.mjs` | 3 s |
| In-process regressions, including lost acknowledgements | `npm test` and `WARMROUTE_STORAGE=file npm test` | 5 s |

The runner exits with code 1 if any invariant fails. It reports latency percentiles but never asserts on them. `--storage file` uses the single-process file adapter. `--storage extend` starts an in-memory ExtendDB table, which performs real DynamoDB conditional writes.

## Invariants checked after every scenario, and during the churn run

Stock available is never negative, never above the logged total and always equals total minus shipped-and-not-returned units. A request is never over-committed unless an in-transit surplus is flagged. Every delivered or return leg satisfies received + returned + unaccounted = quantity. No duplicate pickup or activity IDs. In the churn scenario these run on live reads every 40 ms while eight workers write.

## Scenarios, dataset sizes and results

All 205 checks per adapter passed in the final run (410 in total). Sizes shown are the `full` profile. The `ci` profile uses about a third of each.

| # | Scenario | Dataset | Expected | Observed |
| --- | --- | --- | --- | --- |
| 1 | Existing replay | 2 stocks, 2 shelters, 50 claims | one 200, 49 clean 409s, 60 of 60 delivered | passed |
| 2 | Indivisible bundle race | 100 volunteers, one 40-unit lot and request, run twice (shared stale plan version, then each volunteer re-reads first) | exactly one reservation | 1 winner and 99 clean 409s both times. One pickup of 40, stock available 0 |
| 3 | Partial pool | 100 volunteers retrying like the app. Stock 40 claimed 1 unit at a time. Stock 42 claimed 5 units at a time | claimed units equal stock, never above | 40 of 40 across 40 winners. 42 of 42 across 9 winners (eight of 5 and one of 2). Stock available 0. Every volunteer ended with a claim or a sold-out answer |
| 4 | Claims against edits | 12 volunteers claiming 5 each while a shelter cuts its request 60 → 45 → 30, and a coordinator edits stock 60 → 50 and adds a lot | no claim survives above the reduced request | request 30, reserved 30. All edits returned 200. Invariants held |
| 5 | Lifecycle | 6 volunteers, 2 shelters, 60 units | each path accounts every unit once | see below |
| 6 | Randomised churn | 8 workers, about 400 planned operations, seed 7: claim, collect, release, deliver (partial), return, edit request | only 200, 400, 403, 409. Invariants on every live read | 162 operations on file (97 × 200, 65 × 409) and 145 on ExtendDB (56 × 200, 89 × 409). 10 and 35 live invariant reads |
| 7 | Interrupted writes | 50 `add-stock` writes dropped 0–4 ms after sending and resent after reconnecting, plus a cut-off claim retried three times | each action present exactly once | 50 of 50 lots once, no duplicate events. The cut-off claim produced one pickup |
| 8 | Access matrix | 2 drives, 6 roles, 30 assertions | every forbidden call refused | passed. See below |
| 9 | Write contention | 10, 20 and 50 simultaneous valid writes to one drive | no lost or phantom write. No valid write rejected up to 20-way | acknowledged equals stored in every case. 0 rejections at 10, 20 and 50 on ExtendDB after the fix |
| 10 | Inventory growth | 0 → 60 stock and 60 request entries per drive, 20 reads per step | response time reported | see below |

### Lifecycle paths (scenario 5)

Expiry restored 10 units exactly once and produced one `expire` event despite 20 concurrent readers. A late collect on the expired reservation returned 409. Another volunteer could not release the owner's pickup (403). After the owner released, five volunteers raced for the freed stock and exactly one won. After collection, the shelter cut its request to 0, the coordinator proposed a return, the driver accepted, and a `return_due` leg held all 60 units. Three concurrent retries of one return credited 25 once. A return of 61 returned 409. The final return restored 60 of 60 and closed the leg. For a partial delivery, four concurrent identical receipts all answered 200 and recorded 8 of 12 once. Receipts with other counts were refused because the driver code is spent. Two concurrent cumulative returns of 1 credited one unit. The shelter still needed the 4 missing units until returns were recorded.

### Access matrix (scenario 8)

Coordinator and shelter reads of their own drive succeed. A coordinator or volunteer from another drive, an anonymous caller and a forged token all get 403 on reads and writes, and the intruder write left no data behind. Volunteers cannot add stock, edit requests, invite, record receipts or return items. A second volunteer cannot collect or release a foreign pickup. Shelters cannot claim, add stock, invite or edit another shelter's request. A wrong driver code is refused. `expire` is refused for every role. Driver codes are hidden from shelters and other volunteers. Unknown and malformed drive IDs return 404, GET on the action route 405, an oversized body 413, a non-JSON content type 415 and a missing ID 400.

### Response times as inventory grows (scenario 10, milliseconds)

| Entries per register | View size | Read p50 / p95, file | Read p50 / p95, ExtendDB |
| --- | --- | --- | --- |
| 0 | 0.3 KB | 0.4 / 0.5 | 1.4 / 1.7 |
| 15 | 19.8 KB | 1.0 / 1.4 | 3.5 / 4.6 |
| 30 | 39.3 KB | 2.7 / 4.5 | 5.2 / 6.5 |
| 45 | 50.1 KB | 1.9 / 2.2 | 7.0 / 8.0 |
| 60 | 60.9 KB | 3.7 / 6.3 | 8.2 / 10.7 |

Adding an entry took 2.7 ms p50 (file) and 12 ms p50 (ExtendDB). Under contention on ExtendDB, 100 simultaneous claims took 200 ms p50 for a shared stale version and 895 ms p50 when every client read first. The 50-way write burst finished in 0.85 s on ExtendDB (26 ms on the file adapter).

## Defects found and fixed on this branch

1. **Activity and action-ID history grew without limit.** The documentation promises the newest 60 events and 240 action IDs, but `server/domain.mjs` kept everything. Measured with one lot edited repeatedly: 30 KB after 100 actions, 295 KB after 1,000 and 590 KB after 2,000. The 350,000-byte guard would therefore refuse every further write, permanently, after about 1,190 actions on any drive. Now bounded: the document plateaus at 25 KB. `server/resilience.test.mjs` and the capacity review guard it.
2. **Valid writes failed under contention.** `server/api.mjs` retried a lost conditional write five times with no pause. On ExtendDB, 14 simultaneous valid writes lost 7 of them with "Another update arrived first". After raising the limit to 14 attempts with random exponential backoff, 14-way, 20-way and 50-way bursts lose none. Every retry still re-reads the drive and repeats the version-conditional write, so a change can never apply twice. The change does not touch the stored data format, conditional writes or inventory totals.

## Storage limits

| Dataset | Stored JSON | Headroom to the 350,000-byte guard |
| --- | --- | --- |
| Every documented cap, ordinary text | 175 KB | 175 KB |
| Every documented cap, worst-case 3-byte UTF-8 text | 262 KB | 88 KB |
| Invitations | 154 bytes each | about 1,150 fit in an otherwise full drive |

At every cap, building the view took 1.4–2.3 ms and applying a change about 1 ms. DynamoDB's 400 KB item limit is also respected. The document cannot reach it because the 350,000-byte guard rejects first.

## Unresolved risks

1. **Claims are serialised by the plan-version gate.** A claim must carry the current workspace version, so each round admits one winner. With 100 volunteers retrying for a 40-unit pool, ExtendDB needed 2,459 conflicts and up to 36 rounds, about 39 s in total. The file adapter took 0.6 s. This is safe, with no oversell in any run, but slow for a large crowd. A server-side rebase for claims whose offer is still available would fix it. It changes claim semantics, so it needs the team's decision.
2. **No AWS evidence.** ExtendDB reproduces conditional writes but not DynamoDB throttling, Lambda cold starts or timeouts, or API Gateway behaviour. The template limits bursts to 20 requests, which matches the 20-way case tested here. The 50-way case is beyond what the deployed stage admits. A DynamoDB throttle would surface as the generic 500.
3. **Network interruption coverage.** Client aborts mid-request and a store that saves but fails to answer (and the reverse) are tested. A server process killed mid-write, a Lambda timeout and partial-response truncation are not.
4. **Retry window.** Only the newest 240 action IDs are remembered. A creating action retried after that is refused (409, record ID in use). A delivery or return retry is idempotent by state. A very late retry of an edit could re-apply an old value over a newer one.
5. **Invitations are never pruned or revoked**, so a long-lived drive loses room at 154 bytes each.
6. **Reopen versus expiry.** In private drives a reservation expires at its pickup cutoff and reads release it first, so a missed pickup can be reopened only before the cutoff has passed. This was read from the code. The reopen path was not stress-tested.
7. **Public demo drives are not covered.** Every scenario uses private role-based drives. Public demo links are open to everyone by design.
8. **Latency figures** come from a single shared machine and show the shape of the cost, not production capacity.

## Addendum: integration review (tasks 1, 2, 3 and 8 merged)

Re-running the capacity review on the merged code found that incident reports (task 1) were capped at 40 with up to eight events and 160-character notes each. At every cap with worst-case text that pushed the document to about 399 KB, past the 350,000-byte guard and almost at DynamoDB's 400 KB item limit. The cap is now 20 reports. With ordinary text the full-cap document is about 218 KB. With every field of every record at its maximum in 3-byte characters it is about 396 KB: the guard would refuse further writes with a clear message, and the database limit is still not reached. `scripts/stress-capacity.mjs` asserts both bounds. Resolved reports still count toward the cap until archiving exists (handoff task 5).

Alerts (`note:` items) and live positions (`loc:` items) are separate items, so they do not change these figures. The merged suite passes `npm test` (76), `WARMROUTE_STORAGE=file npm test` (75 with one skip), `npm run stress:ci`, the local HTTP checks and every browser check.

### Addendum: directories (task 4)

With 40 shelters and 40 volunteers added, the ordinary-text document at every cap is about 242 KB (guard 350 KB). The synthetic worst case (every field at its maximum in 3-byte characters) is about 445 KB. It cannot be stored: the API refuses any write that would take the document past 350,000 bytes, so the capacity script now only asserts the ordinary-text bound and reports the ceiling. The earlier incident-cap reduction (40 to 20) is still worthwhile because it keeps real drives further from the guard.

### Addendum: bulk imports and archive (task 5)

Imports raise the ceiling on records, so the capacity model now holds 60 active plus 60 archived entries of each kind, 20 import records, a full catalog, 40 shelters and 40 volunteers. With ordinary text that document is about 292 KB against the 350 KB guard. The worst synthetic case (every field at its maximum in 3-byte characters) is about 600 KB and can never be stored: an import that would cross the guard fails as a whole and leaves the workspace untouched, which `server/records.test.mjs` exercises with a document built near the limit.

### Addendum: archiving incident reports (follow-up to tasks 1 and 5)

Task 1 left resolved reports counting toward the 20-report cap until archiving existed, and task 5 added archiving only for stock and requests. A drive that had filed 20 reports therefore could never file another, even though the error message said to archive older ones. Coordinators can now archive and restore resolved reports. The cap is 20 active reports, with a total ceiling of 40 including archived ones. The state machine (reported, investigating, resolved) never produces more than three events per report, so the server now enforces three, not eight, and the capacity model uses three.

With 20 active and 20 archived reports at maximum note length, plus every other documented cap and the analytics timestamps added in task 6 (`createdAt`, `loggedQuantity`, `claimedAt`, `collectedAt`), the ordinary-text document is about 313 KB, leaving about 37 KB under the 350,000-byte guard (about 250 more invitations). A 60-report ceiling was tried first and left only 12 KB once the task 6 timestamps were modelled, so it was lowered to 40. `node --test server/incidents.test.mjs` covers the active cap, archive permissions, refusal for open reports, idempotent retries, unchanged balances, restore beyond the cap and the 40 total. `scripts/incident-checks.mjs` archives from the keyboard and restores in Chrome.

### Addendum: analytics and demand forecasting (task 6)

Analytics are computed per request and never stored, so they add no stored bytes beyond the new timestamps (`createdAt` and `loggedQuantity` on stock, `receivedAt` on pledges, `claimedAt`, `collectedAt`, `missedAt` and `expiredAt` on pickups). Those are modelled in `scripts/stress-capacity.mjs`. A fully loaded drive is about 313 KB with ordinary text, inside the 350,000-byte guard. Building the report for the four-week sample drive (about 60 pickups) takes a few milliseconds. The access matrix now also checks that only the drive's coordinator can read `/analytics` (volunteer, shelter, another drive's coordinator and anonymous callers get 403) and that a reversed date range is refused with 400, on both storage adapters.

Open risk: the 180-pickup cap prunes the oldest released reservations first, so a long-running drive's expiry counts become a lower bound. The report says so in its notes.

### Addendum: review of tasks 1 to 6 before task 7

A full pass over the completed tasks found four defects, each now fixed with a regression test:

- **Imports (task 5).** Impossible deadlines such as `31/02/2027 10:00`, `2027-02-29` or `25:00` were rolled forward by `Date.parse` into a different real date. They are now refused with the row number. Test: `impossible calendar dates and clock times are rejected…` in `server/records.test.mjs`.
- **Reassignment (task 4).** Moving the pickup time during a reassignment left the old arrival estimate in place and did not check it against the shelter's deadline. The estimate now moves with the pickup time and a late arrival is refused. Test: `moving the pickup time on a reassignment…` in `server/directory.test.mjs`.
- **Notifications (task 3).** Alert text showed raw UTC timestamps (`2026-12-21T12:30:00.000Z`). It now reads `21 Dec, 6:00 pm IST`. A volunteer whose access a coordinator had paused still received alerts and pushes on their device. Paused members are now skipped. Test: `change alerts write times in IST, and a paused member gets no alerts or pushes` in `server/notifications.test.mjs`.
- **Build.** The main bundle was over Vite's 500 kB warning. React and Leaflet now ship as separate long-cached chunks (main bundle about 216 kB). The service worker picks them up from `index.html`, so offline loading is unchanged.

All of `npm test` (112), `WARMROUTE_STORAGE=file npm test` (111 plus one DynamoDB-only skip), `npm run build`, `npm run package:aws`, `npm run stress:ci` (304 checks), `scripts/local-checks.mjs`, `scripts/local-replay.mjs` and `npm run test:browser` pass.

### Phase 7 handoff review

- **Live routing.** Dispatch now shows volunteer, pickup, shelter and proposed-stop markers. It flags an ETA past the pickup cutoff or shelter deadline. The browser checks cover a failed first position update, reconnection, stale positions and the OSRM fallback. The server checks cover access, trip expiry, deactivation and route changes.
- **Analytics.** A reroute counts as one original claim, while accepted quantities follow each completed leg. Geographic shortages compare compatible sizes. The report distinguishes missing history from zero and blocks export while the current filters are awaiting a result. Tests cover corrected and rerouted receipts, sample labelling, CSV and PDF, forecast scenarios and private-drive access.
- **Defensive review.** Checked role and drive boundaries, passkey challenges, receipt-code lifecycle, live location retention, notifications and browser storage. The review added a stricter passkey challenge check, rotates receipt codes on reassignment, clears private views upon access denial and restricts push navigation to the app origin. The public package advisory check reported zero findings. The review used the source-first guidance from the [Cloudflare security audit skill](https://github.com/cloudflare/security-audit-skill/tree/ff8913ca900023b4b50b7d0db54fb9c321d7d29f).

The review branch passed 114 tests with ExtendDB, 113 with file storage (one DynamoDB-only test skipped), the Chrome browser suite and 422 full stress checks. The packaged Lambda was exercised locally with ExtendDB. Live AWS and real Web Push delivery remain outside this local verification.
