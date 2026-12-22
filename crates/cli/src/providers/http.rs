//! Only provider GETs are eligible for retries. Device login and writes never pass here.
use super::*;
use reqwest::{
    StatusCode,
    header::{HeaderMap, RETRY_AFTER},
};

pub(super) const READ_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug)]
struct HttpFailure {
    provider: String,
    status: StatusCode,
}

impl std::fmt::Display for HttpFailure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: HTTP {}", self.provider, self.status)
    }
}

impl std::error::Error for HttpFailure {}

#[cfg(any(feature = "dashboard", test))]
pub(crate) fn http_status(error: &anyhow::Error) -> Option<u16> {
    error
        .downcast_ref::<HttpFailure>()
        .map(|failure| failure.status.as_u16())
}

fn retry_delay(status: StatusCode, headers: &HeaderMap) -> Option<Duration> {
    if !matches!(status.as_u16(), 408 | 429 | 500 | 502 | 503 | 504) {
        return None;
    }
    let Some(value) = headers.get(RETRY_AFTER) else {
        return Some(Duration::from_millis(300));
    };
    // If we cannot interpret the server's minimum delay, don't retry early.
    let value = value.to_str().ok()?.trim();
    if let Ok(seconds) = value.parse::<u64>() {
        return Some(Duration::from_secs(seconds));
    }
    let date = chrono::DateTime::parse_from_rfc2822(value).ok()?;
    Some(
        (date.to_utc() - chrono::Utc::now())
            .to_std()
            .unwrap_or_default(),
    )
}

impl Provider<'_> {
    pub(super) async fn get(&self, path: &str) -> Result<Value> {
        #[cfg(test)]
        if let Some(map) = &self.fixtures {
            return map.get(path).cloned().context("unexpected route");
        }
        #[cfg(test)]
        if let Some(requests) = &self.pending {
            let _permit = REQUESTS.acquire().await?;
            let (reply, response) = tokio::sync::oneshot::channel();
            requests
                .send((path.to_owned(), reply))
                .expect("test server closed");
            return Ok(response.await?);
        }
        let base = match self.id {
            "github" => "https://api.github.com",
            "gitlab" => "https://gitlab.com/api/v4",
            _ => "https://api.bitbucket.org/2.0",
        };
        self.read_url(&format!("{base}{path}")).await
    }

    async fn send(&self, url: &str) -> Result<reqwest::Response> {
        let mut request = self.client.get(url);
        if !self.token.is_empty() {
            request = if self.id == "bitbucket" && !self.email.is_empty() {
                request.basic_auth(&self.email, Some(&self.token))
            } else {
                request.bearer_auth(&self.token)
            }
        }
        request
            .send()
            .await
            .map_err(|_| anyhow::anyhow!("Falha de rede em {}.", self.id))
    }

    async fn read_url(&self, url: &str) -> Result<Value> {
        let deadline = tokio::time::Instant::now() + READ_TIMEOUT;
        tokio::time::timeout_at(deadline, async {
            let mut retried = false;
            loop {
                let permit = REQUESTS.acquire().await?;
                let response = self.send(url).await?;
                let status = response.status();
                if status.is_success() {
                    return decode(response).await;
                }
                if !retried
                    && let Some(delay) = retry_delay(status, response.headers())
                    && delay < deadline.saturating_duration_since(tokio::time::Instant::now())
                {
                    retried = true;
                    drop(response);
                    drop(permit);
                    tokio::time::sleep(delay).await;
                    continue;
                }
                return Err(HttpFailure {
                    provider: self.id.to_owned(),
                    status,
                }
                .into());
            }
        })
        .await
        .map_err(|_| anyhow::anyhow!("Falha de rede em {}.", self.id))?
    }
}

