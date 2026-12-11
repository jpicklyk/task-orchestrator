package io.github.jpicklyk.mcptask.current.report.internal.sqlite

import io.github.jpicklyk.mcptask.current.model.event.DomainEvent
import io.github.jpicklyk.mcptask.current.model.item.BlockedReason
import io.github.jpicklyk.mcptask.current.model.item.MAX_TRAVERSAL_DEPTH
import io.github.jpicklyk.mcptask.current.platform.sqlite.DatabaseManager
import io.github.jpicklyk.mcptask.current.platform.sqlite.repository.TagAllowlistSql
import io.github.jpicklyk.mcptask.current.platform.sqlite.repository.WorkViewSql
import io.github.jpicklyk.mcptask.current.platform.sqlite.repository.readTx
import io.github.jpicklyk.mcptask.current.platform.sqlite.repository.selectSql
import io.github.jpicklyk.mcptask.current.platform.sqlite.schema.UtcTimestamp
import io.github.jpicklyk.mcptask.current.report.AnchorRollupCounts
import io.github.jpicklyk.mcptask.current.report.AnchorRollupQuery
import io.github.jpicklyk.mcptask.current.report.CappedRows
import io.github.jpicklyk.mcptask.current.report.ContentionKind
import io.github.jpicklyk.mcptask.current.report.ContentionPage
import io.github.jpicklyk.mcptask.current.report.ContentionQuery
import io.github.jpicklyk.mcptask.current.report.ContentionRow
import io.github.jpicklyk.mcptask.current.report.DigestRow
import io.github.jpicklyk.mcptask.current.report.GateDimension
import io.github.jpicklyk.mcptask.current.report.GateRow
import io.github.jpicklyk.mcptask.current.report.GatesPage
import io.github.jpicklyk.mcptask.current.report.GatesQuery
import io.github.jpicklyk.mcptask.current.report.NoteWriteDimension
import io.github.jpicklyk.mcptask.current.report.NoteWriteRow
import io.github.jpicklyk.mcptask.current.report.NoteWritesPage
import io.github.jpicklyk.mcptask.current.report.NoteWritesQuery
import io.github.jpicklyk.mcptask.current.report.RefusalCounts
import io.github.jpicklyk.mcptask.current.report.RefusalRow
import io.github.jpicklyk.mcptask.current.report.RefusalsQuery
import io.github.jpicklyk.mcptask.current.report.RejectionRow
import io.github.jpicklyk.mcptask.current.report.ReportQueries
import io.github.jpicklyk.mcptask.current.report.RunRollupCounts
import io.github.jpicklyk.mcptask.current.report.RunRollupQuery
import io.github.jpicklyk.mcptask.current.report.SubtreeEventSpan
import io.github.jpicklyk.mcptask.current.report.UsageDimension
import io.github.jpicklyk.mcptask.current.report.UsagePage
import io.github.jpicklyk.mcptask.current.report.UsageQuery
import io.github.jpicklyk.mcptask.current.report.UsageRow
import io.github.jpicklyk.mcptask.current.report.WasteCount
import io.github.jpicklyk.mcptask.current.report.WasteCounts
import io.github.jpicklyk.mcptask.current.report.WasteQuery
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import org.jetbrains.exposed.v1.core.IColumnType
import org.jetbrains.exposed.v1.core.IntegerColumnType
import org.jetbrains.exposed.v1.core.TextColumnType
import org.jetbrains.exposed.v1.jdbc.JdbcTransaction
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.UUID

/**
 * SQLite implementation of [ReportQueries]: every aggregate is computed by SQLite over `call_log`, and every statement goes
 * through Exposed ([selectSql]) inside the ambient read unit, so statement counting sees it and values are bound, never
 * interpolated. The only text spliced into a statement is the group expression, picked from a fixed map by [UsageDimension].
 *
 * The window is a half-open text range on the canonical 23-character UTC `at` (`idx_call_log_at`); a root filter adds
 * `root_id IN (<one bound JSON id set>)` (`idx_call_log_root_at`). `day` is the first 10 characters of `at`, the UTC date.
 */
