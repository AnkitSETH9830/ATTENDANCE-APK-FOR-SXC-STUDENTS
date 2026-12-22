# Implementation Plan: Portal as Single Source of Truth

1. In `assets/src/store.js`:
   - Add `makeUniqueCode(name, usedCodes)` and `syncSubjectsFromPortal(state, portalRows, meta)`.
   - Exact normalized name matching only (no fuzzy `- 1` vs `- 2` collisions).
   - Replace `state.subjects` completely with portal rows (zero leftover old subjects).
   - Prune removed subject IDs from `state.timetable`. If the portal subject set changed completely vs previous (zero exact matches) or semester/rollNo/stream changed, clear `state.logs` too.
   - Save `meta` (`asOnDate`, `studentName`, `rollNo`, `session`, `stream`, `year`, `semester`, `lastSyncAt`).
   - Keep `applyImportedRows()` for screenshot OCR additive edits.
2. In `assets/src/app.js`:
   - Import `syncSubjectsFromPortal`.
   - Call `syncSubjectsFromPortal(state, res.subjects, { ... })` on `#btn-apply-portal`.
   - Update preview card copy so it clearly says **"Replace Subjects with Portal Data (N subjects)"** and shows when old subjects will be removed.
3. Bump `AndroidManifest.xml` (`versionCode="2"`, `versionName="1.1.0"`) and `build.sh` (`SXC-Attendance-v1.1.0.apk`).
4. Run `node --check` on `store.js`, `portal.js`, `app.js` + Node unit tests verifying:
   - Sem III -> Sem IV replacement (old Sem III gone, exact Sem IV names kept, unique codes).
   - Friend in CS with 6 completely different subjects replaces everything cleanly.
   - Same-semester refresh preserves matching subject IDs & timetable slots.
5. Build & verify signed `SXC-Attendance-v1.1.0.apk` with `apksigner verify`.
6. Commit & push to `AnkitSETH9830/ATTENDANCE-APK-FOR-SXC-STUDENTS` and copy `SXC-Attendance-v1.1.0.apk` to `/sdcard/Download/`.
