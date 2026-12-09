package io.github.jpicklyk.mcptask.current.platform.security

import java.security.MessageDigest

/**
 * The SHA-256 digest of [bytes]. This file is the single server-side definition of the SHA-256 primitives: every digest
 * in the server goes through [sha256], [sha256Hex] or [configFingerprint].
 */
fun sha256(bytes: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(bytes)

/** The SHA-256 digest of [bytes] as a lowercase hex string. */
fun sha256Hex(bytes: ByteArray): String = sha256(bytes).joinToString("") { "%02x".format(it) }

/** The SHA-256 digest of the UTF-8 bytes of [text] as a lowercase hex string. */
fun sha256Hex(text: String): String = sha256Hex(text.toByteArray(Charsets.UTF_8))

/**
 * Normalizes [configYaml] for fingerprinting: strips exactly one leading UTF-8 BOM (U+FEFF) if
 * present, then replaces every CRLF (`\r\n`) with LF (`\n`). Nothing else is touched — a lone
 * `\r`, trailing-newline presence/count, trailing whitespace, a non-leading U+FEFF, and a second
 * leading BOM are all left as-is. This mirrors `config-sync.mjs`'s `normalizeForFingerprint`
 * exactly; the two implementations must never diverge.
 */
fun normalizeConfigForFingerprint(configYaml: String): String = configYaml.removePrefix("﻿").replace("\r\n", "\n")

/**
 * Computes the config-fingerprint hash: lowercase-hex SHA-256 of [normalizeConfigForFingerprint]'s
 * result, UTF-8 encoded. This is the single server-side definition of the config-fingerprint hash:
 * fingerprints are compared for equality between the client (`config-sync.mjs`'s
 * `configFingerprint`) and the server
 * (`SqliteConfigStore.computeFingerprint`
 * and `GlobalConfigFile`'s global-config
 * fingerprint) — every server-side config-fingerprint call site MUST route through this function so
 * the two sides can never silently diverge on BOM/CRLF handling (e.g. a Windows checkout with CRLF
 * line endings must fingerprint identically to an LF checkout of the same content). The STORED
 * config body is never normalized — only the value fed into the hash.
 */
fun configFingerprint(configYaml: String): String = sha256Hex(normalizeConfigForFingerprint(configYaml).toByteArray(Charsets.UTF_8))
