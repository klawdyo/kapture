// Lógica da janela da barra de ferramentas (controlada pela máquina de estados `domain/fsm`).
import { computed, ref, watch } from 'vue'
import { buildCfg, targetOpts } from '../domain/cfg'
import { msg } from '../domain/err'
import { fmtBytes, splitPath, step, type BarEv, type BarView } from '../domain/fsm'
import { idle, isActive, isPaused } from '../domain/rec'
import { barSize } from '../domain/size'
import { fmt } from '../domain/time'
import type { Devices, Mode, RecState, Region, Targets } from '../domain/types'
import { ports } from '../ports'
import type { Off } from '../ports/types'

/** Detalhes exibidos na tela pós-gravação (`done`). */
export interface DoneInfo {
  path: string
  stem: string
  ext: string
  sizeText: string
  durText: string
  thumb?: string
}

export function useToolbar() {
  const b = ports().backend
  const mode = ref<Mode>('screen')
  const cam = ref('') // '' = sem câmera
  const mic = ref('') // '' = sem microfone
  const tid = ref('') // alvo (monitor/janela) selecionado
  const sys = ref(true) // áudio do sistema
  const fps = ref('30')
  const devs = ref<Devices>({ cams: [], mics: [] })
  const tg = ref<Targets>({ monitors: [], wins: [] })
  const level = ref(0)
  const rec = ref<RecState>(idle)
  const err = ref('')
  const saved = ref('') // caminho do último MP4
  const doneInfo = ref<DoneInfo | null>(null) // metadados do vídeo salvo na tela de detalhes
  const draftName = ref('') // nome editável na tela de detalhes
  const view = ref<BarView>('home') // estado atual da máquina de estados
  const countdown = ref(0) // contagem regressiva (3..1) antes de iniciar
  const delay = ref(true) // contagem regressiva de 3 s habilitada
  const saving = ref(false) // finalizando e gravando o MP4 no disco
  const shield = ref(true) // oculta a barra durante a gravação (e de prints)
  let offs: Off[] = []
  let timer: ReturnType<typeof setTimeout> | null = null
  let cancelWait: (() => void) | null = null

  const active = computed(() => isActive(rec.value))
  const paused = computed(() => isPaused(rec.value))
  const clock = computed(() => fmt(rec.value.secs))
  const opts = computed(() => targetOpts(mode.value, tg.value))
  const size = computed(() => barSize(view.value, opts.value.length))
  // O medidor só mostra nível quando há microfone escolhido.
  const lvl = computed(() => (mic.value ? level.value : 0))

  /** Aplica um evento à máquina de estados garantindo transições válidas. */
  function send(ev: BarEv): void {
    view.value = step(view.value, ev)
  }

  // A janela se redimensiona suavemente para acompanhar o estado atual.
  watch(size, (d) => {
    b.fitBar(d.w, d.h).catch((e: unknown) => { err.value = msg(e) })
  })

  // Sincroniza a FSM quando o estado de gravação muda (início ou encerramento externo).
  watch(active, (on) => {
    if (on) send('START_REC')
    else if (!saving.value && view.value === 'pill') send('REC_IDLE')
  })

  /** Executa uma ação capturando o erro para exibição. */
  async function run(fn: () => Promise<void>): Promise<void> {
    err.value = ''
    try {
      await fn()
    } catch (e) {
      err.value = msg(e)
    }
  }

  /** Seleciona o primeiro alvo disponível (ou mantém o atual se ainda existir). */
  function pick(): void {
    const keep = opts.value.some((o) => o.value === tid.value)
    if (!keep) tid.value = opts.value[0]?.value ?? ''
  }

  async function refresh(): Promise<void> {
    rec.value = await b.state()
  }

  /** Recarrega a lista de monitores e janelas do sistema. */
  async function refreshTargets(): Promise<void> {
    await run(async () => {
      tg.value = await b.targets()
      pick()
    })
  }

  /** Limpa o temporizador da contagem regressiva, se houver, resolvendo como cancelado. */
  function clearTimer(): void {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    const cb = cancelWait
    cancelWait = null
    cb?.()
  }

  /** Aguarda `secs` segundos atualizando `countdown`; devolve false se cancelado. */
  function waitCountdown(secs: number): Promise<boolean> {
    clearTimer()
    countdown.value = secs
    send('START_COUNT')
    return new Promise((resolve) => {
      cancelWait = () => resolve(false)
      const stepTick = () => {
        if (countdown.value <= 1) {
          countdown.value = 0
          timer = null
          cancelWait = null
          resolve(true)
          return
        }
        countdown.value--
        timer = setTimeout(stepTick, 1000)
      }
      timer = setTimeout(stepTick, 1000)
    })
  }

  /** Abre a tela de preparação da gravação (oculta a tela inicial e atualiza miniaturas). */
  async function openPick(): Promise<void> {
    err.value = ''
    send('OPEN_PICK')
    await refreshTargets()
  }

  /** Volta à tela inicial (fecha menu, preparação, contagem ou detalhes do vídeo salvo). */
  function back(): void {
    clearTimer()
    countdown.value = 0
    doneInfo.value = null
    send('BACK')
  }

  /** Cancela a preparação ou contagem e volta à tela inicial. */
  function cancelPick(): void {
    back()
  }

  /** Seleciona o tipo de captura: Tela/Janela atualiza miniaturas; Área abre o seletor. */
  async function chooseMode(m: Mode): Promise<void> {
    const prev = mode.value
    mode.value = m
    if (m === 'area') {
      await start()
      // Se o seletor de área foi cancelado (Esc ou Cancelar), desmarca Área voltando ao modo anterior.
      if (view.value === 'pick') mode.value = prev === 'area' ? 'screen' : prev
      return
    }
    await refreshTargets()
  }

  /** Seleciona um alvo (tela ou janela) na grade de miniaturas. */
  function selectTarget(id: string): void {
    tid.value = id
  }

  /** Inicia a gravação (com seleção de área e contagem regressiva quando ativas). */
  async function start(): Promise<void> {
    await run(async () => {
      let region: Region | undefined
      if (mode.value === 'area') {
        const r = await b.pickRegion()
        if (!r) return // cancelado no seletor: permanece nas opções
        region = r
      }
      if (delay.value) {
        const ok = await waitCountdown(3)
        if (!ok) return
      }
      saved.value = ''
      doneInfo.value = null
      const warn = await b.start(
        buildCfg({ mode: mode.value, tid: tid.value, mic: mic.value, sys: sys.value, fps: Number(fps.value), region }),
      )
      await refresh()
      send('START_REC')
      // A gravação começou, mas parte dela (ex.: o áudio) foi dispensada: avisa na barra.
      if (warn) err.value = warn
    })
  }

  /** Encerra a gravação, coleta metadados e transforma a pílula na tela de detalhes. */
  async function stop(): Promise<void> {
    const dur = rec.value.secs
    saving.value = true
    try {
      await run(async () => {
        const path = await b.stop()
        saved.value = path
        const info = await b.savedInfo(path)
        const { stem, ext } = splitPath(info.path)
        doneInfo.value = {
          path: info.path,
          stem,
          ext,
          sizeText: fmtBytes(info.bytes),
          durText: fmt(dur),
          thumb: info.thumb,
        }
        draftName.value = stem
        await refresh()
        send('FINISH_REC')
      })
      if (!doneInfo.value) {
        await refresh().catch(() => {})
        send('REC_IDLE')
      }
    } finally {
      saving.value = false
    }
  }

  /** Renomeia o vídeo MP4 salvo a partir de `draftName`. */
  async function rename(): Promise<void> {
    const cur = doneInfo.value
    if (!cur) return
    await run(async () => {
      const next = await b.renameSaved(cur.path, draftName.value)
      const { stem, ext } = splitPath(next)
      saved.value = next
      doneInfo.value = { ...cur, path: next, stem, ext }
      draftName.value = stem
    })
  }

  /** Sai da tela de detalhes direto para preparar uma nova gravação. */
  async function recordAgain(): Promise<void> {
    doneInfo.value = null
    await openPick()
  }

  /** Alterna pausa/retomada. */
  async function pause(): Promise<void> {
    await run(async () => {
      await (paused.value ? b.resume() : b.pause())
      await refresh()
    })
  }

  /** Alterna gravação (botão na pílula e atalho global). */
  function toggle(): Promise<void> {
    return active.value ? stop() : start()
  }

  /** Troca a câmera e mostra/oculta a janela da webcam. */
  function setCam(id: string): Promise<void> {
    cam.value = id
    return run(() => b.toggleCam(id !== '', id || undefined))
  }

  /** Liga o medidor ao escolher/alterar o microfone; '' o desliga. */
  function setMic(id: string): Promise<void> {
    mic.value = id
    return run(() => (id === '' ? b.micStop() : b.micStart(id)))
  }

  /** Abre a pasta de logs no Explorer. */
  const openLogs = (): Promise<void> => run(() => b.openLogs())

  /** Abre o vídeo salvo ou a pasta dele no Explorer. */
  function openSaved(folder: boolean): Promise<void> {
    return saved.value ? run(() => b.openSaved(saved.value, folder)) : Promise.resolve()
  }

  /** Alterna a proteção que oculta a barra da captura e dos prints ao gravar. */
  function toggleShield(): Promise<void> {
    shield.value = !shield.value
    return run(() => b.setShield(shield.value))
  }

  /** Minimiza a janela da barra. */
  const minimize = (): Promise<void> => run(() => b.minimize())
  /** Fecha a barra (encerra o app). */
  const close = (): Promise<void> => run(() => b.close())

  const toggleSys = (): void => { sys.value = !sys.value }
  const toggleDelay = (): void => { delay.value = !delay.value }
  const toggleCfg = (): void => { send('OPEN_CFG') }

  async function init(): Promise<void> {
    await run(async () => {
      ;[devs.value, tg.value] = await Promise.all([b.devices(), b.targets()])
      pick()
      await refresh()
    })
    offs = await Promise.all([
      b.onMic((l) => { level.value = l }),
      b.onState((s) => { rec.value = s }),
      b.onHotkey(() => { void toggle() }),
    ])
  }

  function dispose(): void {
    clearTimer()
    offs.forEach((f) => f())
    offs = []
    void b.micStop().catch(() => {}) // descarta: desliga o medidor
  }

  return {
    mode, cam, mic, tid, sys, fps, devs, level, rec, err, saved, doneInfo, draftName, view, countdown, delay, saving, shield,
    active, paused, clock, opts, lvl, size,
    init, dispose, start, stop, pause, toggle, openPick, back, cancelPick, chooseMode, selectTarget, refreshTargets,
    rename, recordAgain, setCam, toggleSys, toggleDelay, toggleCfg, toggleShield, setMic, openLogs, openSaved, minimize, close,
  }
}
