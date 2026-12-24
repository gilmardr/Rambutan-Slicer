//! Request shape shared by the scans that take a world-space triangle soup.
//!
//! The soup is the raw request body and the options travel in a header. As JSON,
//! a print-sized soup became hundreds of megabytes of text written on the
//! webview's main thread, which froze the window for seconds and, past the
//! engine's string limit, failed outright.

use serde::de::DeserializeOwned;
use tauri::http::HeaderMap;
use tauri::ipc::{InvokeBody, Request};

/// Percent-encoded JSON, because a header value is visible ASCII only and the
/// options can carry a file path.
pub const OPTIONS_HEADER: &str = "x-scan-options";

/// The body bytes and the decoded options of a soup scan request.
pub fn read_soup_request<T: DeserializeOwned>(
    request: &Request<'_>,
) -> Result<(Vec<u8>, T), String> {
    let bytes = match request.body() {
        InvokeBody::Raw(bytes) => bytes.clone(),
        InvokeBody::Json(_) => return Err("this scan expects a raw binary body".into()),
    };
    Ok((bytes, parse_options(request.headers())?))
}

fn parse_options<T: DeserializeOwned>(headers: &HeaderMap) -> Result<T, String> {
    let encoded = headers
        .get(OPTIONS_HEADER)
        .ok_or_else(|| format!("missing {OPTIONS_HEADER} header"))?
        .to_str()
        .map_err(|e| format!("{OPTIONS_HEADER} header: {e}"))?;
    let json = percent_encoding::percent_decode_str(encoded)
        .decode_utf8()
        .map_err(|e| format!("{OPTIONS_HEADER} header: {e}"))?;
    serde_json::from_str(&json).map_err(|e| format!("{OPTIONS_HEADER} header: {e}"))
}

/// The body as positions, 9 floats per triangle.
pub fn soup_positions(bytes: &[u8]) -> Result<&[f32], String> {
    let soup: &[f32] =
        bytemuck::try_cast_slice(bytes).map_err(|e| format!("positions cast: {e}"))?;
    if soup.len() % 9 != 0 {
        return Err(format!(
            "positions are not a multiple of 9 floats: {}",
            soup.len()
        ));
    }
    Ok(soup)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Options {
        px_mm: f32,
        label: Option<String>,
    }

    #[test]
    fn options_survive_a_non_ascii_path() {
        let mut headers = HeaderMap::new();
        // encodeURIComponent('{"pxMm":0.25,"label":"C:\\\\peças\\\\ação.stl"}')
        headers.insert(
            OPTIONS_HEADER,
            "%7B%22pxMm%22%3A0.25%2C%22label%22%3A%22C%3A%5C%5Cpe%C3%A7as%5C%5Ca%C3%A7%C3%A3o.stl%22%7D"
                .parse()
                .unwrap(),
        );
        let options: Options = parse_options(&headers).unwrap();
        assert_eq!(options.px_mm, 0.25);
        assert_eq!(options.label.as_deref(), Some("C:\\peças\\ação.stl"));
    }

    #[test]
    fn missing_options_and_partial_triangles_are_errors() {
        assert!(parse_options::<Options>(&HeaderMap::new()).is_err());
        assert!(soup_positions(bytemuck::cast_slice(&[0.0f32; 8])).is_err());
        assert_eq!(soup_positions(bytemuck::cast_slice(&[1.0f32; 9])).unwrap(), [1.0; 9]);
    }
}
