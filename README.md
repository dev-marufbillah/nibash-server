# Nibash Estates — Server

Express + TypeScript API for **Nibash Estates**: authentication, properties, visit bookings, payments, AI assistant, dashboards and Site Content.

Live URL: to be added after the first production deployment.

## Local setup

Requirements: Node.js 20.9+ and a MongoDB Atlas connection string for the dedicated `nibash` database (added in the database phase).

```bash
cp .env.example .env
npm install
npm run dev
```

The API listens on http://localhost:5000 by default.

## Environment variables

See `.env.example` for names only. Never commit `.env`.

- App/CORS: `NODE_ENV`, `PORT`, `CLIENT_URL`, `CORS_ORIGINS`
- Database: `MONGODB_URI`
- Auth: `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
- JWT: `JWT_ISSUER`, `JWT_AUDIENCE`
- Payments (test mode): `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CURRENCY_BDT_PER_USD`
- AI: `GEMINI_API_KEY`, `GEMINI_MODEL`
- Email (optional): `RESEND_API_KEY`, `EMAIL_FROM`

## Endpoints (current skeleton)

- `GET /` — service status
- `GET /api/health` — health check
- `GET /api/brand` — public brand defaults

## Payments

Stripe Checkout in test mode. Prices are shown in BDT; Stripe is charged in USD using the documented conversion `STRIPE_CURRENCY_BDT_PER_USD` (default 120 BDT = 1 USD).

## License

Private project. All rights reserved.
