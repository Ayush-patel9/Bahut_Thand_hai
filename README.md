# WarmRoute

A winter drive coordinator can see who has each bundle, what each shelter still needs, and where a volunteer can help. If a shelter calls after collection, the coordinator can split the load between the original shelter, one confirmed alternate and the collection point. Each receipt or physical return is recorded separately.

The [submission packet](docs/release/submission.md) includes the exact 2:50 voiceover and shot list. The [release evidence](docs/release/evidence/README.md) covers the local rehearsal. The public AWS demo is pending account authentication and provisioning approval. See the [AWS deployment review](docs/release/aws.md).

## Start locally

Use Node.js 22+ and npm. From the repository root in a POSIX shell run

```sh
unset WARMROUTE_TABLE DYNAMODB_ENDPOINT WARMROUTE_STORAGE WARMROUTE_DATABASE_LABEL
npm ci
npm run dev
```

Open [the local app](http://localhost:5173/). The first visit creates a fictional Delhi NCR drive. **Share → New demo** resets the story in a new workspace. **Share → New blank workspace** starts with no records when private drives are enabled. The SAM template defaults to demo-only creation. Both demo presets expire in DynamoDB. Demo links grant editing access. New blank drives use role-specific links. Use aliases and keep beneficiary and contact details out of the demo. Keep the URL out of recordings.

The development command starts local ExtendDB with persistent data in `.warmroute/workspaces.sqlite`. Stop with Ctrl-C and restart the same command to reopen the drive. For a single-process JSON store use `WARMROUTE_STORAGE=file npm run dev`. The built app runs with `npm run build` followed by `npm start` at [port 8787](http://127.0.0.1:8787/), using files by default. The stores are independent.

## Record the 24-sweater demo in 2 minutes 50 seconds

Start a fresh demo. Open the same link in a second browser profile and keep **Pickups** ready. Choose pickup times roughly 30 minutes ahead, before the three-hour sweater deadline. Only the demo workspace has the race controls.

| Time | What to show |
| --- | --- |
| 0:00–0:15 | In **What the drive needs**, preview 12 extra sweaters. The proposed 14 for Seva and 10 for Asha become 21 and 15. Close the preview. Actual stock stays at 24. |
| 0:15–0:40 | Click **24 ready to assign** on Sweaters. In the plan choose Seva's 14 for the race. Click **Try two volunteers**, set a cutoff and **Send both claims**. Read the winning alias from the screen. The requests return 200 and 409 in the tested race. |
| 0:40–0:58 | **Review next pickup** opens Asha's 10. Enter the other alias, set a cutoff and confirm. In **Pickups**, mark only the 14 collected. All 24 are held and 14 are on board. |
| 0:58–1:35 | Another group covered 22 of Seva's 28. On the 14-unit row choose **Change delivery**, enter **6**, and choose Asha. Show 6 kept, 8 redirected and 0 due back. Confirm the simulated calls with both shelters and the driver, then save. Refresh the second browser with ↻. The first driver still holds 14. |
| 1:35–2:05 | **Record delivery** separately for 6 and 8. Collect and record the other 10. Seva has 6, Asha has 18 and needs 2. The drive has recorded 60 delivered items including its initial 36. |
| 2:05–2:32 | Show the local ExtendDB storage indicator, the conditional version check in `server/store.mjs`, and the successful SAM build and packaged handler check from the commands below. Identify the database as local. |
| 2:32–2:50 | On Overview, click **2 more needed** for sweaters. Copy the collection draft. At fixed revised demand of 26, the split served 24 in this simulation. The original trip could have handed over 16 with eight to bring back. |

The other action counts separate stock ready for assignment, missed or reopened pickups and outstanding returns. A pending return can overlap a supply gap. Check it before requesting more. Drivers and shelters must confirm fit, capacity and travel themselves. The planner uses exact item and locality text, priority, deadlines and proportional coverage. Drivers can review changes to collected loads. The retained CSV snapshot includes leg IDs, original request and actual returns. See the [full project report](PROJECT_REPORT.md) for edge cases, APIs, test evidence and the jacket recovery demo.

## Correct a receipt and report an incident

- On **Pickups**, a coordinator uses **Correct receipt** to fix an accepted count or inspection result. A reason is required. The original receipt stays visible and each change is appended to its history with who, when and the quantities before and after. Two people editing the same receipt cannot both save.
- **Report a problem** files lost, damaged, rejected or missing items against a delivery that arrived short. Coordinators move reports through reported, investigating and resolved on **Incidents** and decide how each item is accounted for. Only items confirmed physically returned rejoin available stock. Written-off and missing items are counted separately and the shelter’s need is recalculated.
- Coordinators can archive a resolved report to free one of the drive's 20 active slots, and restore it from the **Archived** filter. Archiving changes no balance, and a drive keeps up to 40 reports in total.
- Every unit is exactly one of received, returned, written off or still to account for. See the [project report](PROJECT_REPORT.md#receipt-corrections-and-incident-reports) for rules and limits.

## Run a private drive

1. Choose **Share → New blank workspace**. Save the coordinator link privately. Use one browser tab per role. Credentials stay in session storage after opening an invitation. Anyone holding a link can use that role. All invited members can read the drive. Use aliases only.
2. The coordinator enters inspected stock and shelter needs. Pick an exact jacket size and set the delivery deadline. Under **Share**, generate a separate volunteer invitation for each driver and a shelter invitation for each request line. Send links through a trusted channel. Only the receiving shelter link can confirm receipt on that line.
3. A volunteer chooses a match, capacity and pickup cutoff. Confirm collection online before leaving the site. Each volunteer link can hold one active load. A quantity reduction before collection can resize or cancel holds. Check the new count before taking anything.
4. Change the requested total under **Shelter requests**. Include prior receipts. A reduction trims holds first. Any excess in transit stays with the driver. Under **Pickups**, the coordinator selects **Change delivery**, reviews an alternate stop or return and requests approval. The driver accepts or withdraws the proposal. If the workspace changed, withdraw and propose again. A coordinator logs physical returns.
5. Match the short pickup ID at handoff. On private drives, scan a photo of the driver’s QR or enter the 12-character code for that specific stop. Shelter staff enter the usable count and inspection result. A shortage reopens demand. Export pickup history as CSV. **Tonight Gap** separates outstanding demand from expected arrivals by deadline. The coordinator can copy a shortage notice after selecting a staffed point. Every donation still requires intake.

### Field workflow

- **Passkeys.** Open the invitation on localhost or HTTPS. Save the clean drive URL after opening it. Use **Share → Protect my role with a passkey** to retire the original invite. Reopen the saved URL and sign in with the same passkey after the 12-hour session expires. Use a separate browser profile for each role.
- **Pickup alerts.** Volunteers can opt in under **Dispatch**. Allow browser notifications and keep the app visible so it can poll. Reminders cover pickup deadlines within 15 minutes, surplus and route proposals. The app suppresses repeated alerts for the same pickup state within a tab. There is no closed-app push delivery.
- **Offline receipts.** A failed receipt is kept in the current tab. Leave that tab open, confirm the latest quantities after reconnecting and use **Retry receipt**. Inspect any stale assignment before resubmitting. A cached screen cannot confirm a pickup.
- **Shortage map.** Open Dispatch in a fresh demo. Filter by item and priority, then select a numbered pin or area in the ranked list. Heat shows relative concentrations of outstanding items. Counts include reserved items until receipt. Requests awaiting verification are counted separately. The item filter also controls the area breakdown below the map.
- **Adding a location.** Under Shelter requests, add or edit a request and expand Map location. Use a public area center. Members see coordinates rounded to two decimals. Both fields can be cleared. Requests without coordinates stay in the unmapped list. Changing the weather city leaves the map fitted to the actual drive.
- **Map privacy.** Leaflet and Leaflet.heat draw the counts locally. Private drives start with streets off. Choosing Show streets sends the visible map area to [OpenStreetMap](https://www.openstreetmap.org/copyright) through tile requests. Demos load streets automatically. Pins and the list still work if tiles fail. Follow the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/) when hosting.
- **Weather and routing.** Pick the language in the header (it applies everywhere), then in Dispatch choose Delhi NCR or Kolkata. **Check weather** queries Open-Meteo for the city center. **Road times** sends only the public meeting coordinates you enter to the OSRM demo server. This route preview checks up to six stops against deadlines, excludes traffic and service time, and does not update a driver’s assignment. Use **Estimate** if the provider is unavailable.
- **Pledges.** Coordinators record pledges against an existing lot. Only inspected, accepted quantities enter stock.

### Limits and assumptions

- Travel is a synthetic estimate of 15 minutes within an area and 35 across areas. The first retained stop of a reroute is estimated at 15 minutes. Verify real opening hours, capacity and journey safety with the destination. This is a greedy planner.
- After 24 hours requests need reconfirmation by editing and saving. The deadline KPI uses the current request totals and the deadline recorded at each receipt. Stale and undated lines are excluded. The metric does not measure people served.
- Expiration uses the server clock on reads and writes, including the visible tab’s 15-second poll. Locally there is no background timer. The AWS template enables a one-minute EventBridge sweep only when private drives are enabled. A physical collection without online confirmation requires manual reconciliation. Collected units never expire. Do not collect offline.
- The whole drive uses a single versioned item. Up to 60 entries per register, 180 retained pickup legs and a 350,000-byte JSON guard apply. IDs and events are retained within that bound. Retries return current state. Export regularly. Private invitations grant access to the bearer until passkey enrollment. There is no self-service account recovery. Older drives created without role links remain shared. Create a new private drive for the protected workflow.

## Replay the disruption

Choose **Share → 60-blanket demo** for a synthetic, shared rehearsal. Race for North’s 40, take East’s 20 and collect both. Edit North to 15 and East to 45. Change the North run to send 25 to East, then record the three receipts. Use a private drive for distinct driver and shelter approvals.

Run `node scripts/local-replay.mjs` for an isolated ExtendDB run. See the [HTTP event log](evidence/local-replay.json) and [test output](evidence/tests.txt). Run the HTTP replay against a running local server with `node scripts/replay.mjs http://127.0.0.1:8787`. It creates an isolated synthetic private drive, runs 50 concurrent claims and prints JSON with statuses, receipts and audit events. Supplying your deployed HTTPS origin runs two competing attempts to limit load. A replay creates persistent test data.

In this scenario the unchanged routes would cover min(40,15) + min(20,45) = 35 of 60. The local replay accepted 15, 25 and 20, covering 60. This compares a static counterfactual to simulated receipts. A separate test compares nearest-first with urgency on two reachable shelters competing for ten blankets. Neither result estimates field impact.

## Verify locally

Run with cloud table and custom endpoint variables unset as above. These commands use temporary data.

```sh
npm test
WARMROUTE_STORAGE=file npm test
npm run build
node scripts/warmroute-checks.mjs
node scripts/local-checks.mjs
node scripts/incident-checks.mjs
npm run stress:ci
```

`npm run stress` runs the 100-volunteer race, partial-pool, edit, expiry, reassignment, retry, interruption, access and scale scenarios on both storage adapters and writes `docs/qa/stress-results-full.json`. `npm run stress:ci` is the small profile used in CI. The [QA report](docs/qa/STRESS_QA_REPORT.md) lists commands, dataset sizes, results and open risks.

The suite covers forced concurrent reads and stale writes. The file adapter skips one DynamoDB-specific expiry check. The standalone arithmetic check covers 173,250 combinations. The local HTTP runner starts two isolated servers in sequence and passes four scenarios on each. The [CI workflow](.github/workflows/ci.yml) runs on pushes and pull requests with Node 22, checks both storage modes, prepares the Lambda package locally, runs the HTTP checks and replay, and exercises the built app in Chrome. It has read-only repository permissions and no deployment step.

For browser tests, install Google Chrome and run the following after `npm ci` and `npm run build`. Playwright is included as a development dependency.

```sh
npm run test:browser
# Optional external checks with public test coordinates
LIVE_FIELD_CHECKS=1 node scripts/field-checks.mjs
```

The Chrome checks run the built app at 360, 820 and 1280 pixels, print a temporary screenshot directory and remove the test database. The tests include two independent users, a lost response after commit, old dialogs, a failed fetch and cumulative returns.

## Architecture and AWS evidence

The React/Vite app calls a Node API. A single versioned workspace holds both stock and shelter requests. Concurrent writers use AWS SDK conditional writes. An outdated update triggers a fresh read and revalidation. The browser reuses the pure domain planner for previews and the API validates all mutations. In the SAM template an API Gateway HTTP API sends UI and API traffic to one Node.js 22 Lambda with GetItem and PutItem permissions on its DynamoDB table. Private-drive mode adds Scan for the scheduled sweep (lease expiry and deadline reminders) and DeleteItem to erase live positions.

With SAM CLI installed, reproduce the local package check using

```sh
npm run package:aws
sam validate --lint --region ap-south-1
sam build
node scripts/package-checks.mjs
```

SAM CLI 1.175.0 validated and built the template. The packaged Lambda handler processed API Gateway-shaped events, served assets and persisted one competing claim against ExtendDB locally. The Docker-based SAM invocation remains unverified. The Mumbai judging stack is prepared with demo-only workspace creation, seven-day log retention and a scoped Lambda execution role. The profile scan found no AWS credentials. The [AWS deployment review](docs/release/aws.md) documents the sign-in, estimated costs, approval and verification steps.

## Short submission write-up

WarmRoute helps student volunteers coordinate a winter drive when two people claim the same bundle or a shelter changes its needs mid-trip. A shared plan balances scarce donations by priority, deadline and existing coverage. A losing volunteer can review another task. A coordinator can redirect a collected load and account for each receipt and return. In our fictional 24-sweater run, the team recorded six at Seva and 18 at Asha, leaving two still needed. We tested conditional writes locally through the AWS SDK and ExtendDB and built the API Gateway, Lambda and DynamoDB application with AWS SAM.

## Problem selected

**Blanket Run**, one of the six official Winter Hacks ideas. Goonj’s winter campaign describes collection points and deliveries based on needs reported by partner groups. WarmRoute models that handoff as stock, shelter requests, and pickup reservations. The demo uses fictional sites and quantities. [Winter Hacks brief](https://www.wemakedevs.org/aws/winter#ideas) · [Goonj’s campaign FAQ](https://goonj.org/wp-content/uploads/2023/11/ODZ-FAQ-2023-1.pdf)

| Idea | Main dependency or build challenge |
| --- | --- |
| **Blanket Run** | Stock and demand must stay consistent under simultaneous claims. The full workflow can run on seeded data or coordinator-entered data. |
| Secret Santa, Sorted | Constrained assignment is tractable. Private invites and dropout handling add identity and recovery work. |
| Shaadi Seating Solver | A solver can run offline. Large layouts, sensitivity to constraints, and last-minute changes need more design and testing. |
| Fog Mode | Useful predictions depend on reliable train delays, schedules, and station transfer assumptions. |
| Clear Air Window | A credible comparison needs suitable station coverage, timely readings, and clear handling of uncertainty. |
| Andaaz Se | Hindi and mixed-language transcription plus alignment with cooking actions add recording, processing, and evaluation work. |


The design draws on work on [aid delivery priorities](https://doi.org/10.1111/poms.12110), [equitable allocation](https://doi.org/10.1016/j.ejor.2018.02.017) and [volunteer backup planning](https://doi.org/10.1609/AAAI.V34I08.7051).

## Credits

- OpenAI Codex assisted with research, implementation and verification. The built-in OpenAI ImageGen tool created the [hero artwork](public/winter-donations.webp) from the project prompt in [CREDITS.md](CREDITS.md).
- Third-party libraries include React, Vite, ExtendDB, and the AWS SDK. Package versions are recorded in `package-lock.json`. Lucide supplies ISC-licensed icons, and Manrope is distributed under the SIL Open Font License.

## Live volunteer tracking and route estimates

Volunteers on a private drive can choose to share their live position while a trip is active (claimed, in transit or a return due). Public demo drives never accept or return a position.

- **Consent.** Nothing is sent until the volunteer ticks the agreement under Dispatch › My trips and presses **Start sharing**. They can **Pause** (the stored coordinates are erased at once) or **Stop sharing** (the record is deleted) at any time. A browser that refuses location access shares nothing.
- **Storage.** `POST /api/workspaces/{id}/location` keeps only the latest fix, rounded to five decimals, in its own table item `loc:{drive}:{volunteer}`. It is separate from the workspace document, so a ping never changes the drive version and never invalidates a plan. There is no history. The item is deleted when the volunteer stops, when the trip ends (delivery, release, expiry, cancellation or a return completing) and by a 15-minute DynamoDB TTL as a safety net.
- **Who can read it.** `GET /api/workspaces/{id}/location` returns every active volunteer to coordinators and only the caller's own record to a volunteer. Shelters, other drives and unauthenticated callers receive 403. Only a volunteer who owns an active trip can post.
- **Live trip map.** Coordinators see markers for volunteers, pickup points, shelters and proposed stops. The map uses a local grid and leaves street tiles off. Stale positions are labelled after 90 seconds and arrival estimates pause. After 15 minutes the position is hidden. A missing connection pauses updates, and the volunteer’s page retries with a recent fix when it reconnects.
- **Routes.** Coordinators get a road-time estimate from the volunteer's position to the next stop (the collection point before pickup, the shelter in transit, the depot for a return) from the public OSRM service. When a shelter change leaves a revised route awaiting the driver, the panel also shows the revised route time. If OSRM is unreachable the estimate falls back to a labelled straight-line figure. No live traffic is included. Estimates need public area map points: edit a collection point or request and add a latitude and longitude (the form now accepts them for collection points too). The coordinator's browser sends the volunteer's latest coordinates and the stop coordinates to the third-party OSRM demo service to get a time, so tell volunteers this when they agree.
- **Limits.** Position sharing needs the page to stay open and a secure origin (HTTPS or localhost). Location is approximate and only as fresh as the phone reports. Dispatch flags estimated arrivals after the pickup cutoff or shelter deadline. Pausing or stopping while offline ends local tracking immediately and clears the stored coordinates when the server receives the update.

`npm run test:browser` includes `scripts/tracking-checks.mjs` (consent, estimates, fallback, stale flag, pause, stop, denied permission and role limits). Server behaviour is covered by `server/tracking.test.mjs` and `server/routing.test.mjs`.
## Notifications and reminders

Members of a private drive get a notification centre (sidebar › Notifications) and, if they opt in, Web Push messages on their phone while the app is closed. The public demo has neither.

- **Who is told what.** Volunteers: deadline reminders 15 minutes before a pickup is due, expired reservations, delivery confirmations, and changes (a route change awaiting approval, a changed pickup time or load, a hand-over, a shelter changing its request). Shelters: their items being collected, rerouted or adjusted, and changes to their own request. Coordinators: expired reservations, deliveries (including shortfalls), reassignments and shelter edits. The person who made a change is never told about their own action, and nobody receives an alert about someone else's pickup. Times in alert text are written in India time (for example `21 Dec, 6:00 pm IST`), and a volunteer whose access is paused receives no alerts or pushes until reactivated.
- **Preferences.** Each role sees only the types that apply to it. A muted type is not recorded and not sent.
- **Read and unread.** Alerts are listed newest first with an unread badge in the sidebar. Mark one read or unread, mark all, clear read ones. A member keeps their newest 40 alerts.
- **Outdated and duplicate alerts.** Every alert has a natural key (for example `deadline:{pickup}:{time}`), so a repeated scheduler run, a retried action or two writers cannot send it twice. A deadline reminder is hidden as soon as its pickup is collected, released or moved to another time.
- **Storage.** One item per member, `note:{drive}:{member}`, separate from the workspace so alerts never bump the drive version. It holds preferences, up to three push subscriptions, the alerts and the last 240 keys.
- **Scheduler.** The same one-minute sweep that expires reservations also sends reminders (`rate(1 minute)` in `template.yaml`, enabled only for private drives). Locally the server runs it on a timer: `WARMROUTE_SWEEP_MS` (default 60000, `0` turns it off). Items get a `nextReminder` attribute so the scan finds only drives with a reminder window open.
- **Push services.** Subscriptions are accepted only for the browser vendors' push hosts (Google FCM, Mozilla, Apple, Windows), because the server makes the request.

### Local setup, no cloud account or paid service

```bash
WARMROUTE_PUSH=mock npm start      # mock provider: no network, no keys
```

In mock mode the server accepts a stand-in subscription and records deliveries in memory (`outbox` in `server/push.mjs`) instead of contacting a push service. The browser check and unit tests use it. With neither mock mode nor VAPID keys set, push is off and the centre still works. Real push needs a secure origin (HTTPS or localhost) and a production build, because the service worker is registered only then.

### Real Web Push (VAPID)

```bash
npm run vapid                       # prints a new key pair
export VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:team@example.org
npm run build && npm start
```

Keep the private key in the environment or a git-ignored file. For AWS pass `VapidPublicKey`, `VapidPrivateKey` (NoEcho) and `VapidSubject` as SAM parameters. Their values are readable in the Lambda configuration, so move them to Secrets Manager if the account has other users. Messages contain only a short summary and a link, never quantities beyond the title text, handoff codes or locations.

Limits: a push that was already delivered cannot be recalled when a pickup changes later, but the centre hides it and the next message replaces it (same tag). A change is notified after it is committed, so a crash in between can drop one alert. Browsers can delay or drop pushes when the device is in a power-saving mode.

## Shelter and volunteer directories

Coordinators of a private drive get a **People & shelters** page. Public demo drives have none.

- **Shelters.** Name, locality, capacity, opening hours, an approximate map point and a verified flag, kept once and reused. Choosing a shelter when logging a request fills in its details and links the request. Each shelter shows open and past requests, deliveries and a fulfilment rate (delivered ÷ requested over its non-stale requests). Requests created before the directory existed are matched by name and locality. A deactivated shelter takes no new requests.
- **Volunteers.** Name, availability, transport (on foot to truck), carrying capacity and an optional phone number. The page shows active assignments, items in hand against capacity, completed trips and the on-time rate (deliveries that arrived by the request's deadline, over deliveries that had one), and a team summary (free now, on a trip, items in hand).
- **Search, filter, sort.** Both lists search by name or place and filter by status, verification, availability and transport. They sort by name, fulfilment, open requests, workload, completed trips or on-time rate.
- **Secure invitations.** **Invite a volunteer** creates the profile and a private link in one step, shown once. **New invite link** replaces it: the old link and any saved passkey stop working immediately.
- **Deactivation.** A deactivated volunteer is locked out at once and cannot claim, collect or deliver. Their live assignments are not dropped: the reservation stays exactly as it was, so stock is never double-booked, and the card warns that the work needs reassigning. Reactivating restores access, not ownership of loads that were moved.
- **Reassignment.** A coordinator moves a claimed, in-transit or return-due load to another volunteer. The same pickup keeps its ID, reservation and receipt trail, so it stays unique. Each hand-over is added to `assignments` on the pickup (newest five kept) and shown as earlier assignments. The new volunteer must be active, available, able to carry the load and free of other loads. If the coordinator also moves the pickup time, the arrival estimate moves with it (same travel time), and a time that would make the volunteer arrive after the shelter's deadline is refused. A load with a pending route change must be resolved first. The previous volunteer loses access to it, the new one receives the handoff code, both are notified, and location sharing stops for anyone left with no active trip.
- **Matching and dispatch.** A volunteer's saved capacity and availability are enforced when they claim: they cannot reserve more than they can carry or claim while marked unavailable. The claim form is prefilled from the profile, and volunteers edit their own profile under Dispatch.
- **Privacy.** A volunteer sees only their own profile, including their own phone number. A shelter sees only its own shelter record. Phone numbers appear only for coordinators and the volunteer. The directory contains no invitation or credential material.

Limits: 40 shelters and 40 volunteers per drive. Records live in the workspace document, so they count toward its 350,000-byte guard (about 24 KB for a full directory).

## Bulk imports and record management

Coordinators (and anyone in a demo drive) get **Import**, **Export CSV** and **Categories and sizes** on the Collection points and Shelter requests pages.

- **Templates and samples.** The import dialog offers a CSV or Excel template and a copy with sample rows for each kind. **Preview the sample data** runs the whole flow with no file. Columns are matched by name, so `Qty`, `Locality` or `Collection point` all work, and unknown columns are ignored and listed.
- **Preview before anything is saved.** Every row is checked with the server's own rules (`previewImport` and the server share one function). The preview shows row numbers as they appear in the spreadsheet, each error in plain words, and duplicates. Nothing is written until you press **Import**.
- **What is validated.** Name and locality length, no leading `= + - @` (spreadsheet formulas), item in the drive's categories (case-insensitive), size required exactly for sized categories, whole quantity 1 to 999, yes/no inspected (blank means not inspected, so it is not planned yet), priority, a future deadline that exists on the calendar (`31/02/2027` or `2027-02-29` is refused rather than rolled into March, and so is `24:00`), and latitude plus longitude together. `2026-12-21 18:00` is read as India time.
- **Duplicates.** A row with the same name, locality, item, size and quantity (and deadline, for requests) as an earlier row or an existing record, archived ones included, is flagged and skipped unless you tick **Import duplicate rows anyway**.
- **Errors.** By default one bad row rejects the whole file, with the first rows' errors in the message. Tick **Skip the rows with errors** to import the rest.
- **Retries.** The browser sends one action ID per preview, so a retry after a lost response is applied once. The server also fingerprints each file's content: importing the same content again is refused unless you confirm it is a deliberate repeat.
- **Limits, checked before writing.** At most 200 rows and 96 KB per import (other requests stay at 12 KB), 60 active and 120 total (active plus archived) entries of each kind, and the 350,000 byte workspace ceiling. Over any limit the import fails as a whole and the stored workspace is untouched.
- **Transactions.** An import is one command: it is applied to a copy of the workspace and stored with one conditional write, or not at all. Two coordinators importing at once cannot both succeed with the same file.
- **History and audit.** The newest 20 imports (file name, who, when, rows added and skipped, items) are listed under each page, and every import, archive, restore and catalog change appears in the activity feed.
- **Archive and restore.** Archiving removes an entry from the delivery plan and the working lists but keeps every receipt. It is refused while the entry has a live pickup (claimed, open, collected or return-due), unaccounted items, an open incident or a pending pledge, so a pickup can never be stranded. Archived entries cannot be edited, claimed, pledged to, or used as a reroute target until restored. An archived entry still counts toward the 120 total.
- **Categories and sizes.** Add up to 8 categories (optionally requiring a size) and 12 sizes of your own beside the built-in ones. They work in forms, imports, planning and filters. One that any entry uses, archived or not, cannot be removed.
- **Search, sort and filter.** Both lists search by name, locality, item or size, filter by item, priority (requests) and active, archived or all, and sort by name, locality, item, quantity, availability or remaining need.
- **Switching drives.** **Your drives** in the workspace dialog lists the drives this browser has opened. **Switch** reopens one without a link while this tab still holds its key; the server checks that key on every request, so switching never grants access. **Forget** removes the saved key. Coordinators can name a drive.

Spreadsheets are read in the browser (`read-excel-file`, `write-excel-file`, loaded on demand); only plain row data reaches the server. Exported CSV files neutralise formula-like cells.

## Analytics and demand forecasting

Coordinators (and anyone on a demo drive) open **Analytics** for figures computed from the drive's own records:

- **Observed results** for a chosen window (7, 14, 30 or 90 days, or custom dates in India time) and item, shelter or locality: items donated and delivered per day, shelter fulfilment, on-time delivery, claim-to-collection and collection-to-delivery times, expired or missed reservations, volunteer load factor, urgent versus normal requests and shortages by locality. Every figure has a “How is this calculated?” note and every chart has a table view.
- **Estimates**, kept in a separate hatched section: when each item's stock may run out, and a seven-day demand forecast under a weather scenario or the Open-Meteo night-minimum forecast. With too little history the page says so instead of guessing.
- **Export CSV** and **Export PDF** download exactly what is on screen. Observed results and estimates are separate sections.
- A demo drive offers **Open a 4-week sample** (also under *Share → 4-week sample history*): a synthetic drive with dated history, labelled as sample data on screen and in every export. It is not field impact.

```bash
node --test server/analytics.test.mjs
npm run build && node scripts/analytics-checks.mjs
```

See the [project report](PROJECT_REPORT.md#analytics-and-demand-forecasting) for each calculation, the API and the limits.

## Languages and accessibility

The whole app is available in **English, Hindi (हिन्दी) and Bengali (বাংলা)**.

- **Switcher.** The language menu sits in the header of every page. The choice is saved in the browser (`warmroute-language`), restored on reload, and sets `<html lang>`. With no saved choice the browser's own language is used when it is one of the three, otherwise English. A screen reader hears “Language changed to …” after a switch.
- **What is translated.** Inventory, requests, pickups, dialogs, validation and server error messages, alerts and notifications, incident reports, analytics (labels, notes, chart summaries), directories, imports and empty states. Dates, times and numbers follow the language (Hindi and Bengali dates, Bengali digits). Times stay in the time zone each screen already names (India time for analytics and alerts).
- **What is never translated.** Names and other text people type (shelters, volunteers, collection points, areas, notes, report descriptions), and the demo records' names. A message the server wrote earlier (for example an activity line) is shown in the reader's language with those names carried across unchanged.
- **Exports stay in English.** CSV and Excel import templates, column headers, CSV and PDF exports are data-interchange files and keep English labels (the PDF uses a Latin font). Their on-screen controls are translated.
- **How it works.** `src/i18n.mjs` is one small translation layer (no framework): the English sentence is the key, `t('… {name}', { name })` fills values, `tn` picks plurals and `tm` translates sentences composed by the server by matching them against the same dictionaries (`src/locales/hi.mjs`, `src/locales/bn.mjs`). A missing entry falls back to English, and `server/i18n.test.mjs` fails when any sentence found by `scripts/i18n-extract.mjs` lacks a Hindi or Bengali entry or drops a `{placeholder}`.
- **Adding a sentence.** Write it in English with `t()`, run `node scripts/i18n-extract.mjs --list` to see what is missing, then add the Hindi and Bengali text to the two locale files.
- **Keyboard and screen readers.** A skip link opens each page; every control is reachable and operable by keyboard with a visible focus ring; dialogs are native modal dialogs (focus moves in, Escape closes and returns focus to the control that opened it); toasts, errors, counts and the language change are announced through live regions; icon-only buttons have labels. The shortage map is a labelled region whose text alternative is the list of areas beside it (pins are keyboard-focusable and the list expands each area's details); every chart has a written summary and a table view.
- **Layout.** Pages are checked from 360 px upward in all three languages with no horizontal scrolling.

```bash
node --test server/i18n.test.mjs
npm run build && node scripts/language-checks.mjs && node scripts/accessibility-checks.mjs
```

`language-checks.mjs` completes a claim and a delivery in each language, reloads to confirm the language and typed names persist, and checks browser-language detection. `accessibility-checks.mjs` runs [axe-core](https://github.com/dequelabs/axe-core) (WCAG 2.0–2.2 A/AA and best-practice rules, including colour contrast) on every page and dialog in all three languages at 1280 px and 360 px against demo, sample-history and private drives, scans for interface text left in English, and drives the skip link, a dialog and the map data with the keyboard alone.

Alerts are translated in the notification centre, including the item count and the India time inside them ("20 Dec, 6:00 pm IST" becomes "20 दिस॰, 6:00 pm IST"). Phone push notifications are still sent in English, because the server does not store each member's language.

Known limits: axe-core finds roughly the machine-checkable share of problems, so a real screen reader pass is still worth doing before a release. Hindi and Bengali were written for this project (no professional translation review). Server messages that embed a custom value that is itself a sentence (for example a free-text note) are shown as typed. The map tiles and the OpenStreetMap credit stay in English.
