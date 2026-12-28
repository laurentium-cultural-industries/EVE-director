import { localDev } from 'eve/channels/auth'
import { mcpChannel } from 'eve/channels/mcp'
export default mcpChannel({
  auth: localDev(),
  agent: false,
  tools: {
    include: ['conform_captions', 'conform_clock', 'conform_changes', 'conform_collect', 'conform_route'],
  },
  instructions:
    'Use conform_clock for a screening schedule. Match shot receipts with conform_collect. Call conform_route to assign precise corrections. No call runs the renderer or approves the film.',
})
