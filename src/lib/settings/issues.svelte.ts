// The current settings issues as Svelte state, so the status bar updates when they change.
import type { SettingsIssue } from "./resolve";

let issues = $state<readonly SettingsIssue[]>([]);

export function currentIssues(): readonly SettingsIssue[] {
  return issues;
}

export function setCurrentIssues(next: readonly SettingsIssue[]): void {
  issues = next;
}
