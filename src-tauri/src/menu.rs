use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::menu::*;
use tauri::{App, AppHandle, Emitter, Manager, Wry};

/// Read locale from app data file written by the JS frontend.
fn read_locale_from_handle(handle: &AppHandle) -> String {
    if let Ok(data_dir) = handle.path().app_data_dir() {
        let locale_file = data_dir.join("locale.txt");
        if let Ok(content) = std::fs::read_to_string(&locale_file) {
            let trimmed = content.trim().to_string();
            if !trimmed.is_empty() {
                return trimmed;
            }
        }
    }
    "en".to_string()
}

/// Build a translation map for menu labels.
fn menu_labels(locale: &str) -> HashMap<&'static str, &'static str> {
    let mut m = HashMap::new();
    if locale == "zh-CN" {
        m.insert("file", "文件");
        m.insert("edit", "编辑");
        m.insert("view", "视图");
        m.insert("new", "新建...");
        m.insert("open", "打开...");
        m.insert("open-file", "打开文件...");
        m.insert("open-folder", "打开文件夹...");
        m.insert("open-recent", "最近打开");
        m.insert("export", "导出");
        m.insert("export-image", "导出为图片...");
        m.insert("export-image-mobile", "导出为手机图片...");
        m.insert("export-pdf", "导出为 PDF...");
        m.insert("save-as", "另存为…");
        m.insert("version-history", "版本历史…");
        m.insert("rename", "重命名...");
        m.insert("move", "移动到...");
        m.insert("delete", "删除");
        m.insert("settings", "设置...");
        m.insert("vault-open", "保险箱");
        m.insert("undo", "撤销");
        m.insert("redo", "重做");
        m.insert("workspace-search", "在工作区中查找…");
        m.insert("toggle-sidebar", "切换侧边栏");
        m.insert("toggle-status-bar", "切换状态栏");
        m.insert("markdown-toolbar", "Markdown 工具栏");
        m.insert("focus-mode", "专注模式");
        m.insert("typewriter-mode", "打字机模式");
        m.insert("toggle-theme", "切换深色/浅色模式");
        m.insert("toggle-code-mode", "切换 Markdown 代码模式");
        m.insert("check-update", "检查更新...");
        m.insert("about", "关于 Mark2");
        m.insert("quit", "退出 Mark2");
        m.insert("clear-recent", "清除最近记录");
    } else if locale == "zh-TW" {
        m.insert("file", "檔案");
        m.insert("edit", "編輯");
        m.insert("view", "檢視");
        m.insert("new", "新增...");
        m.insert("open", "開啟...");
        m.insert("open-file", "開啟檔案...");
        m.insert("open-folder", "開啟資料夾...");
        m.insert("open-recent", "最近開啟");
        m.insert("export", "匯出");
        m.insert("export-image", "匯出為圖片...");
        m.insert("export-image-mobile", "匯出為手機圖片...");
        m.insert("export-pdf", "匯出為 PDF...");
        m.insert("save-as", "另存新檔...");
        m.insert("version-history", "版本記錄...");
        m.insert("rename", "重新命名...");
        m.insert("move", "移動到...");
        m.insert("delete", "刪除");
        m.insert("settings", "設定...");
        m.insert("vault-open", "保險箱");
        m.insert("undo", "復原");
        m.insert("redo", "重做");
        m.insert("workspace-search", "在工作區中尋找…");
        m.insert("toggle-sidebar", "切換側邊欄");
        m.insert("toggle-status-bar", "切換狀態列");
        m.insert("markdown-toolbar", "Markdown 工具列");
        m.insert("focus-mode", "專注模式");
        m.insert("typewriter-mode", "打字機模式");
        m.insert("toggle-theme", "切換深色/淺色模式");
        m.insert("toggle-code-mode", "切換 Markdown 程式碼模式");
        m.insert("check-update", "檢查更新...");
        m.insert("about", "關於 Mark2");
        m.insert("quit", "結束 Mark2");
        m.insert("clear-recent", "清除最近記錄");
    } else {
        m.insert("file", "File");
        m.insert("edit", "Edit");
        m.insert("view", "View");
        m.insert("new", "New...");
        m.insert("open", "Open...");
        m.insert("open-file", "Open File...");
        m.insert("open-folder", "Open Folder...");
        m.insert("open-recent", "Open Recent");
        m.insert("export", "Export");
        m.insert("export-image", "Export as Image...");
        m.insert("export-image-mobile", "Export for Mobile...");
        m.insert("export-pdf", "Export as PDF...");
        m.insert("save-as", "Save As...");
        m.insert("version-history", "Version History...");
        m.insert("rename", "Rename...");
        m.insert("move", "Move To...");
        m.insert("delete", "Delete");
        m.insert("settings", "Settings...");
        m.insert("vault-open", "Vault");
        m.insert("undo", "Undo");
        m.insert("redo", "Redo");
        m.insert("workspace-search", "Find in Workspace…");
        m.insert("toggle-sidebar", "Toggle Sidebar");
        m.insert("toggle-status-bar", "Toggle Status Bar");
        m.insert("markdown-toolbar", "Markdown Toolbar");
        m.insert("focus-mode", "Focus Mode");
        m.insert("typewriter-mode", "Typewriter Mode");
        m.insert("toggle-theme", "Toggle Dark/Light Mode");
        m.insert("toggle-code-mode", "Toggle Markdown Code Mode");
        m.insert("check-update", "Check for Updates...");
        m.insert("about", "About Mark2");
        m.insert("quit", "Quit Mark2");
        m.insert("clear-recent", "Clear Recent");
    }
    m
}

