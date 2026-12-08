# Bot architecture refactoring

This folder records the staged refactor toward feature folders with explicit command, service, repository, presentation, and runtime responsibilities.

| Stage | Scope                                 | Documents                                                                                                                                              |
| ----- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1     | Bootstrap, routing, and trading       | [Brainstorm](bot-structure-brainstorm.md), [design](bot-structure-design.md), [plan](bot-structure-plan.md), [validation](bot-structure-validation.md) |
| 2     | Roll allowances and cooldowns         | [Design](roll-allowance-design.md), [plan](roll-allowance-plan.md), [validation](roll-allowance-validation.md)                                         |
| 3     | Roll publication, claims, and closure | [Design](roll-lifecycle-design.md), [plan](roll-lifecycle-plan.md), [validation](roll-lifecycle-validation.md)                                         |
| 4     | Roll presentation                     | [Design](roll-presentation-design.md), [plan](roll-presentation-plan.md), [validation](roll-presentation-validation.md)                                |
| 5     | Roll module organization              | [Design](lib-organization-design.md), [plan](roll-module-organization-plan.md), [validation](roll-module-organization-validation.md)                   |

For future stages, add documents here using a descriptive feature prefix and add a row to this index. Record scope, approved design, implementation plan, and verification results. Keep gameplay documentation outside this folder unless it specifically documents the architecture refactor.
