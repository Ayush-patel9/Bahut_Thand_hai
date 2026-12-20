# WarmRoute

A student group collects blankets for a December shelter run. Two volunteers answer the same group chat. One leaves with the bag. Then the shelter calls to say it needs fewer blankets. Who has the rest?

WarmRoute keeps a passbook for the drive. A volunteer can claim only available stock and count it before leaving. If the shelf is short, the missing items stay against the collection point. On the road, a coordinator can propose another stop. In the guided story, the original load stays with the driver until they agree.

Seva takes 12 blankets. Asha confirms 7 and flags a torn one. The coordinator records the write-off. WarmRoute replays the passbook before stamping the count हिसाब बराबर. All 20 are accounted for. The people and shelters are fictional.

We used AWS SAM to build the Lambda handler, tested it locally with ExtendDB and deployed it to AWS in ap-south-1 ([live app](https://qhlgxb26me.execute-api.ap-south-1.amazonaws.com/?new=story)). Our template connects API Gateway to Lambda and two DynamoDB tables. A conditional transaction writes the drive and its passbook line together. If another claim wins first, WarmRoute rechecks the plan.

In our [local test](evidence/local-2026-12-20.json), one browser simulated 25 simultaneous claims for 20 blankets. The server accepted 20 and refused 5. [The recorded run](evidence/recording.json) used the SAM build. On the deployed stack, the [live check](evidence/live-2026-12-20.json) saw the same result (20 accepted, 5 refused, 0 unanswered, tally 20) with Amazon DynamoDB as storage.

OpenAI Codex, Claude Code and Codex Astra assisted with development, tests and release preparation. [Credits](../CREDITS.md) list the libraries, assets and narration tool.
