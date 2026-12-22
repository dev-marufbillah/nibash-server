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
- Payments (test mode): `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CURRENCY_BDT_PER_USD`
- AI: `GEMINI_API_KEY`, `GEMINI_MODEL`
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

## Payments

Stripe Checkout in test mode. Prices are shown in BDT; Stripe is charged in USD using the documented conversion `STRIPE_CURRENCY_BDT_PER_USD` (default 120 BDT = 1 USD).

## License

Private project. All rights reserved.
