# CloudResolve

CloudResolve is a full-stack **Cloud Incident Management** web application built with **MongoDB, Express, React, Node.js, and Socket.IO**. Employees report incidents with attachments and templates, administrators configure automation rules and assign engineers, and engineers track SLAs, collaborate via comments, and document post-mortem resolution notes.

---

## Features and Functionality
- **Role-Based Access Control (RBAC)**: `employee` (own incidents), `engineer` (owned + assigned incidents), and `admin` (full workspace, team role management, bulk actions, automation settings).
- **Authentication & Account Security**: JWT auth (`8h` expiry), `bcryptjs` password hashing, rate limiting (`express-rate-limit`), **Change Password**, **Forgot/Reset Password** (`nodemailer` + local dev token), and **Two-Factor Authentication (2FA TOTP)** via `otplib` + `qrcode`.
- **Incident Lifecycle & Templates**: Create, search, filter, sort, and paginate incidents server-side; one-click report templates (*Server Outage*, *Database Latency*, *Security Alert*, *Access / Network*).
- **SLA Tracking & Auto-Escalation**: Automatic `dueAt` deadlines by priority (`Critical`: 4h, `High`: 12h, `Medium`: 24h, `Low`: 72h), overdue alerts, and a 60-second background SLA auto-escalation job.
- **Resolution Notes & Audit History**: Mandatory post-mortem summary when marking incidents `Resolved` or `Closed`, plus field-level audit diffs in `history`.
- **File / Screenshot Attachments**: `multer` disk upload (`server/uploads/`, max 5 files, 5 MB each) with extension allowlist and JWT-protected downloads.
- **Real-Time Updates & Notifications**: Socket.IO push notifications, unread bell badge, toast alerts, and live list refresh, plus optional Slack/Discord/Teams webhook and email alerts.
- **Analytics & Reporting**: Dashboard KPIs (**MTTR**, **SLA Compliance %**, Overdue count), Recharts visualizations (Status Pie, Priority Bar, 7-Day Created vs. Resolved Trend), and **CSV / PDF** export (`jspdf` + `jspdf-autotable`).
- **UI Ergonomics**: **My Assigned** view, **Profile** & **Automation** tabs, **Bulk Actions** (assign/status/delete), and persistent **Dark Mode**.

---

## Technologies Used
| Layer | Technologies |
|---|---|
| **Backend** | Node.js 24, Express 4, Mongoose 8, Socket.IO 4, Multer, `bcryptjs`, `jsonwebtoken`, `express-rate-limit`, `nodemailer`, `otplib`, `qrcode`, `dotenv`, `cors` |
| **Database & Storage** | MongoDB (structured data), Local Disk `server/uploads/` (attachments) |
| **Frontend** | React 18, Vite 5, Axios, Socket.IO Client, Recharts, `jspdf`, `jspdf-autotable`, `lucide-react`, responsive CSS (light/dark themes) |
| **Testing** | Node.js built-in test runner (`node --test`, 25 automated API test cases) |

---

## Application Architecture
```text
CloudResolve/
├── client/
│   ├── index.html
│   └── src/
│       ├── main.jsx          # React SPA, Socket.IO client, Recharts, CSV/PDF export
│       └── style.css         # Responsive CSS with light/dark theme variables
├── server/
│   ├── server.js             # Express REST API, Mongoose models, Socket.IO, SLA & 2FA
│   ├── uploads/              # Local attachment storage (gitignored)
│   └── test/api.test.js      # 25 automated end-to-end API test cases
├── code0-assessment/         # Code0 QA test cases, coverage matrix, bug reports, reflection
├── screenshots/              # Captured Code0 extension screenshots
├── CODE0_EXPERIENCE.md       # 5 documented Code0 interactions & independent verification
├── TESTING.md                # Test execution summary & known limitations
└── TEST_CASES.txt            # Complete API inventory & 25 test case explanations
```

