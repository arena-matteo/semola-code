//! JSON with comments (`//`, `/* */`) and trailing commas, as VS Code writes workspace, settings
//! and theme files: turned into plain JSON. Used by the workspace files and the user themes.

/// JSON with `//` and `/* */` comments and trailing commas, as VS Code writes workspace and
/// settings files, turned into plain JSON. Strings are left untouched.
pub fn strip_jsonc(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '"' {
            out.push(c);
            i += 1;
            while i < chars.len() {
                out.push(chars[i]);
                if chars[i] == '\\' && i + 1 < chars.len() {
                    out.push(chars[i + 1]);
                    i += 2;
                    continue;
                }
                i += 1;
                if chars[i - 1] == '"' {
                    break;
                }
            }
        } else if c == '/' && chars.get(i + 1) == Some(&'/') {
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
        } else if c == '/' && chars.get(i + 1) == Some(&'*') {
            i += 2;
            while i < chars.len() && !(chars[i] == '*' && chars.get(i + 1) == Some(&'/')) {
                i += 1;
            }
            i += 2;
            out.push(' ');
        } else if c == ',' {
            // A comma followed only by blanks and comments before } or ] is dropped.
            let mut j = i + 1;
            loop {
                while j < chars.len() && chars[j].is_whitespace() {
                    j += 1;
                }
                if chars.get(j) == Some(&'/') && chars.get(j + 1) == Some(&'/') {
                    while j < chars.len() && chars[j] != '\n' {
                        j += 1;
                    }
                } else if chars.get(j) == Some(&'/') && chars.get(j + 1) == Some(&'*') {
                    j += 2;
                    while j < chars.len() && !(chars[j] == '*' && chars.get(j + 1) == Some(&'/')) {
                        j += 1;
                    }
                    j += 2;
                } else {
                    break;
                }
            }
            if !matches!(chars.get(j), Some('}') | Some(']')) {
                out.push(c);
            }
            i += 1;
        } else {
            out.push(c);
            i += 1;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    #[test]
    fn jsonc_comments_and_trailing_commas() {
        let text = r#"{
  // folders
  "folders": [ { "path": "a" }, /* two */ { "path": "b//c", }, ],
  "settings": { "x": "/* not a comment */", "y": "a,]" , // end
  },
}"#;
        let value: Value = serde_json::from_str(&strip_jsonc(text)).unwrap();
        assert_eq!(
            value,
            json!({"folders": [{"path": "a"}, {"path": "b//c"}], "settings": {"x": "/* not a comment */", "y": "a,]"}})
        );
        assert_eq!(strip_jsonc(r#"{"a": "q\"//x"}"#), r#"{"a": "q\"//x"}"#);
        assert_eq!(strip_jsonc("[1,2]"), "[1,2]");
    }
}
