// Lógica da janela da barra de ferramentas (dados e ações próprios).
import { computed, ref, watch } from 'vue'
import { buildCfg, targetOpts } from '../domain/cfg'
import { msg } from '../domain/err'
import { idle, isActive, isPaused } from '../domain/rec'
import { barSize } from '../domain/size'
import { fmt } from '../domain/time'
import type { Devices, Mode, RecState, Region, Targets } from '../domain/types'
import { ports } from '../ports'
import type { Off } from '../ports/types'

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
  const cfg = ref(false) // painel de configurações aberto
  const picking = ref(false) // escolha de modo/alvo aberta ao clicar em Gravar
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
  // Linha extra: configurações abertas, escolha de alvo ao gravar ou contagem regressiva.
  const extra = computed(() => cfg.value || picking.value || countdown.value > 0)
  const size = computed(() => barSize(active.value, extra.value))
  // O medidor só mostra nível quando há microfone escolhido.
  const lvl = computed(() => (mic.value ? level.value : 0))

  // A janela acompanha o conteúdo (pílula, barra, barra com linha extra).
  watch(size, (d) => {
    b.fitBar(d.w, d.h).catch((e: unknown) => { err.value = msg(e) })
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

  /** Seleciona o primeiro alvo disponível (ou nenhum). */
  function pick(): void {
    tid.value = opts.value[0]?.value ?? ''
  }

  async function refresh(): Promise<void> {
    rec.value = await b.state()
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
    return new Promise((resolve) => {
      cancelWait = () => resolve(false)
      const step = () => {
        if (countdown.value <= 1) {
          countdown.value = 0
          timer = null
          cancelWait = null
          resolve(true)
          return
        }
        countdown.value--
        timer = setTimeout(step, 1000)
      }
      timer = setTimeout(step, 1000)
    })
  }

  /** Abre o seletor de modo (Tela / Janela / Área) ao clicar em Gravar. */
  function openPick(): void {
    cfg.value = false
    picking.value = true
  }

  /** Cancela a escolha de modo ou a contagem regressiva em andamento. */
  function cancelPick(): void {
    clearTimer()
    countdown.value = 0
    picking.value = false
  }

  /** Inicia a gravação (com seleção de área e contagem regressiva quando ativas). */
  async function start(): Promise<void> {
    await run(async () => {
      let region: Region | undefined
      if (mode.value === 'area') {
        const r = await b.pickRegion()
        if (!r) {
          picking.value = false
          return // cancelado no seletor
        }
        region = r
      }
      picking.value = false
      if (delay.value) {
        const ok = await waitCountdown(3)
        if (!ok) return
      }
      saved.value = ''
      const warn = await b.start(
        buildCfg({ mode: mode.value, tid: tid.value, mic: mic.value, sys: sys.value, fps: Number(fps.value), region }),
      )
      await refresh()
      // A gravação começou, mas parte dela (ex.: o áudio) foi dispensada: avisa na barra.
      if (warn) err.value = warn
    })
  }

  /** Encerra a gravação e sinaliza estado de salvamento enquanto o MP4 é fechado. */
  async function stop(): Promise<void> {
    saving.value = true
    try {
      await run(async () => {
        saved.value = await b.stop()
        await refresh()
      })
    } finally {
      saving.value = false
    }
  }

  /** Alterna pausa/retomada. */
  async function pause(): Promise<void> {
    await run(async () => {
      await (paused.value ? b.resume() : b.pause())
      await refresh()
    })
  }

  /** Alterna gravação (botão e atalho global). */
  function toggle(): Promise<void> {
    return active.value ? stop() : start()
  }

  function setMode(m: Mode): void {
    mode.value = m
    pick()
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
  const toggleCfg = (): void => {
    picking.value = false
    cfg.value = !cfg.value
  }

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
    mode, cam, mic, tid, sys, fps, devs, level, rec, err, saved, cfg, picking, countdown, delay, saving, shield,
    active, paused, clock, opts, lvl, extra, size,
    init, dispose, start, stop, pause, toggle, openPick, cancelPick, setMode, setCam, toggleSys, toggleDelay, toggleCfg, toggleShield, setMic, openLogs, openSaved, minimize, close,
  }
}
