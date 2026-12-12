//! Vault core: types, AES-GCM/PBKDF2 crypto, on-disk persistence and the
//! OpenRouter `/auth/key` probe. The vault file lives in the Tauri
//! app-data directory (`vault.json`); no key material ever leaves the device
//! except the explicit test-connection request to OpenRouter itself.

use aes_gcm::{aead::Aead, Aes256Gcm, KeyInit, Nonce};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chrono::{SecondsFormat, Utc};
use hmac::Hmac;
use pbkdf2::pbkdf2;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

pub const PBKDF2_ITERATIONS: u32 = 310_000;
const VAULT_FILE: &str = "vault.json";

/* ================= shared types (camelCase over IPC) ================= */

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyRecord {
    pub id: String,
    pub name: String,
    pub api_key: String,
    pub group: String,
    pub notes: String,
    pub enabled: bool,
    pub created_at: String,
    pub updated_at: String,
    pub last_checked_at: Option<String>,
    pub check_status: String, // unknown | ok | invalid | error
    pub check_message: String,
    pub usage: Option<f64>,
    pub limit: Option<f64>,
    pub limit_remaining: Option<f64>,
    pub label: String,
    pub is_free_tier: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyInput {
    pub name: String,
    pub api_key: String,
    pub group: String,
    pub notes: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportItem {
    pub name: String,
    pub api_key: String,
    pub group: String,
    pub notes: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VaultSettings {
    pub auto_lock_minutes: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultData {
    pub version: u32,
    pub keys: Vec<KeyRecord>,
    pub settings: VaultSettings,
}

impl Default for VaultData {
    fn default() -> Self {
        Self { version: 1, keys: Vec::new(), settings: VaultSettings::default() }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultStatus {
    pub exists: bool,
    pub mode: Option<String>,
    pub unlocked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestResult {
    pub status_code: i64,
    pub ok: bool,
    pub message: String,
    pub usage: Option<f64>,
    pub limit: Option<f64>,
    pub limit_remaining: Option<f64>,
    pub label: String,
    pub is_free_tier: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportOutcome {
    pub added: usize,
    pub skipped: usize,
}

/* ================= on-disk format ================= */

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultFile {
    pub version: u32,
    pub mode: String, // "encrypted" | "plain"
    #[serde(default)]
    pub salt: Option<String>,
    #[serde(default)]
    pub iv: Option<String>,
    #[serde(default)]
    pub ciphertext: Option<String>,
    #[serde(default)]
    pub data: Option<VaultData>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Mode {
    Encrypted,
    Plain,
}

impl Mode {
    fn as_str(&self) -> &'static str {
        match self { Mode::Encrypted => "encrypted", Mode::Plain => "plain" }
    }
    pub fn parse(s: &str) -> Option<Self> {
        match s { "encrypted" => Some(Mode::Encrypted), "plain" => Some(Mode::Plain), _ => None }
    }
}

/* ================= in-memory state ================= */

pub struct Inner {
    pub mode: Option<Mode>,
    pub salt: Option<Vec<u8>>,
    pub derived_key: Option<Vec<u8>>,
    pub data: Option<VaultData>,
}

impl Default for Inner {
    fn default() -> Self {
        Self { mode: None, salt: None, derived_key: None, data: None }
    }
}

impl Inner {
    pub fn wipe_key(&mut self) {
        if let Some(mut k) = self.derived_key.take() {
            for b in k.iter_mut() { *b = 0; }
        }
    }
    pub fn require_data(&self) -> Result<&VaultData, String> {
        self.data.as_ref().ok_or_else(|| "保险库未解锁".to_string())
    }
    pub fn require_data_mut(&mut self) -> Result<&mut VaultData, String> {
        self.data.as_mut().ok_or_else(|| "保险库未解锁".to_string())
    }
    pub fn status(&self, file: &Option<VaultFile>) -> VaultStatus {
        VaultStatus {
            exists: file.is_some(),
            mode: file.as_ref().and_then(|f| Mode::parse(&f.mode)).map(|m| m.as_str().to_string())
                .or_else(|| self.mode.as_ref().map(|m| m.as_str().to_string())),
            unlocked: self.data.is_some(),
        }
    }
}

pub struct AppState {
    pub inner: Mutex<Inner>,
}

impl Default for AppState {
    fn default() -> Self {
        Self { inner: Mutex::new(Inner::default()) }
    }
}

impl AppState {
    pub fn lock_inner(&self) -> Result<std::sync::MutexGuard<'_, Inner>, String> {
        self.inner.lock().map_err(|_| "内部状态锁失败".to_string())
    }
}

/* ================= paths & persistence ================= */

pub fn vault_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| format!("无法定位应用数据目录：{e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建应用数据目录：{e}"))?;
    Ok(dir.join(VAULT_FILE))
}

pub fn load_file(app: &AppHandle) -> Result<Option<VaultFile>, String> {
    let path = vault_path(app)?;
    if !path.exists() {
        return Ok(None);
    }
    let raw = std::fs::read_to_string(&path).map_err(|e| format!("无法读取保险库文件：{e}"))?;
    let file: VaultFile = serde_json::from_str(&raw).map_err(|e| format!("保险库文件已损坏：{e}"))?;
    Ok(Some(file))
}

fn save_file(app: &AppHandle, file: &VaultFile) -> Result<(), String> {
    let path = vault_path(app)?;
    let json = serde_json::to_string_pretty(file).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| format!("无法写入保险库文件：{e}"))
}

/// Encrypt (or plain-write) the current in-memory data to disk.
pub fn persist(app: &AppHandle, inner: &Inner) -> Result<(), String> {
    let data = inner.require_data()?;
    let mode = inner.mode.clone().ok_or_else(|| "保险库状态异常".to_string())?;
    match mode {
        Mode::Plain => save_file(app, &VaultFile {
            version: 1, mode: "plain".into(), salt: None, iv: None, ciphertext: None,
            data: Some(data.clone()),
        }),
        Mode::Encrypted => {
            let key = inner.derived_key.as_ref().ok_or_else(|| "保险库未解锁（缺少密钥）".to_string())?;
            let salt = inner.salt.as_ref().ok_or_else(|| "保险库状态异常（缺少盐值）".to_string())?;
            let plaintext = serde_json::to_vec(data).map_err(|e| e.to_string())?;
            let (iv, cipher) = encrypt_bytes(key, &plaintext)?;
            save_file(app, &VaultFile {
                version: 1, mode: "encrypted".into(),
                salt: Some(B64.encode(salt)), iv: Some(B64.encode(iv)),
                ciphertext: Some(B64.encode(cipher)), data: None,
            })
        }
    }
}

/* ================= crypto ================= */

pub fn derive_key(password: &str, salt: &[u8]) -> Vec<u8> {
    let mut key = vec![0u8; 32];
    let _ = pbkdf2::<Hmac<Sha256>>(password.as_bytes(), salt, PBKDF2_ITERATIONS, &mut key);
    key
}

pub fn random_bytes(n: usize) -> Vec<u8> {
    let mut buf = vec![0u8; n];
    rand::thread_rng().fill_bytes(&mut buf);
    buf
}

pub fn encrypt_bytes(key: &[u8], plaintext: &[u8]) -> Result<(Vec<u8>, Vec<u8>), String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| format!("密钥无效：{e}"))?;
    let iv = random_bytes(12);
    let nonce = Nonce::from_slice(&iv);
    let out = cipher.encrypt(nonce, plaintext).map_err(|e| format!("加密失败：{e}"))?;
    Ok((iv, out))
}

pub fn decrypt_bytes(key: &[u8], iv: &[u8], ciphertext: &[u8]) -> Result<Vec<u8>, String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| format!("密钥无效：{e}"))?;
    let nonce = Nonce::from_slice(iv);
    cipher.decrypt(nonce, ciphertext).map_err(|e| e.to_string())
}

