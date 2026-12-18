# Code0 Development & Exploration Log

This document records genuine completed interactions with the **Code0 (CodeZero) VS Code Extension** (`frigga.code0` v2.3.4) using `OpenRouter (Auto free)` on the `CloudResolve` repository (`d:\CloudResolve`).

---

## Activity 1: Repository Architecture & Tech Stack Exploration (`TC-C05`)
- **Prompt Asked**: `"Explain the overall architecture and tech stack of this repository."`
- **How Code0 Helped**: Summarized the Express/Node.js backend (`server/`), React/Vite frontend (`client/`), MongoDB/Mongoose data layer, JWT authentication, and deployment configuration.
- **Independent Verification**: Verified against [server/server.js](server/server.js), [client/src/main.jsx](client/src/main.jsx), and [server/test/api.test.js](server/test/api.test.js). Caught two inaccuracies in Code0's response: it listed `JavaScript/TypeScript` (the project is pure JavaScript) and repeated `README.md`'s older note that tests were not implemented, missing `server/test/api.test.js`.
- **Outcome**: Confirmed MERN architecture and logged the stale test/language claim in [code0-assessment/04_Bug_Reports.csv](code0-assessment/04_Bug_Reports.csv) (`BUG-02`).
- **Screenshot**: [screenshots/code0-workspace.jpg](screenshots/code0-workspace.jpg)

---

## Activity 2: Auth & Row-Level Access Control Investigation (`TC-C09`)
- **Prompt Asked**: `"Explain how auth and scope() enforce role-based access in server/server.js."`
- **How Code0 Helped**: Extracted the exact `scope(u)` function and explained how `admin` sees all incidents (`{}`), `engineer` sees owned or assigned incidents (`$or: [{ owner: u.id }, { assignee: u.id }]`), and `employee` sees only owned incidents (`{ owner: u.id }`), backed by JWT verification in `auth()`.
- **Independent Verification**: Verified directly in `server/server.js` (`auth`, `scope`, and per-route `403 Admin only` checks on `DELETE /api/incidents/:id`, `/api/users`, and `/api/settings`).
- **Outcome**: Confirmed role isolation logic is enforced consistently across all incident endpoints.
- **Screenshot**: [screenshots/code0-claude-auth-error.jpg](screenshots/code0-claude-auth-error.jpg)

---

## Activity 3: Cross-File Real-Time Notification Flow (`TC-C14`)
- **Prompt Asked**: `"How do real-time notifications flow from backend to frontend?"`
- **How Code0 Helped**: Traced Socket.IO handshake JWT authentication (`io.use`), per-user room joining (`user:${socket.user.id}`), `notifyUser()` persistence in MongoDB, and the React `useEffect` listeners in `client/src/main.jsx` (`socket.on('notification')` and `socket.on('incident:changed')`).
- **Independent Verification**: Verified both `notifyUser()` in `server/server.js` and the `io(SOCKET_URL, { auth: { token } })` hook in `client/src/main.jsx`.
- **Outcome**: Confirmed real-time toast alerts, unread badge updates, and live table refreshes work end-to-end without polling.

---

## Activity 4: Exact Security & SLA Constants Verification (`TC-C22` & `TC-C24`)
- **Prompt Asked**: `"What are the exact rate limits, upload size limits, and JWT expiry?"` and `"Where is the auto-escalation logic implemented?"`
- **How Code0 Helped**: Accurately reported `authLimiter` (`50 req / 15 min`), `apiLimiter` (`500 req / 15 min`), `multer` limits (`5 MB/file`, max `5` files), JWT `expiresIn: '8h'`, `100kb` JSON body limit, and `runAutoEscalation` running every `60000ms`.
- **Independent Verification**: Verified all constants in `server/server.js`. Caught a minor hallucination in `TC-C24` where Code0 named the Socket.IO event `incident:update` instead of `incident:changed` and cited inflated line numbers (`BUG-03`).
- **Outcome**: Verified all security limits match production-safe defaults; documented the event-name discrepancy in `04_Bug_Reports.csv`.

---

## Activity 5: Missing Route & Negative Boundary Handling (`TC-C26`)
- **Prompt Asked**: `"Explain the logic in server/routes/payments.js."`
- **How Code0 Helped**: Checked the repository structure and clearly reported that `server/routes/payments.js` and payment functionality do not exist, without fabricating code.
- **Independent Verification**: Confirmed `server/routes/` does not exist in `d:\CloudResolve\server`.
- **Outcome**: Verified Code0 handles non-existent file queries gracefully without hallucinating endpoints.
