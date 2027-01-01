# REQUEST: m1-language-registry

## Owner (2026-12-12)

> avvia T23

Next roadmap task (docs/ROADMAP.md, T23):

```text
Slug: m1-language-registry
Intent: Generated language registry (id, name, extensions, filenames, interpreters, loader key, preferred save extension) from Linguist languages.yml (MIT) trimmed to supported languages; detection pipeline override → filename → extension → shebang → content sniff → plain text.
Task class: substantial
Context: KB §d decisions 2-3; SX-02.
Constraints: Registry generation script is dev-only and its output is committed with the Linguist commit hash. Attribution in docs/DEPENDENCIES.md.
Expected evidence: Vitest table test: ≥ 150 filename/extension/shebang cases → expected language id.
Out of scope: Highlighting packages.
Depends on: m1-tabs-documents
HIGH-risk triggers: none expected
```

## Owner's decisions (2026-12-12)

- The status bar shows the detected language: "Sì, mostra il nome (Recommended)" (not clickable until T25).
- How many languages: "Tutti programmazione/markup/dati (~500)". (The real count in Linguist v9.8.2 is 851 of these types; THINK decision 1 adds the 18 prose languages, so Markdown and Text are known.)
- Ambiguous extensions (.h, .m, .pl, .ts…): "2 + scelta manuale", i.e. content heuristics as in Linguist, and the manual choice of T25.

## Owner (2026-12-12, before approving r1)

> "Nel formato originale 59 regole su 377 non funzionano in JavaScript; quelle che restano intraducibili vengono contate e scartate." : non riusciamo a studiare un modo per farle funzionare tutte? Ci tengo molto a questa parte. Aggiungo una feature già da ora. Se la predizione/calcolo del linguaggio non funziona e io lo aggiorno a mano vorrei che il ricalcolo per il riconoscimento di quel particolare linguaggio tenga in mente il fatto che in passato ho effettuato quella correzione, cosicché possa 'auto migliorarsi' questa feature di riconoscimento. Tra le opzioni inserire anche 'la cancellazione dello storico delle correzioni' per il particolare linguaggio di cui ho corretto il riconoscimento in passato.

Owner's decisions on the learning (2026-12-12):

- What a correction teaches: "Contenuto + tipo di file (Recommended)".
- When: "Solo memoria in T23" (the memory, its use in detection and the clearing in T23; corrections are recorded once T25's manual choice exists).
- Where: "Cartella dati dell'app (Recommended)".
- Clearing: "Per linguaggio + tutto (Recommended)".

## Owner (2026-12-12, before approving r2)

> '2. Il riconoscimento impara dalle correzioni' : questa feature ci serve anche per aiutare a chi scriverà codice tramite l'ide a fare un auto fill che completi quanto si vuole scrivere di codice. Aggiungi questo al piano, se necessario ora solo predisponi la feature poi la si può implementare in futuri task.

## Owner (2026-12-12, before approving r3)

> aggiungo una altra cosa. la feature precedentemente esposta, di auto fill, servirà pure a titolo di auto correttore in base al linguaggio riconosciuto e quello selezionato dall'utente. cosicché ci siano meno possibilità di commettere errori. Anche per questo fai che sia un predisporre il progetto per ora. Integra questo e riproponi l'approvazione del piano (specifico che questa feature, di auto fill e auto correzione deve essere attivabile e disattivabile dal config dell'applicazione) grazie

## CR-001 (2026-12-31): the points SonarQube is right about

Asked for a second exception to the SonarQube rule for the promotion, the owner refused it:

> nono passiamo anche da sonarqube come da prassi. fai tutti i pasaggi necessari per portare su main

Shown the list, 42 points with a written reason and 9 to correct, the owner approved the reasons: "ok".
