package io.github.jpicklyk.mcptask.current.platform.rest

import io.ktor.server.application.Application
import io.ktor.server.routing.Route

/** Routes (or a route-scoped plugin) a slice contributes: the server installs them under the [Route] it chooses. */
fun interface RouteContribution {
    fun install(route: Route)
}

/** An application-level Ktor plugin a slice contributes: the server installs it where its plugin order needs it. */
fun interface AppContribution {
    fun install(application: Application)
}
