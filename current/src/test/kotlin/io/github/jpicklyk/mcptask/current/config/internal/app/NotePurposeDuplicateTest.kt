package io.github.jpicklyk.mcptask.current.config.internal.app

import ch.qos.logback.classic.Level
import ch.qos.logback.classic.Logger
import ch.qos.logback.classic.spi.ILoggingEvent
import ch.qos.logback.core.read.ListAppender
import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ConfigDocumentParser
import io.github.jpicklyk.mcptask.current.config.ConfigLayer
import io.github.jpicklyk.mcptask.current.config.ConfigSource
import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.config.GlobalConfigSource
import io.github.jpicklyk.mcptask.current.config.LayerBackedGlobalLookup
import io.github.jpicklyk.mcptask.current.config.ParseMode
import io.github.jpicklyk.mcptask.current.config.internal.wire.NetworkntConfigStructuralValidator
import io.github.jpicklyk.mcptask.current.config.internal.wire.YamlConfigDocumentParser
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.schema.NotePurpose
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.slf4j.LoggerFactory
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

/**
 * The duplicate-purpose warning and the first-declaration rule (item cbe6345d, decision 0015).
 *
 * Oracle: two notes of one resolved schema with the same purpose and the same owning seat (a null owner is a value) are a
 * duplicate: one WARN per group when the schema resolves, one `validate` warning at `/work_item_schemas/<name>`, never an
 * error, and no note dropped. A different owning seat is not a duplicate. A key's purpose comes from its first declaration.
 */
class NotePurposeDuplicateTest {
    private val appender = ListAppender<ILoggingEvent>()

    // The resolver keeps this logger category for existing WARN consumers.
    private val logger =
        LoggerFactory.getLogger("io.github.jpicklyk.mcptask.current.application.api.ToolExecutionContext") as Logger

    @BeforeEach
    fun attach() {
        appender.start()
        logger.addAppender(appender)
    }

    @AfterEach
    fun detach() {
        logger.detachAppender(appender)
    }

    private fun parse(yaml: String): ConfigDocument =
        assertIs<ConfigDocumentParser.Outcome.Parsed>(
            YamlConfigDocumentParser.parse(yaml, warnOnMissingSchemas = false, mode = ParseMode.STRICT)
        ).document

    private fun layered(yaml: String): LayeredConfig =
        LayeredConfig(UUID.randomUUID(), null, LayerBackedGlobalLookup(ConfigLayer(parse(yaml), "fp", ConfigSource.GLOBAL)))

    private fun resolve(
        yaml: String,
        type: String,
        traits: List<String> = emptyList()
    ): List<NoteSchemaEntry> {
        val config = layered(yaml)
        val base = checkNotNull(config.resolveTypeSchema(type)) { "type $type resolves" }.schema
        return TraitResolver(config).mergeSchema(base, traits, "item-1").notes
    }

    private fun purposeWarns(): List<String> =
        appender.list.filter { it.level == Level.WARN && it.formattedMessage.contains("share the purpose") }.map { it.formattedMessage }

    private val twoReviewerRegisters =
        """
        work_item_schemas:
          t:
            seats:
              - { name: reviewer, phase: review }
            notes:
              - { key: reg-a, role: review, seat: reviewer, purpose: findings-register }
              - { key: reg-b, role: review, seat: reviewer, purpose: findings-register }
        """.trimIndent() + "\n"

    @Test
    fun `S11 two notes with one purpose and owner in a schema with no traits give one WARN naming both keys, notes unchanged`() {
        val notes = resolve(twoReviewerRegisters, "t")

        assertEquals(listOf("reg-a", "reg-b"), notes.map { it.key })
        val warns = purposeWarns()
        assertEquals(1, warns.size, "$warns")
        assertTrue(warns.single().contains("reg-a") && warns.single().contains("reg-b"), warns.single())
        assertTrue(warns.single().contains("findings-register") && warns.single().contains("reviewer"), warns.single())
    }

