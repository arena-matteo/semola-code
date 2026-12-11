# Original request: env-dev-branching

Source: Claude Code session. After T20 was merged (PR #30), on 2026-12-09 the owner wrote (verbatim):

> Ti chiedo una altra revisione dopo che hai chiuso T20. Vorrei che i feature branch che stacchiamo per implementare i vari task si stacchino da un branch intermedio che chiameremo env/dev. Cosi avremo main che e` PROD, env/dev che SYST TEST e i feature branch che si staccano da questo per implementare le varie feature. Possiamo seguire questo approccio? Grazie

On 2026-12-11 the owner also decided the module architecture (FE → gateway → lib-BE4FE → core; GitHub issue #31) and said "procedi" to start this revision first. The architecture task follows this one and is not in its scope.

Reminder issue: #31.
