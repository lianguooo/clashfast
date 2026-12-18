use crate::config::wayline;

#[tauri::command]
#[specta::specta]
pub async fn wayline_load() -> Result<String, String> {
    wayline::load().await.map_err(|error| error.to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn wayline_save(input: String) -> Result<String, String> {
    wayline::save(&input).await.map_err(|error| error.to_string())
}
