// Who serves: the start of the shared process of one user, code root, version
// and machine configuration. One address, one lock file that can be replaced,
// the forwarders, of which the start lock lets one start a process at a time,
// and the start of the watch service, which takes the place of a process that
// a session started. `rule` names the one rule a control weakens
// (`decisions.md`).
module start {
  const rule: str
  // How often the environment may disturb: end a process by force, have one
  // stopped while a session waits, or remove the lock file of a serving one.
  const DISTURBANCES: int

  val MOST = 3
  val PROCESSES = 1.to(MOST)

  // Which lock file lies in the folder, and who holds the lock of each; 0: nobody.
  var file: int
  var holder: int -> int
  // The process the address names, dead or alive; 0: no address.
  var address: int
  var started: int
  // Each process: "none", "starting" (with a lock file open), "holding" (the
  // lock), "alone" (nobody answered it), "serving", "stopping" (the address is
  // gone), "draining" (the same behind a call that takes long), "gone" (it
  // holds nothing any more; its calls may still end).
  var phase: int -> str
  // The lock file each opened.
  var opened: int -> int
  // The start of the watch service, 0 for none yet, and whom it asked to hand over.
  var watch: int
  var asked: Set[int]
  // The session at the start lock, or the next one: "new", "waiting" for the
  // process `child` it started, "served", "own" (a server of its own).
  var session: str
  var child: int
  var disturbed: int
  // The start of the watch service left and no watch service was there.
  var unwatched: bool

  def is(p: int, at: str): bool = p != 0 and phase.get(p) == at
  val answers = is(address, "serving")

  // Nothing runs, a process that a session started serves already, or the
  // start of the watch service has just opened the lock file.
  action init = {
    nondet at = Set("none", "serving", "starting").oneOf()
    val first = if (at == "none") 0 else 1
    val serves = if (at == "serving") 1 else 0
    all {
      file' = 0, holder' = Map(0 -> serves, 1 -> 0), address' = serves, started' = first,
      phase' = PROCESSES.mapBy(p => if (p == 1) at else "none"),
      opened' = PROCESSES.mapBy(_ => 0), watch' = first - serves, asked' = Set(),
      session' = "new", child' = 0, disturbed' = 0, unwatched' = false,
    }
  }

