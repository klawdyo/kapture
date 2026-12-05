// Máquina de estados finitos da barra de ferramentas e utilitários de arquivo salvo.

/** Estados possíveis de exibição da barra de ferramentas. */
export type BarView = 'home' | 'cfg' | 'pick' | 'countdown' | 'pill' | 'done'

/** Eventos que provocam transição de estado na barra. */
export type BarEv =
  | 'OPEN_CFG'
  | 'OPEN_PICK'
  | 'START_COUNT'
  | 'START_REC'
  | 'FINISH_REC'
  | 'REC_IDLE'
  | 'BACK'

/**
 * Tabela pura de transições da barra.
 * Garante que apenas mudanças de tela válidas ocorram e nunca deixa dois painéis sobrepostos.
 */
export function step(view: BarView, ev: BarEv): BarView {
  switch (ev) {
    case 'OPEN_CFG':
      return view === 'cfg' ? 'home' : view === 'home' || view === 'done' ? 'cfg' : view
    case 'OPEN_PICK':
      return view === 'home' || view === 'done' || view === 'cfg' ? 'pick' : view
    case 'START_COUNT':
      return view === 'home' || view === 'pick' || view === 'done' ? 'countdown' : view
    case 'START_REC':
      return 'pill'
    case 'FINISH_REC':
      return view === 'pill' ? 'done' : view
    case 'REC_IDLE':
      return view === 'pill' ? 'home' : view
    case 'BACK':
      return view === 'pill' ? 'pill' : 'home'
  }
}

/** Separa um caminho em nome-base (sem pasta e sem extensão) e extensão em maiúsculas. */
export function splitPath(path: string): { stem: string; ext: string } {
  const file = path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1)
  const dot = file.lastIndexOf('.')
  if (dot <= 0) return { stem: file, ext: 'MP4' }
  return { stem: file.slice(0, dot), ext: file.slice(dot + 1).toUpperCase() }
}

/** Formata bytes em texto legível (ex.: 850 KB, 4,2 MB). */
export function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${Math.round(kb)} KB`
  const mb = kb / 1024
  if (mb < 1024) return `${mb.toFixed(1).replace('.', ',')} MB`
  return `${(mb / 1024).toFixed(2).replace('.', ',')} GB`
}
