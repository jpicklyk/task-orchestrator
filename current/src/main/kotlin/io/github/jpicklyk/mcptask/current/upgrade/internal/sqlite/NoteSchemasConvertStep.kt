package io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite

import io.github.jpicklyk.mcptask.current.platform.port.WriteScope
import io.github.jpicklyk.mcptask.current.upgrade.DataStep
import io.github.jpicklyk.mcptask.current.upgrade.DataStepKind
import io.github.jpicklyk.mcptask.current.upgrade.DataStepPhase

class NoteSchemasConvertStep : DataStep {
    override val name: String = NAME
    override val phase: DataStepPhase = DataStepPhase.CONFIG_CANONICALIZE
    override val kind: DataStepKind = DataStepKind.ONCE
    override val after: Set<String> = setOf("config-canonicalize")

    override suspend fun run(scope: WriteScope<*>): Int = 0

    companion object {
        const val NAME = "note-schemas-convert"
    }
}
