// Regra do quadro da webcam: sempre 1:1.

/** Lado quadrado a aplicar após redimensionar, ou null se já é quadrado. */
export function fit(w: number, h: number): number | null {
  return w === h ? null : Math.max(w, h)
}

/** Limites (px lógicos) e passo de zoom da janela circular da webcam. */
export const CAM_MIN = 96
export const CAM_MAX = 640
export const CAM_STEP = 24

/** Calcula o próximo lado da webcam a partir do giro da roda do mouse. */
export function zoomCam(cur: number, deltaY: number): number {
  if (deltaY === 0) return cur
  const next = cur + (deltaY < 0 ? CAM_STEP : -CAM_STEP)
  return Math.min(CAM_MAX, Math.max(CAM_MIN, next))
}

import type { BarView } from './fsm'

/** Tamanho lógico (px CSS) de uma janela. */
export interface Dim { w: number; h: number }

/** Barra em repouso (igual ao `tauri.conf.json`). */
export const BAR: Dim = { w: 720, h: 136 }
/** Menu de configurações (substitui a barra, sem rodapé). */
export const CFG: Dim = { w: 420, h: 292 }
/** Tela de preparação: modo selecionado + grade de miniaturas (3 colunas) + dispositivos. */
export const PICK_W = 640
export const PICK_BASE_H = 278
export const PICK_ROW_H = 122
export const PICK_MAX_ROWS = 2
/** Barra compacta de contagem regressiva. */
export const COUNT: Dim = { w: 300, h: 86 }
/** Pílula do modo gravando (com folga para o cronômetro e estado de salvamento). */
export const PILL: Dim = { w: 170, h: 48 }
/** Tela de detalhes do vídeo salvo (miniatura, renomear, metadados e ações). */
export const DONE: Dim = { w: 480, h: 278 }

/** Tamanho da janela da barra conforme a tela ativa e a quantidade de miniaturas. */
export function barSize(view: BarView, items = 0): Dim {
  switch (view) {
    case 'pill': return PILL
    case 'cfg': return CFG
    case 'countdown': return COUNT
    case 'done': return DONE
    case 'pick': {
      const rows = Math.min(Math.max(Math.ceil(items / 3), 1), PICK_MAX_ROWS)
      return { w: PICK_W, h: PICK_BASE_H + rows * PICK_ROW_H }
    }
    default: return BAR
  }
}
