//! A session has at most one provider fetch in flight. Callers subscribe to
//! completion without keeping the session locked or owning the task's lifetime.
use super::{App, Session, Snapshot, providers};
use crate::{Args, load_async};
use anyhow::Result;
use tokio::{sync::watch, task::AbortHandle};

type Update = (Option<Snapshot>, bool);

pub(super) struct Refresh {
    id: u64,
    task: AbortHandle,
    done: watch::Sender<()>,
}

async fn fetch(args: Args) -> Result<Update> {
    if !args.has_direct_connectors()
        && args.connected()
        && !tokio::task::spawn_blocking(providers::configured).await??
    {
        return Ok((None, false));
    }
    let (data, partial) = load_async(&args).await?;
    Ok((Some(data), partial))
}

impl App {
    pub(super) fn refresh(&self) -> Result<watch::Receiver<()>> {
        self.start_refresh(fetch)
    }

    fn start_refresh<F>(&self, load: impl FnOnce(Args) -> F) -> Result<watch::Receiver<()>>
    where
        F: Future<Output = Result<Update>> + Send + 'static,
    {
        let mut session = self.lock()?;
        if let Some(refresh) = &session.refresh {
            return Ok(refresh.done.subscribe());
        }

        session.revision += 1;
        session.sync_error = None;
        let id = session.revision;
        let (done, waiter) = watch::channel(());
        let job = tokio::spawn(load(session.args.clone()));
        session.refresh = Some(Refresh {
            id,
            task: job.abort_handle(),
            done,
        });

        let app = self.clone();
        tokio::spawn(async move {
            let result = job
                .await
                .map_err(anyhow::Error::from)
                .and_then(|update| update);
            tokio::task::spawn_blocking(move || {
                if let Ok(mut session) = app.lock() {
                    session.finish_refresh(id, result);
                }
            })
            .await
            .ok();
        });
        Ok(waiter)
    }
}

impl Session {
    pub(super) fn cancel_refresh(&mut self) {
        if let Some(refresh) = self.refresh.take() {
            refresh.task.abort();
            self.revision += 1;
            // Dropping the sender wakes every caller waiting on this refresh.
        }
    }

    fn finish_refresh(&mut self, id: u64, result: Result<Update>) {
        // An import, cancellation or account change may have superseded this job.
        if self.refresh.as_ref().map(|job| job.id) != Some(id) {
            return;
        }
        self.refresh = None;
        self.revision += 1;
        match result {
            Ok((data, partial)) => {
                self.replace_source(data, false);
                self.partial = partial;
            }
            Err(error) => {
                self.sync_error = Some(super::public_error(providers::http_status(&error)))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};
    use std::sync::{Arc, Mutex};
    use tokio::time::{Duration, timeout};

    fn demo() -> App {
        let mut session = Session::new(Args {
            demo: true,
            ..Args::default()
        });
        session.data = Some(crate::load(&session.args).unwrap());
        App {
            host: String::new(),
            session: Arc::new(Mutex::new(session)),
            settings: Arc::new(Mutex::new(())),
        }
    }

    // The synthetic provider cannot finish until the test releases it. An
    // action that waits for the provider instead of reading cached data fails.
    async fn request(app: &App, path: &str, body: Value) -> Value {
        timeout(
            Duration::from_secs(3),
            app.clone().dispatch(path.into(), body),
        )
        .await
        .expect("request blocked by provider")
        .unwrap()
    }

    #[tokio::test]
    async fn slow_refresh_shares_one_fetch_and_keeps_the_queue_interactive() {
        let app = demo();
        let (release, gate) = tokio::sync::oneshot::channel();
        let mut first = app
            .start_refresh(|_| async move {
                gate.await?;
                anyhow::bail!("provider unavailable")
            })
            .unwrap();
        let mut second = app
            .start_refresh(|_| async { panic!("duplicate provider fetch") })
            .unwrap();
        let cached = request(&app, "rows", Value::Null).await;
        assert_eq!(cached["refreshing"], true);
        let key = &cached["rows"][0]["key"];
        let context = request(&app, "context", json!({"key":key})).await;
        assert_eq!(context["policy"]["allowRemoteWrites"], false);
        let marked = request(&app, "mark", json!({"key":key,"action":"hide"})).await;
        assert!(marked["revision"].as_u64() > cached["revision"].as_u64());
        release.send(()).unwrap();
        assert!(first.changed().await.is_err());
        assert!(second.changed().await.is_err());
        let after = request(&app, "rows", Value::Null).await;
        assert_eq!(after["syncFailed"], true);
        assert_eq!(after["refreshing"], false);
        assert_eq!(after["rows"], marked["rows"]);
    }

    #[tokio::test]
    async fn cancelled_update_cannot_replace_a_newer_import() {
        let app = demo();
        let mut done = app.start_refresh(|_| std::future::pending()).unwrap();
        let cancelled = request(&app, "cancel-refresh", json!({})).await;
        assert_eq!(cancelled["refreshing"], false);
        assert!(done.changed().await.is_err());
        let mut pending = app.start_refresh(|_| std::future::pending()).unwrap();
        let id = app.lock().unwrap().refresh.as_ref().unwrap().id;
        let snapshot = serde_json::from_str(include_str!("../../demo.json")).unwrap();
        let imported = request(&app, "import", snapshot).await;
        assert!(pending.changed().await.is_err());
        app.lock().unwrap().finish_refresh(id, Ok((None, false)));
        let after = request(&app, "rows", Value::Null).await;
        assert_eq!(after["mode"], "Snapshot local");
        assert_eq!(after["revision"], imported["revision"]);
        assert_eq!(after["rows"], imported["rows"]);
    }

    #[tokio::test]
    async fn refresh_failure_keeps_private_error_details_out_of_the_response() {
        let app = demo();
        let mut done = app
            .start_refresh(|_| async { anyhow::bail!("fake-sensitive-token") })
            .unwrap();
        assert!(done.changed().await.is_err());
        let result = request(&app, "rows", Value::Null).await;
        assert_eq!(result["syncFailed"], true);
        assert_eq!(result["syncError"]["code"], "action_failed");
        assert!(!result.to_string().contains("fake-sensitive-token"));
        assert_eq!(
            super::super::public_error(Some(401))["code"],
            "access_denied"
        );
    }

    #[tokio::test]
    async fn partial_refresh_is_visible_until_the_next_complete_update() {
        let app = demo();
        for partial in [true, false] {
            let mut done = app
                .start_refresh(|args| async move { Ok((Some(crate::load(&args)?), partial)) })
                .unwrap();
            assert!(done.changed().await.is_err());
            let result = request(&app, "rows", Value::Null).await;
            assert_eq!(result["partial"], partial);
            assert_eq!(result["syncFailed"], false);
            assert!(!result["rows"].as_array().unwrap().is_empty());
        }
    }
}
