package io.github.jpicklyk.mcptask.current.server

import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.io.File
import java.util.zip.ZipFile

/**
 * The runnable jar is assembled from the runtime dependency jars with a duplicate strategy that keeps only the first copy
 * of a file. A `META-INF/services/<spi>` file that several dependency jars provide must therefore be merged, or every
 * provider after the first is silently lost at runtime (`ServiceLoader` finds fewer implementations than the classpath run).
 *
 * For every service file in the runtime jars, the jar's copy must list every provider line any runtime jar lists.
 */
class FatJarServiceFilesTest {
    private fun providers(text: String): Set<String> =
        text
            .lineSequence()
            .map { it.substringBefore('#').trim() }
            .filter { it.isNotEmpty() }
            .toSet()

    @Test
    fun `service files of the runtime jars are merged in the runnable jar`() {
        val fatJar = File(requireNotNull(System.getProperty("fatjar.path")) { "fatjar.path is set by the Gradle test task" })
        val runtimeJars =
            requireNotNull(System.getProperty("fatjar.runtimeClasspath")) { "fatjar.runtimeClasspath is set by the Gradle test task" }
                .split(File.pathSeparator)
                .filter { it.endsWith(".jar") }
                .map(::File)
        assertTrue(fatJar.isFile, "the runnable jar is built before the tests: $fatJar")

        val expected = mutableMapOf<String, MutableSet<String>>()
        for (jar in runtimeJars) {
            ZipFile(jar).use { zip ->
                zip
                    .entries()
                    .asSequence()
                    .filter { !it.isDirectory && it.name.startsWith("META-INF/services/") && it.name.length > "META-INF/services/".length }
                    .forEach { entry ->
                        expected.getOrPut(entry.name) { mutableSetOf() } += providers(zip.getInputStream(entry).reader().readText())
                    }
            }
        }
        assertTrue(expected.isNotEmpty(), "the runtime jars provide service files, so the check is not vacuous")

        ZipFile(fatJar).use { zip ->
            val missing = mutableListOf<String>()
            for ((name, wanted) in expected) {
                val entry = zip.getEntry(name)
                val actual = entry?.let { providers(zip.getInputStream(it).reader().readText()) } ?: emptySet()
                (wanted - actual).forEach { missing += "$name: $it" }
            }
            assertTrue(missing.isEmpty(), "providers lost from the runnable jar: $missing")
        }
    }
}