/// JS command ID → Rust 菜单使用的 menu ID 映射。
/// 一个 JS command 可能对应不同平台的菜单 ID。
fn command_to_menu_ids() -> HashMap<&'static str, Vec<&'static str>> {
    let mut m: HashMap<&str, Vec<&str>> = HashMap::new();
    m.insert("app.open", vec!["open", "open-file"]);
    m.insert("app.openFile", vec!["open-file"]);
    m.insert("app.settings", vec!["settings"]);
    m.insert("export.currentView.image", vec!["export-image"]);
    m.insert("export.currentView.pdf", vec!["export-pdf"]);
    m.insert("view.toggleSidebar", vec!["toggle-sidebar"]);
    m.insert("toolbar.toggleMarkdown", vec!["toggle-markdown-toolbar"]);
    m.insert("document.newFile", vec!["file-new"]);
    m.insert("document.delete", vec!["file-delete"]);
    m.insert("document.versionHistory", vec!["version-history"]);
    m.insert("editor.undo", vec!["undo"]);
    m.insert("editor.redo", vec!["redo"]);
    m.insert("workspace.search", vec!["workspace-search"]);
    m.insert("view.toggleSourceMode", vec!["toggle-markdown-code-view"]);
    m.insert("app.quit", vec!["app-quit"]);
    m.insert("feature.vault.toggle", vec!["vault-open"]);
    m
}

/// 从 JS 快捷键格式 (Mod+Shift+A) 转换为 Tauri accelerator 格式 (CmdOrCtrl+Shift+A)。
fn js_shortcut_to_accelerator(shortcut: &str) -> String {
    shortcut
        .split('+')
        .map(|token| {
            let t = token.trim();
            if t.eq_ignore_ascii_case("mod") {
                "CmdOrCtrl"
            } else {
                t
            }
        })
        .collect::<Vec<_>>()
        .join("+")
}

