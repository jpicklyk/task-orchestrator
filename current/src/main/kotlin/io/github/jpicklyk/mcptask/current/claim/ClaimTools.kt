package io.github.jpicklyk.mcptask.current.claim

import io.github.jpicklyk.mcptask.current.claim.internal.wire.ExpirySweeper
import io.github.jpicklyk.mcptask.current.claim.internal.wire.resourceLeaseRoutes
import io.github.jpicklyk.mcptask.current.platform.rest.RouteContribution
import io.github.jpicklyk.mcptask.current.platform.shutdown.BackgroundJob

/** The claim slice's contributions to the server: its background job and its operator routes. */
object ClaimTools {
    /** The job that reports expired claims and removes lapsed resource leases. */
    fun expirySweeper(claimService: ClaimService): BackgroundJob = ExpirySweeper(claimService)

    /** The operator resource-lease routes. */
    fun leaseRoutes(claimService: ClaimService): RouteContribution = RouteContribution { it.resourceLeaseRoutes(claimService) }
}