pub fn decrypt_vault_file(file: &VaultFile, password: &str) -> Result<(Vec<u8>, Vec<u8>, VaultData), String> {
    let salt_b64 = file.salt.as_ref().ok_or_else(|| "保险库文件缺少盐值，已损坏".to_string())?;
    let iv_b64 = file.iv.as_ref().ok_or_else(|| "保险库文件缺少 IV，已损坏".to_string())?;
    let ct_b64 = file.ciphertext.as_ref().ok_or_else(|| "保险库文件缺少密文，已损坏".to_string())?;
    let salt = B64.decode(salt_b64).map_err(|_| "保险库文件已损坏".to_string())?;
    let iv = B64.decode(iv_b64).map_err(|_| "保险库文件已损坏".to_string())?;
    let ct = B64.decode(ct_b64).map_err(|_| "保险库文件已损坏".to_string())?;
    let key = derive_key(password, &salt);
    let pt = decrypt_bytes(&key, &iv, &ct).map_err(|_| "密码不正确".to_string())?;
    let data: VaultData = serde_json::from_slice(&pt).map_err(|e| format!("保险库数据已损坏：{e}"))?;
    Ok((key, salt, data))
}

/* ================= records ================= */

pub fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true)
}

pub fn blank_record(input: &KeyInput) -> KeyRecord {
    let t = now_iso();
    KeyRecord {
        id: uuid::Uuid::new_v4().to_string(),
        name: input.name.trim().to_string(),
        api_key: input.api_key.trim().to_string(),
        group: input.group.trim().to_string(),
        notes: input.notes.trim().to_string(),
        enabled: input.enabled,
        created_at: t.clone(),
        updated_at: t,
        last_checked_at: None,
        check_status: "unknown".into(),
        check_message: String::new(),
        usage: None,
        limit: None,
        limit_remaining: None,
        label: String::new(),
        is_free_tier: None,
    }
}

pub fn import_to_record(item: &ImportItem) -> KeyRecord {
    blank_record(&KeyInput {
        name: item.name.clone(), api_key: item.api_key.clone(),
        group: item.group.clone(), notes: item.notes.clone(), enabled: item.enabled,
    })
}

