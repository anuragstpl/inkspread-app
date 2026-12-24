fn main() {
    let target = std::env::var("TARGET").unwrap_or_default();
    if target.contains("android") {
        // unrar's build script asks the linker for libpthread, which Android keeps inside
        // libc: an empty archive by that name satisfies the request.
        let out = std::path::PathBuf::from(std::env::var("OUT_DIR").unwrap());
        std::fs::write(out.join("libpthread.a"), b"!<arch>\n").unwrap();
        println!("cargo:rustc-link-search=native={}", out.display());
        // unrar is C++ and leaves the C++ runtime to the app: link the NDK's static one.
        println!("cargo:rustc-link-lib=c++_static");
        println!("cargo:rustc-link-lib=c++abi");
    } else if target.contains("apple-ios") {
        println!("cargo:rustc-link-lib=c++");
    }
    tauri_build::build()
}
