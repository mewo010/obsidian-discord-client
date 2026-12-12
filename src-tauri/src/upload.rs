//! Pure helpers for file uploads: size checks, content types, base64 decoding
//! and the multipart body that Discord expects. No network code lives here.

/// Discord's normal limit for a user token is 10 MB; Nitro raises it. 25 MB is a
/// safe ceiling for this client, and a clear error is better than a failed POST.
pub const MAX_UPLOAD_BYTES: u64 = 25 * 1024 * 1024;

/// One file ready to upload.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UploadPart {
    pub filename: String,
    pub content_type: String,
    pub bytes: Vec<u8>,
}

pub fn check_upload_size(size: u64) -> Result<(), String> {
    if size == 0 {
        return Err("That file is empty.".to_string());
    }
    if size > MAX_UPLOAD_BYTES {
        return Err(format!(
            "That file is too large. The limit for this client is {} MB.",
            MAX_UPLOAD_BYTES / (1024 * 1024)
        ));
    }
    Ok(())
}

pub fn guess_content_type(filename: &str) -> &'static str {
    let extension = filename
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "wav" => "audio/wav",
        "pdf" => "application/pdf",
        "zip" => "application/zip",
        "json" => "application/json",
        "txt" | "md" | "log" | "rs" | "toml" | "ts" | "css" | "js" => "text/plain",
        _ => "application/octet-stream",
    }
}

/// Windows paths arrive with backslashes even when this code runs elsewhere,
/// so both separators are handled here.
pub fn file_name_from_path(path: &str) -> String {
    let name = path.rsplit(['/', '\\']).next().unwrap_or("").trim();
    if name.is_empty() {
        "upload.bin".to_string()
    } else {
        name.to_string()
    }
}

/// A filename may not break out of the multipart header, so quotes and CR/LF are
/// replaced. Discord shows the original name for the common case.
pub fn safe_header_value(value: &str) -> String {
    value
        .replace('"', "'")
        .replace(['\r', '\n'], " ")
        .trim()
        .to_string()
}

/// The start of the multipart body: the payload_json field.
pub fn multipart_head(boundary: &str, payload_json: &str) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    out.extend_from_slice(b"Content-Disposition: form-data; name=\"payload_json\"\r\n");
    out.extend_from_slice(b"Content-Type: application/json\r\n\r\n");
    out.extend_from_slice(payload_json.as_bytes());
    out.extend_from_slice(b"\r\n");
    out
}

/// The header of one file part. The file bytes follow this header, and every
/// file gets its own `files[i]` field so one message can hold several files.
pub fn multipart_file_header(
    boundary: &str,
    index: usize,
    filename: &str,
    content_type: &str,
) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    let name = safe_header_value(filename);
    let kind = safe_header_value(content_type);
    out.extend_from_slice(
        format!("Content-Disposition: form-data; name=\"files[{index}]\"; filename=\"{name}\"\r\n")
            .as_bytes(),
    );
    out.extend_from_slice(format!("Content-Type: {kind}\r\n\r\n").as_bytes());
    out
}

/// The end of the multipart body, after the file bytes.
pub fn multipart_tail(boundary: &str) -> Vec<u8> {
    format!("\r\n--{boundary}--\r\n").into_bytes()
}

/// A small base64 decoder for files that arrive from the webview as text.
pub fn base64_decode(input: &str) -> Result<Vec<u8>, String> {
    fn value(byte: u8) -> Option<u8> {
        match byte {
            b'A'..=b'Z' => Some(byte - b'A'),
            b'a'..=b'z' => Some(byte - b'a' + 26),
            b'0'..=b'9' => Some(byte - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }

    let mut out = Vec::with_capacity(input.len() / 4 * 3);
    let mut buffer: u32 = 0;
    let mut bits: u32 = 0;
    for byte in input.bytes() {
        if byte.is_ascii_whitespace() || byte == b'=' {
            continue;
        }
        let Some(value) = value(byte) else {
            return Err("The file data is not valid base64.".to_string());
        };
        buffer = (buffer << 6) | value as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
        }
    }
    if out.is_empty() {
        return Err("The file data is empty.".to_string());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn size_limits_are_clear() {
        assert!(check_upload_size(0).is_err());
        assert!(check_upload_size(1).is_ok());
        assert!(check_upload_size(MAX_UPLOAD_BYTES).is_ok());
        let too_big = check_upload_size(MAX_UPLOAD_BYTES + 1).expect_err("must fail");
        assert!(too_big.contains("25 MB"));
    }

    #[test]
    fn content_types_by_extension() {
        assert_eq!(guess_content_type("shot.PNG"), "image/png");
        assert_eq!(guess_content_type("movie.mp4"), "video/mp4");
        assert_eq!(guess_content_type("notes.txt"), "text/plain");
        assert_eq!(
            guess_content_type("no-extension"),
            "application/octet-stream"
        );
    }

    #[test]
    fn file_names_are_read_from_paths() {
        assert_eq!(file_name_from_path("C:\\Users\\mewo\\pic.png"), "pic.png");
        assert_eq!(file_name_from_path("/home/mewo/pic.png"), "pic.png");
        assert_eq!(file_name_from_path(""), "upload.bin");
        assert_eq!(file_name_from_path("C:\\folder\\"), "upload.bin");
    }

    #[test]
    fn multipart_body_has_all_parts() {
        let head = multipart_head("xyz", r#"{"content":"hi"}"#);
        let text = String::from_utf8(head).expect("utf8");
        assert!(text.starts_with("--xyz\r\n"));
        assert!(text.contains("name=\"payload_json\""));
        assert!(text.contains(r#"{"content":"hi"}"#));

        let first = String::from_utf8(multipart_file_header("xyz", 0, "pic.png", "image/png"))
            .expect("utf8");
        assert!(first.starts_with("--xyz\r\n"));
        assert!(first.contains("name=\"files[0]\"; filename=\"pic.png\""));
        assert!(first.contains("Content-Type: image/png\r\n\r\n"));

        let second = String::from_utf8(multipart_file_header("xyz", 1, "b.txt", "text/plain"))
            .expect("utf8");
        assert!(second.contains("files[1]"));
        assert_eq!(multipart_tail("xyz"), b"\r\n--xyz--\r\n".to_vec());
    }

    #[test]
    fn multipart_headers_reject_breaks() {
        let head = multipart_file_header("b", 0, "bad\"name\r\n.png", "image/png");
        let text = String::from_utf8(head).expect("utf8");
        assert!(!text.contains("bad\"name"));
        assert!(text.contains("bad'name  .png"));
        let payload_line = String::from_utf8(multipart_head("b", "{}"))
            .expect("utf8")
            .lines()
            .find(|line| line.contains("payload_json"))
            .map(str::to_string);
        assert!(payload_line.is_some());
    }

    #[test]
    fn base64_round_trip() {
        assert_eq!(
            base64_decode("aGVsbG8=").expect("decode"),
            b"hello".to_vec()
        );
        assert_eq!(base64_decode("Zm9v").expect("decode"), b"foo".to_vec());
        assert_eq!(
            base64_decode("AAECAwQ=").expect("decode"),
            vec![0, 1, 2, 3, 4]
        );
        assert_eq!(
            base64_decode("aGVs\nbG8=").expect("decode"),
            b"hello".to_vec()
        );
        assert!(base64_decode("@@").is_err());
        assert!(base64_decode("").is_err());
    }
}
