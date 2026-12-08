# Original request: agent-workflow-2-upgrade

Source: Claude Code session, owner messages of 2026-12-08 (verbatim).

Request:

> prima di procedere con gli stage successivi vorrei fare una richiesta. Dovrebbe essere a meta tra una CR ed una EVOLUTIVA. Vorrei fare un upgrade del modello di ai agent 'a ruoli' usato per l'implementazione di questo progetto. Al seguente path Documents/workspace/agent-workflow2.0.0 trovi una versione piu potente del modello/metodo. Ti chiedo di migrtare a quella versione e poi riprendere da dove abbiamo lasciato con tutti i dovuti accorgimenti che l'upgrade richiede. Riusciamo a fare questa cosa? Valuta pro e contro. non voglio introdurre regressioni. Grazie

After the evaluation (trial upgrade on a scratch clone, pros and cons, proposed path):

> procedi, usa arena-matteo come approvatore. Per agent-workflow-docs copiala tu, grazie

Approval of plan r1 with one change (applied as plan r2):

> approvo, confermo cartelle protette, più di 10 file e CI. Cambio solo il nome dell'approvatore. Inserisci semola anziche arena-matteo. Grazie

Context: task T11 `m1-settings-layering` is paused after S2 (branch `feat/m1-settings-layering`, 82933e8 and 9ee9bc2); it resumes after this task under method 2.0.
