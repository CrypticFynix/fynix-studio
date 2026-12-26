export type DocumentMeta = {
  path: string | null
  name: string | null
}

export type UnsavedChoice = 'save' | 'dont-save' | 'cancel'

export function formatWindowTitle({ dirty, documentName }: { dirty: boolean; documentName?: string | null }) {
  const base = documentName ? `Fynix Studio — ${documentName}` : 'Fynix Studio'
  return dirty ? `${base} •` : base
}

export function createDocumentState(initialToken = 'root') {
  let savedToken = initialToken
  let path: string | null = null
  let name: string | null = null

  return {
    isDirty(token: string) {
      return token !== savedToken
    },
    markSaved(token: string, next?: Partial<DocumentMeta>) {
      savedToken = token
      if (next && 'path' in next) path = next.path ?? null
      if (next && 'name' in next) name = next.name ?? null
    },
    savedToken() {
      return savedToken
    },
    meta(): DocumentMeta {
      return { path, name }
    },
  }
}

export type DocumentState = ReturnType<typeof createDocumentState>
