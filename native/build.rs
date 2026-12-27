use std::{env, fs, path::PathBuf, process::Command};
fn main() {
    println!("cargo:rerun-if-changed=../assets/lume.ico");
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=Cargo.toml");
    if env::var("TARGET").unwrap() != "x86_64-pc-windows-gnu" {
        return;
    }
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    fs::copy("../assets/lume.ico", out.join("lume.ico")).expect("Ícone do Lume ausente");
    let version = env!("CARGO_PKG_VERSION");
    let numbers = format!(
        "{},{},{},0",
        env!("CARGO_PKG_VERSION_MAJOR"),
        env!("CARGO_PKG_VERSION_MINOR"),
        env!("CARGO_PKG_VERSION_PATCH")
    );
    let resources = format!(
        r#"
1 ICON "lume.ico"
LANGUAGE 22, 1
1 VERSIONINFO
FILEVERSION {numbers}
PRODUCTVERSION {numbers}
FILEFLAGSMASK 0x3fL
FILEFLAGS 0x0L
FILEOS 0x40004L
FILETYPE 0x1L
FILESUBTYPE 0x0L
BEGIN
    BLOCK "StringFileInfo"
    BEGIN
        BLOCK "041604B0"
        BEGIN
            VALUE "FileDescription", "Lume - Editor Markdown\0"
            VALUE "FileVersion", "{version}\0"
            VALUE "InternalName", "Lume\0"
            VALUE "OriginalFilename", "Lume.exe\0"
            VALUE "ProductName", "Lume\0"
            VALUE "ProductVersion", "{version}\0"
        END
    END
    BLOCK "VarFileInfo"
    BEGIN
        VALUE "Translation", 0x0416, 1200
    END
END
"#
    );
    fs::write(out.join("lume.rc"), resources.replace('\n', "\r\n")).unwrap();
    // These resources have no macros. MinGW's bundled GCC may lack cc1.
    let result = Command::new("windres.exe")
        .current_dir(&out)
        .args([
            "--preprocessor=cmd.exe /d /c type",
            "-i",
            "lume.rc",
            "-J",
            "rc",
            "-O",
            "coff",
            "-o",
            "lume-icon.o",
        ])
        .status();
    match result {
        Ok(code) if code.success() => {
            println!("cargo:rustc-link-arg={}", out.join("lume-icon.o").display())
        }
        _ => println!("cargo:warning=windres indisponível. O executável ficará sem ícone e metadados de versão."),
    }
}
