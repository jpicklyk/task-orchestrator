package io.github.jpicklyk.mcptask.current.model.schema

/**
 * The job a note does for the tool's code (`purpose` on a note entry; glossary: "Note purpose"; decision 0015).
 * A closed list the plugin owns and the server publishes: code finds a note by its purpose, never by its key. The
 * server parses, validates and serves the field and never acts on it.
 *
 * The first nine are the tool's own mechanisms; [GOAL], [FINDING] and [RULING] serve the entry skills.
 *
 * @property wire the exact config and wire spelling.
 */
enum class NotePurpose(
    val wire: String
) {
    CLOSURE_RECORD("closure-record"),
    DISPATCH_PROVENANCE("dispatch-provenance"),
    FINDINGS_REGISTER("findings-register"),
    FINDING_DISPOSITIONS("finding-dispositions"),
    FIX_CYCLE_RULINGS("fix-cycle-rulings"),
    TEST_PLAN("test-plan"),
    CARRY_IN_DISPOSITIONS("carry-in-dispositions"),
    RUN_POINTER("run-pointer"),
    SHIP_RECORD("ship-record"),
    GOAL("goal"),
    FINDING("finding"),
    RULING("ruling");

    companion object {
        /** Parses a config string; exact, case-sensitive match on [wire]. */
        fun fromConfigString(value: String): NotePurpose? = entries.find { it.wire == value }
    }
}

/**
 * Notes of one resolved schema that declare the same [purpose] and have the same [owningSeat] (null: unowned).
 * [keys] are in schema order, at least two.
 */
data class PurposeDuplicate(
    val purpose: NotePurpose,
    val owningSeat: String?,
    val keys: List<String>
)
