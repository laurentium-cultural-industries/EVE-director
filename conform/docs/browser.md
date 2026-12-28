# Director motion tools

Run `npm run browser` and serve `dist/conform.mjs` beside the host page. It bundles the five read-only tools. It has no CDN or server dependency. Serve over HTTPS or loopback for Web Crypto. No network request, provider, credential, tracking, write or publishing operation occurs inside these tools.

```js
import {mountConformTools, fromCut, partition, actions} from './conform.mjs'
const mounted = await mountConformTools()
const clock = await fromCut(cut, 1920, 1080, 'required')
const ranges = await partition(clock)
const report = await actions.conform_captions.execute({clock,cues})
// On page teardown or before mounting a replacement
mounted.dispose()
```

Mount once after the document loads. Pass an explicit registry to register against a different host. If WebMCP is unavailable, mounted.available is false and direct calls still work. Duplicate registrations throw. Catch registration errors independently of page startup. A failed registration disposes all earlier registrations from this module.

| Tool | Input | Result |
| --- | --- | --- |
| conform_clock | Clock | Exclusive frame boundaries, sample numbers, clockHash and speed warnings |
| conform_captions | {clock,cues} | Frame-locked word alignment, reading rate, cut crossings and sample frames |
| conform_changes | {before,after}, both Clock | Timing changes, removed shots and affected edits |
| conform_collect | {clock,receipts} | Missing shots, validated declarations in timeline order |
| conform_route | {clock,clockHash,filmHash,notes,worker} | Scoped Director repair jobs and per-shot notes |

fromCut takes a director.cut/1 object, width, height and audio policy. fromPlan accepts the intact film_timeline output with the planner's hash. Each yields a Clock. Cues contain start, end, phrase and words. Each word contains text, start and end. All times are integer frames with exclusive ends. AI actions return JSON directly. WebMCP wraps it in structuredContent and text, returning isError on rejection. Tool inputs contain data from others. Display text as text and leave commands and reviews to the host.
