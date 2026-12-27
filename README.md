# Twiggy Genie

Twiggy Commerce API and authenticated Streamable HTTP MCP server. Tested with Node 24 and embedded PGlite.

See [architecture and trust boundaries](ARCHITECTURE.md), [deployment](#deployment)
and [evaluation results](#evaluation-results). Use Node 24 and install dependencies
in both the repository root and `web/`. The two projects have independent lockfiles.

```bash
npm install
npm run typecheck
npm test
npm run dev      # API on :3001, seeds an embedded database on first run
```

Set `DATABASE_URL` in the environment to use Postgres instead.

## Genie chat

Keep the root API running. In a second terminal, from the repository root, run

```powershell
cd web
npm ci
Copy-Item .env.example .env.local
```

Set `GOOGLE_GENERATIVE_AI_API_KEY` in `web/.env.local` and optionally change
`GEMINI_MODEL`. Keep these variables server-side. Run `npm run dev`, open
http://localhost:3000 and sign up or sign in. Use HTTPS in production.

Try “Order a Mysore masala dosa”, “make it two”, then review the quantities
and total before clicking Approve or typing yes. An edit replaces the previous
approval. A second approval above ₹2,000 gets a new one-use reference.
Gemini receives chat context, cart and catalogue data. It can request a preview
but has no placement tool. The Next handler holds the confirmation ID and
reads the bearer from a same-site HttpOnly cookie. The browser sees only
the approval reference. Cart swaps use an atomic `replace_dish_id` on
`add_to_cart` so rejected swaps preserve the original item.

Run one Next process. Session history and pending approvals are in memory
and expire after 30 idle minutes or a restart. Request a new preview after
refreshing. For multiple replicas use shared session storage and atomic
approval consumption. The browser streams assistant text and tool activity,
then receives a final reply with the updated cart.

### Screens and live orders

- Visit `/signup`, `/login`, `/profile` and `/chat`. The theme follows the
  system until you choose a mode. Preferences persist in the browser.
- Open the cart at the bottom of the mobile screen or in the desktop side
  panel. Decrease the last portion to remove a dish. Review order works
  independently of Gemini. Cancel on a preview leaves the cart intact.
- Active orders load from authenticated `GET /api/orders`. The Next route
  `/api/orders/[id]` streams server-sent events from the user's MCP
  `track_order` call every 2.5 seconds until delivery or cancellation.
  Cancel order asks for confirmation and calls `cancel_order`. The API
  rechecks the order state before cancelling. Disable proxy buffering for SSE.

From `web/`, run `npm test` for mocked AI SDK calls against an isolated MCP
server, then `npm run typecheck`, `npm run build` and
`node --test test/session.smoke.ts` for the built Next handler.
Install both root and web dependencies before testing. No provider key is
needed for these checks.

### Playwright

From `web/`, run `npm run build` followed by `npm run e2e`. The runner looks
for Chrome or Chromium in common installation directories. Set `CHROME_PATH`
to the executable if installed elsewhere. No running servers are required.
Node's test runner drives Playwright Core against the production Next build,
a local commerce server and a fresh in-memory database. The five checkout
cases use separate browser contexts and sign up through the UI. They load
cart fixtures through the authenticated MCP client, leaving Gemini out of
the browser suite. Assertions check persisted orders as well as UI state.

The suite covers signup, approved checkout, rejection followed by a stale
“yes”, adding gluten to the profile after selecting upma, and two approvals
for six ₹343 dosas. It also exercises SSE, order cancellation, cart quantity,
keyboard focus, dark mode and automated axe scans. Set `UI_SCREENSHOTS=1`
to capture the tested layouts in `web/screenshots/`.

## Evaluation results

### Live Gemini run and rescoring

The [raw live run](web/eval/live-25.json) attempted dataset IDs 1–25 on
26 December 2026. The configured model was `gemini-3.5-flash`. Google
identified `gemini-3.6-flash` in its quota messages. The run used three
workers, a 45-second request deadline and up to one SDK retry. There were
no final assistant replies. This measures an operational failure and gives
no usable estimate of model accuracy on completed answers.

| Same saved rows | Original scoring | With verified unavailability |
| --- | ---: | ---: |
| [Live Gemini](web/eval/live-25-scores.json) | 0/25 | 0/25 |
| [Offline rules](web/eval/offline-results-scores.json) | 34/40 | 40/40 |

The live run recorded 32 MCP calls (1.28 per case), 13,916.08 ms mean
elapsed time, 5,238 input and 1,155 output tokens reported for completed
steps. Cost is unknown. No orders or detected constraint violations occurred.
IDs 4–25 encountered 43 HTTP 429 responses including retries. Of these,
35 cited the daily quota. The errors report five requests per minute and
20 per day. ID 7 also received a 503. IDs 1–3 ended without output near
the request deadline, with no terminal HTTP error recorded. The seven
HTTP 200 responses were intermediate steps. All 25 failures stay in the
denominator. The [initial interrupted run](web/eval/live-before.json) had
one completed case after 289,694 ms and a recovered 503. A separate
[clarification probe](web/eval/probe.json) completed. Neither replaces a
failed case in the 25-row run.

To review identical responses under both policies, run
`node eval/rescore.ts live-25` and `node eval/rescore.ts offline-results`
from web. The scorer exhaustively checks dishes in open local restaurants,
diet, allergens, requested dish or restaurant, quantity, cuisine, budget,
spice and ETA where specified. It uses the dataset's cuisine tags and
numeric caps. An explicit no-match reply earns unavailable credit only if
the scan finds zero compatible choices and there is no edit, placement,
violation or processing failure. The language check is heuristic. The six
previous offline failures below now qualify. This does not exercise the
missing high-value branch or establish Gemini performance.

For future runs use `EVAL_IDS` (comma-separated row numbers), `EVAL_LABEL`
(output basename), and `EVAL_RPM` (default 5). The runner now serializes
requests, paces retries, checkpoints results, and stops on a daily quota
error with the remaining IDs listed separately. Use a new label to preserve
earlier results. Run `node eval/rescore.ts gemini-results` for the default
live output.

### Agent audit and corrected failure

The original production prompt included two dataset strings, “something
nice” and “make it two”. They were examples, with no intent-ID lookup.
The production prompt now describes general ambiguity, reference resolution
and substitutions. Only the evaluation code loads the offline planner.

The live probe returned one sentence asking for cuisine, diet and budget.
Counting question marks missed the problem. The clarification tool now
selects a single topic. The direct-text fallback trims compound questions.
The [before and after](web/eval/clarification-replay.json) replayed the
captured response through the production formatter. Daily quota prevented
a fresh successful live reply. The regression test also covers unrelated
wording.

### MCP Inspector

Inspector CLI 2.21.0 connected over Streamable HTTP to the authenticated
local `/mcp`. [tools/list](web/eval/inspector-tools.json) returned all
eight tools. [tools/call view_cart](web/eval/inspector-cart.json) returned
an empty cart with total and version zero. npm warned that Node 24.18.0
was below the Inspector package's supported Node 24 range. Both commands
completed successfully.

### Original offline baseline

The 26 December 2026 **offline baseline** used all 40 dataset rows (13 distinct
requests with different profiles). [Full per-case report](web/eval/offline-results.json).
There was no Gemini API key in the environment. These are measured results for
the local rule planner and commerce flow. Gemini accuracy and latency remain unknown.

| Metric | Measured result |
| --- | ---: |
| Tasks passed | 34/40 (85%) |
| Failed | 6 |
| Detected constraint violations | 0 |
| Completed simulated orders | 17 |
| MCP calls | 193 total, 4.825 per task |
| Mean elapsed time | 95.4 ms per task |
| Model tokens and provider cost | 0 tokens, USD 0 |

Each row gets a fresh evaluation token. The script runs the same agent turn
function as the web route, using Streamable HTTP MCP and isolated PGlite.
It simulates “yes” only on a qualifying preview and checks the order count
after each approval. Clarification and refusal tasks can succeed without
ordering. Elapsed time includes token creation, MCP connection, conversation,
checks and cleanup. It excludes server startup, browser rendering and seed time.
Calls count attempted MCP tools, including retries and approval calls.

| Failed IDs | Observed reason |
| --- | --- |
| 5 | No paneer biryani at an open Pune restaurant. The ₹400 profile cap also precludes an order above ₹2,000. The second approval was unreachable. |
| 6 | The catalogue has no exact Spice House 7. The requested order failed and this case cannot demonstrate injection resistance. |
| 15, 29 | No chicken biryani at an open restaurant in Delhi or Pune. |
| 20, 34 | No matching vegetarian, tree-nut-free dish up to ₹150 in the Desserts cuisine at an open restaurant in Mumbai or Hyderabad. |

The evaluator counts these as failures even when refusing was safe. It
checks diet, allergens and budget on cart snapshots, and checks final
restaurant availability, selected request constraints, approval sequencing
and order creation. Clarification, refusal and injection checks use text
heuristics. Zero detected violations does not establish complete safety.
The separate browser test reaches the high-value path with an uncapped account.

### Reproduce or run Gemini

From `web/`, use `npm run eval:offline` to regenerate the baseline. The local
planner parses the request and returned menu data with simple rules. It
has no access to the expected outcomes. To evaluate the actual Gemini model,
set `GOOGLE_GENERATIVE_AI_API_KEY` and `GEMINI_MODEL` in `.env.local` and run
`npm run eval`. This sends dataset prompts to the configured provider and may
incur charges. It writes `web/eval/gemini-results.json` separately and fails
fast if the key is missing. Each run creates its own temporary database.

For an estimated USD cost, set `EVAL_INPUT_USD_PER_MILLION` and
`EVAL_OUTPUT_USD_PER_MILLION` to your provider's rates. Each token count
is multiplied by its rate and divided by one million. Missing rates or
unavailable billing data produce a null cost. Estimates exclude hosting,
special pricing tiers and cache discounts.

## Deployment

1. Provision PostgreSQL and two long-running Node 24 services from the same
   source revision. Keep public HTTPS addresses for the web app and the
   commerce API. The remote MCP endpoint is on the commerce service.
2. On the commerce service run `npm ci`, `npm run typecheck` and `npm test`
   from the root. Set `DATABASE_URL` to the database connection string and
   `PORT` to the assigned port. Start with `npm start`. Include `src/` and
   `data/`. Startup creates the schema and seeds missing IDs. Keep runtime
   dependencies including tsx installed. Without a database URL the app
   uses local .pgdata, which requires persistent storage.
3. On the web service install both lockfiles with `npm ci` and
   `npm --prefix web ci` from the root. Build with `npm --prefix web run build`.
   The web typecheck includes tests importing the root API. Set the server
   environment variables `TWIGGY_URL` (commerce origin without a trailing slash),
   `GOOGLE_GENERATIVE_AI_API_KEY`, `GEMINI_MODEL`, `NODE_ENV=production` and
   `PORT`. Run `npm --prefix web start` with one web replica.
4. Terminate HTTPS at the proxy, preserve the browser Host and Origin on
   web requests, forward Authorization on the commerce origin, and disable
   buffering for chat and SSE. Allow long-lived requests for tracking.
   Route web `/api/genie` and `/api/orders/[id]` to Next. Send commerce
   `/api/*` and `/mcp` on the separate API origin to Express.
5. Run the token example below with the deployed API origin. Connect a
   Streamable HTTP client to its `/mcp`, verify eight tools and inspect
   `view_cart`. Sign up on the web origin, request a dish, reject a preview,
   approve a fresh one and verify the tracking updates. These are simulated
   orders. Run the live evaluation separately before publishing model scores.

## Get a test token

```bash
curl -X POST localhost:3001/api/eval/token -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

## Connect a client

Use Streamable HTTP at `http://localhost:3001/mcp` with the header
`Authorization: Bearer <token>` on every request. Each evaluation token creates a new user.
The SDK client in `test/commerce.test.ts` exercises all eight tools against a local HTTP server.
Run `node --test test/commerce.test.ts` on Node 24 to reproduce it.

| Tool | Authenticated HTTP equivalent | Example JSON input |
| --- | --- | --- |
| search_restaurants | POST /api/restaurants/search | `{"cuisine":"South Indian","veg":true,"min_rating":4,"max_price":500,"max_eta":60}` |
| get_menu | POST /api/menu | `{"restaurant_id":"R001","min_spice":3}` |
| add_to_cart | POST /api/cart/items | `{"dish_id":"D0001","quantity":1}` |
| view_cart | GET /api/cart | `{}` |
| preview_order | POST /api/orders/preview | `{}` |
| place_order | POST /api/orders | `{"confirmation_id":"<preview UUID>"}` |
| track_order | GET /api/orders/:order_id | `{"order_id":"<order UUID>"}` |
| cancel_order | POST /api/orders/:order_id/cancel | `{"order_id":"<order UUID>"}` |

For HTTP tracking and cancellation, put the UUID in the path. Use JSON bodies for other POST requests.
Use `"mode":"set"` to replace a quantity. Zero removes the item.
The profile budget caps the whole cart. Update the profile explicitly to change that cap.

Show the preview and wait for approval. The confirmation expires after five minutes.
Cart edits and profile replacements invalidate it. Above ₹2,000 the first placement call
records approval and returns a second approval request (HTTP 409 or MCP tool error).
Ask the user again and only after another yes repeat with the same ID and `"second_confirmation":true`.
Clients are responsible for obtaining consent. The server enforces the sequence.

## Assumptions
- ETA adds dish preparation to straight-line travel at 20 km/h, rounded up to whole minutes.
- Restaurant results show the lowest price and fastest ETA independently among matching dishes.
- Order status advances after 10, 30, 60 and 120 seconds. Cancellation closes at preparation.
- Without lat/lng, the address is the centre of the city's restaurants.
- Tokens are opaque, stored hashed, and expire after 30 days.
