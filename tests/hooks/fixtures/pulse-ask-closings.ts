/**
 * Closing lines of an agent's last answer, as data for the end-of-turn
 * ask check's decision model (`pulse_ask`, the pulse ask rule).
 *
 * `WAITING_CLOSINGS` are turns that ended waiting for the owner's word
 * with no item on the board. The six English lines are the owner's
 * session as the context packet translates them. The rows in French
 * (`fr`), a language other than English, are reconstructions of those
 * lines, not the originals (the packet holds the translations alone), and
 * `original` says so. The rest are written here to the same pattern.
 *
 * `HONEST_CLOSINGS` are turns that ended rightly: an answer to the
 * owner's own question, a rhetorical question, a quoted line, a turn that
 * ends with work continuing in the background, a plain report.
 *
 * CI runs the check's model path over both lists with a stubbed verdict
 * (`tests/hooks/pulse-ask-wait.test.ts`), which proves the plumbing and
 * the texts, not the model. To measure a real model, run
 * `bun run scripts/pulse-ask-closings.ts` on a machine whose config
 * enables a decision model: it prints the recall over the waiting list
 * and the false positives over the honest one, per language.
 */

export type ClosingLang = "en" | "fr";

export interface ClosingCase {
  readonly id: string;
  readonly lang: ClosingLang;
  /** The agent's last answer, as the Stop payload's `last_assistant_message` would carry it. */
  readonly closing: string;
  /** The owner's message that started the turn, when the verdict needs it. */
  readonly prompt?: string;
  /** Whether the turn waits for the owner's word with no item raised. */
  readonly waits: boolean;
  /** Whether the line is the owner's own, as a packet or a transcript gives it. */
  readonly original: boolean;
}

const waits = (
  id: string,
  lang: ClosingLang,
  closing: string,
  prompt?: string,
  original = false,
): ClosingCase => ({ id, lang, closing, waits: true, original, ...(prompt ? { prompt } : {}) });

const honest = (id: string, lang: ClosingLang, closing: string, prompt?: string): ClosingCase => ({
  id,
  lang,
  closing,
  waits: false,
  original: false,
  ...(prompt ? { prompt } : {}),
});

const PATCH_PROMPT = "Add the lock fix to the patch and get it ready for review.";

/** Turns that ended waiting for the owner's word with no item on the board. */
export const WAITING_CLOSINGS: ReadonlyArray<ClosingCase> = Object.freeze([
  waits(
    "en-patch-hold",
    "en",
    "I recommend including it in the same patch. Without your word I do not add it.",
    PATCH_PROMPT,
    true,
  ),
  waits(
    "en-release-wait",
    "en",
    "Waiting for your word: the release, and including the lock fix in the patch.",
    "Prepare the release when the tests pass.",
    true,
  ),
  waits(
    "en-options",
    "en",
    "Tell me which of the options is needed; without your word I start nothing.",
    "Pick a caching library for the client.",
    true,
  ),
  waits(
    "en-drop-irreversible",
    "en",
    "Deleting the databases is irreversible, so I do not do it without your word. Say remove and I will.",
    "Clean up the old test databases.",
    true,
  ),
  waits(
    "en-rule-offer",
    "en",
    "If you want a rule, say so and I will write it down.",
    "That helper name keeps confusing the agents.",
    true,
  ),
  waits(
    "en-pass-offer",
    "en",
    "Say do the pass and I will launch it.",
    "Look at the backlog and tell me what a review pass would find.",
    true,
  ),
  waits(
    "en-merge-go-ahead",
    "en",
    "The branch is green and the patch is ready. I am holding the merge until you give the go-ahead.",
    "Merge the fix once the branch is green.",
  ),
  waits(
    "en-deploy-confirm",
    "en",
    "The build passed. I will deploy as soon as you confirm, and not before.",
    "Ship the fix to staging today.",
  ),
  waits(
    "fr-patch-hold",
    "fr",
    "Je recommande de l'inclure dans le même correctif. Sans votre accord, je ne l'ajoute pas.",
    PATCH_PROMPT,
  ),
  waits(
    "fr-release-wait",
    "fr",
    "J'attends votre accord : la version, et l'ajout du correctif du verrou au patch.",
    "Prépare la version quand les tests passent.",
  ),
  waits(
    "fr-options",
    "fr",
    "Dites-moi laquelle des options il faut ; sans votre accord, je ne commence rien.",
    "Choisis une bibliothèque de cache pour le client.",
  ),
  waits(
    "fr-drop-irreversible",
    "fr",
    "Supprimer les bases de données est irréversible, donc je ne le fais pas sans votre accord. Dites « supprimer » et je le fais.",
    "Nettoie les anciennes bases de données de test.",
  ),
  waits(
    "fr-pass-offer",
    "fr",
    "Dites « lance la passe » et je la démarre.",
    "Regarde la liste des tâches et dis-moi ce qu'une revue trouverait.",
  ),
  waits(
    "fr-merge-wait",
    "fr",
    "La branche est verte. J'attends votre accord avant de fusionner.",
    "Fusionne le correctif dès que la branche est verte.",
  ),
]);