- **Request Flow**: `cors` → `express.json(100kb)` → `authLimiter` (public auth routes) / `apiLimiter` + JWT `auth` middleware → `scope(req.user)` RBAC filtering → Mongoose persistence → `notifyUser()` + Socket.IO `incident:changed` broadcast → centralized error handler.

---

## Installation Instructions (Node.js 20+)
1. Start local **MongoDB** (`mongodb://127.0.0.1:27017`) or use a MongoDB Atlas connection string.
2. Configure backend environment:
   ```bash
   cd server
   cp .env.example .env
   ```
   Edit `server/.env` and set `MONGO_URI`, `JWT_SECRET`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` (do **not** commit `.env`).
3. Install dependencies:
   ```bash
   cd server && npm install
   cd ../client && npm install
   ```

---

## Running Instructions
1. **Start Backend API** (`http://localhost:5000`):
   ```bash
   cd server
   npm start
   ```
2. **Start Frontend UI** (`http://localhost:5173`):
   ```bash
   cd client
   npm run dev
   ```
3. **Run Automated API Tests** (with backend running):
   ```bash
   cd server
   npm test
   ```
   All **25/25** test cases in `server/test/api.test.js` pass (`0` failures). See [TESTING.md](TESTING.md) and [TEST_CASES.txt](TEST_CASES.txt).

---

## Screenshots & Demonstration

### CloudResolve Application
| Dashboard & KPIs | 7-Day Trend & Recent Incidents |
|---|---|
| ![Dashboard](screenshots/dashboard.png) | ![Analytics Trend](screenshots/analytics-trend.png) |

| Incident Management | Report Incident & Templates |
|---|---|
| ![Incidents](screenshots/incidents.png) | ![Report Incident](screenshots/report-incident.png) |

| My Assigned View | Team & Role Management |
|---|---|
| ![My Assigned](screenshots/my-assigned.png) | ![Team](screenshots/team.png) |

| Automation Rules & Webhooks | Profile, Password & 2FA |
|---|---|
| ![Automation](screenshots/automation.png) | ![Profile](screenshots/profile.png) |

### Code0 (CodeZero) Extension Exploration Evidence
| Onboarding | Workspace Connected |
|---|---|
| ![Code0 Onboarding](screenshots/code0-onboarding.png) | ![Code0 Workspace](screenshots/code0-workspace.jpg) |

| Unauthenticated Provider Guard (`TC-C04`) | OpenRouter Provider Selection |
|---|---|
| ![Code0 Auth Prompt](screenshots/code0-claude-auth-error.jpg) | ![Code0 OpenRouter](screenshots/code0-openrouter.png) |

---

## AI Development & Code0 Experience
I used **Code0 (CodeZero `frigga.code0` v2.3.4)** in VS Code (paired with `OpenRouter Auto free`) to inspect and verify the `CloudResolve` codebase, and documented every finding—including discrepancies where Code0 hallucinated line numbers, misnamed a Socket.IO event, or missed `server/test/api.test.js`—in [CODE0_EXPERIENCE.md](CODE0_EXPERIENCE.md) and [code0-assessment/04_Bug_Reports.csv](code0-assessment/04_Bug_Reports.csv).

### 5 Specific Code0 Activities Completed
1. **Architecture & Tech Stack Exploration (`TC-C05`)**: Verified MERN stack summary and caught stale `README.md` test claim + Linux `ls`/`find` failures on Windows.
2. **RBAC & `scope()` Security Audit (`TC-C09`)**: Verified JWT `auth` middleware and role-based query scoping across `admin`, `engineer`, and `employee`.
3. **Cross-File Socket.IO Notification Trace (`TC-C14`)**: Traced `notifyUser()` and room emissions from `server/server.js` to React listeners in `client/src/main.jsx`.
4. **Security & SLA Constants Verification (`TC-C22` & `TC-C24`)**: Verified exact rate limits (`50/15m`, `500/15m`), `multer` limits (`5 MB`, `5` files), JWT `8h` expiry, and `runAutoEscalation`.
5. **Negative Boundary Testing (`TC-C26`)**: Confirmed Code0 accurately reports non-existent files (`server/routes/payments.js`) without fabricating code.