/// 加载用户自定义快捷键，返回 menu_id → accelerator 的映射。
fn load_custom_accelerators(handle: &AppHandle) -> HashMap<String, String> {
    let mut result = HashMap::new();

    let data_dir = match handle.path().app_data_dir() {
        Ok(d) => d,
        Err(_) => return result,
    };

    let keybindings_file = data_dir.join("keybindings.json");
    let content = match std::fs::read_to_string(&keybindings_file) {
        Ok(c) => c,
        Err(_) => return result,
    };

    let custom: HashMap<String, String> = match serde_json::from_str(&content) {
        Ok(c) => c,
        Err(_) => return result,
    };

    let cmd_to_menu = command_to_menu_ids();

    for (command_id, shortcut) in &custom {
        let accelerator = js_shortcut_to_accelerator(shortcut);
        if let Some(menu_ids) = cmd_to_menu.get(command_id.as_str()) {
            for menu_id in menu_ids {
                result.insert(menu_id.to_string(), accelerator.clone());
            }
        }
    }

    result
}

/// 获取某个菜单项的 accelerator：优先用自定义，否则用默认值。
fn get_accelerator(menu_id: &str, default: &str, custom: &HashMap<String, String>) -> String {
    custom
        .get(menu_id)
        .cloned()
        .unwrap_or_else(|| default.to_string())
}

pub struct ExportMenuHandles {
    image: MenuItem<Wry>,
    image_mobile: MenuItem<Wry>,
    pdf: MenuItem<Wry>,
}

pub struct ExportMenuState {
    pub handles: Mutex<ExportMenuHandles>,
}

/// 原生写作模式菜单项引用，用于前端设置变化后同步勾选状态。
pub struct WritingModeMenuHandles {
    focus: CheckMenuItem<Wry>,
    typewriter: CheckMenuItem<Wry>,
}

/// 跨命令持有当前原生写作模式菜单项。
pub struct WritingModeMenuState {
    handles: Mutex<WritingModeMenuHandles>,
}

impl WritingModeMenuState {
    /// 创建写作模式菜单状态。
    pub fn new(focus: CheckMenuItem<Wry>, typewriter: CheckMenuItem<Wry>) -> Self {
        Self {
            handles: Mutex::new(WritingModeMenuHandles { focus, typewriter }),
        }
    }

    /// 菜单重建后替换底层原生句柄。
    fn replace_handles(&self, focus: CheckMenuItem<Wry>, typewriter: CheckMenuItem<Wry>) {
        if let Ok(mut handles) = self.handles.lock() {
            *handles = WritingModeMenuHandles { focus, typewriter };
        }
    }

    /// 读取菜单重建前的勾选状态。
    fn checked_state(&self) -> (bool, bool) {
        self.handles
            .lock()
            .map(|handles| {
                (
                    handles.focus.is_checked().unwrap_or(false),
                    handles.typewriter.is_checked().unwrap_or(false),
                )
            })
            .unwrap_or((false, false))
    }
}

impl ExportMenuState {
    pub fn new(image: MenuItem<Wry>, image_mobile: MenuItem<Wry>, pdf: MenuItem<Wry>) -> Self {
        Self {
            handles: Mutex::new(ExportMenuHandles {
                image,
                image_mobile,
                pdf,
            }),
        }
    }
}

pub struct RecentMenuState {
    submenu: Mutex<Submenu<Wry>>,
    app_handle: Mutex<Option<tauri::AppHandle>>,
    current_items: Mutex<Vec<MenuItem<Wry>>>,
    separator: Mutex<Option<PredefinedMenuItem<Wry>>>,
    clear_item: Mutex<Option<MenuItem<Wry>>>,
}

impl RecentMenuState {
    pub fn new(submenu: Submenu<Wry>) -> Self {
        Self {
            submenu: Mutex::new(submenu),
            app_handle: Mutex::new(None),
            current_items: Mutex::new(Vec::new()),
            separator: Mutex::new(None),
            clear_item: Mutex::new(None),
        }
    }

    pub fn set_app_handle(&self, handle: tauri::AppHandle) {
        if let Ok(mut app_handle) = self.app_handle.lock() {
            *app_handle = Some(handle);
        }
    }

