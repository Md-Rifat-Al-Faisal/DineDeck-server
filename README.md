# DineDeck Server — Catering Service Management API

Backend REST API for **DineDeck**, a three-role (`customer`, `manager`, `admin`) catering service management platform featuring fixed per-person pricing, immutable booking snapshots, strict 4-stage service execution, **Pay-After-Completion** SSLCommerz verification, MongoDB aggregation analytics, in-app notifications, and grounded Google Gemini AI recommendations.

## Live Deployments

- **API Server:** https://dinedeck-server.onrender.com
- **Client App:** https://dine-deck-client.vercel.app
- **Client Repository:** https://github.com/Md-Rifat-Al-Faisal/DineDeck-client

## Tech Stack & Dependencies

- **Runtime & HTTP Server:** Node.js (ESM), `express` `^5.3.0`, `cors`, `dotenv`
- **Database:** MongoDB Atlas via native `mongodb` driver `^7.10.1` (ACID transactions, aggregation `$facet` pipelines, startup index enforcement)
- **Authentication & Authorization:** `better-auth` `^1.7.31`, `@better-auth/mongo-adapter`, Better Auth `jwt()` JWKS plugin, `jose` JWT signature/authority verification, and live DB role/active-account guards
- **Payment Gateway:** `sslcommerz-lts` `^1.2.0` (single active checkout lock, `val_id` validation, BDT currency & integer paisa amount checks, ACID booking + payment settlement)
- **AI Concierge:** `@google/genai` `^3.12.0` (deterministic guest/budget grounding over eligible live catalog packages)

## Getting Started

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env` and configure your local/sandbox credentials:

   ```bash
   cp .env.example .env
   ```

3. Start the server:

   ```bash
   # Development watch mode
   npm run dev

   # Production start
   npm start
   ```

## Environment Variables (`.env.example`)

| Variable | Description | Example |
| --- | --- | --- |
| `PORT` | Express listening port | `5000` |
| `NODE_ENV` | Runtime environment (`development` / `production`) | `development` |
| `CLIENT_URL` | Public frontend origin for CORS & payment redirects | `http://localhost:3000` |
| `BETTER_AUTH_URL` | Public auth base URL (set to frontend origin when using Next.js `/api/*` rewrite proxy) | `http://localhost:3000` |
| `BETTER_AUTH_TRUSTED_ORIGINS` | Comma-separated additional trusted origins | `http://localhost:3000` |
| `BETTER_AUTH_COOKIE_SAMESITE` | Session cookie SameSite attribute (`lax` for same-origin proxy) | `lax` |
| `BETTER_AUTH_SECRET` | 32+ character secret used by Better Auth & JWKS key encryption | `<random-secret>` |
| `SERVER_URL` | Direct backend origin used for SSLCommerz gateway callbacks (`success_url`, `ipn_url`, `fail_url`, `cancel_url`) | `http://localhost:5000` |
| `MONGODB_URI` | MongoDB replica-set / Atlas connection string | `mongodb+srv://...` |
| `DB_NAME` | Database name | `dinedeck` |
| `GOOGLE_CLIENT_ID` | Google OAuth Client ID (authorize `<BETTER_AUTH_URL>/api/auth/callback/google`) | — |
| `GOOGLE_CLIENT_SECRET` | Google OAuth Client Secret | — |
| `ADMIN_NAME` | Seeded administrator display name | `DineDeck Admin` |
| `ADMIN_EMAIL` | Seeded administrator email (private in `.env`) | `admin@example.com` |
| `ADMIN_PASSWORD` | Seeded administrator password (private in `.env`) | `<strong-password>` |
| `SSLCOMMERZ_STORE_ID` | SSLCommerz sandbox/merchant Store ID | — |
| `SSLCOMMERZ_STORE_PASSWORD` | SSLCommerz sandbox/merchant Store Password | — |
| `SSLCOMMERZ_IS_LIVE` | `false` for SSLCommerz Sandbox, `true` for Live | `false` |
| `GEMINI_API_KEY` | Server-only Google Gemini API key | — |
| `GEMINI_MODEL` | Gemini model identifier | `gemini-2.5-flash` |
| `RESEND_API_KEY` | Optional Resend API key for transactional booking & payment emails | — |
| `EMAIL_FROM` | Optional verified sender identity for Resend transactional emails | `DineDeck <onboarding@resend.dev>` |

## Seed Scripts

Populate an isolated development or evaluator demo database with initial admin, categories, and sample catering packages:

```bash
npm run seed:admin
npm run seed:categories
npm run seed:packages
```

> **Security Note:** Never commit real `.env` files or publish privileged passwords in public documentation. Evaluator credentials for Admin and Catering Manager testing are provided privately in the submission portal.

## API Endpoint Groups

| Prefix | Description |
| --- | --- |
| `GET /`, `GET /api/health` | Service status and MongoDB connectivity check |
| `/api/auth/*` | Better Auth email/password, Google OAuth, session, and JWT/JWKS endpoints |
| `GET /api/me`, `GET /api/admin/health` | Authenticated user verification and admin role check |
| `/api/users` | Profile updates, manager provisioning, customer/manager inspection, role & status controls (revokes active sessions on deactivation) |
| `/api/categories` | Public active categories and admin category CRUD |
| `/api/packages` | Challenge 1 public catalog (search, category/price filters, sort, pagination, aggregated card ratings), manager CRUD, and admin moderation (`isAdminHidden`, `isFeatured`) |
| `/api/bookings` | Server-priced idempotent booking creation with snapshots, pending cancellation, manager accept/reject, strict `confirmed → preparation → in_progress → completed` transitions, and admin moderation |
| `/api/payments` | Single-active-checkout SSLCommerz initialization, verified `val_id`/BDT/paisa callbacks & IPN, ACID settlement, and role-scoped histories |
| `/api/analytics` | Challenge 3 MongoDB `$facet` aggregation pipelines for Customer, Manager, and Admin dashboards |
| `/api/reviews` | Post-payment verified reviews (`POST /api/reviews`), public package reviews, and verified homepage testimonials (`GET /api/reviews/featured`) |
| `/api/notifications` | Role-scoped booking & payment notifications with unread counts and read tracking |
| `/api/wishlist` | Customer-scoped catering package wishlist listing, saved-IDs lookup, and toggle add/remove |
| `/api/inquiries` | Validated & rate-limited Contact and Catering Partner onboarding inquiry persistence |
| `/api/ai` | Grounded Gemini AI concierge with deterministic guest-count and BDT budget eligibility calculations |
