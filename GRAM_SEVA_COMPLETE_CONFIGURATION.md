# Gram Seva — Complete Project & Deployment Configuration

This document captures the verified architecture, dependencies, environment variables, integrations, database schema, security model, and Render deployment setup extracted directly from the **Gram Seva** codebase.

> **Security Notice:** No real API keys, SMTP passwords, tokens, or credentials are stored in this document. Replace placeholder values (such as `YOUR_GOOGLE_MAPS_API_KEY`) using Render Environment Variables or your local `.env` file.

---

## 1. Project Information

| Property | Value |
| --- | --- |
| **Project Name** | Gram Seva — Village Issues Reporting & Management System |
| **Package Name (`package.json`)** | `react-example` (`private: true`, `type: "module"`) |
| **Architecture** | Single-service full-stack monorepo: Express 4 HTTP/WebSocket backend (`server.ts`, `server/*`) serving a React 19 + Vite 8 SPA (`src/*`, compiled to `dist/`) |
| **Frontend Framework** | React `19.0.1` + React Router DOM `7.18.7` + Vite `8.3.0` + Tailwind CSS v4 (`@tailwindcss/vite`) + `vite-plugin-pwa` `2.0.0` |
| **Backend Framework** | Express `4.21.2` + `ws` `8.23.1` + `multer` `2.5.0` + `nodemailer` `10.6.2` |
| **Programming Languages** | TypeScript (`^7.0.2`), HTML5, CSS (Tailwind CSS v4) |
| **Package Manager** | Bun (`v1.4.5`, lockfile `bun.lock` `lockfileVersion: 2`) |
| **Node.js Runtime Requirement** | Node.js `>=22.13.0` (`.node-version`: `22`; required for built-in `node:sqlite`) |
| **Android Wrapper (Optional)** | Native Kotlin/WebView wrapper project under `android/` (`in.gov.gramseva.app`, `versionName "1.0.0"`) |
| **Legacy / Unused Directories** | `backend/` contains an unused Java Spring Boot skeleton (`pom.xml`); `gramseva/` is an empty directory. Neither is used by the active Node/Vite/Bun build or runtime. |

### Project Directory Structure

```text
/
├── server.ts                  # Main Express + HTTP/WebSocket entry point (dev Vite middleware + prod dist/ static server)
├── server/
│   ├── auth.ts                # scrypt password hashing, HMAC-SHA256 tokens (Admin, Citizen, Verification Session), OTP hashing
│   ├── db.ts                  # node:sqlite database connection, schema migrations, indexes, seed/backfill helpers
│   ├── notificationService.ts # Email (Brevo/SMTP/Resend/SendGrid), SMS (MSG91/Twilio/Fast2SMS), WhatsApp (Meta Cloud/Twilio), AES-256-GCM DB settings encryption
│   ├── routes.ts              # REST API router (/api/*) for auth, OTP, geocoding, complaints, verification, live tracking, admin
│   ├── verificationEngine.ts  # Fake/duplicate complaint risk scoring engine (text similarity, SHA-256 photo hash, GPS consistency)
│   └── wsHub.ts               # Real-time WebSocket hub (/ws/admin, /ws/citizen)
├── src/
│   ├── main.tsx               # React root + PWA service worker registration (virtual:pwa-register) + Google Maps error listeners
│   ├── App.tsx                # ThemeProvider, LanguageProvider, AuthProvider, Google Maps APIProvider + BrowserRouter routes
│   ├── index.css              # Tailwind CSS v4 entry (@import "tailwindcss")
│   ├── components/            # Navbar, Footer, GoogleMapsControls, ComplaintLocationPicker, Admin* panels, InstallPWAButton, OfflineIndicator
│   ├── context/               # AuthContext.tsx, LanguageContext.tsx, ThemeContext.tsx
│   ├── hooks/                 # Custom React hooks
│   ├── i18n/                  # i18next configuration + en, kn, hi, te, ta, ml locale JSON files
│   ├── layouts/               # MainLayout.tsx
│   ├── pages/                 # HomePage.tsx, FileComplaintPage.tsx, TrackComplaintPage.tsx, AdminDashboardPage.tsx
│   ├── services/api.ts        # Frontend API client + Google Maps URL helpers
│   └── types/complaint.ts     # Shared TypeScript interfaces and enums
├── public/                    # PWA icons (icon.svg, apple-touch-icon.png, pwa-192x192.png, pwa-512x512.png, pwa-maskable-512x512.png)
├── data/                      # SQLite database directory (default DATA_DIR -> data/gram_seva.db)
├── uploads/                   # Uploaded complaint image attachments (default UPLOADS_DIR -> uploads/)
├── downloads/                 # Optional hosted official Android APK directory (downloads/gram-seva.apk)
├── android/                   # Android WebView wrapper source (in.gov.gramseva.app)
├── scripts/                   # build-android-apk.sh helper script
├── .github/workflows/         # CI workflow for optional Android APK builds
├── package.json               # Dependencies, Node engine, and bun/node scripts
├── bun.lock                   # Bun lockfile (v2 format, synchronized with package.json)
├── render.yaml                # Render Blueprint service specification
├── vite.config.ts             # Vite + React + Tailwind + Workbox PWA (sw.js + manifest.json) config
├── tsconfig.json              # TypeScript configuration
├── .node-version              # Pins Node 22
└── .env.example               # Documented template of environment variables (no secrets)
```

---

## 2. Environment Variables

Every environment variable referenced in `server.ts`, `vite.config.ts`, `server/*`, and `src/*` is listed below.

