<div align="center">

# DineDeck Server — Catering Service Management API

**Production REST API for DineDeck — a three-role (`customer`, `manager`, `admin`) catering platform with fixed per-person BDT pricing, immutable booking snapshots, strict 4-stage execution, Pay-After-Completion SSLCommerz ACID settlement, MongoDB aggregation analytics, and a grounded Google Gemini AI concierge.**

[![Live API](https://img.shields.io/badge/Live_API-dinedeck--server.onrender.com-46E3B7?style=for-the-badge&logo=render&logoColor=183D32)](https://dinedeck-server.onrender.com)
[![Live Client](https://img.shields.io/badge/Live_Client-dine--deck--client.vercel.app-183D32?style=for-the-badge&logo=vercel&logoColor=white)](https://dine-deck-client.vercel.app)
[![Client Repo](https://img.shields.io/badge/Client_Repo-DineDeck--client-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Md-Rifat-Al-Faisal/DineDeck-client)

</div>

---

## Tech Stack

<div align="center">

![Node.js](https://img.shields.io/badge/Node.js_ESM-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Express.js](https://img.shields.io/badge/Express_5.3-000000?style=for-the-badge&logo=express&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB_Native_Driver_7-47A248?style=for-the-badge&logo=mongodb&logoColor=white)
![Better Auth](https://img.shields.io/badge/Better_Auth_JWKS-183D32?style=for-the-badge&logo=jsonwebtokens&logoColor=white)
![Google OAuth](https://img.shields.io/badge/Google_OAuth-4285F4?style=for-the-badge&logo=google&logoColor=white)
![SSLCommerz](https://img.shields.io/badge/SSLCommerz_LTS-0052CC?style=for-the-badge&logo=stripe&logoColor=white)
![Google Gemini](https://img.shields.io/badge/Google_GenAI_SDK-8E75B2?style=for-the-badge&logo=googlegemini&logoColor=white)
![Render](https://img.shields.io/badge/Render-46E3B7?style=for-the-badge&logo=render&logoColor=black)

</div>

---

## Core Engineering Highlights

- **Role-Based Auth & Live DB Guards**: Powered by `better-auth` (`@better-auth/mongo-adapter` + `jwt()` JWKS plugin) and `jose` signature verification, enforcing live MongoDB `role` and `isActive` checks on every protected route (deactivating an account immediately revokes active sessions).
- **ACID SSLCommerz Settlement**: Single active checkout slot per booking, server-enforced BDT integer paisa (`amountMinor`) verification, `val_id` validation with `tran_id` / `sessionkey` server-to-server reconciliation fallbacks, and MongoDB multi-document transactions updating `payments` and `bookings` atomically.
- **Strict 4-Stage Booking State Machine**: Enforces `pending → confirmed → preparation → in_progress → completed`, immutable menu & pricing snapshots at booking time, pending-only customer cancellation, and post-payment verified review eligibility (`unique` index on `bookingId`).
- **Deterministic Gemini AI Grounding**: Precomputes guest-count and BDT budget eligibility server-side against live active catalog records before prompting `@google/genai`, guaranteeing accurate BDT totals and filtering out ineligible package cards.
- **Aggregation Analytics**: Native MongoDB `$facet` pipelines powering Customer, Manager, and Admin KPI cards, monthly revenue/spending trends, and status distributions.

---

## Getting Started

```bash
# 1. Install dependencies
npm install

# 2. Copy environment template
cp .env.example .env

# 3. Run in development or production
npm run dev    # watch mode
npm start      # production
```

### Seed Scripts

```bash
npm run seed:admin
npm run seed:categories
npm run seed:packages
```

> **Security Note:** Never commit `.env` files or publish privileged passwords in public documentation.

---

## Environment Variables (`.env.example`)

| Variable | Description | Example |
| --- | --- | --- |
| `PORT` | Express listening port | `5000` |
| `NODE_ENV` | Runtime environment (`development` / `production`) | `development` |
| `CLIENT_URL` | Public frontend origin for CORS & payment redirects | `http://localhost:3000` |
| `SERVER_URL` | Direct backend origin used for SSLCommerz callbacks (`success_url`, `ipn_url`, `fail_url`, `cancel_url`) | `http://localhost:5000` |
| `BETTER_AUTH_URL` | Public auth base URL (frontend origin when using Next.js `/api/*` rewrite proxy) | `http://localhost:3000` |
| `BETTER_AUTH_TRUSTED_ORIGINS` | Comma-separated additional trusted origins | `http://localhost:3000` |
| `BETTER_AUTH_COOKIE_SAMESITE` | Session cookie SameSite attribute (`lax` for same-origin proxy) | `lax` |
| `BETTER_AUTH_SECRET` | 32+ character secret used by Better Auth & JWKS key encryption | `<random-secret>` |
| `MONGODB_URI` | MongoDB replica-set / Atlas connection string | `mongodb+srv://...` |
| `DB_NAME` | Database name | `dinedeck` |
| `GOOGLE_CLIENT_ID` | Google OAuth Client ID | — |
| `GOOGLE_CLIENT_SECRET` | Google OAuth Client Secret | — |
| `ADMIN_NAME` | Seeded administrator display name | `DineDeck Admin` |
| `ADMIN_EMAIL` | Seeded administrator email (private in `.env`) | `admin@example.com` |
| `ADMIN_PASSWORD` | Seeded administrator password (private in `.env`) | `<strong-password>` |
| `SSLCOMMERZ_STORE_ID` | SSLCommerz sandbox/merchant Store ID | — |
| `SSLCOMMERZ_STORE_PASSWORD` | SSLCommerz sandbox/merchant Store Password | — |
| `SSLCOMMERZ_IS_LIVE` | `false` for SSLCommerz Sandbox, `true` for Live | `false` |
| `GEMINI_API_KEY` | Server-only Google Gemini API key | — |
| `GEMINI_MODEL` | Gemini model identifier | `gemini-2.5-flash` |
| `RESEND_API_KEY` | Optional Resend API key for transactional emails | — |
| `EMAIL_FROM` | Optional verified sender identity for Resend emails | `DineDeck <onboarding@resend.dev>` |

---

## API Endpoint Groups

| Prefix | Description |
| --- | --- |
| `GET /`, `GET /api/health` | Service status and MongoDB connectivity check |
| `/api/auth/*` | Better Auth email/password, Google OAuth, session, and JWT/JWKS endpoints |
| `GET /api/me`, `GET /api/admin/health` | Authenticated user verification and admin role check |
| `/api/users` | Profile updates, manager provisioning, customer/manager inspection, role & status controls |
| `/api/categories` | Public active categories and admin category CRUD |
| `/api/packages` | Public catalog (search, category/price filters, sort, pagination, aggregated ratings), manager CRUD, and admin moderation |
| `/api/bookings` | Server-priced idempotent booking creation with snapshots, pending cancellation, manager accept/reject, and 4-stage transitions |
| `/api/payments` | Single-active-checkout SSLCommerz initialization, verified `val_id`/`sessionkey` callbacks & IPN, ACID settlement, and refunds |
| `/api/analytics` | MongoDB `$facet` aggregation pipelines for Customer, Manager, and Admin dashboards |
| `/api/reviews` | Post-payment verified reviews (`POST /api/reviews`), package reviews, and verified homepage testimonials (`GET /api/reviews/featured`) |
| `/api/notifications` | Role-scoped booking & payment notifications with unread counts and read tracking |
| `/api/wishlist` | Customer-scoped catering package wishlist listing, saved-IDs lookup, and toggle add/remove |
| `/api/inquiries` | Validated & rate-limited Contact and Catering Partner onboarding inquiry persistence |
| `/api/ai` | Grounded Gemini AI concierge with deterministic guest-count and BDT budget eligibility calculations |
