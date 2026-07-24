/**
 * Learning tips utilities
 * Extracted from WhyThisProblem to reduce file size
 */

/**
 * Get learning tip based on reason type
 */
export function getLearningTip(reasonType) {
  switch (reasonType) {
    case "triggered_review":
      return "Notice how this problem connects to what you've recently struggled with. Reinforcing the shared concept now helps both stick.";
    case "learning_review":
      return "Try to solve this from memory first. If stuck, review your previous approach and identify what you forgot.";
    case "passive_mastered_review":
      return "Test your retention. Try to recall your previous solution approach before looking at hints or your past code.";
    case "new_problem":
      return "Approach this systematically. Identify the cell's data structure and technique, and apply patterns you've learned there.";
    case "general":
    default:
      return "Take a structured approach: understand the problem, identify patterns, plan your solution, then implement.";
  }
}

export default getLearningTip;