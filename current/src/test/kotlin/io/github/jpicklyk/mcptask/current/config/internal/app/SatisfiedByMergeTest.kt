package io.github.jpicklyk.mcptask.current.config.internal.app

import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.config.GlobalConfigSource
import io.github.jpicklyk.mcptask.current.config.internal.wire.CfgKit
import io.github.jpicklyk.mcptask.current.config.internal.wire.NetworkntConfigStructuralValidator
import io.github.jpicklyk.mcptask.current.config.internal.wire.YamlConfigDocumentParser
import io.github.jpicklyk.mcptask.current.interfaces.api.v1.events.EventLogRig
import io.github.jpicklyk.mcptask.current.interfaces.shared.tools.items.make
import io.github.jpicklyk.mcptask.current.interfaces.shared.tools.items.str
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.test.advanceTool
import io.github.jpicklyk.mcptask.current.test.callTool
import io.github.jpicklyk.mcptask.current.test.errorAt
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import io.github.jpicklyk.mcptask.current.test.transitionOp
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.extension.RegisterExtension
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Path
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * A key declared twice, once with `satisfied_by` (item 878c41a5, AC 7): whichever declaration carries it, the merged
 * entry keeps it and is required, so a plain declaration listed first never drops the gate.
 */
@Timeout(value = 300, unit = TimeUnit.SECONDS)
class SatisfiedByMergeTest {
    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod()

    @TempDir
    lateinit var dir: Path

    private val config =
        """
        work_item_schemas:
          merged:
            default_traits: [accepting]
            notes:
              - { key: acceptance, role: work, required: false, description: "plain declaration" }
        traits:
          accepting:
            notes:
              - { key: acceptance, role: work, required: true, satisfied_by: { decision_class: question, options: [go] } }
        """.trimIndent() + "\n"

    @Test
    fun `M1 a plain schema entry keeps the trait's satisfied_by and the gate applies`(): Unit =
        runBlocking {
            val rig = EventLogRig.build(db.db, dir, config)
            val root = CfgKit(rig).root("R", UUID.fromString("a3000001-0000-4000-8000-000000000004"))
            val item = rig.make("merged", parent = root, role = Role.WORK, type = "merged")

            val body =
                rig.ctx.callTool(
                    "items_read",
                    buildJsonObject {
                        put("select", "schema")
                        put("itemId", item.id.toString())
                    }
                )
            val entry =
                body["data"]!!
                    .jsonObject
                    .getValue("notes")
                    .jsonArray
                    .single()
                    .jsonObject

            assertTrue(entry.getValue("required").jsonPrimitive.boolean, "$entry")
            assertEquals("plain declaration", entry.str("description"), "the first declaration still owns the content: $entry")
            assertEquals("question", entry.getValue("satisfiedBy").jsonObject.str("decisionClass"), "$entry")
            assertEquals(
                "gate_blocked",
                rig.ctx
                    .advanceTool(transitionOp(item.id, "start"))
                    .errorAt(0)
                    .str("code")
            )
        }

    @Test
    fun `M2 a trait that gates a second key of a gated schema is refused`() {
        val yaml =
            """
            work_item_schemas:
              t:
                default_traits: [n]
                notes:
                  - { key: x, role: review, required: true, satisfied_by: { decision_class: question, options: [go] } }
                  - { key: y, role: review, required: true }
            traits:
              n:
                notes:
                  - { key: y, role: review, required: true, satisfied_by: { decision_class: question, options: [go] } }
            """.trimIndent() + "\n"
        val validator = ConfigValidator(NetworkntConfigStructuralValidator(), GlobalConfigSource { null })

        val result = validator.validate(yaml, YamlConfigDocumentParser, ConfigScope.ROOT)

        assertEquals(listOf("/work_item_schemas/t"), result.errors.map { it.path }, "${result.errors}")
    }
}
