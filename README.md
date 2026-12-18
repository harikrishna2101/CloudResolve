# CloudResolve
Cloud incident management using MongoDB, Express, React and Node.js. Employees report incidents; administrators assign engineers and manage incidents; engineers update assigned incident status. Includes comments, activity history, charts, search and pagination.

## Local setup (Node.js 20+)
1. Open this folder in VS Code. Create a MongoDB Atlas database or start local MongoDB.
2. In `server`, copy `.env.example` to `.env`. Set MONGO_URI, a strong JWT_SECRET, and administrator credentials. Do not commit `.env`.
3. Run `npm install` and `npm start` in `server`.
4. In another terminal, enter `client`, run `npm install` and `npm run dev`.
5. Open http://localhost:5173. Register an employee or log in using configured admin credentials. Register a second employee and promote them to engineer in Team. Assign an incident to that engineer.

## API
Public: GET /api/health, POST /api/register, POST /api/login.
Authenticated: GET/POST /api/incidents, GET/PATCH/DELETE /api/incidents/:id, POST /api/incidents/:id/comments. Admin only: GET /api/users, PATCH /api/users/:id (role). Send Authorization: Bearer TOKEN. Server enforces incident ownership and role restrictions.

## Deployment
Deploy server on a Node hosting service with environment variables; set CLIENT_ORIGIN to the deployed frontend origin. Deploy client with build command npm run build and output dist; set VITE_API_URL to deployed backend URL ending in /api. Use Atlas credentials and network access configuration. Deployment has not been performed.

## Implementation notes
Uses plain responsive CSS instead of Tailwind and client-side search/pagination for a small dataset. JWT stored in sessionStorage. Admin-only deletion. Initial admin created on server startup. Production hardening should include rate limiting, stronger session handling and server-side pagination. See TESTING.md and CODE0_EXPERIENCE.md.
