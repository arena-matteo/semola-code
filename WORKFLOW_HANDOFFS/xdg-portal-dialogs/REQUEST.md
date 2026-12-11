# Request (verbatim)

Owner, 2026-12-11, after A4 was merged, on the three next items proposed (the xdg-portal task of issue #31, moving the views into the feature folders, promoting env/dev to main):

> ok a tutto, compreso il facoltativo. procedi

Issue #31, item 2 (owner's T20 check, 2026-12-09): "Native file dialogs, the first task cut from `env/dev`: `tauri-plugin-dialog` uses the `gtk3` feature, so KDE gets the GTK chooser, which is awkward for picking folders (owner's T20 check). Switch to `xdg-portal`, weigh systems without a portal, and check Open/Save/Add Folder/Open Workspace on KDE."

Owner's decision on the questions without zenity (2026-12-11), answering: with the portal, the two questions ("save the changes?", "discard the changes?" on close) go to the external program zenity; without it the library answers Cancel without showing anything:

> 1 e 2 (si consiglia zenity, se non c'e e l'utente non lo vuole installare si va di 1)

Option 1 was: "at start on Linux, check whether zenity is there; if it is missing, the two questions appear as a window inside the app (same texts and buttons)". Option 2 was: "use the portal; if zenity is missing, say so in the log at start and document it as a Linux requirement".

## Revision 2 (owner, 2026-12-11, after S2)

> no voglio che quando zenity manca mi chiede di installarlo. se rispondo no tiene traccia della cosa in log e configurazioni. a quel punto parte quello che dici tu. l'utente puo` sempre cambiare idea e puo installare zenity dalle configurazioni per avere la finestra diversa. Grazie

Answers to the follow-up questions:
- What installing means: "Comando da copiare" (the app recognises the distribution and shows the right command with a Copy button; after installing, a Check again button switches to the system's questions without a restart; the app runs no command), with: "ma voglio che la cosa sia cosi anche per windows e macos".
- When to ask: "Alla prima domanda" (the first time a question is needed, a tab or the window closed with changes).
- On "also for Windows and macOS": "Stesso schema, se serve" (the same flow on every system whenever something is missing for the native questions; today nothing is missing on Windows and macOS, so nothing is shown there).

## Revision 3 (owner, 2026-12-11, after S3)

After S3 reported that searching "log" in Settings also finds `dialogs.zenity` ("dialogs" contains "log"):

> genera nome univoco in fase di ricerca. grazie