| Variable Name | Purpose | Required / Optional | Where to Obtain | Where to Configure | Secret? | Scope |
| --- | --- | --- | --- | --- | --- | --- |
| `PORT` | HTTP port Express binds to (`0.0.0.0:PORT`, default `3000`) | Optional (auto-set by Render) | Injected automatically by Render | Render runtime (optional local `.env`) | No | Backend |
| `NODE_ENV` | `production` enables `dist/` static serving instead of Vite dev middleware | Required in prod | Set `production` | `render.yaml` / Render Env Vars | No | Backend |
| `NODE_VERSION` | Node.js major version (`22`) for `node:sqlite` support | Required on Render | Fixed value `22` | `render.yaml` / `.node-version` | No | Build/Runtime |
| `APP_URL` | Canonical public URL used in email links, Referer headers, and CORS allowlist (default `http://localhost:3000`) | Recommended in prod | Your Render Web Service URL (`https://your-app.onrender.com`) | Render Env Vars / `.env` | No | Backend |
| `CORS_ORIGINS` | Comma-separated extra cross-origin URLs allowed to call `/api/*` | Optional | Frontend domain(s) if hosted separately | Render Env Vars / `.env` | No | Backend |
| `DISABLE_HMR` | Set `true` in headless/preview dev environments to disable Vite HMR/file watch | Optional (Dev only) | `true` or unset | Local `.env` / preview runner | No | Dev Build |
| `JWT_SECRET` | HMAC-SHA256 signing secret for Admin, Citizen, and OTP Verification Session tokens (also fallback seed for encrypted DB settings) | **Required in prod** (auto-generated random secret on restart if omitted, which invalidates active sessions) | Generate 32+ byte random string (`openssl rand -hex 32`) or Render `generateValue: true` | `render.yaml` / Render Env Vars | **Yes** | Backend |
| `SETTINGS_ENCRYPTION_KEY` | Dedicated AES-256-GCM key seed for encrypting provider credentials saved via Admin Dashboard (`server_provider_settings`) | Recommended in prod | Generate random 32+ byte hex string or Render `generateValue: true` | `render.yaml` / Render Env Vars | **Yes** | Backend |
| `ADMIN_EMAIL` | Optional fallback Admin login email hint/restriction when no DB admin account exists | Optional | Your designated panchayat admin email | Render Env Vars / `.env` | No | Backend |
| `ADMIN_PASSCODE` | Optional env-based Admin login passcode (disables first-run UI admin setup if set and no DB admin exists) | Optional | Choose strong passcode (8+ chars) | Render Env Vars / `.env` | **Yes** | Backend |
| `ADMIN_CONTACT_EMAIL` | Support email shown in notification email templates (default `support@gramseva.gov.in`) | Optional | Official helpdesk email | Render Env Vars / `.env` | No | Backend |
| `ADMIN_CONTACT_PHONE` | Support phone shown in notification templates (default `+91-1800-000-0000`) | Optional | Official helpdesk phone | Render Env Vars / `.env` | No | Backend |
| `VITE_GOOGLE_MAPS_API_KEY` | Public browser key for Google Maps JS API & Places API (`APIProvider` and `/api/maps/config` fallback) | **Required for Maps UI** | Google Cloud Console -> APIs & Services -> Credentials | Render Env Vars (available at `bun run build` AND runtime) / `.env` | Public (domain-restricted) | Frontend + Backend fallback |
| `GOOGLE_MAPS_API_KEY` | Server-side fallback key for Geocoding API v4 reverse & address search | Recommended if `VITE_GOOGLE_MAPS_API_KEY` is HTTP-referrer-restricted | Google Cloud Console -> Credentials (IP/unrestricted server key) | Render Env Vars / `.env` | **Yes** | Backend |
| `GOOGLE_GEOCODING_API_KEY` | Dedicated highest-priority server-side key for `/api/geocode/reverse` & `/api/geocode/search` | Optional (Recommended) | Google Cloud Console -> Credentials | Render Env Vars / `.env` | **Yes** | Backend |
| `EMAIL_PROVIDER` | Selects active email driver (`BREVO`, `BREVO_API`, `SMTP`, `RESEND`, or `SENDGRID`) | Required for real emails | Choose provider | Render Env Vars or Admin OTP UI | No | Backend |
| `BREVO_SMTP_USER` | Brevo SMTP relay login username | Required if using Brevo SMTP | Brevo Dashboard -> SMTP & API -> SMTP | Render Env Vars or Admin OTP UI | No | Backend |
| `BREVO_SMTP_KEY` | Brevo SMTP relay password/key | Required if using Brevo SMTP | Brevo Dashboard -> SMTP & API -> SMTP | Render Env Vars or Admin OTP UI | **Yes** | Backend |
| `BREVO_FROM_EMAIL` | Verified sender email for Brevo/SMTP notifications | Required if using Brevo | Brevo Dashboard -> Senders & Domains | Render Env Vars or Admin OTP UI | No | Backend |
| `BREVO_FROM_NAME` | Sender display name (default `Gram Seva`) | Optional | Desired display name | Render Env Vars or Admin OTP UI | No | Backend |
| `BREVO_API_KEY` | Brevo REST API v3 key (used when `EMAIL_PROVIDER=BREVO_API` or SMTP fallback) | Optional | Brevo Dashboard -> SMTP & API -> API Keys | Render Env Vars or Admin OTP UI | **Yes** | Backend |
| `SMTP_HOST` | Generic SMTP host (auto-defaults to `smtp-relay.brevo.com` when Brevo is active) | Required for generic `SMTP` | Your SMTP provider | Render Env Vars or Admin OTP UI | No | Backend |
| `SMTP_PORT` | SMTP port (default `587`; `465` uses implicit TLS, `587` uses STARTTLS) | Optional (default `587`) | Your SMTP provider | Render Env Vars or Admin OTP UI | No | Backend |
| `SMTP_USER` / `EMAIL_USER` / `BREVO_SMTP_LOGIN` | Generic SMTP username aliases | Required for generic `SMTP` | Your SMTP provider | Render Env Vars / `.env` | No | Backend |
| `SMTP_PASS` / `EMAIL_PASSWORD` / `SMTP_PASSWORD` | Generic SMTP password aliases | Required for generic `SMTP` | Your SMTP provider | Render Env Vars / `.env` | **Yes** | Backend |
| `SMTP_FROM` / `EMAIL_FROM` | Generic sender email aliases | Optional | Verified sender address | Render Env Vars / `.env` | No | Backend |
| `SMTP_FROM_NAME` / `EMAIL_FROM_NAME` | Generic sender display name aliases (default `Gram Seva`) | Optional | Desired display name | Render Env Vars / `.env` | No | Backend |
| `EMAIL_HOST` / `EMAIL_PORT` | Secondary/legacy SMTP host & port aliases | Optional | Your SMTP provider | Render Env Vars / `.env` | No | Backend |
| `RESEND_API_KEY` | Resend email API key (when `EMAIL_PROVIDER=RESEND`) | Optional | Resend Dashboard -> API Keys | Render Env Vars or Admin OTP UI | **Yes** | Backend |
| `SENDGRID_API_KEY` | SendGrid API key (when `EMAIL_PROVIDER=SENDGRID`) | Optional | SendGrid Dashboard -> API Keys | Render Env Vars or Admin OTP UI | **Yes** | Backend |
| `SMS_PROVIDER` | Selects SMS gateway (`MSG91`, `TWILIO`, or `FAST2SMS`) | Optional (for SMS OTP/alerts) | Choose provider | Render Env Vars / `.env` | No | Backend |
| `MSG91_AUTH_KEY` | MSG91 Flow API auth key | Required if `SMS_PROVIDER=MSG91` | MSG91 Dashboard -> API Keys | Render Env Vars / `.env` | **Yes** | Backend |
| `MSG91_TEMPLATE_ID` | Approved MSG91 DLT/Flow template ID | Required if `SMS_PROVIDER=MSG91` | MSG91 Dashboard -> Templates | Render Env Vars / `.env` | No | Backend |
| `MSG91_SENDER_ID` | 6-character MSG91 DLT sender ID | Optional / carrier-required | MSG91 Dashboard -> Sender ID | Render Env Vars / `.env` | No | Backend |
| `TWILIO_ACCOUNT_SID` | Twilio Account SID (`AC...`) | Required if `SMS_PROVIDER=TWILIO` or `WHATSAPP_PROVIDER=TWILIO` | Twilio Console | Render Env Vars / `.env` | No | Backend |
| `TWILIO_AUTH_TOKEN` | Twilio Auth Token | Required if using Twilio | Twilio Console | Render Env Vars / `.env` | **Yes** | Backend |
| `TWILIO_FROM_NUMBER` | Twilio SMS sender phone number (E.164) | Required if `SMS_PROVIDER=TWILIO` | Twilio Console -> Phone Numbers | Render Env Vars / `.env` | No | Backend |
| `FAST2SMS_API_KEY` | Fast2SMS Quick SMS API key | Required if `SMS_PROVIDER=FAST2SMS` | Fast2SMS Dashboard | Render Env Vars / `.env` | **Yes** | Backend |
| `SMS_API_KEY` / `SMS_SENDER_ID` | Generic SMS API key / sender ID aliases for MSG91/Fast2SMS | Optional | SMS Gateway Dashboard | Render Env Vars / `.env` | `SMS_API_KEY` is **Yes** | Backend |
| `WHATSAPP_PROVIDER` | Selects WhatsApp driver (`META_CLOUD` default, or `TWILIO`) | Optional | Choose provider | Render Env Vars or Admin OTP UI | No | Backend |
| `WHATSAPP_ACCESS_TOKEN` | Meta Graph API permanent/system-user access token | Required if using Meta WhatsApp | Meta for Developers -> WhatsApp -> API Setup | Render Env Vars or Admin OTP UI | **Yes** | Backend |
| `WHATSAPP_PHONE_NUMBER_ID` | Meta WhatsApp Business Phone Number ID (digits) | Required if using Meta WhatsApp | Meta for Developers -> WhatsApp -> API Setup | Render Env Vars or Admin OTP UI | No | Backend |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | Meta WhatsApp Business Account ID (WABA ID) | Optional | Meta Business Suite / App Dashboard | Render Env Vars or Admin OTP UI | No | Backend |
| `WHATSAPP_VERIFY_TOKEN` | Webhook verification token for `GET /api/webhooks/whatsapp` | Required for webhook setup | User-defined random secret matching Meta Webhook config | Render Env Vars or Admin OTP UI | **Yes** | Backend |
| `WHATSAPP_API_VERSION` | Meta Graph API version (default `v21.0`) | Optional | Meta Graph API docs | Render Env Vars or Admin OTP UI | No | Backend |
| `WHATSAPP_OTP_TEMPLATE_NAME` | Approved Meta template name for OTP codes | Optional (recommended for out-of-window OTPs) | Meta WhatsApp Manager -> Templates | Render Env Vars or Admin OTP UI | No | Backend |
| `WHATSAPP_CONFIRMATION_TEMPLATE_NAME` | Approved Meta template name for complaint status updates | Optional | Meta WhatsApp Manager -> Templates | Render Env Vars or Admin OTP UI | No | Backend |
| `WHATSAPP_TEMPLATE_LANG` | Meta template language code (default `en`) | Optional | Meta WhatsApp Manager | Render Env Vars or Admin OTP UI | No | Backend |
| `TWILIO_WHATSAPP_NUMBER` | Twilio WhatsApp sender number (`whatsapp:+...`) | Required if `WHATSAPP_PROVIDER=TWILIO` | Twilio Console -> Messaging -> WhatsApp | Render Env Vars / `.env` | No | Backend |
| `DATA_DIR` | Writable directory for `gram_seva.db` (defaults to `./data`) | Optional (recommended if using Render Persistent Disk) | Render Disk mount path (e.g. `/var/data/gram-seva/data`) | Render Env Vars / `.env` | No | Backend |
| `UPLOADS_DIR` | Writable directory for uploaded complaint images (defaults to `./uploads`) | Optional (recommended if using Render Persistent Disk) | Render Disk mount path (e.g. `/var/data/gram-seva/uploads`) | Render Env Vars / `.env` | No | Backend |
| `DOWNLOADS_DIR` | Directory where `gram-seva.apk` is hosted (defaults to `./downloads`) | Optional | Local or Render Disk path | Render Env Vars / `.env` | No | Backend |
| `ANDROID_APK_URL` | External HTTPS URL for the official Android APK (redirects `/downloads/gram-seva.apk`) | Optional | GitHub Releases / CDN HTTPS URL | Render Env Vars / `.env` | No | Backend |
| `GEMINI_API_KEY` | Present in `.env.example` / `metadata.json` capability (`@google/genai` installed); not currently invoked by active runtime routes | Optional / Unused | Google AI Studio | `.env` / Render Env Vars | **Yes** | Backend |
| `DATABASE_URL` | Listed in `.env.example` as optional placeholder; **unused** by SQLite backend | Unused | N/A | N/A | N/A | Backend |

