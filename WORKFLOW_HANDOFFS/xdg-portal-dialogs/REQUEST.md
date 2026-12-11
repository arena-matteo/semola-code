# Request (verbatim)

Owner, 2026-12-11, after A4 was merged, on the three next items proposed (the xdg-portal task of issue #31, moving the views into the feature folders, promoting env/dev to main):

> ok a tutto, compreso il facoltativo. procedi

Issue #31, item 2 (owner's T20 check, 2026-12-09): "Native file dialogs, the first task cut from `env/dev`: `tauri-plugin-dialog` uses the `gtk3` feature, so KDE gets the GTK chooser, which is awkward for picking folders (owner's T20 check). Switch to `xdg-portal`, weigh systems without a portal, and check Open/Save/Add Folder/Open Workspace on KDE."

Owner's decision on the questions without zenity (2026-12-11), answering: with the portal, the two questions ("save the changes?", "discard the changes?" on close) go to the external program zenity; without it the library answers Cancel without showing anything:

> 1 e 2 (si consiglia zenity, se non c'e e l'utente non lo vuole installare si va di 1)

Option 1 was: "at start on Linux, check whether zenity is there; if it is missing, the two questions appear as a window inside the app (same texts and buttons)". Option 2 was: "use the portal; if zenity is missing, say so in the log at start and document it as a Linux requirement".
