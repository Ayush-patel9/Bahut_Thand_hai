# WarmRoute submission packet

**Project title** · WarmRoute


**Tagline** · Get winter donations where they're needed, even when plans change.

**Problem.** A student winter drive can have committed donations, volunteers moving stock and changing shelter requests at the same time. A shared spreadsheet can leave two people taking the same assignment or strand already collected stock when the original destination needs fewer items.

**Solution.** WarmRoute allocates stock against shelter demand by priority, deadline and existing coverage. It records a volunteer claim, collection, actual receipts and returns. A confirmed change to a collected load can split it between the original destination, an eligible alternate and a physical return. The losing volunteer can review the next valid task. The coordinator can also preview donations and copy a collection request for the precise unmet quantity.

**Unique selling proposition.** From the first claim through a mid-route change, a single stock ledger keeps the inventory balance, shelter needs and next volunteer action in sync. A partial receipt reopens demand. Goods become available only when their return is recorded. Two browsers can verify the same committed result.

**Technical architecture and AWS.** React and Vite render dispatch, inventory, and activity views. A shared JavaScript planner calculates allocations and read-only projections. The server verifies mutations against the current workspace. The SAM template connects an API Gateway HTTP API to Lambda, which serves the frontend and uses AWS SDK conditional writes on a DynamoDB workspace item. The assessed release passed SAM validation and build. The packaged Lambda handler exercised local ExtendDB. Cloud verification remains pending. See the [AWS review](aws.md).

**Measured demo result.** Two browser sessions produced one HTTP 200 and one 409 on a competing 14-sweater claim. A read-only +12 preview moved planned allocations from 14/10 to 21/15 while saved stock stayed at 24. After Seva revised its request to six, the team committed a 6/8 split. Three receipts of 6, 8 and 10 accounted for all 24 sweaters and left two still needed at Asha. With revised demand fixed, an unchanged trip could have delivered 16 with eight to return. This is a fictional scenario and a comparison of one trip.

## Exact recording script · 2:50

Record a 16:9 browser window at 1080p with the address bar, bookmarks and desktop outside the capture. Open a fresh demo and a second independent browser profile. Position the sweaters section before starting. Hide links, request paths and account identifiers from anything you record. Use the observed winning alias. Avoid speeding up spoken counts. Trim navigation pauses.

| Time | Screen and action | Voiceover |
| --- | --- | --- |
| 0:00–0:15 | Frame the sweaters row. Open the donation preview, enter 12, hold on the changes and close it. | “WarmRoute helps a student winter drive keep supplies moving when plans change. We have twenty-four sweaters for forty-eight requested. Twelve more would move the plan from fourteen and ten to twenty-one and fifteen. This preview leaves our stock untouched.” |
| 0:15–0:40 | Choose **24 ready to assign**, select Seva's 14 in the race and enter a cutoff about 30 minutes from now. Hold on the two outcomes. | “Both volunteers try to take the same fourteen sweaters. Each claim checks the current workspace version. One is accepted. The second is blocked. Only one driver has the bundle.” |
| 0:40–0:58 | Select **Review next pickup**, enter the other alias, confirm Asha's 10, then mark only Seva's 14 collected. | “The other volunteer can review Asha's ten and confirm the claim. All twenty-four sweaters are reserved. Fourteen have physically left the collection point.” |
| 0:58–1:35 | Open **Change delivery** on the 14. Enter 6, choose Asha and hold on 6 kept, 8 sent, 0 returned. Confirm, then refresh the second browser. | “Another group has covered twenty-two of Seva's request. Seva now needs six from this drive. Asha has room for eight more. The coordinator confirms with both shelters and the driver. WarmRoute saves both legs together. The second browser sees the same assignments, and the driver still holds fourteen sweaters.” |
| 1:35–2:05 | Record receipts 6 and 8. Collect and deliver the original 10. Show the delivery states and briefly show the CSV or activity. | “We record what each shelter actually receives. Six go to Seva, eight go to Asha on the changed route, and the second volunteer delivers ten. That's twenty-four received, including eighteen at Asha. Asha still needs two.” |
| 2:05–2:32 | Show the storage badge, conditional version check in `server/store.mjs` and sanitized test output. | “This run used ExtendDB locally through the AWS SDK. The conditional write accepts only the current version. AWS SAM validated and built our API Gateway, Lambda and DynamoDB template, and we ran the packaged Lambda handler locally.” |
| 2:32–2:50 | Return to Overview, open **2 more needed**, show the text and copy it. End on the draft. | “The coordinator can now ask for exactly two sweaters. With the revised requests, the original trip could deliver sixteen before bringing eight back. In this simulation the changed plan delivered all twenty-four on the same run.” |

After a verified cloud run, replace the 2:05 line and footage with “This demo runs on AWS. API Gateway sends each request to Lambda, which uses a DynamoDB conditional write. Here are the two results and the saved state from DynamoDB.” Show only evidence from that actual run.

## Submission checks

- The organizer's schedule lists the event on December 17–20, 2026 with submissions closing Sunday at midnight IST. Verify the exact timestamp on the submission form. Check team check-in and AWS Builder Center student verification.
- Review ownership, credits and licence disclosures. Confirm the public repository URL and the public or unlisted YouTube video in a signed-out browser.
- Submit once per team before the form closes. Include the short write-up above, use the final video under three minutes and keep the receipt.
- The hosted demo URL can be included once deployed and tested. The local evidence packet is available now.

[Event schedule](https://www.wemakedevs.org/aws/winter#schedule), [Official rules](https://www.wemakedevs.org/aws/winter/rules)
