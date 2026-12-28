# Retake exact shots

Use this path to revise a hard cut while preserving every other decoded frame. A common example is replacing selected subtitle plates with clean versions while keeping the recorded mix. Start from a screened MP4 with independent keyframes at each edit. Keep original files in an immutable version store. Remuxing may change container metadata.

## Extract an editable version

```sh
node src/cli.ts screen clock.json before.mp4 before
node src/cli.ts split before before.mp4 stage
node src/cli.ts route before/receipt.json before.mp4 notes.json animator > jobs.json
```

`split` copies picture packets into `stage/shot-ID.mp4`, checks every resulting clip against the frame clock and writes `delivery.json` last. If a segment starts late, has the wrong duration or fails to decode, supply the original timed shots. The soundtrack stays with the master. Each frame note in `director.frames/1` authorizes changes to its containing shot. The agent can use `conform_route` to inspect the same repair assignments without dispatch.

## Rehearse collection on one machine

Replace the requested silent segments in a new staging area. Keep the exact frame count, dimensions, codec, pixel format, color labels and rate. The example below changes segment `s02`. The delivery command inspects every staged clip and keeps the master mix separate.

```sh
node src/cli.ts delivery clock.json stage > revised.json
npm run rehearse -- revised.json selection.json
node src/cli.ts retake before before.mp4 notes.json stage selection.json after
node src/cli.ts compare before after s02
```

The rehearsal runs the Workflow SDK in a temporary local test world. It submits each measured receipt in reverse order, then checks the complete result against the synchronous collector. It creates no remote workers. For live workers use the host's [durable collection](collection.md) result as `selection.json`. For simple local work, `node src/cli.ts collect revised.json > selection.json` produces the same shape.

## Review and restore

`retake` checks every selected source digest, copies staged inputs into an isolated temporary folder, concatenates the picture and keeps the original audio packets. It screens the new file before exposing `master.mp4`, `selection.json`, `comparison.json` and `receipt.json`. It rejects drift, a change in any other shot, an altered decoded mix, changes in recorded color tags or an untouched requested shot. Inspect returned review frames at full size. This workflow covers one picture and optional audio. It drops chapters and extra tracks. Preserve a separate archival original.

For a reverse edit, use the new receipt and the new master as the starting point, issue correction notes against that exact film hash and supply the original staged clips and selection. Compare the restored version with the first screening. Zero changed frames and matching audio show sample equality. For byte-identical restoration use the preserved original file.

## Check a product demonstration

`node src/cli.ts clicks clock.json links.json takes foley.json` checks a capture index against measured source movies and browser journals. Each take uses a matching `ID.mp4` and `ID.json`. The optional Foley file lists [master frame, stereo pan] pairs. The report contains source digests, target type, source frame and master and shot-local positions.

A source click needs a matching trusted event report, client coordinates, pointer path, timestamp, source digest and journal digest. It may appear once in the edit. The host still needs to watch the corresponding master frames for the result of the click. The command does not open any URLs.
