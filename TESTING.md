# Testing & Verification Report

Automated API tests are implemented in [server/test/api.test.js](server/test/api.test.js) using Node.js's built-in `node:test` runner (`npm test` inside `server/`). See [TEST_CASES.txt](TEST_CASES.txt) for the full API inventory and detailed explanations of all 25 test cases.

## Latest Automated Run (`npm test` in `server/`)
- **Result**: **25 / 25 test cases passed** (`0` failures) against local MongoDB and Express (`http://localhost:5000/api`).

| Test | Expected | Actual |
|---|---|---|
| Register valid employee (`TC-04`) | Session issued, `employee` role | Pass (`200`, `role: "employee"`) |
| Duplicate email (`TC-06`) | `409` | Pass (`409`) |
| Invalid password (`TC-07`) | `401` on login | Pass (`401`) |
| Request without / invalid token (`TC-02`, `TC-03`) | `401` | Pass (`401`) |
| Register with `role: "admin"` (`TC-04`) | Ignored, `employee` only | Pass (`employee`) |
| Create incident & SLA `dueAt` (`TC-12`) | `201`, 4h SLA for Critical | Pass (`201`) |
| Other employee accesses incident (`TC-15`) | `404` | Pass (`404`) |
| Employee deletes incident (`TC-16`) | `403` | Pass (`403`) |
| Admin promotes engineer (`TC-18`) | Role updated (`200`) | Pass (`200`) |
| Admin assigns incident + notification (`TC-19`) | Assignment & notification saved | Pass (`200`, `unreadCount >= 1`) |
| Engineer updates status + resolution notes (`TC-21`) | `400` without notes, `200` with notes | Pass (`400` / `200`) |
| Add comment & history (`TC-22`) | Comment and history saved | Pass (`200`) |
| Filter, search, MTTR & 7-day trend (`TC-23`) | Matching rows + analytics | Pass (`200`) |
| File upload & authenticated download (`TC-13`, `TC-14`) | `201` valid, `400` `.exe`, `401` unauth | Pass |
| Forgot/reset password & 2FA TOTP (`TC-10`, `TC-11`) | Reset + TOTP login challenge | Pass |
| Category auto-assignment & bulk actions (`TC-24`, `TC-25`) | Auto-assigned + bulk status/delete | Pass |

## Known Limitations
- **Frontend UI & Socket.IO**: Verified via `vite build` and manual browser checks; no headless browser (Playwright/Cypress) suite is included.
- **Email Delivery**: `nodemailer` requires `SMTP_*` variables in `server/.env`; in local dev without SMTP, `/api/auth/forgot-password` returns `devResetToken` for testing.
- **Attachment Storage**: Uses local disk (`server/uploads/`), which is ephemeral on serverless/PaaS hosts unless replaced with object storage (S3/GCS) or a persistent volume.
