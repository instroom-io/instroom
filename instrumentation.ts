// Runs once per server instance at startup (Next.js instrumentation hook).
//
// Why this exists: on Vercel's Node runtime one instance serves many requests
// at once, and Node's default for an unhandled promise rejection is to exit the
// process. So a single fire-and-forget query that failed — for example Prisma's
// "Timed out fetching a new connection from the connection pool" — took down
// every request in flight on that instance with it ("Node.js process exited
// with exit status: 128"), turning one slow query into several 500s.
//
// This logs the rejection instead, with its stack, so it still shows up in the
// Vercel logs and can be traced to the call that forgot to await or catch it.
// It does not hide errors from the request that caused them: awaited failures
// still throw in their route as before.

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return

  const key = "__instroomUnhandledRejectionHandler"
  const g = globalThis as Record<string, unknown>
  if (g[key]) return // dev hot reloads re-run register()
  g[key] = true

  process.on("unhandledRejection", (reason) => {
    console.error(
      "[unhandledRejection] a promise rejected with no handler:",
      reason instanceof Error ? reason.stack ?? reason.message : reason
    )
  })
}
