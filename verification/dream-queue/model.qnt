// The protocol of a late answer in Open Second Brain: one item of the dream
// work queue, the one rule it was written from, and the passes of one device
// that apply its accepted answer. The rule can be made private or removed at
// any time, also between two writes of a pass and while no process runs. A
// pass can stop between any two of its steps and a later one starts again.
// The note and the applied record are two writes (`decisions.md`).

module lateAnswer {
  pure val THERE = "there"
  pure val PRIVATE = "private"
  pure val GONE = "gone"
  pure val NONE = "none"

  pure val NO_RULE = "none"
  pure val SKIP_RECHECK = "skipRecheck"
  pure val RECORD_BEFORE_NOTE = "recordBeforeNote"
  pure val KEEP_WRITTEN_NOTE = "keepWrittenNote"

  type Step = { act: str }
}

module machine {
  import lateAnswer.* from "./model"

  const rule: str
  const guided: bool
  const SCHEDULE: List[Step]

  /** The rule now: there, private or gone. */
  var source: str
  /** Whether the rule is or was private; a retired rule keeps it. */
  var reserved: bool
  /** The item: waiting, accepted, finished or closed. */
  var work: str
  /** Whether the item was asked as private work. */
  var itemPrivate: bool
  /** Applied records of the item. */
  var records: int
  /** Notes of the item. */
  var notes: int
  var notePrivate: bool
  /** The rule as it was when the apply that wrote the note began. */
  var noteFrom: str
  /** The rule as it was at that write. */
  var noteAt: str
  /** The rule as it was when the latest apply began. */
  var began: str
  /** The latest pass: none, begun, noted, recorded (the weakened order only) or done. */
  var pass: str
  /** Whether the device's process runs. */
  var up: bool
  /** Whether the note was ever written as shared. */
  var onceShared: bool
  /** Whether a pass ever stopped between the note and its record. */
  var stoppedAfterNote: bool
  var idx: int
  var act: str

  val running = Set("begun", "noted", "recorded").contains(pass)

  val applyFresh = noteFrom != GONE

  val applyOnce = running or and {
    notes <= 1,
    records <= 1,
    (work == "finished") iff (records == 1),
    (work == "finished") implies (notes == 1),
    (work == "closed") implies (source == GONE),
    (pass == "done" and source == THERE) implies (work == "finished"),
  }

  val privateNote =
    (pass == "done" and work == "finished" and began == PRIVATE) implies notePrivate

  // An apply began over an accepted answer whose rule was gone.
  val goneAtApplyUnreached = began != GONE

  // A pass stopped between the note and the record, and a later one finished the item.
  val finishedAgainUnreached = not(work == "finished" and notes == 1 and stoppedAfterNote)

  // The note stood there as shared when the rule became private, and a pass finished the item.
  val sharedBeforeUnreached =
    not(work == "finished" and pass == "done" and began == PRIVATE and onceShared)

  // The limit: the rule was there when the apply began and gone when the note was written.
  val removedBetweenUnreached = not(noteFrom == THERE and noteAt == GONE)

  action init = all {
    source' = THERE,
    reserved' = false,
    work' = "waiting",
    itemPrivate' = false,
    records' = 0,
    notes' = 0,
    notePrivate' = false,
    noteFrom' = NONE,
    noteAt' = NONE,
    began' = NONE,
    pass' = NONE,
    up' = true,
    onceShared' = false,
    stoppedAfterNote' = false,
    idx' = 0,
    act' = "init",
  }

  /** The item is taken and answered: its input is read again on the way, as it is now. */
  action accept = {
    all {
      not(guided) or SCHEDULE[idx].act == "accept",
      up,
      not(running),
      work == "waiting",
      source' = source,
      reserved' = reserved,
      work' = if (source == GONE) "closed" else "accepted",
      itemPrivate' = (itemPrivate or source == PRIVATE),
      records' = records,
      notes' = notes,
      notePrivate' = notePrivate,
      noteFrom' = noteFrom,
      noteAt' = noteAt,
      began' = began,
      pass' = pass,
      up' = up,
      onceShared' = onceShared,
      stoppedAfterNote' = stoppedAfterNote,
      idx' = if (guided) idx + 1 else idx,
      act' = "accept",
    }
  }

  action makePrivate = {
    all {
      not(guided) or SCHEDULE[idx].act == "makePrivate",
      source == THERE,
      source' = PRIVATE,
      reserved' = true,
      work' = work,
      itemPrivate' = itemPrivate,
      records' = records,
      notes' = notes,
      notePrivate' = notePrivate,
      noteFrom' = noteFrom,
      noteAt' = noteAt,
      began' = began,
      pass' = pass,
      up' = up,
      onceShared' = onceShared,
      stoppedAfterNote' = stoppedAfterNote,
      idx' = if (guided) idx + 1 else idx,
      act' = "makePrivate",
    }
  }

