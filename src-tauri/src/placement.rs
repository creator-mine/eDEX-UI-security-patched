// Monitor discovery and startup window placement.
//
// Everything here is in physical pixels: Tauri's Monitor and WebviewWindow
// geometry APIs are physical, unlike Electron's DIP display bounds. The
// selection order intentionally mirrors the Electron 3.0 `_boot.js` logic:
//   displayId -> displayBounds match -> settings.monitor index -> nearest
//   display to the saved display center -> primary display.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Monitor, PhysicalPosition, PhysicalSize, WebviewWindow};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

impl Rect {
    pub fn new(x: i32, y: i32, width: u32, height: u32) -> Self {
        Self {
            x,
            y,
            width,
            height,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct SizeInfo {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayInfo {
    pub id: String,
    pub name: String,
    pub bounds: Rect,
    pub work_area: Rect,
    pub size: SizeInfo,
    pub scale_factor: f64,
    pub rotation: u32,
    #[serde(skip)]
    pub primary: bool,
}

#[derive(Debug, Clone)]
pub struct Placement {
    pub bounds: Rect,
    pub fullscreen: bool,
    pub maximized: bool,
    pub allow_windowed: bool,
    pub display_index: usize,
    pub display_id: String,
    /// Last valid windowed bounds on any currently connected display, if any.
    pub initial_windowed_bounds: Option<Rect>,
}

fn monitor_to_display(monitor: &Monitor, primary_key: Option<(i32, i32, u32, u32)>) -> DisplayInfo {
    let position = monitor.position();
    let size = monitor.size();
    let work = monitor.work_area();
    let name = monitor
        .name()
        .cloned()
        .unwrap_or_else(|| "Display".to_string());
    let bounds = Rect::new(position.x, position.y, size.width, size.height);
    let work_area = Rect::new(
        work.position.x,
        work.position.y,
        work.size.width,
        work.size.height,
    );
    let id = format!(
        "{}@{},{}:{}x{}",
        name, position.x, position.y, size.width, size.height
    );
    let primary = primary_key
        .map(|(x, y, w, h)| {
            x == position.x && y == position.y && w == size.width && h == size.height
        })
        .unwrap_or(false);
    DisplayInfo {
        id,
        name,
        bounds,
        work_area,
        size: SizeInfo {
            width: size.width,
            height: size.height,
        },
        scale_factor: monitor.scale_factor(),
        rotation: 0,
        primary,
    }
}

pub fn list_displays(app: &AppHandle) -> Vec<DisplayInfo> {
    let primary = app.primary_monitor().ok().flatten();
    let primary_key = primary.as_ref().map(|m| {
        (
            m.position().x,
            m.position().y,
            m.size().width,
            m.size().height,
        )
    });
    let mut monitors = app.available_monitors().unwrap_or_default();
    if monitors.is_empty() {
        if let Some(primary) = primary {
            monitors.push(primary);
        }
    }
    let mut displays: Vec<DisplayInfo> = monitors
        .iter()
        .map(|m| monitor_to_display(m, primary_key))
        .collect();
    if !displays.is_empty() && !displays.iter().any(|d| d.primary) {
        displays[0].primary = true;
    }
    displays
}

fn intersect_area(a: Rect, b: Rect) -> u64 {
    let left = i64::from(a.x.max(b.x));
    let top = i64::from(a.y.max(b.y));
    let right = i64::from(a.x.saturating_add(a.width as i32))
        .min(i64::from(b.x.saturating_add(b.width as i32)));
    let bottom = i64::from(a.y.saturating_add(a.height as i32))
        .min(i64::from(b.y.saturating_add(b.height as i32)));
    if right <= left || bottom <= top {
        0
    } else {
        ((right - left) as u64).saturating_mul((bottom - top) as u64)
    }
}

pub fn intersects(a: Rect, b: Rect) -> bool {
    intersect_area(a, b) > 0
}

fn is_valid(bounds: Rect) -> bool {
    bounds.width > 0 && bounds.height > 0
}

fn rect_from_value(value: Option<&Value>) -> Option<Rect> {
    let value = value?;
    let x = value.get("x")?.as_f64()?;
    let y = value.get("y")?.as_f64()?;
    let width = value.get("width")?.as_f64()?;
    let height = value.get("height")?.as_f64()?;
    if !x.is_finite() || !y.is_finite() || !width.is_finite() || !height.is_finite() {
        return None;
    }
    if width <= 0.0 || height <= 0.0 || width > 100_000.0 || height > 100_000.0 {
        return None;
    }
    let rect = Rect::new(
        x.round() as i32,
        y.round() as i32,
        width.round().max(1.0) as u32,
        height.round().max(1.0) as u32,
    );
    is_valid(rect).then_some(rect)
}

pub fn rect_to_value(rect: Rect) -> Value {
    serde_json::json!({
        "x": rect.x,
        "y": rect.y,
        "width": rect.width,
        "height": rect.height
    })
}

fn monitor_index(value: Option<&Value>) -> Option<usize> {
    let value = value?;
    if let Some(number) = value.as_u64() {
        return usize::try_from(number).ok();
    }
    if let Some(text) = value.as_str() {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            return None;
        }
        return trimmed.parse::<usize>().ok();
    }
    None
}

fn point_distance_squared(point_x: f64, point_y: f64, rect: Rect) -> f64 {
    let left = f64::from(rect.x);
    let top = f64::from(rect.y);
    let right = left + f64::from(rect.width);
    let bottom = top + f64::from(rect.height);
    let dx = if point_x < left {
        left - point_x
    } else if point_x > right {
        point_x - right
    } else {
        0.0
    };
    let dy = if point_y < top {
        top - point_y
    } else if point_y > bottom {
        point_y - bottom
    } else {
        0.0
    };
    dx * dx + dy * dy
}

fn select_display(settings: &Value, last: &Value, displays: &[DisplayInfo]) -> Option<usize> {
    if displays.is_empty() {
        return None;
    }
    if let Some(saved_id) = last.get("displayId") {
        let wanted = match saved_id {
            Value::String(s) => Some(s.clone()),
            Value::Number(n) => Some(n.to_string()),
            _ => None,
        };
        if let Some(wanted) = wanted {
            if let Some(index) = displays.iter().position(|d| d.id == wanted) {
                return Some(index);
            }
        }
    }
    if let Some(saved_display_bounds) = rect_from_value(last.get("displayBounds")) {
        if let Some(index) = displays
            .iter()
            .position(|d| d.bounds == saved_display_bounds)
        {
            return Some(index);
        }
    }
    if let Some(index) = monitor_index(settings.get("monitor")) {
        if index < displays.len() {
            return Some(index);
        }
    }
    if let Some(saved_display_bounds) = rect_from_value(last.get("displayBounds")) {
        let cx = f64::from(saved_display_bounds.x) + f64::from(saved_display_bounds.width) / 2.0;
        let cy = f64::from(saved_display_bounds.y) + f64::from(saved_display_bounds.height) / 2.0;
        let nearest = displays
            .iter()
            .enumerate()
            .min_by(|(_, a), (_, b)| {
                point_distance_squared(cx, cy, a.bounds)
                    .total_cmp(&point_distance_squared(cx, cy, b.bounds))
            })
            .map(|(index, _)| index);
        if nearest.is_some() {
            return nearest;
        }
    }
    displays.iter().position(|d| d.primary).or(Some(0))
}

pub fn compute(settings: &Value, last: &Value, displays: &[DisplayInfo]) -> Placement {
    let allow_windowed = settings
        .get("allowWindowed")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let want_fullscreen = settings
        .get("forceFullscreen")
        .and_then(Value::as_bool)
        .unwrap_or(false)
        || !allow_windowed
        || last.get("useFullscreen").and_then(Value::as_bool) != Some(false);

    let saved_bounds = rect_from_value(last.get("bounds"));
    let initial_windowed_bounds = saved_bounds.filter(|bounds| {
        displays
            .iter()
            .any(|display| intersects(*bounds, display.bounds))
    });

    let Some(index) = select_display(settings, last, displays) else {
        return Placement {
            bounds: Rect::new(0, 0, 960, 540),
            fullscreen: want_fullscreen,
            maximized: !want_fullscreen
                && last.get("isMaximized").and_then(Value::as_bool) == Some(true),
            allow_windowed,
            display_index: 0,
            display_id: String::new(),
            initial_windowed_bounds,
        };
    };
    let display = &displays[index];
    let bounds = if !want_fullscreen {
        saved_bounds
            .filter(|bounds| is_valid(*bounds) && intersects(*bounds, display.bounds))
            .unwrap_or(display.bounds)
    } else {
        display.bounds
    };
    let maximized =
        !want_fullscreen && last.get("isMaximized").and_then(Value::as_bool) == Some(true);

    Placement {
        bounds,
        fullscreen: want_fullscreen,
        maximized,
        allow_windowed,
        display_index: index,
        display_id: display.id.clone(),
        initial_windowed_bounds,
    }
}

/// Tauri's `set_size` sets the webview/inner size, while Electron's
/// BrowserWindow size (and lastWindowState.bounds) is the outer window size.
/// Subtract the current non-client frame delta so callers can work in outer
/// (window) pixels everywhere.
pub fn set_outer_size(
    window: &WebviewWindow,
    outer_width: u32,
    outer_height: u32,
) -> Result<(), String> {
    let outer_width = outer_width.max(1);
    let outer_height = outer_height.max(1);
    let (frame_width, frame_height) = match (window.outer_size(), window.inner_size()) {
        (Ok(outer), Ok(inner)) => (
            outer.width.saturating_sub(inner.width),
            outer.height.saturating_sub(inner.height),
        ),
        _ => (0, 0),
    };
    let inner_width = outer_width.saturating_sub(frame_width).max(1);
    let inner_height = outer_height.saturating_sub(frame_height).max(1);
    window
        .set_size(PhysicalSize::new(inner_width, inner_height))
        .map_err(|e| format!("set_size: {e}"))
}

pub fn apply_outer_bounds(window: &WebviewWindow, bounds: Rect) -> Result<(), String> {
    window
        .set_position(PhysicalPosition::new(bounds.x, bounds.y))
        .map_err(|e| format!("set_position: {e}"))?;
    set_outer_size(window, bounds.width, bounds.height)
}

pub fn apply(window: &WebviewWindow, placement: &Placement) -> Result<(), String> {
    let bounds = placement.bounds;
    apply_outer_bounds(window, bounds)?;
    window
        .set_resizable(placement.allow_windowed)
        .map_err(|e| format!("set_resizable: {e}"))?;

    if placement.fullscreen {
        window
            .set_fullscreen(true)
            .map_err(|e| format!("set_fullscreen: {e}"))?;
    }
    window.show().map_err(|e| format!("show: {e}"))?;
    if placement.fullscreen {
        // Re-assert after the window is shown on Windows: some window managers
        // apply the first fullscreen request before the monitor bounds settle.
        window
            .set_fullscreen(true)
            .map_err(|e| format!("set_fullscreen(show): {e}"))?;
    } else if placement.maximized {
        window.maximize().map_err(|e| format!("maximize: {e}"))?;
    }
    window.set_focus().ok();
    Ok(())
}

/// Display with the largest intersection with `bounds` (nearest if none).
pub fn display_for_bounds(displays: &[DisplayInfo], bounds: Rect) -> Option<&DisplayInfo> {
    if displays.is_empty() {
        return None;
    }
    if let Some((_, best)) = displays
        .iter()
        .map(|display| (intersect_area(bounds, display.bounds), display))
        .filter(|(area, _)| *area > 0)
        .max_by_key(|(area, _)| *area)
    {
        return Some(best);
    }
    let cx = f64::from(bounds.x) + f64::from(bounds.width) / 2.0;
    let cy = f64::from(bounds.y) + f64::from(bounds.height) / 2.0;
    displays.iter().min_by(|a, b| {
        point_distance_squared(cx, cy, a.bounds)
            .total_cmp(&point_distance_squared(cx, cy, b.bounds))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn displays() -> Vec<DisplayInfo> {
        vec![
            DisplayInfo {
                id: "primary".into(),
                name: "Primary".into(),
                bounds: Rect::new(0, 0, 1920, 1080),
                work_area: Rect::new(0, 0, 1920, 1040),
                size: SizeInfo {
                    width: 1920,
                    height: 1080,
                },
                scale_factor: 1.0,
                rotation: 0,
                primary: true,
            },
            DisplayInfo {
                id: "right".into(),
                name: "Right".into(),
                bounds: Rect::new(1920, 0, 2560, 1440),
                work_area: Rect::new(1920, 0, 2560, 1400),
                size: SizeInfo {
                    width: 2560,
                    height: 1440,
                },
                scale_factor: 1.5,
                rotation: 0,
                primary: false,
            },
        ]
    }

    #[test]
    fn fully_uses_saved_bounds_in_windowed_mode() {
        let settings = json!({ "allowWindowed": true, "forceFullscreen": false, "monitor": "0" });
        let last = json!({
            "useFullscreen": false,
            "displayId": "right",
            "bounds": { "x": 2020, "y": 100, "width": 1200, "height": 675 }
        });
        let placement = compute(&settings, &last, &displays());
        assert_eq!(placement.display_index, 1);
        assert!(!placement.fullscreen);
        assert_eq!(placement.bounds, Rect::new(2020, 100, 1200, 675));
        assert_eq!(
            placement.initial_windowed_bounds,
            Some(Rect::new(2020, 100, 1200, 675))
        );
    }

    #[test]
    fn falls_back_to_display_bounds_when_saved_bounds_are_off_screen() {
        let settings = json!({ "allowWindowed": true, "forceFullscreen": false });
        let last = json!({
            "useFullscreen": false,
            "displayId": "right",
            "bounds": { "x": 9000, "y": 0, "width": 1200, "height": 675 }
        });
        let placement = compute(&settings, &last, &displays());
        assert_eq!(placement.display_index, 1);
        assert_eq!(placement.bounds, Rect::new(1920, 0, 2560, 1440));
        assert_eq!(placement.initial_windowed_bounds, None);
    }

    #[test]
    fn default_start_is_fullscreen_on_primary_and_keeps_saved_windowed_bounds() {
        let settings = json!({ "allowWindowed": true, "forceFullscreen": false });
        let last = json!({
            "useFullscreen": true,
            "displayId": "1822226735",
            "displayBounds": { "x": 0, "y": 0, "width": 1920, "height": 1080 },
            "bounds": { "x": 100, "y": 100, "width": 1200, "height": 675 }
        });
        let placement = compute(&settings, &last, &displays());
        assert_eq!(placement.display_index, 0);
        assert!(placement.fullscreen);
        assert_eq!(placement.bounds, Rect::new(0, 0, 1920, 1080));
        assert_eq!(
            placement.initial_windowed_bounds,
            Some(Rect::new(100, 100, 1200, 675))
        );
    }

    #[test]
    fn monitor_index_and_fullscreen_lock() {
        let settings = json!({ "allowWindowed": false, "monitor": "1" });
        let last = json!({});
        let placement = compute(&settings, &last, &displays());
        assert_eq!(placement.display_index, 1);
        assert!(placement.fullscreen);
        assert_eq!(placement.bounds, Rect::new(1920, 0, 2560, 1440));
    }

    #[test]
    fn maximized_windowed_mode_is_restored() {
        let settings = json!({ "allowWindowed": true, "forceFullscreen": false });
        let last = json!({
            "useFullscreen": false,
            "isMaximized": true,
            "displayId": "primary",
            "bounds": { "x": 0, "y": 0, "width": 1920, "height": 1080 }
        });
        let placement = compute(&settings, &last, &displays());
        assert!(placement.maximized);
        assert!(!placement.fullscreen);
    }
}
