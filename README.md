# Nibash Estates — Server

Express + TypeScript API for **Nibash Estates**: authentication, properties, visit bookings, payments, AI assistant, dashboards and Site Content.

Live URL: https://nibash-server.vercel.app

Production deployments run from the `main` branch on Vercel (`api/index.js` entrypoint).

## Local setup

Requirements: Node.js 20.9+ and MongoDB. Local development can use a local MongoDB on `127.0.0.1:27017`; production must set `MONGODB_URI` to the dedicated `nibash` Atlas database.

```bash
cp .env.example .env
npm install
npm run dev
```

The API listens on http://localhost:5000 by default.

## Environment variables

See `.env.example` for names only. Never commit `.env`.

- App/CORS: `NODE_ENV`, `PORT`, `CLIENT_URL`, `CORS_ORIGINS`
- Database: `MONGODB_URI`, `MONGODB_DB_NAME`
- Auth: `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
- JWT: `JWT_ISSUER`, `JWT_AUDIENCE`
- Payments (test mode): `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_BDT_PER_USD` (optional; default 120)
- AI: `GEMINI_API_KEY`
- Email (optional): `RESEND_API_KEY`, `EMAIL_FROM`

## Create the first admin

After configuring MongoDB and `BETTER_AUTH_SECRET`, create or promote the demo admin by email (the password is read only from the environment and is never printed):

```bash
ADMIN_NAME="Nibash Estates Admin" ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD="set-a-strong-password" npm run seed:admin
```

## Endpoints (current skeleton)

- `GET /` — service status
- `GET /api/health` — health check (also reports whether auth is configured)
- `GET /api/brand` — public brand defaults
- `/api/auth/*` — Better Auth (email/password, Google when configured, JWT plugin)
- `GET /api/me` — current user from a verified JWT + fresh DB role/status
- `PATCH /api/me/profile` — update own name/image only
- `GET /api/admin/users` — admin-only user list
- `PATCH /api/admin/users/:id` — admin-only role/status update

## Properties, site content, requests (Phases 5–7)

- `GET /api/properties` — public published list with `search`, `category`, `city`, `status`, `featured`, `page`, `limit`.
- `GET /api/properties/:category/:id` and `GET /api/properties/:id` — public detail by slug or ObjectId.
- `POST /api/admin/properties/seed` — admin-only idempotent seed of the starter catalogue.
- `GET/POST/PATCH/DELETE /api/admin/properties[/:id]` — admin CRUD (slug unique; unpublished rows stay off the public API).
- `GET /api/admin/stats` — dashboard aggregates plus integration readiness (`google`, `stripe`, `gemini` booleans).
- `GET /api/site-content` — public effective site content (stored values over defaults).
- `PUT /api/admin/site-content` — admin-only partial update of known content keys.
- `POST /api/requests` — public contact/visit/booking intake; creates an admin notification and queues an email row (`not-configured` until an email provider key is set — queued is not sent).
- `GET/PATCH /api/admin/requests[/:id]`, `GET /api/admin/notifications`, `PATCH /api/admin/notifications/:id/read`, `POST /api/admin/notifications/read-all` — admin inbox.
- Scripts: `npm run seed:admin`, `npm run seed:properties`.
- Health (`GET /api/health`) reports `authConfigured`, `googleConfigured`, `stripeConfigured`, `geminiConfigured` booleans only — never values.

## Bookings (site visits)

- `POST /api/bookings` — logged-in customer books a visit (`propertySlug`, `visitDate` YYYY-MM-DD, `timeSlot`, `visitors`). The reservation amount is copied from the property document on the server; clients never send an amount. Overlapping active visits for the same property/date/slot return `409`. A "Quotation ready" notification + queued email are created.
- `GET /api/bookings` — role-scoped list (`status`, `paymentStatus`, `search`, `page`, `limit`).
- `GET /api/bookings/:id` — owner customer, assigned manager, or admin.
- `PATCH /api/bookings/:id/status` — assigned manager/admin lifecycle: `pending → confirmed/rejected → preparation → in_progress → completed`. Invalid transitions return `409`.
- `PATCH /api/bookings/:id/cancel` — customer while `pending`; manager/admin before completion.
- `GET/POST /api/properties/:slug/reviews` — public list + summary; posting requires a completed **and paid** booking for that property (one review per customer, re-posting updates it).

## Categories, managers, notifications

- `GET /api/categories` — public categories with published-property counts (defaults: residential, commercial, condominium, land).
- `GET/POST/PATCH/DELETE /api/admin/categories[/:id]` — admin CRUD; deletion and slug renames are blocked (`409`) while properties use the category.
- `POST /api/admin/managers` — admin creates a manager account (starts `pending`; activate via `PATCH /api/admin/users/:id`).
- `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `POST /api/notifications/read-all` — the current user's in-app notifications.
- `GET /api/admin/audit-log` — recent privileged actions (best-effort audit trail).

## Payments

Stripe Checkout in test mode. Prices are shown in BDT; Stripe is charged in USD using the documented conversion `STRIPE_BDT_PER_USD` (default 120 BDT = 1 USD, USD 1.00 minimum charge).

- `POST /api/payments/checkout` — customer starts a payment for a completed booking (server-side amount; a new transaction id per attempt; `503` until `STRIPE_SECRET_KEY` is set).
- `GET /api/payments`, `GET /api/payments/:id` — role-scoped transaction history.
- `POST /api/payments/:id/verify` — idempotent server-side verification against Stripe; safe to call repeatedly.
- `POST /api/payments/:id/refund` — admin-only refund.
- `POST /api/payments/webhook` — Stripe webhook (raw-body signature verification; idempotent paid/failed finalization).

## Analytics & AI assistant

- `GET /api/admin/analytics` — MongoDB aggregation series for admin charts: bookings per manager, monthly revenue, booking/payment status distributions, popular properties, completed bookings awaiting payment, plus recent transactions.
- `POST /api/assistant/chat` — Gemini property assistant (login required). The prompt catalogue is built from published properties only, and returned slugs are re-validated against that set. `503` until `GEMINI_API_KEY` is set.

## License

Private project. All rights reserved.