---

## 3. Google Maps Configuration

### Frontend Map & Places Integration
- **Library:** `@vis.gl/react-google-maps` (`^1.10.2`), wrapped in `<APIProvider>` inside `src/App.tsx`.
- **Loaded Libraries:** `libraries={['marker', 'places']}`, `region="IN"`, dynamic `language` from `LanguageContext`.
- **Primary Environment Variable:** `VITE_GOOGLE_MAPS_API_KEY`
  - Evaluated at Vite build time (`import.meta.env.VITE_GOOGLE_MAPS_API_KEY` in `src/services/api.ts`).
  - Also served at runtime as a fallback from `GET /api/maps/config` if omitted during build but present in server environment variables.
  - Placeholder/invalid tokens (`YOUR_*`, `MY_*`, `<15` chars) are stripped automatically by `normalizePublicGoogleMapsKey`.
- **Maps Features Implemented:**
  - Interactive `AdvancedMarker` + `Pin` map picker (`ComplaintLocationPicker.tsx`) with click-to-pin, draggable pin, roadmap/satellite/hybrid layer selector, zoom/recenter controls, and accuracy circle overlay.
  - Places Autocomplete suggestions (`useMapsLibrary('places')` in `src/components/GoogleMapsControls.tsx`), with automatic fallback to backend address search (`GET /api/geocode/search`) if Places quota/permissions fail.
  - Error detection (`src/main.tsx` + `src/App.tsx`): traps `gm_authFailure`, `RefererNotAllowedMapError`, `InvalidKeyMapError`, `ApiNotActivatedMapError`, `BillingNotEnabledMapError`, `OverQuotaMapError`, and `RESOURCE_EXHAUSTED` to show actionable banners and allow retrying.

