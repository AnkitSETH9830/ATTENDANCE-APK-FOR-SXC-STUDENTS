# SXC Attendance Tracker (Android APK)

Open-source Android application built for St. Xavier's College (Autonomous), Kolkata students and college students with mandatory attendance requirements (75%).

## Use Case
Students can record, view, and analyze their subject-wise attendance and plan how many classes they can safely skip while staying above the mandatory attendance threshold.

## Key Features
- **75% Safe-Bunk & Recovery Calculator:** Shows exact classes you can safely miss per subject, warns when you are on the 75% edge, and calculates how many consecutive classes are needed to recover if below 75%.
- **Daily Morning Reminders (College Window 6:00 AM – 10:00 AM):** Scheduled Android notification (default 8:15 AM) with one-tap **Yes, All Periods**, **Missed Some**, and **Didn't Go** action buttons, plus a 10:05 AM follow-up check if classes remain unlogged.
- **SXC B.Com Portal Sync (Manual CAPTCHA):** Connects directly to `online.sxccal.edu`, displays the portal CAPTCHA image for manual user verification, and automatically imports subject-wise totals and monthly breakdowns.
- **Offline Screenshot Upload (OCR) & Paste:** Bundled offline Tesseract.js engine extracts attendance counts from `AttendanceView.aspx` screenshots into an editable confirmation table.
- **Manual Entry & Weekly Timetable:** Edit subject counts directly, add subjects, and track daily periods on a configurable Monday–Saturday timetable.

## Download
- Prebuilt signed APK: [`SXC-Attendance-v1.0.0.apk`](./SXC-Attendance-v1.0.0.apk) (also available under **Releases**).

## Security & Verification
- **Play Protect Note:** Because this app is distributed outside the Google Play Store, Android may show *"Play Protect hasn't seen this app before"*. Tap **Scan app** to let Google Play Protect verify it before installing.
- **SHA-256 (`SXC-Attendance-v1.0.0.apk`):**
  ```text
  6bca02b5afbedfbb0ce9e57c6240e904ab31e6fae78c929556c86b7290727889
  ```
- **Minimal Permissions Only:**
  - `INTERNET` — Connects only to `online.sxccal.edu` over HTTPS (`android:usesCleartextTraffic="false"`) when you use Portal Sync.
  - `POST_NOTIFICATIONS`, `SCHEDULE_EXACT_ALARM`, `RECEIVE_BOOT_COMPLETED`, `VIBRATE` — Used strictly for local daily attendance reminders.
  - **No** access to contacts, camera, location, SMS, microphone, or shared device storage.

## Repository Structure
- `AndroidManifest.xml` — App manifest (`com.ankitseth.attendance.app`, `minSdk 24`, `targetSdk 34`).
- `src/com/ankitseth/attendance/` — Native Android host (`MainActivity.java`, `SxcBridge.java`, `AlarmReceiver.java`, `AttendanceActionReceiver.java`, `AttendanceStateHelper.java`).
- `assets/` — Web UI (`index.html`, `style.css`, `_antigem/ui.css`), core logic (`src/store.js`, `src/portal.js`, `src/ocr.js`, `src/app.js`, `src/native-shim.js`), and bundled offline OCR runtime (`vendor/ocr/`).
- `res/` — Launcher icon and light/dark Material themes.
- `build.sh` — Reproducible build script using `aapt2`, `javac`, `dx`, `zipalign`, and `apksigner`.
