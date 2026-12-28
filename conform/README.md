# Director Conform

Give a renderer an exact shot range. Collect its delivery independently of the others. Screen the cut, send a correction to its owner and check what else changed.

A **clock** fixes one edit to one plan. A **receipt** binds the result to media. The **supervisor** decides whether the work is good enough. The five agent tools never read files, start workers, spend model credits or grant approvals.

## Try a complete cut

From this folder, use Node 24.2 or newer, npm, Python 3 with Director's dependencies, FFmpeg and ffprobe. The media tests need libx264, AAC, lavfi and the framehash muxer. Use a filesystem with hard links. The example uses a POSIX shell.

```sh
npm ci --ignore-scripts
npm run check
work=$(mktemp -d)
node src/cli.ts cut fixtures/cut.json 320 180 silent > "$work/clock.json"
ffmpeg -v error -f lavfi -i color=red:s=320x180:r=24 -frames:v 9 -an -c:v libx264 "$work/shot-s01.mp4"
ffmpeg -v error -f lavfi -i color=blue:s=320x180:r=24 -frames:v 15 -an -c:v libx264 "$work/shot-s02.mp4"
node src/cli.ts bind "$work/clock.json" "$work" > "$work/bindings.json"
node src/cli.ts render "$work/bindings.json" "$work" "$work/review"
node src/cli.ts screen "$work/clock.json" "$work/review/master.mp4" "$work/rescreen"
node src/cli.ts compare "$work/review" "$work/rescreen" s02
```

The example changes color at frame 9. The second inspection should report zero differences. View `contact.png` as one row per shot, ordered first, quarter, middle, three-quarter and last. `strip.png` samples the mean RGB along the cut. Look at `receipt.json` for the exact sample numbers. A completed screening writes that receipt last. Retry incomplete work in a fresh directory.

## Choose an input

| Input | Command | Outcome |
| --- | --- | --- |
| Director `director.cut/1` | `cut CUT.json WIDTH HEIGHT AUDIO` | Numbered shots, original timing and source digest |
| `film_timeline` version 1 | `plan PLAN.json` | Original shot IDs, captions and plan hash. Pass the intact, ordered JSON object. |
| `director.clock/1` | `clock CLOCK.json` | Frame ranges and screening positions |
| Aligned words | `captions CLOCK.json CUES.json` | Reading speed, overlaps, edit crossings and frames to inspect |
| Existing master | `screen CLOCK.json FILM.mp4 NEW-DIR` | Full decode, sample images, hashes and technical inspection |
| Director notes | `route RECEIPT.json FILM.mp4 NOTES.json WORKER` | A scoped repair packet and a correction for each affected shot |

Prefix each command with `node src/cli.ts`. Use `--help` for the full list and `schema` for the input shape. Audio can be `required`, `optional` or `silent`. Times use integer zero-based frames with exclusive ends. A clock supports 1–16 distinct shot IDs, 1–120 whole fps, even dimensions from 16 to 8192 and up to 30 minutes. JSON file inputs are limited to 256 KiB.

A cue has `start`, `end`, `phrase` and a list of `words` with `start`, `end` and `text`. Joining the trimmed words with single spaces must give the phrase. A cue may span a cut. The report asks for inspection on both sides and flags a cut inside a word. The one-second and 20-grapheme-per-second checks are prompts for review.

## Collect and assemble

1. Give each worker the same clock. Stage silent, square-pixel CFR files called `shot-ID.mp4`. Run `shot CLOCK.json DIRECTORY ID` on the host to measure each delivery.
2. Pass `{clock,receipts}` to `collect` as a JSON file or use the [durable collector](docs/collection.md). Workers can finish in any order. An identical retry is harmless. Two different files for one shot require a supervisor to select a revision.
3. Stage a single full-length `mix.wav` for sound. Duration tolerance is 1 ms. Run `bind` against the staging area. For a distributed cut, pass the collection result to `bind CLOCK.json DIRECTORY SELECTION.json` to require a digest match for every shot. Keep inputs immutable during the run.
4. `render` checks the binding again, concatenates pictures on the frame clock, encodes H.264 4:2:0 and optional AAC, then screens the result. It is an SDR review encoder. Preserve original masters for grading. Use `screen` directly for a master made elsewhere.
5. The technical `inspection.json` can enter the film engine's review step when the clock came from its plan. The reviewer supplies observations after opening the output. [Director screening](../screening.py) produces `director.frames/1` notes. Supply 1–8 distinct notes within Director's combined 1024-byte correction budget.

## Constrain a repair

Follow the [retake walkthrough](docs/retake.md) to split a master, collect replacement shots with Workflow, reassemble the picture without re-encoding and compare the result. It also covers source and browser event checks for demonstrations.

```sh
node src/cli.ts changes original-clock.json new-clock.json
node src/cli.ts route review/receipt.json master.mp4 notes.json animator
node src/cli.ts compare before after s02 s04
```

`changes` compares schedules. `route` checks the movie hash before returning jobs for [Director's worker interface](../AGENT-TOOLS.md). Each packet names a `shot-ID.mjs` module and includes local frame numbers plus neighboring frames to inspect. The host supplies the original source and movie. Review any other source format manually before assigning that module contract.

`compare` aligns decoded pixel hashes by shot ID and local frame, including shots that moved. It reports changed frames in the new cut, prior lengths, removed shots and up to 16 exact spans per shot. For matching clocks, append allowed shot IDs to lock everything else. Exit 3 means a change outside that set, a changed decoded mix or a change in primaries, transfer, matrix or range. Exit 1 signals invalid data. Exit 2 signals bad arguments.

Re-encoding, changing decoders or transcoding the mix can introduce sample differences. Compare like encodings on the same host. A receipt assumes a trusted host and storage. Re-screen externally supplied media. Check artistic quality, title safety, rights and editorial intent separately.

## Connect the tools

- `npm run dev` offers five tools on `http://127.0.0.1:3027/eve/v1/mcp`. The local development identity is for a trusted machine. Eve denies it in production. The channel disables remote agent invocation.
- Set `DIRECTOR_EVE_MCP_URL` to that URL on Director's team profile. See [Director installation](../INSTALL.md). Run `npm run native` after installing the root DSH runtime. It exercises a temporary profile and native tool discovery with no provider key. Focused single-file workers keep their existing tool limits.
- Import `conformTools` from `src/ai.ts` in an AI SDK host. DeepSeek follows the enclosing Director configuration. Inference requires separate provider credentials.
- Run `npm run browser` to build the [standalone browser module](docs/browser.md). A page can register it through WebMCP or invoke the same actions directly.
- `node src/cli.ts guides resumeHook` scans the full installed Eve, Workflow and AI SDK guides for version-specific file and line references. `node src/cli.ts catalog NEW-DIR` records their digests and paths in Markdown and JSON.

See the [source map](docs/map.md), [research notes](docs/research.md) and [collection protocol](docs/collection.md). Run `npm run check` after changing schemas, tool names or SDK pins.
