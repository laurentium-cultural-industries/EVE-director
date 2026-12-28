import { z } from 'zod'
import { Clock, Revision, partition, changes } from './clock.ts'
import { Delivery, collect } from './receipts.ts'
import { Captions, checkCaptions } from './captions.ts'
import { Routing, route } from './route.ts'

function action<Schema extends z.ZodType, Result>(
  description: string,
  inputSchema: Schema,
  run: (value: z.infer<Schema>) => Promise<Result>,
) {
  return {
    description,
    inputSchema,
    annotations: { readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: false },
    execute: (value: unknown) => run(inputSchema.parse(value)),
  }
}

export const actions = {
  conform_captions: action(
    'Check frame-aligned phrases against word timing and mark cuts inside a word, fast reads and missing frames.',
    Captions,
    checkCaptions,
  ),
  conform_clock: action(
    'List exact frame ranges and five screening positions per shot for a Director clock.',
    Clock,
    partition,
  ),
  conform_changes: action(
    'Compare two clocks. Identify moved, resized, new and removed shots with edges to inspect.',
    Revision,
    changes,
  ),
  conform_collect: action(
    'Order declared shot receipts, flag mismatches and return missing IDs. This does not inspect media.',
    Delivery,
    collect,
  ),
  conform_route: action(
    'Map Director notes to shot-local frames and prepare scoped worker packets without dispatch.',
    Routing,
    route,
  ),
}
