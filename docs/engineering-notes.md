# WarmRoute engineering notes

These notes record how WarmRoute works and why: the data contract, the write rules, the planner, storage, deployment and the checks. The [README](../README.md) is the short version and the [full guide](guide.md) covers every screen. The sections from **Snapshot** to **Shared-demo scope** were first written at commit afc6f81 for the 24-sweater demo. Their rules still hold. Where the code has changed since, the text says so.

## Current state, 20 December 2026 IST

| Field | Value |
| --- | --- |
| Branch | `release/winter`. The release gate precedes the merge to `main`. |
| Opening drive | `/?new=story` opens the 20-blanket story. Two volunteers race for one load, Seva's need drops from 20 to 12, the driver accepts the change on the phone, and the passbook tally reads 20 of 20 after every step. `/?new=demo` opens the bigger sample drive with the 24 sweaters described below. |
| Passbook | Every accepted change writes the drive and one ledger line in the same transaction ([server/ledger.mjs](../server/ledger.mjs)). `GET /api/workspaces/<id>/ledger` returns the lines and the tally. |
| Write rule | A lost conditional write is read again and retried up to 14 times with random exponential backoff. After that the API answers 409 with `retry: true`, and the browser may send the same action ID again. |
| Following changes | The browser sends `?known=<version>` every 2 seconds while the drive changed in the last 10 minutes and every 15 seconds otherwise, and stops while the tab is hidden. The server answers `{"unchanged": true}` when nothing moved. |
| Deployment | Verified locally with SAM CLI and ExtendDB, then deployed to `ap-south-1` and checked live on 20 December 2026 at commit `604e5c0` ([live check](evidence/live-2026-12-20.json)). See [Deployment](#deployment). |
| Tests | `npm test` 156 of 156 pass. `WARMROUTE_STORAGE=file npm test` 155 pass and 1 skips (the DynamoDB expiry test). `npm run test:browser` 41 checks pass. `npm run check:story` 8 checks pass. `npm run stress:ci` 304 checks pass. |
| Driver's yes | A proposed change of plan records what it rests on: the run and every shelter's need for the same item. The driver's yes still applies after unrelated changes (another item claimed, an expiry) if those are unchanged and the change gives exactly the legs the driver was shown. Otherwise it is refused with 409 and the coordinator proposes again. |

### Release safeguards

A driver can enter a whole count up to the reserved quantity. The difference moves from held to `notfound`, stays unavailable on the lot and reopens the corresponding shelter need. Counting zero releases the run. A later `edit-stock` with `found` restores physical stock without changing the original total. Multiple expiries are committed in a single version. A passkey save retries unrelated changes only while the verified membership is unchanged. Restricted passbook views hide shelf balances because those views omit other users’ movements.

See [the verification log](evidence/verification.txt) and [recording evidence](evidence/recording.json). New browser checks cover all three languages, including tablet and phone layouts, the count, a withdrawn change, and printed QR codes.

## Branch integration

`main` now carries handoff tasks 1 to 6 and 8 in one linear history: receipt corrections and incidents, live tracking, notifications, directories, bulk imports, the stress suite, incident archiving and analytics with forecasting (branches `feature/delivery-corrections-incidents`, `feature/live-tracking-routing`, `feature/notifications`, `feature/stress-concurrency-tests`, `integration/tasks-1-2-3-8`, `feature/directories`, `feature/bulk-imports`, `fix/incident-archiving` and `feature/analytics-forecasting`). Task 7 (languages and accessibility) came from `feature/languages-accessibility` and is described in the section [Languages and accessibility](#languages-and-accessibility). The sections below this one up to the team handoff describe the shared judging demo as released at commit afc6f81. For private roles, QR receipts, field tools, passkeys and the 60-blanket scenario, use the [current branch guide](guide.md#run-a-private-drive). The default SAM configuration only creates expiring demos. Local private drives use separate role invitations. All of this work is on `release/winter`.

## Snapshot

| Field | Value |
| --- | --- |
| Product | WarmRoute, a shared winter donation coordination workspace |
| GitHub repository | [Ayush-patel9/Bahut_Thand_hai](https://github.com/Ayush-patel9/Bahut_Thand_hai) |
| Source baseline | `main` at `019b12cf56215b1c7dc97651c29550f3a3dff73f`, “Record actual deliveries and returned stock” |
| App package | `warmroute` 1.0.0, MIT licence, JavaScript ES modules, Node.js 22+ |
| Intended users | Coordinators and volunteers running a small winter donation drive, especially student-led groups |
| Hackathon context | Winter Hacks “Blanket Run” challenge |
| Handoff scope | Release review covers the seven implementation commits from 019b12c through 5a20428 and the hardening changes in this checkout. |

WarmRoute helps a drive turn donated stock into recorded shelter deliveries. Coordinators log stock and shelter needs, then use the suggested delivery plan to reserve specific quantities for pickup. Volunteers are represented by a name or alias entered during the claim. The workspace can recover a missed pickup, account for a short or failed delivery, and put physically returned items back into available inventory.

The core workflow is **log stock and demand → review the plan → claim a bundle → collect → record what actually arrived → record physical returns when applicable**. More than one browser can edit a workspace. The server commits stock and demand changes together and revalidates competing writes, so two volunteers cannot take over the same open pickup.

The baseline has a working React frontend, HTTP API, local persistence, automated domain and API tests, and an AWS SAM deployment template. Local checks passed during this handoff. A live AWS deployment and hackathon submission are outside the evidence in the repository.

## Problem and design context

The original handoff connected the idea to Goonj's collection-point and partner-reported-needs handoff. WarmRoute models the handoff with batches of stock, shelter requests, and pickup reservations. Demo sites, volunteers, and quantities are fictional. The original handoff compared Blanket Run with the other five Winter Hacks ideas. Blanket Run was selected as a workflow that can run end to end on seeded or coordinator-entered data, with overlapping reservations as a concrete engineering challenge. The other ideas introduce dependencies such as private invitations, seating constraints, train data, air quality station coverage, or mixed-language transcription. [Winter Hacks brief](https://www.wemakedevs.org/aws/winter#ideas), [Goonj winter campaign FAQ](https://goonj.org/wp-content/uploads/2023/11/ODZ-FAQ-2023-1.pdf)

The project combines priority, delivery deadlines, and proportional coverage when supplies are scarce. It also treats an uncollected pickup and a short delivery as two different inventory situations. Before collection, a missed pickup's reservation can be handed to another volunteer or freed at the source. After collection, undelivered items stay unavailable until their physical return is recorded. The original handoff cited work on humanitarian delivery priorities, equitable donation allocation, and volunteer backup planning as design context. [Aid delivery priorities](https://doi.org/10.1111/poms.12110), [Equitable donation allocation](https://doi.org/10.1016/j.ejor.2018.02.017), [Volunteer dispatch and backup planning](https://doi.org/10.1609/AAAI.V34I08.7051)

## How to run and use it

```sh
npm ci
npm run dev
```

Open `http://localhost:5173/`. Vite serves the frontend on loopback and proxies `/api` to the Node server at `127.0.0.1:8787`. The first visit with no saved workspace creates a demo. Use **Share → New blank workspace** to start from zero or **Share → New demo** for a fresh sample. New workspaces get new IDs. Existing workspaces can still be opened through their links.

For a real drive, log a batch per collection point, locality, and item. Add each shelter's requested quantity, priority, and optional deadline. On **Overview → Delivery plan**, choose a suggestion, enter a volunteer and pickup cutoff, and confirm the quantity. Manage the handoff from **Pickups**. Use **Activity** to review recent changes and **Pickups → Export CSV** to download the pickup ledger.

### Screens and user actions

| Surface | What it does |
| --- | --- |
| Overview | Shows available items, requests with units left to assign, active pickups, and actual items delivered. Alerts link to pickups that are missed, open for takeover, or have items still to account for. The page also shows the first four shelter needs, each with delivered/reserved coverage, and the latest four activity events. |
| Delivery plan | Lists suggested quantities by collection point and shelter, with priority, locality match, deadline, and shared-shortage indicators where applicable. Filter by item and claim all or part of a suggestion. The demo race defaults to the first filtered suggestion and lets the user choose another visible row. |
| Collection points | Lists batch records. Search by name, locality, or item. Add a batch or edit its total quantity. A collection point can appear in multiple records. Dashboard point counts group by the exact name and locality pair. |
| Shelter requests | Lists records ordered by priority and deadline. Search by name, locality, or item. Add a request or edit total quantity, priority, and deadline. See delivered, reserved, remaining to assign, remaining outside the plan, and on-time delivery quantities. |
| Pickups | Search by volunteer, collection point, shelter, or item. Filter by display status. Missed, reopened, and unreconciled rows sort ahead of other rows. Actions depend on status and include release, collect, reopen, takeover, free reserved items, record delivery, and record return. |
| Activity | Displays the latest retained stock, request, and pickup changes, newest first. Events store a message, action kind, and timestamp. |
| Share and workspace picker | Copy the current workspace URL or create a new demo or blank workspace. The sidebar shows the active storage adapter. |
| Demo race dialog | Sends two actual API requests concurrently, using separate IDs and two volunteer names. Can target a fresh suggestion or a reopened pickup. Displays accepted, blocked (HTTP 409), or request failed. The accepted request changes the demo workspace. |

The supported items are **Blankets, Jackets, Sweaters, and Winter kits**. Request priorities are **Urgent, High, and Normal**. New stock and requests require a name, locality, item, and positive whole quantity. The edit dialog preserves the record's name, locality, and item. Use the main **New entry** menu or the relevant registry to add a record.

### Workspace sharing, refresh, and CSV

The workspace ID is read from `#workspace=<uuid>` in the URL, with `localStorage['warmroute-workspace']` as a fallback. The browser saves the chosen ID to both after loading or creating a workspace. Sharing works between browsers that can reach the same server and storage. Anyone with a demo ID can read and edit the demo. Private drives require a role credential. A new demo is offered if the stored workspace cannot be loaded.

After a successful write the UI uses the returned workspace view. Other browsers refresh every 15 seconds while visible, on window focus, on becoming visible, or using the refresh button. The client ignores responses for a different active workspace and lower-version responses. Equal-version snapshots are compared using the server's `checkedAt` timestamp because deadline and missed-pickup flags can change without a write. Business views are in client state and the workspace fragment identifies only the workspace.

The browser generates `warmroute-pickups.csv` from the entire current pickup snapshot, regardless of registry filters. Its columns are Volunteer, Item, Quantity, Collection point, Shelter, Status, Updated at (UTC), Pick up by (UTC), Needed by (UTC), Received by shelter, Returned to collection point, and Still to account for. Six additional columns follow in order — Pickup ID, Change ID, Previous pickup ID, Original request ID, Leg and Display status. A return leg leaves Shelter, Needed by and Received by shelter blank. The original request ID preserves its history. An open pickup exports a blank volunteer field. The export uses stored status values, so a derived “Pickup missed” still exports as `claimed`, and a partial or zero delivery exports as `delivered` with its actual count. Rows are quoted with doubled embedded quotes, use CRLF and a UTF-8 BOM, and prefix formula-like cells to limit spreadsheet interpretation.

## New workflows

### 1. Change a collected load

Choose **Pickups → Change delivery** on one original in-transit row. The shelter edit form also links eligible loads when the new total would fall below current commitments. Save priority or schedule changes separately. A coordinator verifies the revised quantity with the original shelter, confirms capacity with any alternate and verifies the trip and suitability with the driver. The confirmation checkbox records an operator assertion only.

For a selected quantity Q with D already received and R reserved including this load, the minimum is D + R − Q. A valid total T is at least that minimum and strictly below D + R. Keep T minus the minimum. Send the smaller of the surplus and the chosen alternate's actual remaining room. Hold the balance for return. With 12 on board, four received and three other commitments, the minimum is seven. T = 10 with five places yields 3 kept, 5 sent and 4 due back. Six would contradict other commitments.

The dialog shows eligible destinations in the existing request order. Exact item, positive uncommitted room and a distinct shelter are required. Matching trimmed, lowercased name and area pairs are excluded. Confirm ambiguous sites manually. Suggestions can move when actual commitments change. The review uses the same reducer on a detached view and flags changed suggestions. A read before confirmation checks the version and time-sensitive plan. The API validates the version and recomputes quantities on its current snapshot.

| Sweater ledger | Seva requested / held / received | Asha requested / held / received | Available | Due back | Gap beyond plan |
| --- | --- | --- | ---: | ---: | ---: |
| Fresh suggestions 14 and 10 | 28 / 0 / 0 | 20 / 0 / 0 | 24 | 0 | 24 |
| Both claimed, first 14 collected | 28 / 14 / 0 | 20 / 10 / 0 | 0 | 0 | 24 |
| Confirm total 6 and send 8 to Asha | 6 / 6 / 0 | 20 / 18 / 0 | 0 | 0 | 2 |
| Record receipts 6, 8 and 10 | 6 / 0 / 6 | 20 / 0 / 18 | 0 | 0 | 2 |
| Separate limited-room run, Asha total 13 | 6 / 6 / 0 | 13 / 13 / 0 | 0 | 5 | 0 |
| Same run after cumulative 2, 2, 5 | 6 / 6 / 0 | 13 / 13 / 0 | 5 | 0 | 0 |
| Separate cancellation, total 0 with no alternate | 0 / 0 / 0 | 20 / 10 / 0 | 0 | 14 | 10 |

The rows represent observed synthetic scenarios. In the first run an outside group covered 22, reducing the request only. Zero sweaters had been received at the split. With revised demand fixed at 26, an unchanged trip could have delivered 6 + 10 with eight due back. The three actual demo receipts total 24. The comparison assumes no second trip. The alternate's 10-unit claim stays with the second volunteer. In the limited-room browser run a subsequent zero receipt on the three-unit leg reopened its need.

### 2. Explain the current shortage

**What the drive needs** groups the plan by exact item. Open the gap to copy a checked-time collection message with an optional point name. The draft omits shelter details, volunteers and the workspace URL. A zero gap disables this action. Ready units open filtered suggestions. Help opens missed and open rows. Outstanding returns open matching pickups with totals by original stock batch. The four counts are separate. A short receipt can both reopen a shelter need and produce an outstanding return. Fresh Umeed has 12 received, eight reserved needing help and 15 assignable, with zero additional jackets needed under that plan.

### 3. Preview a donation

Choose **What if we collect more?** beside a positive gap. Pick a real batch and add a hypothetical integer from one through 999 minus its logged total. A full batch cannot take an increase. The browser's `previewStock` uses a detached stock array and the same pure `workspaceView` as the API, with the captured server check time and version. This design needs no preview endpoint. It compares request IDs, shows source allocations, receipts, reservations and changes to the gap. No write, action ID, TTL update or activity event occurs. A fresh demo with 12 additional sweaters would shift 14/10 to 21/15 and the gap from 24 to 12. Closing discards the change. Log any actual receipt through the usual stock entry.

### 4. Give the other volunteer a choice

On a claim or takeover conflict the client fetches the latest view and explains the server reason. It prefers a different open same-item pickup, then a distinct current suggestion in planner order. A future cutoff must fit before an upcoming deadline. An empty result says so. Reviewing opens the standard form. Confirmation sends a fresh action. Demo mode runs two actual submissions with separate IDs. A transport problem is reported separately. For an uncertain normal update the client looks for the action in current activity or pickup lineage. **Check and retry** reads again and uses the same payload and UUID. The pending retry is in memory. On reload check the ledger before manually resubmitting.

## Pickup lifecycle and accounting

| Action | Starting condition | Result |
| --- | --- | --- |
| Claim | Eligible stock–request match with sufficient suggested quantity | Creates a `claimed` pickup and reserves both stock and demand. |
| Mark collected | `claimed`, including a missed claim | Advances to `in_transit`. Reservation remains in effect. |
| Release | `claimed` | Advances to `released`. Frees inventory and reopens demand. The UI offers direct release before a cutoff is missed. |
| Reopen pickup | `claimed` and pickup cutoff has arrived | Changes to `open`; the same items remain held for the same shelter. The row becomes available for takeover. |
| Take over | `open` | Releases the previous row and creates a new `claimed` row for the same stock, shelter, and full quantity, in one write. The new volunteer supplies a new cutoff. |
| Return items to stock | `open` | Changes that row to `released` and frees the reservation. This is for stock that was never collected. |
| Change delivery | Original `in_transit` pickup | Retire the row, create nonzero keep/send legs in transit and a possible `return_due` leg, and update the source request once. |
| Direct physical return | `return_due` | Record cumulative increases. At full quantity the row becomes `returned_to_source`. Both states are excluded from shelter commitments and receipts. |
| Record delivery | `in_transit` | Changes to `delivered` and records received quantity from zero through the shipped quantity. Any shortfall becomes unmet demand immediately. |
| Record return | `delivered` with an explicitly recorded received quantity and outstanding items | Updates the cumulative amount physically returned to the original stock batch. Returns restore only the increase in that cumulative total and preserve the original delivery time. |

A missed pickup is computed when a view is generated. It is a claim with `pickupBy <= now`. Time passing alone does not change stored status or release anything. The UI shows **Pickup missed**, offers **Reopen pickup**, and still allows **Mark collected** if the handoff did occur. A currently claimed pickup is included in the active count even when flagged as missed. Open pickups are shown in a separate attention count.

### Rules that keep inventory consistent

- For each stock batch, **available = logged quantity − sum of shipped/reserved quantities less their recorded returns for all non-released pickups**. Collected and short-delivered items remain committed to their original stock batch until returned.
- For each request, **delivered = actual received on delivered pickups**. **Reserved = the quantity held by claimed, open, and in-transit pickups**. **Remaining = requested − delivered − reserved**. A suggestion has no accounting effect until someone claims it.
- For a delivered pickup, **unaccounted = pickup quantity − received − returned − written off**. For a direct return, unaccounted equals quantity less returned and written off. All other states show zero. Receiving zero closes the pickup as a recorded delivery outcome and reopens the entire quantity of demand.
- **Planned** is the amount the current planner can assign to a request from available stock. **Gap outside the plan = remaining − planned**. **Needs volunteer** counts the reserved quantities on missed or open pickups.
- A request is overdue once its deadline arrives and actual delivered quantity is below the total. On-time units count only delivered pickups recorded at or before its current deadline. Changing a request's deadline can affect historical on-time totals. A return leaves the delivery timestamp intact.
- Edits may reduce totals to zero when nothing is committed. A stock total must cover inventory already used. A request total must cover actual deliveries plus active reservations.
- Older pickups with no explicit `received` field count as fully delivered when their stored status is `delivered`. Missing `returned` defaults to zero. Legacy records also work without a deadline or pickup cutoff. There is no separate migration step for these fields.

## Receipt corrections and incident reports

Coordinators can correct a recorded receipt and anyone with a stake in a delivery can report items that are lost, damaged, rejected or missing. Both features sit on the existing ledger, so no unit is ever counted twice.

### Correct a receipt

On **Pickups**, a coordinator chooses **Correct receipt** on a delivered row. The dialog shows the original receipt and every later change. A correction needs a reason of 3–160 characters and may change the accepted quantity, the inspection result or both.

- The original `receipt` object and the delivery timestamp never change. Each change is appended to `pickup.receiptHistory` with its action ID, actor, role, time, reason, quantities and condition before and after, and the stock and demand effect. Incident resolutions that confirm more received items append to the same history.
- The accepted quantity may not exceed `quantity − returned − writtenOff − units in open reports`. An increase must also fit inside the shelter’s current request total.
- Lowering the count moves units to **still to account for** and reopens the shelter’s demand. Stock never changes, because stock changes only through a recorded physical return.
- The client sends `expectedRevision`, the number of history entries it saw. If another editor saved first the server returns 409 and writes nothing. A retry with the same action ID returns the saved result without a second entry. History is capped at 12 entries per receipt.

### Incident reports

A report is filed from a delivered pickup, or from a return leg, with **Report a problem**. It has a type (lost, damaged, rejected or missing), a quantity and a description of up to 160 characters. Coordinators can file on any pickup. A shelter can file on deliveries to its own request and a volunteer on a pickup it owns.

- A report can cover only units that are not yet received, returned or written off, and not already in another open report. Units therefore belong to at most one open report.
- Status moves from **reported** to **investigating** to **resolved**. Only a coordinator moves it, and each request carries the status it saw (`expectedStatus`). A stale or repeated move returns 409.
- Resolving a report must account for every reported unit once, as `returned`, `received`, `writtenOff` or `stillMissing`. Returned items require confirmation that they are physically back at the collection point and are the only units added to available stock. Received items need the shelter’s confirmation on a recorded delivery and fit only if the request still has room. Written-off and still-missing units stay deducted from stock and are shown separately as **written off** and **still to account for**.
- The resolution stores the stock and demand figures before and after. **Incidents** lists reports with filters for status and type, history and the recorded effect. Overview shows a count of open reports.
- While a report is open, **Record return** and the other quantities on that pickup cannot use its units. Resolve the report instead.
- Role scoped reads: coordinators see every report, a shelter sees reports for its request and a volunteer sees reports it filed or on pickups it owns.
- A coordinator can **Archive** a resolved report from **Incidents** and **Restore** it later (`archive-record` / `restore-record` with `kind: "incident"`). Its outcome is already on the pickup, so archiving changes no balance. Open reports cannot be archived. The **Archived** filter lists them with their resolution and history, and each role still sees its own.
- A drive holds up to 20 active reports and 40 in total, archived ones included. A report's trail is at most three events (reported, investigating, resolved), and the server enforces that bound. A fully loaded drive at every cap stays inside the 350,000-byte guard with ordinary text.

Accounting for a delivered pickup becomes **quantity = received + returned + written off + still to account for**, with open reports a subset of the last term. A return leg closes once returned plus written-off units equal its quantity.

New action types: `correct-receipt`, `report-incident`, `update-incident` and `resolve-incident`. See the [API tables](#http-api).

Limits: items already accepted by a shelter cannot be reported until a coordinator corrects the receipt, because they are not yet unaccounted. Reports cannot be filed while a load is in transit. Written-off units remain part of a lot’s used total, so a lot total cannot be edited below them. Reports are never deleted. Archived reports count toward the 40 total, so a drive that reaches it needs a new drive for further reports.

## Delivery planner

The shared planner is authoritative on the server and rebuilt on every workspace view. It produces allocations for a single item type between specific batch and request rows. The algorithm in [server/domain.mjs](../server/domain.mjs) is deterministic for the same saved state and check time.

1. Compute batch availability and request coverage from the pickup ledger.
2. Sort requests by priority. Within each priority, sort future deadlines first, overdue deadlines second, and undated requests third. Each dated bucket uses ascending deadline. Creation time and ID break remaining ties. Requests whose deadline has just arrived move into the overdue sorting bucket.
3. Consider requests with remaining demand. Group by exact priority, deadline (including null), and item. In sorted group order, calculate how much compatible stock is still unallocated. A batch's allocation is deducted from a temporary balance, so the same units cannot appear in two suggestions.
4. When stock is sufficient, allocate each group's remaining quantities. For a shortage across several tied requests, assign one unit at a time to the request whose resulting proportion of covered quantity would be lowest. Previous deliveries and reservations count toward coverage. Equal ratios go to the earlier request in sorted order. This preserves the proportions as suggestions get claimed in the tested scenario.
5. Within a group, try allocating same-locality stock to each request first, then use stock from other localities. Compare locality text case-insensitively. Prefer the largest remaining compatible batch, then source name, then ID. Locality here is a string match, with no distance or travel-time computation.
6. Return each match as `{ stockId, requestId, quantity, sameArea }`. The workspace view adds per-request planned amounts and indicates when several tied requests shared scarce stock. The API recomputes the plan for a claim and rejects a quantity above the current suggestion.

Pickup cutoffs and shelter deadlines use ISO UTC timestamps with millisecond precision on the API. The frontend accepts and displays scheduling times in the browser's local time and converts form values to UTC. The server requires a supplied cutoff to be strictly in the future. It must be strictly before the shelter deadline when that deadline is still in the future. The UI always requires a cutoff. The API requires one for takeovers and requests with a deadline, and permits a missing cutoff on a direct claim for an undated request. Activity shows relative time for recent changes and uses Indian formatting and the Asia/Kolkata time zone for older date and tooltip displays.

## Demo data and repeatable walkthrough

A fresh demo seeds times relative to creation, so each new demo starts with a missed pickup and future shelter deadlines. It has five batches at three collection points, five shelter requests, four pickup records, and four activity events.

| Stock ID | Collection point | Locality | Item | Logged | Initially available |
| --- | --- | --- | --- | ---: | ---: |
| s1 | North Campus Drive | Civil Lines | Blankets | 84 | 60 |
| s2 | Community Drop-off | Lajpat Nagar | Jackets | 44 | 24 |
| s3 | Neighbourhood Winter Drive | Dwarka | Blankets | 36 | 24 |
| s4 | Community Drop-off | Lajpat Nagar | Sweaters | 24 | 24 |
| s5 | North Campus Drive | Civil Lines | Winter kits | 18 | 18 |

| Request ID | Shelter | Locality | Item and quantity | Priority | Initial deadline |
| --- | --- | --- | --- | --- | --- |
| n1 | Yamuna Night Shelter | Civil Lines | 60 blankets | Urgent | None |
| n2 | Umeed Transit Home | Lajpat Nagar | 35 jackets | High | Two hours after creation |
| n3 | Dwarka Community Shelter | Dwarka | 40 blankets | High | None |
| n4 | Seva Community Home | Saket | 28 sweaters | Normal | Three hours after creation |
| n5 | Asha Night Shelter | Lajpat Nagar | 20 sweaters | Normal | Three hours after creation |

| Pickup ID | Source → request | Volunteer | Quantity | Initial state |
| --- | --- | --- | ---: | --- |
| p1 | s1 → n1 | Ananya | 24 | Delivered |
| p2 | s2 → n2 | Kabir | 12 | Delivered |
| p3 | s3 → n3 | Meera | 12 | In transit |
| p4 | s2 → n2 | Aarav | 8 | Claimed, cut off five minutes before demo creation |

Fresh dashboard totals are **150 available items, five open requests, 127 items to assign, two active pickups (one in transit), and 36 items delivered**. Umeed starts with 12 delivered on time, eight reserved, and 15 still to assign.

1. Create a fresh demo and filter the delivery plan to **Sweaters**. The 24 sweaters split into **14 to Seva** and **10 to Asha**. The gaps are 14 and 10, respectively.
2. Open **Pickups** from the missed pickup alert and select **Reopen pickup** for Umeed's eight jackets. The eight stay reserved for Umeed.
3. Select **Try two volunteers** on the reopened row. Enter a time in the future and before Umeed's deadline. One claim succeeds and the other is blocked. The previous row is released and the new pickup still holds exactly eight jackets for Umeed.
4. On the accepted pickup, choose **Mark collected**, then **Record delivery** and enter **5**. If recorded before the deadline, Umeed's on-time quantity rises from 12 to **17**. Overall 18 jackets are now left to assign to that shelter, three more than before. Collection-point availability stays **24**, with **3 still to account for**.
5. Choose **Record return** and enter cumulative returned quantity **3**. Collection-point availability rises to **27**, the unaccounted count falls to zero, and Umeed still needs 18 jackets. The activity and CSV give a record of the movement.

The original jacket recording outline described a public repository, short writeup, and public or unlisted YouTube demo under three minutes, with AWS shown in the demo. The original deadline reference is Sunday, December 20, 2026 at midnight IST. These are submission notes from the repository. Event timing and submission status were outside the local verification. [Event schedule](https://www.wemakedevs.org/aws/winter#schedule), [Submission rules](https://www.wemakedevs.org/aws/winter/rules)

## Data contract, validation, and concurrency

### Persisted workspace

| Record | Fields |
| --- | --- |
| Workspace | `mode` (`demo` or `empty`), `version` starting at 1, `updatedAt`, arrays `stock`, `requests`, `pickups`, `activity`, and `applied` action IDs |
| Stock | `id`, `name`, `area`, `item`, `quantity` |
| Request | Stock-like fields for the shelter, plus `priority`, `createdAt`, and optional or null `neededBy` |
| Pickup | `id`, `stockId`, `requestId`, `quantity`, `volunteer`, `status`, `updatedAt`, optional or null `pickupBy`, optional `received`, `returned`, `writtenOff`, `receiptHistory` and `revision` |
| Incident | `id`, `pickupId`, `requestId`, `stockId`, `item`, `kind`, `quantity`, `status`, `note`, `reportedBy`, `reportedAt`, `updatedAt`, `events`, and on resolution `resolution` with the quantities and stock/demand effect |
| Activity | `id`, `kind`, `message`, `at` |
| DynamoDB item wrapper | String partition key `id`, top-level `version` for conditional writes, nested `workspace`, and `expiresAt` on demo items |

New stock, request, and first pickup IDs use the initiating action's UUID. Demo rows instead have short seed IDs. Pickup rows reference existing stock and requests by ID. A workspace view sends `mode`, `version`, `updatedAt`, `storage`, `checkedAt`, `stock`, `requests`, `matches`, `pickups`, and `activity`. It augments stock with `available`, requests with `delivered`, `reserved`, `remaining`, `deliveredOnTime`, `needsVolunteer`, `overdue`, `planned`, and `sharedShortage`, and pickups with `missed`, `unaccounted`, `disputed`, `receiptRevision` and `receiptCondition`. Stock also reports `unaccounted` and `writtenOff`. `incidents` is filtered by role. The `applied` array stays server-side.

### HTTP API

| Method and path | Input | Success |
| --- | --- | --- |
| `GET /api/health` | None | 200 with `{ storage }`, reporting the configured adapter |
| `POST /api/workspaces` | `{ mode }`: `demo`, `empty`, `replay` (60-blanket demo) or `history` (four-week synthetic sample) | 201 with `{ id, workspace }` |
| `GET /api/workspaces/:id` | Workspace UUID | 200 with `{ workspace }` |
| `POST /api/workspaces/:id/actions` | `{ id, type, ...fields }`; the body ID is the action UUID | 200 with the current `{ workspace }` |
| `POST /api/workspaces/:id/analytics` | Coordinator or demo drive only. `{ from, to, item, shelter, locality, scenario, weather }`, all optional (see [Analytics and demand forecasting](#analytics-and-demand-forecasting)) | 200 with `{ analytics }`, computed from the ledger and never stored |

| Action type | Fields after `id` and `type` |
| --- | --- |
| `add-stock` | `name`, `area`, `item`, `quantity` |
| `add-request` | `name`, `area`, `item`, `quantity`, `priority`, optional `neededBy` |
| `edit-stock` | `targetId`, `quantity` |
| `edit-request` | `targetId`, `quantity`, `priority`, optional `neededBy`. Omission preserves the stored deadline and null clears it. |
| `revise-run` | `targetId`, integer `sourceTotal` 0–999, explicit `toRequestId` or null, positive integer `planVersion`, literal `confirmed: true`. Unexpected fields rejected. |
| `claim` | `stockId`, `requestId`, `quantity`, `volunteer`, `pickupBy` under the cutoff rules above, optional `planVersion`. The standard claim UI sends the plan version. |
| `claim-reopened` | `targetId` of the open pickup, `volunteer`, `pickupBy`, optional `planVersion` |
| `collect`, `release`, `reopen`, `free-items` | `targetId` of the pickup |
| `deliver` | `targetId`, optional `received`, which defaults to the entire pickup quantity for older API callers. The UI submits an explicit quantity. |
| `return-items` | `targetId`, `totalReturned` as a cumulative count at the original site. Units in open incident reports are excluded. |
| `correct-receipt` | Coordinator only. `targetId` of a delivered pickup, `expectedRevision`, `reason`, and `received` and or `condition` |
| `report-incident` | `targetId` of a delivered or return-due pickup, `kind` (`lost`, `damaged`, `rejected`, `missing`), `quantity`, `note`. The action ID becomes the report ID. |
| `update-incident` | Coordinator only. `targetId` of the report, `expectedStatus`, `status: "investigating"`, optional `note` |
| `resolve-incident` | Coordinator only. `targetId`, `expectedStatus`, `returned`, `received`, `writtenOff`, `stillMissing` summing to the report quantity, `note`, plus `physicallyReturned: true` or `shelterConfirmed: true` when those quantities are above zero |

Workspace and action IDs are validated as lowercase v4 UUIDs. HTTP POST requires application/json. Bodies must be JSON objects of at most 12,000 bytes. Names and localities are trimmed and reject control characters. They have maximum lengths of 80 and 60 characters, respectively. Volunteer names have a maximum of 48. Quantities are integers capped at 999 per entry, with minimums of 1 for new quantities and cumulative returns and 0 for edits and received counts. Request time is nullable, and nonempty timestamps must be canonical UTC strings. Additions are capped at 60 stock records and 60 requests. At 180 pickups, a new pickup can replace the oldest released row if one exists. Activity retains the newest 60 events and ID-based deduplication retains the newest 240 applied action IDs. A lost conditional write is re-read and retried up to 14 times with random exponential backoff before the API answers 409 ("Another update arrived first").

Errors are `{ error: "..." }` with 400 for invalid inputs, 404 for missing workspaces or referenced rows, 405 for unavailable methods on valid workspace routes, 409 for stale or conflicting actions and limits, 413 for oversized requests, and 415 for unsupported content types. The hosted demo default returns 403 for a blank creation request. Unexpected errors produce a generic 500. API responses are marked `no-store`. Health describes configuration and does not read storage.

### Revision wire example

For the fixture's first driver's actual pickup UUID, use the current workspace version. The following identifiers are illustrative.

```json
{
  "id": "7ef182e1-9688-489d-a468-a1d88938c9d1",
  "type": "revise-run",
  "targetId": "672afc5d-4db6-47dc-a1ae-71275b2c8292",
  "sourceTotal": 6,
  "toRequestId": "n5",
  "planVersion": 4,
  "confirmed": true
}
```

The first emitted leg uses the action UUID. The API allocates extra UUIDs once before its retry loop. Each leg carries the original batch, alias and historical cutoff. Its `revision` contains `changeId`, `previousId`, `fromRequestId`, `previousQuantity`, `previousTotal`, `revisedTotal`, `leg` (keep, send or back) and `at`. The browser groups by change ID. Only the original unsplit pickup is eligible. A retired parent command returns 409 even for implicit full delivery. Its ID is protected against reuse while referenced. Replaying a retained action ID returns the current view before validation.

Stock and request edit forms carry the opening `planVersion`. The server checks supplied versions and requires a matching version for requests referenced by revision legs, including the original request. Version or material timing changes invalidate the review. A replacement can prune the oldest released rows at the 180-row cap. Insufficient space fails the whole operation. The API also rejects a changed workspace whose UTF-8 JSON exceeds 350,000 bytes, leaving headroom for the DynamoDB wrapper. Keep the bounded activity and replay windows in mind when investigating a delayed response.

### One write per accepted change

1. Read the workspace snapshot. The DynamoDB adapter uses a strongly consistent read.
2. If the action UUID is still in the applied window, return the current workspace. Otherwise validate and apply the command to a copy of the snapshot, update timestamps and activity, and increment `version`.
3. Write the entire updated workspace conditionally on the stored version. Workspace creation instead requires that its ID is absent.
4. Retry against the fresh snapshot if the version check fails. The API tries up to 14 times with random exponential backoff, then responds with 409 and `retry: true`. A command that has become invalid fails at once during revalidation, without `retry`.
5. Identical delivery counts and identical cumulative return counts also behave as no-ops with different action IDs, subject to the command's state and input rules. A changed delivery count after recording or a lower cumulative return total conflicts.

DynamoDB enforces the version check atomically across independent processes. The local file adapter compares the version and replaces the file synchronously through a temporary file and rename. That adapter is designed for one Node process. The client refreshes on a 409 and closes stale claim, takeover, delivery, and return dialogs. Each new action gets a UUID and uncertain retries reuse it. The API deduplicates retries carrying the same ID. The 25-tap dare retries 409, 429 and 5xx answers with the same action ID ([src/storm.mjs](../src/storm.mjs)). Other screens show **Check and retry**, which resends the same ID. The browser has no persistent action queue. [AWS optimistic locking reference linked by the repository](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/BestPractices_OptimisticLocking.html)

## Architecture and operations

```mermaid
flowchart LR
  Local --> Preview["Shared planner on detached snapshot"]
  Local["Local browser"] --> Vite["Vite dev server"]
  Vite --> HTTP["Node HTTP API"]
  HTTP --> API["Shared API and domain"]
  Cloud["Cloud browser"] --> GW["API Gateway HTTP API"]
  GW --> Lambda["Node.js 22 Lambda"]
  Lambda --> Static["Built React frontend"]
  Lambda --> API
  API --> Store["Storage adapter"]
  Store --> Extend["ExtendDB + SQLite locally"]
  Store --> Dynamo["Amazon DynamoDB on AWS"]
  Store --> File["Optional local JSON files"]
```

- **Development.** `npm run dev` starts ExtendDB through `@extenddb/dev` and initializes the `WarmRoute` table, unless a table is already configured or file mode is selected. It launches the Node API in watch mode and Vite with a strict port, and stops its child processes on shutdown. ExtendDB runs locally and persists to `.warmroute/workspaces.sqlite`. Both ExtendDB and Amazon DynamoDB use the same AWS SDK adapter.
- **File mode.** `WARMROUTE_STORAGE=file npm run dev` skips automatic ExtendDB startup. With no `WARMROUTE_TABLE`, the app uses JSON workspace files in `.warmroute/` or `WARMROUTE_DATA_DIR`. The file adapter has no automated demo expiry.
- **Built local app.** `npm run build` creates `dist/`. Run `npm start` from the repo root and open `http://127.0.0.1:8787/`. Node serves the built UI and API from one origin. This command alone does not start ExtendDB. It selects storage from the environment and otherwise uses files.
- **Externally managed local database.** Set `WARMROUTE_TABLE` and `DYNAMODB_ENDPOINT` to use an existing DynamoDB-compatible service. `npm run db:init` creates the local table if needed and waits for it to exist. The CLI requires both variables. `AWS_REGION` defaults to `ap-south-1`. Local endpoint credentials come from `WARMROUTE_LOCAL_KEY` and `WARMROUTE_LOCAL_SECRET` or the local defaults. `WARMROUTE_DATABASE_LABEL` can override the DynamoDB storage label. The development Vite proxy targets port 8787 even if `PORT` is set for Node.
- **Static delivery.** The shared static handler serves built HTML, JavaScript, CSS, PNG, the web manifest and WOFF2 using GET or HEAD. The build writes Brotli and gzip copies of text files, and the handler sends one when the browser accepts it, with `Vary: accept-encoding`. Assets under `/assets/` get immutable caching and root/static public files are revalidated. Static responses include a same-origin content security policy, `nosniff`, and a no-referrer policy. Lambda encodes binary static bodies for API Gateway.
- **AWS packaging.** `npm run package:aws` builds the frontend and copies `dist/` and server source to `.deploy/lambda/`, excluding test files. It writes a minimal runtime manifest with the two AWS SDK package versions pinned from the repository lockfile.

## Deployment

SAM validation, the Mumbai build and a local test of the packaged Lambda handler passed. STS had no configured credentials at that point. The stack was deployed afterwards and the live check on 20 December 2026 passed ([evidence](evidence/live-2026-12-20.json)). The budget email is not verified here. The [release runbook](release/aws.md) contains the commands and required change-set review for `warmroute-winter` in `ap-south-1`.

Run `node scripts/live-checks.mjs --local` for [local evidence](evidence/local-2026-12-20.json). The live option requires the storage name, the package revision at health and in the footer, the exact result of the 25 claims, the two receipts, and a matching passbook. Its dated output must be reviewed before publication.

[template.yaml](../template.yaml) provisions:

- `WorkspaceTable`: pay-per-request DynamoDB with string key `id`, encryption and TTL on `expiresAt`. It is kept if the stack is deleted or the table replaced (`Retain`).
- `LedgerTable`: the passbook, keyed by `drive` and `version`, pay-per-request, encrypted, TTL on `expiresAt` (demo lines only, 90 days), `Retain`.
- Point-in-time recovery on both tables.
- One Node.js 22 Lambda on arm64 with 1024 MB and a 15-second timeout. It serves the UI and the API on one HTTP API URL. The stage allows 50 requests a second with bursts of 100.
- A role with GetItem and PutItem on the workspace table (plus Scan and DeleteItem only when private drives are enabled), PutItem and Query on the ledger table, and a stack-owned log group kept for seven days.

`DemoOnly=true`, the default, lets the public URL create only expiring demo drives. The [AWS review](release/aws.md) covers cost exposure and both retained tables.

A successful DynamoDB write to a demo item sets its TTL timestamp to 14 days from that write. Read requests and action no-ops leave the expiration unchanged. Expired items are hidden by the adapter, and the conditional write prevents a stale request from reviving an expired item. Blank items have no TTL field. The table setting is in SAM, while the local table initialization script only creates the key schema and billing settings.

### Runtime and presentation

| Dependency | Locked version | Use |
| --- | --- | --- |
| React and React DOM | 19.3.1 | Browser UI |
| Vite / Vite React plugin | 7.3.8 / 5.2.0 | Development and bundling |
| AWS SDK DynamoDB client / document client | 3.1193.0 / 3.1193.0 | Reads and conditional writes against DynamoDB-compatible stores |
| ExtendDB dev | 1.2.0 | Local DynamoDB-compatible service |
| Lucide React | 0.468.0 | Icons |
| Anek Latin, Anek Devanagari, Anek Bangla variable fonts | 5.3.1 | Self-hosted type for English, Hindi and Bengali |

The frontend uses custom responsive CSS, a sidebar with a mobile drawer, native modal dialogs, focus styles, keyboard dismissal, a skip link, reduced-motion styles, and live status and alert regions. There is no generated artwork. The images in the README are screenshots of the app. [CREDITS.md](../CREDITS.md) lists the fonts, libraries, data services and the AI tool used.

## Repository map

| File | Responsibility |
| --- | --- |
| [engineering-notes.md](engineering-notes.md) | These notes: design, rules, deployment and verification |
| [README.md](../README.md) | The short version: what WarmRoute does, how to run it, what is real |
| [guide.md](guide.md) | Every screen and workflow, step by step |
| [SUBMISSION.md](SUBMISSION.md) | Hackathon write-up |
| [CREDITS.md](../CREDITS.md) | Fonts, libraries, data services, research and AI tool credits |
| [LICENSE](../LICENSE) | MIT licence |
| [.gitignore](../.gitignore) | Excludes dependencies, builds, cloud packaging, local DB, `.env*`, macOS metadata, and SAM deployment configuration |
| [index.html](../index.html) | HTML entry, application metadata, React root, and module entry |
| [package.json](../package.json) | Package metadata, Node engine requirement, dependency ranges, and npm scripts |
| [package-lock.json](../package-lock.json) | Exact dependency tree for reproducible install |
| [vite.config.js](../vite.config.js) | Vite React plugin, loopback dev host and port, API proxy |
| [src/Tonight.jsx](../src/Tonight.jsx) | Tonight screen: what is ready, on the road and short, with WhatsApp links |
| [src/RunCard.jsx](../src/RunCard.jsx) | The driver's run card on a phone, with the spoken change of plan |
| [src/voice.mjs](../src/voice.mjs) | Spoken change of plan: wording, voice choice, repeat |
| [src/storm.mjs](../src/storm.mjs) | The 25-tap dare: taps, retries and the tally |
| [src/main.jsx](../src/main.jsx) | App shell, navigation, workspace loading/sharing, polling, mutation submission, demo race, CSV export, messages |
| [src/views.jsx](../src/views.jsx) | Dashboard, plan, shelter coverage, searchable registries, pickup actions, activity |
| [src/modals.jsx](../src/modals.jsx) | Add/edit, claim/takeover, delivery/return, race, and share dialogs |
| [src/drive.jsx](../src/drive.jsx) | Grouped loads, change review, item breakdown, collection draft and stock preview dialogs |
| [src/Incidents.jsx](../src/Incidents.jsx) | Incident dashboard, report, resolve and receipt correction dialogs, receipt history |
| [src/tasks.mjs](../src/tasks.mjs) | Gap and recovery counts, message construction, detached preview and next task |
| [src/ui.jsx](../src/ui.jsx) | Shared UI components, item/status presentation, timestamp formatting and local-time helpers |
| [src/styles.css](../src/styles.css) | Complete UI styling, responsive breakpoints, artwork integration, and reduced motion |
| [server/domain.mjs](../server/domain.mjs) | Demo seed, planner, derived view, domain validation, pickup transitions, stock/demand accounting, revisions |
| [server/api.mjs](../server/api.mjs) | Routes, body and UUID validation, API responses, versioned write retries |
| [server/ledger.mjs](../server/ledger.mjs) | Passbook: holders, ledger lines and the tally |
| [server/store.mjs](../server/store.mjs) | AWS SDK client, DynamoDB and local file adapters |
| [server/http.mjs](../server/http.mjs) | Local HTTP entry point and body-size handling |
| [server/lambda.mjs](../server/lambda.mjs) | API Gateway Lambda entry point and binary responses |
| [server/static.mjs](../server/static.mjs) | Built frontend file serving, MIME types, cache and response headers |
| [server/incidents.test.mjs](../server/incidents.test.mjs) | Tests for receipt corrections and incident reports: roles, retries, races, conservation fuzz |
| [scripts/incident-checks.mjs](../scripts/incident-checks.mjs) | Chrome journey for reporting, investigating, resolving and correcting, with a two-browser conflict |
| [server/workspace.test.mjs](../server/workspace.test.mjs) | Domain and API tests, integration adapter setup, controlled concurrency |
| [scripts/stress.mjs](../scripts/stress.mjs) | Concurrency, recovery, access and scale load runner for both storage adapters |
| [scripts/stress-capacity.mjs](../scripts/stress-capacity.mjs) | Capacity review of the single stored document |
| [server/resilience.test.mjs](../server/resilience.test.mjs) | Lost-acknowledgement, conflict-retry, bounded-history and cross-drive access regressions |
| [docs/qa/STRESS_QA_REPORT.md](qa/STRESS_QA_REPORT.md) | QA report for the stress runs with commands, sizes, results and unresolved risks |
| [scripts/browser-checks.mjs](../scripts/browser-checks.mjs) | Chrome production journeys and local screenshots |
| [scripts/story-checks.mjs](../scripts/story-checks.mjs) | The 20-blanket story in Chrome at 1280, 390 and 360 px: tally after every step, reload, second browser, keyboard, the 25 taps, an own drive |
| [scripts/live-checks.mjs](../scripts/live-checks.mjs) | Checks against a live URL or a local server, written to `docs/evidence/` |
| [scripts/local-checks.mjs](../scripts/local-checks.mjs) | Isolated HTTP checks on both adapters |
| [scripts/warmroute-checks.mjs](../scripts/warmroute-checks.mjs) | Supplied reference sweep and HTTP acceptance cases |
| [scripts/package-checks.mjs](../scripts/package-checks.mjs) | Local SAM artifact handler integration with ExtendDB |
| [scripts/dev.mjs](../scripts/dev.mjs) | Local database/API/Vite orchestration and cleanup |
| [scripts/local-database.mjs](../scripts/local-database.mjs) | ExtendDB lifecycle and environment wiring |
| [scripts/create-table.mjs](../scripts/create-table.mjs) | Local DynamoDB table initialization |
| [scripts/package-aws.mjs](../scripts/package-aws.mjs) | Build artifact staging and minimal Lambda manifest |
| [template.yaml](../template.yaml) | AWS SAM resources, permissions, and application URL output |

## Verification

### 20 December 2026 IST, `release/winter`

Run on macOS with Node 24 and installed Chrome, from the repository root with no `WARMROUTE_*` variables set.

| Check | Observed result |
| --- | --- |
| `npm test` | 156 of 156 pass, against in-memory ExtendDB. |
| `WARMROUTE_STORAGE=file npm test` | 155 pass and 1 skips: the DynamoDB expiry test needs DynamoDB. |
| `npm run test:browser` | 41 checks pass, with no axe violations, in English, Hindi and Bengali ([log](evidence/test-browser-2026-12-20.txt)). |
| `npm run stress:ci` | 304 checks pass across the file store and ExtendDB. |
| `npm run check:story` | 8 checks pass ([log](evidence/check-story-2026-12-20.txt)). Each row's drawn blankets match its number after every step. A second browser saw each change about 2 seconds after the press. The 25 taps gave 20 yes and 5 no. No sideways scroll at 360, 390, 820, 1024 and 1280 px. |
| `node scripts/live-checks.mjs --local` | Pass: 20 yes, 5 no, 0 unsent; Brotli on text files; immutable cache on assets. The result is in [evidence/](evidence/). |
| `node scripts/package-checks.mjs` on the packaged Lambda | Pass, including Brotli, `Vary` and an uncompressed answer when the browser accepts none. |
| `cfn-lint --regions ap-south-1 template.yaml` | No findings. |

### 19 December 2026 IST, at commit afc6f81 (kept for the record)

Checks ran on 19 December 2026 IST on macOS with Node 24.4.1, npm 11.4.2, temporary Playwright 1.66.1 with installed Chrome and isolated SAM CLI 1.175.0. The baseline had eight tests per adapter. Run from the root after `unset WARMROUTE_TABLE DYNAMODB_ENDPOINT WARMROUTE_STORAGE WARMROUTE_DATABASE_LABEL`. See [README verification](guide.md#verify-locally) for the isolated browser installation.

| Check | Observed result |
| --- | --- |
| `npm ci`, `npm run build`, `npm run package:aws` | Passed clean install, production Vite build and Lambda staging. |
| `node scripts/warmroute-checks.mjs` | Reference only, 110,250 valid and 63,000 out-of-scope inputs passed. |
| `npm test` | 21/21 passed, including synchronized reads and expiry against in-memory ExtendDB. |
| `WARMROUTE_STORAGE=file npm test` | 20 passed using temporary file storage. The DynamoDB expiry test skipped. |
| `node scripts/local-checks.mjs` | Four HTTP scenarios per adapter passed on isolated ephemeral loopback ports. Covered replay and retired parent, 6/3/5 returns, full cancellation, competing revision and receipt. |
| `node scripts/browser-checks.mjs` with Playwright module configured | Passed built Chrome journeys in isolated profiles at 360, 820 and 1280 px. Verified 14/10, preview 21/15, 200/409 independent claims, next-task choice, stale receipt and edit, 6/8/10, activity and CSV, copy fallback, limited-room return, zero receipt, no alternate, stale preview, lost response, failed fetch, jacket recovery, blank reload and switch during a write. |
| `sam validate --lint --region ap-south-1`, `sam build` | Linted template validation and local Node.js build passed. Build output under `.aws-sam/build/WarmRouteFunction`. |
| `node scripts/package-checks.mjs` | Passed direct invocation of SAM artifact with API Gateway event shapes, base64 bodies, JS and WebP, no-store, conditional race and readback on local ExtendDB. |
| Container and cloud | Docker absent, so SAM local container invocation was unavailable. AWS deployment is pending a working named profile, read-only account identification and explicit provisioning approval. Submission is pending. |

The browser script prints the temporary evidence directory for each run. Selected sanitized images from the release rehearsal are in the [persistent evidence directory](release/evidence/README.md). The production arithmetic test independently compares the actual split function over the full reference range. Additional tests exercise revision-versus-receipt and revision-versus-revision races, stale IDs, duplicate sites, invalid values, pruning and capacity, oversize rejection, a large marshalled UTF-8 document, next-task selection and detached planner behavior. The original eight scenarios remain covered.

1. Urgent requests receive stock first with no overlapping promises.
2. The earliest deadline takes priority, proportional sharing and locality allocation behave as expected, and coverage stays consistent through claims and deliveries.
3. Invalid cutoff times are rejected, only uncollected pickups become missed, late deliveries are counted correctly, and reopening/release update availability as designed.
4. Simultaneous initial claims from the same snapshot persist one reservation, with replay of the winning action remaining idempotent.
5. Reopening holds stock for the original shelter, competing backups yield one winner, and the replacement can complete delivery.
6. Collect, deliver, and release preserve demand and inventory totals, including validation against invalid transitions and reducing a request below committed quantity.
7. Concurrent conflicting delivery quantities yield one recorded result. Cumulative duplicate returns credit inventory only once and keep the delivery timestamp.
8. A zero-item delivery makes the entire requested amount unmet while collected stock remains unaccounted for.

Concurrency tests synchronize the first two reads to force both writes to start from the same version. This exercises conditional-write behavior rather than relying on request timing alone.

## Shared-demo scope and constraints for follow-up work

| Area | Current behavior and open boundary |
| --- | --- |
| Access and privacy | Public demo IDs are editable bearer links. Private drives use scoped roles and optional passkeys. A volunteer alias is a label. The README asks users to keep beneficiary and contact details out of demo data. |
| Workflow granularity | The plan is a set of stock-to-request suggestions. One original pickup uses one stock batch and may split into up to two shelter legs and a return. Dispatch supports a separate six-stop route preview. It does not track drivers or live traffic. |
| Reminder and recovery operations | Missed cutoffs are detected on reads. Reopening, freeing stock, takeover, and recording returns are user actions. Private drives also support automatic expiry and visible-tab browser alerts. |
| Reconciliation | At afc6f81 a recorded count could not be corrected. Receipt corrections and incident reports were added later: see [Receipt corrections and incident reports](#receipt-corrections-and-incident-reports). Returning stock is cumulative and tied to the original batch. |
| Record management | Create and constrained edits are implemented for stock and requests. Bulk imports, archiving, a configurable item list and shelter and volunteer directories were added later: see [Bulk imports and record management](#bulk-imports-and-record-management) and [Shelter and volunteer directories](#shelter-and-volunteer-directories). There is no workspace listing. The UI remembers one workspace ID at a time, and older links still identify their own workspaces. |
| Persistence and scale | Each workspace is one bounded item, so all changes contend on one version and read/write the full workspace. The activity list is bounded, and old released pickups can be pruned once the pickup cap is reached. CSV is a snapshot of retained records. |
| Deployment and evidence | AWS infrastructure is described, packaged locally and deployed to `ap-south-1`; the live check is in `evidence/live-2026-12-20.json`. GitHub Actions checks builds, storage, concurrency, browser workflows and the story. Deployment and submission are left to the team lead. |
| Licensing and credits | MIT [LICENSE](../LICENSE) at the root since 20 December 2026. Third-party credits are in [CREDITS.md](../CREDITS.md). |

If the next task changes claims, delivery, or return behavior, start with the domain rules, the API action schema, and the matching UI action in `src/views.jsx` or `src/modals.jsx`. Preserve the distinction between an open reservation, actual delivered quantity, and physical stock returned. For a change to scheduling or planning, check both `workspaceView` and claim validation because the server uses the same current plan to generate suggestions and to accept claims.

## Git history at the handoff

| Commit | Change |
| --- | --- |
| `873a0eb` | Initial WarmRoute product, frontend, API, persistence, test base, and infrastructure |
| `eadc656` | Deadline-aware planning, scarcity sharing, and missed-pickup recovery with backup claims |
| `019b12c` | Actual received quantities, zero/short deliveries, cumulative physical returns, activity/CSV updates, and accounting tests |

The release added atomic revisions, delivery UI, four-way item counts, detached stock projections, follow-up tasks and executable checks. See commits `a9a11dd`, `b40f8a5`, `d0afa19`, `e384e45`, `bfd55a0` and `224e510`. The starting commit is historical. Later work for the handoff tasks is listed under [Branch integration](#branch-integration).

## Demo film and write-up

The film follows the 20-blanket story on `/?new=story`. The [README](../README.md) and [SUBMISSION.md](SUBMISSION.md) carry the write-up. The 24-sweater walkthrough in [Demo data and repeatable walkthrough](#demo-data-and-repeatable-walkthrough) still works on the bigger sample drive, `/?new=demo`.

## Team handoff

Before submitting, check the live event window, check-in, student eligibility, the rules on AI disclosure and the submission form. Check the repository and video links while signed out. Keep workspace links out of the recording. Save the submission receipt. The submission form is the source for the exact cutoff.

OpenAI Codex assisted with implementation, review, tests and these notes.

## Live volunteer tracking and routing

This section records the design for the live tracking feature (handoff task 2).

| Concern | Decision |
| --- | --- |
| Opt in | A volunteer must tick an agreement and start sharing. The first stored fix records `consentAt`. Pause erases coordinates. Stop deletes the item. Denied browser permission shares nothing. |
| Data kept | One latest fix per volunteer (`lat`, `lon` to five decimals, optional `accuracy`, `state`, `at`), in `loc:{drive}:{actor}`. No trail is written anywhere, including activity and logs. |
| Why a separate item | Pings every 20 s would otherwise bump the workspace version and invalidate every plan and claim. The item uses its own conditional write. |
| Reads | Coordinator: all volunteers with an active trip. Volunteer: own position only. Shelter, anonymous, cross-drive and demo callers: 403. The route only accepts GET and POST. |
| Lifecycle | `clearEnded` runs after every committed change (API writes, read-time expiry and the sweep) and deletes the position of any volunteer left with no active trip. TTL of 15 minutes (`expiresAt`) is the backstop. `template.yaml` adds `dynamodb:DeleteItem` only for private drives. |
| Stale | After 90 s a sharing record is flagged `stale` and estimates stop. After 15 min it reads as `off`. |
| Routing | Road time via the OSRM demo service with an 8 s timeout, a straight-line fallback labelled as such, and a revised-route comparison when a proposal awaits the driver. Proposals now carry their legs (`keep`, `send`, `back`) so coordinators can estimate before the driver decides. Accepting still requires the driver. |
| Map points for depots | Collection points accept an optional public area point like requests do. Seeded depots have one. |

Known limits: browsers only report while the page is open and unlocked, the OSRM demo service has no SLA and no traffic, accuracy depends on the device, and consent is per drive session (a volunteer must tick the agreement again after the stored item expires or is deleted and the page is reloaded).
## Notifications and reminders

This section records the design for notifications (handoff task 3).

| Concern | Decision |
| --- | --- |
| Recipients | `eventsFor(before, after, context)` compares the workspace before and after every committed change and names recipients by role, scope or member. Volunteers get only their own pickups, shelters only their own request, coordinators the drive. The actor is excluded. |
| Events | route proposal, pickup time change, load change, cancellation, hand-over, reopen, collection, delivery (with shortfall), expiry, reroute legs, request edits, deadline reminder |
| Preferences | `deadlines`, `expiries`, `deliveries`, `changes`, limited per role. A muted type is not recorded. |
| Reminders | the existing sweep, 15 minutes before `pickupBy`. A `nextReminder` item attribute lets the DynamoDB scan find only due drives. Key `deadline:{pickup}:{pickupBy}` makes reruns idempotent. |
| Outdated | A reminder carries `ref = pickupBy`. It is hidden when the pickup is no longer claimed or has a different `pickupBy`. |
| Storage | `note:{drive}:{member}` item, optimistic version check, 40 alerts, 240 keys, 3 devices. |
| Push | `web-push` with VAPID. Endpoint hosts are allow-listed. A 404 or 410 removes the device. Failures never fail the user's action. Mock mode for local and CI runs. |
| Service worker | `push` shows the message, `notificationclick` focuses or opens the drive. |
| IAM | no new permission: GetItem and PutItem already cover the items |
| Verified | server tests (recipient scoping, preferences, repeated sweeps, changed deadline, bad subscriptions, access control), push tests, and a Chrome check with a stand-in subscription |

Known limits: at-most-once delivery around a crash, no email or SMS fallback, no quiet hours, and push delivery is best effort (the browser or the device's power-saving mode may delay it).

## Shelter and volunteer directories

This section records the design for the directories (handoff task 4).

| Concern | Decision |
| --- | --- |
| Storage | `workspace.shelters` and `workspace.volunteers` in the versioned document. Volunteer records are keyed by the member's access ID. Every change is a conditional, idempotent, audited command. |
| Commands | `add-shelter`, `edit-shelter`, `set-shelter-active`, `add-volunteer`, `edit-volunteer`, `set-volunteer-active`, `reissue-invite`, `reassign` (implemented in `server/directory.mjs`). |
| Permissions | Coordinators only, except `edit-volunteer` on one's own profile. Enforced in `authorize`, again inside the commands, and by `identify`, which rejects a deactivated member before any action runs. |
| Read model | computed from the ledger on each read (`directoryView`), never stored: stats cannot drift from the real deliveries. Coordinators get everything, a volunteer their own profile, a shelter its own record, demo and other drives nothing. |
| Matching | `claim` and `reassign` check availability, carrying capacity and the one-live-load rule. |
| Reassignment | the same pickup changes owner. Its ID, reservation, receipt history and handoff code stay, so uniqueness cannot be broken. History in `pickup.assignments`. Gated by `planVersion`, so two coordinators cannot both succeed. |
| Invitations | the raw key never reaches storage, only its SHA-256. `reissue-invite` replaces the hash and removes any passkey. |
| Caps | 40 shelters, 40 volunteers, five assignments of history per pickup |
| Verified | server tests (permissions, privacy, caps, reassignment rules and race, deactivation with a live load, invite rotation, ledger-based stats, notifications) and a Chrome check of the whole flow |

Known limits: shelters are matched to old requests by name and locality, there is no merge or delete (deactivate instead), on-time uses the request deadline only, and a deactivated volunteer's pickup keeps expiring on its own lease if nobody reassigns it.

## Bulk imports and record management

This section records the design for bulk imports and record management (handoff task 5).

| Concern | Decision |
| --- | --- |
| Commands | `import-records`, `archive-record`, `restore-record`, `set-catalog`, `rename-workspace` (`server/records.mjs`), coordinator or demo only. `archive-record` and `restore-record` also take `kind: "incident"` for resolved incident reports (20 active, 40 total) |
| One rule set | `importPlan` validates rows for both the browser preview and the server, so the preview cannot disagree with the result |
| Atomic | the command runs on a clone and is committed with the existing conditional write. Any error discards the clone, so balances never change on failure |
| Idempotent | a repeated action ID is ignored. A content fingerprint of the file refuses the same data twice |
| Limits | 200 rows and 96 KB for an import body (12 KB otherwise), 60 active and 120 total entries per kind, 20 import records, 350,000 byte document guard |
| Archive | `archivedAt` on the record. The read model shows archived entries as offering and needing nothing, so planning, claiming and totals ignore them while old pickups and receipts still resolve |
| Protection | archive refused for live pickups, unaccounted items, open incidents and pending pledges. Edits, claims, pledges and reroutes to archived entries are refused |
| Catalog | `workspace.catalog` holds up to 8 added categories and 12 sizes. Built-ins are fixed. In-use entries cannot be removed |
| Switching drives | browser-side list of opened drives. Keys stay in `sessionStorage`. Every request is still authorised by the server |
| Verified | 15 server tests (valid, malformed, duplicate, repeated, oversized, over-capacity, near-storage-limit, permissions, archive rules, catalog, parsers) and a Chrome check that uploads a CSV and a real Excel file |

Known limits: `.xls` (old Excel) is not read, the 60-active/120-total ceilings follow from the single stored document, an import cannot be undone as a batch (archive the entries instead), and a drive's switch list lives in one browser.

## Analytics and demand forecasting

This section records the design for analytics (handoff task 6).

| Concern | Decision |
| --- | --- |
| Where it runs | `server/analytics.mjs` builds the report from the stored workspace on every request (`POST /api/workspaces/:id/analytics`). Nothing is stored, so figures cannot drift from receipts. The module is pure, so the browser exports and the tests use the same code. |
| Who can see it | Coordinators of the drive and demo drives. Volunteers, shelters, signed-out callers and other drives get 403. The page is hidden from roles that cannot use it. |
| New dated history | Stock entries (typed or imported) record `createdAt` and `loggedQuantity`. Accepted pledges record `receivedAt`. Pickups record `claimedAt`, `collectedAt`, `missedAt` (reopened after a missed pickup) and `expiredAt`. Deliveries already had `receipt.at`. Records from before this change are counted as undated and listed in the report notes. |
| Observed metrics | Items donated, delivered and requested per day; shelter fulfilment; on-time delivery; median claim-to-collection and collection-to-delivery minutes; expired or missed reservations; volunteer load factor and completed trips; urgent, high and normal requests compared; shortages by locality. Each metric carries its window and calculation, shown under “How is this calculated?” and in both exports. |
| Windows | Daily figures, timing, expiries and volunteers use the selected range (India time, at most 90 days, 14 by default). Fulfilment and the priority comparison use requests created in the range, delivered so far. Shortages and available stock are as of now. |
| Estimates | Run-out: available stock ÷ items delivered per day in the range, given only when deliveries happened on 3 or more days. Forecast: mean items requested per day over the 28 days before today, ± one standard deviation, scaled by a weather scenario (mild ×0.85, typical ×1, cold wave ×1.3, severe ×1.6). It needs 7 days of history with demand on 3 days, otherwise it shows the reason. Estimates sit in a separate, hatched section labelled “Projection, not an observed result” and on a separate PDF page headed ESTIMATES. |
| Weather | “Use forecast weather” fetches seven night minimums from Open-Meteo for the average of the drive's public area points, then picks each day's scenario (below 4 °C severe, 4–10 °C cold wave, 10–15 °C typical, above 15 °C mild). The server only receives the minimums. An outage shows a message and keeps the chosen scenario. |
| Filters | Date presets (7, 14, 30, 90 days) or a custom range, item, shelter and locality. Donations are not tied to a shelter, so the shelter filter leaves them unchanged and the report says so. Malformed filters are refused with 400. |
| Exports | CSV (UTF-8 with BOM, formula-safe cells) and PDF (A4, vector charts, dependency-free writer in `server/analytics-export.mjs`) are generated from the report on screen. Observed results and estimates are separate sections. |
| Synthetic data | Demo drives and the four-week sample (`mode: "history"`, deterministic seed, titled “Sample history · synthetic data”) are flagged `synthetic`. The page, the CSV and every PDF page footer say the figures describe sample records, not field impact. |
| Accessibility | Every chart has a text summary, a “Show table” view with totals, keyboard-reachable calculations and tables, an ordered legend, the validated reference palette (blue, orange) with direct labels for low-contrast hues, a hatched texture for estimates, and no animation under reduced motion. The layout holds at 360 pixels. |
| Verified | `server/analytics.test.mjs` (totals and both exports against known receipts, including a receipt correction; empty and short histories; the forecast method and weather days; filters and refusal of bad filters; run-out arithmetic; sample-drive invariants; access by role and drive) and `scripts/analytics-checks.mjs` in Chrome (figures against the API, CSV and PDF downloads, filters, scenarios, mocked and failed weather, keyboard, 360 pixels, offline fallback, demo-to-sample flow and role scoping). |

Known limits: the 180-pickup cap prunes the oldest released reservations, so long histories can undercount expiries; edits to a lot's total are not dated, so only the logged quantity and accepted pledges count as donations; the forecast is a moving average with scenario multipliers that are planning assumptions, not a trained model; and the PDF uses standard fonts, so text outside Latin-1 (for example Hindi or Bengali names) shows as “?” in the PDF while the CSV keeps it.

## Languages and accessibility

This section records the design for handoff task 7.

| Area | Decision |
| --- | --- |
| Translation layer | `src/i18n.mjs`, written for this app instead of adding react-i18next: the English sentence is the key (`t`, `tn` for plurals, `msg` to mark sentences declared in tables, `tm` for sentences the server composed). Dictionaries are plain modules (`src/locales/hi.mjs`, `bn.mjs`), so the bundle needs no loader and a missing entry falls back to English. Language state is module-level, and the root component subscribes with `useSyncExternalStore`, so a switch redraws the whole tree. |
| Persistence | `localStorage` key `warmroute-language` (the old Dispatch-only `field-lang` is still read), then `navigator.languages`, then English. Node, the server and the unit tests always use English. `<html lang>` and `data-language` follow the choice. |
| Server text | The server keeps writing English into the ledger (activity lines, errors, notification titles, report notes), so stored history is language-neutral. The client translates at display time with `tm`, which matches `{placeholder}` sentences, carries names and numbers across unchanged and translates item, priority, kind, role and size words only in placeholders named for them. |
| Dates and numbers | `Intl` with `en-IN`, `hi-IN` and `bn-IN` through `dateTime()` and `formatNumber()`, always with the time zone the screen names. |
| Not translated | Typed names and notes; CSV/Excel templates and exports and the PDF (data interchange, Latin font); map tiles and the OpenStreetMap credit. |
| Coverage | `scripts/i18n-extract.mjs` parses `src/` and the server modules with Babel and lists every sentence; `server/i18n.test.mjs` requires a Hindi and a Bengali entry with matching placeholders and the right script for each, so new text cannot ship untranslated. |
| Accessibility | Skip link, visible focus, native modal dialogs that return focus to the opener, live regions for toasts, errors, counts and the language change, labelled icon buttons, a labelled map region whose text alternative is the focusable shortage list, written summaries and table views for every chart (the chart surface itself is not focusable), and `axe-core` checks in CI-style browser scripts. |
| Layout | The header wraps at 420 px and below; long buttons wrap; no page scrolls horizontally at 360 px in any language (`scripts/accessibility-checks.mjs`). |

Verification: `node --test` (includes `server/i18n.test.mjs`), `scripts/language-checks.mjs` (claim and delivery in all three languages, reload persistence, browser-language default) and `scripts/accessibility-checks.mjs` (axe-core on every page and dialog in three languages at four widths, stale-English scan, keyboard-only dialog and map use). Limits: machine checks do not replace a screen-reader pass; translations have not had a professional review; the Leaflet map canvas is a picture, so its data is exposed through the list beside it.
