package io.github.jpicklyk.mcptask.current.test

import io.github.jpicklyk.mcptask.current.claim.ClaimService
import io.github.jpicklyk.mcptask.current.claim.LeaseStore
import io.github.jpicklyk.mcptask.current.config.NoOpStatusLabelService
import io.github.jpicklyk.mcptask.current.config.SchemaPinService
import io.github.jpicklyk.mcptask.current.config.statusLabelKey
import io.github.jpicklyk.mcptask.current.dependency.DependencyStore
import io.github.jpicklyk.mcptask.current.item.WorkItemRepository
import io.github.jpicklyk.mcptask.current.lifecycle.AdvanceService
import io.github.jpicklyk.mcptask.current.lifecycle.LifecycleStoreProvider
import io.github.jpicklyk.mcptask.current.lifecycle.PendingDecisionWithdrawal
import io.github.jpicklyk.mcptask.current.lifecycle.TransitionPolicy
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.Trigger
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.model.lease.ResourceDefinition
import io.github.jpicklyk.mcptask.current.model.lease.ResourceRequirement
import io.github.jpicklyk.mcptask.current.model.schema.IndependencePolicy
import io.github.jpicklyk.mcptask.current.model.schema.WorkItemSchema
import io.github.jpicklyk.mcptask.current.note.NoteStore
import io.github.jpicklyk.mcptask.current.platform.port.Clock
import io.github.jpicklyk.mcptask.current.platform.port.UnitOfWork
import java.util.UUID

/** The built-in status labels under the shared key rule: what a test that does not care about labels runs with. */
val TEST_DEFAULT_LABEL_FOR: suspend (Trigger, Role) -> String? =
    { trigger, target -> NoOpStatusLabelService.resolveLabel(statusLabelKey(trigger, target)) }

/**
 * An [AdvanceService] for tests. [AdvanceService] takes no defaulted parameter (a default compiles unwired), so every
 * default a test may leave out lives here: no leases, no requirements, no registry, leases enforced, the default
 * independence policy, the system clock, the default policy, no pin writer, no open run and no withdrawal.
 */
fun testAdvanceService(
    workItemRepository: WorkItemRepository,
    dependencyRepository: DependencyStore,
    noteRepository: NoteStore,
    unitOfWork: UnitOfWork<LifecycleStoreProvider>,
    claimService: ClaimService,
    labelFor: suspend (Trigger, Role) -> String? = TEST_DEFAULT_LABEL_FOR,
    schemaResolver: suspend (WorkItem) -> WorkItemSchema? = { null },
    resourceLeaseRepository: LeaseStore? = null,
    resourceRequirementsResolver: suspend (WorkItem) -> List<ResourceRequirement> = { emptyList() },
    resourceRegistryResolver: suspend (UUID?) -> Map<String, ResourceDefinition> = { emptyMap() },
    resourceLeasesEnforced: Boolean = true,
    independencePolicyResolver: suspend (WorkItem) -> IndependencePolicy = { IndependencePolicy.DEFAULT },
    clock: Clock = Clock.SYSTEM,
    policy: TransitionPolicy = TransitionPolicy(),
    schemaPinService: SchemaPinService? = null,
    openRunResolver: suspend (UUID) -> UUID? = { null },
    withdrawal: PendingDecisionWithdrawal = PendingDecisionWithdrawal.NONE
): AdvanceService =
    AdvanceService(
        workItemRepository = workItemRepository,
        dependencyRepository = dependencyRepository,
        noteRepository = noteRepository,
        labelFor = labelFor,
        schemaResolver = schemaResolver,
        unitOfWork = unitOfWork,
        resourceLeaseRepository = resourceLeaseRepository,
        resourceRequirementsResolver = resourceRequirementsResolver,
        resourceRegistryResolver = resourceRegistryResolver,
        resourceLeasesEnforced = resourceLeasesEnforced,
        independencePolicyResolver = independencePolicyResolver,
        clock = clock,
        policy = policy,
        claimService = claimService,
        schemaPinService = schemaPinService,
        openRunResolver = openRunResolver,
        withdrawal = withdrawal
    )