### Geolocation & Current-Location Configuration
- **Browser Geolocation API:** `navigator.geolocation.getCurrentPosition` and `navigator.geolocation.watchPosition` configured with:
  - `enableHighAccuracy: true`
  - `maximumAge: 0`
  - `timeout: 30000`
- **Permission Header:** `server.ts` sets `Permissions-Policy: geolocation=(self)` on all responses so HTTPS browsers permit geolocation inside the app.
- **Address Auto-fill & Server Geocoding:**
  - Backend calls Google Geocoding API v4 (`https://geocode.googleapis.com/v4/geocode/location` and `/v4/geocode/address/{query}`) via `GET /api/geocode/reverse` and `GET /api/geocode/search`.
  - Key lookup priority on the backend (`getServerGoogleMapsKeyCandidates()`): `GOOGLE_GEOCODING_API_KEY` -> `GOOGLE_MAPS_API_KEY` -> `VITE_GOOGLE_MAPS_API_KEY` (with a 10-minute in-memory cache and graceful coordinate fallback if no server geocoding key is valid).

### Required Google Cloud APIs & Key Restrictions
Enable these APIs on a billing-enabled Google Cloud project:
1. **Maps JavaScript API** (required for frontend interactive map & `AdvancedMarker`).
2. **Places API (New)** (required for frontend autocomplete search in `PlaceSearchBox`).
3. **Geocoding API** (required for `/api/geocode/reverse` and `/api/geocode/search`).

**Recommended Domain Restrictions:**
- On `VITE_GOOGLE_MAPS_API_KEY`: set **HTTP referrers (websites)** to:
  - `http://localhost:3000/*`
  - `https://YOUR_RENDER_SERVICE.onrender.com/*`
  - Any AI Studio preview / custom domain URLs you use.
- If `VITE_GOOGLE_MAPS_API_KEY` has strict HTTP referrer restrictions, configure an unrestricted or server-IP-restricted key in `GOOGLE_GEOCODING_API_KEY` (or `GOOGLE_MAPS_API_KEY`) for backend geocoding calls.

---

## 4. Email Configuration

Email OTP verification (`POST /api/auth/email/send-otp`, `POST /api/auth/email/verify-otp`) and complaint lifecycle emails (submission confirmation, status updates, review notices) are implemented in `server/notificationService.ts` using `nodemailer` (`^10.6.2`) or HTTPS provider APIs.

### Supported Email Drivers
1. **Brevo SMTP Relay (Default / Primary):**
   - **Host (`SMTP_HOST`):** `smtp-relay.brevo.com` (auto-selected when `BREVO_SMTP_USER` + `BREVO_SMTP_KEY` are configured)
   - **Port (`SMTP_PORT`):** `587` (`STARTTLS`, `secure: false` when port != `465`)
   - **Auth:** `BREVO_SMTP_USER` + `BREVO_SMTP_KEY`
   - **Sender:** `BREVO_FROM_EMAIL` (or `SMTP_FROM` / `BREVO_SMTP_USER`) and `BREVO_FROM_NAME` (default `Gram Seva`)
   - **API Fallback:** If `BREVO_API_KEY` is also present (or `EMAIL_PROVIDER=BREVO_API`), Brevo REST API `https://api.brevo.com/v3/smtp/email` is used.
2. **Generic SMTP (`EMAIL_PROVIDER=SMTP`):**
   - Uses `SMTP_HOST` (or `EMAIL_HOST`), `SMTP_PORT` (or `EMAIL_PORT`, default `587`), `SMTP_USER` (or `EMAIL_USER`), `SMTP_PASS` (or `EMAIL_PASSWORD` / `SMTP_PASSWORD`), `SMTP_FROM` (or `EMAIL_FROM`), and `SMTP_FROM_NAME` (or `EMAIL_FROM_NAME`).
3. **Resend (`EMAIL_PROVIDER=RESEND`):** `RESEND_API_KEY` via `https://api.resend.com/emails`.
4. **SendGrid (`EMAIL_PROVIDER=SENDGRID`):** `SENDGRID_API_KEY` via `https://api.sendgrid.com/v3/mail/send`.

### Email OTP & Notification Behavior
- **OTP Validity:** 6-digit numeric OTP, valid for **5 minutes**, HMAC-SHA256 bound to channel (`EMAIL`), verification session ID, and normalized email.
- **Rate Limits:** 60-second resend cooldown per email/session; max 5 Email OTP requests per 15 minutes; max 5 incorrect verification attempts.
- **Startup & Admin Config:** On server boot, `verifyAllOtpProvidersOnStartup()` runs `nodemailer.transporter.verify()` (if SMTP is configured). Admins can also configure/save encrypted credentials (stored in `server_provider_settings` via AES-256-GCM) and trigger test emails from `/admin` -> Notification Settings (`POST /api/admin/otp-config/test-email`).
- **Missing Credentials State:** If no email provider is configured, `GET /api/auth/verification-providers` returns `emailConfigured: false`, and startup logs `NOT_CONFIGURED`.

