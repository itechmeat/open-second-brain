// What a session keeps: two sessions, one call of each, and the processes that
// serve them one after the other. A process stops accepting for idleness, for
// a newer one (its sessions stay until they end) or to let its sessions go (a
// drain, or a call that keeps every other one waiting). `rule` names the one
// rule a control weakens (`decisions.md`).
module session {
  const rule: str
  // How many processes the environment may end by force.
  const CRASHES: int

  val SESSIONS = Set(1, 2)
  val MOST = 3
  val PROCESSES = 1.to(MOST)

  // The process that accepts, 0 between two of them.
  var accepting: int
  // Each process: "none", "serving", "stopped" (accepts nothing, still runs), "gone".
  var phase: int -> str
  // Why it stopped accepting: "", "idle", "handed", "lets-go".
  var how: int -> str
  var crashes: int
  // Each session: "new", "asking" (its hello is being answered), "open",
  // "ended", "own" (it gave a silent process up and has a server of its own);
  // the process of its connection, for "own" the one it gave up.
  var session: int -> str
  var conn: int -> int
  // One call of each session: "none", "sent" (waits for its turn), "runs",
  // "done", "left" (with a process that was given up before its turn); what the session read for it: "", "result", "lost", "not-run".
  var call: int -> str
  var read: int -> str
  // How often it was carried out and answered.
  var runs: int -> int
  var replies: int -> int
  // The process that carries it out, 0 for none.
  var at: int -> int

  def onIt(p: int): Set[int] =
    SESSIONS.filter(s => conn.get(s) == p and Set("asking", "open").contains(session.get(s)))
  def runs_(p: int): bool = p != 0 and Set("serving", "stopped").contains(phase.get(p))

  // Nobody runs yet, or the first session is open.
  action init = {
    nondet one = Set(0, 1).oneOf()
    all {
      accepting' = one, crashes' = 0,
      phase' = PROCESSES.mapBy(p => if (p == one) "serving" else "none"),
      how' = PROCESSES.mapBy(_ => ""),
      session' = SESSIONS.mapBy(s => if (s == one) "open" else "new"),
      conn' = SESSIONS.mapBy(s => if (s == one) one else 0),
      call' = SESSIONS.mapBy(_ => "none"), read' = SESSIONS.mapBy(_ => ""),
      runs' = SESSIONS.mapBy(_ => 0), replies' = SESSIONS.mapBy(_ => 0),
      at' = SESSIONS.mapBy(_ => 0),
    }
  }

  action keepProcesses = all {
    accepting' = accepting, phase' = phase, how' = how, crashes' = crashes,
  }
  action keepSessions = all { session' = session, conn' = conn }
  action keepCalls = all {
    call' = call, read' = read, runs' = runs, replies' = replies, at' = at,
  }

  // A session asks the process that accepts, or the next one, whose start
  // the other model looks at.
  action ask = {
    nondet s = SESSIONS.oneOf()
    nondet p = PROCESSES.oneOf()
    all {
      session.get(s) == "new",
      if (accepting != 0) p == accepting
        else phase.get(p) == "none" and PROCESSES.forall(q => q < p implies phase.get(q) != "none"),
      accepting' = p, phase' = phase.set(p, "serving"), how' = how, crashes' = crashes,
      session' = session.set(s, "asking"), conn' = conn.set(s, p),
      keepCalls,
    }
  }
  action welcome = {
    nondet s = SESSIONS.oneOf()
    all {
      session.get(s) == "asking", phase.get(conn.get(s)) == "serving",
      session' = session.set(s, "open"), conn' = conn,
      keepProcesses, keepCalls,
    }
  }
  // It stopped while the hello was under way: the session asks the next one.
  action refuse = {
    nondet s = SESSIONS.oneOf()
    all {
      session.get(s) == "asking", phase.get(conn.get(s)) != "serving",
      session' = session.set(s, "new"),
      conn' = conn.set(s, 0),
      keepProcesses, keepCalls,
    }
  }
  action leave = {
    nondet s = SESSIONS.oneOf()
    all {
      session.get(s) == "open", Set("none", "done").contains(call.get(s)),
      session' = session.set(s, "ended"), conn' = conn.set(s, 0),
      keepProcesses, keepCalls,
    }
  }

