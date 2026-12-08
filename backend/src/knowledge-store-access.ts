import type { KnowledgeMemoryFlush } from 'orca-build:src/shared/knowledge/knowledge-memory-flush'
import type { KnowledgeScope } from 'orca-build:src/shared/knowledge/knowledge-record'

export type KnowledgeStoreAccess = {
  agentId: string
  memoryFlush?: KnowledgeMemoryFlush
  scope: KnowledgeScope
  writesEnabled: boolean
  assertCurrent: () => void
}
