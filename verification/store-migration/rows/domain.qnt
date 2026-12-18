// Shared vocabulary of the store migration rows (`decisions.md`, "Model
// layout"). A row's `<row>Row` module declares its durable state, its
// mechanism and its two predicates; `<row>Machine` is the same bounded
// machine around every row and calls those functions. A step is one
// action of the protocol (`attempt`), one environment delivery
// (`deliver`), a crash (`crash`), a resume (`resume`) or no change
// (`idle`), with the action's named choice.
module domain {
  /** No rule weakened: the ordinary model. */
  pure val NO_RULE = "none"

  /** The choices each action of a row may take; an unused action has only "none". */
  type Spec = {
    initial: Set[str],
    attemptChoices: Set[str],
    deliveryChoices: Set[str],
    crashChoices: Set[str],
    resumeChoices: Set[str],
  }

  /** One step of a scheduled run: the action and its choice. */
  type Step = { act: str, choice: str }
}
