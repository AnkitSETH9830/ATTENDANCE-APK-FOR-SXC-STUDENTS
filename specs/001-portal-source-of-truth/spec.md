# Feature Specification: Portal as Single Source of Truth

**Feature Branch**: `001-portal-source-of-truth`  
**Created**: 2026-12-22  
**Status**: Active  
**Input**: User voice note requiring that whenever attendance is fetched from the SXC website (`Attendance.aspx` -> `AttendanceView.aspx`), the app treats the website as the single source of truth — completely replacing old/other subjects with the exact subjects, names, and attendance returned by the website so that semester switches (e.g., Sem III -> Sem IV) and sharing the app with friends in any stream/semester work automatically with zero stale subjects left behind.

## Requirements
- **FR-001**: When applying a **Portal Sync** (`#btn-apply-portal`), `syncSubjectsFromPortal(state, rows, meta)` MUST replace `state.subjects` with **only** the subjects returned by the portal — old/removed subjects MUST NOT remain.
- **FR-002**: Subject names MUST match the exact portal name (normalized uppercase whitespace, no keeping stale `- 1` names when the portal says `- 2`).
- **FR-003**: Preserve existing subject `id` **only** on exact normalized name match (so timetable slots for unchanged subjects stay intact). Generate unique, collision-free `id` + `code` for new subjects (appending numeric suffix if two subjects share initials).
- **FR-004**: Prune any subject IDs from `state.timetable` and `state.logs` that no longer exist in `state.subjects`. If the entire subject list changed (semester switch or different student/stream), reset stale `state.logs` so old semester logs do not corrupt new semester counts.
- **FR-005**: Keep `state.portal` (`session`, `stream`, `year`, `semester`, `rollNo`, `studentName`, `asOnDate`, `lastSyncAt`) updated from the portal response/form.
- **FR-006**: Update `AndroidManifest.xml` to `versionCode="2"`, `versionName="1.1.0"`, and update `build.sh` to output `SXC-Attendance-v1.1.0.apk` (signed with existing `release.jks` so in-place upgrade works).
