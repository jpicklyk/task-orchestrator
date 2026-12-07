package io.github.jpicklyk.mcptask.current.telemetry

import io.github.jpicklyk.mcptask.current.platform.calltelemetry.CallLogSink
import io.github.jpicklyk.mcptask.current.platform.shutdown.BackgroundJob

/** The off-path call-log writer: the sink the transports submit to, and the job that flushes it. */
interface CallLogJob :
    CallLogSink,
    BackgroundJob
