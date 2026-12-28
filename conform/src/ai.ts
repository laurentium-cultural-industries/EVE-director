import { tool } from 'ai'
import { actions } from './actions.ts'

export const conformTools = {
  conform_captions: tool({ ...actions.conform_captions, replay: 'safe' }),
  conform_clock: tool({ ...actions.conform_clock, replay: 'safe' }),
  conform_changes: tool({ ...actions.conform_changes, replay: 'safe' }),
  conform_collect: tool({ ...actions.conform_collect, replay: 'safe' }),
  conform_route: tool({ ...actions.conform_route, replay: 'safe' }),
}