    @Test
    fun `S12 different owning seats give no WARN`() {
        val yaml =
            """
            work_item_schemas:
              t:
                seats:
                  - { name: planner, phase: queue }
                notes:
                  - { key: plan-carry, role: queue, seat: planner, purpose: carry-in-dispositions }
                  - { key: late-carry, role: work, seat: orchestrator, purpose: carry-in-dispositions }
            """.trimIndent() + "\n"

        resolve(yaml, "t")

        assertEquals(emptyList(), purposeWarns())
    }

    @Test
    fun `S13 a base note and an item-trait note with the same purpose and owner give a WARN`() {
        val yaml =
            """
            work_item_schemas:
              t:
                seats:
                  - { name: implementer, phase: work, enters: true }
                notes:
                  - { key: record, role: work, seat: orchestrator, purpose: closure-record }
            traits:
              extra:
                notes:
                  - { key: record-2, role: work, seat: orchestrator, purpose: closure-record }
            """.trimIndent() + "\n"

        val notes = resolve(yaml, "t", listOf("extra"))

        assertEquals(listOf("record", "record-2"), notes.map { it.key })
        assertEquals(1, purposeWarns().size, "${purposeWarns()}")
    }

    @Test
    fun `S14 a seat-less schema with two unowned notes of one purpose gives a WARN`() {
        val yaml =
            """
            work_item_schemas:
              t:
                notes:
                  - { key: g1, role: queue, purpose: goal }
                  - { key: g2, role: queue, purpose: goal }
            """.trimIndent() + "\n"

        resolve(yaml, "t")

        val warns = purposeWarns()
        assertEquals(1, warns.size, "$warns")
        assertTrue(warns.single().contains("unowned"), warns.single())
    }

    private fun validate(yaml: String) =
        ConfigValidator(NetworkntConfigStructuralValidator(), GlobalConfigSource { null })
            .validate(yaml, YamlConfigDocumentParser, ConfigScope.ROOT)

    @Test
    fun `S15 validate warns at the schema path and never errors, with and without default traits, and is silent when clean`() {
        val plain = validate(twoReviewerRegisters)
        assertEquals(emptyList(), plain.errors)
        assertEquals(listOf("/work_item_schemas/t"), plain.warnings.map { it.path }, "${plain.warnings}")

        val viaTrait =
            validate(
                """
                work_item_schemas:
                  t:
                    default_traits: [extra]
                    notes:
                      - { key: g1, role: queue, purpose: goal }
                traits:
                  extra:
                    notes:
                      - { key: g2, role: queue, purpose: goal }
                """.trimIndent() + "\n"
            )
        assertEquals(emptyList(), viaTrait.errors)
        assertEquals(listOf("/work_item_schemas/t"), viaTrait.warnings.map { it.path }, "${viaTrait.warnings}")

        val clean =
            validate(
                """
                work_item_schemas:
                  t:
                    notes:
                      - { key: g1, role: queue, purpose: goal }
                      - { key: f1, role: queue, purpose: finding }
                """.trimIndent() + "\n"
            )
        assertEquals(emptyList(), clean.errors)
        assertEquals(emptyList(), clean.warnings)
    }

    @Test
    fun `S16 a key's purpose comes from its first declaration`() {
        val none =
            """
            work_item_schemas:
              t:
                default_traits: [extra]
                notes:
                  - { key: g, role: queue }
            traits:
              extra:
                notes:
                  - { key: g, role: queue, purpose: goal }
            """.trimIndent() + "\n"
        assertEquals(listOf(null), resolve(none, "t").map { it.purpose })

        val first =
            """
            work_item_schemas:
              t:
                default_traits: [extra]
                notes:
                  - { key: g, role: queue, purpose: goal }
            traits:
              extra:
                notes:
                  - { key: g, role: queue, purpose: finding, required: true }
            """.trimIndent() + "\n"
        val merged = resolve(first, "t").single()
        assertEquals(NotePurpose.GOAL, merged.purpose)
        assertTrue(merged.required, "required is still the union")
    }
}
