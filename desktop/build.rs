fn main() {
    println!("cargo:rerun-if-changed=icons/minishare.ico");
    tauri_build::build()
}
