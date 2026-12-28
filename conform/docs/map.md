# Conform file map

The browser and agent interfaces operate on supplied data. The host alone handles authentication, files and subprocesses. The local command surface is separate from the long-lived SDK collector.

```mermaid
flowchart TD
  eve[Eve MCP] --> actions[Typed actions]
  ai[AI SDK] --> actions
  browser[WebMCP] --> actions
  actions --> clock[Clock and cues]
  actions --> receipts[Shot receipts]
  actions --> route[Correction jobs]
  host[Authenticated host] --> owners[Check assignment]
  owners --> workflow[Workflow inbox]
  workflow --> receipts
  receipts --> selected[Selected deliveries]
  clock --> media[Measure staged files]
  selected --> media
  media --> render[Assemble or retake]
  route --> render
  render --> screen[Screen the master]
  screen --> compare[Compare decoded frames]
  compare --> supervisor[Supervisor review]
  supervisor -->|Revise| route
```

[Machine-readable annotations](map.json) cover every file in this extension. Generated runtime outputs and installed dependencies are excluded.

## Workspace

| File | Purpose and use |
| --- | --- |
| [README.md](../README.md) | Entry point for a two-shot exercise, CLI syntax and limits. Start here before running a real conform. |
| [.gitignore](../.gitignore) | Excludes installed dependencies, generated builds, review media and local Workflow state. Keep original media outside the checkout. |
| [package.json](../package.json) | Pins the host and script interface. Use npm run check for the end-to-end test suite. |
| [package-lock.json](../package-lock.json) | Locks the dependency graph and package integrity values for npm ci. |
| [tsconfig.json](../tsconfig.json) | Checks Node ESM, erasable TypeScript and strict types without emitting code. Run npm run typecheck. |
| [vitest.config.ts](../vitest.config.ts) | Loads the Workflow compiler against src so integration tests exercise actual resumable runs. |
| [fixtures/cut.json](../fixtures/cut.json) | A 24-frame Director source with an edit at frame 9. Use it for the first assembly and boundary tests. |
| [src/.gitignore](../src/.gitignore) | Keeps local compiler work files out of the tracked source tree. |

## Agent interfaces

| File | Purpose and use |
| --- | --- |
| [agent/agent.ts](../agent/agent.ts) | Configures Director's DeepSeek model and disables default tools. Use a separate provider account only when invoking a model. |
| [agent/instructions.md](../agent/instructions.md) | Defines how the agent names frames, treats untrusted text and escalates screening to the host. |
| [agent/channels/mcp.ts](../agent/channels/mcp.ts) | Names the five published tools, selects local authentication and disables remote agent calls. Start with npm run dev. |
| [agent/tools/conform_captions.ts](../agent/tools/conform_captions.ts) | Publishes the cue alignment action. Use it to find a cut during speech. |
| [agent/tools/conform_changes.ts](../agent/tools/conform_changes.ts) | Publishes the edit comparison action. Use it to locate moved shots and plan fresh samples. |
| [agent/tools/conform_clock.ts](../agent/tools/conform_clock.ts) | Publishes the timeline action. Use it to map each shot onto absolute frame numbers. |
| [agent/tools/conform_collect.ts](../agent/tools/conform_collect.ts) | Publishes receipt collection. Use it to list missing shots before staging. |
| [agent/tools/conform_route.ts](../agent/tools/conform_route.ts) | Publishes note routing. Use it to prepare shot-specific corrections for Director. |
| [src/actions.ts](../src/actions.ts) | Owns the shared action names, request schemas, annotations and callable handlers. Add or change a tool here first. |
| [src/ai.ts](../src/ai.ts) | Wraps each local action as an AI SDK tool. Import conformTools into a model host. |
| [src/webmcp.ts](../src/webmcp.ts) | Registers tools on a browser registry. Retain the returned disposer for navigation and error recovery. |
| [src/browser.ts](../src/browser.ts) | Defines the standalone module's exports. Browser imports stop at pure functions. |
| [bundle.mjs](../bundle.mjs) | Builds a self-contained ESM file including Zod's license. Run npm run browser. |

