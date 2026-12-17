//! Small Windows-specific helpers (DPAPI, battery, parent-process watchdog).
//! Kept as raw FFI so the daemon does not need the heavy `windows` crate.

use serde_json::Value;

pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

// Keep Win32 sentinel values distinct from known false and a real 0% charge.
// https://learn.microsoft.com/windows/win32/api/winbase/ns-winbase-system_power_status
fn power_status(ac: u8, flags: u8, charge: u8) -> Value {
    let ac_connected = match ac {
        0 => Some(false),
        1 => Some(true),
        _ => None,
    };
    let has_battery = (flags != 255).then_some((flags & 128) == 0);
    let is_charging = (has_battery == Some(true)).then_some((flags & 8) != 0);
    let percent = (has_battery != Some(false) && charge <= 100).then_some(charge);
    serde_json::json!({
        "hasBattery": has_battery,
        "percent": percent,
        "isCharging": is_charging,
        "acConnected": ac_connected
    })
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::ptr;

    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }

    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            p_data_in: *mut DataBlob,
            sz_data_descr: *const u16,
            p_optional_entropy: *const c_void,
            pv_reserved: *mut c_void,
            p_prompt_struct: *const c_void,
            dw_flags: u32,
            p_data_out: *mut DataBlob,
        ) -> i32;
        fn CryptUnprotectData(
            p_data_in: *mut DataBlob,
            ppsz_data_descr: *mut *mut u16,
            p_optional_entropy: *const c_void,
            pv_reserved: *mut c_void,
            p_prompt_struct: *const c_void,
            dw_flags: u32,
            p_data_out: *mut DataBlob,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(h_mem: *mut c_void) -> *mut c_void;
        fn GetSystemPowerStatus(status: *mut SystemPowerStatus) -> i32;
        fn OpenProcess(desired_access: u32, inherit_handle: i32, process_id: u32) -> *mut c_void;
        fn WaitForSingleObject(handle: *mut c_void, milliseconds: u32) -> u32;
        fn CloseHandle(handle: *mut c_void) -> i32;
    }

    #[repr(C)]
    struct SystemPowerStatus {
        ac_line_status: u8,
        battery_flag: u8,
        battery_life_percent: u8,
        system_status_flag: u8,
        battery_life_time: u32,
        battery_full_life_time: u32,
    }

    fn take_blob(out: DataBlob) -> Vec<u8> {
        if out.pb_data.is_null() || out.cb_data == 0 {
            return Vec::new();
        }
        let data =
            unsafe { std::slice::from_raw_parts(out.pb_data, out.cb_data as usize) }.to_vec();
        unsafe { LocalFree(out.pb_data as *mut c_void) };
        data
    }

    pub fn dpapi_protect(plain: &[u8]) -> Result<Vec<u8>, String> {
        let mut input = DataBlob {
            cb_data: plain.len() as u32,
            pb_data: plain.as_ptr() as *mut u8,
        };
        let mut output = DataBlob {
            cb_data: 0,
            pb_data: ptr::null_mut(),
        };
        let ok = unsafe {
            CryptProtectData(
                &mut input,
                ptr::null(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null(),
                0x01, /* UI_FORBIDDEN */
                &mut output,
            )
        };
        if ok == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let data = take_blob(output);
        if data.is_empty() {
            return Err("DPAPI returned an empty buffer".into());
        }
        Ok(data)
    }

    pub fn dpapi_unprotect(cipher: &[u8]) -> Result<Vec<u8>, String> {
        let mut input = DataBlob {
            cb_data: cipher.len() as u32,
            pb_data: cipher.as_ptr() as *mut u8,
        };
        let mut output = DataBlob {
            cb_data: 0,
            pb_data: ptr::null_mut(),
        };
        let ok = unsafe {
            CryptUnprotectData(
                &mut input,
                ptr::null_mut(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null(),
                0x01,
                &mut output,
            )
        };
        if ok == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        Ok(take_blob(output))
    }

    pub fn battery() -> serde_json::Value {
        let mut status = SystemPowerStatus {
            ac_line_status: 255,
            battery_flag: 255,
            battery_life_percent: 255,
            system_status_flag: 0,
            battery_life_time: u32::MAX,
            battery_full_life_time: u32::MAX,
        };
        let ok = unsafe { GetSystemPowerStatus(&mut status) };
        if ok == 0 {
            return super::power_status(255, 255, 255);
        }
        super::power_status(
            status.ac_line_status,
            status.battery_flag,
            status.battery_life_percent,
        )
    }

    /// Blocks until the parent process exits, then exits this process too.
    pub fn watch_parent(pid: u32) {
        std::thread::spawn(move || {
            const SYNCHRONIZE: u32 = 0x0010_0000;
            const INFINITE: u32 = 0xFFFF_FFFF;
            unsafe {
                let handle = OpenProcess(SYNCHRONIZE, 0, pid);
                if handle.is_null() {
                    std::process::exit(0);
                }
                WaitForSingleObject(handle, INFINITE);
                CloseHandle(handle);
            }
            std::process::exit(0);
        });
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn dpapi_protect(_plain: &[u8]) -> Result<Vec<u8>, String> {
        Err("DPAPI is only available on Windows".into())
    }
    pub fn dpapi_unprotect(_cipher: &[u8]) -> Result<Vec<u8>, String> {
        Err("DPAPI is only available on Windows".into())
    }
    pub fn battery() -> serde_json::Value {
        super::power_status(255, 255, 255)
    }
    pub fn watch_parent(_pid: u32) {}
}

pub use imp::{battery, dpapi_protect, dpapi_unprotect, watch_parent};

pub fn battery_info() -> Value {
    battery()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn power_status_distinguishes_unavailable_no_battery_and_zero_percent() {
        assert_eq!(
            power_status(255, 255, 255),
            json!({
                "hasBattery": null, "percent": null, "isCharging": null, "acConnected": null
            })
        );
        assert_eq!(
            power_status(1, 128, 255),
            json!({
                "hasBattery": false, "percent": null, "isCharging": null, "acConnected": true
            })
        );
        assert_eq!(
            power_status(0, 4, 0),
            json!({
                "hasBattery": true, "percent": 0, "isCharging": false, "acConnected": false
            })
        );
        assert_eq!(
            power_status(255, 8, 255),
            json!({
                "hasBattery": true, "percent": null, "isCharging": true, "acConnected": null
            })
        );
        assert_eq!(
            power_status(1, 255, 61),
            json!({
                "hasBattery": null, "percent": 61, "isCharging": null, "acConnected": true
            })
        );
    }
}