  // ---- a call ----

  action send = {
    nondet s = SESSIONS.oneOf()
    all {
      session.get(s) == "open", runs_(conn.get(s)), call.get(s) == "none",
      call' = call.set(s, "sent"),
      read' = read, runs' = runs, replies' = replies, at' = at,
      keepProcesses, keepSessions,
    }
  }
  // Its turn comes: one call at a time in one process.
  action carryOut = {
    nondet s = SESSIONS.oneOf()
    nondet p = PROCESSES.oneOf()
    all {
      runs_(p),
      or {
        call.get(s) == "sent" and session.get(s) == "open" and conn.get(s) == p,
        // The turn of a call that was already answered as not carried out.
        rule == "late-turn" and read.get(s) == "not-run" and phase.get(p) == "stopped" and runs.get(s) == 0,
        // The process was only silent, and reads on what it was sent.
        call.get(s) == "left" and conn.get(s) == p,
      },
      SESSIONS.forall(o => at.get(o) != p),
      call' = call.set(s, "runs"), at' = at.set(s, p),
      runs' = runs.setBy(s, n => n + 1), read' = read, replies' = replies,
      keepProcesses, keepSessions,
    }
  }
  // The work ends; its answer reaches a session that is still there.
  action finish = {
    nondet s = SESSIONS.oneOf()
    val here = session.get(s) == "open" and conn.get(s) == at.get(s) and call.get(s) == "runs"
    all {
      at.get(s) != 0, runs_(at.get(s)),
      at' = at.set(s, 0),
      call' = if (here) call.set(s, "done") else call,
      read' = if (here) read.set(s, "result") else read,
      replies' = if (here) replies.setBy(s, n => n + 1) else replies,
      runs' = runs, keepProcesses, keepSessions,
    }
  }

  // The connection ends under a session. What waited for its turn was told so
  // before; what ran is answered by the forwarder, once, and not sent again.
  action lose = {
    nondet s = SESSIONS.oneOf()
    val inFlight = Set("sent", "runs").contains(call.get(s))
    all {
      Set("asking", "open").contains(session.get(s)), phase.get(conn.get(s)) == "gone",
      session' = session.set(s, "new"), conn' = conn.set(s, 0),
      call' = if (not(inFlight)) call else call.set(s, if (rule == "sent-again") "none" else "done"),
      read' = if (inFlight and rule != "sent-again") read.set(s, "lost") else read,
      replies' = if (inFlight and rule != "sent-again") replies.setBy(s, n => n + 1) else replies,
      runs' = runs, at' = at,
      keepProcesses,
    }
  }
  // A process that runs and says nothing is given up by a session it owes an
  // answer. The session cannot know whether the call was or will be carried
  // out: it reads that, once, and goes on with a server of its own.
  action giveUp = {
    nondet s = SESSIONS.oneOf()
    all {
      session.get(s) == "open", runs_(conn.get(s)), Set("sent", "runs").contains(call.get(s)),
      session' = session.set(s, "own"), conn' = conn,
      call' = call.set(s, if (call.get(s) == "sent") "left" else "done"),
      read' = read.set(s, "lost"), replies' = replies.setBy(s, n => n + 1),
      runs' = runs, at' = at,
      keepProcesses,
    }
  }
  // A process that lets its sessions go closes a connection with no running
  // call; a call that waits for its turn is told that it was not carried out.
  action letSessionGo = {
    nondet s = SESSIONS.oneOf()
    val p = conn.get(s)
    val waits = call.get(s) == "sent"
    all {
      session.get(s) == "open", phase.get(p) == "stopped", how.get(p) == "lets-go",
      call.get(s) != "runs",
      session' = session.set(s, "new"), conn' = conn.set(s, 0),
      call' = if (waits) call.set(s, "done") else call,
      read' = if (waits) read.set(s, "not-run") else read,
      replies' = if (waits) replies.setBy(s, n => n + 1) else replies,
      runs' = runs, at' = at,
      keepProcesses,
    }
  }