## Production

| File | Purpose and use |
| --- | --- |
| [src/cli.ts](../src/cli.ts) | Routes local arguments, prints machine-readable output and sets exit codes. Start with --help. |
| [src/clock.ts](../src/clock.ts) | Checks timing, adapts planner and Director exports, hashes clocks and emits subtitles. Use partition to find shot-local offsets. |
| [src/captions.ts](../src/captions.ts) | Checks word timing and grapheme rates. Inspect the returned cut positions on the master. |
| [src/clicks.ts](../src/clicks.ts) | Matches source media, browser records and optional Foley cues. Use clicks to check demonstration evidence offline. |
| [src/receipts.ts](../src/receipts.ts) | Validates shot declarations and orders them by the clock. Use collect to catch gaps and conflicting retries. |
| [src/coordinator.ts](../src/coordinator.ts) | Reserves a cut-wide assignment, admits one Workflow run and checks authenticated shot ownership before submission. |
| [src/workflow.ts](../src/workflow.ts) | Receives out-of-order deliveries through one scoped hook. Use the result or the missing ID list in the host. |
| [src/media.ts](../src/media.ts) | Measures files, locks selected inputs, assembles SDR reviews and screens mastered media. Use bind, render or screen. |
| [src/compare.ts](../src/compare.ts) | Matches decoded frames by shot and position. Pass allowed shot IDs to compare for a restricted edit. |
| [src/route.ts](../src/route.ts) | Binds notes to a film and creates Director correction packets. Review each target before dispatch. |
| [src/retake.ts](../src/retake.ts) | Splits keyframed MP4s and validates packet-copy revisions. Use split and retake to preserve sound and unaffected frames. |
| [src/guides.ts](../src/guides.ts) | Scans installed SDK guides locally, returning ranked paths or paired digest catalogs. Use guides or catalog. |

## Checks

| File | Purpose and use |
| --- | --- |
| [test/contracts.test.ts](../test/contracts.test.ts) | Exercises valid and invalid clocks, recipes, caption timing, worker routing, browser registration and AI SDK calls. Run npm test. |
| [test/guides.test.ts](../test/guides.test.ts) | Checks a known SDK reference and both guide catalog formats against installed files. Run npm test. |
| [test/media.test.ts](../test/media.test.ts) | Encodes and decodes real fixtures, submits a Director job and rejects stale, out-of-scope and inconsistent inputs. Run npm test. |
| [test/workflow.integration.ts](../test/workflow.integration.ts) | Drives real SDK runs through retry, conflict, timeout and ownership scenarios. Run npm run integration. |
| [test/mcp.ts](../test/mcp.ts) | Starts Eve on loopback and invokes all five MCP tools, including malformed input. Run npm run smoke. |
| [test/native.mjs](../test/native.mjs) | Uses Director's temporary DeepSeek profile and the native MCP client to discover the Eve endpoint. Run npm run native. |
| [test/rehearse.ts](../test/rehearse.ts) | Runs a complete delivery through a temporary local Workflow world and compares against the synchronous collector. Run npm run rehearse. |

## Reference

| File | Purpose and use |
| --- | --- |
| [docs/browser.md](../docs/browser.md) | Shows how to mount, call and remove the browser tools. Consult for the input and return shapes. |
| [docs/collection.md](../docs/collection.md) | Describes authenticated delivery, early arrivals, conflict handling and private ticket storage. |
| [docs/retake.md](../docs/retake.md) | Walks through splitting the master, replacing selected shots, reviewing and undoing the revision. |
| [docs/research.md](../docs/research.md) | Explains the upstream evidence behind the tool, workflow and screening decisions. |
| [docs/research.json](../docs/research.json) | Records the review window, source status, URL and associated decision for programmatic reuse. |
| [docs/map.md](../docs/map.md) | Connects interfaces to their owning files and gives an entry point for each part of the extension. |
| [docs/map.json](../docs/map.json) | Supplies the same annotations by file path to agents that cannot render the diagram. |
