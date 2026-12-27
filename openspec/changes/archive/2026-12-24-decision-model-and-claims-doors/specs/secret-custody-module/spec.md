# Spec Delta

## Purpose

Open Second Brain exposes credential custody through a portable module while preserving the authority of each reader and the detection and redaction of secret material.

## ADDED Requirements

### Requirement: The named resolve through the door

The door of `core/brain/secrets` SHALL forward `resolveNamedSecret`, the read-only named resolve the resolver file defines, as a stated contract addition for the callers that pass it to the decision model as the required secret operation. The door SHALL also forward the type `OwnerProtection`, which the files of the decision model and claims take by whole type statements. The pinned inventories SHALL list both names.

#### Scenario: The named resolve is taken through the door

- **WHEN** the handler of the `decision-model` command group needs the named resolve
- **THEN** it takes `resolveNamedSecret` from the door by a literal dynamic import at its demand point, the binding is the one the resolver file defines, and the door test lists the name

#### Scenario: The hooks and the script take the named resolve

- **WHEN** `hooks/lib/pulse-ask-check.ts`, `hooks/lib/agent-context-blocks.ts`, `hooks/recall-inject.ts`, `hooks/neighbour-updates.ts` or `scripts/pulse-ask-closings.ts` resolves a decision-model configuration
- **THEN** it takes `resolveNamedSecret` from the door, each hook by a literal dynamic import at module scope and the script by a static import, and passes it as the required secret operation

#### Scenario: The forward leaves the door

- **WHEN** the forward of `resolveNamedSecret` is removed from the door
- **THEN** the inventory check of the door fails and names the missing export

#### Scenario: A declared module takes the owner protection type

- **WHEN** a file of `core/decision-model` or `core/claims` needs the owner protection operation type
- **THEN** it imports `OwnerProtection` from the door with a whole type statement, and the boundary gate records no inner edge into the owner protection file
