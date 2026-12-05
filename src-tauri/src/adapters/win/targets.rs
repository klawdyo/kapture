//! Adaptador `Targets`: monitores (EnumDisplayMonitors) e janelas (EnumWindows).
//!
//! O `id` de monitor/janela é o próprio HMONITOR/HWND (os handles do
//! Windows usam só 32 bits significativos, mesmo em 64 bits).

use super::com::log_err;
use cap_core::domain::{Monitor, Targets as Data, Win};
use cap_core::ports::Targets;
use cap_core::{CapErr, Res};
use windows::core::BOOL;
use windows::Win32::Foundation::{HWND, LPARAM, RECT, TRUE};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, EnumDisplayMonitors, GetDC,
    GetDIBits, GetMonitorInfoW, ReleaseDC, SelectObject, SetStretchBltMode, StretchBlt, BITMAPINFO,
    BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HALFTONE, HDC, HMONITOR, MONITORINFO, SRCCOPY,
};
use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
use windows::Win32::System::Threading::GetCurrentProcessId;
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindow, GetWindowLongW, GetWindowRect, GetWindowTextLengthW, GetWindowTextW,
    GetWindowThreadProcessId, IsIconic, IsWindowVisible, GWL_EXSTYLE, GW_OWNER,
    MONITORINFOF_PRIMARY, WS_EX_TOOLWINDOW,
};

/// Largura e altura das miniaturas de telas e janelas (16:9).
const THUMB_W: i32 = 128;
const THUMB_H: i32 = 72;

/// Captura uma miniatura 128x72 da região `(x, y, w, h)` na área de trabalho virtual.
fn grab_thumb(x: i32, y: i32, w: i32, h: i32) -> Option<String> {
    if w <= 0 || h <= 0 {
        return None;
    }
    // SAFETY: todos os recursos GDI (DC e bitmap) são liberados antes de retornar.
    unsafe {
        let sdc = GetDC(None);
        if sdc.is_invalid() {
            return None;
        }
        let mdc = CreateCompatibleDC(Some(sdc));
        if mdc.is_invalid() {
            ReleaseDC(None, sdc);
            return None;
        }
        let bmp = CreateCompatibleBitmap(sdc, THUMB_W, THUMB_H);
        if bmp.is_invalid() {
            let _ = DeleteDC(mdc);
            ReleaseDC(None, sdc);
            return None;
        }
        let old = SelectObject(mdc, bmp.into());
        let _ = SetStretchBltMode(mdc, HALFTONE);
        let ok = StretchBlt(mdc, 0, 0, THUMB_W, THUMB_H, Some(sdc), x, y, w, h, SRCCOPY).as_bool();
        let mut out = None;
        if ok {
            let mut bi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: THUMB_W,
                    biHeight: -THUMB_H,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut buf = vec![0u8; (THUMB_W * THUMB_H * 4) as usize];
            if GetDIBits(
                mdc,
                bmp,
                0,
                THUMB_H as u32,
                Some(buf.as_mut_ptr() as *mut _),
                &mut bi,
                DIB_RGB_COLORS,
            ) > 0
            {
                out = Some(cap_core::media::bgra_to_bmp_url(
                    &buf,
                    THUMB_W as u32,
                    THUMB_H as u32,
                ));
            }
        }
        let _ = SelectObject(mdc, old);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(mdc);
        ReleaseDC(None, sdc);
        out
    }
}

/// Captura miniatura isolada de uma janela via `PrintWindow(PW_RENDERFULLCONTENT)`,
/// evitando que outras janelas (ou a própria barra do kapture) apareçam por cima.
fn grab_window_thumb(h: HWND) -> Option<String> {
    let mut r = RECT::default();
    // SAFETY: ponteiro válido; recursos GDI liberados antes de retornar.
    unsafe {
        GetWindowRect(h, &mut r).ok()?;
        let (ww, wh) = (r.right - r.left, r.bottom - r.top);
        if ww <= 0 || wh <= 0 {
            return None;
        }
        let sdc = GetDC(None);
        if sdc.is_invalid() {
            return None;
        }
        let wdc = CreateCompatibleDC(Some(sdc));
        let wbmp = CreateCompatibleBitmap(sdc, ww, wh);
        let mdc = CreateCompatibleDC(Some(sdc));
        let mbmp = CreateCompatibleBitmap(sdc, THUMB_W, THUMB_H);
        let mut out = None;
        if !wdc.is_invalid() && !wbmp.is_invalid() && !mdc.is_invalid() && !mbmp.is_invalid() {
            let old_w = SelectObject(wdc, wbmp.into());
            // PW_RENDERFULLCONTENT = 2: renderiza a janela isolada via DWM (inclui Electron/Chrome).
            let ok = PrintWindow(h, wdc, PRINT_WINDOW_FLAGS(2)).as_bool();
            if ok {
                let old_m = SelectObject(mdc, mbmp.into());
                let _ = SetStretchBltMode(mdc, HALFTONE);
                if StretchBlt(
                    mdc,
                    0,
                    0,
                    THUMB_W,
                    THUMB_H,
                    Some(wdc),
                    0,
                    0,
                    ww,
                    wh,
                    SRCCOPY,
                )
                .as_bool()
                {
                    let mut bi = BITMAPINFO {
                        bmiHeader: BITMAPINFOHEADER {
                            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                            biWidth: THUMB_W,
                            biHeight: -THUMB_H,
                            biPlanes: 1,
                            biBitCount: 32,
                            biCompression: BI_RGB.0,
                            ..Default::default()
                        },
                        ..Default::default()
                    };
                    let mut buf = vec![0u8; (THUMB_W * THUMB_H * 4) as usize];
                    if GetDIBits(
                        mdc,
                        mbmp,
                        0,
                        THUMB_H as u32,
                        Some(buf.as_mut_ptr() as *mut _),
                        &mut bi,
                        DIB_RGB_COLORS,
                    ) > 0
                    {
                        out = Some(cap_core::media::bgra_to_bmp_url(
                            &buf,
                            THUMB_W as u32,
                            THUMB_H as u32,
                        ));
                    }
                }
                let _ = SelectObject(mdc, old_m);
            }
            let _ = SelectObject(wdc, old_w);
        }
        if !mbmp.is_invalid() {
            let _ = DeleteObject(mbmp.into());
        }
        if !mdc.is_invalid() {
            let _ = DeleteDC(mdc);
        }
        if !wbmp.is_invalid() {
            let _ = DeleteObject(wbmp.into());
        }
        if !wdc.is_invalid() {
            let _ = DeleteDC(wdc);
        }
        ReleaseDC(None, sdc);
        out
    }
}

