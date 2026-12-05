// Testes dos composables (portas FAKE).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeBackend, FakeMedia, FakeUpdates } from '../ports/fake'
import { setPorts } from '../ports'
import { useRegion } from './useRegion'
import { useToolbar } from './useToolbar'
import { useUpdate } from './useUpdate'
import { useWebcam } from './useWebcam'

let b: FakeBackend
let m: FakeMedia
const flush = () => new Promise((r) => setTimeout(r))

beforeEach(() => {
  b = new FakeBackend()
  m = new FakeMedia()
  b.tg = {
    monitors: [{ id: 1, name: 'Tela 1', w: 1920, h: 1080, x: 0, y: 0, primary: true }],
    wins: [{ id: 9, title: 'Notas' }],
  }
  b.dv = { cams: [{ id: 'c1', name: 'Cam' }], mics: [{ id: 'm1', name: 'Mic' }] }
  setPorts({ backend: b, media: m, updates: new FakeUpdates() })
})

describe('useToolbar', () => {
  it('inicializa dispositivos, alvo e assinaturas', async () => {
    const t = useToolbar()
    await t.init()
    expect(t.devs.value.cams).toHaveLength(1)
    expect(t.tid.value).toBe('1')
    b.emit('mic', 0.8)
    expect(t.lvl.value).toBe(0) // sem microfone escolhido
    t.mic.value = 'm1'
    expect(t.lvl.value).toBe(0.8)
    b.emit('state', { state: 'rec', secs: 75 })
    expect(t.active.value).toBe(true)
    expect(t.clock.value).toBe('01:15')
    t.dispose()
    expect(b.subs('mic')).toBe(0)
    expect(b.calls.at(-1)).toEqual(['micStop', undefined]) // descartar desliga o medidor
  })
  it('medidor liga ao escolher o microfone e desliga com nenhum', async () => {
    const t = useToolbar()
    await t.setMic('m1')
    await t.setMic('m2')
    await t.setMic('')
    expect(t.mic.value).toBe('')
    expect(b.calls.filter((c) => c[0].startsWith('mic')).map((c) => [c[0], c[1]])).toEqual([
      ['micStart', 'm1'], ['micStart', 'm2'], ['micStop', undefined],
    ])
    b.fail = 'sem mic'
    await t.setMic('m1')
    expect(t.err.value).toBe('sem mic')
    t.dispose() // falha ao desligar é ignorada
    await flush()
  })
  it('abre a pasta de logs e mostra a falha', async () => {
    const t = useToolbar()
    await t.openLogs()
    expect(b.calls.at(-1)![0]).toBe('openLogs')
    b.fail = 'Não foi possível abrir a pasta de logs'
    await t.openLogs()
    expect(t.err.value).toBe('Não foi possível abrir a pasta de logs')
  })
  it('mostra erro de init', async () => {
    b.fail = 'Falha ao listar'
    const t = useToolbar()
    await t.init()
    expect(t.err.value).toBe('Falha ao listar')
  })
  it('escolhe modo, lista alvos, seleciona e volta', async () => {
    const t = useToolbar()
    await t.init()
    await t.openPick()
    expect(t.view.value).toBe('pick')
    await t.chooseMode('screen')
    expect(t.view.value).toBe('pick')
    expect(t.tid.value).toBe('1')
    t.selectTarget('1')
    expect(t.tid.value).toBe('1')
    await t.refreshTargets()
    expect(t.tid.value).toBe('1')
    await t.chooseMode('window')
    expect(t.view.value).toBe('pick')
    expect(t.tid.value).toBe('9')
    t.back()
    expect(t.view.value).toBe('home')
  })
  it('grava, pausa, retoma e para', async () => {
    const t = useToolbar()
    await t.init()
    t.toggleDelay() // sem contagem neste teste
    t.mic.value = 'm1'
    await t.toggle() // inicia
    expect(b.calls.find((c) => c[0] === 'start')![1]).toEqual({
      mode: 'screen', sys: true, fps: 30, targetId: 1, micId: 'm1',
    })
    expect(t.rec.value.state).toBe('rec')
    await t.pause()
    expect(t.paused.value).toBe(true)
    await t.pause()
    expect(t.paused.value).toBe(false)
    await t.toggle() // para
    expect(t.saved.value).toBe(b.path)
    expect(t.active.value).toBe(false)
    await t.start()
    expect(t.saved.value).toBe('')
  })
  it('modo área usa o seletor; cancelar não grava', async () => {
    const t = useToolbar()
    t.toggleDelay()
    await t.openPick()
    await t.chooseMode('area')
    expect(b.calls.some((c) => c[0] === 'start')).toBe(false)
    expect(t.view.value).toBe('pick')
    expect(t.mode.value).toBe('screen')
    // se já estava em área e cancela, também desmarca para tela
    t.mode.value = 'area'
    await t.chooseMode('area')
    expect(t.mode.value).toBe('screen')
    b.region = { x: 1, y: 2, w: 30, h: 40 }
    await t.chooseMode('area')
    expect((b.calls.find((c) => c[0] === 'start')![1] as { region: unknown }).region).toEqual(b.region)
  })
  it('aviso do backend (áudio dispensado) aparece na barra sem parar a gravação', async () => {
    const t = useToolbar()
    t.toggleDelay()
    b.warn = 'Não foi possível usar o microfone; a gravação segue sem ele.'
    await t.start()
    expect(t.rec.value.state).toBe('rec')
    expect(t.err.value).toBe(b.warn)
  })
  it('atalho alterna gravação', async () => {
    const t = useToolbar()
    t.toggleDelay()
    await t.init()
    b.emit('hotkey')
    await flush()
    expect(b.st.state).toBe('rec')
  })
  it('contagem regressiva de 3s inicia e pode ser cancelada', async () => {
    vi.useFakeTimers()
    try {
      const t = useToolbar()
      await t.openPick()
      expect(t.view.value).toBe('pick')
      const p1 = t.start()
      expect(t.countdown.value).toBe(3)
      expect(t.view.value).toBe('countdown')
      t.cancelPick()
      await p1
      expect(t.countdown.value).toBe(0)
      expect(b.calls.some((c) => c[0] === 'start')).toBe(false)
      const p2 = t.start()
      expect(t.countdown.value).toBe(3)
      await vi.advanceTimersByTimeAsync(3000)
      await p2
      expect(t.countdown.value).toBe(0)
      expect(b.st.state).toBe('rec')
    } finally {
      vi.useRealTimers()
    }
  })
  it('câmera, áudio do sistema e painel', async () => {
    const t = useToolbar()
    await t.setCam('c1')
    await t.setCam('')
    expect(b.calls.filter((c) => c[0] === 'toggleCam').map((c) => c[1])).toEqual([
      { visible: true, devId: 'c1' }, { visible: false, devId: undefined },
    ])
    t.toggleSys()
    expect(t.sys.value).toBe(false)
    t.toggleDelay()
    expect(t.delay.value).toBe(false)
    t.toggleCfg()
    expect(t.view.value).toBe('cfg')
    t.toggleCfg()
    expect(t.view.value).toBe('home')
    await t.toggleShield()
    expect(t.shield.value).toBe(false)
    expect(b.calls).toContainEqual(['setShield', false])
    await t.openSaved(false) // sem vídeo salvo: não chama backend
    await t.rename() // sem vídeo salvo: não chama backend
    await t.start()
    await t.stop()
    expect(t.view.value).toBe('done')
    expect(t.doneInfo.value?.stem).toBe('kapture')
    t.draftName.value = 'aula01'
    await t.rename()
    expect(t.doneInfo.value?.stem).toBe('aula01')
    await t.openSaved(true)
    expect(b.calls).toContainEqual(['openSaved', { path: b.path, folder: true }])
    await t.recordAgain()
    expect(t.view.value).toBe('pick')
    // falha ao finalizar: volta ao início (REC_IDLE)
    await t.start()
    b.fail = 'erro ao salvar'
    await t.stop()
    expect(t.view.value).toBe('home')
    expect(t.err.value).toBe('erro ao salvar')
  })
  it('minimiza e fecha pela porta', async () => {
    const t = useToolbar()
    await t.minimize()
    await t.close()
    expect(b.calls.map((c) => c[0])).toEqual(['minimize', 'close'])
    b.fail = 'x'
    await t.close()
    expect(t.err.value).toBe('x')
  })
  it('a janela acompanha o conteúdo: menu, opções, alvos e pílula', async () => {
    const t = useToolbar()
    t.toggleDelay()
    await t.init()
    const fits = () => b.calls.filter((c) => c[0] === 'fitBar').map((c) => c[1])
    expect(t.view.value).toBe('home')
    t.toggleCfg()
    await flush()
    expect(fits()).toEqual([{ w: 420, h: 292 }])
    t.back()
    await flush()
    expect(fits().at(-1)).toEqual({ w: 720, h: 136 })
    await t.toggle() // grava: pílula
    await flush()
    expect(fits().at(-1)).toEqual({ w: 170, h: 48 })
    b.fail = 'sem janela'
    t.rec.value = { state: 'idle', secs: 0 }
    await flush()
    expect(t.err.value).toBe('sem janela')
  })
  it('escolha de modo ao clicar em Gravar abre a tela de preparação', async () => {
    const t = useToolbar()
    await t.init()
    expect(t.view.value).toBe('home')
    await t.openPick()
    expect(t.view.value).toBe('pick')
    t.cancelPick()
    expect(t.view.value).toBe('home')
  })
})