async fn decode(mut response: reqwest::Response) -> Result<Value> {
    let mut bytes = vec![];
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| error.without_url())?
    {
        ensure!(bytes.len() + chunk.len() <= MAX_RESPONSE_BYTES);
        bytes.extend_from_slice(&chunk);
    }
    Ok(tokio::task::spawn_blocking(move || serde_json::from_slice(&bytes)).await??)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retry_only_transient_statuses_and_respect_server_delay() {
        let mut headers = HeaderMap::new();
        headers.insert(RETRY_AFTER, "2".parse().unwrap());
        for code in [400, 401, 403, 404, 422, 501] {
            assert_eq!(
                retry_delay(StatusCode::from_u16(code).unwrap(), &headers),
                None
            );
        }
        assert_eq!(
            retry_delay(StatusCode::TOO_MANY_REQUESTS, &headers),
            Some(Duration::from_secs(2))
        );
        headers.insert(
            RETRY_AFTER,
            "Wed, 21 Oct 2015 07:28:00 GMT".parse().unwrap(),
        );
        assert_eq!(
            retry_delay(StatusCode::SERVICE_UNAVAILABLE, &headers),
            Some(Duration::ZERO)
        );
        headers.insert(RETRY_AFTER, "invalid".parse().unwrap());
        assert_eq!(retry_delay(StatusCode::SERVICE_UNAVAILABLE, &headers), None);
    }

    async fn respond(listener: &tokio::net::TcpListener, status: u16, delay: u64) {
        let (socket, _) = tokio::time::timeout(Duration::from_secs(3), listener.accept())
            .await
            .unwrap()
            .unwrap();
        tokio::task::spawn_blocking(move || {
            use std::io::{BufRead, BufReader, Write};
            let mut stream = socket.into_std().unwrap();
            stream.set_nonblocking(false).unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            let mut lines = BufReader::new(&stream).lines();
            assert_eq!(lines.next().unwrap().unwrap(), "GET / HTTP/1.1");
            while !lines.next().unwrap().unwrap().is_empty() {}
            write!(stream, "HTTP/1.1 {status} Test\r\nConnection: close\r\nRetry-After: {delay}\r\nContent-Length: 2\r\n\r\n{{}}").unwrap();
        }).await.unwrap();
    }

    #[tokio::test]
    async fn cancelling_backoff_does_not_start_a_second_read() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        tokio::select! {
            result = read(&listener) => panic!("early completion: {result:?}"),
            () = async {
                respond(&listener, 429, 1).await;
                tokio::time::sleep(Duration::from_millis(50)).await;
            } => {}
        }
        assert!(
            tokio::time::timeout(Duration::from_millis(1100), listener.accept())
                .await
                .is_err()
        );
    }

    async fn read(listener: &tokio::net::TcpListener) -> Result<Value> {
        let mut provider = Provider::new("github", true)?;
        provider.client = Client::builder().no_proxy().build()?;
        let url = format!("http://{}/", listener.local_addr()?);
        tokio::time::timeout(Duration::from_secs(3), provider.read_url(&url))
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn auth_failure_never_exposes_the_token() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut provider = Provider::new("github", true).unwrap();
        provider.client = Client::builder().no_proxy().build().unwrap();
        provider.token = "fake-sensitive-token".into();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let (result, ()) = tokio::join!(provider.read_url(&url), respond(&listener, 401, 0));
        let error = result.unwrap_err();
        assert_eq!(http_status(&error), Some(401));
        assert!(!format!("{error:?}").contains("fake-sensitive-token"));
    }

    #[tokio::test]
    async fn one_retry_can_recover_but_cannot_loop() {
        for status in [200, 503] {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let (result, ()) = tokio::join!(read(&listener), async {
                respond(&listener, 503, 0).await;
                respond(&listener, status, 0).await;
            });
            if status == 200 {
                assert_eq!(result.unwrap(), json!({}));
            } else {
                assert_eq!(http_status(&result.unwrap_err()), Some(503));
            }
        }
    }

    #[tokio::test]
    async fn retry_after_past_deadline_returns_original_status_immediately() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (result, ()) = tokio::join!(read(&listener), respond(&listener, 429, 60));
        assert_eq!(http_status(&result.unwrap_err()), Some(429));
    }
}
