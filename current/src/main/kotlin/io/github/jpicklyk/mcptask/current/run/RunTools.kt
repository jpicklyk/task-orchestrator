package io.github.jpicklyk.mcptask.current.run

import io.github.jpicklyk.mcptask.current.platform.tool.OpsToolSpec
import io.github.jpicklyk.mcptask.current.platform.tool.SelectToolSpec
import io.github.jpicklyk.mcptask.current.platform.tool.ToolProfile
import io.github.jpicklyk.mcptask.current.run.internal.wire.RunsWriteCodec
import io.github.jpicklyk.mcptask.current.run.internal.wire.decisionsAckOp
import io.github.jpicklyk.mcptask.current.run.internal.wire.decisionsAnswerOp
import io.github.jpicklyk.mcptask.current.run.internal.wire.decisionsDelegateOp
import io.github.jpicklyk.mcptask.current.run.internal.wire.decisionsEscalateOp
import io.github.jpicklyk.mcptask.current.run.internal.wire.decisionsListSelect
import io.github.jpicklyk.mcptask.current.run.internal.wire.decisionsRaiseOp
import io.github.jpicklyk.mcptask.current.run.internal.wire.decisionsWithdrawOp
import io.github.jpicklyk.mcptask.current.run.internal.wire.runsAssignOp
import io.github.jpicklyk.mcptask.current.run.internal.wire.runsCloseOp
import io.github.jpicklyk.mcptask.current.run.internal.wire.runsEndSeatOp
import io.github.jpicklyk.mcptask.current.run.internal.wire.runsFrontierSelect
import io.github.jpicklyk.mcptask.current.run.internal.wire.runsGetSelect
import io.github.jpicklyk.mcptask.current.run.internal.wire.runsListSelect
import io.github.jpicklyk.mcptask.current.run.internal.wire.runsLogOp
import io.github.jpicklyk.mcptask.current.run.internal.wire.runsMarkOp
import io.github.jpicklyk.mcptask.current.run.internal.wire.runsOpenOp
import io.github.jpicklyk.mcptask.current.run.internal.wire.runsPauseOp
import io.github.jpicklyk.mcptask.current.run.internal.wire.runsReissueOp
import io.github.jpicklyk.mcptask.current.run.internal.wire.runsResumeOp
import io.github.jpicklyk.mcptask.current.run.internal.wire.runsSeatsSelect
import io.github.jpicklyk.mcptask.current.run.internal.wire.runsUpdateOp
import kotlinx.serialization.json.JsonObject

/** The run slice's contribution to the tool registry: the `runs_read` and `runs_write` tools and the `decisions_read` and `decisions_write` tools. */
object RunTools {
    /** The `runs_read` tool name. */
    const val RUNS_READ = "runs_read"

    /** The `runs_write` tool name. */
    const val RUNS_WRITE = "runs_write"

    /** The `decisions_read` tool name. */
    const val DECISIONS_READ = "decisions_read"

    /** The `decisions_write` tool name. */
    const val DECISIONS_WRITE = "decisions_write"

    /**
     * The runs_read tool: one run, a filtered page of runs, a run's seats or a run's frontier. Orchestration and director
     * profiles (seats: orchestration only). The shared description is the full (REST) form; the director profile gets its
     * own, naming only the selects it serves.
     */
    fun read(): SelectToolSpec =
        SelectToolSpec(
            name = RUNS_READ,
            description =
                "Read runs, the bounded budgeted passes over a set of items. select: get (one run), list (runs, newest " +
                    "first), seats (a run's seat assignments) or frontier (ready, in-flight and waiting members). A run is " +
                    "outside the call scope when its root is.",
            profileDescriptions =
                mapOf(
                    ToolProfile.DIRECTOR to
                        "Read runs, the bounded budgeted passes over a set of items. select: get (one run), list (runs, " +
                        "newest first) or frontier (ready, in-flight and waiting members). A run is outside the call scope " +
                        "when its root is."
                ),
            selects =
                listOf(
                    runsGetSelect,
                    runsListSelect,
                    runsSeatsSelect,
                    runsFrontierSelect
                )
        )

