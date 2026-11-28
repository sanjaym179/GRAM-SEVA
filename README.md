# Gram Seva – Village Issues Reporting and Management System

Gram Seva is a responsive full-stack web application enabling village residents to report local infrastructure, sanitation, water supply, electricity, and safety concerns, track resolution progress with a unique Complaint ID, and collaborate with Gram Panchayat administrators.

## Project Structure

- `src/` — React 19 + TypeScript + Tailwind CSS + React Router DOM frontend (`components`, `pages`, `layouts`, `services`, `context`, `types`, `assets`)
- `server.ts` & `server/` — Node.js + Express + SQLite (`node:sqlite`) full-stack runtime server for immediate live execution on port `3000`
- `backend/` — Complete Java 21 + Spring Boot 3 + Spring Data JPA + Spring Security + MySQL Maven backend (`controller`, `service`, `repository`, `entity`, `dto`, `security`, `config`, `exception`, `schema.sql`)

## Quick Start (Live Preview / Node.js Runtime)

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure optional environment variables (copy `.env.example` to `.env`):
   - Leave `ADMIN_EMAIL` / `ADMIN_PASSCODE` unset to use the first-run Administrator Setup screen on `/admin`, or set them explicitly.
3. Run the full-stack application:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.

## Running the Spring Boot + MySQL Backend

1. Create the MySQL schema using `backend/src/main/resources/schema.sql`:
   ```bash
   mysql -u root -p < backend/src/main/resources/schema.sql
   ```
2. Copy `backend/src/main/resources/application.properties.example` to `backend/src/main/resources/application.properties` and set your MySQL credentials and `gramseva.jwt.secret`.
3. Build and run with Maven:
   ```bash
   cd backend
   mvn spring-boot:run
   ```
   The Spring Boot API listens on port `8080`. Proxy `/api` and `/uploads` requests from Vite dev server (`vite.config.ts`) to `http://localhost:8080` when running against the Java backend.

## REST API Summary

- `GET /api/stats` — Live complaint statistics, category breakdown, and resolution averages
- `GET /api/complaints/recent` — Recently submitted complaints feed
- `POST /api/complaints` — Submit a complaint (`multipart/form-data`, optional image up to 5 MB)
- `GET /api/complaints/track/:complaintId` — Track complaint status, department assignment, and update timeline
- `GET /api/admin/auth-status` — Check whether first-run admin setup is required
- `POST /api/admin/setup` — Claim initial administrator account
- `POST /api/admin/login` — Authenticate administrator and receive a Bearer token
- `GET /api/admin/complaints` — Search & filter complaints (requires Bearer token)
- `PATCH /api/admin/complaints/:complaintId` — Update status, assigned department, and remarks (requires Bearer token)
- `DELETE /api/admin/complaints/:complaintId` — Remove duplicate or invalid complaints (requires Bearer token)
- `GET /api/app/apk-status` — Check whether an official Android APK package is hosted or configured
- `GET /downloads/gram-seva.apk` — Download the official Android APK (`application/vnd.android.package-archive`)

## Android APK Hosting

To serve an official signed Android `.apk` directly when Android users click **Install Mobile App**:
1. Place the compiled APK file at `downloads/gram-seva.apk`, **or**
2. Set `ANDROID_APK_URL` in your environment variables / Secrets to an HTTPS URL hosting the APK.