describe('useWebcam', () => {
  it('abre a câmera da URL e mantém quadrado', async () => {
    history.replaceState(null, '', '/webcam.html?dev=c1')
    const w = useWebcam()
    await w.init()
    expect(m.calls).toEqual(['c1'])
    b.emit('resize', 100, 100)
    b.emit('resize', 100, 160)
    await flush()
    expect(b.calls.filter((c) => c[0] === 'fitSquare')).toEqual([['fitSquare', 160]])
    w.zoom(0) // delta 0: não redimensiona
    w.zoom(-100) // scroll para cima: aumenta
    w.zoom(100) // scroll para baixo: diminui
    expect(b.calls.filter((c) => c[0] === 'fitSquare').length).toBe(3)
    w.dispose()
    expect(m.stopped).toBe(1)
    expect(b.subs('resize')).toBe(0)
  })
  it('câmera padrão, erro e dispose sem stream', async () => {
    history.replaceState(null, '', '/webcam.html')
    m.fail = true
    const w = useWebcam()
    w.dispose() // antes do init: assinatura padrão vazia
    await w.init()
    expect(m.calls).toEqual([undefined])
    expect(w.err.value).toBe('Não foi possível abrir a câmera')
    const l = b.calls.find((c) => c[0] === 'logUi')![1] as { lvl: string; msg: string }
    expect(l.lvl).toBe('error')
    expect(l.msg).toContain('[webcam] getUserMedia falhou (dev=padrão)')
    expect(l.msg).toContain('sem câmera')
    w.dispose()
  })
  it('falha ao registrar a causa não atrapalha', async () => {
    history.replaceState(null, '', '/webcam.html?dev=c9')
    m.fail = true
    b.fail = 'sem log'
    const w = useWebcam()
    await w.init()
    expect(w.err.value).toBe('Não foi possível abrir a câmera')
    expect(b.calls.find((c) => c[0] === 'logUi')![1]).toMatchObject({ msg: expect.stringContaining('dev=c9') })
    w.dispose()
  })
})

