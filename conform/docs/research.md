# SDK research and decisions

The 30-day review covers 28 November through 27 December 2026, inclusive. Selected dated changes in upstream release notes, issues and proposals. Undated entries are API references and examples. Open reports document upstream observations at review time. Official documentation, web search, repository APIs, installed package guides and local integration tests. This was a direct-source review.

## Dated changes

- 2026-12-27 · [Eve 1.29.0](https://eve.dev/changelog) · release. Eve fixed search handling for several writing systems and added schedule occurrence context. The lockfile fixes the tested release. Validate multilingual cues by grapheme boundaries.
- 2026-12-27 · [Eve 8370](https://github.com/vercel/eve/issues/8370) · open report. Embedded durable tools have a reported driver failure. Keep immediate tools in Eve. Start the collector in a Workflow-enabled host and exercise it through the Workflow test plugin.
- 2026-12-26 · [Eve 8353](https://github.com/vercel/eve/pull/8353) · open proposal. A Board change proposes checking claim state at settlement. This extension makes no claim, merge or settlement decisions.
- 2026-12-27 · [Workflow 6266](https://github.com/vercel/workflow/issues/6266) · open report. A reported test helper misses some hooks beyond the first page. Use one cut-wide inbox. Integration tests also exercise immediate delivery through the atomic admission API.
- 2026-12-27 · [AI SDK 26840](https://github.com/vercel/ai/issues/26840) · open report. Some generated tool signatures can lose enum information with complex unions. Use strict runtime schemas and negative tests at the transport boundary.

## References

- [Eve tools](https://eve.dev/docs/tools/workflows) · Use typed synchronous-result tools for local calculations. Long waits belong to a separately tested workflow.
- [Eve MCP](https://eve.dev/docs/channels/mcp) · Publish only the five bounded tools. Use local development auth and disable agent invocations on this channel. Production requires separate authentication.
- [Workflow admission](https://workflow-sdk.dev/docs/api-reference/workflow-api/start) · Attach an atomic start hook to a saved ticket. Reuse the same ticket across uncertain start responses and recover the existing run when admission conflicts.
- [Workflow hooks](https://workflow-sdk.dev/docs/api-reference/workflow/create-hook) · Scope the hook lifetime to collection. A host-authenticated principal and an assignment check precede each resume.
- [Workflow delivery](https://workflow-sdk.dev/docs/api-reference/workflow-api/resume-hook) · A delivery call may be retried after an uncertain response. Deduplicate matching receipts in the run and fail on conflicting shot digests.
- [AI SDK tools](https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling) · Share the input schema and executor between the model host, browser registry and MCP server. Test a direct AI SDK call.
- [DeepSeek provider](https://ai-sdk.dev/providers/ai-sdk-providers/deepseek) · Use the existing Director model configuration. Separate transport discovery and contract tests from optional model execution.
- [WebMCP changes](https://developer.chrome.com/docs/ai/webmcp/updates) · Register asynchronously on document.modelContext. Dispose the registration group together. Direct local calls work when the API is absent.
- [FFmpeg framehash](https://ffmpeg.org/ffmpeg-formats.html#framehash) · Compare raw decoded frame packets by their shot-local positions. Also check metadata and timing because frame bytes alone cannot identify a different display transform.
- [Board factory](https://github.com/vercel/eve/tree/8aa7879483840cd627bbb472212cf8ee42823250/apps/templates/eve-board-factory-template) · Assign clear ownership at the job boundary. Keep film evidence outside the shared queue.
- [Portable bundle](https://github.com/vercel/eve/tree/8aa7879483840cd627bbb472212cf8ee42823250/examples/portable-bundle) · Separate portable core operations from server-only adapters. Bundle only the local calculation tools for browser use.

The [machine-readable record](research.json) separates dated changes from reference material. Use `node src/cli.ts guides resumeHook` to inspect the installed SDK. A fresh `catalog` run records package versions and content hashes.
