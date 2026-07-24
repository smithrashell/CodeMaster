/**
 * Relationship Store Schemas - Node and Tag Relationships
 */

import { COMMON_TYPES } from "./CommonSchemaTypes.js";

export const NODE_RELATIONSHIPS_SCHEMA = {
  type: "object",
  required: ["id", "node_id1", "node_id2", "strength"],
  properties: {
    id: { type: "integer", minimum: 1 },
    node_id1: { type: "string", minLength: 1 },
    node_id2: { type: "string", minLength: 1 },
    strength: { type: "number", minimum: 0.1, maximum: 10.0 },
    updated_at: COMMON_TYPES.timestamp,
  },
  additionalProperties: false,
};

export const TAG_RELATIONSHIPS_SCHEMA = {
  type: "object",
  required: ["id", "classification", "related_tags", "difficulty_distribution"],
  properties: {
    id: { type: "string", minLength: 1 },
    classification: { type: "string", enum: ["Core Concept", "Fundamental Technique", "Advanced Technique"] },
    related_tags: {
      type: "array",
      items: {
        type: "object",
        required: ["tag", "strength"],
        properties: {
          tag: { type: "string", minLength: 1 },
          strength: { type: "number", minimum: 0, maximum: 1 },
        },
        additionalProperties: false,
      },
    },
    difficulty_distribution: {
      type: "object",
      required: ["easy", "medium", "hard"],
      properties: {
        easy: { type: "integer", minimum: 0 },
        medium: { type: "integer", minimum: 0 },
        hard: { type: "integer", minimum: 0 },
      },
      additionalProperties: false,
    },
    mastery_threshold: { type: "number", minimum: 0, maximum: 1 },
  },
  additionalProperties: false,
};
