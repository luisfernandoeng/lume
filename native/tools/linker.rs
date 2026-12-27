// GNU ld can interpret Rust's UTF-8 paths using the ANSI code page.
// Convert local build paths to their Windows short forms, including response files.
use std::{env, fs, process::Command};
fn main() {
    let long = env::var("LUME_LONG_DIR").unwrap();
    let short = env::var("LUME_SHORT_DIR").unwrap();
    let args = env::args().skip(1).map(|s| {
        if let Some(file) = s.strip_prefix('@') {
            let data = fs::read_to_string(file).unwrap();
            let escaped = long.replace('\\', "\\\\");
            let target = short.replace('\\', "\\\\");
            let fixed = data
                .replace(&escaped.replace(' ', "\\ "), &target)
                .replace(&escaped, &target)
                .replace(&long, &short)
                .replace(&long.replace('\\', "/"), &short.replace('\\', "/"));
            fs::write(file, fixed).unwrap();
        }
        s.replace(&long, &short)
    });
    let status = Command::new(env::var_os("LUME_GCC").unwrap())
        .args(args)
        .status()
        .unwrap();
    std::process::exit(status.code().unwrap_or(1))
}
