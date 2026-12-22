---
name: Returning after a long break
about: Report a problem with the welcome-back flow or with reviews after a gap in use
title: "[Welcome back] "
labels: bug
---

## What happened

<!-- What did you see when you came back? What did you expect? -->

## How long were you away

<!-- Roughly how many days or months since your last session. The welcome-back flow changes at 30, 90 and 365 days. -->

## Which path did you take

- [ ] No welcome-back screen appeared
- [ ] Quick assessment (diagnostic)
- [ ] Adaptive session
- [ ] Start fresh
- [ ] Jumped straight into a normal session

## What the next session looked like

<!-- Too many reviews, too hard, too easy, wrong topics, empty? Include how many problems were due if you know. -->

## Environment

- CodeMaster version (from `chrome://extensions/`):
- Chrome version:
- Errors in the service worker console, if any:

## Context

CodeMaster does not rewrite your review schedule while you are away. Predicted recall is computed from each problem's stability and the time since its last attempt, so a long gap already lowers recall and the next review reschedules the problem. The welcome-back flow (`recalibrationService.js`) offers a diagnostic or an adaptive first session on top of that. See [FSRS scheduling](../../docs/features/fsrs-scheduling.md).