/// Lista de alvos real.
pub struct WinTargets;

/// Monitores conectados (coordenadas da área de trabalho virtual, em pixels físicos).
pub fn monitors() -> Vec<Monitor> {
    unsafe extern "system" fn cb(h: HMONITOR, _: HDC, _: *mut RECT, lp: LPARAM) -> BOOL {
        // SAFETY: `lp` aponta para o Vec vivo em `monitors()`.
        let v = unsafe { &mut *(lp.0 as *mut Vec<Monitor>) };
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        // SAFETY: `mi` tem `cbSize` correto.
        if unsafe { GetMonitorInfoW(h, &mut mi) }.as_bool() {
            let r = mi.rcMonitor;
            let primary = mi.dwFlags & MONITORINFOF_PRIMARY != 0;
            let n = v.len() + 1;
            let (w, h2) = ((r.right - r.left) as u32, (r.bottom - r.top) as u32);
            v.push(Monitor {
                id: h.0 as usize as u32,
                name: format!(
                    "Tela {n} ({w}x{h2}){}",
                    if primary { " - principal" } else { "" }
                ),
                w,
                h: h2,
                x: r.left,
                y: r.top,
                primary,
                thumb: grab_thumb(r.left, r.top, w as i32, h2 as i32),
            });
        }
        TRUE
    }
    let mut v: Vec<Monitor> = Vec::new();
    // SAFETY: o callback só roda durante a chamada, com `v` vivo.
    unsafe {
        if let Err(e) =
            EnumDisplayMonitors(None, None, Some(cb), LPARAM(&mut v as *mut _ as isize)).ok()
        {
            log_err("EnumDisplayMonitors", &e);
        }
    }
    v
}

/// A janela deve aparecer na lista (visível, com título, de nível superior)?
fn listable(h: HWND, me: u32) -> bool {
    // SAFETY: consultas simples sobre um HWND recebido do EnumWindows.
    unsafe {
        if !IsWindowVisible(h).as_bool() || IsIconic(h).as_bool() {
            return false;
        }
        // Janelas-ferramenta e janelas "filhas" de outra (owned) não entram.
        let ex = GetWindowLongW(h, GWL_EXSTYLE) as u32;
        if ex & WS_EX_TOOLWINDOW.0 != 0 || GetWindow(h, GW_OWNER).is_ok_and(|o| !o.is_invalid()) {
            return false;
        }
        // Janelas "escondidas" do Windows 10/11 (UWP suspensos) estão cloaked.
        let mut cloaked = 0u32;
        let _ = DwmGetWindowAttribute(
            h,
            DWMWA_CLOAKED,
            &mut cloaked as *mut _ as *mut _,
            std::mem::size_of::<u32>() as u32,
        );
        if cloaked != 0 || GetWindowTextLengthW(h) == 0 {
            return false;
        }
        // Não oferece as janelas do próprio kapture.
        let mut pid = 0u32;
        GetWindowThreadProcessId(h, Some(&mut pid));
        pid != me
    }
}

/// Janelas capturáveis.
pub fn windows_list() -> Vec<Win> {
    unsafe extern "system" fn cb(h: HWND, lp: LPARAM) -> BOOL {
        // SAFETY: `lp` aponta para o Vec vivo em `windows_list()`.
        let v = unsafe { &mut *(lp.0 as *mut Vec<Win>) };
        // SAFETY: sem pré-condições.
        let me = unsafe { GetCurrentProcessId() };
        if listable(h, me) {
            let mut buf = [0u16; 256];
            // SAFETY: buffer válido.
            let n = unsafe { GetWindowTextW(h, &mut buf) } as usize;
            let title = String::from_utf16_lossy(&buf[..n.min(buf.len())]);
            if title != "Program Manager" {
                v.push(Win {
                    id: h.0 as usize as u32,
                    title,
                    thumb: grab_window_thumb(h),
                });
            }
        }
        TRUE
    }
    let mut v: Vec<Win> = Vec::new();
    // SAFETY: o callback só roda durante a chamada, com `v` vivo.
    unsafe {
        if let Err(e) = EnumWindows(Some(cb), LPARAM(&mut v as *mut _ as isize)) {
            log_err("EnumWindows", &e);
        }
    }
    v
}

impl Targets for WinTargets {
    fn list(&self) -> Res<Data> {
        let monitors = monitors();
        if monitors.is_empty() {
            return Err(CapErr::from("Nenhum monitor foi encontrado."));
        }
        Ok(Data {
            monitors,
            wins: windows_list(),
        })
    }
}
