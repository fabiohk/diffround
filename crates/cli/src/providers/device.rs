//! One short-lived device grant per dashboard process. Only the user code is public.
use super::*;
use std::{io::Read, sync::Mutex, time::Instant};
static ACTIVE: Mutex<Option<Grant>> = Mutex::new(None);
const PAGE: &str = "https://github.com/login/device";
struct Grant {
    code: String,
    expires: Instant,
    next: Instant,
    interval: u64,
}
pub(super) fn client_id() -> Option<String> {
    setting("GITHUB_CLIENT_ID")
        .map(|s| s.trim().to_owned())
        .filter(|s| {
            (8..=64).contains(&s.len())
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        })
}

fn post(path: &str, fields: &[(&str, &str)]) -> Result<Value> {
    let response = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("DiffRound")
        .build()?
        .post(format!("https://github.com/login/{path}"))
        .header("Accept", "application/json")
        .form(fields)
        .send()?
        .error_for_status()?;
    let body: Value = serde_json::from_reader(response.take(16384))
        .map_err(|_| anyhow::anyhow!("Resposta OAuth inválida."))?;
    Ok(body)
}

fn begin(data: &Value, now: Instant) -> Result<(Grant, Value)> {
    let code = text(&data["device_code"]);
    let user = text(&data["user_code"]);
    ensure!(
        data["verification_uri"] == PAGE
            && (20..=100).contains(&code.len())
            && code.bytes().all(|b| b.is_ascii_alphanumeric())
            && (6..=20).contains(&user.len())
            && user.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'),
        "Resposta OAuth inválida."
    );
    let interval = data["interval"].as_u64().unwrap_or(5).clamp(5, 60);
    let seconds = data["expires_in"].as_u64().unwrap_or(900).min(3600);
    ensure!(seconds > 0, "Código expirado.");
    Ok((
        Grant {
            code: code.into(),
            interval,
            next: now + Duration::from_secs(interval),
            expires: now + Duration::from_secs(seconds),
        },
        json!({
            "verificationUri": PAGE,
            "userCode": user,
            "interval": interval,
            "expiresIn": seconds
        }),
    ))
}
pub(super) fn run(action: &str) -> Result<Value> {
    let mut state = ACTIVE
        .lock()
        .map_err(|_| anyhow::anyhow!("Login indisponível."))?;
    if action == "device-cancel" {
        *state = None;
        return Ok(json!({}));
    }
    let id = client_id().context("Configure DIFFROUND_GITHUB_CLIENT_ID.")?;
    if action == "device-start" {
        *state = None;
        let data = post("device/code", &[("client_id", &id), ("scope", "repo")])?;
        let (grant, public) = begin(&data, Instant::now())?;
        *state = Some(grant);
        return Ok(public);
    }
    ensure!(action == "device-poll");
    let grant = state.as_mut().context("Sem login pendente.")?;
    let now = Instant::now();
    if now >= grant.expires {
        *state = None;
        bail!("Código expirado.")
    }
    if now < grant.next {
        return Ok(json!({"pending": true, "interval": grant.interval}));
    }
    grant.next = now + Duration::from_secs(grant.interval);
    let data = post(
        "oauth/access_token",
        &[
            ("client_id", &id),
            ("device_code", &grant.code),
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
        ],
    )?;
    match text(&data["error"]) {
        "authorization_pending" | "slow_down" => {
            if data["error"] == "slow_down" {
                grant.interval += 5;
            }
            grant.next = Instant::now() + Duration::from_secs(grant.interval);
            Ok(json!({"pending": true, "interval": grant.interval}))
        }
        _ => {
            *state = None;
            drop(state);
            let token = data["access_token"]
                .as_str()
                .context("Login não concluído.")?;
            settings("login", &json!({"provider": "github", "token": token}))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn device_secret_stays_local() {
        let now = Instant::now();
        let mut data = json!({
            "device_code": "a".repeat(30),
            "user_code": "ABCD-EFGH",
            "verification_uri": PAGE,
            "interval": 1,
            "expires_in": 900
        });
        let (grant, public) = begin(&data, now).unwrap();
        assert_eq!(grant.next, now + Duration::from_secs(5));
        assert!(!public.to_string().contains(&grant.code));
        data["verification_uri"] = json!("https://example.invalid");
        assert!(begin(&data, now).is_err());
    }
}
