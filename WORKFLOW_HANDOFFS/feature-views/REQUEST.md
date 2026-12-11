# REQUEST: feature-views

## Owner (2026-12-11)

> ok a tutto, compreso il facoltativo. procedi

The optional task, as proposed to the owner after A4 (arch-fe-contributions): the per-feature split of commands, keys and settings is thin because the features' views still live in the shell (`src/app`); move the views, and the commands, keys, settings and texts only they use, into their feature folders.

> fai promo su main a seguire procedi con task facoltativo

Roadmap note (docs/ARCHITECTURE.md, Shared files and contributions): "A feature's views are still mounted by the shell from `src/app`. Moving a view into its feature folder, with the commands only it uses, is left to the first feature that needs it (terminal, search)."