  action remove = {
    all {
      not(guided) or SCHEDULE[idx].act == "remove",
      source != GONE,
      source' = GONE,
      reserved' = reserved,
      work' = work,
      itemPrivate' = itemPrivate,
      records' = records,
      notes' = notes,
      notePrivate' = notePrivate,
      noteFrom' = noteFrom,
      noteAt' = noteAt,
      began' = began,
      pass' = pass,
      up' = up,
      onceShared' = onceShared,
      stoppedAfterNote' = stoppedAfterNote,
      idx' = if (guided) idx + 1 else idx,
      act' = "remove",
    }
  }

  /** A pass reaches the accepted answer and reads its input again. */
  action beginApply = {
    val refused = source == GONE and rule != SKIP_RECHECK
    all {
      not(guided) or SCHEDULE[idx].act == "beginApply",
      up,
      not(running),
      work == "accepted",
      source' = source,
      reserved' = reserved,
      work' = if (refused) "closed" else work,
      itemPrivate' = itemPrivate,
      records' = records,
      notes' = notes,
      notePrivate' = notePrivate,
      noteFrom' = noteFrom,
      noteAt' = noteAt,
      began' = source,
      pass' = if (refused) "done" else "begun",
      up' = up,
      onceShared' = onceShared,
      stoppedAfterNote' = stoppedAfterNote,
      idx' = if (guided) idx + 1 else idx,
      act' = "beginApply",
    }
  }

  /** The note is written, unless the work's note is there with the privacy it needs. */
  action writeNote = {
    val needsPrivate = itemPrivate or reserved
    val present = notes > 0
    val writes =
      not(present) or (needsPrivate and not(notePrivate) and rule != KEEP_WRITTEN_NOTE)
    all {
      not(guided) or SCHEDULE[idx].act == "writeNote",
      pass == (if (rule == RECORD_BEFORE_NOTE) "recorded" else "begun"),
      source' = source,
      reserved' = reserved,
      work' = work,
      itemPrivate' = itemPrivate,
      records' = records,
      notes' = if (present) notes else notes + 1,
      notePrivate' = if (writes) needsPrivate else notePrivate,
      noteFrom' = if (writes) began else noteFrom,
      noteAt' = if (writes) source else noteAt,
      began' = began,
      pass' = if (rule == RECORD_BEFORE_NOTE) "done" else "noted",
      up' = up,
      onceShared' = (onceShared or (writes and not(needsPrivate))),
      stoppedAfterNote' = stoppedAfterNote,
      idx' = if (guided) idx + 1 else idx,
      act' = "writeNote",
    }
  }

  action writeRecord = {
    all {
      not(guided) or SCHEDULE[idx].act == "writeRecord",
      pass == (if (rule == RECORD_BEFORE_NOTE) "begun" else "noted"),
      source' = source,
      reserved' = reserved,
      work' = "finished",
      itemPrivate' = itemPrivate,
      records' = records + 1,
      notes' = notes,
      notePrivate' = notePrivate,
      noteFrom' = noteFrom,
      noteAt' = noteAt,
      began' = began,
      pass' = if (rule == RECORD_BEFORE_NOTE) "recorded" else "done",
      up' = up,
      onceShared' = onceShared,
      stoppedAfterNote' = stoppedAfterNote,
      idx' = if (guided) idx + 1 else idx,
      act' = "writeRecord",
    }
  }

  /** The process is lost; what it wrote stays. */
  action crash = {
    all {
      not(guided) or SCHEDULE[idx].act == "crash",
      up,
      source' = source,
      reserved' = reserved,
      work' = work,
      itemPrivate' = itemPrivate,
      records' = records,
      notes' = notes,
      notePrivate' = notePrivate,
      noteFrom' = noteFrom,
      noteAt' = noteAt,
      began' = began,
      pass' = NONE,
      up' = false,
      onceShared' = onceShared,
      stoppedAfterNote' = (stoppedAfterNote or pass == "noted"),
      idx' = if (guided) idx + 1 else idx,
      act' = "crash",
    }
  }

  action restart = {
    all {
      not(guided) or SCHEDULE[idx].act == "restart",
      not(up),
      source' = source,
      reserved' = reserved,
      work' = work,
      itemPrivate' = itemPrivate,
      records' = records,
      notes' = notes,
      notePrivate' = notePrivate,
      noteFrom' = noteFrom,
      noteAt' = noteAt,
      began' = began,
      pass' = pass,
      up' = true,
      onceShared' = onceShared,
      stoppedAfterNote' = stoppedAfterNote,
      idx' = if (guided) idx + 1 else idx,
      act' = "restart",
    }
  }

  action step = any {
    accept, makePrivate, remove, beginApply, writeNote, writeRecord, crash, restart,
  }
}

module model {
  import lateAnswer.* from "./model"
  import machine(rule = NO_RULE, guided = false, SCHEDULE = []).*
}