pub fn is_duplicate(data: &VaultData, api_key: &str, except_id: Option<&str>) -> bool {
    let v = api_key.trim();
    data.keys.iter().any(|k| Some(k.id.as_str()) != except_id && k.api_key == v)
}

/* ================= OpenRouter probe ================= */

pub struct RawProbe {
    pub status: i64,
    pub body: Option<serde_json::Value>,
}

pub async fn fetch_key_info(api_key: &str) -> Result<RawProbe, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败：{e}"))?;
    let resp = client
        .get("https://openrouter.ai/api/v1/auth/key")
        .header("Authorization", format!("Bearer {api_key}"))
        .header("X-Title", "KeyVault-Desktop")
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "请求超时（15 秒）".to_string()
            } else {
                format!("网络请求失败：{e}")
            }
        })?;
    let status = resp.status().as_u16() as i64;
    let body: Option<serde_json::Value> = resp.json().await.ok();
    Ok(RawProbe { status, body })
}

fn num_field(d: &serde_json::Value, key: &str) -> Option<f64> {
    d.get(key).and_then(|v| v.as_f64())
}

pub fn apply_info(target: &mut KeyRecord, probe: &RawProbe) -> TestResult {
    target.last_checked_at = Some(now_iso());
    let d = probe.body.as_ref().and_then(|b| b.get("data")).cloned();
    if probe.status == 200 {
        if let Some(ref d) = d {
            target.check_status = "ok".into();
            target.check_message = String::new();
            if let Some(u) = num_field(d, "usage") { target.usage = Some(u); }
            target.limit = num_field(d, "limit");
            target.limit_remaining = num_field(d, "limit_remaining");
            target.label = d.get("label").and_then(|v| v.as_str()).unwrap_or("").to_string();
            target.is_free_tier = Some(d.get("is_free_tier").and_then(|v| v.as_bool()).unwrap_or(false));
            let msg = if target.label.is_empty() {
                "密钥有效".to_string()
            } else {
                format!("密钥有效（标签：{}）", target.label)
            };
            return TestResult {
                status_code: 200, ok: true, message: msg,
                usage: target.usage, limit: target.limit,
                limit_remaining: target.limit_remaining, label: target.label.clone(),
                is_free_tier: target.is_free_tier,
            };
        }
    }
    if probe.status == 401 || probe.status == 403 {
        target.check_status = "invalid".into();
        target.check_message = format!("OpenRouter 返回 {}，密钥可能无效或已吊销", probe.status);
    } else {
        target.check_status = "error".into();
        let em = probe.body.as_ref()
            .and_then(|b| b.get("error"))
            .and_then(|e| e.get("message"))
            .and_then(|m| m.as_str())
            .map(|s| s.chars().take(120).collect::<String>());
        target.check_message = match em {
            Some(m) => format!("OpenRouter 返回 HTTP {}：{}", probe.status, m),
            None => format!("OpenRouter 返回 HTTP {}", probe.status),
        };
    }
    TestResult {
        status_code: probe.status, ok: false, message: target.check_message.clone(),
        usage: None, limit: None, limit_remaining: None,
        label: String::new(), is_free_tier: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aes_gcm_roundtrip_and_wrong_key_fails() {
        let salt = random_bytes(16);
        let key = derive_key("correct horse battery staple", &salt);
        let (iv, cipher) = encrypt_bytes(&key, b"sk-or-v1-fake-secret").unwrap();
        let pt = decrypt_bytes(&key, &iv, &cipher).unwrap();
        assert_eq!(pt, b"sk-or-v1-fake-secret");
        let wrong = derive_key("wrong password", &salt);
        assert!(decrypt_bytes(&wrong, &iv, &cipher).is_err());
    }

    #[test]
    fn apply_info_ok_maps_openrouter_fields() {
        let mut rec = blank_record(&KeyInput {
            name: "t".into(), api_key: "sk-or-v1-x".into(), group: String::new(),
            notes: String::new(), enabled: true,
        });
        let probe = RawProbe {
            status: 200,
            body: Some(serde_json::json!({
                "data": { "label": "prod", "usage": 1.25, "limit": 10.0, "limit_remaining": 8.75, "is_free_tier": false }
            })),
        };
        let r = apply_info(&mut rec, &probe);
        assert!(r.ok);
        assert_eq!(rec.check_status, "ok");
        assert_eq!(rec.usage, Some(1.25));
        assert_eq!(rec.limit_remaining, Some(8.75));
        assert_eq!(rec.label, "prod");
    }

    #[test]
    fn apply_info_401_marks_invalid() {
        let mut rec = blank_record(&KeyInput {
            name: "t".into(), api_key: "bad".into(), group: String::new(),
            notes: String::new(), enabled: true,
        });
        let probe = RawProbe { status: 401, body: None };
        let r = apply_info(&mut rec, &probe);
        assert!(!r.ok);
        assert_eq!(rec.check_status, "invalid");
    }
}
