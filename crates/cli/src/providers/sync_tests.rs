//! Exercise concurrent sync without credentials, timing assumptions, or a real provider.
use super::*;
use tokio::sync::{mpsc, oneshot};

type Request = (String, oneshot::Sender<Value>);
pub(super) type RequestChannel = mpsc::UnboundedSender<Request>;

async fn receive(requests: &mut mpsc::UnboundedReceiver<Request>) -> Request {
    tokio::time::timeout(Duration::from_secs(3), requests.recv())
        .await
        .expect("concurrent request never started")
        .expect("provider dropped")
}

#[tokio::test]
async fn histories_run_concurrently_and_keep_list_order() {
    let (sender, mut requests) = mpsc::unbounded_channel();
    let mut provider = Provider::new("github", true).unwrap();
    provider.pending = Some(sender);
    let pending =
        tokio::spawn(
            async move { fetch_repository(&provider, "org/repo".into(), "alice", 10).await },
        );
    let (_, listing) = receive(&mut requests).await;
    let change = |number: u64| {
        json!({
            "state": "open",
            "number": number,
            "title": "Change",
            "user": {"login":"bob"},
            "base": {"repo":{"full_name":"org/repo"}},
            "draft":false,
        })
    };
    listing.send(json!([change(1), change(2)])).unwrap();

    // Neither history needs to complete for the other one to start.
    let (first, a) = receive(&mut requests).await;
    let (second, b) = receive(&mut requests).await;
    assert!(first.contains("/1/reviews"));
    assert!(second.contains("/2/reviews"));
    b.send(json!([])).unwrap();
    tokio::task::yield_now().await;
    a.send(json!([])).unwrap();
    let (changes, warnings) = pending.await.unwrap().unwrap();
    assert!(warnings.is_empty());
    assert_eq!(changes[0]["number"], 1);
    assert_eq!(changes[1]["number"], 2);
}

#[tokio::test]
async fn cancelling_sync_drops_in_flight_requests() {
    let (sender, mut requests) = mpsc::unbounded_channel();
    let mut provider = Provider::new("github", true).unwrap();
    provider.pending = Some(sender);
    let pending =
        tokio::spawn(
            async move { fetch_repository(&provider, "org/repo".into(), "alice", 10).await },
        );
    let (_, reply) = receive(&mut requests).await;
    pending.abort();
    assert!(pending.await.unwrap_err().is_cancelled());
    assert!(reply.is_closed());
}

#[tokio::test]
async fn invalid_input_is_not_treated_as_an_outage() {
    let args = Args {
        github: vec!["org/repo".into()],
        gitlab: vec!["bad-path".into()],
        limit: 10,
        ..Args::default()
    };
    let result = tokio::spawn(async move { read_async(&args).await })
        .await
        .unwrap();
    assert_eq!(result.unwrap_err().to_string(), "Projeto inválido.");
}

#[test]
fn failed_provider_keeps_other_results_without_disclosing_private_errors() {
    let source = ProviderSnapshot {
        instance: "gitlab@gitlab.com".into(),
        viewer: "alice".into(),
        changes: vec![json!({"number": 11})],
        warnings: vec!["incomplete history".into()],
    };
    let unavailable = || Err(anyhow::anyhow!("sensitive provider details"));
    let snapshot = combine(
        vec![("github", unavailable()), ("gitlab", Ok(source))],
        false,
    )
    .unwrap();
    assert_eq!(snapshot["viewer"], "alice");
    assert_eq!(snapshot["viewers"], json!({"gitlab@gitlab.com": "alice"}));
    assert_eq!(snapshot["prs"], json!([{"number":11}]));
    assert_eq!(snapshot["sync"]["failedProviders"], json!(["github"]));
    assert_eq!(items(&snapshot["sync"]["warnings"]).len(), 2);
    assert!(!snapshot.to_string().contains("sensitive"));
    assert!(
        combine(
            vec![("github", unavailable()), ("gitlab", unavailable())],
            false
        )
        .is_err()
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn settings_can_reuse_server_runtime_from_a_blocking_worker() {
    let result = tokio::task::spawn_blocking(|| {
        block_on(async {
            tokio::time::sleep(Duration::from_millis(1)).await;
            Ok("done")
        })
    })
    .await
    .unwrap()
    .unwrap();
    assert_eq!(result, "done");
}
