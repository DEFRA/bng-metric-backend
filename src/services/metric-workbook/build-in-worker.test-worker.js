import { parentPort } from 'node:worker_threads'

/**
 * Test-only stand-in for workbook-worker.js, so build-in-worker.test.js can
 * drive every way a build ends without writing a real workbook. What it does
 * is picked by `project.behaviour`.
 */

const HEAP_CHUNK = 1_000_000
const EXIT_CODE = 3

const behaviours = {
  echo({ project, format, completedOn }) {
    const bytes = new TextEncoder().encode(
      `${format}|${project.name}|${completedOn.toISOString()}`
    )
    parentPort.postMessage({ bytes }, [bytes.buffer])
  },
  chatty(message) {
    // What `node --watch-path` posts for each module the worker loads,
    // ahead of the reply, plus other messages that are not replies.
    parentPort.postMessage({ 'watch:import': ['file:///src/config.js'] })
    parentPort.postMessage('noise')
    parentPort.postMessage(null)
    parentPort.postMessage({ bytes: 'not bytes' })
    behaviours.echo(message)
  },
  silent() {
    parentPort.postMessage({ 'watch:import': ['file:///src/config.js'] })
    behaviours.hang()
  },
  slow(message) {
    setTimeout(() => behaviours.echo(message), message.project.delayMs)
  },
  fail() {
    parentPort.postMessage({
      error: {
        message: 'too many rows',
        stack: 'Error: too many rows\n  at worker'
      }
    })
  },
  failBlank() {
    // What a worker reports for `throw new Error()`, or for a thrown value
    // that is not an Error, which has no message at all.
    // Kept alive afterwards, so only the reply can end the build.
    parentPort.postMessage({ error: { message: '', stack: undefined } })
    behaviours.hang()
  },
  hang() {
    setInterval(() => {
      // Never replies; kept alive until terminated.
    }, HEAP_CHUNK)
  },
  exit() {
    process.exit(EXIT_CODE)
  },
  heap() {
    const hoard = []
    for (;;) {
      hoard.push(new Array(HEAP_CHUNK).fill({ hoard }))
    }
  }
}

parentPort.once('message', (message) => {
  behaviours[message.project.behaviour](message)
})