describe('useRegion', () => {
  it('desenha, confirma com Enter e cancela com Esc', async () => {
    const r = useRegion()
    r.init()
    r.move(1, 1) // sem arrasto: ignora
    expect(r.shown.value).toBe(false)
    r.down(100, 100)
    r.move(300, 250)
    expect(r.shown.value).toBe(true)
    r.up()
    expect(r.css.value).toEqual({ x: 100, y: 100, w: 200, h: 150 })
    expect(r.tag.value).toBe('200 × 150')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flush()
    expect(b.calls.filter((c) => c[0] === 'submitRegion').map((c) => c[1])).toEqual([
      { x: 100, y: 100, w: 200, h: 150 }, null,
    ])
    r.dispose()
  })
  it('move por dentro, redimensiona pelas alças e desenha outra por fora', () => {
    const r = useRegion()
    r.down(100, 100)
    r.move(300, 250)
    r.up()
    expect(r.cur.value).toBe('crosshair')
    r.move(200, 200) // dentro: mover
    expect(r.cur.value).toBe('move')
    r.down(200, 200)
    expect(r.cur.value).toBe('move')
    expect(r.act.value).toBe('move')
    r.move(230, 190)
    expect(r.css.value).toEqual({ x: 130, y: 90, w: 200, h: 150 })
    r.move(5000, 5000) // limite da tela
    expect(r.css.value).toEqual({ x: 824, y: 618, w: 200, h: 150 })
    r.up()
    r.move(824 + 200, 618 + 150) // alça sudeste (ponto preso à tela)
    expect(r.cur.value).toBe('nwse-resize')
    r.down(1024, 768)
    expect(r.act.value).toBe('se')
    r.move(1000, 700)
    expect(r.css.value).toEqual({ x: 824, y: 618, w: 176, h: 82 })
    expect(r.below.value).toBe(false) // encostado na base: faixa entra no retângulo
    r.up()
    r.down(10, 10) // fora: nova seleção
    expect(r.act.value).toBe(null)
    expect(r.cur.value).toBe('crosshair')
    r.move(60, 60)
    r.up()
    expect(r.css.value).toEqual({ x: 10, y: 10, w: 50, h: 50 })
    expect(r.below.value).toBe(true)
    r.setRatio('1:1')
    expect(r.css.value.w).toBe(r.css.value.h)
  })
  it('setas movem 1 px (Shift 10) e Alt redimensiona', async () => {
    const r = useRegion()
    const k = (key: string, o: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent('keydown', { key, cancelable: true, ...o })
      r.key(e)
      return e
    }
    expect(k('ArrowLeft').defaultPrevented).toBe(false) // sem seleção
    r.down(100, 100)
    r.move(200, 200)
    r.up()
    expect(k('ArrowRight').defaultPrevented).toBe(true)
    k('ArrowDown', { shiftKey: true })
    expect(r.css.value).toEqual({ x: 101, y: 110, w: 100, h: 100 })
    k('ArrowRight', { altKey: true })
    k('ArrowDown', { altKey: true, shiftKey: true })
    expect(r.css.value).toEqual({ x: 101, y: 110, w: 101, h: 110 })
    k('ArrowLeft', { altKey: true, shiftKey: true })
    expect(r.css.value).toEqual({ x: 101, y: 110, w: 91, h: 110 })
    k('constructor')
    expect(r.css.value.w).toBe(91)
    await flush()
  })
  it('descarta seleção minúscula e Enter sem seleção não envia', async () => {
    const r = useRegion()
    r.down(10, 10)
    r.move(12, 12)
    r.up()
    expect(r.shown.value).toBe(false)
    r.key(new KeyboardEvent('keydown', { key: 'Enter' }))
    await flush()
    expect(b.calls).toEqual([])
  })
  it('converte para físicos globais com a origem e a escala do monitor da janela', async () => {
    history.replaceState(null, '', '/region.html?ox=-1920&oy=-100&s=1.25')
    try {
      const r = useRegion()
      r.down(100, 100)
      r.move(300, 260)
      r.up()
      r.key(new KeyboardEvent('keydown', { key: 'Enter' }))
      await flush()
      expect(b.calls.filter((c) => c[0] === 'submitRegion').map((c) => c[1])).toEqual([
        { x: -1795, y: 25, w: 250, h: 200 },
      ])
    } finally {
      history.replaceState(null, '', '/')
    }
  })
  it('mostra erro ao enviar', async () => {
    b.fail = 'sem janela'
    const r = useRegion()
    r.key(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flush()
    expect(r.err.value).toBe('sem janela')
  })
})

describe('useUpdate', () => {
  let u: FakeUpdates
  const rel = 'https://github.com/klawdyo/kapture/releases/tag/v0.2.0'
  beforeEach(() => {
    b.ver = '0.8.0'
    u = new FakeUpdates()
    setPorts({ backend: b, media: m, updates: u })
  })
  const logs = () => b.calls.filter((c) => c[0] === 'logUi').map((c) => c[1])

  it('build local (0.1.0) ignora verificação de atualização', async () => {
    b.ver = '0.1.0'
    const t = useUpdate()
    await t.init()
    expect(t.phase.value).toBe('idle')
    expect(b.calls.map((c) => c[0])).toEqual(['version', 'logUi'])
    expect(b.subs('upd')).toBe(0)
  })
  it('ciclo automático: verifica, baixa com percentual e pede reinício', async () => {
    const t = useUpdate()
    await t.init()
    expect(t.cur.value).toBe('0.8.0')
    expect(b.calls.map((c) => c[0])).toEqual(['version', 'updateStart'])
    expect(t.phase.value).toBe('idle')
    expect(t.text.value).toBe('')
    b.emit('upd', { kind: 'checking' })
    expect(t.text.value).toBe('Verificando atualizações…')
    b.emit('upd', { kind: 'downloading', pct: 0 })
    expect(t.text.value).toBe('Atualizando…')
    b.emit('upd', { kind: 'downloading', pct: 42 })
    expect(t.phase.value).toBe('downloading')
    expect(t.text.value).toBe('Atualizando… 42%')
    b.emit('upd', { kind: 'ready', version: '0.2.0' })
    expect(t.text.value).toBe('Reinicie para atualizar')
    await t.apply()
    expect(b.calls.at(-1)).toEqual(['updateApply', undefined])
    expect(u.calls).toEqual([]) // o GitHub não é consultado no ciclo automático
  })
  it('sem atualização ou erro do backend: o texto some', async () => {
    const t = useUpdate()
    await t.init()
    b.emit('upd', { kind: 'checking' })
    b.emit('upd', { kind: 'none' })
    expect(t.phase.value).toBe('idle')
    b.emit('upd', { kind: 'downloading', pct: 5 })
    b.emit('upd', { kind: 'err' })
    expect(t.phase.value).toBe('idle')
    b.emit('upd', { kind: 'idle' })
    expect(t.phase.value).toBe('idle')
  })
  it('falha ao reiniciar vai ao log', async () => {
    const t = useUpdate()
    await t.init()
    b.fail = 'sem Update.exe'
    await t.apply()
    await flush()
    expect(b.calls.at(-1)).toEqual(['logUi', { lvl: 'warn', msg: '[update] falha ao reiniciar: sem Update.exe' }])
  })
  it('dispose cancela a assinatura', async () => {
    const t = useUpdate()
    t.dispose() // antes de assinar: nada acontece
    await t.init()
    expect(b.subs('upd')).toBe(1)
    t.dispose()
    expect(b.subs('upd')).toBe(0)
  })
  it('fallback com atualização: bolinha, Depois e Baixar', async () => {
    u.res = { version: '0.2.0', url: rel }
    const t = useUpdate()
    await t.download() // sem atualização: não faz nada
    expect(b.calls.some((c) => c[0] === 'openUrl')).toBe(false)
    await t.init()
    b.emit('upd', { kind: 'fallback' })
    await flush()
    expect(u.calls).toEqual(['0.8.0'])
    expect(t.has.value).toBe(true)
    expect(t.phase.value).toBe('available')
    expect(t.text.value).toBe('Atualização disponível')
    expect(logs()).toEqual([{ lvl: 'info', msg: '[update] atualização disponível v0.2.0' }])
    t.toggle()
    expect(t.open.value).toBe(true)
    t.later()
    expect(t.open.value).toBe(false)
    expect(t.has.value).toBe(true) // a bolinha continua
    t.toggle()
    await t.download()
    expect(t.open.value).toBe(false)
    expect(b.calls).toContainEqual(['openUrl', rel])
  })
  it('fallback sem atualização: nada aparece', async () => {
    const t = useUpdate()
    await t.init()
    b.emit('upd', { kind: 'fallback' })
    expect(t.phase.value).toBe('checking') // consultando o GitHub
    await flush()
    expect(t.phase.value).toBe('idle')
    expect(logs()).toEqual([{ lvl: 'info', msg: '[update] sem atualização' }])
  })
  it('fallback com falha de rede: nada aparece e vai ao log como warn', async () => {
    u.fail = new Error('sem rede')
    const t = useUpdate()
    await t.init()
    b.emit('upd', { kind: 'fallback' })
    await flush()
    expect(t.phase.value).toBe('idle')
    expect(t.has.value).toBe(false)
    expect(logs()).toEqual([{ lvl: 'warn', msg: '[update] falha ao verificar: sem rede' }])
  })
  it('backend sem ciclo automático: usa o aviso simples', async () => {
    const orig = b.updateStart.bind(b)
    b.updateStart = async () => { await orig(); throw new Error('comando inexistente') }
    u.res = { version: '0.2.0', url: rel }
    const t = useUpdate()
    await t.init()
    expect(t.phase.value).toBe('available')
    expect(logs()[0]).toEqual({ lvl: 'warn', msg: '[update] ciclo automático indisponível: comando inexistente' })
  })
  it('sem a versão instalada: nada aparece e o log falho é descartado', async () => {
    b.fail = 'log quebrado'
    const t = useUpdate()
    await t.init() // version() falha: não assina nem consulta
    await flush()
    expect(t.phase.value).toBe('idle')
    expect(t.has.value).toBe(false)
    expect(b.subs('upd')).toBe(0)
  })
  it('falha ao abrir o release vai ao log', async () => {
    u.res = { version: '0.2.0', url: rel }
    const t = useUpdate()
    await t.init()
    b.emit('upd', { kind: 'fallback' })
    await flush()
    b.fail = 'sem navegador'
    await t.download()
    await flush()
    expect(b.calls.at(-1)).toEqual(['logUi', { lvl: 'warn', msg: '[update] falha ao abrir o release: sem navegador' }])
  })
})
