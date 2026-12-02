# Gram Seva — Android APK & Production Deployment Guide

> **Build Environment Note:** This Linux web container provides Node.js (`npm` / `tsx` / `vite`) without the Java JDK or Android SDK (`sdkmanager`, `gradle`, `adb`). Compile and sign the native `.apk` binary on a developer workstation or CI runner with Android Studio / Android SDK installed, then publish it to the Gram Seva server.

---

## 1. Required Environment Variables

Configure these variables in your runtime environment (`.env` or Cloud Run / AI Studio Secrets):

- **Core Server**
  - `APP_URL` / `FRONTEND_URL` / `BACKEND_URL` — Public HTTPS origin
  - `DATABASE_URL` — SQLite path (defaults to `./data/gram_seva.db`)
  - `JWT_SECRET` — Strong random signing secret
- **Google Maps Platform**
  - `VITE_GOOGLE_MAPS_API_KEY` — Browser key restricted by HTTP referrer
  - `GOOGLE_MAPS_API_KEY` — Server key for Google Geocoding API v4
- **SMS Gateway (`TWILIO` | `MSG91` | `FAST2SMS`)**
  - `SMS_PROVIDER` + provider credentials (`TWILIO_*` / `MSG91_*` / `FAST2SMS_API_KEY`)
- **Email Gateway (`SMTP` | `RESEND` | `SENDGRID`)**
  - `EMAIL_PROVIDER` + provider credentials (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` or `SMTP_PASSWORD`, `SMTP_FROM` or `EMAIL_FROM`, or `RESEND_API_KEY` / `SENDGRID_API_KEY`)
- **Android Distribution**
  - `ANDROID_APP_ID=in.gramseva.app`
  - `ANDROID_APP_VERSION=1.0.0`
  - `ANDROID_APK_URL` (optional external HTTPS link; otherwise host `downloads/gram-seva.apk`)

---

## 2. Building the Signed Android APK with Capacitor

Run these commands on a machine with **Node.js 20+**, **JDK 17+**, and **Android SDK Platform-Tools & Build-Tools**:

```bash
# 1. Build production web bundle
npm install
npm run build

# 2. Add Capacitor core, CLI, Android platform, and native Geolocation plugin
npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor/geolocation
npx cap add android
npx cap sync android
```

### Android Permissions (`android/app/src/main/AndroidManifest.xml`)
Ensure the manifest includes:
```xml
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
<uses-permission android:name="android.permission.CAMERA" />
```

### Compile & Sign Release APK
```bash
cd android
./gradlew assembleRelease

# Generate upload keystore (first time only)
keytool -genkey -v -keystore gram-seva-release.keystore \
  -alias gramseva -keyalg RSA -keysize 2048 -validity 10000

# Sign & verify APK using Android build-tools
apksigner sign --ks gram-seva-release.keystore \
  --out gram-seva.apk \
  app/build/outputs/apk/release/app-release-unsigned.apk

apksigner verify --verbose gram-seva.apk
```

---

## 3. Publishing `gram-seva.apk` to Gram Seva

Once compiled and signed, publish `gram-seva.apk` using **any** of these methods:
1. **Admin Dashboard Upload:** Sign in to `/admin` -> **System Config** -> upload `gram-seva.apk` directly via the Android APK panel.
2. **Server Directory:** Copy `gram-seva.apk` to `downloads/gram-seva.apk` on the server host.
3. **External CDN:** Host the signed `.apk` over HTTPS and set `ANDROID_APK_URL`.

Citizens on Android Chrome can then download the package via `/api/app/download` (or `/downloads/gram-seva.apk`), and `/api/app/apk-status` reports live availability, size, and version.