class SqliteReportQueries(
    private val databaseManager: DatabaseManager
) : ReportQueries {
    override suspend fun usage(query: UsageQuery): UsagePage =
        databaseManager.readTx {
            val (where, args) = filter(query)
            val key = groupExpression(query.groupBy)
            // ONE statement and one scan of the window: the groups are aggregated once into a materialized CTE, then
            // counted and paged from it. The LEFT JOIN keeps the total row when the page is empty (a cursor past the end);
            // calls is NULL only on that filler row, since every real group has at least one call.
            selectSql(
                "WITH g AS MATERIALIZED (SELECT $key AS k, COUNT(*) AS calls, " +
                    "COALESCE(SUM(CASE WHEN outcome = 'error' THEN 1 ELSE 0 END), 0) AS errors, " +
                    "COALESCE(SUM(response_bytes), 0) AS response_bytes, " +
                    "COALESCE(SUM(response_tokens_est), 0) AS response_tokens, " +
                    "COALESCE(SUM(latency_ms), 0) AS latency_sum, " +
                    "COALESCE(MAX(latency_ms), 0) AS latency_max, " +
                    "COALESCE(SUM(attempts - 1), 0) AS retries, " +
                    "COALESCE(SUM(replayed), 0) AS replays " +
                    "FROM call_log WHERE $where GROUP BY k) " +
                    PAGE_SQL,
                args + listOf(IntegerColumnType() to query.limit, IntegerColumnType() to query.offset),
                ::readPage
            )
        }

    override suspend fun usageDaily(
        query: UsageQuery,
        rawFrom: Instant?
    ): UsagePage {
        // Daily part: whole folded days [date(since), date(min(rawFrom, until))). Raw part: [max(since, rawFrom), until).
        // The two ranges never overlap (the raw one starts where the daily one ends), so nothing is counted twice.
        val dailyEnd = rawFrom?.let { minOf(it, query.until) }
        val dailyFrom = LocalDate.ofInstant(query.since, ZoneOffset.UTC).toString()
        val dailyTo = dailyEnd?.let { LocalDate.ofInstant(it, ZoneOffset.UTC).toString() }
        val hasDaily = dailyTo != null && dailyFrom < dailyTo
        val rawStart = if (rawFrom == null) query.since else maxOf(query.since, rawFrom)
        val hasRaw = rawStart < query.until
        if (!hasDaily && !hasRaw) return UsagePage(emptyList(), 0)
        return databaseManager.readTx {
            val parts = ArrayList<String>()
            val args = ArrayList<Pair<IColumnType<*>, Any?>>()
            if (hasDaily) {
                val roots = rootFilter(query, "root_id")
                parts +=
                    "SELECT ${dailyGroupExpression(query.groupBy)} AS k, calls, errors, response_bytes, " +
                    "response_tokens_est AS response_tokens, latency_ms_sum AS latency_sum, latency_ms_max AS latency_max, " +
                    "retries, replays FROM usage_daily WHERE day >= ? AND day < ?" + roots.first
                args += TextColumnType() to dailyFrom
                args += TextColumnType() to dailyTo
                args += roots.second
            }
            if (hasRaw) {
                val roots = rootFilter(query, "root_id")
                parts +=
                    "SELECT ${groupExpression(query.groupBy)} AS k, COUNT(*) AS calls, " +
                    "COALESCE(SUM(CASE WHEN outcome = 'error' THEN 1 ELSE 0 END), 0) AS errors, " +
                    "COALESCE(SUM(response_bytes), 0) AS response_bytes, " +
                    "COALESCE(SUM(response_tokens_est), 0) AS response_tokens, " +
                    "COALESCE(SUM(latency_ms), 0) AS latency_sum, COALESCE(MAX(latency_ms), 0) AS latency_max, " +
                    "COALESCE(SUM(attempts - 1), 0) AS retries, COALESCE(SUM(replayed), 0) AS replays " +
                    "FROM call_log WHERE at >= ? AND at < ?" + roots.first + " GROUP BY k"
                args += TextColumnType() to UtcTimestamp.format(rawStart)
                args += TextColumnType() to UtcTimestamp.format(query.until)
                args += roots.second
            }
            // ONE statement: both parts are summed per key into a materialized CTE, then counted and paged like usage().
            selectSql(
                "WITH g AS MATERIALIZED (SELECT k, SUM(calls) AS calls, SUM(errors) AS errors, SUM(response_bytes) AS response_bytes, " +
                    "SUM(response_tokens) AS response_tokens, SUM(latency_sum) AS latency_sum, MAX(latency_max) AS latency_max, " +
                    "SUM(retries) AS retries, SUM(replays) AS replays FROM (${parts.joinToString(" UNION ALL ")}) GROUP BY k) " +
                    PAGE_SQL,
                args + listOf(IntegerColumnType() to query.limit, IntegerColumnType() to query.offset),
                ::readPage
            )
        }
    }

    override suspend fun gates(query: GatesQuery): GatesPage =
        databaseManager.readTx {
            val gateOnly = query.groupBy != GateDimension.ERROR_CODE
            val (where, args) =
                eventFilter(
                    types = listOf(DomainEvent.TRANSITION_REJECTED),
                    since = query.since,
                    until = query.until,
                    scopeRootIds = query.scopeRootIds,
                    scopeTags = query.scopeTags,
                    rootId = query.rootId,
                    extra = if (gateOnly) "json_extract(e.data, '$.code') = '${DomainEvent.REJECTED_GATE_BLOCKED}'" else null
                )
            // One row per (rejection, group value) in x; a rejection with no value for the dimension has a NULL k. blocks
            // counts distinct rejections, items distinct item ids.
            val x =
                when (query.groupBy) {
                    GateDimension.NOTE_KEY ->
                        "SELECT DISTINCT ev.seq AS seq, ev.eid AS eid, j.value AS k FROM ev, json_each(ev.data, '$.missingKeys') j " +
                            "UNION ALL SELECT ev.seq, ev.eid, NULL FROM ev " +
                            "WHERE COALESCE(json_array_length(ev.data, '$.missingKeys'), 0) = 0"
                    GateDimension.TYPE ->
                        "SELECT ev.seq AS seq, ev.eid AS eid, w.type AS k FROM ev LEFT JOIN work_items w ON w.id = ev.eid"
                    GateDimension.TRAIT ->
                        "SELECT ev.seq AS seq, ev.eid AS eid, t.name AS k FROM ev JOIN item_traits t ON t.item_id = ev.eid " +
                            "UNION ALL SELECT ev.seq, ev.eid, NULL FROM ev " +
                            "WHERE NOT EXISTS (SELECT 1 FROM item_traits t WHERE t.item_id = ev.eid)"
                    GateDimension.ERROR_CODE ->
                        "SELECT ev.seq AS seq, ev.eid AS eid, json_extract(ev.data, '$.code') AS k FROM ev"
                }
            selectSql(
                "WITH ev AS MATERIALIZED (SELECT e.seq AS seq, e.entity_id AS eid, e.data AS data FROM ${eventSource(query.scopeTags)} " +
                    "WHERE $where), x AS ($x), " +
                    "g AS MATERIALIZED (SELECT k, COUNT(DISTINCT seq) AS blocks, COUNT(DISTINCT eid) AS items FROM x GROUP BY k) " +
                    "SELECT t.total, p.* FROM (SELECT COUNT(*) AS total FROM g) t " +
                    "LEFT JOIN (SELECT * FROM g ORDER BY blocks DESC, k ASC LIMIT ? OFFSET ?) p ON 1 = 1 " +
                    "ORDER BY p.blocks DESC, p.k ASC",
                args + listOf(IntegerColumnType() to query.limit, IntegerColumnType() to query.offset)
            ) { rs ->
                var total = 0
                val rows = ArrayList<GateRow>()
                while (rs.next()) {
                    total = rs.getInt("total")
                    rs.getLong("blocks")
                    if (rs.wasNull()) continue
                    rows += GateRow(rs.getString("k"), rs.getLong("blocks"), rs.getLong("items"))
                }
                GatesPage(rows, total)
            }
        }

    /**
     * ONE statement. A `note.upserted` event's entity is the NOTE, so the item (type, tags, anchor subtree) is reached
     * through `data.itemId` (lower-case hyphenated text) turned back into the item id. `ev` materializes the visible
     * writes of the window with their group value and body length; the group is then counted, summed and paged.
     */
    override suspend fun noteWrites(query: NoteWritesQuery): NoteWritesPage =
        databaseManager.readTx {
            val itemId = "unhex(replace(json_extract(e.data, '$.itemId'), '-', ''))"
            val extras = ArrayList<String>()
            if (query.scopeTags.isNotEmpty()) extras += "w.id IS NOT NULL"
            if (query.anchorId != null) extras += "$itemId IN (SELECT id FROM sub)"
            val (where, filterArgs) =
                eventFilter(
                    types = listOf(DomainEvent.NOTE_UPSERTED),
                    since = query.since,
                    until = query.until,
                    scopeRootIds = query.scopeRootIds,
                    scopeTags = query.scopeTags,
                    rootId = query.rootId,
                    extra = extras.takeIf { it.isNotEmpty() }?.joinToString(" AND ")
                )
            val group =
                when (query.groupBy) {
                    NoteWriteDimension.ROLE -> "json_extract(e.data, '$.role')"
                    NoteWriteDimension.NOTE_KEY -> "json_extract(e.data, '$.key')"
                    NoteWriteDimension.SEAT -> "NULLIF(e.seat, '')"
                    NoteWriteDimension.TYPE -> "w.type"
                    NoteWriteDimension.PRINCIPAL_KIND -> "NULLIF(e.principal_kind, '')"
                    NoteWriteDimension.DAY -> "substr(e.occurred_at, 1, 10)"
                }
            val args = ArrayList<Pair<IColumnType<*>, Any?>>()
            query.anchorId?.let { args += TextColumnType() to hex(it) }
            args += filterArgs
            args += IntegerColumnType() to query.limit
            args += IntegerColumnType() to query.offset
            val prefix = if (query.anchorId != null) "$SUBTREE_CTES, " else "WITH "
            selectSql(
                prefix +
                    "ev AS MATERIALIZED (SELECT e.entity_id AS eid, $group AS k, " +
                    "COALESCE(json_extract(e.data, '$.bodyLength'), 0) AS bl " +
                    "FROM events e LEFT JOIN work_items w ON w.id = $itemId WHERE $where), " +
                    "g AS MATERIALIZED (SELECT k, COUNT(*) AS writes, COUNT(DISTINCT eid) AS notes, SUM(bl) AS bytes, " +
                    "MAX(bl) AS max_bytes FROM ev GROUP BY k) " +
                    "SELECT t.total, p.* FROM (SELECT COUNT(*) AS total FROM g) t " +
                    "LEFT JOIN (SELECT * FROM g ORDER BY bytes DESC, k ASC LIMIT ? OFFSET ?) p ON 1 = 1 " +
                    "ORDER BY p.bytes DESC, p.k ASC",
                args
            ) { rs ->
                var total = 0
                val rows = ArrayList<NoteWriteRow>()
                while (rs.next()) {
                    total = rs.getInt("total")
                    rs.getLong("writes")
                    if (rs.wasNull()) continue
                    rows +=
                        NoteWriteRow(
                            rs.getString("k"),
                            rs.getLong("writes"),
                            rs.getLong("notes"),
                            rs.getLong("bytes"),
                            rs.getLong("max_bytes")
                        )
                }
                NoteWritesPage(rows, total)
            }
        }

    override suspend fun contention(query: ContentionQuery): ContentionPage =
        databaseManager.readTx {
            val (where, args) =
                eventFilter(
                    types = CONTENTION_TYPES,
                    since = query.since,
                    until = query.until,
                    scopeRootIds = query.scopeRootIds,
                    scopeTags = query.scopeTags,
                    rootId = query.rootId,
                    extra = null
                )
            val claimId =
                "lower(substr(hex(ev.eid), 1, 8) || '-' || substr(hex(ev.eid), 9, 4) || '-' || substr(hex(ev.eid), 13, 4) || '-' || " +
                    "substr(hex(ev.eid), 17, 4) || '-' || substr(hex(ev.eid), 21))"
            // x: one row per event (a lease.rejected row once per DISTINCT contended key). m: a acquired, r rejected,
            // e expired, l released, f force-released (lease.released with forced true).
            val x =
                "SELECT CASE WHEN ev.t LIKE 'lease.%' THEN 'lease' ELSE 'claim' END AS kind, " +
                    "CASE WHEN ev.t LIKE 'lease.%' THEN json_extract(ev.data, '$.key') ELSE $claimId END AS res, " +
                    "CASE ev.t WHEN 'lease.acquired' THEN 'a' WHEN 'claim.acquired' THEN 'a' WHEN 'claim.rejected' THEN 'r' " +
                    "WHEN 'lease.expired' THEN 'e' WHEN 'claim.expired' THEN 'e' WHEN 'claim.released' THEN 'l' " +
                    "WHEN 'lease.released' THEN CASE WHEN json_extract(ev.data, '$.forced') = 1 THEN 'f' ELSE 'l' END END AS m " +
                    "FROM ev WHERE ev.t <> 'lease.rejected' " +
                    "UNION ALL SELECT 'lease', res, 'r' FROM (SELECT DISTINCT ev.seq AS s, j.value AS res " +
                    "FROM ev, json_each(ev.data, '$.contendedKeys') j WHERE ev.t = 'lease.rejected')"
            selectSql(
                "WITH ev AS MATERIALIZED (SELECT e.seq AS seq, e.type AS t, e.entity_id AS eid, e.data AS data " +
                    "FROM ${eventSource(query.scopeTags)} WHERE $where), x AS ($x), " +
                    "g AS MATERIALIZED (SELECT kind, res, " +
                    "COALESCE(SUM(m = 'a'), 0) AS acquired, COALESCE(SUM(m = 'r'), 0) AS rejected, " +
                    "COALESCE(SUM(m = 'e'), 0) AS expired, COALESCE(SUM(m = 'l'), 0) AS released, " +
                    "COALESCE(SUM(m = 'f'), 0) AS forced FROM x GROUP BY kind, res) " +
                    "SELECT t.total, p.* FROM (SELECT COUNT(*) AS total FROM g) t " +
                    "LEFT JOIN (SELECT * FROM g ORDER BY rejected DESC, res ASC, kind ASC LIMIT ? OFFSET ?) p ON 1 = 1 " +
                    "ORDER BY p.rejected DESC, p.res ASC, p.kind ASC",
                args + listOf(IntegerColumnType() to query.limit, IntegerColumnType() to query.offset)
            ) { rs ->
                var total = 0
                val rows = ArrayList<ContentionRow>()
                while (rs.next()) {
                    total = rs.getInt("total")
                    val kind = rs.getString("kind") ?: continue
                    rows +=
                        ContentionRow(
                            kind = ContentionKind.entries.first { it.wire == kind },
                            resource = rs.getString("res"),
                            acquired = rs.getLong("acquired"),
                            rejected = rs.getLong("rejected"),
                            expired = rs.getLong("expired"),
                            released = rs.getLong("released"),
                            forceReleased = rs.getLong("forced")
                        )
                }
                ContentionPage(rows, total)
            }
        }

    /**
     * ONE statement. `w` materializes the visible window once (only the needed columns, plus the class flags computed from
     * the bound row classes), and every signal is a set-based aggregate over it: no correlated per-row subquery, so the
     * cost is one window range scan plus `json_each` expansion and hash/auto-index joins, never O(n^2).
     *
     * - `obs`: (session, key, version) observations of ok non-hit-list session reads; redundant = all - distinct.
     * - `lw`: the last write per session; a read is "without later write" when there is none strictly after it.
     * - `units` x `tmax`: a related hit (per signal) is followed through when some later non-hit-list session row of the
     *   same session names the hit id in `target_ids` or as a `target_versions` key (exact text match).
     *
     * Every `?` is in `w`, so the argument order is the order they appear there.
     */
    override suspend fun waste(query: WasteQuery): WasteCounts =
        databaseManager.readTx {
            val (where, filterArgs) = filter(query.since, query.until, query.scopeRootIds, query.rootId)
            val args =
                listOf<Pair<IColumnType<*>, Any?>>(
                    TextColumnType() to jsonArray(query.readTools),
                    TextColumnType() to jsonArray(query.writeTools),
                    TextColumnType() to query.sessionSurface,
                    TextColumnType() to query.itemsReadTool,
                    TextColumnType() to jsonArray(query.hitListOperations),
                    TextColumnType() to jsonArray(query.fetchOperations),
                    TextColumnType() to query.nextOperation,
                    TextColumnType() to query.relatedOperation
                ) + filterArgs
            val counts = HashMap<String, WasteCount>()
            selectSql(
                "WITH w AS MATERIALIZED (SELECT at, session_id, outcome, target_ids, target_versions, request_shape, " +
                    "result_count, eligible_count, replayed, lifecycle_free_rejections, hit_signals, " +
                    "(tool IN (SELECT value FROM json_each(?))) AS is_read, " +
                    "(tool IN (SELECT value FROM json_each(?))) AS is_write, " +
                    "(surface = ? AND session_id IS NOT NULL) AS is_session, " +
                    "(tool = ?) AS is_items_read, " +
                    "(COALESCE(operation, '') IN (SELECT value FROM json_each(?))) AS is_hit_list, " +
                    "(COALESCE(operation, '') IN (SELECT value FROM json_each(?))) AS is_fetch, " +
                    "(COALESCE(operation, '') = ?) AS is_next, " +
                    "(COALESCE(operation, '') = ?) AS is_related " +
                    "FROM call_log WHERE $where), " +
                    "obs AS MATERIALIZED (SELECT w.session_id AS s, j.key AS k, j.value AS v " +
                    "FROM w, json_each(w.target_versions) j " +
                    "WHERE w.is_read AND w.is_session AND w.outcome = 'ok' AND NOT w.is_hit_list " +
                    "AND w.target_versions IS NOT NULL), " +
                    "lw AS (SELECT session_id AS s, MAX(at) AS last_write FROM w WHERE w.is_write AND w.is_session " +
                    "GROUP BY session_id), " +
                    "units AS (SELECT r.session_id AS s, r.at AS at, json_extract(h.value, '$.id') AS id, sg.value AS sig " +
                    "FROM w r, json_each(r.hit_signals) h, json_each(h.value, '$.signals') sg " +
                    "WHERE r.is_items_read AND r.is_related AND r.is_session AND r.outcome = 'ok' AND r.hit_signals IS NOT NULL), " +
                    "named AS (SELECT c.session_id AS s, t.value AS id, c.at AS at FROM w c, json_each(c.target_ids) t " +
                    "WHERE c.is_session AND NOT c.is_hit_list AND c.target_ids IS NOT NULL " +
                    "UNION ALL SELECT c.session_id, t.key, c.at FROM w c, json_each(c.target_versions) t " +
                    "WHERE c.is_session AND NOT c.is_hit_list AND c.target_versions IS NOT NULL), " +
                    "tmax AS (SELECT s, id, MAX(at) AS last_at FROM named GROUP BY s, id) " +
                    "SELECT 'redundantReads' AS m, " +
                    "(SELECT COUNT(*) FROM obs) - (SELECT COUNT(*) FROM (SELECT DISTINCT s, k, v FROM obs)) AS num, " +
                    "(SELECT COUNT(*) FROM obs) AS den " +
                    "UNION ALL SELECT 'overFetch', " +
                    "COALESCE(SUM(CASE WHEN json_extract(request_shape, '$.fields') IS NOT NULL THEN 1 ELSE 0 END), 0), COUNT(*) " +
                    "FROM w WHERE is_items_read AND is_fetch AND outcome = 'ok' " +
                    "UNION ALL SELECT 'readsWithoutLaterWrite', " +
                    "COALESCE(SUM(CASE WHEN lw.last_write IS NULL OR lw.last_write <= r.at THEN 1 ELSE 0 END), 0), COUNT(*) " +
                    "FROM w r LEFT JOIN lw ON lw.s = r.session_id WHERE r.is_read AND r.is_session AND r.outcome = 'ok' " +
                    "UNION ALL SELECT 'emptyNext', " +
                    "COALESCE(SUM(CASE WHEN result_count = 0 AND eligible_count > 0 THEN 1 ELSE 0 END), 0), COUNT(*) " +
                    "FROM w WHERE is_items_read AND is_next AND outcome = 'ok' " +
                    "UNION ALL SELECT 'lifecycleFreeRejections', COALESCE(SUM(COALESCE(lifecycle_free_rejections, 0)), 0), COUNT(*) " +
                    "FROM w WHERE is_write AND replayed = 0 " +
                    "UNION ALL SELECT '$FOLLOW_THROUGH_PREFIX' || u.sig, " +
                    "COALESCE(SUM(CASE WHEN t.last_at > u.at THEN 1 ELSE 0 END), 0), COUNT(*) " +
                    "FROM units u LEFT JOIN tmax t ON t.s = u.s AND t.id = u.id GROUP BY u.sig",
                args
            ) { rs ->
                while (rs.next()) counts[rs.getString("m")] = WasteCount(rs.getLong("num"), rs.getLong("den"))
            }
            WasteCounts(
                redundantReads = counts["redundantReads"] ?: WasteCount.ZERO,
                overFetch = counts["overFetch"] ?: WasteCount.ZERO,
                readsWithoutLaterWrite = counts["readsWithoutLaterWrite"] ?: WasteCount.ZERO,
                emptyNext = counts["emptyNext"] ?: WasteCount.ZERO,
                relatedFollowThrough =
                    counts
                        .filterKeys { it.startsWith(FOLLOW_THROUGH_PREFIX) }
                        .mapKeys { it.key.removePrefix(FOLLOW_THROUGH_PREFIX) },
                lifecycleFreeRejections = counts["lifecycleFreeRejections"] ?: WasteCount.ZERO
            )
        }

    override suspend fun eventsRetainedSince(types: Set<String>): Instant? =
        databaseManager.readTx {
            if (types.isEmpty()) return@readTx null
            // One single-type MIN per type, so each is an index probe on idx_events_type_occurred, not a walk of the rows.
            val sorted = types.sorted()
            val union = sorted.joinToString(" UNION ALL ") { "SELECT MIN(occurred_at) AS m FROM events WHERE type = ?" }
            selectSql("SELECT MIN(m) FROM ($union)", sorted.map { TextColumnType() to it }) { rs ->
                listOfNotNull(if (rs.next()) rs.getString(1) else null)
            }.firstOrNull()?.let { UtcTimestamp.parse(it) }
        }

    override suspend fun retainedSince(): Instant? =
        databaseManager.readTx {
            selectSql("SELECT MIN(at) FROM call_log", emptyList()) { rs ->
                listOfNotNull(if (rs.next()) rs.getString(1) else null)
            }.firstOrNull()?.let { UtcTimestamp.parse(it) }
        }

    override suspend fun subtreeEventSpan(anchorId: UUID): SubtreeEventSpan? =
        databaseManager.readTx {
            // ONE statement: the subtree entities (SUBTREE_CTES), then MIN/MAX over their events via idx_events_entity_seq.
            selectSql(
                "$SUBTREE_CTES SELECT MIN(e.occurred_at), MAX(e.occurred_at) FROM events e " +
                    "WHERE e.entity_id IN (SELECT id FROM ents)",
                listOf(TextColumnType() to hex(anchorId))
            ) { rs ->
                listOfNotNull(
                    if (rs.next()) {
                        val first = rs.getString(1)
                        val last = rs.getString(2)
                        if (first != null && last != null) SubtreeEventSpan(UtcTimestamp.parse(first), UtcTimestamp.parse(last)) else null
                    } else {
                        null
                    }
                )
            }.firstOrNull()
        }

    /**
     * ONE statement. SUBTREE_CTES walks the subtree once; `ev` materializes the subtree events of the window (entity
     * index per subtree item or current note); `tids` turns the subtree ids into the lower-case hyphenated text
     * `target_ids` holds, once on the subtree side; `hits` is the DISTINCT set of matching `call_log` keys:
     * - target path, prefiltered on `idx_call_log_root_at` by the anchor's root, then by no root (a call naming several
     *   roots records none), each expanding `target_ids` with `json_each` and matching against `tids`;
     * - req path: the `req_id` of every subtree event in the window, by primary key.
     * The cost row then sums each matching row once. Every `?` is bound in the order it appears.
     */
    override suspend fun anchorRollup(query: AnchorRollupQuery): AnchorRollupCounts =
        databaseManager.readTx {
            val since = TextColumnType() to UtcTimestamp.format(query.since)
            val until = TextColumnType() to UtcTimestamp.format(query.until)
            val scopeSql = StringBuilder()
            val scopeArgs = ArrayList<Pair<IColumnType<*>, Any?>>()
            query.scopeRootIds?.let { roots ->
                scopeSql.append(" AND c.root_id IN (${WorkViewSql.ID_SET_SELECT})")
                scopeArgs += WorkViewSql.idSetArgument(roots)
            }
            val scope = scopeSql.toString()
            val args = ArrayList<Pair<IColumnType<*>, Any?>>()
            args += TextColumnType() to hex(query.anchorId)
            args += since
            args += until
            args += TextColumnType() to hex(query.rootId)
            args += since
            args += until
            args += scopeArgs
            args += since
            args += until
            args += scopeArgs
            args += since
            args += until
            args += scopeArgs
            val tid =
                "lower(substr(hex(id), 1, 8) || '-' || substr(hex(id), 9, 4) || '-' || substr(hex(id), 13, 4) || '-' || " +
                    "substr(hex(id), 17, 4) || '-' || substr(hex(id), 21))"
            val targetMatch = "c.target_ids IS NOT NULL AND j.value IN (SELECT tid FROM tids)"
            val roles = LinkedHashMap<String, Long>()
            var events = LongArray(FIGURES)
            var cost = LongArray(FIGURES)
            selectSql(
                "$SUBTREE_CTES, " +
                    "ev AS MATERIALIZED (SELECT e.type AS t, e.req_id AS req, e.data AS data FROM events e " +
                    "WHERE e.entity_id IN (SELECT id FROM ents) AND e.occurred_at >= ? AND e.occurred_at < ?), " +
                    "tids AS MATERIALIZED (SELECT $tid AS tid FROM sub), " +
                    "hits AS (SELECT c.req_id AS rid FROM call_log c, json_each(c.target_ids) j " +
                    "WHERE c.root_id = unhex(?) AND c.at >= ? AND c.at < ? AND $targetMatch$scope " +
                    "UNION SELECT c.req_id FROM call_log c, json_each(c.target_ids) j " +
                    "WHERE c.root_id IS NULL AND c.at >= ? AND c.at < ? AND $targetMatch$scope " +
                    "UNION SELECT c.req_id FROM call_log c " +
                    "WHERE c.req_id IN (SELECT req FROM ev WHERE req IS NOT NULL) AND c.at >= ? AND c.at < ?$scope) " +
                    "SELECT 'role' AS m, w.role AS k, COUNT(*) AS n1, 0 AS n2, 0 AS n3, 0 AS n4, 0 AS n5 FROM work_items w " +
                    "WHERE w.id IN (SELECT id FROM sub) AND w.role IS NOT NULL GROUP BY w.role " +
                    "UNION ALL SELECT 'events', NULL, " +
                    "COALESCE(SUM(t = '${DomainEvent.ITEM_TRANSITIONED}'), 0), " +
                    "COALESCE(SUM(t = '${DomainEvent.ITEM_TRANSITIONED}' AND json_extract(data, '$.origin') = '$CASCADE'), 0), " +
                    "COALESCE(SUM(t = '${DomainEvent.TRANSITION_REJECTED}'), 0), " +
                    "COALESCE(SUM(t = '${DomainEvent.NOTE_UPSERTED}'), 0), 0 FROM ev " +
                    "UNION ALL SELECT 'cost', NULL, COUNT(*), COALESCE(SUM(outcome = 'error'), 0), " +
                    "COALESCE(SUM(attempts - 1), 0), COALESCE(SUM(response_bytes), 0), COALESCE(SUM(response_tokens_est), 0) " +
                    "FROM call_log WHERE req_id IN (SELECT rid FROM hits)",
                args
            ) { rs ->
                while (rs.next()) {
                    val figures = LongArray(FIGURES) { rs.getLong("n${it + 1}") }
                    when (rs.getString("m")) {
                        "role" -> rs.getString("k")?.let { roles[it] = figures[0] }
                        "events" -> events = figures
                        "cost" -> cost = figures
                    }
                }
            }
            AnchorRollupCounts(
                roleCounts = roles,
                transitions = events[0],
                cascades = events[1],
                rejected = events[2],
                notesWritten = events[3],
                calls = cost[0],
                errors = cost[1],
                retries = cost[2],
                responseBytes = cost[3],
                responseTokensEst = cost[4]
            )
        }

    /**
     * ONE statement. `mem` binds the member ids once (json_each); `ev` is the run's stamped events (idx_events_run_seq);
     * `tr` is each member's `item.transitioned` events inside the window plus its last one before `since`, reached
     * member-first through idx_events_entity_seq (`CROSS JOIN` fixes the join order; the unary `+` keeps the type and time
     * terms off idx_events_type_occurred, which would walk the whole root); `iv` pairs each transition with the member's
     * next one by seq. The cost row reads `call_log` through idx_call_log_run_at. Dwell rows carry the raw blocked
     * intervals that reach past `since`; their overlap with the window is summed here. Every `?` is bound in the order it
     * appears.
     */
    override suspend fun runRollup(query: RunRollupQuery): RunRollupCounts =
        databaseManager.readTx {
            val since = TextColumnType() to UtcTimestamp.format(query.since)
            val until = TextColumnType() to UtcTimestamp.format(query.until)
            val run = TextColumnType() to hex(query.runId)
            val args = ArrayList<Pair<IColumnType<*>, Any?>>()
            args += WorkViewSql.idSetArgument(query.memberIds)
            args += run
            args += since
            args += until
            args += since
            args += run
            args += since
            val transitioned = "'${DomainEvent.ITEM_TRANSITIONED}'"
            val roles = LinkedHashMap<String, Long>()
            var events = LongArray(FIGURES)
            var cost = LongArray(FIGURES)
            val dwell = LinkedHashMap<String, Long>()
            selectSql(
                "WITH mem AS MATERIALIZED (SELECT unhex(value) AS id FROM json_each(?)), " +
                    "ev AS MATERIALIZED (SELECT e.type AS t, e.data AS data FROM events e WHERE e.run_id = unhex(?)), " +
                    "tr AS MATERIALIZED (SELECT e.entity_id AS eid, e.seq AS seq, e.occurred_at AS at, e.data AS data " +
                    "FROM mem CROSS JOIN events e WHERE e.entity_id = mem.id AND +e.type = $transitioned " +
                    "AND +e.occurred_at >= ? AND +e.occurred_at < ? " +
                    "UNION ALL SELECT e.entity_id, e.seq, e.occurred_at, e.data FROM mem CROSS JOIN events e " +
                    "WHERE e.entity_id = mem.id AND e.seq = (SELECT MAX(p.seq) FROM events p " +
                    "WHERE p.entity_id = mem.id AND +p.type = $transitioned AND +p.occurred_at < ?)), " +
                    "iv AS (SELECT json_extract(data, '$.toRole') AS role, json_extract(data, '$.blockedReason') AS reason, " +
                    "at, LEAD(at) OVER (PARTITION BY eid ORDER BY seq) AS nxt FROM tr) " +
                    "SELECT 'role' AS m, w.role AS k, COUNT(*) AS n1, 0 AS n2, 0 AS n3, 0 AS n4, 0 AS n5, " +
                    "NULL AS a, NULL AS b FROM work_items w " +
                    "WHERE w.id IN (SELECT id FROM mem) AND w.role IS NOT NULL GROUP BY w.role " +
                    "UNION ALL SELECT 'events', NULL, " +
                    "COALESCE(SUM(t = $transitioned), 0), " +
                    "COALESCE(SUM(t = $transitioned AND json_extract(data, '$.origin') = '$CASCADE'), 0), " +
                    "COALESCE(SUM(t = '${DomainEvent.TRANSITION_REJECTED}'), 0), " +
                    "COALESCE(SUM(t = '${DomainEvent.NOTE_UPSERTED}'), 0), 0, NULL, NULL FROM ev " +
                    "UNION ALL SELECT 'cost', NULL, COUNT(*), COALESCE(SUM(outcome = 'error'), 0), " +
                    "COALESCE(SUM(attempts - 1), 0), COALESCE(SUM(response_bytes), 0), COALESCE(SUM(response_tokens_est), 0), " +
                    "NULL, NULL FROM call_log WHERE run_id = unhex(?) " +
                    "UNION ALL SELECT 'dwell', reason, 0, 0, 0, 0, 0, at, nxt FROM iv " +
                    "WHERE role = '$BLOCKED_ROLE' AND (nxt IS NULL OR nxt > ?)",
                args
            ) { rs ->
                while (rs.next()) {
                    val m = rs.getString("m")
                    if (m == "dwell") {
                        val reason = BlockedReason.effectiveOfWire(rs.getString("k")).wire
                        val start = maxOf(UtcTimestamp.parse(rs.getString("a")), query.since)
                        val end = rs.getString("b")?.let { minOf(UtcTimestamp.parse(it), query.until) } ?: query.until
                        if (end.isAfter(start)) dwell[reason] = (dwell[reason] ?: 0L) + Duration.between(start, end).toMillis()
                        continue
                    }
                    val figures = LongArray(FIGURES) { rs.getLong("n${it + 1}") }
                    when (m) {
                        "role" -> rs.getString("k")?.let { roles[it] = figures[0] }
                        "events" -> events = figures
                        "cost" -> cost = figures
                    }
                }
            }
            RunRollupCounts(
                roleCounts = roles,
                transitions = events[0],
                cascades = events[1],
                rejected = events[2],
                notesWritten = events[3],
                calls = cost[0],
                errors = cost[1],
                retries = cost[2],
                responseBytes = cost[3],
                responseTokensEst = cost[4],
                dwellMs = dwell
            )
        }

    override suspend fun runEndedRollup(runId: UUID): String? =
        databaseManager.readTx {
            selectSql(
                "SELECT json_extract(data, '$.rollup') FROM events WHERE entity_id = unhex(?) " +
                    "AND type = '${DomainEvent.RUN_ENDED}' ORDER BY seq DESC LIMIT 1",
                listOf(TextColumnType() to hex(runId))
            ) { rs -> listOfNotNull(if (rs.next()) rs.getString(1) else null) }.firstOrNull()
        }

    private fun filter(query: UsageQuery): Pair<String, List<Pair<IColumnType<*>, Any?>>> =
        filter(query.since, query.until, query.scopeRootIds, query.rootId)

    /** The WHERE clause of a window (window, scope roots, rootId) over `at` and `root_id` and its bound arguments, in placeholder order. */
    private fun filter(
        since: Instant,
        until: Instant,
        scopeRootIds: Set<UUID>?,
        rootId: UUID?
    ): Pair<String, List<Pair<IColumnType<*>, Any?>>> {
        val roots = rootFilter(scopeRootIds, rootId, "root_id")
        val args =
            mutableListOf<Pair<IColumnType<*>, Any?>>(
                TextColumnType() to UtcTimestamp.format(since),
                TextColumnType() to UtcTimestamp.format(until)
            )
        args += roots.second
        return "at >= ? AND at < ?" + roots.first to args
    }

    /** The root-visibility clauses of [query] over [column] (each starts with ` AND `) and their bound arguments, in placeholder order. */
    private fun rootFilter(
        query: UsageQuery,
        column: String
    ): Pair<String, List<Pair<IColumnType<*>, Any?>>> = rootFilter(query.scopeRootIds, query.rootId, column)

    /** The root-visibility clauses over [column] (each starts with ` AND `) and their bound arguments, in placeholder order. */
    private fun rootFilter(
        scopeRootIds: Set<UUID>?,
        rootId: UUID?,
        column: String
    ): Pair<String, List<Pair<IColumnType<*>, Any?>>> {
        val sql = StringBuilder()
        val args = ArrayList<Pair<IColumnType<*>, Any?>>()
        scopeRootIds?.let { roots ->
            sql.append(" AND $column IN (${WorkViewSql.ID_SET_SELECT})")
            args += WorkViewSql.idSetArgument(roots)
        }
        rootId?.let { root ->
            sql.append(" AND $column IN (${WorkViewSql.ID_SET_SELECT})")
            args += WorkViewSql.idSetArgument(listOf(root))
        }
        return sql.toString() to args
    }

    /** The group expression over `usage_daily`; a sentinel maps back to NULL. `principal` is raw-only. */
    private fun dailyGroupExpression(dimension: UsageDimension): String =
        when (dimension) {
            UsageDimension.TOOL -> "tool"
            UsageDimension.OPERATION -> "NULLIF(operation, '')"
            UsageDimension.HOST -> "NULLIF(host, '')"
            UsageDimension.SURFACE -> "surface"
            UsageDimension.PRINCIPAL_KIND -> "NULLIF(principal_kind, '')"
            UsageDimension.ERROR_CODE -> "NULLIF(error_code, '')"
            UsageDimension.DAY -> "day"
            UsageDimension.PRINCIPAL -> throw IllegalArgumentException("usage_daily has no principal id")
        }

    private fun readPage(rs: java.sql.ResultSet): UsagePage {
        var total = 0
        val rows = ArrayList<UsageRow>()
        while (rs.next()) {
            total = rs.getInt("total")
            rs.getLong("calls")
            if (rs.wasNull()) continue
            rows +=
                UsageRow(
                    key = rs.getString("k"),
                    calls = rs.getLong("calls"),
                    errors = rs.getLong("errors"),
                    responseBytes = rs.getLong("response_bytes"),
                    responseTokensEst = rs.getLong("response_tokens"),
                    latencySumMs = rs.getLong("latency_sum"),
                    maxLatencyMs = rs.getLong("latency_max"),
                    retries = rs.getLong("retries"),
                    replays = rs.getLong("replays")
                )
        }
        return UsagePage(rows, total)
    }

    private companion object {
        /** The count + page tail shared by the raw and daily reads; the LEFT JOIN keeps the total row for an empty page. */
        const val PAGE_SQL =
            "SELECT t.total, p.* FROM (SELECT COUNT(*) AS total FROM g) t " +
                "LEFT JOIN (SELECT * FROM g ORDER BY calls DESC, k ASC LIMIT ? OFFSET ?) p ON 1 = 1 " +
                "ORDER BY p.calls DESC, p.k ASC"

        /** The claim.* and lease.* event types a `contention` report reads. */
        val CONTENTION_TYPES =
            listOf(
                DomainEvent.CLAIM_ACQUIRED,
                DomainEvent.CLAIM_RELEASED,
                DomainEvent.CLAIM_REJECTED,
                DomainEvent.CLAIM_EXPIRED,
                DomainEvent.LEASE_ACQUIRED,
                DomainEvent.LEASE_RELEASED,
                DomainEvent.LEASE_REJECTED,
                DomainEvent.LEASE_EXPIRED
            )

        /** The result-row label prefix of a `relatedFollowThrough` signal (a fixed literal, never caller input). */
        const val FOLLOW_THROUGH_PREFIX = "followThrough:"

        /**
         * The subtree CTEs of a rollup, bound to ONE `?` (the anchor id as 32 hex digits): `walk` descends `parent_id`
         * (idx_work_items_parent) from the anchor, inclusive, bounded at [MAX_TRAVERSAL_DEPTH] levels so cyclic data
         * terminates; `sub` is the distinct subtree item set, whatever each item's lifecycle; `ents` adds the CURRENT
         * notes of those items (idx_notes_item), since a note event's entity is the note.
         */
        const val SUBTREE_CTES =
            "WITH RECURSIVE walk(id, lvl) AS (SELECT id, 0 FROM work_items WHERE id = unhex(?) " +
                "UNION SELECT c.id, w.lvl + 1 FROM work_items c JOIN walk w ON c.parent_id = w.id " +
                "WHERE w.lvl < $MAX_TRAVERSAL_DEPTH), " +
                "sub AS MATERIALIZED (SELECT DISTINCT id FROM walk), " +
                "ents AS MATERIALIZED (SELECT id FROM sub UNION SELECT n.id FROM notes n " +
                "WHERE n.work_item_id IN (SELECT id FROM sub))"

        /** `data.origin` of a cascaded `item.transitioned`. */
        const val CASCADE = "cascade"

        /** The numeric columns `n1`..`n5` of an anchor-rollup result row. */
        const val FIGURES = 5

        /** `data.toRole` of an `item.transitioned` into the blocked role. */
        const val BLOCKED_ROLE = "blocked"
    }

    /**
     * Four statements, each over `events` only: the guard refusals grouped by (point, check, seat), the digest sums per
     * seat, the rejections per code, and whether an overflow row exists. A run is read through `idx_events_run_seq`, a
     * window through `idx_events_type_occurred` (the root and scope as one bound id set); no `work_items` join.
     */
    override suspend fun refusals(query: RefusalsQuery): RefusalCounts =
        databaseManager.readTx {
            val refused = refusalFilter(DomainEvent.GUARD_REFUSED, query)
            val digested = refusalFilter(DomainEvent.RULE_DIGEST, query)
            val rejected = refusalFilter(DomainEvent.TRANSITION_REJECTED, query)
            val refusals =
                capped(
                    "SELECT json_extract(e.data, '$.point') AS point, json_extract(e.data, '$.check') AS chk, e.seat AS seat, " +
                        "COUNT(*) AS n FROM events e WHERE ${refused.first} GROUP BY point, chk, seat",
                    "n DESC, point ASC, chk ASC, seat ASC",
                    refused.second
                ) { RefusalRow(it.getString("point"), it.getString("chk"), it.getString("seat"), it.getLong("n")) }
            val digests =
                capped(
                    "SELECT e.seat AS seat, COALESCE(SUM(json_extract(e.data, '$.count')), 0) AS n " +
                        "FROM events e WHERE ${digested.first} GROUP BY seat",
                    "n DESC, seat ASC",
                    digested.second
                ) { DigestRow(it.getString("seat"), it.getLong("n")) }
            val rejections =
                capped(
                    "SELECT json_extract(e.data, '$.code') AS code, COUNT(*) AS n FROM events e WHERE ${rejected.first} GROUP BY code",
                    "n DESC, code ASC",
                    rejected.second
                ) { RejectionRow(it.getString("code"), it.getLong("n")) }
            val overflow =
                selectSql(
                    "SELECT COUNT(*) AS n FROM events e WHERE ${refused.first} AND json_extract(e.data, '$.overflow') = 1",
                    refused.second
                ) { rs -> rs.next() && rs.getLong("n") > 0 }
            RefusalCounts(refusals, digests, rejections, overflow)
        }

    /** The WHERE clause over `events e` for [type]: the run's stamp, or the window and the root filters. */
    private fun refusalFilter(
        type: String,
        query: RefusalsQuery
    ): Pair<String, List<Pair<IColumnType<*>, Any?>>> {
        val runId = query.runId
        if (runId != null) return "e.type = '$type' AND e.run_id = unhex(?)" to listOf(TextColumnType() to hex(runId))
        return eventFilter(
            types = listOf(type),
            since = checkNotNull(query.since),
            until = checkNotNull(query.until),
            scopeRootIds = query.scopeRootIds,
            scopeTags = emptySet(),
            rootId = query.rootId,
            extra = null
        )
    }

    /**
     * The groups of [inner] (columns [order] names, plus `n`) as the first [ReportQueries.REFUSALS_LIST_CAP] rows by [order]
     * with the total group count; the LEFT JOIN keeps the total when there is no group (the row then has a NULL `n`).
     */
    private fun <T : Any> JdbcTransaction.capped(
        inner: String,
        order: String,
        args: List<Pair<IColumnType<*>, Any?>>,
        row: (java.sql.ResultSet) -> T
    ): CappedRows<T> =
        selectSql(
            "WITH g AS MATERIALIZED ($inner) SELECT t.total AS total, p.* FROM (SELECT COUNT(*) AS total FROM g) t " +
                "LEFT JOIN (SELECT * FROM g ORDER BY $order LIMIT ${ReportQueries.REFUSALS_LIST_CAP}) p ON 1 = 1 " +
                "ORDER BY ${order.split(", ").joinToString(", ") { "p.$it" }}",
            args
        ) { rs ->
            var total = 0
            val rows = ArrayList<T>()
            while (rs.next()) {
                total = rs.getInt("total")
                rs.getLong("n")
                if (rs.wasNull()) continue
                rows += row(rs)
            }
            CappedRows(rows, total)
        }

    /** [id] as the 32 lower-case hex digits `unhex(?)` takes. */
    private fun hex(id: UUID): String = id.toString().replace("-", "")

    /**
     * The FROM source of an `events` read aliased `e`: a tag-scoped read inner-joins the item row (`w`), so an event whose
     * item is gone has no tags and is invisible; the other scopes read the events alone.
     */
    private fun eventSource(scopeTags: Set<String>): String =
        if (scopeTags.isEmpty()) "events e" else "events e JOIN work_items w ON w.id = e.entity_id"

    /** The WHERE clause over `events e` (types, half-open window, scope roots, tags, rootId, [extra]) and its bound arguments. */
    private fun eventFilter(
        types: List<String>,
        since: Instant,
        until: Instant,
        scopeRootIds: Set<UUID>?,
        scopeTags: Set<String>,
        rootId: UUID?,
        extra: String?
    ): Pair<String, List<Pair<IColumnType<*>, Any?>>> {
        val clauses = ArrayList<String>()
        val args = ArrayList<Pair<IColumnType<*>, Any?>>()
        if (types.size == 1) {
            clauses += "e.type = '${types.single()}'"
        } else {
            clauses += "e.type IN (${types.joinToString(", ") { "'$it'" }})"
        }
        clauses += "e.occurred_at >= ?"
        args += TextColumnType() to UtcTimestamp.format(since)
        clauses += "e.occurred_at < ?"
        args += TextColumnType() to UtcTimestamp.format(until)
        extra?.let { clauses += it }
        scopeRootIds?.let { roots ->
            clauses += "e.root_id IN (${WorkViewSql.ID_SET_SELECT})"
            args += WorkViewSql.idSetArgument(roots)
        }
        rootId?.let { root ->
            clauses += "e.root_id IN (${WorkViewSql.ID_SET_SELECT})"
            args += WorkViewSql.idSetArgument(listOf(root))
        }
        if (scopeTags.isNotEmpty()) {
            clauses += TagAllowlistSql.render("w.tags", scopeTags.size)
            TagAllowlistSql.args(scopeTags).forEach { args += TextColumnType() to it }
        }
        return clauses.joinToString(" AND ") to args
    }

    /** A JSON array of [values], bound to one `json_each(?)` parameter. */
    private fun jsonArray(values: Collection<String>): String = JsonArray(values.map { JsonPrimitive(it) }).toString()

    private fun groupExpression(dimension: UsageDimension): String =
        when (dimension) {
            UsageDimension.TOOL -> "tool"
            UsageDimension.OPERATION -> "operation"
            UsageDimension.HOST -> "host"
            UsageDimension.SURFACE -> "surface"
            UsageDimension.PRINCIPAL_KIND -> "principal_kind"
            UsageDimension.ERROR_CODE -> "error_code"
            UsageDimension.DAY -> "substr(at, 1, 10)"
            UsageDimension.PRINCIPAL -> "principal_id"
        }
}
