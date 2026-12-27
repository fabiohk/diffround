//! Preferred display language for systems that do not describe it in the environment.
//! This lives in the CLI because the core crate also runs in the browser as WebAssembly.

/// Returns the first Windows display language, such as `pt-BR`.
#[cfg(windows)]
pub fn detect() -> Option<String> {
    use std::ptr::null_mut;
    use windows_sys::Win32::Globalization::{GetUserPreferredUILanguages, MUI_LANGUAGE_NAME};

    let (mut count, mut length) = (0, 0);
    // SAFETY: a null buffer with zero length only asks for the required size.
    let sized = unsafe {
        GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, &mut count, null_mut(), &mut length)
    };
    if sized == 0 {
        return None;
    }
    let mut buffer = vec![0; length as usize];
    // SAFETY: `length` is the size of `buffer` in UTF-16 units.
    let filled = unsafe {
        GetUserPreferredUILanguages(
            MUI_LANGUAGE_NAME,
            &mut count,
            buffer.as_mut_ptr(),
            &mut length,
        )
    };
    if filled == 0 {
        return None;
    }
    // Names are separated by NUL, in order of preference.
    let first = buffer.split(|unit| *unit == 0).next()?;
    String::from_utf16(first)
        .ok()
        .filter(|name| !name.is_empty())
}

/// Returns the first language in macOS settings, such as `pt-BR`.
#[cfg(target_os = "macos")]
pub fn detect() -> Option<String> {
    use core_foundation_sys::{
        array::{CFArrayGetCount, CFArrayGetValueAtIndex},
        base::CFRelease,
        locale::CFLocaleCopyPreferredLanguages,
        string::{CFStringGetCString, kCFStringEncodingUTF8},
    };
    use std::ffi::CStr;

    let mut buffer = [0; 64];
    // SAFETY: the array is checked for null and stays alive until its first
    // string has been copied. The buffer length passed is its real size.
    let copied = unsafe {
        let languages = CFLocaleCopyPreferredLanguages();
        if languages.is_null() {
            return None;
        }
        let copied = CFArrayGetCount(languages) > 0
            && CFStringGetCString(
                CFArrayGetValueAtIndex(languages, 0).cast(),
                buffer.as_mut_ptr(),
                buffer.len() as isize,
                kCFStringEncodingUTF8,
            ) != 0;
        CFRelease(languages.cast());
        copied
    };
    if !copied {
        return None;
    }
    // SAFETY: a successful copy leaves a NUL-terminated string in the buffer.
    let name = unsafe { CStr::from_ptr(buffer.as_ptr()) };
    name.to_str().ok().map(str::to_owned)
}

/// Other systems set the language through `LC_ALL`, `LC_MESSAGES` or `LANG`.
#[cfg(not(any(windows, target_os = "macos")))]
pub fn detect() -> Option<String> {
    None
}
