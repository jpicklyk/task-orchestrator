package io.github.jpicklyk.mcptask.current.platform.security

import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals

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
    fun `text is hashed as UTF-8, not Latin-1`() {
        val cafeUtf8Hex = "850f7dc43910ff890f8879c0ed26fe697c93a067ad93a7d50f466a7028a9bf4e"
        val cafeLatin1Hex = "dafd66c0b98965e688be1fc12942c09f0350e6be0685017c3f234e97d0adc92e"
        val result = sha256Hex("café")
        assertEquals(cafeUtf8Hex, result)
        assertNotEquals(cafeLatin1Hex, result)
    }

    @Test
    fun `the raw digest is the 32 bytes behind the hex`() {
        val raw = sha256("abc".toByteArray(Charsets.UTF_8))
        assertEquals(32, raw.size)
        assertEquals(abcHex, raw.joinToString("") { "%02x".format(it) })
    }
}
