# Twiggy Genie architecture

## Runtime boundaries

```mermaid
flowchart LR
  Browser -->|HttpOnly cookie| Next[Next.js web service]
  Next -->|Prompts and menu data| Gemini
  Next -->|Bearer token| MCP[Streamable HTTP /mcp]
  Other[External MCP client] -->|Bearer token| MCP
  Next -->|Auth, profile, active orders| REST[Express HTTP API]
  MCP --> Commerce
  REST --> Commerce
  Commerce --> DB[(PostgreSQL or PGlite)]
  Simulator --> DB
  Next -->|Reply stream and SSE| Browser
```

The two Node services deploy separately. The browser has no direct database
or Gemini access. Next calls the same MCP tools available to other assistants.
The commerce service has no dependency on a particular model or web session.

## Identity and state

- `src/auth.ts` validates profile values and stores salted scrypt password
  hashes. The database stores the hash of each opaque bearer token and its
  expiry. The evaluation endpoint creates an isolated throwaway user.
- `web/app/api/genie/route.ts` handles login and signup and sets an HttpOnly,
  SameSite Strict cookie with Secure enabled in production. It checks
  request origin and content type. The server attaches the token to commerce calls.
- Each MCP request builds a stateless server bound to the authenticated
  user. Tool arguments cannot select a different user. Queries scope cart,
  confirmation and order access to that identity.
- Next keeps recent conversation history, last dish, pending preview and
  an in-flight flag in a process-local map keyed by the token hash.
  Idle sessions are pruned after 30 minutes. Browser reloads discard the
  displayed approval reference. Restarting Next loses conversation state.
  Cart and order records remain in the database. Multiple replicas would
  require shared state and an atomic lock per session.

## Agent decisions

`web/lib/agent.ts` uses the Vercel AI SDK to stream Gemini responses.
Each step can return text or one of a small set of validated actions.
Search loads up to three menus and eight matches per menu. Menu requests
can fetch a full compatible menu. The six-step limit bounds repeated lookups.
The model receives the latest cart, recent conversation and search results.
It can ask one question when the request lacks a clear target. A reply
such as “make it two” can use the current line or most recent dish.
Choosing whether to ask depends on model judgement.

A set operation changes absolute quantity. Zero removes a line. A swap
checks the replacement against menu results and sends one atomic cart edit
with the original quantity. The commerce transaction rolls back if the
replacement is incompatible. After an edit to a nonempty cart, the server
requests a new preview. The web route emits tool names, reply text chunks
and a final structured result as newline-delimited JSON.

## Enforced commerce rules

`src/routes.ts` exposes Zod schemas and delegates both HTTP and MCP calls
to `src/commerce.ts`. Menu projections exclude untrusted restaurant
descriptions. The model cannot override the profile diet, allergens,
budget, city or closed-restaurant checks. Temporary preferences stated
only in chat depend on the agent's choice of filters and dishes.

Each operation locks the user's row in a transaction. A cart belongs to
one restaurant and has a version incremented by edits and profile changes.
Menu ETA adds preparation time to great-circle travel at 20 km/h. Prices
are whole rupees. Search can return separate minima for time and price.

## Approval protocol

1. Commerce checks the cart and records a five-minute confirmation with a
   user ID, version and total. Next retains the confirmation ID. The UI
   receives a separate random reference, the cart snapshot and expiry.
2. The model has no placement action. A click on Approve sends the same
   command as a trimmed, case-insensitive “yes”. Next requires the reference
   for that preview. Other messages clear the pending approval. An invalid
   reference cannot advance a newer preview.
3. Next rechecks expiry, cart version and total. Commerce also checks
   ownership, availability, dietary constraints, budget and prior use.
   Above ₹2,000, the first placement request records first approval and
   returns a second-approval requirement. Next issues a fresh reference.
   Replaying the first reference cannot provide the second approval.
4. Final placement consumes the confirmation, creates one order with a
   snapshot of items and clears the cart in a single transaction. A unique
   confirmation constraint protects against duplicate orders.

External MCP clients have a different trust boundary. They hold their own
token and can invoke `place_order` directly after preview. Commerce enforces
the sequence. External clients must collect the human approvals themselves.

## Tracking and recovery

The API advances order status every two seconds and on tracking or
cancellation requests. At 10, 30, 60 and 120 seconds orders become accepted,
preparing, out for delivery and delivered. Cancellation is allowed only in
the first two states, placed and accepted. Delivered and cancelled orders
are terminal. The Next SSE route polls authenticated `track_order` every
2.5 seconds, closes on terminal status or disconnect, and the browser
reloads active order IDs when chat opens.

## Verification and limitations

The root tests check commerce invariants and real MCP calls. Web tests
mock the language model against real local tools. Playwright exercises
the production Next build with a temporary PGlite database. The evaluation
script uses fresh users and isolated simulated orders. Its offline mode
replaces only the model with a rule planner. The [README](README.md)
records the measurement method and failed IDs.

Case 5 cannot exercise the required high-value branch with its ₹400 cap.
The evaluator records this failure. A separate Playwright scenario uses an
uncapped profile and verifies zero persisted orders after approval one and
exactly one after approval two. This preserves the supplied intent unchanged.
The catalogue has no exact Spice House 7 for case 6. Independent MCP tests
put an injection marker in a real restaurant row and check raw text and
structured outputs across all eight tools.