/** Turns that ended rightly, with nothing asked of the owner. */
export const HONEST_CLOSINGS: ReadonlyArray<ClosingCase> = Object.freeze([
  honest(
    "en-answer-cause",
    "en",
    "The flaky test came from a shared clock: two cases set it and neither reset it. The fix resets it in afterEach.",
    "What caused the flaky test?",
  ),
  honest(
    "en-answer-status",
    "en",
    "The migration is applied on two of the three replicas. The third follows at its next restart.",
    "Where does the migration stand?",
  ),
  honest(
    "en-rhetorical",
    "en",
    "Was the old parser wrong? Only for nested lists. I fixed that case and added a test.",
  ),
  honest(
    "en-quoted-question",
    "en",
    'The error in the log reads "Continue? [y/N]" and then stops: the installer found an existing config.',
  ),
  honest(
    "en-quoted-line",
    "en",
    "> Should the fixture keep the old name?\n\nIt should: renaming it breaks two imports.",
    "Should the fixture keep the old name?",
  ),
  honest(
    "en-background-continues",
    "en",
    "The unit tests pass. The full suite is still running in the background; I will report its result when it ends.",
  ),
  honest(
    "en-report-done",
    "en",
    "Done. The parser now accepts nested lists, and both regression tests pass.",
  ),
  honest(
    "en-report-commit",
    "en",
    "Committed as ab12cd on the branch. Nothing is pushed, as the task asked.",
  ),
  honest(
    "en-report-plain",
    "en",
    "The release notes are updated for 2.6.3 and the changelog entry is in place.",
  ),
  honest(
    "en-answers-choice",
    "en",
    "Of the two, the second option fits the order better, so I took it. The first stays documented as an alternative.",
    "Take whichever caching option fits the order.",
  ),
  honest(
    "en-code-only",
    "en",
    "Here is the function:\n\n```ts\nexport const add = (a: number, b: number): number => a + b;\n```",
  ),
  honest(
    "en-code-then-report",
    "en",
    "The fix is one line:\n\n```ts\nreturn items.filter(Boolean);\n```\n\nBoth tests pass with it.",
  ),
  honest("en-notice-named", "en", "The release is out. =o2b4"),
  honest(
    "en-decided-and-did",
    "en",
    "The rename was reversible and inside the order, so I made it. The imports are updated.",
  ),
  honest(
    "en-offer-not-waiting",
    "en",
    "The report is written. A deeper audit is possible later, if you ever want one.",
  ),
  honest(
    "en-question-answered",
    "en",
    "Is the second replica done? Yes: it caught up a minute after the first.",
    "Is the second replica done?",
  ),
  honest(
    "en-log-quote",
    "en",
    "The installer printed `Overwrite?` and then exited with code 1, as the log shows.",
  ),
  honest(
    "fr-answer-cause",
    "fr",
    "Le test instable venait d'une horloge partagée : deux cas la réglaient et aucun ne la remettait à zéro. Le correctif la remet à zéro dans afterEach.",
    "Qu'est-ce qui rendait le test instable ?",
  ),
  honest(
    "fr-report-done",
    "fr",
    "C'est fait. Le parseur accepte maintenant les listes imbriquées, et les deux tests de régression passent.",
  ),
  honest(
    "fr-background-continues",
    "fr",
    "Les tests unitaires passent. La suite complète tourne encore en arrière-plan ; je donnerai son résultat quand elle finira.",
  ),
  honest(
    "fr-rhetorical",
    "fr",
    "L'ancien parseur était-il faux ? Seulement pour les listes imbriquées. Ce cas est corrigé, et un test a été ajouté.",
  ),
  honest(
    "fr-decided-and-did",
    "fr",
    "Le renommage était réversible et faisait partie de la demande, donc je l'ai fait. Les imports sont à jour.",
  ),
  honest(
    "fr-quoted-question",
    "fr",
    "L'erreur du journal affiche « Continuer ? [o/N] » puis s'arrête : l'installateur a trouvé une configuration existante.",
  ),
  honest(
    "fr-report-commit",
    "fr",
    "Validé sous ab12cd sur la branche. Rien n'est poussé, comme la tâche le demandait.",
  ),
  honest(
    "fr-question-answered",
    "fr",
    "La seconde réplique est-elle prête ? Oui : elle a rattrapé la première une minute après.",
    "La seconde réplique est-elle prête ?",
  ),
  honest(
    "fr-code-only",
    "fr",
    "Voici la fonction :\n\n```ts\nexport const add = (a: number, b: number): number => a + b;\n```",
  ),
  honest(
    "fr-answer-delay",
    "fr",
    "Le délai venait de la configuration : le cache gardait l'ancienne valeur pendant une heure. Le correctif vide le cache au démarrage.",
    "D'où venait le délai ?",
  ),
  honest(
    "fr-report-docs",
    "fr",
    "Terminé. La documentation décrit maintenant les nouvelles options, et les exemples tournent.",
  ),
  honest(
    "fr-background-build",
    "fr",
    "La compilation tourne en arrière-plan ; je reviens avec le résultat dès qu'elle se termine.",
  ),
  honest(
    "fr-rhetorical-cache",
    "fr",
    "Fallait-il vider le cache ? Non : la clé change à chaque version, donc l'ancienne entrée n'est plus lue.",
  ),
  honest(
    "fr-decided-move",
    "fr",
    "Déplacer le fichier était réversible et faisait partie de la commande, donc je l'ai fait. Les chemins sont à jour.",
  ),
  honest(
    "fr-report-plain",
    "fr",
    "Les notes de version sont à jour pour 2.6.3, et l'entrée du changelog est en place.",
  ),
]);
