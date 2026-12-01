import type { DetectionClass } from "./schemas.js";

export interface DetectionResultLike {
  classification: DetectionClass;
  signalFamilies: string[];
  limitations: string[];
}
