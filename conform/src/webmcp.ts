import { z } from 'zod'
import { actions } from './actions.ts'

export type WebTool = {
  name: string
  description: string
  inputSchema: object
  annotations: { readOnlyHint: true; untrustedContentHint: true }
  execute: (value: unknown) => Promise<unknown>
}
export type Registry = {
  registerTool: (tool: WebTool, options: { signal: AbortSignal }) => void | Promise<void>
}
const mounted = new WeakMap<Registry, () => void>()
export async function mountConformTools(
  registry = (globalThis.document as (Document & { modelContext?: Registry }) | undefined)?.modelContext,
) {
  if (!registry?.registerTool) return { available: false, dispose() {} }
  if (mounted.has(registry)) throw Error('Conform tools already registered')
  const controller = new AbortController()
  const dispose = () => {
    if (mounted.get(registry) === dispose) {
      controller.abort()
      mounted.delete(registry)
    }
  }
  mounted.set(registry, dispose)
  try {
    for (const [name, action] of Object.entries(actions)) {
      await registry.registerTool(
        {
          name,
          description: action.description,
          inputSchema: z.toJSONSchema(action.inputSchema, { io: 'input' }),
          annotations: { readOnlyHint: true, untrustedContentHint: true },
          async execute(value) {
            try {
              const result = await action.execute(value)
              return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result }
            } catch (error) {
              const text =
                error instanceof z.ZodError
                  ? 'Check fields ' + error.issues.map((i) => i.path.join('.')).join(', ')
                  : error instanceof Error
                    ? error.message
                    : 'Input rejected'
              return { isError: true, content: [{ type: 'text', text }] }
            }
          },
        },
        { signal: controller.signal },
      )
    }
  } catch (error) {
    dispose()
    throw error
  }
  return { available: true, dispose }
}
