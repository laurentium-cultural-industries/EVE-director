import { z } from 'zod'
import { Clock, fromCut, fromPlan, changes, partition } from './clock.ts'
import { checkCaptions } from './captions.ts'
import { route } from './route.ts'
import { collect } from './receipts.ts'
import { compare } from './compare.ts'
import { split, retake } from './retake.ts'
import { clicks } from './clicks.ts'
import { guides, catalog } from './guides.ts'
import { bind, delivery, digest, inspectShot, json, render, screen } from './media.ts'

const usage = [
  'cut DIRECTOR-CUT.json WIDTH HEIGHT required|optional|silent',
  'plan FILM-TIMELINE.json',
  'clock CLOCK.json',
  'captions CLOCK.json WORD-CUES.json',
  'changes PRIOR-CLOCK.json NEW-CLOCK.json',
  'shot CLOCK.json SHOT-DIRECTORY ID',
  'delivery CLOCK.json SHOT-DIRECTORY',
  'collect DELIVERY.json',
  'bind CLOCK.json SHOT-DIRECTORY [SELECTION.json]',
  'render BINDINGS.json SHOT-DIRECTORY NEW-DIRECTORY',
  'screen CLOCK.json MOVIE.mp4 NEW-DIRECTORY',
  'route RECEIPT.json MOVIE.mp4 NOTES.json WORKER',
  'compare BEFORE-DIRECTORY AFTER-DIRECTORY [ALLOWED-ID ...]',
  'clicks CLOCK.json LINKS.json TAKE-DIRECTORY [FOLEY.json]',
  'split REVIEW-DIR MOVIE.mp4 NEW-DIRECTORY',
  'retake REVIEW-DIR MOVIE.mp4 NOTES.json SHOT-DIRECTORY SELECTION.json NEW-DIRECTORY',
  'guides TERM ...',
  'catalog NEW-DIRECTORY',
  'schema',
]
async function main([verb, ...args]: string[]) {
  const [a, b, c, d] = args
  if (verb === 'guides') return guides(args.join(' '))
  if (verb === 'compare' && args.length >= 2) {
    const result = await compare(a, b, args.slice(2))
    if (result.scopeViolation) process.exitCode = 3
    return result
  }
  switch (verb + ':' + args.length) {
    case 'split:3':
      return split(a, b, c)
    case 'retake:6':
      return retake(a, b, await json(c), d, await json(args[4]), args[5])
    case 'clicks:3':
    case 'clicks:4':
      return clicks(await json(a), await json(b), c, d !== undefined ? await json(d) : undefined)
    case 'catalog:1':
      return catalog(a)
    case 'schema:0':
      return z.toJSONSchema(Clock, { io: 'input' })
    case 'cut:4':
      return fromCut(await json(a), Number(b), Number(c), d)
    case 'plan:1':
      return fromPlan(await json(a))
    case 'clock:1':
      return partition(await json(a))
    case 'captions:2':
      return checkCaptions({ clock: await json(a), cues: await json(b) })
    case 'changes:2':
      return changes({ before: await json(a), after: await json(b) })
    case 'shot:3':
      return inspectShot(await json(a), b, c)
    case 'delivery:2':
      return delivery(await json(a), b)
    case 'collect:1':
      return collect(await json(a))
    case 'bind:3':
      return bind(await json(a), b, await json(c))
    case 'bind:2':
      return bind(await json(a), b)
    case 'render:3':
      return render(await json(a), b, c)
    case 'screen:3':
      return screen(await json(a), b, c)
    case 'route:4': {
      const { clock, clockHash, filmHash } = z
        .object({ clock: Clock, clockHash: z.string(), filmHash: z.string() })
        .parse(await json(a))
      if (filmHash !== (await digest(b))) throw Error('The movie has changed since screening')
      return route({ clock, clockHash, filmHash, notes: await json(c), worker: d })
    }
    default:
      if (verb && verb !== '--help') process.exitCode = 2
      return { usage }
  }
}

try {
  console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2))
} catch (error) {
  process.exitCode = 1
  const reason =
    error instanceof z.ZodError
      ? error.issues.map((x) => ({ field: x.path, rule: x.code }))
      : error instanceof SyntaxError
        ? 'Expected JSON.'
        : error instanceof Error
          ? 'code' in error
            ? error.code
            : error.message
          : 'Unexpected error'
  console.error(JSON.stringify({ error: reason }))
}
