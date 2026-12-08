//! Captures a rectangle inside Mark2's WebView for a user-initiated visual question.
use serde::Deserialize;

#[derive(Clone, Copy, Deserialize)]
pub struct PreviewRect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Takes a snapshot in WebView coordinates without accessing the desktop or other windows.
#[tauri::command]
pub async fn capture_document_preview(
    webview: tauri::Webview,
    rect: PreviewRect,
) -> Result<String, String> {
    if ![rect.x, rect.y, rect.width, rect.height]
        .iter()
        .all(|v| v.is_finite())
        || rect.x < 0.0
        || rect.y < 0.0
        || rect.width < 1.0
        || rect.height < 1.0
    {
        return Err("Invalid preview rectangle".into());
    }
    #[cfg(any(target_os = "macos", windows))]
    {
        let (send, receive) = tokio::sync::oneshot::channel();
        webview
            .with_webview(move |view| capture(view, rect, send))
            .map_err(|e| e.to_string())?;
        tokio::time::timeout(std::time::Duration::from_secs(12), receive)
            .await
            .map_err(|_| "Preview capture timed out".to_owned())?
            .map_err(|_| "Preview capture ended".to_owned())?
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = webview;
        Err("Preview capture is unavailable on this platform".into())
    }
}

#[cfg(any(target_os = "macos", windows))]
type CaptureSender = tokio::sync::oneshot::Sender<Result<String, String>>;

/// Captures the composed WebKit view, including content inside an isolated iframe.
#[cfg(target_os = "macos")]
fn capture(view: tauri::webview::PlatformWebview, rect: PreviewRect, send: CaptureSender) {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError, NSNumber, NSPoint, NSRect, NSSize};
    use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};

    let Some(mtm) = MainThreadMarker::new() else {
        let _ = send.send(Err("WebKit capture requires the main thread".into()));
        return;
    };
    // Tauri invokes this closure on the WebView thread and supplies its live WKWebView.
    let Some(webview) = (unsafe { view.inner().cast::<WKWebView>().as_ref() }) else {
        let _ = send.send(Err("WebKit view is unavailable".into()));
        return;
    };

    let bounds = webview.bounds();
    let width = rect.width.min(bounds.size.width - rect.x);
    let height = rect.height.min(bounds.size.height - rect.y);
    if width < 1.0 || height < 1.0 {
        let _ = send.send(Err("Preview is outside the WebKit viewport".into()));
        return;
    }

    let config = unsafe { WKSnapshotConfiguration::new(mtm) };
    let send = std::cell::Cell::new(Some(send));
    let callback = block2::RcBlock::new(move |image: *mut NSImage, _error: *mut NSError| {
        let result = (|| {
            let tiff = unsafe { image.as_ref() }?.TIFFRepresentation()?;
            let bitmap = NSBitmapImageRep::imageRepWithData(&tiff)?;
            let jpeg = unsafe {
                bitmap.representationUsingType_properties(
                    NSBitmapImageFileType::JPEG,
                    &NSDictionary::new(),
                )
            }?;
            Some(format!(
                "data:image/jpeg;base64,{}",
                STANDARD.encode(jpeg.to_vec())
            ))
        })()
        .ok_or_else(|| "WebKit returned no preview image".to_owned());
        if let Some(send) = send.take() {
            let _ = send.send(result);
        }
    });

    unsafe {
        config.setRect(NSRect::new(
            NSPoint::new(rect.x, rect.y),
            NSSize::new(width, height),
        ));
        config.setSnapshotWidth(Some(&NSNumber::new_f64(
            width.min(1600.0 * width / width.max(height)),
        )));
        config.setAfterScreenUpdates(true);
        webview.takeSnapshotWithConfiguration_completionHandler(Some(&config), &callback);
    }
}

/// Requests a visible-surface crop from WebView2 without enabling its developer tools UI.
#[cfg(windows)]
fn capture(view: tauri::webview::PlatformWebview, rect: PreviewRect, send: CaptureSender) {
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use windows_core::{w, HSTRING};

    let Ok(webview) = (unsafe { view.controller().CoreWebView2() }) else {
        let _ = send.send(Err("WebView2 is unavailable".into()));
        return;
    };
    let pixels = rect.width.max(rect.height);
    let params = HSTRING::from(
        serde_json::json!({
            "format": "jpeg", "quality": 87, "fromSurface": true, "captureBeyondViewport": false,
            "clip": { "x": rect.x, "y": rect.y, "width": rect.width, "height": rect.height,
                      "scale": (1600.0 / pixels).min(1.0) },
        })
        .to_string(),
    );

    let callback =
        CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |status, json| {
            let result = status.map_err(|e| e.to_string()).and_then(|()| {
                let image: serde_json::Value =
                    serde_json::from_str(&json).map_err(|e| e.to_string())?;
                image
                    .get("data")
                    .and_then(|data| data.as_str())
                    .map(|data| format!("data:image/jpeg;base64,{data}"))
                    .ok_or_else(|| "WebView2 returned no preview image".to_owned())
            });
            let _ = send.send(result);
            Ok(())
        }));
    // On a synchronous failure WebView2 releases the callback, closing the receive channel.
    let _ = unsafe {
        webview.CallDevToolsProtocolMethod(w!("Page.captureScreenshot"), &params, &callback)
    };
}