    /**
     * The runs_write tool: open, update, close, pause, resume, reissue and mark runs, and assign and end seats. Every op
     * needs the runs capability. mark and log are REST-only (they are on no MCP profile); pause, resume and reissue are director ops;
     * open, update, assign and end_seat are orchestration ops; close is on both profiles. The shared description is the
     * full (REST) form; each MCP profile gets its own, naming only the ops it serves.
     */
    fun write(): OpsToolSpec<JsonObject> =
        OpsToolSpec(
            name = RUNS_WRITE,
            description =
                "Open, update, close, pause, resume, reissue and mark runs, log guard events; assign and end seats. Each op needs " +
                    "the runs capability and a root in scope. close: run token, director or a human; update, assign: run token; " +
                    "end_seat: the seat's own token; pause, resume and reissue: director or human only; mark, log: REST only. " +
                    "Result: the run (close adds snapshot, mark adds marked).",
            profileDescriptions =
                mapOf(
                    ToolProfile.ORCHESTRATION to
                        "Open, update and close runs; assign and end seats. Each op needs the runs capability and a root " +
                        "in scope. close: run token, director or a human; update, assign: run token; end_seat: the seat's " +
                        "own token. Result: the run (close adds snapshot).",
                    ToolProfile.DIRECTOR to
                        "Close, pause, resume and reissue runs. Each op needs the runs capability and a root in scope. " +
                        "close: run token, director or a human; pause, resume and reissue: director or human only. " +
                        "Result: the run (close adds snapshot)."
                ),
            ops =
                listOf(
                    runsOpenOp,
                    runsUpdateOp,
                    runsCloseOp,
                    runsPauseOp,
                    runsResumeOp,
                    runsReissueOp,
                    runsMarkOp,
                    runsAssignOp,
                    runsEndSeatOp,
                    runsLogOp
                ),
            codec = RunsWriteCodec,
            element = { it }
        )

    /**
     * The decisions_read tool: the decision inbox, one `list` select. Orchestration and director profiles; the shared description is
     * the full (REST) form.
     */
    fun decisionsRead(): SelectToolSpec =
        SelectToolSpec(
            name = DECISIONS_READ,
            description =
                "Read decisions, the questions raised for an answer. select: list (decisions, newest first, with the " +
                    "decision classes in force on their roots). A decision is outside the call scope when its root is.",
            selects = listOf(decisionsListSelect)
        )

    /**
     * The decisions_write tool: raise, ack, delegate, escalate, answer and withdraw decisions. raise, delegate and withdraw
     * are orchestration ops; ack, delegate, escalate, answer and withdraw are director ops. The shared description is the
     * full (REST) form; each MCP profile gets its own, naming only the ops it serves.
     */
    fun decisionsWrite(): OpsToolSpec<JsonObject> =
        OpsToolSpec(
            name = DECISIONS_WRITE,
            description =
                "Raise, ack, delegate, escalate, answer and withdraw decisions. Each op needs a root in scope and the runs " +
                    "capability (ack, answer, delegate, escalate: decide). Only the answerers of a decision's class ack, " +
                    "answer, delegate or escalate it; withdraw: its raiser or the run token of its run. Result: the decision.",
            profileDescriptions =
                mapOf(
                    ToolProfile.ORCHESTRATION to
                        "Raise, delegate and withdraw decisions. Each op needs a root in scope and the runs capability " +
                        "(delegate: decide). Only the answerers of a decision's class delegate it; withdraw: its raiser or " +
                        "the run token of its run. Result: the decision.",
                    ToolProfile.DIRECTOR to
                        "Ack, delegate, escalate, answer and withdraw decisions. Each op needs a root in scope and the " +
                        "decide capability (withdraw: runs). Only the answerers of a decision's class ack, answer or " +
                        "delegate it; the director also escalates a human-only decision. Result: the decision."
                ),
            ops =
                listOf(
                    decisionsRaiseOp,
                    decisionsAckOp,
                    decisionsDelegateOp,
                    decisionsEscalateOp,
                    decisionsAnswerOp,
                    decisionsWithdrawOp
                ),
            codec = RunsWriteCodec,
            element = { it }
        )
}
