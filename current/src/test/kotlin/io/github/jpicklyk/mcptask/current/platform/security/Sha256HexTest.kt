package io.github.jpicklyk.mcptask.current.platform.security

import org.junit.jupiter.api.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals

/** The one SHA-256 util on the published FIPS 180-4 vectors, so every call site that routes through it is pinned. */
class Sha256HexTest {
    private val emptyHex = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    private val abcHex = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"

    @Test
    fun `hex of the empty input`(): Unit = assertEquals(emptyHex, sha256Hex(ByteArray(0)))

    @Test
    fun `hex of abc as bytes and as text agree`() {
        assertEquals(abcHex, sha256Hex("abc".toByteArray(Charsets.UTF_8)))
        assertEquals(abcHex, sha256Hex("abc"))
    }

    @Test
    fun `text is hashed as UTF-8`() {
        val text = "café"
        assertEquals(sha256Hex(text.toByteArray(Charsets.UTF_8)), sha256Hex(text))
    }

    @Test
    fun `the raw digest is the 32 bytes behind the hex`() {
        val raw = sha256("abc".toByteArray(Charsets.UTF_8))
        assertEquals(32, raw.size)
        assertEquals(abcHex, raw.joinToString("") { "%02x".format(it) })
        assertContentEquals(raw, sha256("abc".toByteArray(Charsets.UTF_8)))
    }
}
