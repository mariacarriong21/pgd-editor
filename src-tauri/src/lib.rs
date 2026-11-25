use std::path::PathBuf;
use tauri_plugin_dialog::DialogExt;

fn validar_extension(extension: &str) -> Result<&'static str, String> {
    match extension.trim().to_ascii_lowercase().as_str() {
        "pdf" => Ok("pdf"),
        "json" => Ok("json"),
        _ => Err("Solo se permite guardar ficheros PDF o JSON.".to_string()),
    }
}

fn sanear_nombre(nombre: &str, ext: &str) -> String {
    let base = nombre.rsplit(['/', '\\']).next().unwrap_or("");
    let limpio: String = base
        .chars()
        .filter(|c| {
            !c.is_control() && !matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
        })
        .collect();
    let limpio = limpio.trim_matches(|c: char| c.is_whitespace() || c == '.');
    if limpio.is_empty() {
        return format!("plan.{ext}");
    }
    let sufijo = format!(".{ext}");
    let bytes = limpio.as_bytes();
    if bytes.len() > sufijo.len()
        && bytes[bytes.len() - sufijo.len()..].eq_ignore_ascii_case(sufijo.as_bytes())
    {
        limpio.to_string()
    } else {
        format!("{limpio}.{ext}")
    }
}

fn asegurar_extension(mut ruta: PathBuf, ext: &str) -> PathBuf {
    let coincide = ruta
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case(ext));
    if !coincide {
        if let Some(actual) = ruta.file_name() {
            let mut nuevo = actual.to_os_string();
            nuevo.push(".");
            nuevo.push(ext);
            ruta.set_file_name(nuevo);
        }
    }
    ruta
}

/// Guarda un fichero preguntando antes dónde, con el diálogo del
/// sistema. Se hace desde Rust y no desde la página por dos motivos:
/// la descarga del navegador no ofrece elegir carpeta dentro de una
/// aplicación de escritorio, y así no hace falta abrir permisos de
/// escritura al sistema de ficheros: solo se escribe donde el usuario
/// acaba de señalar.
///
/// Devuelve solo el nombre del fichero guardado, o nada si se cancela.
#[tauri::command]
async fn guardar_como(
    app: tauri::AppHandle,
    nombre: String,
    extension: String,
    descripcion: String,
    datos: Vec<u8>,
) -> Result<Option<String>, String> {
    let ext = validar_extension(&extension)?;
    let nombre_seguro = sanear_nombre(&nombre, ext);
    let filtro_desc = if descripcion.trim().is_empty() {
        ext.to_ascii_uppercase()
    } else {
        descripcion.trim().to_string()
    };

    let elegida = app
        .dialog()
        .file()
        .set_file_name(&nombre_seguro)
        .add_filter(&filtro_desc, &[ext])
        .blocking_save_file();

    match elegida {
        None => Ok(None),
        Some(ruta) => {
            let destino = asegurar_extension(ruta.into_path().map_err(|e| e.to_string())?, ext);
            std::fs::write(&destino, &datos).map_err(|e| e.to_string())?;
            let nombre_final = destino
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or(nombre_seguro);
            Ok(Some(nombre_final))
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![guardar_como])
        .run(tauri::generate_context!())
        .expect("error al arrancar la aplicación");
}
