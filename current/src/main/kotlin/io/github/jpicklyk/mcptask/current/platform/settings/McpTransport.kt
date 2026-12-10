package io.github.jpicklyk.mcptask.current.platform.settings

/** The transports `MCP_TRANSPORT` selects: the wire spelling is the lowercase name. */
enum class McpTransport(
    val wire: String
) {
    STDIO("stdio"),
    HTTP("http");

    companion object {
        /** The valid spellings, in the order startup errors list them. */
        val VALID_VALUES: String = entries.joinToString(", ") { it.wire }

        /** The transport spelled [raw] (case-insensitive, no trimming), or null when none is. */
        fun parse(raw: String): McpTransport? = entries.firstOrNull { it.wire == raw.lowercase() }

        /** Resolves `MCP_TRANSPORT`: unset is [STDIO]; any other unrecognized value throws [IllegalArgumentException]. */
        fun resolve(raw: String?): McpTransport {
            if (raw == null) return STDIO
            return parse(raw) ?: throw IllegalArgumentException(
                "Environment variable 'MCP_TRANSPORT' has invalid value '$raw': valid values are $VALID_VALUES"
            )
        }
    }
}
