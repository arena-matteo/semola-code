// The language registry and detection of the app (m1-language-registry): the detector built on
// registry.json, generated from GitHub Linguist by scripts/languages/generate.py.
import data from "./registry.json";
import { createDetector, type Registry } from "./detect";

export {
  baseName,
  extensionsOf,
  interpreterOf,
  sniff,
  HEURISTICS_LIMIT,
  PLAIN_TEXT,
  type DetectInput,
  type DetectedBy,
  type Detection,
  type LanguageInfo,
  type Registry,
} from "./detect";

export const registry = data as Registry;
const detector = createDetector(registry);

/** The language of a document; see detect.ts for the steps. */
export const detectLanguage = detector.detect;
/** A language by its id. */
export const languageById = detector.byId;
/** Every language, by name. */
export const languages = detector.languages;
