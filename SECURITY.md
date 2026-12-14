# Security Policy

Semola Code is an early, alpha-stage editor maintained on a best-effort basis. Security reports are welcome and handled privately.

## Reporting a vulnerability

Please **do not open a public issue** for a security problem.

Report it privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability** (private vulnerability reporting). Only the maintainer sees the report.

Include, when you can:

- the version (release tag or commit) and your operating system;
- the area involved (editor, file explorer, integrated terminal, file dialogs, settings, build or release scripts) and the exact steps to reproduce;
- the impact you expect (for example: a file read or written outside what the user opened, a command run without the user's action, content from a file executed or rendered unsafely, a release artifact that can be tampered with);
- any proof of concept, with secrets and personal data removed.

You will get an acknowledgement on a best-effort basis. Fixes go through the normal flow: a `fix/` branch with its own planned task (change assurance for delivered work), a pull request with green CI, then a release. The advisory is published once a fix is available.

## Supported versions

| Version | Supported |
| --- | --- |
| latest release and `main` | yes |
| older pre-releases | no: update to the latest release |

## Scope

In scope: the editor (front end and Tauri back end), the integrated terminal and process spawning, file-system access, the build and release scripts and workflows of this repository, and the workflow tooling shipped in it.

Out of scope: vulnerabilities in third-party dependencies that are not reachable through Semola Code (report them upstream), and the security of the user's own environment (shell, plugins of the operating system, files the user chooses to open or run in the terminal).
