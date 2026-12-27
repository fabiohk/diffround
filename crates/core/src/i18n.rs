//! Portuguese source messages and English translations are bundled at build time.
//! Callers translate display strings only, never identifiers or imported content.
use regex::Regex;
use std::{
    collections::BTreeMap,
    sync::{LazyLock, OnceLock},
};

static LANGUAGE: OnceLock<&'static str> = OnceLock::new();

pub fn locale(value: &str) -> &'static str {
    if value
        .split(['-', '_', '.', '@'])
        .next()
        .is_some_and(|s| s.eq_ignore_ascii_case("pt"))
    {
        "pt-BR"
    } else {
        "en"
    }
}

/// Explicit choice, then environment, then system setting, then English.
fn choose(
    explicit: Option<&str>,
    env: impl Fn(&str) -> Option<String>,
    system: impl FnOnce() -> Option<String>,
) -> &'static str {
    explicit
        .map(str::to_owned)
        .or_else(|| {
            ["DIFFROUND_LANG", "LC_ALL", "LC_MESSAGES", "LANG"]
                .into_iter()
                .filter_map(env)
                .find(|s| !s.trim().is_empty())
        })
        .or_else(system)
        .map_or("en", |s| locale(s.trim()))
}

/// Sets the language once. `system` only runs when no option or variable defines it.
pub fn init(explicit: Option<&str>, system: impl FnOnce() -> Option<String>) {
    LANGUAGE.get_or_init(|| choose(explicit, |name| std::env::var(name).ok(), system));
}

pub fn language() -> &'static str {
    LANGUAGE.get().copied().unwrap_or("en")
}

type Messages = BTreeMap<String, String>;
const CATALOGS: &[&str] = &[
    include_str!("../../../locales/core.json"),
    include_str!("../../../locales/cli.json"),
    include_str!("../../../locales/output.json"),
    include_str!("../../../locales/agents.json"),
];
static MESSAGES: LazyLock<Messages> = LazyLock::new(|| {
    CATALOGS
        .iter()
        .flat_map(|src| serde_json::from_str::<Messages>(src).expect("invalid translation catalog"))
        .collect()
});

static TEMPLATES: LazyLock<Vec<(Regex, &str)>> = LazyLock::new(|| {
    let mut templates: Vec<_> = MESSAGES
        .iter()
        .filter(|(key, _)| key.contains("{}"))
        .collect();
    // Match specific messages before more general ones.
    templates.sort_by_key(|(key, _)| std::cmp::Reverse(key.len()));
    templates
        .into_iter()
        .map(|(key, value)| {
            let pattern = key
                .split("{}")
                .map(regex::escape)
                .collect::<Vec<_>>()
                .join("(.+?)");
            (
                Regex::new(&format!(r"(?s)\A{pattern}\z")).unwrap(),
                value.as_str(),
            )
        })
        .collect()
});

pub fn translate(message: &str, lang: &str) -> String {
    if lang == "pt-BR" {
        return message.to_owned();
    }
    if let Some(text) = MESSAGES.get(message) {
        return text.clone();
    }
    for (pattern, text) in TEMPLATES.iter() {
        if let Some(args) = pattern.captures(message) {
            let mut parts = text.split("{}");
            let mut output = parts.next().unwrap().to_owned();
            for (index, part) in parts.enumerate() {
                output.push_str(&args[index + 1]);
                output.push_str(part);
            }
            return output;
        }
    }
    message.to_owned()
}

pub fn tr(message: &str) -> String {
    translate(message, language())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn catalogs_are_complete() {
        for source in CATALOGS
            .iter()
            .copied()
            .chain([include_str!("../../../locales/dashboard.json")])
        {
            let catalog: Messages = serde_json::from_str(source).unwrap();
            assert!(!catalog.is_empty());
            for (pt, en) in catalog {
                assert!(!pt.trim().is_empty() && !en.trim().is_empty());
                assert_eq!(pt.matches("{}").count(), en.matches("{}").count(), "{pt}");
            }
        }
    }
    #[test]
    fn demo_messages_have_translations() {
        let fixture: serde_json::Value =
            serde_json::from_str(include_str!("../tests/fixtures/workspace.json")).unwrap();
        for row in fixture["rows"].as_array().unwrap() {
            for field in [&row["reason"], &row["step"]["label"], &row["step"]["text"]] {
                if let Some(text) = field.as_str() {
                    assert_ne!(
                        translate(text, "en"),
                        text,
                        "Missing English translation for {text}"
                    );
                }
            }
        }
    }

    #[test]
    fn system_language_is_the_last_resort() {
        let pt = || Some("pt-BR".to_owned());
        let unused = || panic!("the system language should not be read");
        let env = |name: &'static str, value: &'static str| {
            move |key: &str| (key == name).then(|| value.to_owned())
        };
        let unset = |_: &str| None;
        assert_eq!(choose(Some("en"), env("LANG", "pt_BR"), unused), "en");
        assert_eq!(choose(None, env("DIFFROUND_LANG", "en"), unused), "en");
        assert_eq!(choose(None, env("LANG", "C.UTF-8"), unused), "en");
        assert_eq!(choose(None, env("LANG", " "), pt), "pt-BR");
        assert_eq!(choose(None, unset, pt), "pt-BR");
        assert_eq!(choose(None, unset, || Some("fr-FR".to_owned())), "en");
        assert_eq!(choose(None, unset, || None), "en");
    }

    #[test]
    fn locales_and_substitutions() {
        assert_eq!(locale("pt_BR.UTF-8"), "pt-BR");
        assert_eq!(locale("fr_FR"), "en");
        assert_eq!(
            translate("Ana e Rui pediram mudanças no commit atual.", "en"),
            "Ana and Rui requested changes on the current commit."
        );
        assert_eq!(
            translate("Falha de rede em gitlab.", "en"),
            "Network error on gitlab."
        );
        assert_eq!(
            translate("Falha de rede em gitlab.", "pt-BR"),
            "Falha de rede em gitlab."
        );
    }
}
