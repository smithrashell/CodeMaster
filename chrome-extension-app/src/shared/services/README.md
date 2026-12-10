# Services Layer

The services layer holds the business logic between the UI and the database. Components never touch IndexedDB; they message the background script, which calls these services.

The method-by-method reference is `docs/api/services-api.md`, written from the code. It is the one place to update when a service changes. This folder:

| Folder | Holds |
|---|---|
| `problem/` | `ProblemService`: session problem selection, the new-problem gate, interview problem mix |
| `session/` | `SessionService`, `InterviewService`, interview metrics, habit and reminder logic |
| `attempts/` | `AttemptsService`, `TagService` (node mastery and focus areas), `AdaptiveLimitsService` |
| `cells/` | `CellTraversalService`: the DS×technique grid |
| `schedule/` | `ScheduleService` and the welcome-back recalibration service (the FSRS algorithm itself is `utils/fsrs/`) |
| `hints/` | `HintInteractionService`, hint attribution |
| `focus/` | Onboarding |
| `storage/` | `StorageService`, the IndexedDB retry service |
| `chrome/` | `ChromeAPIErrorHandler`, `NavigationService` |
| `monitoring/` | `ErrorReportService` |
| `dataIntegrity/` | Integrity checks |
