import { createRequire } from 'node:module'

const { KnowledgeWorkerService } = createRequire(import.meta.url)('./backend/dist/engine.cjs')
let service
let registration
let lane = Promise.resolve()
let nextId = 0

export default function activate(orca) {
  if (typeof orca.knowledge?.handle !== 'function') {
    throw new Error('Knowledge requires an Orca build with the Knowledge backend channel')
  }
  service = new KnowledgeWorkerService()
  registration = orca.knowledge.handle((request) => {
    // Storage is serialized; cancellation retires this process rather than replaying a write.
    const task = lane.then(() =>
      service.handle({
        ...request,
        id: nextId++,
        authority: { ...request.authority, revocation: new SharedArrayBuffer(4) }
      })
    )
    lane = task.catch(() => undefined)
    return task
  })
}

export async function deactivate() {
  registration?.dispose()
  await lane
  service?.close()
}
