---
name: breakdown
description: "Internal, loaded by the planning skills and by orchestration sessions: how to break a planned scope down into child items and dependency edges in Task Orchestrator, in any schema. Use whenever work is about to get child items (planning, materializing an approved plan, adding child items under a parent): what one child is, which `blocks` edges to add, what may run at the same time, and where to record it."
user-invocable: false
---

# Breakdown

A breakdown divides a planned scope into child items under one parent and adds the dependency edges between them. The parent's schema decides what the work looks like; this skill holds only what is true under any schema.

It applies to types with a lifecycle. A lifecycle-free item never transitions, so it takes no `blocks` edge and forms no wave: file it under its parent or link it, and stop here.

## What one child is

Read the declared types and their note guidance before you divide anything. A child item is whatever the parent's schema says one delivery is. Where a note's guidance, or a skill a schema note binds, says how to divide the work, follow it on top of this one.

Size each child so it can be finished and judged on its own: whether it is done can be told without waiting for a sibling. A part that cannot be finished or judged alone belongs to its neighbour, and small related results that can be judged together are one child. So are results that can only be produced one after another by building on each other, unless the first must be released and observed before the next, or its result decides what is built next: dividing them saves no time, and each new worker starts by relearning what the last one knew. Results that need nothing from each other, directly or through a part they share, are separate children when they serve different purposes, are too much to judge at once, or are risky enough to need their own check. A scope that is one result gets no child and no building agent: the session builds it on the parent.

## Edges

Add a `blocks` edge only for a real need: one item cannot start meaningfully, or cannot be judged, until the other is done. An order somebody would merely prefer is not an edge. Every edge has a reason you can state.

## Running together

Items with no unmet edge can run at the same time, so they must not change the same thing (a document, a record, a file, an environment) unless the run serializes those changes with a lock or a lease. When nothing does, order the two with an edge or make them one item. When the run does, sharing alone is no reason for an edge.

## Waves

Read the waves off the edges instead of designing them: the first wave is the items with no blocker, each later one the items whose blockers are all in earlier waves. An item that seems to be in the wrong wave means an edge is missing or is not real.

## Record

Record the items, the edges and each edge's reason where the parent's schema asks for them: a note whose guidance calls for the breakdown, in the form that guidance gives. Where no note asks, the items and edges on the server are the record; do not add a note of your own.

Then give the parent each declared trait whose `appliesWhen` (`config` `effective` `traits`) the cut now fits.
