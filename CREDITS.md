# Credits

WarmRoute is released under the [MIT licence](LICENSE). It is built on the work below.

## Fonts

- **Anek Latin, Anek Devanagari, Anek Bangla** by Ek Type, under the SIL Open Font License 1.1, through the `@fontsource-variable` packages. The stamp on the statement ("हिसाब बराबर") uses a 1.5 KB subset of Anek Devanagari in `src/assets/stamp.woff2`, with its licence beside it in `src/assets/stamp-font-OFL.txt`.

## Libraries shipped in the app or the Lambda bundle

| Library | Licence | Used for |
| --- | --- | --- |
| React, React DOM | MIT | The interface |
| Lucide (`lucide-react`) | ISC | Icons |
| Recharts | MIT | Analytics charts |
| Leaflet | BSD-2-Clause | Shortage map |
| Leaflet.heat | BSD-2-Clause (© 2014 Vladimir Agafonkin) | Heat layer on the map |
| `qrcode` | MIT | Handoff QR codes |
| `jsqr` | Apache-2.0 | Reading a handoff QR from a photo |
| SimpleWebAuthn (`@simplewebauthn/browser`, `/server`) | MIT | Passkeys for private drives |
| `read-excel-file`, `write-excel-file` | MIT | Spreadsheet import and export |
| AWS SDK for JavaScript v3 (`@aws-sdk/client-dynamodb`, `/lib-dynamodb`) | Apache-2.0 | DynamoDB |
| `web-push` | MPL-2.0 | Optional Web Push |

## Tools used to build and test it

| Tool | Licence | Used for |
| --- | --- | --- |
| Vite, `@vitejs/plugin-react` | MIT | Build |
| ExtendDB (`@extenddb/dev`) | Apache-2.0 | A local database that speaks the DynamoDB API, for development and tests |
| Playwright | Apache-2.0 | Browser checks and the demo film |
| axe-core | MPL-2.0 | Accessibility checks |
| AWS SAM, cfn-lint | Apache-2.0, MIT-0 | The template |

## Data and services the app can call

- [OpenStreetMap](https://www.openstreetmap.org/copyright) map tiles, © OpenStreetMap contributors, only when a person chooses to show streets.
- [Open-Meteo](https://open-meteo.com/) weather and the [OSRM](https://project-osrm.org/) demo router, only when a coordinator asks for them in Dispatch.

## Research

- 197 shelter homes in Delhi with places for 7,092 people: [Deccan Chronicle, November 2026](https://www.deccanchronicle.com/nation/in-other-news/delhi-govt-to-install-400-extra-winter-tents-for-homeless-2005115) and [Patriot, 10 December 2026](https://thepatriot.in/cover-story/inside-delhis-shelter-homes-for-women-the-basics-are-broken-93084).

## AI tools

- OpenAI Codex, Claude Code and Codex Astra assisted with research, implementation, testing and release preparation.
- The film uses locally synthesized narration from [Kokoro](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) with [kokoro-js](https://www.npmjs.com/package/kokoro-js), Apache-2.0, and FFmpeg for encoding. The title cards and diagrams were drawn for the film.
- An earlier version of the dashboard used artwork generated with OpenAI's ImageGen tool. That artwork has been removed from the app.

## People and places in the demo

Every person, shelter and quantity in the demo drives is invented, apart from the names of the two cities. "Seva" and "Asha" are common words, not real organisations.
