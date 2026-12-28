# One cut, many workers

Use a Workflow-enabled server. Keep the collector out of the public browser module. The host authenticates employees or services, authorizes the project and maintains private storage for the collection. The hook token addresses the run. Shot ownership comes from the host.

```ts
import { reserve, launch, submit } from './src/coordinator.ts'

const ticket = reserve(clock, [
  {shot:'s01', owner:'studio/sky'},
  {shot:'s02', owner:'studio/sea'}
])
// Save the ticket in private storage before admission.
const run = await launch(ticket)
// Save run.runId with the project. Never put ticket contents on a board.

// In an authenticated delivery handler, load the ticket by project and run.
// The only field taken directly from the caller is the shot receipt.
const acknowledgement = await submit(ticket, session.subject, receipt)

// In the supervisor process
const result = await run.returnValue
```

`reserve` requires every shot to have exactly one owner. A principal is an opaque host identity of at most 160 ASCII characters. Use unique tenant-qualified identifiers. Never trust a request to choose a principal or replace a ticket. Authenticate, rate-limit and bound the payload before calling these functions.

`launch` admits the run with an atomic start hook and a digest of the assignments. An early receipt queues immediately. If a start response is lost, retry with the **same saved ticket**. Workflow reports duplicate admission through `HookConflictError`. Recover the matching run with its conflicting run ID, your private project record and `getRun` from `workflow/api`. Retention is three hours from launch. Use a new reservation for a new cut.

`submit` checks the principal, shot, clock and assignment digest before sending anything. Its acknowledgement says that Workflow received a payload. The run orders deliveries, deduplicates identical retries and fails on conflicting digests. The first complete set closes collection. After two hours or 64 attempts an incomplete set returns missing IDs. Stop sending after closure.

`ready-to-conform` means one declaration for each expected shot. Write that result to `selection.json`. Run `node src/cli.ts bind clock.json staged selection.json` to compare every declared digest to host-side measurements before assembly. A supervisor still needs to open the final media.

## Exercise the SDK locally

Run `npm run integration`. The tests start runs with the Workflow Vitest plugin, resume hooks out of order, simulate a conflicting retry, wake a timed wait and test admission and assignment boundaries. They require no remote world, board connection or model.
