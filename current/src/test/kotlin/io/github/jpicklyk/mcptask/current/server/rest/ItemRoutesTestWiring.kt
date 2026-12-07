package io.github.jpicklyk.mcptask.current.server.rest

import io.github.jpicklyk.mcptask.current.server.RepositoryProvider
import io.github.jpicklyk.mcptask.current.server.ToolExecutionContext
import io.github.jpicklyk.mcptask.current.server.tool.ToolRegistry
import io.github.jpicklyk.mcptask.current.server.tool.buildToolSpecs
import io.github.jpicklyk.mcptask.current.test.tools.testToolDispatcher
import io.ktor.server.routing.Route

/**
 * Test wiring for the item resource GETs: since Q19 [itemRoutes] dispatches `items_read` through the production tool
 * registry and dispatcher. This overload builds both over [provider] (a [ToolExecutionContext] with its default unit of
 * work), so a route test that only has a repository provider mounts the same production routes.
 */
fun Route.itemRoutes(provider: RepositoryProvider) {
    itemRoutes(ToolRegistry(buildToolSpecs()), testToolDispatcher(ToolExecutionContext(provider)))
}
