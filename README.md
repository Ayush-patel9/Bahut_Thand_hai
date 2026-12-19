# WarmRoute

WarmRoute is a winter donation workspace for student-led volunteer groups. A coordinator can record donated blankets, jackets, sweaters, and winter kits, see what nearby shelters still need, and assign pickups through delivery.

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

The demo shows a short supply split between shelters and a missed pickup reopened for a replacement. Two volunteers can try to take over the same pickup. The datastore accepts one claim and WarmRoute reports the other as blocked.

## Run locally

With Node.js 22+ and npm installed, run the following from the repository root.

```sh
npm ci
npm run dev
```

Open [WarmRoute locally](http://localhost:5173/). The first visit creates a demo workspace. Choose **Share → New blank workspace** to enter your own records. Demo links allow shared editing. New blank drives use private role links. Save your coordinator link from **Share** before closing the tab.

The dev command starts AWS-maintained [ExtendDB](https://github.com/ExtendDB/extenddb) automatically and persists data to the ignored `.warmroute/workspaces.sqlite` file. It uses the same AWS SDK calls and conditional writes as the cloud deployment. Node runs the API and Vite serves the development frontend. A single-process file adapter is available with `WARMROUTE_STORAGE=file npm run dev`.

```sh
npm test
npm run build
```

The tests run against an isolated ExtendDB instance in memory by default. They cover deadline order, simultaneous claims, missed pickup recovery, partial and missed deliveries, and duplicate return reports.

## What works

- **Collection points and shelter requests.** Log stock and set a priority and optional needed-by time for each request. Older records can be used as-is or given a deadline.
- **Delivery plan.** Higher priorities come first. Within a priority, feasible upcoming deadlines come before undated requests. Reconfirm and extend missed deadlines to resume suggestions. For the same item, priority, and deadline, the planner shares scarce stock based on request sizes and what each shelter already has delivered or set aside. It prefers collection points in the same area. The workspace shows remaining gaps and deliveries recorded by the deadline. [Gralla et al. on aid delivery priorities](https://doi.org/10.1111/poms.12110) · [Sengul Orgut et al. on equitable donation allocation](https://doi.org/10.1016/j.ejor.2018.02.017)
- **Missed pickups.** Private drives expire uncollected claims at the pickup cutoff on the next poll or action. The demo retains a manual backup workflow. If the items are still waiting after that time, the coordinator can reopen the pickup while keeping the items set aside for the same shelter. A replacement can take it over, or the coordinator can return the items to available stock. [Shi et al. on volunteer dispatch and backup planning](https://doi.org/10.1609/AAAI.V34I08.7051)
- **Delivery and returns.** Record how many items the shelter actually received, even if none arrived. The unfilled need goes back into the plan while the items remain marked as still to account for. Record physical returns to the original collection point to make those items available again. The activity log and pickup export show what arrived and what was returned.
- **Shared workspace and activity.** The dashboard separates delivered, reserved, and unclaimed units. Updates refresh when the page regains focus and every 15 seconds while visible. Coordinators can export pickup records to CSV.
- **Claim race demo.** The demo workspace sends two parallel API requests for the same eligible allocation and shows whether each request succeeded or conflicted.

## Run a private drive

1. Choose **Share → New blank workspace**. Save the coordinator link privately. Use one browser tab per role. Credentials stay in session storage after opening an invitation. Anyone holding a link can use that role. All invited members can read the drive. Use aliases only.
2. The coordinator enters inspected stock and shelter needs. Pick an exact jacket size and set the delivery deadline. Under **Share**, generate a separate volunteer invitation for each driver and a shelter invitation for each request line. Send links through a trusted channel. Only the receiving shelter link can confirm receipt on that line.
3. A volunteer chooses a match, capacity and pickup cutoff. Confirm collection online before leaving the site. Each volunteer link can hold one active load. A deadline reduction before collection can resize or cancel holds. Check the new count before taking anything.
4. Change the requested total under **Shelter requests**. Include prior receipts. A reduction trims holds first. Any excess in transit stays with the driver. Under **Pickups**, the coordinator selects **Change delivery**, reviews an alternate stop or return and requests approval. The driver accepts or withdraws the proposal. If the workspace changed, withdraw and propose again. A coordinator logs physical returns.
5. Match the short pickup ID at handoff. Shelter staff enter the usable count and inspection result. A shortage reopens demand. Export pickup history as CSV. **Tonight Gap** separates outstanding demand from expected arrivals by deadline. The coordinator can copy a shortage notice after selecting a staffed point. Every donation still requires intake.

### Limits and assumptions

- Travel is a synthetic estimate of 15 minutes within an area and 35 across areas. The first retained stop of a reroute is estimated at 15 minutes. Verify real opening hours, capacity and journey safety with the destination. This is a greedy planner.
- After 24 hours requests need reconfirmation by editing and saving. The deadline KPI uses the current request totals and the deadline recorded at each receipt. Stale and undated lines are excluded. The metric does not measure people served.
- Expiration uses the server clock on reads and writes, including the visible tab’s 15-second poll. No background scheduler runs. A physical collection without online confirmation requires manual reconciliation. Collected units never expire. Do not collect offline.
- The whole drive uses a single versioned item. Up to 60 entries per register, 180 retained pickup legs and a 350,000-byte JSON guard apply. IDs and events are retained within that bound. Retries return current state. Export regularly. Private invitation links are bearer credentials with no identity provider or self-service recovery. Older drives created without role links remain shared. Create a new private drive for the protected workflow.

## Replay the disruption

Choose **Share → 60-blanket demo** for a synthetic, shared rehearsal. Race for North’s 40, take East’s 20 and collect both. Edit North to 15 and East to 45. Change the North run to send 25 to East, then record the three receipts. Use a private drive for distinct driver and shelter approvals.

Run `node scripts/local-replay.mjs` for an isolated ExtendDB run. See the [HTTP event log](evidence/local-replay.json) and [test output](evidence/tests.txt). Run the HTTP replay against a running local server with `node scripts/replay.mjs http://127.0.0.1:8787`. It creates an isolated synthetic private drive, runs 50 concurrent claims and prints JSON with statuses, receipts and audit events. Supplying your deployed HTTPS origin runs two competing attempts to limit load. A replay creates persistent test data.

In this scenario the unchanged routes would cover min(40,15) + min(20,45) = 35 of 60. The local replay accepted 15, 25 and 20, covering 60. This compares a static counterfactual to simulated receipts. A separate test compares nearest-first with urgency on two reachable shelters competing for ten blankets. Neither result estimates field impact.

## AWS architecture

```mermaid
flowchart LR
  Local["Local browser"] --> Vite["Vite and Node API"]
  Vite --> SDK["AWS SDK for JavaScript"]
  SDK --> Extend["ExtendDB (AWS open source)"]
  Cloud["Cloud browser"] --> Gateway["API Gateway HTTP API"]
  Gateway --> Lambda["Lambda serves the UI and API"]
  Lambda --> Dynamo["Amazon DynamoDB"]
```

The API checks stock and demand together inside a bounded workspace item. Each successful write increments its version. DynamoDB compares the stored version before committing, so a concurrent write forces a fresh read and validation. Valid retries retain the same action ID. This design suits a small drive with infrequent overlapping edits. [AWS DynamoDB optimistic locking](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/BestPractices_OptimisticLocking.html)

### Cloud deployment

The SAM template packages the frontend and API in one Lambda, gives it read and write access to only its DynamoDB table, and exposes it through one API Gateway URL. A deployment requires an AWS account with a configured profile and the AWS SAM CLI.

```sh
npm run package:aws
sam validate
sam build
sam deploy --guided
```

Open the stack’s `AppUrl` output and check that the storage label reads **Amazon DynamoDB**. Demo workspaces in the cloud expire after 14 days without edits. Blank workspaces persist. The demo uses editable workspace links. Use a volunteer alias and keep beneficiary or contact details out of demo data.

## Demo recording outline

1. **0:00–0:35** Open a fresh demo through **Share → New demo**. In the delivery plan, filter to sweaters and show the split between the two shelters with the same deadline. Both still show a gap.
2. **0:35–1:20** Open **View pickups** from the missed pickup notice. Reopen the missed jacket pickup and show that the jackets are still set aside for Umeed Transit Home.
3. **1:20–2:05** Choose **Try two volunteers**, enter a future pickup time before the shelter’s deadline, and send both claims. Show the accepted and blocked claims. Explain how the conditional write in the AWS data layer prevents both volunteers from taking over.
4. **2:05–2:55** Mark the replacement pickup collected. Record 5 of the 8 jackets received. Show that Umeed’s on-time total rises by 5, the other 3 are still needed, and stock stays the same. Record the 3 jackets returned to their collection point and show them become available again. These are expected outcomes for the sample workspace.

The event page lists **Sunday, December 20, 2026 at midnight IST** as the submission deadline. The rules require a public repository, a short writeup, and a public or unlisted YouTube demo under three minutes. The demo must show where AWS fits. [Event schedule](https://www.wemakedevs.org/aws/winter#schedule) · [Submission rules](https://www.wemakedevs.org/aws/winter/rules)

## Credits

- OpenAI Codex assisted with research, implementation and verification. The built-in OpenAI ImageGen tool created the [hero artwork](public/winter-donations.webp) from the project prompt in [CREDITS.md](CREDITS.md).
- Third-party libraries include React, Vite, ExtendDB, and the AWS SDK. Package versions are recorded in `package-lock.json`. Lucide supplies ISC-licensed icons, and Manrope is distributed under the SIL Open Font License.
