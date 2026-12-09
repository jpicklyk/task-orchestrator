package io.github.jpicklyk.mcptask.current.upgrade.internal.app.steps

import io.github.jpicklyk.mcptask.current.config.ConfigService
import io.github.jpicklyk.mcptask.current.platform.port.WriteScope
import io.github.jpicklyk.mcptask.current.upgrade.DataStep
import io.github.jpicklyk.mcptask.current.upgrade.DataStepKind
import io.github.jpicklyk.mcptask.current.upgrade.DataStepPhase

/**
 * Converts every stored config version whose canonical form still carries the `note_schemas` section, removed in 5.0,
 * to `work_item_schemas`, so the parser no longer reads the old form and items pinned to such a version stay readable
 * ([ConfigService.convertLegacyNoteSchemas] holds the conversion). Runs once, after `config-canonicalize` has filled the
 * rows a 3.x upgrade left without a canonical form, over both scopes and every version.
 */
class NoteSchemasConvertStep(
    private val configService: ConfigService
) : DataStep {
    override val name: String = "note-schemas-convert"
    override val phase: DataStepPhase = DataStepPhase.CONFIG_CANONICALIZE
    override val kind: DataStepKind = DataStepKind.ONCE
    override val after: Set<String> = setOf("config-canonicalize")

    override suspend fun run(scope: WriteScope<*>): Int = configService.convertLegacyNoteSchemas()
}