  // ---- the process ----

  action stopFor(p: int, why: str): bool = all {
    phase.get(p) == "serving",
    phase' = phase.set(p, "stopped"), how' = how.set(p, why),
    accepting' = if (accepting == p) 0 else accepting, crashes' = crashes,
    keepSessions, keepCalls,
  }
  action idle = {
    nondet p = PROCESSES.oneOf()
    all {
      onIt(p) == Set() or (rule == "blind-idle" and onIt(p).forall(s => session.get(s) != "open")),
      stopFor(p, "idle"),
    }
  }
  action handOver = {
    nondet p = PROCESSES.oneOf()
    stopFor(p, "handed")
  }
  action letsGo = {
    nondet p = PROCESSES.oneOf()
    stopFor(p, "lets-go")
  }
  // It ends once nobody is on it and nothing runs in it.
  action endOfProcess = {
    nondet p = PROCESSES.oneOf()
    all {
      phase.get(p) == "stopped",
      onIt(p) == Set() or how.get(p) == "idle" or rule == "hand-over-ends",
      SESSIONS.forall(s => at.get(s) != p) or rule == "hand-over-ends",
      phase' = phase.set(p, "gone"), how' = how, accepting' = accepting, crashes' = crashes,
      at' = SESSIONS.mapBy(s => if (at.get(s) == p) 0 else at.get(s)),
      call' = call, read' = read, runs' = runs, replies' = replies,
      keepSessions,
    }
  }
  action force = {
    nondet p = PROCESSES.oneOf()
    all {
      crashes < CRASHES, runs_(p),
      crashes' = crashes + 1, phase' = phase.set(p, "gone"),
      how' = how.set(p, "forced"),
      accepting' = if (accepting == p) 0 else accepting,
      at' = SESSIONS.mapBy(s => if (at.get(s) == p) 0 else at.get(s)),
      call' = call, read' = read, runs' = runs, replies' = replies,
      keepSessions,
    }
  }

  action step = any {
    ask, welcome, refuse, leave, send, carryOut, finish, lose, giveUp, letSessionGo,
    idle, handOver, letsGo, endOfProcess, force,
  }

  // ---- what holds in every state ----

  val lostOnce = SESSIONS.forall(s => runs.get(s) <= 1 and replies.get(s) <= 1)
  val notRunIsNotRun = SESSIONS.forall(s => read.get(s) == "not-run" implies runs.get(s) == 0)
  val idleKeeps = PROCESSES.forall(p => how.get(p) == "idle" implies onIt(p) == Set())
  val keptUntilItsEnd = PROCESSES.forall(p =>
    (phase.get(p) == "gone" and how.get(p) != "forced") implies onIt(p) == Set())

  // ---- false exactly when the restricted situation is reached ----

  val neverLostAfterRun = not(SESSIONS.exists(s => read.get(s) == "lost" and runs.get(s) == 1))
  val neverToldNotRun = not(SESSIONS.exists(s =>
    read.get(s) == "not-run" and SESSIONS.exists(o => o != s and at.get(o) != 0)))
  val neverAskedWhileFree = not(PROCESSES.exists(p =>
    how.get(p) == "idle" and PROCESSES.exists(q => q != p and onIt(q) != Set())))
  val neverTwoServe = not(PROCESSES.exists(p =>
    phase.get(p) == "stopped" and how.get(p) == "handed" and onIt(p) != Set()
    and PROCESSES.exists(q => phase.get(q) == "serving" and onIt(q) != Set())))
}

module model {
  import session(rule = "none", CRASHES = 1).*
}
