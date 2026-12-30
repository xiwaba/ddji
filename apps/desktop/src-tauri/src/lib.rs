use tauri::{
    menu::{MenuBuilder, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WindowEvent,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;

const TRAY_ID: &str = "main-tray";

fn focus_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn open_quick_add(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("quick-add") {
        let _ = w.center();
        let _ = w.show();
        let _ = w.set_focus();
        let _ = app.emit("ddji://quick-add-opened", ());
    }
}

fn toggle_quick_add(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("quick-add") {
        if w.is_visible().unwrap_or(false) { let _ = w.hide(); } else { open_quick_add(app); }
    }
}

fn navigate_focus(app: &AppHandle) {
    focus_main(app);
    let _ = app.emit("ddji://navigate", "focus");
}

#[tauri::command]
fn show_quick_add(app: AppHandle) { open_quick_add(&app); }

#[tauri::command]
fn hide_quick_add(app: AppHandle) {
    if let Some(w) = app.get_webview_window("quick-add") { let _ = w.hide(); }
}

#[tauri::command]
fn show_main_window(app: AppHandle) { focus_main(&app); }

#[tauri::command]
fn open_focus_view(app: AppHandle) { navigate_focus(&app); }

#[tauri::command]
fn notify_native(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification().builder().title(title).body(body).show().map_err(|e| e.to_string())
}

#[tauri::command]
fn update_tray_tooltip(app: AppHandle, tooltip: String) -> Result<(), String> {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        tray.set_tooltip(Some(tooltip)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn emit_tasks_changed(app: AppHandle) -> Result<(), String> {
    app.emit("ddji://tasks-changed", ()).map_err(|e| e.to_string())
}

fn register_quick_add_shortcut(app: &AppHandle) -> &'static str {
    let candidates = [
        (Shortcut::new(Some(Modifiers::ALT), Code::Space), "Alt+Space"),
        (Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyA), "Ctrl+Shift+A"),
    ];
    for (shortcut, label) in candidates {
        let ok = app.global_shortcut().on_shortcut(shortcut, |h, _, e| {
            if e.state == ShortcutState::Pressed { toggle_quick_add(h); }
        }).is_ok();
        if ok { return label; }
    }
    "Alt+Space"
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| focus_main(app)));
    }

    builder
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .on_window_event(|w, event| match event {
            WindowEvent::CloseRequested { api, .. } if matches!(w.label(), "main" | "quick-add") => {
                api.prevent_close();
                let _ = w.hide();
            }
            WindowEvent::Focused(false) if w.label() == "quick-add" => { let _ = w.hide(); }
            _ => {}
        })
        .setup(|app| {
            let handle = app.handle();
            let quick_label = format!("快速记录 ({})", register_quick_add_shortcut(handle));
            let item = |id: &str, label: &str| MenuItem::with_id(handle, id, label, true, None::<&str>);
            let (show, quick, focus, sep, quit) = (
                item("show", "显示主窗口")?,
                item("quick_add", quick_label.as_str())?,
                item("focus", "番茄专注")?,
                PredefinedMenuItem::separator(app)?,
                item("quit", "退出 DD记")?,
            );
            let menu = MenuBuilder::new(app)
                .item(&show).item(&quick).item(&focus).item(&sep).item(&quit)
                .build()?;

            let mut tray = TrayIconBuilder::with_id(TRAY_ID)
                .menu(&menu)
                .tooltip("DD记")
                .show_menu_on_left_click(false)
                .on_menu_event(|h, e| match e.id().as_ref() {
                    "show" => focus_main(h),
                    "quick_add" => open_quick_add(h),
                    "focus" => navigate_focus(h),
                    "quit" => h.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, e| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = e
                    {
                        let h = tray.app_handle();
                        if let Some(w) = h.get_webview_window("main") {
                            if w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false) {
                                let _ = w.hide();
                            } else {
                                focus_main(h);
                            }
                        }
                    }
                });
            if let Some(icon) = app.default_window_icon().cloned() { tray = tray.icon(icon); }
            tray.build(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            show_quick_add, hide_quick_add, show_main_window, open_focus_view,
            notify_native, update_tray_tooltip, emit_tasks_changed,
        ])
        .run(tauri::generate_context!())
        .expect("error while running DD记 desktop application");
}
