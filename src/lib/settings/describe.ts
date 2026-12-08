// Texts of the status-bar warning for invalid settings (owner decision: count, accessible label,
// a tooltip with each key, the wrong value, the reason and the value used).
import { t } from "../i18n";
import type { SettingsIssue } from "./resolve";

const MAX_VALUE_CHARS = 60;

/** A JSON rendering of `value`, shortened to MAX_VALUE_CHARS. */
export function showValue(value: unknown): string {
  const text = value === undefined ? "undefined" : JSON.stringify(value);
  return text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS - 1)}…` : text;
}

export function issuesLabel(count: number): string {
  return t(count === 1 ? "status.settings.invalid.one" : "status.settings.invalid.other", {
    count,
  });
}

export function describeIssue(issue: SettingsIssue): string {
  if (!issue.key) return t("status.settings.notObject", { layer: issue.layer });
  return t("status.settings.issue", {
    key: issue.key,
    value: showValue(issue.value),
    layer: issue.layer,
    reason: t(`settings.reason.${issue.reason}`),
    used: showValue(issue.used),
  });
}
