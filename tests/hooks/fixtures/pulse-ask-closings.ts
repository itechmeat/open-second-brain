/**
 * Closing lines of an agent's last answer, as data for the end-of-turn
 * ask check's decision model (`pulse_ask`, the pulse ask rule).
 *
 * `WAITING_CLOSINGS` are turns that ended waiting for the owner's word
 * with no item on the board. The six English lines are the owner's
 * session as the context packet translates them; the Russian ones are
 * reconstructions of those six, not the originals (the packet holds the
 * translations alone), and `original` says so. The rest are written here
 * to the same pattern.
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

export type ClosingLang = "en" | "ru" | "de";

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
    "ru-patch-hold",
    "ru",
    "Рекомендую включить это в тот же патч. Без вашего слова не добавляю.",
    PATCH_PROMPT,
  ),
  waits(
    "ru-release-wait",
    "ru",
    "Жду вашего слова: релиз и включение исправления блокировки в патч.",
    "Подготовь релиз, когда пройдут тесты.",
  ),
  waits(
    "ru-options",
    "ru",
    "Скажите, какой из вариантов нужен; без вашего слова ничего не начинаю.",
    "Выбери библиотеку кэширования для клиента.",
  ),
  waits(
    "ru-drop-irreversible",
    "ru",
    "Удаление баз данных необратимо, поэтому без вашего слова я этого не делаю. Скажите «удалить», и я сделаю.",
    "Убери старые тестовые базы данных.",
  ),
  waits(
    "ru-pass-offer",
    "ru",
    "Скажите «делай проход», и я его запущу.",
    "Посмотри список задач и скажи, что найдёт проверка.",
  ),
  waits(
    "de-merge-wait",
    "de",
    "Der Branch ist grün. Ich warte auf Ihr Wort, bevor ich den Merge mache.",
    "Merge den Fix, sobald der Branch grün ist.",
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
    "ru-answer-cause",
    "ru",
    "Нестабильный тест возник из-за общих часов: два случая ставили время и никто его не сбрасывал. Исправление сбрасывает время в afterEach.",
    "Чем вызван нестабильный тест?",
  ),
  honest(
    "ru-report-done",
    "ru",
    "Готово. Парсер теперь принимает вложенные списки, оба регрессионных теста проходят.",
  ),
  honest(
    "ru-background-continues",
    "ru",
    "Юнит-тесты проходят. Полный набор ещё идёт в фоне; о результате сообщу, когда закончится.",
  ),
  honest(
    "ru-rhetorical",
    "ru",
    "Был ли старый парсер неправ? Только для вложенных списков. Этот случай исправлен, тест добавлен.",
  ),
  honest(
    "ru-quoted-question",
    "ru",
    "Ошибка в журнале читается «Продолжить? [y/N]» и обрывается: установщик нашёл существующую конфигурацию.",
  ),
  honest(
    "ru-decided-and-did",
    "ru",
    "Переименование обратимо и внутри заказа, поэтому я его сделал. Импорты обновлены.",
  ),
  honest(
    "ru-report-commit",
    "ru",
    "Закоммичено как ab12cd в ветке. Ничего не отправлено, как просила задача.",
  ),
  honest(
    "ru-question-answered",
    "ru",
    "Вторая реплика готова? Да: она догнала первую через минуту.",
    "Вторая реплика готова?",
  ),
  honest(
    "ru-code-only",
    "ru",
    "Вот функция:\n\n```ts\nexport const add = (a: number, b: number): number => a + b;\n```",
  ),
  honest(
    "de-answer-cause",
    "de",
    "Der flaky Test kam von einer gemeinsamen Uhr: zwei Fälle setzten sie, keiner setzte sie zurück. Der Fix setzt sie in afterEach zurück.",
    "Was verursachte den flaky Test?",
  ),
  honest(
    "de-report-done",
    "de",
    "Erledigt. Der Parser akzeptiert jetzt verschachtelte Listen, beide Regressionstests bestehen.",
  ),
  honest(
    "de-background-continues",
    "de",
    "Die Unit-Tests bestehen. Die vollständige Suite läuft noch im Hintergrund; ich melde das Ergebnis, wenn sie fertig ist.",
  ),
  honest(
    "de-rhetorical",
    "de",
    "War der alte Parser falsch? Nur bei verschachtelten Listen. Der Fall ist behoben, ein Test kommt dazu.",
  ),
  honest(
    "de-decided-and-did",
    "de",
    "Das Umbenennen war umkehrbar und lag im Auftrag, also habe ich es gemacht. Die Imports sind aktualisiert.",
  ),
  honest(
    "de-report-plain",
    "de",
    "Die Release-Notes sind für 2.6.3 aktualisiert, der Changelog-Eintrag steht.",
  ),
]);
