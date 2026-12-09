/**
 * Every session keeps at least one new problem, however poorly the user is
 * doing: it supplies fresh signal and stops reviews becoming memorization of
 * problems already seen. Session length still adapts up and down separately.
 * The one exception is the backlog gate (newProblemGate.js).
 */
export const MIN_NEW_PROBLEMS_PER_SESSION = 1;

/** Boxes 1-5 are "learning" reviews; box 6+ is mastered and handled by triggered/passive fill. */
export const MAX_LEARNING_BOX_LEVEL = 5;
