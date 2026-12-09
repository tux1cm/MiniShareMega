use minishare_mega::{App, router};
use std::net::SocketAddr;

#[tokio::main]
async fn main() {
    if let Err(error) = run().await {
        // Only errors deliberately mapped to fixed diagnostic strings reach here.
        eprintln!("{error}");
        std::process::exit(1);
    }
}

async fn run() -> Result<(), &'static str> {
    let port: u16 = std::env::var("MINISHARE_PORT")
        .unwrap_or_else(|_| "8788".into())
        .parse()
        .map_err(|_| "Invalid port")?;
    let state = App::open(port).await?;
    let bind = std::env::var("MINISHARE_BIND").unwrap_or_else(|_| "127.0.0.1".into());
    let ip: std::net::IpAddr = bind.parse().map_err(|_| "Invalid bind address")?;
    let listener = tokio::net::TcpListener::bind((ip, port))
        .await
        .map_err(|_| "Port unavailable")?;
    println!("MiniShare Rust: http://localhost:{port}");
    println!(
        "Database mode: {}. No file proxy. Secrets are not printed.",
        state.mode
    );
    axum::serve(
        listener,
        router(state).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(async {
        let _ = tokio::signal::ctrl_c().await;
    })
    .await
    .map_err(|_| "Server stopped unexpectedly")
}
