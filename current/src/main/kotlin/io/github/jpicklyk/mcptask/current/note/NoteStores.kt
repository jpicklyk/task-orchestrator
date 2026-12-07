package io.github.jpicklyk.mcptask.current.note

import io.github.jpicklyk.mcptask.current.note.internal.sqlite.SQLiteNoteRepository
import io.github.jpicklyk.mcptask.current.platform.port.Clock
import io.github.jpicklyk.mcptask.current.platform.sqlite.DatabaseManager

/** The note slice's store factory: callers outside the slice build its SQLite note store here, not by naming its class. */
object NoteStores {
    /** The SQLite [NoteStore] over [db], reading time from [clock]. */
    fun sqlite(
        db: DatabaseManager,
        clock: Clock
    ): NoteStore = SQLiteNoteRepository(db, clock)
}
