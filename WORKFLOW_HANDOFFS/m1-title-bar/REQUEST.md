# REQUEST: m1-title-bar

## Owner (2026-12-12, T26 m1-themes check)

> volevo dire, funziona tutto ma ho da chiedere alcune modifiche:
> 1 - non va bene che se metto temi dark si veda la barra del'applicazione di sopra bianca
> 2 - vorrei introdurre la possibilita di inventare in app un tema palette di colori per le sintassi dei linguaggi. [...]
> 3 - togliamo il logo di wayland in alto a sinistra dell'app

The screenshot (KDE Plasma, Wayland) showed a light system title bar with a yellow Wayland "W" icon at the left above a dark theme.

## Owner's decisions (2026-12-12, AskUserQuestion)

- Points 1 and 3: "Barra nostra, task dopo (Recommended)": close T26 as it is, then a new task m1-title-bar: a title bar drawn by the app in the theme's colors, no icon, window buttons, drag, double-click to maximize; native buttons kept on macOS.
- Point 2 is a separate roadmap evolution (EV-004, TH-04), an M1 task after this one; not part of this task.

## Owner, starting this task (2026-12-12)

> procedi, falla abbinata al tema che si seleziona in app

The title bar follows the color theme chosen in the app (family and light/dark), as the rest of the window does.

## Revision 2 (owner, 2026-12-12, after S2)

After trying the debug build of S2:

> ho testato, tutto ok tranne i menu a tendina

The two screenshots (Settings, Gruvbox Style light and a dark theme) showed the Color scheme drop-down: its button and its open list in the light colors of the system (white list, blue highlight), not in the theme's.

## Revision 3 (owner, 2026-12-12, at the check of S6)

> tutto ok tranne 7

Point 7 of the check: with Title bar set to System the app's bar went away but the system's bar did not come back; the screenshot showed a window without any title bar.
