use std::{
    env, fs,
    path::{Path, PathBuf},
};

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    if env::var_os("CARGO_FEATURE_DASHBOARD").is_none() {
        return;
    }
    let dist = PathBuf::from("../../apps/dashboard/dist");
    println!("cargo:rerun-if-changed={}", dist.display());
    let index = native_page(&dist);
    let mut source = format!("const INDEX:&str={index:?};\nconst ASSETS:&[(&str,&str,&[u8])]=&[\n");
    for entry in fs::read_dir(dist.join("assets")).unwrap() {
        let path = entry.unwrap().path();
        let name = path.file_name().unwrap().to_str().unwrap();
        let mime = content_type(&path);
        let route = format!("/assets/{name}");
        let file = path.canonicalize().unwrap();
        source += &format!("({route:?},{mime:?},include_bytes!({file:?})),\n");
    }
    source += "];";
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("assets.rs"),
        source,
    )
    .unwrap();
}

fn native_page(dist: &Path) -> String {
    let index = fs::read_to_string(dist.join("index.html"))
        .expect("Build apps/dashboard with pnpm install --frozen-lockfile && pnpm build first");
    // The native service already runs the engine. Leave the offline module out of the binary.
    let index = index
        .lines()
        .filter(|s| !s.contains("name=\"diffround-engine\""))
        .collect::<Vec<_>>()
        .join("\n");
    index.replace(
        "<head>",
        "<head><meta name=\"diffround-local\" content=\"1\">",
    )
}

fn content_type(path: &Path) -> &'static str {
    match path.extension().and_then(|s| s.to_str()) {
        Some("js") => "text/javascript",
        Some("css") => "text/css",
        Some("woff2") => "font/woff2",
        Some("svg") => "image/svg+xml",
        _ => panic!("Unknown asset {}", path.display()),
    }
}
