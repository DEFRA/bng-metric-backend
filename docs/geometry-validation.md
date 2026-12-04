# Geometry validation

Uploaded GeoPackages are checked against sixteen geometry rules — the redline
must be valid, inside England and under 100 km²; parcels must not overlap, must
not escape the redline, must not be under a square metre; hedgerows, IGGIs,
trees and the lines of vertical area habitats must sit inside the boundary;
watercourses must sit inside it or within a set distance of it (see
[Watercourses outside the redline](#watercourses-outside-the-redline)); the
parcels must sum to the redline. Vertical area
habitats play no part in that sum: the Metric leaves them out of the site area.

All sixteen run **in this process**, on a worker thread, with GEOS compiled to
WebAssembly. Validation takes **no database connection at all**.

## Why it works this way

Validation used to be a single large PostGIS statement, and it rationed itself on
database connections — a resource shared with every login and page load, and one
the service cannot scale on its own. With a light pooled-query probe running
alongside, against the same `max: 10` pool the app uses:

|                                     | Probe requests served in 12 s | Connection acquire p50 |
| ----------------------------------- | ----------------------------: | ---------------------: |
| Idle                                |                       ~73,000 |                   0 ms |
| 12 concurrent no-op loops (control) |                       ~98,000 |                   0 ms |
| 12 concurrent validations, PostGIS  |                         **1** |          **18,162 ms** |
| 12 concurrent validations, GEOS     |                      ~116,000 |                   0 ms |

Read the GEOS row against the _control_, not against idle: twelve pending async
loops raise the probe rate above idle on their own, because the event loop polls
harder when it has work. The honest statement is that validation load became
**indistinguishable from no validation at all**, where before it collapsed the
service to a single served request with an eighteen-second wait for a
connection.

GEOS is also the library PostGIS calls, so this was never a reimplementation of
the geometry — it is the same geometry, reached without a round trip to something
the service cannot add more of. Reproduce any of this with
`node scripts/bench-geometry-validation.mjs <fixture-dir>` (the PostGIS arm of
the comparison was taken before that engine was deleted — see the script header).

## How the old engine's correctness was kept

The PostGIS statement is gone. Its **answers** are not.

- `integration-tests/fixtures/postgis-geometry-verdicts.json` records the verdict
  that engine gave for all 98 readable GeoPackages in the harness's
  `example-files/` — the valid ones, the deliberately broken ones, the five real
  BNG-500 submissions and the whole BMD-934 permutations catalogue.
  `geometry-verdict-regression.test.js` replays every one of them through the
  real worker pool and asserts the verdict, payload and message still match.
  Nobody designed those files to agree with anything, which is what makes them
  worth more than fixtures written alongside the code they test.
- `integration-tests/geometry-validate-baseline-layers.test.js` is the
  rule-by-rule spec. It was **written against the PostGIS engine** and its
  fixtures and thresholds are unchanged; it was simply pointed at the new engine.
  Around forty assertions covering tolerance boundaries, invalid-parcel overlaps,
  coordinate systems and the details payloads.
- `error-builders.js` — the module that turns a payload into the sentence a user
  reads — is untouched from when the SQL produced those payloads. Keeping the
  payload shape is what keeps the wording identical, and it is why `payloads.js`
  documents field names, ordering and the 50-row cap as a contract.
  One sentence has changed since: `WATERCOURSES_OUTSIDE_REDLINE` no longer says
  the watercourses are "not entirely within the redline boundary", as a
  watercourse may now lie outside it (BMD-1109). The one recorded verdict that
  carries that sentence was edited to match; its verdict and payload were not.

The one known difference is cosmetic: the two libraries can start an identical
ring at a different vertex, so a WKT string in the tail of a message may read
`POLYGON((529830 180170,…))` where PostGIS wrote `POLYGON((529870 180170,…))`.
Same triangle, same area, same verdict. The regression suite normalises ring
rotation and relaxes nothing else — digits, punctuation and vertex order all
still have to match, because `postgisWkt()` in `geos-runtime.js` reconciles the
two libraries' formatting conventions.

## The worker pool

GEOS is synchronous C code, and running it inline freezes the process. Measured
on a 5,000-parcel file by sampling how late a 10 ms interval actually fires:

|                                |  Duration | Loop lag p50 | Loop lag max | Timer ticks |
| ------------------------------ | --------: | -----------: | -----------: | ----------: |
| PostGIS (awaited query)        | 13,532 ms |       1.3 ms |       126 ms |       1,173 |
| GEOS inline on the main thread |    694 ms |       1.2 ms |   **684 ms** |       **4** |
| GEOS on a worker thread        |    756 ms |       1.0 ms |        18 ms |          70 |

Four timer ticks in 694 ms is the whole story: run inline, the loop gets almost
no turns and the process serves nothing else for the duration. Worker threads are
a precondition here, not an optimisation.

| Setting                               | Default | What it is                                                               |
| ------------------------------------- | ------: | ------------------------------------------------------------------------ |
| `VALIDATION_WORKER_COUNT`             |       0 | Workers. 0 auto-sizes from the instance — see below.                     |
| `VALIDATION_WORKER_QUEUE_LIMIT`       |      20 | Validations allowed to wait for a free worker. Not free — see below.     |
| `VALIDATION_ADMISSION_LIMIT`          |      64 | Requests in flight at once, reserved before the fetch — see below.       |
| `VALIDATION_WORKER_TIMEOUT_MS`        |    5000 | Per-job budget; on overrun the worker is terminated.                     |
| `VALIDATION_QUEUE_WAIT_LIMIT_MS`      |    5000 | Longest a job may WAIT to start before it is refused instead.            |
| `VALIDATION_MAX_FEATURE_COUNT`        |   25000 | Features the gate accepts before refusing the file — see below.          |
| `VALIDATION_PARSE_BUDGET_BYTES`       |  550 MB | Heap rationed across files PARSED at once. The primary shed — see below. |
| `VALIDATION_BUSY_RETRY_AFTER_SECONDS` |       5 | `Retry-After` on the 503. The frontend honours this.                     |

The pool cap is **half** the admission control: it rations CPU, which is the
same protective bounding the connection pool used to provide, except on a
resource CDP can add more of. It does not ration memory, and memory is what a
burst of large files actually exhausts — hence the parse budget below, which
refuses on size before the file is opened.

In practice the memory half does nearly all the refusing. Over a full perf run
the split was **310 `memory_budget`, 6 `queue_wait`, 0 `queue_full`**: the queue
depth limit was never reached, because the budget turns requests away first. So
`VALIDATION_PARSE_BUDGET_BYTES` is the knob that decides how much load the
service accepts, and `VALIDATION_WORKER_QUEUE_LIMIT` is the backstop behind it —
tune them in that order.

**That split is a property of the file sizes in the run, not of the design.**
A later saturation run (bng-perf-tests 0.12.0) drove bursts of the 143 KB
fixture and inverted it. The budget charges `~2 MB + 10x file size`, so a small
file costs ~3.5 MB and roughly 160 of them fit; the depth limit is reached long
first. The two controls swap roles at around 1 MB of file size, which is why the
depth limit can no longer be treated as a backstop that never fires.

### Being busy is a poll, not a failure

There is no fallback, so saturation has to be handled rather than absorbed. The
design makes the browser the queue:

1. The route asks the pool `hasCapacity()` **before** streaming the file out of
   S3. Refusing after a 100 MB download would make a refusal expensive, and the
   whole scheme depends on refusals being cheap enough to retry every few
   seconds.
2. A refusal is a **503 `VALIDATION_BUSY`**.
3. The frontend keeps the user on the "Checking your file" page, whose existing
   `<meta http-equiv="refresh">` retries. **How soon comes from the 503's
   `Retry-After`** — the backend is the side that knows how loaded it is, so the
   pace is decided in one place rather than duplicated. The frontend treats it as
   a hint, ignoring anything unparseable or outside 1–30 s, and adds its own
   jitter on top so waiting browsers do not all return on the same tick: a small
   fixed pool seeing a burst every five seconds and idling in between is the
   worst possible arrival pattern for it.
4. After `MAX_WAIT_SECONDS` (120 s) the frontend gives up and says so. A service
   that has been saturated for two minutes will not be free in another five.

Two properties follow. **Only `busy` is retried** — a 500 is not, because a
pathological file that wedges a worker would otherwise be re-fed to the pool
twenty-four times. A **timeout is retried only when the pool was contended**: the
same reasoning, applied to the two cases a timeout actually covers. Overrunning
the budget while sharing the pool is a capacity failure that a retry can fix;
overrunning it with the pool empty is the file's own ceiling, and retrying that
is exactly the wedging the rule exists to prevent. `ValidationTimeoutError`
records queue depth and busy workers when the timer fires, and `busyReason()`
reads them. And **the wait is bounded at both ends**: `hasCapacity()`
stops a request joining a hopeless queue, while `VALIDATION_QUEUE_WAIT_LIMIT_MS`
refuses a job that has already waited too long by the time a worker frees up.
Without the second, the worst case is `queueLimit x workerTimeoutMs` — 80
seconds, long past any client's patience, and spent on work nobody is waiting for.

What this does **not** give you is fairness. Retries are a lottery, not FIFO, so
under sustained load an unlucky user can lose repeatedly and hit the 120 s bound
while others get through. A server-side job queue would preserve arrival order;
that is the main reason to reach for one if this ever proves insufficient.

### What happens when the pool cannot cope

There is **no fallback**. The PostGIS path does not exist to fall back to, and
that is deliberate: a fallback would mean the same file getting a different
answer depending on how busy the box was, and it would quietly push load back
onto the database the moment capacity got tight — which is the problem this
replaced.

Instead the two failure modes are told apart, because the user's next action
differs:

| Condition                   | Response                                                | Why                                                                                                                              |
| --------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Queue full                  | **503** + `Retry-After`, body carries `VALIDATION_BUSY` | The file was never looked at. Nothing is wrong with it and there is nothing to fix — come back shortly.                          |
| Timeout, pool **contended** | **503** + `Retry-After`, body carries `VALIDATION_BUSY` | The job was killed for sharing the box, not for anything found in the file. The pool drains; the retry gets a worker to itself.  |
| Timeout, pool **empty**     | **500** `VALIDATION_FAILED`                             | The file had the box to itself and still overran. Retrying reproduces it, at a full budget of worker time and a restart each go. |
| Crash, worker gone          | **500** `VALIDATION_FAILED`                             | Something went wrong looking at this file. Retrying will most likely do the same thing.                                          |

`VALIDATION_BUSY` is deliberately **not** a validation error. The frontend picks
the 503 out in `services/baseline.js`, returns `{ busy: true }`, and the upload
controller sends the user back to the upload page with "The service is busy
checking other files. Please try again in a few moments." — the same treatment an
upload timeout already gets. It must never reach `/error-file`, which is the
"there is a problem with your file" screen.

`GeoPackageValidationBusy` counts these. A non-zero rate is a capacity signal:
the levers are a bigger task (the pool sizes itself to the vCPU and memory it is
given) or more backend instances.

### The timeout ladder

The backend's budget has to fit inside the frontend's, or a failure surfaces as
a dropped connection rather than as an error anyone can act on. It previously
did not: the backend was willing to spend ~91 s (30 s waiting for the uploader,
30 s downloading, 30 s validating) inside a frontend budget of 10 s.

**The rungs below the frontend sum; they do not nest.** They are sequential
stages of one request — wait for ready, download, queue, validate — so what has
to fit is their total. Reading the table as nested layers is how it came to add
up to 29.2 s inside a 25 s budget: each rung looked comfortably smaller than the
frontend's, and together they were not.

| Layer                           | Setting                          |                  Budget |
| ------------------------------- | -------------------------------- | ----------------------: |
| CDP ingress / load balancer     | _platform_                       | **unknown — see below** |
| Frontend validate call          | `BACKEND_VALIDATE_TIMEOUT_MS`    |                    25 s |
| — of which the backend may use: |                                  |                         |
| Wait for CDP Uploader ready     | `UPLOAD_READY_TIMEOUT_MS`        |                     2 s |
| Stream the file out of S3       | `UPLOAD_DOWNLOAD_TIMEOUT_MS`     |                    10 s |
| Wait for a free worker          | `VALIDATION_QUEUE_WAIT_LIMIT_MS` |                     5 s |
| Run the validation              | `VALIDATION_WORKER_TIMEOUT_MS`   |                     5 s |
| Parse, extract, enrich, persist | _unbounded_                      |         ~1.2 s measured |
| **Backend worst case**          |                                  |    **23.2 s of the 25** |

The worker rung came down from 10 s on measurement: the slowest of 672
validations in a full perf run, on a contended 2-vCPU box, was **2,155 ms** (p95
1,094 ms). The ready rung came down from 3 s because the frontend polls
`/upload/{id}/status` to `ready` before calling validate at all — it catches a
lost race, not a virus scan.

The ready rung holds even when the uploader hangs:

- Every call to the uploader has one deadline for the whole exchange, headers
  and body together (`CDP_UPLOADER_TIMEOUT_MS`, 5 s, below the frontend's 10 s
  `BACKEND_TIMEOUT_MS`). Wreck's own shortcuts would apply the timeout twice,
  once to each, so `uploader-http.js` does the call instead.
- Inside this rung a status check gets the smaller of that and the time left of
  `UPLOAD_READY_TIMEOUT_MS`, and so does the pause between checks.
- The file's S3 location comes from the 'ready' status answer itself, so there
  is no second call after it.

Before BMD-1200 these calls had no timeout, and a call that started just before
the deadline could hold the route for as long as the hang lasted.

That leaves **1.8 s** of margin for TLS, routing and the parts nobody has
measured. If a rung needs to grow, another has to shrink, or the frontend budget
has to rise first.

The frontend budget is **per-request**, not the global `BACKEND_TIMEOUT_MS` — that
stays at 10 s, because a hung project list or login should fail fast rather than
hold a page for half a minute. Validation is the only call that legitimately
takes seconds.

> **25 s is a guess, and deliberately a conservative one.** The real ceiling is
> the CDP ingress idle timeout, which is not in either repo. 25 s is safe under
> either a 30 s or a 60 s ingress. Once that number is known, raise
> `BACKEND_VALIDATE_TIMEOUT_MS` toward it and widen the download and worker rungs
> to match — that is what governs the largest file this synchronous pipeline can
> accept.

### The size limit that keeps files inside the ladder

A ladder only holds if the work fits inside it, and nothing used to stop a file
arriving that could not. The upload cap is **100 MB**, and the frontend tells the
user so; the ladder's own arithmetic says the pipeline finishes something closer
to 14 MB. A file in between was accepted, downloaded, queued, handed to a worker
and then killed on the worker timeout — reaching the user as a **500
`VALIDATION_FAILED`**, which the frontend renders as "there is a problem with
your file". There was not. The service simply could not finish it.

`VALIDATION_MAX_FEATURE_COUNT` closes that gap. The format gate counts the rows in
the boundary, habitat, hedgerow and watercourse layers and refuses a file over the
limit with **`GPKG_TOO_MANY_FEATURES`** — a validation error, on the file's own
terms, raised before it costs a worker slot or an unpack.

It counts **features, not habitat parcels alone**. A limit that counted only
parcels would let a file of half a million hedgerows straight through, and every
geometry costs the same to validate whichever layer it sits in. The count comes
from the `COUNT(*)` the reader already takes before it classifies anything, so
the check adds no read of its own, and it is taken over exactly the four layers
the gate reads — so the cheap classify pass and the full gate-and-read reach the
same verdict.

**Where 25,000 comes from.** The largest fixture in the repo is 16,801 features
(12,000 habitat parcels, 4,000 hedgerows, 800 rivers, 1 boundary) in 9.3 MB, and
its slowest validation across a full perf run was 2,155 ms. At that rate:

| Feature count | Worker rung (5 s) | Parse and persist (~1.8 s of margin) |
| ------------: | ----------------: | -----------------------------------: |
|        16,801 |             2.2 s |                                1.2 s |
|        25,000 |             3.2 s |                                1.8 s |
|        39,000 |             5.0 s |                                2.8 s |

39,000 is where the worker rung runs out, so the limit sits below it with room
for a slower box. 25,000 is also the point at which the unbounded parse-and-persist
stage uses the whole of the ladder's remaining margin, which is the tighter of
the two constraints and the one that decided the number.

Two caveats. The fixtures stop at 16,801, so everything above that line is
**extrapolated** from a linear fit — measure before raising it. And feature count
is a proxy: the real driver is vertices, so a few thousand pathological polygons
can outcost twenty thousand simple ones. The worker timeout remains the backstop
for that case.

Zero disables the check.

### Memory is why the pool is small

WebAssembly linear memory grows to the high-water mark of the work done and is
never handed back, so a worker that has validated one large file keeps that
footprint for the rest of its life. Worker threads live in the SAME process as
the server, so this counts against the same container limit — it is not budget
that sits somewhere else.

**RSS** here and throughout is resident set size — the memory the process holds
in physical RAM. It counts the V8 heap, better-sqlite3's native allocations, the
workers' WebAssembly heaps and the allocator's arenas alike, and it is what the
task memory limit and the OOM killer read; a JavaScript heap figure sees only
the first of those.

Measured on a 5,000-parcel fixture, as whole-process RSS:

|                                        |                               RSS |
| -------------------------------------- | --------------------------------: |
| Server modules loaded, no workers      |                             58 MB |
| 1 worker, after one validation         |                            233 MB |
| 2 workers, after one validation each   |                            339 MB |
| 2 workers, after five validations each | **565 MB** (flat from the fourth) |

So roughly **250 MB per worker**, plateauing rather than leaking. Two properties
follow, and both are easy to get wrong:

- **It is the LARGEST file a worker has ever seen that sets its footprint, not
  the average.** Most real submissions are tens of features and would settle far
  lower — but one 5,000-parcel upload pins that worker at ~250 MB permanently.
  Size the pool for the worst file you accept, not the typical one.
- **Recycling workers would not reclaim it.** Killing a worker and starting a
  fresh one does not return the memory to the OS; the replacement reuses the
  pages. Measured over six kill-and-restart cycles, RSS settles at ~279 MB and
  stops climbing — so the timeout and crash paths are safe, but there is no point
  building a "restart every N jobs" mechanism, because it would buy nothing.

**Check the ECS task memory limit before pinning `VALIDATION_WORKER_COUNT`.** Two
workers want roughly 565 MB of headroom on top of Node's own baseline and the
parsed layers in-flight uploads hold. At a 2 GB task that is comfortable; at
1 GB it is one worker at most.

### The pool sizes itself

`VALIDATION_WORKER_COUNT` defaults to **0**, which means "work it out from the
instance". It was a fixed 2, and a fixed number is wrong in both directions: on
a 2-vCPU task the cap already reduced it to one worker, and on anything larger
it left cores unused until somebody remembered to raise it. Nobody does, because
the setting lives in a different system from the task size it has to agree with.

`resolveWorkerCount` takes the lower of two budgets:

| Budget     | Formula                       | Why it binds                                                                       |
| ---------- | ----------------------------- | ---------------------------------------------------------------------------------- |
| **CPU**    | `availableParallelism() - 1`  | Oversubscribing CPU-bound threads buys context switching, not throughput.          |
| **Memory** | `30% of task memory / 250 MB` | A worker is a quarter-gigabyte that is never given back. Overshoot is an OOM kill. |

The 30% is not a spare-capacity guess — the other 70% is Node's baseline, the
parse budget's files being unpacked, and one worker's working copy of the
largest file in flight. It is calibrated to reproduce the hand-written sizing
above rather than invent a second answer: 1 GB gives one worker, 2 GB gives two.
`worker-pool-sizing.test.js` asserts exactly that, so the two cannot drift.

Setting a number still pins the pool, and **both budgets still apply to it** — a
number an operator typed is a request, not a guarantee the box can honour it,
and the CPU budget has always been enforced this way. Being held back by memory
is logged as a WARNING rather than an info line, because it means the task has
been given cores it has not been given the memory to use, which is a
provisioning mistake worth seeing without going looking for it.

The task memory figure comes from `process.constrainedMemory()` — the cgroup
limit, which is what the OOM killer reads — falling back to `os.totalmem()` when
there is no limit or it cannot be determined. On Fargate that fallback is not a
downgrade, because each task is a microVM sized to the task definition, so the
host is the task. It matters on anything sharing a kernel: a dev box, a CI
runner, ECS on EC2.

**The startup line answers an open question.** The pool logs the size it chose,
both budgets, and the raw `availableParallelism()` reading. That last number is
worth reading off a real task: libuv derives it from the CPU affinity mask, and
whether it reflects a Fargate CPU quota or the underlying host's core count is
not knowable from outside the container. If it reports the host's cores the CPU
budget is not binding, and what limits throughput is CFS throttling — which
looks like slowness rather than refusals, and is diagnosed differently.

### What a deep queue costs

The queue holds job objects — an id, a file path, two callbacks — so the array
itself is a couple of kilobytes at the default limit and can be ignored. What
cannot be ignored is what each _waiting request_ holds elsewhere.

**This was true until the read was reordered, and is kept here because the
reasoning still explains the shape of the cost.** A queued validation used to
sit inside `validateGeoPackageLayers` still holding the parsed GeoPackage the
format gate produced, so a deep queue was a deep pile of object graphs. Measured
on the perf fixtures, eight queued uploads held **278 MB** (5,000 parcels) or
**514 MB** (12,000 parcels).

The gate no longer unpacks. It answers valid/invalid from the file and the
shapes are read on the far side of the pool wait, so the same eight queued
uploads now hold **11 MB** and **53 MB** respectively — a queued request holds a
path, not a heap. `VALIDATION_WORKER_QUEUE_LIMIT` is therefore close to free
again, which is what it always looked like and never was.

Unlike the workers' WebAssembly heap this memory is **transient** — garbage once
the request ends, not a high-water mark. Before the reorder, raising
`VALIDATION_WORKER_QUEUE_LIMIT` raised the memory ceiling directly and lowering
it was the best lever a memory-tight task had. That is no longer the trade: the
queue now costs a path per waiting request, so the limit rations CPU, which is
what it was always meant to ration.

A waiting request is not entirely free even so. It still holds its **downloaded
temp file** on disk, and the **admission place** it took before anything was
fetched — so a deep queue is a claim on temp disk and on
`VALIDATION_ADMISSION_LIMIT` as well as on the queue array. Neither is heap.

What a waiting request does **not** hold is a **parse-budget reservation**. That
is taken inside the loader, at the moment the layers come into existence on the
far side of the pool wait, and released in `runFullValidation`'s `finally` — so
it is held for exactly as long as the layers are. Charging it up front instead
made queue depth consume the budget: sixteen queued 704 KB uploads committed
142 MB between them while holding nothing but a file path, and large uploads
were refused `memory_budget` because of it.

### Why the depth limit is 20

Eight slots were sized against a file that occupies a worker for seconds. They
are the wrong size for one that occupies it for milliseconds.

A saturation run (bng-perf-tests 0.12.0, one burst of N concurrent validates per
rung) put the 143 KB fixture through a one-worker pool. Reading the service time
off the spread of completion times within each rung — the whole burst finishes
in a band a few hundred milliseconds wide — a `normal` validation costs
**20-60 ms**. Eight queue slots is therefore under half a second of work, and
whether the 9th request in a burst is refused depends on whether it happens to
land inside that window.

The results show exactly that shape rather than a load curve: bursts of 16, 24,
32 and 48 refused 1, 5, 2 and 2 requests, while 12, 14 and **64** refused none.
Sixty-four is the tell — the larger the burst, the more the concurrent S3
downloads in front of the pool stagger arrivals, so queue depth peaks _lower_.
Contention upstream was acting as the admission controller.

Twenty slots is ~1-2 s of `normal` work on one worker, comfortably inside
`VALIDATION_QUEUE_WAIT_LIMIT_MS`, which is the bound that actually decides how
long anyone waits and is unchanged.

Large files are no longer kept out of those slots by the parse budget. They were
when the reservation was taken before the queue: at ~43 MB charged each it
refused at ~12 in flight, so the depth was never reached. Now that a waiter
charges the budget nothing, twenty 4 MB uploads can sit in the queue together —
what turns them away is the wait limit, because at ~1.5 s of work each anything
queued more than about three deep is refused `queue_wait` before a worker ever
reaches it.

Twenty rather than more, for that reason: the wait limit already caps the USEFUL
depth at `5000 / service time` — about 16 for `busy` and 3 for `large`. Slots
past ~17 can only ever be taken by small files, so a larger number buys headroom
for one size while every size pays for it in temp disk and blast radius.

### Admission is a reservation, not a check

`hasCapacity()` was the only thing standing in front of the S3 download, and
against a synchronised burst it stands in front of nothing: it is a CHECK, so
every thread of the burst asks while the pool is still empty, all of them are
told yes, and all of them download. The refusal then lands at `pool.run()`,
after the download the check exists to avoid. The same saturation run measures
it — at a burst of 24 the fastest sample was 2,104 ms against a 2,571 ms mean,
so not one request was refused cheaply.

`GeosWorkerPool.admit()` is the fix: it moves a counter _before_ answering, so
the tenth caller of a burst sees the first nine. The route takes a place before
fetching anything and releases it in a `finally`, and a refusal is
`admission_full` — the only busy reason a burst cannot race past.

What it bounds is requests **in flight**, admission through to response, which
is mostly time spent on S3 rather than on a worker. `VALIDATION_ADMISSION_LIMIT`
is therefore its own setting at **64**, not the queue depth: admission bounds
I/O where the queue bounds CPU, and sizing it down to `workers + queueLimit`
would have refused ~43 of a 64-deep `normal` burst that the service is measured
to serve completely. The residue is that between 21 and 64 in flight a request
can still download and then be refused; below 21 and above 64 it cannot.

### Refusing on size, before the read

The section above describes a ceiling nothing enforced. The order of work was
the wrong way round. The route does ask the pool `hasCapacity()` before doing
anything, but that answer is **advisory**; the refusal that actually sticks is
raised inside the pool, and `validateAndReadGpkgFile` runs before it. So a
request that lost the race had already parsed its own copy of every feature in
the file — and held it until the response was sent. Twenty concurrent 5,000-parcel
uploads therefore pinned their parsed layers no matter what
`VALIDATION_WORKER_QUEUE_LIMIT` said, because the queue limit counts requests
waiting for a worker and every one of them is already holding its layers. On
Fargate, with no swap to absorb the peak, that is an OOM kill rather than a slow
patch: the task dies and takes every in-flight upload with it.

The fix is to decide from the **file size**, which the uploader reports before
the file is opened. `parse-budget.js` holds a process-wide byte budget, and the
route consults it three times. Twice it only ASKS — `hasRoomFor`, once before
the file is fetched from S3, and again before the gate in case the budget went
while the file was streaming. Either way the answer is the same 503 +
`Retry-After` a full queue gives: refused at the first, the file has cost
nothing; at the second, one download and no worker. The RESERVATION comes last,
in the loader that unpacks the layers on the far side of the pool wait, and is
released in `runFullValidation`'s `finally` once the response is built.

Reserving there rather than up front is what keeps queue depth off the budget.
Charged at admission, a waiting request paid the full unpack estimate for work
it had not started and might never start, and queue depth ate memory that files
actually being parsed needed. Held from the unpack to the response, the budget
rations the files being **unpacked at once** — which is the thing it is named
for and the thing that costs heap.

The estimate is **2 MB fixed + 10x the file size**, fitted to what one _more_
concurrent unpack costs rather than the first — a single read pays for process
growth the second and third do not pay again. Measured as RSS per upload with
eight held alive at once, each in a fresh process:

| Fixture        | File size | Read alone | Per upload at N=8 |
| -------------- | --------: | ---------: | ----------------: |
| 80 parcels     |    140 KB |       7 MB |            1.8 MB |
| 800 parcels    |    704 KB |      15 MB |            6.9 MB |
| 5,000 parcels  |    4.0 MB |      56 MB |           34.1 MB |
| 12,000 parcels |    9.3 MB |     109 MB |           58.1 MB |

Whole-process RSS, not the V8-heap figure quoted above: better-sqlite3's native
allocations never reach the heap number and count against the task limit just the
same. The ratio is rounded **up**, because under-estimating admits a file the
process cannot afford while over-estimating only costs throughput and says so in
the metric; the fixed term exists because per-MB cost falls as files grow, 12.8x
to 6.3x across the four. The earlier **8 MB + 14x** was fitted to the read-alone
column and over-charged concurrent uploads by 1.8x to 5.6x.

At the 550 MB default that admits roughly thirteen 5,000-parcel files or five
12,000-parcel ones at once, against three before. Raise it **with** the task
memory limit: the process also needs its warm baseline (~450 MB after sustained
work) and one worker's copy of the largest file it is validating.

Two properties are deliberate:

- **The first file in is always admitted, however big it is.** With nothing else
  in flight there is no one to wait for, so refusing would mean that file could
  never be validated at all — a permanent failure dressed as back-pressure. The
  worker timeout is what catches a file genuinely too big to handle.
- **The checks before the unpack are advisory; the reservation re-checks.**
  Another request can take the last of the budget while this one is streaming
  its file out of S3 or waiting for a worker, so the reservation can still
  refuse — and answers with the same 503 rather than an error. Exactly the
  contract `hasCapacity()` already has with the pool. The residue of deferring
  it is that such a refusal is now the expensive kind: the file has been
  downloaded and a worker slot has been waited for by the time it lands.

It counts reservations rather than sampling RSS on purpose. RSS lags, and it
never falls back to where it started — V8 keeps its heap reserved and glibc
keeps its arenas — so a limit read off RSS would tighten as the process ages and
refuse bursts in the afternoon it served in the morning. What admission control
needs to know is how much work is in flight _right now_, and the route is the
one thing that knows it exactly.

### The gate does not unpack, and why the file is read twice

The order used to be: unpack everything, then ask the pool. That put the most
expensive thing the handler does in front of the cheapest decision it makes.

It is now: gate without unpacking, wait for a worker, then unpack. A structurally
broken file is still rejected before it costs a worker slot — which is why the
check was in front of the queue in the first place — but a file that passes
carries a path into the queue rather than its shapes.

The cost is a **second read of the same file**, which BMD-910 had deliberately
removed by having the gate hand back the layers from its own pass. That decision
was right when the alternative was two full unpacks; it is wrong when the
alternative is holding one unpack for the length of a queue wait. The second read
re-fetches the rows — about 14 ms on the 5,000-parcel fixture — and buys not
holding 57 MB per waiting request. Memory was the scarcer resource.

`validateGeoPackageLayers` therefore accepts a LOADER as well as layers. Handed a
function, it calls it after the pool answers. Callers that already have layers in
hand and are not queueing behind anything can still pass them directly.

### Why the worker is given a file path, not the layers

Posting parsed layers across the thread boundary would mean a structured clone of
that ~29 MB object graph per upload, and would leave the synchronous
better-sqlite3 parse on the main thread — the very thing worth moving. The worker
takes the path of the file `downloadFileToTemp` has already put on local disk and
parses it itself. That costs a second parse (57 ms at 5,000 parcels) and saves
the whole validation.

`filePath` therefore has to be threaded from the route to
`validateGeoPackageLayers`, which throws without one rather than silently
skipping the geometry checks.

## What to watch

Three questions, and the metric that answers each.

**Is it keeping up?** These are the leading indicators — they move before anyone
is turned away.

| Metric                        | Meaning                                                                    |
| ----------------------------- | -------------------------------------------------------------------------- |
| `UploadValidationQueueWaitMs` | Time spent waiting for a free worker. Climbing = too few workers.          |
| `ValidationWorkerQueueDepth`  | Validations queued, sampled as each is served.                             |
| `UploadPostgisValidateMs`     | Time spent actually validating. Climbing = bigger files, not more of them. |

Wait and work are separated on purpose: they look identical in a total, and they
have opposite remedies. (`UploadPostgisValidateMs` keeps its name for dashboard
continuity across the engine change — see `metric-names.js`.)

**Is it turning people away?** `GeoPackageValidationBusy`, sliced by `reason`:

| `reason`         | Means                                                                       | Remedy                                                                                                                                                                                                                                                                                   |
| ---------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no_capacity`    | Refused before doing any work. The expected case under load.                | More workers, or more instances.                                                                                                                                                                                                                                                         |
| `queue_full`     | Same, reached through a race — the capacity check is advisory.              | As above.                                                                                                                                                                                                                                                                                |
| `queue_wait`     | A job waited longer than it was worth starting.                             | Jobs are SLOW, not numerous. Look at file sizes first.                                                                                                                                                                                                                                   |
| `memory_budget`  | The parse budget was committed to other files being unpacked.               | The usual reason to be refused — 310 of 316 in a full run. Arrivals are BIG, not numerous. Raise the task memory and the budget together, or lower `VALIDATION_WORKER_COUNT`; the queue limit no longer moves this, since a waiter holds no reservation.                                 |
| `worker_timeout` | A job overran the budget while sharing the pool, and its worker was killed. | The only reason here that costs a worker restart as well as a refusal. Compare it with `ValidationWorkerTimeouts`: the gap between the two counts the files that overran on an IDLE pool, which no amount of capacity will fix — those need the budget raised or the checks made faster. |

Counted apart from `GeoPackageValidationFailed`, because the file was never
looked at — a busy spike is a capacity story, not a data-quality one, and mixing
them would hide both.

**Can it be given more workers?** `BackendProcessResidentMb`, sampled after each
validation. This is the telemetry for the rollout's one open question. Worker
threads share this process and their WebAssembly heaps never shrink, so the
figure to compare against the ECS task limit is the whole-process one, not a
per-worker estimate. `ValidationWorkerRestarts` rising alongside it is the OOM
signature; `ValidationWorkerTimeouts` should be flat at zero, and a non-zero rate
means a file is defeating the engine rather than merely being large.

Alongside these, the `geos-worker-validate` evidence line carries the
high-cardinality detail for investigating one upload — GEOS version (which ties a
divergence to a build), pool stats, and the wait and work split again. It rides
on `ENABLE_PERF_EVIDENCE` and will go when that does; the metrics above are the
durable surface and none of them depend on it.

**Not measured, deliberately:** how many times a user polled before getting
through, and how many gave up at the two-minute cap. That is the user-facing
shape of a busy period and it lives in the frontend, which has no metrics
pipeline. `GeoPackageValidationBusy` is a reasonable proxy — one busy response
per poll — but it cannot distinguish ten users retrying once from one user
retrying ten times.

## Habitat sizing comes along for free

`calculateHabitatSizes` used to send the same geometry to PostGIS a second time
to get `ST_Area` / `ST_Length` per feature — a fourth pass over shapes already
parsed, repaired and measured. The worker holds the repaired geometry at the
moment it finishes checking, so the measurements now return with the verdict and
`calculateHabitatSizes` is a pure function.

The sizes are keyed by a feature's position within its layer, because that is all
a worker can know: `featureId` is assigned on the main thread after validation.
`attachGeometrySizes` joins the two, and it must run **before** the
post-intervention Lost filter, which renumbers what is left.

If a feature that should have been measured was not, sizing throws and the upload
fails with `SIZING_FAILED`. That is deliberately fatal rather than partial:
recording some habitats with a size and others without would corrupt the project
document in a way nobody would notice until the units came out wrong.

## Watercourses outside the redline

A watercourse may lie outside the redline (BMD-1109). The riparian zone is
measured from the bank top, so a channel beside the site is in scope although it
lies partly or wholly outside the boundary (Statutory Biodiversity Metric User
Guide, section 7). How far outside depends on its type:

| Type           | May lie outside the redline by |
| -------------- | -----------------------------: |
| Canals         |                           10 m |
| Ditches        |                            5 m |
| Culvert        |                            0 m |
| No type given  |                           10 m |
| Any other type |                            0 m |

Every part of the watercourse must be inside the redline or within that distance
of it, measured to the nearest point of the redline, so off a corner it is the
diagonal that counts. One wholly outside the redline passes if all of it is that
close, and one lying exactly on the distance passes. A single watercourse beyond
its distance raises `WATERCOURSES_OUTSIDE_REDLINE`, which names it. Its message
says the watercourses "extend further beyond the redline boundary than is
allowed for their watercourse type"; the frontend words what the user reads from
the code, and does not show this sentence.

- **The stage decides which type is read.** A baseline upload reads
  `Baseline River Type` alone: a legacy file carries the proposed design in the
  same layer, and that says nothing about the site as it stands. A
  post-intervention upload holds the watercourse to its `Proposed River Type`,
  and to its `Baseline River Type` if that is missing or blank and the row
  continues a baseline watercourse. A Created row has no baseline habitat, and
  nothing copies a type onto it: with no proposed type it is saved as a
  watercourse with no type, so it gets 10 m, whatever its baseline columns
  hold. The stage
  reaches the worker as `variant`, alongside the file path.
- **A legacy post-intervention file answers for both documents.** It is checked
  once and saved twice: as the post-intervention document, and as the baseline
  derived from the same rows, with the same lines. So each watercourse is held
  to the type of every document it is saved to, by the rules that save it
  (`isBaselineRow` and the Lost filter). A Lost row is in the baseline alone and
  gets its baseline type's distance, whatever it is proposed as. A Retained or
  Enhanced row is in both and gets the shorter of the two. A Created row is in
  the post-intervention document alone. Without this, a Lost ditch proposed as a
  canal passed at 8 m and was saved as a baseline ditch. One row is saved to
  neither document: a Lost row with no baseline type. It is still checked,
  against its proposed type, and the file is refused if it is too far out. That
  is deliberate, and as it was before: every line drawn in the file is checked,
  so a watercourse well outside the site is reported, not dropped unseen. A BNG Service template
  file does not need it: its baseline tables are checked as a baseline in their
  own right. Whether a baseline will be derived is decided once, in
  `checkUploadLayers`, by the rule the save path uses (a post-intervention
  upload with no Baseline tables of its own), and reaches the worker as
  `derivesBaseline`, alongside `variant`.
- **A watercourse with no type is given the widest distance.** The type is not
  required on upload: a watercourse without one is saved Incomplete, for the
  user to finish in the service. The file cannot say which distance applies, so
  it is given a canal's, 10 m, rather than refused as a culvert would be. "No
  type" means blank, null or only spaces, or one of the placeholders a legacy
  file writes where nothing was chosen ("N/A", "(no selection)", "To be
  created", "null"): the same values `baseline-rows.js` reads as no baseline
  habitat, through the same function. It is judged in the column the stage
  reads; at post-intervention that is both columns, as a proposed type that is
  blank or a placeholder falls back to the baseline one. Setting the type later in the service is not rechecked
  against the redline, so a watercourse accepted this way can end up further
  outside than its type allows. The same is true of a canal accepted between
  5 m and 10 m outside and later changed to a ditch or a culvert, and of a ditch
  changed to a culvert. That is a known issue, which the product owner accepted
  on 2 December 2026 rather than have the edit refused or rechecked later. It is
  recorded in the product decision log, under BMD-1109, to be looked at again if
  it proves a problem in production; the BMD-1109 ticket links to the entry. No
  follow-up ticket was raised.
- **A type with no distance keeps the old rule.** A culvert is flagged, as a
  hedgerow is, when more than 0.1 m of its length lies outside the redline, so
  one snapped to the boundary still passes. Natural rivers are held to this too;
  they are out of the service's scope and refused on distinctiveness anyway.
- **The test is a covers-test against the redline grown by the distance.** The
  redline is buffered by the distance plus a millimetre, so a vertex drawn
  exactly on the distance passes whichever side floating point puts it. GEOS
  rounds a buffer's corners with chords, which fall inside the true arc; at 64
  segments to the quarter circle they fall short by 0.75 mm at 10 m, inside that
  millimetre. So a watercourse within its distance is never refused, and one up
  to a millimetre beyond it is accepted.
- **The grown redline is built on first use.** Most files keep every watercourse
  inside the redline, and for those no buffer is made.

The distances and the two buffer settings are in
`validation/geopackage/geometry-constants.js`; the rule is
`checkWatercoursesOutside` in `geos/checks.js`.

## Coordinate systems

`SUPPORTED_SRIDS` is `{4326, 27700}`. PostGIS reprojected with `ST_Transform`;
this engine uses proj4js, with the EPSG:27700 definition written out in full in
`geos/reproject.js` and asserted in a unit test.

That assertion matters more than it looks. The accurate WGS84 → British National
Grid transformation uses the **OSTN15 grid shift**; the fallback is a
7-parameter Helmert approximation, and the two differ by up to ~2 m. Several
published EPSG:27700 definitions omit the `+towgs84` parameters altogether, and
one of those is wrong by hundreds of metres.

Measured against PostGIS across eight sites spanning England, the worst-case
disagreement was **0.00075 m** — about 130× inside the tightest tolerance in the
validator (0.1 m) and irrelevant against the 0.5 m² area tolerances. That
agreement held because neither side had the OSTN15 grid: the tested PostGIS image
has no `.tif` files in `/usr/share/proj` and `NETWORK_ENABLED=OFF`, so PROJ fell
back to the same Helmert transform proj4js uses.

> **Open question.** If production PostGIS has the OSTN15 grid installed, it was
> more accurate than this path and EPSG:4326 verdicts may shift by up to ~2 m.
> The fix would be to supply proj4js with the same grid. This is worth settling,
> though it no longer blocks anything: there is no second engine to disagree with.

The England reference polygon is pre-projected once into
`geos/england-27700.json` rather than reprojected per request, and that committed
file is PostGIS's own `ST_Transform` output — so the containment check compares
against exactly the shape the old engine used. `npm run england-27700:check`
re-derives it with proj4 and fails CI if it has drifted from
`reference/england.geojson`.

Note that none of this touches stored data: `persist-upload.js` still transforms
geometry with PostGIS when writing rows. The database remains the system of
record — it just no longer does the checking.
