// The language registry and detection of the app (m1-language-registry): the detector built on
// registry.json, generated from GitHub Linguist by scripts/languages/generate.py.
import data from "./registry.json";
import { createDetector, type Registry } from "./detect";
import { createLearning, LEARNING_FILE, type LearningMemory } from "./learning";
import { createAssociations } from "./associations";
import { readSettings, writeSettings } from "../ipc/app";
import { logEvent } from "../log";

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

/** The memory of the user's corrections, in the data directory (language-learning.json). */
export const learning = createLearning(
  {
    read: () => readSettings(LEARNING_FILE),
    write: (memory: LearningMemory) =>
      writeSettings(memory as unknown as Record<string, unknown>, LEARNING_FILE),
  },
  (name, fields) => logEvent(name, fields),
  languageById,
);

export {
  createLearning,
  learningKey,
  LEARNING_FILE,
  LEARNING_SETTING,
  type LanguageLearning,
  type LearningCount,
} from "./learning";

/** The setting files.associations, followed by the shell (m1-language-picker). */
export const associations = createAssociations((id) => languageById(id) !== undefined);

export {
  ASSOCIATIONS_SETTING,
  extensionPattern,
  lookupAssociation,
  matchingPattern,
  toAssociations,
  type Associations,
} from "./associations";
