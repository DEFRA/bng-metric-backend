import fs from 'node:fs'
import path from 'node:path'

import { readHitsFile, workerRouteHitsFile } from './route-hits.js'

// Vitest workers run with isolate:true by default, so each test file gets a
// fresh module graph — meaning a Set in this module would reset between files
// and a worker-end flush would only see one file's hits. So we merge with the
// on-disk file on every newly-seen route. Each worker has a file of its own
// (see route-hits.js), so no other process writes it in the meantime.
// global-setup.js empties the directory once per run, so stale hits from prior
// runs don't leak in.
const routeRecorder = {
  name: 'route-recorder',
  register(server) {
    server.ext('onPreResponse', (request, h) => {
      const route = request.route
      if (route?.path && route.path !== '/{p*}') {
        recordHit(`${route.method.toUpperCase()} ${route.path}`)
      }
      return h.continue
    })
  }
}

function recordHit(key) {
  const hitsFile = workerRouteHitsFile()
  const existing = new Set(readHitsFile(hitsFile))
  if (existing.has(key)) {
    return
  }
  existing.add(key)
  fs.mkdirSync(path.dirname(hitsFile), { recursive: true })
  fs.writeFileSync(
    hitsFile,
    JSON.stringify(
      [...existing].sort((a, b) => a.localeCompare(b)),
      null,
      2
    )
  )
}

export { routeRecorder }
