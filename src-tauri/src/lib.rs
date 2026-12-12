//! KeyVault desktop backend. All vault operations are Tauri commands;
//! the React frontend never touches the vault file directly.

mod vault;

use std::collections::HashSet;
use tauri::{AppHandle, State};

use vault::{
    apply_info, blank_record, decrypt_vault_file, fetch_key_info, import_to_record, is_duplicate,
    load_file, now_iso, persist, random_bytes, derive_key, vault_path, AppState, ImportItem,
    ImportOutcome, KeyInput, KeyRecord, Mode, TestResult, VaultData, VaultSettings, VaultStatus,
};

type CmdResult<T> = Result<T, String>;

/* ================= vault lifecycle ================= */
// NOTE: command functions are intentionally not `pub`. With rustc 1.98 +
// tauri-macros 2.8, `pub fn` commands fail with E0255 ("__cmd__<name> defined
// multiple times") because the macro-generated re-export collides. Non-pub
// fns in this module work with generate_handler! below — keep it this way.

#[tauri::command]
fn vault_status(app: AppHandle, state: State<'_, AppState>) -> CmdResult<VaultStatus> {
    let file = load_file(&app)?;
    let inner = state.lock_inner()?;
    Ok(inner.status(&file))
}

#[tauri::command]
fn create_vault(
    app: AppHandle,
    state: State<'_, AppState>,
    password: Option<String>,
) -> CmdResult<VaultStatus> {
    if load_file(&app)?.is_some() {
        return Err("保险库已存在，请先解锁或清空重建".into());
    }
    let mut inner = state.lock_inner()?;
    inner.wipe_key();
    inner.data = Some(VaultData::default());
    match password {
        None => {
            inner.mode = Some(Mode::Plain);
            inner.salt = None;
            inner.derived_key = None;
        }
        Some(pw) => {
            let salt = random_bytes(16);
            inner.derived_key = Some(derive_key(&pw, &salt));
            inner.salt = Some(salt);
            inner.mode = Some(Mode::Encrypted);
        }
    }
    persist(&app, &inner)?;
    Ok(inner.status(&load_file(&app)?))
}

#[tauri::command]
fn unlock_vault(app: AppHandle, state: State<'_, AppState>, password: String) -> CmdResult<VaultStatus> {
    let file = load_file(&app)?.ok_or_else(|| "保险库不存在".to_string())?;
    let mut inner = state.lock_inner()?;
    inner.wipe_key();
    match Mode::parse(&file.mode) {
        Some(Mode::Plain) => {
            inner.mode = Some(Mode::Plain);
            inner.salt = None;
            inner.derived_key = None;
            inner.data = Some(file.data.unwrap_or_default());
        }
        Some(Mode::Encrypted) => {
            let (key, salt, data) = decrypt_vault_file(&file, &password)?;
            inner.mode = Some(Mode::Encrypted);
            inner.salt = Some(salt);
            inner.derived_key = Some(key);
            inner.data = Some(data);
        }
        None => return Err("保险库文件已损坏（未知模式）".into()),
    }
    Ok(inner.status(&load_file(&app)?))
}

#[tauri::command]
fn lock_vault(state: State<'_, AppState>) -> CmdResult<()> {
    let mut inner = state.lock_inner()?;
    inner.wipe_key();
    inner.data = None;
    inner.salt = None;
    inner.mode = None;
    Ok(())
}