  action keepLocks = all { file' = file, holder' = holder }
  action keepSession = all { session' = session, child' = child }
  action keepStarts = all { started' = started, watch' = watch, opened' = opened }
  action keepWatch = all { asked' = asked, unwatched' = unwatched }

  action disturb(really: bool): bool = all {
    not(really) or disturbed < DISTURBANCES,
    disturbed' = if (really) disturbed + 1 else disturbed,
  }

  // ---- the forwarder ----

  action connect = all {
    session != "own", session != "served", answers,
    session' = "served", child' = 0,
    keepLocks, keepStarts, keepWatch,
    address' = address, phase' = phase, disturbed' = disturbed,
  }
  // The process of a served session went, or another session comes.
  action nextSession = all {
    session == "served", not(answers),
    session' = "new", child' = 0,
    keepLocks, keepStarts, keepWatch,
    address' = address, phase' = phase, disturbed' = disturbed,
  }
  // Its process serves no more: it ended, or it stopped accepting.
  val childOver = Set("stopping", "draining", "gone").exists(at => is(child, at))
  // Nobody answers: it starts a process, and the next one when that one is over.
  action spawn = all {
    started < MOST, not(answers),
    session == "new" or (session == "waiting" and childOver and rule != "one-start"),
    session' = "waiting", child' = started + 1,
    started' = started + 1, watch' = watch, opened' = opened.set(started + 1, file),
    phase' = phase.set(started + 1, "starting"),
    keepLocks, keepWatch, address' = address, disturbed' = disturbed,
  }
  // Nothing comes any more: no start that has the lock or will get it, and no
  // further one by the forwarder. The budget runs out, and the session takes a
  // server of its own.
  def letsGo(p: int): bool = p == 0 or (is(p, "stopping")
    or (is(p, "draining") and rule != "drain-holds-lock"))
  val coming = PROCESSES.exists(p => is(p, "holding") or is(p, "alone")
    or (is(p, "starting") and letsGo(holder.get(opened.get(p)))))
  action ownServer = all {
    session == "waiting", not(answers), not(coming),
    not(childOver) or rule == "one-start",
    session' = "own", child' = child,
    keepLocks, keepStarts, keepWatch,
    address' = address, phase' = phase, disturbed' = disturbed,
  }

  // ---- the start of a process ----

  // The start of the watch service, by its unit or by hand.
  action startWatch = all {
    started < MOST, watch == 0,
    started' = started + 1, watch' = started + 1, opened' = opened.set(started + 1, file),
    phase' = phase.set(started + 1, "starting"),
    keepLocks, keepSession, keepWatch, address' = address, disturbed' = disturbed,
  }

  // Locked, and still the file that lies in the folder; else it opens again.
  action takeLock = {
    nondet p = PROCESSES.oneOf()
    val mine = opened.get(p) == file or rule == "any-file"
    all {
      is(p, "starting"), holder.get(opened.get(p)) == 0,
      file' = file, holder' = if (mine) holder.set(opened.get(p), p) else holder,
      phase' = if (mine) phase.set(p, "holding") else phase,
      opened' = if (mine) opened else opened.set(p, file),
      started' = started, watch' = watch,
      keepSession, keepWatch, address' = address, disturbed' = disturbed,
    }
  }

  // It looks at the address, with the lock or beside a held one. Somebody
  // answers: a session's start leaves; that of the watch service asks him to
  // hand over, unless he is the watch service. Nobody answers and it has the
  // lock: it is alone.
  action look = {
    nondet p = PROCESSES.oneOf()
    val holds = is(p, "holding")
    val met = answers and not(holds and rule == "no-question")
    val other = p == watch and address != watch
    val asks = met and other and (rule != "asks-once" or holds or asked == Set())
    val leaves = not(asks) and (met or not(holds))
    all {
      holds or (is(p, "starting") and holder.get(opened.get(p)) != 0),
      holds or met or rule == "start-leaves",
      phase' = if (asks) phase.set(address, "stopping")
        else phase.set(p, if (leaves) "gone" else "alone"),
      address' = if (asks) 0 else address,
      asked' = if (asks) asked.union(Set(address)) else asked,
      unwatched' = (unwatched or (leaves and other)),
      file' = file, holder' = if (leaves and holds) holder.set(opened.get(p), 0) else holder,
      keepSession, keepStarts, disturbed' = disturbed,
    }
  }
  // An address left behind goes, and it listens.
  action listen = {
    nondet p = PROCESSES.oneOf()
    all {
      is(p, "alone"),
      phase' = phase.set(p, "serving"), address' = p,
      keepLocks, keepSession, keepStarts, keepWatch, disturbed' = disturbed,
    }
  }

  // ---- a process that serves ----

  // It stops accepting: idle for ten minutes, or asked to by an update, a
  // signal or itself, perhaps while a call runs that takes long.
  action stop = {
    nondet p = PROCESSES.oneOf()
    nondet how = Set("stopping", "draining").oneOf()
    all {
      is(p, "serving"),
      phase' = phase.set(p, how), address' = if (address == p) 0 else address,
      disturb(session == "waiting"),
      keepLocks, keepSession, keepStarts, keepWatch,
    }
  }
  // The watch module has stopped: the lock goes.
  action letGo = {
    nondet p = PROCESSES.oneOf()
    all {
      p != 0, letsGo(p),
      phase' = phase.set(p, "gone"),
      file' = file, holder' = holder.set(opened.get(p), 0),
      keepSession, keepStarts, keepWatch, address' = address, disturbed' = disturbed,
    }
  }
  // The last session of a process that gave up its address ends, and the
  // process with it. By then the address may be another one's: it is left
  // alone, so only the control has this step.
  action clearAddress = {
    nondet p = PROCESSES.oneOf()
    all {
      rule == "end-clears", is(p, "gone"), address != 0, address != p,
      address' = 0,
      keepLocks, keepSession, keepStarts, keepWatch,
      phase' = phase, disturbed' = disturbed,
    }
  }

  // ---- the environment ----

  // Ended by force at any point: the system lets its lock go.
  action force = {
    nondet p = PROCESSES.oneOf()
    all {
      not(is(p, "none")), not(is(p, "gone")),
      phase' = phase.set(p, "gone"),
      file' = file, holder' = if (holder.get(opened.get(p)) == p) holder.set(opened.get(p), 0) else holder,
      disturb(true),
      keepSession, keepStarts, keepWatch, address' = address,
    }
  }
  // The lock file goes: a cleaner of old files while a process serves, or an
  // update that holds the lock of a key nobody uses.
  action removeLockFile = all {
    file == 0,
    answers or (holder.get(0) == 0 and session != "waiting"),
    file' = 1, holder' = holder,
    disturb(answers),
    keepSession, keepStarts, keepWatch, address' = address, phase' = phase,
  }

  action step = any {
    connect, nextSession, spawn, ownServer, startWatch, takeLock, look, listen,
    stop, letGo, clearAddress, force, removeLockFile,
  }

  // ---- what holds in every state ----

  // Accepts, or found itself alone and is about to.
  val oneAccepting = PROCESSES.filter(p => is(p, "alone") or is(p, "serving")).size() <= 1
  val servesAtAddress = PROCESSES.forall(p => is(p, "serving") implies address == p)
  val noOwnServer = session != "own"
  val watchKept = not(unwatched)

  // ---- false exactly when the restricted situation is reached ----

  val neverSecondLockFile = not(file == 1 and address != 0
    and PROCESSES.exists(p => is(p, "holding") and p != address))
  val neverServesAfterEnd = not(answers and asked.exists(p => is(p, "gone")))
  val neverBesideDraining = not(PROCESSES.exists(p => is(p, "draining")) and is(child, "starting"))
  val neverChildGone = not(session == "waiting" and is(child, "gone"))
  val neverAskedTwice = not(is(watch, "starting") and asked != Set() and answers and address != watch)
}

module model {
  import start(rule = "none", DISTURBANCES = 1).*
}