    /// 替换内部的 submenu 引用（菜单重建时使用）。
    fn replace_submenu(&self, new_submenu: Submenu<Wry>) {
        if let Ok(mut submenu) = self.submenu.lock() {
            *submenu = new_submenu;
        }
        if let Ok(mut items) = self.current_items.lock() {
            items.clear();
        }
        if let Ok(mut sep) = self.separator.lock() {
            *sep = None;
        }
        if let Ok(mut clear) = self.clear_item.lock() {
            *clear = None;
        }
    }
}

#[derive(Serialize, Deserialize)]
pub struct RecentItem {
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

#[tauri::command]
pub fn set_export_menu_enabled(
    state: tauri::State<ExportMenuState>,
    enabled: bool,
) -> Result<(), String> {
    let handles = state
        .handles
        .lock()
        .map_err(|_| "failed to lock export menu state")?;
    handles
        .image
        .set_enabled(enabled)
        .map_err(|e| e.to_string())?;
    handles
        .image_mobile
        .set_enabled(enabled)
        .map_err(|e| e.to_string())?;
    handles
        .pdf
        .set_enabled(enabled)
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// 同步原生菜单中专注模式与打字机模式的勾选状态。
#[tauri::command]
pub fn set_writing_mode_menu_state(
    state: tauri::State<WritingModeMenuState>,
    focus_mode: bool,
    typewriter_mode: bool,
) -> Result<(), String> {
    let handles = state
        .handles
        .lock()
        .map_err(|_| "failed to lock writing mode menu state")?;
    handles
        .focus
        .set_checked(focus_mode)
        .map_err(|error| error.to_string())?;
    handles
        .typewriter
        .set_checked(typewriter_mode)
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn update_recent_menu(
    state: tauri::State<RecentMenuState>,
    items: Vec<RecentItem>,
) -> Result<(), String> {
    let submenu = state
        .submenu
        .lock()
        .map_err(|_| "failed to lock recent menu state")?;

    let app_handle = state
        .app_handle
        .lock()
        .map_err(|_| "failed to lock app handle")?
        .clone()
        .ok_or("app handle not set")?;

    let mut current_items = state
        .current_items
        .lock()
        .map_err(|_| "failed to lock current items")?;

    for item in current_items.iter() {
        submenu.remove(item).map_err(|e| e.to_string())?;
    }
    current_items.clear();

    if let Ok(mut sep) = state.separator.lock() {
        if let Some(separator) = sep.take() {
            let _ = submenu.remove(&separator);
        }
    }
    if let Ok(mut clear) = state.clear_item.lock() {
        if let Some(clear_item) = clear.take() {
            let _ = submenu.remove(&clear_item);
        }
    }

    for (index, item) in items.iter().enumerate() {
        let menu_item = MenuItemBuilder::with_id(format!("recent-{}", index), &item.label)
            .build(&app_handle)
            .map_err(|e| e.to_string())?;
        submenu.append(&menu_item).map_err(|e| e.to_string())?;
        current_items.push(menu_item);
    }

    if !items.is_empty() {
        let separator = PredefinedMenuItem::separator(&app_handle).map_err(|e| e.to_string())?;
        submenu.append(&separator).map_err(|e| e.to_string())?;
        if let Ok(mut sep) = state.separator.lock() {
            *sep = Some(separator);
        }

        let clear_item = MenuItemBuilder::with_id("clear-recent", "Clear Recent")
            .build(&app_handle)
            .map_err(|e| e.to_string())?;
        submenu.append(&clear_item).map_err(|e| e.to_string())?;
        if let Ok(mut clear) = state.clear_item.lock() {
            *clear = Some(clear_item);
        }
    }

    Ok(())
}

/// 菜单构建结果，集中携带需要在运行期更新的原生句柄。
struct BuiltMenu {
    menu_bar: Menu<Wry>,
    export_image: MenuItem<Wry>,
    export_image_mobile: MenuItem<Wry>,
    export_pdf: MenuItem<Wry>,
    recent_submenu: Submenu<Wry>,
    focus_mode: CheckMenuItem<Wry>,
    typewriter_mode: CheckMenuItem<Wry>,
}

/// 构建菜单栏（初始化和重建共用）。
fn build_menu(
    handle: &AppHandle,
    custom_accel: &HashMap<String, String>,
    writing_mode_state: (bool, bool),
) -> Result<BuiltMenu, Box<dyn std::error::Error>> {
    let locale = read_locale_from_handle(handle);
    let l = menu_labels(&locale);

    #[cfg(target_os = "macos")]
    let open_item = MenuItemBuilder::with_id("open", l["open"])
        .accelerator(get_accelerator("open", "CmdOrCtrl+O", custom_accel))
        .build(handle)?;

    #[cfg(not(target_os = "macos"))]
    let open_file_item = MenuItemBuilder::with_id("open-file", l["open-file"])
        .accelerator(get_accelerator("open-file", "CmdOrCtrl+O", custom_accel))
        .build(handle)?;

    #[cfg(not(target_os = "macos"))]
    let open_folder_item =
        MenuItemBuilder::with_id("open-folder", l["open-folder"]).build(handle)?;

    let settings_item = MenuItemBuilder::with_id("settings", l["settings"])
        .accelerator(get_accelerator("settings", "CmdOrCtrl+,", custom_accel))
        .build(handle)?;

    let vault_item = MenuItemBuilder::with_id("vault-open", l["vault-open"])
        .accelerator(get_accelerator(
            "vault-open",
            "CmdOrCtrl+Shift+K",
            custom_accel,
        ))
        .build(handle)?;

    let export_image_item =
        MenuItemBuilder::with_id("export-image", l["export-image"]).build(handle)?;

    let export_image_mobile_item =
        MenuItemBuilder::with_id("export-image-mobile", l["export-image-mobile"]).build(handle)?;

    let export_pdf_item = MenuItemBuilder::with_id("export-pdf", l["export-pdf"])
        .accelerator(get_accelerator(
            "export-pdf",
            "CmdOrCtrl+Shift+P",
            custom_accel,
        ))
        .build(handle)?;

    let toggle_sidebar_item = MenuItemBuilder::with_id("toggle-sidebar", l["toggle-sidebar"])
        .accelerator(get_accelerator(
            "toggle-sidebar",
            "CmdOrCtrl+\\",
            custom_accel,
        ))
        .build(handle)?;

    let toggle_status_bar_item =
        MenuItemBuilder::with_id("toggle-status-bar", l["toggle-status-bar"]).build(handle)?;

    let toggle_markdown_toolbar_item =
        MenuItemBuilder::with_id("toggle-markdown-toolbar", l["markdown-toolbar"])
            .accelerator(get_accelerator(
                "toggle-markdown-toolbar",
                "CmdOrCtrl+Shift+T",
                custom_accel,
            ))
            .build(handle)?;

    let focus_mode_item = CheckMenuItemBuilder::with_id("toggle-focus-mode", l["focus-mode"])
        .checked(writing_mode_state.0)
        .build(handle)?;

    let typewriter_mode_item =
        CheckMenuItemBuilder::with_id("toggle-typewriter-mode", l["typewriter-mode"])
            .checked(writing_mode_state.1)
            .build(handle)?;

    let toggle_theme_item =
        MenuItemBuilder::with_id("toggle-theme", l["toggle-theme"]).build(handle)?;

    #[cfg(feature = "github")]
    let check_update_item =
        MenuItemBuilder::with_id("check-update", l["check-update"]).build(handle)?;
    let about_item = MenuItemBuilder::with_id("about", l["about"]).build(handle)?;
    let quit_item = MenuItemBuilder::with_id("app-quit", l["quit"])
        .accelerator(get_accelerator("app-quit", "CmdOrCtrl+Q", custom_accel))
        .build(handle)?;

    let app_menu = SubmenuBuilder::new(handle, "Mark2").item(&about_item);
    #[cfg(feature = "github")]
    let app_menu = app_menu.item(&check_update_item);
    let app_menu = app_menu
        .separator()
        .item(&settings_item)
        .item(&vault_item)
        .separator()
        .item(&quit_item)
        .build()?;

    let export_submenu = SubmenuBuilder::new(handle, l["export"])
        .item(&export_image_item)
        .item(&export_image_mobile_item)
        .item(&export_pdf_item)
        .build()?;

    let new_file_item = MenuItemBuilder::with_id("file-new", l["new"])
        .accelerator(get_accelerator("file-new", "CmdOrCtrl+N", custom_accel))
        .build(handle)?;

    let save_as_item = MenuItemBuilder::with_id("file-save-as", l["save-as"])
        .accelerator(get_accelerator(
            "file-save-as",
            "CmdOrCtrl+Shift+S",
            custom_accel,
        ))
        .build(handle)?;
    let version_history_item =
        MenuItemBuilder::with_id("version-history", l["version-history"]).build(handle)?;

    let rename_file_item = MenuItemBuilder::with_id("file-rename", l["rename"]).build(handle)?;
    let move_file_item = MenuItemBuilder::with_id("file-move", l["move"]).build(handle)?;
    // Let the WebView route Mod+Delete/Backspace by focus. A native accelerator
    // would intercept word/line deletion before the text editor sees the key.
    let delete_file_item = MenuItemBuilder::with_id("file-delete", l["delete"]).build(handle)?;

    let open_recent_submenu = SubmenuBuilder::new(handle, l["open-recent"]).build()?;

    #[cfg(target_os = "macos")]
    let file_menu_builder = SubmenuBuilder::new(handle, l["file"])
        .item(&new_file_item)
        .item(&open_item)
        .item(&open_recent_submenu);

    #[cfg(not(target_os = "macos"))]
    let file_menu_builder = SubmenuBuilder::new(handle, l["file"])
        .item(&new_file_item)
        .item(&open_file_item)
        .item(&open_folder_item)
        .item(&open_recent_submenu);

    let file_menu = file_menu_builder
        .separator()
        .item(&save_as_item)
        .item(&version_history_item)
        .separator()
        .item(&export_submenu)
        .separator()
        .item(&rename_file_item)
        .item(&move_file_item)
        .item(&delete_file_item)
        .build()?;

    let view_menu = SubmenuBuilder::new(handle, l["view"])
        .item(&toggle_sidebar_item)
        .item(&toggle_status_bar_item)
        .item(&toggle_markdown_toolbar_item)
        .separator()
        .item(&focus_mode_item)
        .item(&typewriter_mode_item)
        .separator()
        .item(&toggle_theme_item)
        .build()?;

    let undo_item = MenuItemBuilder::with_id("undo", l["undo"])
        .accelerator(get_accelerator("undo", "CmdOrCtrl+Z", custom_accel))
        .build(handle)?;
    let redo_item = MenuItemBuilder::with_id("redo", l["redo"])
        .accelerator(get_accelerator("redo", "CmdOrCtrl+Shift+Z", custom_accel))
        .build(handle)?;
    let workspace_search_item = MenuItemBuilder::with_id("workspace-search", l["workspace-search"])
        .accelerator(get_accelerator(
            "workspace-search",
            "CmdOrCtrl+Shift+F",
            custom_accel,
        ))
        .build(handle)?;
    let cut_item = PredefinedMenuItem::cut(handle, None)?;
    let copy_item = PredefinedMenuItem::copy(handle, None)?;
    let paste_item = PredefinedMenuItem::paste(handle, None)?;
    let select_all_item = PredefinedMenuItem::select_all(handle, None)?;
    let markdown_code_mode_item =
        MenuItemBuilder::with_id("toggle-markdown-code-view", l["toggle-code-mode"])
            .accelerator(get_accelerator(
                "toggle-markdown-code-view",
                "CmdOrCtrl+E",
                custom_accel,
            ))
            .build(handle)?;

    let edit_menu = SubmenuBuilder::new(handle, l["edit"])
        .item(&undo_item)
        .item(&redo_item)
        .separator()
        .item(&cut_item)
        .item(&copy_item)
        .item(&paste_item)
        .item(&select_all_item)
        .separator()
        .item(&workspace_search_item)
        .separator()
        .item(&markdown_code_mode_item)
        .build()?;

    let menu_bar = MenuBuilder::new(handle)
        .item(&app_menu)
        .item(&file_menu)
        .item(&view_menu)
        .item(&edit_menu)
        .build()?;

    Ok(BuiltMenu {
        menu_bar,
        export_image: export_image_item,
        export_image_mobile: export_image_mobile_item,
        export_pdf: export_pdf_item,
        recent_submenu: open_recent_submenu,
        focus_mode: focus_mode_item,
        typewriter_mode: typewriter_mode_item,
    })
}

pub fn build_app_menu(app: &App) -> Result<(), Box<dyn std::error::Error>> {
    let handle = app.handle().clone();
    let custom_accel = load_custom_accelerators(&handle);
    let built = build_menu(&handle, &custom_accel, (false, false))?;

    app.manage(ExportMenuState::new(
        built.export_image,
        built.export_image_mobile,
        built.export_pdf,
    ));

    app.manage(WritingModeMenuState::new(
        built.focus_mode,
        built.typewriter_mode,
    ));

    let recent_menu_state = RecentMenuState::new(built.recent_submenu);
    recent_menu_state.set_app_handle(handle);
    app.manage(recent_menu_state);

    #[cfg(target_os = "windows")]
    {
        // Windows 上不设置菜单（使用前端自定义标题栏菜单），accelerators 仍会生效
    }

    #[cfg(not(target_os = "windows"))]
    app.set_menu(built.menu_bar)?;

    app.on_menu_event(|app, event| {
        let event_id = event.id().as_ref();
        let menu_event_name = format!("menu-{}", event_id);
        let _ = app.emit(&menu_event_name, ());
    });

    Ok(())
}

#[tauri::command]
pub fn rebuild_menu(app: AppHandle) -> Result<(), String> {
    let custom_accel = load_custom_accelerators(&app);
    let writing_mode_state = app
        .try_state::<WritingModeMenuState>()
        .map(|state| state.checked_state())
        .unwrap_or((false, false));
    let built = build_menu(&app, &custom_accel, writing_mode_state).map_err(|e| e.to_string())?;

    // 更新 ExportMenuState 的引用
    if let Some(state) = app.try_state::<ExportMenuState>() {
        if let Ok(mut handles) = state.handles.lock() {
            *handles = ExportMenuHandles {
                image: built.export_image,
                image_mobile: built.export_image_mobile,
                pdf: built.export_pdf,
            };
        }
    }

    // 更新写作模式菜单句柄，同时保留重建前的勾选状态。
    if let Some(state) = app.try_state::<WritingModeMenuState>() {
        state.replace_handles(built.focus_mode, built.typewriter_mode);
    }

    // 更新 RecentMenuState 的引用
    if let Some(state) = app.try_state::<RecentMenuState>() {
        state.replace_submenu(built.recent_submenu);
    }

    #[cfg(not(target_os = "windows"))]
    app.set_menu(built.menu_bar).map_err(|e| e.to_string())?;

    // 通知前端刷新最近文件菜单
    let _ = app.emit("menu-rebuilt", ());

    Ok(())
}
