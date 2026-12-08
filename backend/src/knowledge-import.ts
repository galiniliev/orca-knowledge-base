import { posix } from 'node:path'
import { readFolderDocument } from './knowledge-folder-browser'
import { decodeKnowledgeRecord, knowledgeDigest } from './knowledge-record-codec'
import { knowledgePublicationId } from './knowledge-publication-request'
import { knowledgePageSections } from './knowledge-page-budget'
import { parseKnowledgeYaml } from './knowledge-yaml'

export async function readKnowledgeImport(root: string, path: string) {
  const raw = await readFolderDocument(root, path, true)
  let body = raw
  let title: string | undefined
  let id: string | undefined
  const header = /^(?:---\r?\n)([\s\S]*?)^---(?:\r?\n|$)/m.exec(raw)
  if (raw.startsWith('---\n') || raw.startsWith('---\r\n')) {
    if (!header || header.index !== 0) throw new Error('Unclosed Markdown frontmatter')
    const metadata = parseKnowledgeYaml(header[1]!) as Record<string, unknown> | null
    if (metadata?.format === 'knowledge-record-v1') {
      const record = decodeKnowledgeRecord(path, Buffer.from(raw))
      if (
        record.metadata.kind !== 'page' ||
        record.metadata.lifecycle !== 'active' ||
        record.metadata.scope.visibility !== 'private'
      ) {
        return {
          skipped: 'Legacy assertions, inactive pages and conversation records are not imported'
        } as const
      }
      id = record.metadata.id
      body = record.body
    }
    if (typeof metadata?.title === 'string') title = metadata.title.trim()
  }

  title ||= knowledgePageSections(body)
    .find((heading) => heading.level === 1)
    ?.heading.trim()
  title ||= posix.basename(path, posix.extname(path)).replace(/[-_]+/g, ' ').trim() || path
  if (!body.trim()) return { skipped: 'Empty document' } as const

  const parts: string[] = []
  const headings = knowledgePageSections(body).map(({ start }) => start)
  for (let offset = 0; offset < body.length;) {
    let end = Math.min(body.length, offset + 12000)
    if (end < body.length) {
      const minimum = offset + Math.max(6000, Math.ceil(body.length / 25))
      const boundary =
        headings.findLast((start) => start <= end && start > minimum) ??
        body.lastIndexOf('\n', end - 1) + 1
      if (boundary > minimum) end = boundary
      else if (/^[\uDC00-\uDFFF]$/.test(body[end]!)) end--
    }
    parts.push(body.slice(offset, end))
    offset = end
  }
  const provenance = { path, sha256: knowledgeDigest(raw), ...(id ? { recordId: id } : {}) }
  return {
    requestId: knowledgePublicationId(JSON.stringify(['markdown-import', root, path])),
    items: parts.map((part, index) => {
      const suffix = parts.length > 1 ? ` (part ${index + 1} of ${parts.length})` : ''
      return {
        key: `part-${index + 1}`,
        kind: 'page' as const,
        input: {
          type: 'note',
          title: title.slice(0, 200 - suffix.length) + suffix,
          body: part,
          metadata: { imported_from: provenance }
        }
      }
    })
  }
}
