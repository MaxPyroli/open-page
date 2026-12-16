use tauri::{ipc::Response, AppHandle, Manager};

/// Lit un fichier local et renvoie ses octets bruts (sans passer par du JSON).
#[tauri::command]
fn read_file(path: String) -> Result<Response, String> {
    std::fs::read(&path)
        .map(Response::new)
        .map_err(|e| format!("Impossible de lire {path} : {e}"))
}

/// Écrit un fichier (octets bruts dans le corps, chemin encodé dans l'en-tête `path`).
/// Passe par un fichier temporaire puis un renommage : l'original n'est jamais à moitié écrit.
#[tauri::command]
fn write_file(request: tauri::ipc::Request) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("données manquantes".into());
    };
    let path = request
        .headers()
        .get("path")
        .and_then(|v| v.to_str().ok())
        .ok_or("chemin manquant")?;
    let path = percent_decode(path);
    let tmp = format!("{path}.openpage-tmp");
    std::fs::write(&tmp, data).map_err(|e| format!("Impossible d'écrire {path} : {e}"))?;
    std::fs::rename(&tmp, &path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("Impossible d'écrire {path} : {e}")
    })
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Autorise le protocole `asset:` à servir le dossier d'un fichier HTML local,
/// pour que ses images / CSS relatifs s'affichent (et uniquement ce dossier).
#[tauri::command]
fn allow_dir(app: AppHandle, path: String) -> Result<(), String> {
    let dir = std::path::Path::new(&path)
        .parent()
        .ok_or_else(|| "chemin invalide".to_string())?;
    app.asset_protocol_scope()
        .allow_directory(dir, true)
        .map_err(|e| e.to_string())
}

/// Fichier passé en argument au lancement (double-clic sur un .pdf / .html).
#[tauri::command]
fn initial_file() -> Option<String> {
    std::env::args().skip(1).find(|a| {
        let a = a.to_lowercase();
        a.ends_with(".pdf") || a.ends_with(".html") || a.ends_with(".htm")
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();
    // Version Microsoft Store (VITE_STORE=1 à la compilation) : le Store fait les mises à jour.
    if option_env!("VITE_STORE").is_none() {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![read_file, write_file, initial_file, allow_dir])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
