#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `opendia-gui --mcp …` serves the assistant's read-only tools to other AI apps instead of opening the window.
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("--mcp") {
        std::process::exit(opendia_gui_lib::mcp::serve(&args));
    }
    opendia_gui_lib::run();
}