---

## 5. Mobile Notifications

Mobile notifications in the existing codebase consist of two distinct subsystems implemented in `server/notificationService.ts` and `server/routes.ts`:

### A. SMS Notifications & Citizen SMS OTP (`dispatchSmsViaProvider`)
Used by `/api/citizen/otp/request` (citizen portal login / OTP verification) and complaint SMS lifecycle alerts:
- **`MSG91` (`SMS_PROVIDER=MSG91`):** Uses `https://control.msg91.com/api/v5/flow/` with `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID`, and optional `MSG91_SENDER_ID`.
- **`TWILIO` (`SMS_PROVIDER=TWILIO`):** Uses Twilio REST API (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`).
- **`FAST2SMS` (`SMS_PROVIDER=FAST2SMS`):** Uses `https://www.fast2sms.com/dev/bulkV2` (`FAST2SMS_API_KEY` or `SMS_API_KEY`) for 10-digit Indian numbers.

### B. WhatsApp OTP & Complaint Alerts (`dispatchWhatsAppViaProvider`)
Present in the existing codebase (`POST /api/auth/whatsapp/send-otp`, `POST /api/auth/whatsapp/verify-otp`, `GET/POST /api/webhooks/whatsapp`, and Admin OTP Config Panel):
- **`META_CLOUD` (default when `WHATSAPP_PROVIDER` is unset or `META_CLOUD`):** Meta Graph API (`https://graph.facebook.com/{WHATSAPP_API_VERSION}/...`) requiring `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` (plus optional `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_OTP_TEMPLATE_NAME`, `WHATSAPP_CONFIRMATION_TEMPLATE_NAME`, `WHATSAPP_TEMPLATE_LANG`).
- **`TWILIO` (`WHATSAPP_PROVIDER=TWILIO`):** Twilio WhatsApp Messaging API requiring `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_NUMBER` (or `TWILIO_FROM_NUMBER`).

### Configured vs. External Credentials Required
- **Configured by default in code/UI:** All routing, rate limiting, template builders, in-app notifications (`notifications` table + WebSocket push), notification retry logic, and Admin Notification test/log panels are built in and active.
- **Requires external credentials to send real messages:** Neither SMS nor WhatsApp (nor Email) can send external messages until valid provider API keys/tokens are supplied via Render Environment Variables (or saved in the Admin Dashboard). Without external credentials, providers safely report `NOT_CONFIGURED` / `PENDING_CONFIG` while preserving in-app notifications and allowing complaint submission with standard review flagging.

---

## 6. Database Configuration

| Property | Configuration |
| --- | --- |
| **Database Type** | Embedded SQLite (RDBMS) |
| **Database Engine / Driver** | Node.js built-in `node:sqlite` (`DatabaseSync`) — requires Node.js `>=22.13.0` |
| **Database File Location** | `${DATA_DIR}/gram_seva.db` (`DATA_DIR` defaults to `./data`, auto-created with `0o755` permissions and R/W check via `resolveWritableDir`) |
| **Connection Pragmas** | `PRAGMA journal_mode = WAL;` and `PRAGMA foreign_keys = ON;` |
| **External `DATABASE_URL`** | **Not used** by the active backend (`server/db.ts` reads `DATA_DIR` only). |

### Database Tables (`server/db.ts`)
1. `users` — Citizen and Admin accounts (`user_id`, `citizen_code`, `full_name`, `email` UNIQUE, `mobile_number`, `password`, `role`, verification flags, `suspicious_flag`, `created_at`).
2. `complaints` — Core civic complaints (`complaint_id` PK e.g. `GS-2026-0001`, `title`, `description`, `category`, `priority`, `location`, `village_name`, `street`, `ward_number`, `panchayat`, `taluk`, coordinates, `location_source`, `tracking_*`, `image_path`, `image_hash`, `merged_into_id`, `user_id` FK, `assigned_department`, `assigned_officer`, `status`, timestamps).
3. `complaint_history` — Audit trail of status transitions and admin remarks (`history_id`, `complaint_id` FK, `previous_status`, `new_status`, `admin_remarks`, `updated_by`, `updated_at`).
4. `citizen_otps` — Email, WhatsApp, and SMS OTP records (`otp_id`, `mobile_number`, `email`, `channel`, `session_id`, `otp_hash`, `purpose`, `attempts`, `delivery_status`, `provider`, `expires_at`, `verified_at`, `consumed_at`, `invalidated_at`).
5. `complaint_auth_sessions` — Short-lived verification sessions (`session_id` PK, `user_id`, `complaint_id`, email/mobile verification timestamps, `consumed_at`, `expires_at`).
6. `complaint_verifications` — Risk & duplicate review records (`verification_id`, `complaint_id` UNIQUE FK, `citizen_code`, `mobile_verification_status`, `gps_verification_status`, `duplicate_detection_status`, `risk_score`, `risk_level`, `verification_reasons_json`, `admin_review_status`, `citizen_appeal_note`, review metadata).
7. `duplicate_links` — Links between duplicate complaints (`source_complaint_id`, `target_complaint_id`, `similarity_score`, `match_reasons_json`, `link_type`).
8. `notifications` — Multi-channel delivery log & in-app inbox (`notification_id`, `user_id`, `citizen_code`, `complaint_id`, `recipient_role`, `notification_type`, `channel`, `recipient`, `subject`, `message`, `html_body`, `delivery_status`, `provider`, `provider_response`, `retry_count`, `dedupe_key` UNIQUE, `read_status`).
9. `complaint_gps_tracking` — Submitted vs. updated complaint GPS metadata (`tracking_id`, `citizen_id`, `complaint_id` UNIQUE FK, coordinates, accuracy, administrative division fields, `tracking_enabled`, `location_verified`).
10. `citizen_locations` — Live tracking consent & latest position state (`location_id`, `citizen_id`, `complaint_id` UNIQUE FK, coordinates, address, `tracking_status`, `consent_status`, `expires_at`).
11. `location_history_logs` — Time-series GPS breadcrumb logs for live tracking (`log_id`, `complaint_id` FK, `citizen_id`, `latitude`, `longitude`, `accuracy`, `tracking_status`, `recorded_at`).
12. `gps_permission_events` — Anonymous telemetry of browser geolocation permission grants/denials (`event_id`, `status`, `context`, `created_at`).
13. `server_instance_meta` — Server-generated fallback encryption seed (`settings_encryption_seed`).
14. `server_provider_settings` — AES-256-GCM encrypted email/WhatsApp settings saved from Admin UI (`setting_key` PK, `encrypted_value`, `is_secret`, `masked_hint`, `updated_by`, `updated_at`).

### Persistence & Backup Requirements on Render
- Render's **Free** tier filesystem is **ephemeral** (restarts/redeploys reset `./data/gram_seva.db` and `./uploads/`).
- For persistent production data on Render, upgrade to a plan supporting **Render Persistent Disks**, mount a disk (e.g., `/var/data/gram-seva`), and set:
  - `DATA_DIR=/var/data/gram-seva/data`
  - `UPLOADS_DIR=/var/data/gram-seva/uploads`
  - `DOWNLOADS_DIR=/var/data/gram-seva/downloads`
- Back up `gram_seva.db` (and its `-wal`/`-shm` files, or via SQLite `.backup`) alongside `UPLOADS_DIR` regularly.

---

## 7. Authentication and Security

- **Password Hashing (`server/auth.ts`):** `crypto.scryptSync` with random 16-byte salt (`64`-byte derived key) verified using `crypto.timingSafeEqual`.
- **Token Signing (`server/auth.ts`):** Custom HMAC-SHA256 base64url tokens signed with `JWT_SECRET`:
  - **Admin Token:** 12-hour TTL (`role: 'ADMIN'`), enforced via `requireAdmin` middleware (`Authorization: Bearer <token>`).
  - **Citizen Token:** 24-hour TTL (`role: 'CITIZEN'`), parsed via `optionalCitizen` after OTP login (`/api/citizen/otp/verify` or dual verification).
  - **Verification Session Token:** 2-hour TTL (`role: 'VERIFICATION_SESSION'`) for pre-submission Email/WhatsApp OTP verification.
  - **Admin WebSocket Auth (`/ws/admin`):** Socket must authenticate with a valid Admin token within 8 seconds or is closed (`4001` / `4003`).
- **Admin Setup & Login:**
  - First-run admin creation (`POST /api/admin/setup`) is available when no DB admin exists and `ADMIN_PASSCODE` is unset; requires password length >= 8.
  - If `ADMIN_PASSCODE` (and optionally `ADMIN_EMAIL`) is set in env and no DB admin exists, `POST /api/admin/login` validates against those env secrets using constant-time comparison (`safeCompareStrings`).
- **Provider Secret Encryption:** Credentials saved via `/api/admin/otp-config` are encrypted with AES-256-GCM (`SETTINGS_ENCRYPTION_KEY` -> `JWT_SECRET` -> persisted `server_instance_meta` seed) and never returned in plaintext (masked hints only).
- **CORS & Headers (`server.ts`):**
  - Frontend and backend share one origin in production, so API requests require no wildcard CORS.
  - Same-origin requests plus explicit origins configured in `APP_URL` or `CORS_ORIGINS` receive strict `Access-Control-Allow-Origin` headers (`Vary: Origin`) and `OPTIONS` preflight support.
  - `Permissions-Policy: geolocation=(self)` is set on responses; `app.set('trust proxy', 1)` ensures Render proxy headers are respected.
- **Upload Safety (`server.ts`, `server/routes.ts`):**
  - Multer limits uploads to **5 MB** and restricts MIME types to `image/jpeg`, `image/jpg`, `image/png`, and `image/webp`.
  - `/uploads/:filename` strips slashes and verifies `resolved.startsWith(UPLOADS_DIR + path.sep)` to prevent path traversal.

---

## 8. Gram Seva Application Features

| Feature | Implementation Summary |
| --- | --- |
| **Complaint Submission** | `POST /api/complaints` (alias `/api/issues`) validates title/description/category/priority/location/GPS/photo, creates or links citizen record, runs verification scoring, generates complaint ID, and dispatches confirmation notifications. |
| **Complaint ID Generation** | Sequential year-scoped format `GS-YYYY-NNNN` (e.g., `GS-2026-0001`) generated in `generateComplaintId()` (`server/routes.ts`). |
| **Complaint Tracking** | Public & citizen tracking via `GET /api/complaints/track/:complaintId` (alias `/api/issues/:id`) and `/track` page, displaying timeline (`complaint_history`), assigned department/officer, and map links. |
| **Admin Dashboard** | Protected `/admin` route (`AdminDashboardPage.tsx`) with stats charts, complaint filtering/status updates, department/officer assignment, verification queue, live GPS map, real-time WebSocket alerts (`/ws/admin`), OTP/email configuration, and notification logs. |
| **GPS & Live Tracking** | Browser `getCurrentPosition` + `watchPosition` (`ComplaintLocationPicker.tsx`, `CitizenLiveTrackingCard.tsx`) with explicit consent state (`ACTIVE` / `PAUSED` / `STOPPED`), `PATCH /api/complaints/:complaintId/live-location`, `POST /api/location/update`, and `location_history_logs`. |
| **Google Maps** | Interactive Google Maps (`@vis.gl/react-google-maps`), `AdvancedMarker` pinning, Places search, reverse/address geocoding (`/api/geocode/reverse`, `/api/geocode/search`), and Google Maps view/directions links. |
| **Fake Complaint Detection** | `assessComplaintVerification()` (`server/verificationEngine.ts`) scores unverified mobile (+25), burst/multi-account submissions (+15), suspicious GPS shifts > 5 km / district mismatch / exact-point clustering (+25), duplicate text/geo/SHA-256 image match (+20), and spam/gibberish text (+15) into Low/Medium/High/Critical Risk levels for human review (never auto-rejects). |
| **Email Notifications** | HTML + plaintext emails for Email OTP and complaint lifecycle events via Brevo SMTP/API, generic SMTP, Resend, or SendGrid with transient retry. |
| **Mobile Notifications** | SMS OTP & alerts (MSG91 / Twilio / Fast2SMS) + WhatsApp OTP & alerts (Meta Cloud / Twilio) + in-app WebSocket notifications (`/ws/citizen`). |
| **Complaint Image Uploads** | Multipart image upload stored in `UPLOADS_DIR` (`issue_<timestamp>_<hex>.<ext>`), SHA-256 hashed for duplicate detection, served safely via `/uploads/:filename`. |
| **Dark / Light Theme** | `ThemeContext.tsx` (`light`, `dark`, `system` stored in `localStorage` key `gramseva-theme`), pre-hydration script in `index.html`, dynamic `<meta name="theme-color">`. |
| **Language Switching** | `i18next` + `react-i18next` + `LanguageContext.tsx` supporting 6 languages (`en`, `kn`, `hi`, `te`, `ta`, `ml`) persisted in `localStorage` key `gramseva-language`. |

---

## 9. Dependencies and Lockfile

### Key Package Metadata
- **Package Manager & Version Tested:** Bun `1.4.5`
- **Production Dependencies (`package.json`):** `@google/genai`, `@tailwindcss/vite`, `@types/multer`, `@types/nodemailer`, `@types/ws`, `@vis.gl/react-google-maps`, `@vitejs/plugin-react`, `dotenv`, `express`, `i18next`, `lucide-react`, `motion`, `multer`, `nodemailer`, `react`, `react-dom`, `react-i18next`, `react-router-dom`, `vite`, `ws`.
- **Development Dependencies (`package.json`):** `@types/express`, `@types/node`, `@types/react`, `@types/react-dom`, `autoprefixer`, `esbuild`, `tailwindcss`, `tsx`, `typescript`, `vite-plugin-pwa`.

### Root Cause & Resolution of Previous Bun Lockfile Error
- **Previous Error:** `error: lockfile had changes, but lockfile is frozen — dependencies in package.json changed since bun.lock was saved: @types/leaflet was removed`
- **Exact Cause:** The project migrated its maps from Leaflet to `@vis.gl/react-google-maps` and removed `@types/leaflet` from `package.json`, while an older `bun.lock` on GitHub still contained `@types/leaflet`. When Render ran `bun install --frozen-lockfile`, Bun detected the mismatch between `package.json` and `bun.lock` and aborted.
- **Verification in Codebase:** Codebase search confirms zero imports or references to `leaflet` or `@types/leaflet`.
- **Workspace Synchronization:** `bun.lock` (`161K`, `lockfileVersion: 2`) in this workspace was regenerated and validated with:
  - `bun install --lockfile-only` -> `Done! Checked 624 packages (no changes)`
  - `bun install --frozen-lockfile --dry-run` -> exit code `0`
  - `bun install --frozen-lockfile` -> `Checked 494 installs across 624 packages (no changes)`

### Standard Lockfile Commands
```bash
bun --version
bun install --lockfile-only
bun install --frozen-lockfile --dry-run
bun install --frozen-lockfile
```

---

## 10. Render Deployment Configuration

Defined in `/render.yaml` and `/.node-version`:

| Setting | Value |
| --- | --- |
| **GitHub Repository** | `https://github.com/sanjaym179/GRAM-SEVA` (connected externally; this sandbox has no local `.git` repo) |
| **Deployment Branch** | `main` (standard connected branch) |
| **Render Service Type** | Single `web` service (`name: gram-seva`) serving both API (`/api/*`, `/ws/*`) and built SPA (`dist/`) |
| **Runtime** | `node` (`NODE_VERSION: "22"`, `.node-version`: `22`) |
| **Root Directory** | `.` (project root) |
| **Build Command** | `bun install --frozen-lockfile && bun run build` |
| **Start Command** | `bun run start` (executes `node server.ts`) |
| **Health Check Path** | `/api/health` (returns HTTP `200` when `DATA_DIR` and `UPLOADS_DIR` are writable, `503` if degraded) |
| **Port Configuration** | `PORT` injected by Render; `server.ts` binds to `0.0.0.0:${PORT}` |
| **Auto-Deploy** | Enabled automatically by Render when commits are pushed to your connected GitHub branch (`main`) |
| **Production URL** | Assigned by Render after service creation (e.g., `https://<service-name>.onrender.com`) |

### `render.yaml` Blueprint Environment Keys
- `NODE_ENV=production`
- `NODE_VERSION="22"`
- `JWT_SECRET` (`generateValue: true`)
- `SETTINGS_ENCRYPTION_KEY` (`generateValue: true`)
- `VITE_GOOGLE_MAPS_API_KEY` (`sync: false`)
- `GOOGLE_MAPS_API_KEY` (`sync: false`)
- `ADMIN_EMAIL` (`sync: false`)
- `ADMIN_PASSCODE` (`sync: false`)

---

## 11. Local Development Setup

1. **Prerequisites:** Node.js `>=22.13.0` and Bun `1.4.5+`.
2. **Install dependencies (using synchronized lockfile):**
   ```bash
   bun install --frozen-lockfile
   ```
3. **Create local `.env` from `.env.example`:**
   ```bash
   cp .env.example .env
   ```
   Populate at minimum `VITE_GOOGLE_MAPS_API_KEY` (and optionally `JWT_SECRET`, Brevo/SMTP credentials, and `ADMIN_EMAIL` / `ADMIN_PASSCODE`).
4. **Run the combined frontend + backend development server:**
   ```bash
   bun run dev
   ```
   This starts `tsx server.ts` on `http://localhost:3000` with Express API routes and Vite middleware serving the React frontend.
5. **Run production build and local production preview:**
   ```bash
   bun run lint
   bun run build
   NODE_ENV=production bun run start
   ```

---

## 12. Production Deployment Checklist

- [ ] **GitHub Synchronization:** Commit and push updated `package.json`, `bun.lock`, `render.yaml`, `.node-version`, `.env.example`, `vite.config.ts`, and `server.ts` to your GitHub deployment branch (`main`).
- [ ] **Dependency & Lockfile Validation:** Confirm `bun install --frozen-lockfile` passes locally and on Render with exit code `0`.
- [ ] **TypeScript & Production Build:** Confirm `bun run lint` (`tsc --noEmit`) and `bun run build` (`vite build`, generating `dist/index.html`, `dist/manifest.json`, and `dist/sw.js`) succeed cleanly.
- [ ] **Database & Storage:** Confirm `/api/health` returns `200` with `dataDirWritable: true` and `uploadsDirWritable: true`. If persistence across Render deploys is required, attach a Render Persistent Disk and set `DATA_DIR` and `UPLOADS_DIR`.
- [ ] **Google Maps Testing:** Verify `VITE_GOOGLE_MAPS_API_KEY` is set in Render **before** building, authorized for `https://<your-render-domain>/*`, with Maps JavaScript API, Places API, and Geocoding API enabled; test map pin drop, place search, and GPS current-location autofill.
- [ ] **Email & OTP Testing:** Configure Brevo/SMTP credentials in Render Env Vars (or `/admin` Notification Settings), restart/verify health, and test sending a verification OTP email and test email.
- [ ] **Mobile Notifications Testing (if enabled):** Supply SMS (`MSG91`/`TWILIO`/`FAST2SMS`) and/or WhatsApp (`META_CLOUD`/`TWILIO`) credentials if external mobile delivery is required.
- [ ] **Admin Login & Setup:** Open `/admin`, sign in with `ADMIN_EMAIL` / `ADMIN_PASSCODE` or complete first-run setup.
- [ ] **Citizen Workflow Testing:** Submit a test complaint with GPS + image, verify `GS-YYYY-NNNN` ID generation, track it on `/track`, and confirm real-time updates in `/admin`.

---

## 13. Troubleshooting

| Issue | Root Cause & Fix |
| --- | --- |
| **`error: lockfile had changes, but lockfile is frozen`** | `bun.lock` on GitHub does not match `package.json` (for example, stale `@types/leaflet`). Run `bun install --lockfile-only`, validate with `bun install --frozen-lockfile`, and push the updated `bun.lock` to GitHub. |
| **`node:sqlite` module not found on Render** | Render defaulted to Node < 22. Ensure `.node-version` (`22`) and `NODE_VERSION="22"` are committed and set in Render, matching `engines.node >=22.13.0`. |
| **Google Maps shows "API Key Missing" or `RefererNotAllowedMapError`** | `VITE_GOOGLE_MAPS_API_KEY` was missing during `bun run build` or your Render domain (`https://your-app.onrender.com/*`) is not added to HTTP referrer restrictions in Google Cloud Console. Add the key/domain and trigger a Render rebuild (**Clear build cache & deploy** if needed). |
| **Address search / reverse geocoding falls back to raw coordinates** | `VITE_GOOGLE_MAPS_API_KEY` is HTTP-referrer-restricted and rejected by server-side Geocoding API v4 calls. Add a server-side key to `GOOGLE_GEOCODING_API_KEY` (with Geocoding API enabled). |
| **SMTP / Email OTP `CONNECTION_FAILED` or `PENDING_CONFIG`** | Missing or invalid `BREVO_SMTP_USER`, `BREVO_SMTP_KEY`, `BREVO_FROM_EMAIL`, or generic `SMTP_*` env vars, or outbound SMTP port blocked. Set valid Brevo/SMTP or API-based (`BREVO_API_KEY` / `RESEND_API_KEY` / `SENDGRID_API_KEY`) credentials in Render Env Vars or `/admin`. |
| **Complaints or uploads disappear after Render redeploy** | Render Free tier uses an ephemeral filesystem. Upgrade to a plan with a Render Persistent Disk and set `DATA_DIR` and `UPLOADS_DIR` to paths inside the mounted disk. |
| **CORS errors from an external origin** | Add the exact frontend origin (with `https://`) to `APP_URL` or comma-separated `CORS_ORIGINS` in Render Env Vars. Same-origin deployments on Render do not require extra CORS configuration. |
| **Port binding failure on Render** | `server.ts` must listen on `Number(process.env.PORT) || 3000` bound to `0.0.0.0` (already configured in `server.ts`). Never hardcode a fixed port ignoring `process.env.PORT`. |
| **Service worker serves stale HTML or 404 on `/sw.js`** | `vite.config.ts` generates `dist/sw.js`, and `server.ts` explicitly serves both `/sw.js` and `/service-worker.js` with `Content-Type: application/javascript` and `Cache-Control: no-cache` before the SPA fallback route. |

---

## Configurations Requiring Manual Setup in Render

Before or right after deploying to Render (`Dashboard -> Your Web Service -> Environment`), configure these values manually:

1. **Required for core deployment & sessions:**
   - `JWT_SECRET` (auto-generated if using `render.yaml`, or set a strong 32+ char secret manually)
   - `SETTINGS_ENCRYPTION_KEY` (recommended if saving provider keys via `/admin` UI)
   - `APP_URL` -> your live Render URL (`https://<your-service>.onrender.com`)
2. **Required for Google Maps & GPS Address Autofill:**
   - `VITE_GOOGLE_MAPS_API_KEY` (must be set before `bun run build` runs, with Maps JavaScript API + Places API enabled and your Render URL allowed in referrer restrictions)
   - `GOOGLE_GEOCODING_API_KEY` or `GOOGLE_MAPS_API_KEY` (recommended if `VITE_GOOGLE_MAPS_API_KEY` uses HTTP referrer restrictions)
3. **Optional (recommended for locked-down first Admin login):**
   - `ADMIN_EMAIL`
   - `ADMIN_PASSCODE`
4. **Required for real Email OTP & Complaint Notification Emails:**
   - Either Brevo SMTP (`EMAIL_PROVIDER=BREVO`, `BREVO_SMTP_USER`, `BREVO_SMTP_KEY`, `BREVO_FROM_EMAIL`, `BREVO_FROM_NAME`, `SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=587`) or `BREVO_API_KEY` / `RESEND_API_KEY` / `SENDGRID_API_KEY` / generic `SMTP_*`.
5. **Optional (only if enabling live SMS or WhatsApp alerts):**
   - SMS: `SMS_PROVIDER` (`MSG91` | `TWILIO` | `FAST2SMS`) + corresponding gateway keys/template IDs.
   - WhatsApp: `WHATSAPP_PROVIDER` (`META_CLOUD` | `TWILIO`) + Meta Cloud or Twilio WhatsApp tokens and template names.
6. **Optional (only if hosting APK externally or attaching Render Persistent Disk):**
   - `ANDROID_APK_URL` (HTTPS URL to signed release APK)
   - `DATA_DIR`, `UPLOADS_DIR`, `DOWNLOADS_DIR` (mounted Render Persistent Disk paths)