#[tauri::command]
fn destroy_vault(app: AppHandle, state: State<'_, AppState>) -> CmdResult<()> {
    {
        let mut inner = state.lock_inner()?;
        inner.wipe_key();
        inner.data = None;
        inner.salt = None;
        inner.mode = None;
    }
    let path = vault_path(&app)?;
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| format!("无法删除保险库文件：{e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn set_password(
    app: AppHandle,
    state: State<'_, AppState>,
    current_password: Option<String>,
    new_password: Option<String>,
) -> CmdResult<VaultStatus> {
    let mut inner = state.lock_inner()?;
    inner.require_data()?;
    let current_mode = inner.mode.clone().ok_or_else(|| "保险库状态异常".to_string())?;
    if current_mode == Mode::Encrypted {
        let current = current_password.ok_or_else(|| "请输入当前密码".to_string())?;
        let file = load_file(&app)?.ok_or_else(|| "保险库不存在".to_string())?;
        // Verify against the on-disk ciphertext without disturbing the live key.
        decrypt_vault_file(&file, &current).map_err(|_| "当前密码不正确".to_string())?;
    }
    match new_password {
        None => {
            inner.wipe_key();
            inner.salt = None;
            inner.derived_key = None;
            inner.mode = Some(Mode::Plain);
        }
        Some(pw) => {
            if pw.chars().count() < 8 {
                return Err("新密码至少需要 8 位".into());
            }
            let salt = random_bytes(16);
            let key = derive_key(&pw, &salt);
            inner.wipe_key();
            inner.salt = Some(salt);
            inner.derived_key = Some(key);
            inner.mode = Some(Mode::Encrypted);
        }
    }
    persist(&app, &inner)?;
    Ok(inner.status(&load_file(&app)?))
}

/* ================= keys CRUD ================= */

#[tauri::command]
fn list_keys(state: State<'_, AppState>) -> CmdResult<Vec<KeyRecord>> {
    let inner = state.lock_inner()?;
    Ok(inner.require_data()?.keys.clone())
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> CmdResult<VaultSettings> {
    let inner = state.lock_inner()?;
    Ok(inner.require_data()?.settings.clone())
}

#[tauri::command]
fn update_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: VaultSettings,
) -> CmdResult<()> {
    let mut inner = state.lock_inner()?;
    inner.require_data_mut()?.settings = settings;
    persist(&app, &inner)
}

#[tauri::command]
fn add_key(app: AppHandle, state: State<'_, AppState>, input: KeyInput) -> CmdResult<KeyRecord> {
    if input.name.trim().is_empty() {
        return Err("请填写名称".into());
    }
    if input.api_key.trim().is_empty() {
        return Err("请填写 API Key".into());
    }
    let mut inner = state.lock_inner()?;
    if is_duplicate(inner.require_data()?, &input.api_key, None) {
        return Err("已存在相同的密钥，未重复保存".into());
    }
    let rec = blank_record(&input);
    inner.require_data_mut()?.keys.push(rec.clone());
    persist(&app, &inner)?;
    Ok(rec)
}

#[tauri::command]
fn update_key(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    input: KeyInput,
) -> CmdResult<KeyRecord> {
    let mut inner = state.lock_inner()?;
    if is_duplicate(inner.require_data()?, &input.api_key, Some(&id)) {
        return Err("已存在相同的密钥，未重复保存".into());
    }
    let rec = inner
        .require_data_mut()?
        .keys
        .iter_mut()
        .find(|k| k.id == id)
        .ok_or_else(|| "密钥不存在".to_string())?;
    let key_changed = rec.api_key != input.api_key.trim();
    rec.name = input.name.trim().to_string();
    rec.api_key = input.api_key.trim().to_string();
    rec.group = input.group.trim().to_string();
    rec.notes = input.notes.trim().to_string();
    rec.enabled = input.enabled;
    rec.updated_at = now_iso();
    if key_changed {
        rec.check_status = "unknown".into();
        rec.check_message = String::new();
        rec.last_checked_at = None;
        rec.usage = None;
        rec.limit = None;
        rec.limit_remaining = None;
        rec.label = String::new();
        rec.is_free_tier = None;
    }
    let out = rec.clone();
    let inner_ref = &inner;
    persist(&app, inner_ref)?;
    Ok(out)
}

#[tauri::command]
fn delete_key(app: AppHandle, state: State<'_, AppState>, id: String) -> CmdResult<()> {
    let mut inner = state.lock_inner()?;
    let data = inner.require_data_mut()?;
    data.keys.retain(|k| k.id != id);
    persist(&app, &inner)
}

#[tauri::command]
fn duplicate_key(app: AppHandle, state: State<'_, AppState>, id: String) -> CmdResult<KeyRecord> {
    let mut inner = state.lock_inner()?;
    let src = inner
        .require_data()?
        .keys
        .iter()
        .find(|k| k.id == id)
        .ok_or_else(|| "密钥不存在".to_string())?
        .clone();
    if is_duplicate(inner.require_data()?, &src.api_key, None) {
        return Err("已有相同密钥，副本未创建".into());
    }
    let copy = blank_record(&KeyInput {
        name: format!("{}（副本）", src.name),
        api_key: src.api_key.clone(),
        group: src.group.clone(),
        notes: src.notes.clone(),
        enabled: src.enabled,
    });
    inner.require_data_mut()?.keys.insert(0, copy.clone());
    persist(&app, &inner)?;
    Ok(copy)
}

#[tauri::command]
fn set_enabled(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
) -> CmdResult<KeyRecord> {
    let mut inner = state.lock_inner()?;
    let rec = inner
        .require_data_mut()?
        .keys
        .iter_mut()
        .find(|k| k.id == id)
        .ok_or_else(|| "密钥不存在".to_string())?;
    rec.enabled = enabled;
    rec.updated_at = now_iso();
    let out = rec.clone();
    persist(&app, &inner)?;
    Ok(out)
}

#[tauri::command]
fn import_keys(
    app: AppHandle,
    state: State<'_, AppState>,
    items: Vec<ImportItem>,
) -> CmdResult<ImportOutcome> {
    let mut inner = state.lock_inner()?;
    let mut added = 0usize;
    let mut skipped = 0usize;
    let mut seen: HashSet<String> = HashSet::new();
    for item in &items {
        let v = item.api_key.trim().to_string();
        if v.is_empty() || !seen.insert(v.clone()) || is_duplicate(inner.require_data()?, &v, None) {
            skipped += 1;
            continue;
        }
        let rec = import_to_record(item);
        inner.require_data_mut()?.keys.push(rec);
        added += 1;
    }
    persist(&app, &inner)?;
    Ok(ImportOutcome { added, skipped })
}

/* ================= OpenRouter test ================= */

#[tauri::command]
async fn test_key(app: AppHandle, state: State<'_, AppState>, id: String) -> CmdResult<KeyRecord> {
    let api_key = {
        let inner = state.lock_inner()?;
        inner
            .require_data()?
            .keys
            .iter()
            .find(|k| k.id == id)
            .ok_or_else(|| "密钥不存在".to_string())?
            .api_key
            .clone()
    };
    match fetch_key_info(&api_key).await {
        Ok(probe) => {
            let mut inner = state.lock_inner()?;
            let rec = inner
                .require_data_mut()?
                .keys
                .iter_mut()
                .find(|k| k.id == id)
                .ok_or_else(|| "密钥不存在".to_string())?;
            apply_info(rec, &probe);
            rec.updated_at = now_iso();
            let out = rec.clone();
            persist(&app, &inner)?;
            Ok(out)
        }
        Err(msg) => {
            let mut inner = state.lock_inner()?;
            let rec = inner
                .require_data_mut()?
                .keys
                .iter_mut()
                .find(|k| k.id == id)
                .ok_or_else(|| "密钥不存在".to_string())?;
            rec.check_status = "error".into();
            rec.check_message = msg;
            rec.last_checked_at = Some(now_iso());
            rec.updated_at = now_iso();
            let out = rec.clone();
            persist(&app, &inner)?;
            Ok(out)
        }
    }
}

#[tauri::command]
async fn test_key_value(api_key: String) -> CmdResult<TestResult> {
    let probe = fetch_key_info(&api_key).await?;
    let mut fake = blank_record(&KeyInput {
        name: String::new(), api_key, group: String::new(), notes: String::new(), enabled: true,
    });
    Ok(apply_info(&mut fake, &probe))
}

/* ================= file helpers for import/export dialogs ================= */

#[tauri::command]
fn read_text_file(path: String) -> CmdResult<String> {
    std::fs::read_to_string(&path).map_err(|e| format!("无法读取文件：{e}"))
}

#[tauri::command]
fn write_text_file(path: String, content: String) -> CmdResult<()> {
    if let Some(parent) = std::path::Path::new(&path).parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(|e| format!("无法创建目录：{e}"))?;
        }
    }
    std::fs::write(&path, content).map_err(|e| format!("无法写入文件：{e}"))
}

/* ================= entry ================= */

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            vault_status,
            create_vault,
            unlock_vault,
            lock_vault,
            destroy_vault,
            set_password,
            list_keys,
            get_settings,
            update_settings,
            add_key,
            update_key,
            delete_key,
            duplicate_key,
            set_enabled,
            import_keys,
            test_key,
            test_key_value,
            read_text_file,
            write_text_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running KeyVault");
}
