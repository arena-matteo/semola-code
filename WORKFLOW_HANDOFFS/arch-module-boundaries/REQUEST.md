# Original request: arch-module-boundaries

Source: Claude Code session, 2026-12-11. The owner asked (verbatim):

> Al fine di permettere una collaborazione allo sviluppo di questa o altre applicazioni volevo sapere se stai predisponendo il codice ad essere modulare. [...] volevo sapere se stai creando una sorta di scomposizione di moduli software che interagiscono tra di loro e che permetterebbe a un team di sviluppo di collaborare occupandosi di svilupare feature confinate nel perimetro del loro modulo software per poi solo effettuare test di integrazione e non regressione tra questi.

then:

> vorrei imporre i seguenti confini: FE -> modulo che comunica con il FE -> lib-BE4FE -> core che condivide i dati di sessione con tutti i moduli. Integra questa logica modulare del SW con quanto stabilito in precedenza

Owner answers to the agent's three questions (verbatim):

- "Modulo che comunica con il FE": "l'ho inteso come il gateway lato Rust (i comandi Tauri), con il suo client TS generato. : confermo"
- "I moduli BE4FE non si chiamano mai tra loro": "esatto. comunicano solo attraverso i core dei vari moduli"
- "Il contenuto della Session": "ok come proponi tu" (data dir, scope with picked files and roots, open workspace, resolved settings, log context, startup arguments; editor buffers stay in the front end)

Agreed order (GitHub issue #31): (1) `env-dev-branching`, done (PR #32, #33); (2) this task: ADR-0002, `docs/ARCHITECTURE.md` and automatic enforcement; (3) a stepwise refactor; (4) native file dialogs (xdg-portal) as the first module built under the rules. The owner said "procedi".
