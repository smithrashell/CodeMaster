# Changelog

User-facing highlights for each release. For the full list of changes, see the [GitHub Releases](https://github.com/smithrashell/CodeMaster/releases) and the commit history, which uses `type(scope): description` messages.

The detailed history up to version 1.1.0 is kept in [docs/archive/CHANGELOG-pre-2.0.md](docs/archive/CHANGELOG-pre-2.0.md).

## [2.0.0]

A new scheduling engine and a new way of choosing what to practice. Existing data is migrated automatically when the extension updates.

### Scheduling
- **FSRS replaces the old box scheduler.** Each attempt updates a per-problem memory model (stability and difficulty) through the `ts-fsrs` library, and review dates follow from it. Boxes 1-8 remain, derived from stability, so existing screens still make sense.
- **One-time automatic migration.** On update, your attempt history is replayed through FSRS. The problem store is backed up first, and a fresh install skips the migration.
- **Reviews are ranked by how likely you are to have forgotten them**, and the caps are applied before review slots are taken.
- **Session pacing.** The first session after a 30-day gap is review-only. New problems pause when your due backlog would take more than 4 weeks to clear. Every session keeps at least one new problem otherwise, and reviews fill the remaining slots.

### What to practice
- **Cell-based learning path.** Practice is organized over a data-structure by technique grid, replacing flat tags, tiers and pattern ladders. Focus areas are chosen on that grid, the Learning Path page shows it, and a next-cell picker is in Settings.
- **Mastery is tracked per DS and technique node**, credited from the full solution chain of each problem, with a breadth gate so one narrow skill can't count as mastery.
- **Problems reclassified** from their verified solution chains instead of tag co-occurrence. Compound problems wait until their chain's nodes have real attempts.
- **Hints and relationships** now come from each problem's verified solution chain. "Problems like this" is backed by that data.
- **Smarter skipping.** Skipping a too-hard problem backs you off to prerequisites and restatements instead of leaving it eligible next session. A new give-up option on the submission page excludes a problem permanently.

### Interview mode
- **Full Interview unlocks only when you're ready**, in the settings screens and when sessions are created. Readiness is judged from real attempts, and it stays locked if it can't be checked.
- **Transfer Readiness Score** now scores only what was measured. A failed full interview no longer gets a middling score for missing data.
- **Interview insights** feed adaptive learning, and interview analytics honor the dashboard date range.

### Dashboard and UI
- Progress page: library recall and a review forecast.
- Productivity page: weekly pattern shown as attempts per week, a by-week calendar view, and a reflection rate that can no longer exceed 100%.
- Overview focus rows show what's blocking each node. Node Mastery and Goals use the new grid.
- New **Data Backup** page in Settings with per-store download and restore.
- Updated tour, a sidebar that no longer scrolls sideways, and readable help text in light mode.

### Fixes
- The database integrity check no longer wipes the database on open.
- Tracking sessions rotate on a topic change, the newest in-progress session is picked, and abandoned orphan sessions are cleared.
- Focus-area changes now mark an existing session stale.

### Privacy and permissions
- The `tabs` permission was dropped from the manifest.

### Developer
- Documentation rewritten from the code: schema, database API, services, FSRS, sessions and interviews.
- Removed the unused data-integrity validator and its schemas. Nothing called it.
- Console tools to preview the FSRS migration and trace a problem's attempt spacing, and to rebuild node relationships.
