/**
 * Relationship Store Schemas - Node Relationships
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
