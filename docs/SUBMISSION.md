# WarmRoute: write-up

**The problem.** Student groups across India collect blankets and take them to night shelters. The plan lives in a group chat, so two people set off for the same bag, and when a shelter's needs change nobody knows what is already on the road.

**What we built.** WarmRoute is a passbook for donated blankets. It always knows who is holding each one. Two people cannot be promised the same blanket, but that is the easy half. When a shelter calls to say it needs fewer, a load that is already moving can be split: the app lists who else is short and splits the load to the shelter you pick, reads the change aloud to the rider (in Hindi when the phone has a Hindi voice), and waits for a yes. Each shelter counts what arrives. Anything torn, returned or not found stays on the books until it is explained.

**Where AWS fits.** API Gateway and Lambda are set up to serve the app and the rules. On DynamoDB, every change is one transaction that saves the new state and a passbook line together or not at all. Adding the passbook up from its first line must give the same count. The whole stack is one SAM template. Against a local DynamoDB-compatible database on 20 December 2026, 25 simultaneous claims for 20 blankets gave 20 accepted and 5 refused, with 20 of 20 accounted for. {{If deployed: replace the previous sentence with "On the live stack in {{region}} on {{date}}, 25 simultaneous claims for 20 blankets gave {{accepted}} accepted and {{refused}} refused, with {{tally}} of 20 accounted for." from docs/evidence/live-<date>.json.}}

**In use.** {{one or two true sentences about Sunday's run, or delete this paragraph}}

**Built with help from** OpenAI Codex. Libraries, fonts and research are credited in CREDITS.md.
