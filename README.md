# WarmRoute

A student volunteer leaves the hostel gate with 20 donated blankets. Halfway to the shelter, the phone rings. They need only 12. **Who has the other eight?**

WarmRoute is a passbook for a winter drive. It follows a bag from the collection point to the driver to the people who count it at the door.

![The final count shows 12 at Seva, 7 at Asha and 1 written off, with the हिसाब बराबर stamp](docs/images/tally.jpg)

## Try the story

With Node.js 22 or newer and npm, run these commands in the repository.

```sh
npm ci
npm run build
npm start
```

Open [the story on this computer](http://127.0.0.1:8787/?new=story). Follow the six buttons on **Tonight**. The names and shelters are fictional. The claims, receipts and tally go through the running app.

1. Priya and Ravi claim the same bundle. One wins. The other gets the jackets.
2. Seva needs fewer blankets. The coordinator offers another stop at Asha. Both the original count and the proposed stops stay visible until the driver agrees.
3. Seva confirms 12. Asha accepts 7 of 8 and reports damage. The last blanket stays on the books until the coordinator records the reason for writing it off.
4. **Tally now** replays the passbook and checks each holder against the drive. The stamp belongs to that drive and version. **12 + 7 + 1 = 20. हिसाब बराबर.**

![The two stops after driver approval](docs/images/two-stops.jpg)

After the story, choose **Try to make it lose a blanket**. One browser simulates 25 volunteers asking for one blanket each. On a fresh drive with 20 blankets, [the local check](docs/evidence/local-2026-12-20.json) recorded **20 accepted, 5 refused, 0 unanswered**. The passbook still counted 20. The [Chrome walkthrough](docs/evidence/check-story-2026-12-20.txt) checks each step and the blanket drawings.

## What if the shelf is wrong?

On **Runs**, open a claimed run and enter the count before leaving. If only 18 of 20 are there, the other two stay recorded at the collection point. They cannot be claimed again until someone finds them and records a recount in **Stock**. The [pickup tests](docs/evidence/verification.txt) cover this and an empty shelf.

## Where AWS fits

```mermaid
flowchart LR
  C["Coordinator and phones"] --> G["API Gateway"]
  G --> L["Lambda · check the plan"]
  L --> T["DynamoDB transaction"]
  T --> D["Versioned drive"]
  T --> P["Passbook line"]
```

[AWS SAM](template.yaml) builds the handler that serves the page and enforces the inventory rules. A DynamoDB [transaction](server/store.mjs) saves the new drive and a passbook line together. If someone else saved first, the server reads the latest plan and checks the claim again. An ordinary claim tied to a stale plan is refused. The dare asks for a single unit against the current count.

**Deployment status** — The SAM-built stack is deployed in `ap-south-1` (Mumbai): [open the live story](https://qhlgxb26me.execute-api.ap-south-1.amazonaws.com/?new=story). On 20 December 2026 the [live check](docs/evidence/live-2026-12-20.json) at commit `604e5c0` reported Amazon DynamoDB as storage. 25 taps for 20 blankets gave 20 accepted, 5 refused and 0 unanswered, the story finished with a matching tally, and claims took 205 ms at the median and 426 ms at p95. The film was recorded on the same SAM-built handler running locally with ExtendDB, which implements the DynamoDB API ([recording evidence](docs/evidence/recording.json)). See the [deployment steps](docs/release/aws.md).

## Scope and limits

- Designed for small drives. One document holds the plan, so a busy drive can return “try again.” The measured demo covers 25 concurrent requests. It makes no throughput guarantee for hundreds.
- `npm start` uses a single-process file store with sequential writes. `npm run dev` uses local ExtendDB. [Engineering notes](docs/engineering-notes.md) cover persistence, retries and tests.
- Anyone with a shared demo link can edit it. Use fictional data. Private drives use role invitations. The story and private drives wait for driver approval. Open drives and the larger sample apply a coordinator’s change immediately.
- English, हिन्दी and বাংলা are available throughout. Spoken directions depend on the device’s voices. See the [guide](docs/guide.md), [write-up](docs/SUBMISSION.md), [credits](CREDITS.md) and [MIT licence](LICENSE).
